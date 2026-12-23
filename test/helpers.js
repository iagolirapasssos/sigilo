import { Messenger } from '../src/core/engine.js';
import { openStore } from '../src/core/db.js';
import { newSecretKey } from '../src/core/keystore.js';

let n = 0;
export async function client(relayUrl, { sk = newSecretKey(), name = 'user', start = true } = {}) {
  const store = await openStore('test-' + Date.now() + '-' + (n++));
  await store.setKv('settings', { relays: [relayUrl] });
  const m = await Messenger.open(store, sk);
  m.profile = { name, about: '', avatar: '' };
  if (start) await m.start();
  return m;
}

export async function waitFor(fn, timeout = 8000, step = 50) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('timeout waiting');
    await new Promise((r) => setTimeout(r, step));
  }
}

export const lastMsgs = (m, chatId) => m.messages(chatId, { limit: 100 });
