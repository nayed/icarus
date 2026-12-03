// Map drawing shared by the HUD's moving map and the pause screen's chart: the baked terrain, the
// airstrips, the ring-run gates and the aircraft, all through one view transform.
import { STRIPS, headingDir } from '../world/params.ts';
import type { WorldMap } from '../render/worldMap.ts';
import type { Gate } from '../game/course.ts';
import type { SearchArea } from '../game/search.ts';
import { ACC, ACC_RGB, ALERT_RGB, INK, FONT } from './palette.ts';

/** How the world is laid onto the canvas. */
export interface ChartView {
  /** canvas point (CSS px) where the world point (wx, wz) is drawn */
  sx: number;
  sy: number;
  wx: number;
  wz: number;
  /** CSS px per metre */
  scale: number;
  /** compass direction at the top of the view (radians): 0 for north up, the heading for heading up */
  up: number;
}

/** What a game mode adds to the map: the course with each gate's state, the strip to land on, or the search's circle. */
export interface ModeMap {
  gates?: readonly Gate[];
  /** per gate: 0 ahead, 1 next, 2 passed, 3 missed */
  gateStates?: readonly number[];
  /** index into STRIPS */
  strip?: number;
  /** the search area, and where they are once found */
  search?: { area: SearchArea; found?: { x: number; z: number } };
  /**
   * with the engine out, where a glide still reaches: a circle (center and radius, m) for the water at
   * sea level, and the strips in reach (indices into STRIPS)
   */
  reach?: { x: number; z: number; r: number; strips: readonly number[] };
  /**
   * the supply run: its cabins' crosses and passes (deg), how long a pass's run-in is (m), the cabin
   * being flown to, and where parcels came down
   */
  drop?: { sites: readonly { x: number; z: number; heading: number }[]; runIn: number; next: number; down: readonly { x: number; z: number }[] };
}

/** Canvas position of the world point (x, z). */
export function toScreen(v: ChartView, x: number, z: number): [number, number] {
  const dx = (x - v.wx) * v.scale;
  const dz = (z - v.wz) * v.scale;
  const c = Math.cos(v.up);
  const s = Math.sin(v.up);
  return [v.sx + dx * c + dz * s, v.sy - dx * s + dz * c];
}

/** World position under a canvas point (the inverse of toScreen). */
export function toWorld(v: ChartView, px: number, py: number): [number, number] {
  const a = px - v.sx;
  const b = py - v.sy;
  const c = Math.cos(v.up);
  const s = Math.sin(v.up);
  return [v.wx + (a * c - b * s) / v.scale, v.wz + (a * s + b * c) / v.scale];
}

/** Compass bearing (degrees, 0 = north, 90 = east) of a world offset (dx east, dz south). */
export function bearingDeg(dx: number, dz: number): number {
  return ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
}

/** "450 m", "6.3 km". */
export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;
}

/** "6.3 km · 045°": distance and bearing from (x0, z0) to (x1, z1). */
export function rangeAndBearing(x0: number, z0: number, x1: number, z1: number): string {
  const brg = Math.round(bearingDeg(x1 - x0, z1 - z0)) % 360;
  return `${formatDistance(Math.hypot(x1 - x0, z1 - z0))} · ${String(brg).padStart(3, '0')}°`;
}

/** A round scale-bar length (m) close to `want`. */
export function scaleBarLength(want: number): number {
  return [200, 500, 1000, 2000, 5000, 10000, 20000].reduce((a, b) => (Math.abs(Math.log(b / want)) < Math.abs(Math.log(a / want)) ? b : a));
}

/** Canvas rotation (radians, clockwise) of something pointing along a compass heading (radians). */
export function screenAngle(v: ChartView, heading: number): number {
  return heading - v.up;
}

/** The baked terrain image. */
export function drawTerrain(c: CanvasRenderingContext2D, map: WorldMap, v: ChartView): void {
  if (!map.image) return;
  c.save();
  c.translate(v.sx, v.sy);
  c.rotate(-v.up);
  c.scale(v.scale, v.scale);
  c.translate(-v.wx, -v.wz);
  c.drawImage(map.image, map.x0, map.z0, map.extent, map.extent);
  c.restore();
}

/** The airstrips as runway bars; `highlight` (an index into STRIPS) is drawn in the accent. */
export function drawStrips(c: CanvasRenderingContext2D, v: ChartView, highlight: number | readonly number[] = -1): void {
  const lit = typeof highlight === 'number' ? [highlight] : highlight;
  c.save();
  c.lineCap = 'butt';
  STRIPS.forEach((s, i) => {
    const d = headingDir(s.heading);
    // never shorter than 8 px or thinner than 3 px, whatever the scale
    const half = Math.max(s.halfLength, 4 / v.scale);
    const [ax, ay] = toScreen(v, s.center[0] - d[0] * half, s.center[1] - d[1] * half);
    const [bx, by] = toScreen(v, s.center[0] + d[0] * half, s.center[1] + d[1] * half);
    const w = Math.max(3, s.halfWidth * 2 * v.scale);
    c.beginPath();
    c.moveTo(ax, ay);
    c.lineTo(bx, by);
    c.strokeStyle = 'rgba(6,8,11,0.85)';
    c.lineWidth = w + 3;
    c.stroke();
    c.strokeStyle = lit.includes(i) ? ACC : 'rgba(236,232,224,0.92)';
    c.lineWidth = w;
    c.stroke();
  });
  c.restore();
}

