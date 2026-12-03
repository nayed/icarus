// Scripted flights shared by the unit tests, the headless tuning script and the in-browser
// test hooks. Each returns plain numbers so callers can assert on them.
import * as THREE from 'three';
import { Aircraft, type FlightModel, type PilotInput, type Touchdown } from './aircraft.ts';
import { WorldEnv } from './environment.ts';
import { Autopilot, idleInput } from './autopilot.ts';
import { STRIPS, headingDir, type StripDef } from '../world/params.ts';
import { drawnHeight } from '../world/clipmap.ts';
import { terrainHeight } from '../world/terrain.ts';
import { WATER_HOME } from '../world/waterStart.ts';
import { AIR_SPEED } from '../world/airStart.ts';
import { dropParcel, predictLanding, stepParcel, type Parcel, type ParcelWorld } from './parcel.ts';

export const SIM_DT = 1 / 120;
const clamp = THREE.MathUtils.clamp;

export interface Rig {
  ac: Aircraft;
  env: WorldEnv;
  inp: PilotInput;
  ap: Autopilot;
}

export function makeRig(model: FlightModel, env?: WorldEnv): Rig {
  const e = env ?? new WorldEnv({ M: 128, levels: 11, s0: 1 });
  if (!env) e.gustiness = 0;
  const ac = new Aircraft();
  ac.model = model;
  return { ac, env: e, inp: idleInput(), ap: new Autopilot() };
}

/** Steps the rig; `each` runs before every step. Stops early on crash if `stopOnCrash`. */
export function run(r: Rig, seconds: number, each?: () => void, stopOnCrash = true): void {
  const n = Math.round(seconds / SIM_DT);
  for (let i = 0; i < n; i++) {
    r.env.follow(r.ac.pos.x, r.ac.pos.z);
    each?.();
    r.ac.step(SIM_DT, r.inp, r.env);
    if (stopOnCrash && r.ac.crashed) return;
  }
}

/** `back` metres in from the end of strip i, facing `heading` (its own heading, or the reverse). */
export function runwayEnd(i: number, back: number, heading = STRIPS[i].heading): { x: number; z: number; heading: number } {
  const s = STRIPS[i];
  const d = headingDir(s.heading);
  // along the strip's heading: start at its near end; the other way: at its far end
  const e = Math.cos(((heading - s.heading) * Math.PI) / 180) >= 0 ? 1 : -1;
  return { x: s.center[0] - e * d[0] * (s.halfLength - back), z: s.center[1] - e * d[1] * (s.halfLength - back), heading };
}

/** The take-off heading at a strip: among its clear departures, the one most into the wind. */
export function takeoffHeading(s: StripDef, windFrom: number): number {
  let best = s.departures[0];
  let headwind = -2;
  for (const h of s.departures) {
    const c = Math.cos(((windFrom - h) * Math.PI) / 180);
    if (c > headwind + 1e-9) {
      headwind = c;
      best = h;
    }
  }
  return best;
}

/** The landing mode's glide path: 4° down to the strip's aim point, the wheels 2.4 m below the aircraft's centre. */
export const LANDING_GLIDE = { angle: 4, wheels: 2.4 };

/**
 * A strip's aim point, in metres past the threshold: a sixth of the way along it, at least 60 m. On
 * Vika's long runway that also clears the bank 200 m short of it by 10 m.
 */
export function landingAim(s: StripDef): number {
  return Math.max(60, Math.round(s.halfLength / 30) * 10);
}

/**
 * Where the landing mode starts for strip i, on final for its heading (or `heading`, another way an
 * engine-out glide may land on it: landingHeadings): on the glide path, 4.2 km before the threshold,
 * or nearer where the ground further out than 1 km comes within 30 m plus 1 % of the distance of the
 * path (75 m either side of it: Hjelle's final starts past a ridge 2.6 km out). `dist` is the
 * distance to the threshold.
 */
export function approachStart(i: number, heading = STRIPS[i].heading): { x: number; y: number; z: number; heading: number; dist: number } {
  const s = STRIPS[i];
  const [dx, dz] = headingDir(heading);
  const tan = Math.tan((LANDING_GLIDE.angle * Math.PI) / 180);
  const path = (a: number) => s.elevation + LANDING_GLIDE.wheels + (a + landingAim(s)) * tan;
  // `a` metres before the threshold, `b` metres to the right of the centreline
  const at = (a: number, b: number): [number, number] => [s.center[0] - dx * (s.halfLength + a) - dz * b, s.center[1] - dz * (s.halfLength + a) + dx * b];
  let dist = 4200;
  for (let a = 1000; a <= 4200; a += 50) {
    const blocked = [-75, -35, 0, 35, 75].some((b) => Math.max(terrainHeight(...at(a, b), 8), 0) > path(a) - 30 - 0.01 * a);
    if (blocked) {
      dist = a - 300;
      break;
    }
  }
  const [x, z] = at(dist, 0);
  return { x, y: path(dist), z, heading, dist };
}

export function placeOnRunway(r: Rig, i: number, back: number, heading = STRIPS[i].heading): void {
  const p = runwayEnd(i, back, heading);
  r.env.follow(p.x, p.z);
  r.ac.reset(p.x, drawnHeight(p.x, p.z, r.env.clip) + 2.47, p.z, p.heading, 0);
}

/** Full-power take-off from strip i along `heading`, holding 8° of pitch, for `seconds`. */
export function takeoff(model: FlightModel, i = 0, heading = STRIPS[i].heading, seconds = 45): { liftoffDistance: number; liftoffKt: number; climbFpm: number; agl: number; crashed: boolean } {
  const r = makeRig(model);
  placeOnRunway(r, i, 20, heading);
  r.inp.flapNotch = 1;
  run(r, 2);
  const x0 = r.ac.pos.clone();
  r.inp.throttle = 1;
  let lift = 0;
  let liftKt = 0;
  const tel = () => r.ac.telemetry(r.env);
  const hdg = heading;
  run(r, seconds, () => {
    const t = tel();
    r.inp.pitch = t.ias > 27 ? clamp((8 - t.pitch) * 0.1 - r.ac.omega.x * 0.5, -0.3, 0.6) : 0;
    r.inp.roll = clamp(-t.bank * 0.05 + r.ac.omega.z * 0.4, -1, 1);
    r.inp.yaw = clamp(((hdg - t.heading + 540) % 360 - 180) * 0.08 + r.ac.beta * 1.5, -1, 1);
    if (!lift && t.wheelsOnGround === 0 && t.agl > 0.5) {
      lift = r.ac.pos.distanceTo(x0);
      liftKt = t.ias * 1.944;
    }
  });
  return { liftoffDistance: lift, liftoffKt: liftKt, climbFpm: r.ac.vel.y * 196.85, agl: tel().agl, crashed: r.ac.crashed };
}

export function restOnRunway(model: FlightModel, seconds = 10): { driftMm: number; rotDeg: number; maxSpeed: number } {
  const r = makeRig(model);
  placeOnRunway(r, 0, 200);
  r.inp.brake = 1;
  run(r, 3);
  const p0 = r.ac.pos.clone();
  const q0 = r.ac.q.clone();
  let d = 0;
  let a = 0;
  let v = 0;
  run(r, seconds, () => {
    d = Math.max(d, r.ac.pos.distanceTo(p0));
    a = Math.max(a, (r.ac.q.angleTo(q0) * 180) / Math.PI);
    v = Math.max(v, r.ac.vel.length());
  });
  return { driftMm: d * 1000, rotDeg: a, maxSpeed: v };
}

export function stall(model: FlightModel): { warnedBeforeStall: boolean; stalled: boolean; maxAlpha: number; altitudeLost: number; recovered: boolean } {
  const r = makeRig(model);
  r.ac.reset(-2000, 1500, 2000, 90, 36);
  run(r, 15, () => r.ap.update(r.ac, { heading: 90, altitude: 1500, speed: 36 }, r.ac.telemetry(r.env).ias, SIM_DT, r.inp));
  let warned = -1;
  let stalledAt = -1;
  const y0 = r.ac.pos.y;
  let minY = y0;
  let maxA = 0;
  r.inp.throttle = 0;
  r.inp.pitch = 0;
  run(r, 30, () => {
    const t = r.ac.telemetry(r.env);
    r.inp.roll = clamp(-t.bank * 0.03 + r.ac.omega.z * 0.3, -1, 1);
    if (stalledAt < 0) r.inp.pitch = Math.min(1, r.inp.pitch + SIM_DT * 0.08);
    if (t.stallWarning && warned < 0) warned = r.ac.time;
    if (t.stalled && stalledAt < 0) stalledAt = r.ac.time;
    minY = Math.min(minY, r.ac.pos.y);
    maxA = Math.max(maxA, t.alpha);
    if (stalledAt > 0) {
      const ts = r.ac.time - stalledAt;
      r.inp.throttle = ts > 1.5 ? 1 : 0;
      r.inp.pitch = ts < 2 ? -0.6 : clamp((5 - t.pitch) * 0.05 - r.ac.omega.x * 0.6, -1, 1);
    }
  });
  return {
    warnedBeforeStall: warned > 0 && (stalledAt < 0 || warned < stalledAt),
    stalled: stalledAt > 0,
    maxAlpha: maxA,
    altitudeLost: y0 - minY,
    recovered: !r.ac.crashed && r.ac.vel.y > -2 && r.ac.telemetry(r.env).ias > 30,
  };
}

export interface ApproachResult {
  touchdown: Touchdown | null;
  pastThreshold: number;
  centreline: number;
  crashed: boolean;
  crashReason: string;
  stoppedOnRunway: boolean;
  finalSpeed: number;
}

export interface StripLike {
  center: readonly [number, number];
  heading: number;
  halfLength: number;
  elevation: number;
}

/** Flies a 3.5° approach, flare and rollout to a strip (or water lane). Used by tests and the live autoland. */
export class ApproachController {
  phase: 'approach' | 'flare' | 'rollout' = 'approach';
  touchdown: Touchdown | null = null;
  readonly thr: [number, number];
  readonly aim: [number, number];
  readonly d: readonly [number, number];
  private readonly ap = new Autopilot();
  private readonly gs = (3.5 * Math.PI) / 180;

