// Port of Route.swift: GPX reading, smoothing and riding physics.
import { parseXML } from './xml.js';

export const STEP = 20;
const MAX_GRADE = 15, MIN_GRADE = -10;

export const totalDistance = (r) => r.points.at(-1)?.d ?? 0;
export const maxElevation = (r) => r.points.reduce((a, p) => Math.max(a, p.ele), -Infinity);
export const minElevation = (r) => r.points.reduce((a, p) => Math.min(a, p.ele), Infinity);

export function ascent(r, from = 0, to = totalDistance(r)) {
  let up = 0;
  for (let i = Math.max(0, Math.trunc(from / STEP)); i + 1 < r.points.length && r.points[i + 1].d <= to; i++) {
    up += Math.max(0, r.points[i + 1].ele - r.points[i].ele);
  }
  return up;
}
function locate(r, distance) {
  const x = Math.min(Math.max(0, distance), totalDistance(r));
  const i = Math.min(r.points.length - 2, Math.trunc(x / STEP));
  const a = r.points[i], b = r.points[i + 1];
  return { a, b, f: (x - a.d) / Math.max(0.001, b.d - a.d) };
}
export function sampleAt(r, distance) {
  if (r.points.length < 2) return { ele: r.points[0]?.ele ?? 0, grade: 0 };
  const { a, b, f } = locate(r, distance);
  return { ele: a.ele + (b.ele - a.ele) * f, grade: a.grade + (b.grade - a.grade) * f };
}
export function coordinateAt(r, distance) {
  if (r.points.length < 2 || r.points[0].lat == null) return undefined;
  const { a, b, f } = locate(r, distance);
  if (a.lat == null || b.lat == null) return undefined;
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}

export function haversine(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const p1 = lat1 * rad, p2 = lat2 * rad;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function routeFromGPX(xml, name) {
  const raw = [];
  let current;
  const local = (n) => n.split(':').at(-1).toLowerCase();
  const ok = parseXML(xml, (n, attrs) => {
    const k = local(n);
    const lat = parseFloat(attrs.lat), lon = parseFloat(attrs.lon);
    if ((k === 'trkpt' || k === 'rtept') && Number.isFinite(lat) && Number.isFinite(lon)) current = { lat, lon };
  }, (n, text) => {
    const k = local(n);
    if (k === 'ele' && current) { const e = Number(text); if (text && Number.isFinite(e)) current.ele = e; }
    if ((k === 'trkpt' || k === 'rtept') && current) { raw.push(current); current = undefined; }
  });
  if (!ok) throw new Error('That file could not be read as GPX.');
  if (raw.length < 2) throw new Error('The GPX file has no track or route points.');
  const firstEle = raw.find((p) => p.ele !== undefined);
  if (!firstEle) throw new Error("The GPX file has no elevation data, so the gradient can't be worked out.");

  const dist = [0], ele = [], lats = [], lons = [];
  let lastEle = firstEle.ele, prev = raw[0];
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i];
    if (p.ele !== undefined) lastEle = p.ele;
    if (i > 0) {
      const step = haversine(prev.lat, prev.lon, p.lat, p.lon);
      if (step < 0.5) continue; // ignore stopped / duplicate points
      dist.push(dist.at(-1) + step);
    }
    ele.push(lastEle); lats.push(p.lat); lons.push(p.lon);
    prev = p;
  }
  if (dist.length < 2 || dist.at(-1) < 1000) throw new Error('The route is too short (under 1 km).');
  return buildRoute(dist, ele, name, lats, lons);
}

export function buildRoute(dist, ele, name, lats, lons) {
  const n = Math.trunc((dist.at(-1) ?? 0) / STEP) + 1;
  const raw = [], rawLat = [], rawLon = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const x = k * STEP;
    while (j + 1 < dist.length - 1 && dist[j + 1] < x) j++;
    const j1 = Math.min(j + 1, dist.length - 1);
    const f = Math.min(1, Math.max(0, (x - dist[j]) / Math.max(0.001, dist[j1] - dist[j])));
    raw.push(ele[j] + (ele[Math.min(j + 1, ele.length - 1)] - ele[j]) * f);
    if (lats && lons && lats.length === dist.length && lons.length === dist.length) {
      rawLat.push(lats[j] + (lats[j1] - lats[j]) * f);
      rawLon.push(lons[j] + (lons[j1] - lons[j]) * f);
    }
  }
  const smooth = (a, radius) => a.map((_, i) => {
    const lo = Math.max(0, i - radius), hi = Math.min(a.length - 1, i + radius);
    let s = 0;
    for (let q = lo; q <= hi; q++) s += a[q];
    return s / (hi - lo + 1);
  });
  const e = smooth(smooth(raw, 4), 4);
  const points = e.map((v, i) => {
    const lo = Math.max(0, i - 4), hi = Math.min(e.length - 1, i + 4);
    const g = ((e[hi] - e[lo]) / ((hi - lo) * STEP)) * 100;
    return { d: i * STEP, ele: v, grade: Math.min(MAX_GRADE, Math.max(MIN_GRADE, g)), lat: rawLat[i], lon: rawLon[i] };
  });
  return { name, points };
}

export const PHYSICS = { rho: 1.2, cda: 0.32, crr: 0.005, efficiency: 0.975, g: 9.80665, maxSpeed: 18 };

/** Speed in m/s for a power (W), gradient (%) and total mass (kg). */
export function speed(power, grade, mass) {
  const { rho, cda, crr, efficiency, g, maxSpeed } = PHYSICS;
  const theta = Math.atan(grade / 100);
  const linear = mass * g * (Math.sin(theta) + crr * Math.cos(theta));
  const watts = Math.max(0, power) * efficiency;
  const f = (v) => 0.5 * rho * cda * v ** 3 + linear * v - watts;
  if (f(maxSpeed) <= 0) return maxSpeed;
  let lo = 0, hi = maxSpeed;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid; else lo = mid;
  }
  return Math.max(0.3, (lo + hi) / 2);
}

export function estimatedSeconds(route, from, to, power, mass) {
  let t = 0;
  for (let x = from; x < to;) {
    const len = Math.min(STEP, to - x);
    t += len / speed(power, sampleAt(route, x + len / 2).grade, mass);
    x += len;
  }
  return t;
}
export function endDistance(route, from, seconds, power, mass) {
  let t = 0;
  const total = totalDistance(route);
  for (let x = from; x < total;) {
    const len = Math.min(STEP, total - x);
    const dt = len / speed(power, sampleAt(route, x + len / 2).grade, mass);
    if (t + dt >= seconds) return x + (len * (seconds - t)) / dt;
    t += dt;
    x += len;
  }
  return total;
}

export const cleanRouteName = (name) => name.replace(/[^\p{L}\p{M}\p{N} \-_()'&.]/gu, '').trim().replace(/^\.+|[. ]+$/g, '') || 'Route';
