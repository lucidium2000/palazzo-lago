/**
 * A do-nothing DOM good enough to build the real game classes in node: every
 * canvas drawing call is accepted and ignored (any property is a callable
 * that returns the same stand-in), so code that paints textures, measures
 * text or adds listeners runs without a browser.
 */

const handler: ProxyHandler<() => unknown> = {
  get(_t, k) {
    if (k === Symbol.toPrimitive) return () => 0;
    if (k === 'then') return undefined;
    if (k === 'width' || k === 'height' || k === 'length') return 64;
    if (k === 'data') return new Uint8ClampedArray(64 * 64 * 4);
    return stub;
  },
  set: () => true,
  apply: () => stub,
  construct: () => stub as object,
};
const stub: unknown = new Proxy(function () {} as () => unknown, handler);

function fakeCanvas() {
  const c: Record<string, unknown> = {
    width: 64,
    height: 64,
    style: {},
    getContext: () => stub,
    addEventListener() {},
    removeEventListener() {},
    toDataURL: () => '',
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 64, height: 64 }),
  };
  return c;
}

/** The arcade needs `document.body`/`head` and canvases on whatever document there is: installs (or overrides) a do-nothing one. */
export function installFakeDom() {
  const g = globalThis as unknown as Record<string, unknown>;
  const el = () => ({ ...fakeCanvas(), appendChild() {}, remove() {}, setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} }, children: [], querySelector: () => null });
  g.document = {
    createElement: (tag: string) => (tag === 'canvas' ? fakeCanvas() : el()),
    getElementById: () => null,
    body: el(),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
  };
  g.addEventListener ??= () => {};
  g.removeEventListener ??= () => {};
  g.window ??= g;
  g.requestAnimationFrame ??= () => 0;
  g.matchMedia ??= () => ({ matches: false, addEventListener() {} });
  g.performance ??= { now: () => Date.now() };
}

/** Anything: a stand-in object whose every method does nothing. */
export const anything = stub as never;
