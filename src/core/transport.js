// Talks to the relays. Relays are mailboxes: they only ever receive encrypted wraps
// and encrypted attachment chunks.
import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent } from 'nostr-tools/pure';
import { KIND } from './config.js';
import { nowSec, Emitter } from './util.js';

export class Transport extends Emitter {
  constructor({ relays, sk }) {
    super();
    this.relays = [...relays];
    this.sk = sk;
    this.pool = new SimplePool({ enablePing: true, enableReconnect: true });
    this.pool.onRelayConnectionSuccess = (url) => this.emit('status', { url, up: true });
    this.pool.onRelayConnectionFailure = (url) => this.emit('status', { url, up: false });
    this.subs = [];
  }

  onauth = async (evt) => finalizeEvent(evt, this.sk);

  setRelays(list) {
    const old = this.relays;
    this.relays = [...new Set(list)];
    const gone = old.filter((u) => !this.relays.includes(u));
    if (gone.length) this.pool.close(gone);
  }

  status() {
    const map = this.pool.listConnectionStatus();
    return this.relays.map((url) => ({ url, up: !!map.get(url) || !!map.get(url + '/') }));
  }

  /** Inbox: stored wraps since `since`, plus live ephemeral wraps (calls, typing). */
  subscribeInbox(pubkey, since, onevent) {
    this.closeSubs();
    const params = { onevent, onauth: this.onauth, oneose: () => this.emit('eose') };
    this.subs.push(this.pool.subscribeMany(this.relays, { kinds: [KIND.GIFT_WRAP], '#p': [pubkey], since }, params));
    this.subs.push(this.pool.subscribeMany(this.relays, { kinds: [KIND.EPHEMERAL_WRAP], '#p': [pubkey], since: nowSec() - 60 }, { onevent, onauth: this.onauth }));
  }

  closeSubs() {
    for (const s of this.subs) { try { s.close(); } catch { /* ignore */ } }
    this.subs = [];
  }

  /** Publishes to the given relays (default: ours). Resolves with how many accepted it. */
  async publish(event, relays = this.relays) {
    const targets = [...new Set(relays)];
    if (!targets.length) return { ok: 0, total: 0 };
    const results = await Promise.allSettled(this.pool.publish(targets, event, { onauth: this.onauth, maxWait: 8000 }));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    return { ok, total: targets.length };
  }

  async query(filter, relays = this.relays, maxWait = 6000) {
    return this.pool.querySync([...new Set(relays)], filter, { maxWait });
  }

  async fetchByIds(ids, relays = this.relays) {
    const found = new Map();
    for (let i = 0; i < ids.length; i += 20) {
      const batch = ids.slice(i, i + 20);
      const evs = await this.query({ ids: batch }, relays, 8000);
      for (const e of evs) if (batch.includes(e.id)) found.set(e.id, e);
    }
    return found;
  }

  destroy() {
    this.closeSubs();
    try { this.pool.destroy(); } catch { /* ignore */ }
  }
}
