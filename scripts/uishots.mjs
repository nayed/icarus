// UI screenshots: menu (desktop + phone), controls sheet, the circuits and searches panes, in-flight HUD,
// pause overlay, results card.
import { startServer, launch, waitFrames, shot, report } from './harness.mjs';
const server = await startServer();
let failures = 0;
const check = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const all = [];
// the ring run's circuits pane
const pane = (page) => page.evaluate(() => ({
  on: !document.querySelector('[data-courses]').classList.contains('hidden'),
  tiles: document.querySelectorAll('[data-courses] .course-card').length,
  sel: document.querySelector('[data-courses] .course-card.on')?.dataset.course,
  card: document.querySelector('.card[data-mode="rings"] .d').textContent,
}));
// the searches pane
const searches = (page) => page.evaluate(() => ({
  on: !document.querySelector('[data-searches]').classList.contains('hidden'),
  circuits: !document.querySelector('[data-courses]').classList.contains('hidden'),
  tiles: document.querySelectorAll('[data-searches] .course-card').length,
  sel: document.querySelector('[data-searches] .course-card.on')?.dataset.search,
  card: document.querySelector('.card[data-mode="search"] .d').textContent,
}));
for (const [w, h, tag] of [[1920, 1080, 'desktop'], [390, 844, 'phone']]) {
  const { browser, page, problems } = await launch({ width: w, height: h });
  all.push(problems);
  await page.goto(`${server.url}?debug&q=medium`);
  await waitFrames(page, 3, 180000);
  await page.evaluate(() => { localStorage.clear(); window.__icarus.setAutoScale(false); });
  await page.waitForFunction(() => document.getElementById('boot').classList.contains('gone'), null, { timeout: 60000 });
  await sleep(4000);
  const state = await page.evaluate(() => window.__icarus.session.state());
  check(state === 'menu', `${tag}: boots into the menu (state ${state})`);
  await shot(page, `ui-${tag}-menu`);
  if (tag === 'desktop') {
    const fsState = () => page.evaluate(() => ({ on: !!document.fullscreenElement, label: document.querySelector('.menu-foot [data-act="fullscreen"]').textContent }));
    await page.click('.menu-foot [data-act="fullscreen"]');
    await sleep(500);
    const fs1 = await fsState();
    check(fs1.on && fs1.label === 'Exit fullscreen', `menu Fullscreen button enters fullscreen (label now "${fs1.label}")`);
    await page.click('.menu-foot [data-act="fullscreen"]');
    await sleep(500);
    const fs2 = await fsState();
    check(!fs2.on && fs2.label === 'Fullscreen', `pressing it again leaves fullscreen (label "${fs2.label}")`);
    await page.click('text=Controls');
    await sleep(500);
    await shot(page, `ui-${tag}-controls`);
    await page.click('text=Controls');
    // I opens and closes the same sheet
    const sheetOpen = () => page.evaluate(() => !document.querySelector('[data-sheet]').classList.contains('hidden'));
    await page.keyboard.press('KeyI');
    await sleep(300);
    const iOpen = await sheetOpen();
    await page.keyboard.press('KeyI');
    await sleep(300);
    check(iOpen && !(await sheetOpen()), 'I opens and closes the controls sheet in the menu');
    // a best run kept in this browser shows on its tile (a circuit's, and a search's)
    await page.evaluate(() => localStorage.setItem('icarus.best.v1', JSON.stringify({
      islands: { score: 85, grade: 'A', seconds: 301.5, model: 'assisted', date: '2026-11-13' },
      'search.kayak': { score: 88, grade: 'A', seconds: 255.2, model: 'assisted', date: '2026-11-28' },
    })));
    await page.click('.card[data-mode="rings"]');
    await sleep(500);
    const bests = await page.evaluate(() => [...document.querySelectorAll('[data-courses] .course-card [data-best]')].map((b) => b.textContent));
    check(bests.join('|') === '||Best 5:01.50 · A||||||', `the tiles show the best runs kept: ${JSON.stringify(bests)}`);
    let cp = await pane(page);
    check(cp.on && cp.tiles === 9 && cp.sel === 'fjord', `choosing Ring run shows the circuits beside the menu (${JSON.stringify(cp)})`);
    await page.click('.course-card[data-course="summits"]');
    await sleep(400);
    cp = await pane(page);
    check(cp.on && cp.sel === 'summits' && cp.card.includes('Tinderunden'), `a tile selects its circuit, and the pane stays (${JSON.stringify(cp)})`);
    await page.click('text=Controls');
    await sleep(300);
    const underSheet = (await pane(page)).on;
    await page.click('text=Controls');
    await sleep(400);
    check(!underSheet && (await pane(page)).on, 'the controls sheet takes the circuits\' place while it is open');
    await shot(page, `ui-${tag}-circuits`);
    // the searches: their own pane in the circuits' place, a tile each, the best kept on Kajakken's
    await page.click('.card[data-mode="search"]');
    await sleep(500);
    let sp = await searches(page);
    const searchBests = await page.evaluate(() => [...document.querySelectorAll('[data-searches] .course-card [data-best]')].map((b) => b.textContent));
    check(sp.on && !sp.circuits && sp.tiles === 4 && sp.sel === 'boat' && sp.card.startsWith('Sjarken'), `choosing Search shows the searches instead (${JSON.stringify(sp)})`);
    check(searchBests.join('|') === '|Best 4:15.20 · A||', `the search tiles show the best runs kept: ${JSON.stringify(searchBests)}`);
    await page.click('.course-card[data-search="tent"]');
    await sleep(400);
    sp = await searches(page);
    check(sp.on && sp.sel === 'tent' && sp.card.startsWith('Teltet'), `a tile selects its search, and the pane stays (${JSON.stringify(sp)})`);
    await shot(page, `ui-${tag}-searches`);
    await page.click('.card[data-mode="rings"]');
    await sleep(400);
    await page.click('[data-time="night"]');
    await sleep(2500);
    await shot(page, `ui-${tag}-menu-night`);
    await page.keyboard.press('Enter');
    await sleep(800);
    const started = await page.evaluate(() => ({ state: window.__icarus.session.state(), course: window.__icarus.session.course(), title: window.__icarus.session.hud()?.title }));
    check(started.state === 'flying' && started.course === 'summits' && started.title === 'Ring run · Tinderunden', `Enter starts the selected mode on the selected circuit (${JSON.stringify(started)})`);
    await page.keyboard.down('KeyR'); await sleep(600); await page.keyboard.up('KeyR');
    await sleep(2500);
    await shot(page, `ui-${tag}-hud-rings`);
    await page.keyboard.press('KeyC'); await sleep(1200);
    await shot(page, `ui-${tag}-hud-cockpit`);
    // fullscreen: K toggles it without pausing; any other exit (the browser's Esc) pauses the flight
    const fsFlight = () => page.evaluate(() => ({ on: !!document.fullscreenElement, state: window.__icarus.session.state() }));
    await page.keyboard.press('KeyK'); await sleep(400);
    await page.keyboard.press('KeyK'); await sleep(400);
    const k = await fsFlight();
    check(!k.on && k.state === 'flying', `K in and out of fullscreen keeps flying (${k.state})`);
    await page.keyboard.press('KeyK'); await sleep(400);
    await page.evaluate(() => document.exitFullscreen()); // what the browser does on Esc
    await sleep(400);
    const e = await fsFlight();
    check(!e.on && e.state === 'paused', `leaving fullscreen the browser's way pauses the flight (${e.state})`);
    await page.keyboard.press('KeyP'); await sleep(600);
    check((await fsFlight()).state === 'flying', 'P resumes');
    await page.keyboard.press('Escape');
    await sleep(600);
    check((await page.evaluate(() => window.__icarus.session.state())) === 'paused', 'Esc pauses');
    await shot(page, `ui-${tag}-pause`);
    // drag the clouds slider and check the value label follows
    const slider = await page.$('[data-slider="clouds"]');
    const box = await slider.boundingBox();
    await page.mouse.click(box.x + box.width * 0.85, box.y + box.height / 2);
    await sleep(300);
    const cloudsLabel = await page.textContent('[data-v="clouds"]');
    check(/\d+%/.test(cloudsLabel) && Number(cloudsLabel.replace('%', '')) > 70, `clouds slider sets ${cloudsLabel}`);
    await page.keyboard.press('Escape');
    await sleep(400);
    check((await page.evaluate(() => window.__icarus.session.state())) === 'flying', 'Esc resumes');
    // I: pauses on the controls list; I again flies on; P pauses on the map; the tabs switch
    const panel = () => page.evaluate(() => ({
      state: window.__icarus.session.state(),
      keys: !document.querySelector('[data-tab-body="controls"]').hidden,
      map: !document.querySelector('[data-tab-body="map"]').hidden && window.app.ui.pauseMap.open,
      rows: document.querySelectorAll('.panel-keys .keys .k').length,
    }));
    await page.keyboard.press('KeyI');
    await sleep(500);
    let pn = await panel();
    check(pn.state === 'paused' && pn.keys && !pn.map && pn.rows === 15, `I pauses on the controls (${pn.rows} rows)`);
    await shot(page, `ui-${tag}-pause-controls`);
    await page.keyboard.press('KeyI');
    await sleep(400);
    check((await panel()).state === 'flying', 'I again flies on');
    await page.keyboard.press('KeyP');
    await sleep(400);
    pn = await panel();
    check(pn.state === 'paused' && pn.map && !pn.keys, 'P pauses on the map');
    await page.click('[data-tab="controls"]');
    await sleep(200);
    pn = await panel();
    check(pn.keys && !pn.map, 'the Controls tab shows the keys');
    await page.click('[data-tab="map"]');
    await sleep(200);
    pn = await panel();
    check(pn.map && !pn.keys, 'the Map tab shows the chart');
    await page.keyboard.press('KeyI');
    await sleep(200);
    pn = await panel();
    check(pn.state === 'paused' && pn.keys, 'I on the map switches to the controls');
    await page.keyboard.press('KeyP');
    await sleep(400);
    check((await panel()).state === 'flying', 'P resumes');
    // results: a landing flown by the autopilot (fast-forwarded)
    await page.evaluate(() => { window.__icarus.setTime(18.0); window.__icarus.session.start('landing', undefined, undefined, 'home'); window.__icarus.setFixedDt(1 / 12); window.__icarus.session.autoLanding(false); });
    await page.waitForFunction(() => window.__icarus.session.state() === 'results', null, { timeout: 240000 });
    await page.evaluate(() => window.__icarus.setFixedDt(null));
    await sleep(1800);
    await shot(page, `ui-${tag}-results`);
    const grade = await page.textContent('.grade');
    check(!!grade, `results card shows grade ${grade}`);
    await page.keyboard.press('Escape');
    await sleep(800);
    check((await page.evaluate(() => window.__icarus.session.state())) === 'menu', 'Esc on results returns to the menu');
    // a search from the menu flies in its own time and wind; the next flight is back in the menu's
    const air = () => page.evaluate(() => ({ title: window.__icarus.session.hud()?.title, time: window.app.settings.timeOfDay, wind: [window.app.settings.windFrom, window.app.settings.windSpeed] }));
    await page.click('.card[data-mode="search"]');
    await sleep(300);
    await page.keyboard.press('Enter');
    await sleep(800);
    const teltet = await air();
    check(teltet.title === 'Search · Teltet' && Math.abs(teltet.time - 23) < 0.1 && teltet.wind.join() === '90,2.5', `Enter starts the selected search in its own time and wind (${JSON.stringify(teltet)})`);
    await page.evaluate(() => window.app.enterMenu());
    await sleep(500);
    await page.click('.card[data-mode="free"]');
    await sleep(300);
    await page.keyboard.press('Enter');
    await sleep(800);
    const back = await air();
    check(back.title === 'Free flight' && back.wind.join() === '40,4', `the next flight is back in the menu's wind (${JSON.stringify(back)})`);
  } else {
    await page.evaluate(() => document.querySelector('.menu-body').scrollTop = 400);
    await sleep(300);
    await shot(page, `ui-${tag}-menu-scrolled`);
    // the circuits cover the menu on a phone: open from Ring run, closed by Back or by a circuit
    await page.click('.card[data-mode="rings"]');
    await sleep(500);
    let cp = await pane(page);
    check(cp.on && cp.tiles === 9, `phone: Ring run opens the circuits over the menu (${JSON.stringify(cp)})`);
    await shot(page, `ui-${tag}-circuits`);
    await page.click('[data-courses] [data-act="pane-back"]');
    await sleep(500);
    check(!(await pane(page)).on, 'phone: Back returns to the menu');
    // the searches the same way
    await page.click('.card[data-mode="search"]');
    await sleep(500);
    let sp = await searches(page);
    check(sp.on && sp.tiles === 4, `phone: Search opens the searches over the menu (${JSON.stringify(sp)})`);
    await shot(page, `ui-${tag}-searches`);
    await page.click('[data-searches] [data-act="pane-back"]');
    await sleep(500);
    check(!(await searches(page)).on, 'phone: Back returns to the menu from the searches');
    await page.click('.card[data-mode="search"]');
    await sleep(400);
    await page.click('.course-card[data-search="kayak"]');
    await sleep(500);
    sp = await searches(page);
    check(!sp.on && sp.sel === 'kayak' && sp.card.startsWith('Kajakken'), `phone: a search selects it and returns to the menu (${JSON.stringify(sp)})`);
    await page.click('.card[data-mode="rings"]');
    await sleep(400);
    await page.click('.course-card[data-course="summits"]');
    await sleep(500);
    cp = await pane(page);
    check(!cp.on && cp.sel === 'summits' && cp.card.includes('Tinderunden'), `phone: a circuit selects it and returns to the menu (${JSON.stringify(cp)})`);
  }
  await browser.close();
}
const ok = all.every((p) => report(p)) && failures === 0;
console.log(ok ? 'UI OK' : `UI FAILED (${failures})`);
await server.close();
process.exit(ok ? 0 : 1);
