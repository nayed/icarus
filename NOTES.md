# Icarus — notes

A calm, procedural flight simulator: a small amphibian over a far-north fjord at the edge of night.
Three.js + TypeScript + Vite. No external models, textures or audio. The only downloads are the two
Google Fonts (Barlow Condensed, Barlow), with condensed system fonts as fallback.

## License
MIT, see [LICENSE](LICENSE). Third-party code: three.js (MIT; its license header is kept in the built
bundle). The Barlow and Barlow Condensed fonts (SIL Open Font License) load from Google Fonts and are
not part of this repository.

## Run
- `npm install`, then `npm run dev` (http://localhost:5173). `npm run build` / `npm run preview` for production.
- `npm test`: vitest (pure TS: clipmap tiling and drawn-surface continuity, flat runways, water mirror,
  the three flight models, grading, forest tiling, resolution scaling, map view and coverage, the
  ring-run circuits, the searches, engine-out starts and glides, best runs).
- Browser checks (Playwright, headless Chromium on the real GPU through ANGLE/EGL; `ICARUS_GPU=swiftshader`
  forces software rendering):
  - `npm run parity`: GPU ↔ CPU terrain (GLSL vs TS, and the real clipmap meshes rasterised vs `drawnHeight()`)
  - `node scripts/flight.mjs`: keyboard flight tests for each flight model
  - `node scripts/modes.mjs [--only=rings,landing,free,search,glide,drop]`: ring run, landings, crash,
    free flight's random starts, the searches, engine-out glides, a supply run (all of it takes about
    30 min)
  - `node scripts/uishots.mjs`: menu → flight → pause → results flow, desktop and phone
  - `node scripts/fallbacks.mjs`: no WebGL2, no float render targets, logarithmic depth
  - `node scripts/maps.mjs`: the map image against the terrain, the HUD map heading-up (its pixels
    against the terrain at three headings), M and its saved setting, re-baking at the edge, phone layout;
    the pause screen's chart (readouts, zoom about the cursor, drag, buttons, track, layouts)
  - `npm run shots`, `node scripts/planeshots.mjs`: screenshot matrices (`shots/`, git-ignored)
  - `node scripts/readme-shots.mjs`: regenerates the README screenshots in `docs/screenshots/`
  - `npm run smoke`: boots the game in the three pipelines (default, `nofloat`, `logdepth`) through the
    menu, a flight, the cockpit, the ring run, a search with its smoke and flare, the maps and the pause
    screen, failing on any console or shader error. CI runs it on
    the build with software WebGL: `ICARUS_PROD=1 ICARUS_GPU=swiftshader npm run smoke`
