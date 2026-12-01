// DOM user interface: main menu, controls sheet, pause/settings overlay, results card, toasts.
import type { App, PauseTab, StartPoint } from '../app.ts';
import type { FlightModel } from '../sim/aircraft.ts';
import type { QualityName } from '../render/quality.ts';
import { TIME_PRESETS, type TimePreset } from '../world/celestial.ts';
import type { ModeResult } from '../game/grading.ts';
import { formatTime } from '../game/grading.ts';
import { actionLabel, keyLabel, type Action } from '../input/controls.ts';
import { courseDef, type CourseId } from '../game/course.ts';
import { searchDef, type SearchId } from '../game/search.ts';
import { TilePane, courseContents, courseTiles, parLabel, searchParLabel, searchTiles } from './menuPanes.ts';
import { toggleFullscreen } from '../app.ts';
import { prefs, savePrefs, type MenuMode, type Prefs } from './prefs.ts';
import { PauseMap } from './pauseMap.ts';

const MODE_INFO: Record<MenuMode, { t: string; d: (p: Prefs) => string }> = {
  free: { t: 'Free flight', d: () => 'No clock, no score. Start somewhere at random: on an airstrip, on the water, or in the air.' },
  landing: { t: 'Landing', d: () => 'A final approach to a random airstrip. Graded on the touchdown.' },
  rings: {
    t: 'Ring run',
    d: (p) => `Against the clock on ${courseDef(p.course).name}: ${courseContents(p.course)}. Par ${parLabel(p.course)}.`,
  },
  search: {
    t: 'Search',
    d: (p) => {
      const s = searchDef(p.search);
      return `${s.random ? 'Somewhere new each time' : `${s.name}, par ${searchParLabel(p.search)}`}: find them, land on the water, and taxi alongside.`;
    },
  },
  glide: { t: 'Engine out', d: () => 'The engine quits a few seconds in. Glide down to an airstrip, gear down, or to calm water, gear up.' },
  drop: { t: 'Supply drop', d: () => 'Three cabins on the fjell, a parcel each. Come in low into the wind and drop it on the cross.' },
};
const MODEL_INFO: Record<FlightModel, string> = {
  arcade: 'Rate controls, protected stalls and speeds, forgiving touchdowns. Point and fly.',
  assisted: 'Real aerodynamics, with auto-coordination, wing levelling, and stall and overspeed protection.',
  simulation: 'Raw controls: torque, P-factor, adverse yaw and spins. Use the rudder and trim.',
};
const TIME_LABEL: Record<TimePreset, string> = { dawn: 'Dawn', day: 'Day', golden: 'Golden', dusk: 'Dusk', night: 'Night' };
const QUALITY_INFO: Record<QualityName, string> = {
  low: 'Light on the GPU: shorter view of the trees, no water reflections.',
  medium: 'Balanced. Resolution scales automatically to hold 60 fps.',
  high: 'Full detail: volumetric clouds at half resolution, mirror-calm fjords.',
};

const KEY_ROWS: [string, Action[]][] = [
  ['Pitch', ['pitchDown', 'pitchUp']],
  ['Roll', ['rollLeft', 'rollRight']],
  ['Rudder', ['yawLeft', 'yawRight']],
  ['Throttle', ['throttleUp', 'throttleDown']],
  ['Brakes', ['brake']],
  ['Drop a parcel (in the air)', ['drop']],
  ['Flaps', ['flapsDown', 'flapsUp']],
  ['Gear', ['gear']],
  ['Trim', ['trimUp', 'trimDown']],
  ['Camera', ['camera', 'camChase', 'camCockpit', 'camCinematic']],
  ['Landing light', ['light']],
  ['Map · HUD', ['map', 'hud']],
  ['Fullscreen', ['fullscreen']],
  ['Pause', ['pause']],
  ['Controls', ['help']],
  ['Restart', ['restart']],
];

