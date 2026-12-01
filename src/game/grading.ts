// Pure scoring functions (unit tested).

export type Grade = 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

export interface Metric {
  label: string;
  value: string;
  /** 0..1 quality for the results bar */
  score: number;
  note?: string;
}

export interface ModeResult {
  mode: 'rings' | 'landing' | 'search' | 'glide' | 'drop' | 'free';
  title: string;
  grade: Grade;
  /** headline number (time or score) */
  headline: string;
  subtitle: string;
  metrics: Metric[];
  success: boolean;
  /** 0..100, what the grade was read from */
  score: number;
  /** a ring run or a search: its best run in this browser (this one, if it is new) */
  best?: { seconds: number; grade: Grade; isNew: boolean };
}

export function gradeFromScore(score: number): Grade {
  if (score >= 92) return 'S';
  if (score >= 80) return 'A';
  if (score >= 65) return 'B';
  if (score >= 50) return 'C';
  if (score >= 35) return 'D';
  return 'F';
}

/** Piecewise-linear interpolation over (x, y) keys sorted by x. */
function curve(x: number, keys: [number, number][]): number {
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (x <= keys[i][0]) {
      const [x0, y0] = keys[i - 1];
      const [x1, y1] = keys[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return keys[keys.length - 1][1];
}

export interface LandingInput {
  /** the strip's name (the result card's title) */
  strip: string;
  /** m/s, positive down */
  sinkRate: number;
  /** m from the centreline */
  centreline: number;
  /** m past the threshold */
  pastThreshold: number;
  /** aim point and runway length (m) */
  aim: number;
  runwayLength: number;
  bank: number;
  bounces: number;
  stoppedOnRunway: boolean;
  crashed: boolean;
  crashReason: string;
  gearDown: boolean;
  onRunway: boolean;
  /** stopping distance from touchdown (m) */
  rollout: number;
}

export function gradeLanding(l: LandingInput): ModeResult {
  const fpm = l.sinkRate * 196.85;
  const sinkS = curve(fpm, [[0, 100], [180, 100], [350, 85], [500, 65], [700, 40], [900, 15], [1200, 0]]);
  const cl = Math.abs(l.centreline);
  const clS = curve(cl, [[0, 100], [1.5, 100], [4, 75], [7, 45], [10, 15], [14, 0]]);
  const off = l.pastThreshold - l.aim;
  const tdS = l.pastThreshold < 0 ? 0 : curve(Math.abs(off), [[0, 100], [25, 100], [60, 75], [110, 45], [180, 15], [260, 0]]);
  const bankS = curve(Math.abs(l.bank), [[0, 100], [2, 100], [5, 70], [9, 30], [14, 0]]);
  const rollS = l.stoppedOnRunway ? 100 : 0;
  let score = sinkS * 0.32 + clS * 0.2 + tdS * 0.28 + bankS * 0.08 + rollS * 0.12;
  score -= l.bounces * 12;
  const fail = l.crashed || !l.onRunway || !l.gearDown || !l.stoppedOnRunway;
  if (fail) score = Math.min(score, 30);
  score = Math.max(0, Math.round(score));
  const grade: Grade = l.crashed ? 'F' : gradeFromScore(score);
  const subtitle = l.crashed
    ? l.crashReason
    : !l.onRunway
      ? 'Touched down off the strip'
      : !l.gearDown
        ? 'Wheels up on land: floats damaged'
        : !l.stoppedOnRunway
          ? 'Ran off the end of the strip'
          : l.bounces > 0
            ? `Down, after ${l.bounces} bounce${l.bounces > 1 ? 's' : ''}`
            : score >= 80
              ? 'Greased it'
              : 'Down and stopped';
  return {
    mode: 'landing',
    title: l.strip,
    score,
    grade,
    headline: String(score),
    subtitle,
    success: !fail,
    metrics: [
      { label: 'Sink rate', value: `${Math.round(fpm)} fpm`, score: sinkS / 100 },
      { label: 'Centreline', value: `${cl.toFixed(1)} m ${l.centreline < 0 ? 'left' : 'right'}`, score: clS / 100 },
      { label: 'Touchdown', value: l.pastThreshold < 0 ? `${Math.round(-l.pastThreshold)} m short` : `${Math.round(l.pastThreshold)} m in`, score: tdS / 100, note: `aim ${l.aim} m` },
      { label: 'Wings level', value: `${Math.abs(l.bank).toFixed(1)}°`, score: bankS / 100 },
      { label: 'Rollout', value: l.stoppedOnRunway ? `${Math.round(l.rollout)} m` : 'overrun', score: rollS / 100 },
    ],
  };
}

export interface RingsInput {
  /** the circuit's name (the result card's title) */
  course: string;
  /** elapsed time from the first gate to the last (s) */
  time: number;
  missed: number;
  penaltyPerMiss: number;
  /** seconds added besides the missed gates (splash lanes: missed, run long, hard) */
  extra?: number;
  /** splash lanes touched down in, out of how many */
  splashes?: { done: number; total: number };
  par: number;
  gates: number;
  crashed: boolean;
  crashReason: string;
  splits: number[];
}

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

export function gradeRings(r: RingsInput): ModeResult {
  const added = r.missed * r.penaltyPerMiss + (r.extra ?? 0);
  const total = r.time + added;
  const ratio = total / r.par;
  const score = Math.round(curve(ratio, [[0.9, 100], [1.0, 93], [1.1, 82], [1.25, 67], [1.45, 52], [1.7, 37], [2.2, 10], [3, 0]]));
  const grade: Grade = r.crashed ? 'F' : gradeFromScore(score);
  const passed = r.gates - r.missed;
  return {
    mode: 'rings',
    title: r.course,
    score,
    grade,
    headline: r.crashed ? 'DNF' : formatTime(total),
    subtitle: r.crashed ? r.crashReason : added === 0 ? 'Clean run' : r.missed === 0 ? `+${added} s for the splashes` : `${r.missed} gate${r.missed > 1 ? 's' : ''} missed (+${added} s)`,
    success: !r.crashed,
    metrics: [
      { label: 'Flight time', value: formatTime(r.time), score: Math.min(1, r.par / Math.max(r.time, 1)) },
      // the rings (the splash lanes have their own line)
      { label: 'Gates', value: `${passed - (r.splashes?.done ?? 0)} / ${r.gates - (r.splashes?.total ?? 0)}`, score: (passed - (r.splashes?.done ?? 0)) / Math.max(1, r.gates - (r.splashes?.total ?? 0)) },
      ...(r.splashes ? [{ label: 'Splashes', value: `${r.splashes.done} / ${r.splashes.total}`, score: r.splashes.done / Math.max(r.splashes.total, 1) }] : []),
      { label: 'Penalties', value: `+${added} s`, score: added === 0 ? 1 : Math.max(0, 1 - added / 20) },
      { label: 'Par', value: formatTime(r.par), score: Math.min(1, r.par / Math.max(total, 1)) },
    ],
  };
}

export interface MailInput {
  /** the gates, timed from the first one to the touchdown */
  rings: RingsInput;
  landing: LandingInput;
}

/**
 * A mail run: half the time against par (as a ring run), half the landing (as the landing mode). A
 * crash or no landing at all is an F; a landing off the strip, wheels up or not stopped on it, at
 * best a D.
 */
export function gradeMail(m: MailInput): ModeResult {
  const r = gradeRings(m.rings);
  const l = gradeLanding(m.landing);
  const crashed = m.rings.crashed || m.landing.crashed;
  let score = Math.round(r.score * 0.5 + l.score * 0.5);
  if (!l.success) score = Math.min(score, 45);
  const grade: Grade = crashed ? 'F' : gradeFromScore(score);
  const [sink, , touchdown, , rollout] = l.metrics;
  return {
    mode: 'rings',
    title: m.rings.course,
    score,
    grade,
    headline: crashed ? 'DNF' : r.headline,
    subtitle: crashed ? m.landing.crashReason || m.rings.crashReason : l.success ? `${r.subtitle} · ${l.subtitle}` : l.subtitle,
    success: !crashed && l.success,
    metrics: [
      r.metrics[0],
      r.metrics[1],
      r.metrics[3],
      { label: 'Landing', value: `${l.score} / 100`, score: l.score / 100 },
      sink,
      touchdown,
      rollout,
    ],
  };
}

export interface SearchInput {
  /** the search's name (the result card's title) */
  search: string;
  /** from the start to the pickup, or to the end (s) */
  time: number;
  /** when they were found (s), or -1 */
  foundAt: number;
  pickedUp: boolean;
  par: number;
  /** the last touchdown on the water before the pickup: sink rate (m/s, positive down), bank (deg), bounces after it */
  sinkRate: number;
  bank: number;
  bounces: number;
  crashed: boolean;
  crashReason: string;
}

/**
 * A search: half the time against par (gentler than a ring run's: where they are is luck), half the
 * touchdown on the water before the pickup (the sink rate, wings level, no bounces), as a mail run.
 * Not picked up (not found, or found and left) or a crash is an F.
 */
export function gradeSearch(s: SearchInput): ModeResult {
  const ratio = s.time / s.par;
  const timeS = curve(ratio, [[0.8, 100], [1.0, 92], [1.3, 80], [1.7, 64], [2.2, 46], [3, 22], [4, 0]]);
  const fpm = s.sinkRate * 196.85;
  const sinkS = curve(fpm, [[0, 100], [180, 100], [350, 85], [500, 65], [700, 40], [900, 15], [1200, 0]]);
  const bankS = curve(Math.abs(s.bank), [[0, 100], [2, 100], [5, 70], [9, 30], [14, 0]]);
  const landS = Math.max(0, sinkS * 0.75 + bankS * 0.25 - s.bounces * 12);
  const done = s.pickedUp && !s.crashed;
  const score = done ? Math.max(0, Math.round(timeS * 0.5 + landS * 0.5)) : 0;
  const grade: Grade = done ? gradeFromScore(score) : 'F';
  const subtitle = s.crashed
    ? s.crashReason
    : !s.pickedUp
      ? s.foundAt >= 0 ? 'Found, but not picked up' : 'Not found'
      : s.bounces > 0
        ? `Picked up, after ${s.bounces} bounce${s.bounces > 1 ? 's' : ''}`
        : score >= 80
          ? 'Picked up: a clean rescue'
          : 'Picked up';
  return {
    mode: 'search',
    title: s.search,
    score,
    grade,
    headline: done ? formatTime(s.time) : 'DNF',
    subtitle,
    success: done,
    metrics: [
      { label: 'Search time', value: formatTime(s.time), score: done ? Math.min(1, s.par / Math.max(s.time, 1)) : 0 },
      { label: 'Found after', value: s.foundAt >= 0 ? formatTime(s.foundAt) : 'not found', score: s.foundAt >= 0 ? Math.min(1, (s.par * 0.6) / Math.max(s.foundAt, 1)) : 0 },
      { label: 'Touchdown', value: done ? `${Math.round(fpm)} fpm` : '—', score: done ? sinkS / 100 : 0 },
      { label: 'Wings level', value: done ? `${Math.abs(s.bank).toFixed(1)}°` : '—', score: done ? bankS / 100 : 0 },
      { label: 'Par', value: formatTime(s.par), score: done ? Math.min(1, s.par / Math.max(s.time, 1)) : 0 },
    ],
  };
}

export interface GlideInput {
  /** where it came down: the strip's name, or 'the water' */
  where: string;
  /** whether it touched down at all, and the first touchdown: sink rate (m/s, positive down), bank (deg), bounces after it */
  touchedDown: boolean;
  sinkRate: number;
  bank: number;
  bounces: number;
  /** came to rest where it should: on the strip, or afloat */
  stopped: boolean;
  /** what went wrong besides a crash (off the strip, wheels up on it, gear down on the water, off its end or aground after), or '' */
  fault: string;
  crashed: boolean;
  crashReason: string;
  /** from the engine stopping to the touchdown, or to the end without one (s), and the way flown over the ground meanwhile (m) */
  seconds: number;
  distance: number;
}

/**
 * Engine out: down safely is the point. A crash, a touchdown on the wrong surface or with the gear the
 * wrong way, or running off the strip or aground after it, is an F; otherwise the touchdown is graded
 * (sink rate, wings level, bounces), and coming to rest on the strip or afloat counts too.
 */
export function gradeGlide(g: GlideInput): ModeResult {
  const fpm = g.sinkRate * 196.85;
  const sinkS = curve(fpm, [[0, 100], [180, 100], [350, 85], [500, 65], [700, 40], [900, 15], [1200, 0]]);
  const bankS = curve(Math.abs(g.bank), [[0, 100], [2, 100], [5, 70], [9, 30], [14, 0]]);
  const down = !g.crashed && !g.fault;
  const restS = g.stopped ? 100 : 0;
  const score = down ? Math.max(0, Math.round(sinkS * 0.55 + bankS * 0.2 + restS * 0.25 - g.bounces * 12)) : 0;
  const grade: Grade = down ? gradeFromScore(score) : 'F';
  // (rounded before the split: 239.6 s is 4:00, not 3:60)
  const whole = Math.round(g.seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return {
    mode: 'glide',
    title: 'Engine out',
    score,
    grade,
    headline: down ? String(score) : 'DNF',
    subtitle: g.crashed ? g.crashReason : g.fault || (g.bounces > 0 ? `Down on ${g.where}, after ${g.bounces} bounce${g.bounces > 1 ? 's' : ''}` : `Down on ${g.where}`),
    success: down,
    metrics: [
      { label: 'Glided', value: `${(g.distance / 1000).toFixed(1)} km in ${m}:${String(s).padStart(2, '0')}`, score: down ? 1 : 0 },
      { label: 'Sink rate', value: g.crashed || !g.touchedDown ? '—' : `${Math.round(fpm)} fpm`, score: down ? sinkS / 100 : 0 },
      { label: 'Wings level', value: g.crashed || !g.touchedDown ? '—' : `${Math.abs(g.bank).toFixed(1)}°`, score: down ? bankS / 100 : 0 },
      { label: 'Came to rest', value: g.stopped ? (g.where === 'the water' ? 'afloat' : 'on the strip') : 'no', score: down ? restS / 100 : 0 },
    ],
  };
}

export interface DropInput {
  /** per cabin: how far its parcel came down from the cross (m), and whether in the water; null if none */
  parcels: ({ dist: number; onWater: boolean } | null)[];
  /** from the start to the last parcel down (s), and par for the run */
  seconds: number;
  par: number;
  crashed: boolean;
  crashReason: string;
}

/** A parcel's score: on the cross is full marks, 15 m off 85, 30 m 60, 60 m 30, past 150 m (or in the water) nothing. */
export function parcelScore(p: { dist: number; onWater: boolean } | null): number {
  if (!p || p.onWater) return 0;
  return curve(p.dist, [[0, 100], [5, 100], [15, 85], [30, 60], [60, 30], [100, 10], [150, 0]]);
}

/**
 * A supply run: the parcels' landings (80 %: each cabin's, parcelScore, averaged over the three) and the
 * time against par (20 %). A crash is an F; a cabin without its parcel scores nothing.
 */
export function gradeDrop(d: DropInput): ModeResult {
  const scores = d.parcels.map(parcelScore);
  const accuracy = scores.reduce((a, b) => a + b, 0) / Math.max(1, d.parcels.length);
  const timeS = curve(d.seconds / d.par, [[0, 100], [1, 100], [1.5, 50], [2, 0]]);
  const score = d.crashed ? 0 : Math.round(accuracy * 0.8 + timeS * 0.2);
  const grade: Grade = d.crashed ? 'F' : gradeFromScore(score);
  const dropped = d.parcels.filter((p) => p).length;
  return {
    mode: 'drop',
    title: 'Supply drop',
    score,
    grade,
    headline: d.crashed ? 'DNF' : String(score),
    subtitle: d.crashed ? d.crashReason : dropped < d.parcels.length ? `${dropped} of ${d.parcels.length} cabins supplied` : 'All cabins supplied',
    success: !d.crashed,
    metrics: [
      ...d.parcels.map((p, i) => ({
        label: `Cabin ${i + 1}`,
        value: !p ? 'no parcel' : p.onWater ? 'in the water' : `${Math.round(p.dist)} m from the cross`,
        score: scores[i] / 100,
      })),
      { label: 'Time', value: `${formatTime(d.seconds).replace(/\.\d+$/, '')} (par ${formatTime(d.par).replace(/\.\d+$/, '')})`, score: timeS / 100 },
    ],
  };
}
