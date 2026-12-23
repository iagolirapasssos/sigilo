// Contact links and safety numbers.
import { decodeNpub, npub } from './keystore.js';
import { hexToBytes } from './util.js';
import { LIMITS } from './config.js';

/** Link data lives after "#", so it never reaches any web server. */
export function makeInvite(base, { pubkey, name, relays = [] }) {
  const p = new URLSearchParams();
  p.set('k', npub(pubkey));
  if (name) p.set('n', name.slice(0, LIMITS.NAME));
  if (relays.length) p.set('r', relays.slice(0, 4).join(','));
  return `${base.replace(/#.*$/, '')}#/add?${p.toString()}`;
}

/** Accepts a full invite link, an npub/nprofile or 64-char hex. */
export function parseInvite(text) {
  const s = (text || '').trim();
  if (!s) throw new Error('invalid');
  const hashAt = s.indexOf('#/add?');
  if (hashAt >= 0) {
    const p = new URLSearchParams(s.slice(hashAt + 6));
    const pubkey = decodeNpub(p.get('k') || '');
    const relays = (p.get('r') || '').split(',').filter(isRelayUrl).slice(0, 4);
    const name = (p.get('n') || '').slice(0, LIMITS.NAME);
    return { pubkey, name, relays };
  }
  return { pubkey: decodeNpub(s), name: '', relays: [] };
}

export function isRelayUrl(u) {
  try {
    const url = new URL(u);
    return (url.protocol === 'wss:' || url.protocol === 'ws:') && u.length < 200;
  } catch { return false; }
}

async function fingerprint(pk) {
  let data = new Uint8Array([...new TextEncoder().encode('sigilo-safety-v1'), ...hexToBytes(pk)]);
  for (let i = 0; i < 1024; i++) {
    data = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array([...data, ...hexToBytes(pk)])));
  }
  const groups = [];
  for (let i = 0; i < 6; i++) {
    let n = 0;
    for (let j = 0; j < 5; j++) n = n * 256 + data[i * 5 + j];
    groups.push(String(n % 100000).padStart(5, '0'));
  }
  return groups;
}

/** 60-digit number that is the same on both phones. Compare it in person or by call. */
export async function safetyNumber(pkA, pkB) {
  const [a, b] = [pkA, pkB].sort();
  return [...(await fingerprint(a)), ...(await fingerprint(b))];
}
