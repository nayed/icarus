// The searches (SEARCHES, in the order the menu shows them): each a story, a circle on the map where
// the lost are, the time of day and the wind it is flown in (the same every time, so best times
// compare), and where the aircraft starts, in the air. Where in the circle they are is drawn anew for
// every run (pickSpot): a boat or a kayak on water deep enough, hikers in a tent on a shore, always
// with a landing on the water beside them into the wind (its approach clear of the land) and open
// water from there to them. Ukjent draws its circle and its start too, anywhere, in the menu's time
// and wind. Checked on the CPU terrain, the heights the world is drawn and collided with.
// tests/search.test.ts draws spots in every search and flies to some with the autopilot.
import { terrainHeight } from '../world/terrain.ts';
import { START_BOX, headingDir, type Vec2 } from '../world/params.ts';
import { fetchFactor, seaState } from '../world/water.ts';
import { MAX_SEA } from '../world/waterStart.ts';
import { AIR_SPEED, MAX_AIR_Y } from '../world/airStart.ts';

export type SearchId = 'boat' | 'kayak' | 'tent' | 'random';
/** what is lost: a fishing boat, a kayak, hikers camped on a shore */
export type Lost = 'boat' | 'kayak' | 'tent';

/** The circle they are in: its center and radius (m). */
export interface SearchArea {
  x: number;
  z: number;
  r: number;
}

/** Where a search starts: in the air, heading for the circle. */
export interface SearchStart {
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface SearchDef {
  id: SearchId;
  name: string;
  /** what is lost and when, for the menu's tile: "Boat · afternoon" */
  what: string;
  /** the story, for the menu */
  blurb: string;
  /** the random search: whatever is lost, a new circle and start each time, in the menu's time and wind */
  random?: boolean;
  lost: Lost;
  area: SearchArea;
  start: SearchStart;
  /** time of day (hours) */
  time: number;
  /** degrees, m/s */
  wind: { from: number; speed: number };
}

export const SEARCHES: readonly SearchDef[] = [
  {
    id: 'boat',
    name: 'Sjarken',
    what: 'Boat · afternoon',
    blurb: 'A fishing boat with a dead engine, drifting somewhere among the skerries west of Vika, in a light south-westerly and a long swell.',
    lost: 'boat',
    area: { x: -7000, z: 4500, r: 3500 },
    start: { x: -1000, y: 300, z: 3000, heading: 256 },
    time: 15,
    wind: { from: 220, speed: 3 },
  },
  {
    id: 'kayak',
    name: 'Kajakken',
    what: 'Kayak · dusk',
    blurb: 'A kayaker is overdue in the north arm. The light is going, and the evening wind drains down the fjord.',
    lost: 'kayak',
    area: { x: 10300, z: -2800, r: 3000 },
    start: { x: 6900, y: 220, z: 2200, heading: 55 },
    time: 18.5,
    wind: { from: 20, speed: 3 },
  },
  {
    id: 'tent',
    name: 'Teltet',
    what: 'Hikers · night',
    blurb: 'Hikers camped on the coast at the mouth of the north-west fjord, one of them hurt. At night under the northern lights: look for their flare.',
    lost: 'tent',
    area: { x: -4000, z: -8000, r: 3000 },
    start: { x: -3000, y: 250, z: -1500, heading: 351 },
    time: 23,
    wind: { from: 90, speed: 2.5 },
  },
  {
    id: 'random',
    name: 'Ukjent',
    what: 'Anywhere · any time',
    blurb: 'Somewhere on the map, a new search every time, in the time and wind chosen in the menu. No best time.',
    random: true,
    lost: 'boat',
    area: { x: 0, z: 0, r: 3000 },
    start: { x: 0, y: 300, z: 0, heading: 0 },
    time: 12,
    wind: { from: 40, speed: 4 },
  },
];

export function searchDef(id: SearchId): SearchDef {
  return SEARCHES.find((s) => s.id === id) ?? SEARCHES[0];
}

/** They hear the engine within this distance (m) and signal: smoke by day, a flare in the dark. */
export const HEAR = 1800;
/** Found: flown over within this distance across (m), at most this high above them. */
export const FOUND = { radius: 200, height: 400 };
/** Picked up: on the water within this distance of the pickup (m), slower than this (m/s: taxiing at idle, about 4.5). */
export const PICKUP = { radius: 35, speed: 6 };

export interface SearchSpot {
  lost: Lost;
  /** the boat or kayak, or the tent on the shore */
  x: number;
  z: number;
  /** the way the boat or kayak lies, or the tent's door faces (degrees) */
  facing: number;
  /** where to pick them up: alongside the boat or kayak, or off the shore below the tent */
  pickup: { x: number; z: number };
  /** a landing on the water beside the pickup, into the wind: its line's point abeam the pickup and its heading */
  landing: { x: number; z: number; heading: number };
}

/** A run's search: the def's, or for Ukjent the circle and start drawn for it, and the spot in it. */
export interface SearchPlan {
  def: SearchDef;
  area: SearchArea;
  start: SearchStart;
  spot: SearchSpot;
}

// The checks (meters), on the terrain with 8 octaves (as the water starts' checks).
const OCT = 8;
/** the boat and the kayak float in water at least this deep, and the pickup off a shore is this deep */
const DEPTH = { boat: 4, kayak: 3, pickup: 2.5 };
/**
 * How a landing beside them is flown (the autopilot flies it so; a pilot may fly any other): the
 * final aims to touch down `touchdown` before abeam the pickup, stopping about there; it begins with a
 * turn onto the line `turn` before the aim point, flown `cruise` high, where nothing within `room` is
 * higher than `ceiling`.
 */
export const PATTERN = { touchdown: 650, turn: 3300, cruise: 250, room: 450, ceiling: 150 };
const TOUCHDOWN = PATTERN.touchdown;
/** the landing's water: 2 m deep from 300 m before the touchdown to 500 m past abeam, ±60 m */
const LANE = { before: 300, after: 500, step: 50, sides: [0, -30, 30, -60, 60], depth: 2 };
/** its approach: the land 30 m under a 3.5° glide path, from 300 m to 3.5 km out, ±150 m */
const APPROACH = { from: 300, to: 3500, step: 100, sides: [0, -75, 75, -150, 150], margin: 30, slope: Math.tan((3.5 * Math.PI) / 180) };
/** the landing line passes this far from the pickup (the nearer first) */
const BESIDE = [100, 170];
/** headings tried, from straight into the wind outwards: never more than 70° off it */
export const OFF_WIND = [0, 10, -10, 20, -20, 30, -30, 40, -40, 50, -50, 60, -60, 70, -70];
/**
 * a tent: the shore within 300 m of the spot drawn, the tent on the first ground 15–80 m up from it
 * that is 1–60 m high and fairly flat (no more than 1.6 m up or down 4 m away), the pickup 35 m off it
 */
const SHORE = { reach: 300, step: 10, tent: [15, 80], high: [1, 60], flat: 1.6, pickup: 35 };

const h = (x: number, z: number) => terrainHeight(x, z, OCT);

/** Water from (x0, z0) to (x1, z1) at least `depth` deep, every 10 m. */
function openWater(x0: number, z0: number, x1: number, z1: number, depth: number): boolean {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 10));
  for (let i = 0; i <= n; i++) if (h(x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n) > -depth) return false;
  return true;
}

