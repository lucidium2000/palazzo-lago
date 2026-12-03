import { describe, expect, it } from 'vitest';
import lobbyDeskSrc from '../src/client/areas/lobbydesk.ts?raw';
import elevenJson from '../tools/voices/eleven-lines.json?raw';
import voiceIndex from '../public/voices/index.json?raw';
import { World } from '../src/client/world';
import { registerHall } from '../src/client/casino';
import { registerAreas } from '../src/client/areas';
import { DESK_PEOPLE, revolvingDoorOf } from '../src/client/areas/entrance';
import { ENT_CARS, FACADE_Z, REVOLVING, SLIDE_DOORS } from '../src/client/areas/entranceplan';
import {
  clerkAct,
  DESK,
  doorWant,
  guest,
  guestPose,
  guestsAt,
  LINES,
  poolSize,
  serveTime,
  servedAt,
  slotPos,
  STATIONS,
  type Guest,
} from '../src/client/areas/lobbyplan';
import { DOOR, RevolvingDoor } from '../src/client/areas/revolvedoor';
import { DESK_LINES, deskLines, DESK_SPEAKERS, pickRecorded, STATION_SPEAKER } from '../src/client/frontdesklines';
import { elVoice, SPEAKERS } from '../src/client/cast';
import { lineId } from '../src/client/speech';

/** A room-clock time well away from zero. */
const T0 = 1_795_000_000;

function resort() {
  const w = new World();
  registerHall(w, { columns: [], planters: [] } as never);
  registerAreas(w);
  return w;
}

const snapshot = (t: number) =>
  [LINES.main, LINES.vip].flatMap((l) =>
    guestsAt(l, t).map((g) => {
      const p = guestPose(g, t);
      return `${g.line}${g.k}#${g.slot}:${p.phase}${p.slot}@${p.x.toFixed(3)},${p.z.toFixed(3)}`;
    }),
  );

describe('the check-in line', () => {
  it('is the same on every machine: a function of the room clock alone', () => {
    for (const t of [T0, T0 + 7.3, T0 + 123.45]) {
      const a = snapshot(t);
      expect(a.length).toBeGreaterThan(6);
      expect(snapshot(t)).toEqual(a);
    }
    expect(guest(LINES.main, 1234)).toEqual(guest(LINES.main, 1234));
    expect(doorWant(T0 + 5)).toEqual(doorWant(T0 + 5));
  });

  it('shuffles forward a slot each time a guest at the desk is done, and new guests join the back', () => {
    const l = LINES.main;
    const k = Math.floor(T0 / l.A) + 10;
    const g = guest(l, k);
    const slots: number[] = [];
    for (let t = g.join + 0.5; t < g.serve; t += 0.5) slots.push(guestPose(g, t).slot);
    // From the back (L − 1) to the head (0), never back.
    expect(slots[0]).toBe(l.L - 1);
    expect(slots[slots.length - 1]).toBe(0);
    for (let i = 1; i < slots.length; i++) expect(slots[i]).toBeLessThanOrEqual(slots[i - 1]);
    // Each step forward comes as the guest A seconds ahead of them finishes (and walks off with their bag).
    for (let p = l.L - 1; p > 0; p--) {
      const stepT = g.serve - p * l.A;
      const ahead = guest(l, k - p - l.stations.length);
      expect(ahead.done).toBeCloseTo(stepT, 6);
      expect(guestPose(g, stepT - 0.05).slot).toBe(p);
      expect(guestPose(g, stepT + 0.05).slot).toBe(p - 1);
      expect(guestPose(ahead, stepT + 0.5).phase).toBe('out');
    }
    // Moving up, they end where the slot is (nearer the head).
    const [hx, hz] = slotPos(l, 0);
    const end = guestPose(g, g.serve - 0.01);
    expect(Math.hypot(end.x - hx, end.z - hz)).toBeLessThan(0.01);
    // As they reach the back, the next guest is walking in from the doors.
    const next = guest(l, k + 1);
    expect(guestPose(next, g.join + 1).phase).toBe('in');
    expect(next.spawn).toBeLessThan(g.join + l.A);
    expect(guestPose(next, next.spawn).z).toBeGreaterThan(FACADE_Z);
  });

  it('keeps every station busy, one guest at a time, and hands the key card over before they go', () => {
    for (let t = T0; t < T0 + 400; t += 0.7) {
      STATIONS.forEach((_, i) => {
        const g = servedAt(i, t);
        expect(g, `station ${i} at ${t}`).not.toBeNull();
        expect(g!.station).toBe(i);
      });
      for (const l of [LINES.main, LINES.vip]) {
        const atDesk = guestsAt(l, t).filter((g) => guestPose(g, t).phase === 'desk');
        expect(new Set(atDesk.map((g) => g.station)).size).toBe(atDesk.length);
      }
    }
    const g = guest(LINES.main, Math.floor(T0 / 17));
    const acts = [];
    for (let t = g.serve; t < g.done; t += 0.25) acts.push(clerkAct(g.station, t).act);
    for (const a of ['wave', 'greet', 'type', 'card', 'nod']) expect(acts).toContain(a);
    expect(serveTime(LINES.main)).toBe(LINES.main.A * 3);
  });

  it('is played by a small pool of people, none needed twice at once', () => {
    // (The check-in guests' pool covers their ride up too: LIFT_SECS at the lifts.) Clerks and pools fit DESK_PEOPLE.
    expect(poolSize(LINES.main) + poolSize(LINES.vip)).toBeLessThanOrEqual(15);
    expect(STATIONS.length + poolSize(LINES.main) + poolSize(LINES.vip)).toBeLessThanOrEqual(DESK_PEOPLE);
    for (let t = T0; t < T0 + 600; t += 1.3) {
      for (const l of [LINES.main, LINES.vip]) {
        const slots = guestsAt(l, t).map((g) => g.slot);
        expect(new Set(slots).size).toBe(slots.length);
      }
    }
  });
});

