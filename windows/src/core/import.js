// Port of RideImport.swift: .fit / .tcx files (optionally gzipped) into rides.
import { decodeFIT } from './fit.js';
import { parseXML } from './xml.js';
import { haversine, PHYSICS } from './route.js';
import { uuid, isoDate, normalizedPower, tss, mean, intMean, sum } from './models.js';

export function tcxPoints(xml) {
  const out = [];
  let cur, inHR = false;
  const local = (n) => n.split(':').at(-1);
  const num = (s) => (s && Number.isFinite(Number(s)) ? Number(s) : undefined);
  parseXML(xml, (n) => {
    if (local(n) === 'Trackpoint') cur = {};
    if (local(n) === 'HeartRateBpm') inHR = true;
  }, (n, s) => {
    const k = local(n);
    if (k === 'HeartRateBpm') inHR = false;
    if (!cur) return;
    const v = num(s);
    if (k === 'Trackpoint') { if (cur.time !== undefined) out.push(cur); cur = undefined; }
    else if (k === 'Time') { const t = Date.parse(s); if (!Number.isNaN(t)) cur.time = t; }
    else if (v === undefined) return;
    else if (k === 'Watts') cur.power = Math.trunc(v);
    else if (k === 'Value' && inHR) cur.hr = Math.trunc(v);
    else if (k === 'Cadence' || k === 'RunCadence') cur.cad = Math.trunc(v);
    else if (k === 'AltitudeMeters') cur.alt = v;
    else if (k === 'LatitudeDegrees') cur.lat = v;
    else if (k === 'LongitudeDegrees') cur.lon = v;
    else if (k === 'Speed') cur.speed = v * 3.6;
  });
  return out;
}

async function gunzip(bytes) {
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new Error('the file could not be read');
  }
}

export async function rideFromFile(fileName, bytes, ftp, mass = 80) {
  let data = bytes, name = fileName;
  if (data[0] === 0x1F && data[1] === 0x8B) {
    data = await gunzip(data);
    name = name.replace(/\.[^.]*$/, '');
  }
  const dot = name.lastIndexOf('.');
  const ext = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  const title = dot < 0 ? name : name.slice(0, dot);
  let points;
  if (ext === 'fit' || (data.length > 12 && String.fromCharCode(...data.slice(8, 12)) === '.FIT')) points = decodeFIT(data);
  else if (ext === 'tcx') points = tcxPoints(new TextDecoder().decode(data));
  else throw new Error('only .fit and .tcx files are supported');
  return buildRide(points, title, ftp, mass);
}

/** Turns the file's points into 1 Hz samples. A gap of more than 10 s counts as stopped (0 W). */
function buildRide(raw, title, ftp, mass) {
  const pts = [...raw].sort((a, b) => a.time - b.time);
  if (pts.length < 2) throw new Error('no ride data found');
  const measured = pts.some((p) => p.power > 0);
  const first = pts[0].time;
  const dur = Math.trunc((pts.at(-1).time - first) / 1000);
  if (dur <= 0) throw new Error('no ride data found');
  if (dur > 24 * 3600) throw new Error('the ride is longer than 24 hours');

  const samples = [];
  let j = 0;
  for (let t = 0; t <= dur; t++) {
    const at = first + t * 1000;
    while (j + 1 < pts.length && pts[j + 1].time <= at) j++;
    const p = pts[j];
    const live = at - p.time <= 10000;
    samples.push({ t, power: live ? Math.max(0, p.power ?? 0) : 0, hr: live ? p.hr : undefined, cad: live ? p.cad : undefined,
      kind: 'endurance', seg: 0, speed: live ? p.speed : undefined, alt: p.alt, lat: p.lat, lon: p.lon });
  }
  if (!measured) {
    const est = estimatePower(samples, mass);
    if (!est) throw new Error('no power data, and no speed or position data to estimate it from');
    samples.forEach((s, i) => { s.power = est[i]; });
  }
  const power = samples.map((s) => s.power);
  const np = normalizedPower(power);
  const hrs = samples.filter((s) => s.hr != null).map((s) => s.hr);
  const cads = samples.filter((s) => s.cad > 0).map((s) => s.cad);
  return {
    id: uuid(), date: isoDate(first), workoutName: `Imported: ${title}`, workoutKind: 'adhoc', ftp,
    plannedSeconds: dur, durationSeconds: dur, avgPower: mean(power), np, intensityFactor: ftp > 0 ? np / ftp : 0,
    tss: tss(np, ftp, dur), kj: sum(power) / 1000, avgHR: intMean(hrs),
    maxHR: hrs.length ? hrs.reduce((a, b) => Math.max(a, b)) : undefined, avgCadence: intMean(cads),
    feedback: [measured ? 'Imported from a file. It counts towards your levels but has no workout score.'
      : 'Imported from a file with no power meter data. Power is estimated from speed and elevation, so treat it as rough. It does not count towards levels unless you turn that on in Settings.'],
    samples, estimatedPower: measured ? undefined : true,
  };
}

const smooth = (x, k) => x.map((_, i) => mean(x.slice(Math.max(0, i - k), Math.min(x.length, i + k + 1))));

/** One power estimate per 1 Hz sample from speed, gradient and acceleration, or null if there is nothing to go on. */
export function estimatePower(s, mass) {
  const n = s.length;
  if (n <= 20) return null;
  let v = Array(n).fill(0);
  if (s.some((x) => x.speed > 0)) v = s.map((x) => (x.speed ?? 0) / 3.6);
  else if (s.some((x) => x.lat != null && x.lon != null)) {
    for (let i = 1; i < n; i++) {
      const a = s[i - 1], b = s[i];
      if (a.lat != null && a.lon != null && b.lat != null && b.lon != null) v[i] = Math.min(25, haversine(a.lat, a.lon, b.lat, b.lon));
    }
  } else return null;
  v = smooth(v, 2);
  let alt = Array(n).fill(0);
  const hasAlt = s.some((x) => x.alt != null);
  if (hasAlt) {
    let last = s.find((x) => x.alt != null).alt;
    alt = smooth(s.map((x) => { if (x.alt != null) last = x.alt; return last; }), 4);
  }
  const dist = Array(n).fill(0);
  for (let i = 1; i < n; i++) dist[i] = dist[i - 1] + v[i];

  const out = Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const speed = v[i];
    if (speed < 0.5) continue;
    let grade = 0;
    if (hasAlt) {
      const a = Math.max(0, i - 10), b = Math.min(n - 1, i + 10);
      const run = dist[b] - dist[a];
      if (run > 40) grade = Math.max(-0.15, Math.min(0.15, (alt[b] - alt[a]) / run));
    }
    const a0 = Math.max(0, i - 2), a1 = Math.min(n - 1, i + 2);
    const accel = a1 > a0 ? (v[a1] - v[a0]) / (a1 - a0) : 0;
    const theta = Math.atan(grade);
    const force = 0.5 * PHYSICS.rho * PHYSICS.cda * speed * speed + mass * PHYSICS.g * (Math.sin(theta) + PHYSICS.crr * Math.cos(theta)) + mass * accel;
    const watts = (force * speed) / PHYSICS.efficiency;
    out[i] = watts > 0 ? Math.round(Math.min(1500, watts)) : 0;
  }
  return smooth(out, 2).map(Math.round);
}
