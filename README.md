# CyberRover

Offline phone app for the December 2026 Deerfield Beach → Bethany Cybertruck trip. Pick the Wednesday, Thursday, Monday, and Tuesday overnight, change a departure or the Florence work stop, and the rest of the trip updates immediately.

The recommended plan is already selected: **Wednesday A (North Jacksonville) × Thursday B (Emporia)**. That is the only northbound pair that stays inside the 8.5-hour driving limit at baseline, in the cold, and with a one-hour delay.

## Run

```bash
pnpm install
pnpm test
pnpm build
pnpm preview
```

Open http://127.0.0.1:4173/ when using `pnpm preview`. The production base, manifest scope, and service worker registration are relative (`./`), so the same build works under any GitHub Pages repo name. In the phone browser the home-screen name is Rover. After the first load the service worker serves the app with no network, and the choices stay in local storage.

The origin is stored as Home in Deerfield Beach, without a street address. Hotels and the Bethany destination stay as published places.

## GitHub Pages

The site base, manifest scope, and service worker scope are relative (`./`), so Add to Home Screen and offline work under whatever repository name GitHub Pages uses.

`pnpm dev` runs the Vite dev server. npm 10 can fail while resolving this tree (`edgesOut`); pnpm is the install path that works here.

## What you can change

- Overnight on Wednesday, Thursday, Monday, and Tuesday. Friday and the drive home are locked.
- Departure time each day. Wednesday defaults to **5:00 PM**. The stress-test workbook used 4:15 PM; that time still works if you set it.
- Charge leaving home, and charge leaving hotels the next morning.
- Baseline (2.3 mi/kWh) or cold (2.0 mi/kWh, slower charging).
- Florence live-work slider. Charging at the Magnolia Mall stop happens inside that block, so the block will not shrink below the charge time.

The trip strip is green, yellow, or red from the worst flag on that day. A day card puts A/B/C side by side with the mile, time, and downstream-hour change versus the current pick. The impact list shows the arrival window, drive time against 8.5 hours, charge stops, and every active flag. Tapping a flag opens the day that caused it.

Friday notes that the I-287 / Tappan Zee bypass is a live alternative to I-95 through New York (similar time, about +14 miles). Those times stay on the I-95 plan.

## Tests

`pnpm test` runs 92 tests. 47 of them are the stress-test workbook cases in `data/stress-test.xlsx`, plus a privacy check that the home street address is gone. They cover every Wednesday × Thursday × scenario row, every return row, the “only A × B passes” result, the Google drive-time windows, the 1:00 PM daylight case, the Florence slider, and the 8-hour rest push. The other 45 cover the conditions layer: TomTom parsing, weather, the corridor, the re-solve, chargers, decision deadlines, and the cache.

The likely drive time, miles, stop count, charge minutes, arrival state of charge, and PASS / WARN / FAIL text match the Engine, Combos, and Return days tabs. Tolerances in the tests are 0.05 miles, 0.05 minutes, and 0.0005 state of charge. Nothing needed that slack: the formulas are the workbook’s formulas.

## Engine

`planTrip` in `src/engine/plan.ts` is a pure function. It does not touch the network, the clock, or the DOM.

- Miles and raw minutes come from `src/data/trip-graph.json` (same figures as the Legs tab).
- Likely minutes are raw OSRM minutes × 0.82.
- A stop is added when arrival would fall under 10%. Charging aims at a 20% arrival, 10–80% at 140 kW baseline or 115 kW cold, plus 5 minutes per stop. Florence uses 100 kW (85 cold) inside the work block.
- The 8.5-hour test counts driving only. Over it is a failure. Within half an hour (8.0–8.5) the app warns and shows best / likely / worst. That near-warning is not part of the workbook status.
- Best/worst times use these Google windows, and scale every other leg by the average best/likely and worst/likely of the anchors on the same kind of road:
  - Jacksonville → Florence 4:00–4:50
  - Florence → Emporia 3:10–3:50
  - Florence → Colonial Heights 3:40–4:30
  - Emporia → Bethany 7:30–11:20
  - Colonial Heights → Bethany 6:50–10:00
  - Bethany → Colonial Heights 7:00–9:10
