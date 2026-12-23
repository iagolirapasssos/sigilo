import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startRelay } from '../relay.mjs';
import { client, waitFor } from '../helpers.js';
import { CallManager } from '../../src/core/calls.js';

// Minimal stand-ins for WebRTC so the signalling flow can run in Node.
class FakeTrack { constructor(kind) { this.kind = kind; this.enabled = true; } stop() { this.stopped = true; } }
class FakeStream {
  constructor(tracks = []) { this.tracks = tracks; }
  getTracks() { return this.tracks; } getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); } addTrack(t) { this.tracks.push(t); } removeTrack(t) { this.tracks = this.tracks.filter((x) => x !== t); }
}
globalThis.MediaStream = FakeStream;
class FakePC {
  constructor() { this.signalingState = 'stable'; this.connectionState = 'new'; this.remoteDescription = null; this.tr = []; }
  addTransceiver(kind) { const t = { receiver: { track: { kind } }, sender: { track: null, replaceTrack: async (x) => { t.sender.track = x; } }, direction: 'sendrecv' }; this.tr.push(t); return t; }
  getTransceivers() { return this.tr; }
  async createOffer() { return { type: 'offer', sdp: 'v=0 offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'v=0 answer' }; }
  async setLocalDescription(d) {
    if (d.type === 'rollback') { this.signalingState = 'stable'; this.localDescription = null; return; }
    this.localDescription = d; this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
    if (d.type === 'answer') this.connect();
  }
  async setRemoteDescription(d) { if (d.type === 'offer' && !this.tr.length) { this.addTransceiver('audio').direction = 'recvonly'; this.addTransceiver('video').direction = 'recvonly'; } this.remoteDescription = d; this.signalingState = d.type === 'offer' ? 'have-remote-offer' : 'stable'; if (d.type === 'answer') this.connect(); }
  connect() { setTimeout(() => { this.connectionState = 'connected'; this.onconnectionstatechange?.(); }, 10); }
  async addIceCandidate() {}
  close() { this.closed = true; }
  restartIce() {}
}
const media = { getUserMedia: async (c) => new FakeStream([new FakeTrack('audio'), ...(c.video ? [new FakeTrack('video')] : [])]) };

let relay; const clients = [];
beforeAll(async () => { relay = await startRelay(0); });
afterAll(async () => { for (const c of clients) c.stop(); await relay.close(); });

describe('call signalling', () => {
  it('rings, answers, connects and hangs up', async () => {
    const a = await client(relay.url, { name: 'A' }); const b = await client(relay.url, { name: 'B' });
    clients.push(a, b);
    await a.addContact({ pubkey: b.pubkey }); await b.addContact({ pubkey: a.pubkey });
    const ca = new CallManager(a, { RTCPeerConnection: FakePC, mediaDevices: media });
    const cb = new CallManager(b, { RTCPeerConnection: FakePC, mediaDevices: media });
    let rang = null; cb.on('incoming', (c) => { rang = c; });
    await ca.start('dm:' + b.pubkey, 'video');
    await waitFor(() => rang);
    expect(rang.media).toBe('video');
    await cb.accept(true);
    await waitFor(() => ca.call?.state === 'active' && cb.call?.state === 'active');
    // The answering side sends its own camera and microphone on the offer's slots.
    const bp = [...cb.call.peers.values()][0];
    expect(bp.pc.getTransceivers()).toHaveLength(2);
    expect(bp.pc.getTransceivers().every((t) => t.direction === 'sendrecv' && t.sender.track)).toBe(true);
    await ca.hangup();
    await waitFor(() => !cb.call);
    const logs = (await a.messages('dm:' + b.pubkey)).filter((m) => m.kind === 'call');
    expect(logs).toHaveLength(1);
    expect(logs[0].info.outgoing).toBe(true);
  });

  it('reports busy and declined calls', async () => {
    const a = await client(relay.url); const b = await client(relay.url);
    clients.push(a, b);
    await a.addContact({ pubkey: b.pubkey }); await b.addContact({ pubkey: a.pubkey });
    const ca = new CallManager(a, { RTCPeerConnection: FakePC, mediaDevices: media });
    const cb = new CallManager(b, { RTCPeerConnection: FakePC, mediaDevices: media });
    let ended = null; ca.on('ended', (e) => { ended = e; });
    cb.on('incoming', () => cb.decline());
    await ca.start('dm:' + b.pubkey, 'audio');
    await waitFor(() => ended);
    expect(ended.reason).toBe('declined');
    const bl = (await b.messages('dm:' + a.pubkey)).filter((m) => m.kind === 'call');
    expect(bl[0].info.missed).toBe(true);
  });

  it('connects everyone in a group call', async () => {
    const [a, b, c] = [await client(relay.url), await client(relay.url), await client(relay.url)];
    clients.push(a, b, c);
    for (const [x, y] of [[a, b], [a, c], [b, a], [c, a], [b, c], [c, b]]) await x.addContact({ pubkey: y.pubkey });
    const g = await a.createGroup({ name: 'G', members: [b.pubkey, c.pubkey] });
    await waitFor(() => b.chats.get(g.id) && c.chats.get(g.id));
    const [ca, cb, cc] = [a, b, c].map((m) => new CallManager(m, { RTCPeerConnection: FakePC, mediaDevices: media }));
    cb.on('incoming', () => cb.accept(false));
    cc.on('incoming', () => setTimeout(() => cc.accept(false), 300));
    await ca.start(g.id, 'audio');
    await waitFor(() => ca.call?.peers.size === 2 && cb.call?.peers.size === 2 && cc.call?.peers.size === 2, 10000);
    await waitFor(() => [ca, cb, cc].every((x) => [...x.call.peers.values()].every((p) => p.state === 'connected')));
    await cb.hangup();
    await waitFor(() => ca.call?.peers.size === 1 && cc.call?.peers.size === 1);
    expect(ca.call).not.toBeNull();
  });
});