  readonly strip: StripLike;
  readonly water: boolean;

  constructor(strip: StripLike, water = false, aimDist = 120) {
    this.strip = strip;
    this.water = water;
    this.d = headingDir(strip.heading);
    this.thr = [strip.center[0] - this.d[0] * strip.halfLength, strip.center[1] - this.d[1] * strip.halfLength];
    this.aim = [this.thr[0] + this.d[0] * aimDist, this.thr[1] + this.d[1] * aimDist];
  }

  /** Initial state `dist` metres before the aim point, on the glide path. */
  place(ac: Aircraft, dist: number): void {
    const s = this.strip;
    ac.reset(this.aim[0] - this.d[0] * dist, s.elevation + 2.5 + dist * Math.tan(this.gs), this.aim[1] - this.d[1] * dist, s.heading, 31);
  }

  onTouchdown(t: Touchdown): void {
    if (!this.touchdown) {
      this.touchdown = t;
      this.phase = 'rollout';
    }
  }

  update(ac: Aircraft, env: WorldEnv, inp: PilotInput, dt: number): void {
    const s = this.strip;
    const t = ac.telemetry(env);
    const rx = ac.pos.x - this.aim[0];
    const rz = ac.pos.z - this.aim[1];
    const d = this.d;
    const along = rx * d[0] + rz * d[1];
    const across = -rx * d[1] + rz * d[0];
    const hdg = s.heading - clamp(across * 0.6, -25, 25);
    if (this.phase === 'approach') {
      // on the approach, the heading that makes good that track over the ground (crabbed into a crosswind)
      const drift = ((((ac.heading - (Math.atan2(ac.vel.x, -ac.vel.z) * 180) / Math.PI) % 360) + 540) % 360) - 180;
      const hTgt = s.elevation + 2.5 + Math.max(-along, 0) * Math.tan(this.gs);
      this.ap.update(ac, { heading: hdg + drift, vs: -31 * Math.sin(this.gs) + clamp((hTgt - ac.pos.y) * 0.25, -3, 3), speed: 31, maxBank: 15 }, t.ias, dt, inp);
      if (t.agl < 9) this.phase = 'flare';
    } else if (this.phase === 'flare') {
      this.ap.update(ac, { heading: hdg, vs: -1, speed: 0, throttle: 0, maxBank: 8 }, t.ias, dt, inp);
      const pt = 7 - Math.max(t.agl, 0) * 0.35;
      inp.pitch = clamp((pt - t.pitch) * 0.12 - ac.omega.x * 0.8 + (-0.6 - t.vs) * 0.15, -1, 1);
      inp.throttle = 0;
    } else {
      const ts = ac.time - (this.touchdown?.time ?? ac.time);
      inp.throttle = 0;
      inp.roll = clamp(-t.bank * 0.05, -1, 1);
      inp.brake = this.water ? 0 : ts > 2 ? 1 : 0;
      inp.pitch = clamp(((ts < 3 ? 4 - ts * 1.5 : -1) - t.pitch) * 0.1 - ac.omega.x * 0.8, -1, 1);
      // keep straight: centreline + heading, with yaw-rate damping so the rollout never swerves
      inp.yaw = clamp(-across * 0.15 + (((s.heading - t.heading + 540) % 360) - 180) * 0.04 + ac.omega.y * 1.5, -1, 1);
    }
  }

  result(ac: Aircraft, env: WorldEnv): ApproachResult {
    const t0 = this.touchdown;
    const rel = t0 ? [t0.x - this.thr[0], t0.z - this.thr[1]] : [0, 0];
    return {
      touchdown: t0,
      pastThreshold: rel[0] * this.d[0] + rel[1] * this.d[1],
      centreline: -rel[0] * this.d[1] + rel[1] * this.d[0],
      crashed: ac.crashed,
      crashReason: ac.crashReason,
      stoppedOnRunway: env.onRunway(ac.pos.x, ac.pos.z) && ac.vel.length() < 0.5,
      finalSpeed: ac.vel.length(),
    };
  }
}

/** The landing mode's final for strip i (from approachStart), flown by the autoland as the debug hook flies it. */
export function landFromFinal(model: FlightModel, i: number): ApproachResult {
  const r = makeRig(model);
  const c = new ApproachController(STRIPS[i], false, landingAim(STRIPS[i]) + 10);
  placeInAir(r.ac, r.env, approachStart(i), 36);
  r.ac.configure(true, 2);
  Object.assign(r.inp, { throttle: 0.42, gearDown: true, flapNotch: 2 });
  r.ac.onTouchdown = (t) => c.onTouchdown(t);
  run(r, 200, () => c.update(r.ac, r.env, r.inp, SIM_DT));
  return c.result(r.ac, r.env);
}

/** Scripted approach and landing on a strip (or a virtual water lane). */
export function approach(model: FlightModel, strip: StripLike, dist = 2500, water = false, gearDownOnWater = false): ApproachResult {
  const r = makeRig(model);
  const c = new ApproachController(strip, water);
  c.place(r.ac, dist);
  r.inp.flapNotch = 2;
  r.inp.gearDown = !water || gearDownOnWater;
  r.ac.onTouchdown = (t) => c.onTouchdown(t);
  run(r, 130, () => c.update(r.ac, r.env, r.inp, SIM_DT));
  return c.result(r.ac, r.env);
}

export const WATER_LANE = { center: [3200, 2400] as const, heading: 95, halfLength: 600, elevation: -2.3 };

/**
 * Full-power take-off on the water with the gear up, from `start` along its heading, holding 9° of
 * pitch once flying, for `seconds`.
 */
export function waterTakeoff(model: FlightModel, start: { x: number; z: number; heading: number } = WATER_HOME, wind = { from: 40, speed: 4 }, seconds = 60): { distance: number; liftoffKt: number; agl: number; crashed: boolean; crashReason: string } {
  const r = makeRig(model);
  r.env.setWind(wind.from, wind.speed);
  r.env.follow(start.x, start.z);
  r.ac.reset(start.x, 2.0, start.z, start.heading, 0);
  r.inp.gearDown = false;
  r.inp.flapNotch = 1;
  run(r, 6);
  r.inp.throttle = 1;
  const x0 = r.ac.pos.clone();
  let dist = 0;
  let kt = 0;
  run(r, seconds, () => {
    const t = r.ac.telemetry(r.env);
    r.inp.pitch = clamp(((t.ias > 26 ? 9 : 4) - t.pitch) * 0.08 - r.ac.omega.x * 0.6, -1, 1);
    r.inp.roll = clamp(-t.bank * 0.04 + r.ac.omega.z * 0.3, -1, 1);
    r.inp.yaw = clamp((((start.heading - t.heading + 540) % 360) - 180) * 0.05 + r.ac.beta, -1, 1);
    if (!dist && r.ac.keelInWater === 0 && t.agl > 1) {
      dist = r.ac.pos.distanceTo(x0);
      kt = t.ias * 1.944;
    }
  });
  return { distance: dist, liftoffKt: kt, agl: r.ac.telemetry(r.env).agl, crashed: r.ac.crashed, crashReason: r.ac.crashReason };
}

/** Puts the aircraft in steady flight at `start`: `airspeed` m/s through the air, drifting with the wind there. */
export function placeInAir(ac: Aircraft, env: WorldEnv, start: { x: number; y: number; z: number; heading: number }, airspeed: number): void {
  env.follow(start.x, start.z);
  ac.reset(start.x, start.y, start.z, start.heading, airspeed);
  ac.vel.add(env.wind(start.x, start.y, start.z, 0, new THREE.Vector3()));
}

/**
 * From an airborne start (AIR_SPEED, 62 % power, gear down, flaps up, as the app places it), the
 * autopilot holds the start's heading and height for `seconds`.
 */
export function cruise(model: FlightModel, start: { x: number; y: number; z: number; heading: number }, wind = { from: 40, speed: 4 }, seconds = 60): { crashed: boolean; crashReason: string; minAgl: number } {
  const r = makeRig(model);
  r.env.setWind(wind.from, wind.speed);
  placeInAir(r.ac, r.env, start, AIR_SPEED);
  r.ac.configure(true, 0);
  Object.assign(r.inp, { throttle: 0.62, gearDown: true, flapNotch: 0 });
  let minAgl = Infinity;
  run(r, seconds, () => {
    const t = r.ac.telemetry(r.env);
    minAgl = Math.min(minAgl, t.agl);
    r.ap.update(r.ac, { heading: start.heading, altitude: start.y, speed: AIR_SPEED }, t.ias, SIM_DT, r.inp);
  });
  return { crashed: r.ac.crashed, crashReason: r.ac.crashReason, minAgl };
}

export interface DropResult {
  label: string;
  minTerrainClearance: number;
  minWaterClearance: number;
  restHeight: number;
  finalSpeed: number;
  crashed: boolean;
}

/** Drops the aircraft and records how far any contact point went below the drawn surface. */
export function drop(model: FlightModel, label: string, x: number, z: number, height: number, gearDown: boolean): DropResult {
  const r = makeRig(model);
  r.env.follow(x, z);
  const g = Math.max(drawnHeight(x, z, r.env.clip), 0);
  const P = new THREE.Vector3();
  const pts: [number, number, number][] = [
    [-1.3, -2.47, 0.45], [1.3, -2.47, 0.45], [-1.3, -2.37, -3.3], [1.3, -2.37, -3.3], [-1.3, -2.16, -0.9], [1.3, -2.16, -0.9],
    [0, -0.72, 0.6], [-7.3, 1.32, -0.2], [7.3, 1.32, -0.2], [0, -1.22, -4.55], [0, 0.35, 6.05],
  ];
  // spawn so that every point clears the surface by `height` (slopes put the uphill wheels higher)
  r.ac.reset(x, g + 2.5, z, 30, 0);
  let lowest = 1e9;
  for (const p of pts) {
    r.ac.toWorld(p, P);
    lowest = Math.min(lowest, P.y - Math.max(drawnHeight(P.x, P.z, r.env.clip), r.env.waterHeight(P.x, P.z, 0)));
  }
  r.ac.reset(x, g + 2.5 - lowest + height, z, 30, 0);
  r.inp.gearDown = gearDown;
  r.inp.brake = 1;
  let minT = 1e9;
  let minW = 1e9;
  run(r, 10, () => {
    for (const p of pts) {
      r.ac.toWorld(p, P);
      minT = Math.min(minT, P.y - drawnHeight(P.x, P.z, r.env.clip));
      minW = Math.min(minW, P.y - r.env.waterHeight(P.x, P.z, r.ac.time));
    }
  }, false);
  return { label, minTerrainClearance: minT, minWaterClearance: minW, restHeight: r.ac.pos.y - g, finalSpeed: r.ac.vel.length(), crashed: r.ac.crashed };
}

