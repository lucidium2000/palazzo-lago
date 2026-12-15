import { describe, expect, it } from 'vitest';
import { stickDir } from '../src/client/locofallback';
import { THUMB, ThumbWalk, classify, readHand, shapeOf, thumbHeading, type HandRead, type ThumbFrame } from '../src/client/thumbwalk';
import { hand, hitchhike, rolled, type Convention } from './handjoints';

const CONVENTIONS: Convention[] = ['quest', 'aura'];
const HEAD = { x: 0, y: 1.6, z: 0 };
const LOOK = { x: 0, y: -0.3, z: -1 };

const read = (j: ReturnType<typeof hand>, yaw = 0) => readHand(j, 'left', yaw)!;
const pose = (j: ReturnType<typeof hand>, yaw = 0) => classify(read(j, yaw));

describe('reading a thumb (Quest-like and Aura-like joint sets)', () => {
  for (const convention of CONVENTIONS)
    describe(convention, () => {
      it('fist with the thumb up walks straight ahead; an open hand with the thumb up runs', () => {
        const fist = pose(rolled(0, { convention }));
        expect(fist).toEqual({ gait: 'walk', heading: 0, why: '' });
        const open = pose(rolled(0, { convention, curl: 0 }));
        expect(open.gait).toBe('run');
        expect(open.heading).toBe(0);
        expect(read(rolled(0, { convention })).shape).toBe('fist');
        expect(read(rolled(0, { convention, curl: 0 })).shape).toBe('open');
      });

      it('thumb to the right sidesteps right (palm down); to the left, palm toward you, sidesteps left', () => {
        const r = pose(rolled(90, { convention }));
        expect(r.gait).toBe('walk');
        expect(r.heading).toBe(90);
        const l = pose(hitchhike({ convention }));
        expect(l.gait).toBe('walk');
        expect(l.heading).toBe(-90);
        // Open hands too (a run asked for sideways is still a sidestep: see the walker).
        expect(pose(rolled(90, { convention, curl: 0 })).heading).toBe(90);
        expect(pose(hitchhike({ convention, curl: 0 })).heading).toBe(-90);
      });

      it('in between blends; a slight tilt still goes straight (dead zone)', () => {
        expect(pose(rolled(8, { convention })).heading).toBe(0);
        expect(pose(rolled(-8, { convention })).heading).toBe(0);
        const fr = pose(rolled(38, { convention })).heading;
        expect(fr).toBeGreaterThan(25);
        expect(fr).toBeLessThan(65);
        // Rolled 40° to the left the palm tilts up a bit, still not a tray.
        expect(pose(rolled(-40, { convention })).heading).toBeLessThan(-20);
        const fl = pose(rolled(-30, { convention })).heading;
        expect(fl).toBeLessThan(-12);
        expect(fl).toBeGreaterThan(-60);
      });

      it('a palm turned up (the chip tray) is never a thumbs-up, even with the thumb out', () => {
        const up = read(rolled(-90, { convention, curl: 0 }));
        expect(up.palmUp).toBeGreaterThan(0.9);
        expect(classify(up).why).toBe('palm up');
        expect(classify(read(rolled(-75, { convention }))).why).toBe('palm up');
      });

      it('pointing, a tucked thumb, a pinch, a thumb pointing down: no walk', () => {
        expect(pose(rolled(0, { convention, curl: [0, 1, 1, 1] })).why).toBe('pointing');
        expect(pose(rolled(0, { convention, thumb: 'tucked' })).why).toBe('thumb in');
        expect(pose(rolled(0, { convention, curl: [0.2, 0.3, 0.3, 0.3], thumb: 'pinch' })).why).toBe('thumb in');
        expect(pose(rolled(160, { convention })).why).toBe('thumb down');
        expect(pose(rolled(-170, { convention })).why).toBe('thumb down');
      });

      it('a wave or a high five (open, fingers up, palm away) is not a run', () => {
        const j = hand({ convention, curl: 0, wrist: { x: -0.15, y: 1.5, z: -0.45 }, fwd: { x: 0, y: 1, z: 0 }, thumbSide: { x: 1, y: 0, z: 0 } });
        expect(read(j).palmAway).toBeGreaterThan(0.9);
        expect(classify(read(j)).why).toBe('wave');
      });

      it('a thumb pointing at you (looking at your watch) is not read', () => {
        const j = hand({ convention, curl: 0.6, wrist: { x: -0.2, y: 1.3, z: -0.3 }, fwd: { x: 1, y: 0, z: 0 }, thumbSide: { x: 0, y: 0, z: 1 } });
        expect(classify(read(j)).gait).toBeNull();
      });

      it("head-relative: turn round and hold the same hand to your new front, it reads the same", () => {
        for (const yaw of [Math.PI / 2, -2.2, Math.PI]) {
          expect(pose(rolled(0, { convention, yaw }), yaw).heading).toBe(0);
          expect(pose(rolled(90, { convention, yaw }), yaw).heading).toBe(90);
          expect(pose(hitchhike({ convention, yaw }), yaw).heading).toBe(-90);
          // Read against the wrong yaw (your head facing elsewhere) the same hand isn't straight ahead.
          expect(pose(rolled(90, { convention, yaw }), yaw + Math.PI / 2).heading).not.toBe(90);
        }
      });
    });

  it('the right hand mirrors (thumbs up: palm facing left)', () => {
    const j = hand({ side: 'right', curl: 1, wrist: { x: 0.12, y: 1.35, z: -0.33 }, fwd: { x: 0, y: 0.15, z: -1 }, thumbSide: { x: 0, y: 1, z: 0 } });
    const r = readHand(j, 'right', 0)!;
    expect(r.palmUp).toBeLessThan(0.2);
    expect(classify(r).gait).toBe('walk');
  });

  it('shape from curls', () => {
    expect(shapeOf([1, 1, 1, 1])).toBe('fist');
    expect(shapeOf([0, 0, 0, 0])).toBe('open');
    expect(shapeOf([0, 0.9, 0.9, 0.9])).toBe('point');
    expect(shapeOf([0.5, 0.45, 0.3, 0.2])).toBe('mixed');
  });

  it('heading from the thumb angle: dead zone, blend, sidestep, stop', () => {
    expect(thumbHeading(0)).toBe(0);
    expect(thumbHeading(THUMB.dead)).toBe(0);
    expect(thumbHeading(-THUMB.dead - 1)).toBeLessThan(0);
    expect(thumbHeading((THUMB.dead + THUMB.side) / 2)).toBeCloseTo(45);
    expect(thumbHeading(THUMB.side)).toBe(90);
    expect(thumbHeading(-110)).toBe(-90);
    expect(thumbHeading(150)).toBeNull();
    // Moving: a little more room before it stops.
    expect(thumbHeading(THUMB.stop + 5, THUMB.stop + 10)).toBe(90);
  });

  it('missing joints: no reading', () => {
    const j = rolled(0);
    delete j['thumb-tip'];
    expect(readHand(j, 'left', 0)).toBeNull();
  });
});

