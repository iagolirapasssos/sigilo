// Builds a ready-to-run Node.js project for a bot made in the app (zip download).
import { zipSync, strToU8 } from 'fflate';

export function botProjectFiles(bot, relays) {
  const slug = bot.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sigilo-bot';
  const config = { name: bot.name, about: bot.about, welcome: bot.welcome, relays, commands: bot.commands };
  const files = {
    'package.json': JSON.stringify({
      name: slug,
      version: '1.0.0',
      private: true,
      type: 'module',
      description: `${bot.name}: a Sigilo bot`,
      scripts: { start: 'node bot.js' },
      engines: { node: '>=22' },
      dependencies: { sigilo: 'github:iagolirapasssos/sigilo' },
    }, null, 2) + '\n',
    'bot.config.json': JSON.stringify(config, null, 2) + '\n',
    'bot.js': `// ${bot.name}: a Sigilo bot. Add your own code below the commands.
import { readFileSync } from 'node:fs';
import { createBot } from 'sigilo/bot';

const config = JSON.parse(readFileSync(new URL('./bot.config.json', import.meta.url)));

// Fills {user}, {args}, {1}..{9}, {date} and {time} in a reply.
const fill = (text, ctx) => String(text || '')
  .replaceAll('{user}', ctx.fromName).replaceAll('{args}', ctx.args)
  .replaceAll('{date}', new Date().toLocaleDateString()).replaceAll('{time}', new Date().toLocaleTimeString())
  .replace(/\\{([1-9])\\}/g, (_, n) => ctx.argv[n - 1] ?? '');

const bot = await createBot({
  secretKey: process.env.SIGILO_BOT_KEY,
  name: config.name,
  about: config.about,
  welcome: config.welcome,
  relays: config.relays,
  dataFile: process.env.SIGILO_BOT_DATA || '.sigilo-bot.json',
});

for (const c of config.commands) bot.command(c, (ctx) => ctx.reply(fill(c.reply, ctx) || '…'));

// Example of a command written in code, with a card and buttons:
// bot.command({ name: 'vote', description: 'Starts a vote' }, (ctx) => ctx.reply({
//   embed: { title: 'Vote', description: ctx.args || 'Yes or no?', color: '#0f9d8a' },
//   buttons: [{ id: 'yes', label: 'Yes', style: 'primary' }, { id: 'no', label: 'No' }],
// }));
// bot.onButton((ctx) => ctx.reply(\`\${ctx.fromName} chose \${ctx.button}\`));

await bot.start();
console.log(\`\${config.name} is running. Add it in Sigilo with:\\n\${bot.inviteLink}\`);
`,
    '.github/workflows/bot.yml': `name: Run the bot

# Keeps the bot online for free on GitHub Actions: each run lasts almost 6 hours
# and a new one starts every 6 hours. The bot's memory is kept between runs.
on:
  schedule:
    - cron: '0 */6 * * *'
  workflow_dispatch:

concurrency:
  group: sigilo-bot
  cancel-in-progress: true

jobs:
  run:
    runs-on: ubuntu-latest
    timeout-minutes: 360
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install --no-audit --no-fund
      - uses: actions/cache/restore@v4
        with:
          path: .sigilo-bot.json
          key: sigilo-bot-\${{ github.run_id }}
          restore-keys: sigilo-bot-
      - name: Run for 5 h 50 min
        env:
          SIGILO_BOT_KEY: \${{ secrets.SIGILO_BOT_KEY }}
        run: timeout 21000 node bot.js || true
      - uses: actions/cache/save@v4
        if: always()
        with:
          path: .sigilo-bot.json
          key: sigilo-bot-\${{ github.run_id }}
`,
    '.gitignore': 'node_modules/\n.sigilo-bot.json\n.env\n',
    '.env.example': 'SIGILO_BOT_KEY=nsec1...\n',
    'README.md': `# ${bot.name}

A bot for [Sigilo](https://iagolirapasssos.github.io/sigilo/), the end-to-end encrypted messenger.

## Run on your computer or server

\`\`\`bash
npm install
SIGILO_BOT_KEY=nsec1... npm start
\`\`\`

Get the bot's secret key in Sigilo: Settings > Bots > ${bot.name} > Show secret key. Keep it secret: anyone with it can speak as the bot.

## Run 24 hours a day for free on GitHub Actions

1. Create a **private** repository and upload these files.
2. In the repository, open Settings > Secrets and variables > Actions and add a secret named \`SIGILO_BOT_KEY\` with the bot's secret key.
3. Open the Actions tab and run **Run the bot**. After that it restarts by itself every 6 hours.

Do not run the bot in two places at once (for example here and in the browser), or it will answer twice.

## Commands

Edit \`bot.config.json\` (simple text replies) or \`bot.js\` (anything you can write in JavaScript). In replies you can use {user}, {args}, {1} to {9}, {date} and {time}.
`,
  };
  return { slug, files };
}

export function downloadBotProject(bot, relays) {
  const { slug, files } = botProjectFiles(bot, relays);
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [`${slug}/${k}`, strToU8(v)])));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
  a.download = `${slug}.zip`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
