// First run: create an account (just a key on this device) or restore one from a backup.
import { h, clear, icon, btn, avatar, toast } from './dom.js';
import { t } from './i18n.js';
import { logoMark } from './logo.js';
import { newSecretKey, importSecret, saveIdentity, loadIdentity } from '../core/keystore.js';
import { LIMITS } from '../core/config.js';
import { avatarFromFile, pickFile } from './media.js';

export function onboarding(root, store, onReady) {
  const screen = h('div', { class: 'onboard' });
  clear(root).append(screen);

  const welcome = () => {
    clear(screen).append(h('div', { class: 'onboard-card' },
      logoMark(88),
      h('h1', {}, 'Sigilo'),
      h('p', { class: 'lead' }, t('tagline')),
      h('ul', { class: 'features' },
        h('li', {}, icon('lock'), h('span', {}, t('feat1'))),
        h('li', {}, icon('call'), h('span', {}, t('feat2'))),
        h('li', {}, icon('groups'), h('span', {}, t('feat3'))),
        h('li', {}, icon('no_accounts'), h('span', {}, t('feat4')))),
      btn(t('createAccount'), create, 'primary big', 'arrow_forward'),
      btn(t('haveAccount'), restore, 'ghost', 'restore'),
      h('p', { class: 'muted small' }, t('termsLine'))));
    screen.querySelector('button.primary')?.setAttribute('data-testid', 'create-account');
  };

  const create = () => {
    let photo = '';
    const name = h('input', { class: 'input', maxlength: LIMITS.NAME, placeholder: t('yourName'), autocomplete: 'nickname', 'data-testid': 'name-input' });
    const av = h('button', { type: 'button', class: 'avatar-pick big', 'aria-label': t('changePhoto'), onclick: async () => {
      const f = await pickFile('image/*');
      if (f) { photo = await avatarFromFile(f); clear(av).append(avatar(name.value, photo, '', 'xl')); }
    } }, icon('add_a_photo'));
    const go = async () => {
      if (!name.value.trim()) { toast(t('needName'), 'error'); name.focus(); return; }
      const sk = newSecretKey();
      await saveIdentity(store, sk);
      onReady(sk, { name: name.value.trim(), avatar: photo, fresh: true });
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    clear(screen).append(h('div', { class: 'onboard-card' },
      h('h2', {}, t('profileTitle')),
      h('p', { class: 'muted' }, t('profileHelp')),
      av, name,
      btn(t('continue'), go, 'primary big', 'arrow_forward'),
      btn(t('back'), welcome, 'ghost')));
    screen.querySelector('.primary')?.setAttribute('data-testid', 'name-continue');
    setTimeout(() => name.focus(), 50);
  };

  const restore = () => {
    const text = h('textarea', { class: 'input mono', rows: 3, placeholder: 'ncryptsec1… / nsec1…' });
    const pw = h('input', { class: 'input', type: 'password', placeholder: t('backupPassword'), autocomplete: 'current-password' });
    const go = async () => {
      let sk;
      const raw = (text.value.match(/(ncryptsec1\w+|nsec1\w+|\b[0-9a-f]{64}\b)/i) || [text.value])[0];
      try { sk = importSecret(raw, pw.value); } catch { toast(t('restoreFailed'), 'error'); return; }
      await saveIdentity(store, sk);
      onReady(sk, { restored: true });
    };
    clear(screen).append(h('div', { class: 'onboard-card' },
      h('h2', {}, t('restoreTitle')),
      h('p', { class: 'muted' }, t('restoreHelp')),
      btn(t('openBackupFile'), async () => { const f = await pickFile('.txt,text/plain'); if (f) text.value = await f.text(); }, 'ghost', 'upload_file'),
      text, pw,
      btn(t('restore'), go, 'primary big', 'restore'),
      btn(t('back'), welcome, 'ghost')));
  };

  welcome();
}

export function lockScreen(root, store, onUnlock, onForgot) {
  const pw = h('input', { class: 'input', type: 'password', placeholder: t('password'), autocomplete: 'current-password', 'data-testid': 'unlock-input' });
  const go = async () => {
    const b = screen.querySelector('.primary'); b.disabled = true;
    try { onUnlock(await loadIdentity(store, pw.value)); } catch { toast(t('wrongPassword'), 'error'); pw.select(); } finally { b.disabled = false; }
  };
  pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const screen = h('div', { class: 'onboard' }, h('div', { class: 'onboard-card' },
    logoMark(72), h('h2', {}, t('locked')), h('p', { class: 'muted' }, t('lockedHelp')), pw,
    btn(t('unlock'), go, 'primary big', 'lock_open'),
    btn(t('forgotPassword'), onForgot, 'ghost')));
  clear(root).append(screen);
  setTimeout(() => pw.focus(), 50);
}
