import { RideSession } from '../src/core/session.js';

export function memoryFS() {
  const files = new Map();
  return {
    files,
    readText: async (n) => (files.has(n) ? String(files.get(n)) : null),
    write: async (n, c) => { files.set(n, c); },
    remove: async (n) => { files.delete(n); },
    list: async (d) => [...files.keys()].filter((k) => k.startsWith(`${d}/`)).map((k) => k.slice(d.length + 1)),
  };
}

export function fakeBLE(reading = {}) {
  const ble = { demoMode: true, sent: [], reading, snapshot: () => ({ ...ble.reading }) };
  for (const n of ['startWorkout', 'pauseWorkout', 'stopWorkout']) ble[n] = () => ble.sent.push([n]);
  ble.setTargetPower = (w) => ble.sent.push(['power', w]);
  ble.setGrade = (g) => ble.sent.push(['grade', g]);
  return ble;
}
export const noTimers = { setInterval: () => 0, clearInterval: () => {} };

/** Rides a whole workout at its target power and returns the summary. */
export function ride(workout, { ftp = 220, heart = 150, planned, route, power } = {}) {
  const ble = fakeBLE();
  const s = new RideSession({ workout, planned, ble, ftp, maxHR: 185, voice: false, timers: noTimers });
  s.route = route;
  let summary;
  s.onFinish = (r) => { summary = r; };
  s.begin();
  for (let i = 0; s.state === 'running' && i < 40000; i++) {
    const target = ble.sent.filter((x) => x[0] === 'power').at(-1)?.[1];
    ble.reading = { power: power ?? (target || 180), hr: heart, cadence: 90, speed: 30 };
    s.tick();
  }
  return summary;
}