describe('the lobby layout', () => {
  const w = resort();
  const R = 0.25;

  /** Flood-fill the lobby floor a body of radius R can stand on, from (x, z). */
  function reach(x0: number, z0: number) {
    const step = 0.1;
    const key = (i: number, j: number) => i * 100000 + j;
    const seen = new Set<number>();
    const toXZ = (i: number, j: number) => [289 + i * step, -17 + j * step] as const;
    const i0 = Math.round((x0 - 289) / step),
      j0 = Math.round((z0 + 17) / step);
    const q: [number, number][] = [[i0, j0]];
    seen.add(key(i0, j0));
    while (q.length) {
      const [i, j] = q.pop()!;
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const ni = i + di,
          nj = j + dj;
        const [x, z] = toXZ(ni, nj);
        if (x < 289 || x > 307 || z < -17 || z > -0.3 || seen.has(key(ni, nj))) continue;
        if (!w.isFree(x, z, R)) continue;
        seen.add(key(ni, nj));
        q.push([ni, nj]);
      }
    }
    return (x: number, z: number) => seen.has(key(Math.round((x - 289) / step), Math.round((z + 17) / step)));
  }

  it('leaves the ways between the doors, the lifts and the desk clear (its colliders block none of them)', () => {
    const lifts = ENT_CARS.zs.map((z) => [ENT_CARS.doorX - 0.4, z] as const);
    const ok = reach(lifts[0][0], lifts[0][1]);
    for (const [x, z] of lifts) expect(ok(x, z), `lift ${z}`).toBe(true);
    for (const d of SLIDE_DOORS) expect(ok(d.x, -0.5), `door ${d.x}`).toBe(true);
    expect(ok(REVOLVING.x, -REVOLVING.r - 0.35), 'revolving door').toBe(true);
    for (const s of STATIONS) expect(ok(s.x + 0.4, DESK.z1 + 0.4), `desk at ${s.x}`).toBe(true);
    // The straight walks from each door to each lift are clear too (nothing parked across them).
    for (const [x0, z0] of [...SLIDE_DOORS.map((d) => [d.x, -0.6] as const), [REVOLVING.x, -REVOLVING.r - 0.35] as const])
      for (const [x1, z1] of lifts)
        for (let k = 0; k <= 1; k += 0.02) expect(w.isFree(x0 + (x1 - x0) * k, z0 + (z1 - z0) * k, R), `${x0},${z0} → ${x1},${z1} at ${k}`).toBe(true);
  });

  it("puts the desk and the line's ropes in the way (you can't walk through them, or behind the desk)", () => {
    expect(w.isFree((DESK.x0 + DESK.x1) / 2, (DESK.z0 + DESK.z1) / 2, R)).toBe(false);
    expect(w.isFree(299.5, -12.0, R)).toBe(false);
    expect(w.isFree(292.15, -10.5, R)).toBe(false);
    expect(w.isFree(298, -15.0, R)).toBe(false);
    // Walking straight at a rope stops you at it.
    let [x, z] = [299.5, -9.0];
    for (let i = 0; i < 200; i++) [x, z] = w.move(x, z, 0, -0.02, R);
    expect(z).toBeGreaterThan(-9.8);
  });

  it('routes the guests round the colliders (in, along the lanes, to the desk, out)', () => {
    const door = new RevolvingDoor();
    for (const l of [LINES.main, LINES.vip])
      for (let k = 0; k < 12; k++) {
        const g: Guest = guest(l, k);
        for (const r of [g.inRoute, g.deskRoute, g.outRoute])
          for (let tau = 0; tau <= r.dur; tau += 0.2) {
            const p = guestPose(g, (r === g.inRoute ? g.spawn : r === g.deskRoute ? g.serve : g.done) + tau);
            if (p.z > -0.6 || door.inside(p.x, p.z) || p.phase === 'queue') continue;
            expect(w.isFree(p.x, p.z, 0.2), `${l.id}${k} ${p.phase} at ${p.x.toFixed(2)},${p.z.toFixed(2)}`).toBe(true);
          }
      }
  });
});

