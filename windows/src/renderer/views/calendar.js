import { app } from '../context.js';
import { h, button, openModal } from '../ui.js';
import { workoutChart } from '../charts.js';
import { isMissed, startOfDay, addDays } from '../../core/plan.js';
import { PHASE_TITLES, hoursText, estimatedTSS, totalSeconds } from '../../core/models.js';
import { shortDay, plannedWorkout, openPlanned, workoutFTP, currentFTP } from './common.js';
import { reportView } from './history.js';

let month = new Date();
const sameDay = (a, b) => startOfDay(a).getTime() === startOfDay(b).getTime();

function itemsOn(d) {
  const rides = app.store.rides.filter((r) => sameDay(r.date, d));
  const done = new Set(rides.map((r) => r.plannedID));
  const planned = app.store.plan?.workouts.filter((p) => sameDay(p.date, d) && !done.has(p.id)) ?? [];
  return { planned, rides };
}

/** Monday-first weeks covering the month. */
function weeks() {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  let d = addDays(first, -((first.getDay() + 6) % 7));
  const out = [];
  while (d <= last) {
    out.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
    d = addDays(d, 7);
  }
  return out;
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

function weekStats(days) {
  const s = { planSec: 0, planTSS: 0, doneSec: 0, doneTSS: 0 };
  const addPlan = (p) => {
    const w = plannedWorkout(p);
    s.planSec += totalSeconds(w);
    s.planTSS += estimatedTSS(w);
  };
  for (const d of days) {
    const { planned, rides } = itemsOn(d);
    planned.forEach(addPlan);
    for (const r of rides) {
      s.doneSec += r.durationSeconds;
      s.doneTSS += r.tss;
      const p = app.store.plan?.workouts.find((x) => x.id === r.plannedID);
      if (p) addPlan(p);
    }
  }
  return s;
}

const figure = (value, label) => h('div', null, value, h('small', null, label));

function plannedCard(p) {
  const w = plannedWorkout(p);
  const missed = isMissed(p);
  return h(`.cal-card${missed ? '.missed' : ''}`, { onClick: () => openPlanned(p) },
    h('.caption', null, `${PHASE_TITLES[p.phase]} · Wk ${p.week}${p.recoveryWeek ? ' · Recovery' : ''}`),
    workoutChart(w, workoutFTP(w, currentFTP()), 'height:38px;border-radius:3px'),
    h('b', null, w.name),
    h('.row', null, figure(hoursText(totalSeconds(w)), 'DURATION'), figure(Math.round(estimatedTSS(w)), 'TSS'), h('.spacer'), missed && h('span.red', null, '❗')));
}

function rideCard(r) {
  const open = () => openModal((m) => [button('Close', () => m.close()), reportView(r, false, () => m.refresh())], { width: 940 });
  return h('.cal-card.done', { onClick: open },
    h('b', null, r.workoutName),
    h('.row', null, figure(hoursText(r.durationSeconds), 'DURATION'), figure(Math.round(r.tss), 'TSS'), h('.spacer'),
      r.score && h('b.green', null, Math.round(r.score.total)), h('span.green', null, '✔')));
}

export function calendarView() {
  const shift = (n) => { month = new Date(month.getFullYear(), month.getMonth() + n, 1); app.render(); };
  const summary = (title, value) => h('div', null, h('.label', { style: 'font-size:9px' }, title), h('div.nums', null, value));
  return h('.page.full', null,
    h('.cal-head', null,
      button('‹', () => shift(-1), { class: 'plain big' }),
      h('strong', null, month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })),
      button('›', () => shift(1), { class: 'plain big' }),
      h('.spacer'),
      button('Today', () => { month = new Date(); app.render(); })),
    h('.cal-days', null, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('span', null, d))),
    h('.cal-body', null, weeks().map((days) => {
      const s = weekStats(days);
      return h('.cal-week', null,
        days.map((d) => {
          const { planned, rides } = itemsOn(d);
          const cls = sameDay(d, new Date()) ? '.today' : d.getMonth() !== month.getMonth() ? '.other' : '';
          return h('.cal-day', null, h(`span.cal-num${cls}`, null, d.getDate() === 1 ? shortDay(d) : d.getDate()),
            planned.map(plannedCard), rides.map(rideCard));
        }),
        h('.cal-sum', null, h('b', null, `Wk ${isoWeek(days[0])}`),
          summary('HOURS', `${hoursText(s.doneSec)} / ${hoursText(s.planSec)}`),
          summary('TSS', `${Math.round(s.doneTSS)} / ${Math.round(s.planTSS)}`)));
    })));
}
