// Interface text in English (default), Portuguese and Spanish.
import { en, pt, es } from './strings.js';

const DICTS = { en, pt, es };
export const LANGS = [['en', 'English'], ['pt', 'Português'], ['es', 'Español']];
let lang = 'en';

export function detectLang() {
  for (const l of navigator.languages || [navigator.language || 'en']) {
    const code = (l || '').slice(0, 2).toLowerCase();
    if (DICTS[code]) return code;
  }
  return 'en';
}

export function setLang(code) {
  lang = DICTS[code] ? code : detectLang();
  document.documentElement.lang = lang === 'pt' ? 'pt-BR' : lang;
}

export const currentLang = () => lang;

export function t(key, vars) {
  let s = DICTS[lang][key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
}

export function timerLabel(seconds) {
  const map = { 300: 'timer5m', 3600: 'timer1h', 86400: 'timer1d', 604800: 'timer1w' };
  return t(map[seconds] || 'off');
}
