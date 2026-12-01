/**
 * Just enough of a browser for game modules that build HTML panels and draw
 * canvas textures while they're constructed (bars' menu cards, labels): every
 * element accepts anything and draws nothing. Call `installFakeDom()` in a
 * beforeAll (it leaves an existing `document` alone).
 */

const ctx2d: unknown = new Proxy(
  {},
  {
    get: (_t, k) => {
      if (k === 'measureText') return () => ({ width: 100, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern' || k === 'createConicGradient') return () => ({ addColorStop() {} });
      if (k === 'getImageData') return (_x: number, _y: number, w = 4, h = 4) => ({ data: new Uint8ClampedArray(4 * Math.max(1, w | 0) * Math.max(1, h | 0)), width: w, height: h });
      if (k === 'createImageData') return (w = 4, h = 4) => ({ data: new Uint8ClampedArray(4 * Math.max(1, w | 0) * Math.max(1, h | 0)), width: w, height: h });
      return () => {};
    },
    set: () => true,
  },
);

export function fakeElement(): Record<string, unknown> {
  const el: Record<string, unknown> = {
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    textContent: '',
    innerHTML: '',
    width: 0,
    height: 0,
    children: [],
    appendChild: (c: unknown) => c,
    append() {},
    prepend() {},
    insertBefore: (c: unknown) => c,
    remove() {},
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => fakeElement(),
    querySelectorAll: () => [],
    getContext: () => ctx2d,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    focus() {},
    blur() {},
    toDataURL: () => '',
  };
  return el;
}

export function installFakeDom() {
  const g = globalThis as Record<string, unknown>;
  g.document ??= {
    createElement: () => fakeElement(),
    createElementNS: () => fakeElement(),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    body: fakeElement(),
    head: fakeElement(),
    addEventListener() {},
    removeEventListener() {},
  };
  g.addEventListener ??= () => {};
  g.removeEventListener ??= () => {};
}

/** A stand-in that takes any call or property and gives back another of itself (sound, and the like). */
export function anything(): never {
  const fn = function () {};
  const p: unknown = new Proxy(fn, {
    get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : p),
    apply: () => p,
    set: () => true,
  });
  return p as never;
}
