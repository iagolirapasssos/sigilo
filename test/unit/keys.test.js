import { describe, it, expect } from 'vitest';
import { openStore } from '../../src/core/db.js';
import { newSecretKey, saveIdentity, loadIdentity, exportBackup, importSecret, nsec, npub, decodeNpub, identityInfo } from '../../src/core/keystore.js';
import { makeInvite, parseInvite, safetyNumber } from '../../src/core/invite.js';
import { getPublicKey } from 'nostr-tools/pure';
import { splitLinks } from '../../src/core/util.js';

describe('keys', () => {
  it('stores the key encrypted for this device', async () => {
    const store = await openStore('k1');
    const sk = newSecretKey();
    await saveIdentity(store, sk);
    const rec = await store.kv('identity');
    expect(JSON.stringify(rec)).not.toContain(Buffer.from(sk).toString('base64'));
    expect(await loadIdentity(store)).toEqual(sk);
    expect((await identityInfo(store)).locked).toBe(false);
  });

  it('locks with a password', async () => {
    const store = await openStore('k2');
    const sk = newSecretKey();
    await saveIdentity(store, sk, 'senha forte 123');
    expect((await identityInfo(store)).locked).toBe(true);
    await expect(loadIdentity(store, 'errada')).rejects.toThrow('wrong-password');
    expect(await loadIdentity(store, 'senha forte 123')).toEqual(sk);
  }, 60000);

  it('backs up with NIP-49 and restores from nsec, ncryptsec or hex', () => {
    const sk = newSecretKey();
    const backup = exportBackup(sk, 'p4ss');
    expect(backup.startsWith('ncryptsec1')).toBe(true);
    expect(importSecret(backup, 'p4ss')).toEqual(sk);
    expect(() => importSecret(backup, 'wrong')).toThrow();
    expect(importSecret(nsec(sk))).toEqual(sk);
    expect(importSecret(Buffer.from(sk).toString('hex'))).toEqual(sk);
    expect(() => importSecret('lixo')).toThrow();
  }, 60000);
});

describe('invites and safety numbers', () => {
  it('round-trips an invite link', () => {
    const pk = getPublicKey(newSecretKey());
    const link = makeInvite('https://x.github.io/sigilo/', { pubkey: pk, name: 'Prof. Iago', relays: ['wss://nos.lol'] });
    expect(link).toContain('#/add?');
    expect(parseInvite(link)).toEqual({ pubkey: pk, name: 'Prof. Iago', relays: ['wss://nos.lol'] });
    expect(parseInvite(npub(pk)).pubkey).toBe(pk);
    expect(decodeNpub(pk)).toBe(pk);
  });

  it('drops bad relay addresses from links', () => {
    const pk = getPublicKey(newSecretKey());
    const link = makeInvite('https://x/', { pubkey: pk, relays: ['javascript:alert(1)', 'wss://ok.example'] });
    expect(parseInvite(link).relays).toEqual(['wss://ok.example']);
  });

  it('gives both people the same safety number', async () => {
    const a = getPublicKey(newSecretKey()); const b = getPublicKey(newSecretKey());
    const s1 = await safetyNumber(a, b); const s2 = await safetyNumber(b, a);
    expect(s1).toEqual(s2);
    expect(s1).toHaveLength(12);
    expect(s1.join('')).toMatch(/^\d{60}$/);
  });
});

describe('links in messages', () => {
  it('only turns http(s) into links', () => {
    expect(splitLinks('veja https://a.com/x, e javascript:alert(1)')).toEqual([
      { text: 'veja ' }, { link: 'https://a.com/x' }, { text: ', e javascript:alert(1)' },
    ]);
  });
});
