// Port of Scoring.swift.
import { SEGMENT_KINDS, isWork, isTest, totalSeconds, workSeconds, mean, intMean, sum } from './models.js';

function smoothed(samples) {
  return samples.map((_, i) => mean(samples.slice(Math.max(0, i - 4), i + 1).map((s) => s.power)));
}
function segmentOffsets(samples) {
  let last = -1, off = 0;
  return samples.map((s) => {
    if (s.seg !== last) { last = s.seg; off = 0; }
    return off++;
  });
}

export function score(workout, samples, maxHR) {
  if (isTest(workout.kind) || workout.segments.every((s) => !s.erg) || !samples.length) return undefined;
  const sm = smoothed(samples);
  const offs = segmentOffsets(samples);

  const timeFrac = Math.min(1, samples.length / Math.max(1, totalSeconds(workout)));
  const planned = workSeconds(workout);
  const done = samples.filter((s) => isWork(s.kind)).length;
  const workFrac = planned === 0 ? timeFrac : Math.min(1, done / Math.max(1, planned));
  const completion = (0.4 * timeFrac + 0.6 * workFrac) * 100;

  let pts = 0, n = 0, inTarget = 0;
  samples.forEach((s, i) => {
    if (!(s.target > 0) || offs[i] < 10) return;
    const dev = Math.abs(sm[i] - s.target) / s.target;
    const weight = isWork(s.kind) ? 2 : 1;
    pts += Math.max(0, 1 - Math.max(0, dev - 0.05) / 0.15) * weight;
    n += weight;
    if (dev <= 0.05) inTarget += weight;
  });
  const power = n > 0 ? (pts / n) * 100 : 0;
  const timeInTarget = n > 0 ? (inTarget / n) * 100 : 0;

  let cadN = 0, cadOK = 0, cadAvail = 0;
  samples.forEach((s, i) => {
    const range = SEGMENT_KINDS[s.kind].cad;
    if (!range || offs[i] < 10) return;
    cadN++;
    if (s.cad != null) {
      cadAvail++;
      if (s.cad >= range[0] - 5 && s.cad <= range[1] + 5) cadOK++;
    }
  });
  const cadence = cadN > 0 && cadAvail / cadN > 0.5 ? (cadOK / cadAvail) * 100 : undefined;

  let hrN = 0, hrPts = 0;
  samples.forEach((s, i) => {
    const range = SEGMENT_KINDS[s.kind].hr;
    if (!range || s.hr == null || offs[i] < 90) return;
    const f = s.hr / Math.max(100, maxHR);
    hrN++;
    if (f >= range[0] && f <= range[1]) hrPts++;
    else hrPts += Math.max(0, 1 - (f < range[0] ? range[0] - f : f - range[1]) / 0.10);
  });
  const heartRate = hrN >= 60 ? (hrPts / hrN) * 100 : undefined;

  const parts = [[completion, 0.35], [power, 0.35]];
  if (cadence !== undefined) parts.push([cadence, 0.15]);
  if (heartRate !== undefined) parts.push([heartRate, 0.15]);
  const total = parts.reduce((a, [v, w]) => a + v * w, 0) / parts.reduce((a, [, w]) => a + w, 0);
  return { total, completion, power, cadence, heartRate, timeInTarget };
}

export const tier = (s) => (s >= 90 ? 'Excellent' : s >= 80 ? 'Strong' : s >= 70 ? 'Solid' : s >= 55 ? 'Partial' : 'Tough day');

/** Percent decline in power:HR efficiency between halves of the ride, warm-up, cool-down and recoveries left out. */
export function decoupling(samples) {
  const s = samples.filter((x) => x.hr != null && !['warmup', 'cooldown', 'recovery'].includes(x.kind));
  if (s.length < 20 * 60) return undefined;
  const half = Math.trunc(s.length / 2);
  const ef = (a) => {
    const h = mean(a.map((x) => x.hr));
    return h > 0 ? mean(a.map((x) => x.power)) / h : 0;
  };
  const e1 = ef(s.slice(0, half)), e2 = ef(s.slice(half));
  return e1 > 0 ? ((e1 - e2) / e1) * 100 : undefined;
}

