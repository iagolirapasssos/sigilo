// Keeps the secret key on this device, encrypted.
// - "device" mode: wrapped by a non-extractable AES key that never leaves the browser.
// - "password" mode: wrapped by a key derived from the user's password (PBKDF2, 600k rounds).
// Backups use NIP-49 (scrypt + XChaCha20-Poly1305), readable by other Nostr apps.
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import * as nip49 from 'nostr-tools/nip49';
import { bytesToB64, b64ToBytes } from './util.js';

const PBKDF2_ROUNDS = 600000;

async function deviceKey(store) {
  let key = await store.kv('deviceKey');
  if (!key) {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await store.setKv('deviceKey', key);
  }
  return key;
}

async function passwordKey(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ROUNDS },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function seal(key, sk) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, sk));
  return { iv: bytesToB64(iv), ct: bytesToB64(ct) };
}

async function open(key, rec) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(rec.iv) }, key, b64ToBytes(rec.ct));
  return new Uint8Array(pt);
}

export const newSecretKey = () => generateSecretKey();

export async function saveIdentity(store, sk, password) {
  let rec;
  if (password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    rec = { mode: 'password', salt: bytesToB64(salt), ...(await seal(await passwordKey(password, salt), sk)) };
  } else {
    rec = { mode: 'device', ...(await seal(await deviceKey(store), sk)) };
  }
  rec.pubkey = getPublicKey(sk);
  rec.v = 1;
  await store.setKv('identity', rec);
  return rec;
}

export async function identityInfo(store) {
  const rec = await store.kv('identity');
  return rec ? { pubkey: rec.pubkey, locked: rec.mode === 'password' } : null;
}

/** Returns the secret key; throws "wrong-password" if the password is wrong. */
export async function loadIdentity(store, password) {
  const rec = await store.kv('identity');
  if (!rec) return null;
  try {
    const key = rec.mode === 'password'
      ? await passwordKey(password || '', b64ToBytes(rec.salt))
      : await deviceKey(store);
    const sk = await open(key, rec);
    if (getPublicKey(sk) !== rec.pubkey) throw new Error('mismatch');
    return sk;
  } catch {
    throw new Error('wrong-password');
  }
}

export function exportBackup(sk, password) {
  return nip49.encrypt(sk, password, 16, 0x02);
}

/** Accepts an ncryptsec (with password), an nsec, or 64-char hex. */
export function importSecret(text, password) {
  const s = (text || '').trim();
  if (s.startsWith('ncryptsec1')) return nip49.decrypt(s, password || '');
  if (s.startsWith('nsec1')) {
    const d = nip19.decode(s);
    if (d.type !== 'nsec') throw new Error('invalid');
    return d.data;
  }
  if (/^[0-9a-f]{64}$/i.test(s)) {
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    getPublicKey(out); // throws if out of range
    return out;
  }
  throw new Error('invalid');
}

export const nsec = (sk) => nip19.nsecEncode(sk);
export const npub = (pk) => nip19.npubEncode(pk);
export function decodeNpub(s) {
  const t = (s || '').trim().replace(/^nostr:/, '');
  if (/^[0-9a-f]{64}$/.test(t)) return t;
  const d = nip19.decode(t);
  if (d.type === 'npub') return d.data;
  if (d.type === 'nprofile') return d.data.pubkey;
  throw new Error('invalid');
}
