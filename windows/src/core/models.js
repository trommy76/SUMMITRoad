// Port of Models.swift. Records are plain objects in the same JSON shape the Mac app writes.

export const SEGMENT_KINDS = {
  warmup: { title: 'Warm-up', color: '#6b8cb8' },
  cooldown: { title: 'Cool-down', color: '#6b8cb8' },
  recovery: { title: 'Recovery', color: '#6b8cb8' },
  endurance: { title: 'Endurance', color: '#338cf2', hr: [0.60, 0.80], cad: [80, 100] },
  tempo: { title: 'Tempo', color: '#40b88c', work: true, hr: [0.72, 0.85], cad: [80, 100] },
  sweetSpot: { title: 'Sweet Spot', color: '#d9bf33', work: true, hr: [0.78, 0.90], cad: [80, 100] },
  threshold: { title: 'Threshold', color: '#f28c26', work: true, hr: [0.84, 0.95], cad: [85, 100] },
  vo2: { title: 'VO2 Max', color: '#e64040', work: true, hr: [0.88, 1.0], cad: [90, 110] },
  anaerobic: { title: 'Anaerobic', color: '#a64dd9', work: true },
  test: { title: 'FTP Test', color: '#e65999', work: true },
  drill: { title: 'Drill', color: '#4db3cc' },
};
export const isWork = (kind) => !!SEGMENT_KINDS[kind]?.work;

export const WORKOUT_KINDS = {
  endurance: ['Endurance', 'Low-stress aerobic work. Improves fat use, oxygen delivery and fatigue resistance.'],
  tempo: ['Tempo', 'Steady moderate effort that builds aerobic strength and muscular endurance.'],
  sweetSpot: ['Sweet Spot', 'Efficient muscular-endurance work just below threshold. The backbone of Base.'],
  threshold: ['Threshold', 'Riding at FTP. Directly raises the power you can sustain.'],
  overUnder: ['Over-Unders', 'Steps around FTP (95-105%) that train you to clear lactate while riding hard.'],
  vo2: ['VO2 Max', 'Longer intervals just above FTP that grow aerobic capacity.'],
  vo2OnOff: ['VO2 Max On-Offs', 'Short, very hard repeats. Big aerobic gains for little time.'],
  ftpRamp: ['Ramp Test', 'Step-by-step ramp until failure. FTP = 75% of best 1-minute power.'],
  ftp20: ['20-Minute Test', 'Warm-up, a hard opener, then a 20-minute all-out effort. FTP = 95% of average.'],
  adhoc: ['Workout', 'An ad-hoc workout scaled to your current FTP.'],
};
export const kindTitle = (k) => WORKOUT_KINDS[k][0];
export const kindBlurb = (k) => WORKOUT_KINDS[k][1];
export const isTest = (k) => k === 'ftpRamp' || k === 'ftp20';
export const PHASE_TITLES = { base: 'Base', build: 'Build', specialty: 'Specialty' };

export const uuid = () => crypto.randomUUID().toUpperCase();

/** ISO-8601 without milliseconds: the Swift apps cannot decode fractional seconds. */
export const isoDate = (d = new Date()) => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function segment({ label, seconds, startPct, endPct, kind, absolute = false, erg = true, group, groupTotal }) {
  return { label, seconds, startPct, endPct: endPct ?? startPct, kind, absolute, erg, group, groupTotal };
}
export const startWatts = (s, ftp) => (s.absolute ? s.startPct : s.startPct * ftp);
export const endWatts = (s, ftp) => (s.absolute ? s.endPct : s.endPct * ftp);
export function targetWatts(s, ftp, t) {
  const f = s.seconds > 0 ? Math.min(1, t / s.seconds) : 0;
  const a = startWatts(s, ftp);
  return a + (endWatts(s, ftp) - a) * f;
}

export const totalSeconds = (w) => w.segments.reduce((a, s) => a + s.seconds, 0);
export const workSeconds = (w) => w.segments.filter((s) => isWork(s.kind)).reduce((a, s) => a + s.seconds, 0);
export function estimatedTSS(w) {
  if (isTest(w.kind)) return 0;
  let total = 0;
  for (const s of w.segments) {
    const mid = (s.startPct + s.endPct) / 2;
    total += mid * mid * s.seconds;
  }
  return (total / 3600) * 100;
}

export const sum = (a) => a.reduce((x, y) => x + y, 0);
export const mean = (a) => (a.length ? sum(a) / a.length : 0);
/** Integer average, truncated like Swift's integer division; undefined when empty. */
export const intMean = (a) => (a.length ? Math.trunc(sum(a) / a.length) : undefined);

export function normalizedPower(p) {
  if (!p.length) return 0;
  if (p.length < 30) return mean(p);
  let s = sum(p.slice(0, 30));
  const rolling = [s / 30];
  for (let i = 30; i < p.length; i++) {
    s += p[i] - p[i - 30];
    rolling.push(s / 30);
  }
  return Math.pow(rolling.reduce((a, r) => a + r ** 4, 0) / rolling.length, 0.25);
}
export function tss(np, ftp, seconds) {
  if (!(ftp > 0)) return 0;
  return ((seconds * np * (np / ftp)) / (ftp * 3600)) * 100;
}
export function bestAverage(p, window) {
  if (!(window > 0) || p.length < window) return 0;
  let s = sum(p.slice(0, window));
  let best = s;
  for (let i = window; i < p.length; i++) {
    s += p[i] - p[i - window];
    best = Math.max(best, s);
  }
  return best / window;
}

const pad = (n) => String(n).padStart(2, '0');
export function formatTime(seconds) {
  const s = Math.max(0, Math.trunc(seconds));
  const h = Math.trunc(s / 3600), m = Math.trunc((s % 3600) / 60), sec = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
export const hms = (s) => `${Math.trunc(s / 3600)}:${pad(Math.trunc((s % 3600) / 60))}:${pad(s % 60)}`;
export const hoursText = (s) => `${Math.trunc(s / 3600)}:${pad(Math.trunc((s % 3600) / 60))}`;
