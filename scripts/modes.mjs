// Game modes end to end: ring run (clean on each circuit, the mail run with its landing, and corner-cutting), landing on the mountain strip (good and hard) and on
// Hjelle, free-flight crash, free flight from a random airstrip, from a random spot on the water and from one in
// the air, landings on a random strip, each search flown to the pickup, engine-out glides, and a supply run.
// node scripts/modes.mjs [--only=rings,landing,free,search,glide,drop] [--model=…] [--q=…] [--t=…]
import { startServer, launch, waitFrames, shot, report } from './harness.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
// --only=rings,landing,free,search,glide,drop runs just those modes' checks (default: all)
const ONLY = ['rings', 'landing', 'free', 'search', 'glide', 'drop'];
const only = args.only ? args.only.split(',') : ONLY;
for (const o of only) if (!ONLY.includes(o)) throw new Error(`--only: no ${o} (${ONLY.join(', ')})`);
const want = (mode) => only.includes(mode);
const server = await startServer();
const { browser, page, problems } = await launch({ width: 1280, height: 720 });
let failures = 0;
const check = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) failures++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function open(mode, extra = '') {
  await page.goto(`${server.url}?debug&q=${args.q ?? 'low'}&mode=${mode}&model=${args.model ?? 'assisted'}&t=${args.t ?? 'golden'}${extra}`);
  await waitFrames(page, 3, 180000);
  await page.evaluate(() => { window.__icarus.setAutoScale(false); window.__icarus.setFixedDt(1 / 15); });
}
async function waitResult(timeoutMs, onTick) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await page.evaluate(() => window.__icarus.session.result());
    if (r) return r;
    if (onTick) await onTick();
    await sleep(250);
  }
  return null;
}
const metrics = (r) => r.metrics.map((m) => `${m.label} ${m.value}`).join(', ');
const angle = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
let hud, shots, r, st;