/** The ring-run course: gates still to fly as bars across the flight path (splash lanes as strips along it), the next one ringed. */
export function drawGates(c: CanvasRenderingContext2D, v: ChartView, gates: readonly Gate[], states: readonly number[], labels = false): void {
  c.save();
  // the course still to fly, dashed
  c.beginPath();
  let started = false;
  gates.forEach((g, k) => {
    if (states[k] >= 2) return;
    const [x, y] = toScreen(v, g.x, g.z);
    if (started) c.lineTo(x, y);
    else c.moveTo(x, y);
    started = true;
  });
  c.setLineDash([3, 4]);
  c.strokeStyle = 'rgba(236,232,224,0.32)';
  c.lineWidth = 1.2;
  c.stroke();
  c.setLineDash([]);
  c.lineCap = 'round';
  gates.forEach((g, k) => {
    const st = states[k];
    if (st === 2) return;
    const [x, y] = toScreen(v, g.x, g.z);
    const half = Math.max(4, g.radius * v.scale);
    c.save();
    c.translate(x, y);
    c.rotate(screenAngle(v, Math.atan2(g.nx, -g.nz)));
    if (g.lane) {
      // a splash lane: the stretch of water, along the flight path
      const len = Math.max(8, g.lane.half * v.scale);
      const w = Math.max(1.5, g.lane.halfWidth * v.scale);
      c.fillStyle = 'rgba(6,8,11,0.7)';
      c.fillRect(-w - 1.5, -len - 1.5, 2 * w + 3, 2 * len + 3);
      c.fillStyle = st === 1 ? ACC : st === 3 ? `rgba(${ALERT_RGB},0.8)` : INK;
      c.fillRect(-w, -len, 2 * w, 2 * len);
      c.restore();
      if (labels) label(c, `S${gates.slice(0, k + 1).filter((q) => q.lane).length}`, x + w + 12, y, 12, st === 1 ? ACC : INK);
      return;
    }
    c.beginPath();
    c.moveTo(-half, 0);
    c.lineTo(half, 0);
    c.strokeStyle = 'rgba(6,8,11,0.7)';
    c.lineWidth = st === 1 ? 5.5 : 4.5;
    c.stroke();
    c.strokeStyle = st === 1 ? ACC : st === 3 ? `rgba(${ALERT_RGB},0.8)` : INK;
    c.lineWidth = st === 1 ? 3 : 2;
    c.stroke();
    c.restore();
    if (st === 1) {
      c.beginPath();
      c.arc(x, y, half + 4, 0, Math.PI * 2);
      c.strokeStyle = ACC;
      c.lineWidth = 1.5;
      c.stroke();
    }
    if (labels) label(c, String(k + 1), x, y - half - (st === 1 ? 14 : 10), 12, st === 1 ? ACC : INK);
  });
  c.restore();
}

/** The search area: a dashed circle, faintly filled; once they are found, a ringed dot where they are. */
export function drawSearch(c: CanvasRenderingContext2D, v: ChartView, s: NonNullable<ModeMap['search']>, labels = false): void {
  const [x, y] = toScreen(v, s.area.x, s.area.z);
  const r = s.area.r * v.scale;
  c.save();
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = `rgba(${ACC_RGB},0.08)`;
  c.fill();
  c.setLineDash([6, 5]);
  c.strokeStyle = `rgba(${ACC_RGB},0.85)`;
  c.lineWidth = 1.6;
  c.stroke();
  c.setLineDash([]);
  if (labels && !s.found) label(c, 'SEARCH AREA', x, y - r - 12, 12, ACC);
  if (s.found) {
    const [fx, fy] = toScreen(v, s.found.x, s.found.z);
    c.beginPath();
    c.arc(fx, fy, 7, 0, Math.PI * 2);
    c.strokeStyle = 'rgba(6,8,11,0.8)';
    c.lineWidth = 4;
    c.stroke();
    c.strokeStyle = ACC;
    c.lineWidth = 2;
    c.stroke();
    c.beginPath();
    c.arc(fx, fy, 2.5, 0, Math.PI * 2);
    c.fillStyle = ACC;
    c.fill();
    if (labels) label(c, 'FOUND', fx, fy - 18, 12, ACC);
  }
  c.restore();
}

/**
 * The supply run: each cabin a small square, numbered (the ones supplied dim, the next in the accent with
 * its run-in dashed up to it, into the wind), and a white dot where each parcel came down.
 */
