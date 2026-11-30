import { describe, expect, it } from 'vitest';
import { BEST_GLIDE, FINAL, pickGlideStart } from '../src/game/glide.ts';
import { clearLanding, seededRandom } from '../src/game/search.ts';
import { gradeGlide, type GlideInput } from '../src/game/grading.ts';
import { approachStart, glideRun, landingAim, makeRig } from '../src/sim/scenarios.ts';
import { terrainHeight } from '../src/world/terrain.ts';
import { STRIPS, headingDir, landingHeadings } from '../src/world/params.ts';
import { MAX_AIR_Y } from '../src/world/airStart.ts';
import { fetchFactor, seaState } from '../src/world/water.ts';
import type { FlightModel } from '../src/sim/aircraft.ts';

const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const baseWind = (from: number, speed: number) => {
  const env = makeRig('assisted').env;
  env.setWind(from, speed);
  return env.baseWind;
};

describe.each([
  [40, 4],
  [220, 10],
  [300, 2],
  [130, 7],
  // (the menu's strongest)
  [200, 15],
])('engine-out starts in a wind from %i° at %i m/s', (from, speed) => {
  const wind = baseWind(from, speed);
  const starts = Array.from({ length: 20 }, (_, i) => pickGlideStart(from, speed, wind, seededRandom(50 + i)));

  it('have a strip or calm water within a cautious glide, the ground well below the way there', () => {
    for (const [i, s] of starts.entries()) {
      const t = s.target;
      const at = `seed ${50 + i}: ${JSON.stringify(s)}`;
      expect(s.y, at).toBeLessThanOrEqual(MAX_AIR_Y);
      expect(s.y - Math.max(0, terrainHeight(s.x, s.z, 7)), at).toBeGreaterThan(150);
      const d = Math.hypot(t.key.x - s.x, t.key.z - s.z);
      expect(d, at).toBeGreaterThan(2900);
      expect(d, at).toBeLessThan(7100);
      // heading roughly for it, and above a glide of 7:1 to where its final begins (the aircraft manages 10.5)
      expect(angle(s.heading, (Math.atan2(t.key.x - s.x, -(t.key.z - s.z)) * 180) / Math.PI), at).toBeLessThanOrEqual(41);
      expect(s.y - t.key.y, at).toBeGreaterThan(d / 9);
      for (let k = 0; k <= 50; k++) {
        const x = s.x + ((t.key.x - s.x) * k) / 50;
        const z = s.z + ((t.key.z - s.z) * k) / 50;
        expect(s.y + ((t.key.y - s.y) * k) / 50 - Math.max(0, terrainHeight(x, z, 7)), `${at}, ${k * 2} % of the way`).toBeGreaterThan(45);
      }
      if (t.kind === 'water') {
        // landed on into the wind, on water calm enough, along a clear lane
        expect(angle(t.heading, from), at).toBeLessThanOrEqual(70);
        // (checked where the landing's line passes, 650 m on from its aim point)
        const [dx, dz] = headingDir(t.heading);
        expect(seaState(speed) * fetchFactor(t.x + dx * 650), at).toBeLessThanOrEqual(Math.max(0.3, seaState(speed) * 0.26));
        expect(clearLanding(t.x + dx * 650, t.z + dz * 650, t.heading), at).toBe(true);
      } else {
        expect(landingHeadings(STRIPS[t.strip]), at).toContain(t.heading);
      }
    }
  });

  it('come out different each time', () => {
    expect(new Set(starts.map((s) => `${Math.round(s.x / 1000)},${Math.round(s.z / 1000)}`)).size).toBeGreaterThan(14);
  });
});

describe('engine-out targets', () => {
  it('keep to strips without a tailwind or a strong crosswind, while there are any', () => {
    const wind = baseWind(40, 4);
    for (let i = 0; i < 40; i++) {
      const t = pickGlideStart(40, 4, wind, seededRandom(200 + i)).target;
      if (t.kind !== 'strip') continue;
      const off = ((40 - t.heading) * Math.PI) / 180;
      expect(Math.cos(off) * 4).toBeGreaterThanOrEqual(-1);
      expect(Math.abs(Math.sin(off)) * 4).toBeLessThanOrEqual(6);
    }
  });
  it('land on Vika and Vatne either way the wind allows; every way listed has a clear final from where a glide\'s begins', () => {
    for (const [from, speed, ways] of [[40, 4, [45]], [220, 10, [225]], [300, 2, [45, 225]]] as [number, number, number[]][]) {
      const wind = baseWind(from, speed);
      const vika = Array.from({ length: 60 }, (_, i) => pickGlideStart(from, speed, wind, seededRandom(600 + i)).target).filter((t) => t.kind === 'strip' && t.strip === 0);
      expect(vika.length, `${from}/${speed}`).toBeGreaterThan(5);
      expect([...new Set(vika.map((t) => t.heading))].sort((a, b) => a - b), `${from}/${speed}`).toEqual(ways);
    }
    // and Vatne the other way in a westerly
    const vatne = Array.from({ length: 60 }, (_, i) => pickGlideStart(310, 7, baseWind(310, 7), seededRandom(600 + i)).target).filter((t) => t.kind === 'strip' && STRIPS[t.strip].id === 'south');
    expect(vatne.length).toBeGreaterThan(5);
    for (const t of vatne) expect(t.heading).toBe(311);
    STRIPS.forEach((s, i) => {
      for (const h of landingHeadings(s)) expect(approachStart(i, h).dist + landingAim(s), `${s.id} ${h}`).toBeGreaterThanOrEqual(FINAL);
    });
  });
  it.each([
    [40, 4],
    [130, 7],
    [0, 0],
    // (from the southwest: Vika the other way)
    [220, 10],
  ])('are a strip about half the time in a wind from %i° at %i m/s, never the mountain strip (its final begins too high)', (from, speed) => {
    const wind = baseWind(from, speed);
    const targets = Array.from({ length: 60 }, (_, i) => pickGlideStart(from, speed, wind, seededRandom(400 + i)).target);
    const strips = targets.filter((t) => t.kind === 'strip');
    expect(strips.length).toBeGreaterThan(20);
    expect(strips.length).toBeLessThan(40);
    expect(strips.some((t) => STRIPS[t.strip].id === 'mountain')).toBe(false);
  });
});

