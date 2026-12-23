// A complete example bot. Run with:  SIGILO_BOT_KEY=nsec1... node examples/ping.js
import { createBot } from '../index.js';

const bot = await createBot({
  secretKey: process.env.SIGILO_BOT_KEY,
  name: 'Ping Bot',
  about: 'An example Sigilo bot',
  welcome: 'Hi! Type / to see what I can do.',
  relays: process.env.SIGILO_RELAYS?.split(','),
});

bot.command({ name: 'ping', description: 'Answers pong' }, (ctx) => ctx.reply('pong'));

bot.command({ name: 'dice', description: 'Rolls a die', options: [{ name: 'sides', description: 'How many sides (default 6)' }] }, (ctx) => {
  const sides = Math.max(2, Math.min(1000, parseInt(ctx.options.sides, 10) || 6));
  ctx.reply({ embed: { title: 'Dice', description: `${ctx.fromName} rolled **${1 + Math.floor(Math.random() * sides)}** (1 to ${sides})`, color: '#0f9d8a' } });
});

bot.command({ name: 'poll', description: 'Asks a yes/no question', options: [{ name: 'question', description: 'The question', required: true }] }, (ctx) => {
  ctx.reply({
    embed: { title: 'Poll', description: ctx.options.question || 'Yes or no?' },
    buttons: [{ id: 'yes', label: 'Yes', style: 'primary', icon: 'thumb_up' }, { id: 'no', label: 'No', icon: 'thumb_down' }],
  });
});

bot.onButton((ctx) => ctx.reply(`${ctx.fromName} voted ${ctx.button}`));

await bot.start();
console.log('Bot is running. Add it with this link:\n' + bot.inviteLink);
