// Supply drop: three cabins with no airstrip near them, a parcel for each, dropped from a low pass.
// Each run draws its cabins anew (pickDropRun; App.startSession, a seed pins them, a restart keeps
// them): each on dry, fairly flat open ground (no trees near, so the parcel has somewhere to come down),
// at least STRIP_AWAY from any airstrip, under the clouds with room for a pass PASS.height above it,
// and with a run-in into the wind (within 70°) clear of the ground for the pass, from PASS.before
// short of it to PASS.after past it. The next cabin 3–7 km on, over ground low enough to fly between
// them near the height of the passes; the start in the air a few kilometres short of the first run-in,
// heading for it. Checked on the CPU terrain.
import { terrainHeight } from '../world/terrain.ts';
import { forestAt } from '../world/forest.ts';
import { START_BOX, STRIPS, headingDir } from '../world/params.ts';
import { MAX_AIR_Y } from '../world/airStart.ts';
import { OFF_WIND } from './search.ts';

/** the pass: this high over the cabin (m), on a line clear of the ground by `clear` from `before` short of it to `after` past it, `side` either side */
export const PASS = { height: 120, before: 2500, after: 1000, side: 100, step: 100, clear: 60 };
/** no cabin within this of an airstrip (m) */
const STRIP_AWAY = 2500;
/** the next cabin this far on (m) */
const APART = [3000, 7000] as const;
/** the way between cabins: ground no higher than this over the lower of them (m), 200 m either side */
const BETWEEN = { over: 250, side: 200 };
/** the start: this far short of the first run-in (m), within 60° of it, heading for it */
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
}

/** Where the pass over `s` begins: PASS.before short of the cross, PASS.height above it. */
export function passIn(s: DropSite): { x: number; y: number; z: number } {
  const [dx, dz] = headingDir(s.heading);
  return { x: s.x - dx * PASS.before, y: s.y + PASS.height, z: s.z - dz * PASS.before };
}

/** Dry, fairly flat open ground at (x, z), away from the strips and under the clouds: its height, or null. */
function openGround(x: number, z: number): number | null {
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

/** A pass over (x, z, ground y) on `heading`: is its line clear of the ground? */
function clearPass(x: number, z: number, y: number, heading: number): boolean {
  const [dx, dz] = headingDir(heading);
  for (let a = -PASS.before; a <= PASS.after; a += PASS.step) {
    for (const b of [-PASS.side, 0, PASS.side]) {
      if (ground(x + dx * a - dz * b, z + dz * a + dx * b) > y + PASS.clear) return false;
    }
  }
  return true;
}

/** A cabin site at (x, z) in a wind from `windFrom`, with its pass and cabin, or null. */
export function dropSite(x: number, z: number, windFrom: number): DropSite | null {
  const y = openGround(x, z);
  if (y === null) return null;
  for (const off of OFF_WIND) {
    const heading = (((windFrom + off) % 360) + 360) % 360;
    if (!clearPass(x, z, y, heading)) continue;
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

/** A random site in START_BOX (or within APART of `near`), in a wind from `windFrom`: up to `tries` draws. */
function drawSite(windFrom: number, rand: () => number, near: DropSite | null, tries: number): DropSite | null {
  const B = START_BOX;
  for (let i = 0; i < tries; i++) {
    let x: number;
    let z: number;
    if (near) {
      const a = rand() * Math.PI * 2;
      const r = APART[0] + rand() * (APART[1] - APART[0]);
      x = near.x + Math.cos(a) * r;
      z = near.z + Math.sin(a) * r;
      if (x < B[0] || x > B[2] || z < B[1] || z > B[3]) continue;
    } else {
      x = B[0] + rand() * (B[2] - B[0]);
      z = B[1] + rand() * (B[3] - B[1]);
    }
    const s = dropSite(x, z, windFrom);
    if (!s) continue;
    // (the way from the last cabin to this one's run-in: low enough to fly near the passes' height)
    if (near && highest({ x: near.x, z: near.z }, passIn(s), BETWEEN.side) > Math.min(near.y, s.y) + BETWEEN.over) continue;
    return s;
  }
  return null;
}

/**
 * A random supply run in a wind from `windFrom`: three cabins (dropSite) each 3–7 km on from the last
 * (and 3 km from the one before it), and a start in the air short of the first run-in. `avoid` (the
 * last run's first cabin) keeps the new one at least 5 km away, where some run allows it.
 */
export function pickDropRun(windFrom: number, rand: () => number = Math.random, avoid?: { x: number; z: number }): DropRun {
  return drawRun(windFrom, rand, avoid) ?? drawRun(windFrom, rand) ?? (() => {
    throw new Error(`no supply run in a wind from ${windFrom}°`);
  })();
}

function drawRun(windFrom: number, rand: () => number, avoid?: { x: number; z: number }): DropRun | null {
  for (let attempt = 0; attempt < 400; attempt++) {
    const first = drawSite(windFrom, rand, null, 400);
    if (!first || (avoid && Math.hypot(first.x - avoid.x, first.z - avoid.z) < AVOID)) continue;
    const second = drawSite(windFrom, rand, first, 200);
    if (!second) continue;
    let third: DropSite | null = null;
    for (let k = 0; k < 4 && !third; k++) {
      third = drawSite(windFrom, rand, second, 100);
      if (third && Math.hypot(third.x - first.x, third.z - first.z) < APART[0]) third = null;
    }
    if (!third) continue;
    // the start: short of the first run-in, heading for it, above everything on the way and around
    const pin = passIn(first);
    const [dx, dz] = headingDir(first.heading);
    const back = Math.atan2(-dx, -dz) + ((rand() * 2 - 1) * START.cone * Math.PI) / 180;
    const d = START.from + rand() * (START.to - START.from);
    const x = pin.x + Math.sin(back) * d;
    const z = pin.z + Math.cos(back) * d;
    const B = START_BOX;
    if (x < B[0] || x > B[2] || z < B[1] || z > B[3]) continue;
    let top = highest({ x, z }, pin, 300);
    for (let k = 0; k < 8; k++) top = Math.max(top, ground(x + Math.cos((k * Math.PI) / 4) * 400, z + Math.sin((k * Math.PI) / 4) * 400));
    const y = Math.max(top + START_CLEAR, pin.y);
    if (y > MAX_AIR_Y) continue;
    const heading = (((Math.atan2(pin.x - x, -(pin.z - z)) * 180) / Math.PI) % 360 + 360) % 360;
    return { start: { x: Math.round(x), y: Math.round(y), z: Math.round(z), heading: Math.round(heading) % 360 }, sites: [first, second, third] };
  }
  return null;
}
