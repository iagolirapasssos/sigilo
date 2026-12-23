// The messenger core: contacts, chats, groups, receipts, files and call signalling.
// No UI code here, so it runs in the browser and in Node tests alike.
import { getPublicKey, finalizeEvent } from 'nostr-tools/pure';
import { KIND, LIMITS, DEFAULT_RELAYS, REACTIONS, TIMER_OPTIONS } from './config.js';
import { createRumor, wrapForMany, unwrap, tagValue, tagValues, rumorRecipients } from './protocol.js';
import { Transport } from './transport.js';
import { encryptFile, chunkEvents, decryptFile, cleanFileMeta } from './attachments.js';
import { Emitter, nowSec, isHex64, clampText, safeJson, randomHex } from './util.js';
import { isRelayUrl } from './invite.js';
import { npub } from './keystore.js';
import { cleanCommands, richTags, readRich } from './bots.js';

export const DEFAULT_SETTINGS = {
  relays: DEFAULT_RELAYS,
  readReceipts: true,
  typing: true,
  lang: 'auto',
  theme: 'auto',
  turn: { urls: '', username: '', credential: '' },
  relayOnly: false,
  notifications: false,
  preview: true,
  lastOnline: 0,
};

const AVATAR_RE = /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/;
const cleanAvatar = (a) => (typeof a === 'string' && a.length <= LIMITS.AVATAR_BYTES && AVATAR_RE.test(a) ? a : '');
const cleanName = (n) => clampText(typeof n === 'string' ? n.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim() : '', LIMITS.NAME);
const RECEIPT_RANK = { delivered: 1, read: 2 };

export class Messenger extends Emitter {
  constructor(store, sk, settings, profile, opts = {}) {
    super();
    this.opts = { autoAccept: false, ...opts };
    this.store = store;
    this.sk = sk;
    this.pubkey = getPublicKey(sk);
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.profile = profile || { name: '', about: '', avatar: '' };
    this.contacts = new Map();
    this.chats = new Map();
    this.activeChat = null;
    this.visible = true;
    this.lastTyping = new Map();
    this.timers = [];
    this.transport = null;
  }

  static async open(store, sk, opts) {
    const settings = (await store.kv('settings')) || {};
    const profile = await store.kv('profile');
    const m = new Messenger(store, sk, settings, profile, opts);
    for (const c of await store.all('contacts')) m.contacts.set(c.pubkey, c);
    for (const c of await store.all('chats')) m.chats.set(c.id, c);
    return m;
  }

  /* ------------------------------------------------------------------ lifecycle */

  async start() {
    this.transport = new Transport({ relays: this.settings.relays, sk: this.sk });
    this.transport.on('status', () => this.emit('relays', this.transport.status()));
    this.transport.on('eose', () => this.emit('synced'));
    this.subscribe();
    this.timers.push(setInterval(() => this.housekeeping(), 30000));
    this.publishInboxRelays().catch(() => {});
    this.flushOutbox().catch(() => {});
    this.sweepExpired().catch(() => {});
  }

  subscribe() {
    const since = this.settings.lastOnline ? this.settings.lastOnline - LIMITS.WRAP_SKEW : undefined;
    this.transport.subscribeInbox(this.pubkey, since, (ev) => this.handleWrap(ev));
  }

  async housekeeping() {
    this.settings.lastOnline = nowSec();
    await this.store.setKv('settings', this.settings);
    await this.flushOutbox();
    await this.sweepExpired();
    await this.store.pruneSeen(Date.now() - 10 * 86400000);
    this.emit('relays', this.transport.status());
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    this.transport?.destroy();
  }

  /* ------------------------------------------------------------------ settings & profile */

  async updateSettings(patch) {
    const relaysChanged = patch.relays && JSON.stringify(patch.relays) !== JSON.stringify(this.settings.relays);
    this.settings = { ...this.settings, ...patch };
    await this.store.setKv('settings', this.settings);
    if (relaysChanged && this.transport) {
      this.transport.setRelays(this.settings.relays);
      this.subscribe();
      this.publishInboxRelays().catch(() => {});
    }
    this.emit('settings', this.settings);
  }

  async publishInboxRelays() {
    const ev = finalizeEvent({
      kind: KIND.DM_RELAYS,
      created_at: nowSec(),
      tags: this.settings.relays.map((r) => ['relay', r]),
      content: '',
    }, this.sk);
    await this.transport.publish(ev);
  }

  async setProfile(p) {
    this.profile = { name: cleanName(p.name), about: clampText(p.about || '', LIMITS.ABOUT), avatar: cleanAvatar(p.avatar) };
    if (p.bot || this.profile.bot) { this.profile.bot = true; this.profile.commands = cleanCommands(p.commands ?? this.profile.commands); }
    await this.store.setKv('profile', this.profile);
    const peers = [...this.contacts.values()].filter((c) => c.status === 'accepted').map((c) => c.pubkey);
    await this.sendProfile(peers);
    this.emit('profile', this.profile);
  }

  async sendProfile(pubkeys) {
    if (!this.transport) return;
    const rumor = createRumor({ kind: KIND.PROFILE, content: JSON.stringify(this.profile) }, this.sk);
    await this.deliver(rumor, pubkeys);
  }

  /* ------------------------------------------------------------------ names */

  displayName(pk) {
    if (!isHex64(pk)) return '';
    if (pk === this.pubkey) return this.profile.name || 'Me';
    const c = this.contacts.get(pk);
    return c?.alias || c?.name || shortKey(pk);
  }

  chatName(chat) {
    if (!chat) return '';
    if (chat.type === 'local') return chat.name;
    return chat.type === 'group' ? chat.name || 'Group' : this.displayName(chat.peer);
  }

  chatAvatar(chat) {
    if (chat.type === 'group' || chat.type === 'local') return chat.avatar || '';
    return this.contacts.get(chat.peer)?.avatar || '';
  }