export function feedback(r, workout, maxHR, previousFTP) {
  const out = [];
  const int = Math.trunc;
  if (r.ftpResult != null) {
    const ftp = r.ftpResult;
    if (previousFTP > 0) {
      const diff = ftp - previousFTP;
      if (diff > 2) out.push(`New FTP: ${int(ftp)} W, up ${int(diff)} W (${((diff / previousFTP) * 100).toFixed(1)}%) from ${int(previousFTP)} W. Real progress. Your zones and every workout in the plan will now scale to it.`);
      else if (diff < -2) out.push(`New FTP: ${int(ftp)} W, down ${int(-diff)} W from ${int(previousFTP)} W. That's okay. Fatigue, missed sessions, sleep and stress all show up in tests. Training at the right number matters more than the number itself.`);
      else out.push(`New FTP: ${int(ftp)} W, essentially unchanged from ${int(previousFTP)} W. Consistency is working; the next block should move it.`);
    } else out.push(`Your FTP is ${int(ftp)} W. All workouts and power zones are now based on this number.`);
    out.push('Retest every 4-6 weeks so your zones keep matching your fitness.');
    return out;
  }
  if (isTest(workout.kind)) {
    out.push('The test ended before I could calculate a reliable FTP. Make sure you can ride the full ramp or the full 20 minutes, then try again when rested.');
    return out;
  }
  const sc = r.score;
  if (!sc) return out;
  out.push(`${tier(sc.total)} session. Score ${Math.round(sc.total)} / 100.`);
  if (sc.completion < 90) out.push(`You completed about ${int(sc.completion)}% of the planned work. If you stopped because it was too hard, that's useful data. Two or three of these in a row means the plan or FTP needs easing.`);

  const work = r.samples.filter((s) => isWork(s.kind) && s.target != null);
  if (work.length > 60) {
    const act = mean(work.map((s) => s.power)), tgt = mean(work.map((s) => s.target));
    if (tgt > 0) {
      const ratio = act / tgt;
      if (ratio < 0.95) out.push(`Average work power was ${int(act)} W against a ${int(tgt)} W target (${int(ratio * 100)}%). You rode under target. Check fuelling beforehand and whether you started the session tired.`);
      else if (ratio > 1.05) out.push(`Average work power was ${int(act)} W against a ${int(tgt)} W target. Riding over target burns matches you'll want later in the interval. Stay on target.`);
    }
  }
  const segs = [...new Set(work.map((s) => s.seg))].sort((a, b) => a - b);
  if (segs.length >= 3) {
    const fa = mean(work.filter((s) => s.seg === segs[0]).map((s) => s.power));
    const lb = mean(work.filter((s) => s.seg === segs[segs.length - 1]).map((s) => s.power));
    if (fa > 0 && lb < fa * 0.93) out.push(`Power faded from ${int(fa)} W in your first interval to ${int(lb)} W in your last. Fade usually points to fatigue, fuelling or starting a touch too hard.`);
  }
  if (sc.cadence != null) {
    if (sc.cadence >= 85) out.push(`Cadence was inside the target band ${int(sc.cadence)}% of the time. Smooth pedalling.`);
    else {
      const avg = intMean(work.filter((s) => s.cad != null).map((s) => s.cad)) ?? 0;
      out.push(`Cadence was in range only ${int(sc.cadence)}% of the time (work average ${avg} rpm). Aim for roughly 85-100 rpm on most intervals; lower cadence loads the muscles harder and tires them sooner.`);
    }
  }
  if (sc.heartRate != null) {
    if (sc.heartRate >= 80) out.push('Heart rate stayed in the expected zone for this workout. Your body responded as it should.');
    else {
      const ws = r.samples.filter((s) => SEGMENT_KINDS[s.kind].hr && s.hr != null);
      const range = SEGMENT_KINDS[ws[0]?.kind ?? 'endurance'].hr;
      if (range && ws.length) {
        const avgHR = sum(ws.map((s) => s.hr)) / ws.length;
        const f = avgHR / Math.max(100, maxHR);
        if (f > range[1]) out.push(`Heart rate ran higher than expected (avg ${int(avgHR)} bpm). Common causes: heat or poor fan cooling, dehydration, fatigue, caffeine, or an FTP set too high.`);
        else if (f < range[0]) out.push(`Heart rate ran lower than expected (avg ${int(avgHR)} bpm). That can mean you're fresh and strong, or that your max HR setting is too high. Check it in Settings.`);
      }
    }
    const drift = decoupling(r.samples);
    if (drift !== undefined && r.durationSeconds >= 40 * 60) {
      if (drift > 5) out.push(`Cardiac drift was ${drift.toFixed(1)}% (power-to-HR efficiency fell in the second half). Over 5% suggests fatigue, dehydration or limited aerobic base. Fuel and drink earlier next time.`);
      else out.push(`Cardiac drift was only ${Math.max(0, drift).toFixed(1)}%, a sign of good aerobic durability.`);
    }
  }
  return out;
}
