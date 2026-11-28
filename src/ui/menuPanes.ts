// The panes beside the main menu: the ring run's circuits and the searches. Each is a grid of square
// tiles, a chart over each (the map image; a circuit's gates with the first one ringed and a mail
// run's strips, the one to land on in the accent; a search's circle and the aircraft where it
// starts) under its name, a line about it, and its best run in this browser. On a phone a pane covers
// the menu instead, with a Back button.
import type { App } from '../app.ts';
import { COURSES, buildCourse, parFor, stripIndex, type CourseId } from '../game/course.ts';
import { SEARCHES, searchPar, type SearchId } from '../game/search.ts';
import { STRIPS } from '../world/params.ts';
import { formatTime } from '../game/grading.ts';
import { bestRun } from '../game/records.ts';
import type { WorldMap } from '../render/worldMap.ts';
import { drawAircraft, drawGates, drawSearch, drawStrips, drawTerrain, label, screenAngle, toScreen, type ChartView } from './chart.ts';
import { MUTED } from './palette.ts';

/** room around a course or a search on its tile (m) */
const PAD = 900;

/** "14 gates", "11 gates + 3 splashes", "14 gates + landing", "17 gates at night". */
export function courseContents(id: CourseId): string {
  const gates = buildCourse(id);
  const lanes = gates.filter((g) => g.lane).length;
  const mail = COURSES.find((c) => c.id === id)?.mail;
  const night = COURSES.find((c) => c.id === id)?.time !== undefined;
  return `${gates.length - lanes} gates${lanes ? ` + ${lanes} splashes` : ''}${mail ? ' + landing' : ''}${night ? ' at night' : ''}`;
}

export function parLabel(id: CourseId): string {
  return formatTime(parFor(id)).replace(/\.00$/, '');
}

/** A search's par, as the menu shows it ("7:16"). */
export function searchParLabel(id: SearchId): string {
  const s = SEARCHES.find((x) => x.id === id) ?? SEARCHES[0];
  return formatTime(searchPar(s.area, s.start)).replace(/\.00$/, '');
}

/** What a pane needs to know about one of its tiles. */
interface Tile {
  id: string;
  name: string;
  /** the line under the name */
  line: string;
  /** the pane's note while it is chosen */
  blurb: string;
  /** where its best run is kept (records.ts), if it keeps one */
  record?: string;
  draw(c: CanvasRenderingContext2D, w: number, h: number, map: WorldMap): void;
}

/** A view of the box (x0, z0)–(x1, z1), north up, in the middle of the tile's space above the caption (the bottom third). */
function fit(w: number, h: number, x0: number, x1: number, z0: number, z1: number): ChartView {
  return { sx: w / 2, sy: h * 0.36, wx: (x0 + x1) / 2, wz: (z0 + z1) / 2, scale: Math.min(w / (x1 - x0), (h * 0.64) / (z1 - z0)), up: 0 };
}

export function courseTiles(): Tile[] {
  return COURSES.map((c) => ({
    id: c.id,
    name: c.name,
    line: `${courseContents(c.id)} · par ${parLabel(c.id)}`,
    blurb: c.blurb,
    record: c.id,
    draw(ctx, w, h, map) {
      const gates = buildCourse(c.id);
      const ends = c.mail ? [STRIPS[stripIndex(c.mail.from)], STRIPS[stripIndex(c.mail.to)]] : [];
      const xs = [...gates.map((g) => g.x), ...ends.map((s) => s.center[0])];
      const zs = [...gates.map((g) => g.z), ...ends.map((s) => s.center[1])];
      const v = fit(w, h, Math.min(...xs) - PAD, Math.max(...xs) + PAD, Math.min(...zs) - PAD, Math.max(...zs) + PAD);
      drawTerrain(ctx, map, v);
      if (c.mail) drawStrips(ctx, v, stripIndex(c.mail.to));
      drawGates(ctx, v, gates, gates.map((_, i) => (i === 0 ? 1 : 0)));
    },
  }));
}

