// The ride screen. Built once per ride; update() only changes text and toggles, so buttons stay clickable.
import { app } from '../context.js';
import { h, button, primary, confirmDialog, checkbox, modalOpen } from '../ui.js';
import { workoutChart, routeChart } from '../charts.js';
import { formatTime, hms, totalSeconds, estimatedTSS, isTest, kindBlurb } from '../../core/models.js';
import { ascent } from '../../core/route.js';

let showStats = true;

export function rideView(s) {
  const route = s.route;
  const { ble } = app;
  const cell = (name) => {
    const value = h('.value'), sub = h('.sub');
    return { el: h('.cell', null, h('.name', null, name), value, sub), value, sub };
  };
  const power = cell('POWER');
  const barFill = h('i'), barTarget = h('u');
  power.el.append(h('.power-bar', null, barFill, barTarget));
  const second = cell(route ? 'SPEED' : 'INTERVAL TIME');
  const heart = cell('HEART RATE');
  const target = cell(route ? 'GRADE' : 'TARGET');
  const clock = cell(route ? 'DISTANCE LEFT' : 'WORKOUT TIME');
  const cadence = cell('CADENCE');

  const message = h('.message'), endTime = h('b'), countdown = h('.countdown');
  const statNames = route ? ['TIME', 'DISTANCE', 'AVG KM/H', 'CLIMBED'] : ['INT POW', 'INT HR', 'INT CAD'];
  const stats = [...statNames, 'TSS', 'TOTAL KJ', 'NP', 'AVG POW'].map((n) => ({ value: h('b'), name: n }));
  const statsRow = h('.stats', null, stats.map((x) => h('div', null, x.value, h('span', null, x.name))));

  const chart = route
    ? routeChart(route.route, 'height:190px;border-radius:0', { legend: true, state: () => ({ highlight: [route.startM, route.endM], position: route.startM + s.distanceM }) })
    : workoutChart(s.workout, s.ftp, 'height:190px;border-radius:0', () => ({ elapsed: s.elapsed, samples: s.samples }));

  const pause = button('Pause', () => s.togglePause());
  const percent = h('span.nums');
  const running = h('.row', null, pause, !route && [button('Skip Interval', () => s.skipInterval()), button('−5%', () => s.adjustIntensity(-0.05)), percent, button('+5%', () => s.adjustIntensity(0.05))]);
  const end = () => {
    if (s.state === 'ready' || s.state === 'waiting') return app.discardSession();
    confirmDialog('End this workout?', '', [['Keep Riding'], ['Discard Ride', () => app.discardSession(), 'destructive'], ['End & Save Ride', () => s.end(), 'primary']]);
  };
  const controls = h('.controls', null, running, h('.spacer'),
    checkbox('Voice', s.voice, (v) => { s.voice = v; if (!v) speechSynthesis.cancel(); }),
    checkbox('Stats', showStats, (v) => { showStats = v; s.onChange(); }),
    button('End', end));

  const overlay = h('.ride-overlay');
  let overlayKey = '';
  const waiting = { power: h('b'), cadence: h('b') };
  const figure = (value, label) => h('div', null, h('b', null, value), h('div.caption', null, label));

  function drawOverlay() {
    const key = s.state === 'ready' ? `ready:${ble.hasTrainer}:${ble.demoMode}:${ble.trainerName}:${ble.hrName}:${ble.ergReady}` : s.state === 'waiting' ? 'waiting' : '';
    if (s.state === 'waiting') {
      waiting.power.textContent = s.waitingPower;
      waiting.cadence.textContent = s.waitingCadence ?? '–';
    }
    if (key === overlayKey) return;
    overlayKey = key;
    overlay.hidden = !key;
    overlay.className = `ride-overlay ${s.state === 'waiting' ? 'solid' : ''}`;
    if (s.state === 'ready') {
      const check = (ok, text, cls) => h(`div.${cls ?? (ok ? 'green' : 'orange')}`, null, `${ok ? '✔' : '○'} ${text}`);
      overlay.replaceChildren(
        h('h1', null, s.workout.name),
        h('p', null, s.workout.note ?? kindBlurb(s.workout.kind)),
        h('.figures', null, figure(formatTime(totalSeconds(s.workout)), 'DURATION'),
          route ? [figure(`${((route.endM - route.startM) / 1000).toFixed(1)} km`, 'DISTANCE'), figure(`${Math.round(ascent(route.route, route.startM, route.endM))} m`, 'CLIMBING')]
            : !isTest(s.workout.kind) && figure(Math.round(estimatedTSS(s.workout)), 'EST. TSS'),
          figure(`${Math.trunc(s.ftp)} W`, isTest(s.workout.kind) ? 'EST. FTP' : 'FTP')),
        h('div', null,
          check(ble.hasTrainer, ble.demoMode ? 'Demo trainer (simulated)' : ble.hasTrainer ? `Trainer: ${ble.trainerName}` : 'No trainer connected. Open Devices or enable Demo mode'),
          check(!!ble.hrName || ble.demoMode, ble.demoMode ? 'Heart rate simulated' : ble.hrName ? `Heart rate: ${ble.hrName}` : 'No heart-rate monitor (optional)', ble.hrName || ble.demoMode ? 'green' : 'muted'),
          ble.hasTrainer && !ble.demoMode && check(ble.ergReady, ble.powerOnly ? "Power-only device: you'll need to match targets manually" : ble.ergReady ? 'ERG control ready' : 'Waiting for ERG control…', ble.ergReady ? 'green' : 'muted')),
        h('.row', null, button('Cancel', () => app.discardSession()), primary('Start Workout', () => s.armStart(), { class: 'big', disabled: !ble.hasTrainer })));
    } else if (s.state === 'waiting') {
      overlay.replaceChildren(
        h('h2.muted', null, s.workout.name),
        h('h1', { style: 'font-size:44px' }, 'Start pedalling to begin'),
        h('p', null, "The clock, the intervals and the trainer's resistance start as soon as you do."),
        h('.figures.large', null, h('div', null, waiting.power, h('div.caption', null, 'WATTS')), h('div', null, waiting.cadence, h('div.caption', null, 'RPM'))),
        h('.row', null, button('Cancel', () => app.discardSession()), primary('Start Now', () => s.begin())));
    }
  }

  const el = h('.ride-screen', null,
    h('.brand', null, h('b', null, 'SUMMIT'), h('span', null, 'ROAD')),
    h('.label', null, s.workout.name.toUpperCase()),
    h('.cells', null, power.el, second.el, heart.el),
    h('.cells', null, target.el, clock.el, cadence.el),
    message,
    h('.endtime', null, 'END TIME: ', endTime),
    statsRow,
    h('.ride-chart', null, chart),
    controls, countdown, overlay);

  function update() {
    power.value.textContent = s.power;
    const t = s.targetPower;
    const maxW = Math.max(t ?? 150, 100) * 1.6;
    const dev = t > 0 ? (s.power - t) / t : 0;
    barFill.style.width = `${Math.min(1, s.power / maxW) * 100}%`;
    barFill.style.background = Math.abs(dev) <= 0.05 ? 'var(--green)' : dev < 0 ? 'var(--orange)' : 'var(--red)';
    barTarget.hidden = t === undefined;
    barTarget.style.left = `${Math.min(1, (t ?? 0) / maxW) * 100}%`;
    heart.value.textContent = s.hr ?? '---';
    cadence.value.textContent = s.cadence ?? '--';
    if (route) {
      second.value.textContent = s.speedKmh.toFixed(1);
      second.sub.textContent = `km/h · avg ${s.avgSpeedKmh.toFixed(1)}`;
      target.value.textContent = `${s.routeGrade.toFixed(1)}%`;
      target.sub.textContent = `${Math.round(s.routeEle)} m elevation`;
      clock.value.textContent = (s.routeRemaining / 1000).toFixed(1);
      clock.sub.textContent = `km · of ${((route.endM - route.startM) / 1000).toFixed(1)} km`;
    } else {
      second.value.textContent = formatTime(s.intervalRemaining);
      second.sub.textContent = s.intervalLabel;
      target.value.textContent = t ?? (s.segment.erg ? '--' : 'FREE');
      clock.value.textContent = hms(s.elapsed);
    }
    message.textContent = s.message;
    endTime.textContent = s.endTime.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    countdown.textContent = s.countdown ?? '';
    statsRow.hidden = !showStats;
    const interval = s.intervalStats;
    const values = [
      ...(route ? [hms(s.elapsed), `${(s.distanceM / 1000).toFixed(1)} km`, s.avgSpeedKmh.toFixed(1), `${Math.round(s.routeClimbed)} m`]
        : [interval.power, interval.hr ?? '---', interval.cadence ?? '--']),
      Math.round(s.tss), Math.round(s.kj), Math.round(s.np), Math.round(s.avgPower)];
    stats.forEach((x, i) => { x.value.textContent = values[i]; });
    running.hidden = s.state !== 'running' && s.state !== 'paused';
    pause.textContent = s.state === 'paused' ? 'Resume' : 'Pause';
    percent.textContent = `${Math.round(s.intensityScale * 100)}%`;
    drawOverlay();
    chart.redraw();
  }

  s.onChange = () => { if (app.session === s) update(); };
  // Space = pause, Enter = start.
  const keys = (e) => {
    if (!el.isConnected) return document.removeEventListener('keydown', keys);
    if (modalOpen() || e.repeat) return;
    if (e.code === 'Space') { e.preventDefault(); if (s.state === 'running' || s.state === 'paused') s.togglePause(); }
    if (e.code === 'Enter') {
      e.preventDefault();
      if (s.state === 'ready' && ble.hasTrainer) s.armStart(); else if (s.state === 'waiting') s.begin();
    }
  };
  document.addEventListener('keydown', keys);
  // Keeps the trainer status on the start screen current.
  const poll = setInterval(() => { if (app.session !== s) clearInterval(poll); else if (s.state === 'ready') drawOverlay(); }, 500);
  return { el, session: s, update };
}
