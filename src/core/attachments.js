// Files are encrypted once with a random AES-256-GCM key, split into chunks and
// published by a throwaway key. Only the people who receive the message get the key.
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { KIND, LIMITS } from './config.js';
import { bytesToB64, b64ToBytes, sha256Hex, isHex64, nowSec } from './util.js';

export async function encryptFile(bytes) {
  if (bytes.length > LIMITS.FILE_BYTES) throw new Error('file-too-big');
  const rawKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const chunks = [];
  for (let i = 0; i < ct.length; i += LIMITS.CHUNK_BYTES) chunks.push(ct.subarray(i, i + LIMITS.CHUNK_BYTES));
  return { key: bytesToB64(rawKey), iv: bytesToB64(iv), hash: await sha256Hex(bytes), chunks };
}

export function chunkEvents(chunks, expiration) {
  const sk = generateSecretKey();
  return chunks.map((c, i) => {
    const tags = [['i', String(i), String(chunks.length)]];
    if (expiration) tags.push(['expiration', String(expiration)]);
    return finalizeEvent({ kind: KIND.ATTACHMENT_CHUNK, created_at: nowSec(), tags, content: bytesToB64(c) }, sk);
  });
}

/** Rebuilds and decrypts a file. Throws if anything is missing or tampered with. */
export async function decryptFile(meta, eventsById) {
  const parts = [];
  let total = 0;
  for (const id of meta.c) {
    const ev = eventsById.get(id);
    if (!ev) throw new Error('missing-chunk');
    const b = b64ToBytes(ev.content);
    parts.push(b);
    total += b.length;
  }
  const ct = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { ct.set(p, off); off += p.length; }
  const key = await crypto.subtle.importKey('raw', b64ToBytes(meta.k), 'AES-GCM', false, ['decrypt']);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(meta.iv) }, key, ct));
  if ((await sha256Hex(pt)) !== meta.h) throw new Error('hash-mismatch');
  return pt;
}

/** Validates file metadata that arrived inside a message. */
export function cleanFileMeta(m) {
  if (!m || typeof m !== 'object') return null;
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
  if (!Array.isArray(m.c) || !m.c.length || m.c.length > 200 || !m.c.every(isHex64)) return null;
  if (typeof m.k !== 'string' || typeof m.iv !== 'string' || !/^[0-9a-f]{64}$/.test(m.h || '')) return null;
  const thumb = typeof m.t === 'string' && /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(m.t) && m.t.length < 12000 ? m.t : '';
  return {
    n: str(m.n, 200) || 'file', m: str(m.m, 100) || 'application/octet-stream', s: num(m.s),
    k: m.k, iv: m.iv, h: m.h, c: m.c, w: num(m.w), hh: num(m.hh), d: num(m.d), t: thumb,
    voice: !!m.voice,
  };
}