function hhmm(h: number): string {
  const t = ((h % 24) + 24) % 24;
  const hh = Math.floor(t);
  const mm = Math.floor((t - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function compass(deg: number): string {
  const names = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export class UI {
  readonly prefs: Prefs;
  private readonly menu: HTMLElement;
  private readonly controlsSheet: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly results: HTMLElement;
  private readonly toasts: HTMLElement;
  private readonly caption: HTMLElement;
  private readonly pauseMap: PauseMap;
  /** the ring run's circuits and the searches, beside the menu */
  private readonly courses: TilePane;
  private readonly searches: TilePane;
  /** on a phone a pane covers the menu: open from choosing Ring run or Search until Back or a tile */
  private paneOpen = false;
  private readonly narrow = matchMedia('(max-width: 760px)');
  /** what the pause screen's left panel shows */
  private pauseTab: PauseTab = 'map';

  constructor(private readonly root: HTMLElement, private readonly app: App) {
    this.prefs = prefs;
    root.innerHTML = `
      <section class="screen menu hidden" data-screen="menu">
        <div class="scrim"></div>
        <div class="menu-panel glass" role="dialog" aria-label="Main menu">
          <div class="menu-body">
          <h1 class="brand">ICARUS</h1>
          <div class="brand-sub">Fjord flights at the edge of night</div>
          <div class="section"><div class="label">Mode</div><div class="cards" data-group="mode"></div><div class="seg-note mode-note" data-note="mode"></div>
            <div class="seg sub-seg" data-group="start"></div></div>
          <div class="section"><div class="label">Time of day <span class="hint" data-hint="time"></span></div><div class="seg" data-group="time"></div></div>
          <div class="section"><div class="label">Flight model</div><div class="seg" data-group="model"></div><div class="seg-note" data-note="model"></div></div>
          <div class="section"><div class="label">Graphics</div><div class="seg" data-group="quality"></div><div class="seg-note" data-note="quality"></div></div>
          <div class="touch-note" data-touch hidden>Icarus is flown with a keyboard. On a touch screen you can enjoy the flight from the cinematic camera.</div>
          </div>
          <div class="menu-actions">
            <button class="btn primary fly" data-act="fly">Fly <span class="kbd">Enter</span></button>
            <div class="menu-foot">
              <div class="foot-links"><button class="linkish" data-act="controls">Controls</button><button class="linkish" data-act="fullscreen">Fullscreen</button></div>
              <span>Procedural · no assets</span>
            </div>
          </div>
        </div>
        <div class="course-pane glass hidden" data-courses role="region" aria-label="Ring run circuits">
          <div class="pane-head"><button type="button" class="linkish back" data-act="pane-back">‹ Back</button><h3>Circuits</h3></div>
          <div class="course-grid" data-pane-grid></div>
          <div class="seg-note" data-pane-note></div>
        </div>
        <div class="course-pane glass hidden" data-searches role="region" aria-label="Searches">
          <div class="pane-head"><button type="button" class="linkish back" data-act="pane-back">‹ Back</button><h3>Searches</h3></div>
          <div class="course-grid" data-pane-grid></div>
          <div class="seg-note" data-pane-note></div>
        </div>
        <div class="controls-sheet glass hidden" data-sheet>
          <h3>Controls</h3>
          <div class="keys" data-keys></div>
          <div class="note">Keys follow your keyboard layout. Drag with the mouse to look around. The aircraft is an amphibian: gear down for the strips, gear up for the water.</div>
        </div>
        <div class="caption"><b>69.6° N</b>Late September · Northern Norway</div>
      </section>
      <section class="screen hidden" data-screen="pause">
        <div class="scrim"></div>
        <div class="pause-layout">
        <div class="pause-panel glass" data-pause-panel>
          <div class="panel-head">
            <div class="seg panel-tabs" role="tablist" aria-label="Map and controls">
              <button type="button" role="tab" data-tab="map">Map</button>
              <button type="button" role="tab" data-tab="controls">Controls <span class="kbd">${keyLabel('KeyI')}</span></button>
            </div>
            <span class="map-readout" data-map-readout aria-live="polite"></span>
          </div>
          <div class="map-frame" data-tab-body="map">
            <canvas aria-label="Map of the fjord, north up, with the aircraft"></canvas>
            <div class="map-tools">
              <button type="button" data-map="in" aria-label="Zoom in" title="Zoom in">+</button>
              <button type="button" data-map="out" aria-label="Zoom out" title="Zoom out">−</button>
              <button type="button" data-map="centre" aria-label="Back to the aircraft" title="Back to the aircraft">◎</button>
            </div>
          </div>
          <div class="panel-keys" data-tab-body="controls" hidden>
            <div class="inner">
              <div class="keys" data-keys></div>
              <div class="note">Drag with the mouse to look around. The aircraft is an amphibian: gear down for the strips, gear up for the water.</div>
            </div>
          </div>
          <div class="panel-foot" data-panel-foot></div>
        </div>
        <div class="modal glass" role="dialog" aria-label="Paused">
          <h2>Paused</h2>
          <div class="sub" data-pause-sub></div>
          <div class="slider"><div class="row"><span class="label">Time of day</span><span class="v" data-v="time"></span></div><input type="range" min="0" max="24" step="0.0167" data-slider="time" aria-label="Time of day"></div>
          <div class="slider"><div class="row"><span class="label">Clouds</span><span class="v" data-v="clouds"></span></div><input type="range" min="0" max="1" step="0.01" data-slider="clouds" aria-label="Cloud cover"></div>
          <div class="slider"><div class="row"><span class="label">Wind</span><span class="v" data-v="wind"></span></div><input type="range" min="0" max="15" step="0.1" data-slider="wind" aria-label="Wind speed"></div>
          <div class="slider"><div class="row"><span class="label">Wind from</span><span class="v" data-v="windFrom"></span></div><input type="range" min="0" max="359" step="1" data-slider="windFrom" aria-label="Wind direction"></div>
          <div class="slider"><div class="row"><span class="label">Volume</span><span class="v" data-v="volume"></span></div><input type="range" min="0" max="1" step="0.01" data-slider="volume" aria-label="Volume"></div>
          <div class="divider"></div>
          <div class="inline-seg"><span class="label">Flight model</span><div class="seg" data-group="pmodel"></div></div>
          <div class="inline-seg"><span class="label">Graphics</span><div class="seg" data-group="pquality"></div></div>
          <div class="divider"></div>
          <div class="btn-row">
            <button class="btn primary" data-act="resume">Resume <span class="kbd">${keyLabel('KeyP')}</span></button>
            <button class="btn" data-act="restart">Restart</button>
          </div>
          <div class="btn-row" style="margin-top:10px">
            <button class="btn" data-act="menu">Main menu</button>
            <button class="btn" data-act="fullscreen">Fullscreen</button>
          </div>
        </div>
        </div>
      </section>
      <section class="screen hidden" data-screen="results">
        <div class="scrim"></div>
        <div class="modal glass results" role="dialog" aria-label="Results" data-results></div>
      </section>
      <div class="toasts passthrough" data-toasts></div>`;
    const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
    this.menu = q('[data-screen="menu"]');
    this.controlsSheet = q('[data-sheet]');
    this.pause = q('[data-screen="pause"]');
    this.results = q('[data-screen="results"]');
    this.toasts = q('[data-toasts]');
    this.caption = q('.caption');
    this.pauseMap = new PauseMap(q('[data-pause-panel]'), app);
    this.courses = new TilePane(q('[data-courses]'), app, 'course', courseTiles());
    this.searches = new TilePane(q('[data-searches]'), app, 'search', searchTiles());
    this.narrow.addEventListener('change', () => this.syncPanes());
    addEventListener('resize', () => {
      for (const p of [this.courses, this.searches]) if (p.visible) p.draw();
    });
    if (matchMedia('(pointer: coarse)').matches) (q('[data-touch]') as HTMLElement).hidden = false;
    this.renderMenu();
    this.renderKeys();
    this.bindSliders();
    root.addEventListener('click', (e) => this.onClick(e));
    addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('fullscreenchange', () => this.syncFullscreen());
    this.syncFullscreen();
    void this.caption;
  }

  /** Fullscreen buttons (menu and pause) follow the state, and hide where fullscreen is unavailable. */
  private syncFullscreen(): void {
    const on = !!document.fullscreenElement;
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-act="fullscreen"]')) {
      b.hidden = !document.fullscreenEnabled;
      b.textContent = on ? 'Exit fullscreen' : 'Fullscreen';
      b.title = `${on ? 'Exit fullscreen' : 'Fullscreen'} (${actionLabel('fullscreen')})`;
    }
  }

  // ---------------------------------------------------------------- menu

  private seg<T extends string>(group: string, items: [T, string][], value: T): void {
    const el = this.root.querySelector(`[data-group="${group}"]`) as HTMLElement;
    el.innerHTML = items.map(([v, l]) => `<button type="button" data-${group}="${v}" class="${v === value ? 'on' : ''}" aria-pressed="${v === value}">${l}</button>`).join('');
  }

  private renderMenu(): void {
    const p = this.prefs;
    const cards = this.root.querySelector('[data-group="mode"]') as HTMLElement;
    cards.innerHTML = (Object.keys(MODE_INFO) as MenuMode[])
      .map((m) => `<button type="button" class="card ${m === p.mode ? 'on' : ''}" data-mode="${m}" aria-pressed="${m === p.mode}"><span class="t">${MODE_INFO[m].t}</span><span class="d">${MODE_INFO[m].d(p)}</span></button>`)
      .join('');
    this.seg('start', [['runway', 'Airstrip'], ['water', 'On the water'], ['air', 'Airborne']], p.start);
    (this.root.querySelector('[data-group="start"]') as HTMLElement).style.display = p.mode === 'free' ? '' : 'none';
    // (where the cards are titles only, the chosen mode's line goes under them)
    (this.root.querySelector('[data-note="mode"]') as HTMLElement).textContent = MODE_INFO[p.mode].d(p);
    this.seg('time', (Object.keys(TIME_PRESETS) as TimePreset[]).map((t) => [t, TIME_LABEL[t]] as [TimePreset, string]), p.time);
    (this.root.querySelector('[data-hint="time"]') as HTMLElement).textContent = hhmm(TIME_PRESETS[p.time]);
    this.seg('model', [['arcade', 'Arcade'], ['assisted', 'Assisted'], ['simulation', 'Simulation']], p.model);
    (this.root.querySelector('[data-note="model"]') as HTMLElement).textContent = MODEL_INFO[p.model];
    this.seg('quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], p.quality);
    (this.root.querySelector('[data-note="quality"]') as HTMLElement).textContent = QUALITY_INFO[p.quality];
    this.seg('pmodel', [['arcade', 'Arcade'], ['assisted', 'Assisted'], ['simulation', 'Sim']], p.model);
    this.seg('pquality', [['low', 'Low'], ['medium', 'Med'], ['high', 'High']], p.quality);
    this.courses.select(p.course);
    this.searches.select(p.search);
    this.syncPanes();
  }

  /**
   * The circuits show beside the menu while Ring run is chosen, the searches while Search is (not over
   * the controls sheet); on a phone, where they cover the menu, only once the mode has been picked,
   * until Back or a tile.
   */
  private syncPanes(): void {
    const open = this.isMenuOpen() && this.controlsSheet.classList.contains('hidden') && (!this.narrow.matches || this.paneOpen);
    for (const [pane, mode] of [[this.courses, 'rings'], [this.searches, 'search']] as const) {
      const on = open && this.prefs.mode === mode;
      if (on !== pane.visible) pane.show(on);
    }
  }

  /** The key list, in the menu's controls sheet and on the pause screen. */
  private renderKeys(): void {
    const html = KEY_ROWS.map(([label, acts]) => {
      const keys = acts.map((a) => actionLabel(a).split(' / ').map((k) => `<span class="kbd">${k}</span>`).join(''));
      return `<span class="k">${keys.join('<span style="opacity:.4;padding:0 2px">·</span>')}</span><span>${label}</span>`;
    }).join('');
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-keys]')) el.innerHTML = html;
  }

  /** Re-render key labels once the keyboard layout is known. */
  refreshKeys(): void {
    this.renderKeys();
  }

  showMenu(): void {
    this.hideAll();
    this.menu.classList.remove('hidden');
    this.renderMenu();
  }

  isMenuOpen(): boolean {
    return !this.menu.classList.contains('hidden');
  }

  // ---------------------------------------------------------------- pause

  private bindSliders(): void {
    this.root.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((inp) => {
      inp.addEventListener('input', () => this.onSlider(inp));
    });
  }

  private syncSliders(): void {
    const s = this.app.settings;
    const set = (name: string, v: number, label: string) => {
      const inp = this.root.querySelector(`[data-slider="${name}"]`) as HTMLInputElement;
      inp.value = String(v);
      const min = Number(inp.min);
      const max = Number(inp.max);
      inp.style.setProperty('--fill', `${((v - min) / (max - min)) * 100}%`);
      (this.root.querySelector(`[data-v="${name}"]`) as HTMLElement).textContent = label;
    };
    set('time', s.timeOfDay, hhmm(s.timeOfDay));
    set('clouds', s.clouds, `${Math.round(s.clouds * 100)}%`);
    set('wind', s.windSpeed, `${Math.round(s.windSpeed * 1.944)} kt`);
    set('windFrom', s.windFrom, `${String(Math.round(s.windFrom)).padStart(3, '0')}° ${compass(s.windFrom)}`);
    set('volume', s.volume, `${Math.round(s.volume * 100)}%`);
  }

  private onSlider(inp: HTMLInputElement): void {
    const s = this.app.settings;
    const v = Number(inp.value);
    const k = inp.dataset.slider;
    if (k === 'time') s.timeOfDay = v;
    else if (k === 'clouds') s.clouds = v;
    else if (k === 'wind') s.windSpeed = v;
    else if (k === 'windFrom') s.windFrom = v;
    else if (k === 'volume') s.volume = v;
    this.app.applySettings();
    // keep only the one moved (not the time of day: the menu's is a preset): a search flies in its
    // own wind, which must not become the menu's
    if (k === 'wind') this.prefs.windSpeed = v;
    else if (k === 'windFrom') this.prefs.windFrom = v;
    else if (k === 'clouds') this.prefs.clouds = v;
    else if (k === 'volume') this.prefs.volume = v;
    savePrefs();
    this.syncSliders();
  }

  showPause(tab: PauseTab = 'map'): void {
    this.hideAll();
    const s = this.app.session;
    const title = this.app.sessionKind === 'rings'
      ? `Ring run · ${courseDef(this.app.course).name}`
      : this.app.sessionKind === 'search'
        ? `Search · ${this.app.searchPlan?.def.name ?? ''}`
        : this.app.sessionKind === 'glide' ? 'Engine out' : this.app.sessionKind === 'drop' ? 'Supply drop' : this.app.sessionKind === 'landing' ? 'Landing' : 'Free flight';
    (this.root.querySelector('[data-pause-sub]') as HTMLElement).textContent = `${title} · ${formatTime(this.app.simTime).replace(/\.\d+$/, '')} in the air`;
    void s;
    this.syncSliders();
    this.renderMenu();
    this.pause.classList.remove('hidden');
    this.pauseMap.reset();
    // stacked on narrow screens, the panel is below the settings: start at the top, but bring the
    // controls into view when they were asked for
    (this.root.querySelector('.pause-layout') as HTMLElement).scrollTop = 0;
    this.setPauseTab(tab);
    if (tab === 'controls') this.revealPanel();
  }

  private revealPanel(): void {
    (this.root.querySelector('[data-pause-panel]') as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** The pause screen's left panel: the chart or the controls. */
  private setPauseTab(tab: PauseTab): void {
    this.pauseTab = tab;
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-tab]')) {
      b.classList.toggle('on', b.dataset.tab === tab);
      b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    }
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-tab-body]')) el.hidden = el.dataset.tabBody !== tab;
    (this.root.querySelector('[data-map-readout]') as HTMLElement).hidden = tab !== 'map';
    (this.root.querySelector('[data-panel-foot]') as HTMLElement).textContent =
      tab === 'map' ? 'Scroll to zoom · drag to move · double-click for the aircraft' : `Keys follow your keyboard layout · ${keyLabel('KeyI')} again to fly on`;
    if (tab === 'map') this.pauseMap.show();
    else this.pauseMap.hide();
  }

  /** I outside a flight: on the pause screen it shows the controls, or flies on if they already show; in the menu it opens or closes the sheet. */
  toggleControls(): void {
    if (this.isMenuOpen()) this.toggleSheet();
    else if (!this.pause.classList.contains('hidden')) {
      if (this.pauseTab === 'controls') this.app.resume();
      else {
        this.setPauseTab('controls');
        this.revealPanel();
      }
    }
  }

  // ---------------------------------------------------------------- results

  showResults(r: ModeResult): void {
    this.hideAll();
    const el = this.root.querySelector('[data-results]') as HTMLElement;
    const good = r.grade === 'S' || r.grade === 'A';
    el.innerHTML = `
      <div class="label">${r.title}</div>
      <div class="top">
        <div class="grade ${good ? '' : 'dim'}">${r.grade}</div>
        <div><div class="headline">${r.headline}</div><div class="subtitle">${r.subtitle}</div>${
          r.best ? `<div class="best${r.best.isNew ? ' new' : ''}">${r.best.isNew ? `New best on this ${r.mode === 'search' ? 'search' : 'circuit'}` : `Best ${formatTime(r.best.seconds)} · ${r.best.grade}`}</div>` : ''
        }</div>
      </div>
      <div class="metrics">${r.metrics
        .map((m) => `<div class="metric"><span class="ml">${m.label}${m.note ? ` <span style="color:var(--faint)">· ${m.note}</span>` : ''}</span><span class="mv">${m.value}</span><div class="bar"><i data-w="${Math.round(Math.max(0, Math.min(1, m.score)) * 100)}"></i></div></div>`)
        .join('')}</div>
      <div class="btn-row">
        <button class="btn primary" data-act="retry">Retry <span class="kbd">Enter</span></button>
        ${r.mode !== 'free' ? '<button class="btn" data-act="free">Free flight</button>' : ''}
        <button class="btn" data-act="menu">Menu</button>
      </div>`;
    this.results.classList.remove('hidden');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => el.querySelectorAll<HTMLElement>('.bar i').forEach((b) => (b.style.width = `${b.dataset.w}%`))),
    );
  }

  hideAll(): void {
    for (const s of [this.menu, this.pause, this.results]) s.classList.add('hidden');
    this.controlsSheet.classList.add('hidden');
    this.paneOpen = false;
    this.courses.show(false);
    this.searches.show(false);
    this.pauseMap.hide();
  }

  /** The menu's controls sheet, in place of the circuits or searches while it is open. */
  private toggleSheet(on = this.controlsSheet.classList.contains('hidden')): void {
    this.controlsSheet.classList.toggle('hidden', !on);
    this.syncPanes();
  }

  // ---------------------------------------------------------------- toasts

  toast(html: string): void {
    const t = document.createElement('div');
    t.className = 'toast glass';
    t.innerHTML = html;
    this.toasts.appendChild(t);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild?.remove();
    setTimeout(() => t.remove(), 2300);
  }

  // ---------------------------------------------------------------- events

  private choose(group: string, value: string): void {
    const p = this.prefs;
    if (group === 'mode') {
      p.mode = value as MenuMode;
      this.paneOpen = p.mode === 'rings' || p.mode === 'search';
    } else if (group === 'course') {
      p.course = value as CourseId;
      this.paneOpen = false;
    } else if (group === 'search') {
      p.search = value as SearchId;
      this.paneOpen = false;
    } else if (group === 'start') p.start = value as StartPoint;
    else if (group === 'time') {
      p.time = value as TimePreset;
      this.app.settings.timeOfDay = TIME_PRESETS[p.time];
      this.app.applySettings();
    } else if (group === 'model' || group === 'pmodel') {
      p.model = value as FlightModel;
      this.app.settings.model = p.model;
      this.app.applySettings();
      if (group === 'pmodel') this.toast(`Flight model <i>·</i> ${value}`);
    } else if (group === 'quality' || group === 'pquality') {
      p.quality = value as QualityName;
      this.app.setQuality(p.quality);
    }
    savePrefs();
    this.renderMenu();
  }

  private onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    const btn = t.closest('button') as HTMLButtonElement | null;
    if (!btn) return;
    if (btn.dataset.tab) {
      this.app.audio.click();
      this.setPauseTab(btn.dataset.tab as PauseTab);
      return;
    }
    for (const g of ['mode', 'course', 'search', 'start', 'time', 'model', 'quality', 'pmodel', 'pquality']) {
      const v = btn.dataset[g];
      if (v !== undefined) {
        this.app.audio.start();
        this.app.audio.click();
        this.choose(g, v);
        return;
      }
    }
    const act = btn.dataset.act;
    if (!act) return;
    this.app.audio.start();
    this.app.audio.click();
    if (act === 'fly') this.fly();
    else if (act === 'controls') this.toggleSheet();
    else if (act === 'pane-back') {
      this.paneOpen = false;
      this.syncPanes();
    }
    else if (act === 'resume') this.app.resume();
    else if (act === 'restart' || act === 'retry') this.app.restartSession();
    else if (act === 'menu') this.app.enterMenu();
    else if (act === 'free') {
      this.menuSettings();
      this.app.startSession('free', 'runway');
    }
    else if (act === 'fullscreen') void toggleFullscreen();
  }

  /** The menu's time, model and wind (a search or a night circuit flown before set its own). */
  private menuSettings(): void {
    const p = this.prefs;
    Object.assign(this.app.settings, { timeOfDay: TIME_PRESETS[p.time], model: p.model, windFrom: p.windFrom, windSpeed: p.windSpeed });
    this.app.applySettings();
  }

  fly(): void {
    const p = this.prefs;
    this.menuSettings();
    this.app.startSession(p.mode, p.start, { course: p.course, search: p.search });
  }

  private onKey(e: KeyboardEvent): void {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      if (this.isMenuOpen()) {
        e.preventDefault();
        this.app.audio.start();
        this.fly();
      } else if (!this.results.classList.contains('hidden')) {
        e.preventDefault();
        this.app.restartSession();
      }
    } else if (e.code === 'Escape' && !this.results.classList.contains('hidden')) {
      this.app.enterMenu();
    } else if (e.code === 'Escape' && !this.controlsSheet.classList.contains('hidden')) {
      this.toggleSheet(false);
    } else if (e.code === 'Escape' && this.paneOpen && this.narrow.matches) {
      this.paneOpen = false;
      this.syncPanes();
    }
  }
}
