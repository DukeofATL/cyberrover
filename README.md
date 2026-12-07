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

`pnpm test` runs 47 tests: the stress-test workbook cases in `data/stress-test.xlsx`, plus a privacy check that the home street address is gone. They cover every Wednesday × Thursday × scenario row, every return row, the “only A × B passes” result, the Google drive-time windows, the 1:00 PM daylight case, the Florence slider, and the 8-hour rest push.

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

## Left for later

`src/seams/future.ts` names the integrations this version does not call: Tesla Fleet API live charge, Grok voice, live traffic, hourly family check-ins, and dog-activity credits.