/** A ring-run gate, as the course builds it (src/game/course.ts). */
export interface RingGate {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  radius: number;
  /** a splash lane: touched down in on the water, `half` m either side of (x, z) along (nx, nz) */
  lane?: { half: number; halfWidth: number };
}

/** Where the autopilot aims to touch down in a splash lane: this far past its near end (m). */
const SPLASH_AIM = 230;

/**
 * The autopilot's way through the next gate, coming from `from` (the gate before, or the start):
 * line following onto the gate's axis over the ground, offset sideways by `cut` (to test misses), looking
 * ahead less on shorter legs (a gorge's slalom), and the height along the straight line between the
 * two, looked ahead by 350 m so the climbs and dives start in time. The heading is crabbed into `wind` (the air's velocity, m/s) so the aircraft makes
 * good that track over the ground. Used by the ring tests here and by the in-browser hook.
 */
export function ringSteer(ac: Aircraft, from: { x: number; y: number; z: number }, g: RingGate, cut = 0, wind = { x: 0, z: 0 }): { heading: number; altitude: number; slope: number; onLine: number } {
  const cx = g.x - g.nz * cut;
  const cz = g.z + g.nx * cut;
  const rx = ac.pos.x - cx;
  const rz = ac.pos.z - cz;
  const along = -(rx * g.nx + rz * g.nz);
  const cross = rx * -g.nz + rz * g.nx; // + right of the line
  const leg = Math.max(1, Math.hypot(g.x - from.x, g.z - from.z));
  const scale = clamp(leg / 1200, 0.5, 1);
  const look = Math.max(140 * scale, along * 0.35 * scale);
  const gateHdg = (Math.atan2(g.nx, -g.nz) * 180) / Math.PI;
  const track = gateHdg - clamp((Math.atan2(cross, look) * 180) / Math.PI, -65, 65);
  // the crab angle: the wind across that track (+ from the left) against the airspeed
  const a = (track * Math.PI) / 180;
  const across = wind.x * Math.cos(a) + wind.z * Math.sin(a);
  const crab = (Math.asin(clamp(across / Math.max(ac.vel.length(), 20), -0.6, 0.6)) * 180) / Math.PI;
  const t = clamp(1 - (along - 350) / leg, 0, 1);
  const here = clamp(1 - along / leg, 0, 1);
  return { heading: (track - crab + 720) % 360, altitude: from.y + (g.y - from.y) * t, slope: (g.y - from.y) / leg, onLine: from.y + (g.y - from.y) * here };
}

/** A mail run's two ends: off strip `from` along `departure`, then onto strip `to` along its heading (indices into STRIPS). */
export interface MailLegs {
  from: number;
  departure: number;
  to: number;
}

/**
 * The autopilot through a ring course: off the strip first on a mail run, then gate by gate along
 * ringSteer() (`next` is the gate the mode waits for), then down onto the strip at the end of a mail
 * run (ApproachController: wire the aircraft's touchdowns to onTouchdown()). Used by the ring tests
 * here and by the in-browser hook.
 */
export class RingPilot {
  /** off the strip, through the gates, onto a splash lane's water and off it again, onto the strip */
  phase: 'takeoff' | 'gates' | 'splash' | 'goagain' | 'landing';
  readonly approach: ApproachController | null;
  private readonly ap = new Autopilot();
  private readonly wind = new THREE.Vector3();
  private readonly gates: readonly RingGate[];
  private readonly start: { x: number; y: number; z: number };
  private departure: number;
  private readonly cut: number;
  /** the splash lane being flown (index into gates) */
  private lane = -1;

  constructor(gates: readonly RingGate[], start: { x: number; y: number; z: number }, mail: MailLegs | null = null, cut = 0) {
    this.gates = gates;
    this.start = start;
    this.cut = cut;
    this.departure = mail?.departure ?? 0;
    this.phase = mail ? 'takeoff' : 'gates';
    this.approach = mail ? new ApproachController(STRIPS[mail.to], false, landingAim(STRIPS[mail.to]) + 10) : null;
  }

  /** Touchdowns: a splash lane's (then off again), or the landing's once it has begun (not the wheels leaving the strip at the start). */
  onTouchdown(t: Touchdown): void {
    if (this.phase === 'splash' && t.onWater) this.phase = 'goagain';
    else if (this.phase === 'landing') this.approach?.onTouchdown(t);
  }

  update(ac: Aircraft, env: WorldEnv, inp: PilotInput, dt: number, next: number): void {
    const t = ac.telemetry(env);
    if (this.phase === 'takeoff' || this.phase === 'goagain') {
      // full power and 8° of pitch once flying speed is near, wings level, along the departure (off
      // the water: gear up, along the lane)
      Object.assign(inp, { throttle: 1, flapNotch: 1, gearDown: this.phase === 'takeoff', brake: 0 });
      inp.pitch = t.ias > 27 ? clamp((8 - t.pitch) * 0.1 - ac.omega.x * 0.5, -0.3, 0.6) : 0;
      inp.roll = clamp(-t.bank * 0.05 + ac.omega.z * 0.4, -1, 1);
      inp.yaw = clamp((((this.departure - t.heading + 540) % 360) - 180) * 0.08 + ac.beta * 1.5, -1, 1);
      if (t.agl < (this.phase === 'takeoff' ? 40 : 15)) return;
      this.phase = 'gates';
      inp.flapNotch = 0;
    }
    if (this.phase === 'gates' && next >= this.gates.length && this.approach) this.phase = 'landing';
    if (this.phase === 'landing') {
      Object.assign(inp, { flapNotch: 2, gearDown: true });
      this.approach!.update(ac, env, inp, dt);
      return;
    }
    const n = Math.min(next, this.gates.length - 1);
    // a splash lane next: down onto its water, gear up (until the mode has moved past it)
    if (this.phase === 'gates' && this.gates[n].lane && this.lane !== n) {
      this.lane = n;
      this.departure = ((Math.atan2(this.gates[n].nx, -this.gates[n].nz) * 180) / Math.PI + 360) % 360;
      this.phase = 'splash';
    }
    const w = env.wind(ac.pos.x, ac.pos.y, ac.pos.z, ac.time, this.wind);
    if (this.phase === 'splash') {
      if (next > this.lane) this.phase = 'gates';
      else {
        // onto the lane's line, down a 3.5° path to the aim point, then settling onto the water at
        // 0.8 m/s with power on (a touch-and-go needs no flare to a stop)
        const g = this.gates[n];
        const along = (ac.pos.x - g.x) * g.nx + (ac.pos.z - g.z) * g.nz;
        const toAim = -g.lane!.half + SPLASH_AIM - along;
        const gs = Math.tan((3.5 * Math.PI) / 180);
        const vs = t.agl > 10 ? -31 * gs + clamp((Math.max(toAim, 0) * gs - t.agl) * 0.25, -2, 2) : -0.8;
        Object.assign(inp, { flapNotch: 2, gearDown: false });
        this.ap.update(ac, { heading: ringSteer(ac, g, g, 0, w).heading, vs, speed: 31, maxBank: 20 }, t.ias, dt, inp);
        return;
      }
    }
    // slowed down, with a notch of flap, through the ring before a splash lane
    const slow = !!this.gates[n + 1]?.lane;
    inp.flapNotch = slow ? 1 : 0;
    const s = ringSteer(ac, n ? this.gates[n - 1] : this.start, this.gates[n], this.cut, w);
    // down a leg steeper than the altitude hold's 5 m/s: follow its slope over the ground
    const vs = s.slope < -0.09 ? s.slope * Math.hypot(ac.vel.x, ac.vel.z) + clamp((s.onLine - ac.pos.y) * 0.3, -3, 3) : undefined;
    this.ap.update(ac, { heading: s.heading, altitude: s.altitude, vs, speed: slow ? 36 : 46, maxBank: slow ? 30 : 45 }, t.ias, dt, inp);
  }
}

/**
 * The autopilot flies a ring course, gate by gate, counting a gate passed when the aircraft crosses
 * its plane inside the ring; `misses` are the gates missed (numbered from 1), `worst` the furthest
 * from a gate's centre it crossed (m), `minAgl` the lowest it flew between the first gate and the
 * last (not counting the splash lanes); `splashes` are the lanes touched down in, `long` those still
 * on the water at their end, `hardest` the hardest of those touchdowns (fpm). A circuit starts from
 * `start` as the ring run places it (47 m/s, 72 % power, gear up, flaps
 * up); a mail run on the runway of `mail.from` instead, and ends with the landing on `mail.to`.
 */
