// Voice and video calls over WebRTC. Media is encrypted end to end by WebRTC (DTLS-SRTP)
// and goes straight between devices (or through your TURN server, which cannot decrypt it).
// Signalling travels inside encrypted, non-stored wraps. Group calls use a mesh.
import { DEFAULT_ICE, LIMITS } from './config.js';
import { Emitter, randomHex } from './util.js';

const RING_TIMEOUT = 45000;

export class CallManager extends Emitter {
  constructor(messenger, { RTCPeerConnection = globalThis.RTCPeerConnection, mediaDevices = globalThis.navigator?.mediaDevices } = {}) {
    super();
    this.m = messenger;
    this.RTC = RTCPeerConnection;
    this.media = mediaDevices;
    this.call = null;
    messenger.on('signal', (s) => this.onSignal(s).catch((e) => console.warn('signal', e)));
  }

  get supported() { return !!(this.RTC && this.media?.getUserMedia); }

  iceConfig() {
    const s = this.m.settings;
    const servers = [...DEFAULT_ICE];
    const urls = (s.turn?.urls || '').split(/[\s,]+/).filter((u) => /^turns?:/.test(u));
    if (urls.length) servers.push({ urls, username: s.turn.username || '', credential: s.turn.credential || '' });
    return { iceServers: servers, iceTransportPolicy: s.relayOnly && urls.length ? 'relay' : 'all' };
  }

  state() { return this.call; }