export function searchTiles(): Tile[] {
  return SEARCHES.map((s) => ({
    id: s.id,
    name: s.name,
    line: s.random ? s.what : `${s.what} · par ${searchParLabel(s.id)}`,
    blurb: s.blurb,
    record: s.random ? undefined : `search.${s.id}`,
    draw(ctx, w, h, map) {
      if (s.random) {
        // anywhere on the map
        const v = fit(w, h, map.x0, map.x0 + map.extent, map.z0, map.z0 + map.extent);
        ctx.globalAlpha = 0.75;
        drawTerrain(ctx, map, v);
        ctx.globalAlpha = 1;
        label(ctx, '?', w / 2, h * 0.36, 44, MUTED);
        return;
      }
      const { area, start } = s;
      const v = fit(w, h, Math.min(area.x - area.r, start.x) - PAD, Math.max(area.x + area.r, start.x) + PAD, Math.min(area.z - area.r, start.z) - PAD, Math.max(area.z + area.r, start.z) + PAD);
      drawTerrain(ctx, map, v);
      drawSearch(ctx, v, { area });
      const [x, y] = toScreen(v, start.x, start.z);
      drawAircraft(ctx, x, y, screenAngle(v, (start.heading * Math.PI) / 180), 16);
    },
  }));
}

export class TilePane {
  private readonly grid: HTMLElement;
  private readonly note: HTMLElement;
  private waiting = 0;

  /** `group` names the tiles' data attribute ('course': data-course="fjord"), which the menu's clicks read. */
  constructor(private readonly el: HTMLElement, private readonly app: App, readonly group: string, private readonly tiles: Tile[]) {
    this.grid = el.querySelector('[data-pane-grid]') as HTMLElement;
    this.note = el.querySelector('[data-pane-note]') as HTMLElement;
    this.grid.innerHTML = tiles
      .map((t) => `<button type="button" class="course-card" data-${group}="${t.id}" aria-pressed="false"><canvas aria-hidden="true"></canvas><span class="cap"><span class="t">${t.name}</span><span class="d">${t.line}</span><span class="b" data-best></span></span></button>`)
      .join('');
  }

  private buttons(): HTMLElement[] {
    return [...this.grid.querySelectorAll<HTMLElement>(`[data-${this.group}]`)];
  }

  /** Marks the chosen tile, shows its description, and each tile's best run in this browser. */
  select(id: string): void {
    for (const b of this.buttons()) {
      const tile = this.tiles.find((t) => t.id === b.dataset[this.group])!;
      b.classList.toggle('on', tile.id === id);
      b.setAttribute('aria-pressed', String(tile.id === id));
      const best = tile.record ? bestRun(tile.record) : null;
      (b.querySelector('[data-best]') as HTMLElement).textContent = best ? `Best ${formatTime(best.seconds)} · ${best.grade}` : '';
    }
    this.note.textContent = (this.tiles.find((t) => t.id === id) ?? this.tiles[0]).blurb;
  }

  get visible(): boolean {
    return !this.el.classList.contains('hidden');
  }

  show(on: boolean): void {
    this.el.classList.toggle('hidden', !on);
    if (on) this.draw();
    else cancelAnimationFrame(this.waiting);
  }

  /** Draws every tile's chart, again once the map image is ready (a second or so after the start). */
  draw(): void {
    cancelAnimationFrame(this.waiting);
    const map = this.app.world.map;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const b of this.buttons()) {
      const cv = b.querySelector('canvas') as HTMLCanvasElement;
      const tile = this.tiles.find((t) => t.id === b.dataset[this.group])!;
      const w = Math.max(1, cv.clientWidth);
      const h = Math.max(1, cv.clientHeight);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      const c = cv.getContext('2d') as CanvasRenderingContext2D;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = '#0b1219';
      c.fillRect(0, 0, w, h);
      if (!map.image) {
        label(c, 'CHARTING…', w / 2, h / 2 - 16, 12, MUTED);
        continue;
      }
      c.imageSmoothingQuality = 'high';
      tile.draw(c, w, h, map);
    }
    if (!map.image && this.visible) this.waiting = requestAnimationFrame(() => this.draw());
  }
}