describe('the revolving door', () => {
  /** Walks toward (tx, tz) at walking pace through the door, turning it; returns the path. */
  function walk(w: World, door: RevolvingDoor, from: [number, number], to: [number, number], seconds = 30) {
    let [x, z] = from;
    const dt = 1 / 60;
    const path: [number, number][] = [];
    for (let t = 0; t < seconds; t += dt) {
      const dx = to[0] - x,
        dz = to[1] - z;
      const d = Math.hypot(dx, dz);
      if (d < 0.1) break;
      const before = door.phi;
      door.step(dt, [{ x, z }], null, T0 + t);
      const c = door.carry(x, z, 0.25, before);
      if (c) [x, z] = c;
      [x, z] = w.move(x, z, (dx / d) * 1.3 * dt, (dz / d) * 1.3 * dt, 0.25);
      path.push([x, z]);
    }
    return path;
  }

  /** How far (x, z) is from the drum's glass (its two arcs, between the openings). */
  const glassDist = (door: RevolvingDoor, x: number, z: number) => {
    const p = door.polar(x, z);
    if (!door.openAt(p.a)) return Math.abs(p.rho - door.R);
    let best = Infinity;
    for (const c of [Math.PI / 2, -Math.PI / 2])
      for (const s of [-1, 1]) {
        const [ex, ez] = door.point(door.R, c + s * DOOR.open);
        best = Math.min(best, Math.hypot(x - ex, z - ez));
      }
    return best;
  };
  /** Your body (0.25 m) ever into the glass? */
  const glassCrossed = (door: RevolvingDoor, path: [number, number][]) => path.some(([x, z]) => glassDist(door, x, z) < 0.22);

  it('carries you through from the street into the lobby, without crossing the glass drum', () => {
    const w = resort();
    const door = revolvingDoorOf(w);
    const path = walk(w, door, [REVOLVING.x, 2.6], [REVOLVING.x, -2.6]);
    const [x, z] = path[path.length - 1];
    expect(z).toBeLessThan(-REVOLVING.r);
    expect(Math.abs(x - REVOLVING.x)).toBeLessThan(0.3);
    expect(path.some(([px, pz]) => door.inside(px, pz))).toBe(true);
    expect(glassCrossed(door, path)).toBe(false);
    // Never a shove: no step longer than walking pace plus the wing's push.
    for (let i = 1; i < path.length; i++) expect(Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])).toBeLessThan(0.06);
  });

  it('and back out to the street', () => {
    const w = resort();
    const door = revolvingDoorOf(w);
    door.phi = 1.1;
    const path = walk(w, door, [REVOLVING.x, -2.6], [REVOLVING.x, 2.6]);
    expect(path[path.length - 1][1]).toBeGreaterThan(REVOLVING.r);
    expect(glassCrossed(door, path)).toBe(false);
  });

  it("keeps you out of the drum's glass from the side", () => {
    const w = resort();
    const door = revolvingDoorOf(w);
    const path = walk(w, door, [REVOLVING.x + 2.6, -0.8], [REVOLVING.x - 2.6, -0.8], 6);
    expect(glassCrossed(door, path)).toBe(false);
  });

  it('turns slowly with nobody about, in step with the room clock on every machine; faster with someone in it', () => {
    const a = new RevolvingDoor(),
      b = new RevolvingDoor();
    b.phi = 1.0;
    for (let t = 0; t < 60; t += 1 / 30) {
      a.step(1 / 30, [], null, T0 + t);
      b.step(1 / 30, [], null, T0 + t);
    }
    expect(Math.abs(Math.sin(2 * (a.phi - b.phi)))).toBeLessThan(0.02);
    expect(a.omega).toBeCloseTo(DOOR.idle, 1);
    const c = new RevolvingDoor();
    for (let t = 0; t < 5; t += 1 / 30) c.step(1 / 30, [{ x: REVOLVING.x, z: 0.8 }], null, T0 + t);
    expect(c.omega).toBeGreaterThan(DOOR.busy * 0.9);
    expect(c.omega).toBeLessThanOrEqual(DOOR.max);
  });

  it('keeps a compartment round a guest walking through', () => {
    const door = new RevolvingDoor();
    // Find a guest's passage and follow it.
    let t = T0;
    while (!doorWant(t) || doorWant(t)!.rate === 0) t += 0.5;
    for (let s = 0; s < 4; s += 1 / 30) door.step(1 / 30, [], doorWant(t - 4 + s), t - 4 + s);
    const want = doorWant(t)!;
    const off = Math.abs((((want.a - door.phi) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2) - Math.PI / 4);
    expect(off).toBeLessThan(0.35);
  });
});

