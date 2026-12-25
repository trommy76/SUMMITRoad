// Ad-hoc workouts and GPX routes.
import { app } from '../context.js';
import { h, button, primary, row, spacer, muted, caption, title, openModal, confirmDialog, segmented, stepper } from '../ui.js';
import { workoutChart, routeChart } from '../charts.js';
import { ADHOC, CATEGORIES } from '../../core/workouts.js';
import { formatTime, totalSeconds, estimatedTSS } from '../../core/models.js';
import { totalDistance, ascent, minElevation, maxElevation, estimatedSeconds, endDistance } from '../../core/route.js';

export function workoutsView() {
  const ftp = app.store.profile.ftp;
  if (!ftp) return h('.page', null, title('Workouts'), h('.orange', null, 'Set your FTP first (take an FTP test, or enter it in Settings) so workouts can be scaled to you.'));
  return h('.page', null,
    title('Workouts'),
    muted(`Ride something outside your plan. Every workout is scaled to your FTP of ${Math.trunc(ftp)} W, and you can dial it up or down before you start.`),
    routesSection(),
    CATEGORIES.map((c) => h('.col', null, h('h2', null, c), h('.grid', null, ADHOC.filter((w) => w.category === c).map((w) =>
      h('.tile', { onClick: () => openAdhoc(w) }, h('h3', null, `${w.icon}  ${w.name}`), muted(w.blurb)))))));
}

function openAdhoc(adhoc) {
  let option = adhoc.defaultValue, intensity = 1;
  openModal((m) => {
    const ftp = app.store.profile.ftp ?? 200;
    const w = adhoc.build(ftp, option);
    const free = w.segments.every((s) => !s.erg);
    const label = h('span'), total = h('h3');
    let chart = workoutChart(w, ftp * intensity, 'height:130px');
    const describe = () => {
      label.textContent = `Intensity: ${Math.round(intensity * 100)}% of workout targets (effective FTP ${Math.round(ftp * intensity)} W)`;
      total.textContent = formatTime(totalSeconds(w)) + (free ? '' : ` · est. TSS ${Math.round(estimatedTSS(w) * intensity * intensity)}`);
    };
    describe();
    const preset = (name, v) => button(name, () => { intensity = v; m.refresh(); });
    return [
      h('.label', null, adhoc.category.toUpperCase()),
      h('h1', null, w.name),
      h('div', null, adhoc.blurb),
      w.note && muted(w.note),
      adhoc.options.length > 1 && segmented(adhoc.options, option, (v) => { option = v; m.refresh(); }),
      !free && h('.col', null, row(label, spacer(), preset('Relax 85%', 0.85), preset('Standard', 1), preset('Push 110%', 1.1)),
        h('input', { type: 'range', min: 60, max: 120, step: 1, value: Math.round(intensity * 100), onInput: (e) => {
          intensity = Number(e.target.value) / 100;
          describe();
          const next = workoutChart(w, ftp * intensity, 'height:130px');
          chart.replaceWith(next);
          chart = next;
        } })),
      chart,
      total,
      row(button('Close', () => m.close()), spacer(), primary('Start Workout', () => { m.close(); app.startWorkout(w, undefined, intensity); }, { class: 'big' })),
    ];
  }, { width: 640 });
}

// ----- Routes

let importError = '';

async function importGPX() {
  const [file] = await app.native.invoke('openFiles', { title: 'GPX route', extensions: ['gpx'] });
  if (!file) return;
  importError = '';
  let name = file.name.replace(/\.gpx$/i, '').replaceAll('_', ' ').trim();
  openModal((m) => {
    const run = async () => {
      m.close();
      try { await app.store.importRoute(new TextDecoder().decode(file.bytes), name); }
      catch (e) { importError = e.message; }
      app.render();
    };
    return [
      h('h2', null, 'Name this route'),
      h('input', { type: 'text', value: name, onInput: (e) => { name = e.target.value; }, onKeydown: (e) => { if (e.key === 'Enter') run(); } }),
      caption("The file is copied into this app's data folder. It is never sent to Strava or Garmin; it syncs only with your own home server."),
      row(button('Cancel', () => m.close()), spacer(), primary('Import', run)),
    ];
  }, { width: 380 });
}

function routesSection() {
  const { routes } = app.store;
  return h('.col', null,
    h('h2', null, 'Routes'),
    muted("Ride a GPX route in simulation mode: the trainer's resistance follows the road's gradient, so your effort decides your speed. Pick any section to fit the time you have."),
    h('.grid.wide', null, routes.map((r) => h('.tile', { onClick: () => openRoute(r) },
      h('h3', null, `🗺  ${r.name}`),
      muted(`${(totalDistance(r) / 1000).toFixed(1)} km · ${Math.round(ascent(r))} m climbing · ${Math.round(minElevation(r))}–${Math.round(maxElevation(r))} m`),
      routeChart(r, 'height:56px')))),
    row(button('Import GPX…', importGPX), button('Open Routes Folder', () => app.native.invoke('openFolder', 'routes')),
      !routes.length && muted('No routes yet. Import a GPX file to get started.')),
    importError && h('.caption.orange', null, importError));
}

