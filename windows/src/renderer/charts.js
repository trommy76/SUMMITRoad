import { h } from './ui.js';
import { SEGMENT_KINDS, totalSeconds, startWatts, endWatts, formatTime } from '../core/models.js';
import { totalDistance, minElevation, maxElevation, sampleAt } from '../core/route.js';

/** A canvas that redraws itself at its real size. Call .redraw() when the data changes. */
export function canvas(draw, style = '') {
  const el = h('canvas.chart', { style });
  el.redraw = () => {
    const w = el.clientWidth, hgt = el.clientHeight;
    if (!w || !hgt) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(w * dpr);
    el.height = Math.round(hgt * dpr);
    const ctx = el.getContext('2d');
    ctx.scale(dpr, dpr);
    draw(ctx, w, hgt);
  };
  new ResizeObserver(() => el.redraw()).observe(el);
  return el;
}

function path(ctx, points, close) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (close) ctx.closePath();
}
const stroke = (ctx, points, color, width) => { path(ctx, points); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
const fill = (ctx, points, color) => { path(ctx, points, true); ctx.fillStyle = color; ctx.fill(); };

/** `state` returns { elapsed, samples } for the live ride chart. */
export function workoutChart(workout, ftp, style, state = () => ({ elapsed: -1, samples: [] })) {
  return canvas((ctx, W, H) => {
    const { elapsed, samples } = state();
    const total = Math.max(1, totalSeconds(workout));
    const maxW = workout.segments.reduce((m, s) => Math.max(m, startWatts(s, ftp) * 1.1, endWatts(s, ftp) * 1.1), ftp * 1.4);
    const x = (t) => (t / total) * W, y = (w) => H - (w / maxW) * H;
    let t = 0;
    for (const s of workout.segments) {
      const a = s.erg ? startWatts(s, ftp) : ftp, b = s.erg ? endWatts(s, ftp) : ftp;
      ctx.globalAlpha = 0.85;
      fill(ctx, [[x(t), H], [x(t), y(a)], [x(t + s.seconds), y(b)], [x(t + s.seconds), H]], SEGMENT_KINDS[s.kind].color);
      ctx.globalAlpha = 1;
      t += s.seconds;
    }
    stroke(ctx, [[0, y(ftp)], [W, y(ftp)]], 'rgba(255,255,255,.8)', 1);
    if (H > 45) {
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`FTP ${Math.trunc(ftp)}`, W - 6, y(ftp) - 5);
    }
    if (samples.length > 1) stroke(ctx, samples.map((s) => [x(s.t), y(s.power)]), '#30d158', 1.5);
    if (elapsed >= 0) stroke(ctx, [[x(elapsed), 0], [x(elapsed), H]], '#ffd60a', 2);
  }, style);
}

/** Power, target and heart rate over a finished ride, with a hover readout. */
export function sampleChart(samples) {
  const maxP = samples.reduce((m, s) => Math.max(m, s.power, s.target ?? 0), 100) * 1.15;
  const n = Math.max(1, samples.length - 1);
  const avg5 = (i) => {
    const s = samples.slice(Math.max(0, i - 4), i + 1);
    return Math.round(s.reduce((a, b) => a + b.power, 0) / s.length);
  };
  let hover = null;
  const chart = canvas((ctx, W, H) => {
    if (samples.length < 2) return;
    const x = (i) => (i / n) * W, y = (v) => H - (v / maxP) * H;
    fill(ctx, [[0, H], ...samples.map((s, i) => [x(i), y(s.target ?? 0)]), [W, H]], 'rgba(10,132,255,.5)');
    stroke(ctx, samples.map((s, i) => [x(i), y(s.power)]), '#30d158', 1.2);
    const hr = samples.flatMap((s, i) => (s.hr != null ? [[x(i), y(s.hr)]] : []));
    if (hr.length > 1) stroke(ctx, hr, 'rgba(255,69,58,.8)', 1);
    if (hover === null) return;
    const s = samples[hover];
    stroke(ctx, [[x(hover), 0], [x(hover), H]], 'rgba(255,255,255,.45)', 1);
    const dot = (v, color) => { ctx.beginPath(); ctx.arc(x(hover), y(v), 4, 0, 7); ctx.fillStyle = color; ctx.fill(); };
    dot(avg5(hover), '#30d158');
    if (s.target > 0) dot(s.target, '#0a84ff');
    if (s.hr != null) dot(s.hr, '#ff453a');
  }, 'height:180px');
  const tip = h('.tooltip', { hidden: true });
  const line = (color, label, value) => h('.tip-line', null, h('i', { style: `background:${color}` }), h('span.muted', null, label), h('b', null, value));
  chart.onmousemove = (e) => {
    if (!samples.length) return;
    const W = chart.clientWidth;
    hover = Math.max(0, Math.min(samples.length - 1, Math.round((e.offsetX / Math.max(1, W)) * n)));
    const s = samples[hover], x = (hover / n) * W;
    tip.replaceChildren(...[
      h('.caption', null, `${formatTime(s.t)} into the ride · ${SEGMENT_KINDS[s.kind].title}`),
      line('#30d158', 'Power', `${s.power} W`), h('.caption', null, `5 s avg ${avg5(hover)} W`),
      s.target > 0 && line('#0a84ff', 'Target', `${s.target} W`),
      s.hr != null && line('#ff453a', 'Heart rate', `${s.hr} bpm`),
      s.cad != null && line('#ff9f0a', 'Cadence', `${s.cad} rpm`),
      s.speed != null && line('#64d2ff', 'Speed', `${s.speed.toFixed(1)} km/h`)].filter(Boolean));
    tip.style.left = `${x > W * 0.6 ? x - 202 : x + 12}px`;
    tip.hidden = false;
    chart.redraw();
  };
  chart.onmouseleave = () => { hover = null; tip.hidden = true; chart.redraw(); };
  return h('.chart-wrap', null, chart, h('.chart-key', null, 'blue = target · green = power · red = heart rate · hover for values'), tip);
}

