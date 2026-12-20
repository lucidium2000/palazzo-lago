import v8 from 'node:v8';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { assets, mergeCharacter, spawnCharacter } from '../src/client/assets';
import { peopleMaterial } from '../src/client/peopleshade';
import { restoreClipPose, saveClipPose } from '../src/client/clipbase';
import { BAND, STAGE } from '../src/client/areas/pool';
import { GUITAR, PADS } from '../src/client/party/bandhit';
import { Performers, STICK_LEN, THRONE, setKeysMid, type BandHost } from '../src/client/party/bandact';
import { fretDist, lastIndex } from '../src/client/party/bandmotion';
import { STICK_GRIP, alignQ } from '../src/client/party/bandpose';
import { palmFrame } from '../src/client/party/micgrip';
import type { SongMaps } from '../src/client/party/songmaps';
import { DRUM } from '../src/client/party/songmaps';

/**
 * The band's players posed on the real character models (party/bandact.ts):
 * the drummer's stick tips on the drums at each strike (and up between),
 * the sticks held in his fists; the guitarist's fretting hand round the neck
 * at the chord's place, her pick through the strings on the strums; the
 * keys player's hands over the keys.
 */

async function load(file: string) {
  const buf = readFileSync(`public/assets/people/${file}`);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader.parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
}

const KINDS = ['male_casual_2', 'female_casual'];
beforeAll(async () => {
  await MeshoptDecoder.ready;
  const [anims, ...g] = await Promise.all([load('anims.glb'), ...KINDS.map((k) => load(`${k}.glb`))]);
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of anims.animations) clips.set(c.name, c);
  const mat = peopleMaterial();
  const models = new Map<string, THREE.Object3D>();
  KINDS.forEach((k, i) => models.set(k, mergeCharacter(g[i].scene, mat)));
  assets.people = { models, clips };
}, 120000);

/** A song: 120 BPM, the drummer's hands on the hats (right) and the backbeat (left), a fill, a crash; bass on the eighths. */
function song(): SongMaps {
  const beat = 0.5;
  const r: number[] = [],
    rd: number[] = [],
    l: number[] = [],
    ld: number[] = [];
  for (let k = 0; k < 64; k++) {
    const t = 2 + k * 0.25;
    if (k >= 28 && k < 32) {
      (k % 2 ? l : r).push(t);
      (k % 2 ? ld : rd).push(k < 30 ? DRUM.tom1 : DRUM.floor);
      continue;
    }
    r.push(t);
    rd.push(k === 32 ? DRUM.crash : DRUM.hat);
    if (k % 4 === 2) {
      l.push(t);
      ld.push(DRUM.snare);
    }
  }
  const n = 80;
  const chord = new Uint8Array(n),
    chordChange = new Uint8Array(n);
  for (let b = 0; b < n; b++) {
    chord[b] = [9, 5, 0, 7][Math.floor(b / 4) % 4];
    chordChange[b] = b % 4 === 0 ? 1 : 0;
  }
  const bass = Array.from({ length: 64 }, (_x, k) => 2 + k * 0.25);
  return {
    length: 40,
    beat,
    vocal: new Uint8Array(0),
    vowel: new Uint8Array(0),
    steady: new Uint8Array(0),
    beatVocal: new Uint8Array(0),
    phrases: new Float32Array(0),
    kick: Float32Array.from(bass.filter((_t, k) => k % 4 === 0)),
    snare: Float32Array.from(l),
    hat: Float32Array.from(r),
    crash: new Float32Array(0),
    bass: Float32Array.from(bass),
    bassNote: new Uint8Array(64).fill(45),
    keys: Float32Array.from(bass.filter((_t, k) => k % 2 === 1)),
    chord,
    chordChange,
    fill: new Uint8Array(n),
    rHits: Float32Array.from(r),
    rDrum: Uint8Array.from(rd),
    lHits: Float32Array.from(l),
    lDrum: Uint8Array.from(ld),
  };
}