function openRoute(route) {
  const totalKm = totalDistance(route) / 1000;
  const ftp = () => app.store.profile.ftp ?? 200;
  const weight = () => app.store.profile.riderWeightKg ?? 80;
  let startKm = 0, endKm = totalKm, effort = 0.65;
  const seconds = () => estimatedSeconds(route, startKm * 1000, endKm * 1000, ftp() * effort, weight());
  const fit = (minutes) => { endKm = endDistance(route, startKm * 1000, minutes * 60, ftp() * effort, weight()) / 1000; };
  if (seconds() > 90 * 60) fit(75); // long routes open on a section that fits the time

  openModal((m) => {
    const startLabel = h('span'), endLabel = h('span'), distance = h('b'), climbing = h('b'), time = h('b'), watts = caption();
    const chart = routeChart(route, 'height:130px', { legend: true, state: () => ({ highlight: [startKm * 1000, Math.max(startKm, endKm) * 1000] }) });
    const start = primary('Start Ride', () => { m.close(); app.startRoute({ route, startM: startKm * 1000, endM: endKm * 1000, mass: weight() }, effort); }, { class: 'big' });
    const slider = (min, max, value, onInput) => h('input', { type: 'range', min, max, step: 'any', value, onInput: (e) => onInput(Number(e.target.value)) });
    let startSlider, endSlider;
    const describe = () => {
      const s = seconds();
      startLabel.textContent = `Start at ${startKm.toFixed(1)} km`;
      endLabel.textContent = `Finish at ${endKm.toFixed(1)} km`;
      distance.textContent = `${Math.max(0, endKm - startKm).toFixed(1)} km`;
      climbing.textContent = `${Math.round(ascent(route, startKm * 1000, endKm * 1000))} m`;
      time.textContent = `${Math.trunc(s / 3600)}:${String(Math.trunc((s % 3600) / 60)).padStart(2, '0')}`;
      time.className = s >= 3600 && s <= 5400 ? 'green' : 'orange';
      watts.textContent = `EST. TIME AT ${Math.round(ftp() * effort)} W`;
      start.disabled = endKm - startKm < 0.9;
      chart.redraw();
    };
    startSlider = slider(0, Math.max(0.5, totalKm - 1), startKm, (v) => {
      startKm = v;
      if (endKm < v + 1) { endKm = Math.min(totalKm, v + 1); endSlider.value = endKm; }
      describe();
    });
    endSlider = slider(1, Math.max(1.1, totalKm), endKm, (v) => {
      endKm = Math.min(v, totalKm);
      if (startKm > endKm - 1) { startKm = Math.max(0, endKm - 1); startSlider.value = startKm; }
      describe();
    });
    describe();
    const figure = (value, label) => h('div', null, value, typeof label === 'string' ? caption(label) : label);
    const steepest = route.points.reduce((a, p) => Math.max(a, p.grade), 0);
    return [
      h('.label', null, 'ROUTE · SIMULATION'),
      h('h1', null, route.name),
      muted(`${totalKm.toFixed(1)} km · ${Math.round(ascent(route))} m climbing · steepest ${steepest.toFixed(0)}%`),
      chart,
      startLabel, startSlider, endLabel, endSlider,
      row(muted('Fit to'), [60, 75, 90].map((n) => button(`${n} min`, () => { fit(n); m.refresh(); })), spacer(),
        button('Whole route', () => { startKm = 0; endKm = totalKm; m.refresh(); })),
      segmented([['Easy 55%', 0.55], ['Endurance 65%', 0.65], ['Tempo 80%', 0.8], ['Hard 95%', 0.95]], effort, (v) => { effort = v; m.refresh(); }),
      h('.figures', null, figure(distance, 'DISTANCE'), figure(climbing, 'CLIMBING'), figure(time, watts), spacer(),
        stepper(`Rider + bike: ${Math.trunc(weight())} kg`, weight(), 40, 200, (v) => { app.store.updateProfile({ riderWeightKg: v }); m.refresh(); })),
      caption("The time is an estimate from your power, the road's gradient and your weight. In the ride it comes from your actual power."),
      row(button('Close', () => m.close()), button('Remove Route', () => confirmDialog('Remove this route?', "The GPX file is deleted from this app's data folder. Your original file is not touched.",
        [['Cancel'], ['Remove', () => { m.close(); app.store.deleteRoute(route.name); }, 'destructive']]), { class: 'destructive' }), spacer(), start),
    ];
  }, { width: 680 });
}
