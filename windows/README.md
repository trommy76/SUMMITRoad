# SummitRoad for Windows

The Windows version of SummitRoad: smart-trainer ERG control, heart-rate monitors, FTP tests, the adaptive training plan, calendar, GPX route rides, ride scoring, athlete levels, ride import, Strava upload and home server sync. It is an Electron app. The Mac and iOS apps are Swift and are not affected by anything in this folder.

## Install

Run `SummitRoad-Setup.exe`. It installs for your user account only, without admin rights. The installer is not code signed, so Windows SmartScreen shows a warning: choose **More info > Run anyway**.

You need Windows 10 or 11 and a Bluetooth LE adapter.

## Using it

It works like the Mac app (see the [main README](../README.md)), with these differences:

- **Devices** has two buttons, **Find a Trainer** and **Find a Heart-Rate Monitor**. You don't need to pair anything in Windows Settings first. The app reconnects to both on the next start.
- Data is in `%APPDATA%\SummitTrainer`. Your own level-image photos go in the `backgrounds` folder there.
- The Strava tokens and server password are stored encrypted for your Windows account.
- To link your home server, type the address and login in Settings, or open the `summitroad://connect` link from the server website's **Connect an app** page.
- To move your history from a Mac, connect both to the home server and press **Sync Now**.
- Updates: **Settings > Software Update** looks for `SummitRoad-Setup.exe` in the latest GitHub release.

## Build

Needs Node.js 22 or later. The version number comes from the repository's `VERSION` file.

```bash
cd windows
npm install
npm start        # run from source
npm test         # the server sync test needs Python 3 and is skipped on Windows
npm run dist     # builds dist/SummitRoad-Setup.exe (also works on a Mac)
```

The **Build Windows app** GitHub workflow runs the tests and the build on Windows, and keeps the installer as a download on the run.

## Layout

- `src/core`: the training logic, ported file for file from `Sources/SummitTrainer`. No window or hardware needed, so it is what the tests cover.
- `src/renderer`: the screens and Web Bluetooth.
- `src/main`: files, secrets, network, Strava sign-in and updates.

A change to the training logic, file formats or sync rules in the Swift app has to be made here too.
