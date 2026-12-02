/**
 * "They move their mouth (or laugh) but I hear nothing": the invariants that
 * keep it from happening. A mouth (and a laugh) only moves with a sound that
 * is really playing; every line the talk system can choose has a take, or is
 * filtered out (the nearest recorded line answers instead).
 */
import * as THREE from 'three';
import { readFileSync, existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GUESTS, SPEAKERS, elVoice } from '../src/client/cast';
import { INTENTS, type IntentHit, type TalkPlace } from '../src/client/intents';
import { CREW_VOICES, STAFF, lineId } from '../src/client/speech';
import { newMem, respond } from '../src/client/talk';
import { bareLine } from '../src/client/talklines';
import { LAUGH_LINES, LAUGH_TEXTS, laughLine } from '../src/client/laughs';
import { mouthWant } from '../src/client/faces';
import { mouthOf, Voices } from '../src/client/voices';
import { fakeAudio } from './helpers/fakeaudio';

const index = JSON.parse(new TextDecoder().decode(readFileSync('public/voices/index.json'))).voices as Record<string, Record<string, number>>;
const recorded = (v: string, t: string) => index[v]?.[lineId(v, t)] !== undefined;

describe('every line talk.ts can choose has a take, or is filtered out', () => {
  const CREW: Record<string, string> = { crew_rocco: CREW_VOICES[0], crew_dev: CREW_VOICES[1], crew_mikey: CREW_VOICES[2] };
  const voicesOf = (id: string): [string, string] => {
    const g = GUESTS.find((c) => c.id === id);
    if (g) return [elVoice(id), g.fallback];
    if (CREW[id]) return [elVoice(id), CREW[id]];
    return [elVoice(id), (STAFF as Record<string, string>)[id] ?? STAFF.bartender];
  };
  const speakers = [...new Set([...GUESTS.map((g) => g.id), ...SPEAKERS.map((s) => s.id)])].filter((id) => !['announcer', 'dj'].includes(id) && !id.startsWith('you_'));
  const places: (TalkPlace | undefined)[] = [undefined, 'bar', 'bathroom', 'cashier', 'food', 'bowling', 'exit', 'desk', 'pool', 'poker', 'shop'];

  it('every speaker, every intent (and an acknowledgement), at the party or not: the line chosen is recorded in their voice', () => {
    const silent: string[] = [];
    let n = 0;
    for (const sp of speakers) {
      const [v0, v1] = voicesOf(sp);
      const has = (l: string) => recorded(v0, l) || recorded(v1, l);
      const hits: (IntentHit | null)[] = [null];
      for (const def of INTENTS)
        for (const place of def.slot === 'place' || ['where', 'lost'].includes(def.id) ? places : [undefined]) hits.push({ id: def.id, def, conf: 1, slots: place ? { place } : {}, text: def.id, words: 3 });
      for (const hit of hits)
        for (const party of [false, true])
          for (const r of [0.1, 0.6, 0.95]) {
            const mem = newMem();
            // As dialogue.ts calls it (nearReact, a conversation's aside): recorded lines only.
            const out = respond({ id: sp, heard: 'x y z', hit, addressed: true, party, phase: 'dj', mem, now: 1000, has, usable: (l) => has(bareLine(l)), rand: () => r });
            if (!out?.line) continue;
            n++;
            if (!has(bareLine(out.line))) silent.push(`${sp} [${hit?.id ?? 'ack'}]: ${out.line}`);
          }
    }
    expect(n).toBeGreaterThan(5000);
    expect([...new Set(silent)]).toEqual([]);
  });

  it('every take in the index is on disk (no 404 behind a "recorded" line)', () => {
    const missing: string[] = [];
    for (const [v, ids] of Object.entries(index)) for (const id of Object.keys(ids)) if (!existsSync(`public/voices/${v}/${id}.mp3`)) missing.push(`${v}/${id}`);
    expect(missing).toEqual([]);
  });

  it('the laughs are in the recording script for every voice that can laugh', () => {
    const script = JSON.parse(new TextDecoder().decode(readFileSync('tools/voices/eleven-lines.json'))) as { id: string; voice: string; text: string }[];
    const keys = new Set(script.map((l) => `${l.voice}/${l.id}`));
    for (const [v, list] of Object.entries(LAUGH_LINES)) for (const t of list) expect(keys.has(`${v}/${lineId(v, t)}`), `${v}: ${t}`).toBe(true);
    expect(Object.keys(LAUGH_LINES)).toContain('el_vinnie');
    expect(Object.keys(LAUGH_LINES)).toContain('el_bartender');
    expect(Object.keys(LAUGH_LINES).some((v) => v.startsWith('el_you_'))).toBe(false);
  });

  it('a laugh only with a recorded laugh: none recorded, none chosen', () => {
    expect(laughLine(() => false)).toBeNull();
    expect(laughLine((t) => t === LAUGH_TEXTS[1])).toBe(LAUGH_TEXTS[1]);
  });
});

