import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { anything, installFakeDom } from './helpers/fakedom';
import { micWorking, REPLY_TIMING, ReplyTimer } from '../src/client/replyhud';

/**
 * Reply suggestions go away by themselves within three seconds (a quick fade),
 * wait a little while you're mid-pick or talking, and a spoken answer still
 * counts for a moment after they've gone; then the person shrugs it off.
 */

const run = (t: ReplyTimer, seconds: number, engaged = false, talking = false, dt = 1 / 60) => {
  let phase = t.phase;
  for (let i = 0; i < Math.round(seconds / dt); i++) phase = t.step(dt, engaged, talking);
  return phase;
};

describe('reply timer', () => {
  it('hides within 3 seconds if unused, then closes the answer window by 5–6 s', () => {
    const t = new ReplyTimer();
    expect(run(t, 2.9)).toBe('shown');
    expect(run(t, 0.15)).toBe('hidden');
    expect(REPLY_TIMING.show).toBeLessThanOrEqual(3);
    expect(REPLY_TIMING.fade).toBeLessThanOrEqual(0.3);
    expect(run(t, 2.2)).toBe('hidden');
    expect(run(t, 0.4)).toBe('closed');
    expect(t.closeAt).toBeGreaterThanOrEqual(5);
    expect(t.closeAt).toBeLessThanOrEqual(6);
  });

  it('stays a little longer while you hover or pinch a reply, then hides (capped)', () => {
    const t = new ReplyTimer();
    run(t, 2.5);
    // Hovering from 2.5 s: still up past 3 s.
    expect(run(t, 1.0, true)).toBe('shown');
    // Let go at 3.5 s: gone `extend` seconds later.
    expect(run(t, REPLY_TIMING.extend - 0.1)).toBe('shown');
    expect(run(t, 0.2)).toBe('hidden');
    // Holding forever doesn't keep it forever.
    const u = new ReplyTimer();
    expect(run(u, REPLY_TIMING.show + REPLY_TIMING.maxExtra + 0.1, true)).not.toBe('shown');
  });

  it('keeps listening a moment while you are still talking after it hides', () => {
    const t = new ReplyTimer();
    run(t, 3.2);
    expect(t.phase).toBe('hidden');
    run(t, 2.0, false, true);
    expect(run(t, 0.5, false, true)).toBe('hidden');
    // Talking can't hold it open for ever either.
    expect(run(t, 10, false, true)).toBe('closed');
  });
});

describe('the conversation with auto-hiding replies (dialogue.ts)', () => {
  beforeAll(() => {
    installFakeDom();
    const body = (globalThis as unknown as { document: { body: { style: Record<string, unknown> } } }).document.body;
    body.style.setProperty ??= () => {};
  });

  async function setup(listener?: unknown) {
    const { Dialogue } = await import('../src/client/dialogue');
    const { Person } = await import('../src/client/people');
    const p = new Person('wander', { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'male' } as never);
    p.pos.set(0, 0, -1.2);
    const said: string[] = [];
    const tts: string[] = [];
    const sound = { play() {}, say: (t: string) => tts.push(t) } as never;
    const crowd = { people: [p], conversations: [], now: 0, speak() {} } as never;
    const camera = new THREE.PerspectiveCamera();
    const dlg = new Dialogue({
      scene: new THREE.Scene(),
      camera,
      crowd,
      sound,
      hud: { say() {}, presenting: false } as never,
      interaction: anything(),
      feet: () => new THREE.Vector3(),
      inXR: () => false,
      ctx: () => ({ chips: 1000, up: 0, drink: false, name: 'You' }),
      listener: listener as never,
    });
    dlg.onSpeak = (l) => said.push(l.text);
    // A guest's opener with replies (the conversation starts, the replies come up once they've said it).
    (dlg as unknown as { startConvo(p: unknown): void }).startConvo(p);
    const step = (s: number) => {
      for (let i = 0; i < Math.round(s * 60); i++) dlg.update(1 / 60);
    };
    // Until the replies are up.
    for (let i = 0; i < 600 && !dlg.replyState.shown; i++) step(1 / 60);
    return { dlg, p, said, tts, step };
  }

  it('the replies go away by themselves, but a late spoken answer still counts', async () => {
    const { dlg, step } = await setup();
    expect(dlg.replyState).toEqual({ shown: true, answering: true });
    step(3.1);
    expect(dlg.replyState).toEqual({ shown: false, answering: true });
    // Saying the first reply now (the strip's gone) still answers.
    const labels = (dlg as unknown as { convo: { replies: { label: string }[] } }).convo.replies.map((r) => r.label);
    dlg.heard(labels[0]);
    expect(dlg.lastHeard?.reply).toBe(labels[0]);
  });

  it('unanswered, they move on with their own goodbye in a few seconds (no long hang)', async () => {
    const { dlg, said, step, p } = await setup();
    const bye = dlg.character(p).bye.timedOut;
    step(3.2);
    expect(dlg.inConversation).toBe(true);
    step(2.6);
    expect(dlg.inConversation).toBe(false);
    expect(said.at(-1)).toBe(bye);
  });

  it('hovering a reply keeps the strip up past 3 s, then it hides', async () => {
    const { dlg, step } = await setup();
    step(2.5);
    dlg.replyHover = true;
    step(1.0);
    expect(dlg.replyState.shown).toBe(true);
    dlg.replyHover = false;
    step(REPLY_TIMING.extend + 0.2);
    expect(dlg.replyState.shown).toBe(false);
    expect(dlg.replyState.answering).toBe(true);
  });
});

