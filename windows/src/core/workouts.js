// Port of WorkoutLibrary.swift and AdhocWorkouts.swift.
import { segment as seg, uuid } from './models.js';

const workout = (name, kind, ftp, segments, note) => ({ id: uuid(), name, kind, ftp, segments, note });

export const warm = (m = 10) => [seg({ label: 'Warm-up', seconds: m * 60, startPct: 0.45, endPct: 0.70, kind: 'warmup' })];
export const cool = (m = 5) => [seg({ label: 'Cool-down', seconds: m * 60, startPct: 0.60, endPct: 0.40, kind: 'cooldown' })];

export function intervals(count, workSec, workPct, restSec, restPct, kind, label) {
  const out = [];
  for (let i = 1; i <= count; i++) {
    out.push(seg({ label: `${label} ${i}/${count}`, seconds: workSec, startPct: workPct, kind, group: i, groupTotal: count }));
    if (i < count && restSec > 0) out.push(seg({ label: 'Recover', seconds: restSec, startPct: restPct, kind: 'recovery' }));
  }
  return out;
}

const sweetSpotTable = [[2, 10], [2, 12], [2, 15], [3, 12], [2, 20], [3, 15], [3, 18], [3, 20]];
const thresholdTable = [[2, 8], [2, 10], [3, 8], [2, 12], [3, 10], [2, 15], [3, 12], [3, 15]];
const tempoTable = [[1, 30], [1, 40], [2, 20], [1, 50], [2, 25], [1, 60], [2, 30], [1, 75]];
// count, workSec, workPct, restSec
const vo2Table = [[5, 180, 1.05, 180], [6, 180, 1.06, 180], [7, 180, 1.06, 240], [5, 240, 1.06, 240],
  [6, 240, 1.06, 240], [5, 300, 1.05, 300], [6, 300, 1.05, 300], [5, 360, 1.05, 300]];
const overUnderCounts = [2, 2, 3, 3, 3, 4, 4, 4];

export function makeWorkout(kind, level, ftp, minutes = 60) {
  const l = Math.max(1, Math.min(8, level));
  switch (kind) {
    case 'sweetSpot': {
      const [n, m] = sweetSpotTable[l - 1];
      return workout(`Sweet Spot ${n}×${m}`, kind, ftp,
        [...warm(10), ...intervals(n, m * 60, 0.90, 300, 0.55, 'sweetSpot', 'Sweet Spot'), ...cool(5)]);
    }
    case 'threshold': {
      const [n, m] = thresholdTable[l - 1];
      return workout(`Threshold ${n}×${m}`, kind, ftp,
        [...warm(12), ...intervals(n, m * 60, l <= 2 ? 0.98 : 1.0, 300, 0.55, 'threshold', 'Threshold'), ...cool(5)]);
    }
    case 'tempo': {
      const [n, m] = tempoTable[l - 1];
      return workout(`Tempo ${n}×${m}`, kind, ftp,
        [...warm(10), ...intervals(n, m * 60, 0.80, 300, 0.55, 'tempo', 'Tempo'), ...cool(5)]);
    }
    case 'vo2': {
      const [n, w, p, r] = vo2Table[l - 1];
      return workout(`VO2 Max ${n}×${Math.trunc(w / 60)}`, kind, ftp,
        [...warm(12), ...intervals(n, w, p, r, 0.50, 'vo2', 'VO2 Max'), ...cool(5)]);
    }
    case 'vo2OnOff': {
      const sets = l <= 3 ? 2 : 3;
      const segs = warm(12);
      for (let s = 1; s <= sets; s++) {
        for (let i = 0; i < 8; i++) {
          segs.push(seg({ label: `30s ON · Set ${s}/${sets}`, seconds: 30, startPct: 1.25, kind: 'vo2', group: s, groupTotal: sets }));
          segs.push(seg({ label: `30s OFF · Set ${s}/${sets}`, seconds: 30, startPct: 0.50, kind: 'recovery', group: s, groupTotal: sets }));
        }
        if (s < sets) segs.push(seg({ label: 'Set recovery', seconds: 300, startPct: 0.55, kind: 'recovery' }));
      }
      return workout(`VO2 On-Offs ${sets} sets`, kind, ftp, [...segs, ...cool(5)]);
    }
    case 'overUnder': {
      const n = overUnderCounts[l - 1];
      const segs = warm(12);
      for (let i = 1; i <= n; i++) {
        for (const p of [0.95, 1.00, 1.05, 1.00, 0.95]) {
          segs.push(seg({ label: `Over-Under ${i}/${n} · ${Math.round(p * 100)}%`, seconds: 120, startPct: p, kind: 'threshold', group: i, groupTotal: n }));
        }
        if (i < n) segs.push(seg({ label: 'Recover', seconds: 300, startPct: 0.55, kind: 'recovery' }));
      }
      return workout(`Over-Unders ${n}×10`, kind, ftp, [...segs, ...cool(5)]);
    }
    case 'ftpRamp': return rampTest(ftp);
    case 'ftp20': return twentyMinuteTest(ftp);
    case 'adhoc': return makeWorkout('endurance', level, ftp, minutes);
    default: { // endurance
      const m = Math.max(30, minutes);
      return workout(`Endurance ${m}`, 'endurance', ftp, [
        seg({ label: 'Warm-up', seconds: 300, startPct: 0.45, endPct: 0.65, kind: 'warmup' }),
        seg({ label: 'Endurance', seconds: (m - 10) * 60, startPct: 0.65, kind: 'endurance' }),
        seg({ label: 'Cool-down', seconds: 300, startPct: 0.60, endPct: 0.45, kind: 'cooldown' })]);
    }
  }
}

