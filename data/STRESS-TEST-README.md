# Family Cybertruck Road Trip Planner – Phase 2 stress test and trip graph

All times Eastern. Trip: Home (Deerfield Beach, FL) to 9 Dayton Rd, Bethany CT. North Wed Dec 16 to Fri Dec 18, 2026; return Mon Dec 28 to Wed Dec 30.

## Files
- `stress-test.xlsx` – the sheet (formulas; recalculated and saved so values show on open)
  - **Summary** – findings. **Assumptions** – every input (yellow cells), scenario table, charging method, gaps.
  - **Legs** – 27 routed hotel-to-hotel legs (OSRM miles/minutes, kWh at 2.3 and 2.0, stops and charge minutes, real Supercharger stops).
  - **Engine** – one formula row per day-case; **Combos** – Wed A/B/C x Thu A/B/C x BASE/COLD/DELAY with Friday carried through, flags and named consequences.
  - **Return days** – Mon/Tue/Wed return at baseline. **Charge plan** – real Supercharger sites per leg. **Assumptions & risks** – what has to be true. **Sensitivity** – static re-runs.
- `trip-graph.json` – nodes (origin, destination, hotels, chargers, fields, takeout), 27 legs, days with A/B/C option sets, constraint rules as data, vehicle model and scenarios.
- `pipeline/` – scripts and cached routing data to regenerate both files (geocode.py, route_legs.py, prep.py, build_xlsx.py, build_graph.py, sens.py; data/ holds OSRM and Nominatim caches; supercharge.info snapshot was removed – re-download from https://supercharge.info/service/supercharge/allSites).

## Method
- Geocoding: Nominatim with a User-Agent. Routing: OSRM public demo (real miles). Chargers: supercharge.info open sites within 1.5 mi of the route.
- OSRM minutes are scaled by 0.82 (Assumptions tab) because the public server assumes ~54 mph on US interstates. This is the biggest assumption in the model.
- 8.5-hr test = driving hours only (switch in Assumptions). Charging: 10-80% window, arrive >=10%, plan 20% arrival when a stop is added, 140 kW average (115 cold), +5 min per stop.
- Option letters: Wed A/B/C = N Jacksonville / St. Augustine / Daytona. Thu A/B/C = Wilson / Emporia / Colonial Heights (assumed order). Return Mon A/B/C = Colonial Heights / Emporia / Wilson; Tue A/B/C = Florence / Pooler / N Jax.

## Placeholders and gaps (see Assumptions tab for the full list)
Wed B and C hotels are placeholders at I-95 Supercharger clusters; Florence return hotel is a placeholder; durations (work 90, takeout 25, field 20 min), departure times except the locked ones, and the Friday arrival target are assumptions.