describe('the mic works: no suggestions, a prompt to speak (replyhud.ts micWorking)', () => {
  const ok = { enabled: true, state: 'listening', allowed: true, dead: false, failed: false };
  it('is voice when the mic is allowed and a recognizer runs', () => {
    expect(micWorking(ok)).toBe(true);
    // Allowed, the recognizer still starting: voice.
    expect(micWorking({ ...ok, state: 'loading' })).toBe(true);
    // Not yet allowed (the browser's asking), but it's already listening: voice.
    expect(micWorking({ ...ok, allowed: false })).toBe(true);
  });
  it('falls back to the suggestions with no mic, denied, broken or voice replies off', () => {
    expect(micWorking({ ...ok, enabled: false })).toBe(false);
    expect(micWorking({ ...ok, allowed: false, state: 'idle' })).toBe(false);
    expect(micWorking({ ...ok, dead: true })).toBe(false);
    expect(micWorking({ ...ok, failed: true })).toBe(false);
  });
});

describe('the conversation with the mic working (dialogue.ts)', () => {
  beforeAll(() => {
    installFakeDom();
    const body = (globalThis as unknown as { document: { body: { style: Record<string, unknown> } } }).document.body;
    body.style.setProperty ??= () => {};
  });

  function fakeListener(o: { allowed: boolean; result?: string | null }) {
    return {
      enabled: true,
      state: 'idle' as string,
      hearing: false,
      micAllowed: () => o.allowed,
      nextEngine: () => 'browser',
      stop() {},
      listen(this: { state: string }) {
        if (o.result === undefined) {
          this.state = 'listening';
          return new Promise<string | null>(() => {});
        }
        return Promise.resolve(o.result);
      },
    };
  }

  async function open(listener: unknown) {
    const { Dialogue } = await import('../src/client/dialogue');
    const { Person } = await import('../src/client/people');
    const p = new Person('wander', { dress: false, main: 0, second: 0, hair: 0, height: 1.8, kind: 'male' } as never);
    p.pos.set(0, 0, -1.2);
    const dlg = new Dialogue({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      crowd: { people: [p], conversations: [], now: 0, speak() {} } as never,
      sound: { play() {}, say() {} } as never,
      hud: { say() {}, presenting: false } as never,
      interaction: anything(),
      feet: () => new THREE.Vector3(),
      inXR: () => false,
      ctx: () => ({ chips: 1000, up: 0, drink: false, name: 'You' }),
      listener: listener as never,
    });
    (dlg as unknown as { startConvo(p: unknown): void }).startConvo(p);
    const step = (s: number) => {
      for (let i = 0; i < Math.round(s * 60); i++) dlg.update(1 / 60);
    };
    for (let i = 0; i < 600 && !dlg.replyState.shown; i++) step(1 / 60);
    return { dlg, step };
  }

  it('shows the prompt to speak, not the suggestions, and keeps it up while your answer counts', async () => {
    const { dlg, step } = await open(fakeListener({ allowed: true }));
    expect(dlg.replyMode).toBe('voice');
    // Not gone after the suggestions' three seconds: you're answering out loud.
    step(3.5);
    expect(dlg.replyMode).toBe('voice');
    // Saying a reply still answers.
    const labels = (dlg as unknown as { convo: { replies: { label: string }[] } }).convo.replies.map((r) => r.label);
    dlg.heard(labels[0]);
    expect(dlg.lastHeard?.reply).toBe(labels[0]);
  });

  it('falls back to the suggestions when listening turns out impossible here', async () => {
    const { dlg, step } = await open(fakeListener({ allowed: true, result: null }));
    step(0.1);
    expect(dlg.replyMode).toBe('suggest');
  });

  it('shows the suggestions with no mic (none, or not allowed and not listening)', async () => {
    expect((await open(undefined)).dlg.replyMode).toBe('suggest');
    expect((await open(fakeListener({ allowed: false, result: '' }))).dlg.replyMode).toBe('suggest');
  });
});
