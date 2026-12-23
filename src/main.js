import './styles.css';
import { openStore } from './core/db.js';
import { identityInfo, loadIdentity, saveIdentity } from './core/keystore.js';
import { Messenger } from './core/engine.js';
import { CallManager } from './core/calls.js';
import { onboarding, lockScreen } from './ui/onboarding.js';
import { startApp } from './ui/app.js';
import { setupCallUI } from './ui/callui.js';
import { setLang, t } from './ui/i18n.js';
import { applyTheme } from './ui/theme.js';
import { h, toast, confirmDialog } from './ui/dom.js';
import { backupDialog } from './ui/settings.js';
import { isNative, nativeNotify } from './ui/platform.js';
import { BotHost } from './ui/bothost.js';
import { editBot } from './ui/botbuilder.js';
import { setupOfficialBot } from './ui/official-bot.js';
import { makeInvite } from './core/invite.js';
import { PUBLIC_URL } from './core/config.js';
import { copyText } from './ui/dom.js';

const root = document.getElementById('app');
let deferredInstall = null;
let swReg = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e;
  window.sigiloInstall = async () => { deferredInstall?.prompt(); deferredInstall = null; window.sigiloInstall = null; };
});

if ('serviceWorker' in navigator && location.protocol === 'https:' && !isNative()) {
  navigator.serviceWorker.register('./sw.js').then((r) => { swReg = r; }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'open-chat' && window.sigiloUI) window.sigiloUI.openChat(e.data.chatId);
  });
}

async function boot() {
  const store = await openStore();
  const settings = (await store.kv('settings')) || {};
  setLang(settings.lang || localStorage.getItem('sigilo.lang') || 'auto');
  applyTheme(settings.theme || 'auto');
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(settings.theme || 'auto'));
  document.documentElement.classList.remove('booting');

  const info = await identityInfo(store);
  if (!info) { onboarding(root, store, (sk, extra) => launch(store, sk, extra)); return; }
  if (info.locked) { showLock(store); return; }
  try {
    launch(store, await loadIdentity(store));
  } catch {
    showLock(store);
  }
}

function showLock(store) {
  lockScreen(root, store, (sk) => launch(store, sk), async () => {
    if (await confirmDialog(t('forgotPassword'), t('forgotText'), t('eraseAndRestore'), true)) wipe(store);
  });
}

async function wipe(store) {
  try { await store.destroy(); } catch { /* ignore */ }
  localStorage.removeItem('sigilo.backedUp');
  location.hash = '';
  location.reload();
}

async function launch(store, sk, extra = {}) {
  // Test hook: Playwright sets this before the page loads to use a local relay.
  if (extra.fresh || extra.restored) {
    const settings = (await store.kv('settings')) || {};
    if (Array.isArray(window.__SIGILO_RELAYS__)) settings.relays = window.__SIGILO_RELAYS__;
    await store.setKv('settings', settings);
  }
  const m = await Messenger.open(store, sk);
  await m.start();
  if (extra.fresh) await m.setProfile({ name: extra.name, about: '', avatar: extra.avatar || '' });
  const calls = new CallManager(m);
  let locked = (await identityInfo(store)).locked;
  const hooks = {
    canLock: () => locked,
    lock: () => { m.stop(); location.reload(); },
    setPassword: async (pw) => { await saveIdentity(store, sk, pw || undefined); locked = !!pw; },
    wipe: () => { m.stop(); wipe(store); },
  };
  const botHost = new BotHost(m);
  hooks.botHost = botHost;
  const ui = startApp(root, m, calls, hooks);
  hooks.ui = ui;
  window.sigiloUI = ui;
  botHost.startAll().catch((e) => console.warn('bots', e));
  setupOfficialBot(m, ui, {
    newBot: () => editBot(botHost, ui, null),
    openBots: () => ui.settings('bots'),
    listBots: () => botHost.list(),
    backup: () => backupDialog(sk),
    addContact: () => ui.addContactDialog(),
    copyInvite: () => copyText(makeInvite(isNative() ? PUBLIC_URL : location.href, { pubkey: m.pubkey, name: m.profile.name, relays: m.settings.relays.slice(0, 3) })),
  }).catch((e) => console.warn('official bot', e));

  const notify = ({ title, body, chatId, tag, requireInteraction }) => {
    if (!document.hidden && ui.chatId === chatId) return;
    if (isNative() === 'capacitor') { nativeNotify({ title, body, chatId }); return; }
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const opts = { body, tag: tag || chatId, data: { chatId }, icon: './icons/icon-192.png', badge: './icons/badge-96.png', renotify: true, requireInteraction };
    if (swReg?.showNotification) swReg.showNotification(title, opts).catch(() => {});
    else { const n = new Notification(title, opts); n.onclick = () => { window.focus(); ui.openChat(chatId); n.close(); }; }
  };
  setupCallUI(m, calls, { openChat: (id) => ui.openChat(id), notify });
  m.on('notify', ({ chat, msg }) => {
    if (!document.hidden && ui.chatId === chat.id) return;
    const body = !m.settings.preview ? t('newMessage') : msg.kind === 'file' ? (msg.file?.voice ? t('voiceMessage') : t('photoOrFile')) : msg.text;
    const title = chat.type === 'group' ? `${m.chatName(chat)} · ${m.displayName(msg.from)}` : m.displayName(msg.from);
    notify({ title, body: body.slice(0, 140), chatId: chat.id });
  });
  window.addEventListener('online', () => m.flushOutbox());

  if (extra.fresh) {
    setTimeout(() => {
      const box = h('div', { class: 'backup-nudge', 'data-testid': 'backup-nudge' },
        h('p', {}, t('backupNudge')),
        h('div', { class: 'row-actions' },
          h('button', { class: 'btn ghost', type: 'button', onclick: () => box.remove() }, t('later')),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { box.remove(); backupDialog(sk); } }, t('backupNow'))));
      document.body.append(box);
    }, 1500);
  }
  if (extra.restored) toast(t('restoredSyncing'));

  const route = () => {
    const hash = location.hash;
    if (hash.startsWith('#/add?')) {
      const link = location.href;
      history.replaceState(null, '', location.pathname + location.search + '#/');
      ui.confirmInvite(link);
    } else if (hash.startsWith('#/chat/')) {
      const id = decodeURIComponent(hash.slice(7));
      if (m.chats.has(id) && ui.chatId !== id) ui.openChat(id, false);
    }
  };
  window.addEventListener('hashchange', route);
  route();
}

boot().catch((e) => {
  console.error(e);
  root.textContent = 'Sigilo could not start: ' + (e?.message || e);
});
