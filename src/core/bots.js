// Bots, as in Discord: a bot is an ordinary Sigilo account that says it is a bot and lists
// its commands in its (encrypted) profile. People talk to it in a private chat or add it to
// groups. Commands start with "/" (or "\"). Bots can answer with cards (embeds) and buttons.
// Everything stays end-to-end encrypted: the bot is just another member of the chat.
import { LIMITS } from './config.js';
import { clampText, safeJson } from './util.js';

const NAME_RE = /^[a-z0-9_-]{1,32}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

export function cleanCommands(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== 'object' || !NAME_RE.test(c.name || '')) continue;
    if (out.some((x) => x.name === c.name)) continue;
    out.push({
      name: c.name,
      description: clampText(String(c.description || ''), 100),
      options: Array.isArray(c.options) ? c.options.slice(0, 10).filter((o) => o && NAME_RE.test(o.name || '')).map((o) => ({
        name: o.name, description: clampText(String(o.description || ''), 100), required: !!o.required,
      })) : [],
    });
    if (out.length >= LIMITS.BOT_COMMANDS) break;
  }
  return out;
}

export function cleanEmbed(e) {
  if (!e || typeof e !== 'object') return null;
  const str = (v, n) => (typeof v === 'string' ? clampText(v, n) : '');
  const embed = {
    title: str(e.title, 200),
    description: str(e.description, 2000),
    color: COLOR_RE.test(e.color || '') ? e.color : '',
    footer: str(e.footer, 200),
    fields: Array.isArray(e.fields) ? e.fields.slice(0, 15).map((f) => ({ name: str(f?.name, 100), value: str(f?.value, 500), inline: !!f?.inline })).filter((f) => f.name || f.value) : [],
  };
  return embed.title || embed.description || embed.fields.length ? embed : null;
}

export function cleanButtons(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, LIMITS.BUTTONS).filter((b) => b && NAME_RE.test(b.id || '') && typeof b.label === 'string' && b.label.trim()).map((b) => ({
    id: b.id,
    label: clampText(b.label.trim(), 40),
    style: ['primary', 'danger', 'default'].includes(b.style) ? b.style : 'default',
    icon: /^[a-z0-9_]{1,40}$/.test(b.icon || '') ? b.icon : '',
  }));
}

export const richTags = ({ embed, buttons }) => {
  const tags = [];
  const e = cleanEmbed(embed);
  const b = cleanButtons(buttons);
  if (e) tags.push(['embed', JSON.stringify(e)]);
  if (b.length) tags.push(['buttons', JSON.stringify(b)]);
  return tags;
};

export function readRich(tagValue) {
  return {
    embed: cleanEmbed(safeJson(tagValue('embed'))),
    buttons: cleanButtons(safeJson(tagValue('buttons'))),
  };
}

/** Splits "/name arg1 "two words"" into { name, args, argv }. Accepts "/" or "\" as the prefix. */
export function parseCommand(text) {
  const m = /^[/\\]([a-z0-9_-]{1,32})(?:@\S+)?(?:\s+([\s\S]*))?$/i.exec((text || '').trim());
  if (!m) return null;
  const args = (m[2] || '').trim();
  const argv = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let x;
  while ((x = re.exec(args))) argv.push(x[1] ?? x[2] ?? x[3]);
  return { name: m[1].toLowerCase(), args, argv };
}

/** Maps positional words to the command's options; the last option takes the rest of the line. */
export function optionsFor(command, parsed) {
  const opts = {};
  const defs = command?.options || [];
  defs.forEach((o, i) => {
    if (i === defs.length - 1) opts[o.name] = parsed.argv.slice(i).join(' ');
    else opts[o.name] = parsed.argv[i] ?? '';
  });
  return opts;
}

/**
 * Turns a Messenger into a bot. Works the same in a browser tab and in Node.js.
 *   const bot = new SigiloBot(messenger, { commands: [...] });
 *   bot.command({ name: 'ping', description: 'Answers pong' }, (ctx) => ctx.reply('pong'));
 */
export class SigiloBot {
  constructor(messenger, { welcome = '' } = {}) {
    this.m = messenger;
    this.welcome = welcome;
    this.handlers = new Map();
    this.buttonHandlers = [];
    this.messageHandlers = [];
    this.commands = [];
    messenger.on('message', ({ chatId, msg }) => this.onMessage(chatId, msg).catch((e) => console.warn('bot:', e)));
    messenger.on('interaction', (i) => this.onInteraction(i).catch((e) => console.warn('bot:', e)));
    messenger.on('new-contact', ({ pubkey }) => this.greet(pubkey).catch(() => {}));
  }

  command(def, handler) {
    const [clean] = cleanCommands([def]);
    if (!clean) throw new Error('invalid command name: ' + def?.name);
    this.commands = [...this.commands.filter((c) => c.name !== clean.name), clean];
    this.handlers.set(clean.name, { def: clean, handler });
    return this;
  }

  onButton(handler) { this.buttonHandlers.push(handler); return this; }
  onText(handler) { this.messageHandlers.push(handler); return this; }

  /** Publishes the bot flag and command list to everyone the bot knows. */
  async announce() {
    const p = { ...this.m.profile, bot: true, commands: this.commands };
    this.m.profile = p;
    await this.m.store.setKv('profile', p);
    const peers = [...this.m.contacts.values()].filter((c) => c.status === 'accepted').map((c) => c.pubkey);
    if (peers.length) await this.m.sendProfile(peers);
  }

  async greet(pubkey) {
    if (!this.welcome) return;
    const chat = this.m.chats.get('dm:' + pubkey);
    if (chat) await this.m.sendRich(chat.id, { text: this.welcome });
  }

  ctx(chatId, msg, extra = {}) {
    const chat = this.m.chats.get(chatId);
    return {
      bot: this,
      messenger: this.m,
      chat,
      chatId,
      isGroup: chat?.type === 'group',
      from: msg?.from || extra.from,
      fromName: this.m.displayName(msg?.from || extra.from),
      message: msg,
      text: msg?.text || '',
      ...extra,
      reply: (content) => this.m.sendRich(chatId, typeof content === 'string' ? { text: content } : content),
      react: (key) => (msg ? this.m.react(chatId, msg.id, key) : null),
    };
  }

  async onMessage(chatId, msg) {
    if (msg.from === this.m.pubkey || msg.kind !== 'text' || msg.deleted) return;
    const parsed = parseCommand(msg.text);
    if (parsed && this.handlers.has(parsed.name)) {
      const { def, handler } = this.handlers.get(parsed.name);
      await handler(this.ctx(chatId, msg, { command: parsed.name, args: parsed.args, argv: parsed.argv, options: optionsFor(def, parsed) }));
      return;
    }
    if (parsed && this.m.chats.get(chatId)?.type !== 'group') {
      await this.m.sendRich(chatId, { text: `Unknown command /${parsed.name}. Type / to see the commands.` });
      return;
    }
    for (const h of this.messageHandlers) await h(this.ctx(chatId, msg));
  }

  async onInteraction({ chatId, from, msgId, button }) {
    const msg = await this.m.store.get('messages', msgId);
    for (const h of this.buttonHandlers) await h(this.ctx(chatId, msg, { from, button, fromName: this.m.displayName(from) }));
  }
}
