/**
 * The trip's little animated scenes on the loading screen (intro.ts), one per
 * stage, all inline SVG moved by CSS (style.css, "trip-scene"): no images, no
 * requests, nothing drawn per frame by script.
 *
 *  0. Flying to Vegas: a night flight over the clouds, the Strip's glow coming
 *     up on the horizon.
 *  1. Landing: the approach lights, the jet flaring onto the runway, the tower.
 *  2. The ride: your rideshare down the Strip, neon signs and palms going by.
 *  3. Arriving: the car pulls up under the Palazzo Lago's porte-cochère, the
 *     valet waves, your bag comes out.
 *  4. Made it: your key card's waiting at the front desk.
 *
 * Plus what's said while you wait: lines for each stage (rotating), and tips
 * for the device you're on.
 */

const stars = (n: number, seed: number, h = 70) => {
  let s = seed;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  let o = '';
  for (let i = 0; i < n; i++) {
    const x = (r() * 360).toFixed(1),
      y = (r() * h).toFixed(1),
      rad = (0.4 + r() * 0.8).toFixed(2),
      d = (r() * 3).toFixed(2);
    o += `<circle class="tw" cx="${x}" cy="${y}" r="${rad}" style="animation-delay:-${d}s"/>`;
  }
  return o;
};

/** A row of skyline blocks along y (the Strip on the horizon). */
const skyline = (y: number, seed: number, from = 0, to = 360) => {
  let s = seed;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  let d = `M${from} ${y}`;
  for (let x = from; x < to; ) {
    const w = 6 + r() * 12,
      h = 4 + r() * r() * 26;
    d += ` V${(y - h).toFixed(1)} H${(x + w).toFixed(1)} V${y}`;
    x += w + r() * 3;
    d += ` H${x.toFixed(1)}`;
  }
  return d;
};

const PLANE =
  // A jet in profile, nose to the right (about 64 × 20).
  '<path class="body" d="M2 11 C8 9 40 8 54 8 C60 8 64 10 64 11.5 C64 13 60 14 54 14 L10 14 C6 14 3 13 2 11 Z"/>' +
  '<path class="body" d="M6 11 L1 2 L7 2 L16 9 Z"/>' +
  '<path class="wing" d="M26 12 L38 12 L24 22 L18 22 Z"/>' +
  '<path class="wing" d="M28 9 L36 9 L28 4 L24 4 Z" opacity="0.6"/>' +
  '<g class="win">' +
  Array.from({ length: 9 }, (_, i) => `<rect x="${20 + i * 3.6}" y="9.6" width="1.6" height="1.4" rx="0.4"/>`).join('') +
  '</g>' +
  '<path class="cock" d="M57 9.4 L61 10.6 L57 10.6 Z"/>' +
  '<circle class="nav red" cx="2.2" cy="2.4" r="1.1"/>' +
  '<circle class="nav strobe" cx="22" cy="21.5" r="1"/>';

const CAR =
  // Your ride, in profile, heading right (about 70 × 26): body, glass, wheels, lights, the app's glowing sign.
  '<path class="cbody" d="M2 18 C2 14 4 13 8 12.4 L18 11 L26 4.5 C27.5 3.4 29 3 31 3 L48 3 C50.5 3 52 3.8 54 5.5 L60 11 L66 12 C68.5 12.5 70 14 70 16.5 L70 19.5 C70 20.5 69 21 68 21 L4 21 C2.8 21 2 20 2 18 Z"/>' +
  '<path class="glass" d="M21 11 L28 5.4 C29 4.7 30 4.5 31 4.5 L39 4.5 L39 11 Z"/>' +
  '<path class="glass" d="M41 4.5 L48 4.5 C50 4.5 51 5 52.4 6.2 L57.5 11 L41 11 Z"/>' +
  '<rect class="rs" x="34" y="6.2" width="8" height="3" rx="1.2"/>' +
  '<path class="hl" d="M66.5 13.2 L69.6 14 L69.6 15.6 L66.5 15.4 Z"/>' +
  '<path class="tl" d="M2.2 14.2 L4.6 14 L4.6 16.4 L2.2 16.6 Z"/>' +
  '<g class="wheel" transform="translate(16 21)"><g class="spin"><circle r="5.2" class="tyre"/><circle r="2.6" class="rim"/><path class="spoke" d="M-2.6 0 H2.6 M0 -2.6 V2.6"/></g></g>' +
  '<g class="wheel" transform="translate(56 21)"><g class="spin"><circle r="5.2" class="tyre"/><circle r="2.6" class="rim"/><path class="spoke" d="M-2.6 0 H2.6 M0 -2.6 V2.6"/></g></g>';

