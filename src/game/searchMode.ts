// The search: fly to the circle, find the lost (they signal when they hear the engine: orange smoke by
// day, a red flare in the dark), fly over them, then land on the water and taxi alongside to pick
// them up. Timed from the start to the pickup, and graded with the touchdown before it (gradeSearch).
// The search itself (its circle, start, time and wind, and where in the circle they are this time)
// is drawn by App.startSession (planSearch).
import { GameMode, type ModeHud } from './gameMode.ts';
import { FOUND, HEAR, PICKUP, searchPar, type SearchPlan } from './search.ts';
import { formatTime, gradeSearch } from './grading.ts';
import { bestRun, recordRun } from './records.ts';
import { RescueScene, FLARE_BURN, SMOKE_BURN } from '../render/rescue.ts';
import { placeInAir } from '../sim/scenarios.ts';
import { AIR_SPEED } from '../world/airStart.ts';
import { terrainHeight } from '../world/terrain.ts';
import { elevationDeg } from '../world/celestial.ts';
import { globals } from '../render/globals.ts';
import type { Touchdown } from '../sim/aircraft.ts';

/** given up at this many times par */
const LIMIT = 3;
/** after a signal has burnt out, the next one no sooner than this (s), if they still hear the engine */
const SIGNAL_GAP = 15;
/** a touchdown after less than this long in the air (s) is a bounce of the same landing (or a skip off the swell) */
const BOUNCE = 4;
/** what the HUD calls them once found */
const LABEL = { boat: 'BOAT', kayak: 'KAYAK', tent: 'HIKERS' } as const;

export class Search extends GameMode {
  readonly kind = 'search' as const;
  readonly plan: SearchPlan = this.app.searchPlan!;
  readonly par = searchPar(this.plan.area, this.plan.start);
  /** when they first heard the engine, were found (flown over, or reached on the water), picked up (s), or -1 */
  heardAt = -1;
  foundAt = -1;
  pickedAt = -1;
  private scene: RescueScene | null = null;
  /** their height: the water, or the ground at the tent */
  private readonly lostY = this.plan.spot.lost === 'tent' ? Math.max(0, terrainHeight(this.plan.spot.x, this.plan.spot.z)) : 0;
  /** a signal about to go up, and when the next may */
  private signalAt = -1;
  private nextSignal = 0;
  /** the last touchdown on the water, and its bounces */
  private td: Touchdown | null = null;
  private bounces = 0;
  private alongside = 0;
  private inArea = false;
  private toldTaxi = false;

  begin(): void {
    const app = this.app;
    const { def, start } = this.plan;
    // a search is flown in its own time of day and wind (Ukjent: the menu's)
    if (!def.random) {
      Object.assign(app.settings, { timeOfDay: def.time, windFrom: def.wind.from, windSpeed: def.wind.speed });
      app.applySettings();
    }
    // in the air, gear up for the water
    placeInAir(app.ac, app.env, start, AIR_SPEED);
    app.controls.reset(0.62, false, 0);
    app.startFlightAt();
    app.ac.onTouchdown = (t) => this.touchdown(t);
    this.scene = new RescueScene(this.plan.spot, !app.caps.floatTargets);
    app.world.scene.add(this.scene.group);
    this.say('Find them in the circle. Fly low: they signal when they hear you.', 'info', 7);
  }

  override end(): void {
    if (!this.scene) return;
    this.app.world.scene.remove(this.scene.group);
    this.scene.dispose();
    this.scene = null;
  }

  /** Dark enough for a flare rather than smoke. */
  private get dark(): boolean {
    return elevationDeg(globals.uSunDir.value) < 3;
  }

  private touchdown(t: Touchdown): void {
    if (!t.onWater) return;
    if (this.td && this.app.ac.airborneTime < BOUNCE) this.bounces++;
    else {
      this.td = t;
      this.bounces = 0;
    }
    const fpm = Math.round(t.sinkRate * 196.85);
    this.say(`Touchdown ${fpm} fpm${t.gearDown ? ' · GEAR DOWN' : ''}`, fpm < 350 ? 'good' : fpm < 700 ? 'info' : 'warn', 3);
  }