// --- The walker ----------------------------------------------------------------------------

const DT = 1 / 60;
const frame = (r: HandRead | null, over: Partial<ThumbFrame> = {}): ThumbFrame => ({ read: r, head: HEAD, look: LOOK, speed: 0.1, fighting: false, holding: false, nearHead: false, busy: '', noStart: '', ...over });

function run(w: ThumbWalk, seconds: number, r: HandRead | null, over: Partial<ThumbFrame> = {}) {
  let out = w.update(DT, frame(r, over));
  let jumped = w.jumped;
  for (let t = DT; t < seconds - 1e-9; t += DT) {
    out = w.update(DT, frame(r, over));
    jumped ||= w.jumped;
  }
  return { out, jumped };
}

const WALK = read(rolled(0));
const RUN = read(rolled(0, { curl: 0 }));
const RIGHT = read(rolled(90));
const LEFT = read(hitchhike());
const DIAG = read(rolled(38));
const TUCKED = read(rolled(0, { thumb: 'tucked' }));
const OPEN_FLAT = read(rolled(0, { curl: 0, thumb: 'tucked' }));
const TRAY = read(rolled(-90, { curl: 0 }));
const POINT = read(rolled(0, { curl: [0, 1, 1, 1] }));
const LOWERED = read(hand({ curl: 1, wrist: { x: -0.25, y: 0.9, z: 0.05 }, fwd: { x: 0, y: -1, z: 0 }, thumbSide: { x: 0, y: 0, z: -1 } }));

