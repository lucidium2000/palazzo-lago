import * as THREE from 'three';
import { opusVoiceSdp } from './scale';

/**
 * Voice chat for the room: WebRTC audio calls between friends, each one's handshake
 * (offer/answer, with ICE candidates gathered up front) travels over the
 * game's own connection in small chunks (addressed to that friend: the others
 * ignore them). Of each pair, the player with the smaller id places the call.
 * Each friend's voice plays from their
 * avatar's head as positional audio, so in VR they sound like they're beside
 * you. STUN only (no relay server), so a few very strict networks can't connect.
 *
 * With eight players a full mesh would be seven calls each, so calls are kept
 * only with the friends you can hear (session.ts picks them with
 * scale.ts pickVoicePeers: the nearest five within ~25 m in the same area,
 * plus anyone on the stage mic, and everyone while you're on it). A friend who
 * walks out of range is paused, not hung up: nothing sent to them (the mic
 * track comes off the call), their voice not played; walk back and it resumes
 * at once. Paused for PAUSE_DROP seconds, the call is hung up (both sides) and
 * placed again when they come near. Voice is Opus mono at ~24 kbps.
 */

/** A paused call this long (s) is hung up (placed again when they come near). */
export const PAUSE_DROP = 20;
/** Voice bitrate (kbps): Opus mono. */
export const VOICE_KBPS = 24;

const ICE: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const CHUNK = 900;

interface Link {
  pc: RTCPeerConnection;
  audio: THREE.PositionalAudio | null;
  el: HTMLAudioElement | null;
  parts: Map<string, string[]>;
  started: boolean;
  /** Listens to their incoming voice (drives their avatar's mouth, in sync with what you hear). */
  analyser: AnalyserNode | null;
  level: number;
  /** Their voice is playing through the stage PA (party/stagemic.ts), so their avatar's own voice is silent. */
  onPA: boolean;
  /** Out of hearing range: since when (s, the clock `tick` gets), or null while live. */
  pausedAt: number | null;
  /** Their incoming track (disabled while paused). */
  track: MediaStreamTrack | null;
}

/** A friend's voice from their avatar (its gain; 0 while they're on the stage PA). */
const AVATAR_VOL = 1.6;

export class Voice {
  /** Mic is on and we're taking part. */
  enabled = false;
  muted = false;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(512);
  private smooth = 0;
  private links = new Map<string, Link>();
  readonly anchor = new Map<string, THREE.Object3D>();
  onChange: (() => void) | null = null;
  /** Friends to keep live calls with (null: everyone, before the session has said). */
  allowed: Set<string> | null = null;
  /** Friends whose voice is on (as they last said). */
  private remoteOn = new Map<string, boolean>();
  private now = 0;

  constructor(
    private send: (k: string, d: unknown) => void,
    private listener: THREE.AudioListener,
    private scene: THREE.Scene,
    /** My id as the others see me (decides who calls whom, and which handshakes are mine). */
    private self: string,
  ) {}

  /** Asks for the microphone. Returns an error message, or null when voice is on. */
  async enable(): Promise<string | null> {
    if (this.enabled) return null;
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') return window.top !== window.self ? 'Voice chat is blocked inside this embedded window: open the casino on its own page (start screen) or from your own web host' : 'Voice chat is not supported in this browser';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      const name = (e as DOMException).name;
      return name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Microphone access was blocked (allow it in the browser, or open the game outside the embedded viewer)'
        : 'No microphone found';
    }
    // A level meter on your own mic drives your avatar's mouth.
    try {
      const ctx = this.listener.context;
      const src = ctx.createMediaStreamSource(this.stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      src.connect(this.analyser);
    } catch {
      this.analyser = null;
    }
    this.enabled = true;
    this.muted = false;
    this.onChange?.();
    return null;
  }

  setMuted(m: boolean) {
    this.muted = m;
    for (const t of this.stream?.getAudioTracks() ?? []) t.enabled = !m;
    this.onChange?.();
  }

  disable() {
    for (const id of [...this.links.keys()]) this.drop(id);
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
    this.enabled = false;
    this.onChange?.();
  }

  /** How loud you're talking right now, 0..1 (0 when muted). */
  private rbuf = new Float32Array(512);
  private fbuf = new Uint8Array(256);

