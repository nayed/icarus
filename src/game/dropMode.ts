// Supply drop: a parcel each for three cabins on the fjell with no strip near them (App.startSession
// draws them, pickDropRun). Fly to each, down its run-in into the wind, and drop (Space, in the air) so
// the parcel comes down on the white cross: it falls free, its canopy opens, and it drifts with the
// wind on the way down (the smoke at the cabin shows the wind; its gusts are gentler than elsewhere). Arcade marks where a parcel dropped
// now would come down. Graded on how near each came to its cross, and the time (gradeDrop).
import * as THREE from 'three';
import { GameMode, type ModeHud } from './gameMode.ts';
import { DROP_GUST, PASS, dropPar, type DropRun } from './drop.ts';
import { formatTime, gradeDrop, parcelScore } from './grading.ts';
import { placeInAir } from '../sim/scenarios.ts';
import { dropParcel, predictFall, predictLanding, stepParcel, type Parcel, type ParcelWorld } from '../sim/parcel.ts';
import { AIR_SPEED } from '../world/airStart.ts';
import { terrainHeight } from '../world/terrain.ts';
import { elevationDeg } from '../world/celestial.ts';
import { globals } from '../render/globals.ts';
import { DropScene } from '../render/drops.ts';
import type { Action } from '../input/controls.ts';

/** a parcel is only let go within this of the cabin being flown to (m): Space far away is a slip */
const IN_REACH = 1500;
/** given up at this many times par */
const LIMIT = 3;

export class SupplyDrop extends GameMode {
  readonly kind = 'drop' as const;
  override readonly gustiness = DROP_GUST;
  readonly run: DropRun = this.app.dropRun!;
  readonly par = dropPar(this.run);
  /** the cabin a parcel goes to next (index), or the count once all are dropped */
  next = 0;
  /** the parcels let go, with the cabin each was meant for, and where each came down (null: still falling) */
  readonly parcels: { p: Parcel; cabin: number }[] = [];
  readonly down: ({ dist: number; onWater: boolean } | null)[] = this.run.sites.map(() => null);
  private scene: DropScene | null = null;
  /** where a parcel dropped now would come down (Arcade), worked out ten times a second */
  private aimPoint: { x: number; y: number; z: number } | null = null;
  private lastAim: { x: number; y: number; z: number } | null = null;
  private predictedAt = -1;
  private endAt = -1;
  private readonly w = new THREE.Vector3();
  /** what a parcel's fall flown ahead goes by: the mean wind and the ground */
  private readonly world: ParcelWorld = { meanWind: (x, y, z, o) => this.app.env.meanWind(x, y, z, o), ground: (x, z) => terrainHeight(x, z, 6) };
  /** the air at a point now, gusts and all (the parcels' canopies trail it) */
  private readonly windAt = (x: number, y: number, z: number, out: THREE.Vector3) => this.app.env.wind(x, y, z, this.app.simTime, out);

  begin(): void {
    const app = this.app;
    // cruising toward the first cabin, gear up, flaps up
    placeInAir(app.ac, app.env, this.run.start, AIR_SPEED);
    app.controls.reset(0.62, false, 0);
    app.startFlightAt();
    this.scene = new DropScene(this.run.sites, !app.caps.floatTargets);
    app.world.scene.add(this.scene.group);
    this.say('Three cabins, a parcel each. Come in low into the wind over the cross and drop: Space.', 'info', 8);
  }

  override end(): void {
    if (!this.scene) return;
    this.app.world.scene.remove(this.scene.group);
    this.scene.dispose();
    this.scene = null;
  }

  override action(a: Action): void {
    if (a !== 'drop' || this.result || this.next >= this.run.sites.length) return;
    const ac = this.app.ac;
    // (Space is the brakes on the ground)
    if (ac.wheelsOnGround + ac.keelOnGround + ac.keelInWater > 0) return;
    const s = this.run.sites[this.next];
    if (Math.hypot(ac.pos.x - s.x, ac.pos.z - s.z) > IN_REACH) {
      this.say(`Too far from cabin ${this.next + 1} to drop`, 'warn', 2.5);
      return;
    }
    this.parcels.push({ p: dropParcel(ac.pos, ac.vel), cabin: this.next });
    this.next++;
    this.app.audio.click();
    this.say(this.next < this.run.sites.length ? `Parcel away · on to cabin ${this.next + 1}` : 'Last parcel away', 'info', 3);
  }

