// Minimal DOM helpers. User content is always set as text, never as HTML.
import { t } from './i18n.js';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export const clear = (el) => { while (el.firstChild) el.firstChild.remove(); return el; };

/** Google Material Symbols icon. */
export const icon = (name, cls = '') => h('span', { class: 'ms ' + cls, 'aria-hidden': 'true' }, name);

export function iconBtn(name, label, onClick, cls = '') {
  return h('button', { class: 'icon-btn ' + cls, type: 'button', title: label, 'aria-label': label, onclick: onClick }, icon(name));
}

export function btn(label, onClick, cls = '', iconName) {
  return h('button', { class: 'btn ' + cls, type: 'button', onclick: onClick }, iconName ? icon(iconName) : null, h('span', {}, label));
}

const COLORS = ['#0f9d8a', '#3b82f6', '#8b5cf6', '#ec4899', '#f97316', '#14b8a6', '#6366f1', '#ef4444', '#84cc16', '#06b6d4'];
export function avatar(name, src, seed = '', size = 'md', group = false) {
  const el = h('div', { class: `avatar avatar-${size}` });
  if (src) {
    el.append(h('img', { src, alt: '' }));
  } else {
    let n = 0;
    for (const ch of seed || name || '?') n = (n * 31 + ch.charCodeAt(0)) >>> 0;
    el.style.background = COLORS[n % COLORS.length];
    const letters = (name || '').trim().split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
    el.append(letters && !group ? h('span', {}, letters) : icon(group ? 'group' : 'person'));
  }
  return el;
}

let toastBox;
export function toast(text, kind = '') {
  if (!toastBox) { toastBox = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(toastBox); }
  const el = h('div', { class: 'toast ' + kind }, text);
  toastBox.append(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
}

/** Opens a modal dialog. Returns { el, close }. */
export function modal(title, body, { actions = [], wide = false, max = false, onClose } = {}) {
  const prev = document.activeElement;
  const box = h('div', { class: 'modal' + (wide ? ' wide' : '') + (max ? ' max' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  const back = h('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(); } }, box);
  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
    prev?.focus?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.append(
    h('div', { class: 'modal-head' }, h('h2', {}, title), iconBtn('close', t('close'), close)),
    h('div', { class: 'modal-body' }, body),
  );
  if (actions.length) box.append(h('div', { class: 'modal-actions' }, actions.map((a) => btn(a.label, () => a.onClick(close), a.cls || '', a.icon))));
  document.body.append(back);
  setTimeout(() => box.querySelector('input,textarea,button.primary,select')?.focus(), 30);
  return { el: box, close };
}

export function confirmDialog(title, text, okLabel, danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const { close } = modal(title, h('p', {}, text), {
      onClose: () => { if (!done) resolve(false); },
      actions: [
        { label: t('cancel'), onClick: (c) => { done = true; resolve(false); c(); } },
        { label: okLabel, cls: danger ? 'danger' : 'primary', onClick: (c) => { done = true; resolve(true); c(); } },
      ],
    });
    return close;
  });
}

export function promptDialog(title, { label = '', value = '', type = 'text', okLabel = t('ok'), placeholder = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const input = h('input', { class: 'input', type, value, placeholder, 'aria-label': label || title });
    const ok = (c) => { done = true; resolve(input.value); c(); };
    const { close } = modal(title, h('label', { class: 'field' }, label ? h('span', {}, label) : null, input), {
      onClose: () => { if (!done) resolve(null); },
      actions: [
        { label: t('cancel'), onClick: (c) => { done = true; resolve(null); c(); } },
        { label: okLabel, cls: 'primary', onClick: ok },
      ],
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(close); });
  });
}

export function menu(anchor, items) {
  document.querySelector('.popup-menu')?.remove();
  const el = h('div', { class: 'popup-menu', role: 'menu' },
    items.filter(Boolean).map((it) => h('button', { type: 'button', role: 'menuitem', class: it.danger ? 'danger' : '', onclick: () => { el.remove(); it.onClick(); } }, icon(it.icon), h('span', {}, it.label))));
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth; const hgt = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + 'px';
  el.style.top = (r.bottom + hgt + 8 > window.innerHeight ? Math.max(8, r.top - hgt - 4) : r.bottom + 4) + 'px';
  const off = (e) => { if (!el.contains(e.target)) { el.remove(); document.removeEventListener('pointerdown', off, true); } };
  setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  el.querySelector('button')?.focus();
  return el;
}

export function copyText(text) {
  return navigator.clipboard?.writeText(text).then(() => toast(t('copied')), () => toast(t('copyFailed'), 'error'));
}

export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' });
}

export function fmtDay(ts) {
  const d = new Date(ts); const now = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, now)) return t('today');
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (same(d, y)) return t('yesterday');
  return d.toLocaleDateString(document.documentElement.lang || undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function fmtListTime(ts) {
  const d = new Date(ts); const now = new Date();
  if (d.toDateString() === now.toDateString()) return fmtTime(ts);
  if (now - d < 6 * 86400000) return d.toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'short' });
  return d.toLocaleDateString(document.documentElement.lang || undefined, { day: '2-digit', month: '2-digit' });
}

export function fmtDuration(s) {
  const m = Math.floor(s / 60); const sec = s % 60;
  const hrs = Math.floor(m / 60);
  return hrs ? `${hrs}:${String(m % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export function fmtSize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(0) + ' KB';
  return (b / 1048576).toFixed(1) + ' MB';
}
