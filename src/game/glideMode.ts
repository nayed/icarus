// Engine out: a cruise from a random spot in the air (App.startSession draws it, pickGlideStart), the
// engine coughing and stopping a few seconds in, and a glide down to an airstrip, gear down, or to calm
// water, gear up. Graded on getting down safely and the touchdown (gradeGlide); the maps show how far
// a glide still reaches.
import { GameMode, type ModeHud } from './gameMode.ts';
import type { ModeMap } from '../ui/chart.ts';
import { BEST_GLIDE, FAIL_AFTER, GLIDE_RATIO, type GlideStart } from './glide.ts';
import { formatTime, gradeGlide } from './grading.ts';
import { placeInAir } from '../sim/scenarios.ts';
import { AIR_SPEED } from '../world/airStart.ts';
import { STRIPS } from '../world/params.ts';
import { runwayLocal } from '../sim/environment.ts';
import type { Touchdown } from '../sim/aircraft.ts';

/** the engine's last seconds: off, a cough back to life, off for good (s after the start) */
const SPUTTER = [0, 0.5, 1.1];
/** a touchdown after less than this long in the air (s) is a bounce of the same landing */
const BOUNCE = 4;
/** given up after this long (s) */
const LIMIT = 900;

export class EngineOut extends GameMode {
  readonly kind = 'glide' as const;
  readonly start: GlideStart = this.app.glideStart!;
  /** when the engine stopped for good (s), or -1 */
  failedAt = -1;
  private td: Touchdown | null = null;
  /** the strip it touched down on (index into STRIPS), or -1 */
  private strip = -1;
  private bounces = 0;
  private still = 0;
  private distance = 0;
  private readonly last = { x: 0, z: 0 };
  /** when it touched down and when it ended (s), or -1 */
  private tdAt = -1;
  private endAt = -1;

  begin(): void {
    const app = this.app;
    // cruising, gear down and flaps up, as a free flight in the air starts
    placeInAir(app.ac, app.env, this.start, AIR_SPEED);
    app.controls.reset(0.62, true, 0);
    app.startFlightAt();
    app.ac.onTouchdown = (t) => this.touchdown(t);
    this.last.x = app.ac.pos.x;
    this.last.z = app.ac.pos.z;
    this.say('Cruising. Keep an eye on the engine.', 'info', 3);
  }

  private touchdown(t: Touchdown): void {
    if (this.failedAt < 0) return;
    if (this.td && t.airTime < BOUNCE) {
      this.bounces++;
      return;
    }
    if (this.td) return;
    this.td = t;
    this.tdAt = this.app.simTime;
    this.strip = t.onRunway ? STRIPS.findIndex((_, i) => {
      const l = runwayLocal(i, t.x, t.z);
      return Math.abs(l.along) <= STRIPS[i].halfLength + 5 && Math.abs(l.across) <= STRIPS[i].halfWidth + 5;
    }) : -1;
    const fpm = Math.round(t.sinkRate * 196.85);
    this.say(`Touchdown ${fpm} fpm`, fpm < 350 ? 'good' : fpm < 700 ? 'info' : 'warn', 3);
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
    // the engine coughs and stops; from then on the throttle does nothing
    const t = now - FAIL_AFTER;
    if (t >= 0) {
      ac.engineOn = t >= SPUTTER[0] && t < SPUTTER[1] ? false : t >= SPUTTER[2] ? false : true;
      if (t >= SPUTTER[2] && this.failedAt < 0) {
        this.failedAt = now;
        app.audio.motor(0.4);
        this.say(`ENGINE FAILURE · best glide ${Math.round(BEST_GLIDE * 1.944)} kt. A strip, gear down, or calm water, gear up.`, 'warn', 8);
      }
    }
    // (the glide: from the engine stopping to the touchdown, not the run out after it)
    if (this.failedAt >= 0 && !this.td) this.distance += Math.hypot(ac.pos.x - this.last.x, ac.pos.z - this.last.z);
    this.last.x = ac.pos.x;
    this.last.z = ac.pos.z;
    // over once at rest for a moment after touching down
    const contact = ac.wheelsOnGround + ac.keelOnGround + ac.keelInWater > 0;
    this.still = this.td && contact && Math.hypot(ac.vel.x, ac.vel.z) < 0.6 ? this.still + dt : 0;
    if (this.still > 1.5 || now > LIMIT) this.finish();
  }

