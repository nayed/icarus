// The supply run's scene: at each cabin a white cross on the ground where the parcel is wanted, orange
// smoke beside it at the cabin being flown to (it shows the wind), and the parcels: a bundle tumbling
// as it falls, then under its canopy (orange and white gores), and once down, the canopy collapsed on
// the ground downwind of it. Lit like the aircraft; the cabins' windows glow in the dark.
import * as THREE from 'three';
import { paint, merge, box, MAT } from '../plane/geometry.ts';
import { planeShaderMaterial, forShader } from '../plane/material.ts';
import { terrainHeight } from '../world/terrain.ts';
import { headingDir } from '../world/params.ts';
import { cabin } from './strips.ts';
import { Puffs, ORANGE, PALE } from './rescue.ts';
import { canopyOpen, type Parcel } from '../sim/parcel.ts';
import type { DropSite } from '../game/drop.ts';

const DEG = Math.PI / 180;
/** the canopy's radius and how far above the bundle it rides (m) */
const CANOPY = { radius: 3.2, above: 5.5 };

/** The cross: two planks laid on the ground, 12 m by 1.4 m, each in short pieces that follow it. */
function cross(s: DropSite): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const [dx, dz] = headingDir(s.heading);
  for (const [ax, az] of [[dx, dz], [-dz, dx]]) {
    for (let k = -3; k < 3; k++) {
      const a = (k + 0.5) * 2;
      const x = s.x + ax * a;
      const z = s.z + az * a;
      const piece = paint(box(2.05, 0.12, 1.4, 0, 0, 0), '#eeeae2', MAT.matte);
      piece.rotateY(Math.atan2(-az, ax));
      piece.translate(x, terrainHeight(x, z) + 0.08, z);
      parts.push(piece);
    }
  }
  return merge(parts);
}

/** The bundle: a canvas-wrapped box with two straps, 0.7 m, centered on its middle. */
function bundle(): THREE.BufferGeometry {
  return merge([
    paint(box(0.7, 0.55, 0.7, 0, 0, 0), '#5a5a3c', MAT.matte),
    paint(box(0.72, 0.57, 0.08, 0, 0, 0.15), '#c8a15a', MAT.matte),
    paint(box(0.72, 0.57, 0.08, 0, 0, -0.15), '#c8a15a', MAT.matte),
  ]);
}

/** The canopy and its lines, open: the bundle at the origin, the canopy CANOPY.above over it (+y). */
function canopy(): THREE.BufferGeometry {
  const R = CANOPY.radius;
  const shell = new THREE.SphereGeometry(R, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2.4).scale(1, 0.6, 1).translate(0, CANOPY.above - R * 0.6 * Math.cos(Math.PI / 2.4), 0);
  const gores = (x: number, _y: number, z: number) => ({ c: Math.floor((Math.atan2(z, x) / Math.PI + 1) * 8) % 2 ? '#e8642a' : '#f1ede4', m: MAT.matte });
  // (and its underside: the same shell a hair inside, facing in, so it is lit from below too)
  const under = shell.clone().scale(0.985, 0.985, 0.985);
  const idx = under.getIndex()!;
  for (let i = 0; i < idx.count; i += 3) {
    const a = idx.getX(i + 1);
    idx.setX(i + 1, idx.getX(i + 2));
    idx.setX(i + 2, a);
  }
  const n = under.getAttribute('normal');
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  const parts = [paint(shell, gores), paint(under, gores)];
  // the lines, from the bundle's top corners to the canopy's rim
  const rimY = CANOPY.above - R * 0.6 * Math.cos(Math.PI / 2.4);
  const rimR = R * Math.sin(Math.PI / 2.4);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const top = new THREE.Vector3(Math.cos(a) * rimR, rimY, Math.sin(a) * rimR);
    const foot = new THREE.Vector3(Math.cos(a) * 0.3, 0.3, Math.sin(a) * 0.3);
    const len = top.distanceTo(foot);
    const line = new THREE.CylinderGeometry(0.015, 0.015, len, 3).translate(0, len / 2, 0);
    line.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(foot).normalize()));
    line.translate(foot.x, foot.y, foot.z);
    parts.push(paint(line, '#2a2d31', MAT.matte));
  }
  return merge(parts);
}