/**
 * A landing along `heading` whose line passes through (x, z) abeam the pickup: water for the
 * touchdown and the run-out (LANE), the approach clear of the land (APPROACH), and room to turn onto
 * the line where the final begins (PATTERN).
 */
export function clearLanding(x: number, z: number, heading: number): boolean {
  const [dx, dz] = headingDir(heading);
  // `a` meters along the line from (x, z), `b` meters to its right
  const at = (a: number, b: number) => h(x + dx * a - dz * b, z + dz * a + dx * b);
  for (const b of LANE.sides) for (let a = -TOUCHDOWN - LANE.before; a <= LANE.after; a += LANE.step) if (at(a, b) > -LANE.depth) return false;
  for (const b of APPROACH.sides) {
    for (let s = APPROACH.from; s <= APPROACH.to; s += APPROACH.step) {
      const g = at(-TOUCHDOWN - s, b);
      if (g > 0 && g > s * APPROACH.slope - APPROACH.margin) return false;
    }
  }
  const tx = x - dx * (TOUCHDOWN + PATTERN.turn);
  const tz = z - dz * (TOUCHDOWN + PATTERN.turn);
  for (let r = 0; r <= PATTERN.room; r += 150) {
    for (let k = 0; k < (r ? 12 : 1); k++) if (h(tx + Math.cos((k * Math.PI) / 6) * r, tz + Math.sin((k * Math.PI) / 6) * r) > PATTERN.ceiling) return false;
  }
  return true;
}

