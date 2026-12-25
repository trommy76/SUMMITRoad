// Port of Plan.swift and the plan part of Postpone.swift. Weekdays are numbered 1=Sun ... 7=Sat, as on the Mac.
import { isTest, isoDate, uuid, totalSeconds } from './models.js';
import { makeWorkout } from './workouts.js';

export const GOALS = { raiseFTP: 'Raise my FTP', timeTrial: 'Time trial / sustained power', roadRace: 'Road race / criterium', century: 'Century / long event', general: 'General fitness' };
export const EXPERIENCE = { new: 'New to structured training', intermediate: '1-3 years of structured training', experienced: '3+ years of structured training' };
export const PROGRESSION = { conservative: 'Conservative (balancing a busy life / low sleep)', standard: 'Standard', aggressive: 'Aggressive (well rested, recovering well)' };
const START_LEVEL = { new: 1, intermediate: 2, experienced: 3 };
const LEVEL_PER_WEEK = { conservative: 0.5, standard: 0.75, aggressive: 1.0 };

export const defaultQuestionnaire = () => ({
  goal: 'raiseFTP', experience: 'intermediate', weeklyHours: 5, availableDays: [2, 4, 6, 7],
  weeks: 12, longestRideMinutes: 120, progression: 'standard', startDate: isoDate(),
});

export const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const dayDiff = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / 86400000);

export const isMissed = (w, now = new Date()) => !w.completedDate && new Date(w.date) < startOfDay(now);
export const nextWorkout = (plan, now = new Date()) =>
  plan.workouts.find((w) => !w.completedDate && !isMissed(w, now)) ?? plan.workouts.find((w) => !w.completedDate);
export const currentWeek = (plan, now = new Date()) =>
  Math.max(1, Math.min(plan.questionnaire.weeks, Math.trunc(dayDiff(plan.questionnaire.startDate, now) / 7) + 1));
export const completedCount = (plan) => plan.workouts.filter((w) => w.completedDate).length;

export function plannedToWorkout(plan, p, ftp) {
  if (isTest(p.kind)) return makeWorkout(p.kind, 1, ftp);
  return makeWorkout(p.kind, p.level + plan.levelAdjust, ftp, p.minutes);
}

function keyKinds(phase, goal, week, recovery) {
  const alt = week % 2 === 0;
  if (recovery) return ['sweetSpot', 'tempo', 'tempo'];
  if (phase === 'base') return ['sweetSpot', alt ? 'tempo' : 'sweetSpot', 'tempo'];
  if (phase === 'build') {
    if (goal === 'raiseFTP' || goal === 'timeTrial') return [alt ? 'overUnder' : 'threshold', 'vo2', 'sweetSpot'];
    if (goal === 'roadRace') return ['threshold', alt ? 'vo2OnOff' : 'vo2', 'overUnder'];
    return ['sweetSpot', alt ? 'threshold' : 'overUnder', 'tempo'];
  }
  if (goal === 'raiseFTP' || goal === 'timeTrial') return ['threshold', 'overUnder', 'vo2'];
  if (goal === 'roadRace') return ['vo2OnOff', 'threshold', 'overUnder'];
  return ['sweetSpot', 'threshold', 'tempo'];
}

const sessionsPerWeek = (h) => (h <= 4 ? 3 : h <= 6 ? 4 : h <= 9 ? 5 : 6);
const weekday = (d) => d.getDay() + 1;

