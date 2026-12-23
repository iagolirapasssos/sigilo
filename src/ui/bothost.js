// Bots made in the app. Each bot has its own key and its own local database. A bot set to
// "run in this browser" answers while Sigilo is open here; the same bot can also be exported
// as a Node.js project and run 24 hours a day on GitHub Actions or any server.
import { getPublicKey } from 'nostr-tools/pure';
import { openStore } from '../core/db.js';
import { Messenger } from '../core/engine.js';
import { SigiloBot, cleanCommands } from '../core/bots.js';
import { newSecretKey, saveIdentity, loadIdentity, nsec } from '../core/keystore.js';
import { makeInvite } from '../core/invite.js';
import { PUBLIC_URL } from '../core/config.js';
import { Emitter } from '../core/util.js';

const dbName = (pk) => 'sigilo-bot-' + pk.slice(0, 16);

/** Fills {user}, {args}, {1}..{9}, {date} and {time} in a reply. */
export function fillTemplate(text, ctx) {
  const now = new Date();
  return String(text || '')
    .replaceAll('{user}', ctx.fromName || '')
    .replaceAll('{args}', ctx.args || '')
    .replaceAll('{date}', now.toLocaleDateString())
    .replaceAll('{time}', now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
    .replace(/\{([1-9])\}/g, (_, n) => ctx.argv?.[Number(n) - 1] ?? '');
}

export function cleanBotConfig(c) {
  const commands = (Array.isArray(c.commands) ? c.commands : []).map((x) => ({ ...x, reply: String(x.reply || '').slice(0, 2000) }));
  const clean = cleanCommands(commands).map((x) => ({ ...x, reply: commands.find((y) => y.name === x.name)?.reply || '' }));
  return {
    pubkey: c.pubkey,
    name: String(c.name || 'Bot').slice(0, 64),
    about: String(c.about || '').slice(0, 280),
    avatar: c.avatar || '',
    welcome: String(c.welcome || '').slice(0, 2000),
    commands: clean,
    runHere: !!c.runHere,
  };
}

export class BotHost extends Emitter {
  constructor(m) {
    super();
    this.m = m; // the owner's messenger, for settings (relays) and the bot list
    this.running = new Map();
  }

  async list() { return (await this.m.store.kv('bots')) || []; }

  async saveList(list) {
    await this.m.store.setKv('bots', list.map(cleanBotConfig));
    this.emit('change');
  }

  async create(config) {
    const sk = newSecretKey();
    const pubkey = getPublicKey(sk);
    const store = await openStore(dbName(pubkey));
    await saveIdentity(store, sk);
    store.close();
    const bot = cleanBotConfig({ ...config, pubkey });
    await this.saveList([...(await this.list()), bot]);
    if (bot.runHere) await this.startBot(bot);
    return bot;
  }

  async update(bot) {
    const list = (await this.list()).map((b) => (b.pubkey === bot.pubkey ? cleanBotConfig(bot) : b));
    await this.saveList(list);
    await this.stopBot(bot.pubkey);
    const fresh = list.find((b) => b.pubkey === bot.pubkey);
    if (fresh.runHere) await this.startBot(fresh);
  }

  async remove(pubkey) {
    await this.stopBot(pubkey);
    await this.saveList((await this.list()).filter((b) => b.pubkey !== pubkey));
    const store = await openStore(dbName(pubkey));
    await store.destroy();
  }

  async secret(pubkey) {
    const store = await openStore(dbName(pubkey));
    try { return nsec(await loadIdentity(store)); } finally { store.close(); }
  }

  invite(bot) { return makeInvite(PUBLIC_URL, { pubkey: bot.pubkey, name: bot.name, relays: this.m.settings.relays.slice(0, 3) }); }

  isRunning(pk) { return this.running.has(pk); }

  async startAll() {
    for (const b of await this.list()) if (b.runHere) await this.startBot(b).catch((e) => console.warn('bot', e));
  }

  async startBot(cfg) {
    if (this.running.has(cfg.pubkey)) return;
    const store = await openStore(dbName(cfg.pubkey));
    const sk = await loadIdentity(store);
    const settings = (await store.kv('settings')) || {};
    await store.setKv('settings', { ...settings, relays: this.m.settings.relays, readReceipts: false, typing: false });
    const messenger = await Messenger.open(store, sk, { autoAccept: true });
    messenger.profile = { name: cfg.name, about: cfg.about, avatar: cfg.avatar, bot: true, commands: [] };
    const bot = new SigiloBot(messenger, { welcome: cfg.welcome });
    for (const c of cfg.commands) bot.command(c, (ctx) => ctx.reply(fillTemplate(c.reply, ctx) || '…'));
    await messenger.start();
    await bot.announce();
    this.running.set(cfg.pubkey, { messenger, store, bot });
    this.emit('change');
  }

  async stopBot(pk) {
    const r = this.running.get(pk);
    if (!r) return;
    r.messenger.stop();
    r.store.close();
    this.running.delete(pk);
    this.emit('change');
  }
}