/** A landing beside the pickup (x, z), into a wind from `windFrom`, with open water from its line to the pickup; or null. */
export function landingBeside(x: number, z: number, windFrom: number): SearchSpot['landing'] | null {
  for (const off of OFF_WIND) {
    const heading = (((windFrom + off) % 360) + 360) % 360;
    const [dx, dz] = headingDir(heading);
    for (const d of BESIDE) {
      for (const side of [1, -1]) {
        // to the right of the line (side 1: the line passes on the pickup's left)
        const lx = x + dz * d * side;
        const lz = z - dx * d * side;
        if (clearLanding(lx, lz, heading) && openWater(lx, lz, x, z, LANE.depth)) return { x: lx, z: lz, heading };
      }
    }
  }
  return null;
}

/** The sea in this wind is calm enough to land on at (x, z) (as the water starts need it to take off). */
function calmEnough(x: number, windSpeed: number): boolean {
  return seaState(windSpeed) * fetchFactor(x) <= MAX_SEA;
}

/**
 * A camp on the shore nearest (x, z) (within SHORE.reach, either way across it): the tent on the
 * first fairly flat, low ground up from the waterline (SHORE), the pickup SHORE.pickup off it in water
 * deep enough; or null.
 */
function shoreCamp(x: number, z: number): { tent: Vec2; pickup: Vec2; facing: number } | null {
  const wet = h(x, z) < 0;
  let best: { r: number; ux: number; uz: number } | null = null;
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    for (let r = SHORE.step; r <= SHORE.reach && (!best || r < best.r); r += SHORE.step) {
      if (h(x + ux * r, z + uz * r) < 0 !== wet) {
        best = { r, ux, uz };
        break;
      }
    }
  }
  if (!best) return null;
  // (ux, uz) from the water towards the land
  const s = wet ? 1 : -1;
  const ux = best.ux * s;
  const uz = best.uz * s;
  const sx = x + best.ux * best.r;
  const sz = z + best.uz * best.r;
  let tent: Vec2 | null = null;
  for (let d = SHORE.tent[0]; d <= SHORE.tent[1] && !tent; d += 5) {
    const tx = sx + ux * d;
    const tz = sz + uz * d;
    const th = h(tx, tz);
    if (th < SHORE.high[0] || th > SHORE.high[1]) continue;
    if ([[4, 0], [-4, 0], [0, 4], [0, -4]].every(([ox, oz]) => Math.abs(h(tx + ox, tz + oz) - th) <= SHORE.flat)) tent = [tx, tz];
  }
  if (!tent) return null;
  const pickup: Vec2 = [sx - ux * SHORE.pickup, sz - uz * SHORE.pickup];
  if (!openWater(pickup[0], pickup[1], pickup[0] - ux * 30, pickup[1] - uz * 30, DEPTH.pickup)) return null;
  // the door looks out over the water
  const facing = ((Math.atan2(-ux, uz) * 180) / Math.PI + 360) % 360;
  return { tent, pickup, facing };
}

/** A new run of a search puts them at least this much of the circle's radius from where they were last. */
const AVOID = 0.25;

/**
 * Where in `area` the lost are this time: random spots in the circle (in its inner 90 %) until one
 * passes the checks, in a wind from `wind.from` at `wind.speed`, and at least AVOID of the circle's
 * radius from `avoid` (the last spot in it). Null when none does (a circle on land, or a sea too
 * rough in this wind).
 */
export function pickSpot(area: SearchArea, lost: Lost, wind: { from: number; speed: number }, rand: () => number = Math.random, tries = 400, avoid?: { x: number; z: number }): SearchSpot | null {
  const away = (x: number, z: number) => !avoid || Math.hypot(x - avoid.x, z - avoid.z) >= area.r * AVOID;
  for (let i = 0; i < tries; i++) {
    const r = area.r * 0.9 * Math.sqrt(rand());
    const a = rand() * Math.PI * 2;
    const x = area.x + Math.cos(a) * r;
    const z = area.z + Math.sin(a) * r;
    if (!calmEnough(x, wind.speed) || !away(x, z)) continue;
    if (lost === 'tent') {
      const camp = shoreCamp(x, z);
      if (!camp || Math.hypot(camp.tent[0] - area.x, camp.tent[1] - area.z) > area.r * 0.95 || !away(camp.tent[0], camp.tent[1])) continue;
      const landing = landingBeside(camp.pickup[0], camp.pickup[1], wind.from);
      if (landing) return { lost, x: camp.tent[0], z: camp.tent[1], facing: camp.facing, pickup: { x: camp.pickup[0], z: camp.pickup[1] }, landing };
      continue;
    }
    if (h(x, z) > -DEPTH[lost]) continue;
    const landing = landingBeside(x, z, wind.from);
    // a boat drifts beam-on to the wind, a kayak lies along it
    if (landing) return { lost, x, z, facing: (wind.from + (lost === 'boat' ? 90 : 0) + rand() * 40 - 20 + 360) % 360, pickup: { x, z }, landing };
  }
  return null;
}

