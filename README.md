# SummitRoad (macOS)

A SwiftUI indoor-cycling trainer app: smart-trainer ERG control, heart-rate monitors, FTP tests, an adaptive training plan, live coaching, scoring and Strava upload.

## Screenshots

All screenshots use demo data.

### The Mac app

| | |
|---|---|
| **Calendar**: planned workouts with a profile preview, completed rides with their score, and weekly hours/TSS | **Today**: your FTP and the next workout |
| ![Calendar](docs/screenshots/app-calendar.png) | ![Today](docs/screenshots/app-today.png) |
| **Training Plan**: Base, Build and Specialty weeks that adapt to how you ride | **Workouts**: GPX routes, plus ad-hoc workouts scaled to your FTP with drills and an intensity override |
| ![Training Plan](docs/screenshots/app-plan.png) | ![Workouts](docs/screenshots/app-workouts.png) |

**The ride screen**: power, interval time and heart rate on top; target, workout time and cadence below; interval stats and the workout profile with your live trace.

![Ride screen](docs/screenshots/app-ride.png)

**Routes** (see [Routes (GPX)](#routes-gpx)): pick a section of a GPX route to fit the time you have, then ride it in simulation mode. The elevation profile is coloured by gradient, with a bike at your position.

| | |
|---|---|
| ![Route picker](docs/screenshots/app-route-picker.png) | ![Route ride](docs/screenshots/app-route-ride.png) |

(The routes in these screenshots are made-up demo routes.)

**Ride report**: training score, coach feedback and a chart you can hover for the values at each point; send the .FIT file to Strava or Garmin.

![Ride report](docs/screenshots/app-ride-report.png)

**Levels**: your level from 0 to 10 in each power zone, and how it has changed over the last 30 days.

![Levels](docs/screenshots/app-levels.png)

**Levels image**: every ride report ends with a shareable Athlete Levels picture (this one is from a demo ride). Save it, copy it or reveal it in Finder; a copy is stored with the ride.

![Athlete Levels image](docs/screenshots/app-levels-image.png)

**Settings**: FTP, Strava, the optional home server, updates and data.

![Settings](docs/screenshots/app-settings.png)

### The home server website (optional, see [server/README.md](server/README.md))

A small Docker container keeps your rides, FTP history, plan and settings on your own network, syncs them between your Macs and shows them in a browser.

| | |
|---|---|
| **Sign-in**, with optional two-factor | **Dashboard**: totals, FTP history, weekly TSS and every ride |
| ![Sign-in](docs/screenshots/web-login.png) | ![Dashboard](docs/screenshots/web-dashboard.png) |

**Ride detail**: hover the chart for power, target, heart rate, cadence and speed.

![Ride detail](docs/screenshots/web-ride-detail.png)

**Training plan** (read-only, from your Mac) with a version history you can restore from:

![Training plan](docs/screenshots/web-plan.png)

![Plan version history](docs/screenshots/web-plan-history.png)

**Settings**: password, two-factor, app passwords for the Mac app, users (admin) and the activity log.

![Settings](docs/screenshots/web-settings.png)

![Activity log](docs/screenshots/web-activity-log.png)

## Build & run

Requirements: macOS 13+, Xcode (or Xcode command-line tools).

```bash
cd SummitTrainer      # the project folder
chmod +x build_app.sh
./build_app.sh        # builds build/SummitRoad.app (and SummitRoad.zip) and opens it
```

Or open `Package.swift` in Xcode and press Run. If running from Xcode, Bluetooth permission is attached to Xcode's process; use `build_app.sh` for the packaged app (its Info.plist has the Bluetooth usage string).

## First ride

1. **Devices** > Scan. Your smart trainer shows under its own name (pedal to wake it; close any other app connected to it first). Click **Use as Trainer**. Pair a Bluetooth HR strap with **Use as HR Monitor**. No hardware? Turn on **Demo mode**.
2. **FTP Test** > Ramp Test (about 20 min) or 20-Minute Test. FTP = 75% of best 1-min power (ramp) or 95% of the 20-min average. Click **Use This FTP** in the report.
3. **Training Plan** > Build Plan. Questions: goal, experience, hours/week, available days, longest ride, plan length, recovery/stress. You get an 8/10/12-week Base > Build > Specialty plan with a recovery week every 4th week and FTP retests at block starts and the final week (assessing every 4-6 weeks).
4. **Today** > Start Workout.

## Trainer support

- **FTMS smart trainers** (most current smart trainers): ERG target power, free-ride resistance.
- **Cycling Power devices** (power meters, basic power-only trainers): live power and cadence, no ERG. Match the targets manually.
- **Heart-rate**: any standard BLE HR strap/armband.

## Ride screen

Power / Interval time / Heart rate, Target / Workout time / Cadence, workout profile with your live power trace, interval stats (INT POW/HR/CAD, TSS, kJ, NP, AVG POW), coaching banner (interval starts, halfway, 1 min / 30 s / 10 s, 5-4-3-2-1 countdown, cadence and HR nudges, optional spoken cues). Space = pause. ±5% intensity, skip interval, end.

**Auto-pause:** if you stop pedalling (no power and no cadence for 5 seconds) the workout pauses, the clock stops and the trainer drops to a light 50 W. Start pedalling again (or press **Resume**) and it carries on. A pause you start yourself with the Pause button only ends with Resume. FTP ramp tests and route rides don't auto-pause. Turn it off in Settings.

## Workouts outside your plan

The **Workouts** tab has ad-hoc sessions that are scaled to your FTP and don't touch your plan: easy spins, endurance rides, tempo, sweet spot, threshold, over-unders, VO2 and 30/30s, plus drills (spin-ups, cadence ladder, one-leg drills, low-cadence strength) and a free ride. Before you start you can scale the whole session between 60% and 120% of its targets ("relax" or "push"). **Start Workout** waits until you actually start pedalling before the clock and the trainer's resistance begin (switch this off in Settings).

## Athlete levels

The **Levels** tab scores you from 0 to 10 in six zones: Endurance, Tempo, Sweet Spot, Threshold, VO2Max and Anaerobic. Each zone is judged on the best average power you have held for a time that represents it (90 min, 45 min, 30 min, 20 min, 5 min and 1 min), as a fraction of your current FTP, over the last 90 days. A zone only moves when a ride includes an effort that long, and the tab shows your best watts for each plus the change over 30 days. These are SummitRoad's own estimates, a guide to your progress rather than an official rating.

After each ride the report shows an **Athlete Levels image**: your bars, what that ride added (in green), and the ride's power and heart rate along the bottom, over a darkened photo. The photo is picked from the ones in `Resources/Backgrounds`, the same one every time for a given ride. To use your own, put .jpg or .png files in `~/Library/Application Support/SummitTrainer/backgrounds/`; if that folder has any, they are used instead. Strava and Garmin can't take a picture on upload, so the image stays on your Mac (save or share it by hand).

## Windows

SummitRoad for Windows lives in [windows/](windows/). It is a separate Electron app with the same features, the same data format and the same home server sync. See [windows/README.md](windows/README.md) to install or build it.

## iPhone and iPad

SummitRoad also builds as an iPad and iPhone app from the same code. It talks to the trainer over Bluetooth like the Mac app and keeps the screen awake while you ride. It has no in-app updater, no Strava link (use **Share .FIT** on a ride instead), and the iPhone layout is a tab bar with a vertical calendar. There is no App Store version: you build it yourself with Xcode, which is free.

<table>
<tr>
<td><img src="docs/screenshots/ios-phone-calendar.png" width="200" alt="iPhone calendar"></td>
<td><img src="docs/screenshots/ios-phone-today.png" width="200" alt="iPhone Today"></td>
<td><img src="docs/screenshots/ios-phone-route.png" width="200" alt="iPhone route"></td>
<td><img src="docs/screenshots/ios-phone-levels.png" width="200" alt="iPhone levels"></td>
</tr>
</table>

| ![iPad calendar](docs/screenshots/ios-ipad-calendar.png) | ![iPad workouts and routes](docs/screenshots/ios-ipad-workouts.png) |
|---|---|
| ![iPad Today](docs/screenshots/ios-ipad-today.png) | ![iPad levels](docs/screenshots/ios-ipad-levels.png) |


Putting it on your own iPhone or iPad (you need a Mac with Xcode and a free Apple ID; no paid developer account):

1. Open `SummitRoad.xcodeproj` (run `brew install xcodegen && xcodegen generate` first if it is missing) and choose the **SummitRoad** scheme.
2. Tell Xcode who you are: create `ios/Local.xcconfig` (ignored by git) containing your Team ID and a bundle ID that is unique to you, for example:

   ```
   DEVELOPMENT_TEAM = ABCDE12345
   PRODUCT_BUNDLE_IDENTIFIER = com.yourname.summitroad
   ```

   Your Team ID is shown under Xcode > Settings > Accounts (select your Apple ID > Manage Certificates), or on developer.apple.com > Membership for a paid account. Then run `xcodegen generate`. (You can also pick the Team in Signing & Capabilities, but regenerating the project resets that.)
3. On the device turn on **Settings > Privacy & Security > Developer Mode** (it restarts the device), then plug it into the Mac and tap *Trust*.
4. Pick the device as the run destination and press Run. The first time, open **Settings > General > VPN & Device Management**, tap your Apple ID under *Developer App* and **Trust** it, then open the app.

A free Apple ID signs the app for 7 days. After that it stops opening until you press Run in Xcode again (your data stays). Xcode can also install wirelessly once the device has been connected by cable (Window > Devices and Simulators > *Connect via network*).

To link the app to your home server without typing, open the server website > Settings > **Connect an app**, then in the app go to Settings > Home Server > **Scan QR code** (the iPhone or iPad camera app also works: tap the banner it shows).

## Importing rides

On the Rides tab, **Import rides…** brings in rides recorded elsewhere (a bike computer, another app, a bulk export). It reads `.fit`, `.tcx` and gzipped files such as `.fit.gz`. Rides with power count towards your athlete levels and training load but have no workout score. Rides without a power meter are imported with power estimated from speed (or GPS position), elevation and your rider weight in Settings. That estimate ignores wind and drafting, so it is rough: those rides are marked as estimated and stay out of your levels unless you turn on *Count rides with estimated power* in Settings. Rides already in your history are skipped, and imported rides are not uploaded to Strava.

## Postponing a workout

If something comes up, open the planned workout (from the calendar, or **Today**) and press **Postpone…**. Choose how many days to move it, and whether it's just that workout or that workout and every later one, so the rest of the plan keeps its shape. Finished workouts never move. The change syncs to the home server like any other plan edit.

## Routes (GPX)

Ride any GPX route in **simulation mode**: instead of holding a power target (ERG), the trainer's resistance follows the road's gradient and you choose the effort.

One route is included to start with: **Wallonia - Round from Cielle via La Roche-en-Ardenne**. You can remove it like any other route.

1. **Workouts > Routes > Import GPX…** and give the route a name. The GPX needs elevation data (recorded rides exported from Strava or Garmin have it). The file is copied into the app's data folder on your Mac (`~/Library/Application Support/SummitTrainer/routes`). It is never sent to Strava or Garmin. If you have connected your own home server (Settings > Home Server), your routes sync with it, so a route added on the Mac, iPad or iPhone appears on the others and deleting one removes it everywhere.
2. Open the route, then use the **Start/Finish sliders** to choose a section, or **Fit to 60 / 75 / 90 min** to pick a finish point for the time you have. The estimate comes from your power at the chosen effort (Easy 55%, Endurance 65%, Tempo 80%, Hard 95% of FTP), the gradient and your weight.
3. Set **Rider + bike weight** (Settings > Athlete, default 80 kg). It is used to work out your speed and progress along the route from your power.
4. **Start Ride.** The ride screen shows the colour-coded elevation profile (blue flat, then green, yellow, orange and red as it gets steeper) with a bike at your position and the part you've ridden dimmed. The six big numbers are power, **speed** (with your average), heart rate, grade (with elevation), distance left and cadence; a strip below shows elapsed time, distance ridden, average speed and climbing so far. The ride ends at the finish.

Gradients are smoothed over about 160 m and limited to -10% to +15%, so the resistance changes gradually. Route rides have no training score.

**Uploading:** a route ride is saved as a **virtual ride** with the route's GPS track, speed, distance, altitude, gradient and total climbing, so Strava and Garmin can draw the map and the elevation. That means the roads of your route end up on those sites, so check Strava's privacy zone first if a route starts near home.

Resistance depends on how your trainer turns a gradient into feel, which varies between trainers. If climbs feel too easy or too hard, please say so.

## Training score (0-100)

Completion 35%, power accuracy 35% (±5% of target = full marks), cadence in band 15%, HR in expected zone 15%. Missing sensors are left out and the weights are rescaled.

After each ride you get coach feedback (power vs target, fade, cadence, HR zone, cardiac drift) and a plan verdict: scores of 88+ raise upcoming difficulty, below 72 ease it, and repeated poor scores or very high scores recommend an FTP retest.

## Strava

1. strava.com/settings/api > create an app. Set **Authorization Callback Domain** to `localhost`.
2. Settings > paste Client ID and Secret > Connect to Strava (approve in the browser).
3. Rides are saved as `.FIT` and can be uploaded from the ride report, or automatically after each ride.

Data (profile, plan, rides, .FIT files) is in `~/Library/Application Support/SummitTrainer`.