describe('the front desk clerks', () => {
  const eleven = JSON.parse(elevenJson) as { id: string; voice: string; text: string }[];

  it('have two voices of their own, cast and listed for recording', () => {
    for (const id of DESK_SPEAKERS) expect(SPEAKERS.some((s) => s.id === id)).toBe(true);
    for (const id of STATION_SPEAKER) expect(DESK_SPEAKERS).toContain(id);
    const have = new Set(eleven.map((l) => l.voice + '/' + l.id));
    let n = 0;
    for (const [id, list] of Object.entries(deskLines()))
      for (const t of list) {
        n++;
        expect(have.has(elVoice(id) + '/' + lineId(elVoice(id), t)), t).toBe(true);
      }
    expect(n).toBeGreaterThanOrEqual(16);
    expect(DESK_LINES.desk_elena.checkin.some((t) => t.includes('thirty-two oh-one'))).toBe(true);
  });

  it('the call-up and the key-card handover always have a recorded take (a new line falls back to a recorded one till it is recorded)', () => {
    const idx = (JSON.parse(voiceIndex) as { voices: Record<string, Record<string, number>> }).voices;
    for (const id of DESK_SPEAKERS) {
      const v = elVoice(id);
      const has = (t: string) => !!idx[v]?.[lineId(v, t)];
      for (const list of [DESK_LINES[id].handover, DESK_LINES[id].callup]) expect(pickRecorded(list, has), `${id}: ${list[0]}`).toBeTruthy();
      // The handover's a welcome with your key card.
      expect(DESK_LINES[id].handover[0]).toMatch(/Welcome.*key card/);
    }
  });

  it('greet you with a recorded take or a gesture alone, never a synthesized voice', () => {
    const lines = DESK_LINES.desk_marco.greet;
    expect(pickRecorded(lines, () => false)).toBeNull();
    const rec = new Set([lines[1]]);
    for (let n = 0; n < 5; n++) expect(pickRecorded(lines, (t) => rec.has(t), n)).toBe(lines[1]);
    // The desk only ever plays a take: recorded-only, its own voice (no Kokoro alt). A greeting has no caption
    // stand-in (a nod and a wave until it's recorded); only what you need to know (your check-in, "the line,
    // please", "come up to the desk") is a caption until then.
    const talks = lobbyDeskSrc.match(/voices\.talk\(\{[^}]*\}\)/g) ?? [];
    expect(talks.length).toBeGreaterThan(0);
    for (const call of talks) {
      expect(call).toContain('recordedOnly: true');
      expect(call).toContain('captionFallback: caption');
      expect(call).not.toContain('alt');
    }
    for (const call of lobbyDeskSrc.match(/this\.say\([^;]*lines\.(greet|diamond)[^;]*;/g) ?? []) expect(call).not.toContain('true');
    expect(lobbyDeskSrc).toContain('pickRecorded(lines, (t) => voices.has(voice, t)');
  });
});
