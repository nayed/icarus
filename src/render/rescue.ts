// The search's scene: the lost (a fishing boat, a kayak and its paddler, hikers with their tent on a
// shore), procedural and lit like the aircraft, and their signals: orange smoke by day, a red
// parachute flare in the dark. The signals are camera-facing puffs, moved on the CPU each frame:
// smoke drifts and spreads with the wind; the flare rockets up, then hangs under its parachute,
// burning, drifting and sinking slowly, with a smoke trail.
import * as THREE from 'three';
import { paint, merge, box, loft, MAT } from '../plane/geometry.ts';
import { planeShaderMaterial, forShader } from '../plane/material.ts';
import { globals, GLOBALS_GLSL } from './globals.ts';
import { ATMOSPHERE_GLSL, SKYVIEW_SAMPLE_GLSL } from './atmosphere.ts';
import { OUTPUT_GLSL } from './post.ts';
import { terrainHeight } from '../world/terrain.ts';
import type { SearchSpot } from '../game/search.ts';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------- the lost

/** A Norwegian sjark, 9 m: white hull with a red rail, a wheelhouse aft, a mast with a light. Bow towards -z, waterline at 0. */
function boat(): THREE.BufferGeometry {
  const hull = loft([
    { z: -4.6, w: 0.05, h: 0.75, y: 0.75, e: 2.4 },
    { z: -3.6, w: 0.85, h: 0.8, y: 0.5, e: 2.4 },
    { z: -1.6, w: 1.4, h: 0.75, y: 0.4, e: 2.6 },
    { z: 1.6, w: 1.45, h: 0.72, y: 0.4, e: 2.6 },
    { z: 3.9, w: 1.25, h: 0.66, y: 0.45, e: 2.8 },
    { z: 4.4, w: 1.05, h: 0.6, y: 0.5, e: 3 },
  ], 20);
  const parts = [
    paint(hull, (_x, y) => ({ c: y > 0.95 ? '#a8281c' : y < 0.06 ? '#30383d' : '#e8e4db', m: MAT.paint })),
    // deck, wheelhouse with dark windows, its roof
    paint(box(2.5, 0.08, 7.2, 0, 1.0, 0), '#8a7a62', MAT.matte),
    paint(box(1.7, 1.5, 1.9, 0, 1.78, 2.3), '#eeeae2', MAT.paint),
    paint(box(1.72, 0.55, 0.05, 0, 2.15, 1.34), '#1c2328', MAT.glass),
    paint(box(0.05, 0.5, 1.2, 0.86, 2.15, 2.3), '#1c2328', MAT.glass),
    paint(box(0.05, 0.5, 1.2, -0.86, 2.15, 2.3), '#1c2328', MAT.glass),
    paint(box(1.9, 0.1, 2.1, 0, 2.58, 2.3), '#a8281c', MAT.paint),
    // mast and its white light, a crate and the skipper in an orange coat
    paint(new THREE.CylinderGeometry(0.05, 0.07, 4.2, 6).translate(0, 3.1, -1.8), '#d8d4cc', MAT.metal),
    paint(new THREE.SphereGeometry(0.16, 8, 6).translate(0, 5.25, -1.8), '#ffffff', MAT.navWhite),
    paint(box(0.9, 0.5, 0.7, -0.5, 1.29, -0.6), '#3d6f8f', MAT.matte),
    paint(new THREE.CylinderGeometry(0.2, 0.22, 0.75, 8).translate(0.45, 1.42, 0.6), '#f26a1b', MAT.matte),
    paint(new THREE.SphereGeometry(0.13, 8, 6).translate(0.45, 1.93, 0.6), '#2b2622', MAT.matte),
  ];
  return merge(parts);
}

/** A sea kayak, 5.2 m, yellow, with its paddler in an orange vest. Bow towards -z, waterline at 0. */
function kayak(): THREE.BufferGeometry {
  const hull = loft([
    { z: -2.6, w: 0.02, h: 0.1, y: 0.16, e: 2 },
    { z: -1.7, w: 0.23, h: 0.15, y: 0.1, e: 2.2 },
    { z: 0, w: 0.31, h: 0.17, y: 0.08, e: 2.4 },
    { z: 1.7, w: 0.23, h: 0.15, y: 0.1, e: 2.2 },
    { z: 2.6, w: 0.02, h: 0.1, y: 0.17, e: 2 },
  ], 16);
  const parts = [
    paint(hull, (_x, y) => ({ c: y > 0.2 ? '#f2c230' : '#e0a91c', m: MAT.paint })),
    paint(new THREE.CylinderGeometry(0.17, 0.2, 0.55, 8).translate(0, 0.5, 0.25), '#f26a1b', MAT.matte),
    paint(new THREE.SphereGeometry(0.11, 8, 6).translate(0, 0.9, 0.25), '#c43b2a', MAT.matte),
    // the paddle across the cockpit, a blade at each end
    paint(new THREE.CylinderGeometry(0.02, 0.02, 2.2, 5).rotateZ(Math.PI / 2).rotateY(0.25).translate(0, 0.62, 0.15), '#2a2d31', MAT.matte),
    paint(box(0.42, 0.02, 0.17, 1.05, 0.62, -0.1), '#2a2d31', MAT.matte),
    paint(box(0.42, 0.02, 0.17, -1.05, 0.62, 0.4), '#2a2d31', MAT.matte),
  ];
  return merge(parts);
}

