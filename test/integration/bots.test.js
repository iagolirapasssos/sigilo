import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sigilo-bots-'));
import { startRelay } from '../relay.mjs';
import { client, waitFor, lastMsgs } from '../helpers.js';
import { createBot, newBotKey } from '../../bot/index.js';
import { parseCommand, optionsFor, cleanCommands, cleanButtons } from '../../src/core/bots.js';

let relay; const stops = [];
beforeAll(async () => { relay = await startRelay(0); });
afterAll(async () => { for (const s of stops) s(); await relay.close(); rmSync(dir, { recursive: true, force: true }); });

describe('command parsing', () => {
  it('accepts / and \\ and quoted words', () => {
    expect(parseCommand('/poll "Vamos ao cinema?" hoje')).toEqual({ name: 'poll', args: '"Vamos ao cinema?" hoje', argv: ['Vamos ao cinema?', 'hoje'] });
    expect(parseCommand('\\Ping')).toEqual({ name: 'ping', args: '', argv: [] });
    expect(parseCommand('hello /ping')).toBeNull();
    const cmd = cleanCommands([{ name: 'remind', options: [{ name: 'when' }, { name: 'text' }] }])[0];
    expect(optionsFor(cmd, parseCommand('/remind 10min buy bread'))).toEqual({ when: '10min', text: 'buy bread' });
  });
  it('drops unsafe command names and buttons', () => {
    expect(cleanCommands([{ name: 'ok' }, { name: 'Bad Name' }, { name: '<script>' }]).map((c) => c.name)).toEqual(['ok']);
    expect(cleanButtons([{ id: 'a', label: 'A' }, { id: 'b c', label: 'x' }, { id: 'z', label: '' }])).toHaveLength(1);
  });
});

describe('bots', () => {
  it('answers commands in a private chat, with cards and buttons', async () => {
    const bot = await createBot({ secretKey: newBotKey(), name: 'Ping Bot', relays: [relay.url], dataFile: join(dir, 'bot-a.json'), welcome: 'Hi!' });
    bot.command({ name: 'ping', description: 'Answers pong' }, (ctx) => ctx.reply('pong'));
    bot.command({ name: 'poll', description: 'Poll', options: [{ name: 'question' }] }, (ctx) => ctx.reply({
      embed: { title: 'Poll', description: ctx.options.question }, buttons: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }],
    }));
    let pressed = null;
    bot.onButton((ctx) => { pressed = { who: ctx.from, button: ctx.button }; return ctx.reply(`vote: ${ctx.button}`); });
    await bot.start();
    stops.push(() => bot.stop());

    const user = await client(relay.url, { name: 'Ana' });
    stops.push(() => user.stop());
    const chat = await user.addContact({ pubkey: bot.pubkey, name: 'Ping Bot' });
    // The bot's profile says it is a bot and lists its commands.
    await waitFor(() => user.contacts.get(bot.pubkey)?.bot === true);
    expect(user.contacts.get(bot.pubkey).commands.map((c) => c.name).sort()).toEqual(['ping', 'poll']);

    await user.sendText(chat.id, '/ping');
    await waitFor(async () => (await lastMsgs(user, chat.id)).some((m) => m.from === bot.pubkey && m.text === 'pong'));
    await waitFor(async () => (await lastMsgs(user, chat.id)).some((m) => m.text === 'Hi!'));

    await user.sendText(chat.id, '\\poll Pizza hoje?');
    const card = await waitFor(async () => (await lastMsgs(user, chat.id)).find((m) => m.embed?.title === 'Poll'));
    expect(card.embed.description).toBe('Pizza hoje?');
    expect(card.buttons.map((b) => b.id)).toEqual(['yes', 'no']);
    await user.pressButton(chat.id, card.id, 'yes');
    await waitFor(() => pressed?.button === 'yes');
    expect(pressed.who).toBe(user.pubkey);
    await waitFor(async () => (await lastMsgs(user, chat.id)).some((m) => m.text === 'vote: yes'));
    // A forged press on a button that does not exist is ignored.
    pressed = null;
    await user.pressButton(chat.id, card.id, 'maybe');
    await new Promise((r) => setTimeout(r, 300));
    expect(pressed).toBeNull();
  });

  it('works inside groups and remembers what it already answered after a restart', async () => {
    const key = newBotKey();
    let bot = await createBot({ secretKey: key, name: 'Group Bot', relays: [relay.url], dataFile: join(dir, 'bot-b.json') });
    let count = 0;
    bot.command({ name: 'hello', description: 'Says hello' }, (ctx) => { count++; return ctx.reply(`Hello, ${ctx.fromName}!`); });
    await bot.start();

    const a = await client(relay.url, { name: 'Ana' });
    const b = await client(relay.url, { name: 'Bruno' });
    stops.push(() => a.stop(), () => b.stop());
    await a.addContact({ pubkey: b.pubkey }); await b.addContact({ pubkey: a.pubkey });
    await a.addContact({ pubkey: bot.pubkey });
    const g = await a.createGroup({ name: 'Turma', members: [b.pubkey, bot.pubkey] });
    await waitFor(() => bot.messenger.chats.get(g.id));
    expect(bot.messenger.chats.get(g.id).request).toBe(false);
    await waitFor(() => b.chats.get(g.id));
    await b.sendText(g.id, '/hello');
    await waitFor(async () => (await lastMsgs(a, g.id)).some((m) => m.text === 'Hello, Bruno!'));
    expect(count).toBe(1);

    bot.stop();
    bot = await createBot({ secretKey: key, name: 'Group Bot', relays: [relay.url], dataFile: join(dir, 'bot-b.json') });
    bot.command({ name: 'hello', description: 'Says hello' }, (ctx) => { count++; return ctx.reply('again'); });
    await bot.start();
    stops.push(() => bot.stop());
    await new Promise((r) => setTimeout(r, 800));
    expect(count).toBe(1);
  });
});