  /* ------------------------------------------------------------------ contacts */

  async saveContact(c) {
    this.contacts.set(c.pubkey, c);
    await this.store.put('contacts', c);
    this.emit('contacts');
  }

  async addContact({ pubkey, name = '', relays = [] }) {
    if (!isHex64(pubkey)) throw new Error('invalid');
    if (pubkey === this.pubkey) throw new Error('self');
    const existing = this.contacts.get(pubkey);
    const c = {
      pubkey,
      name: existing?.name || cleanName(name),
      alias: existing?.alias || '',
      avatar: existing?.avatar || '',
      about: existing?.about || '',
      relays: [...new Set([...(existing?.relays || []), ...relays.filter(isRelayUrl)])].slice(0, 6),
      status: 'accepted',
      verified: existing?.verified || false,
      addedAt: existing?.addedAt || Date.now(),
    };
    await this.saveContact(c);
    const chat = await this.ensureDm(pubkey);
    if (chat.request) { chat.request = false; await this.saveChat(chat); }
    this.lookupRelays(pubkey).catch(() => {});
    await this.sendProfile([pubkey]);
    return chat;
  }

  async lookupRelays(pk) {
    const evs = await this.transport.query({ kinds: [KIND.DM_RELAYS], authors: [pk], limit: 3 });
    const latest = evs.sort((a, b) => b.created_at - a.created_at)[0];
    if (!latest) return;
    const relays = tagValues(latest, 'relay').filter(isRelayUrl).slice(0, 6);
    const c = this.contacts.get(pk);
    if (c && relays.length) { c.relays = [...new Set([...relays, ...c.relays])].slice(0, 6); await this.saveContact(c); }
  }

