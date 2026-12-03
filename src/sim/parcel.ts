// A supply parcel under a small parachute, dropped from the aircraft: it falls free for a moment, the
// static line pulls the canopy open, and it sinks at about 6 m/s, drifting with the wind (gusts and
// all), to the ground or the water. predictLanding() flies the same fall ahead in the mean wind: where
// a parcel dropped now would come down (the aiming aid); predictFall() where a falling one will.
import * as THREE from 'three';
import type { SimEnv } from './aircraft.ts';
import type { SurfaceSample } from '../world/clipmap.ts';
import { SEA_LEVEL } from '../world/params.ts';

const G = 9.81;
export const PARCEL = {
  /** the static line opens the canopy this long after the drop (s), over `opening` (s) */
  staticLine: 0.8,
  opening: 1.0,
  /** drag per meter of the bundle alone (½ρ·Cd·A/m: a 20 kg box, half a meter a side), and under the
   * open canopy (6 m/s down in still air: g / 6²) */
  boxDrag: 0.008,
  canopyDrag: G / 36,
  /** dropped from below the fuselage (m) */
  below: 1.6,
};

export interface Parcel {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** since the drop (s) */
  t: number;
  /** down: on the ground or in the water, where it stays */
  landed: boolean;
  onWater: boolean;
}

/** A parcel let go from an aircraft at `pos` moving at `vel`. */
export function dropParcel(pos: { x: number; y: number; z: number }, vel: { x: number; y: number; z: number }): Parcel {
  return { x: pos.x, y: pos.y - PARCEL.below, z: pos.z, vx: vel.x, vy: vel.y, vz: vel.z, t: 0, landed: false, onWater: false };
}

/** How far the canopy is open: 0 before the static line pulls it, 1 once open. */
export function canopyOpen(p: Parcel): number {
  return THREE.MathUtils.clamp((p.t - PARCEL.staticLine) / PARCEL.opening, 0, 1);
}

const _w = new THREE.Vector3();
const _surf: SurfaceSample = { h: 0, nx: 0, ny: 1, nz: 0, level: 0 };

/** One step of the fall, in the air moving at `w`; returns true on coming down this step. */
function advance(p: Parcel, dt: number, w: THREE.Vector3, ground: number, water: number): boolean {
  const k = THREE.MathUtils.lerp(PARCEL.boxDrag, PARCEL.canopyDrag, canopyOpen(p));
  const rx = p.vx - w.x;
  const ry = p.vy - w.y;
  const rz = p.vz - w.z;
  const r = Math.hypot(rx, ry, rz);
  // (quadratic drag, applied implicitly: stable however hard the canopy bites)
  const f = 1 / (1 + k * r * dt);
  p.vx = w.x + rx * f;
  p.vy = w.y + ry * f - G * dt;
  p.vz = w.z + rz * f;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.z += p.vz * dt;
  p.t += dt;
  const floor = Math.max(ground, water);
  if (p.y > floor) return false;
  p.y = floor;
  p.vx = p.vy = p.vz = 0;
  p.landed = true;
  p.onWater = water > ground;
  return true;
}

/** Steps a falling parcel in the world's wind (gusts too) at sim time `time`; true when it comes down. */
export function stepParcel(p: Parcel, dt: number, env: SimEnv, time: number): boolean {
  if (p.landed) return false;
  env.wind(p.x, p.y, p.z, time, _w);
  const ground = env.surface(p.x, p.z, _surf).h;
  const water = ground < SEA_LEVEL ? env.waterHeight(p.x, p.z, time) : -Infinity;
  return advance(p, dt, _w, ground, water);
}

/** What predictLanding() needs of the world: the mean wind and the ground (no waves: the sea is flat to it). */
export interface ParcelWorld {
  meanWind(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3;
  ground(x: number, z: number): number;
}

/**
 * under the open canopy, it sinks through the air this fast once settled (m/s): 6 m/s, as stepParcel()
 * holds it at the sim's step of 1/120 s (its drag k·v² = g·(1 + k·v·dt): 6.04)
 */
const SINK = ((k: number, dt: number) => (G * k * dt + Math.sqrt((G * k * dt) ** 2 + 4 * k * G)) / (2 * k))(PARCEL.canopyDrag, 1 / 120);
/** settled under the canopy by then (s): the throw and the opening have died out */
const SETTLED = PARCEL.staticLine + PARCEL.opening + 2;

/** Where a fall flown ahead came down: its point, its time since the drop, on the water or not. */
export interface Landing {
  x: number;
  z: number;
  t: number;
  onWater: boolean;
  /** false: still falling after an hour (from higher than anything here flies); the point is where it had got to */
  landed: boolean;
}

/**
 * Where a parcel dropped now from `pos` at `vel` would come down, in the mean wind (predictFall).
 */
export function predictLanding(pos: { x: number; y: number; z: number }, vel: { x: number; y: number; z: number }, world: ParcelWorld): Landing {
  return predictFall(dropParcel(pos, vel), world);
}

/**
 * Where parcel `from`, falling, will come down in the mean wind (it is left as it is). The throw and the
 * opening are flown in steps of 1/30 s; then, settled under the canopy, it moves with the air and sinks
 * through it at SINK, in steps as long as a second high up and shorter near the ground: a twentieth of
 * the cost of 1/30 s steps all the way, and nearer the fall stepParcel() flies.
 */
export function predictFall(from: Parcel, world: ParcelWorld): Landing {
  const p = { ...from };
  for (let i = 0; i < 4000 && !p.landed; i++) {
    world.meanWind(p.x, p.y, p.z, _w);
    const g = world.ground(p.x, p.z);
    const water = g < SEA_LEVEL ? SEA_LEVEL : -Infinity;
    if (p.t < SETTLED) {
      if (advance(p, 1 / 30, _w, g, water)) break;
      continue;
    }
    const floor = Math.max(g, water);
    const dt = THREE.MathUtils.clamp((p.y - floor) / 30, 1 / 30, 1);
    p.x += _w.x * dt;
    p.y += (_w.y - SINK) * dt;
    p.z += _w.z * dt;
    p.t += dt;
    if (p.y <= floor) {
      p.landed = true;
      p.onWater = water > g;
      break;
    }
  }
  return { x: p.x, z: p.z, t: p.t, onWater: p.onWater, landed: p.landed };
}
