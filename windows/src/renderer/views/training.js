// Today, Training Plan and FTP Test.
import { app } from '../context.js';
import { h, button, primary, card, row, spacer, muted, caption, title, openModal, confirmDialog, select, segmented } from '../ui.js';
import { workoutChart } from '../charts.js';
import { kindBlurb, isTest, formatTime, totalSeconds, estimatedTSS, isoDate, PHASE_TITLES } from '../../core/models.js';
import { GOALS, EXPERIENCE, PROGRESSION, defaultQuestionnaire, generatePlan, nextWorkout, isMissed, currentWeek, completedCount } from '../../core/plan.js';
import { makeWorkout, rampTest, twentyMinuteTest } from '../../core/workouts.js';
import { day, plannedWorkout, postponeButton, phaseText, workoutFTP } from './common.js';

const go = (tab) => { app.tab = tab; app.render(); };

export function todayView() {
  const { store, ble } = app;
  const { profile, plan } = store;
  const ftp = profile.ftp;
  const next = plan && ftp && nextWorkout(plan);
  let nextCard = null;
  if (next) {
    const w = plannedWorkout(next);
    nextCard = card(
      h('.label', null, isMissed(next) ? `NEXT UP (MISSED ${day(next.date)})` : `NEXT WORKOUT · ${day(next.date).toUpperCase()}`),
      h('h1', null, w.name),
      muted(phaseText(next, plan.questionnaire.weeks)),
      h('div', null, kindBlurb(w.kind)),
      row(h('h3', null, formatTime(totalSeconds(w))), !isTest(w.kind) && muted(`· est. TSS ${Math.round(estimatedTSS(w))}`)),
      workoutChart(w, workoutFTP(w, ftp), 'height:120px'),
      row(primary('Start Workout', () => app.startWorkout(w, next), { class: 'big' }), postponeButton(next)));
  } else if (ftp) {
    nextCard = card(h('h3', null, 'No training plan yet'), muted("Answer a few questions and I'll build an 8-12 week plan."), button('Build My Plan', () => go('plan')));
  }
  return h('.page', null,
    title('Today'),
    card(row(h('div', null, h('.label', null, 'CURRENT FTP'), h('.huge', null, ftp ? `${Math.trunc(ftp)} W` : 'Not set'),
      profile.ftpDate && muted(`Tested ${day(profile.ftpDate)}`)), spacer(), button(ftp ? 'Retest FTP' : 'Take an FTP Test', () => go('ftp')))),
    !ftp && card(h('h3', null, 'Start here'), muted('Take an FTP test so every workout is scaled to you. Then build a plan from the questionnaire. You can also enter a known FTP in Settings.')),
    nextCard,
    card(row(h('span', { class: ble.hasTrainer ? 'green' : 'orange' }, ble.hasTrainer ? '✔' : '📡'),
      h('span', null, ble.hasTrainer ? `Trainer: ${ble.demoMode ? 'Demo' : ble.trainerName}` : 'No trainer connected'), spacer(), button('Devices', () => go('devices')))),
    ftp && h('div', null, button('Quick Ride: 60-min Endurance', () => app.startWorkout(makeWorkout('endurance', 1, ftp, 60)))));
}

export function planView() {
  const { plan, profile } = app.store;
  const ftp = profile.ftp;
  const clear = () => confirmDialog('Are you sure you want to clear your training plan?', 'Planned workouts are removed. Your ride history and FTP are kept.',
    [['Cancel'], ['Clear Plan', () => app.store.setPlan(null), 'destructive']]);
  const planRow = (item) => {
    const w = plannedWorkout(item);
    const done = !!item.completedDate, missed = isMissed(item);
    return h('.list-item', null,
      h('span', { class: done ? 'green' : missed ? 'red' : 'muted' }, done ? '✔' : missed ? '✕' : '○'),
      h('div', null, h('b', null, w.name + (item.isLong ? ' (long)' : '')),
        caption(`${day(item.date)} · ${formatTime(totalSeconds(w))}${isTest(w.kind) ? '' : ` · TSS ${Math.round(estimatedTSS(w))}`}`)),
      spacer(),
      item.completedScore != null && h('span.green', null, `Score ${Math.round(item.completedScore)}`),
      !done && button('Ride', () => app.startWorkout(w, item)));
  };
  let body;
  if (plan && ftp) {
    const q = plan.questionnaire;
    body = [
      card(h('h3', null, `Week ${currentWeek(plan)} of ${q.weeks} · ${completedCount(plan)} of ${plan.workouts.length} workouts done`),
        muted(`Goal: ${GOALS[q.goal]} · ${Math.trunc(q.weeklyHours)} h/week · adjustment ${plan.levelAdjust >= 0 ? '+' : ''}${plan.levelAdjust}`),
        muted('The plan adapts after each ride: strong scores raise difficulty, struggles ease it. FTP retests are scheduled at the start of each new block.')),
      Array.from({ length: q.weeks }, (_, i) => i + 1).map((week) => {
        const items = plan.workouts.filter((w) => w.week === week);
        return items.length > 0 && h('.col', null,
          h('h3', { style: 'padding-top:8px' }, `Week ${week} · ${PHASE_TITLES[items[0].phase]}${items[0].recoveryWeek ? ' · Recovery' : ''}`), items.map(planRow));
      }),
    ];
  } else {
    body = muted(ftp ? 'No plan yet. Click Build Plan to answer a few questions.' : 'No plan yet. Click Build Plan and enter your FTP to create one.');
  }
  return h('.page', null, title('Training Plan', plan && button('Clear Plan', clear, { class: 'destructive' }), button(plan ? 'Rebuild Plan' : 'Build Plan', openBuilder)), body);
}

