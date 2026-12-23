// Envelope layer: NIP-44 v2 encryption + NIP-59 seal/gift wrap.
// Every message is encrypted separately for every recipient. Relays only see
// a random throwaway key, the recipient key and a ciphertext.
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, getEventHash } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import { KIND, LIMITS } from './config.js';
import { nowSec, isHex64 } from './util.js';

const randomPast = () => Math.round(nowSec() - Math.random() * 2 * 24 * 3600);

function encryptFor(obj, sk, pk) {
  const key = nip44.v2.utils.getConversationKey(sk, pk);
  return nip44.v2.encrypt(JSON.stringify(obj), key);
}

function decryptFrom(content, sk, pk) {
  const key = nip44.v2.utils.getConversationKey(sk, pk);
  return JSON.parse(nip44.v2.decrypt(content, key));
}

/** Builds the unsigned inner event (rumor). */
export function createRumor({ kind, content = '', tags = [], created_at }, sk) {
  const rumor = {
    kind,
    content,
    tags,
    created_at: created_at ?? nowSec(),
    pubkey: getPublicKey(sk),
  };
  rumor.id = getEventHash(rumor);
  return rumor;
}

/**
 * Seals a rumor for one recipient and wraps it with a one-time key.
 * ephemeral=true uses kind 21059 (relays forward but do not store) and a real timestamp.
 */
export function wrapRumor(rumor, sk, recipientPk, { ephemeral = false, expiration } = {}) {
  const seal = finalizeEvent({
    kind: KIND.SEAL,
    content: encryptFor(rumor, sk, recipientPk),
    created_at: ephemeral ? nowSec() : randomPast(),
    tags: [],
  }, sk);
  const throwaway = generateSecretKey();
  const tags = [['p', recipientPk]];
  if (expiration) tags.push(['expiration', String(expiration)]);
  return finalizeEvent({
    kind: ephemeral ? KIND.EPHEMERAL_WRAP : KIND.GIFT_WRAP,
    content: encryptFor(seal, throwaway, recipientPk),
    created_at: ephemeral ? nowSec() : randomPast(),
    tags,
  }, throwaway);
}

/** Wraps one rumor for many recipients. Always includes a copy for ourselves (multi-device sync). */
export function wrapForMany(rumor, sk, recipients, opts = {}) {
  const me = getPublicKey(sk);
  const set = new Set(recipients);
  if (opts.includeSelf !== false) set.add(me);
  return [...set].map((pk) => ({ pk, event: wrapRumor(rumor, sk, pk, opts) }));
}

/**
 * Opens a gift wrap. Verifies the seal signature, that the rumor author is the
 * seal signer (no impersonation) and that the rumor id matches its content.
 * Returns the rumor or throws.
 */
export function unwrap(wrap, sk) {
  if (wrap.kind !== KIND.GIFT_WRAP && wrap.kind !== KIND.EPHEMERAL_WRAP) throw new Error('not a wrap');
  if (!verifyEvent(wrap)) throw new Error('bad wrap signature');
  const seal = decryptFrom(wrap.content, sk, wrap.pubkey);
  if (!seal || seal.kind !== KIND.SEAL) throw new Error('not a seal');
  if (!verifyEvent(seal)) throw new Error('bad seal signature');
  const rumor = decryptFrom(seal.content, sk, seal.pubkey);
  if (!rumor || typeof rumor !== 'object') throw new Error('bad rumor');
  if (rumor.pubkey !== seal.pubkey) throw new Error('rumor author mismatch');
  if (!Number.isInteger(rumor.kind) || !Array.isArray(rumor.tags) || typeof rumor.content !== 'string') {
    throw new Error('malformed rumor');
  }
  if (!rumor.tags.every((t) => Array.isArray(t) && t.every((x) => typeof x === 'string'))) {
    throw new Error('malformed tags');
  }
  const id = getEventHash(rumor);
  if (rumor.id !== id) throw new Error('rumor id mismatch');
  rumor.ephemeral = wrap.kind === KIND.EPHEMERAL_WRAP;
  return rumor;
}

export const tagValue = (ev, name) => ev.tags.find((t) => t[0] === name)?.[1];
export const tagValues = (ev, name) => ev.tags.filter((t) => t[0] === name).map((t) => t[1]);

/** Recipients listed in a chat rumor (p tags), validated. */
export function rumorRecipients(rumor) {
  return [...new Set(tagValues(rumor, 'p').filter(isHex64))].slice(0, LIMITS.GROUP_MEMBERS + 1);
}