/** A dome tent, orange, with a lantern glowing at its door (towards -z); the ground at 0. */
function tent(): THREE.BufferGeometry {
  const parts = [
    paint(new THREE.SphereGeometry(1, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.3, 1.15, 1.1), (_x, _y, z) => ({ c: z < -0.85 ? '#9c3a17' : '#e8642a', m: MAT.matte })),
    paint(new THREE.SphereGeometry(0.07, 6, 5).translate(0.55, 0.3, -1.25), '#ffffff', MAT.navWhite),
    // packs beside it
    paint(box(0.4, 0.6, 0.3, 1.6, 0.3, 0.3), '#2f5d46', MAT.matte),
    paint(box(0.4, 0.55, 0.3, 1.65, 0.28, -0.2), '#384a6b', MAT.matte),
  ];
  return merge(parts);
}

/** A hiker standing, 1.8 m, in a red jacket, a headlamp on; facing -z, the ground at 0. */
function hiker(): THREE.BufferGeometry {
  return merge([
    paint(new THREE.CylinderGeometry(0.1, 0.12, 0.85, 6).translate(0, 0.43, 0), '#2a2d31', MAT.matte),
    paint(new THREE.CylinderGeometry(0.19, 0.17, 0.65, 8).translate(0, 1.18, 0), '#c43b2a', MAT.matte),
    paint(new THREE.SphereGeometry(0.12, 8, 6).translate(0, 1.66, 0), '#d9a684', MAT.matte),
    paint(new THREE.SphereGeometry(0.04, 6, 4).translate(0, 1.7, -0.12), '#ffffff', MAT.navWhite),
    // an arm raised, waving
    paint(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 5).rotateZ(-0.5).translate(0.3, 1.65, 0), '#c43b2a', MAT.matte),
  ]);
}

// ---------------------------------------------------------------- puffs

const PUFF_VERT = /* glsl */ `
in vec4 iPos;
in vec4 iCol;
uniform vec3 uCamPosF;
uniform mat4 uViewRot;
uniform float uPixelAngle;
out vec2 vUv;
out vec4 vCol;
out vec3 vWorld;
out float vSeed;
#include <logdepthbuf_pars_vertex>
void main() {
  vUv = position.xy * 2.0;
  vCol = iCol;
  vWorld = iPos.xyz;
  vSeed = fract(iPos.x * 0.137 + iPos.z * 0.071);
  vec4 view = uViewRot * vec4(iPos.xyz - uCamPosF, 1.0);
  float size = iPos.w;
#ifdef GLOW
  // never smaller than 40 pixels across its halo: a flare stays a bright point far away
  size = max(size, 40.0 * length(iPos.xyz - uCamPosF) * uPixelAngle);
#endif
  view.xy += position.xy * 2.0 * size;
  gl_Position = projectionMatrix * view;
  #include <icarus_logdepth_vertex>
}
`;
const PUFF_FRAG = /* glsl */ `
in vec2 vUv;
in vec4 vCol;
in vec3 vWorld;
in float vSeed;
out vec4 fragColor;
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
#ifdef GLOW
  // a burning flare: a white-hot point in a red core, and a faint halo fading out at the edge, its
  // light dimmed by the haze on the way (the bloom does the rest)
  float red = exp(-r2 * 60.0) + 0.05 * exp(-r2 * 3.0) * (1.0 - r2) * (1.0 - r2);
  float hot = exp(-r2 * 500.0);
#ifdef DEPTH_ONLY
  if (red < 0.2) discard;
  fragColor = vec4(0.0);
#else
  vec3 col = (vCol.rgb * red + vec3(0.6, 0.3, 0.2) * vCol.r * hot) * vCol.a;
  // (alpha 1: three's additive blending scales the color by it)
  fragColor = vec4(finalOutput(col * fogTransmittance(uCamPosF, vWorld)).rgb, 1.0);
#endif
#else
  // smoke: soft and lumpy, lit by the sky and the sun or moon
  float lump = 0.72 + 0.28 * sin(vUv.x * 4.1 + vSeed * 40.0) * sin(vUv.y * 3.3 + vSeed * 23.0);
  float a = (1.0 - r2) * (1.0 - r2) * lump * vCol.a;
#ifdef DEPTH_ONLY
  if (a < 0.5) discard;
  fragColor = vec4(0.0);
  return;
#endif
  vec3 lit = vCol.rgb * ((uSunColor + uMoonColor) * 0.6 / PI + envDiffuse(vec3(0.0, 1.0, 0.0)) * 0.75);
  fragColor = vec4(finalOutput(applyFog(lit, uCamPosF, vWorld)).rgb, a);
#endif
}
`;

