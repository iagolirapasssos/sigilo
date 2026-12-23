// Settings: profile, backup, privacy, calls, relays, appearance and apps.
import { h, clear, icon, btn, avatar, toast, modal, confirmDialog, copyText } from './dom.js';
import { t, setLang, LANGS } from './i18n.js';
import { npub, nsec, exportBackup } from '../core/keystore.js';
import { DEFAULT_RELAYS, LIMITS, APP_VERSION, TURN_PROVIDERS } from '../core/config.js';
import { isRelayUrl } from '../core/invite.js';
import { avatarFromFile, pickFile } from './media.js';
import { applyTheme } from './theme.js';
import { isNative, nativeNotifyPermission } from './platform.js';
import { botsPane } from './botbuilder.js';

export const REPO_URL = 'https://github.com/iagolirapasssos/sigilo';

const toggle = (label, checked, onChange, hint, testid) => h('label', { class: 'switch-row' },
  h('input', { type: 'checkbox', checked, onchange: (e) => onChange(e.target.checked), 'data-testid': testid }),
  h('span', { class: 'grow' }, label, hint ? h('small', { class: 'muted block' }, hint) : null));

export function openSettings(m, calls, hooks, start = 'profile') {
  const nav = h('nav', { class: 'settings-nav' });
  const pane = h('div', { class: 'settings-pane' });
  const sections = {
    profile: [t('profile'), 'account_circle', profilePane],
    account: [t('accountBackup'), 'key', accountPane],
    privacy: [t('privacy'), 'shield_lock', privacyPane],
    bots: [t('bots'), 'smart_toy', (mm, cc, hk, rr) => botsPane(hk.botHost, hk.ui, rr)],
    calls: [t('callsTurn'), 'call', callsPane],
    network: [t('network'), 'hub', networkPane],
    appearance: [t('appearance'), 'palette', appearancePane],
    apps: [t('getApps'), 'devices', appsPane],
    about: [t('about'), 'info', aboutPane],
  };
  const show = (key) => {
    for (const b of nav.children) b.classList.toggle('on', b.dataset.key === key);
    clear(pane).append(h('h3', {}, sections[key][0]), sections[key][2](m, calls, hooks, () => show(key)));
  };
  for (const [key, [label, ic]] of Object.entries(sections)) {
    nav.append(h('button', { type: 'button', 'data-key': key, onclick: () => show(key) }, icon(ic), h('span', {}, label)));
  }
  modal(t('settings'), h('div', { class: 'settings' }, nav, pane), { wide: true, max: true });
  show(sections[start] ? start : 'profile');
}

function profilePane(m) {
  let photo = m.profile.avatar;
  const av = h('div', { class: 'avatar-edit' });
  const drawAv = () => clear(av).append(avatar(m.profile.name, photo, m.pubkey, 'xl'),
    h('button', { type: 'button', class: 'icon-btn avatar-cam', 'aria-label': t('changePhoto'), onclick: async () => {
      const f = await pickFile('image/*');
      if (f) { photo = await avatarFromFile(f); drawAv(); }
    } }, icon('photo_camera')));
  drawAv();
  const name = h('input', { class: 'input', value: m.profile.name, maxlength: LIMITS.NAME });
  const about = h('textarea', { class: 'input', rows: 2, maxlength: LIMITS.ABOUT }, m.profile.about);
  return h('div', { class: 'stack' }, av,
    h('label', { class: 'field' }, h('span', {}, t('yourName')), name),
    h('label', { class: 'field' }, h('span', {}, t('aboutYou')), about),
    h('p', { class: 'muted small' }, icon('lock', 'tiny'), ' ', t('profilePrivate')),
    btn(t('save'), async () => { await m.setProfile({ name: name.value, about: about.value, avatar: photo }); toast(t('saved')); }, 'primary', 'check'));
}

function passwordFields() {
  const a = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: t('password') });
  const b = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: t('repeatPassword') });
  return { a, b, el: h('div', { class: 'stack' }, a, b), value: () => {
    if (a.value.length < 8) { toast(t('passwordShort'), 'error'); return null; }
    if (a.value !== b.value) { toast(t('passwordMismatch'), 'error'); return null; }
    return a.value;
  } };
}

export function backupDialog(sk) {
  const pw = passwordFields();
  modal(t('downloadBackup'), h('div', { class: 'stack' }, h('p', {}, t('backupHelp')), pw.el), {
    actions: [{ label: t('download'), cls: 'primary', icon: 'download', onClick: (close) => {
      const v = pw.value(); if (!v) return;
      const text = exportBackup(sk, v);
      const blob = new Blob([`Sigilo backup (NIP-49)\n\n${text}\n`], { type: 'text/plain' });
      const a = h('a', { href: URL.createObjectURL(blob), download: 'sigilo-backup.txt' });
      document.body.append(a); a.click(); a.remove();
      localStorage.setItem('sigilo.backedUp', '1');
      toast(t('backupSaved'));
      close();
    } }],
  });
}

