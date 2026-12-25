import { app } from '../context.js';
import { h, button, primary, muted, row, spacer, openModal, stepper } from '../ui.js';
import { workoutChart } from '../charts.js';
import { kindBlurb, isTest, formatTime, estimatedTSS, totalSeconds, PHASE_TITLES, isoDate } from '../../core/models.js';
import { postpone, laterWorkoutCount, plannedToWorkout, addDays, dayDiff } from '../../core/plan.js';

export const day = (d) => new Date(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const shortDay = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const currentFTP = () => app.store.profile.ftp ?? app.store.plan?.startFTP ?? 200;
export const workoutFTP = (w, ftp) => (isTest(w.kind) ? w.ftp : ftp);
export const plannedWorkout = (p) => plannedToWorkout(app.store.plan, p, currentFTP());

export const phaseText = (p, weeks) => `${PHASE_TITLES[p.phase]} phase · Week ${p.week}${weeks ? ` of ${weeks}` : ''}${p.recoveryWeek ? ' · Recovery week' : ''}`;

export function postponeButton(planned, onDone) {
  return button('Postpone…', () => {
    let days = Math.max(1, dayDiff(planned.date, new Date())), laterToo = true;
    openModal((m) => {
      const later = laterWorkoutCount(app.store.plan, planned.id);
      const radio = (label, value) => h('label.check', null,
        h('input', { type: 'radio', name: 'later', checked: laterToo === value, onChange: () => { laterToo = value; m.refresh(); } }), label);
      return [
        h('h3', null, 'Postpone workout'),
        stepper(`Move by ${days} day${days === 1 ? '' : 's'}`, days, 1, 60, (v) => { days = v; m.refresh(); }),
        muted(`${day(planned.date)}  →  ${day(isoDate(addDays(planned.date, days)))}`),
        radio('This workout only', false), radio('This and all later workouts', true),
        laterToo && h('.caption', null, later === 0 ? 'There are no later workouts.' : `${later} later workout${later === 1 ? '' : 's'} will move by the same amount.`),
        row(button('Cancel', () => m.close()), spacer(), primary('Postpone', () => {
          m.close();
          onDone?.();
          app.store.setPlan(postpone(app.store.plan, planned.id, days, laterToo));
        })),
      ];
    }, { width: 360 });
  });
}

export function openPlanned(planned) {
  const w = app.store.plan && plannedWorkout(planned);
  if (!w) return;
  openModal((m) => [
    h('.label', null, shortDay(planned.date).toUpperCase()),
    h('h1', null, w.name),
    muted(phaseText(planned)),
    h('div', null, kindBlurb(w.kind)),
    h('h3', null, `${formatTime(totalSeconds(w))} · est. TSS ${Math.round(estimatedTSS(w))}`),
    workoutChart(w, workoutFTP(w, currentFTP()), 'height:140px'),
    row(button('Close', () => m.close()), !planned.completedDate && postponeButton(planned, () => m.close()), spacer(),
      app.store.profile.ftp && primary('Start Workout', () => { m.close(); app.startWorkout(w, planned); }, { class: 'big' })),
  ], { width: 560 });
}

