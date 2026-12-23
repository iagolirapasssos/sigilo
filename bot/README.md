# Sigilo bots

Bots work like on Discord: a bot is a Sigilo account that answers **commands** (`/name`, or `\name`), can reply with **cards** (embeds) and **buttons**, and can be added to **groups**. Everything a bot sends and receives is end-to-end encrypted, like any other chat.

There are three ways to have a bot:

1. **The official bot "Sigilo"** is built into the app. Its chat stays on your device. Type `/` in its chat to see the commands.
2. **Without code**: in the app, open Settings > Bots > New bot (or type `/newbot` to the official bot). Give it commands and text replies. It can run in your browser, or you can download it as a Node.js project.
3. **In code** with this library, on your computer, a server or for free on GitHub Actions.

## Quick start (Node.js 22 or newer)

```bash
mkdir my-bot && cd my-bot
npm init -y && npm pkg set type=module
npm install github:iagolirapasssos/sigilo
node -e "import('sigilo/bot').then((m) => console.log(m.newBotKey()))"   # prints a new secret key (nsec1...)
```

`bot.js`:

```js
import { createBot } from 'sigilo/bot';

const bot = await createBot({
  secretKey: process.env.SIGILO_BOT_KEY, // keep it secret: it is the bot's identity
  name: 'My bot',
  about: 'What my bot does',
  welcome: 'Hi! Type / to see my commands.',
});

bot.command({ name: 'ping', description: 'Answers pong' }, (ctx) => ctx.reply('pong'));

bot.command({
  name: 'poll',
  description: 'Starts a yes/no poll',
  options: [{ name: 'question', description: 'What to ask', required: true }],
}, (ctx) => ctx.reply({
  embed: { title: 'Poll', description: ctx.options.question, color: '#0f9d8a' },
  buttons: [
    { id: 'yes', label: 'Yes', style: 'primary', icon: 'thumb_up' },
    { id: 'no', label: 'No', icon: 'thumb_down' },
  ],
}));

bot.onButton((ctx) => ctx.reply(`${ctx.fromName} voted ${ctx.button}`));
bot.onText((ctx) => { /* any message that is not a command, in private chats and groups */ });

await bot.start();
console.log('Add me in Sigilo:', bot.inviteLink);
```

```bash
SIGILO_BOT_KEY=nsec1... node bot.js
```

Open the printed link in Sigilo to add the bot, then type `/`.

## The context (`ctx`)

| Field | What it is |
| --- | --- |
| `ctx.reply(text)` or `ctx.reply({ text, embed, buttons })` | Answers in the same chat (private or group) |
| `ctx.react('+')` | Reacts to the message (`+`, `love`, `haha`, `wow`, `sad`, `party`) |
| `ctx.command`, `ctx.args`, `ctx.argv`, `ctx.options` | The command, the rest of the line, its words, and the declared options (the last option takes the rest of the line) |
| `ctx.from`, `ctx.fromName` | Who wrote or pressed the button |
| `ctx.chatId`, `ctx.isGroup`, `ctx.chat` | Where it happened |
| `ctx.button` | The id of the pressed button (in `onButton`) |
| `ctx.messenger` | The full messenger (advanced: files, groups, reactions) |

Limits: up to 50 commands, 5 buttons per message, card text up to 2,000 characters. Command names use lowercase letters, numbers, `-` and `_`. Button icons are [Material Symbols](https://fonts.google.com/icons) names; names the app does not bundle are left out.

## Keeping a bot online

A bot answers only while it is running. Options:

- **Any computer or server** with Node.js: `node bot.js` (use `pm2`, `systemd` or Docker to keep it running).
- **GitHub Actions, for free**: the project downloaded from the app includes `.github/workflows/bot.yml`, which runs the bot for almost 6 hours and starts again every 6 hours. Add the key as the repository secret `SIGILO_BOT_KEY`. Use a private repository.

The bot keeps what it has already answered in `.sigilo-bot.json`, so it does not answer twice after a restart. Never run the same bot in two places at once.

## How it works

A bot's profile (sent encrypted only to the people who add it) says `bot: true` and lists its commands, which is how the app shows the `/` menu. A command is an ordinary encrypted message whose text starts with `/`. Cards and buttons travel as extra fields inside the encrypted message. A button press is a small encrypted message sent only to the bot.
