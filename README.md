# Road Trip Map

A phone web app for family road trips with the camper: a moving map, the next stop, tonight's camp, a trip clock, and National Weather Service weather. Each trip is its own data file, so a new trip means a new file, not a new app.

Live at **https://harvestridge.github.io/roadtrip/** (repo `harvestridge/roadtrip`, GitHub Pages from the `main` branch, root folder).

## Install on the iPhone

1. Open the link above in Safari.
2. Tap Share → **Add to Home Screen**.
3. Open it from the home screen icon and allow location ("While Using").
4. Open it once with signal before the trip. After that the app, map and trip files work with no signal.

GPS, the breadcrumb and the trip clock update only while the app is open on screen. The app keeps the screen awake while it's open (Menu → Display), so keep the phone in the dash mount on the charger.

To try it before the trip: Menu → **Simulate a drive**. It plays a fake GPS along any day's route at 10×, 30× or 120× speed and doesn't save anything.

## Screens

- **Drive**: the map (Follow / Day / Loop / Radar / Layers / bigger map buttons), next stop with miles and ETA, tonight's camp (miles, time, hookups, sunset, phone, booking notes), a compact trip clock, current weather and the day's heads-up.
- **Map layers** (the stacked-squares button): street map when there's signal, weather radar (NWS NEXRAD mosaic via Iowa State's Mesonet, refreshed every 5 minutes) with an optional 50-minute loop, and heading-up. With no signal the map falls back to the offline state outlines and route lines.
- **Day**: pick any day. Schedule, heads-up, stops along the way, meals, coffee stop, sun and moon, camp. "Drive this day now" overrides today's date for the rest of the day.
- **Weather**: where you are and tonight's camp, from api.weather.gov: current conditions, alerts, a 12-hour chart (temperature, rain chance, wind) and the next few forecast periods. The last forecast stays on the phone for no-signal stretches.
- **Trip**: trip clock with miles and wheel time against the plan, miles by day (plan vs GPS), wheel time by day, and a GPX export of the breadcrumb.
- **Drivers** (shows when the trip file has a rotation): who's behind the wheel now and where the next swap is, towing time by driver (planned vs driven by GPS) with an evenness check for the teen drivers, a day-by-day chart of who tows each leg, each day's legs with notes, and the driving rules. Tap a leg's driver to hand it to someone else; the change is saved on the phone and its driven time moves with it. The Drive screen shows a "Behind the wheel" card and a swap chip on the next stop when it's a swap point.

ETA speed (tap the speed chip, or Menu → ETA speed): **Auto** uses the day's road type (57 mph interstate, 45 two-lane, 51 mixed) until you've driven 15 minutes that day, then your actual moving average.

## Files

```
roadtrip/
  index.html                  the app page (HTML and CSS)
  app-1.js, app-2.js, app-3.js   the app code, in three parts loaded in that order
  sw.js                       service worker (offline cache). Bump VERSION when you change files.
  manifest.webmanifest        home-screen app settings
  basemap-us-states.json      offline state outlines (from us-atlas / US Census)
  fonts/                      Bebas Neue, IBM Plex Sans, IBM Plex Mono (SIL Open Font License)
  icons/                      app icons
  trips/index.json            the trip menu
  trips/<trip>.trip.json      one file per trip
```

## Adding a trip

1. Make `trips/my-trip.trip.json` (copy the Spring Break file as a template).
2. Add a line to `trips/index.json`:
   ```json
   {"trips":[
     {"id":"spring-break-27","name":"Spring Break '27 Southern Loop","file":"spring-break-27.trip.json","start":"2027-03-17","end":"2027-03-29"},
     {"id":"my-trip","name":"My Trip","file":"my-trip.trip.json","start":"2027-07-01","end":"2027-07-05"}
   ]}
   ```
3. Upload both to GitHub and bump `VERSION` in `sw.js`. Phones pick it up the next time the app opens with signal.