/**
 * The scene's materials, made once and kept: every search draws the same few, and disposing one whose
 * shader is still compiling (in parallel, KHR_parallel_shader_compile) leaves three asking WebGL about a
 * deleted program.
 */
const materials = new Map<string, THREE.ShaderMaterial>();
function shared(key: string, make: () => THREE.ShaderMaterial): THREE.ShaderMaterial {
  let m = materials.get(key);
  if (!m) {
    m = make();
    materials.set(key, m);
  }
  return m;
}

/**
 * A pool of camera-facing puffs: position and size (m), color and alpha, set each frame. A depth-only
 * twin drawn right after them marks where they are dense (the flare's core, thick smoke): the cloud
 * pass marches each pixel's ray only up to the scene's depth, and without it would draw clouds far
 * behind a signal over it.
 */
export class Puffs {
  readonly mesh: THREE.Mesh;
  private readonly depth: THREE.Mesh;
  count = 0;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly geo: THREE.InstancedBufferGeometry;

  constructor(readonly capacity: number, glow: boolean, ldr: boolean) {
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('position', base.getAttribute('position'));
    this.pos = new Float32Array(capacity * 4);
    this.col = new Float32Array(capacity * 4);
    this.geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.pos, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('iCol', new THREE.InstancedBufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.instanceCount = 0;
    const defines: Record<string, string> = {};
    if (glow) defines.GLOW = '';
    if (ldr) defines.LDR_OUTPUT = '';
    const material = (depthOnly: boolean) => shared(`puff ${glow} ${depthOnly} ${ldr}`, () => new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PUFF_VERT,
      fragmentShader: ATMOSPHERE_GLSL + SKYVIEW_SAMPLE_GLSL + GLOBALS_GLSL + OUTPUT_GLSL + PUFF_FRAG,
      uniforms: { ...globals },
      defines: depthOnly ? { ...defines, DEPTH_ONLY: '' } : defines,
      transparent: true,
      depthWrite: depthOnly,
      colorWrite: !depthOnly,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.mesh = new THREE.Mesh(this.geo, material(false));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = glow ? 710 : 690;
    this.mesh.layers.enable(1);
    this.depth = new THREE.Mesh(this.geo, material(true));
    this.depth.frustumCulled = false;
    this.depth.renderOrder = this.mesh.renderOrder + 1;
    this.mesh.add(this.depth);
  }

  begin(): void {
    this.count = 0;
  }

  add(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number): void {
    if (this.count >= this.capacity) return;
    const o = this.count * 4;
    this.pos[o] = x;
    this.pos[o + 1] = y;
    this.pos[o + 2] = z;
    this.pos[o + 3] = size;
    this.col[o] = r;
    this.col[o + 1] = g;
    this.col[o + 2] = b;
    this.col[o + 3] = a;
    this.count++;
  }

  end(): void {
    this.geo.instanceCount = this.count;
    (this.geo.getAttribute('iPos') as THREE.InstancedBufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('iCol') as THREE.InstancedBufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
  }
}

interface Puff {
  x: number;
  y: number;
  z: number;
  vy: number;
  age: number;
  life: number;
  /** size at birth and at the end (m) */
  s0: number;
  s1: number;
  /** color at birth and at the end, and peak alpha */
  c0: readonly [number, number, number];
  c1: readonly [number, number, number];
  a: number;
  /** how much the wind carries it (0..1) */
  drift: number;
}

/** orange smoke, fresh and thinned out; a flare's gray trail */
export const ORANGE = [1, 0.3, 0.03] as const;
export const PALE = [0.95, 0.56, 0.36] as const;
const TRAIL = [0.85, 0.8, 0.78] as const;

/** A smoke canister burns this long (s), a flare this long. */
export const SMOKE_BURN = 60;
export const FLARE_BURN = 38;

interface Flare {
  x: number;
  y: number;
  z: number;
  vy: number;
  age: number;
  /** the parachute is open (past the top of the climb) */
  hanging: boolean;
}

// ---------------------------------------------------------------- the scene

/** Lifts the floating ones with the waves: the water's height and slope at (x, z). */
export type WaterAt = (x: number, z: number) => number;

export class RescueScene {
  readonly group = new THREE.Group();
  private readonly mat: THREE.ShaderMaterial;
  private readonly lost: THREE.Mesh;
  private readonly person: THREE.Mesh | null = null;
  private readonly smoke: Puffs;
  private readonly glow: Puffs;
  private readonly puffs: Puff[] = [];
  private flare: Flare | null = null;
  /** the smoke canister: seconds left to burn */
  private smokeLeft = 0;
  private smokeAcc = 0;
  private trailAcc = 0;
  /** where signals come from */
  private readonly from = new THREE.Vector3();
  private readonly floating: boolean;

  constructor(readonly spot: SearchSpot, ldr: boolean) {
    this.mat = shared(`lost ${ldr}`, () => planeShaderMaterial(ldr));
    this.floating = spot.lost !== 'tent';
    const geo = spot.lost === 'boat' ? boat() : spot.lost === 'kayak' ? kayak() : tent();
    this.lost = new THREE.Mesh(forShader(geo), this.mat);
    this.lost.frustumCulled = false;
    this.lost.layers.enable(1);
    this.lost.rotation.order = 'YXZ';
    this.lost.rotation.y = -spot.facing * DEG;
    this.group.add(this.lost);
    if (spot.lost === 'tent') {
      this.lost.position.set(spot.x, terrainHeight(spot.x, spot.z), spot.z);
      // the one who can walk waits at the waterline below the tent, facing the water
      const p = this.waterline(spot);
      this.person = new THREE.Mesh(forShader(hiker()), this.mat);
      this.person.position.set(p.x, Math.max(terrainHeight(p.x, p.z), 0), p.z);
      this.person.rotation.y = -spot.facing * DEG;
      this.person.frustumCulled = false;
      this.person.layers.enable(1);
      this.group.add(this.person);
    }
    this.smoke = new Puffs(420, false, ldr);
    this.glow = new Puffs(2, true, ldr);
    this.group.add(this.smoke.mesh, this.glow.mesh);
  }

  /** The point on the way from the tent to the pickup where the land meets the water. */
  private waterline(s: SearchSpot): { x: number; z: number } {
    const d = Math.hypot(s.pickup.x - s.x, s.pickup.z - s.z);
    for (let t = 0; t <= d; t += 1) {
      const x = s.x + ((s.pickup.x - s.x) * t) / d;
      const z = s.z + ((s.pickup.z - s.z) * t) / d;
      if (terrainHeight(x, z) < 0.4) return { x, z };
    }
    return { x: s.pickup.x, z: s.pickup.z };
  }

  /** A signal is burning (smoke still coming, or the flare still alight). */
  get signalling(): boolean {
    return this.smokeLeft > 0 || !!this.flare;
  }

  /** Lights a smoke canister, or fires a flare. */
  signal(kind: 'smoke' | 'flare'): void {
    if (kind === 'smoke') this.smokeLeft = SMOKE_BURN;
    else this.flare = { x: this.from.x, y: this.from.y + 1.5, z: this.from.z, vy: 62, age: 0, hanging: false };
  }

  /**
   * One frame: the lost ride the waves, the lights come on in the dark (`night` 0..1), the signals
   * move with the wind (m/s, the air's velocity) and are drawn for a camera at `cam`.
   */
  update(dt: number, water: WaterAt, wind: THREE.Vector3, night: number, exposure: number, cam: THREE.Vector3): void {
    const s = this.spot;
    if (this.floating) {
      // heave, pitch and roll from the water under the bow, stern and sides
      const len = s.lost === 'boat' ? 4 : 2.4;
      const f = [Math.sin(s.facing * DEG), -Math.cos(s.facing * DEG)];
      const bow = water(s.x + f[0] * len, s.z + f[1] * len);
      const stern = water(s.x - f[0] * len, s.z - f[1] * len);
      const port = water(s.x + f[1] * 1.2, s.z - f[0] * 1.2);
      const stbd = water(s.x - f[1] * 1.2, s.z + f[0] * 1.2);
      this.lost.position.set(s.x, (bow + stern + port + stbd) / 4 - (s.lost === 'boat' ? 0.25 : 0.05), s.z);
      this.lost.rotation.x = Math.atan2(bow - stern, 2 * len);
      this.lost.rotation.z = Math.atan2(stbd - port, 2.4) * 0.8;
      this.from.set(s.x, this.lost.position.y + (s.lost === 'boat' ? 1.2 : 0.4), s.z);
    } else if (this.person) this.from.copy(this.person.position).setY(this.person.position.y + 1.2);
    // lights: the boat's masthead, the tent's lantern, the headlamp, at dusk and at night
    this.mat.uniforms.uNav.value.set(0, 0, night, 0);

    // smoke: a canister puffs eight times a second, each puff rising hot, then bending away with the
    // wind, spreading and thinning: a plume some 80 m high over a minute
    if (this.smokeLeft > 0) {
      this.smokeLeft -= dt;
      this.smokeAcc += dt * 8;
      while (this.smokeAcc >= 1) {
        this.smokeAcc--;
        this.puffs.push({ x: this.from.x + (Math.random() - 0.5) * 0.6, y: this.from.y, z: this.from.z + (Math.random() - 0.5) * 0.6, vy: 5 + Math.random() * 2, age: 0, life: 35 + Math.random() * 10, s0: 1, s1: 22 + Math.random() * 8, c0: ORANGE, c1: PALE, a: 0.92, drift: 0.2 });
      }
    }
    // the flare: up on its rocket (slowing against gravity and drag), then under its parachute
    const fl = this.flare;
    if (fl) {
      fl.age += dt;
      if (!fl.hanging) {
        fl.vy -= (9.8 + 0.0025 * fl.vy * fl.vy) * dt;
        if (fl.vy <= 0) fl.hanging = true;
        // its trail, thick while it climbs
        this.trailAcc += dt * 30;
        while (this.trailAcc >= 1) {
          this.trailAcc--;
          this.puffs.push({ x: fl.x, y: fl.y, z: fl.z, vy: 0, age: 0, life: 10 + Math.random() * 4, s0: 0.8, s1: 5, c0: TRAIL, c1: TRAIL, a: 0.3, drift: 1 });
        }
      } else {
        fl.vy = -3.2;
        fl.x += wind.x * dt;
        fl.z += wind.z * dt;
      }
      fl.y += fl.vy * dt;
      if (fl.age > FLARE_BURN || fl.y < this.from.y) this.flare = null;
    }
    for (const p of this.puffs) {
      p.age += dt;
      // the wind takes a rising puff within a few seconds; it rises slower as it cools
      p.drift = Math.min(1, p.drift + dt * 0.25);
      p.vy += (1.2 - p.vy) * Math.min(1, dt / 6);
      p.x += wind.x * p.drift * dt;
      p.z += wind.z * p.drift * dt;
      p.y += p.vy * dt;
    }
    for (let i = this.puffs.length - 1; i >= 0; i--) if (this.puffs[i].age >= this.puffs[i].life) this.puffs.splice(i, 1);

    // draw: the smoke far to near
    this.puffs.sort((a, b) => (b.x - cam.x) ** 2 + (b.y - cam.y) ** 2 + (b.z - cam.z) ** 2 - ((a.x - cam.x) ** 2 + (a.y - cam.y) ** 2 + (a.z - cam.z) ** 2));
    this.smoke.begin();
    // past the pool's capacity, leave out the farthest (the list runs far to near)
    for (const p of this.puffs.slice(Math.max(0, this.puffs.length - this.smoke.capacity))) {
      const t = p.age / p.life;
      const a = p.a * Math.min(1, p.age * 2) * Math.pow(1 - t, 1.2);
      // orange fresh from the canister, paler as it thins
      const k = Math.min(1, t * 1.5);
      const [r0, g0, b0] = p.c0;
      const [r1, g1, b1] = p.c1;
      this.smoke.add(p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * Math.sqrt(t), r0 + (r1 - r0) * k, g0 + (g1 - g0) * k, b0 + (b1 - b0) * k, a);
    }
    this.smoke.end();
    this.glow.begin();
    if (fl) {
      // bright against the dusk and the night, but not so bright it washes out to white; it flickers,
      // and dies away in its last seconds
      const flicker = 0.82 + 0.18 * Math.sin(fl.age * 31) * Math.sin(fl.age * 17.3 + 1);
      const fade = Math.min(1, (FLARE_BURN - fl.age) / 2.5);
      const k = 12 * Math.min(4, Math.max(1, exposure / 300)) * flicker * fade;
      this.glow.add(fl.x, fl.y, fl.z, 30, k, 0.07 * k, 0.03 * k, 1);
    }
    this.glow.end();
  }

  dispose(): void {
    this.lost.geometry.dispose();
    this.person?.geometry.dispose();
    this.smoke.dispose();
    this.glow.dispose();
  }
}
