import { describe, expect, it } from 'vitest';
import { canopyOpen, dropParcel, predictLanding, stepParcel, PARCEL } from '../src/sim/parcel.ts';
import { makeRig, SIM_DT } from '../src/sim/scenarios.ts';
import { terrainHeight } from '../src/world/terrain.ts';
import { headingDir } from '../src/world/params.ts';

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