  /**
   * How loud your friend is speaking right now (0..1) and how "open" the
   * sound is (vowels carry more low-mid energy than consonants), from the
   * voice you're hearing. Null when there's no audio from them.
   */
  remoteLevel(id: string): { level: number; vowel: number } | null {
    const l = this.links.get(id);
    const an = l?.analyser;
    if (!an) return null;
    an.getFloatTimeDomainData(this.rbuf);
    let sum = 0;
    for (const v of this.rbuf) sum += v * v;
    const rms = Math.sqrt(sum / this.rbuf.length);
    const target = Math.min(1, Math.max(0, (rms - 0.008) * 10));
    l.level += (target - l.level) * (target > l.level ? 0.75 : 0.4);
    an.getByteFrequencyData(this.fbuf);
    // Share of energy in the vowel band (~300–1000 Hz) vs. everything above it.
    const bin = this.listener.context.sampleRate / an.fftSize;
    let lo = 0,
      hi = 1;
    for (let i = 1; i < this.fbuf.length; i++) {
      const f = i * bin;
      if (f > 250 && f < 1000) lo += this.fbuf[i];
      else if (f >= 1000 && f < 6000) hi += this.fbuf[i];
    }
    return { level: l.level, vowel: Math.min(1, lo / (lo + hi) * 1.6) };
  }

