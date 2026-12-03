// Supply drop: three cabins with no airstrip near them, a parcel for each, dropped from a low pass.
// Each run draws its cabins anew (pickDropRun; App.startSession, a seed pins them, a restart keeps
// them): each on dry, fairly flat open ground (no trees near, so the parcel has somewhere to come down),
// at least STRIP_AWAY from any airstrip, under the clouds with room for a pass PASS.height above it,
// and with a run-in into the wind (within 70°) clear of the ground for the pass, from PASS.before (and
// PASS.lineup more to line up on it) short of it to PASS.after past it, and either side as far as the wind
// drifts a parcel across it. The next cabin 3–7 km on, over ground low enough to fly between
// them near the height of the passes; the start in the air a few kilometers short of the first run-in,
// heading for it. Checked on the CPU terrain.
import { terrainHeight } from '../world/terrain.ts';
import { forestAt } from '../world/forest.ts';
import { START_BOX, STRIPS, headingDir } from '../world/params.ts';
import { MAX_AIR_Y } from '../world/airStart.ts';
import { OFF_WIND } from './search.ts';

/**
 * the pass: this high over the cabin (m), on a line clear of the ground by `clear` from `before` short of
 * it to `after` past it, `side` either side, and from `lineup` further out (room to line up on it)
 */
export const PASS = { height: 120, before: 3000, after: 1000, lineup: 1200, side: 100, step: 100, clear: 60 };
/**
 * how gusty the air is on a supply run (WorldEnv.gustiness): gentler than the game's (GUSTINESS), as
 * the gusts during a parcel's fall move it where no drop can allow for them
 */
export const DROP_GUST = 0.2;
/** no cabin within this of an airstrip (m) */
const STRIP_AWAY = 2500;
/** the next cabin this far on (m) */
const APART = [3000, 7000] as const;
/**
 * the way between cabins (from the end of one pass to where lining up for the next begins, 300 m either
 * side): ground low enough to cross 150 m above it under the clouds. The climb to that height is circled
 * where the pass ends, and the way down where lining up begins: nothing at either within `circle`
 * higher than the pass's ground clearance allows
 */
const BETWEEN = { side: 300, circle: 600 };
/** the start: this far short of where lining up for the first pass begins (m), within 60° of it, heading for it */
const START = { from: 3500, to: 5500, cone: 60 };
/** the start's height over the highest ground on its way to the run-in and around it (m) */
const START_CLEAR = 150;
/** the cabin stands this far from the cross the parcel is aimed at (m), to the right of the pass */
export const CABIN_OFF = 25;
/** a new run's first cabin at least this far from the last one's (m) */
const AVOID = 5000;
const OCT = 8;

const h = (x: number, z: number) => terrainHeight(x, z, OCT);
const ground = (x: number, z: number) => Math.max(terrainHeight(x, z, 6), 0);

export interface DropSite {
  /** the cross the parcel is aimed at, and the ground there (m) */
  x: number;
  y: number;
  z: number;
  /** the pass over it, into the wind (deg) */
  heading: number;
  /** the cabin beside the cross, and which way its door faces (deg) */
  cabin: { x: number; z: number; facing: number };
}

export interface DropRun {
  start: { x: number; y: number; z: number; heading: number };
  sites: DropSite[];
  /** the wind it was drawn for (deg, m/s): its passes are into it */
  wind: { from: number; speed: number };
}

/** Where the pass over `s` begins: PASS.before short of the cross, PASS.height above it. */
export function passIn(s: DropSite): { x: number; y: number; z: number } {
  const [dx, dz] = headingDir(s.heading);
  return { x: s.x - dx * PASS.before, y: s.y + PASS.height, z: s.z - dz * PASS.before };
}

/** Where lining up for the pass over `s` begins: PASS.lineup further out than passIn, on its line. */
export function passBack(s: DropSite): { x: number; y: number; z: number } {
  const [dx, dz] = headingDir(s.heading);
  const d = PASS.before + PASS.lineup;
  return { x: s.x - dx * d, y: s.y + PASS.height, z: s.z - dz * d };
}

/** Where the pass over `s` ends: PASS.after past the cross, PASS.height above it. */
export function passOut(s: DropSite): { x: number; y: number; z: number } {
  const [dx, dz] = headingDir(s.heading);
  return { x: s.x + dx * PASS.after, y: s.y + PASS.height, z: s.z + dz * PASS.after };
}

/** Dry, fairly flat open ground at (x, z), away from the strips and under the clouds: its height, or null. */
export function openGround(x: number, z: number): number | null {
  for (const s of STRIPS) if (Math.hypot(x - s.center[0], z - s.center[1]) < STRIP_AWAY) return null;
  const y = h(x, z);
  if (y < 5 || y + PASS.height + 60 > MAX_AIR_Y) return null;
  // (the cheap checks first: no trees here, then flat around)
  if (forestAt(x, z, y, 0).forest > 0.02) return null;
  for (const [r, tol] of [[15, 2], [30, 3.5]] as const) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      if (Math.abs(h(x + Math.cos(a) * r, z + Math.sin(a) * r) - y) > tol) return null;
    }
  }
  // (no trees: the forest's density on flat ground, the most it can be, around the clearing)
  for (const r of [40, 80]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (forestAt(px, pz, h(px, pz), 0).forest > 0.02) return null;
    }
  }
  return y;
}

