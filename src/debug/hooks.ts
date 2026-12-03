// window.__icarus: test/debug API used by the Playwright scripts (enabled with ?debug).
import * as THREE from 'three';
import type { App } from '../app.ts';
import { terrainHeight } from '../world/terrain.ts';
import { drawnHeight, vertexHeight, octavesForSpacing } from '../world/clipmap.ts';
import { terrainVertexShader, terrainPrefix } from '../render/terrainMesh.ts';
import { globals } from '../render/globals.ts';
import { FullscreenPass, passMaterial } from '../render/fullscreen.ts';
import { TERRAIN_OCTAVES, STRIPS, type StripDef } from '../world/params.ts';
import type { StartPoint, FlightSettings } from '../app.ts';
import type { CameraMode } from '../camera/cameras.ts';
import type { FlightModel, PilotInput } from '../sim/aircraft.ts';
import * as scenarios from '../sim/scenarios.ts';
import { SIM_DT } from '../sim/scenarios.ts';
import { WATER_HOME, waterAt } from '../world/waterStart.ts';
import { AIR_HOME } from '../world/airStart.ts';
import { COURSES, type CourseId } from '../game/course.ts';
import { FOUND, PATTERN, SEARCHES, type SearchId } from '../game/search.ts';
import { BEST_GLIDE } from '../game/glide.ts';
import { PASS } from '../game/drop.ts';

export interface ParityStats {
  count: number;
  maxErr: number;
  meanErr: number;
  worst: [number, number, number, number];
}