  async getMedia(video) {
    return this.media.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false,
    });
  }

  newCall({ id, chatId, media, direction, from }) {
    const chat = this.m.chats.get(chatId);
    this.call = {
      id, chatId, media, direction, from, isGroup: chat?.type === 'group',
      state: direction === 'out' ? 'ringing-out' : 'ringing-in',
      peers: new Map(), local: null, startedAt: 0, createdAt: Date.now(),
      muted: false, cameraOff: media !== 'video', screen: false, facing: 'user',
    };
    return this.call;
  }

  /* --------------------------------------------------------------- outgoing */

  async start(chatId, media = 'audio') {
    if (this.call) throw new Error('busy');
    const chat = this.m.chats.get(chatId);
    if (!chat || !this.m.canSend(chat)) throw new Error('cannot-call');
    const targets = this.m.participants(chat);
    if (targets.length + 1 > LIMITS.CALL_PARTICIPANTS) throw new Error('too-many');
    const call = this.newCall({ id: randomHex(12), chatId, media, direction: 'out', from: this.m.pubkey });
    try {
      call.local = await this.getMedia(media === 'video');
    } catch (e) {
      this.call = null;
      throw e;
    }
    this.emit('update', call);
    await this.m.sendSignal(targets, { t: 'ring', call: call.id, chat: chatId, media });
    call.ringTimer = setTimeout(() => {
      if (this.call === call && call.peers.size === 0) this.finish('no-answer');
    }, RING_TIMEOUT);
    return call;
  }

  /* --------------------------------------------------------------- incoming */

  async accept(withVideo) {
    const call = this.call;
    if (!call || call.state !== 'ringing-in') return;
    call.media = withVideo ? 'video' : 'audio';
    call.cameraOff = !withVideo;
    clearTimeout(call.ringTimer);
    try {
      call.local = await this.getMedia(withVideo);
    } catch (e) {
      await this.decline();
      throw e;
    }
    call.state = 'connecting';
    call.startedAt = Date.now();
    this.emit('update', call);
    const chat = this.m.chats.get(call.chatId);
    const targets = call.isGroup ? this.m.participants(chat) : [call.from];
    await this.m.sendSignal(targets, { t: 'join', call: call.id, chat: call.chatId });
    // Let my other devices stop ringing.
    await this.m.sendSignal([], { t: 'answered', call: call.id, chat: call.chatId, self: true }).catch(() => {});
  }

  async decline() {
    const call = this.call;
    if (!call) return;
    if (!call.isGroup) await this.m.sendSignal([call.from], { t: 'reject', call: call.id, chat: call.chatId }).catch(() => {});
    this.finish('declined');
  }

  async hangup() {
    const call = this.call;
    if (!call) return;
    const targets = call.state === 'ringing-out' && !call.isGroup
      ? this.m.participants(this.m.chats.get(call.chatId))
      : [...call.peers.keys()];
    if (targets.length) await this.m.sendSignal(targets, { t: 'leave', call: call.id, chat: call.chatId }).catch(() => {});
    this.finish('hangup');
  }

  /* --------------------------------------------------------------- peers */

  /** Creates the connection to one person. The side that offers adds the audio and video slots;
   *  the side that answers reuses the slots from the offer (see attachLocal). */
  peer(pk, { offerer = false } = {}) {
    const call = this.call;
    let p = call.peers.get(pk);
    if (p) return p;
    const pc = new this.RTC(this.iceConfig());
    p = { pk, pc, stream: null, state: 'new', pendingIce: [], audioSender: null, videoSender: null };
    call.peers.set(pk, p);
    if (offerer) {
      const audio = pc.addTransceiver('audio', { direction: 'sendrecv', streams: [call.local] });
      const video = pc.addTransceiver('video', { direction: 'sendrecv', streams: [call.local] });
      p.audioSender = audio.sender;
      p.videoSender = video.sender;
      this.sendLocalTracks(p);
    }
    pc.onicecandidate = (e) => {
      if (e.candidate) this.m.sendSignal([pk], { t: 'ice', call: call.id, chat: call.chatId, cand: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate }).catch(() => {});
    };
    pc.ontrack = (e) => {
      if (!p.stream) p.stream = e.streams[0] || new MediaStream();
      if (!p.stream.getTracks().includes(e.track)) p.stream.addTrack(e.track);
      this.emit('update', call);
    };
    pc.onconnectionstatechange = () => {
      p.state = pc.connectionState;
      if (pc.connectionState === 'connected' && call.state !== 'active') {
        call.state = 'active';
        if (!call.startedAt) call.startedAt = Date.now();
        clearTimeout(call.ringTimer);
      }
      if (pc.connectionState === 'failed') {
        try { pc.restartIce(); } catch { /* ignore */ }
        p.failTimer = setTimeout(() => { if (pc.connectionState === 'failed') this.dropPeer(pk); }, 15000);
      }
      this.emit('update', call);
    };
    return p;
  }

  sendLocalTracks(p) {
    const call = this.call;
    const at = call.local.getAudioTracks()[0] || null;
    const vt = (call.screen ? call.screenStream?.getVideoTracks()[0] : call.local.getVideoTracks()[0]) || null;
    p.audioSender?.replaceTrack(at);
    p.videoSender?.replaceTrack(vt);
  }

  /** Answering side: take the audio and video slots from the offer and send on them too. */
  attachLocal(p) {
    for (const t of p.pc.getTransceivers()) {
      const kind = t.receiver?.track?.kind;
      if (kind !== 'audio' && kind !== 'video') continue;
      t.direction = 'sendrecv';
      if (kind === 'audio' && !p.audioSender) p.audioSender = t.sender;
      if (kind === 'video' && !p.videoSender) p.videoSender = t.sender;
    }
    try { p.pc.getTransceivers().forEach((t) => t.sender.setStreams?.(this.call.local)); } catch { /* optional */ }
    this.sendLocalTracks(p);
  }

  dropPeer(pk) {
    const call = this.call;
    if (!call) return;
    const p = call.peers.get(pk);
    if (!p) return;
    clearTimeout(p.failTimer);
    try { p.pc.close(); } catch { /* ignore */ }
    call.peers.delete(pk);
    if (!call.isGroup || call.peers.size === 0) this.finish('ended');
    else this.emit('update', call);
  }

  async flushIce(p) {
    for (const c of p.pendingIce.splice(0)) {
      try { await p.pc.addIceCandidate(c); } catch { /* ignore */ }
    }
  }

  /* --------------------------------------------------------------- signalling */

  async onSignal({ from, self, chatId, data }) {
    const call = this.call;
    if (self) {
      // Another of my devices answered or declined: stop ringing here.
      if (call && call.id === data.call && call.state === 'ringing-in' && (data.t === 'answered' || data.t === 'join')) this.finish('answered-elsewhere');
      return;
    }
    switch (data.t) {
      case 'ring': {
        if (call) {
          if (call.id !== data.call) await this.m.sendSignal([from], { t: 'busy', call: data.call, chat: chatId });
          return;
        }
        const c = this.newCall({ id: data.call, chatId, media: data.media === 'video' ? 'video' : 'audio', direction: 'in', from });
        c.ringTimer = setTimeout(() => { if (this.call === c && c.state === 'ringing-in') this.finish('missed'); }, RING_TIMEOUT);
        this.emit('incoming', c);
        this.emit('update', c);
        return;
      }
      case 'join': {
        if (!call || call.id !== data.call || call.state === 'ringing-in') return;
        if (call.peers.size + 2 > LIMITS.CALL_PARTICIPANTS) return;
        if (call.peers.has(from)) return;
        clearTimeout(call.ringTimer);
        call.state = call.state === 'active' ? 'active' : 'connecting';
        if (!call.startedAt) call.startedAt = Date.now();
        const p = this.peer(from, { offerer: true });
        const offer = await p.pc.createOffer();
        await p.pc.setLocalDescription(offer);
        await this.m.sendSignal([from], { t: 'offer', call: call.id, chat: call.chatId, sdp: p.pc.localDescription.sdp });
        this.emit('update', call);
        return;
      }
      case 'offer': {
        if (!call || call.id !== data.call || call.state === 'ringing-in' || typeof data.sdp !== 'string') return;
        let p = call.peers.get(from);
        if (p && p.pc.signalingState === 'have-local-offer') {
          // Both sides offered at once: the side with the larger key gives way and starts over as the answering side.
          if (this.m.pubkey < from) return;
          try { p.pc.close(); } catch { /* ignore */ }
          call.peers.delete(from);
          p = null;
        }
        if (!p) p = this.peer(from);
        await p.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        this.attachLocal(p);
        await this.flushIce(p);
        const answer = await p.pc.createAnswer();
        await p.pc.setLocalDescription(answer);
        await this.m.sendSignal([from], { t: 'answer', call: call.id, chat: call.chatId, sdp: p.pc.localDescription.sdp });
        return;
      }
      case 'answer': {
        const p = call?.peers.get(from);
        if (!p || call.id !== data.call || typeof data.sdp !== 'string') return;
        await p.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        await this.flushIce(p);
        return;
      }
      case 'ice': {
        if (!call || call.id !== data.call || !data.cand || typeof data.cand !== 'object') return;
        const p = call.peers.get(from);
        if (!p) return;
        if (p.pc.remoteDescription) { try { await p.pc.addIceCandidate(data.cand); } catch { /* ignore */ } } else p.pendingIce.push(data.cand);
        return;
      }
      case 'leave': {
        if (!call || call.id !== data.call) return;
        if (call.state === 'ringing-in') { this.finish('missed'); return; }
        this.dropPeer(from);
        if (!call.isGroup && this.call === call) this.finish('ended');
        return;
      }
      case 'reject':
      case 'busy': {
        if (!call || call.id !== data.call || call.isGroup) return;
        this.finish(data.t === 'busy' ? 'busy' : 'declined');
        return;
      }
      default:
    }
  }

  /* --------------------------------------------------------------- controls */

  toggleMute() {
    const call = this.call;
    if (!call?.local) return;
    call.muted = !call.muted;
    for (const t of call.local.getAudioTracks()) t.enabled = !call.muted;
    this.emit('update', call);
  }

  async toggleCamera() {
    const call = this.call;
    if (!call?.local) return;
    let vt = call.local.getVideoTracks()[0];
    if (!vt) {
      const s = await this.media.getUserMedia({ video: { facingMode: call.facing } });
      vt = s.getVideoTracks()[0];
      call.local.addTrack(vt);
      for (const p of call.peers.values()) await p.videoSender?.replaceTrack(vt);
      call.cameraOff = false;
      call.media = 'video';
    } else {
      call.cameraOff = !call.cameraOff;
      vt.enabled = !call.cameraOff;
    }
    this.emit('update', call);
  }

  async switchCamera() {
    const call = this.call;
    if (!call?.local || call.cameraOff) return;
    call.facing = call.facing === 'user' ? 'environment' : 'user';
    const s = await this.media.getUserMedia({ video: { facingMode: call.facing } });
    const vt = s.getVideoTracks()[0];
    const old = call.local.getVideoTracks()[0];
    if (old) { call.local.removeTrack(old); old.stop(); }
    call.local.addTrack(vt);
    for (const p of call.peers.values()) await p.videoSender?.replaceTrack(vt);
    this.emit('update', call);
  }

  async toggleScreen() {
    const call = this.call;
    if (!call || !this.media.getDisplayMedia) return;
    if (call.screen) {
      call.screenStream?.getTracks().forEach((t) => t.stop());
      call.screen = false;
      const vt = call.local.getVideoTracks()[0] || null;
      for (const p of call.peers.values()) await p.videoSender?.replaceTrack(vt);
    } else {
      const s = await this.media.getDisplayMedia({ video: true, audio: false });
      const st = s.getVideoTracks()[0];
      call.screenStream = s;
      call.screen = true;
      st.onended = () => { if (this.call === call && call.screen) this.toggleScreen(); };
      for (const p of call.peers.values()) await p.videoSender?.replaceTrack(st);
    }
    this.emit('update', call);
  }

  /* --------------------------------------------------------------- end */

  finish(reason) {
    const call = this.call;
    if (!call) return;
    clearTimeout(call.ringTimer);
    for (const p of call.peers.values()) { clearTimeout(p.failTimer); try { p.pc.close(); } catch { /* ignore */ } }
    call.local?.getTracks().forEach((t) => t.stop());
    call.screenStream?.getTracks().forEach((t) => t.stop());
    const duration = call.startedAt ? Math.round((Date.now() - call.startedAt) / 1000) : 0;
    const missed = call.direction === 'in' && !call.startedAt && reason !== 'answered-elsewhere';
    this.call = null;
    this.m.addCallLog(call.chatId, {
      callId: call.id, media: call.media, outgoing: call.direction === 'out', from: call.from,
      duration, missed, reason, ts: call.createdAt,
    }).catch(() => {});
    this.emit('ended', { call, reason, duration });
    this.emit('update', null);
  }
}