/** the scene's material (one per output path, kept: see rescue.ts on disposing a compiling program) */
const materials = new Map<boolean, THREE.ShaderMaterial>();
function material(ldr: boolean): THREE.ShaderMaterial {
  let m = materials.get(ldr);
  if (!m) {
    m = planeShaderMaterial(ldr);
    // (the canopy is an open shell, seen from inside too)
    m.side = THREE.DoubleSide;
    materials.set(ldr, m);
  }
  return m;
}

interface Puff {
  x: number;
  y: number;
  z: number;
  vy: number;
  age: number;
  life: number;
  drift: number;
}

interface Shown {
  group: THREE.Group;
  bundle: THREE.Mesh;
  canopy: THREE.Mesh;
  /** down, and laid out on the ground (once: it stays as it fell) */
  laid: boolean;
}

export class DropScene {
  readonly group = new THREE.Group();
  private readonly mat: THREE.ShaderMaterial;
  private readonly statics: THREE.Mesh;
  private readonly smoke: Puffs;
  private readonly puffs: Puff[] = [];
  private smokeAcc = 0;
  private readonly bundleGeo = forShader(bundle());
  private readonly canopyGeo = forShader(canopy());
  private readonly shown = new Map<Parcel, Shown>();
  private readonly axis = new THREE.Vector3();
  private readonly air = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(readonly sites: readonly DropSite[], ldr: boolean) {
    this.mat = material(ldr);
    const parts: THREE.BufferGeometry[] = [];
    for (const s of sites) {
      parts.push(cross(s));
      // the door towards the cross (its +x side)
      parts.push(cabin(s.cabin.x, terrainHeight(s.cabin.x, s.cabin.z), s.cabin.z, Math.PI / 2 - s.cabin.facing * DEG));
    }
    this.statics = new THREE.Mesh(forShader(merge(parts)), this.mat);
    this.statics.frustumCulled = false;
    this.statics.layers.enable(1);
    this.group.add(this.statics);
    this.smoke = new Puffs(260, false, ldr);
    this.group.add(this.smoke.mesh);
  }

  /** Where a cabin's smoke comes from: beside the cross, on the side away from the cabin. */
  private smokeAt(s: DropSite): THREE.Vector3 {
    const [dx, dz] = headingDir(s.heading);
    const x = s.x + dz * 14;
    const z = s.z - dx * 14;
    return new THREE.Vector3(x, terrainHeight(x, z) + 0.4, z);
  }

