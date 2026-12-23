// Image resizing, thumbnails, profile photos and voice notes (all done on the device).
import { LIMITS } from '../core/config.js';

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad-image')); };
    img.src = url;
  });
}

function draw(img, max) {
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const hh = Math.max(1, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = hh;
  c.getContext('2d').drawImage(img, 0, 0, w, hh);
  return c;
}

const toBlob = (canvas, type, q) => new Promise((r) => canvas.toBlob(r, type, q));

/** Shrinks a photo so it travels fast, and removes its metadata (location, camera). */
export async function prepareImage(file) {
  const img = await loadImage(file);
  let max = 1600; let q = 0.82; let blob;
  for (let i = 0; i < 6; i++) {
    blob = await toBlob(draw(img, max), 'image/jpeg', q);
    if (blob.size <= 600 * 1024) break;
    max = Math.round(max * 0.8); q = Math.max(0.6, q - 0.05);
  }
  const canvas = draw(img, max);
  const thumb = draw(img, 24).toDataURL('image/jpeg', 0.6);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height, thumb, mime: 'image/jpeg' };
}

export async function avatarFromFile(file) {
  const img = await loadImage(file);
  const size = 160;
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const s = Math.min(img.naturalWidth, img.naturalHeight);
  c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
  let q = 0.8; let url = c.toDataURL('image/jpeg', q);
  while (url.length > LIMITS.AVATAR_BYTES && q > 0.3) { q -= 0.1; url = c.toDataURL('image/jpeg', q); }
  return url.length <= LIMITS.AVATAR_BYTES ? url : '';
}

export function pickFile(accept = '*/*', capture) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    if (capture) input.capture = capture;
    input.onchange = () => resolve(input.files?.[0] || null);
    input.click();
  });
}

/** Records a voice note with Opus at a low bit rate (about 4 KB per second). */
export class VoiceRecorder {
  static supported() { return !!(globalThis.MediaRecorder && navigator.mediaDevices?.getUserMedia); }

  async start(onTick) {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
    this.rec = new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: 24000 });
    this.parts = [];
    this.rec.ondataavailable = (e) => { if (e.data.size) this.parts.push(e.data); };
    this.started = Date.now();
    this.rec.start(250);
    this.tick = setInterval(() => {
      const s = Math.floor((Date.now() - this.started) / 1000);
      onTick?.(s);
      if (s >= 300) this.stop();
    }, 250);
  }

  stop() {
    clearInterval(this.tick);
    return new Promise((resolve) => {
      if (!this.rec || this.rec.state === 'inactive') { resolve(null); return; }
      this.rec.onstop = () => {
        this.stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(this.parts, { type: this.rec.mimeType || 'audio/webm' });
        resolve({ blob, duration: Math.round((Date.now() - this.started) / 1000) });
      };
      this.rec.stop();
    });
  }

  cancel() {
    clearInterval(this.tick);
    try { this.rec?.stop(); } catch { /* ignore */ }
    this.stream?.getTracks().forEach((t) => t.stop());
  }
}