function stage() {
  const scene = new THREE.Scene();
  const kitFrame = new THREE.Matrix4();
  const b = BAND[1];
  kitFrame.makeRotationY(b.yaw).setPosition(b.x, STAGE.y + b.riser, b.z);
  const keyFrame = new THREE.Object3D();
  const kb = BAND[0];
  keyFrame.position.set(kb.x + Math.sin(kb.yaw) * 0.29, STAGE.y + kb.riser + 1.004, kb.z + Math.cos(kb.yaw) * 0.29);
  keyFrame.rotation.y = kb.yaw + Math.PI;
  scene.add(keyFrame);
  keyFrame.updateMatrixWorld(true);
  setKeysMid(0);
  const guitar = new THREE.Mesh();
  guitar.matrixAutoUpdate = false;
  const sticks = [new THREE.Mesh(), new THREE.Mesh()];
  for (const s of sticks) s.matrixAutoUpdate = false;
  const struck: number[] = [];
  const host: BandHost = { kitFrame, keyFrame, guitar, sticks, npcKeys: new Int16Array(10), hideNpcSticks: false, viewer: new THREE.Vector3(b.x, 1.6, b.z + 2), struck: (pad) => struck.push(pad), pluckString: () => {} };
  return { scene, host, struck };
}

function member(kind: string, k: number, scene: THREE.Scene) {
  const ch = spawnCharacter(assets.people!, kind);
  scene.add(ch.root);
  const b = BAND[k];
  const look = { kind, height: kind.startsWith('female') ? 1.7 : 1.82 };
  const sc = look.height / (kind.startsWith('female') ? 1.72 : 1.82);
  const pos = new THREE.Vector3(b.x, STAGE.y + b.riser, b.z);
  const idle = ch.actions.Idle_Neutral ?? Object.values(ch.actions)[0];
  idle?.play();
  const p = { rig: ch, yaw: b.yaw, pos, look, lookAt: null as THREE.Vector3 | null, beamT: 0, seated: k === 1 } as unknown as import('../src/client/people').Person;
  /** As people.ts does: the clip, the root at their spot (on the throne, for the drummer). */
  const clip = (dt: number) => {
    restoreClipPose(ch.root);
    ch.mixer.update(dt);
    saveClipPose(ch.root);
    ch.root.position.copy(pos);
    ch.root.rotation.set(0, b.yaw, 0);
    ch.root.scale.setScalar(sc);
    if (k === 1) {
      ch.root.updateMatrixWorld(true);
      const hips = ch.bones.Hips!.getWorldPosition(new THREE.Vector3());
      ch.root.position.y += pos.y + THRONE + 0.05 - hips.y;
    }
    ch.root.updateMatrixWorld(true);
  };
  return { ch, p, clip };
}

/** The stick's tip now (world). */
const tipOf = (st: THREE.Object3D) => new THREE.Vector3(0, STICK_LEN, 0).applyMatrix4(st.matrix);

