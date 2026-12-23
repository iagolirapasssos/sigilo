import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { en, pt, es } from '../../src/ui/strings.js';

const files = ['src/main.js', ...readdirSync('src/ui').map((f) => 'src/ui/' + f)];
const used = new Set();
for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([a-zA-Z0-9_]+)'/g)) used.add(m[1]);
for (const k of [...['help','invite','backup','security','status','newbot','mybots','theme','language','dice','coin','pick','about'].map((x) => 'cmd_' + x), 'react_like', 'react_love', 'react_haha', 'react_wow', 'react_sad', 'react_party', 'timer5m', 'timer1h', 'timer1d', 'timer1w']) used.add(k);
used.delete('react_');
used.delete('cmd_');

describe('translations', () => {
  it('every text used in the interface exists in English, Portuguese and Spanish', () => {
    for (const [name, d] of Object.entries({ en, pt, es })) {
      const missing = [...used].filter((k) => !(k in d));
      expect(missing, name).toEqual([]);
    }
  });
  it('the three languages have the same keys and placeholders', () => {
    for (const k of Object.keys(en)) {
      const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
      expect(Object.keys(pt), 'pt').toContain(k);
      expect(Object.keys(es), 'es').toContain(k);
      expect(vars(pt[k]), k).toBe(vars(en[k]));
      expect(vars(es[k]), k).toBe(vars(en[k]));
    }
  });
  it('uses no emoji anywhere in the interface', () => {
    const emoji = /\p{Extended_Pictographic}/u;
    for (const d of [en, pt, es]) for (const v of Object.values(d)) expect(emoji.test(v), v).toBe(false);
  });
});
