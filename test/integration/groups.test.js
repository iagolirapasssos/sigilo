import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startRelay } from '../relay.mjs';
import { client, waitFor, lastMsgs } from '../helpers.js';

let relay;
const clients = [];
async function mk(opts) { const c = await client(relay.url, opts); clients.push(c); return c; }
beforeAll(async () => { relay = await startRelay(0); });
afterAll(async () => { for (const c of clients) c.stop(); await relay.close(); });

async function trio() {
  const a = await mk({ name: 'Admin' });
  const b = await mk({ name: 'Bruno' });
  const c = await mk({ name: 'Carla' });
  for (const [x, y] of [[a, b], [a, c], [b, a], [c, a]]) await x.addContact({ pubkey: y.pubkey });
  return { a, b, c };
}

describe('groups', () => {
  it('creates a group and everyone can talk', async () => {
    const { a, b, c } = await trio();
    const g = await a.createGroup({ name: 'Turma 8A', members: [b.pubkey, c.pubkey] });
    await waitFor(() => b.chats.get(g.id) && c.chats.get(g.id));
    expect(b.chats.get(g.id).name).toBe('Turma 8A');
    expect(b.chats.get(g.id).request).toBe(false); // created by a contact
    expect(c.chats.get(g.id).members.sort()).toEqual([a.pubkey, b.pubkey, c.pubkey].sort());

    await b.sendText(g.id, 'olá grupo');
    for (const x of [a, c]) await waitFor(async () => (await lastMsgs(x, g.id)).some((m) => m.text === 'olá grupo'));
    // B and C are not contacts, but each sees the other's name in the group.
    await waitFor(() => c.displayName(b.pubkey) === 'Bruno' && b.displayName(c.pubkey) === 'Carla');
  });

  it('only admins can change the group, and removed members are told', async () => {
    const { a, b, c } = await trio();
    const g = await a.createGroup({ name: 'Robótica', members: [b.pubkey, c.pubkey] });
    await waitFor(() => b.chats.get(g.id) && c.chats.get(g.id));

    // B forges an "update" with a higher version: ignored because B is not an admin.
    const real = b.chats.get(g.id);
    const fake = { ...real, name: 'Hackeado', version: 99, admins: [b.pubkey] };
    await b.sendGroupControl(fake, 'update', [a.pubkey, c.pubkey]);
    await b.saveChat(real);
    await new Promise((r) => setTimeout(r, 500));
    expect(a.chats.get(g.id).name).toBe('Robótica');
    expect(c.chats.get(g.id).name).toBe('Robótica');

    await a.updateGroup(g.id, { name: 'Robótica 2027', remove: [c.pubkey] });
    await waitFor(() => c.chats.get(g.id).left === true);
    await waitFor(() => b.chats.get(g.id).version === 2);
    expect(b.chats.get(g.id).name).toBe('Robótica 2027');
    expect(b.chats.get(g.id).members).not.toContain(c.pubkey);

    // C can no longer post, and A ignores anything C tries.
    expect(c.canSend(c.chats.get(g.id))).toBe(false);
  });

  it('a member who leaves stops getting messages', async () => {
    const { a, b, c } = await trio();
    const g = await a.createGroup({ name: 'Clube', members: [b.pubkey, c.pubkey] });
    await waitFor(() => b.chats.get(g.id) && c.chats.get(g.id));
    await c.leaveGroup(g.id);
    await waitFor(() => !a.chats.get(g.id).members.includes(c.pubkey) && !b.chats.get(g.id).members.includes(c.pubkey));
    const m = await a.sendText(g.id, 'depois da saída');
    await waitFor(async () => b.store.get('messages', m.id));
    await new Promise((r) => setTimeout(r, 300));
    expect(await c.store.get('messages', m.id)).toBeUndefined();
  });

  it('a group from a stranger arrives as a request', async () => {
    const x = await mk({ name: 'Estranho' });
    const y = await mk({ name: 'Yara' });
    const z = await mk({ name: 'Zeca' });
    await x.addContact({ pubkey: y.pubkey });
    await x.addContact({ pubkey: z.pubkey });
    const g = await x.createGroup({ name: 'Promoções', members: [y.pubkey, z.pubkey] });
    await waitFor(() => y.chats.get(g.id));
    expect(y.chats.get(g.id).request).toBe(true);
  });
});