/** Ramp test: 1-minute steps, FTP = 75% of best 1-minute power. */
export function rampTest(est) {
  const start = Math.max(50, Math.round((est * 0.40) / 5) * 5);
  const step = Math.max(10, Math.round((est * 0.065) / 5) * 5);
  const segs = [seg({ label: 'Warm-up', seconds: 300, startPct: Math.round((est * 0.45) / 5) * 5, endPct: start, kind: 'warmup', absolute: true })];
  for (let i = 0; i < 30; i++) {
    const w = start + i * step;
    segs.push(seg({ label: `Step ${i + 1} · ${Math.trunc(w)} W`, seconds: 60, startPct: w, kind: 'test', absolute: true, group: i + 1, groupTotal: 30 }));
  }
  return workout('FTP Ramp Test', 'ftpRamp', est, segs);
}

/** 20-minute test: FTP = 95% of the 20-minute average. */
export function twentyMinuteTest(est) {
  const segs = [seg({ label: 'Warm-up', seconds: 600, startPct: 0.50, endPct: 0.75, kind: 'warmup' })];
  for (let i = 1; i <= 3; i++) {
    segs.push(seg({ label: `Fast pedal ${i}/3`, seconds: 60, startPct: 0.95, kind: 'vo2' }));
    segs.push(seg({ label: 'Easy', seconds: 60, startPct: 0.50, kind: 'recovery' }));
  }
  segs.push(seg({ label: 'Easy spin', seconds: 180, startPct: 0.50, kind: 'recovery' }));
  segs.push(seg({ label: '5-min opener', seconds: 300, startPct: 1.15, kind: 'vo2' }));
  segs.push(seg({ label: 'Recover', seconds: 600, startPct: 0.50, kind: 'recovery' }));
  segs.push(seg({ label: '20-MIN ALL-OUT', seconds: 1200, startPct: 0, kind: 'test', erg: false }));
  segs.push(seg({ label: 'Cool-down', seconds: 600, startPct: 0.55, endPct: 0.40, kind: 'cooldown' }));
  return workout('FTP 20-Minute Test', 'ftp20', est, segs);
}

// ----- Ad-hoc workouts

export const CATEGORIES = ['Easy & Recovery', 'Endurance & Tempo', 'Drills', 'Hard Efforts'];
const [EASY, ENDURANCE, DRILLS, HARD] = CATEGORIES;

const adhoc = (name, note, ftp, segments) => workout(name, 'adhoc', ftp, segments, note);
const minutes = (v) => v.map((m) => [`${m} min`, m]);
const wrap = (kind, level, ftp, note) => {
  const w = makeWorkout(kind, level, ftp);
  return adhoc(w.name, note, ftp, w.segments);
};
const entry = (id, name, category, icon, blurb, optionTitle, options, def, build) =>
  ({ id, name, category, icon, blurb, optionTitle, options, defaultValue: def, build });
const s = (label, seconds, startPct, kind, extra = {}) => seg({ label, seconds, startPct, kind, ...extra });

