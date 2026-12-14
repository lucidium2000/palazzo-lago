import * as THREE from 'three';

/**
 * What floats over someone's head, stacked so nothing covers their face or
 * each other: the listening ear (chestmic.ts) and a mood mark (moodmark.ts)
 * side by side just over their hair, their words (dialogue.ts speech bubbles,
 * a friend's chat bubble in net/session.ts) above those.
 *
 * The stack's bottom sits over the top of the head *as you see it*: the head
 * (with hair) is a ball, and the bottom edge is kept a little above the ball's
 * outline from your eyes. Close to someone taller than you, you look up at
 * their face and the top of their head looms; the stack rises with it, so the
 * words never sit on their face. Things are stacked along your view's up and
 * right (the way sprites are drawn), so they stay apart however you look.
 */
export const ABOVE = {
  /** The Head bone (at the base of the skull) to the top of the hair (m); measured 0.24–0.28 on the cast. */
  crown: 0.27,
  /** The head with its hair as a ball (m), its top at the crown. */
  headR: 0.15,
  /** Top of the hair to the bottom of the stack (m). */
  gap: 0.05,
  /** Between stacked things (m). */
  between: 0.025,
  /** The stack's bottom at least this far (degrees) above the head's outline as you see it. */
  clearDeg: 0.8,
  /** It never rises more than this over the crown (m), however close you are. */
  maxLift: 0.9,
  /** Toward you (m), so it never sits inside their hair. */
  out: 0.05,
};

export interface HeadPerson {
  pos: THREE.Vector3;
  look: { height?: number };
  seated?: boolean;
  rig?: { bones: Record<string, THREE.Object3D | undefined> } | null;
}

/**
 * Speech bubbles over people's heads right now (sprites with their bottom
 * centre at `position`, sized by `scale`): the VR info strip up high keeps
 * clear of them (hudcorner.ts HighAnchor). Whoever shows one adds it and
 * deletes it when it goes.
 */
export const speechBubbles = new Set<THREE.Object3D>();

/** A thing in the stack: its size on your view (m). */
export interface Slot {
  w: number;
  h: number;
}

const _h = new THREE.Vector3();

/** The head as a ball (centre in `out`, returns its radius). Without bones: from their height. */
export function headBall(p: HeadPerson, out: THREE.Vector3): number {
  const head = p.rig?.bones?.['Head'];
  if (head) {
    head.getWorldPosition(out);
    out.y += ABOVE.crown - ABOVE.headR;
  } else {
    const crown = p.pos.y + (p.seated ? 1.42 : (p.look.height ?? 1.75) + 0.06);
    out.set(p.pos.x, crown - ABOVE.headR, p.pos.z);
  }
  return ABOVE.headR;
}

/** The top of their hair (world y). */
export function crownY(p: HeadPerson): number {
  const r = headBall(p, _h);
  return _h.y + r;
}

/**
 * The lowest point the stack may use over `p` seen from `eye`: over their
 * head a touch toward you, over their hair, and over the head's outline
 * from your eyes (rising as you come close and look up at them).
 */
export function stackBase(p: HeadPerson, eye: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const r = headBall(p, _h);
  const crown = _h.y + r;
  // (A headset's eye can be level with or inside their head: the asin below caps at 90°.)
  // Over their head itself (leaning, turned, bent over a table), a touch toward you.
  out.set(_h.x, crown, _h.z);
  const dx = eye.x - out.x,
    dz = eye.z - out.z;
  const l = Math.hypot(dx, dz);
  if (l > 1e-3) {
    const k = Math.min(ABOVE.out, l * 0.5) / l;
    out.x += dx * k;
    out.z += dz * k;
  }
  // The head's top as you see it: the elevation of the ball's centre plus its angular radius.
  const hc = Math.hypot(_h.x - eye.x, _h.z - eye.z);
  const vc = _h.y - eye.y;
  const dist = Math.hypot(hc, vc);
  const top = Math.atan2(vc, hc) + Math.asin(Math.min(1, r / Math.max(dist, 1e-3)));
  const want = Math.min(top + (ABOVE.clearDeg * Math.PI) / 180, (80 * Math.PI) / 180);
  const hb = Math.hypot(out.x - eye.x, out.z - eye.z);
  const clear = eye.y + hb * Math.tan(want);
  out.y = Math.min(Math.max(crown + ABOVE.gap, clear), crown + ABOVE.maxLift);
  return out;
}

/**
 * Where things go over one head, in metres along your view's right and up
 * from the stack's base: the ear centred, a mood mark beside it (or centred
 * alone), the words' bottom edge above both.
 */
export function stackLayout(row: { ear?: Slot | null; mark?: Slot | null }): {
  ear: { x: number; y: number } | null;
  mark: { x: number; y: number } | null;
  /** The words' bottom edge (up from the base). */
  caption: number;
} {
  const { ear, mark } = row;
  const rowH = Math.max(ear?.h ?? 0, mark?.h ?? 0);
  return {
    ear: ear ? { x: 0, y: ear.h / 2 } : null,
    mark: mark ? { x: ear ? ear.w / 2 + ABOVE.between + mark.w / 2 : 0, y: mark.h / 2 } : null,
    caption: rowH > 0 ? rowH + ABOVE.between : 0,
  };
}

/** Your view's right and up (world), as sprites are drawn. */
export function viewAxes(camera: THREE.Camera, right: THREE.Vector3, up: THREE.Vector3) {
  camera.updateMatrixWorld();
  right.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  up.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
}

/**
 * Who has what over their head this frame: the ear (one person) and mood
 * marks. The things themselves say so (chestmic.ts, moodmark.ts); the words
 * read it to go above them.
 */
export class HeadStack {
  private ear: { p: object; slot: Slot } | null = null;
  private marks = new Map<object, Slot>();

  setEar(p: object | null, slot?: Slot) {
    this.ear = p && slot ? { p, slot } : null;
  }

  setMark(p: object, slot: Slot | null) {
    if (slot) this.marks.set(p, slot);
    else this.marks.delete(p);
  }

  row(p: object): { ear: Slot | null; mark: Slot | null } {
    return { ear: this.ear?.p === p ? this.ear.slot : null, mark: this.marks.get(p) ?? null };
  }

  clear() {
    this.ear = null;
    this.marks.clear();
  }
}

/** The game's one stack (tests make their own). */
export const headStack = new HeadStack();

const _base = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _eye = new THREE.Vector3();

/**
 * Where a speech bubble's bottom-centre goes over `p` (a sprite with
 * `center.set(0.5, 0)`): above their head as you see it, above their ear and
 * mood mark. `below`: something else of theirs under the words (a friend's
 * name tag), its height (m).
 */
export function captionPoint(p: HeadPerson, camera: THREE.Camera, out: THREE.Vector3, stack: HeadStack = headStack, below = 0): THREE.Vector3 {
  camera.getWorldPosition(_eye);
  viewAxes(camera, _r, _u);
  stackBase(p, _eye, _base);
  const lay = stackLayout(stack.row(p));
  let up = lay.caption;
  if (below > 0) up = Math.max(up, below + ABOVE.between);
  return out.copy(_base).addScaledVector(_u, up);
}
