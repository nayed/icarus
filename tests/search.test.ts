import { describe, expect, it } from 'vitest';
import { FOUND, PATTERN, PICKUP, SEARCHES, clearLanding, pickRandomSearch, pickSpot, planSearch, searchPar, seededRandom } from '../src/game/search.ts';
import { gradeSearch, type SearchInput } from '../src/game/grading.ts';
import { searchRun } from '../src/sim/scenarios.ts';
import { terrainHeight } from '../src/world/terrain.ts';
import { START_BOX, headingDir } from '../src/world/params.ts';
import { MAX_AIR_Y } from '../src/world/airStart.ts';
import type { FlightModel } from '../src/sim/aircraft.ts';

const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const fixed = SEARCHES.filter((s) => !s.random);

describe.each(fixed.map((s) => [s.name, s] as const))('search %s', (_, def) => {
  const spots = Array.from({ length: 60 }, (_, i) => pickSpot(def.area, def.lost, def.wind, seededRandom(100 + i)));

  it('always finds a spot in its circle, with a landing beside it into the wind', () => {
    for (const [i, s] of spots.entries()) {
      expect(s, `seed ${100 + i}`).not.toBeNull();
      if (!s) continue;
      const at = `seed ${100 + i}: ${JSON.stringify(s)}`;
      expect(s.lost, at).toBe(def.lost);
      expect(Math.hypot(s.x - def.area.x, s.z - def.area.z), at).toBeLessThan(def.area.r);
      // a boat or a kayak floats where it is picked up, in water deep enough; a tent stands on dry ground by the shore
      if (def.lost === 'tent') {
        expect(terrainHeight(s.x, s.z, 8), at).toBeGreaterThan(0.5);
        expect(Math.hypot(s.x - s.pickup.x, s.z - s.pickup.z), at).toBeLessThan(200);
      } else {
        expect(terrainHeight(s.x, s.z, 8), at).toBeLessThan(-2.5);
        expect([s.pickup.x, s.pickup.z], at).toEqual([s.x, s.z]);
      }
      expect(terrainHeight(s.pickup.x, s.pickup.z, 8), at).toBeLessThan(-2);
      // the landing: within 70° of straight into the wind, its line 100–170 m from the pickup
      expect(angle(s.landing.heading, def.wind.from), at).toBeLessThanOrEqual(70);
      expect(clearLanding(s.landing.x, s.landing.z, s.landing.heading), at).toBe(true);
      const [dx, dz] = headingDir(s.landing.heading);
      const across = Math.abs((s.pickup.x - s.landing.x) * -dz + (s.pickup.z - s.landing.z) * dx);
      expect(across, at).toBeGreaterThan(90);
      expect(across, at).toBeLessThan(180);
    }
  });

  it('spreads its spots over the circle (no two searches alike)', () => {
    const cells = new Set(spots.map((s) => `${Math.round(s!.x / 700)},${Math.round(s!.z / 700)}`));
    expect(cells.size).toBeGreaterThanOrEqual(8);
  });

  it('starts in the air, heading for the circle, well above the ground ahead and below the clouds', () => {
    const { start, area } = def;
    expect(start.y).toBeLessThan(MAX_AIR_Y);
    const toArea = ((Math.atan2(area.x - start.x, -(area.z - start.z)) * 180) / Math.PI + 360) % 360;
    expect(angle(start.heading, toArea)).toBeLessThan(45);
    // outside the circle, a minute or more from it
    expect(Math.hypot(area.x - start.x, area.z - start.z) - area.r).toBeGreaterThan(2500);
    const [dx, dz] = headingDir(start.heading);
    for (let a = 0; a <= 2500; a += 50) expect(start.y - Math.max(0, terrainHeight(start.x + dx * a, start.z + dz * a, 7)), `${a} m ahead`).toBeGreaterThan(120);
  });

  it('has a par of a few minutes', () => {
    const par = searchPar(def.area, def.start);
    expect(par).toBeGreaterThan(300);
    expect(par).toBeLessThan(600);
  });

  // each model on its own spot, as the search counts a pickup
  it.each([
    ['arcade', 1],
    ['assisted', 2],
    ['simulation', 3],
  ] as [FlightModel, number][])('is flown to the pickup by the autopilot with the %s model (spot %i)', (model, seed) => {
    const spot = pickSpot(def.area, def.lost, def.wind, seededRandom(seed))!;
    const lostY = def.lost === 'tent' ? Math.max(0, terrainHeight(spot.x, spot.z)) : 0;
    const r = searchRun(model, def.start, spot, def.wind, { pattern: PATTERN, found: FOUND, pickup: PICKUP, lostY });
    const at = JSON.stringify({ spot, r });
    expect(r.crashed, at).toBe(false);
    expect(r.pickedUp, at).toBeGreaterThan(0);
    expect(r.found, at).toBeGreaterThan(0);
    expect(r.touchdownFpm, at).toBeLessThan(600);
    expect(r.minAgl, at).toBeGreaterThan(60);
  });
});