function openBuilder() {
  const { plan, profile } = app.store;
  const q = plan ? { ...plan.questionnaire, availableDays: [...plan.questionnaire.availableDays], startDate: isoDate() } : defaultQuestionnaire();
  let ftpText = profile.ftp ? String(Math.trunc(profile.ftp)) : '';
  const entered = () => { const f = Number(ftpText.trim()); return f >= 50 && f <= 600 ? f : null; };
  openModal((m) => {
    const create = (answers) => {
      const ftp = entered();
      if (!ftp) return;
      if (app.store.profile.ftp !== ftp) app.store.setFTP(ftp, 'Manual entry');
      m.close();
      app.store.setPlan(generatePlan(answers, ftp));
    };
    const quick = button('Quick Plan (defaults)', () => create(defaultQuestionnaire()), { disabled: !entered() });
    const createButton = primary('Create Plan', () => create(q), { disabled: !entered() || !q.availableDays.length });
    const field = (label, control) => h('.field', null, h('span', null, label), control);
    const pick = (label, key, options) => field(label, select(options, q[key], (v) => { q[key] = v; }));
    const d = new Date(q.startDate);
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const hours = h('span', null, `Hours per week you can train: ${q.weeklyHours}`);
    return [
      h('h1', null, 'Build Your Plan'),
      muted('These answers decide your phases (Base, Build, Specialty), weekly volume and how fast the workouts progress.'),
      field('FTP (watts)', row(h('input.short', { type: 'text', value: ftpText, placeholder: 'e.g. 220', onInput: (e) => {
        ftpText = e.target.value;
        quick.disabled = !entered();
        createButton.disabled = !entered() || !q.availableDays.length;
      } }), caption(profile.ftp ? 'Plan workouts are scaled to this.' : 'Enter your FTP or take an FTP test first.'))),
      pick("What's your main goal?", 'goal', Object.entries(GOALS).map(([v, l]) => [l, v])),
      pick('Training experience', 'experience', Object.entries(EXPERIENCE).map(([v, l]) => [l, v])),
      field(hours, h('input', { type: 'range', min: 3, max: 12, step: 1, value: q.weeklyHours, onInput: (e) => { q.weeklyHours = Number(e.target.value); hours.textContent = `Hours per week you can train: ${q.weeklyHours}`; } })),
      field('Which days can you ride?', row([['Mon', 2], ['Tue', 3], ['Wed', 4], ['Thu', 5], ['Fri', 6], ['Sat', 7], ['Sun', 1]].map(([name, n]) =>
        button(name, () => { q.availableDays = q.availableDays.includes(n) ? q.availableDays.filter((x) => x !== n) : [...q.availableDays, n]; m.refresh(); },
          { class: q.availableDays.includes(n) ? 'primary' : '' })))),
      pick('Longest ride you can fit in', 'longestRideMinutes', [60, 90, 120, 150, 180].map((n) => [`${n} min`, n])),
      field('Plan length', segmented([8, 10, 12].map((n) => [`${n} weeks`, n]), q.weeks, (v) => { q.weeks = v; m.refresh(); })),
      pick('How are sleep, stress and recovery?', 'progression', Object.entries(PROGRESSION).map(([v, l]) => [l, v])),
      field('Start date', h('input', { type: 'date', value: local, onChange: (e) => { if (e.target.value) q.startDate = isoDate(new Date(`${e.target.value}T00:00:00`)); } })),
      row(button('Cancel', () => m.close()), spacer(), quick, createButton),
    ];
  }, { width: 640 });
}

let estimate = null;
export function ftpView() {
  const { profile } = app.store;
  estimate ??= profile.ftp ?? 150;
  const est = () => Math.max(80, estimate || 0);
  const test = (name, kind, text, label, build) => card(h('h2', null, name), h('div', null, kindBlurb(kind)), muted(text), primary(label, () => app.startWorkout(build(est()))));
  return h('.page', null,
    title('FTP Test'),
    muted('FTP is the highest power you can sustain for about an hour. Your zones and every workout are scaled from it, so test at the start of each block (every 4-6 weeks).'),
    row(h('span', null, "Estimated FTP (sets the ramp's starting power)"), h('input.short', { type: 'number', value: Math.trunc(estimate), onInput: (e) => { estimate = Number(e.target.value); } }), h('span', null, 'W')),
    test('Ramp Test (~20-25 min)', 'ftpRamp', "Pedal as the power steps up every minute and ride until you can't hold the target. Rested legs, a fan on, and fuelled is best.", 'Start Ramp Test', rampTest),
    test('20-Minute Test (~75 min)', 'ftp20', "The big 20 minutes is free-ride (no ERG). Shift gears to find your best even pace. Don't start too hard.", 'Start 20-Minute Test', twentyMinuteTest),
    profile.ftpHistory.length > 0 && [h('h2', null, 'FTP history'), [...profile.ftpHistory].reverse().map((e) =>
      row(h('span', null, day(e.date)), spacer(), muted(e.method), h('b', null, `${Math.trunc(e.ftp)} W`)))]);
}