const STOPS = [[0.5, [89, 140, 204]], [2.5, [64, 184, 140]], [4.5, [217, 191, 51]], [7, [242, 140, 38]], [10, [230, 64, 64]]];
export function gradeColor(g) {
  let c = STOPS[0][1];
  if (g > STOPS[0][0]) {
    c = STOPS.at(-1)[1];
    for (let i = 1; i < STOPS.length; i++) {
      if (g > STOPS[i][0]) continue;
      const [g0, c0] = STOPS[i - 1], [g1, c1] = STOPS[i];
      c = c0.map((v, k) => v + ((c1[k] - v) * (g - g0)) / (g1 - g0));
      break;
    }
  }
  return `rgb(${c.map(Math.round).join(',')})`;
}

/** Elevation profile coloured by gradient. `state` returns { highlight: [a, b], position }. */
export function routeChart(route, style, { legend = false, state = () => ({}) } = {}) {
  const chart = canvas((ctx, W, H) => {
    const { highlight, position } = state();
    const total = totalDistance(route);
    if (route.points.length < 2 || total <= 0) return;
    const lo = minElevation(route), hi = Math.max(maxElevation(route), lo + 20), pad = (hi - lo) * 0.18;
    const x = (d) => (d / total) * W, y = (e) => H - ((e - (lo - pad)) / (hi - lo + 2 * pad)) * H;
    for (let i = 0; i < route.points.length - 1; i++) {
      const a = route.points[i], b = route.points[i + 1];
      let alpha = !highlight || (a.d >= highlight[0] && a.d <= highlight[1]) ? 0.95 : 0.22;
      if (position !== undefined && a.d < position) alpha *= 0.45;
      ctx.globalAlpha = alpha;
      fill(ctx, [[x(a.d), H], [x(a.d), y(a.ele)], [x(b.d) + 0.6, y(b.ele)], [x(b.d) + 0.6, H]], gradeColor(a.grade));
    }
    ctx.globalAlpha = 1;
    if (position === undefined) return;
    const clamped = Math.min(Math.max(0, position), total);
    const px = x(clamped), py = y(sampleAt(route, clamped).ele);
    stroke(ctx, [[px, py], [px, H]], 'rgba(255,255,255,.85)', 2);
    const bx = Math.min(Math.max(17, px), W - 17), by = Math.max(17, py - 18);
    ctx.beginPath(); ctx.arc(bx, by, 17, 0, 7); ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fill();
    ctx.font = '20px "Segoe UI Emoji", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🚴', bx, by + 1);
  }, style);
  const key = legend && h('.legend', null, [['flat', 0], ['2–3%', 2.5], ['4–5%', 4.5], ['6–7%', 7], ['10%+', 10]]
    .map(([label, g]) => h('span', null, h('i', { style: `background:${gradeColor(g)}` }), label)));
  const wrap = h('.chart-wrap', null, chart, key);
  wrap.redraw = () => chart.redraw();
  return wrap;
}