const sign = (x: number, y: number, w: number, text: string, col: string) =>
  `<g class="sign" style="--c:${col}" transform="translate(${x} ${y})"><rect x="0" y="0" width="${w}" height="13" rx="3"/><text x="${w / 2}" y="9.4">${text}</text><path d="M${w / 2} 13 V${74 - y}"/></g>`;

const palm = (x: number, base: number, h: number) =>
  `<g class="palm" transform="translate(${x} ${base})"><path d="M0 0 Q2 ${-h / 2} 1 ${-h}"/><path d="M1 ${-h} q-8 -2 -12 4 M1 ${-h} q8 -3 12 3 M1 ${-h} q-5 -6 -11 -5 M1 ${-h} q6 -6 11 -4 M1 ${-h} q0 -6 2 -8"/></g>`;

/** The scenes' markup (one <svg>, a group per stage; style.css animates the one that's on). */
export function sceneMarkup(): string {
  const strip = ['VEGAS', 'SLOTS', 'OPEN 24H', 'CASINO', '★ LUCKY ★', 'CHAPEL', 'BUFFET', 'NO TOMORROW'];
  const cols = ['#ff3ea5', '#5fe1ff', '#ffc95e', '#45ffc7', '#ff8a3d', '#b98cff', '#ff3ea5', '#ffc95e'];
  let signs = '';
  for (let i = 0; i < 2; i++) strip.forEach((t, j) => (signs += sign(i * 360 + j * 45 + 4, 28 + (j % 2) * 12, Math.max(28, t.length * 5 + 8), t, cols[j])));
  let palms = '';
  for (let i = 0; i < 2; i++) for (let j = 0; j < 4; j++) palms += palm(i * 360 + j * 90 + 30, 78, 30 + ((j * 13) % 12));
  return `
<svg class="trip-svg" viewBox="0 0 360 110" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <defs>
    <linearGradient id="ts-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#090718"/><stop offset="0.7" stop-color="#1d0c33"/><stop offset="1" stop-color="#4a1640"/></linearGradient>
    <radialGradient id="ts-glow" cx="0.5" cy="1" r="0.6"><stop offset="0" stop-color="#ff8a3d" stop-opacity="0.75"/><stop offset="0.5" stop-color="#ff3ea5" stop-opacity="0.25"/><stop offset="1" stop-color="#ff3ea5" stop-opacity="0"/></radialGradient>
    <clipPath id="ts-card"><rect x="-38" y="-24" width="76" height="48" rx="6"/></clipPath>
    <linearGradient id="ts-beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff6c8" stop-opacity="0.55"/><stop offset="1" stop-color="#fff6c8" stop-opacity="0"/></linearGradient>
  </defs>
  <rect width="360" height="110" fill="url(#ts-sky)"/>

  <g class="scene" data-stage="0">
    <g class="stars">${stars(46, 3)}</g>
    <ellipse class="vglow" cx="250" cy="112" rx="150" ry="40" fill="url(#ts-glow)"/>
    <path class="far-sky" d="${skyline(110, 9, 140, 360)}"/>
    <g class="clouds back"><ellipse cx="40" cy="86" rx="50" ry="8"/><ellipse cx="200" cy="92" rx="70" ry="9"/><ellipse cx="400" cy="86" rx="50" ry="8"/><ellipse cx="560" cy="92" rx="70" ry="9"/></g>
    <g class="flyer"><g class="bob"><path class="trail" d="M-90 13 H2"/>${PLANE}</g></g>
    <g class="clouds front"><ellipse cx="90" cy="104" rx="60" ry="9"/><ellipse cx="290" cy="101" rx="45" ry="8"/><ellipse cx="450" cy="104" rx="60" ry="9"/><ellipse cx="650" cy="101" rx="45" ry="8"/></g>
  </g>

  <g class="scene" data-stage="1">
    <g class="stars">${stars(26, 5, 40)}</g>
    <ellipse cx="300" cy="112" rx="120" ry="30" fill="url(#ts-glow)" opacity="0.7"/>
    <path class="far-sky" d="${skyline(84, 21, 220, 360)}"/>
    <path class="ground" d="M0 84 H360 V110 H0 Z"/>
    <path class="runway" d="M70 110 L150 86 L250 86 L330 110 Z"/>
    <path class="centre" d="M200 88 V110"/>
    <g class="rlights">${Array.from({ length: 7 }, (_, i) => {
      const k = i / 6;
      const y = 86 + k * 24;
      return `<circle cx="${150 - 80 * k}" cy="${y}" r="${0.8 + k}" style="animation-delay:${(-i * 0.12).toFixed(2)}s"/><circle cx="${250 + 80 * k}" cy="${y}" r="${0.8 + k}" style="animation-delay:${(-i * 0.12).toFixed(2)}s"/>`;
    }).join('')}</g>
    <g class="tower" transform="translate(42 84)"><path d="M-3 0 V-30 H3 V0 Z"/><path d="M-9 -30 H9 L6 -40 H-6 Z" class="cab"/><circle class="beacon" cx="0" cy="-43" r="1.6"/></g>
    <text class="airport" x="300" y="80">LAS</text>
    <g class="lander"><g class="flare">${PLANE}</g></g>
  </g>

  <g class="scene" data-stage="2">
    <g class="stars">${stars(18, 7, 26)}</g>
    <g class="par far"><path class="far-sky" d="${skyline(74, 33, 0, 720)}"/></g>
    <g class="par mid">${signs}${palms}</g>
    <path class="road" d="M0 78 H360 V110 H0 Z"/>
    <g class="par dash"><path class="lane" d="M0 95 H720"/></g>
    <g class="ride"><path class="beam" d="M68 85 L150 78 L150 98 L68 90 Z" fill="url(#ts-beam)"/><g transform="translate(0 67)">${CAR}</g></g>
  </g>

  <g class="scene" data-stage="3">
    <g class="stars">${stars(20, 11, 30)}</g>
    <g class="hotel"><path class="tb" d="M150 84 V8 H230 V84 Z"/><path d="M150 8 Q190 -14 230 8"/>${Array.from({ length: 30 }, (_, i) => `<rect class="hw" x="${156 + (i % 6) * 12.5}" y="${14 + Math.floor(i / 6) * 13}" width="6" height="4" style="animation-delay:${((i * 0.37) % 3).toFixed(2)}s"/>`).join('')}</g>
    <path class="road" d="M0 84 H360 V110 H0 Z"/>
    <g class="canopy"><path class="roof" d="M70 52 H310 L300 60 H80 Z"/><text x="190" y="58.4">PALAZZO LAGO</text><path class="col" d="M92 60 V92 M288 60 V92 M146 60 V92 M234 60 V92"/>${Array.from({ length: 9 }, (_, i) => `<circle class="bulb" cx="${96 + i * 24}" cy="62" r="1.4" style="animation-delay:${(i * 0.15).toFixed(2)}s"/>`).join('')}</g>
    <g class="valet" transform="translate(262 92)"><circle cx="0" cy="-22" r="3"/><path d="M-4 0 L-3 -17 H3 L4 0 Z"/><path class="arm" d="M3 -16 L9 -24"/></g>
    <g class="arrive"><g transform="translate(0 73)">${CAR}</g></g>
    <g class="bag"><g transform="translate(222 92)"><rect x="-6" y="-14" width="12" height="14" rx="2"/><path d="M-3 -14 V-18 H3 V-14"/></g></g>
  </g>

  <g class="scene" data-stage="4">
    <g class="stars">${stars(34, 13)}</g>
    <ellipse cx="180" cy="120" rx="200" ry="44" fill="url(#ts-glow)"/>
    <g class="card"><rect x="-38" y="-24" width="76" height="48" rx="6"/><rect class="chip" x="-28" y="-10" width="14" height="11" rx="2"/><path class="stripe" d="M-38 14 H38"/><text x="10" y="-6">PALAZZO</text><text x="10" y="3">LAGO</text><text class="room" x="10" y="12">SUITE 3201</text><g clip-path="url(#ts-card)"><path class="glint" d="M-60 -40 L-40 -40 L-80 40 L-100 40 Z"/></g></g>
    <text class="next" x="180" y="104">CHECK IN AT THE FRONT DESK</text>
  </g>
</svg>`;
}

