// The official Sigilo bot. It lives inside the app: its chat never leaves the device and it
// is always online. It helps with invites, backups, security, settings and creating bots.
import { t, currentLang, setLang } from './i18n.js';
import { makeInvite } from '../core/invite.js';
import { PUBLIC_URL, APP_VERSION } from '../core/config.js';
import { parseCommand } from '../core/bots.js';
import { applyTheme } from './theme.js';
import { isNative } from './platform.js';

export const OFFICIAL_ID = 'local:sigilo';

// Each command has a name per language; any of them works.
export const OFFICIAL_COMMANDS = [
  { key: 'help', names: { en: 'help', pt: 'ajuda', es: 'ayuda' } },
  { key: 'invite', names: { en: 'invite', pt: 'convite', es: 'invitar' } },
  { key: 'backup', names: { en: 'backup', pt: 'backup', es: 'copia' } },
  { key: 'security', names: { en: 'security', pt: 'seguranca', es: 'seguridad' } },
  { key: 'status', names: { en: 'status', pt: 'status', es: 'estado' } },
  { key: 'newbot', names: { en: 'newbot', pt: 'novobot', es: 'nuevobot' } },
  { key: 'mybots', names: { en: 'mybots', pt: 'meusbots', es: 'misbots' } },
  { key: 'theme', names: { en: 'theme', pt: 'tema', es: 'tema' }, option: 'themeOpt' },
  { key: 'language', names: { en: 'language', pt: 'idioma', es: 'idioma' }, option: 'langOpt' },
  { key: 'dice', names: { en: 'dice', pt: 'dado', es: 'dado' }, option: 'diceOpt' },
  { key: 'coin', names: { en: 'coin', pt: 'moeda', es: 'moneda' } },
  { key: 'pick', names: { en: 'pick', pt: 'sorteio', es: 'sorteo' }, option: 'pickOpt' },
  { key: 'about', names: { en: 'about', pt: 'sobre', es: 'acerca' } },
];

/** Commands as the slash menu shows them, in the current language. */
export function officialMenu() {
  const lang = currentLang();
  return OFFICIAL_COMMANDS.map((c) => ({ name: c.names[lang] || c.names.en, description: t('cmd_' + c.key), options: c.option ? [{ name: t(c.option) }] : [] }));
}

function findCommand(name) {
  return OFFICIAL_COMMANDS.find((c) => Object.values(c.names).includes(name));
}

const rand = (n) => {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % n;
};