  private finish(): void {
    const app = this.app;
    this.endAt = app.simTime;
    const ac = app.ac;
    const td = this.td;
    const water = !!td?.onWater;
    const where = water ? 'the water' : this.strip >= 0 ? `the ${STRIPS[this.strip].name}` : 'the ground';
    // what went wrong: put down off a strip, wheels up on one, gear down on the water, or not at all;
    // or after it, off the end of the strip, or from the water up onto the shore (the floats on the bottom)
    let fault = '';
    if (!td) fault = ac.crashed ? '' : 'Never landed';
    else if (!water && this.strip < 0) fault = 'Off-field landing: not a strip';
    else if (!water && !td.gearDown) fault = 'Wheels up on the strip: floats damaged';
    else if (water && td.gearDown) fault = 'Gear down on the water';
    const slow = Math.hypot(ac.vel.x, ac.vel.z) < 0.6;
    const aground = water && ac.keelOnGround > 0;
    const stopped = !ac.crashed && slow && (water ? ac.keelInWater > 0 && !aground : app.env.onRunway(ac.pos.x, ac.pos.z));
    if (!fault && td && !ac.crashed && !water && !stopped) fault = 'Ran off the strip';
    if (!fault && td && !ac.crashed && aground) fault = 'Ran aground: floats damaged';
    this.result = gradeGlide({
      where,
      touchedDown: !!td,
      sinkRate: td?.sinkRate ?? 0,
      bank: td?.bank ?? 0,
      bounces: this.bounces,
      stopped,
      fault,
      crashed: ac.crashed,
      crashReason: ac.crashReason,
      seconds: this.failedAt >= 0 ? this.glideEnd() - this.failedAt : 0,
      distance: this.distance,
    });
  }

  override frame(): void {
    this.gearAdvice();
  }

  /** When the glide ended (s): the touchdown, else the end, else now. */
  private glideEnd(): number {
    return this.tdAt >= 0 ? this.tdAt : this.endAt >= 0 ? this.endAt : this.app.simTime;
  }

  /**
   * Where a glide still reaches, at a cautious glide ratio: down to 30 m above a surface, as far as
   * the height above it glides through the air, carried downwind for as long as that takes at best
   * glide. A circle for the water at sea level, and the strips in reach from the height above each.
   */
  private reach(): NonNullable<ModeMap['reach']> {
    const p = this.app.ac.pos;
    const w = this.app.env.baseWind;
    const at = (h: number) => {
      const r = Math.max(0, p.y - h - 30) * GLIDE_RATIO * 0.85;
      const t = r / BEST_GLIDE;
      return { x: p.x + w.x * t, z: p.z + w.z * t, r };
    };
    const strips = STRIPS.flatMap((s, i) => {
      const c = at(s.elevation);
      return Math.hypot(s.center[0] - c.x, s.center[1] - c.z) <= c.r ? [i] : [];
    });
    return { ...at(0), strips };
  }

  hud(): ModeHud {
    const failed = this.failedAt >= 0;
    const down = !!this.td;
    return {
      title: 'Engine out',
      timer: formatTime(failed ? this.glideEnd() - this.failedAt : 0),
      timerSub: !failed ? 'Cruise' : down ? 'Down: come to a stop' : `Best glide ${Math.round(BEST_GLIDE * 1.944)} kt`,
      map: failed && !down ? { reach: this.reach() } : {},
      ...this.currentPrompt(),
    };
  }
}
