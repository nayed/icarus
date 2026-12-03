// Engine out: the engine quits a few seconds into a flight at a random spot in the air, and the
// aircraft glides down to an airstrip (gear down) or calm water (gear up). Every start has at least
// one of them within reach (pickGlideStart): a target with a clear final, and the start placed 3–7 km
// back from where that final begins, high enough to glide there at a cautious glide ratio in the
// wind, with the ground well below the straight glide in. Checked on the CPU terrain.
import { terrainHeight } from '../world/terrain.ts';
import { STRIPS, START_BOX, headingDir, landingHeadings } from '../world/params.ts';
import { approachStart, landingAim } from '../sim/scenarios.ts';
import { MAX_AIR_Y } from '../world/airStart.ts';
import { OFF_WIND, PATTERN, clearLanding } from './search.ts';
import { fetchFactor, seaState } from '../world/water.ts';

/** Best glide: 70 kt through the air (m/s); the glide ratio there, in still air, is about 10.5. */
export const BEST_GLIDE = 36;
export const GLIDE_RATIO = 10.5;
/** The starts are placed for this much of the glide ratio (the rest is the pilot's margin). */
const PLAN = 0.75;
/**
 * Water to put down on without power is calmer than a take-off needs (MAX_SEA, 0.65): from about 0.35,
 * out on the open coast, a glide landing skips off the swell. In a strong wind, where nothing is that
 * calm, the most sheltered water there is (the heads of the inner fjords) still counts: up to 0.42 at
 * the menu's strongest, 15 m/s, where the autopilot still lands on it (tests/glide.test.ts).
 */
function glideSea(windSpeed: number): number {
  return Math.max(0.3, seaState(windSpeed) * 0.26);
}
/** The engine quits this long after the start (s). */
export const FAIL_AFTER = 4;

/** Where to put down: an aim point on a strip or on the water, the way in, and where the final begins. */
export interface GlideTarget {
  kind: 'strip' | 'water';
  /** index into STRIPS for a strip */
  strip: number;
  /** the aim point and its height (m) */
  x: number;
  y: number;
  z: number;
  /** landing heading (deg) */
  heading: number;
  /** where the final begins: on the way in, `FINAL` before the aim point, `FINAL_HEIGHT` above it */
  key: { x: number; y: number; z: number };
  /** how far further out than the key point the final's line is clear (checked for its approach, m) */
  room: number;
}

export interface GlideStart {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** the landing it was placed for (one of possibly several in reach) */
  target: GlideTarget;
  /** the wind it was placed for (deg, m/s): the landing's way and the glide's reach are for it */
  wind: { from: number; speed: number };
}

/** the final: 2 km, begun 240 m above the aim point (about 7°: steeper than the glide, so there is height to spare) */
export const FINAL = 2000;
const FINAL_HEIGHT = 240;

function target(kind: GlideTarget['kind'], strip: number, x: number, y: number, z: number, heading: number, clear: number): GlideTarget {
  const [dx, dz] = headingDir(heading);
  return { kind, strip, x, y, z, heading, key: { x: x - dx * FINAL, y: y + FINAL_HEIGHT, z: z - dz * FINAL }, room: Math.max(0, clear - FINAL - 300) };
}

/** Strip i's aim point, landed on along `heading`: its own (as the landing mode does), or another of its landingHeadings. */
export function stripTarget(i: number, heading = STRIPS[i].heading): GlideTarget {
  const s = STRIPS[i];
  const [dx, dz] = headingDir(heading);
  const back = s.halfLength - landingAim(s);
  // (its final is clear as far out as the landing mode would start it that way: approachStart)
  return target('strip', i, s.center[0] - dx * back, s.elevation, s.center[1] - dz * back, heading, approachStart(i, heading).dist + landingAim(s));
}

/**
 * The way to land on strip s in a wind from `windFrom` at `windSpeed`: of its landingHeadings, one
 * with no more than 2 kt of tailwind and 12 kt of crosswind (either, if both: Vika's way in from the
 * northeast comes over the hills by one narrow corridor, so always taking it in a light westerly would
 * start every other flight there), or -1; with `any`, the most into the wind whatever it is.
 */
function landingWay(s: (typeof STRIPS)[number], windFrom: number, windSpeed: number, rand: () => number, any: boolean): number {
  const hs = landingHeadings(s);
  const off = (h: number) => ((windFrom - h) * Math.PI) / 180;
  if (any) return hs.reduce((a, b) => (Math.cos(off(b)) > Math.cos(off(a)) ? b : a));
  const open = hs.filter((h) => Math.cos(off(h)) * windSpeed >= -1 && Math.abs(Math.sin(off(h))) * windSpeed <= 6);
  return open.length === 0 ? -1 : open.length === 1 ? open[0] : open[Math.floor(rand() * open.length)];
}

/**
 * A landing on the water somewhere in START_BOX, into a wind from `windFrom` at `windSpeed`: a spot
 * deep enough and calm (glideSea) with a clear landing (search.ts's clearLanding, its touchdown aim
 * point), or null.
 */
