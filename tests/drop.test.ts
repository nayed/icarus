import { describe, expect, it } from 'vitest';
import { canopyOpen, dropParcel, predictLanding, stepParcel, PARCEL } from '../src/sim/parcel.ts';
import { makeRig, SIM_DT } from '../src/sim/scenarios.ts';
import { terrainHeight } from '../src/world/terrain.ts';
import { STRIPS, headingDir } from '../src/world/params.ts';
import { CABIN_OFF, PASS, passIn, pickDropRun } from '../src/game/drop.ts';
import { seededRandom } from '../src/game/search.ts';
import { forestAt } from '../src/world/forest.ts';
import { MAX_AIR_Y } from '../src/world/airStart.ts';

// open sea west of the coast, 120 m up
const AT = { x: -14000, y: 120, z: 0 };
const fall = (from: number, speed: number, heading: number, gust = 0) => {
  const env = makeRig('assisted').env;
  env.gustiness = gust;
  env.setWind(from, speed);
  env.follow(AT.x, AT.z);
  const [dx, dz] = headingDir(heading);
  const vel = { x: dx * 40, y: 0, z: dz * 40 };
  const p = dropParcel(AT, vel);
  let sink = 0;
  for (let i = 0; i < 120 * 90 && !p.landed; i++) {
    stepParcel(p, SIM_DT, env, i * SIM_DT);
    if (p.t > 6) sink = Math.max(sink, -p.vy);
  }
  const pred = predictLanding(AT, vel, { meanWind: (x, y, z, o) => env.meanWind(x, y, z, o), ground: (x, z) => terrainHeight(x, z, 6) });
  return { p, sink, pred, dx, dz };
};

describe('supply parcel', () => {
  it('falls free, then sinks at about 6 m/s under its canopy, thrown on some 50 m in still air', () => {
    const { p, sink, dx } = fall(0, 0, 90);
    expect(p.landed && p.onWater).toBe(true);
    expect(sink).toBeGreaterThan(5.5);
    expect(sink).toBeLessThan(6.5);
    expect(p.t).toBeGreaterThan(17);
    expect(p.t).toBeLessThan(23);
    expect((p.x - AT.x) * dx).toBeGreaterThan(35);
    expect((p.x - AT.x) * dx).toBeLessThan(70);
  });

  it('opens the canopy on the static line', () => {
    const p = dropParcel(AT, { x: 40, y: 0, z: 0 });
    expect(canopyOpen(p)).toBe(0);
    p.t = PARCEL.staticLine + PARCEL.opening / 2;
    expect(canopyOpen(p)).toBeCloseTo(0.5, 5);
    p.t = PARCEL.staticLine + PARCEL.opening;
    expect(canopyOpen(p)).toBe(1);
  });

  it('drifts with the wind: further downwind, shorter into it, sideways across it', () => {
    const still = fall(0, 0, 90).p;
    const tail = fall(270, 4, 90).p;
    const head = fall(90, 4, 90).p;
    const cross = fall(0, 6, 90).p;
    expect(tail.x - still.x).toBeGreaterThan(40);
    expect(still.x - head.x).toBeGreaterThan(40);
    // (a wind from the north blows it south: +z)
    expect(cross.z - AT.z).toBeGreaterThan(60);
  });

  it('is predicted, in the mean wind, to within a few metres (gusts move it a little more)', () => {
    for (const [from, speed] of [[0, 0], [270, 4], [0, 6], [200, 15]]) {
      const { p, pred } = fall(from, speed, 90);
      expect(Math.hypot(pred.x - p.x, pred.z - p.z), `${from}/${speed}`).toBeLessThan(6);
      expect(pred.onWater).toBe(true);
    }
    const g = fall(270, 6, 90, 0.6);
    expect(Math.hypot(g.pred.x - g.p.x, g.pred.z - g.p.z)).toBeLessThan(40);
  });
});