  /**
   * One frame: smoke at cabin `smoking` (an index into the sites, or -1), carried by `wind` (the air
   * there), the parcels where they are, in the air `windAt` gives where each is, the windows lit in the
   * dark (`night` 0..1), all drawn for a camera at `cam`.
   */
  update(dt: number, parcels: readonly Parcel[], smoking: number, wind: THREE.Vector3, windAt: (x: number, y: number, z: number, out: THREE.Vector3) => THREE.Vector3, night: number, cam: THREE.Vector3): void {
    this.mat.uniforms.uNav.value.set(0, 0, night, 0);
    // smoke: a small pot puffing six times a second, each puff rising, then bending away with the wind:
    // a thin plume, lighter than the search's signal canister
    if (smoking >= 0 && dt > 0) {
      const from = this.smokeAt(this.sites[smoking]);
      this.smokeAcc += dt * 6;
      while (this.smokeAcc >= 1) {
        this.smokeAcc--;
        this.puffs.push({ x: from.x + (Math.random() - 0.5) * 0.4, y: from.y, z: from.z + (Math.random() - 0.5) * 0.4, vy: 2 + Math.random(), age: 0, life: 18 + Math.random() * 6, drift: 0.3 });
      }
    }
    for (const p of this.puffs) {
      p.age += dt;
      p.drift = Math.min(1, p.drift + dt * 0.3);
      p.vy += (0.8 - p.vy) * Math.min(1, dt / 5);
      p.x += wind.x * p.drift * dt;
      p.z += wind.z * p.drift * dt;
      p.y += p.vy * dt;
    }
    for (let i = this.puffs.length - 1; i >= 0; i--) if (this.puffs[i].age >= this.puffs[i].life) this.puffs.splice(i, 1);
    this.puffs.sort((a, b) => (b.x - cam.x) ** 2 + (b.y - cam.y) ** 2 + (b.z - cam.z) ** 2 - ((a.x - cam.x) ** 2 + (a.y - cam.y) ** 2 + (a.z - cam.z) ** 2));
    this.smoke.begin();
    for (const p of this.puffs.slice(Math.max(0, this.puffs.length - this.smoke.capacity))) {
      const t = p.age / p.life;
      const a = 0.32 * Math.min(1, p.age * 2) * Math.pow(1 - t, 1.5);
      const k = Math.min(1, t * 3);
      this.smoke.add(p.x, p.y, p.z, 0.6 + 7 * Math.sqrt(t), ORANGE[0] + (PALE[0] - ORANGE[0]) * k, ORANGE[1] + (PALE[1] - ORANGE[1]) * k, ORANGE[2] + (PALE[2] - ORANGE[2]) * k, a);
    }
    this.smoke.end();

    // the parcels, each in the air where it is
    const air = this.air;
    for (const p of parcels) {
      let s = this.shown.get(p);
      if (!s) {
        const group = new THREE.Group();
        const b = new THREE.Mesh(this.bundleGeo, this.mat);
        const c = new THREE.Mesh(this.canopyGeo, this.mat);
        for (const m of [b, c]) {
          m.frustumCulled = false;
          m.layers.enable(1);
        }
        group.add(b, c);
        this.group.add(group);
        s = { group, bundle: b, canopy: c, laid: false };
        this.shown.set(p, s);
      }
      s.group.position.set(p.x, p.y + 0.28, p.z);
      const open = canopyOpen(p);
      if (p.landed && s.laid) continue;
      if (p.landed || open > 0) windAt(p.x, p.y, p.z, air);
      if (p.landed) {
        // down: the bundle sits, the canopy lies collapsed flat on the ground downwind of it as the
        // wind was when it came down (laid once: the gusts after do not move it)
        s.laid = true;
        s.bundle.quaternion.identity();
        const wl = Math.hypot(air.x, air.z) || 1;
        s.canopy.quaternion.identity();
        s.canopy.rotation.set(0, Math.atan2(air.x, air.z), 0);
        s.canopy.scale.set(0.85, 0.05, 1.2);
        s.canopy.position.set((air.x / wl) * 4, -0.25, (air.z / wl) * 4);
        s.canopy.visible = true;
      } else if (open <= 0) {
        // falling free: the bundle tumbles, the canopy still packed
        s.bundle.rotation.set(p.t * 2.1, p.t * 1.3, p.t * 1.7);
        s.canopy.visible = false;
      } else {
        // under the canopy: it rides above the bundle, trailing the air the bundle moves through
        this.axis.set(air.x - p.vx, air.y - p.vy, air.z - p.vz);
        if (this.axis.lengthSq() < 1e-6) this.axis.copy(this.up);
        this.axis.normalize();
        s.canopy.quaternion.setFromUnitVectors(this.up, this.axis);
        s.bundle.quaternion.copy(s.canopy.quaternion);
        const r = 0.15 + 0.85 * open;
        s.canopy.scale.set(r, 0.4 + 0.6 * open, r);
        s.canopy.position.set(0, 0, 0);
        s.canopy.visible = true;
      }
    }
  }

  dispose(): void {
    (this.statics.geometry as THREE.BufferGeometry).dispose();
    this.bundleGeo.dispose();
    this.canopyGeo.dispose();
    this.smoke.dispose();
  }
}
