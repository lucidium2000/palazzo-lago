import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Mouths, MOUTH_FADE, type MouthClock } from '../src/client/mouths';
import { mouthOf, Voices } from '../src/client/voices';
import { lineId } from '../src/client/speech';

/** A clock you step by hand. */
function fakeClock() {
  let t = 0;
  let id = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  const clock: MouthClock = {
    set: (fn, ms) => {
      due.set(++id, { at: t + ms, fn });
      return id;
    },
    clear: (h) => void due.delete(h as number),
  };
  return {
    clock,
    advance(ms: number) {
      t += ms;
      for (const [k, d] of [...due]) {
        if (d.at <= t) {
          due.delete(k);
          d.fn();
        }
      }
    },
    get waiting() {
      return due.size;
    },
  };
}

describe('one voice per person (mouths.ts)', () => {
  it('a new line cuts off the one they were saying, with a short fade', () => {
    const m = new Mouths();
    const p = {};
    const stops: number[] = [];
    const a = { stop: (f: number) => stops.push(f) };
    const b = { stop: (f: number) => stops.push(f) };
    m.begin(p, a);
    expect(m.active(p)).toBe(1);
    m.begin(p, b);
    expect(stops).toEqual([MOUTH_FADE]);
    expect(MOUTH_FADE).toBeGreaterThanOrEqual(0.06);
    expect(MOUTH_FADE).toBeLessThanOrEqual(0.12);
    expect(m.active(p)).toBe(1);
    expect(m.cut).toBe(1);
    // The first line ending late doesn't take the second off them.
    m.end(p, a);
    expect(m.speaking(p)).toBe(true);
    m.end(p, b);
    expect(m.speaking(p)).toBe(false);
  });

  it('different people talk at the same time; only their own lines cut each other off', () => {
    const m = new Mouths();
    const p = {},
      q = {};
    let stopped = 0;
    m.begin(p, { stop: () => stopped++ });
    m.begin(q, { stop: () => stopped++ });
    expect(stopped).toBe(0);
    expect(m.active(p) + m.active(q)).toBe(2);
  });

  it('a queued line from an older moment is dropped when they start another (or are hushed)', () => {
    const c = fakeClock();
    const m = new Mouths(c.clock);
    const p = {};
    const said: string[] = [];
    m.later(p, 1, () => said.push('old follow-up'));
    expect(m.queued(p)).toBe(1);
    m.begin(p, { stop() {} });
    c.advance(2000);
    expect(said).toEqual([]);
    expect(m.dropped).toBe(1);
    m.later(p, 0.5, () => said.push('next'));
    expect(m.hush(p)).toBe(true);
    c.advance(1000);
    expect(said).toEqual([]);
    // One that isn't superseded is said.
    m.later(p, 0.5, () => said.push('answer'));
    c.advance(600);
    expect(said).toEqual(['answer']);
    expect(m.queued(p)).toBe(0);
    expect(c.waiting).toBe(0);
  });

  it('a cancelled queued line is never said', () => {
    const c = fakeClock();
    const m = new Mouths(c.clock);
    const p = {};
    let n = 0;
    const cancel = m.later(p, 0.2, () => n++);
    cancel();
    c.advance(500);
    expect(n).toBe(0);
    expect(m.hush(p)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// voices.ts talk(): two lines from the same person, fast, through a fake Web Audio graph
// ---------------------------------------------------------------------------

interface FakeSource {
  started: number;
  stopped: number;
  buffer: unknown;
  onended: unknown;
}

function fakeAudio() {
  const sources: FakeSource[] = [];
  const ramps: number[] = [];
  const param = (v = 1) => ({
    value: v,
    setTargetAtTime(x: number) {
      this.value = x;
    },
    linearRampToValueAtTime(x: number) {
      ramps.push(x);
      this.value = x;
    },
    setValueAtTime(x: number) {
      this.value = x;
    },
    cancelScheduledValues() {},
  });
  const node = () => ({ connect() {}, disconnect() {} });
  const ctx = {
    currentTime: 0,
    state: 'running',
    sampleRate: 48000,
    createGain: () => ({ ...node(), gain: param(1) }),
    createPanner: () => ({ ...node(), positionX: param(0), positionY: param(0), positionZ: param(0), orientationX: param(0), orientationY: param(0), orientationZ: param(1) }),
    createAnalyser: () => ({ ...node(), fftSize: 512, smoothingTimeConstant: 0, context: null, getFloatTimeDomainData() {}, getByteFrequencyData() {} }),
    createBufferSource: () => {
      const s = {
        ...node(),
        buffer: null as unknown,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        onended: null as unknown,
        playbackRate: param(1),
        detune: param(0),
        started: 0,
        stopped: 0,
        start() {
          this.started++;
        },
        stop() {
          this.stopped++;
        },
      };
      sources.push(s);
      return s;
    },
    decodeAudioData: async () => ({ duration: 2 }),
  };
  const listener = Object.assign(new THREE.Object3D(), { context: ctx, getInput: () => node(), timeDelta: 0 });
  return { ctx, listener, sources, ramps };
}

describe('voices.ts: one audio source per speaker', () => {
  const g = globalThis as Record<string, unknown>;
  const saved = { document: g.document, fetch: g.fetch };
  beforeAll(() => {
    g.document = { baseURI: 'http://localhost/' };
    g.fetch = async () => ({ ok: true, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) });
  });
  afterAll(() => {
    g.document = saved.document;
    g.fetch = saved.fetch;
  });

  const LINES = ['Evening! What can I get you?', 'Oh, hello there.'];
  function rig() {
    const a = fakeAudio();
    const v = new Voices();
    const captions: string[] = [];
    const unsaid: string[] = [];
    const hud = { say: (who: string, t: string) => captions.push(`${who}: ${t}`), unsay: (who: string) => unsaid.push(who), presenting: false };
    v.init({ listener: a.listener, muted: false, say() {} } as never, hud as never, new THREE.Scene());
    (v as unknown as { index: Record<string, Record<string, number>> }).index = { af_bella: Object.fromEntries(LINES.map((l) => [lineId('af_bella', l), 2])) };
    v.captions = true;
    const person = { pos: new THREE.Vector3(1, 0, 1), seated: false, look: { height: 1.7 } };
    return { a, v, person, captions, unsaid };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('two rapid lines: only the second plays (the first never starts)', async () => {
    const { a, v, person } = rig();
    v.talk({ who: 'Bartender', text: LINES[0], voice: 'af_bella', at: mouthOf(person) });
    v.talk({ who: 'Bartender', text: LINES[1], voice: 'af_bella', at: mouthOf(person) });
    await flush();
    await flush();
    expect(v.playing(person)).toBe(1);
    expect(a.sources.filter((s) => s.started && !s.stopped).length).toBe(1);
  });

  it('a new line while one plays: the first fades out fast and stops, only the new one is heard, its caption replaces the old', async () => {
    const { a, v, person, captions, unsaid } = rig();
    v.talk({ who: 'Bartender', text: LINES[0], voice: 'af_bella', at: mouthOf(person) });
    await flush();
    await flush();
    expect(v.playing(person)).toBe(1);
    const first = a.sources[0];
    expect(first.started).toBe(1);
    v.talk({ who: 'Bartender', text: LINES[1], voice: 'af_bella', at: mouthOf(person) });
    // At once: the first no longer counts (its mouth closes), and it's fading to silence.
    expect(v.speaking(person)).toBe(true);
    expect(a.ramps).toContain(0);
    expect(unsaid).toEqual(['Bartender']);
    expect(captions.at(-1)).toBe(`Bartender: ${LINES[1]}`);
    await flush();
    await flush();
    expect(v.playing(person)).toBe(1);
    // ...and within ~0.1 s it has stopped.
    await wait(MOUTH_FADE * 1000 + 60);
    expect(first.stopped).toBe(1);
    const live = a.sources.filter((s) => s.started && !s.stopped);
    expect(live.length).toBe(1);
    expect(live[0]).not.toBe(first);
  });

  it('a follow-up queued for later is dropped when they start another line', async () => {
    const { v, person } = rig();
    let said = 0;
    v.later(person, 0.03, () => said++);
    v.talk({ who: 'Bartender', text: LINES[0], voice: 'af_bella', at: mouthOf(person) });
    await wait(80);
    expect(said).toBe(0);
  });

  it('hush (you started talking to them): the line stops with a short fade, nothing left playing', async () => {
    const { a, v, person } = rig();
    const hushed: object[] = [];
    v.onHush = (p) => hushed.push(p);
    v.talk({ who: 'Bartender', text: LINES[0], voice: 'af_bella', at: mouthOf(person) });
    await flush();
    await flush();
    expect(v.hush(person)).toBe(true);
    expect(v.speaking(person)).toBe(false);
    expect(hushed).toEqual([person]);
    await wait(MOUTH_FADE * 1000 + 60);
    expect(a.sources[0].stopped).toBe(1);
    expect(v.playing()).toBe(0);
    expect(v.hush(person)).toBe(false);
  });

  it('two different people still talk over each other (a crowd)', async () => {
    const { v, person } = rig();
    const other = { pos: new THREE.Vector3(-1, 0, 1), seated: true, look: { height: 1.8 } };
    v.talk({ who: 'Bartender', text: LINES[0], voice: 'af_bella', at: mouthOf(person) });
    v.talk({ who: 'Guest', text: LINES[1], voice: 'af_bella', at: mouthOf(other) });
    await flush();
    await flush();
    expect(v.playing(person)).toBe(1);
    expect(v.playing(other)).toBe(1);
  });
});
