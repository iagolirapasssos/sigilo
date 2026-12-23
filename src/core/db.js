// Local storage (IndexedDB). Everything stays on this device.
import { openDB, deleteDB } from 'idb';

const VERSION = 1;

export async function openStore(name = 'sigilo') {
  const db = await openDB(name, VERSION, {
    upgrade(d) {
      d.createObjectStore('kv');
      d.createObjectStore('contacts', { keyPath: 'pubkey' });
      d.createObjectStore('chats', { keyPath: 'id' });
      const m = d.createObjectStore('messages', { keyPath: 'id' });
      m.createIndex('chat', ['chatId', 'ts']);
      m.createIndex('expires', 'expiresAt');
      d.createObjectStore('files'); // decrypted attachment blobs, key = message id
      d.createObjectStore('seen'); // processed wrap ids -> timestamp
      d.createObjectStore('outbox', { keyPath: 'id' });
      d.createObjectStore('calls', { keyPath: 'id' });
    },
  });
  return new Store(db, name);
}

export class Store {
  constructor(db, name) { this.db = db; this.name = name; }
  get(store, key) { return this.db.get(store, key); }
  put(store, value, key) { return this.db.put(store, value, key); }
  del(store, key) { return this.db.delete(store, key); }
  all(store) { return this.db.getAll(store); }
  kv(key) { return this.db.get('kv', key); }
  setKv(key, value) { return this.db.put('kv', value, key); }

  async messages(chatId, { before = Infinity, limit = 60 } = {}) {
    const range = IDBKeyRange.bound([chatId, 0], [chatId, before], false, true);
    const out = [];
    let cursor = await this.db.transaction('messages').store.index('chat').openCursor(range, 'prev');
    while (cursor && out.length < limit) {
      out.push(cursor.value);
      cursor = await cursor.continue();
    }
    return out.reverse();
  }

  async deleteChatMessages(chatId) {
    const tx = this.db.transaction(['messages', 'files'], 'readwrite');
    const range = IDBKeyRange.bound([chatId, 0], [chatId, Infinity]);
    let cursor = await tx.objectStore('messages').index('chat').openCursor(range);
    while (cursor) {
      tx.objectStore('files').delete(cursor.value.id);
      cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  }

  async expired(now) {
    return this.db.getAllFromIndex('messages', 'expires', IDBKeyRange.bound(1, now));
  }

  async pruneSeen(olderThan) {
    const tx = this.db.transaction('seen', 'readwrite');
    let cursor = await tx.store.openCursor();
    while (cursor) {
      if (cursor.value < olderThan) cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  }

  close() { this.db.close(); }
  async destroy() { this.db.close(); await deleteDB(this.name); }
}