- Dog field is 20 minutes at the middle of the day and is flagged when it sits outside the sunrise/sunset stored from the workbook. Takeout is 25 minutes. Both are in the elapsed day, not in the 8.5-hour test.
- Thursday will not leave until 8 hours after Wednesday’s arrival. Friday stays on its clock and is flagged if rest is under 8 hours, if Bethany is after 5:00 PM, and as a failure after 7:00 PM.
- Tuesday always ends at a second hotel.

Named consequences follow the workbook: Brody’s bedtime on Wednesday, an extra night or a shorter Florence block on Thursday, a Friday night stop if Bethany is late, Colonial Heights or an extra night on Monday, no push-home on Tuesday, and a closer Tuesday hotel if Wednesday’s drive home is too long.

## Where this build does not copy the sheet

- **Clocks in the app default are 45 minutes later on Wednesday** because departure is 5:00 PM instead of 4:15 PM. Drive hours and the pass/fail result do not move. Set Wednesday back to 4:15 PM and the clocks match the sheet (10:14 PM at North Jacksonville, about 4:25 PM in Bethany on the A × B plan at the sheet’s 4:15 start; at 5:00 PM those are 10:59 PM and 4:25 PM still, because Friday’s departure is locked).
- **Best/worst drive times are not in the workbook.** Likely time is. Google’s rounded miles (294, 480, 438, 448) are a few miles off the OSRM miles; the engine keeps the OSRM miles so the golden miles match.
- **A near-limit warning** paints Friday yellow at 8.1 hours. The workbook still calls A × B WARN only for the Wednesday after-dark dog stop.
- **Two legs** disagree between the formula stop count and the routed Supercharger list: Wilson → Pooler in the cold (formula 1, route sketch 2) and Emporia → Pooler at baseline (formula 2, route sketch 1). The count on screen is the formula, which is what the sheet scores. The names are the route sketch, and the screen says when they differ.
- **Return rows in the workbook are baseline only.** Cold and delay return days use the same formulas; delay does not apply to Monday–Wednesday.

The sample phrase “+66 mi, +1:10” is not one of the routed pairs. From North Jacksonville, Colonial Heights versus Emporia is **+42 mi, +0:38, Thursday becomes 8.53 hrs, Friday becomes 7.5 hrs**. Thursday at 9.4 hours is Wednesday B (St. Augustine) × Thursday C (Colonial Heights).

## Rover v2 (Dec 6 2026)

- **Route:** Friday and Monday cross the Tappan Zee on I-287 by default (`route: "BYPASS"`). `src/data/bypass-legs.json` holds the six legs from OSRM with a via point on the Mario Cuomo Bridge. Free-flow routing can't see Bronx traffic, so live traffic prices both routes and Today shows what the bridge saves.
- **Engine:** `model: "ROVER"` charges older 150 kW V2 sites at the workbook's V2 rate. Weather efficiency slides from 2.3 mi/kWh at 60°F to 2.0 at 32°F. `tripOdds` runs a seeded PERT simulation on each day's best/likely/worst window. Omitting `route` and `model` keeps the workbook's exact formulas, which the golden tests check.
- **Screens:** Today (dense, run from the passenger seat), Traverse, Options with odds, Log, drive mode with the screen kept awake, and the pre-departure check.
- **Family schedule:** `src/rover/schedule.ts` lays out each day stop by stop on the engine's own minutes, with Brody, Nash and Minnie at every stop.
- **Plan vs actual:** `src/rover/tracking.ts` compares the phone's GPS fix and clock with the plan, offline.
- **Places:** `src/data/places.json` holds checked food, coffee and throw fields by stop, with hours and sources.
- **Privacy:** the Bethany street address and exact point are out of the app. They remain in this repo's git history and in older published builds until the repo is made private.

## Left for later

`src/seams/future.ts` names the integrations this version does not call: Tesla Fleet API live charge, Grok voice, hourly family check-ins, and dog-activity credits. Live traffic, corridor weather, and the re-solve live in `src/conditions`.

