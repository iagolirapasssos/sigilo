// A small file-backed store with the same methods as the browser's IndexedDB store,
// so the messenger core runs unchanged in Node.js. Messages are trimmed to the newest 2000.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const KEY_PATH = { contacts: 'pubkey', chats: 'id', messages: 'id', outbox: 'id', calls: 'id' };
const PERSIST = ['kv', 'contacts', 'chats', 'messages', 'seen', 'outbox'];

export class JsonStore {
  constructor(file) {
    this.file = file;
    this.data = {};
    for (const s of [...PERSIST, 'files', 'calls']) this.data[s] = new Map();
    if (file && existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      for (const s of PERSIST) this.data[s] = new Map(Object.entries(raw[s] || {}));
    }
    this.timer = null;
  }

  static async open(file) { return new JsonStore(file); }

  save() {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 500);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.file) return;
    const msgs = [...this.data.messages.values()].sort((a, b) => b.ts - a.ts).slice(0, 2000);
    this.data.messages = new Map(msgs.map((m) => [m.id, m]));
    const out = {};
    for (const s of PERSIST) out[s] = Object.fromEntries(this.data[s]);
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify(out));
    renameSync(this.file + '.tmp', this.file);
  }

  async get(store, key) { return clone(this.data[store].get(key)); }
  async put(store, value, key) {
    const k = key ?? value[KEY_PATH[store]];
    this.data[store].set(k, store === 'files' ? value : clone(value));
    if (store !== 'files') this.save();
  }
  async del(store, key) { this.data[store].delete(key); this.save(); }
  async all(store) { return [...this.data[store].values()].map(clone); }
  async kv(key) { return this.get('kv', key); }
  async setKv(key, value) { return this.put('kv', value, key); }

  async messages(chatId, { before = Infinity, limit = 60 } = {}) {
    return [...this.data.messages.values()].filter((m) => m.chatId === chatId && m.ts < before)
      .sort((a, b) => a.ts - b.ts).slice(-limit).map(clone);
  }

  async deleteChatMessages(chatId) {
    for (const [id, m] of this.data.messages) if (m.chatId === chatId) { this.data.messages.delete(id); this.data.files.delete(id); }
    this.save();
  }

  async expired(now) { return [...this.data.messages.values()].filter((m) => m.expiresAt && m.expiresAt <= now).map(clone); }

  async pruneSeen(olderThan) {
    for (const [k, v] of this.data.seen) if (v < olderThan) this.data.seen.delete(k);
    this.save();
  }

  close() { this.flush(); }
  async destroy() { this.data = {}; }
}

function clone(v) { return v === undefined ? undefined : (v instanceof Uint8Array || (typeof Blob !== 'undefined' && v instanceof Blob)) ? v : structuredClone(v); }
