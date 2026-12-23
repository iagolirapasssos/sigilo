// A tiny in-memory Nostr relay (NIP-01) for tests. Rejects events over 64 KB,
// like many public relays, so size problems show up in tests.
import { WebSocketServer } from 'ws';
import { verifyEvent } from 'nostr-tools/pure';

const MAX_EVENT = 65536;

function matches(f, e) {
  if (f.ids && !f.ids.includes(e.id)) return false;
  if (f.kinds && !f.kinds.includes(e.kind)) return false;
  if (f.authors && !f.authors.includes(e.pubkey)) return false;
  if (f.since && e.created_at < f.since) return false;
  if (f.until && e.created_at > f.until) return false;
  for (const k of Object.keys(f)) {
    if (k[0] === '#') {
      const vals = e.tags.filter((t) => t[0] === k.slice(1)).map((t) => t[1]);
      if (!f[k].some((v) => vals.includes(v))) return false;
    }
  }
  return true;
}

export function startRelay(port = 0) {
  const events = [];
  const wss = new WebSocketServer({ port });
  const stats = { published: 0, rejected: 0 };
  wss.on('connection', (ws) => {
    const subs = new Map();
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      const [type] = msg;
      if (type === 'EVENT') {
        const e = msg[1];
        if (raw.length > MAX_EVENT) { stats.rejected++; ws.send(JSON.stringify(['OK', e.id, false, 'invalid: event too large'])); return; }
        if (!verifyEvent(e)) { stats.rejected++; ws.send(JSON.stringify(['OK', e.id, false, 'invalid: bad signature'])); return; }
        const ephemeral = e.kind >= 20000 && e.kind < 30000;
        if (!ephemeral && !events.some((x) => x.id === e.id)) events.push(e);
        stats.published++;
        ws.send(JSON.stringify(['OK', e.id, true, '']));
        for (const client of wss.clients) {
          for (const [id, filters] of client._subs || []) {
            if (filters.some((f) => matches(f, e))) client.send(JSON.stringify(['EVENT', id, e]));
          }
        }
      } else if (type === 'REQ') {
        const [, id, ...filters] = msg;
        subs.set(id, filters);
        ws._subs = subs;
        for (const f of filters) {
          let list = events.filter((e) => matches(f, e)).sort((a, b) => b.created_at - a.created_at);
          if (f.limit) list = list.slice(0, f.limit);
          for (const e of list) ws.send(JSON.stringify(['EVENT', id, e]));
        }
        ws.send(JSON.stringify(['EOSE', id]));
      } else if (type === 'CLOSE') {
        subs.delete(msg[1]);
      }
    });
  });
  return new Promise((resolve) => wss.on('listening', () => resolve({
    url: `ws://127.0.0.1:${wss.address().port}`,
    events, stats,
    close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }),
  })));
}

if (process.argv[1] && process.argv[1].endsWith('relay.mjs')) {
  const port = Number(process.env.PORT || 7777);
  startRelay(port).then((r) => console.log('test relay on', r.url));
}
