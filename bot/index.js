// Sigilo bots for Node.js.
//
//   import { createBot } from 'sigilo/bot';
//   const bot = await createBot({ secretKey: process.env.SIGILO_BOT_KEY, name: 'Ping bot' });
//   bot.command({ name: 'ping', description: 'Answers pong' }, (ctx) => ctx.reply('pong'));
//   await bot.start();
//   console.log('Add me:', bot.inviteLink);
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { Messenger } from '../src/core/engine.js';
import { SigiloBot, parseCommand, cleanCommands } from '../src/core/bots.js';
import { importSecret, nsec } from '../src/core/keystore.js';
import { makeInvite } from '../src/core/invite.js';
import { DEFAULT_RELAYS, PUBLIC_URL, REACTIONS } from '../src/core/config.js';
import { JsonStore } from './store.js';

export { SigiloBot, parseCommand, cleanCommands, JsonStore, REACTIONS };

export function newBotKey() { return nsec(generateSecretKey()); }

export async function createBot({ secretKey, name, about = '', avatar = '', relays = DEFAULT_RELAYS, dataFile = '.sigilo-bot.json', welcome = '' }) {
  if (!secretKey) throw new Error('Set secretKey (an nsec). Make one with: node -e "import(\'sigilo/bot\').then(m=>console.log(m.newBotKey()))"');
  const sk = importSecret(secretKey);
  const store = await JsonStore.open(dataFile);
  const settings = (await store.kv('settings')) || {};
  await store.setKv('settings', { ...settings, relays, readReceipts: false, typing: false });
  const messenger = await Messenger.open(store, sk, { autoAccept: true });
  messenger.profile = { ...messenger.profile, name, about, avatar, bot: true };
  const bot = new SigiloBot(messenger, { welcome });
  const pubkey = getPublicKey(sk);
  bot.pubkey = pubkey;
  bot.messenger = messenger;
  bot.inviteLink = makeInvite(PUBLIC_URL, { pubkey, name, relays });
  bot.start = async () => {
    await messenger.start();
    await bot.announce();
    const shutdown = () => { messenger.stop(); store.close(); process.exit(0); };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return bot;
  };
  bot.stop = () => { messenger.stop(); store.close(); };
  return bot;
}