describe('the mouth never moves without a playing sound (faces.ts mouthWant)', () => {
  it('no sound: closed, whatever else (talking hands, a laugh)', () => {
    for (let t = 0; t < 10; t += 0.013) {
      expect(mouthWant(null, false, 0, t)).toBe(0);
      expect(mouthWant(null, false, 1, t)).toBe(0);
    }
  });
  it('a clip playing: it moves (the analysis when there is one, a flap without), and laughs "ha ha" with a laugh', () => {
    let open = 0,
      laughOpen = 0;
    for (let t = 0; t < 3; t += 0.013) {
      open = Math.max(open, mouthWant(null, true, 0, t));
      laughOpen = Math.max(laughOpen, mouthWant(null, true, 1, t));
    }
    expect(open).toBeGreaterThan(0.3);
    expect(laughOpen).toBeGreaterThan(0.5);
    expect(mouthWant({ level: 0.8, vowel: 0.6 }, true, 0, 0)).toBeGreaterThan(0.2);
  });
});

describe('voices.ts voiced(): a mouth moves only while its clip is really playing', () => {
  const g = globalThis as Record<string, unknown>;
  const saved = { document: g.document, fetch: g.fetch };
  let fetchOk = true;
  let fetchDelay = 0;
  beforeAll(() => {
    g.document = { baseURI: 'http://localhost/palazzo-lago/' };
    g.fetch = async () => {
      if (fetchDelay) await new Promise((r) => setTimeout(r, fetchDelay));
      return fetchOk ? { ok: true, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) } : { ok: false, status: 404 };
    };
  });
  afterAll(() => {
    g.document = saved.document;
    g.fetch = saved.fetch;
  });
  const LINE = 'Evening! What can I get you?';
  function rig(state: 'running' | 'suspended' = 'running', muted = false) {
    const a = fakeAudio(state);
    const v = new Voices();
    const captions: string[] = [];
    v.init({ listener: a.listener, muted } as never, { say: (_w: string, t: string) => captions.push(t), unsay() {}, presenting: false } as never, new THREE.Scene());
    (v as unknown as { index: Record<string, Record<string, number>> }).index = { el_bartender: { [lineId('el_bartender', LINE)]: 2 } };
    const person = { pos: new THREE.Vector3(1, 0, 1), seated: false, look: { height: 1.7 } };
    return { a, v, person, captions };
  }
  const flush = async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  };

  it('a recorded line: not while loading, yes once the clip starts, no once cut off', async () => {
    const { v, person } = rig();
    let started = 0;
    v.talk({ who: 'Gia', text: LINE, voice: 'el_bartender', at: mouthOf(person), onStart: () => started++ });
    expect(v.voiced(person)).toBe(false);
    await flush();
    expect(v.voiced(person)).toBe(true);
    expect(started).toBe(1);
    expect(v.log.at(-1)?.outcome).toBe('playing');
    v.hush(person);
    expect(v.voiced(person)).toBe(false);
  });

  it('no take: a caption, never a mouth, never the browser voice', async () => {
    const { v, person, captions } = rig();
    let started = 0;
    const said = (globalThis as { speechSynthesis?: unknown }).speechSynthesis;
    v.talk({ who: 'Gia', text: 'A line nobody recorded.', voice: 'el_bartender', at: mouthOf(person), onStart: () => started++ });
    await flush();
    expect(v.voiced(person)).toBe(false);
    expect(v.speaking(person)).toBe(false);
    expect(started).toBe(0);
    expect(captions).toEqual(['A line nobody recorded.']);
    expect(v.log.at(-1)?.outcome).toBe('caption');
    expect((globalThis as { speechSynthesis?: unknown }).speechSynthesis).toBe(said);
  });

  it("the clip won't load (a 404): no mouth, and someone talking to you gets the words as a caption", async () => {
    const { v, person, captions } = rig();
    fetchOk = false;
    try {
      let started = 0;
      v.talk({ who: 'Gia', text: LINE, voice: 'el_bartender', at: mouthOf(person), priority: true, captionFallback: false, onStart: () => started++ });
      await flush();
      expect(v.voiced(person)).toBe(false);
      expect(v.speaking(person)).toBe(false);
      expect(started).toBe(0);
      expect(v.log.at(-1)?.outcome).toBe('failed');
      expect(captions).toEqual(['Evening! What can I get you?']);
    } finally {
      fetchOk = true;
    }
  });

  it('a suspended audio context (no tap yet): nothing heard, so no mouth', async () => {
    const { v, person } = rig('suspended');
    v.talk({ who: 'Gia', text: LINE, voice: 'el_bartender', at: mouthOf(person) });
    await flush();
    expect(v.voiced(person)).toBe(false);
    expect(v.log.at(-1)?.outcome).toBe('suspended');
  });

  it('a new line cancels the one still loading: only the new one moves the mouth, once it plays', async () => {
    const { v, person } = rig();
    (v as unknown as { index: Record<string, Record<string, number>> }).index.el_bartender[lineId('el_bartender', 'Oh, hello there.')] = 1;
    fetchDelay = 5;
    try {
      v.talk({ who: 'Gia', text: LINE, voice: 'el_bartender', at: mouthOf(person) });
      v.talk({ who: 'Gia', text: 'Oh, hello there.', voice: 'el_bartender', at: mouthOf(person) });
      expect(v.voiced(person)).toBe(false);
      await new Promise((r) => setTimeout(r, 30));
      await flush();
      expect(v.voiced(person)).toBe(true);
      expect(v.playing(person)).toBe(1);
      expect(v.log.slice(-2).map((l) => l.outcome)).toEqual(['cut', 'playing']);
    } finally {
      fetchDelay = 0;
    }
  });

  it('muted: a recorded line still runs its length (the mouth with it), a caption line still none', () => {
    const { v, person } = rig('running', true);
    let started = 0;
    v.talk({ who: 'Gia', text: LINE, voice: 'el_bartender', at: mouthOf(person), onStart: () => started++ });
    expect(v.voiced(person)).toBe(true);
    expect(started).toBe(1);
    v.hush(person);
    expect(v.voiced(person)).toBe(false);
    v.talk({ who: 'Gia', text: 'Nobody recorded this.', voice: 'el_bartender', at: mouthOf(person) });
    expect(v.voiced(person)).toBe(false);
  });
});

