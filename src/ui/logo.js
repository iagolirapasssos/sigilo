// App mark: a speech bubble with a keyhole. Drawn as SVG so it stays sharp.
const NS = 'http://www.w3.org/2000/svg';

export const LOGO_SVG = `<svg xmlns="${NS}" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16b39b"/><stop offset="1" stop-color="#0b6e6a"/></linearGradient></defs><rect width="64" height="64" rx="16" fill="url(#g)"/><ellipse cx="32" cy="30" rx="20" ry="17" fill="#fff"/><path d="M19 40l-1.5 11 10.5-6z" fill="#fff"/><circle cx="32" cy="27.5" r="4.6" fill="#0d8a7e"/><path d="M29.6 30h4.8l1.4 8.5h-7.6z" fill="#0d8a7e"/></svg>`;

export function logoMark(size = 40) {
  const wrap = document.createElement('span');
  wrap.className = 'logo-mark';
  wrap.style.width = size + 'px';
  wrap.style.height = size + 'px';
  const doc = new DOMParser().parseFromString(LOGO_SVG, 'image/svg+xml');
  const svg = doc.documentElement;
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  wrap.append(document.importNode(svg, true));
  return wrap;
}
