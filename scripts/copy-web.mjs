// Copies the built web app (dist/) into desktop/app for Electron.
import { cpSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const target = path.join(root, 'desktop', 'app');
if (!existsSync(path.join(dist, 'index.html'))) throw new Error('Run "npm run build" first.');
rmSync(target, { recursive: true, force: true });
cpSync(dist, target, { recursive: true });
rmSync(path.join(target, 'sw.js'), { force: true });
console.log('web app copied to desktop/app');