/** What's said at each stage while you wait (one at a time, rotating). */
export const STAGE_LINES: readonly (readonly string[])[] = [
  [
    'Seat 32A. Window. The Strip comes up somewhere over the desert.',
    'Cruising at 35,000 feet. The drinks cart is coming round.',
    "The guy in 32B has been to Vegas eleven times. He'll tell you about all of them.",
    'Somewhere below: the Mojave, then a glow on the horizon.',
  ],
  [
    'Wheels down. Slot machines at baggage claim, of course.',
    'Bags off the carousel. The desert air is still warm at midnight.',
    'Follow the signs: Rideshare, Level 2.',
  ],
  [
    "Your driver's taking the Strip. The long way, the good way.",
    'Neon, fountains, a pyramid, a volcano. Nobody sleeps here.',
    'Windows down. You can hear the bass from the pool parties.',
  ],
  [
    'Pulling in under the porte-cochère. The valet has your door.',
    'Bellhops, bell carts, a fountain on the island. Welcome to the Palazzo Lago.',
    'Your bag rolls behind you. Check-in is straight ahead.',
  ],
  ["You've made it. Your key card is waiting at the front desk."],
];

/** Tips while it loads, for the device you're on (and a few for everyone). */
export function tipsFor(device: 'vr' | 'touch' | 'desktop'): string[] {
  const all = [
    'Tip: throw a chip onto the middle of the craps table and call your number.',
    'Tip: every drink is +10% luck at every game (and slower legs).',
    'Tip: the poker room is through the gilded door on the west side of the casino. A chair is kept open for you.',
    "Tip: the pool party has a DJ. Throw your hands up on the drop.",
    'Tip: host a room and up to 7 friends can join with the code.',
    'Tip: answer people out loud: "yes", "no", or a reply\'s words.',
    "Tip: don't miss Nixie's show at the pool.",
  ];
  const by = {
    vr: [
      'Tip: with hand tracking, thumbs up on your left hand to walk; open the hand to run.',
      'Tip: look at the watch on your left wrist and tap it for the menu.',
      'Tip: press buttons by touching them with your index finger.',
      'Tip: swing and let go to throw a drink. Glasses break!',
      'Tip: turn your left palm up for your chip tray.',
    ],
    touch: [
      'Tip: drag to look around, the left stick walks, tap things to use them.',
      'Tip: turn your phone sideways for a wider view.',
      'Tip: tap a table to sit down; the buttons along the bottom play.',
    ],
    desktop: [
      'Tip: WASD to walk, the mouse to look, E to sit down at a game.',
      'Tip: M opens the map to jump straight to a game.',
      'Tip: J to dance, K for a photo, F to sip your drink.',
      'Tip: a game controller works too: press Start for its controls.',
    ],
  }[device];
  // Interleave: a device tip, then a general one.
  const out: string[] = [];
  for (let i = 0; i < Math.max(by.length, all.length); i++) {
    if (by[i]) out.push(by[i]);
    if (all[i]) out.push(all[i]);
  }
  return out;
}