export function drawDrop(c: CanvasRenderingContext2D, v: ChartView, d: NonNullable<ModeMap['drop']>, labels = false): void {
  c.save();
  const n = d.sites[d.next];
  if (n) {
    const [dx, dz] = headingDir(n.heading);
    const [ax, ay] = toScreen(v, n.x - dx * d.runIn, n.z - dz * d.runIn);
    const [bx, by] = toScreen(v, n.x, n.z);
    c.beginPath();
    c.moveTo(ax, ay);
    c.lineTo(bx, by);
    c.setLineDash([5, 5]);
    c.strokeStyle = 'rgba(6,8,11,0.6)';
    c.lineWidth = 3.5;
    c.stroke();
    c.strokeStyle = `rgba(${ACC_RGB},0.85)`;
    c.lineWidth = 1.6;
    c.stroke();
    c.setLineDash([]);
  }
  d.sites.forEach((s, i) => {
    const [x, y] = toScreen(v, s.x, s.z);
    const col = i === d.next ? ACC : i < d.next ? 'rgba(236,232,224,0.45)' : 'rgba(236,232,224,0.92)';
    c.fillStyle = 'rgba(6,8,11,0.8)';
    c.fillRect(x - 6, y - 6, 12, 12);
    c.fillStyle = col;
    c.fillRect(x - 4, y - 4, 8, 8);
    if (i === d.next) {
      c.beginPath();
      c.arc(x, y, 11, 0, Math.PI * 2);
      c.strokeStyle = ACC;
      c.lineWidth = 1.6;
      c.stroke();
    }
    label(c, labels ? `CABIN ${i + 1}` : String(i + 1), x + 10, y - 10, labels ? 12 : 11, col, 'left');
  });
  for (const p of d.down) {
    const [x, y] = toScreen(v, p.x, p.z);
    c.beginPath();
    c.arc(x, y, 3, 0, Math.PI * 2);
    c.fillStyle = 'rgba(6,8,11,0.8)';
    c.fill();
    c.beginPath();
    c.arc(x, y, 1.8, 0, Math.PI * 2);
    c.fillStyle = INK;
    c.fill();
  }
  c.restore();
}

/** How far a glide still reaches: a dashed ring of radius `r` (m) centered on (x, z). */
export function drawReach(c: CanvasRenderingContext2D, v: ChartView, x: number, z: number, r: number, labels = false): void {
  const [sx, sy] = toScreen(v, x, z);
  const rr = r * v.scale;
  c.save();
  c.beginPath();
  c.arc(sx, sy, rr, 0, Math.PI * 2);
  c.setLineDash([3, 5]);
  c.strokeStyle = 'rgba(6,8,11,0.6)';
  c.lineWidth = 3.5;
  c.stroke();
  c.strokeStyle = `rgba(${ACC_RGB},0.9)`;
  c.lineWidth = 1.6;
  c.stroke();
  c.setLineDash([]);
  if (labels) label(c, 'GLIDE RANGE', sx, sy - rr - 12, 12, ACC);
  c.restore();
}

/** The aircraft from above, pointing along `rot` (canvas radians, 0 = up); `span` in CSS px. */
export function drawAircraft(c: CanvasRenderingContext2D, x: number, y: number, rot: number, span: number, fill = ACC): void {
  // right half of the outline in half-wingspans: the game model's proportions, a little thickened
  const P = [[0.12, -0.7], [0.13, -0.26], [1, -0.26], [1, 0.08], [0.12, 0.08], [0.07, 0.6], [0.4, 0.64], [0.4, 0.84], [0, 0.88]];
  const k = span / 2;
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.scale(k, k);
  c.beginPath();
  c.moveTo(0, -0.9);
  for (const [px, py] of P) c.lineTo(px, py);
  for (let i = P.length - 2; i >= 0; i--) c.lineTo(-P[i][0], P[i][1]);
  c.closePath();
  c.shadowColor = 'rgba(0,0,0,0.6)';
  c.shadowBlur = 5;
  c.fillStyle = fill;
  c.fill();
  c.shadowBlur = 0;
  c.lineWidth = 1 / k;
  c.strokeStyle = 'rgba(6,8,11,0.75)';
  c.stroke();
  c.restore();
}

/** Small condensed caption with a soft shadow, centred on (x, y). */
export function label(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, col: string, align: CanvasTextAlign = 'center'): void {
  c.save();
  c.font = `600 ${size}px ${FONT}`;
  (c as unknown as { letterSpacing: string }).letterSpacing = `${(size * 0.12).toFixed(1)}px`;
  c.textAlign = align;
  c.textBaseline = 'middle';
  c.shadowColor = 'rgba(0,0,0,0.75)';
  c.shadowBlur = 5;
  c.fillStyle = col;
  c.fillText(s, x, y);
  c.restore();
}