describe("people.ts: a line's talking hands and a circle's laugh only with a sound", () => {
  it('speakUntil with no sound: the hands stay still; with one, they talk', async () => {
    const { Crowd, Person } = await import('../src/client/people');
    const p = new Person('wander', { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'male' } as never);
    let voiced = false;
    const crowd = { people: [p], talks: [], time: 0, voiced: () => voiced, onLaugh: null };
    const step = (Crowd.prototype as unknown as { updateTalks(this: unknown, t: number): void }).updateTalks;
    p.speakUntil = 5;
    for (let i = 0; i < 30; i++) step.call(crowd, 1);
    expect(p.talking).toBeLessThan(0.01);
    voiced = true;
    for (let i = 0; i < 30; i++) step.call(crowd, 1);
    expect(p.talking).toBeGreaterThan(0.9);
  });

  it("a circle's turn-taking never sets a laugh by itself (only the laugh hook, which plays a take)", async () => {
    const { Crowd, Person } = await import('../src/client/people');
    const look = { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'male' } as never;
    const ms = [new Person('wander', look), new Person('wander', look), new Person('wander', look)];
    const t = { members: ms, speaker: 0, nextTurn: 0, laughUntil: 0 };
    const step = (Crowd.prototype as unknown as { updateTalks(this: unknown, t: number): void }).updateTalks;
    const silentCrowd = { people: ms, talks: [t], time: 0, voiced: null, onLaugh: null };
    for (let i = 0; i < 400; i++) step.call(silentCrowd, i * 10);
    expect(ms.every((m) => m.laughT === 0)).toBe(true);
    let asked = 0;
    const hooked = { ...silentCrowd, onLaugh: () => asked++ };
    for (let i = 400; i < 800; i++) step.call(hooked, i * 10);
    expect(asked).toBeGreaterThan(20);
    expect(ms.every((m) => m.laughT === 0)).toBe(true);
  });
});