/**
 * How far a parcel drifts across a pass flown `off` degrees off a wind of `windSpeed` (m/s), on its way
 * down from PASS.height: the pass is flown that far upwind of the cross's line to put it on the cross.
 */
export function drift(windSpeed: number, off: number): number {
  return windSpeed * Math.abs(Math.sin((off * Math.PI) / 180)) * DRIFT_TIME;
}
/** (the wind across the pass, times this: the fall from PASS.height onto the cabin's height, with margin) */
const DRIFT_TIME = 22;
/** a pass is flown no further off the wind than lets a parcel drift this far across it (m) */
const MAX_DRIFT = 150;

/** A pass over (x, z, ground y) on `heading`, flown up to `side` either side of its line: is that clear of the ground? */
function clearPass(x: number, z: number, y: number, heading: number, side: number): boolean {
  const [dx, dz] = headingDir(heading);
  const n = Math.ceil(side / PASS.side);
  for (let a = -PASS.before - PASS.lineup; a <= PASS.after; a += PASS.step) {
    for (let k = -n; k <= n; k++) {
      const b = (k / n) * side;
      if (ground(x + dx * a - dz * b, z + dz * a + dx * b) > y + PASS.clear) return false;
    }
  }
  return true;
}

/** No ground above `top` within BETWEEN.circle of (x, z). */
function roomToCircle(x: number, z: number, top: number): boolean {
  for (const r of [BETWEEN.circle / 3, (BETWEEN.circle * 2) / 3, BETWEEN.circle]) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      if (ground(x + Math.cos(a) * r, z + Math.sin(a) * r) > top) return false;
    }
  }
  return true;
}

/**
 * A cabin site at (x, z) in a wind from `windFrom` at `windSpeed`, with its pass and cabin, or null. The
 * pass is no further off the wind than lets a parcel drift MAX_DRIFT across it, and its way is checked
 * PASS.side either side of the line, and as far again as the wind drifts a parcel (it is flown that far
 * upwind).
 */
export function dropSite(x: number, z: number, windFrom: number, windSpeed: number): DropSite | null {
  const y = openGround(x, z);
  if (y === null) return null;
  for (const off of OFF_WIND) {
    // (the stronger the wind, the more nearly into it: a parcel never drifts more than MAX_DRIFT across)
    if (drift(windSpeed, off) > MAX_DRIFT) continue;
    const heading = (((windFrom + off) % 360) + 360) % 360;
    if (!clearPass(x, z, y, heading, PASS.side + drift(windSpeed, off))) continue;
    // (and room to circle at the pass's height where lining up for it begins, and where it ends: down
    // to it, round again, or the climb to the way on)
    const [ox, oz] = headingDir(heading);
    if (!roomToCircle(x + ox * PASS.after, z + oz * PASS.after, y + PASS.clear)) continue;
    const back = PASS.before + PASS.lineup;
    if (!roomToCircle(x - ox * back, z - oz * back, y + PASS.clear)) continue;
    // the cabin to the right of the cross, its door towards it
    const [dx, dz] = headingDir(heading);
    const cx = x - dz * CABIN_OFF;
    const cz = z + dx * CABIN_OFF;
    const facing = (((Math.atan2(x - cx, -(z - cz)) * 180) / Math.PI) % 360 + 360) % 360;
    return { x, y, z, heading, cabin: { x: cx, z: cz, facing } };
  }
  return null;
}

/** The highest ground within `side` of the straight line from a to b. */
function highest(a: { x: number; z: number }, b: { x: number; z: number }, side: number): number {
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const nx = -(b.z - a.z) / l;
  const nz = (b.x - a.x) / l;
  let top = 0;
  for (let d = 0; d <= l; d += 100) {
    const t = d / l;
    for (const s of [-side, 0, side]) top = Math.max(top, ground(a.x + (b.x - a.x) * t + nx * s, a.z + (b.z - a.z) * t + nz * s));
  }
  return top;
}

/** the scan for open ground: every this many meters over START_BOX (a site is then drawn within half of it) */
const SCAN = 150;
let openSpots: { x: number; z: number }[] | null = null;
/**
 * Every point of a SCAN grid over START_BOX with open ground (some 450: it is rare, mostly on the fjell),
 * found once (a third of a second) and kept: sites are drawn from these rather than from the whole box.
 */
function open(): { x: number; z: number }[] {
  if (!openSpots) {
    openSpots = [];
    const B = START_BOX;
    for (let z = B[1]; z <= B[3]; z += SCAN) for (let x = B[0]; x <= B[2]; x += SCAN) if (openGround(x, z) !== null) openSpots.push({ x, z });
  }
  return openSpots;
}