- CI (`.github/workflows/ci.yml`, on pushes to `main` and pull requests): typecheck, unit tests, build,
  smoke test; on `main` it then deploys `dist/` to GitHub Pages (https://nayed.github.io/icarus/).
  The heavier browser checks need a real GPU and stay local.
  - `npm run perf`: GPU time (timer queries), main-thread time and frame interval per preset and view
  - `npm run profile`: per-pass GPU timings by reading pixels back after each pass; misleading on
    integrated GPUs (they change clocks when the pipeline stalls), so measure with `npm run perf`
- URL flags: `?q=low|medium|high`, `?t=dawn|day|golden|dusk|night|<hours>`, `?mode=free|rings|landing|search|glide|drop`
  with `&start=runway|water|air` (skips the menu; `&strip=coastal|mountain|north|east|south` picks the
  strip, `&water=x,z,heading` the spot on the water and `&air=x,y,z,heading` the one in the air, else
  they are random; `&course=fjord|summits|islands|gorge|splash|aurora|stairs|tour|mail` the ring run's circuit, else Fjordruta;
  `&search=boat|kayak|tent|random` the search, else Sjarken, and `&seed=<n>` where they are in it, else
  random; for an engine-out flight `&seed=<n>` pins where it starts, and for a supply drop its cabins),
  `?model=arcade|assisted|simulation`, `?noui`, `?nohud`, `?debug` (test API on `window.__icarus`),
  `?cam=x,y,z,yaw,pitch`, `?force=nowebgl2|nofloat|logdepth|noatlas`.
- Preferences (mode, start, ring-run circuit, search, time, model, quality, sliders, map on/off) persist
  in `localStorage`.

## Controls (physical keys; the labels in the game follow your keyboard layout)
| | |
|---|---|
| Pitch | W / S or ↑ / ↓ |
| Roll | A / D or ← / → |
| Rudder | Q / E |
| Throttle | R / F |
| Brakes | Space |
| Drop a parcel (supply drop) | Space, in the air |
| Flaps down / up | X / Z |
| Gear | G (down for the strips, up for the water: the aircraft is an amphibian) |
| Trim | Y / T |
| Camera | C cycles; 1 chase, 2 cockpit, 3 cinematic; drag the mouse to look around |
| Landing light | L |
| Map | M (heading-up moving map; hidden in the cinematic camera; the choice is remembered) |
| HUD / fullscreen | H / K |
| Pause | Esc or P (in fullscreen, Esc leaves fullscreen and pauses the flight; P resumes). The pause screen has the chart: scroll or + / − to zoom, drag to move, double-click or ◎ for the aircraft |
| Controls | I: pauses on the list of keys (the pause screen's Controls tab); I again flies on. In the menu it opens the controls sheet |
| Restart | Backspace |

Menu: Enter flies. On the results card, Enter retries and Esc goes back to the menu.

## Modes and flight models
- Free flight: start on an airstrip, on the water, or in the air. The airstrip is picked at
  random, never the same twice in a row (Restart keeps it), and the aircraft lines up at the end of the
  runway for the clear departure most into the wind, gear down and flaps at 15°.
- The spot on the water is random too (`src/world/waterStart.ts`), gear up and flaps at 15°. First a
  water: the coast and its islands, or a fjord, arm or lake, never the same as last time, more likely
  the bigger it is but not in proportion (the square root of its area: the coast about one start in
  five, each long fjord one in ten, each arm one in twenty to forty). Then spots in it until one is at
  least 5 m deep with a clear take-off at most 70° off the wind: 1 km of open water ahead (lift-off
  takes 70–290 m), then a straight climb-out at 8 % clearing land by 25 m for 2.5 km. The lakes almost
  never pass (mountains all round). The sea also has to be calm enough there (`MAX_SEA`): the open
  coast's waves are rougher than the fjords', and scripted take-offs there start failing from about
  8 m/s of wind, so in a strong wind the start stays in the sheltered fjords. Restart keeps the spot.
  Picking one takes about 2.5 ms (at most about 30).
- The spot in the air is random too (`src/world/airStart.ts`): 87 kt through the air (moving with the
  wind, so a tailwind never starts it slow), 62 % power, gear down and flaps up. A spot anywhere over
  the map, at least 6 km from the last one; of the headings every 15°, one of those whose way over the
  ground for 4 km (±300 m, drifting with the wind) is lowest, so most starts fly down a valley or a
  fjord (three in five are below the ridges around them), and facing the land rather than the open sea;
  a height 150–350 m above the highest ground on that way and within 400 m around, checked every 50 m
  along and 75 m across. Starts stay below 1300 m, under the clouds (base 1550 m): a spot among the
  highest mountains is dropped and another drawn. About a third start over the water. Restart keeps the
  spot. Picking one takes about 8 ms (at most about 40).
- Landing: a final approach to a random airstrip, never the same twice in a row (Restart keeps it), in
  along its landing direction (below) at 70 kt through the air, gear down and flaps at 15°. The start is
  on the HUD's 4° glide path to the strip's aim point, a sixth of the way along the runway and at least
  60 m in (Hestskar 70 m, Vika 150 m: that also clears the bank 200 m short of Vika's threshold by 10
  m), 4.2 km out, or nearer where the ground further out comes within 30 m plus 1 % of the distance of
  the path: Vatne from 3 km, Hjelle from 2.2 km (past a ridge 2.6 km out). Graded on sink rate,
  centreline, touchdown point (from the aim point), wings level and stopping on the strip. A crash or
  overrun is an F.
- Ring run: gates against the clock on one of nine circuits (each has its own count), picked in a pane beside the menu (on a
  phone it covers the menu, with a Back button), each tile a chart of its course. A missed gate costs
  5 s. Graded on time against the circuit's par.
  - Best runs: each circuit's best successful run (no crash; on the mail run, landed on the strip) is
    kept in the browser's local storage (`icarus.best.v1`, `src/game/records.ts`), ranked by score (for
    a circuit, the fastest time with its penalties; on the mail run, the landing counts too). Its tile
    shows its time and grade, and the results card says when a run beats it. It stays on that browser
    and device, nothing is sent anywhere, and clearing the site's data forgets it.
  - Fjordruta (par 4:26): down the main fjord and into the north arm, 70–150 m over the water.
  - Tinderunden (par 5:15): clockwise round the highest summit (1530 m) at 800–1190 m: up from the
    main fjord into the high basin south of it, through the pass between it and the south-west ridge,
    along its west wall above the north arm, into the valley behind it, and back south through the
    saddle north-east of it. Placed by hand, each gate as low as the ground under it and the legs to it
    allow, at least 30 m above the ground along every straight leg, and no leg climbing more than
    about 7.3 % (the aircraft climbs at about 11 %). Below the clouds (base 1550 m).
  - Holmeleia (par 5:09): clockwise round the hook-shaped island off the fjord's mouth, 55–70 m over
    the sea and 300–650 m off its shores: west through the 750 m sound between it and the round island
    to its south, through the gap by the islet south-west of it, north along its west coast, round its
    head and back down its east side. Its west side is near the edge of the first map: flying it bakes
    a new one around the aircraft.
  - Gjelet (par 2:47): down the narrow arm south-east of the main fjord, from the dry head of its gorge
    to its mouth on the southern fjord. The gorge is 500–900 m wide between walls 600–870 m high; the
    gates weave 60 m either side of its middle, 620 m apart, 55–65 m over the water after the first
    two drop into it from the head. The shortest circuit, and the tightest.
  - Plaskruta (par 6:13): up the eastern half of the main fjord from the junction toward Botn, where
    the water is sheltered (a quarter of the open sea's waves): 11 rings 50–60 m over the water,
    weaving 120 m either side of its middle, and 3 splash lanes, 700 m long and 60 m wide between two
    rows of buoys. In a lane the floats touch down (gear up), and the aircraft takes off again before
    its far end. A lane missed (no touchdown in it) costs 10 s, still on the water at its far end 5 s,
    a touchdown harder than 600 fpm 5 s; gear down on the water flips the aircraft. The par allows
    30 s for each lane (slowing down, the touchdown, speeding up again). The HUD points at a lane's
    near end (SPLASH), then once touched down at its far end (GO).
  - Nordlysruta (par 5:11): flown at 23:00 whatever the menu's time of day (the sun 22° down, the
    aurora at full strength from 21:00; the pause screen's time slider still changes it mid-flight).
    17 gates: from 1080 m over the head of the north arm, down into it at about 15 % between walls
    750–1250 m high; low (60–65 m) and weaving up to 250 m either side through its wide lower reach
    and the junction; then west down the main fjord, climbing at about 8 % between Hestskar's walls,
    to 560 m over its mouth. Its par is tightened (`parScale` 0.83): an A takes committed flying.
    The autopilot follows the slope on legs steeper than its 5 m/s altitude hold allows.
  - Trappa (par 7:10), the staircase: a climbing spiral over the main fjord's mouth, 16 gates
    counterclockwise on a 900 m radius, each 7.5 % higher than the last (70 m to 1080 m), then east
    along the fjord and up the Hestskar strip's approach (60 m over its 4° glide path) to 800 m short
    of the strip. The aircraft climbs at about 11 %, so it is full power all the way, with little to
    spare in the turns; in wind the spiral drifts, and its downwind side needs leading.
  - Rundturen (par 8:36, `parScale` 0.95), the grand tour, 23 gates over 27 km: from the open sea north past the round
    islet and the crown-shaped one in the north-west fjord's mouth; east up that fjord, low through its
    open half, then climbing at 7.5 % as it narrows between walls 500–900 m high; up the gully at its
    head to the notch into the high valley between it and the main fjord (gate at 760 m, the ground
    at 680); across that valley; then off its lip into the main fjord at about 15 %, finishing low in
    the north arm.
  - Postruta (par 7:12), the mail run: it starts on the Hestskar mountain strip (798 m), taking off
    along 240°, and ends with a landing on the Vatne lake strip (95 m). The gates go down across the
    main fjord's mouth and the coastal plain past Vika, over the bay, along the peninsula's west coast,
    across the southern fjord and up the channel to the lake; the last one is on the final, 2.8 km out
    on the 4° glide path, and from there the HUD guides the landing as in the landing mode. The clock
    runs from the first gate to the touchdown; the par is the gates at about 105 kt plus the final at
    about 64 kt. Graded half on the time against par, half on the landing (graded as in the landing
    mode): a crash is an F, a landing off the strip, wheels up or not stopped on it, at best a D.
    Coming to rest anywhere before the last gate ends the run as not landed, an F, like a crash; so
    does no landing at all.
- Search: find the lost, land on the water beside them and taxi alongside (`src/game/searchMode.ts`).
  Four searches, picked in a pane beside the menu like the circuits, each tile a chart of its circle and
  where it starts:
  - Sjarken (par 7:16): a fishing boat adrift among the skerries west of Vika, at 15:00 in a light
    south-westerly (6 kt from 220°) with a long swell.
  - Kajakken (par 6:42): a kayaker overdue in the north arm, at 18:30, the evening wind draining down
    the fjord (6 kt from 020°).
  - Teltet (par 6:53): hikers camped on the coast at the mouth of the north-west fjord, one of them
    hurt, at 23:00 under the aurora (5 kt from the east).
  - Ukjent: a new circle each time (2.5–3 km, around water anywhere at least 8 km in from the first
    map's edges), with a boat, a kayak or a tent in it, in the menu's time and wind; no best time.

  A search is flown in its own time of day and wind, so its best times compare (the next flight from
  the menu is back in the menu's). Only where they are in the circle is drawn anew, every run, a retry
  too, at least a quarter of the circle's radius from where they were last (`src/game/search.ts`): a boat or a kayak on water at least 4 or 3 m deep, a tent on fairly flat,
  low ground just up from a shore, its pickup 35 m off the shore below it. Every spot has a landing on
  the water beside it within 70° of the wind, its line 100–170 m from the pickup: water 2 m deep from
  950 m before abeam the pickup to 500 m past it, ±60 m; the land 30 m under a 3.5° glide path to a
  touchdown 650 m before abeam, out to 3.5 km, ±150 m; nothing higher than 150 m within 450 m of where
  the final begins, 3.3 km out (room to turn onto it); open water from the line to the pickup; and a
  sea calm enough to land on, as for the water starts. The start is in the air, 2.5 km or more outside
  the circle and heading for it, at 87 kt, 62 % power, gear up.
  - They hear the engine within 1.8 km and signal a few seconds later: orange smoke by day, a red
    parachute flare in the dark (the sun below 3°), called out with its clock position ("A flare at 2
    o'clock"); again 15 s after it has burnt out if they still hear it. Flying over them (within 200 m
    across, at most 400 m above them) finds them: from then the HUD points at them and the maps mark
    them. They are picked up on the water within 35 m of the pickup, slower than 6 m/s, for a second
    (at idle on the water the aircraft creeps at about 4.5 m/s).
  - The clock runs from the start to the pickup. The par: the way to the circle's middle and half the
    circle swept 1.8 km either side of the track, both at 87 kt, plus three minutes to land and taxi.
    Graded half on the time against par, on a gentler scale than a ring run's (where they are is luck),
    half on the last touchdown on the water before the pickup (sink rate, wings level, bounces after
    it). No pickup within three times the par, or a crash, is an F. The best runs are kept as the
    circuits' are (under `search.` and the search's id), except Ukjent's.
- Engine out (`src/game/glideMode.ts`): a cruise from a random spot in the air (87 kt, 62 % power, gear
  down, flaps up), and 4 s in the engine coughs, catches once and stops; the throttle does nothing after.
  Glide down to an airstrip with the gear down, or to calm water with the gear up. Best glide is about
  70 kt, a glide ratio of about 10.5 in still air, gear up or down. Every start has at least one of them
  in reach (`src/game/glide.ts`): half the time a strip (with no more than 2 kt of tailwind and 12 kt of
  crosswind on its final; Vika and Vatne either way, at random where the wind allows both; never
  Hestskar, whose final begins too high for a start under the clouds), else water deep, calm (a sea
  state of 0.3, calmer than a take-off needs: out on the open coast a glide landing skips off the swell; in a strong
  wind, where nothing is that calm, the heads of the inner fjords) and with a clear landing into the
  wind, as for the searches. Should no start for the one drawn fit, the other (a strong wind from the
  south leaves no strip: all water); should neither, any strip whatever the wind. The start is 3–7 km back from where that landing's
  final begins (2 km out, 240 m up), on the side the final comes from (within 70°), heading roughly that
  way (±40°), as high as a glide at three quarters of the glide ratio over the ground in this wind needs
  plus 60 m, with the ground 60 m below the straight glide in and 150 m below the start, and under the
  clouds; at least 5 km from the last start. Others may be in reach too: the choice is the pilot's.
  Restart keeps the start, unless the wind was changed on the pause screen since: the landing's way
  and the glide's reach were worked out for the wind it was placed in.
  - The maps show the glide range: a dashed ring for the water, as far as the height above the sea
    glides at 0.85 of the glide ratio, carried downwind for as long as that glide takes; the strips in
    reach, worked out the same way from the height above each, light up.
  - Graded on getting down: a crash, a touchdown off a strip on land, wheels up on a strip, gear down
    on the water, or running off the strip or aground after the touchdown is an F. Otherwise the first
    touchdown (sink rate 55 %, wings level 20 %, bounces 12 points each) and coming to rest on the
    strip or afloat (25 %); "Glided" is the way and the time from the engine stopping to the
    touchdown. It ends at rest, or after 15 minutes.
- Supply drop (`src/game/dropMode.ts`): a parcel each for three cabins with no strip near them, drawn
  anew every run (`src/game/drop.ts`; Restart keeps them, unless the wind was changed on the pause
  screen since: their passes are into the wind they were drawn for), in the menu's wind. From a start in the air,
  fly to each cabin, come in low along its run-in into the wind, and drop (Space, in the air, within
  1.5 km of the cabin) so the parcel comes down on the white cross beside it. It falls free for 0.8 s,
  the static line opens its canopy, and it sinks at 6 m/s, drifting with the wind (gusts and all:
  `src/sim/parcel.ts`): from 120 m at 75 kt it carries some 50 m on and comes down in 20 s, and every
  m/s of wind across the pass drifts it about 20 m. The gusts while it falls move it too, the more the
  stronger the wind, so a supply run's air is gentler than the other modes' (a third as gusty,
  `DROP_GUST`): in a 15 m/s wind, a drop that would be on the cross in the mean wind comes down some
  7 m off (and as much as 22). Orange smoke beside the cabin being flown to shows
  the wind. Arcade marks on the HUD where a parcel dropped now would come down (the same fall flown
  ahead in the mean wind, ten times a second: the throw and the opening in fine steps, then moving
  with the air under the settled canopy in steps of up to a second, about half a millisecond from the
  pass's height, under 2 ms from a kilometer up); Assisted and Simulation judge it by eye.
  - The cabins stand on dry, fairly flat open ground with no trees within 80 m (open ground is rare
    below the treeline, so they are mostly on the fjell, 450–950 m up), 2.5 km or more from any strip,
    each with a pass 120 m above it into the wind: within 70° in a light wind, more nearly into a
    strong one so a parcel never drifts more than 150 m across the pass (about 30° at 10 m/s, 20° at
    15 m/s). Its line is clear of the ground by 60 m from 4.2 km short of the cabin (3 km of run-in and
    1.2 km to line up on it) to 1 km past, as far either side as the wind drifts a parcel, and there is
    room to circle at the pass's height where lining up begins and where the pass ends. The next cabin
    is 3–7 km on, over ground low enough to cross 150 m above it under the clouds; the start is in the
    air 3.5–5.5 km short of where lining up for the first begins. Picked from a scan for open ground
    over the whole map, made once (a third of a second), each run in well under a tenth of a second.
  - Graded on how near each parcel came down to its cross (80 %: full marks within 5 m, 85 at 15 m,
    60 at 30 m, nothing past 150 m or in the water, averaged over the three) and the time against
    par (20 %: the run's way at 42 m/s and a minute and a half a cabin). It ends with the last parcel
    down, or at three times par (a parcel still falling then, or in a crash, counts where its fall
    flown ahead comes down).
- Arcade: rate-command attitude, protected stall. Assisted: real aerodynamics with auto-trim, turn
  coordination, wing leveller and stall protection. Simulation: raw aerodynamics with no protections
  (propeller torque, P-factor and adverse yaw are left for the pilot).
- Units are aviation units: airspeed in knots, altitude in feet, vertical speed in feet per minute.
- Speed limits are indicated airspeed (what the airspeed indicator shows; at altitude the true airspeed
  is higher): the red line is 155 kt, and the airframe breaks up at 175 kt. Past the red line the HUD
  and the panel show OVERSPEED and a clacker sounds. Arcade and Assisted protect the speed: from about
  136 kt the nose comes up by itself and forward stick loses authority, and a dive steeper than 12°
  eases out once the stick is released (Assisted's auto-trim would otherwise hold it). In the air the
  airframe breaks above 7.5 g, and on the floats too once past a touchdown's first half second; the
  jolt of a touchdown has its own limits instead (the floats break above about 670 fpm, 980 in
  Arcade), and the wheels theirs. Skimming or sliding on the floats peaks near 3.7 g.

## Airstrips
| | where | elevation | runway | take-offs | landing | |
|---|---|---|---|---|---|---|
| Vika | the coast, south of the main fjord's mouth | 20 m | 900 m, paved | 045, 225 | 045, from 4.2 km (engine out also 225, from 1.85 km) | cabin |
| Hestskar | a shelf north of the main fjord | 798 m | 420 m, gravel | 060, 240 | 060, from 4.2 km | |
| Hjelle | a shelf between the northern fjord and its north-east arm | 449 m | 600 m, gravel | 277 (the ground rises east) | 097, from 2.2 km | cabin |
| Botn | the valley floor at the head of the main fjord | 80 m | 560 m, gravel | 262 | 082, from 4.2 km | one way: in from the fjord, out back over it (a mountain wall beyond); cabin |
| Vatne | lowland among the southern lakes | 95 m | 680 m, paved | 131, 311 | 131, from 3 km (engine out also 311) | cabin |

Each strip is landed on one way in the landing mode, along its heading: the other way, the final
crosses hills (Vika, Vatne) or rising ground (Hjelle, Botn); Hestskar's other way is untested.
Engine-out glides land on Vika and Vatne either way (`landings` in `params.ts`): Vika's final from the
northeast is clear for 1.85 km past the hills, enough for a glide's (2 km to an aim point 150 m in),
and the way there comes over them by one corridor north-northwest of the field; Vatne's from the
southeast is clear for 3 km.

Sites come from `node scripts/stripsearch.ts <region>`: flat over the whole pad, dry, and a clear
approach on at least one side (the autoland's: 3.5° to an aim point 120 m in, a corridor ±150 m wide,
30 m of margin, out to 4 km). Take-off directions are the ones whose climb-out clears the ground at a
9 % climb from lift-off (the aircraft manages about 14 %); every one is flown in the unit tests. No trees
grow on a strip, within 35 m of it or 250 m past its ends. Lights mark each runway's edges, its
thresholds (green) and its ends (red): bright at dusk and at night, faint by day.

## How the terrain stays identical on CPU and GPU
- `src/world/noise.ts` and `terrain.ts` hold the TS function and its GLSL mirror side by side. The lattice
  hash is 32-bit integer math (bit-exact on both sides); constants come from `params.ts`.
- `src/world/clipmap.ts` is a geometry clipmap whose vertices sit on each level's lattice. Only the heights
  morph toward the coarser level near a level's edge. `drawnHeight()` reproduces the vertex shader and the
  triangle split, so collision and landing grading use the rendered surface. Lattice heights are baked into
  a float atlas when a level moves (the vertex shader only fetches); on the CPU they are memoised.
- The fjords are polylines in `params.ts`. The first three (the main system) are measured everywhere:
  the mountains rise along them. The others only change the terrain inside their `FJORD_BOX`, whose
  reach is conservative (widest wandering bottom, coves, gentlest wall, the smooth minimum), so skipping
  them outside it changes no height. In GLSL one `fjordDist(f, p)` walks the fjords' shared constant
  arrays: the shader's size does not grow with their number.
- Measured parity (Intel iGPU, fp32 vs fp64): function ≤ 5.4 mm worldwide; rasterised surface vs CPU
  ≤ 0.22 mm near the camera, ≤ 4.5 mm out to ±30 km.

## Rendering
- HDR half-float target (MSAA), Hillaire atmosphere LUTs, volumetric clouds at ½ or ¼ resolution with
  temporal accumulation and a depth-aware bicubic upsample, bloom mip chain, ACES, vignette, grain.
- Terrain surface (`src/render/terrainMesh.ts`): steep faces take their rock relief (folded beds, ledges,
  cracks, dark water stains) from noise in the two vertical planes, so it does not stretch down a slope;
  snow holds on the ledges; ground texture and detail normals go down to about 0.2 m where a pixel
  resolves them; distant forest gets canopy bumps. The terrain shadow pass (`shadows.ts`) also writes the
  sky visibility (horizon in 8 directions out to 1.5 km) into its green channel: valley floors and the
  foot of the walls get less ambient light, on the terrain and the trees (`terrainLight()`,
  `skyOcclusion()` in `globals.ts`). Not on the LDR fallback (no shadow pass there).
- Trees: leaf clumps from noise in the fragment shader where a pixel resolves them. Water ripples: the
  wave trains' crests are bent by noise (straight parallel trains read as hatching).
- Reversed-Z depth where `EXT_clip_control` exists, logarithmic depth otherwise.
- Fallbacks: no WebGL2 → explanation screen. No float render targets → LDR pipeline (tone mapping in the
  materials, flat cloud layer instead of the volumetric one, no terrain self-shadows). Shader compile
  errors and context loss → message screens.
- Quality presets high / medium / low. The resolution scale (0.5–1×) follows the measured GPU frame time
  (`EXT_disjoint_timer_query_webgl2`) where the browser exposes it. Otherwise it follows the frame
  interval and probes upward with exponential backoff, since a vsync-locked interval never shows headroom.

## Map
- `src/render/worldMap.ts` bakes a 2048² map image of a 49 km square (24 m per texel) on the GPU, from the
  same `terrainHeight()` the world is drawn with: one pass writes heights (packed into RGBA8, so the LDR
  path works too), a second shades them (the terrain shader's biomes, hill shading lit from the
  north-west, sea by depth, a shoreline). 64 rows per frame, about 40 frames in all; the shader compiles
  off the frame (`KHR_parallel_shader_compile`); the image is read back asynchronously (no stall) into an
  `ImageBitmap`. The first map covers the fjords, the coast and every start point; when the aircraft
  comes within 6 km of an edge, a new one is baked around it.
- `src/ui/chart.ts` draws it (one view transform for the terrain, the strips, the gates, the search
  area and the aircraft), for two maps:
  - the HUD's moving map: heading-up, 4 km to the rim, top right. The next gate, the landing aim point,
    the search area or, once found, the lost beyond the rim shows as a caret on the rim. Two lines centered under it (in its corner when the map is
    off): the camera and the frame rate (counted over half a second), the time of day and
    the wind (where it blows from, in knots, and an arrow, heading-up like the map, for the way it
    blows: up is a tailwind).
  - the pause screen's chart (`src/ui/pauseMap.ts`): north up, opens on the aircraft 18 km across
    (3 to 48 km), with the strips by name, the ring-run gates by number, the search area (and where
    they are, once found), a 5 km grid, a scale bar and the track flown this session
    (`src/game/track.ts`: a point every 25 m, the last 100 km). Above it, the distance and bearing from
    the aircraft to the point under the cursor, or else to the next gate, the landing strip, the search
    area or the found, the cabin a parcel goes to next, or the nearest strip. Beside the settings on wide screens, below them under 900 px.
    It shares that panel with the list of keys: Map and Controls tabs; P opens on the map, I on the keys.

## Verification (this machine: Intel Lunar Lake iGPU, Linux, headless Chromium through ANGLE/EGL)
- `npm test`: 266 tests pass (9 skipped: checks that apply to other circuits). Coverage: for each flight model, takeoff, runway rest (< 1 mm drift),
  landings on all five strips and on the water, landings from each strip's final in the landing mode,
  take-offs in every listed direction from every strip, water takeoff, take-offs from random spots on
  the water and a minute's flight on from random spots in the air, both in random winds up to 15 m/s,
  drop tests (never below the drawn surface beyond tyre compression), stall and recovery, gear-down
  water crash, speed limits, restarts; plus 150 random water starts (deep, sheltered, a clear take-off
  into the wind, a different water each time) and their spread, 60 random air starts (150 m clear of the
  ground on the way ahead, drifting with the wind, and around, checked at full detail and twice as
  densely as the picker samples; below the clouds; 6 km apart), the landing finals (on the glide path, 2
  km out or more, well above the ground), grading, forest tiling, scaler behaviour, the map's view
  transform, readouts and track, what the first map covers; every ring-run circuit (gate spacing,
  climbs under 8 %, clearance of rings and legs, below the clouds, splash lanes on deep water, a clear
  run-in, the autopilot flying it clean with each model, landing on a mail run's strip); every search
  (60 spots each: in the circle, afloat in deep enough water or on dry ground by a shore, a clear
  landing beside them into the wind; spread over the circle; 20 redraws in a row each a quarter of the
  circle from the last; the start in the air heading for it, clear
  of the ground; a par of a few minutes; the autopilot from the start to the pickup with each model),
  Ukjent's circles and starts in two winds, and the search grade; engine-out starts in five winds up
  to 15 m/s (20 each: reachable at a cautious glide, the ground well below the way there, strips
  without a tailwind or a strong crosswind, water calm and with a clear landing, different each time;
  a strip about half the time where the wind allows one, never Hestskar; Vika and Vatne either way
  the wind allows, each way's final clear), a landing by the autopilot with each model on a strip
  (touching down on it), onto Vika and Vatne the other way, and on the water, and the engine-out grade;
  the supply parcel (its fall, the canopy, its drift with the wind, and the predicted landing within 3 m
  of it), supply runs in six winds up to 15 m/s (10 each: cabins on dry, flat open ground away
  from the strips, passes into the wind clear of the ground as far either side as a parcel drifts, the
  cabins 3–7 km apart, the start clear and heading for the first, different each time, a new run 5 km
  from the last), the autopilot flying whole runs with each model and single cabins in 10 and 15 m/s
  (each parcel within 10 m of its cross), and in a supply run's gusts (safely, each parcel within
  8 m at 4 m/s, 15 m at 10 m/s, 30 m at 15 m/s), and the supply run's grade; and
  best runs (kept, ranked, per circuit and per search, unreadable storage).
- Keyboard flight tests (real key events, from the coastal strip), all three models:
  - runway rest ≤ 0.16 mm drift in 10 s
  - keyboard takeoff (liftoff after 240–280 m at ~70 kt)
  - Simulation stall with the warning before the break, 15–22 m lost, then recovery;
    Arcade/Assisted protected
  - autoland, then rest after rollout
  - lowest contact point never more than the tyre compression (≤ 0.16 m) below the drawn surface
- Modes:
  - autopilot ring runs, every gate passed: Fjordruta (B, 5:20.1), Tinderunden (A, 5:38.7), Holmeleia (B, 5:53.3),
    Gjelet (B, 3:12.0), Plaskruta (A, 6:31.6, three splashes at 156–169 fpm),
    Nordlysruta (B, 5:59.1), Trappa (B, 8:18.2), Rundturen (10:08.9, an A at par 9:03, a B since
    its par went to 8:36); the mail run Postruta from take-off to landing (A, 7:13.0, landing 81); in the
    unit tests the autopilot also flies each one clean with each flight model, in 4 and 10 m/s winds
    (Postruta lands in 6 m/s straight across the strip rather than 10)
  - the first clean run on a circuit is kept as its best (the results card says so), a slower one
    leaves it alone, and a kept best shows on its tile
  - a run 45 m wide of every gate is penalised (C)
  - autopilot landings on the mountain strip (A, 86) and on Hjelle from its short final (A, 82)
  - landing flown into the ground (F, gear collapsed)
  - a crash into the sea ends free flight
  - free flight from an airstrip: 12 starts from the menu cover all five strips, never the same twice
    in a row; each lines up on its wheels for its departure into the wind; Restart keeps the strip
  - free flight on the water: 8 starts from the menu at 8 different spots, never the same water twice in
    a row; each afloat at its spot, gear up, at rest, facing within 70° of the wind; Restart keeps the
    spot
  - free flight in the air: 8 starts from the menu, each at least 6 km from the one before, flying from
    its spot on its heading at least 140 m above the ground; Restart keeps the spot
  - landing: 10 starts from the menu, never the same strip twice in a row; each on final for its strip,
    2 km out or more, on the centreline and the glide path, gear down; Restart keeps the strip
  - autopilot searches, each from a spot pinned by its seed: Sjarken (A, 3:28.7, after 3 skips on the
    swell), Kajakken (S, 2:39.7) and Teltet (A, 6:14.5). In each, in its own time and wind, they heard
    it and signaled (orange smoke at Sjarken, a flare at dusk and at night), it found them, landed
    beside them and taxied alongside, and the first pickup was kept as the search's best; Retry drew a
    new spot, at least a quarter of the circle away. Ukjent drew its circle and start in the menu's time and wind. In a sweep of 10 spots per
    search with each flight model (`scripts/scratch`), the autopilot picked up all 90, the hardest
    touchdown 562 fpm (a skip on Sjarken's swell)
  - engine out, from two seeded starts in the default wind and one in a wind from 220° at 10 m/s: the
    engine stops 5 s in at full throttle (under 40 rpm), the maps show the glide range with Vika in
    reach, and the autopilot glides down onto Vika's strip (B, 76, 8.6 km in 4:00), onto the water (B,
    70, 8.1 km in 3:40, after 1 skip) and onto Vika the other way, in from the northeast (B, 77, 7.8 km
    in 4:44); Retry keeps the start, and Restart after the wind changed places a new one. In a sweep
    of 16 starts in each of six winds (2–15 m/s, 310/7 for Vatne the other way) with each model
    (`scripts/scratch`), the autopilot came down safely 286 times in 288, every strip landing among them: the 2 others were on the water, one too hard, one the nose
    dug in after a skip. Onto the water it puts down one notch of flaps for the last 60 m and the
    hold-off, high or not (with full flaps the round-out ran out of angle of attack): median touchdowns
    470–500 fpm in each model (Arcade's were 790). After it, flaps up and the bows held up, with the
    pitch damped hard; skipped back into the air, the hold-off again. The hull's rebound off the water
    still lifts it 0.3–0.6 m now and then: over the 198 water landings in those winds with gusts, 95
    without a skip and 0.98 skips each (52 and 1.6 before). High on the way in, it begins the final further out along its line (as far
    as that is clear), or begins it where it joins the line if already on it (else the point further
    out slides in ahead of it to where the final begins: Botn's landings came down 400–550 m along its
    560 m strip); past that it circles, or where the wind or the ground around rule that out, S-turns
    onto a strip, 50° either side, until what it has to spare (from the glide over the ground it has
    actually flown) is gone. On the final it flies clean at best glide while not high (the 38 m/s it
    held there dived it under the path when the flaps came up), and onto a strip never levels off in
    the last 60 m (that ballooned it, and it reached the flare slow).
    Its technique, not the starts: water without power is the harder choice for a pilot too
  - supply drop, from a seeded run in the default wind: the HUD points to cabin 1 and the map shows the
    three; Space far from a cabin is refused; the autopilot flies the run in a supply run's gusts (S,
    100: the parcels 1 m from each cross, 12:25 against a par of 15:00), with no aiming mark outside
    Arcade; Retry keeps the cabins, and Restart after the wind changed draws new ones for it; in
    Arcade the mark shows near the first cabin; the gusts are gentler than in a free flight after it.
    In sweeps of 6 runs in each of four winds (2–15 m/s) with each model
    (`scripts/scratch/dropsweep.sh`), in steady air and in gusts (a supply run's, and the other
    modes', three times as strong), the autopilot flew all 216 without a crash, no lower than 50 m
    above the ground, in 12–21 minutes (longest into a strong wind). In steady air its 216 parcels
    came down 1 m from their crosses (median), all within 10.6 m (six over 10 m at 15 m/s, off to the
    side). In gusts the gusts during the fall move them, the more the stronger the wind, and much the
    same with each model: in a supply run's, 0.7 m off (median; all within 1.4 m) at 2 m/s, 1.7 m
    (5.8 m) at 4 m/s, 3.5 m (10.8 m) at 10 m/s, 7 m (22 m) at 15 m/s; in the other modes' they were
    2 m (3.8 m), 5.5 m (14 m), 11 m (33 m) and 21 m (79 m), which is why a supply run's air is gentler
- UI flow (menu → Enter → pause → slider → resume → results → menu, and I for the controls in the menu
  and in flight) at 1920×1080 and 390×844, with the circuits and searches panes (tiles, best runs,
  Back on a phone) and a search started from the menu in its own time and wind, the next flight back in
  the menu's. The menu fits at 1920×1080, 1366×768 and 1280×800: up to 1120 px tall the six modes go
  two by two, titles only, with the chosen one's line under them (up to 860 px without it). Around 900
  px tall (1440×900, 1536×864) the settings scroll a little and Fly stays in view.
- Fallbacks render with no console errors: `nowebgl2`, `nofloat`, `logdepth`, `nofloat,logdepth`.
- Map: sea and land in the image match the CPU terrain at 99.95% of 6,359 samples (the rest are
  shoreline texels); the HUD map's pixels agree with the terrain around the aircraft at headings 60°, 95°
  and 253° (100%). Baking adds at most about 1 ms of GPU time per frame (within the benchmark's noise)
  for about 40 frames; drawing the map adds 0.1–0.2 ms to the main thread. The pause chart opens on the
  aircraft, its readouts match the expected distance and bearing (the next gate, the strip to land
  on, the next cabin in a supply drop), scrolling zooms about the cursor (the
  point under it stays within 0.01 m), dragging follows the pointer to the pixel, and it sits beside the
  settings at 1600×900 and 1280×720 and below them at 860×900.
- Console: no errors, shader or GL errors, page errors or failed requests in any of the runs above.
- Frame cost at 1920×1080 (GPU time by timer query, steady 16.7 ms frame interval in every view),
  measured with the fjords and the five strips on 2026-10-20:

  | preset | GPU ms (7 views) | main thread ms |
  |---|---|---|
  | high | 9.1 – 16.4 | ≤ 6.0 |
  | medium | 6.2 – 9.6 | ≤ 4.7 |
  | low (renders at 0.75×) | 3.0 – 6.3 | ≤ 2.8 |

  With the terrain, tree and ripple shading of 2026-11-10 the high preset measured 9.9 – 17.4 ms against
  9.7 – 16.9 ms just before in the same session (0.5 – 1.5 ms more in the views full of rock or ground;
  medium about 0.5 – 1 ms more before the shaders were trimmed, not re-measured after).

  The same session before them: 9.6 – 16.5 / 6.6 – 11.0 / 3.2 – 10.4 ms on the GPU, ≤ 6.2 / 4.1 / 3.8 ms
  on the main thread. This laptop iGPU varies a lot from run to run with its clocks and temperature
  (±1 ms on the main thread, more on the GPU), so read these as "no regression", not as a gain.
  Drawing the HUD map costs the main thread 0.1 – 0.2 ms (measured with it on and off).
- The terrain function: 1.78 µs per point on the CPU at 7 octaves (1.51 µs with the three fjords alone;
  evaluating every fjord everywhere would make it 4.5 µs), and the same on the GPU (1.9 vs 2.0 ms per
  131,000 points). The LDR fallback evaluates it per vertex and per water pixel, every frame, and with
  more water in view its GPU-synced frames went from about 38 to about 52 ms (medium, three views).

## Not verified
- Other GPUs (discrete NVIDIA/AMD, Apple, mobile), other browsers (Firefox, Safari) and Windows/macOS
  drivers. Frame rates above come from one integrated GPU in headless Chromium.
- Audio: the WebAudio graph is built and its parameters follow the aircraft, but nobody has listened to it.
- Touch devices: the game is flown with a keyboard; on a phone the menu, HUD and cinematic camera work,
  but there are no touch controls.
- Real fullscreen and HiDPI behaviour (headless: the toggle and resize paths run, the window does not change).

## Known limitations
- Water collision uses the analytic Gerstner surface; the drawn water mesh drops short waves on far LOD
  levels, so far from the camera the two can differ by a few cm.
- The drawn terrain depends on the camera (clipmap LOD). Deep penetrations after camera cuts or teleports
  are resolved by moving the aircraft up without adding energy.
- On the LDR fallback the clouds are a flat layer and the terrain has no self-shadowing.
- Trees stream in nearest-first after a start (the nearest 500 m appear at once).
- There is one water level: the lakes are at sea level, like the fjords (which suits valleys near the
  coast; there are no mountain lakes).
- The map has 24 m texels and simplified biome colours (no detail finer than a texel). It is ready
  within about a second on a GPU; with software rendering (SwiftShader) it takes 20–90 s.