export function generatePlan(q, ftp) {
  const weeks = q.weeks;
  const baseWeeks = Math.round(weeks * 0.4);
  const specWeeks = weeks >= 10 ? 2 : 1;
  const start = startOfDay(q.startDate);
  const out = [];
  let trainingIdx = 0;
  let lastLevel = START_LEVEL[q.experience];

  for (let w = 1; w <= weeks; w++) {
    const recovery = w % 4 === 0 || w === weeks;
    const phase = w <= baseWeeks ? 'base' : w <= weeks - specWeeks ? 'build' : 'specialty';
    let level;
    if (recovery) {
      level = Math.max(1, lastLevel - 2);
    } else {
      trainingIdx++;
      level = Math.min(8, START_LEVEL[q.experience] + Math.trunc((trainingIdx - 1) * LEVEL_PER_WEEK[q.progression]));
      lastLevel = level;
    }

    const days = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(start, 7 * (w - 1) + d);
      if (q.availableDays.includes(weekday(date))) days.push(date);
    }
    if (!days.length) continue;

    let n = Math.min(sessionsPerWeek(q.weeklyHours), days.length);
    if (recovery) n = Math.max(1, n - 1);
    n = Math.max(1, Math.min(n, days.length));

    // Spread chosen days evenly through the available ones
    let picked = [];
    if (n === days.length) picked = days;
    else if (n === 1) picked = [days[days.length - 1]];
    else for (let i = 0; i < n; i++) picked.push(days[Math.round((i * (days.length - 1)) / (n - 1))]);

    const kinds = Array(n).fill('endurance');
    const long = Array(n).fill(false);
    let longIdx = n - 1;
    for (let i = picked.length - 1; i >= 0; i--) {
      if (weekday(picked[i]) === 7 || weekday(picked[i]) === 1) { longIdx = i; break; }
    }
    if (n >= 2) long[longIdx] = true;

    let keyCount = n >= 5 ? 3 : 2;
    if (recovery) keyCount = 1;
    keyCount = Math.min(keyCount, n >= 2 ? n - 1 : 1);
    const keys = keyKinds(phase, q.goal, w, recovery);
    let k = 0;
    for (let i = 0; i < n; i++) {
      if (i === longIdx && n !== 1) continue;
      if (k >= keyCount) break;
      if (i > 0 && kinds[i - 1] !== 'endurance') continue;
      kinds[i] = keys[k++];
    }
    for (let i = 0; i < n && k < keyCount; i++) {
      if ((i !== longIdx || n === 1) && kinds[i] === 'endurance') kinds[i] = keys[k++];
    }

    // Retests: start of each new block and the final week
    let testSlot;
    if (w > 1 && w % 4 === 1 && w <= weeks - 2) testSlot = 0;
    if (w === weeks && n >= 2) testSlot = Math.min(1, n - 1) === longIdx ? 0 : Math.min(1, n - 1);
    if (testSlot !== undefined) { kinds[testSlot] = 'ftpRamp'; long[testSlot] = false; }

    let keySeen = 0, keyMinutes = 0;
    const levels = Array(n).fill(level);
    for (let i = 0; i < n; i++) {
      if (kinds[i] === 'endurance' || isTest(kinds[i])) continue;
      levels[i] = keySeen >= 2 ? Math.max(1, level - 1) : level;
      keySeen++;
      keyMinutes += Math.trunc(totalSeconds(makeWorkout(kinds[i], levels[i], ftp)) / 60);
    }
    keyMinutes += kinds.filter(isTest).length * 60;

    // Endurance minutes to fill the weekly hours target
    let target = q.weeklyHours * 60;
    if (recovery) target *= 0.6;
    const slots = [...Array(n).keys()].filter((i) => kinds[i] === 'endurance');
    const minutesFor = Array(n).fill(60);
    const round5 = (m) => Math.round(m / 5) * 5;
    if (slots.length) {
      const remaining = Math.max(60 * slots.length, target - keyMinutes);
      if (slots.includes(longIdx) && n >= 2) {
        const others = slots.length - 1;
        let longMin = others === 0 ? remaining : remaining * 0.45;
        longMin = Math.min(q.longestRideMinutes, Math.max(60, longMin));
        minutesFor[longIdx] = round5(longMin);
        if (others > 0) {
          const each = Math.min(90, Math.max(45, (remaining - longMin) / others));
          for (const i of slots) if (i !== longIdx) minutesFor[i] = round5(each);
        }
      } else {
        const each = Math.min(q.longestRideMinutes, Math.max(45, remaining / slots.length));
        for (const i of slots) minutesFor[i] = round5(each);
      }
    }

    for (let i = 0; i < n; i++) {
      out.push({ id: uuid(), week: w, date: isoDate(picked[i]), kind: kinds[i], level: levels[i], minutes: minutesFor[i],
        phase, recoveryWeek: recovery, isLong: long[i] });
    }
  }
  return { questionnaire: { ...q, startDate: isoDate(q.startDate) }, startFTP: ftp, workouts: out, levelAdjust: 0, createdAt: isoDate() };
}