/**
 * A random supply run in a wind from `windFrom` at `windSpeed`: three cabins (dropSite) each 3–7 km on from the last
 * (and 3 km from the one before it), and a start in the air short of the first run-in. `avoid` (the
 * last run's first cabin) keeps the new one at least 5 km away, where some run allows it.
 */
export function pickDropRun(windFrom: number, windSpeed: number, rand: () => number = Math.random, avoid?: { x: number; z: number }): DropRun {
  return drawRun(windFrom, windSpeed, rand, avoid) ?? drawRun(windFrom, windSpeed, rand) ?? (() => {
    throw new Error(`no supply run in a wind from ${windFrom}°`);
  })();
}

function drawRun(windFrom: number, windSpeed: number, rand: () => number, avoid?: { x: number; z: number }): DropRun | null {
  // the sites this wind allows: each open spot, moved up to half a scan step at random (else as it is),
  // in a random order (a shuffle with the run's random numbers: a seed pins it)
  const spots = open().slice();
  for (let i = spots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  // (each spot made a site only when the search comes to it, once)
  const made = new Map<number, DropSite | null>();
  const site = (i: number): DropSite | null => {
    if (!made.has(i)) {
      const p = spots[i];
      made.set(i, dropSite(p.x + (rand() - 0.5) * SCAN, p.z + (rand() - 0.5) * SCAN, windFrom, windSpeed) ?? dropSite(p.x, p.z, windFrom, windSpeed));
    }
    return made.get(i)!;
  };
  // (spots near enough to be the next cabin, by their place on the grid: a site lies within SCAN of it)
  const near = (i: number, j: number) => {
    const d = Math.hypot(spots[j].x - spots[i].x, spots[j].z - spots[i].z);
    return d >= APART[0] - SCAN && d <= APART[1] + SCAN;
  };
  const apart = (a: DropSite, b: DropSite) => {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    return d >= APART[0] && d <= APART[1];
  };
  // (the way from the end of one pass to where lining up for the next begins: under the clouds, 150 m above the ground)
  const way = (a: DropSite, b: DropSite) => highest(passOut(a), passBack(b), BETWEEN.side) + 150 <= MAX_AIR_Y;
  for (let i = 0; i < spots.length; i++) {
    if (avoid && Math.hypot(spots[i].x - avoid.x, spots[i].z - avoid.z) < AVOID) continue;
    const first = site(i);
    if (!first) continue;
    const start = startFor(first, rand);
    if (!start) continue;
    for (let j = 0; j < spots.length; j++) {
      if (!near(i, j)) continue;
      const second = site(j);
      if (!second || !apart(first, second) || !way(first, second)) continue;
      for (let k = 0; k < spots.length; k++) {
        if (!near(j, k)) continue;
        const third = site(k);
        if (!third || !apart(second, third) || Math.hypot(third.x - first.x, third.z - first.z) < APART[0] || !way(second, third)) continue;
        return { start, sites: [first, second, third], wind: { from: windFrom, speed: windSpeed } };
      }
    }
  }
  return null;
}

/**
 * A start short of where lining up for `first` begins, heading for it, above everything on the way and
 * around: a few tries, or null.
 */
function startFor(first: DropSite, rand: () => number): DropRun['start'] | null {
  const pin = passBack(first);
  const [dx, dz] = headingDir(first.heading);
  const B = START_BOX;
  for (let k = 0; k < 8; k++) {
    const back = Math.atan2(-dx, -dz) + ((rand() * 2 - 1) * START.cone * Math.PI) / 180;
    const d = START.from + rand() * (START.to - START.from);
    const x = pin.x + Math.sin(back) * d;
    const z = pin.z + Math.cos(back) * d;
    if (x < B[0] || x > B[2] || z < B[1] || z > B[3]) continue;
    let top = highest({ x, z }, pin, 300);
    for (let j = 0; j < 8; j++) top = Math.max(top, ground(x + Math.cos((j * Math.PI) / 4) * 400, z + Math.sin((j * Math.PI) / 4) * 400));
    const y = Math.max(top + START_CLEAR, pin.y);
    if (y > MAX_AIR_Y) continue;
    const heading = (((Math.atan2(pin.x - x, -(pin.z - z)) * 180) / Math.PI) % 360 + 360) % 360;
    return { x: Math.round(x), y: Math.round(y), z: Math.round(z), heading: Math.round(heading) % 360 };
  }
  return null;
}

/**
 * Par for a run (s): its way, from the start to where lining up for the first pass begins, each pass
 * (lining up, the run-in and past the cabin), and from the end of each to where lining up for the next
 * begins, at 42 m/s, and a minute and a half a cabin to circle down to the pass and climb away after it.
 */
export function dropPar(run: DropRun): number {
  let way = 0;
  let at: { x: number; z: number } = run.start;
  for (const s of run.sites) {
    const back = passBack(s);
    way += Math.hypot(back.x - at.x, back.z - at.z) + PASS.lineup + PASS.before + PASS.after;
    at = passOut(s);
  }
  return Math.round(way / 42 + 90 * run.sites.length);
}