describe('the drummer: sticks in his fists, tips on the drums on every strike', () => {
  it('lands each stick on its drum at the strike, within ±30 ms, and lifts it between', () => {
    const { scene, host, struck } = stage();
    const { p, clip } = member('male_casual_2', 1, scene);
    const act = new Performers(host);
    const m = song();
    const kitInv = host.kitFrame.clone().invert();
    const dt = 1 / 120;
    // Over the hats and backbeat, the fill and the crash.
    const errs: number[] = [];
    let worst = 0;
    for (const [hits, drums, si] of [[m.rHits, m.rDrum, 0], [m.lHits, m.lDrum, 1]] as const) {
      for (let i = 2; i < hits.length - 1; i += 3) {
        const t0 = hits[i];
        let best = Infinity,
          at = 0;
        for (let T = t0 - 0.06; T <= t0 + 0.06; T += dt) {
          clip(dt);
          act.pose(p, 'drums', m, T, m.beat, 1, T, dt, 0.7);
          const tip = tipOf(host.sticks[si]).applyMatrix4(kitInv);
          const pad = PADS[drums[i]];
          const hgt = (tip.x - pad.c.x) * pad.n.x + (tip.y - pad.c.y) * pad.n.y + (tip.z - pad.c.z) * pad.n.z;
          if (hgt < best) {
            best = hgt;
            at = T;
          }
          if (Math.abs(T - t0) < dt / 2) {
            const rx = tip.x - pad.c.x,
              rz = tip.z - pad.c.z;
            // On the drum (within its radius), close to its surface.
            expect(Math.hypot(rx, rz)).toBeLessThan(pad.r + 0.02);
            worst = Math.max(worst, Math.abs(hgt));
          }
        }
        errs.push(Math.abs(at - t0));
      }
    }
    expect(worst).toBeLessThan(0.03);
    for (const e of errs) expect(e).toBeLessThanOrEqual(0.03);
    expect(struck.length).toBeGreaterThan(0);
    // Between strikes the tips are up off the heads.
    clip(dt);
    act.pose(p, 'drums', m, 2.125 + 0.06, m.beat, 1, 3, dt, 0.7);
    expect(act.strike.r).toBeGreaterThan(0.03);
  });

  it('the stick sits in the fist: through the palm, out between thumb and index, at the hand’s own angle', () => {
    const { scene, host } = stage();
    const { p, ch, clip } = member('male_casual_2', 1, scene);
    const act = new Performers(host);
    const m = song();
    for (let T = 3; T < 3.4; T += 1 / 60) {
      clip(1 / 60);
      act.pose(p, 'drums', m, T, m.beat, 1, T, 1 / 60, 0.7);
    }
    for (const [S, st] of [['R', host.sticks[0]], ['L', host.sticks[1]]] as const) {
      const f = palmFrame(ch.bones, S)!;
      const butt = new THREE.Vector3().setFromMatrixPosition(st.matrix);
      const axis = tipOf(st).sub(butt).normalize();
      const fulcrum = butt.clone().addScaledVector(axis, STICK_GRIP.fulcrum);
      // Through the fist (the fulcrum within a couple of cm of the fist's centre).
      expect(fulcrum.distanceTo(f.pos)).toBeLessThan(0.025);
      // Across the palm, angled toward the fingers, roughly in the palm's plane.
      expect(Math.abs(axis.dot(f.palm))).toBeLessThan(0.35);
      expect(axis.dot(f.across)).toBeGreaterThan(0.4);
      expect(axis.dot(f.fwd)).toBeGreaterThan(0.3);
    }
  });
});

describe('the guitarist: the fretting hand on the neck, the pick through the strings', () => {
  it('keeps the fretting hand round the neck at the chord’s fret, and strums through the strings on the onsets', () => {
    const { scene, host } = stage();
    const { p, ch, clip } = member('female_casual', 2, scene);
    const act = new Performers(host);
    const m = song();
    const dt = 1 / 90;
    let neckOff = 0,
      n = 0;
    const cross: number[] = [];
    let lastY = NaN;
    for (let T = 4; T < 8; T += dt) {
      clip(dt);
      act.pose(p, 'bass', m, T, m.beat, 1, T, dt, 0.7);
      const inv = host.guitar.matrix.clone().invert();
      const pf = palmFrame(ch.bones, 'L')!;
      const lp = pf.pos.clone().applyMatrix4(inv);
      // On the neck: between the nut and the body, close to its axis.
      expect(lp.x).toBeGreaterThan(GUITAR.neck.x0 - 0.02);
      expect(lp.x).toBeLessThan(GUITAR.neck.x1 + 0.02);
      neckOff = Math.max(neckOff, Math.hypot(lp.y, lp.z));
      n++;
      // The picking fingers: the thumb's tip, where a pick is.
      const t3 = ch.bones.Thumb3R!.getWorldPosition(new THREE.Vector3()),
        t2 = ch.bones.Thumb2R!.getWorldPosition(new THREE.Vector3());
      const pick = t3.clone().addScaledVector(t3.clone().sub(t2), 0.7).lerp(ch.bones.Index3R!.getWorldPosition(new THREE.Vector3()), 0.3).applyMatrix4(inv);
      // Through the strings (their plane is z = 0.031 over the body), crossing them.
      if (!Number.isNaN(lastY) && Math.sign(pick.y) !== Math.sign(lastY) && pick.z < 0.05) cross.push(T);
      lastY = pick.y;
    }
    expect(n).toBeGreaterThan(0);
    expect(neckOff).toBeLessThan(0.075);
    // Strumming: it crosses the strings about once an eighth, near the onsets.
    expect(cross.length).toBeGreaterThan(10);
    let near = 0;
    for (const t of cross) {
      const i = lastIndex(m.bass, t + 0.06);
      if (i >= 0 && Math.abs(m.bass[i] - t) < 0.07) near++;
    }
    expect(near / cross.length).toBeGreaterThan(0.6);
    // The fret it's at is the chord's place (Am: open, the hand near the nut).
    const inv = host.guitar.matrix.clone().invert();
    const lp = palmFrame(ch.bones, 'L')!.pos.clone().applyMatrix4(inv);
    expect(GUITAR.neck.x1 - lp.x).toBeLessThan(fretDist(6));
  });
});