if (want('rings')) {
  console.log('\n== ring run, autopilot through the gates');
  await open('rings');
  hud = await page.evaluate(() => window.__icarus.session.hud());
  check(hud?.target && hud.timer === '0:00.00' && hud.map?.gates?.length === 14 && hud.map.gateStates[0] === 1, `HUD before the first gate: ${JSON.stringify({ ...hud, map: `${hud?.map?.gates?.length} gates, the first one next` })}`);
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  r = await waitResult(240000, async () => {
    const h = await page.evaluate(() => window.__icarus.session.hud());
    if (shots === 0 && h.timerSub?.startsWith('Gate 3')) { shots++; await shot(page, 'mode-rings-chase'); await page.evaluate(() => window.__icarus.setCameraMode('cinematic')); }
    else if (shots === 1 && h.timerSub?.startsWith('Gate 9')) { shots++; await shot(page, 'mode-rings-cinematic'); await page.evaluate(() => window.__icarus.setCameraMode('cockpit')); }
    else if (shots === 2 && h.timerSub?.startsWith('Gate 12')) { shots++; await shot(page, 'mode-rings-cockpit'); }
  });
  check(r && r.success && r.metrics[1].value === '14 / 14', `clean run: ${r ? `${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);
  check(r?.best?.isNew === true && (await page.textContent('.results .best')) === 'New best on this circuit', `the first clean run is the circuit's best: ${JSON.stringify(r?.best)}`);
  check((await page.evaluate(() => window.__icarus.session.state())) === 'results', 'app switched to the results state');

  console.log('\n== ring run on Tinderunden, round the summit, autopilot');
  await open('rings', '&course=summits');
  hud = await page.evaluate(() => window.__icarus.session.hud());
  check(hud?.title === 'Ring run · Tinderunden' && hud.map?.gates?.length === 14 && hud.map.gates[0].y > 1000, `HUD: ${hud?.title}, first gate at ${hud?.map?.gates?.[0]?.y} m`);
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  r = await waitResult(240000, async () => {
    const h = await page.evaluate(() => window.__icarus.session.hud());
    if (shots === 0 && h.timerSub?.startsWith('Gate 4')) { shots++; await shot(page, 'mode-summits-chase'); await page.evaluate(() => window.__icarus.setCameraMode('cinematic')); }
    else if (shots === 1 && h.timerSub?.startsWith('Gate 11')) { shots++; await shot(page, 'mode-summits-cinematic'); }
  });
  check(r && r.success && r.title === 'Tinderunden' && r.metrics[1].value === '14 / 14', `clean run: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== ring run on Holmeleia, round the island, autopilot');
  await open('rings', '&course=islands');
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  let minAgl = Infinity;
  r = await waitResult(240000, async () => {
    const [h, s] = await page.evaluate(() => [window.__icarus.session.hud(), window.__icarus.flight.state()]);
    minAgl = Math.min(minAgl, s.agl);
    if (shots === 0 && h.timerSub?.startsWith('Gate 3')) { shots++; await shot(page, 'mode-islands-chase'); await page.evaluate(() => window.__icarus.setCameraMode('cinematic')); }
    else if (shots === 1 && h.timerSub?.startsWith('Gate 9')) { shots++; await shot(page, 'mode-islands-cinematic'); }
  });
  check(r && r.success && r.title === 'Holmeleia' && r.metrics[1].value === '14 / 14' && minAgl > 30, `clean run, never below ${minAgl.toFixed(0)} m: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== ring run on Gjelet, down the gorge, autopilot');
  await open('rings', '&course=gorge');
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  minAgl = Infinity;
  r = await waitResult(240000, async () => {
    const [h, s] = await page.evaluate(() => [window.__icarus.session.hud(), window.__icarus.flight.state()]);
    minAgl = Math.min(minAgl, s.agl);
    if (shots === 0 && h.timerSub?.startsWith('Gate 5')) { shots++; await shot(page, 'mode-gorge-chase'); await page.evaluate(() => window.__icarus.setCameraMode('cinematic')); }
    else if (shots === 1 && h.timerSub?.startsWith('Gate 10')) { shots++; await shot(page, 'mode-gorge-cinematic'); }
  });
  check(r && r.success && r.title === 'Gjelet' && r.metrics[1].value === '14 / 14' && minAgl > 30, `clean run, never below ${minAgl.toFixed(0)} m: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== ring run on Plaskruta, with three splash lanes, autopilot');
  await open('rings', '&course=splash');
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  const splashes = [];
  r = await waitResult(300000, async () => {
    const h = await page.evaluate(() => window.__icarus.session.hud());
    if (h.prompt?.startsWith('Splash') && !splashes.includes(h.prompt)) splashes.push(h.prompt);
    if (shots === 0 && h.target?.label === 'SPLASH' && h.target.dist < 450) { shots++; await shot(page, 'mode-splash-lane'); }
    else if (shots === 1 && splashes.some((p) => p.includes('fpm'))) { shots++; await shot(page, 'mode-splash-touch'); }
  });
  const splashLine = r?.metrics.find((m) => m.label === 'Splashes')?.value;
  check(r && r.success && r.title === 'Plaskruta' && r.metrics[1].value === '11 / 11' && splashLine === '3 / 3', `clean run: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);
  check(splashes.filter((p) => p.includes('fpm')).length === 3, `three splashes called out: ${splashes.join(' / ')}`);

  console.log('\n== ring run on Nordlysruta, at night under the aurora, autopilot');
  await open('rings', '&course=aurora');
  await waitFrames(page, 10);
  const night = await page.evaluate(() => ({ time: window.app.settings.timeOfDay }));
  check(Math.abs(night.time - 23) < 0.1, `flown at 23:00 whatever the menu says (${night.time.toFixed(2)} h)`);
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  r = await waitResult(300000, async () => {
    const h = await page.evaluate(() => window.__icarus.session.hud());
    if (shots === 0 && h.timerSub?.startsWith('Gate 5')) { shots++; await shot(page, 'mode-aurora-chase'); await page.evaluate(() => window.__icarus.setCameraMode('cockpit')); }
    else if (shots === 1 && h.timerSub?.startsWith('Gate 10')) { shots++; await shot(page, 'mode-aurora-cockpit'); }
  });
  check(r && r.success && r.title === 'Nordlysruta' && r.metrics[1].value === '17 / 17', `clean run: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== ring run on Trappa, the spiral climb to Hestskar, autopilot');
  await open('rings', '&course=stairs');
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  r = await waitResult(300000, async () => {
    const h = await page.evaluate(() => window.__icarus.session.hud());
    if (shots === 0 && h.timerSub?.startsWith('Gate 9')) { shots++; await shot(page, 'mode-stairs-spiral'); await page.evaluate(() => window.__icarus.setCameraMode('cinematic')); }
    else if (shots === 1 && h.timerSub?.startsWith('Gate 21')) { shots++; await shot(page, 'mode-stairs-top'); }
  });
  check(r && r.success && r.title === 'Trappa' && r.metrics[1].value === '22 / 22', `clean run: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== ring run on Rundturen, the grand tour, autopilot');
  await open('rings', '&course=tour');
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  r = await waitResult(360000, async () => {
    const h = await page.evaluate(() => window.__icarus.session.hud());
    if (shots === 0 && h.timerSub?.startsWith('Gate 13')) { shots++; await shot(page, 'mode-tour-notch'); }
    else if (shots === 1 && h.timerSub?.startsWith('Gate 20')) { shots++; await shot(page, 'mode-tour-dive'); }
  });
  check(r && r.success && r.title === 'Rundturen' && r.metrics[1].value === '23 / 23', `clean run: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== mail run on Postruta: take off from Hestskar, the gates, land on Vatne, autopilot');
  await open('rings', '&course=mail');
  hud = await page.evaluate(() => window.__icarus.session.hud());
  st = await page.evaluate(() => window.__icarus.flight.state());
  check(hud?.title === 'Ring run · Postruta' && st.wheelsOnGround > 0 && Math.abs(st.y - 800) < 10, `on the Hestskar runway: ${hud?.title}, ${st.wheelsOnGround} wheels down at ${st.y.toFixed(0)} m, heading ${st.heading.toFixed(0)}°`);
  await page.evaluate(() => window.__icarus.session.autoRings(0));
  shots = 0;
  let landingHud = null;
  r = await waitResult(300000, async () => {
    const h = await page.evaluate(() => window.__icarus.session.hud());
    if (h.landing && !landingHud) landingHud = h;
    if (shots === 0 && h.timerSub?.startsWith('Gate 2')) { shots++; await shot(page, 'mode-mail-chase'); }
    else if (shots === 1 && h.landing && h.landing.dist < 900) { shots++; await shot(page, 'mode-mail-final'); }
  });
  check(!!landingHud && landingHud.target?.label === 'AIM' && landingHud.timerSub.startsWith('Land on Vatne'), `after the last gate the HUD guides the landing: ${landingHud ? `${landingHud.timerSub}, threshold ${landingHud.landing.dist.toFixed(0)} m` : 'never'}`);
  check(r && r.success && r.title === 'Postruta' && r.metrics[1].value === '14 / 14' && r.metrics.some((m) => m.label === 'Landing'), `delivered: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== ring run, cutting 45 m wide of every gate');
  await open('rings');
  await page.evaluate(() => window.__icarus.session.autoRings(45));
  r = await waitResult(240000);
  check(r && r.metrics[1].value !== '14 / 14' && r.subtitle.includes('missed'), `misses are penalised: ${r ? `${r.grade} ${r.headline} (${r.subtitle})` : 'no result'}`);
  check(r?.best && !r.best.isNew && (await page.textContent('.results .best')).startsWith('Best 5:'), `a slower run leaves the best alone: ${await page.textContent('.results .best')}`);
}

if (want('landing')) {
  console.log('\n== landing on the mountain strip, autopilot');
  await open('landing', '&strip=mountain');
  hud = await page.evaluate(() => window.__icarus.session.hud());
  check(hud?.landing && hud.landing.dist > 3000, `landing HUD: ${hud?.landing ? `threshold ${hud.landing.dist.toFixed(0)} m, glide ${hud.landing.glideDev.toFixed(0)} m, centre ${hud.landing.centreDev.toFixed(0)} m` : 'missing'}`);
  await page.evaluate(() => window.__icarus.session.autoLanding(false));
  let shotL = false;
  r = await waitResult(240000, async () => {
    const s = await page.evaluate(() => window.__icarus.flight.state());
    if (!shotL && s.agl < 35) { shotL = true; await shot(page, 'mode-landing-final'); }
  });
  check(r && r.success && ['S', 'A', 'B'].includes(r.grade), `good landing: ${r ? `${r.grade} score ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);
  await sleep(500);
  await shot(page, 'mode-landing-stopped');

  console.log('\n== landing on the mountain strip, flown into the ground');
  await open('landing', '&strip=mountain');
  await page.evaluate(() => window.__icarus.session.autoLanding(true));
  r = await waitResult(240000);
  check(r && (!r.success || ['C', 'D', 'F'].includes(r.grade)), `hard landing: ${r ? `${r.grade} score ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);

  console.log('\n== landing on the Hjelle strip (a short final over the fjord), autopilot');
  await open('landing', '&strip=north');
  hud = await page.evaluate(() => window.__icarus.session.hud());
  check(hud?.landing && hud.landing.dist > 2000 && hud.landing.dist < 2400, `on final ${hud?.landing ? `${hud.landing.dist.toFixed(0)} m from the threshold` : 'missing'}: "${hud?.prompt}"`);
  await page.evaluate(() => window.__icarus.session.autoLanding(false));
  r = await waitResult(240000);
  check(r && r.success && r.title === 'Hjelle fjord strip' && ['S', 'A', 'B'].includes(r.grade), `good landing: ${r ? `${r.title}: ${r.grade} score ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);
}

if (want('free')) {
  console.log('\n== free flight, dive into the sea');
  await open('free', '&start=air&air=-6000,420,2300,80');
  await page.evaluate(() => window.__icarus.flight.input({ pitch: -1, throttle: 1 }));
  r = await waitResult(60000);
  check(r && r.grade === 'F' && !r.success, `crash ends the session: ${r ? `${r.headline} — ${r.subtitle}` : 'no result'}`);
}

if (want('rings')) {
  console.log('\n== ring run, crash then retry');
  await open('rings');
  await page.evaluate(() => window.__icarus.flight.input({ pitch: -1, throttle: 1 }));
  r = await waitResult(90000);
  check(r && !r.success, `the crash ends the run: ${r ? `${r.grade} ${r.headline}` : 'no result'}`);
  // whether the wreck's engine has stopped depends on frame timing (a physics step after the crash in
  // the same frame stops it): force that state, then do what Retry does. The retry used to keep it stopped.
  await page.evaluate(() => { window.app.ac.engineOn = false; window.__icarus.flight.input(null); window.app.restartSession(); });
  await waitFrames(page, 30);
  const eng = await page.evaluate(() => ({ on: window.app.ac.engineOn, rpm: window.app.ac.rpm, thr: window.app.ac.throttle, state: window.__icarus.session.state() }));
  check(eng.state === 'flying' && eng.on && eng.rpm > 1500, `the retry starts with the engine running: ${Math.round(eng.rpm)} rpm at ${Math.round(eng.thr * 100)}% power`);
}

if (want('free')) {
  console.log('\n== menu flight: a crash restarts it, the menu stays');
  await page.evaluate(() => window.app.enterMenu());
  await waitFrames(page, 10);
  await page.evaluate(() => window.app.ac.crash('test'));
  await waitFrames(page, 20);
  const menu = await page.evaluate(() => ({ state: window.__icarus.session.state(), crashed: window.app.ac.crashed, on: window.app.ac.engineOn }));
  check(menu.state === 'menu' && !menu.crashed && menu.on, `background flight restarted with its engine, state stays ${menu.state}`);
}

if (want('free')) {
  console.log('\n== free flight from an airstrip: a random strip, lined up for its departure into the wind');
  // the menu's Fly with Free flight and Airstrip chosen
  const startFromMenu = () => page.evaluate(() => {
    const ui = window.app.ui;
    Object.assign(ui.prefs, { mode: 'free', start: 'runway' });
    ui.fly();
  });
  const where = () => page.evaluate(() => {
    const app = window.app;
    const id = window.__icarus.session.startStrip();
    return {
      id,
      state: window.__icarus.session.state(),
      onRunway: app.env.onRunway(app.ac.pos.x, app.ac.pos.z),
      speed: Math.hypot(app.ac.vel.x, app.ac.vel.z),
      heading: app.telemetry.heading,
      prompt: window.__icarus.session.hud()?.prompt ?? '',
      reason: app.ac.crashReason,
      dt: app.fixedDt,
      gear: app.ac.gear,
      wheels: app.ac.wheelsOnGround,
    };
  });
  const ids = [];
  const bad = [];
  let lined = 0;
  let named = 0;
  for (let k = 0; k < 12; k++) {
    await startFromMenu();
    await waitFrames(page, 3);
    const w = await where();
    const want = await page.evaluate((id) => {
      const app = window.app;
      // the departure most into the wind, as App.startFlight picks it
      const s = { coastal: [45, 225], mountain: [60, 240], north: [277], east: [262], south: [131, 311] }[id];
      const wind = app.settings.windFrom;
      return s.reduce((a, b) => (Math.cos(((wind - b) * Math.PI) / 180) > Math.cos(((wind - a) * Math.PI) / 180) ? b : a));
    }, w.id);
    ids.push(w.id);
    // gear down and on its wheels from the first frames (the flight before, in the menu, was gear up)
    if (w.state === 'flying' && w.onRunway && w.speed < 0.5 && w.gear === 1 && w.wheels >= 3 && Math.abs(((w.heading - want + 540) % 360) - 180) < 2) lined++;
    else bad.push(`${w.id}: ${w.state}${w.reason ? ` (${w.reason})` : ''}, ${w.onRunway ? 'on' : 'off'} the runway, ${w.speed.toFixed(2)} m/s, gear ${w.gear.toFixed(2)}, ${w.wheels} wheels down, heading ${w.heading.toFixed(1)} (want ${want})`);
    if (w.prompt.length > 0) named++;
  }
  const distinct = new Set(ids).size;
  const repeats = ids.filter((id, k) => k > 0 && id === ids[k - 1]).length;
  check(distinct >= 3 && repeats === 0, `12 flights from the menu: ${distinct} different strips, never the same twice in a row (${ids.join(', ')})`);
  check(lined === 12, `every start on the runway, at rest on its wheels, facing its departure into the wind (${lined}/12)${bad.length ? `: ${bad.join('; ')}` : ''}`);
  const last = await where();
  check(named === 12 && /strip\. Hold R/.test(last.prompt), `the start prompt names the strip: "${last.prompt}"`);
  await page.keyboard.press('Backspace');
  await waitFrames(page, 3);
  const again = await where();
  check(again.id === last.id && again.onRunway, `Restart keeps the strip (${last.id} → ${again.id})`);

  console.log('\n== free flight on the water: a random spot each time, facing into the wind');
  const afloat = () => page.evaluate(() => {
    const app = window.app;
    return {
      spot: window.__icarus.session.waterStart(),
      state: window.__icarus.session.state(),
      x: app.ac.pos.x,
      z: app.ac.pos.z,
      keel: app.ac.keelInWater,
      gear: app.ac.gear,
      speed: Math.hypot(app.ac.vel.x, app.ac.vel.z),
      heading: app.telemetry.heading,
      wind: app.settings.windFrom,
      reason: app.ac.crashReason,
    };
  });
  const spots = [];
  const adrift = [];
  for (let k = 0; k < 8; k++) {
    await page.evaluate(() => {
      const ui = window.app.ui;
      Object.assign(ui.prefs, { mode: 'free', start: 'water' });
      ui.fly();
    });
    await waitFrames(page, 3);
    const w = await afloat();
    spots.push(w);
    const at = Math.hypot(w.x - w.spot.x, w.z - w.spot.z);
    if (!(w.state === 'flying' && w.keel > 0 && w.gear === 0 && w.speed < 1 && at < 5 && angle(w.heading, w.spot.heading) < 2 && angle(w.spot.heading, w.wind) <= 70)) {
      adrift.push(`(${Math.round(w.spot.x)}, ${Math.round(w.spot.z)}) on ${w.spot.heading}°: ${w.state}${w.reason ? ` (${w.reason})` : ''}, ${at.toFixed(1)} m from it, ${w.keel} keel points in the water, gear ${w.gear.toFixed(2)}, ${w.speed.toFixed(2)} m/s, heading ${w.heading.toFixed(1)}, wind from ${w.wind}`);
    }
  }
  check(adrift.length === 0, `8 flights from the menu: afloat at the spot, gear up, at rest, facing its heading within 70° of the wind${adrift.length ? `: ${adrift.join('; ')}` : ''}`);
  const waters = spots.map((w) => w.spot.water);
  const places = new Set(spots.map((w) => `${Math.round(w.spot.x)},${Math.round(w.spot.z)}`)).size;
  check(places === 8 && waters.every((w, k) => k === 0 || w !== waters[k - 1]), `8 different spots, never the same water twice in a row (${waters.join(', ')})`);
  await page.keyboard.press('Backspace');
  await waitFrames(page, 3);
  const back = await afloat();
  const was = spots[7].spot;
  check(back.spot.x === was.x && back.spot.z === was.z && Math.hypot(back.x - was.x, back.z - was.z) < 5, `Restart keeps the spot (${Math.round(was.x)}, ${Math.round(was.z)})`);

  console.log('\n== free flight in the air: a random spot each time, well clear of the ground');
  const aloft = () => page.evaluate(() => {
    const app = window.app;
    return {
      spot: window.__icarus.session.airStart(),
      state: window.__icarus.session.state(),
      x: app.ac.pos.x,
      y: app.ac.pos.y,
      z: app.ac.pos.z,
      agl: app.telemetry.agl,
      ias: app.telemetry.ias,
      stall: app.telemetry.stallWarning,
      heading: app.telemetry.heading,
      reason: app.ac.crashReason,
    };
  });
  const flights = [];
  const off = [];
  for (let k = 0; k < 8; k++) {
    await page.evaluate(() => {
      const ui = window.app.ui;
      Object.assign(ui.prefs, { mode: 'free', start: 'air' });
      ui.fly();
    });
    await waitFrames(page, 3);
    const a = await aloft();
    flights.push(a);
    const from = Math.hypot(a.x - a.spot.x, a.z - a.spot.z);
    // 87 kt through the air, whatever the wind (it reads a little less on the airspeed indicator up high)
    if (!(a.state === 'flying' && a.agl > 140 && from < 60 && Math.abs(a.y - a.spot.y) < 10 && angle(a.heading, a.spot.heading) < 3 && a.ias > 38 && !a.stall)) {
      off.push(`(${Math.round(a.spot.x)}, ${Math.round(a.spot.y)}, ${Math.round(a.spot.z)}) on ${a.spot.heading}°: ${a.state}${a.reason ? ` (${a.reason})` : ''}, ${from.toFixed(0)} m from it, ${a.agl.toFixed(0)} m above the ground, heading ${a.heading.toFixed(1)}, ${(a.ias * 1.944).toFixed(0)} kt`);
    }
  }
  check(off.length === 0, `8 flights from the menu: flying from the spot on its heading at cruise speed, at least 140 m above the ground${off.length ? `: ${off.join('; ')}` : ''}`);
  const gaps = flights.slice(1).map((a, k) => Math.hypot(a.spot.x - flights[k].spot.x, a.spot.z - flights[k].spot.z));
  check(Math.min(...gaps) >= 6000, `each start at least 6 km from the one before (${gaps.map((g) => (g / 1000).toFixed(0)).join(', ')} km), heights ${flights.map((a) => Math.round(a.spot.y)).join(', ')} m`);
  await page.keyboard.press('Backspace');
  await waitFrames(page, 3);
  const again2 = await aloft();
  const prev = flights[7].spot;
  check(again2.spot.x === prev.x && again2.spot.y === prev.y && Math.hypot(again2.x - prev.x, again2.z - prev.z) < 60, `Restart keeps the spot (${Math.round(prev.x)}, ${Math.round(prev.y)}, ${Math.round(prev.z)})`);
}

if (want('landing')) {
  console.log('\n== landing: a random strip each time, on final for it');
  const onFinal = () => page.evaluate(() => {
    const app = window.app;
    const hud = window.__icarus.session.hud();
    return {
      id: window.__icarus.session.startStrip(),
      state: window.__icarus.session.state(),
      landing: hud?.landing ?? null,
      prompt: hud?.prompt ?? '',
      heading: app.telemetry.heading,
      ias: app.telemetry.ias,
      gear: app.ac.gear,
      agl: app.telemetry.agl,
    };
  });
  const finals = [];
  const offFinal = [];
  const RUNWAY = { coastal: 45, mountain: 60, north: 97, east: 82, south: 131 };
  for (let k = 0; k < 10; k++) {
    await page.evaluate(() => {
      const ui = window.app.ui;
      Object.assign(ui.prefs, { mode: 'landing' });
      ui.fly();
    });
    await waitFrames(page, 3);
    const f = await onFinal();
    finals.push(f);
    const l = f.landing;
    if (!(f.state === 'flying' && l && l.dist > 2000 && Math.abs(l.centreDev) < 5 && Math.abs(l.glideDev) < 15 && angle(f.heading, RUNWAY[f.id]) < 3 && f.gear === 1 && f.ias > 30 && f.agl > 100 && f.prompt.includes('strip ahead'))) {
      offFinal.push(`${f.id}: ${f.state}, ${l ? `${l.dist.toFixed(0)} m out, ${l.centreDev.toFixed(1)} m off the centreline, ${l.glideDev.toFixed(1)} m off the glide path` : 'no landing guide'}, heading ${f.heading.toFixed(1)}, ${(f.ias * 1.944).toFixed(0)} kt, gear ${f.gear}, ${f.agl.toFixed(0)} m up, "${f.prompt}"`);
    }
  }
  check(offFinal.length === 0, `10 landings from the menu: each on final for its strip, 2 km out or more, on the centreline and the glide path, gear down${offFinal.length ? `: ${offFinal.join('; ')}` : ''}`);
  const strips = finals.map((f) => f.id);
  check(new Set(strips).size >= 4 && strips.every((id, k) => k === 0 || id !== strips[k - 1]), `never the same strip twice in a row (${strips.join(', ')})`);
  await page.keyboard.press('Backspace');
  await waitFrames(page, 3);
  const re = await onFinal();
  check(re.id === strips[9] && re.landing && Math.abs(re.landing.dist - finals[9].landing.dist) < 50, `Restart keeps the strip (${strips[9]})`);
}

if (want('search')) {
  // each search, the autopilot knowing where they are (pinned by the seed): they hear it and signal (smoke by
  // day, a flare in the dark), it lands beside them, taxis alongside and picks them up
  const SEARCH = { boat: ['Sjarken', 15, '220,3', 'Orange smoke'], kayak: ['Kajakken', 18.5, '20,3', 'A flare'], tent: ['Teltet', 23, '90,2.5', 'A flare'] };
  for (const [id, [name, time, wind, signal]] of Object.entries(SEARCH)) {
    console.log(`\n== search ${name}, autopilot to the pickup`);
    await open('search', `&search=${id}&seed=1`);
    hud = await page.evaluate(() => window.__icarus.session.hud());
    const set = await page.evaluate(() => ({ time: window.app.settings.timeOfDay, wind: [window.app.settings.windFrom, window.app.settings.windSpeed].join(), gear: window.app.ac.gear, agl: window.app.telemetry.agl }));
    check(hud?.title === `Search · ${name}` && hud.target?.label === 'AREA' && hud.map?.search?.area && !hud.map.search.found, `HUD: ${hud?.title}, ${hud?.target?.label} ${(hud?.target?.dist / 1000).toFixed(1)} km, the circle on the map`);
    check(Math.abs(set.time - time) < 0.1 && set.wind === wind && set.gear === 0 && set.agl > 120, `in the air in its own time and wind, gear up: ${set.time.toFixed(2)} h, wind ${set.wind}, ${set.agl.toFixed(0)} m up`);
    const spot = await page.evaluate(() => window.__icarus.session.search().spot);
    await page.evaluate(() => window.__icarus.session.autoSearch());
    let heard = null;
    let found = null;
    shots = 0;
    r = await waitResult(420000, async () => {
      const h = await page.evaluate(() => window.__icarus.session.hud());
      if (!heard && h.prompt?.includes("o'clock")) {
        heard = h.prompt;
        await page.evaluate(() => window.__icarus.setFixedDt(1 / 60));
        await sleep(1500);
        await shot(page, `mode-search-${id}-signal`);
        await page.evaluate(() => window.__icarus.setFixedDt(1 / 15));
      }
      if (!found && h.map?.search?.found) found = h;
      if (shots === 0 && found && h.timerSub === 'Taxi alongside') { shots++; await shot(page, `mode-search-${id}-taxi`); }
    });
    check(!!heard && heard.startsWith(signal), `they heard it and signaled: "${heard}"`);
    check(!!found && found.target?.label === { boat: 'BOAT', kayak: 'KAYAK', tent: 'HIKERS' }[id], `found, then the HUD points at them: ${found ? `${found.target?.label} ${found.target?.dist.toFixed(0)} m` : 'never'}`);
    check(r && r.success && r.title === name && r.metrics.some((m) => m.label === 'Found after' && m.value !== 'not found'), `picked up: ${r ? `${r.title} ${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);
    check(r?.best?.isNew === true && (await page.textContent('.results .best')) === 'New best on this search', `the first pickup is the search's best: ${JSON.stringify(r?.best)}`);
    // a retry is a new search: somewhere else in the same circle
    await page.keyboard.press('Enter');
    await waitFrames(page, 3);
    const again = await page.evaluate(() => ({ state: window.__icarus.session.state(), spot: window.__icarus.session.search().spot }));
    check(again.state === 'flying' && Math.hypot(again.spot.x - spot.x, again.spot.z - spot.z) > 50, `Retry draws them somewhere new (${Math.round(spot.x)}, ${Math.round(spot.z)} → ${Math.round(again.spot.x)}, ${Math.round(again.spot.z)})`);
  }

  console.log('\n== Ukjent: a circle and a start drawn anywhere, in the menu\'s time and wind');
  await open('search', '&search=random&seed=3');
  const uk = await page.evaluate(() => ({ s: window.__icarus.session.search(), hud: window.__icarus.session.hud(), time: window.app.settings.timeOfDay, wind: [window.app.settings.windFrom, window.app.settings.windSpeed].join(), agl: window.app.telemetry.agl }));
  check(uk.s?.name === 'Ukjent' && uk.hud?.title === 'Search · Ukjent' && uk.hud.target?.label === 'AREA' && Math.abs(uk.time - 16.55) < 0.1 && uk.wind === '40,4' && uk.agl > 120, `${uk.s?.spot.lost} somewhere in a ${uk.s?.area.r} m circle at (${uk.s?.area.x}, ${uk.s?.area.z}), ${(uk.hud?.target?.dist / 1000).toFixed(1)} km off, at ${uk.time.toFixed(2)} h in the menu's wind ${uk.wind}, ${uk.agl.toFixed(0)} m up`);
}

if (want('glide')) {
  // engine out: the engine coughs and stops a few seconds in, the throttle does nothing after, and the
  // autopilot glides down to the landing the start was placed for; Retry keeps the start, but not after
  // the wind changed
  // (the third onto Vika the other way, in from the northeast: a wind from the southwest)
  for (const { seed, wind, way } of [{ seed: 7 }, { seed: 3 }, { seed: 7, wind: [220, 10], way: 225 }]) {
    console.log(`\n== engine out (start ${seed}${wind ? `, wind ${wind.join('/')}` : ''}): the engine stops, a glide down, autopilot`);
    await open('glide', `&seed=${seed}`);
    if (wind) {
      await page.evaluate(([from, speed, seed]) => {
        window.__icarus.flight.settings({ windFrom: from, windSpeed: speed });
        window.__icarus.session.start('glide', 'runway', undefined, undefined, seed);
      }, [...wind, seed]);
    }
    const gs = await page.evaluate(() => window.__icarus.session.glideStart());
    if (way) check(gs?.target.kind === 'strip' && gs.target.strip === 0 && gs.target.heading === way, `placed for Vika landed ${gs?.target.heading}`);
    hud = await page.evaluate(() => window.__icarus.session.hud());
    check(hud?.title === 'Engine out' && hud.timerSub === 'Cruise' && gs, `cruising toward a ${gs?.target.kind} ${(Math.hypot(gs.target.key.x - gs.x, gs.target.key.z - gs.z) / 1000).toFixed(1)} km off, ${gs?.y} m up`);
    await page.evaluate(() => window.__icarus.flight.input({ throttle: 1 }));
    await page.evaluate(() => window.__icarus.flight.advance(7));
    const dead = await page.evaluate(() => ({ rpm: window.app.ac.rpm, on: window.app.ac.engineOn, hud: window.__icarus.session.hud() }));
    check(!dead.on && dead.rpm < 300 && dead.hud.prompt?.startsWith('ENGINE FAILURE') && dead.hud.map?.reach?.r > 3000, `stopped 7 s in at full throttle: ${Math.round(dead.rpm)} rpm, "${dead.hud.prompt}", glide range ${(dead.hud.map?.reach?.r / 1000).toFixed(1)} km, strips in reach ${JSON.stringify(dead.hud.map?.reach?.strips)}`);
    await page.evaluate(() => { window.__icarus.flight.input(null); window.__icarus.session.autoGlide(); });
    shots = 0;
    r = await waitResult(300000, async () => {
      const st = await page.evaluate(() => window.__icarus.flight.state());
      if (shots === 0 && st.agl < 40) { shots++; await shot(page, `mode-glide-${seed}-final`); }
    });
    check(r && r.success && r.title === 'Engine out', `down: ${r ? `${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);
    await page.keyboard.press('Enter');
    await waitFrames(page, 3);
    const again = await page.evaluate(() => ({ state: window.__icarus.session.state(), s: window.__icarus.session.glideStart() }));
    check(again.state === 'flying' && again.s.x === gs.x && again.s.z === gs.z, `Retry keeps the start (${gs.x}, ${gs.z})`);
  }
  // the wind changed (as on the pause screen): Restart places a new start for it
  const before = await page.evaluate(() => window.__icarus.session.glideStart());
  const turned = await page.evaluate(() => {
    window.__icarus.flight.settings({ windFrom: 300, windSpeed: 6 });
    window.app.restartSession();
    return window.__icarus.session.glideStart();
  });
  check(turned.wind.from === 300 && turned.wind.speed === 6 && (turned.x !== before.x || turned.z !== before.z), `Restart after the wind changed (${before.wind.from}/${before.wind.speed} → 300/6): a new start (${turned.x}, ${turned.z}), for a ${turned.target.kind} landed ${turned.target.heading}°`);
}

if (want('drop')) {
  // supply drop: the cabins and the HUD, Space refused far from a cabin, Arcade's mark where a parcel would
  // come down, and the autopilot flying the run: each parcel near its cross; Retry keeps the run, but
  // not after the wind changed; the air gentler than in the other modes
  const seed = 5;
  console.log(`\n== supply drop (run ${seed}): three cabins, a parcel each, autopilot`);
  await open('drop', `&seed=${seed}`);
  const run = await page.evaluate(() => window.__icarus.session.dropRun());
  hud = await page.evaluate(() => window.__icarus.session.hud());
  check(hud?.title === 'Supply drop' && hud.target?.label === 'CABIN 1' && hud.map?.drop?.sites.length === 3 && run?.sites.length === 3, `cabin 1 ${(hud?.target?.dist / 1000).toFixed(1)} km off, three on the map: ${run?.sites.map((c) => `(${Math.round(c.x)}, ${Math.round(c.z)}) ${Math.round(c.y)} m`).join(', ')}`);
  await page.keyboard.press('Space');
  await waitFrames(page, 2);
  hud = await page.evaluate(() => window.__icarus.session.hud());
  check(hud.prompt?.startsWith('Too far') && hud.target?.label === 'CABIN 1', `Space far from the cabin: "${hud.prompt}"`);
  // fly it: the autopilot, five seconds at a time (a frame between: the drawn ground follows)
  const fly = async (until, limit = 1500) => {
    for (let t = 0; t < limit; t += 5) {
      const st = await page.evaluate(() => { window.__icarus.flight.advance(5); return { r: window.__icarus.session.result(), hud: window.__icarus.session.hud(), state: window.__icarus.flight.state() }; });
      await waitFrames(page, 1);
      if (await until(st)) return st;
    }
    return null;
  };
  await page.evaluate(() => window.__icarus.session.autoDrop());
  // (the first parcel away: a few frames for its canopy to open, and a look)
  const away = await fly(async (st) => st.hud?.target?.label === 'CABIN 2' || !!st.r);
  if (away) {
    await page.evaluate(() => window.__icarus.flight.advance(3));
    await waitFrames(page, 8);
    await shot(page, 'mode-drop-canopy');
  }
  check(!!away && !away.hud.mark, `parcel 1 away, on to cabin 2 (no aiming mark outside Arcade)`);
  const end = await fly(async (st) => !!st.r);
  r = end?.r;
  check(r && r.success && r.title === 'Supply drop' && r.subtitle === 'All cabins supplied' && r.metrics.slice(0, 3).every((m) => m.score > 0.8), `done: ${r ? `${r.grade} ${r.headline} (${r.subtitle}) — ${metrics(r)}` : 'no result'}`);
  await page.keyboard.press('Enter');
  await waitFrames(page, 3);
  const again = await page.evaluate(() => ({ state: window.__icarus.session.state(), run: window.__icarus.session.dropRun() }));
  check(again.state === 'flying' && again.run.sites[0].x === run.sites[0].x && again.run.next === 0, `Retry keeps the cabins (${Math.round(run.sites[0].x)}, ${Math.round(run.sites[0].z)})`);
  // the wind changed (as on the pause screen), Restart draws cabins for it; then back to the menu's
  const turned = await page.evaluate(() => {
    const app = window.app;
    const was = { windFrom: app.settings.windFrom, windSpeed: app.settings.windSpeed };
    Object.assign(app.settings, { windFrom: 220, windSpeed: 10 });
    app.applySettings();
    app.restartSession();
    const r = window.__icarus.session.dropRun();
    Object.assign(app.settings, was);
    app.applySettings();
    return r;
  });
  check(turned.wind.from === 220 && turned.wind.speed === 10 && turned.sites[0].x !== run.sites[0].x, `Restart after the wind changed: new cabins for it (${Math.round(turned.sites[0].x)}, ${Math.round(turned.sites[0].z)}, passes ${turned.sites.map((c) => Math.round(c.heading)).join('°, ')}°)`);
  // Arcade: near the cabin, a mark where a parcel dropped now would come down
  await page.evaluate((s) => window.__icarus.session.start('drop', 'runway', 'arcade', undefined, s), seed);
  await page.evaluate(() => window.__icarus.session.autoDrop());
  const near = await fly(async (st) => !!st.hud?.mark || !!st.r, 600);
  check(!!near?.hud?.mark, `Arcade marks where a parcel would land: ${near?.hud?.mark ? `${Math.round(near.hud.target.dist)} m from cabin 1` : 'no mark'}`);
  // gentler gusts on a supply run, and the game's again in the next mode
  const gusts = await page.evaluate(() => {
    const drop = window.app.env.gustiness;
    window.__icarus.session.start('free', 'air', 'assisted');
    return { drop, free: window.app.env.gustiness };
  });
  check(gusts.drop > 0 && gusts.drop < gusts.free, `gusts gentler on a supply run (${gusts.drop}) than in free flight after it (${gusts.free})`);
}

const ok = report(problems) && failures === 0;
console.log(ok ? '\nMODE TESTS OK' : `\nMODE TESTS FAILED (${failures})`);
await browser.close();
await server.close();
process.exit(ok ? 0 : 1);