export function ringRun(model: FlightModel, gates: readonly RingGate[], start: { x: number; y: number; z: number; heading: number }, wind = { from: 40, speed: 4 }, mail: MailLegs | null = null): { passed: number; missed: number; misses: number[]; worst: number; seconds: number; minAgl: number; splashes: number; long: number; hardest: number; crashed: boolean; crashReason: string; landing: ApproachResult | null } {
  const r = makeRig(model);
  r.env.setWind(wind.from, wind.speed);
  if (mail) {
    placeOnRunway(r, mail.from, 20, mail.departure);
    r.ac.configure(true, 1);
  } else {
    r.env.follow(start.x, start.z);
    r.ac.reset(start.x, start.y, start.z, start.heading, 47);
    r.ac.configure(false, 0);
    Object.assign(r.inp, { throttle: 0.72, gearDown: false, flapNotch: 0 });
  }
  const pilot = new RingPilot(gates, mail ? { x: r.ac.pos.x, y: STRIPS[mail.from].elevation + 40, z: r.ac.pos.z } : start, mail);
  // a splash lane counts when touched down in on the water, then passed at its far end
  const touched = new Map<number, Touchdown>();
  let splashes = 0;
  let long = 0;
  let next = 0;
  r.ac.onTouchdown = (t) => {
    const g = gates[next];
    if (g?.lane && t.onWater && !touched.has(next)) {
      const along = (t.x - g.x) * g.nx + (t.z - g.z) * g.nz;
      const across = (t.x - g.x) * -g.nz + (t.z - g.z) * g.nx;
      if (Math.abs(along) <= g.lane.half && Math.abs(across) <= g.lane.halfWidth) touched.set(next, t);
    }
    pilot.onTouchdown(t);
  };
  let passed = 0;
  let minAgl = Infinity;
  let worst = 0;
  const misses: number[] = [];
  const prev = r.ac.pos.clone();
  const side = (g: RingGate, p: THREE.Vector3) => (p.x - g.x) * g.nx + (p.z - g.z) * g.nz - (g.lane?.half ?? 0);
  let steps = 0;
  let seconds = 0;
  const limit = Math.round((90 + gates.length * 40 + (mail ? 200 : 0)) / SIM_DT);
  for (; steps < limit && !r.ac.crashed; steps++) {
    if (next >= gates.length && (!mail || (pilot.approach!.touchdown && r.ac.vel.length() < 0.5))) break;
    r.env.follow(r.ac.pos.x, r.ac.pos.z);
    const t = r.ac.telemetry(r.env);
    if (next > 0 && next < gates.length && !gates[next].lane && !gates[next - 1].lane) minAgl = Math.min(minAgl, t.agl);
    pilot.update(r.ac, r.env, r.inp, SIM_DT, next);
    r.ac.step(SIM_DT, r.inp, r.env);
    const p = r.ac.pos;
    const g = gates[next];
    if (g?.lane && side(g, prev) < 0 && side(g, p) >= 0) {
      if (touched.has(next)) {
        passed++;
        splashes++;
        if (r.ac.keelInWater > 0) long++;
      } else misses.push(next + 1);
      next++;
    } else if (g && side(g, prev) < 0 && side(g, p) >= 0) {
      const miss = Math.hypot(p.x - g.x, p.y - g.y, p.z - g.z);
      worst = Math.max(worst, miss);
      if (miss <= g.radius) passed++;
      else misses.push(next + 1);
      next++;
      if (next === gates.length) seconds = steps * SIM_DT;
    }
    prev.copy(p);
  }
  const hardest = Math.max(0, ...[...touched.values()].map((t) => t.sinkRate * 196.85));
  return { passed, missed: next - passed, misses, worst, seconds: seconds || steps * SIM_DT, minAgl, splashes, long, hardest, crashed: r.ac.crashed, crashReason: r.ac.crashReason, landing: mail ? pilot.approach!.result(r.ac, r.env) : null };
}

/** What the search autopilot needs of a search's spot (src/game/search.ts). */
export interface SearchLanding {
  /** the boat or kayak, or the tent */
  x: number;
  z: number;
  pickup: { x: number; z: number };
  /** the landing line's point abeam the pickup, and its heading */
  landing: { x: number; z: number; heading: number };
}

/** How the search autopilot flies (PATTERN in src/game/search.ts, whose spots allow it). */
export interface SearchPattern {
  touchdown: number;
  turn: number;
  cruise: number;
  ceiling: number;
}

/** All the ground within `side` of the straight line from a to b lower than `ceiling`, every 50 m. */
function clearLine(ax: number, az: number, bx: number, bz: number, ceiling: number, side = 150): boolean {
  const l = Math.hypot(bx - ax, bz - az);
  if (l < 1) return true;
  const nx = -(bz - az) / l;
  const nz = (bx - ax) / l;
  const n = Math.ceil(l / 50);
  for (let i = 0; i <= n; i++) {
    const x = ax + ((bx - ax) * i) / n;
    const z = az + ((bz - az) * i) / n;
    for (const b of [0, -side, side]) if (terrainHeight(x + nx * b, z + nz * b, 6) > ceiling) return false;
  }
  return true;
}

/** Water at least 1.5 m deep all the way from (x0, z0) to (x1, z1), 10 m either side, every 10 m. */
function openWaterTo(x0: number, z0: number, x1: number, z1: number): boolean {
  const l = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(1, Math.ceil(l / 10));
  const nx = l ? -(z1 - z0) / l : 0;
  const nz = l ? (x1 - x0) / l : 0;
  for (let i = 0; i <= n; i++) {
    const x = x0 + ((x1 - x0) * i) / n;
    const z = z0 + ((z1 - z0) * i) / n;
    for (const b of [0, -10, 10]) if (terrainHeight(x + nx * b, z + nz * b, 8) > -1.5) return false;
  }
  return true;
}

/**
 * A way from `from` to `to` over ground lower than `ceiling`: straight if it is clear, else the
 * shortest way on a 150 m grid around them (Dijkstra, eight neighbors), its corners cut wherever the
 * straight line is clear. The waypoints after `from`, ending with `to` (just `to` if there is no way).
 */
export function lowWay(from: { x: number; z: number }, to: { x: number; z: number }, ceiling: number): { x: number; z: number }[] {
  if (clearLine(from.x, from.z, to.x, to.z, ceiling)) return [to];
  const cell = 150;
  const pad = 5000;
  const x0 = Math.min(from.x, to.x) - pad;
  const z0 = Math.min(from.z, to.z) - pad;
  const cols = Math.ceil((Math.max(from.x, to.x) + pad - x0) / cell) + 1;
  const rows = Math.ceil((Math.max(from.z, to.z) + pad - z0) / cell) + 1;
  const free = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      let top = terrainHeight(x, z, 6);
      for (const [ox, oz] of [[-75, -75], [75, -75], [-75, 75], [75, 75]]) top = Math.max(top, terrainHeight(x + ox, z + oz, 6));
      free[j * cols + i] = top < ceiling ? 1 : 0;
    }
  }
  const at = (p: { x: number; z: number }) => clamp(Math.round((p.z - z0) / cell), 0, rows - 1) * cols + clamp(Math.round((p.x - x0) / cell), 0, cols - 1);
  const start = at(from);
  const goal = at(to);
  free[start] = free[goal] = 1;
  const dist = new Float64Array(cols * rows).fill(Infinity);
  const prev = new Int32Array(cols * rows).fill(-1);
  // a binary heap of [distance, cell]
  const heap: [number, number][] = [];
  const push = (d: number, c: number) => {
    heap.push([d, c]);
    for (let k = heap.length - 1; k > 0; ) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let k = 0; ; ) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  dist[start] = 0;
  push(0, start);
  while (heap.length) {
    const [d, c] = pop();
    if (c === goal) break;
    if (d > dist[c]) continue;
    const ci = c % cols;
    const cj = (c - ci) / cols;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i = ci + di;
        const j = cj + dj;
        if ((!di && !dj) || i < 0 || j < 0 || i >= cols || j >= rows || !free[j * cols + i]) continue;
        const nd = d + (di && dj ? Math.SQRT2 : 1);
        if (nd < dist[j * cols + i]) {
          dist[j * cols + i] = nd;
          prev[j * cols + i] = c;
          push(nd, j * cols + i);
        }
      }
    }
  }
  if (prev[goal] < 0) return [to];
  const cells: { x: number; z: number }[] = [];
  for (let c = goal; c >= 0 && c !== start; c = prev[c]) cells.unshift({ x: x0 + (c % cols) * cell, z: z0 + Math.floor(c / cols) * cell });
  cells[cells.length - 1] = to;
  // cut the corners: from each point, on to the furthest one in clear sight
  const way: { x: number; z: number }[] = [];
  let here = from;
  for (let k = 0; k < cells.length; ) {
    let far = k;
    for (let m = cells.length - 1; m > k; m--) {
      if (clearLine(here.x, here.z, cells[m].x, cells[m].z, ceiling, 100)) {
        far = m;
        break;
      }
    }
    way.push(cells[far]);
    here = cells[far];
    k = far + 1;
  }
  return way;
}

/**
 * The autopilot on a search, knowing where they are (`pattern`: PATTERN in src/game/search.ts): along
 * a way over low ground (lowWay) to where the final begins, `pattern.turn` before its aim point; round
 * onto the line there (ringSteer), down a 3.5° final, then settling onto the water at 0.8 m/s with
 * power on (as onto a splash lane) about `pattern.touchdown` before abeam the pickup; power off to a
 * stop, then a taxi to the pickup, idling the last of the way. Used by the search tests here and by
 * the in-browser hook.
 */
export class SearchPilot {
  phase: 'out' | 'turn' | 'final' | 'rollout' | 'taxi' = 'out';
  touchdown: Touchdown | null = null;
  readonly spot: SearchLanding;
  private readonly pattern: SearchPattern;
  private readonly ap = new Autopilot();
  private readonly w = new THREE.Vector3();
  private readonly d: readonly [number, number];
  /** the aim point, where the final begins (on the line, `turn` before the aim point), and 1 km on */
  private readonly aim: RingGate;
  private readonly turnAt: { x: number; y: number; z: number };
  private readonly onFinal: RingGate;
  private way: { x: number; z: number }[] | null = null;
  private wayFrom = { x: 0, y: 0, z: 0 };
  /** taxiing: back at the landing line abeam the pickup */
  private abeam = false;
  private floorAt = -1e9;
  private floor = 0;