describe('engine-out landings by the autopilot', () => {
  // each model onto a strip and onto the water, in four winds up to the menu's strongest (the autopilot
  // lands on the water about nine times in ten: these are starts it manages)
  it.each([
    ['arcade', 40, 4, 7],
    ['arcade', 40, 4, 11],
    ['assisted', 40, 4, 12],
    ['assisted', 300, 2, 3],
    ['simulation', 40, 4, 7],
    ['simulation', 220, 10, 3],
    // (Vika the other way, in from the northeast, and Vatne in from the southeast)
    ['assisted', 220, 10, 7],
    ['simulation', 310, 7, 12],
    ['assisted', 200, 15, 12],
  ] as [FlightModel, number, number, number][])('%s, wind from %i° at %i m/s, start %i', (model, from, speed, seed) => {
    const s = pickGlideStart(from, speed, baseWind(from, speed), seededRandom(seed));
    const r = glideRun(model, s, s.target, { from, speed }, BEST_GLIDE);
    const at = JSON.stringify({ start: s, r });
    expect(r.crashed, at).toBe(false);
    expect(r.stopped, at).toBe(true);
    expect(r.touchdown, at).not.toBeNull();
    if (s.target.kind === 'strip') {
      // (touched down on it, not short of it and rolled on: the mode grades where the wheels met the ground)
      expect(r.touchdown!.onRunway, at).toBe(true);
      expect(r.onRunway, at).toBe(true);
      expect(r.touchdown!.gearDown, at).toBe(true);
    } else {
      expect(r.afloat, at).toBe(true);
      expect(r.touchdown!.gearDown, at).toBe(false);
    }
    expect(r.touchdown!.sinkRate * 196.85, at).toBeLessThan(650);
    expect(r.minAgl, at).toBeGreaterThan(50);
  });
});

describe('engine-out grade', () => {
  const good: GlideInput = { where: 'the Vika coastal strip', touchedDown: true, sinkRate: 1.2, bank: 0.8, bounces: 0, stopped: true, fault: '', crashed: false, crashReason: '', seconds: 190, distance: 6400 };
  it('rewards getting down softly and coming to rest', () => {
    const r = gradeGlide(good);
    expect(['S', 'A']).toContain(r.grade);
    expect(r.success).toBe(true);
    expect(r.subtitle).toBe('Down on the Vika coastal strip');
    expect(r.metrics[0].value).toBe('6.4 km in 3:10');
    expect(gradeGlide({ ...good, seconds: 239.6 }).metrics[0].value).toBe('6.4 km in 4:00');
  });
  it('costs a hard touchdown, a bounce, or not coming to rest', () => {
    const base = gradeGlide(good).score;
    expect(gradeGlide({ ...good, sinkRate: 3.4 }).score).toBeLessThan(base - 20);
    expect(gradeGlide({ ...good, bounces: 1 }).score).toBeLessThan(base);
    expect(gradeGlide({ ...good, stopped: false }).score).toBeLessThan(base);
  });
  it('fails a crash, or a touchdown on the wrong surface or with the gear the wrong way', () => {
    expect(gradeGlide({ ...good, crashed: true, crashReason: 'capsized' }).grade).toBe('F');
    const off = gradeGlide({ ...good, fault: 'Off-field landing: not a strip' });
    expect([off.grade, off.success, off.subtitle, off.headline]).toEqual(['F', false, 'Off-field landing: not a strip', 'DNF']);
  });
  it('shows no touchdown figures without a touchdown, and nothing for coming to rest after a fault', () => {
    const never = gradeGlide({ ...good, touchedDown: false, sinkRate: 0, bank: 0, stopped: false, fault: 'Never landed' });
    expect(never.metrics.slice(1, 3).map((m) => m.value)).toEqual(['—', '—']);
    const gear = gradeGlide({ ...good, where: 'the water', fault: 'Gear down on the water' });
    expect([gear.grade, gear.metrics[3].value, gear.metrics[3].score]).toEqual(['F', 'afloat', 0]);
  });
});
