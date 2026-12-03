// What every game mode is: begun once, stepped with the flight model, drawn on the HUD, ended with a
// result. The modes themselves are in modes.ts (free flight, the ring run, the landing) and
// searchMode.ts (the search).
import type { App } from '../app.ts';
import type { ModeResult } from './grading.ts';
import type { ModeMap } from '../ui/chart.ts';
import type { Action } from '../input/controls.ts';
import { GUSTINESS } from '../sim/environment.ts';

export type ModeKind = 'free' | 'rings' | 'landing' | 'search' | 'glide' | 'drop' | 'attract';

export interface ModeHud {
  title: string;
  timer?: string;
  timerSub?: string;
  /** next target in view space terms: relative bearing (deg, + right), elevation (deg, + up), distance (m) */
  target?: { label: string; bearing: number; elevation: number; dist: number };
  landing?: { dist: number; glideDev: number; centreDev: number; targetKt: number };
  /** a point on the ground to mark (the supply drop's aim in Arcade: where a parcel would come down) */
  mark?: { x: number; y: number; z: number };
  prompt?: string;
  promptTone?: 'info' | 'warn' | 'good';
  /** what the maps show for this mode */
  map?: ModeMap;
}

export abstract class GameMode {
  abstract readonly kind: ModeKind;
  /** how gusty the air is while this mode is flown (WorldEnv.gustiness, set as it starts) */
  readonly gustiness: number = GUSTINESS;
  result: ModeResult | null = null;
  protected prompt = '';
  protected promptTone: 'info' | 'warn' | 'good' = 'info';
  protected promptUntil = 0;
  constructor(protected readonly app: App) {}
  abstract begin(): void;
  simStep(_dt: number): void {}
  frame(_dt: number): void {}
  /** A key action while flying (the modes that take one: the supply drop's Space). */
  action(_a: Action): void {}
  abstract hud(): ModeHud;
  end(): void {}
  protected say(text: string, tone: 'info' | 'warn' | 'good' = 'info', seconds = 3): void {
    this.prompt = text;
    this.promptTone = tone;
    this.promptUntil = this.app.simTime + seconds;
  }
  protected currentPrompt(): Pick<ModeHud, 'prompt' | 'promptTone'> {
    return this.app.simTime < this.promptUntil ? { prompt: this.prompt, promptTone: this.promptTone } : {};
  }
  /** aim() for helpers outside the mode. */
  readonly aimAt = (x: number, y: number, z: number) => this.aim(x, y, z);
  /** Relative bearing/elevation of a world point from the aircraft. */
  protected aim(x: number, y: number, z: number): { bearing: number; elevation: number; dist: number } {
    const ac = this.app.ac;
    const dx = x - ac.pos.x;
    const dy = y - ac.pos.y;
    const dz = z - ac.pos.z;
    const hd = Math.hypot(dx, dz);
    let b = (Math.atan2(dx, -dz) * 180) / Math.PI - ac.heading;
    b = ((b + 540) % 360) - 180;
    return { bearing: b, elevation: (Math.atan2(dy, hd) * 180) / Math.PI, dist: Math.hypot(hd, dy) };
  }
  /** Common amphibian advice: gear position against what is below. */
  protected gearAdvice(): void {
    const t = this.app.telemetry;
    const ac = this.app.ac;
    if (t.agl > 120 || t.agl < 2 || ac.vel.y > 0) return;
    const ground = this.app.env.surface(ac.pos.x, ac.pos.z, { h: 0, nx: 0, ny: 1, nz: 0, level: 0 }).h;
    const overWater = ground < -1;
    if (overWater && ac.gear > 0.5 && t.vs < -0.5) this.say('GEAR DOWN — WATER', 'warn', 1.2);
    else if (!overWater && ac.gear < 0.5 && this.app.env.onRunway(ac.pos.x, ac.pos.z)) this.say('GEAR UP — RUNWAY', 'warn', 1.2);
  }
}