function waterTarget(windFrom: number, windSpeed: number, rand: () => number): GlideTarget | null {
  const B = START_BOX;
  for (let i = 0; i < 60; i++) {
    const x = B[0] + rand() * (B[2] - B[0]);
    const z = B[1] + rand() * (B[3] - B[1]);
    if (terrainHeight(x, z, 8) > -5 || seaState(windSpeed) * fetchFactor(x) > glideSea(windSpeed)) continue;
    for (const off of OFF_WIND) {
      const heading = (((windFrom + off) % 360) + 360) % 360;
      if (!clearLanding(x, z, heading)) continue;
      const [dx, dz] = headingDir(heading);
      // (clearLanding checks the approach out to 3.5 km from the touchdown)
      return target('water', -1, x - dx * PATTERN.touchdown, 0, z - dz * PATTERN.touchdown, heading, 3500);
    }
  }
  return null;
}

/** The highest ground (or water) within 150 m of the straight line from a to b. */
function floorAlong(a: { x: number; z: number }, b: { x: number; z: number }): (t: number) => number {
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const nx = -(b.z - a.z) / l;
  const nz = (b.x - a.x) / l;
  return (t) => {
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    let f = 0;
    for (const s of [0, -150, 150]) f = Math.max(f, terrainHeight(x + nx * s, z + nz * s, 6));
    return f;
  };
}

/**
 * The strips a start fits under the clouds for, 3 km out in still air: not the mountain strip, whose
 * final begins too high.
 */
let glideStrips: number[] | null = null;
function strips(): number[] {
  glideStrips ??= STRIPS.map((_, i) => i).filter((i) => stripTarget(i).key.y + 3000 / (GLIDE_RATIO * PLAN * 1.05) + 60 <= MAX_AIR_Y);
  return glideStrips;
}

/**
 * A random engine-out start in a wind from `windFrom` at `windSpeed` (the air moving at `wind`, m/s):
 * a target, half the time a strip (one with no more than 2 kt of tailwind and 12 kt of crosswind on
 * its final, Vika and Vatne either way: landingWay), else calm water; should no start for the one
 * drawn turn up (a wind can leave no strip without a tailwind), the other, and should neither, any
 * strip. The start 3–7 km from where its final begins, on the side the final comes from
 * (within 70°), heading roughly that way (±40°), as high as a glide at PLAN of the glide ratio over the
 * ground in this wind needs plus 60 m, with the ground 60 m below the straight glide in and 150 m below
 * the start, and under the clouds. `avoid` (the last start) keeps the next one at least 5 km away.
 */
export function pickGlideStart(windFrom: number, windSpeed: number, wind: { x: number; z: number }, rand: () => number = Math.random, avoid?: { x: number; z: number }): GlideStart {
  const ks = strips();
  // (drawn once: retried until it fits, a strip turns up as often as the water, though fewer of their starts fit)
  const strip = rand() < 0.5;
  for (let i = 0; i < 900; i++) {
    let t: GlideTarget | null;
    // (300 tries for the kind drawn, 300 for the other, then any strip whatever the wind)
    const pass = Math.floor(i / 300);
    if (pass === 2 || (pass === 0) === strip) {
      const k = ks[Math.floor(rand() * ks.length)];
      const h = landingWay(STRIPS[k], windFrom, windSpeed, rand, pass === 2);
      t = h < 0 ? null : stripTarget(k, h);
    } else t = waterTarget(windFrom, windSpeed, rand);
    if (!t) continue;
    const back = ((t.heading + 180 + (rand() * 2 - 1) * 70) * Math.PI) / 180;
    const d = 3000 + rand() * 4000;
    const x = t.key.x + Math.sin(back) * d;
    const z = t.key.z - Math.cos(back) * d;
    if (avoid && Math.hypot(x - avoid.x, z - avoid.z) < 5000) continue;
    // the glide over the ground: slower into the wind, further with it
    const ux = (t.key.x - x) / d;
    const uz = (t.key.z - z) / d;
    const gs = BEST_GLIDE * 1.05 + (wind.x * ux + wind.z * uz) * 1.1;
    if (gs < 15) continue;
    const y = t.key.y + d / ((GLIDE_RATIO * PLAN * gs) / BEST_GLIDE) + 60;
    if (y > MAX_AIR_Y) continue;
    const floor = floorAlong({ x, z }, t.key);
    let clear = y - Math.max(0, terrainHeight(x, z, 6)) > 150;
    for (let k = 0; k <= 40 && clear; k++) if (floor(k / 40) > y + (t.key.y - y) * (k / 40) - 60) clear = false;
    if (!clear) continue;
    const toKey = (Math.atan2(t.key.x - x, -(t.key.z - z)) * 180) / Math.PI;
    const heading = (((toKey + (rand() * 2 - 1) * 40) % 360) + 360) % 360;
    return { x: Math.round(x), y: Math.round(y), z: Math.round(z), heading: Math.round(heading), target: t, wind: { from: windFrom, speed: windSpeed } };
  }
  // (never in practice: high over the sea off Vika, the coastal strip ahead)
  const t = stripTarget(0);
  return { x: Math.round(t.key.x - 3000), y: 900, z: Math.round(t.key.z + 3000), heading: 45, target: t, wind: { from: windFrom, speed: windSpeed } };
}
