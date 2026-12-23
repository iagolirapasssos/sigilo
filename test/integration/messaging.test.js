import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startRelay } from '../relay.mjs';
import { client, waitFor, lastMsgs } from '../helpers.js';

let relay;
const clients = [];
async function mk(opts) { const c = await client(relay.url, opts); clients.push(c); return c; }

beforeAll(async () => { relay = await startRelay(0); });
afterAll(async () => { for (const c of clients) c.stop(); await relay.close(); });

describe('private messages', () => {
  it('delivers a message, then delivered and read receipts', async () => {
    const a = await mk({ name: 'Ana' });
    const b = await mk({ name: 'Bia' });
    const chat = await a.addContact({ pubkey: b.pubkey, name: 'Bia' });
    const sent = await a.sendText(chat.id, 'Oi Bia');
    expect(sent.status).toBe('sent');

    const bChatId = 'dm:' + a.pubkey;
    await waitFor(() => b.chats.get(bChatId));
    const bChat = b.chats.get(bChatId);
    expect(bChat.request).toBe(true); // stranger: shows as a message request
    const got = await waitFor(async () => (await lastMsgs(b, bChatId)).find((m) => m.text === 'Oi Bia'));
    expect(got.from).toBe(a.pubkey);
    // The profile sent with the first contact arrives too.
    await waitFor(() => b.contacts.get(a.pubkey)?.name === 'Ana');

    // No receipts while it is still a request.
    await new Promise((r) => setTimeout(r, 300));
    expect((await a.store.get('messages', sent.id)).receipts[b.pubkey]).toBeUndefined();

    await b.acceptRequest(bChatId);
    await waitFor(async () => (await a.store.get('messages', sent.id)).receipts[b.pubkey] === 'delivered');
    await b.setActiveChat(bChatId);
    await waitFor(async () => (await a.store.get('messages', sent.id)).receipts[b.pubkey] === 'read');

    // Reply comes back to A as a normal chat (B is A's contact).
    await b.sendText(bChatId, 'Oi Ana', { replyTo: sent.id });
    const back = await waitFor(async () => (await lastMsgs(a, chat.id)).find((m) => m.text === 'Oi Ana'));
    expect(back.replyTo).toBe(sent.id);
  });

  it('keeps messages for people who are offline', async () => {
    const a = await mk({ name: 'Caio' });
    const b = await mk({ name: 'Duda', start: false });
    const chat = await a.addContact({ pubkey: b.pubkey });
    await a.sendText(chat.id, 'Mensagem enquanto você estava fora');
    await b.start();
    await waitFor(async () => (await lastMsgs(b, 'dm:' + a.pubkey)).some((m) => m.text === 'Mensagem enquanto você estava fora'));
  });

  it('syncs my sent messages to my other device', async () => {
    const a = await mk({ name: 'Eva' });
    const b = await mk({ name: 'Fábio' });
    const a2 = await mk({ sk: a.sk, name: 'Eva' });
    const chat = await a.addContact({ pubkey: b.pubkey });
    await a.sendText(chat.id, 'de um aparelho');
    const copy = await waitFor(async () => (await lastMsgs(a2, chat.id)).find((m) => m.text === 'de um aparelho'));
    expect(copy.from).toBe(a.pubkey);
  });

  it('applies reactions, edits and deletes only from the author', async () => {
    const a = await mk({ name: 'Gil' });
    const b = await mk({ name: 'Hana' });
    const chat = await a.addContact({ pubkey: b.pubkey });
    await b.addContact({ pubkey: a.pubkey });
    const m = await a.sendText(chat.id, 'primeiro');
    const bChat = 'dm:' + a.pubkey;
    await waitFor(async () => b.store.get('messages', m.id));

    await b.react(bChat, m.id, 'love');
    await waitFor(async () => (await a.store.get('messages', m.id)).reactions[b.pubkey] === 'love');

    await a.editMessage(chat.id, m.id, 'primeiro (editado)');
    await waitFor(async () => (await b.store.get('messages', m.id)).text === 'primeiro (editado)');

    // B cannot delete A's message for everyone.
    await b.deleteForEveryone(bChat, m.id);
    await new Promise((r) => setTimeout(r, 300));
    expect((await a.store.get('messages', m.id)).deleted).toBeFalsy();

    await a.deleteForEveryone(chat.id, m.id);
    await waitFor(async () => (await b.store.get('messages', m.id)).deleted === true);
    expect((await b.store.get('messages', m.id)).text).toBe('');
  });

  it('drops everything from blocked people', async () => {
    const a = await mk({ name: 'Ivo' });
    const b = await mk({ name: 'Jade' });
    const chat = await a.addContact({ pubkey: b.pubkey });
    await b.setBlocked(a.pubkey, true);
    await a.sendText(chat.id, 'spam');
    await new Promise((r) => setTimeout(r, 500));
    expect(await lastMsgs(b, 'dm:' + a.pubkey)).toHaveLength(0);
  });

  it('sends encrypted files in chunks that fit relay limits', async () => {
    const a = await mk({ name: 'Kai' });
    const b = await mk({ name: 'Lia' });
    const chat = await a.addContact({ pubkey: b.pubkey });
    await b.addContact({ pubkey: a.pubkey });
    const bytes = new Uint8Array(300 * 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 255;
    const before = relay.stats.rejected;
    const msg = await a.sendFile(chat.id, { bytes, name: 'foto.bin', mime: 'application/octet-stream', caption: 'veja' });
    expect(relay.stats.rejected).toBe(before);
    expect(msg.file.c.length).toBe(7);
    const got = await waitFor(async () => b.store.get('messages', msg.id));
    expect(got.kind).toBe('file');
    expect(got.text).toBe('veja');
    await b.store.del('files', msg.id);
    const blob = await b.loadFile(got);
    const back = new Uint8Array(await blob.arrayBuffer());
    expect(back).toEqual(bytes);
    // The relay never sees the plaintext.
    const chunk = relay.events.find((e) => e.id === msg.file.c[0]);
    expect(chunk.content).not.toContain(Buffer.from(bytes.subarray(0, 64)).toString('base64'));
  });

  it('delivers call signals live and ignores strangers', async () => {
    const a = await mk({ name: 'Mia' });
    const b = await mk({ name: 'Noa' });
    const c = await mk({ name: 'Oto' });
    await a.addContact({ pubkey: b.pubkey });
    await b.addContact({ pubkey: a.pubkey });
    const seen = [];
    b.on('signal', (s) => seen.push(s));
    await a.sendSignal([b.pubkey], { t: 'ring', call: 'c1', chat: 'dm:' + b.pubkey, media: 'video' });
    await waitFor(() => seen.length === 1);
    expect(seen[0]).toMatchObject({ from: a.pubkey, chatId: 'dm:' + a.pubkey, data: { t: 'ring', media: 'video' } });
    // C is not B's contact: no ringing.
    await c.addContact({ pubkey: b.pubkey });
    await c.sendSignal([b.pubkey], { t: 'ring', call: 'c2', chat: 'dm:' + b.pubkey, media: 'audio' });
    await new Promise((r) => setTimeout(r, 400));
    expect(seen).toHaveLength(1);
    // Signals are not stored by the relay.
    expect(relay.events.some((e) => e.kind === 21059)).toBe(false);
  });

  it('turns on disappearing messages for both people', async () => {
    const a = await mk({ name: 'Pia' });
    const b = await mk({ name: 'Rui' });
    const chat = await a.addContact({ pubkey: b.pubkey });
    await b.addContact({ pubkey: a.pubkey });
    await a.setTimer(chat.id, 300);
    await waitFor(() => b.chats.get('dm:' + a.pubkey)?.timer === 300);
    const m = await a.sendText(chat.id, 'some em 5 min');
    const got = await waitFor(async () => b.store.get('messages', m.id));
    expect(got.expiresAt).toBeGreaterThan(Date.now());
    const wrap = relay.events.filter((e) => e.kind === 1059).pop();
    expect(wrap.tags.some((t) => t[0] === 'expiration')).toBe(true);
  });
});