describe('supply runs', () => {
  const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  const h8 = (x: number, z: number) => terrainHeight(x, z, 8);
  describe.each([0, 40, 130, 220, 300])('in a wind from %i°', (from) => {
    const runs = Array.from({ length: 10 }, (_, i) => pickDropRun(from, seededRandom(70 + i)));
    it('have three cabins on dry, flat open ground, away from the strips and under the clouds', () => {
      for (const [i, r] of runs.entries()) {
        for (const s of r.sites) {
          const at = `seed ${70 + i}: ${JSON.stringify(s)}`;
          expect(s.y, at).toBeGreaterThan(5);
          expect(s.y + PASS.height, at).toBeLessThan(MAX_AIR_Y);
          for (const k of [0, 1, 2, 3, 4, 5]) expect(Math.abs(h8(s.x + Math.cos(k) * 20, s.z + Math.sin(k) * 20) - s.y), at).toBeLessThan(3);
          expect(forestAt(s.x, s.z, s.y, 0).forest, at).toBeLessThan(0.03);
          for (const st of STRIPS) expect(Math.hypot(s.x - st.center[0], s.z - st.center[1]), at).toBeGreaterThan(2400);
          expect(Math.hypot(s.cabin.x - s.x, s.cabin.z - s.z), at).toBeCloseTo(CABIN_OFF, 3);
        }
      }
    });
    it('pass each one into the wind (within 70°) on a line clear of the ground', () => {
      for (const [i, r] of runs.entries()) {
        for (const s of r.sites) {
          const at = `seed ${70 + i}: ${JSON.stringify(s)}`;
          expect(angle(s.heading, from), at).toBeLessThanOrEqual(70);
          const [dx, dz] = headingDir(s.heading);
          for (let a = -PASS.before; a <= PASS.after; a += 50) {
            expect(Math.max(0, terrainHeight(s.x + dx * a, s.z + dz * a, 7)), `${at} ${a} m`).toBeLessThan(s.y + PASS.height - 50);
          }
        }
      }
    });
    it('space them 3–7 km apart, and start in the air short of the first run-in, heading for it, clear of the ground', () => {
      for (const [i, r] of runs.entries()) {
        const at = `seed ${70 + i}: ${JSON.stringify(r)}`;
        const [a, b, c] = r.sites;
        for (const [p, q] of [[a, b], [b, c]]) {
          const d = Math.hypot(q.x - p.x, q.z - p.z);
          expect(d, at).toBeGreaterThan(2900);
          expect(d, at).toBeLessThan(7100);
        }
        expect(Math.hypot(c.x - a.x, c.z - a.z), at).toBeGreaterThan(2900);
        const pin = passIn(a);
        const d = Math.hypot(pin.x - r.start.x, pin.z - r.start.z);
        expect(d, at).toBeGreaterThan(3400);
        expect(d, at).toBeLessThan(5600);
        expect(angle(r.start.heading, (Math.atan2(pin.x - r.start.x, -(pin.z - r.start.z)) * 180) / Math.PI), at).toBeLessThan(1);
        expect(r.start.y, at).toBeLessThanOrEqual(MAX_AIR_Y);
        for (let k = 0; k <= 40; k++) {
          const x = r.start.x + ((pin.x - r.start.x) * k) / 40;
          const z = r.start.z + ((pin.z - r.start.z) * k) / 40;
          expect(r.start.y - Math.max(0, terrainHeight(x, z, 7)), `${at} ${k}`).toBeGreaterThan(120);
        }
      }
    });
    it('come out different each time', () => {
      expect(new Set(runs.map((r) => `${Math.round(r.sites[0].x / 1000)},${Math.round(r.sites[0].z / 1000)}`)).size).toBeGreaterThan(6);
    });
  });
  it('repeat with a seed, and keep a new run 5 km from the last', () => {
    expect(pickDropRun(40, seededRandom(3))).toEqual(pickDropRun(40, seededRandom(3)));
    const rand = seededRandom(9);
    let last = pickDropRun(40, rand);
    for (let i = 0; i < 8; i++) {
      const next = pickDropRun(40, rand, last.sites[0]);
      expect(Math.hypot(next.sites[0].x - last.sites[0].x, next.sites[0].z - last.sites[0].z)).toBeGreaterThan(5000);
      last = next;
    }
  });
});