  constructor(spot: SearchLanding, pattern: SearchPattern) {
    this.spot = spot;
    this.pattern = pattern;
    const { landing } = spot;
    this.d = headingDir(landing.heading);
    const [dx, dz] = this.d;
    const gs = Math.tan((3.5 * Math.PI) / 180);
    const ax = landing.x - dx * pattern.touchdown;
    const az = landing.z - dz * pattern.touchdown;
    this.aim = { x: ax, y: 0, z: az, nx: dx, nz: dz, radius: 30 };
    this.turnAt = { x: ax - dx * pattern.turn, y: pattern.cruise, z: az - dz * pattern.turn };
    const on = pattern.turn - 1000;
    this.onFinal = { x: ax - dx * on, y: on * gs, z: az - dz * on, nx: dx, nz: dz, radius: 30 };
  }

  onTouchdown(t: Touchdown): void {
    if (this.phase === 'final' && t.onWater) {
      this.touchdown = t;
      this.phase = 'rollout';
    }
  }

  /** The highest ground (or water) up to 2 km ahead along the track, 150 m either side. */
  private ahead(ac: Aircraft): number {
    const v = Math.hypot(ac.vel.x, ac.vel.z) || 1;
    const fx = ac.vel.x / v;
    const fz = ac.vel.z / v;
    let floor = 0;
    for (let a = 0; a <= 2000; a += 100) for (const b of [0, -150, 150]) floor = Math.max(floor, terrainHeight(ac.pos.x + fx * a - fz * b, ac.pos.z + fz * a + fx * b, 6));
    return floor;
  }

  update(ac: Aircraft, env: WorldEnv, inp: PilotInput, dt: number): void {
    const t = ac.telemetry(env);
    const heading = (h: number) => ((((h - t.heading) % 360) + 540) % 360) - 180;
    if (this.phase === 'taxi') {
      // straight to the pickup over open water, else back to the landing line abeam it first (the
      // water from there to it is open); a little power and the rudder in the slipstream, then idle
      // (it creeps at about 4.5 m/s)
      const { pickup, landing } = this.spot;
      if (!this.abeam && (Math.hypot(ac.pos.x - landing.x, ac.pos.z - landing.z) < 40 || openWaterTo(ac.pos.x, ac.pos.z, pickup.x, pickup.z))) this.abeam = true;
      const to = this.abeam ? pickup : landing;
      const dx = to.x - ac.pos.x;
      const dz = to.z - ac.pos.z;
      const d = Math.hypot(dx, dz);
      Object.assign(inp, { brake: 0, pitch: 0, flapNotch: 0, throttle: !this.abeam || d > 150 ? 0.2 : 0 });
      inp.roll = clamp(-t.bank * 0.05, -1, 1);
      inp.yaw = clamp(heading((Math.atan2(dx, -dz) * 180) / Math.PI) * 0.05 + ac.omega.y * 1.5, -1, 1);
      return;
    }
    if (this.phase === 'rollout') {
      // the power eased off over two seconds and the flaps up after them (cutting both at once drops
      // the nose and the floats dig in and skip), the bows held up, straight on until slow
      const ts = ac.time - (this.touchdown?.time ?? ac.time);
      Object.assign(inp, { throttle: Math.max(0, 0.4 - 0.2 * ts), brake: 0, flapNotch: ts < 2.5 ? 2 : 0 });
      inp.roll = clamp(-t.bank * 0.05, -1, 1);
      inp.pitch = clamp((5 - t.pitch) * 0.15 - ac.omega.x * 0.8, -1, 1);
      inp.yaw = clamp(heading(this.spot.landing.heading) * 0.04 + ac.omega.y * 1.5, -1, 1);
      if (Math.hypot(ac.vel.x, ac.vel.z) < 6) this.phase = 'taxi';
      return;
    }
    const w = env.wind(ac.pos.x, ac.pos.y, ac.pos.z, ac.time, this.w);
    if (this.phase === 'final') {
      // the 3.5° path to the aim point, then settling onto the water with power on (no flare to a stop)
      const s = ringSteer(ac, this.onFinal, this.aim, 0, w);
      const toAim = (this.aim.x - ac.pos.x) * this.aim.nx + (this.aim.z - ac.pos.z) * this.aim.nz;
      const gs = Math.tan((3.5 * Math.PI) / 180);
      const vs = t.agl > 5 ? -31 * gs + clamp((Math.max(toAim, 0) * gs - t.agl) * 0.25, -2, 2) : -0.8;
      Object.assign(inp, { flapNotch: 2, gearDown: false });
      this.ap.update(ac, { heading: s.heading, vs, speed: 31, maxBank: 20 }, t.ias, dt, inp);
      return;
    }
    if (ac.time - this.floorAt > 0.5) {
      this.floorAt = ac.time;
      this.floor = this.ahead(ac);
    }
    if (this.phase === 'out') {
      if (!this.way) {
        this.wayFrom = { x: ac.pos.x, y: ac.pos.y, z: ac.pos.z };
        this.way = lowWay(ac.pos, this.turnAt, this.pattern.ceiling);
      }
      const to = this.way[0];
      const l = Math.hypot(to.x - this.wayFrom.x, to.z - this.wayFrom.z) || 1;
      const gate: RingGate = { x: to.x, y: this.pattern.cruise, z: to.z, nx: (to.x - this.wayFrom.x) / l, nz: (to.z - this.wayFrom.z) / l, radius: 30 };
      const s = ringSteer(ac, this.wayFrom, gate, 0, w);
      Object.assign(inp, { flapNotch: 0, gearDown: false });
      this.ap.update(ac, { heading: s.heading, altitude: Math.max(this.pattern.cruise, this.floor + 120), speed: 46, maxBank: 35 }, t.ias, dt, inp);
      const along = (gate.x - ac.pos.x) * gate.nx + (gate.z - ac.pos.z) * gate.nz;
      if (along < 250) {
        this.wayFrom = { x: to.x, y: this.pattern.cruise, z: to.z };
        this.way.shift();
        if (!this.way.length) this.phase = 'turn';
      }
      return;
    }
    // round onto the line, slowing with a notch of flap, down towards the final's height
    const s = ringSteer(ac, this.turnAt, this.onFinal, 0, w);
    Object.assign(inp, { flapNotch: 1, gearDown: false });
    this.ap.update(ac, { heading: s.heading, altitude: Math.max(s.altitude, this.floor + 60), speed: 36, maxBank: 40 }, t.ias, dt, inp);
    const along = (this.onFinal.x - ac.pos.x) * this.onFinal.nx + (this.onFinal.z - ac.pos.z) * this.onFinal.nz;
    if (along < 100) this.phase = 'final';
  }
}

/**
 * The autopilot on a search (SearchPilot) from `start` as the search places it (AIR_SPEED, 62 %
 * power, gear up, flaps up), until they are picked up as the search mode counts it: on the water
 * within `rules.pickup.radius` of the pickup, slower than `rules.pickup.speed`, for a second. `found`
 * is when it first came within `rules.found.radius` across and `rules.found.height` above them (s);
 * `touchdownFpm` the touchdown on the water; `minAgl` the lowest it flew before the final.
 */
export function searchRun(
  model: FlightModel,
  start: { x: number; y: number; z: number; heading: number },
  spot: SearchLanding,
  wind: { from: number; speed: number },
  rules: { pattern: SearchPattern; found: { radius: number; height: number }; pickup: { radius: number; speed: number }; lostY?: number },
  limit = 900,
): { found: number; pickedUp: number; touchdownFpm: number; minAgl: number; crashed: boolean; crashReason: string; phase: string; distance: number } {
  const r = makeRig(model);
  r.env.setWind(wind.from, wind.speed);
  placeInAir(r.ac, r.env, start, AIR_SPEED);
  r.ac.configure(false, 0);
  Object.assign(r.inp, { throttle: 0.62, gearDown: false, flapNotch: 0 });
  const pilot = new SearchPilot(spot, rules.pattern);
  let touchdownFpm = 0;
  r.ac.onTouchdown = (t) => {
    if (t.onWater) touchdownFpm = t.sinkRate * 196.85;
    pilot.onTouchdown(t);
  };
  let found = -1;
  let picked = -1;
  let alongside = 0;
  let minAgl = Infinity;
  const lostY = rules.lostY ?? 0;
  const n = Math.round(limit / SIM_DT);
  for (let i = 0; i < n && !r.ac.crashed; i++) {
    r.env.follow(r.ac.pos.x, r.ac.pos.z);
    pilot.update(r.ac, r.env, r.inp, SIM_DT);
    r.ac.step(SIM_DT, r.inp, r.env);
    const p = r.ac.pos;
    const now = (i + 1) * SIM_DT;
    if (pilot.phase === 'out' || pilot.phase === 'turn') minAgl = Math.min(minAgl, r.ac.telemetry(r.env).agl);
    if (found < 0 && Math.hypot(p.x - spot.x, p.z - spot.z) < rules.found.radius && p.y - lostY < rules.found.height) found = now;
    const afloat = r.ac.keelInWater > 0 && r.ac.wheelsOnGround === 0;
    const slow = Math.hypot(r.ac.vel.x, r.ac.vel.z) < rules.pickup.speed;
    alongside = afloat && slow && Math.hypot(p.x - spot.pickup.x, p.z - spot.pickup.z) < rules.pickup.radius ? alongside + SIM_DT : 0;
    if (alongside > 1) {
      picked = now;
      if (found < 0) found = now;
      break;
    }
  }
  const p = r.ac.pos;
  return { found, pickedUp: picked, touchdownFpm, minAgl, crashed: r.ac.crashed, crashReason: r.ac.crashReason, phase: pilot.phase, distance: Math.hypot(p.x - spot.pickup.x, p.z - spot.pickup.z) };
}

/** What the glide autopilot needs of an engine-out target (src/game/glide.ts). */
export interface GlideLanding {
  kind: 'strip' | 'water';
  x: number;
  y: number;
  z: number;
  heading: number;
  key: { x: number; y: number; z: number };
  /** how far further out than the key point the final's line is clear (m) */
  room: number;
}

/** S-turns begin with this much height to spare (m), held for 2 s, and end below the second */
const SWEAVE = [40, 10];

