// Port of Levels.swift.
import { bestAverage } from './models.js';

export const ZONES = [
  { name: 'Endurance', seconds: 90 * 60, range: [0.40, 0.85] },
  { name: 'Tempo', seconds: 45 * 60, range: [0.55, 0.95] },
  { name: 'Sweet Spot', seconds: 30 * 60, range: [0.65, 1.05] },
  { name: 'Threshold', seconds: 20 * 60, range: [0.70, 1.20] },
  { name: 'VO2Max', seconds: 5 * 60, range: [0.85, 1.45] },
  { name: 'Anaerobic', seconds: 60, range: [1.00, 2.20] },
];
export const durationText = (z) => (z.seconds >= 120 ? `${z.seconds / 60} min` : `${z.seconds} s`);
export const WINDOW_DAYS = 90;

export const bestPower = (power, seconds) => (seconds > 0 && power.length >= seconds ? bestAverage(power, seconds) : undefined);
export const level = (z, watts, ftp) =>
  ftp > 0 ? Math.min(10, Math.max(0, ((watts / ftp - z.range[0]) / (z.range[1] - z.range[0])) * 10)) : 0;

const inWindow = (rides, asOf) => rides.filter((r) => {
  const t = Date.parse(r.date);
  return t <= asOf && t >= asOf - WINDOW_DAYS * 86400000;
});

/** Best level per zone (keyed by zone name) over the 90 days up to `asOf`. */
export function levels(rides, ftp, asOf = Date.now()) {
  const out = Object.fromEntries(ZONES.map((z) => [z.name, 0]));
  for (const r of inWindow(rides, asOf)) {
    const power = r.samples.map((s) => s.power);
    for (const z of ZONES) {
      const w = bestPower(power, z.seconds);
      if (w !== undefined) out[z.name] = Math.max(out[z.name], level(z, w, ftp));
    }
  }
  return out;
}
export function levelChange(ride, rides, ftp) {
  const at = Date.parse(ride.date);
  const earlier = rides.filter((r) => r.id !== ride.id && Date.parse(r.date) < at);
  return { before: levels(earlier, ftp, at), after: levels([...earlier, ride], ftp, at) };
}
export function bestWatts(zone, rides, asOf = Date.now()) {
  const all = inWindow(rides, asOf).map((r) => bestPower(r.samples.map((s) => s.power), zone.seconds)).filter((w) => w !== undefined);
  return all.length ? Math.max(...all) : undefined;
}
