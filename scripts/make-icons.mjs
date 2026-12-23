// Draws the app icon as PNG files (no image tools needed). Run: npm run make-icons
import { writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

function png(w, h, rgba) {
  const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const rrect = (x, y, cx, cy, hw, hh, r) => { const qx = Math.abs(x - cx) - hw + r; const qy = Math.abs(y - cy) - hh + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; };
const ellipse = (x, y, cx, cy, rx, ry) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
const tri = (x, y, a, b, c) => { const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]); const p = [x, y]; const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a); return !(((d1 < 0) || (d2 < 0) || (d3 < 0)) && ((d1 > 0) || (d2 > 0) || (d3 > 0))); };

// Shapes in a 64x64 design space (same as the SVG logo).
function sample(x, y, { bleed, mono, fg, circle }) {
  const inBg = circle ? Math.hypot(x - 32, y - 32) <= 32 : bleed ? true : rrect(x, y, 32, 32, 32, 32, 16) <= 0;
  const bubble = ellipse(x, y, 32, 30, 20, 17) <= 0 || tri(x, y, [19, 40], [17.5, 51], [28, 45]);
  const hole = Math.hypot(x - 32, y - 27.5) <= 4.6 || (y >= 30 && y <= 38.5 && Math.abs(x - 32) <= 2.4 + (y - 30) * 0.165);
  if (mono) return bubble && !hole ? [255, 255, 255, 255] : [0, 0, 0, 0];
  if (bubble && !hole) return [255, 255, 255, 255];
  if (bubble && hole) return [13, 138, 126, 255];
  if (!inBg || fg) return [0, 0, 0, 0];
  const t = Math.min(1, Math.max(0, (x + y) / 128));
  return [Math.round(22 + (11 - 22) * t), Math.round(179 + (110 - 179) * t), Math.round(155 + (106 - 155) * t), 255];
}

function render(size, opts = {}, height = size) {
  const w = size; const hgt = height;
  const out = new Uint8Array(w * hgt * 4);
  const ss = opts.ss || 4;
  const pad = opts.pad ?? (opts.bleed ? 0.18 : 0); // maskable icons keep the mark inside the safe zone
  const unit = Math.min(w, hgt);
  for (let py = 0; py < hgt; py++) {
    for (let px = 0; px < w; px++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          let x = ((px - (w - unit) / 2 + (sx + 0.5) / ss) / unit) * 64; let y = ((py - (hgt - unit) / 2 + (sy + 0.5) / ss) / unit) * 64;
          if (pad) { x = 32 + (x - 32) / (1 - pad); y = 32 + (y - 32) / (1 - pad); }
          const c = sample(x, y, opts);
          acc[0] += c[0] * c[3]; acc[1] += c[1] * c[3]; acc[2] += c[2] * c[3]; acc[3] += c[3];
        }
      }
      const i = (py * w + px) * 4;
      const a = acc[3] / (ss * ss);
      out[i] = acc[3] ? acc[0] / acc[3] : 0; out[i + 1] = acc[3] ? acc[1] / acc[3] : 0; out[i + 2] = acc[3] ? acc[2] / acc[3] : 0; out[i + 3] = a;
      if (opts.bleed && a < 255) {
        const k = a / 255;
        out[i] = out[i] * k + 18 * (1 - k); out[i + 1] = out[i + 1] * k + 150 * (1 - k); out[i + 2] = out[i + 2] * k + 132 * (1 - k); out[i + 3] = 255;
      }
    }
  }
  return png(w, hgt, out);
}

mkdirSync('public/icons', { recursive: true });
mkdirSync('resources', { recursive: true });
writeFileSync('public/icons/icon-192.png', render(192));
writeFileSync('public/icons/icon-512.png', render(512));
writeFileSync('public/icons/maskable-512.png', render(512, { bleed: true }));
writeFileSync('public/icons/apple-touch-icon.png', render(180, { bleed: true }));
writeFileSync('public/icons/badge-96.png', render(96, { mono: true }));
writeFileSync('resources/icon.png', render(1024));
writeFileSync('resources/icon-foreground.png', render(1024, { bleed: true }));
// Android launcher, adaptive icon layers, notification icon and splash screens.
const exists = (p) => { try { readdirSync(p); return true; } catch { return false; } };
if (exists('android/app/src/main/res')) {
  const res = 'android/app/src/main/res';
  const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(dens)) {
    writeFileSync(`${res}/mipmap-${d}/ic_launcher.png`, render(48 * k));
    writeFileSync(`${res}/mipmap-${d}/ic_launcher_round.png`, render(48 * k, { circle: true }));
    writeFileSync(`${res}/mipmap-${d}/ic_launcher_foreground.png`, render(108 * k, { fg: true, pad: 0.36 }));
    mkdirSync(`${res}/drawable-${d}`, { recursive: true });
    writeFileSync(`${res}/drawable-${d}/ic_stat_sigilo.png`, render(24 * k, { mono: true, pad: 0.05 }));
    for (const [o, ww, hh] of [['port', 320, 480], ['land', 480, 320]]) writeFileSync(`${res}/drawable-${o}-${d}/splash.png`, render(ww * k, { bleed: true, pad: 0.7, ss: 2 }, hh * k));
  }
  writeFileSync(`${res}/drawable/splash.png`, render(480, { bleed: true, pad: 0.7, ss: 2 }, 320));
  writeFileSync(`${res}/values/ic_launcher_background.xml`, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#129684</color>\n</resources>\n');
}
if (exists('ios/App/App/Assets.xcassets')) {
  const a = 'ios/App/App/Assets.xcassets';
  const icon = render(1024, { bleed: true, pad: 0 });
  for (const f of readdirSync(`${a}/AppIcon.appiconset`).filter((x) => x.endsWith('.png'))) writeFileSync(`${a}/AppIcon.appiconset/${f}`, icon);
  const splash = render(1366, { bleed: true, pad: 0.84, ss: 1 });
  for (const f of readdirSync(`${a}/Splash.imageset`).filter((x) => x.endsWith('.png'))) writeFileSync(`${a}/Splash.imageset/${f}`, splash);
}
console.log('icons written');