/**
 * The autopilot with the engine out, knowing its target: at best glide (`best`, m/s: the speed held
 * with the elevator, no power) along the way to where the final begins, onto the final there, down it
 * with flaps out while above a 6° path to the aim point (slower, steeper) and in while below it, the
 * hold-off from 25 m over the water and 15 m over a strip, then the rollout: brakes on a strip, the bows held up on
 * the water. The gear goes down for a strip and up for the water at once. Used by the glide tests here
 * and by the in-browser hook. High for the final, it begins the final further out along its line (up
 * to `room`), and past that circles where it is (where the ground around is well below it), or onto a
 * strip where it cannot (the wind, or the ground around), S-turns on the way in.
 */
export class GlidePilot {
  phase: 'glide' | 'orbit' | 'final' | 'flare' | 'rollout' = 'glide';
  touchdown: Touchdown | null = null;
  private readonly t: GlideLanding;
  private readonly best: number;
  private readonly ap = new Autopilot();
  private readonly w = new THREE.Vector3();
  private readonly key: RingGate;
  private readonly aim: RingGate;
  /** how much further out than the key point the final begins, to glide off height to spare (m) */
  private extra = 0;
  private extraAt = -1e9;
  /**
   * the height to spare that beginning the final further out cannot lose (m): above what the way to
   * where it begins takes at the glide actually flown, and 180 m kept for the final to lose
   */
  private excess = 0;
  /** the last 10 s of the glide, sampled twice a second: the way flown over the ground (m), and the height */
  private readonly trail: { s: number; y: number }[] = [];
  private flown = 0;
  private readonly last = { x: NaN, z: NaN };
  /** S-turns: the side of the way in it weaves to (-1 left, 1 right, 0 straight), until when (s) */
  private weave = 0;
  private weaveUntil = -1e9;
  /** how many re-plans in a row (twice a second) have found that much height to spare */
  private highFor = 0;

  constructor(t: GlideLanding, best: number) {
    this.t = t;
    this.best = best;
    const [dx, dz] = headingDir(t.heading);
    this.key = { ...t.key, nx: dx, nz: dz, radius: 30 };
    this.aim = { x: t.x, y: t.y, z: t.z, nx: dx, nz: dz, radius: 30 };
  }

  onTouchdown(t: Touchdown): void {
    if (!this.touchdown && this.phase !== 'glide') {
      this.touchdown = t;
      this.phase = 'rollout';
    }
  }

  /** The vertical speed that holds `speed` with the elevator alone: faster than wanted, sink less (from the present one). */
  private hold(ias: number, speed: number, ac: Aircraft): number {
    return clamp(ac.vel.y + (ias - speed) * 0.6, -15, 2);
  }

  update(ac: Aircraft, env: WorldEnv, inp: PilotInput, dt: number): void {
    const t = ac.telemetry(env);
    const strip = this.t.kind === 'strip';
    const heading = (h: number) => ((((h - t.heading) % 360) + 540) % 360) - 180;
    inp.throttle = 0;
    inp.gearDown = strip;
    if (this.phase === 'rollout') {
      const ts = ac.time - (this.touchdown?.time ?? ac.time);
      inp.brake = strip && ts > 2 ? 1 : 0;
      // (on the water: flaps up, no lift left to skip off the waves on, the bows held up; skipped back
      // into the air, the hold-off again, one notch out, to settle back rather than drop onto the swell)
      const skip = !strip && ac.keelInWater === 0 && t.agl > 0.3;
      if (!strip) inp.flapNotch = skip ? 1 : 0;
      inp.roll = clamp(-t.bank * 0.05, -1, 1);
      const vs = -(0.1 + Math.max(t.agl, 0) * 0.12);
      inp.pitch = skip
        ? clamp((vs - t.vs) * 0.25 - ac.omega.x * 0.6, -1, 1)
        : clamp(((strip ? (ts < 3 ? 4 - ts * 1.5 : -1) : 6) - t.pitch) * 0.1 - ac.omega.x * (strip ? 0.8 : 2.5), -1, 1);
      inp.yaw = clamp(heading(this.t.heading) * 0.04 + ac.omega.y * 1.5, -1, 1);
      return;
    }
    const w = env.wind(ac.pos.x, ac.pos.y, ac.pos.z, ac.time, this.w);
    if (this.phase === 'flare') {
      // hold off just above the surface, sinking slower the lower it gets, while the speed bleeds away
      const s = ringSteer(ac, this.key, this.aim, 0, w);
      const vs = -(0.1 + Math.max(t.agl, 0) * 0.12);
      // (onto the water one notch, as on its short final: with full flaps it runs out of angle of attack)
      if (this.t.kind === 'water') inp.flapNotch = 1;
      this.ap.update(ac, { heading: s.heading, vs, speed: 0, throttle: 0, maxBank: 8 }, t.ias, dt, inp);
      // (the elevator straight from the sink rate: the autopilot's pitch loop is too slow to round out)
      inp.pitch = clamp((vs - t.vs) * 0.25 - ac.omega.x * 0.6, -1, 1);
      return;
    }
    if (this.phase === 'glide' || this.phase === 'orbit') {
      // high for the key point at this glide? Begin the final further out along its line, so the
      // straight glide in loses the rest; more than its clear line allows: circle here first, if the
      // ground around is well below (re-planned twice a second)
      if (ac.time - this.extraAt > 0.5) {
        this.extraAt = ac.time;
        // (the height it would arrive with, from a cautious glide ratio of 9.5 over the ground in the
        // wind along the way: the sink and ground speed of the moment mislead in a turn)
        const d = Math.hypot(this.key.x - ac.pos.x, this.key.z - ac.pos.z) || 1;
        const along = (w.x * (this.key.x - ac.pos.x) + w.z * (this.key.z - ac.pos.z)) / d;
        const gs = Math.max(this.best * 1.05 + along * 1.1, 10);
        const arrive = ac.pos.y - d / ((9.5 * gs) / this.best);
        // (aiming to arrive 60 m high: too high is flaps, too low is a field short of the strip)
        const want = Math.max(0, (arrive - this.key.y - 60) * 10);
        // (never out past the aircraft itself: the final's line is behind it then)
        const before = (this.key.x - ac.pos.x) * this.key.nx + (this.key.z - ac.pos.z) * this.key.nz;
        const cap = Math.min(this.t.room, Math.max(0, before - 600));
        this.extra = Math.min(want, cap);
        // (the glide ratio over the ground actually flown these 10 s, turns and wind and all: how much
        // height the way to where the final begins takes, and so how much is to spare beyond what a
        // final begun further out loses)
        if (!Number.isNaN(this.last.x)) this.flown += Math.hypot(ac.pos.x - this.last.x, ac.pos.z - this.last.z);
        this.last.x = ac.pos.x;
        this.last.z = ac.pos.z;
        // (only once settled at best glide: slowing from the cruise trades speed for height, a glide it cannot keep up)
        if (Math.abs(t.ias - this.best) > 3) this.trail.length = 0;
        this.trail.push({ s: this.flown, y: ac.pos.y });
        if (this.trail.length > 21) this.trail.shift();
        const a = this.trail[0];
        const drop = a.y - ac.pos.y;
        if (this.trail.length === 21 && drop > 10) {
          const ratio = (this.flown - a.s) / drop;
          const gx = this.key.x - this.key.nx * this.extra;
          const gz = this.key.z - this.key.nz * this.extra;
          // (begun further out, the final begins higher too: on its slope, 240 m in 2 km)
          this.excess = ac.pos.y - (this.key.y + this.extra * 0.12 + 180 + Math.hypot(gx - ac.pos.x, gz - ac.pos.z) / ratio);
        }
        this.highFor = this.excess > SWEAVE[0] ? this.highFor + 1 : 0;
        // (circling drifts with the wind: in more than a light one it carries the aircraft off the way it was checked along)
        let room = want > cap + (this.phase === 'orbit' ? 0 : 300) && Math.hypot(w.x, w.z) < 5;
        for (let k = 0; k < 12 && room; k++) {
          const a = (k / 12) * Math.PI * 2;
          for (const r of [200, 400, 600]) if (terrainHeight(ac.pos.x + Math.cos(a) * r, ac.pos.z + Math.sin(a) * r, 6) > ac.pos.y - 200) room = false;
        }
        if (room) this.phase = 'orbit';
        else if (this.phase === 'orbit') this.phase = 'glide';
      }
      if (this.phase === 'orbit') {
        inp.flapNotch = 0;
        this.ap.update(ac, { heading: (ac.heading + 40) % 360, vs: this.hold(t.ias, this.best, ac), speed: this.best, throttle: 0, maxBank: 25 }, t.ias, dt, inp);
        return;
      }
      // straight for where the final begins (crabbed into the wind): the way the start was checked along
      const gx = this.key.x - this.key.nx * this.extra;
      const gz = this.key.z - this.key.nz * this.extra;
      const dist = Math.hypot(gx - ac.pos.x, gz - ac.pos.z) || 1;
      const s = ringSteer(ac, ac.pos, { x: gx, y: this.key.y, z: gz, nx: (gx - ac.pos.x) / dist, nz: (gz - ac.pos.z) / dist, radius: 30 }, 0, w);
      // still high with the final begun as far out as its line is clear, and no circling (wind, or the
      // ground around), onto a strip (on the water a long landing has room): S-turns, 50° either side of
      // the way in, each leg checked well clear of the ground ahead; straight again once the height is
      // gone, or 2.5 km out (begun once it has been that high for 2 s: the first readings, out of the
      // turn after the engine stops, mislead)
      const weaving = this.t.kind === 'strip' && (this.weave ? this.excess > SWEAVE[1] : this.highFor >= 4) && dist > 2500;
      if (!weaving) this.weave = 0;
      else if (ac.time > this.weaveUntil) {
        const clear = (side: number) => {
          const h = ((s.heading + side * 50) * Math.PI) / 180;
          for (const r of [300, 600, 900]) {
            for (const b of [-150, 0, 150]) {
              const x = ac.pos.x + Math.sin(h) * r + Math.cos(h) * b;
              const z = ac.pos.z - Math.cos(h) * r + Math.sin(h) * b;
              if (terrainHeight(x, z, 6) > ac.pos.y - 150) return false;
            }
          }
          return true;
        };
        const first = this.weave === 0;
        const next = first ? 1 : -this.weave;
        const side = clear(next) ? next : first && clear(-next) ? -next : 0;
        // (the first leg half as long: the weave stays either side of the way in)
        this.weaveUntil = ac.time + (side === 0 ? 3 : first ? 12 : 24);
        this.weave = side;
      }
      inp.flapNotch = 0;
      this.ap.update(ac, { heading: (s.heading + this.weave * 50 + 360) % 360, vs: this.hold(t.ias, this.best, ac), speed: this.best, throttle: 0, maxBank: 30 }, t.ias, dt, inp);
      const along = (gx - ac.pos.x) * this.key.nx + (gz - ac.pos.z) * this.key.nz;
      // (or onto a strip, already on the final's line, behind where it begins, with the height to begin it further out:
      // here, then; the point further out stays 600 m ahead of an aircraft coming down the line, and
      // would slide in to where the final begins with all that height still to lose)
      const lateral = Math.abs((ac.pos.x - this.key.x) * this.key.nz - (ac.pos.z - this.key.z) * this.key.nx);
      const lined = this.t.kind === 'strip' && this.extra > 0 && lateral < 150 && along > -this.extra && Math.abs(heading(this.t.heading)) < 30;
      if (along < 100 || dist < 250 || lined) this.phase = 'final';
      return;
    }
    // the final: flaps and a slower glide while above the path, clean at best glide while on or below it
    const s = ringSteer(ac, this.key, this.aim, 0, w);
    const toAim = (this.aim.x - ac.pos.x) * this.aim.nx + (this.aim.z - ac.pos.z) * this.aim.nz;
    const path = this.t.y + 2.4 + Math.max(toAim, 0) * Math.tan((6 * Math.PI) / 180);
    // (full flaps when high, and for the last 60 m unless low; otherwise clean at best glide: flaps would
    // steepen it; and onto a strip in the last 60 m no levelling off to bleed speed, see below)
    // (high or low in energy against 38 m/s, the speed counted as height: slow with full flaps, a little above the
    // path is below it once the flaps are up and the speed is back; in the last 60 m, flown slower
    // with the flaps out, by height alone)
    const energy = ac.pos.y - path + (t.ias * t.ias - 38 * 38) / (2 * 9.81);
    const e = t.agl < 60 ? ac.pos.y - path : energy;
    const high = e > 8;
    const low = e < -5;
    // (onto the water a notch less for the last 60 m, high or not, and faster: the floats want a flatter,
    // slower touchdown, and with full flaps the round-out runs out of angle of attack)
    const short = t.agl < 60 && !low;
    const water = this.t.kind === 'water' && t.agl < 60;
    const flaps = high || short;
    inp.flapNotch = water ? 1 : flaps ? 2 : 0;
    // (well above the path and not yet near the ground: faster with full flaps, more drag, steeper)
    const steep = energy > 30 && t.agl > 150;
    // (in the last 60 m onto a strip, never levelled off to bleed speed: it balloons, then sinks onto the
    // flare slow; the speed to spare goes into the flare)
    const vs = this.hold(t.ias, steep ? 42 : water ? 36 : flaps ? 34 : this.best, ac);
    this.ap.update(ac, { heading: s.heading, vs: short && this.t.kind === 'strip' ? Math.min(vs, -2.5) : vs, speed: 0, throttle: 0, maxBank: 20 }, t.ias, dt, inp);
    // (the hold-off from higher over the water, for a slower touchdown; on a strip later, so as not to float past it)
    if (t.agl < (this.t.kind === 'water' ? 25 : 15)) this.phase = 'flare';
  }
}