function accountPane(m, calls, hooks, rerender) {
  const locked = hooks.canLock();
  return h('div', { class: 'stack' },
    h('div', { class: 'field' }, h('span', {}, t('yourKey')),
      h('div', { class: 'copy-row' }, h('code', { class: 'mono wrap' }, npub(m.pubkey)), btn(t('copy'), () => copyText(npub(m.pubkey)), 'ghost', 'content_copy'))),
    h('section', { class: 'card' },
      h('h4', {}, icon('cloud_download'), ' ', t('backup')),
      h('p', { class: 'muted small' }, t('backupWhy')),
      h('div', { class: 'row-actions' },
        btn(t('downloadBackup'), () => backupDialog(m.sk), 'primary', 'download'),
        btn(t('showSecret'), async () => {
          if (!(await confirmDialog(t('showSecret'), t('showSecretWarn'), t('show'), true))) return;
          const s = nsec(m.sk);
          modal(t('secretKey'), h('div', { class: 'stack' }, h('p', { class: 'danger' }, t('secretNever')), h('code', { class: 'mono wrap secret' }, s), btn(t('copy'), () => copyText(s), 'ghost', 'content_copy')));
        }, 'ghost', 'visibility'))),
    h('section', { class: 'card' },
      h('h4', {}, icon('password'), ' ', t('appLock')),
      h('p', { class: 'muted small' }, locked ? t('lockOn') : t('lockOff')),
      h('div', { class: 'row-actions' },
        btn(locked ? t('changePassword') : t('setPassword'), () => {
          const pw = passwordFields();
          modal(locked ? t('changePassword') : t('setPassword'), h('div', { class: 'stack' }, h('p', { class: 'muted' }, t('lockHelp')), pw.el), {
            actions: [{ label: t('save'), cls: 'primary', onClick: async (close) => { const v = pw.value(); if (!v) return; close(); toast(t('working')); await hooks.setPassword(v); toast(t('saved')); rerender(); } }],
          });
        }, 'ghost', 'lock'),
        locked ? btn(t('removePassword'), async () => { await hooks.setPassword(null); toast(t('saved')); rerender(); }, 'ghost', 'lock_open') : null)),
    h('section', { class: 'card danger-card' },
      h('h4', {}, icon('logout'), ' ', t('eraseDevice')),
      h('p', { class: 'muted small' }, t('eraseHelp')),
      btn(t('eraseDevice'), async () => {
        if (!(await confirmDialog(t('eraseDevice'), t('eraseConfirm'), t('erase'), true))) return;
        hooks.wipe();
      }, 'danger', 'delete_forever')));
}

function privacyPane(m) {
  const native = isNative() === 'capacitor';
  const notifState = native ? 'native' : typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  return h('div', { class: 'stack' },
    toggle(t('readReceipts'), m.settings.readReceipts, (v) => m.updateSettings({ readReceipts: v }), t('readReceiptsHint')),
    toggle(t('typingIndicator'), m.settings.typing, (v) => m.updateSettings({ typing: v })),
    toggle(t('notifPreview'), m.settings.preview, (v) => m.updateSettings({ preview: v }), t('notifPreviewHint')),
    h('div', { class: 'card' },
      h('h4', {}, icon('notifications'), ' ', t('notifications')),
      h('p', { class: 'muted small' }, t('notifHelp')),
      notifState === 'native' ? btn(t('enableNotif'), async () => toast((await nativeNotifyPermission()) ? t('notifOn') : t('notifDenied')), 'ghost', 'notifications_active')
        : notifState === 'granted' ? h('p', { class: 'ok' }, icon('check_circle', 'tiny'), ' ', t('notifOn'))
        : notifState === 'unsupported' ? h('p', { class: 'muted' }, t('notifUnsupported'))
          : btn(t('enableNotif'), async () => { const r = await Notification.requestPermission(); toast(r === 'granted' ? t('notifOn') : t('notifDenied')); }, 'ghost', 'notifications_active')),
    h('div', { class: 'card' }, h('h4', {}, icon('visibility_off'), ' ', t('whatRelaysSee')), h('p', { class: 'muted small' }, t('whatRelaysSeeText'))));
}

function callsPane(m) {
  const turn = m.settings.turn || {};
  const urls = h('input', { class: 'input mono', value: turn.urls || '', placeholder: 'turn:turn.example.com:3478, turns:turn.example.com:5349' });
  const user = h('input', { class: 'input', value: turn.username || '', autocomplete: 'off' });
  const cred = h('input', { class: 'input', type: 'password', value: turn.credential || '', autocomplete: 'off' });
  return h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, t('callsHelp')),
    h('label', { class: 'field' }, h('span', {}, t('turnUrls')), urls),
    h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', {}, t('turnUser')), user),
      h('label', { class: 'field' }, h('span', {}, t('turnPass')), cred)),
    toggle(t('relayOnly'), m.settings.relayOnly, (v) => m.updateSettings({ relayOnly: v }), t('relayOnlyHint')),
    h('p', { class: 'muted small' }, t('turnFree')),
    h('div', { class: 'row-actions', 'data-testid': 'turn-links' }, ...TURN_PROVIDERS.map((p) =>
      h('a', { class: 'btn ghost small', href: p.url, target: '_blank', rel: 'noopener noreferrer' }, icon('open_in_new'), h('span', {}, p.name)))),
    btn(t('save'), async () => {
      const list = urls.value.split(/[\s,]+/).filter(Boolean);
      if (list.some((u) => !/^turns?:[^\s]+$/.test(u))) { toast(t('turnInvalid'), 'error'); return; }
      await m.updateSettings({ turn: { urls: list.join(', '), username: user.value, credential: cred.value } });
      toast(t('saved'));
    }, 'primary', 'check'));
}