export function setupOfficialBot(m, ui, actions) {
  const say = (reply) => m.addLocalReply(OFFICIAL_ID, reply);
  const cmd = (key) => '/' + (OFFICIAL_COMMANDS.find((c) => c.key === key).names[currentLang()] || key);

  const help = () => say({
    text: t('botHelpIntro'),
    embed: {
      title: t('botHelpTitle'),
      color: '#0f9d8a',
      fields: OFFICIAL_COMMANDS.map((c) => ({ name: '/' + (c.names[currentLang()] || c.names.en), value: t('cmd_' + c.key) })),
      footer: t('botHelpFooter'),
    },
  });

  const handlers = {
    help,
    invite: () => say({
      text: t('botInviteText'),
      embed: { title: t('yourCode'), description: makeInvite(isNative() ? PUBLIC_URL : location.href, { pubkey: m.pubkey, name: m.profile.name, relays: m.settings.relays.slice(0, 3) }) },
      buttons: [{ id: 'copy-invite', label: t('copyLink'), style: 'primary', icon: 'link' }, { id: 'show-qr', label: t('myCode'), icon: 'qr_code_2' }],
    }),
    backup: () => say({
      text: localStorage.getItem('sigilo.backedUp') ? t('botBackupDone') : t('botBackupNeeded'),
      buttons: [{ id: 'backup', label: t('downloadBackup'), style: 'primary', icon: 'download' }],
    }),
    security: () => say({
      embed: {
        title: t('botSecurityTitle'), color: '#2563eb',
        fields: [
          { name: t('botSecMessages'), value: t('how1') },
          { name: t('botSecRelays'), value: t('whatRelaysSeeText') },
          { name: t('botSecCalls'), value: t('how3') },
          { name: t('safetyNumber'), value: t('botSecSafety') },
        ],
      },
    }),
    status: () => {
      const st = m.transport.status();
      const up = st.filter((s) => s.up).length;
      return say({ embed: { title: t('botStatusTitle'), description: t('botStatusText', { up, total: st.length }), fields: st.map((s) => ({ name: s.url, value: s.up ? t('online') : t('offline'), inline: true })), color: up ? '#15965c' : '#dc3545' } });
    },
    newbot: () => { actions.newBot(); return say({ text: t('botNewBotText') }); },
    mybots: async () => {
      const bots = await actions.listBots();
      if (!bots.length) return say({ text: t('botNoBots', { cmd: cmd('newbot') }), buttons: [{ id: 'new-bot', label: t('newBot'), style: 'primary', icon: 'smart_toy' }] });
      return say({ embed: { title: t('myBots'), fields: bots.map((b) => ({ name: b.name, value: b.commands.map((c) => '/' + c.name).join('  ') || t('noCommands') })) }, buttons: [{ id: 'open-bots', label: t('manageBots'), icon: 'settings' }] });
    },
    theme: async (p) => {
      const map = { light: 'light', claro: 'light', dark: 'dark', escuro: 'dark', oscuro: 'dark', auto: 'auto' };
      const v = map[(p.argv[0] || '').toLowerCase()];
      if (!v) return say({ text: t('botThemeAsk'), buttons: [{ id: 'theme-light', label: t('themeLight'), icon: 'light_mode' }, { id: 'theme-dark', label: t('themeDark'), icon: 'dark_mode' }, { id: 'theme-auto', label: t('themeAuto'), icon: 'contrast' }] });
      await m.updateSettings({ theme: v }); applyTheme(v);
      return say({ text: t('saved') });
    },
    language: async (p) => {
      const v = (p.argv[0] || '').toLowerCase().slice(0, 2);
      if (!['en', 'pt', 'es'].includes(v)) return say({ text: t('botLangAsk'), buttons: [{ id: 'lang-pt', label: 'Português' }, { id: 'lang-en', label: 'English' }, { id: 'lang-es', label: 'Español' }] });
      await m.updateSettings({ lang: v }); localStorage.setItem('sigilo.lang', v); setLang(v);
      setTimeout(() => location.reload(), 600);
      return say({ text: t('saved') });
    },
    dice: (p) => {
      const sides = Math.max(2, Math.min(1000, parseInt(p.argv[0], 10) || 6));
      return say({ embed: { title: t('botDice'), description: t('botDiceResult', { n: 1 + rand(sides), sides }), color: '#8b5cf6' }, buttons: [{ id: 'dice-again', label: t('again'), icon: 'casino' }] });
    },
    coin: () => say({ embed: { title: t('botCoin'), description: rand(2) ? t('heads') : t('tails'), color: '#ea580c' }, buttons: [{ id: 'coin-again', label: t('again'), icon: 'refresh' }] }),
    pick: (p) => {
      const items = p.args.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
      if (items.length < 2) return say({ text: t('botPickHelp', { cmd: cmd('pick') }) });
      return say({ embed: { title: t('botPick'), description: items[rand(items.length)], footer: t('botPickFrom', { n: items.length }), color: '#db2777' } });
    },
    about: () => say({ embed: { title: 'Sigilo ' + APP_VERSION, description: t('aboutText'), footer: t('license') }, buttons: [{ id: 'source', label: t('sourceCode'), icon: 'code' }] }),
  };

  const buttons = {
    'copy-invite': () => actions.copyInvite(),
    'show-qr': () => actions.addContact(),
    backup: () => actions.backup(),
    'new-bot': () => actions.newBot(),
    'open-bots': () => actions.openBots(),
    'theme-light': () => handlers.theme({ argv: ['light'] }),
    'theme-dark': () => handlers.theme({ argv: ['dark'] }),
    'theme-auto': () => handlers.theme({ argv: ['auto'] }),
    'lang-pt': () => handlers.language({ argv: ['pt'] }),
    'lang-en': () => handlers.language({ argv: ['en'] }),
    'lang-es': () => handlers.language({ argv: ['es'] }),
    'dice-again': () => handlers.dice({ argv: [] }),
    'coin-again': () => handlers.coin(),
    source: () => window.open('https://github.com/iagolirapasssos/sigilo', '_blank', 'noopener,noreferrer'),
  };

  m.on('local-message', ({ chat, msg }) => {
    if (chat.id !== OFFICIAL_ID) return;
    setTimeout(() => {
      const p = parseCommand(msg.text);
      const c = p && findCommand(p.name);
      if (c) handlers[c.key](p);
      else if (p) say({ text: t('botUnknown', { cmd: cmd('help') }) });
      else say({ text: t('botNotCommand', { cmd: cmd('help') }) });
    }, 250);
  });
  m.on('local-interaction', ({ chat, button }) => { if (chat.id === OFFICIAL_ID) buttons[button]?.(); });

  return (async () => {
    const { created } = await m.ensureLocalChat(OFFICIAL_ID, { name: 'Sigilo', avatar: '' });
    if (created) {
      await say({ text: t('botWelcome1', { name: m.profile.name || '' }) });
      await help();
    }
  })();
}