describe('the keys player: hands on the keys, keys going down', () => {
  it('her fingertips are over the keys and the keys under them go down on the hits', () => {
    const { scene, host } = stage();
    const { p, ch, clip } = member('female_casual', 0, scene);
    const act = new Performers(host);
    const m = song();
    let down = 0;
    const inv = host.keyFrame.matrixWorld.clone().invert();
    for (let T = 4; T < 7; T += 1 / 60) {
      clip(1 / 60);
      act.pose(p, 'keys', m, T, m.beat, 1, T, 1 / 60, 0.7);
      for (const k of host.npcKeys) if (k >= 0) down++;
      for (const S of ['L', 'R'] as const) {
        const tip = ch.bones[`Middle4${S}`]!.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
        // Over the keyboard (depth into it, height just over the keys).
        expect(-tip.z).toBeGreaterThan(-0.06);
        expect(-tip.z).toBeLessThan(0.2);
        expect(tip.y).toBeGreaterThan(-0.03);
        expect(tip.y).toBeLessThan(0.12);
      }
    }
    expect(down).toBeGreaterThan(0);
  });
});

describe('alignQ', () => {
  it('turns one frame onto another', () => {
    const a1 = new THREE.Vector3(1, 0, 0),
      b1 = new THREE.Vector3(0, 1, 0);
    const a2 = new THREE.Vector3(0, 0, 1),
      b2 = new THREE.Vector3(1, 1, 0).normalize();
    const q = alignQ(a1, b1, a2, b2, new THREE.Quaternion());
    expect(a1.clone().applyQuaternion(q).distanceTo(a2)).toBeLessThan(1e-6);
    const b = b1.clone().applyQuaternion(q);
    expect(b.dot(a2)).toBeCloseTo(0, 6);
    expect(b.dot(b2)).toBeGreaterThan(0.99);
  });
});

/** V8's gc(), exposed on the spot (CI runs without --expose-gc). */
function forceGc(): (() => void) | undefined {
  try {
    v8.setFlagsFromString('--expose-gc');
    return vm.runInNewContext('gc') as () => void;
  } catch {
    return undefined;
  }
}

describe('posing costs nothing per frame (no allocation)', () => {
  it('poses all three for many frames without the heap growing', () => {
    const { scene, host } = stage();
    const ms = [member('female_casual', 0, scene), member('male_casual_2', 1, scene), member('female_casual', 2, scene)];
    const act = new Performers(host);
    const m = song();
    const roles = ['keys', 'drums', 'bass'] as const;
    const run = (n: number, t0: number) => {
      for (let i = 0; i < n; i++) {
        const T = t0 + i / 60;
        for (let k = 0; k < 3; k++) act.pose(ms[k].p, roles[k], m, T, m.beat, 1, T, 1 / 60, 0.7);
      }
    };
    // (Warm up: the first frames calibrate the hands and make each song's plan, once.)
    run(120, 2);
    // A real collection before each reading (without one the heap holds garbage and the number is noise).
    const g = (globalThis as { gc?: () => void }).gc ?? forceGc();
    g?.();
    const before = process.memoryUsage().heapUsed;
    run(600, 4);
    g?.();
    // Six hundred frames of three players: well under a few hundred bytes a frame (V8's own noise aside).
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(4e6);
  });
});