/**
 * An engine-out flight from `start` (AIR_SPEED, 62 % power, gear down, flaps up, as the mode places
 * it): straight on for `failAfter` seconds, then the engine stops and GlidePilot flies to `target`,
 * until the aircraft has stopped (or crashed, or `limit` seconds). Reports the first touchdown, and
 * where it came to rest.
 */
export function glideRun(model: FlightModel, start: { x: number; y: number; z: number; heading: number }, target: GlideLanding, wind: { from: number; speed: number }, best: number, failAfter = 4, limit = 600): { touchdown: Touchdown | null; crashed: boolean; crashReason: string; stopped: boolean; onRunway: boolean; afloat: boolean; minAgl: number; seconds: number } {
  const r = makeRig(model);
  r.env.setWind(wind.from, wind.speed);
  placeInAir(r.ac, r.env, start, AIR_SPEED);
  r.ac.configure(true, 0);
  Object.assign(r.inp, { throttle: 0.62, gearDown: true, flapNotch: 0 });
  const pilot = new GlidePilot(target, best);
  r.ac.onTouchdown = (t) => pilot.onTouchdown(t);
  let minAgl = Infinity;
  let still = 0;
  const n = Math.round(limit / SIM_DT);
  let i = 0;
  for (; i < n && !r.ac.crashed; i++) {
    r.env.follow(r.ac.pos.x, r.ac.pos.z);
    const now = i * SIM_DT;
    if (now < failAfter) r.ap.update(r.ac, { heading: start.heading, altitude: start.y, speed: AIR_SPEED }, r.ac.telemetry(r.env).ias, SIM_DT, r.inp);
    else {
      r.ac.engineOn = false;
      pilot.update(r.ac, r.env, r.inp, SIM_DT);
    }
    r.ac.step(SIM_DT, r.inp, r.env);
    if (pilot.phase === 'glide') minAgl = Math.min(minAgl, r.ac.telemetry(r.env).agl);
    const contact = r.ac.wheelsOnGround + r.ac.keelOnGround + r.ac.keelInWater > 0;
    still = contact && Math.hypot(r.ac.vel.x, r.ac.vel.z) < 0.6 ? still + SIM_DT : 0;
    if (still > 1.5) break;
  }
  const p = r.ac.pos;
  return { touchdown: pilot.touchdown, crashed: r.ac.crashed, crashReason: r.ac.crashReason, stopped: still > 1.5, onRunway: r.env.onRunway(p.x, p.z), afloat: r.ac.keelInWater > 0 && r.ac.keelOnGround === 0, minAgl, seconds: i * SIM_DT };
}

/** A cabin to drop to: the cross aimed at (ground height y), and the pass over it (deg). */
export interface DropTarget {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/**
 * How a supply pass is flown: this high over the cross (m), from `before` short of it to `after` past
 * it, lined up on from `lineup` further out.
 */
export interface PassShape {
  height: number;
  before: number;
  after: number;
  lineup: number;
}

/** The heading that flies a circle of radius `r` around (cx, cz), turning right, crabbed into `wind`. */
function circleSteer(ac: Aircraft, cx: number, cz: number, r: number, wind: { x: number; z: number }): number {
  const dx = ac.pos.x - cx;
  const dz = ac.pos.z - cz;
  const d = Math.hypot(dx, dz) || 1;
  // (the tangent turning right, and in or out towards the circle: 1° for every 4 m off it)
  const radial = (Math.atan2(dx, -dz) * 180) / Math.PI;
  const track = radial + 90 + clamp((d - r) / 4, -50, 50);
  const a = (track * Math.PI) / 180;
  const across = wind.x * Math.cos(a) + wind.z * Math.sin(a);
  const crab = (Math.asin(clamp(across / Math.max(ac.vel.length(), 20), -0.6, 0.6)) * 180) / Math.PI;
  return (track - crab + 720) % 360;
}

/**
 * the radius of the circles flown at either end of a pass (m): at 40 m/s and up to 35° of bank the
 * aircraft turns that tight, a little wider downwind in a strong wind, inside the 600 m checked there
 */
const DROP_CIRCLE = 350;

/**
 * The autopilot on a supply run, keeping over ground the cabins were picked for: to where lining up
 * for a cabin's pass begins (PassShape.lineup further out than its run-in), above the highest ground on
 * the way; circling there down to the pass's height; along the line, down the pass at `speed` (m/s)
 * PassShape.height above the cross, and the drop when the point a parcel dropped now would land
 * (predictLanding, in the mean wind, onto the cross's height) reaches the cross, the pass flown that
 * far upwind that the parcel drifts onto it, and only when settled on it. A pass flown through without
 * a drop: back along its line at its height and round again. After a drop: circling where the pass
 * ends, up above the way to the next. Used by the drop tests here and by the in-browser hook; `drop()`
 * lets the parcel go (true when it did).
 */
export class DropPilot {
  /** the cabin being flown to (index), and which part of the way */
  next = 0;
  phase: 'transit' | 'down' | 'line' | 'pass' | 'about' | 'back' | 'climb' | 'done' = 'transit';
  private readonly ap = new Autopilot();
  private readonly w = new THREE.Vector3();
  private released = false;
  /** the pass flown this far to the right of the cross's line (m), so the parcel drifts onto it */
  private cut = 0;
  private cruise = 0;
  private cruiseAt = -1e9;
  private predictAt = -1e9;
  /** on the pass, how far past the cross a parcel dropped at the last look would land (m) */
  private lastE = Infinity;
  private readonly sites: readonly DropTarget[];
  private readonly shape: PassShape;
  private readonly world: ParcelWorld;
  private readonly speed: number;

  constructor(sites: readonly DropTarget[], shape: PassShape, world: ParcelWorld, speed = 40) {
    this.sites = sites;
    this.shape = shape;
    this.world = world;
    this.speed = speed;
  }

  /** The pass over `s`: where lining up begins, its run-in, the cross and its end, all at its height. */
  private line(s: DropTarget): { back: RingGate; pin: RingGate; cross: RingGate; out: RingGate } {
    const [dx, dz] = headingDir(s.heading);
    const y = s.y + this.shape.height;
    const at = (a: number): RingGate => ({ x: s.x + dx * a, y, z: s.z + dz * a, nx: dx, nz: dz, radius: 30 });
    return { back: at(-this.shape.before - this.shape.lineup), pin: at(-this.shape.before), cross: at(0), out: at(this.shape.after) };
  }