describe('Ukjent, the random search', () => {
  it.each([
    [{ from: 40, speed: 4 }],
    [{ from: 220, speed: 10 }],
  ])('draws a circle on the water, a start outside it and a spot in it, in a wind %o', (wind) => {
    const B = START_BOX;
    for (let i = 0; i < 12; i++) {
      const p = pickRandomSearch(wind, seededRandom(300 + i));
      const at = JSON.stringify(p);
      expect(p.def.random, at).toBe(true);
      expect(p.def.wind, at).toEqual(wind);
      expect(p.area.x > B[0] && p.area.x < B[2] && p.area.z > B[1] && p.area.z < B[3], at).toBe(true);
      expect(Math.hypot(p.spot.x - p.area.x, p.spot.z - p.area.z), at).toBeLessThan(p.area.r);
      expect(angle(p.spot.landing.heading, wind.from), at).toBeLessThanOrEqual(70);
      expect(Math.hypot(p.start.x - p.area.x, p.start.z - p.area.z), at).toBeGreaterThan(p.area.r + 2000);
      expect(p.start.y, at).toBeLessThanOrEqual(MAX_AIR_Y);
      expect(p.start.y - Math.max(0, terrainHeight(p.start.x, p.start.z, 7)), at).toBeGreaterThan(150);
    }
  });

  it('plans a fixed search in its own wind, and Ukjent in the menu\'s', () => {
    expect(planSearch('kayak', { from: 300, speed: 12 }, seededRandom(1)).def.wind).toEqual(SEARCHES.find((s) => s.id === 'kayak')!.wind);
    expect(planSearch('random', { from: 300, speed: 6 }, seededRandom(1)).def.wind).toEqual({ from: 300, speed: 6 });
    // the same seed, the same spot
    expect(planSearch('boat', { from: 0, speed: 0 }, seededRandom(7)).spot).toEqual(planSearch('boat', { from: 0, speed: 0 }, seededRandom(7)).spot);
  });
  it.each(SEARCHES.filter((d) => !d.random).map((d) => d.id))('draws %s somewhere else than last time, a quarter of the circle away', (id) => {
    const rand = seededRandom(31);
    let last = planSearch(id, { from: 0, speed: 0 }, rand);
    for (let i = 0; i < 20; i++) {
      const next = planSearch(id, { from: 0, speed: 0 }, rand, last.spot);
      expect(Math.hypot(next.spot.x - last.spot.x, next.spot.z - last.spot.z), `${id} run ${i}`).toBeGreaterThanOrEqual(next.area.r * 0.25);
      last = next;
    }
  });
});

describe('search grade', () => {
  const good: SearchInput = { search: 'Sjarken', time: 400, foundAt: 250, pickedUp: true, par: 436, sinkRate: 1.2, bank: 0.5, bounces: 0, crashed: false, crashReason: '' };
  it('rewards a quick find and a soft touchdown', () => {
    const r = gradeSearch(good);
    expect(['S', 'A']).toContain(r.grade);
    expect(r.success).toBe(true);
    expect(r.headline).toBe('6:40.00');
    expect(r.metrics.find((m) => m.label === 'Found after')?.value).toBe('4:10.00');
  });
  it('costs time gently (where they are is luck), and a hard touchdown or a bounce more', () => {
    const base = gradeSearch(good).score;
    expect(gradeSearch({ ...good, time: 520 }).score).toBeLessThan(base);
    expect(gradeSearch({ ...good, time: 520 }).score).toBeGreaterThan(base - 15);
    expect(gradeSearch({ ...good, sinkRate: 3.2 }).score).toBeLessThan(base - 15);
    expect(gradeSearch({ ...good, bounces: 2 }).score).toBeLessThan(base);
    expect(gradeSearch({ ...good, bounces: 2 }).subtitle).toBe('Picked up, after 2 bounces');
  });
  it('fails a search that ends without the pickup, or in a crash', () => {
    const lost = gradeSearch({ ...good, pickedUp: false, foundAt: -1, time: 1308 });
    expect([lost.grade, lost.success, lost.subtitle, lost.headline]).toEqual(['F', false, 'Not found', 'DNF']);
    expect(gradeSearch({ ...good, pickedUp: false }).subtitle).toBe('Found, but not picked up');
    const crash = gradeSearch({ ...good, pickedUp: false, crashed: true, crashReason: 'capsized' });
    expect([crash.grade, crash.subtitle]).toEqual(['F', 'capsized']);
  });
});