## Conditions hooks

`src/conditions` is a pure TypeScript layer plus React hooks. It does not render anything, so the UI can mount it later. Every clock is America/New_York. The TomTom key is `VITE_TOMTOM_KEY` (see `.env.production`), and the code falls back to the client key locked to `dukeofatl.github.io`.

Each network hook returns `{ data, updatedAt, stale, error, refresh }`. `stale` is true when `updatedAt` is missing or older than one hour. On mount the hook shows the last saved response, then refreshes if that copy is stale. While it is mounted it refreshes on the hour. Focusing the app, or coming back to the tab, refreshes only when the copy is already stale. Responses are stored in IndexedDB (`cyberrover-conditions`), with localStorage as the fallback.

```ts
import {
  useTraffic,
  useStopWeather,
  useCorridorWeather,
  useChargerConfidence,
  useDecisionDeadlines,
  useLivePlan,
  resolveLivePlan,
} from "./conditions";
```

| Hook or function | What the UI gets |
| --- | --- |
| `useTraffic(legs)` | TomTom `calculateRoute` with `traffic=true` and `departAt` for each leg: live minutes, delay versus the historical typical time, incidents inside about 1 km of the polyline, and Google Maps plus Waze links. |
| `useStopWeather(stops, { baby })` | NWS hourly forecast at the stop for its ETA, Open-Meteo if that hour is missing. Temperature, feels-like, wind, precip probability and type, `jacketLevel` (`none` at 68°F and up, `light` 55–67, `jacket` 40–54, `heavy` below 40, baby adds one level), `rainGear` at 40% or any rain/snow/ice, and dog notes (heat above 80°F, paws below 25°F or ice). |
| `useCorridorWeather(legs, { baselineEff })` | The polyline sampled about every 25 miles. Each sample gets the forecast for its ETA. Grid lookups are cached and deduped. Bands are `{ startTime, endTime, nearPlace, condition, severity }` merged across adjacent samples. NWS `alerts/active?point=` results are deduped. Heavy rain / heavy snow / ice add +10% / +25% / +40% on the affected share of a leg. Air under 40°F blends efficiency toward 2.0 mi/kWh from the 2.3 baseline. |
| `useChargerConfidence(plan)` | For each enroute charge stop, the nearest other Supercharger within 25 miles (the graph is the supercharge.info extract) and `lowSoc` when arrival state of charge is under 15%. |
| `useDecisionDeadlines(input, plan, { polylines, legMinutes })` | For each A/B/C day, the last point and time where B versus C can still be chosen, plus a hotel reminder when the ETA is past 10:00 PM. |
| `useLivePlan(input)` | Runs traffic and the corridor, applies `setManualEta(legId, minutes \| null)`, and re-solves with `planTrip`. Manual minutes replace TomTom and do not get weather padding. Cold efficiency still applies. |
| `resolveLivePlan(input, legs)` | The pure re-solve. `legs` is `{ legId, minutes, efficiency? }[]`. Same `planTrip` the app uses, so arrivals, charge stops, the Thursday rest push, and 8.5-hour flags all move. Omit `legMinutes` / `legEfficiency` and the workbook output is unchanged. |

`useLivePlan` also returns `manualEta`. Typed minutes are kept in localStorage under `cyberrover-conditions:manual-eta`.

### API limits

Checked Dec 7, 2026:

- TomTom returns 403 `InvalidReferer` unless the page is served from `https://dukeofatl.github.io`. CORS allows that origin only. Incident boxes must be under 10,000 km², so the route is tiled.
- `departAt` nine days out came back as historical typical time (traffic delay 0). Live delay shows up close to departure.
- NWS hourly covered about seven days, through Dec 13, so Dec 16 falls through to Open-Meteo. NWS and Open-Meteo both send `Access-Control-Allow-Origin: *`.
- Open-Meteo hourly dates currently stop at Dec 22, so Dec 28–30 has no hourly forecast until the window moves. Those samples come back unknown and do not add padding.