export const ADHOC = [
  entry('freeride', 'Just Ride', EASY, '🚲', 'Free ride with no targets. The trainer simulates a flat road and you choose the effort.',
    'Duration', minutes([15, 20, 30, 45, 60, 90, 120]), 30, (ftp, m) =>
      adhoc(`Just Ride ${m}`, 'Free ride: no ERG targets. Ride at whatever effort you like.', ftp, [s('Free ride', m * 60, 0, 'endurance', { erg: false })])),
  entry('easyspin', 'Easy Spin', EASY, '🍃', 'Gentle ERG spin at about half your FTP. Flushes the legs the day after hard work.',
    'Duration', minutes([20, 30, 45, 60]), 30, (ftp, m) =>
      adhoc(`Easy Spin ${m}`, 'Very easy and steady. Keep the cadence light and the shoulders loose.', ftp, [
        s('Warm-up', 180, 0.40, 'warmup', { endPct: 0.50 }),
        s('Easy spin', (m - 6) * 60, 0.50, 'recovery'),
        s('Cool-down', 180, 0.50, 'cooldown', { endPct: 0.40 })])),
  entry('endurance', 'Endurance Ride', ENDURANCE, '🚴', 'Steady aerobic riding at about 65% of FTP. Builds the base under everything else.',
    'Duration', minutes([30, 45, 60, 90, 120]), 60, (ftp, m) =>
      adhoc(`Endurance ${m}`, 'Conversational pace. You should be able to chat the whole way.', ftp, [
        s('Warm-up', 300, 0.45, 'warmup', { endPct: 0.65 }),
        s('Endurance', (m - 10) * 60, 0.65, 'endurance'),
        s('Cool-down', 300, 0.60, 'cooldown', { endPct: 0.45 })])),
  entry('surges', 'Endurance + Surges', ENDURANCE, '📈', 'Endurance riding with a 30-second surge every 5 minutes to keep it interesting.',
    'Duration', minutes([45, 60, 90]), 60, (ftp, m) => {
      const segs = [s('Warm-up', 300, 0.45, 'warmup', { endPct: 0.65 })];
      let remaining = (m - 10) * 60;
      while (remaining >= 270) {
        segs.push(s('Endurance', 240, 0.65, 'endurance'), s('Surge', 30, 0.88, 'tempo'));
        remaining -= 270;
      }
      if (remaining > 0) segs.push(s('Endurance', remaining, 0.65, 'endurance'));
      segs.push(s('Cool-down', 300, 0.60, 'cooldown', { endPct: 0.45 }));
      return adhoc(`Endurance + Surges ${m}`, 'Steady endurance with short tempo surges. Settle back down after each one.', ftp, segs);
    }),
  entry('tempo', 'Tempo Ride', ENDURANCE, '⏱', 'One continuous block at 80% of FTP. Builds aerobic strength and muscular endurance.',
    'Tempo block', minutes([20, 30, 40, 60]), 30, (ftp, m) =>
      adhoc(`Tempo ${m}`, 'Steady, controlled and a little uncomfortable. Hold the target.', ftp, [
        s('Warm-up', 600, 0.45, 'warmup', { endPct: 0.70 }),
        s('Tempo', m * 60, 0.80, 'tempo'),
        s('Cool-down', 300, 0.60, 'cooldown', { endPct: 0.40 })])),
  entry('spinups', 'Spin-Ups', DRILLS, '🌀', 'Six one-minute bursts of high cadence (110+ rpm) with easy spinning between. Smooths your pedal stroke.',
    'Style', [['Standard', 6]], 6, (ftp, reps) => {
      const segs = warm(8);
      for (let i = 1; i <= reps; i++) {
        segs.push(s('Spin up fast, 110 plus rpm', 60, 0.60, 'drill', { group: i, groupTotal: reps }));
        if (i < reps) segs.push(s('Easy spin', 120, 0.50, 'recovery'));
      }
      return adhoc(`Spin-Ups ${reps}×1`, 'Ramp the cadence up over the first 20 seconds and hold it smooth with no bouncing.', ftp, [...segs, ...cool(5)]);
    }),
  entry('ladder', 'Cadence Ladder', DRILLS, '📊', 'Spin up then spin down: climb from 90 to 120 rpm in 10 rpm steps, then step back down to 70.',
    'Rounds', [['1 round', 1], ['2 rounds', 2]], 1, (ftp, rounds) => {
      const segs = warm(8);
      for (let r = 1; r <= rounds; r++) {
        for (const c of [90, 100, 110, 120, 110, 100, 90, 80, 70]) segs.push(s(`Cadence ${c} rpm`, 60, 0.60, 'drill'));
        if (r < rounds) segs.push(s('Easy spin', 180, 0.50, 'recovery'));
      }
      return adhoc(`Cadence Ladder ×${rounds}`, 'Match each cadence for the full minute. Stay smooth, and stay light at the top.', ftp, [...segs, ...cool(5)]);
    }),
  entry('onelegged', 'One-Leg Drills', DRILLS, '🦵', 'Alternate 30 seconds on each leg at low power. Fixes dead spots in your pedal stroke.',
    'Sets', [['3 sets', 3], ['4 sets', 4], ['5 sets', 5]], 4, (ftp, sets) => {
      const segs = warm(10);
      for (let i = 1; i <= sets; i++) {
        for (let k = 0; k < 2; k++) {
          segs.push(s('Right leg only', 30, 0.45, 'drill', { group: i, groupTotal: sets }));
          segs.push(s('Left leg only', 30, 0.45, 'drill', { group: i, groupTotal: sets }));
        }
        segs.push(s('Both legs, easy spin', 90, 0.50, 'recovery'));
      }
      return adhoc(`One-Leg Drills ${sets} sets`, 'Unclip the idle foot and rest it on a stool or the frame. Think about pulling through the top and bottom of the stroke.', ftp, [...segs, ...cool(5)]);
    }),
  entry('lowcadence', 'Low-Cadence Strength', DRILLS, '⚙️', 'Five 3-minute efforts at 60-70 rpm at 75% of FTP. Builds pedalling strength without a lot of fatigue.',
    'Style', [['Standard', 5]], 5, (ftp, reps) => {
      const segs = warm(10);
      for (let i = 1; i <= reps; i++) {
        segs.push(s('Low cadence, 60 to 70 rpm', 180, 0.75, 'drill', { group: i, groupTotal: reps }));
        if (i < reps) segs.push(s('Easy spin', 120, 0.50, 'recovery'));
      }
      return adhoc(`Low-Cadence Strength ${reps}×3`, 'Push the big gear smoothly. Keep your upper body quiet and your knees tracking straight.', ftp, [...segs, ...cool(5)]);
    }),
  entry('pyramid', 'Threshold Pyramid', HARD, '🔺', 'Efforts at FTP that climb in length and come back down, with 2 minutes of recovery between.',
    'Peak', [['1-2-3-2-1', 3], ['1-2-3-4-3-2-1', 4]], 3, (ftp, peak) => {
      const up = Array.from({ length: peak }, (_, i) => i + 1);
      const steps = [...up, ...up.slice(0, -1).reverse()];
      const segs = warm(12);
      steps.forEach((m, i) => {
        segs.push(s(`Pyramid ${m} min`, m * 60, 1.0, 'threshold', { group: i + 1, groupTotal: steps.length }));
        if (i < steps.length - 1) segs.push(s('Recover', 120, 0.50, 'recovery'));
      });
      return adhoc('Threshold Pyramid', 'Hold FTP through every step. Use the recoveries to breathe down and reset.', ftp, [...segs, ...cool(5)]);
    }),
  entry('sweetspot', 'Sweet Spot', HARD, '🔥', 'Long intervals at 90% of FTP. The most time-efficient way to build sustainable power.',
    'Size', [['Easier', 2], ['Standard', 4], ['Harder', 7]], 4, (ftp, l) => wrap('sweetSpot', l, ftp, 'Just below threshold: hard but controlled. Stay seated and smooth.')),
  entry('threshold', 'Threshold', HARD, '⚡', 'Intervals right at FTP. Directly raises the power you can sustain.',
    'Size', [['Easier', 2], ['Standard', 4], ['Harder', 6]], 4, (ftp, l) => wrap('threshold', l, ftp, 'On the edge of sustainable. Settle in early and hold steady.')),
  entry('overunders', 'Over-Unders', HARD, '↕️', 'Two-minute steps either side of FTP (95-105%) that train you to clear lactate while riding hard.',
    'Size', [['Easier', 1], ['Standard', 3], ['Harder', 6]], 3, (ftp, l) => wrap('overUnder', l, ftp, "Stay composed through the changes of pace. Don't chase the numbers.")),
  entry('vo2', 'VO2 Max Intervals', HARD, '❤️', 'Three to six-minute efforts just above FTP that grow your aerobic ceiling.',
    'Size', [['Easier', 1], ['Standard', 3], ['Harder', 5]], 3, (ftp, l) => wrap('vo2', l, ftp, 'Hard and breathless. Start controlled so you can finish the last one.')),
  entry('vo2onoff', '30/30 On-Offs', HARD, '⏲', 'Thirty seconds hard, thirty seconds easy, in sets. Big aerobic gains for little time.',
    'Size', [['Easier', 1], ['Harder', 4]], 1, (ftp, l) => wrap('vo2OnOff', l, ftp, "Go hard on the 'on' half and truly rest on the 'off' half.")),
];