export function installDebugHooks(app: App): void {
  const w = app.world;
  let autolandHook: ((dt: number) => void) | null = null;
  let autoland: scenarios.ApproachController | null = null;
  const overrides = new Map<string, number | number[] | null>();
  w.onBeforeRender = () => {
    for (const [k, v] of overrides) {
      const u = (globals as Record<string, { value: unknown }>)[k];
      if (!u || v === null) continue;
      if (typeof v === 'number') u.value = v;
      else (u.value as { fromArray(a: number[]): void }).fromArray(v);
    }
  };
  const api = {
    get ready() {
      return app.frames > 2;
    },
    get frame() {
      return app.frames;
    },
    caps: app.caps,
    setTime(h: number) {
      app.settings.timeOfDay = h;
      w.timeOfDay = h;
    },
    setCamera(x: number, y: number, z: number, yaw: number, pitch: number, fov = 60) {
      app.setFreeCamera(x, y, z, yaw, pitch, fov);
    },
    setCameraMode(m: CameraMode) {
      app.setCameraMode(m);
    },
    /** Game sessions: 'free' | 'rings' | 'landing' | 'search' | 'glide' | 'drop'. */
    session: {
      /**
       * `where` picks a free flight's start or a landing's strip: a strip (its id), a spot on the water
       * ({ x, z, heading }) or in the air ({ x, y, z, heading }), or 'home', the classic one (the coastal
       * strip, the main fjord off it, the sea off its mouth; the mountain strip for a landing:
       * repeatable screenshots and timings); without it, one at random. For a ring run it is the
       * circuit ('home': the fjord one; without it, the last one flown); for a search the search
       * ('home': Sjarken), with `seed` pinning where they are in it; for an engine-out flight `seed`
       * pins where it starts, and for a supply run its cabins.
       */
      start(kind: 'free' | 'rings' | 'landing' | 'search' | 'glide' | 'drop', start: StartPoint = 'runway', model?: FlightModel, where?: StripDef['id'] | CourseId | SearchId | 'home' | { x: number; y?: number; z: number; heading: number }, seed?: number) {
        if (model) {
          app.settings.model = model;
          app.applySettings();
        }
        const home = where === 'home';
        const i = home ? (kind === 'landing' ? 1 : 0) : STRIPS.findIndex((s) => s.id === where);
        const spot = typeof where === 'object' ? where : undefined;
        const water = start !== 'water' ? undefined : home ? WATER_HOME : spot && { x: spot.x, z: spot.z, heading: spot.heading, water: waterAt(spot.x, spot.z) };
        const air = start !== 'air' ? undefined : home ? AIR_HOME : spot && { x: spot.x, y: spot.y ?? AIR_HOME.y, z: spot.z, heading: spot.heading };
        const course = home ? 'fjord' : COURSES.find((c) => c.id === where)?.id;
        const search = kind !== 'search' ? undefined : home ? 'boat' : SEARCHES.find((x) => x.id === where)?.id;
        app.startSession(kind, start, { strip: i >= 0 ? i : undefined, water, air, course, search, seed });
      },
      /** The ring run's circuit (id). */
      course: () => app.course,
      /** This run of the search: its id and name, circle, start, and where they are. */
      search: () => (app.searchPlan ? { id: app.searchPlan.def.id, name: app.searchPlan.def.name, area: app.searchPlan.area, start: app.searchPlan.start, spot: app.searchPlan.spot } : null),
      /** The strip a free flight from a strip or a landing uses (id). */
      startStrip: () => STRIPS[app.startStrip].id,
      /** The spot a free flight on the water uses, and its water (an index into FJORDS, or -1 for the coast). */
      waterStart: () => ({ ...(app.waterStart ?? WATER_HOME) }),
      /** The spot a free flight in the air starts from. */
      airStart: () => ({ ...(app.airStart ?? AIR_HOME) }),
      hud: () => app.session?.hud() ?? null,
      result: () => app.session?.result ?? null,
      state: () => app.state,
      gates: () => (app.session && 'gates' in app.session ? (app.session as unknown as { gates: unknown[] }).gates : null),
      /**
       * Fly the ring course with the autopilot (input override), gate by gate, `cutCorner` metres wide of
       * each; a mail run from the take-off to the landing.
       */
      autoRings(cutCorner = 0) {
        const mode = app.session as unknown as { gates: scenarios.RingGate[]; next: number; mail: scenarios.MailLegs | null };
        const p = app.ac.pos;
        const start = { x: p.x, y: mode.mail ? STRIPS[mode.mail.from].elevation + 40 : p.y, z: p.z };
        const pilot = new scenarios.RingPilot(mode.gates, start, mode.mail, cutCorner);
        const inp = { ...app.controls.input, gearDown: !!mode.mail, flapNotch: mode.mail ? 1 : 0 };
        app.inputOverride = inp;
        const prevTd = app.ac.onTouchdown;
        app.ac.onTouchdown = (t) => {
          prevTd?.(t);
          pilot.onTouchdown(t);
        };
        app.onSimStep.push(() => pilot.update(app.ac, app.env, inp, SIM_DT, mode.next));
        return true;
      },
      /**
       * Fly the search with the autopilot (input override), knowing where they are: out to the
       * landing beside them, down onto the water, and a taxi alongside.
       */
      autoSearch() {
        const plan = app.searchPlan;
        if (!plan) return false;
        const pilot = new scenarios.SearchPilot(plan.spot, PATTERN);
        const inp = { ...app.controls.input, gearDown: false, flapNotch: 0 };
        app.inputOverride = inp;
        const prevTd = app.ac.onTouchdown;
        app.ac.onTouchdown = (t) => {
          prevTd?.(t);
          pilot.onTouchdown(t);
        };
        app.onSimStep.push(() => pilot.update(app.ac, app.env, inp, SIM_DT));
        return true;
      },
      /** Where an engine-out flight starts, the landing it was placed for, and the wind it was placed in. */
      glideStart: () => (app.glideStart ? { ...app.glideStart } : null),
      /**
       * Fly the engine-out glide with the autopilot (input override), down to the landing it was
       * placed for: from the engine stopping (the cruise before it is left as it is flown), and for
       * this session only.
       */
      autoGlide() {
        const s = app.glideStart;
        const session = app.session;
        if (!s || app.sessionKind !== 'glide' || !session) return false;
        const mode = session as unknown as { failedAt: number };
        const pilot = new scenarios.GlidePilot(s.target, BEST_GLIDE);
        let inp: PilotInput | null = null;
        const prevTd = app.ac.onTouchdown;
        app.ac.onTouchdown = (t) => {
          prevTd?.(t);
          pilot.onTouchdown(t);
        };
        const hook = () => {
          // (a new session, a restart too, flies without it; a new array: this one is being walked)
          if (app.session !== session) {
            app.onSimStep = app.onSimStep.filter((f) => f !== hook);
            return;
          }
          if (mode.failedAt < 0) return;
          if (!inp) {
            inp = { ...app.controls.input };
            app.inputOverride = inp;
          }
          pilot.update(app.ac, app.env, inp, SIM_DT);
        };
        app.onSimStep.push(hook);
        return true;
      },
      /** The supply run: its start, cabins and wind, and (during it) the next cabin, the parcels, and where they came down. */
      dropRun: () => {
        const r = app.dropRun;
        if (!r) return null;
        const m = app.sessionKind === 'drop' ? (app.session as unknown as { next: number; down: unknown[]; parcels: { p: { x: number; y: number; z: number; t: number; landed: boolean } }[] }) : null;
        return {
          start: { ...r.start },
          sites: r.sites.map((s) => ({ ...s, cabin: { ...s.cabin } })),
          wind: { ...r.wind },
          next: m?.next ?? 0,
          down: m ? [...m.down] : [],
          parcels: m ? m.parcels.map(({ p }) => ({ x: p.x, y: p.y, z: p.z, t: p.t, landed: p.landed })) : [],
        };
      },
      /**
       * Fly the supply run with the autopilot (input override): to each cabin's run-in, down the pass,
       * and the drop (the mode's own, as Space) when a parcel would come down on the cross; this session only.
       */
      autoDrop() {
        const r = app.dropRun;
        const session = app.session;
        if (!r || app.sessionKind !== 'drop' || !session) return false;
        const world = { meanWind: (x: number, y: number, z: number, o: THREE.Vector3) => app.env.meanWind(x, y, z, o), ground: (x: number, z: number) => terrainHeight(x, z, 6) };
        const pilot = new scenarios.DropPilot(r.sites, PASS, world);
        const inp = { ...app.controls.input };
        app.inputOverride = inp;
        const mode = session as unknown as { next: number };
        const hook = () => {
          if (app.session !== session) {
            app.onSimStep = app.onSimStep.filter((f) => f !== hook);
            return;
          }
          pilot.update(app.ac, app.env, inp, SIM_DT, () => {
            const before = mode.next;
            session.action('drop');
            return mode.next > before;
          });
        };
        app.onSimStep.push(hook);
        return true;
      },
      /** How close a search counts them found (for scripts that fly over them). */
      found: () => ({ ...FOUND }),
      /** Land on the landing's strip with the autopilot; `hard` drives it in with a high sink rate. */
      autoLanding(hard = false) {
        // aimed a little past the mode's aim point: the flare floats the rest
        const c = new scenarios.ApproachController(STRIPS[app.startStrip], false, scenarios.landingAim(STRIPS[app.startStrip]) + 10);
        const inp = { ...app.controls.input, flapNotch: 2, gearDown: true, brake: 0 };
        app.inputOverride = inp;
        const prevTd = app.ac.onTouchdown;
        app.ac.onTouchdown = (t) => {
          prevTd?.(t);
          c.onTouchdown(t);
        };
        app.onSimStep.push(() => {
          c.update(app.ac, app.env, inp, SIM_DT);
          if (hard && c.phase === 'flare') {
            inp.pitch = -0.15;
            inp.throttle = 0;
          }
        });
        return true;
      },
    },
    flight: {
      start(p: StartPoint, model?: FlightModel) {
        if (model) {
          app.settings.model = model;
          app.applySettings();
        }
        app.startFlight(p);
        app.state = 'flying';
      },
      settings(s: Partial<FlightSettings>) {
        Object.assign(app.settings, s);
        app.applySettings();
      },
      /** Override the pilot input (null = back to the keyboard). */
      input(i: Partial<PilotInput> | null) {
        if (i === null) app.inputOverride = null;
        else app.inputOverride = { ...(app.inputOverride ?? { ...app.controls.input }), ...i };
      },
      keyboardInput: () => ({ ...app.controls.input }),
      state() {
        const t = app.telemetry;
        return { ...t, x: app.ac.pos.x, y: app.ac.pos.y, z: app.ac.pos.z, time: app.simTime, model: app.ac.model, lamp: app.lampOn, camera: app.rig.mode };
      },
      /** Synchronously advance the live simulation (no rendering). */
      advance(seconds: number) {
        const n = Math.round(seconds / SIM_DT);
        for (let i = 0; i < n; i++) app.stepSim();
        return this.state();
      },
      /** Runs a headless scripted scenario in the page (same code as the unit tests). */
      scenario(name: string, model: FlightModel) {
        const S = scenarios as unknown as Record<string, (...a: unknown[]) => unknown>;
        if (name === 'landCoastal') return scenarios.approach(model, STRIPS[0]);
        if (name === 'landMountain') return scenarios.approach(model, STRIPS[1]);
        if (name === 'landWater') return scenarios.approach(model, scenarios.WATER_LANE, 2000, true);
        return S[name](model);
      },
      /** Live autoland onto a strip (by id: 'coastal', 'mountain', 'north'…) or 'water' (renders while flying); null cancels. */
      autoland(where: StripDef['id'] | 'water' | null, dist = 2500) {
        if (autolandHook) {
          const i = app.onSimStep.indexOf(autolandHook);
          if (i >= 0) app.onSimStep.splice(i, 1);
          autolandHook = null;
        }
        if (!where) {
          app.inputOverride = null;
          return null;
        }
        const strip = where === 'water' ? scenarios.WATER_LANE : STRIPS.find((s) => s.id === where)!;
        const c = new scenarios.ApproachController(strip, where === 'water');
        c.place(app.ac, dist);
        const inp = { ...app.controls.input, flapNotch: 2, gearDown: where !== 'water', brake: 0 };
        app.inputOverride = inp;
        app.startFlightAt();
        app.state = 'flying';
        app.ac.onTouchdown = (t) => c.onTouchdown(t);
        autolandHook = () => c.update(app.ac, app.env, inp, SIM_DT);
        app.onSimStep.push(autolandHook);
        autoland = c;
        return true;
      },
      autolandResult: () => (autoland ? autoland.result(app.ac, app.env) : null),
      autolandPhase: () => autoland?.phase ?? null,
      /** Records the drawn-surface clearance and drift of the live aircraft over `seconds` (real frames). */
      surfaceProbe() {
        const pts: [number, number, number][] = [[-1.3, -2.47, 0.45], [1.3, -2.47, 0.45], [-1.3, -2.37, -3.3], [1.3, -2.37, -3.3], [-1.3, -2.16, -0.9], [1.3, -2.16, -0.9]];
        const P = new THREE.Vector3();
        let min = 1e9;
        for (const p of pts) {
          app.ac.toWorld(p, P);
          min = Math.min(min, P.y - drawnHeight(P.x, P.z, w.clip));
        }
        return { minClearance: min, x: app.ac.pos.x, y: app.ac.pos.y, z: app.ac.pos.z, qx: app.ac.q.x, qy: app.ac.q.y, qz: app.ac.q.z, qw: app.ac.q.w };
      },
    },
    setPaused(p: boolean) {
      app.paused = p;
    },
    setFixedDt(dt: number | null) {
      app.fixedDt = dt;
    },
    setAutoScale(on: boolean) {
      w.scaler.enabled = on;
      if (!on) w.scaler.scale = 1;
    },
    /** Override a shared uniform every frame (null clears the override). */
    setUniform(name: string, value: number | number[] | null) {
      overrides.set(name, value);
      if (value === null) overrides.delete(name);
    },
    /** The map image baked for the HUD and the pause screen. */
    map: {
      ready: () => !!w.map.image,
      info: () => ({ bakes: w.map.bakes, phase: w.map.phase, x0: w.map.x0, z0: w.map.z0, extent: w.map.extent, rowsPerFrame: w.map.rowsPerFrame }),
      rebake: (x: number, z: number) => w.map.rebake(x, z),
      /**
       * Samples the image on an n×n grid and compares sea and land with the CPU terrain (texels within
       * 12 m of sea level are skipped: the shoreline is blended there). Checks the bake and its orientation.
       */
      check(n = 60) {
        const m = w.map;
        if (!m.image) return null;
        const size = m.image.width;
        const cv = new OffscreenCanvas(size, size);
        const ctx = cv.getContext('2d')!;
        ctx.drawImage(m.image, 0, 0);
        const px = ctx.getImageData(0, 0, size, size).data;
        const texel = m.extent / size;
        let tested = 0;
        let agree = 0;
        const misses: [number, number, number][] = [];
        for (let j = 0; j < n; j++) {
          for (let i = 0; i < n; i++) {
            const ti = Math.floor(((i + 0.5) / n) * size);
            const tj = Math.floor(((j + 0.5) / n) * size);
            const x = m.x0 + (ti + 0.5) * texel;
            const z = m.z0 + (tj + 0.5) * texel;
            const h = terrainHeight(x, z, 7);
            if (Math.abs(h) < 12) continue;
            const o = 4 * (tj * size + ti);
            const sea = px[o] < 40 && px[o + 2] - px[o] > 15;
            tested++;
            if (sea === h < 0) agree++;
            else if (misses.length < 5) misses.push([Math.round(x), Math.round(z), Math.round(h)]);
          }
        }
        return { tested, agree: agree / Math.max(1, tested), misses };
      },
    },
    terrainHeight: (x: number, z: number, oct = TERRAIN_OCTAVES) => terrainHeight(x, z, oct),
    drawnHeight: (x: number, z: number) => drawnHeight(x, z, w.clip),
    info() {
      const i = w.renderer.info;
      return {
        calls: i.render.calls,
        triangles: i.render.triangles,
        scale: w.scaler.scale,
        size: [w.post.width, w.post.height],
        preset: w.preset.name,
        reversedZ: w.renderer.capabilities.reversedDepthBuffer,
        logDepth: w.renderer.capabilities.logarithmicDepthBuffer,
        hdr: w.caps.floatTargets,
      };
    },
    /**
     * Renders `frames` frames back to back, each followed by a GPU sync; returns ms per frame.
     * full = true runs whole app frames (simulation, cameras, HUD, audio and render).
     */
    benchmark(frames = 60, flyMps = 0, full = false) {
      const gl = w.renderer.getContext();
      const px = new Uint8Array(4);
      // readPixels forces a real GPU sync (gl.finish() does not block in Chrome)
      const sync = () => {
        w.renderer.setRenderTarget(null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      };
      const was = app.paused;
      app.paused = true;
      w.render(1 / 60);
      sync();
      const times: number[] = [];
      for (let i = 0; i < frames; i++) {
        if (flyMps) w.camera.translateZ(-flyMps / 60);
        const t0 = performance.now();
        if (full) {
          app.paused = false;
          app.frame(1 / 60);
          app.paused = true;
        } else w.render(1 / 60);
        sync();
        times.push(performance.now() - t0);
      }
      app.paused = was;
      times.sort((a, b) => a - b);
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      return { avg, p50: times[Math.floor(times.length / 2)], p95: times[Math.floor(times.length * 0.95)], ...api.info() };
    },
    /** Per-pass GPU time (ms, averaged over `frames`). */
    profile(frames = 30) {
      const was = app.paused;
      app.paused = true;
      w.profile = new Map();
      for (let i = 0; i < frames; i++) w.render(1 / 60);
      const out: Record<string, number> = {};
      for (const [k, v] of w.profile) out[k] = +(v / frames).toFixed(2);
      w.profile = null;
      app.paused = was;
      return out;
    },
    /** GLSL terrainHeight() and clipVertexHeight() at the given points vs CPU. */
    gpuTerrain(points: number[], spacing = 1) {
      const n = points.length / 2;
      const data = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        data[4 * i] = points[2 * i];
        data[4 * i + 1] = points[2 * i + 1];
      }
      const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat, THREE.FloatType);
      tex.needsUpdate = true;
      const rt = new THREE.WebGLRenderTarget(n, 1, { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false });
      const mat = passMaterial(
        terrainPrefix() +
          /* glsl */ `
          uniform sampler2D uPts;
          uniform float uS;
          out vec4 fragColor;
          void main() {
            vec2 p = texelFetch(uPts, ivec2(gl_FragCoord.xy), 0).xy;
            fragColor = vec4(terrainHeight(p, TERRAIN_OCTAVES), clipVertexHeight(p, uS), terrainHeight(p, octavesForSpacing(uS)), 1.0);
          }`,
        { uPts: { value: tex }, uS: { value: spacing }, uClipCenter: w.terrain.uniforms.uClipCenter, uClipM: w.terrain.uniforms.uClipM },
      );
      new FullscreenPass(mat).render(w.renderer, rt);
      const out = new Float32Array(n * 4);
      w.renderer.readRenderTargetPixels(rt, 0, 0, n, 1, out);
      let maxFn = 0;
      let maxV = 0;
      for (let i = 0; i < n; i++) {
        const x = points[2 * i], z = points[2 * i + 1];
        maxFn = Math.max(maxFn, Math.abs(out[4 * i] - terrainHeight(x, z, TERRAIN_OCTAVES)));
        maxFn = Math.max(maxFn, Math.abs(out[4 * i + 2] - terrainHeight(x, z, octavesForSpacing(spacing))));
        maxV = Math.max(maxV, Math.abs(out[4 * i + 1] - vertexHeight(x, z, spacing, w.clip)));
      }
      rt.dispose();
      tex.dispose();
      mat.dispose();
      return { maxFunctionErr: maxFn, maxVertexErr: maxV, sample: Array.from(out.slice(0, 8)) };
    },
    /** Rasterises the real clipmap meshes from above and compares every pixel with drawnHeight(). */
    rasterParity(cx: number, cz: number, extent: number, size = 512): ParityStats {
      const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType, format: THREE.RGBAFormat });
      const cam = new THREE.OrthographicCamera(-extent / 2, extent / 2, extent / 2, -extent / 2, 1, 12000);
      cam.position.set(cx, 6000, cz);
      cam.up.set(0, 0, -1);
      cam.lookAt(cx, 0, cz);
      cam.updateMatrixWorld();
      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: terrainVertexShader(),
        fragmentShader: /* glsl */ `
          in vec3 vWorld; in vec3 vNormal; in float vMorph;
          out vec4 fragColor;
          #include <logdepthbuf_pars_fragment>
          void main() {
            #include <logdepthbuf_fragment>
            fragColor = vec4(vWorld, 1.0);
          }`,
        uniforms: { ...globals, ...w.terrain.uniforms },
        defines: { ...w.terrain.defines },
      });
      const scene = new THREE.Scene();
      scene.overrideMaterial = mat;
      const saved = { pos: globals.uCamPosF.value.clone(), rot: globals.uViewRot.value.clone() };
      globals.uCamPosF.value.set(Math.fround(cx), Math.fround(6000), Math.fround(cz));
      globals.uViewRot.value.extractRotation(cam.matrixWorldInverse);
      const parent = w.terrain.group.parent;
      scene.add(w.terrain.group);
      w.renderer.setRenderTarget(rt);
      w.renderer.setClearColor(0x000000, 0);
      w.renderer.clear(true, true, false);
      w.renderer.render(scene, cam);
      w.renderer.setClearColor(0x000000, 1);
      parent?.add(w.terrain.group);
      globals.uCamPosF.value.copy(saved.pos);
      globals.uViewRot.value.copy(saved.rot);
      const px = new Float32Array(size * size * 4);
      w.renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
      rt.dispose();
      mat.dispose();
      let count = 0, maxErr = 0, sum = 0;
      let worst: [number, number, number, number] = [0, 0, 0, 0];
      for (let i = 0; i < size * size; i++) {
        if (px[4 * i + 3] < 0.5) continue;
        const x = px[4 * i], y = px[4 * i + 1], z = px[4 * i + 2];
        const e = Math.abs(drawnHeight(x, z, w.clip) - y);
        count++;
        sum += e;
        if (e > maxErr) {
          maxErr = e;
          worst = [x, z, y, drawnHeight(x, z, w.clip)];
        }
      }
      return { count, maxErr, meanErr: sum / Math.max(1, count), worst };
    },
  };
  (window as unknown as { __icarus: typeof api }).__icarus = api;
}