  async acceptRequest(chatId) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    chat.request = false;
    await this.saveChat(chat);
    if (chat.type === 'dm') {
      const c = this.contacts.get(chat.peer);
      if (c) { c.status = 'accepted'; await this.saveContact(c); }
      await this.sendProfile([chat.peer]);
      const msgs = await this.store.messages(chatId, { limit: 200 });
      const ids = msgs.filter((m) => m.from !== this.pubkey && !m.deliveredSent).map((m) => m.id);
      if (ids.length) await this.sendReceipt(chat.peer, ids, 'delivered');
    } else {
      await this.sendProfile(chat.members.filter((p) => p !== this.pubkey));
    }
    if (this.activeChat === chatId && this.visible) await this.markRead(chatId);
  }

  async setBlocked(pk, blocked) {
    const c = this.contacts.get(pk) || { pubkey: pk, name: '', alias: '', avatar: '', about: '', relays: [], verified: false, addedAt: Date.now() };
    c.status = blocked ? 'blocked' : 'accepted';
    await this.saveContact(c);
    const chat = this.chats.get('dm:' + pk);
    if (chat && !blocked) { chat.request = false; await this.saveChat(chat); }
    this.emit('chats');
  }

  async setAlias(pk, alias) {
    const c = this.contacts.get(pk);
    if (!c) return;
    c.alias = cleanName(alias);
    await this.saveContact(c);
    this.emit('chats');
  }

  async setVerified(pk, verified) {
    const c = this.contacts.get(pk);
    if (!c) return;
    c.verified = !!verified;
    await this.saveContact(c);
  }

  isBlocked(pk) { return this.contacts.get(pk)?.status === 'blocked'; }
  isAccepted(pk) { return pk === this.pubkey || this.contacts.get(pk)?.status === 'accepted'; }

  /* ------------------------------------------------------------------ chats */

  async saveChat(chat) {
    this.chats.set(chat.id, chat);
    await this.store.put('chats', chat);
    this.emit('chats');
  }

  async ensureDm(pk, request = false) {
    const id = 'dm:' + pk;
    let chat = this.chats.get(id);
    if (!chat) {
      chat = { id, type: 'dm', peer: pk, unread: 0, muted: false, pinned: false, archived: false, timer: 0, request, updatedAt: Date.now(), last: null };
      await this.saveChat(chat);
    }
    return chat;
  }

  listChats() {
    return [...this.chats.values()]
      .filter((c) => !(c.type === 'dm' && this.isBlocked(c.peer)))
      .sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
  }

  participants(chat) {
    if (chat.type === 'local') return [];
    return chat.type === 'group' ? chat.members.filter((p) => p !== this.pubkey) : [chat.peer];
  }

  messages(chatId, opts) { return this.store.messages(chatId, opts); }

  async setChatFlags(chatId, patch) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    Object.assign(chat, patch);
    await this.saveChat(chat);
  }

  async deleteChat(chatId) {
    await this.store.deleteChatMessages(chatId);
    this.chats.delete(chatId);
    await this.store.del('chats', chatId);
    this.emit('chats');
  }

  async clearChat(chatId) {
    await this.store.deleteChatMessages(chatId);
    const chat = this.chats.get(chatId);
    if (chat) { chat.last = null; chat.unread = 0; await this.saveChat(chat); }
    this.emit('reload', { chatId });
  }

  async setActiveChat(chatId) {
    this.activeChat = chatId;
    if (chatId) await this.markRead(chatId);
  }

  async markRead(chatId) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    if (chat.unread) { chat.unread = 0; await this.saveChat(chat); }
    if (chat.request || chat.type === 'local') return;
    const msgs = await this.store.messages(chatId, { limit: 100 });
    const bySender = new Map();
    for (const m of msgs) {
      if (m.from === this.pubkey || m.readSent || m.kind === 'system' || m.kind === 'call') continue;
      m.readSent = true;
      await this.store.put('messages', m);
      if (!bySender.has(m.from)) bySender.set(m.from, []);
      bySender.get(m.from).push(m.id);
    }
    if (!this.settings.readReceipts) return;
    for (const [pk, ids] of bySender) await this.sendReceipt(pk, ids, 'read');
  }

  /* ------------------------------------------------------------------ sending */

  relaysFor(pk) {
    const mine = this.settings.relays;
    if (pk === this.pubkey) return mine;
    const theirs = this.contacts.get(pk)?.relays || [];
    return [...new Set([...theirs, ...mine])].slice(0, 8);
  }

  /** Encrypts a rumor for each recipient (plus ourselves) and publishes. */
  async deliver(rumor, recipients, { ephemeral = false, expiration, includeSelf = true, msgId } = {}) {
    const wraps = wrapForMany(rumor, this.sk, recipients, { ephemeral, expiration, includeSelf });
    let delivered = 0;
    await Promise.all(wraps.map(async ({ pk, event }) => {
      await this.store.put('seen', Date.now(), event.id);
      const res = this.transport ? await this.transport.publish(event, this.relaysFor(pk)) : { ok: 0 };
      if (res.ok > 0) { if (pk !== this.pubkey) delivered++; return; }
      if (!ephemeral) await this.store.put('outbox', { id: event.id, event, pk, msgId, tries: 1, at: Date.now() });
    }));
    return { delivered, total: wraps.filter((w) => w.pk !== this.pubkey).length };
  }

  /** Sends a rumor to everyone in a chat. Local chats (the built-in bot) never leave the device. */
  async deliverChat(chat, rumor, opts = {}) {
    if (chat.type === 'local') return { delivered: 0, total: 0 };
    return this.deliver(rumor, this.participants(chat), opts);
  }

  async flushOutbox() {
    if (!this.transport) return;
    const rows = await this.store.all('outbox');
    for (const row of rows) {
      const res = await this.transport.publish(row.event, this.relaysFor(row.pk));
      if (res.ok > 0) {
        await this.store.del('outbox', row.id);
        if (row.msgId) await this.updateMessage(row.msgId, (m) => { if (m.status === 'queued' || m.status === 'sending') m.status = 'sent'; });
      } else if (Date.now() - row.at > 14 * 86400000) {
        await this.store.del('outbox', row.id);
        if (row.msgId) await this.updateMessage(row.msgId, (m) => { m.status = 'failed'; });
      }
    }
  }

  chatTags(chat, extra = []) {
    const tags = this.participants(chat).map((p) => ['p', p]);
    if (chat.type === 'group') {
      tags.push(['p', this.pubkey]);
      tags.push(['g', chat.gid]);
      if (chat.name) tags.push(['subject', chat.name]);
    }
    return [...tags, ...extra];
  }

  expirationFor(chat) {
    return chat.timer ? nowSec() + chat.timer : undefined;
  }

  canSend(chat) {
    if (!chat || chat.left) return false;
    if (chat.type === 'local') return true;
    if (chat.type === 'dm') return !this.isBlocked(chat.peer);
    return chat.members.includes(this.pubkey);
  }

  async sendText(chatId, text, { replyTo } = {}) {
    const chat = this.chats.get(chatId);
    const body = clampText((text || '').trim(), LIMITS.TEXT);
    if (!body || !this.canSend(chat)) return null;
    return this.sendChatRumor(chat, { content: body, replyTo, local: { kind: 'text', text: body } });
  }

  async sendChatRumor(chat, { content, replyTo, extraTags = [], local }) {
    const exp = this.expirationFor(chat);
    const ms = Date.now();
    const tags = this.chatTags(chat, [['ms', String(ms)], ...extraTags]);
    if (replyTo) tags.push(['e', replyTo, '', 'reply']);
    if (exp) tags.push(['expiration', String(exp)]);
    const rumor = createRumor({ kind: KIND.CHAT, content, tags, created_at: Math.floor(ms / 1000) }, this.sk);
    const msg = {
      id: rumor.id, chatId: chat.id, from: this.pubkey, ts: ms, replyTo: replyTo || null,
      status: 'sending', receipts: {}, reactions: {}, expiresAt: exp ? exp * 1000 : 0, ...local,
    };
    await this.store.put('messages', msg);
    await this.touchChat(chat, msg, false);
    this.emit('message', { chatId: chat.id, msg });
    if (chat.type === 'local') {
      msg.status = 'sent';
      await this.store.put('messages', msg);
      this.emit('message-update', { chatId: chat.id, msg });
      this.emit('local-message', { chat, msg });
      return msg;
    }
    if (chat.request) await this.acceptRequest(chat.id);
    const res = await this.deliver(rumor, this.participants(chat), { expiration: exp, msgId: msg.id });
    msg.status = res.delivered > 0 || res.total === 0 ? 'sent' : 'queued';
    await this.store.put('messages', msg);
    this.emit('message-update', { chatId: chat.id, msg });
    return msg;
  }

  /** Text with an optional card (embed) and buttons, as bots send. */
  async sendRich(chatId, { text = '', embed, buttons, replyTo } = {}) {
    const chat = this.chats.get(chatId);
    const body = clampText(String(text || '').trim(), LIMITS.TEXT);
    const extraTags = richTags({ embed, buttons });
    if (!this.canSend(chat) || (!body && !extraTags.length)) return null;
    const rich = readRich((n) => extraTags.find((t) => t[0] === n)?.[1]);
    const fallback = body || rich.embed?.title || rich.embed?.description || '';
    return this.sendChatRumor(chat, {
      content: fallback, replyTo, extraTags,
      local: { kind: 'text', text: body, embed: rich.embed, buttons: rich.buttons },
    });
  }

  /** A press on a bot's button. Goes only to the bot that sent the message. */
  async pressButton(chatId, msgId, buttonId) {
    const chat = this.chats.get(chatId);
    const msg = await this.store.get('messages', msgId);
    if (!chat || !msg || !msg.buttons?.some((b) => b.id === buttonId) || !this.canSend(chat)) return;
    if (chat.type === 'local') { this.emit('local-interaction', { chat, msg, button: buttonId }); return; }
    const tags = [['e', msgId], ['p', msg.from]];
    if (chat.type === 'group') tags.push(['g', chat.gid]);
    const rumor = createRumor({ kind: KIND.INTERACTION, content: buttonId, tags }, this.sk);
    await this.deliver(rumor, [msg.from], { includeSelf: false });
  }

  /** The built-in, on-device chat of the official bot. */
  async ensureLocalChat(id, { name, avatar = '' }) {
    let chat = this.chats.get(id);
    if (!chat) {
      chat = { id, type: 'local', name, avatar, unread: 0, muted: false, pinned: false, archived: false, timer: 0, request: false, updatedAt: Date.now(), last: null, official: true };
      await this.saveChat(chat);
      return { chat, created: true };
    }
    return { chat, created: false };
  }

  async addLocalReply(chatId, { text = '', embed, buttons, from = 'official' } = {}) {
    const chat = this.chats.get(chatId);
    if (!chat) return null;
    const tags = richTags({ embed, buttons });
    const rich = readRich((n) => tags.find((t) => t[0] === n)?.[1]);
    const msg = { id: 'local:' + randomHex(12), chatId, from, ts: Date.now(), kind: 'text', text: clampText(text, LIMITS.TEXT), embed: rich.embed, buttons: rich.buttons, receipts: {}, reactions: {}, expiresAt: 0 };
    await this.store.put('messages', msg);
    await this.touchChat(chat, msg, true);
    this.emit('message', { chatId, msg });
    return msg;
  }

  /** Encrypts and uploads a file, then sends the message that carries its key. */
  async sendFile(chatId, { bytes, name, mime, w = 0, h = 0, duration = 0, thumb = '', voice = false, caption = '' }) {
    const chat = this.chats.get(chatId);
    if (!this.canSend(chat)) return null;
    const enc = await encryptFile(bytes);
    const exp = this.expirationFor(chat);
    const events = chunkEvents(enc.chunks, exp);
    const relays = [...new Set(this.participants(chat).flatMap((p) => this.relaysFor(p)).concat(this.settings.relays))].slice(0, 8);
    let i = 0;
    const worker = async () => {
      while (i < events.length) {
        const ev = events[i++];
        const res = await this.transport.publish(ev, relays);
        if (!res.ok) throw new Error('upload-failed');
        this.emit('upload', { chatId, done: i, total: events.length });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    const meta = cleanFileMeta({
      n: name, m: mime, s: bytes.length, k: enc.key, iv: enc.iv, h: enc.hash,
      c: events.map((e) => e.id), w, hh: h, d: duration, t: thumb, voice,
    });
    const fallback = caption || `[${voice ? 'voice message' : 'file'}: ${meta.n}]`;
    const msg = await this.sendChatRumor(chat, {
      content: fallback,
      extraTags: [['file', JSON.stringify(meta)], ['caption', caption]],
      local: { kind: 'file', text: caption, file: meta },
    });
    if (msg) await this.store.put('files', new Blob([bytes], { type: meta.m }), msg.id);
    return msg;
  }

  async loadFile(msg) {
    const cached = await this.store.get('files', msg.id);
    if (cached) return cached;
    const meta = msg.file;
    const chat = this.chats.get(msg.chatId);
    const relays = [...new Set([...this.relaysFor(msg.from), ...(chat ? this.participants(chat).flatMap((p) => this.relaysFor(p)) : [])])];
    const events = await this.transport.fetchByIds(meta.c, relays);
    const bytes = await decryptFile(meta, events);
    const blob = new Blob([bytes], { type: meta.m });
    await this.store.put('files', blob, msg.id);
    return blob;
  }

  async react(chatId, msgId, reaction) {
    const chat = this.chats.get(chatId);
    if (!this.canSend(chat)) return;
    const key = reaction && REACTIONS[reaction] ? reaction : '';
    await this.updateMessage(msgId, (m) => { if (key) m.reactions[this.pubkey] = key; else delete m.reactions[this.pubkey]; });
    const rumor = createRumor({ kind: KIND.REACTION, content: key, tags: this.chatTags(chat, [['e', msgId]]) }, this.sk);
    await this.deliverChat(chat, rumor, { expiration: this.expirationFor(chat) });
  }

  async deleteForEveryone(chatId, msgId) {
    const chat = this.chats.get(chatId);
    const m = await this.store.get('messages', msgId);
    if (!m || m.from !== this.pubkey || !this.canSend(chat)) return;
    await this.applyDelete(m);
    const rumor = createRumor({ kind: KIND.DELETE, content: '', tags: this.chatTags(chat, [['e', msgId]]) }, this.sk);
    await this.deliverChat(chat, rumor);
  }

  async deleteForMe(msgId) {
    const m = await this.store.get('messages', msgId);
    if (!m) return;
    await this.store.del('messages', msgId);
    await this.store.del('files', msgId);
    this.emit('message-removed', { chatId: m.chatId, id: msgId });
  }

  async editMessage(chatId, msgId, text) {
    const chat = this.chats.get(chatId);
    const body = clampText((text || '').trim(), LIMITS.TEXT);
    const m = await this.store.get('messages', msgId);
    if (!body || !m || m.from !== this.pubkey || m.kind !== 'text' || !this.canSend(chat)) return;
    await this.updateMessage(msgId, (x) => { x.text = body; x.edited = true; });
    const rumor = createRumor({ kind: KIND.EDIT, content: body, tags: this.chatTags(chat, [['e', msgId]]) }, this.sk);
    await this.deliverChat(chat, rumor, { expiration: this.expirationFor(chat) });
  }

  async setTimer(chatId, seconds) {
    const chat = this.chats.get(chatId);
    if (!this.canSend(chat) || !TIMER_OPTIONS.includes(seconds)) return;
    if (chat.type === 'group' && !chat.admins.includes(this.pubkey)) return;
    chat.timer = seconds;
    await this.saveChat(chat);
    await this.addSystem(chat, { event: 'timer', by: this.pubkey, value: seconds });
    const rumor = createRumor({ kind: KIND.TIMER, content: String(seconds), tags: this.chatTags(chat) }, this.sk);
    await this.deliverChat(chat, rumor);
  }

  async sendTyping(chatId) {
    const chat = this.chats.get(chatId);
    if (!this.settings.typing || !this.canSend(chat) || chat.request || chat.type === 'local') return;
    const last = this.lastTyping.get(chatId) || 0;
    if (Date.now() - last < 4000) return;
    this.lastTyping.set(chatId, Date.now());
    const rumor = createRumor({ kind: KIND.TYPING, content: '', tags: this.chatTags(chat) }, this.sk);
    await this.deliver(rumor, this.participants(chat), { ephemeral: true, includeSelf: false });
  }

  async sendReceipt(pk, ids, type) {
    if (!ids.length) return;
    const rumor = createRumor({ kind: KIND.RECEIPT, content: type, tags: [['p', pk], ...ids.slice(0, 200).map((id) => ['e', id])] }, this.sk);
    await this.deliver(rumor, [pk], { includeSelf: false });
  }

  /** Call signalling: short-lived, never stored by relays. */
  async sendSignal(pubkeys, data) {
    const rumor = createRumor({ kind: KIND.SIGNAL, content: JSON.stringify(data), tags: pubkeys.map((p) => ['p', p]) }, this.sk);
    await this.deliver(rumor, pubkeys, { ephemeral: true, includeSelf: !!data.self });
  }

  /* ------------------------------------------------------------------ groups */

  async createGroup({ name, members, avatar = '' }) {
    const list = [...new Set([this.pubkey, ...members.filter((p) => isHex64(p) && this.isAccepted(p))])];
    if (list.length < 2) throw new Error('no-members');
    if (list.length > LIMITS.GROUP_MEMBERS) throw new Error('too-many');
    const gid = randomHex(16);
    const state = { name: cleanName(name) || 'Group', avatar: cleanAvatar(avatar), members: list, admins: [this.pubkey], version: 1, ttl: 0 };
    const chat = {
      id: 'g:' + gid, gid, type: 'group', ...state, createdBy: this.pubkey, unread: 0, muted: false, pinned: false,
      archived: false, timer: 0, request: false, updatedAt: Date.now(), last: null, controlId: '',
    };
    await this.saveChat(chat);
    await this.addSystem(chat, { event: 'created', by: this.pubkey, value: chat.name });
    await this.sendGroupControl(chat, 'create', list);
    await this.shareProfileInGroup(chat, list);
    await this.replayOrphans(gid);
    return chat;
  }

  /** Group members who are not my contacts still need my name and photo to see who is talking. */
  async shareProfileInGroup(chat, members) {
    const others = members.filter((p) => p !== this.pubkey && !this.isAccepted(p));
    if (others.length && !chat.request) await this.sendProfile(others);
  }

  async sendGroupControl(chat, action, recipients, extra = {}) {
    const body = action === 'leave' ? { action } : {
      action, name: chat.name, avatar: chat.avatar, members: chat.members, admins: chat.admins, version: chat.version, ttl: chat.timer || 0, ...extra,
    };
    const rumor = createRumor({ kind: KIND.GROUP, content: JSON.stringify(body), tags: [['g', chat.gid], ...recipients.filter((p) => p !== this.pubkey).map((p) => ['p', p])] }, this.sk);
    chat.controlId = rumor.id;
    await this.saveChat(chat);
    await this.deliver(rumor, recipients.filter((p) => p !== this.pubkey));
  }

  async updateGroup(chatId, patch) {
    const chat = this.chats.get(chatId);
    if (!chat || chat.type !== 'group' || !chat.admins.includes(this.pubkey) || chat.left) throw new Error('not-admin');
    const before = { ...chat, members: [...chat.members], admins: [...chat.admins] };
    if (patch.name !== undefined) chat.name = cleanName(patch.name) || chat.name;
    if (patch.avatar !== undefined) chat.avatar = cleanAvatar(patch.avatar);
    if (patch.add) {
      const add = patch.add.filter((p) => isHex64(p) && this.isAccepted(p));
      chat.members = [...new Set([...chat.members, ...add])].slice(0, LIMITS.GROUP_MEMBERS);
    }
    if (patch.remove) {
      chat.members = chat.members.filter((p) => !patch.remove.includes(p) || p === this.pubkey);
      chat.admins = chat.admins.filter((p) => chat.members.includes(p));
    }
    if (patch.admin) {
      const { pubkey, on } = patch.admin;
      if (chat.members.includes(pubkey)) chat.admins = on ? [...new Set([...chat.admins, pubkey])] : chat.admins.filter((p) => p !== pubkey || p === this.pubkey);
    }
    chat.version = (chat.version || 1) + 1;
    await this.saveChat(chat);
    await this.describeGroupChange(chat, before, chat, this.pubkey);
    await this.shareProfileInGroup(chat, chat.members.filter((p) => !before.members.includes(p)));
    // Removed members also get the update so they know they are out.
    const recipients = [...new Set([...before.members, ...chat.members])];
    await this.sendGroupControl(chat, 'update', recipients);
  }

  async leaveGroup(chatId) {
    const chat = this.chats.get(chatId);
    if (!chat || chat.type !== 'group' || chat.left) return;
    const others = chat.members.filter((p) => p !== this.pubkey);
    await this.sendGroupControl(chat, 'leave', others);
    chat.members = others;
    chat.admins = chat.admins.filter((p) => p !== this.pubkey);
    chat.left = true;
    await this.saveChat(chat);
    await this.addSystem(chat, { event: 'left', by: this.pubkey });
  }

  async replayOrphans(gid) {
    const list = (await this.store.kv('orphan:' + gid)) || [];
    if (!list.length) return;
    await this.store.del('kv', 'orphan:' + gid);
    for (const rumor of list.sort((a, b) => a.created_at - b.created_at)) await this.handleRumor(rumor);
  }

  async keepOrphan(gid, rumor) {
    const list = (await this.store.kv('orphan:' + gid)) || [];
    if (list.length < 500) { list.push(rumor); await this.store.setKv('orphan:' + gid, list); }
  }

  async describeGroupChange(chat, before, after, by) {
    if (before.name !== after.name) await this.addSystem(chat, { event: 'renamed', by, value: after.name });
    for (const p of after.members.filter((x) => !before.members.includes(x))) await this.addSystem(chat, { event: 'added', by, target: p });
    for (const p of before.members.filter((x) => !after.members.includes(x))) await this.addSystem(chat, { event: 'removed', by, target: p });
    for (const p of after.admins.filter((x) => !before.admins.includes(x))) await this.addSystem(chat, { event: 'admin', by, target: p });
    if (before.avatar !== after.avatar) await this.addSystem(chat, { event: 'photo', by });
  }

  /* ------------------------------------------------------------------ local records */

  async addSystem(chat, info) {
    const msg = { id: 'sys:' + randomHex(12), chatId: chat.id, from: info.by || '', ts: Date.now(), kind: 'system', info, receipts: {}, reactions: {}, expiresAt: 0 };
    await this.store.put('messages', msg);
    this.emit('message', { chatId: chat.id, msg });
    return msg;
  }

  async addCallLog(chatId, info) {
    const chat = this.chats.get(chatId);
    if (!chat) return null;
    const msg = { id: 'call:' + info.callId + ':' + (info.missed ? 'm' : 'c'), chatId, from: info.outgoing ? this.pubkey : info.from, ts: info.ts || Date.now(), kind: 'call', info, receipts: {}, reactions: {}, expiresAt: 0 };
    if (await this.store.get('messages', msg.id)) return null;
    await this.store.put('messages', msg);
    await this.touchChat(chat, msg, info.missed && !info.outgoing);
    this.emit('message', { chatId, msg });
    return msg;
  }

  async touchChat(chat, msg, countUnread) {
    if (!chat.last || msg.ts >= chat.last.ts) {
      chat.last = { id: msg.id, ts: msg.ts, from: msg.from, kind: msg.kind, text: msg.text || '', embed: msg.embed?.title || msg.embed?.description?.slice(0, 80) || '', file: msg.file ? { n: msg.file.n, m: msg.file.m, voice: msg.file.voice } : null, info: msg.info || null };
      chat.updatedAt = Math.max(chat.updatedAt || 0, msg.ts);
    }
    if (countUnread && !(this.activeChat === chat.id && this.visible)) chat.unread = (chat.unread || 0) + 1;
    await this.saveChat(chat);
  }

  async updateMessage(id, fn) {
    const m = await this.store.get('messages', id);
    if (!m) return null;
    fn(m);
    await this.store.put('messages', m);
    this.emit('message-update', { chatId: m.chatId, msg: m });
    return m;
  }

  async applyDelete(m) {
    m.deleted = true; m.text = ''; m.file = null; m.reactions = {};
    await this.store.put('messages', m);
    await this.store.del('files', m.id);
    this.emit('message-update', { chatId: m.chatId, msg: m });
    const chat = this.chats.get(m.chatId);
    if (chat?.last?.id === m.id) { chat.last = { ...chat.last, text: '', file: null, deleted: true }; await this.saveChat(chat); }
  }

  async sweepExpired() {
    const now = Date.now();
    for (const m of await this.store.expired(now)) {
      await this.store.del('messages', m.id);
      await this.store.del('files', m.id);
      this.emit('message-removed', { chatId: m.chatId, id: m.id });
    }
  }

  /* ------------------------------------------------------------------ receiving */

  async handleWrap(wrap) {
    if (await this.store.get('seen', wrap.id)) return;
    await this.store.put('seen', Date.now(), wrap.id);
    let rumor;
    try { rumor = unwrap(wrap, this.sk); } catch { return; }
    try { await this.handleRumor(rumor); } catch (e) { console.warn('rumor failed', e); }
  }

  /** Works out which chat a rumor belongs to and checks the sender may post there. */
  resolveChat(rumor) {
    const from = rumor.pubkey;
    const gid = tagValue(rumor, 'g');
    if (gid) {
      if (!/^[0-9a-f]{32}$/.test(gid)) return { invalid: true };
      const chat = this.chats.get('g:' + gid);
      if (!chat) return { orphan: gid };
      if (from !== this.pubkey && !chat.members.includes(from)) return { invalid: true };
      return { chat };
    }
    let peer = from;
    if (from === this.pubkey) {
      peer = rumorRecipients(rumor).find((p) => p !== this.pubkey);
      if (!peer) return { invalid: true };
    }
    return { peer, chat: this.chats.get('dm:' + peer) };
  }

  msgTs(rumor) {
    const ms = Number(tagValue(rumor, 'ms'));
    if (Number.isFinite(ms) && Math.floor(ms / 1000) === rumor.created_at) return ms;
    return rumor.created_at * 1000;
  }

  async handleRumor(rumor) {
    const from = rumor.pubkey;
    if (this.isBlocked(from)) return;
    const self = from === this.pubkey;
    const exp = Number(tagValue(rumor, 'expiration')) || 0;
    if (exp && exp * 1000 < Date.now()) return;

    switch (rumor.kind) {
      case KIND.CHAT: return this.onChat(rumor, self, exp);
      case KIND.RECEIPT: return this.onReceipt(rumor, self);
      case KIND.REACTION: return this.onReaction(rumor);
      case KIND.DELETE: return this.onDelete(rumor);
      case KIND.EDIT: return this.onEdit(rumor);
      case KIND.TIMER: return this.onTimer(rumor);
      case KIND.PROFILE: return this.onProfile(rumor, self);
      case KIND.GROUP: return this.onGroup(rumor, self);
      case KIND.TYPING: return this.onTyping(rumor, self);
      case KIND.SIGNAL: return this.onSignal(rumor, self);
      case KIND.INTERACTION: return this.onInteraction(rumor, self);
      default: return undefined;
    }
  }

  async onChat(rumor, self, exp) {
    const r = this.resolveChat(rumor);
    if (r.invalid) return;
    if (r.orphan) return this.keepOrphan(r.orphan, rumor);
    let chat = r.chat;
    if (!chat) {
      if (!self && this.opts.autoAccept && !this.isBlocked(r.peer)) {
        // Bots accept everyone who writes to them.
        const known = this.contacts.get(r.peer);
        await this.saveContact({ pubkey: r.peer, name: known?.name || '', alias: '', avatar: known?.avatar || '', about: known?.about || '', relays: known?.relays || [], status: 'accepted', verified: false, addedAt: Date.now() });
        chat = await this.ensureDm(r.peer, false);
        await this.sendProfile([r.peer]);
        this.emit('new-contact', { pubkey: r.peer });
      } else {
        if (!self && !this.contacts.has(r.peer)) {
          await this.saveContact({ pubkey: r.peer, name: '', alias: '', avatar: '', about: '', relays: [], status: 'request', verified: false, addedAt: Date.now() });
        }
        chat = await this.ensureDm(r.peer, !self && !this.isAccepted(r.peer));
      }
    }
    if (await this.store.get('messages', rumor.id)) return;
    const fileTag = tagValue(rumor, 'file');
    const file = fileTag ? cleanFileMeta(safeJson(fileTag)) : null;
    const replyTo = rumor.tags.find((t) => t[0] === 'e')?.[1];
    const msg = {
      id: rumor.id, chatId: chat.id, from: rumor.pubkey, ts: this.msgTs(rumor),
      kind: file ? 'file' : 'text',
      text: file ? clampText(tagValue(rumor, 'caption') ?? '', LIMITS.TEXT) : clampText(rumor.content, LIMITS.TEXT),
      file, replyTo: isHex64(replyTo) ? replyTo : null,
      ...readRich((n) => tagValue(rumor, n)),
      status: self ? 'sent' : undefined, receipts: {}, reactions: {}, expiresAt: exp ? exp * 1000 : 0,
    };
    await this.store.put('messages', msg);
    await this.touchChat(chat, msg, !self);
    this.emit('message', { chatId: chat.id, msg });
    if (self) return;
    if (!chat.muted && !chat.request) this.emit('notify', { chat, msg });
    if (!chat.request && this.isAccepted(rumor.pubkey)) {
      msg.deliveredSent = true;
      await this.store.put('messages', msg);
      await this.sendReceipt(rumor.pubkey, [msg.id], 'delivered');
      if (this.activeChat === chat.id && this.visible) await this.markRead(chat.id);
    }
  }

  async onReceipt(rumor, self) {
    if (self) return;
    const type = rumor.content;
    if (!RECEIPT_RANK[type]) return;
    for (const id of tagValues(rumor, 'e').filter(isHex64).slice(0, 200)) {
      const m = await this.store.get('messages', id);
      if (!m || m.from !== this.pubkey) continue;
      const chat = this.chats.get(m.chatId);
      if (!chat || !this.participants(chat).includes(rumor.pubkey)) continue;
      if ((RECEIPT_RANK[m.receipts[rumor.pubkey]] || 0) >= RECEIPT_RANK[type]) continue;
      m.receipts[rumor.pubkey] = type;
      if (m.status === 'queued' || m.status === 'sending') m.status = 'sent';
      await this.store.put('messages', m);
      this.emit('message-update', { chatId: m.chatId, msg: m });
    }
  }

  async targetMessage(rumor) {
    const id = tagValue(rumor, 'e');
    if (!isHex64(id)) return null;
    const m = await this.store.get('messages', id);
    if (!m) return null;
    const r = this.resolveChat(rumor);
    if (r.invalid || !r.chat || r.chat.id !== m.chatId) return null;
    return m;
  }

  async onReaction(rumor) {
    const m = await this.targetMessage(rumor);
    if (!m || m.deleted) return;
    const key = REACTIONS[rumor.content] ? rumor.content : '';
    if (key) m.reactions[rumor.pubkey] = key; else delete m.reactions[rumor.pubkey];
    await this.store.put('messages', m);
    this.emit('message-update', { chatId: m.chatId, msg: m });
  }

  async onDelete(rumor) {
    const m = await this.targetMessage(rumor);
    if (m && m.from === rumor.pubkey) await this.applyDelete(m);
  }

  async onEdit(rumor) {
    const m = await this.targetMessage(rumor);
    if (!m || m.from !== rumor.pubkey || m.kind !== 'text' || m.deleted) return;
    m.text = clampText(rumor.content, LIMITS.TEXT);
    m.edited = true;
    await this.store.put('messages', m);
    this.emit('message-update', { chatId: m.chatId, msg: m });
  }

  async onTimer(rumor) {
    const r = this.resolveChat(rumor);
    const chat = r.chat;
    if (!chat || r.invalid) return;
    const seconds = Number(rumor.content);
    if (!TIMER_OPTIONS.includes(seconds)) return;
    if (chat.type === 'group' && !chat.admins.includes(rumor.pubkey)) return;
    if (chat.timer === seconds) return;
    chat.timer = seconds;
    await this.saveChat(chat);
    await this.addSystem(chat, { event: 'timer', by: rumor.pubkey, value: seconds });
  }

  async onProfile(rumor, self) {
    const p = safeJson(rumor.content, {}) || {};
    if (self) {
      this.profile = { name: cleanName(p.name), about: clampText(p.about || '', LIMITS.ABOUT), avatar: cleanAvatar(p.avatar) };
      if (p.bot) { this.profile.bot = true; this.profile.commands = cleanCommands(p.commands); }
      await this.store.setKv('profile', this.profile);
      this.emit('profile', this.profile);
      return;
    }
    // Profiles from strangers are kept (not shown) so a later message request has a name.
    const c = this.contacts.get(rumor.pubkey);
    const next = c || { pubkey: rumor.pubkey, alias: '', relays: [], status: 'stranger', verified: false, addedAt: Date.now() };
    if ((next.profileAt || 0) > rumor.created_at) return;
    next.name = cleanName(p.name);
    next.about = clampText(p.about || '', LIMITS.ABOUT);
    next.avatar = cleanAvatar(p.avatar);
    next.bot = !!p.bot;
    next.commands = p.bot ? cleanCommands(p.commands) : [];
    next.profileAt = rumor.created_at;
    const greetNew = this.opts.autoAccept && next.status !== 'accepted' && next.status !== 'blocked';
    if (greetNew) next.status = 'accepted';
    await this.saveContact(next);
    if (greetNew) {
      // Someone added the bot: answer with the bot's profile and command list.
      await this.ensureDm(next.pubkey, false);
      await this.sendProfile([next.pubkey]);
      this.emit('new-contact', { pubkey: next.pubkey });
    }
    this.emit('chats');
  }

  async onGroup(rumor, self) {
    const gid = tagValue(rumor, 'g');
    if (!/^[0-9a-f]{32}$/.test(gid || '')) return;
    const body = safeJson(rumor.content);
    if (!body || typeof body !== 'object') return;
    const from = rumor.pubkey;
    const id = 'g:' + gid;
    let chat = this.chats.get(id);

    if (body.action === 'leave') {
      if (!chat || !chat.members.includes(from)) return;
      chat.members = chat.members.filter((p) => p !== from);
      chat.admins = chat.admins.filter((p) => p !== from);
      if (!chat.admins.length && chat.members.length) chat.admins = [[...chat.members].sort()[0]];
      await this.saveChat(chat);
      await this.addSystem(chat, { event: 'left', by: from });
      return;
    }
    if (body.action !== 'create' && body.action !== 'update') return;
    const members = Array.isArray(body.members) ? [...new Set(body.members.filter(isHex64))].slice(0, LIMITS.GROUP_MEMBERS) : [];
    const admins = Array.isArray(body.admins) ? body.admins.filter((p) => members.includes(p)) : [];
    const version = Number.isInteger(body.version) ? body.version : 0;
    if (!members.includes(from) && body.action === 'create') return;
    const state = {
      name: cleanName(body.name) || 'Group', avatar: cleanAvatar(body.avatar), members,
      admins: admins.length ? admins : [from], version,
    };

    if (!chat) {
      if (!members.includes(this.pubkey) && !self) return;
      // Only the creator's own "create" or a later admin update can found the chat locally.
      if (!admins.includes(from)) return;
      chat = {
        id, gid, type: 'group', ...state, createdBy: from, unread: 0, muted: false, pinned: false, archived: false,
        timer: TIMER_OPTIONS.includes(body.ttl) ? body.ttl : 0,
        request: !self && !this.isAccepted(from) && !this.opts.autoAccept, updatedAt: this.msgTs(rumor), last: null, controlId: rumor.id,
        left: !members.includes(this.pubkey),
      };
      await this.saveChat(chat);
      await this.addSystem(chat, { event: 'created', by: from, value: chat.name });
      if (!members.includes(this.pubkey)) await this.addSystem(chat, { event: 'removed', by: from, target: this.pubkey });
      else await this.shareProfileInGroup(chat, members);
      await this.replayOrphans(gid);
      return;
    }
    if (!chat.admins.includes(from)) return;
    if (version < chat.version || (version === chat.version && rumor.id <= (chat.controlId || ''))) return;
    const before = { ...chat, members: [...chat.members], admins: [...chat.admins] };
    Object.assign(chat, state, { controlId: rumor.id });
    if (TIMER_OPTIONS.includes(body.ttl)) chat.timer = body.ttl;
    chat.left = !members.includes(this.pubkey);
    await this.saveChat(chat);
    await this.describeGroupChange(chat, before, chat, from);
    if (!chat.left) await this.shareProfileInGroup(chat, members.filter((p) => !before.members.includes(p)));
  }

  async onInteraction(rumor, self) {
    if (self) return;
    const msgId = tagValue(rumor, 'e');
    if (!isHex64(msgId)) return;
    const m = await this.store.get('messages', msgId);
    if (!m || m.from !== this.pubkey || !m.buttons?.some((b) => b.id === rumor.content)) return;
    const r = this.resolveChat(rumor);
    if (r.invalid || !r.chat || r.chat.id !== m.chatId) return;
    this.emit('interaction', { chatId: m.chatId, from: rumor.pubkey, msgId, button: rumor.content });
  }

  onTyping(rumor, self) {
    if (self || !rumor.ephemeral || nowSec() - rumor.created_at > 15) return;
    const r = this.resolveChat(rumor);
    if (!r.chat || r.invalid || r.chat.request) return;
    this.emit('typing', { chatId: r.chat.id, from: rumor.pubkey });
  }

  onSignal(rumor, self) {
    if (!rumor.ephemeral || Math.abs(nowSec() - rumor.created_at) > LIMITS.SIGNAL_MAX_AGE) return;
    const data = safeJson(rumor.content);
    if (!data || typeof data !== 'object' || typeof data.t !== 'string' || typeof data.call !== 'string') return;
    if (typeof data.chat !== 'string') return;
    const chat = this.chats.get(data.chat.startsWith('dm:') && !self ? 'dm:' + rumor.pubkey : data.chat);
    if (!chat || chat.request) return;
    if (!self && !this.participants(chat).includes(rumor.pubkey)) return;
    if (chat.type === 'dm' && !self && !this.isAccepted(rumor.pubkey)) return;
    this.emit('signal', { from: rumor.pubkey, self, chatId: chat.id, data, at: rumor.created_at });
  }
}

export function shortKey(pk) {
  const n = npub(pk);
  return n.slice(0, 10) + '…' + n.slice(-4);
}