To try a trip on one phone without GitHub: Menu → **Open a trip file…** and pick the .json from Files.

### Trip file format

Top level: `trip`, `start`, `end`, `home {name, lat, lon}`, `party`, `itinerary_url`, `towing_speeds_mph {interstate, two_lane}`, `camps {}`, `days []`.

Each **camp** (keyed by id): `name, state, lat, lon, elev, nights[], kind (std | pool | offgrid), hookups, fee, book, notes, low, high`, plus optional `phone` and `phone_note`.

Each **day**: `day, date (YYYY-MM-DD), dow, title, from, to, phase, tow_miles, truck_miles, drive_hours, clock_change, odometer_end, camp (camp id or null)`, and:

- `route`: the towing line as `[lon, lat]` pairs, camp to camp. `side_trip`: the truck-only spur, same format. If a day has no `route`, the map connects the waypoints. A trip can also keep these in a separate `routes_file` (keyed by day number); the app merges it.
- `waypoints [{name, lat, lon}]` and `stops [{name, lat, lon, kind}]`.
- `schedule [{time, what, at}]`: `time` like `"7:50 AM"` or `"2:45 PM CT"` (ET, CT, MT, AZ, PT; a time with no zone carries the last zone used). Optional `at` names the waypoint, stop, or `"camp"` the time belongs to, which drives the plan-vs-actual chips.
- `heads_up`, `meals {breakfast, lunch, dinner}`, `coffee {name, town, note}`, `sun {sunset, sunrise_next, tzabbr, moon}`.
- Optional `road`: `interstate`, `two_lane` or `mixed`. Sets the default ETA speed for the day.

Optional driving rotation: top-level `drivers` (`[{id, name, role}]`, with `"role": "adult"` for grown-ups; adults chart in a neutral color and are left out of the evenness check) and `driving_rules` (a list of short strings), plus `legs` on each day: `[{to, driver, note}]` in driving order. `to` names a waypoint or stop where the swap happens, and the last leg is `"to": "camp"`. The app measures each leg along the day's road line and gives it that share of the day's `tow_miles` and towing hours (`drive_hours` minus the truck-only share). A leg can carry `mi` to override its miles. Driven time counts only while towing on the day's route, not on truck-only side trips.

Optional top-level fields: `home_tz` (IANA time zone for day 1, e.g. `America/Detroit`), `vehicle: "cabin"` (no camper, staying in cabins: labels say cabin and driving instead of camp and towing), `vehicle: "car"` (hotel trip with no camper: labels say hotel and driving instead of camp and towing, and the towing-wind warning is off), and `snap_roads: false` (skip road matching, so the trip's route points are never sent to the public routing servers; use it for private trips).

## Road lines

Trip files can carry rough route lines. The first time the app opens a trip with signal, it asks OpenStreetMap routing (the public OSRM servers) for the real road path and saves it on the phone, so it works offline after that. It routes the fastest way through the day's start, stops and end, then pins the route to the trip file's line wherever the route strays more than 4.5 miles from it (12 miles at a waypoint town, so interstate bypasses are fine). This takes about a minute in the background; Menu → Map → Redo road lines runs it again. Road data © OpenStreetMap contributors.

## How the numbers work

- **Miles left** are measured along the day's road line. Until the road lines have been fetched, the rough line is scaled to match the day's planned `tow_miles`. Short out-and-back detours to town centers are ignored; out-and-backs to a listed stop (like the Carlsbad Caverns road) are kept.
- **Miles driven and wheel time** come from GPS while the app is open. If the app was closed while driving, the gap is filled in when it reopens (along the route when possible, straight-line otherwise).
- **Miles done** on the trip clock uses each earlier day's GPS miles if the app ran for most of that day, and the planned miles otherwise.
- **Plan vs actual** compares the ETA with the schedule time tagged to that stop or camp, shown in that place's time zone.

Tracking data is stored on the phone per trip (Menu → Tracking data to export a GPX or reset).