  override simStep(dt: number): void {
    if (this.result) return;
    const app = this.app;
    const ac = app.ac;
    const now = app.simTime;
    if (ac.crashed) {
      this.finish();
      return;
    }
    const { area, spot } = this.plan;
    const inArea = Math.hypot(ac.pos.x - area.x, ac.pos.z - area.z) < area.r;
    if (inArea && !this.inArea && this.foundAt < 0) this.say('The search area. Low and slow: listen for them.', 'info', 4);
    this.inArea = inArea;
    // they hear the engine: a moment to get the signal out, then smoke or a flare
    const dist = Math.hypot(ac.pos.x - spot.x, ac.pos.y - this.lostY, ac.pos.z - spot.z);
    if (this.foundAt < 0 && dist < HEAR && this.signalAt < 0 && now >= this.nextSignal && !this.scene?.signalling) {
      this.signalAt = now + (this.heardAt < 0 ? 3 : 1);
      if (this.heardAt < 0) this.heardAt = now;
    }
    if (this.signalAt >= 0 && now >= this.signalAt) {
      this.signalAt = -1;
      const flare = this.dark;
      this.scene?.signal(flare ? 'flare' : 'smoke');
      this.nextSignal = now + (flare ? FLARE_BURN : SMOKE_BURN) + SIGNAL_GAP;
      const clock = ((Math.round(this.aim(spot.x, this.lostY, spot.z).bearing / 30) + 11) % 12) + 1;
      if (this.foundAt < 0) this.say(`${flare ? 'A flare' : 'Orange smoke'} at ${clock} o'clock`, 'good', 5);
    }
    // found: flown over them
    if (this.foundAt < 0 && Math.hypot(ac.pos.x - spot.x, ac.pos.z - spot.z) < FOUND.radius && ac.pos.y - this.lostY < FOUND.height) this.found();
    // picked up: alongside on the water, slowly, for a second
    const afloat = ac.keelInWater > 0 && ac.wheelsOnGround === 0;
    const toPickup = Math.hypot(ac.pos.x - spot.pickup.x, ac.pos.z - spot.pickup.z);
    const slow = Math.hypot(ac.vel.x, ac.vel.z) < PICKUP.speed;
    this.alongside = afloat && slow && toPickup < PICKUP.radius ? this.alongside + dt : 0;
    if (this.alongside > 1) {
      if (this.foundAt < 0) this.found();
      this.pickedAt = now;
      app.audio.chime();
      this.finish();
      return;
    }
    if (this.foundAt >= 0 && afloat && toPickup < 300 && !this.toldTaxi) {
      this.toldTaxi = true;
      this.say('Taxi alongside, slowly: idle as you close in.', 'info', 5);
    }
    if (now > this.par * LIMIT) this.finish();
  }

  private found(): void {
    this.foundAt = this.app.simTime;
    this.app.audio.chime();
    this.say(`Found them · ${formatTime(this.foundAt).replace(/\.\d+$/, '')}. Land on the water and taxi alongside.`, 'good', 6);
  }

  private finish(): void {
    const app = this.app;
    const picked = this.pickedAt >= 0;
    const time = picked ? this.pickedAt : app.simTime;
    const { def } = this.plan;
    const r = gradeSearch({
      search: def.name,
      time,
      foundAt: this.foundAt,
      pickedUp: picked,
      par: this.par,
      sinkRate: this.td?.sinkRate ?? 0,
      bank: this.td?.bank ?? 0,
      bounces: this.bounces,
      crashed: app.ac.crashed,
      crashReason: app.ac.crashReason,
    });
    // the search's best run in this browser (Ukjent, different every time, keeps none)
    if (!def.random) {
      const key = `search.${def.id}`;
      const isNew = recordRun(key, { score: r.score, grade: r.grade, seconds: time, model: app.settings.model }, r.success);
      const best = bestRun(key);
      if (best) r.best = { seconds: best.seconds, grade: best.grade, isNew };
    }
    this.result = r;
  }

  override frame(dt: number): void {
    this.gearAdvice();
    const app = this.app;
    if (!this.scene) return;
    // the boat's light, the lantern and the headlamp come on as the light goes
    const sun = elevationDeg(globals.uSunDir.value);
    const night = Math.min(1, Math.max(0, (4 - sun) / 6));
    // (frozen while paused)
    this.scene.update(app.state === 'flying' ? dt : 0, (x, z) => app.env.waterHeight(x, z, app.world.waveTime), app.env.baseWind, night, globals.uExposure.value, app.world.camera.position);
  }

  hud(): ModeHud {
    const { area, spot, def } = this.plan;
    const ac = this.app.ac;
    const found = this.foundAt >= 0;
    const afloat = ac.keelInWater > 0;
    const h: ModeHud = {
      title: `Search · ${def.name}`,
      timer: formatTime(this.pickedAt >= 0 ? this.pickedAt : this.app.simTime),
      timerSub: found ? (afloat ? 'Taxi alongside' : 'Land and pick them up') : this.heardAt >= 0 ? 'Look for their signal' : this.inArea ? 'Search the area' : 'To the search area',
      map: { search: { area, found: found ? { x: spot.x, z: spot.z } : undefined } },
      ...this.currentPrompt(),
    };
    if (!this.result) {
      if (found) h.target = { label: LABEL[spot.lost], ...this.aim(spot.pickup.x, this.lostY + 1, spot.pickup.z) };
      // the way to the circle, until they have signalled (then it is theirs to see)
      else if (!this.inArea && this.heardAt < 0) h.target = { label: 'AREA', ...this.aim(area.x, 0, area.z) };
    }
    return h;
  }
}