export function assessPlan(plan, rides, now = new Date()) {
  const ids = new Set(plan.workouts.map((w) => w.id));
  const recent = rides.filter((r) => r.plannedID && ids.has(r.plannedID) && r.score)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 3).map((r) => r.score.total);
  const twoWeeksAgo = now.getTime() - 14 * 86400000;
  const missed = plan.workouts.filter((w) => isMissed(w, now) && Date.parse(w.date) > twoWeeksAgo).length;
  const a = { headline: '', detail: '', levelDelta: 0, retest: false };
  if (recent.length < 2) {
    a.headline = 'Plan status: just getting started';
    a.detail = "Complete a couple more workouts and I'll tell you whether the plan needs adjusting.";
  } else {
    const avg = recent.reduce((x, y) => x + y, 0) / recent.length;
    const lead = `Your last ${recent.length} rides averaged ${Math.trunc(avg)}.`;
    if (avg >= 92 && plan.levelAdjust >= 2) {
      a.headline = "Plan status: you're outgrowing it";
      a.detail = `${lead} You're nailing everything at the highest adjustment. Consider an early FTP test; your FTP is probably higher than the number we're using.`;
      a.retest = true;
    } else if (avg >= 88) {
      a.headline = 'Plan status: excellent. Increasing difficulty';
      a.detail = `${lead} I've raised upcoming workouts one step so you keep progressing.`;
      a.levelDelta = plan.levelAdjust < 2 ? 1 : 0;
    } else if (avg >= 72) {
      a.headline = 'Plan status: on track';
      a.detail = `${lead} The plan is well matched to you. Keep stacking consistent weeks.`;
    } else if (recent[0] < 60 && recent[1] < 60) {
      a.headline = 'Plan status: needs a reset';
      a.detail = "Two hard sessions in a row scored below 60. Your FTP may be set too high, or you may be carrying fatigue. I've eased upcoming workouts. Rest well, then take an FTP test.";
      a.levelDelta = plan.levelAdjust > -2 ? -1 : 0;
      a.retest = true;
    } else {
      a.headline = 'Plan status: slightly too hard';
      a.detail = `${lead} I've eased upcoming workouts one step. Check sleep, fuelling and stress; they matter as much as the workouts.`;
      a.levelDelta = plan.levelAdjust > -2 ? -1 : 0;
    }
  }
  if (missed >= 3) a.detail += ` You've missed ${missed} sessions in the last two weeks. Consider rebuilding the plan with fewer training days so it fits your life.`;
  return a;
}

/** Returns a new plan with the workout (and optionally every unfinished later one) moved `days` later. */
export function postpone(plan, id, days, laterToo) {
  const i = plan.workouts.findIndex((w) => w.id === id);
  if (days <= 0 || i < 0) return plan;
  const from = Date.parse(plan.workouts[i].date);
  const workouts = plan.workouts.map((w, j) =>
    !w.completedDate && (j === i || (laterToo && Date.parse(w.date) >= from)) ? { ...w, date: isoDate(addDays(w.date, days)) } : w);
  workouts.sort((a, b) => Date.parse(a.date) - Date.parse(b.date)); // stable, so same-day order is kept
  return { ...plan, workouts };
}
export function laterWorkoutCount(plan, id) {
  const w = plan.workouts.find((x) => x.id === id);
  if (!w) return 0;
  return plan.workouts.filter((x) => x.id !== id && !x.completedDate && Date.parse(x.date) >= Date.parse(w.date)).length;
}