  level(): number {
    if (!this.analyser || this.muted) return (this.smooth *= 0.6);
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) sum += v * v;
    const rms = Math.sqrt(sum / this.buf.length);
    const target = Math.min(1, Math.max(0, (rms - 0.012) * 9));
    this.smooth += (target - this.smooth) * (target > this.smooth ? 0.7 : 0.35);
    return this.smooth;
  }

  /** The mic stream voice chat holds (the stage mic borrows it rather than asking again). */
  get micStream(): MediaStream | null {
    return this.enabled ? this.stream : null;
  }

  /** A friend's incoming voice, before their avatar's distance falloff (the stage PA taps it). */
  remoteSource(id: string): AudioNode | null {
    return (this.links.get(id)?.audio?.source as AudioNode | undefined) ?? null;
  }

  /**
   * Their voice is on the stage PA (true): their avatar's positional voice is
   * silenced so you never hear them twice; false puts it back.
   */
  setOnPA(id: string, on: boolean) {
    const l = this.links.get(id);
    if (!l) return;
    l.onPA = on;
    l.audio?.setVolume(on || l.pausedAt !== null ? 0 : AVATAR_VOL);
  }

  get connectedCount() {
    let n = 0;
    for (const l of this.links.values()) if (l.pc.connectionState === 'connected' && l.pausedAt === null) n++;
    return n;
  }

  /** Calls open (live or paused), by friend id (tests). */
  get calls(): { id: string; paused: boolean }[] {
    return [...this.links].map(([id, l]) => ({ id, paused: l.pausedAt !== null }));
  }

  private ok(id: string) {
    return !this.allowed || this.allowed.has(id);
  }

  /**
   * The friends to keep live calls with: the rest are paused (and hung up
   * after PAUSE_DROP s), and calls to newly near friends are placed (by the
   * smaller id of each pair, as ever).
   */
  setAllowed(ids: Set<string>) {
    this.allowed = ids;
    for (const [id, l] of this.links) this.pause(l, !ids.has(id));
    if (!this.enabled) return;
    for (const id of ids) if (!this.links.has(id) && this.remoteOn.get(id) && callerOf(this.self, id)) void this.call(id);
  }

  /** Pause (true) or resume a call: the mic off the call and their voice silenced, or both back. */
  private pause(l: Link, paused: boolean) {
    if (paused === (l.pausedAt !== null)) return;
    l.pausedAt = paused ? this.now : null;
    const mic = this.stream?.getAudioTracks()[0] ?? null;
    for (const s of l.pc.getSenders?.() ?? []) {
      if (s.track && paused) void s.replaceTrack(null).catch(() => {});
      else if (!s.track && !paused && mic) void s.replaceTrack(mic).catch(() => {});
    }
    if (l.track) l.track.enabled = !paused;
    l.audio?.setVolume(paused || l.onPA ? 0 : AVATAR_VOL);
    this.onChange?.();
  }

  /** The clock (s): calls paused too long are hung up. */
  tick(now: number) {
    this.now = now;
    for (const [id, l] of [...this.links]) {
      if (l.pausedAt !== null && now - l.pausedAt > PAUSE_DROP) {
        this.send('vsig', { to: id, bye: 1 });
        this.drop(id);
        this.onChange?.();
      }
    }
  }

  /**
   * A friend's voice flag changed (or we just enabled ours): of the two,
   * the one with the smaller id starts the call once both have voice on.
   */
  sync(id: string, remoteOn: boolean) {
    this.remoteOn.set(id, remoteOn);
    const link = this.links.get(id);
    if (!remoteOn || !this.enabled) {
      if (link) this.drop(id);
      return;
    }
    if (link || !callerOf(this.self, id) || !this.ok(id)) return;
    void this.call(id);
  }

  private makeLink(id: string): Link {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const link: Link = { pc, audio: null, el: null, parts: new Map(), started: false, analyser: null, level: 0, onPA: false, pausedAt: null, track: null };
    for (const t of this.stream?.getAudioTracks() ?? []) {
      const sender = pc.addTrack(t, this.stream!);
      // Voice needs little: cap the encoder at ~24 kbps (the SDP asks the other side for the same).
      try {
        const p = sender.getParameters();
        if (p.encodings?.length) {
          p.encodings[0].maxBitrate = VOICE_KBPS * 1000;
          void sender.setParameters(p).catch(() => {});
        }
      } catch {
        /* older browsers: the SDP's bitrate still applies */
      }
    }
    pc.ontrack = (ev) => {
      link.track = ev.track;
      if (link.pausedAt !== null) ev.track.enabled = false;
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      // Chrome only starts pulling a remote stream into Web Audio once a media element plays it.
      const el = new Audio();
      el.srcObject = stream;
      el.muted = true;
      void el.play().catch(() => {});
      const audio = new THREE.PositionalAudio(this.listener);
      audio.setMediaStreamSource(stream);
      audio.setRefDistance(1.2);
      audio.setRolloffFactor(0.8);
      audio.setDistanceModel('inverse');
      audio.setVolume(link.onPA || link.pausedAt !== null ? 0 : AVATAR_VOL);
      // Tap their voice (before distance attenuation) to move their mouth.
      try {
        const an = this.listener.context.createAnalyser();
        an.fftSize = 512;
        (audio.source as AudioNode).connect(an);
        link.analyser = an;
      } catch {
        /* no analyser: falls back to the level they send */
      }
      this.scene.add(audio);
      link.audio = audio;
      link.el = el;
      this.onChange?.();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        this.drop(id);
        this.onChange?.();
      } else this.onChange?.();
    };
    this.links.set(id, link);
    // A call from (or to) someone out of range: set up, but paused until they come near.
    if (!this.ok(id)) this.pause(link, true);
    return link;
  }

  private async call(id: string) {
    const link = this.makeLink(id);
    if (!this.stream) link.pc.addTransceiver('audio', { direction: 'recvonly' });
    const offer = await link.pc.createOffer();
    await link.pc.setLocalDescription(offer);
    await gathered(link.pc);
    this.sendSdp(id, 'offer', opusVoiceSdp(link.pc.localDescription!.sdp, VOICE_KBPS));
  }

  private sendSdp(to: string, type: 'offer' | 'answer', sdp: string) {
    const key = Math.random().toString(36).slice(2, 8);
    const n = Math.ceil(sdp.length / CHUNK);
    for (let i = 0; i < n; i++) {
      // Spaced out so each chunk rides its own update.
      setTimeout(() => this.send('vsig', { to, key, type, i, n, s: sdp.slice(i * CHUNK, (i + 1) * CHUNK) }), i * 180);
    }
  }

  /** A chunk of the other side's offer/answer arrived. */
  async signal(from: string, me: string | null, d: { to?: string; key: string; type: 'offer' | 'answer'; i: number; n: number; s: string; bye?: number }) {
    // Every friend hears every chunk: only the ones addressed to me count.
    if (d.to && me && d.to !== me) return;
    // They hung up a call that was paused too long: so do we (it's placed again when they come near).
    if (d.bye) {
      this.drop(from);
      this.onChange?.();
      return;
    }
    if (!this.enabled) return;
    let link = this.links.get(from);
    if (d.type === 'offer' && link && link.started) return;
    if (!link) {
      if (d.type !== 'offer') return;
      link = this.makeLink(from);
    }
    const parts = link.parts.get(d.key) ?? new Array<string>(d.n);
    parts[d.i] = d.s;
    link.parts.set(d.key, parts);
    if (parts.filter((x) => x !== undefined).length < d.n) return;
    link.parts.delete(d.key);
    const sdp = parts.join('');
    try {
      if (d.type === 'offer') {
        link.started = true;
        await link.pc.setRemoteDescription({ type: 'offer', sdp });
        const answer = await link.pc.createAnswer();
        await link.pc.setLocalDescription(answer);
        await gathered(link.pc);
        this.sendSdp(from, 'answer', opusVoiceSdp(link.pc.localDescription!.sdp, VOICE_KBPS));
      } else if (link.pc.signalingState === 'have-local-offer') {
        await link.pc.setRemoteDescription({ type: 'answer', sdp });
        link.started = true;
      }
    } catch (e) {
      console.warn('voice handshake failed', e);
      this.drop(from);
    }
  }

  /** Places the friend's voice at their head. */
  update(id: string, head: THREE.Vector3) {
    const a = this.links.get(id)?.audio;
    if (a) a.position.copy(head);
  }

  drop(id: string) {
    const l = this.links.get(id);
    if (!l) return;
    l.pc.close();
    if (l.audio) {
      l.audio.disconnect();
      this.scene.remove(l.audio);
    }
    if (l.el) l.el.srcObject = null;
    this.links.delete(id);
  }
}

/** Of two players, who places the voice call (the other answers): the smaller id. */
export function callerOf(me: string, them: string) {
  return me < them;
}

function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    pc.addEventListener('icegatheringstatechange', check);
    setTimeout(done, 2500);
  });
}
