// Full-screen call view: ringing, active call, group grid and controls.
import { h, clear, icon, iconBtn, avatar, toast, fmtDuration } from './dom.js';
import { t } from './i18n.js';

export function setupCallUI(m, calls, { openChat, notify }) {
  let root = null; let tick = null; let tone = null;
  const videos = new Map();

  const ringtone = (kind) => {
    stopTone();
    try {
      const ctx = new AudioContext();
      const gain = ctx.createGain(); gain.gain.value = 0.06; gain.connect(ctx.destination);
      const beep = () => {
        const o = ctx.createOscillator();
        o.frequency.value = kind === 'in' ? 660 : 440;
        o.connect(gain); o.start(); o.stop(ctx.currentTime + (kind === 'in' ? 0.35 : 1));
        if (kind === 'in') { const o2 = ctx.createOscillator(); o2.frequency.value = 880; o2.connect(gain); o2.start(ctx.currentTime + 0.4); o2.stop(ctx.currentTime + 0.75); }
      };
      beep();
      const iv = setInterval(beep, kind === 'in' ? 2000 : 3000);
      tone = { ctx, iv };
      if (kind === 'in') navigator.vibrate?.([400, 300, 400]);
    } catch { /* no audio */ }
  };
  const stopTone = () => { if (tone) { clearInterval(tone.iv); tone.ctx.close().catch(() => {}); tone = null; } navigator.vibrate?.(0); };

  const tile = (pk, stream, isLocal) => {
    const name = pk === m.pubkey ? t('you') : m.displayName(pk);
    const av = avatar(name, pk === m.pubkey ? m.profile.avatar : m.contacts.get(pk)?.avatar, pk, 'xl');
    let v = videos.get(pk);
    if (!v) { v = h('video', { autoplay: true, playsinline: true, muted: isLocal }); v.muted = isLocal; videos.set(pk, v); }
    if (stream && v.srcObject !== stream) v.srcObject = stream;
    const vt = stream?.getVideoTracks?.()[0];
    const hasVideo = !!vt && vt.enabled !== false && !vt.muted && vt.readyState !== 'ended';
    if (vt && !vt._watched) { vt._watched = true; vt.addEventListener('unmute', () => render(calls.call)); vt.addEventListener('mute', () => render(calls.call)); }
    const el = h('div', { class: 'tile' + (hasVideo ? ' has-video' : '') + (isLocal ? ' local' : ''), 'data-testid': isLocal ? 'tile-local' : 'tile-remote' }, v, h('div', { class: 'tile-av' }, av), h('span', { class: 'tile-name' }, name));
    return el;
  };

  const render = (call) => {
    if (!call) { close(); return; }
    if (!root) { root = h('div', { class: 'call-screen', role: 'dialog', 'aria-label': t('call') }); document.body.append(root); }
    const chat = m.chats.get(call.chatId);
    const title = chat ? m.chatName(chat) : '';
    clear(root);
    if (call.state === 'ringing-in') {
      const caller = m.displayName(call.from);
      root.append(h('div', { class: 'ring' },
        avatar(caller, m.contacts.get(call.from)?.avatar, call.from, 'xxl'),
        h('h2', {}, call.isGroup ? title : caller),
        h('p', {}, call.isGroup ? t('groupCallFrom', { name: caller }) : call.media === 'video' ? t('incomingVideo') : t('incomingVoice')),
        h('div', { class: 'call-controls' },
          h('button', { type: 'button', class: 'round danger', 'aria-label': t('decline'), 'data-testid': 'call-decline', onclick: () => calls.decline() }, icon('call_end')),
          h('button', { type: 'button', class: 'round ok', 'aria-label': t('acceptVoice'), 'data-testid': 'call-accept', onclick: () => accept(false) }, icon('call')),
          call.media === 'video' ? h('button', { type: 'button', class: 'round ok', 'aria-label': t('acceptVideo'), 'data-testid': 'call-accept-video', onclick: () => accept(true) }, icon('videocam')) : null)));
      return;
    }
    const peers = [...call.peers.values()];
    const status = call.state === 'ringing-out' ? t('calling') : call.state === 'connecting' ? t('connectingCall') : '';
    const timer = h('span', { class: 'call-timer', 'data-testid': 'call-status' }, status || fmtDuration(Math.round((Date.now() - call.startedAt) / 1000)));
    const grid = h('div', { class: 'grid n' + Math.max(1, peers.length) });
    if (!peers.length) grid.append(h('div', { class: 'waiting' }, avatar(title, chat ? m.chatAvatar(chat) : '', chat?.peer || chat?.gid, 'xxl', call.isGroup), h('h2', {}, title), h('p', {}, status)));
    for (const p of peers) grid.append(tile(p.pk, p.stream, false));
    const local = tile(m.pubkey, call.local, true);
    root.append(
      h('header', { class: 'call-head' }, icon('lock', 'tiny'), h('span', {}, title), timer),
      grid, local,
      h('div', { class: 'call-controls bar' },
        h('button', { type: 'button', class: 'round' + (call.muted ? ' off' : ''), 'aria-label': call.muted ? t('unmuteMic') : t('muteMic'), onclick: () => calls.toggleMute() }, icon(call.muted ? 'mic_off' : 'mic')),
        h('button', { type: 'button', class: 'round' + (call.cameraOff ? ' off' : ''), 'aria-label': call.cameraOff ? t('cameraOn') : t('cameraOff'), onclick: () => calls.toggleCamera().catch(() => toast(t('camMicDenied'), 'error')) }, icon(call.cameraOff ? 'videocam_off' : 'videocam')),
        !call.cameraOff ? h('button', { type: 'button', class: 'round', 'aria-label': t('switchCamera'), onclick: () => calls.switchCamera().catch(() => {}) }, icon('cameraswitch')) : null,
        navigator.mediaDevices?.getDisplayMedia ? h('button', { type: 'button', class: 'round' + (call.screen ? ' on' : ''), 'aria-label': t('shareScreen'), onclick: () => calls.toggleScreen().catch(() => {}) }, icon('present_to_all')) : null,
        h('button', { type: 'button', class: 'round danger', 'aria-label': t('hangUp'), 'data-testid': 'call-hangup', onclick: () => calls.hangup() }, icon('call_end'))));
    if (call.state === 'ringing-out' && !tone) ringtone('out');
    if (call.state !== 'ringing-out') stopTone();
    clearInterval(tick);
    if (call.state === 'active') tick = setInterval(() => { timer.textContent = fmtDuration(Math.round((Date.now() - call.startedAt) / 1000)); }, 1000);
  };

  const accept = async (video) => {
    stopTone();
    try { await calls.accept(video); } catch { toast(t('camMicDenied'), 'error'); }
  };

  const close = () => {
    stopTone(); clearInterval(tick);
    for (const v of videos.values()) v.srcObject = null;
    videos.clear();
    root?.remove(); root = null;
  };

  calls.on('update', (call) => render(call));
  calls.on('incoming', (call) => {
    ringtone('in');
    notify?.({ title: m.displayName(call.from), body: call.media === 'video' ? t('incomingVideo') : t('incomingVoice'), chatId: call.chatId, tag: 'call-' + call.id, requireInteraction: true });
  });
  calls.on('ended', ({ reason, call }) => {
    const msgs = { busy: t('callBusy'), declined: call.direction === 'out' ? t('callDeclined') : null, 'no-answer': t('noAnswer') };
    if (msgs[reason]) toast(msgs[reason]);
  });
}