/** The distance (m) from a start to its circle's middle. */
function reach(start: SearchStart, area: SearchArea): number {
  return Math.hypot(area.x - start.x, area.z - start.z);
}

/**
 * Par (s): the way to the circle's middle, half the circle swept HEAR either side of the track, both
 * at the start's speed (87 kt), and three minutes to find them in it, land, and taxi alongside.
 */
export function searchPar(area: SearchArea, start: SearchStart): number {
  return Math.round((reach(start, area) + (0.5 * Math.PI * area.r * area.r) / (2 * HEAR)) / AIR_SPEED + 180);
}

/** The highest ground (or water) within `side` of the straight line from (x0, z0) to (x1, z1). */
function floorAlong(x0: number, z0: number, x1: number, z1: number, side: number): number {
  const l = Math.max(1, Math.hypot(x1 - x0, z1 - z0));
  const nx = -(z1 - z0) / l;
  const nz = (x1 - x0) / l;
  let floor = 0;
  for (let t = 0; t <= l; t += 100) {
    for (const b of [0, -side / 2, side / 2, -side, side]) floor = Math.max(floor, terrainHeight(x0 + ((x1 - x0) * t) / l + nx * b, z0 + ((z1 - z0) * t) / l + nz * b, 6));
  }
  return floor;
}

/**
 * Ukjent's circle and start: a circle of 2.5–3 km around a spot on the water anywhere in START_BOX
 * (at least 4 km in from its edges), and a start 2.5–3.5 km outside it on the side whose straight way
 * in is lowest, 200 m above that way and below the clouds; then the spot in it. Another circle is
 * drawn while none of its spots passes.
 */
export function pickRandomSearch(wind: { from: number; speed: number }, rand: () => number = Math.random): SearchPlan {
  const B = START_BOX;
  const base = SEARCHES.find((s) => s.random)!;
  for (let i = 0; i < 200; i++) {
    const x = B[0] + 4000 + rand() * (B[2] - B[0] - 8000);
    const z = B[1] + 4000 + rand() * (B[3] - B[1] - 8000);
    if (h(x, z) > -5) continue;
    const area = { x: Math.round(x), z: Math.round(z), r: Math.round(2500 + rand() * 500) };
    const lost = (['boat', 'kayak', 'tent'] as const)[Math.floor(rand() * 3)];
    const spot = pickSpot(area, lost, wind, rand, 60);
    if (!spot) continue;
    const out = area.r + 2500 + rand() * 1000;
    let start: SearchStart | null = null;
    let lowest = Infinity;
    for (let k = 0; k < 12; k++) {
      const a = ((k + rand()) / 12) * Math.PI * 2;
      const sx = area.x + Math.cos(a) * out;
      const sz = area.z + Math.sin(a) * out;
      const floor = floorAlong(sx, sz, area.x, area.z, 300);
      if (floor < lowest) {
        lowest = floor;
        start = { x: Math.round(sx), y: Math.round(floor + 200), z: Math.round(sz), heading: Math.round(((Math.atan2(area.x - sx, -(area.z - sz)) * 180) / Math.PI + 360) % 360) };
      }
    }
    if (!start || start.y > MAX_AIR_Y) continue;
    return { def: { ...base, lost, area, start, wind }, area, start, spot };
  }
  // (never in practice: the main fjord off Vika)
  const area = { x: 3000, z: 2500, r: 2500 };
  const start = { x: -2500, y: 300, z: 2500, heading: 90 };
  return { def: { ...base, lost: 'boat', area, start, wind }, area, start, spot: pickSpot(area, 'boat', wind, rand)! };
}

/** A repeatable random sequence (mulberry32): `&seed=` pins a search's spot (tests, screenshots). */
export function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A run of search `id`: its circle and start (Ukjent: drawn now), and the spot drawn in it, away from
 * `avoid` (the last spot in it) where the circle allows.
 */
export function planSearch(id: SearchId, menuWind: { from: number; speed: number }, rand: () => number = Math.random, avoid?: { x: number; z: number }): SearchPlan {
  const def = searchDef(id);
  if (def.random) return pickRandomSearch(menuWind, rand);
  const spot = (avoid && pickSpot(def.area, def.lost, def.wind, rand, 400, avoid)) || pickSpot(def.area, def.lost, def.wind, rand);
  if (!spot) throw new Error(`no spot in ${def.name}`);
  return { def, area: def.area, start: def.start, spot };
}