describe('walking with the thumb', () => {
  it('starts only after the pose is held ~0.15 s, eases in, and stops quickly when the thumb tucks', () => {
    const w = new ThumbWalk();
    expect(run(w, 0.1, WALK).out.gait).toBeNull();
    expect(w.why).toBe('holding…');
    const r = run(w, 0.08, WALK).out;
    expect(r.gait).toBe('walk');
    expect(r.walkK).toBeLessThan(1);
    expect(run(w, 0.3, WALK).out.walkK).toBe(1);
    // Tucked: a short grace (a squeeze passing through), then it eases out within a couple of tenths.
    run(w, 0.3, TUCKED);
    expect(w.walkingNow).toBe(false);
    expect(run(w, 0.05, TUCKED).out.gait).toBeNull();
  });

  it('a pose flicking through on its way somewhere else (under the hold) never moves you', () => {
    const w = new ThumbWalk();
    for (let i = 0; i < 6; i++) {
      run(w, 0.1, WALK);
      run(w, 0.1, POINT);
    }
    expect(w.walkingNow).toBe(false);
    expect(w.level).toBe(0);
  });

  it('fist walks, open hand runs (after a moment), back to a fist walks', () => {
    const w = new ThumbWalk();
    expect(run(w, 0.5, WALK).out.gait).toBe('walk');
    expect(run(w, 0.1, RUN).out.gait).toBe('walk'); // a new pace has to last a moment
    expect(run(w, 0.3, RUN).out.gait).toBe('run');
    expect(run(w, 0.4, WALK).out.gait).toBe('walk');
  });

  it('sidesteps and diagonals, relative to where you look; a run sideways is a walk', () => {
    const w = new ThumbWalk();
    let o = run(w, 1, RIGHT).out;
    expect(o.moveX).toBeCloseTo(1, 2);
    expect(o.moveY).toBeCloseTo(0, 2);
    // Looking toward -Z: right is +X. Looking toward -X (yaw +90°): right is -Z.
    expect(stickDir(0, o.moveX, o.moveY)[0]).toBeCloseTo(1, 2);
    expect(stickDir(Math.PI / 2, o.moveX, o.moveY)[1]).toBeCloseTo(-1, 2);
    o = run(w, 1, LEFT).out;
    expect(o.moveX).toBeCloseTo(-1, 2);
    o = run(w, 1, DIAG).out;
    expect(o.moveX).toBeGreaterThan(0.4);
    expect(o.moveY).toBeLessThan(-0.4);
    const runSide = new ThumbWalk();
    expect(run(runSide, 1, read(rolled(90, { curl: 0 }))).out.gait).toBe('walk');
    expect(run(runSide, 1, read(rolled(38, { curl: 0 }))).out.gait).toBe('run');
  });

  it('the heading is smoothed (no snap from ahead to a sidestep)', () => {
    const w = new ThumbWalk();
    run(w, 0.5, WALK);
    const o = run(w, 1 / 30, RIGHT).out;
    expect(o.moveX).toBeGreaterThan(0);
    expect(o.moveX).toBeLessThan(0.6);
    expect(run(w, 0.6, RIGHT).out.moveX).toBeGreaterThan(0.99);
  });

  it('stops when the hand is lowered, out of tracking, flattened, pointing, or turned palm up', () => {
    for (const stop of [LOWERED, null, OPEN_FLAT, POINT, TRAY]) {
      const w = new ThumbWalk();
      run(w, 0.5, WALK);
      expect(w.walkingNow).toBe(true);
      run(w, 0.15, stop);
      expect(w.walkingNow).toBe(false);
      expect(run(w, 0.15, stop).out.gait).toBeNull();
    }
  });

  it('the chip tray, pointing and a lowered hand never start one', () => {
    for (const r of [TRAY, POINT, LOWERED, TUCKED, OPEN_FLAT]) {
      const w = new ThumbWalk();
      expect(run(w, 1, r).out.gait).toBeNull();
    }
  });

  it('stands down in a fight, the cutscene, at the chip tray, holding something, by somebody, at punch speed', () => {
    for (const over of [{ fighting: true }, { busy: 'cutscene' }, { busy: 'chip tray' }, { busy: 'instrument' }, { holding: true }, { nearHead: true }, { speed: 3 }] as Partial<ThumbFrame>[]) {
      const w = new ThumbWalk();
      expect(run(w, 1, WALK, over).out.gait).toBeNull();
      run(w, 0.5, WALK);
      expect(w.walkingNow).toBe(true);
      run(w, DT, WALK, over);
      expect(w.walkingNow).toBe(false);
      // And the hold starts over (no quick resume after one of these).
      run(w, 0.1, WALK);
      expect(w.walkingNow).toBe(false);
    }
  });

  it('by something to grab or with the table pointer on a spot: no new walk, but one going carries on', () => {
    const w = new ThumbWalk();
    expect(run(w, 1, WALK, { noStart: 'by something to grab' }).out.gait).toBeNull();
    expect(w.why).toBe('by something to grab');
    run(w, 0.5, WALK);
    expect(run(w, 0.5, WALK, { noStart: 'by something to grab' }).out.gait).toBe('walk');
  });
});