function networkPane(m, calls, hooks, rerender) {
  const status = new Map(m.transport.status().map((s) => [s.url, s.up]));
  const input = h('input', { class: 'input mono', placeholder: 'wss://relay.example.com' });
  return h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, t('relaysHelp')),
    h('div', { class: 'relay-list' }, m.settings.relays.map((url) => h('div', { class: 'relay-row' },
      h('span', { class: 'dot ' + (status.get(url) ? 'up' : 'down'), title: status.get(url) ? t('online') : t('offline') }),
      h('code', { class: 'grow mono' }, url),
      m.settings.relays.length > 1 ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('remove'), onclick: async () => { await m.updateSettings({ relays: m.settings.relays.filter((r) => r !== url) }); rerender(); } }, icon('delete')) : null))),
    h('div', { class: 'copy-row' }, input, btn(t('add'), async () => {
      const u = input.value.trim();
      if (!isRelayUrl(u) || !u.startsWith('wss://')) { toast(t('relayInvalid'), 'error'); return; }
      if (m.settings.relays.length >= 8) { toast(t('relayMax'), 'error'); return; }
      await m.updateSettings({ relays: [...new Set([...m.settings.relays, u])] });
      rerender();
    }, 'ghost', 'add')),
    btn(t('resetRelays'), async () => { await m.updateSettings({ relays: DEFAULT_RELAYS }); rerender(); }, 'ghost', 'restart_alt'));
}

function appearancePane(m) {
  const theme = h('select', { class: 'input', onchange: async (e) => { await m.updateSettings({ theme: e.target.value }); applyTheme(e.target.value); } },
    [['auto', t('themeAuto')], ['light', t('themeLight')], ['dark', t('themeDark')]].map(([v, l]) => h('option', { value: v, selected: m.settings.theme === v }, l)));
  const lang = h('select', { class: 'input', onchange: async (e) => { await m.updateSettings({ lang: e.target.value }); localStorage.setItem('sigilo.lang', e.target.value); setLang(e.target.value); location.reload(); } },
    [['auto', t('langAuto')], ...LANGS].map(([v, l]) => h('option', { value: v, selected: m.settings.lang === v }, l)));
  return h('div', { class: 'stack' },
    h('label', { class: 'field' }, h('span', {}, t('theme')), theme),
    h('label', { class: 'field' }, h('span', {}, t('language')), lang));
}

function appsPane() {
  const releases = REPO_URL + '/releases/latest';
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || isNative();
  const items = [
    ['android', 'Android', t('appAndroid')],
    ['phone_iphone', 'iPhone / iPad', t('appIos')],
    ['desktop_windows', 'Windows', t('appDesktop')],
    ['laptop_mac', 'macOS', t('appDesktop')],
    ['computer', 'Linux', t('appDesktop')],
  ];
  return h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, t('appsHelp')),
    !isStandalone && window.sigiloInstall ? btn(t('installWebApp'), () => window.sigiloInstall(), 'primary', 'install_desktop') : null,
    items.map(([ic, name, text]) => h('div', { class: 'app-row' }, icon(ic, 'big'), h('div', { class: 'grow' }, h('strong', {}, name), h('small', { class: 'muted block' }, text)))),
    h('a', { class: 'btn ghost', href: releases, target: '_blank', rel: 'noopener noreferrer' }, icon('download'), h('span', {}, t('downloadApps'))));
}

function aboutPane() {
  return h('div', { class: 'stack' },
    h('p', {}, h('strong', {}, 'Sigilo ' + APP_VERSION)),
    h('p', { class: 'muted' }, t('aboutText')),
    h('ul', { class: 'how' },
      h('li', {}, icon('lock', 'tiny'), ' ', t('how1')),
      h('li', {}, icon('dns', 'tiny'), ' ', t('how2')),
      h('li', {}, icon('call', 'tiny'), ' ', t('how3')),
      h('li', {}, icon('smartphone', 'tiny'), ' ', t('how4'))),
    h('p', { class: 'muted small' }, t('license')),
    h('a', { class: 'btn ghost', href: REPO_URL, target: '_blank', rel: 'noopener noreferrer' }, icon('code'), h('span', {}, t('sourceCode'))));
}