  /** 150 m above the highest ground within 300 m of the straight way to `goal`, and no lower than the pass. */
  private cruiseTo(ac: Aircraft, goal: { x: number; z: number }): number {
    let top = 0;
    const l = Math.max(Math.hypot(goal.x - ac.pos.x, goal.z - ac.pos.z), 1);
    for (let d = 0; d <= l; d += 100) {
      const k = d / l;
      for (const b of [-300, 0, 300]) {
        const x = ac.pos.x + (goal.x - ac.pos.x) * k - ((goal.z - ac.pos.z) / l) * b;
        const z = ac.pos.z + (goal.z - ac.pos.z) * k + ((goal.x - ac.pos.x) / l) * b;
        top = Math.max(top, terrainHeight(x, z, 6));
      }
    }
    return Math.max(this.line(this.sites[this.next]).pin.y, top + 150);
  }

  update(ac: Aircraft, env: WorldEnv, inp: PilotInput, dt: number, drop: () => boolean): void {
    const t = ac.telemetry(env);
    inp.flapNotch = 0;
    inp.gearDown = false;
    if (this.phase === 'done') {
      // (all dropped: climbing away while the last one comes down)
      this.ap.update(ac, { heading: ac.heading, altitude: ac.pos.y + 100, speed: AIR_SPEED }, t.ias, dt, inp);
      return;
    }
    const s = this.sites[this.next];
    const { back, pin, cross, out } = this.line(s);
    const w = env.wind(ac.pos.x, ac.pos.y, ac.pos.z, ac.time, this.w);
    const hdgOff = Math.abs(((((ac.heading - s.heading) % 360) + 540) % 360) - 180);
    if (this.phase === 'climb') {
      // circling where the last pass ended, up above the way to this cabin (its site has room for it),
      // the way looked at again from wherever on the circle it is, keeping the highest
      const prev = this.line(this.sites[this.next - 1]).out;
      if (ac.time - this.cruiseAt > 0.5) {
        this.cruiseAt = ac.time;
        this.cruise = Math.max(this.cruise, this.cruiseTo(ac, back));
      }
      this.ap.update(ac, { heading: circleSteer(ac, prev.x, prev.z, DROP_CIRCLE, w), altitude: this.cruise + 20, speed: this.speed, maxBank: 35 }, t.ias, dt, inp);
      if (ac.pos.y > this.cruise - 20) this.phase = 'transit';
      return;
    }
    if (this.phase === 'transit') {
      // straight for where lining up begins (crabbed into the wind), above the highest ground on the way
      if (ac.time - this.cruiseAt > 0.5) {
        this.cruiseAt = ac.time;
        this.cruise = this.cruiseTo(ac, back);
      }
      const dist = Math.hypot(back.x - ac.pos.x, back.z - ac.pos.z) || 1;
      const st = ringSteer(ac, ac.pos, { ...back, nx: (back.x - ac.pos.x) / dist, nz: (back.z - ac.pos.z) / dist }, 0, w);
      this.ap.update(ac, { heading: st.heading, altitude: this.cruise, speed: AIR_SPEED, maxBank: 30 }, t.ias, dt, inp);
      if (dist < DROP_CIRCLE + 100) this.phase = 'down';
      return;
    }
    if (this.phase === 'down') {
      // circling there down to the pass's height; out of the circle when headed along the pass
      this.ap.update(ac, { heading: circleSteer(ac, back.x, back.z, DROP_CIRCLE, w), altitude: pin.y, speed: this.speed, maxBank: 35 }, t.ias, dt, inp);
      if (Math.abs(ac.pos.y - pin.y) < 25 && hdgOff < 25) this.phase = 'line';
      return;
    }
    if (this.phase === 'line') {
      // onto the line from where lining up began, to the run-in
      const st = ringSteer(ac, back, pin, 0, w);
      this.ap.update(ac, { heading: st.heading, altitude: pin.y, speed: this.speed, maxBank: 25 }, t.ias, dt, inp);
      const ahead = (pin.x - ac.pos.x) * pin.nx + (pin.z - ac.pos.z) * pin.nz;
      if (ahead < 0) {
        this.phase = 'pass';
        this.released = false;
        this.cut = 0;
        this.lastE = Infinity;
      }
      return;
    }
    if (this.phase === 'about') {
      // circling where the pass ends until headed back along it (the site has room to circle there)
      this.ap.update(ac, { heading: circleSteer(ac, out.x, out.z, DROP_CIRCLE, w), altitude: pin.y, speed: this.speed, maxBank: 35 }, t.ias, dt, inp);
      if (hdgOff > 155) this.phase = 'back';
      return;
    }
    if (this.phase === 'back') {
      // back along the pass's line, the other way, at its height, to circle where lining up begins
      const rev = { ...back, nx: -back.nx, nz: -back.nz };
      const st = ringSteer(ac, out, rev, 0, w);
      this.ap.update(ac, { heading: st.heading, altitude: pin.y, speed: AIR_SPEED, maxBank: 25 }, t.ias, dt, inp);
      if (Math.hypot(back.x - ac.pos.x, back.z - ac.pos.z) < DROP_CIRCLE + 100) this.phase = 'down';
      return;
    }
    // the pass: down the line to the cross, at its height, the line moved sideways until the point a
    // parcel would land is on the cross's line (the wind across the pass drifts it)
    const st = ringSteer(ac, pin, cross, this.cut, w);
    this.ap.update(ac, { heading: st.heading, altitude: cross.y, speed: this.speed, maxBank: 20 }, t.ias, dt, inp);
    const past = (ac.pos.x - s.x) * cross.nx + (ac.pos.z - s.z) * cross.nz;
    // (ten times a second, and every step once the point a parcel would land is within 20 m short of
    // the cross: it moves up the pass with the aircraft, and is let go as it reaches the cross, not up
    // to a tenth of a second's way past it)
    const steer = ac.time - this.predictAt > 0.1;
    if (!this.released && (steer || (this.lastE > -20 && this.lastE < 3))) {
      if (steer) this.predictAt = ac.time;
      // (onto level ground at the cross's height, where it is meant to come down: the drift of the
      // moment over the real ground swings with the ground under wherever it would land)
      const p = predictLanding(ac.pos, ac.vel, { meanWind: (x, y, z, o) => this.world.meanWind(x, y, z, o), ground: () => s.y });
      // (a fall that never came down in the prediction is nothing to go by)
      if (p.landed) {
        const lateral = (p.x - s.x) * -cross.nz + (p.z - s.z) * cross.nx;
        if (steer) {
          // (the drift: where it would land, sideways, against where the aircraft is; flown that far upwind of the line)
          const drift = (p.x - ac.pos.x) * -cross.nz + (p.z - ac.pos.z) * cross.nx;
          this.cut += (clamp(-drift, -300, 300) - this.cut) * 0.2;
        }
        // (along the pass, the predicted point at the cross: let go, if settled on the pass, at its height,
        // wings level and on the line; otherwise round again)
        const e = (p.x - s.x) * cross.nx + (p.z - s.z) * cross.nz;
        this.lastE = e;
        const settled = Math.abs(ac.pos.y - cross.y) < 25 && Math.abs(t.bank) < 10 && Math.abs(lateral) < 15;
        if (e >= -0.3 && e < 3 && settled && drop()) this.released = true;
      }
    }
    if (past > this.shape.after - DROP_CIRCLE) {
      if (!this.released) {
        // (through without a drop: about, back along the line and round again)
        this.phase = 'about';
        return;
      }
      this.next++;
      if (this.next >= this.sites.length) {
        this.phase = 'done';
        return;
      }
      // (on to the next cabin: first circling up above the way there)
      this.phase = 'climb';
      this.cruise = this.cruiseTo(ac, this.line(this.sites[this.next]).back);
      this.cruiseAt = ac.time;
    }
  }
}

/**
 * A supply run flown by DropPilot from `start` (in the air at AIR_SPEED, as the mode places it), over
 * `sites` in turn, the parcels falling in the world's wind: where each came down (its distance from its
 * cross, and whether in the water), until the last is down (or a crash, or `limit` seconds: whole runs
 * take up to 20 minutes).
 */
export function dropRun(model: FlightModel, start: { x: number; y: number; z: number; heading: number }, sites: readonly DropTarget[], shape: PassShape, wind: { from: number; speed: number }, gust = 0, limit = 1800): { parcels: { dist: number; onWater: boolean }[]; crashed: boolean; crashReason: string; seconds: number; minAgl: number } {
  const r = makeRig(model);
  r.env.gustiness = gust;
  r.env.setWind(wind.from, wind.speed);
  placeInAir(r.ac, r.env, start, AIR_SPEED);
  r.ac.configure(false, 0);
  Object.assign(r.inp, { throttle: 0.62, gearDown: false, flapNotch: 0 });
  const world: ParcelWorld = { meanWind: (x, y, z, o) => r.env.meanWind(x, y, z, o), ground: (x, z) => terrainHeight(x, z, 6) };
  const falling: { p: Parcel; site: DropTarget }[] = [];
  const parcels: { dist: number; onWater: boolean }[] = [];
  const pilot = new DropPilot(sites, shape, world);
  let minAgl = Infinity;
  const n = Math.round(limit / SIM_DT);
  let i = 0;
  for (; i < n && !r.ac.crashed && parcels.length < sites.length; i++) {
    r.env.follow(r.ac.pos.x, r.ac.pos.z);
    const now = i * SIM_DT;
    pilot.update(r.ac, r.env, r.inp, SIM_DT, () => {
      falling.push({ p: dropParcel(r.ac.pos, r.ac.vel), site: sites[pilot.next] });
      return true;
    });
    r.ac.step(SIM_DT, r.inp, r.env);
    minAgl = Math.min(minAgl, r.ac.telemetry(r.env).agl);
    for (const f of falling) {
      if (stepParcel(f.p, SIM_DT, r.env, now)) parcels.push({ dist: Math.hypot(f.p.x - f.site.x, f.p.z - f.site.z), onWater: f.p.onWater });
    }
  }
  return { parcels, crashed: r.ac.crashed, crashReason: r.ac.crashReason, seconds: i * SIM_DT, minAgl };
}