describe('a squeeze still jumps', () => {
  const FIST = read(rolled(0, { thumb: 'tucked' }));
  const OPEN = read(rolled(0, { curl: 0, thumb: 'tucked' }));

  it('open → fist → open quickly jumps; a slow one, or a fist from nowhere, does not', () => {
    const w = new ThumbWalk();
    run(w, 0.3, OPEN);
    expect(run(w, 0.2, FIST).jumped).toBe(false);
    expect(run(w, DT, OPEN).jumped).toBe(true);
    // Too slow.
    run(w, 0.6, OPEN);
    run(w, 0.6, FIST);
    expect(run(w, DT, OPEN).jumped).toBe(false);
    // A fist raised into view (not from an open hand) and opened.
    const w2 = new ThumbWalk();
    run(w2, 0.3, null);
    run(w2, 0.2, FIST);
    expect(run(w2, DT, OPEN).jumped).toBe(false);
  });

  it('through a half-open hand on the way (real hands pass through it)', () => {
    const w = new ThumbWalk();
    const half = read(rolled(0, { curl: 0.45, thumb: 'tucked' }));
    expect(half.shape).toBe('mixed');
    run(w, 0.3, OPEN);
    run(w, 0.05, half);
    run(w, 0.15, FIST);
    run(w, 0.05, half);
    expect(run(w, DT, OPEN).jumped).toBe(true);
  });

  it('while running: squeeze and open again jumps, and you keep running', () => {
    const w = new ThumbWalk();
    run(w, 0.6, RUN);
    expect(w.gaitNow).toBe('run');
    run(w, 0.2, FIST);
    const r = run(w, 0.1, RUN);
    expect(r.jumped).toBe(true);
    expect(w.walkingNow).toBe(true);
    expect(w.gaitNow).toBe('run');
  });

  it('while walking on a fist: open and close it again quickly jumps and walks on; walk → run is no jump', () => {
    const w = new ThumbWalk();
    run(w, 0.8, WALK);
    run(w, 0.12, RUN);
    const r = run(w, DT, WALK);
    expect(r.jumped).toBe(true);
    expect(w.gaitNow).toBe('walk');
    // Opening into a run and staying there: no jump.
    run(w, 1, WALK);
    expect(run(w, 1, RUN).jumped).toBe(false);
    expect(w.gaitNow).toBe('run');
  });

  it('no jump in a fight, holding something, or at the tray', () => {
    for (const over of [{ fighting: true }, { holding: true }, { busy: 'chip tray' }] as Partial<ThumbFrame>[]) {
      const w = new ThumbWalk();
      run(w, 0.3, OPEN, over);
      run(w, 0.2, FIST, over);
      expect(run(w, DT, OPEN, over).jumped).toBe(false);
    }
  });
});
