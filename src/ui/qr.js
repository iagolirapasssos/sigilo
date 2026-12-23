// QR codes: show my contact code and scan someone else's with the camera.
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { h } from './dom.js';

export async function qrCanvas(text, size = 240) {
  const canvas = h('canvas', { class: 'qr', width: size, height: size, 'aria-label': 'QR code' });
  await QRCode.toCanvas(canvas, text, { width: size, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b1f1c', light: '#ffffff' } });
  return canvas;
}

/** Starts the camera in `video` and calls onCode once a QR is found. Returns stop(). */
export async function scanQr(video, onCode) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  await video.play();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stopped = false;
  const stop = () => { stopped = true; stream.getTracks().forEach((t) => t.stop()); };
  const loop = () => {
    if (stopped) return;
    if (video.videoWidth) {
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      if (code?.data) { stop(); onCode(code.data); return; }
    }
    requestAnimationFrame(loop);
  };
  loop();
  return stop;
}