  override simStep(dt: number): void {
    if (this.result) return;
    const app = this.app;
    if (app.ac.crashed) {
      this.finish();
      return;
    }
    for (const f of this.parcels) {
      if (!stepParcel(f.p, dt, app.env, app.simTime)) continue;
      const s = this.run.sites[f.cabin];
      const d = { dist: Math.hypot(f.p.x - s.x, f.p.z - s.z), onWater: f.p.onWater };
      this.down[f.cabin] = d;
      const score = parcelScore(d);
      this.say(d.onWater ? `Cabin ${f.cabin + 1}: in the water` : `Cabin ${f.cabin + 1}: ${Math.round(d.dist)} m from the cross`, score >= 85 ? 'good' : score >= 30 ? 'info' : 'warn', 4);
    }
    const all = this.down.every((d) => d);
    if (all || app.simTime > this.par * LIMIT) this.finish();
  }

  private finish(): void {
    const app = this.app;
    this.endAt = app.simTime;
    // (a parcel still falling at the end, at three times par or in a crash, counts where it will come down)
    for (const f of this.parcels) {
      if (f.p.landed) continue;
      const l = predictFall(f.p, this.world);
      const s = this.run.sites[f.cabin];
      if (l.landed) this.down[f.cabin] = { dist: Math.hypot(l.x - s.x, l.z - s.z), onWater: l.onWater };
    }
    this.result = gradeDrop({ parcels: this.down, seconds: app.simTime, par: this.par, crashed: app.ac.crashed, crashReason: app.ac.crashReason });
  }

  override frame(dt: number): void {
    const app = this.app;
    if (this.scene) {
      const sun = elevationDeg(globals.uSunDir.value);
      const night = Math.min(1, Math.max(0, (4 - sun) / 6));
      // (smoke at the cabin being flown to, in the wind there; frozen while paused)
      const c = this.run.sites[Math.min(this.next, this.run.sites.length - 1)];
      app.env.wind(c.x, c.y + 10, c.z, app.simTime, this.w);
      this.scene.update(app.state === 'flying' ? dt : 0, this.parcels.map((f) => f.p), this.next < this.run.sites.length ? this.next : -1, this.w, this.windAt, night, app.world.camera.position);
    }
    // Arcade: where a parcel would come down, near the cabin being flown to
    this.aimPoint = null;
    if (app.ac.model === 'arcade' && this.next < this.run.sites.length && !this.result) {
      const s = this.run.sites[this.next];
      if (Math.hypot(app.ac.pos.x - s.x, app.ac.pos.z - s.z) < IN_REACH + 500) {
        // (ten times a second; not every frame while there is no mark)
        if (app.simTime - this.predictedAt > 0.1) {
          this.predictedAt = app.simTime;
          const p = predictLanding(app.ac.pos, app.ac.vel, this.world);
          // (no mark for a fall that never came down in the prediction: its point is in mid-air)
          this.lastAim = p.landed ? { x: p.x, y: Math.max(0, terrainHeight(p.x, p.z, 6)), z: p.z } : null;
        }
        this.aimPoint = this.lastAim;
        return;
      }
    }
    // (out of reach: worked out afresh on coming back)
    this.lastAim = null;
    this.predictedAt = -1;
  }

  hud(): ModeHud {
    const sites = this.run.sites;
    const n = sites.length;
    const s = this.next < n ? sites[this.next] : null;
    const falling = this.parcels.some((f) => !f.p.landed);
    const now = this.endAt >= 0 ? this.endAt : this.app.simTime;
    return {
      title: 'Supply drop',
      timer: formatTime(now),
      timerSub: s ? `Cabin ${this.next + 1} of ${n} · par ${formatTime(this.par).replace(/\.\d+$/, '')}` : falling ? 'Last parcel coming down' : 'All dropped',
      target: s ? { label: `CABIN ${this.next + 1}`, ...this.aim(s.x, s.y, s.z) } : undefined,
      mark: this.aimPoint ?? undefined,
      map: {
        drop: {
          sites: sites.map((c) => ({ x: c.x, z: c.z, heading: c.heading })),
          runIn: PASS.before,
          next: this.next,
          down: this.parcels.filter((f) => f.p.landed).map((f) => ({ x: f.p.x, z: f.p.z })),
        },
      },
      ...this.currentPrompt(),
    };
  }
}
