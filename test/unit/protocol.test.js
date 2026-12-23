import { describe, it, expect } from 'vitest';
import { generateSecretKey, getPublicKey, finalizeEvent, generateSecretKey as gsk } from 'nostr-tools/pure';
import * as nip44 from 'nostr-tools/nip44';
import { createRumor, wrapRumor, unwrap, wrapForMany } from '../../src/core/protocol.js';
import { KIND } from '../../src/core/config.js';

describe('envelopes', () => {
  const alice = generateSecretKey();
  const bob = generateSecretKey();
  const eve = generateSecretKey();
  const A = getPublicKey(alice); const B = getPublicKey(bob);

  it('round-trips and hides the sender from relays', () => {
    const rumor = createRumor({ kind: KIND.CHAT, content: 'segredo', tags: [['p', B]] }, alice);
    const wrap = wrapRumor(rumor, alice, B);
    expect(wrap.kind).toBe(1059);
    expect(wrap.pubkey).not.toBe(A);
    expect(JSON.stringify(wrap)).not.toContain('segredo');
    expect(JSON.stringify(wrap)).not.toContain(A);
    const got = unwrap(wrap, bob);
    expect(got.content).toBe('segredo');
    expect(got.pubkey).toBe(A);
  });

  it('cannot be opened by anyone else', () => {
    const wrap = wrapRumor(createRumor({ kind: KIND.CHAT, content: 'x' }, alice), alice, B);
    expect(() => unwrap(wrap, eve)).toThrow();
  });

  it('rejects a seal that claims to come from someone else', () => {
    // Eve writes a rumor with Alice's pubkey, but must sign the seal herself.
    const rumor = { kind: KIND.CHAT, content: 'sou a Alice', tags: [], created_at: Math.floor(Date.now() / 1000), pubkey: A };
    const key = nip44.v2.utils.getConversationKey(eve, B);
    const seal = finalizeEvent({ kind: 13, content: nip44.v2.encrypt(JSON.stringify({ ...rumor, id: 'x'.repeat(64) }), key), created_at: rumor.created_at, tags: [] }, eve);
    const tk = gsk();
    const wrap = finalizeEvent({ kind: 1059, content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(tk, B)), created_at: rumor.created_at, tags: [['p', B]] }, tk);
    expect(() => unwrap(wrap, bob)).toThrow(/mismatch/);
  });

  it('rejects a tampered rumor id', () => {
    const rumor = createRumor({ kind: KIND.CHAT, content: 'a' }, alice);
    rumor.content = 'b';
    expect(() => unwrap(wrapRumor(rumor, alice, B), bob)).toThrow(/id mismatch/);
  });

  it('wraps a copy for every member plus myself', () => {
    const rumor = createRumor({ kind: KIND.CHAT, content: 'g' }, alice);
    const wraps = wrapForMany(rumor, alice, [B, getPublicKey(eve)]);
    expect(wraps.map((w) => w.pk).sort()).toEqual([A, B, getPublicKey(eve)].sort());
    expect(unwrap(wraps.find((w) => w.pk === A).event, alice).content).toBe('g');
  });

  it('ephemeral wraps use kind 21059 and real time', () => {
    const w = wrapRumor(createRumor({ kind: KIND.SIGNAL, content: '{}' }, alice), alice, B, { ephemeral: true });
    expect(w.kind).toBe(21059);
    expect(Math.abs(w.created_at - Date.now() / 1000)).toBeLessThan(5);
    expect(unwrap(w, bob).ephemeral).toBe(true);
  });

  it('matches the official NIP-44 v2 test vector', () => {
    const sec1 = '0000000000000000000000000000000000000000000000000000000000000001';
    const sec2 = '0000000000000000000000000000000000000000000000000000000000000002';
    const toBytes = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
    const key = nip44.v2.utils.getConversationKey(toBytes(sec1), getPublicKey(toBytes(sec2)));
    const nonce = toBytes('0000000000000000000000000000000000000000000000000000000000000001');
    expect(nip44.v2.encrypt('a', key, nonce)).toBe('AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABee0G5VSK0/9YypIObAtDKfYEAjD35uVkHyB0F4DwrcNaCXlCWZKaArsGrY6M9wnuTMxWfp1RTN9Xga8no+kF5Vsb');
  });
});
