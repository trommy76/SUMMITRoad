// History, ride report and athlete levels.
import { app } from '../context.js';
import { h, button, primary, card, row, spacer, muted, caption, title } from '../ui.js';
import { sampleChart } from '../charts.js';
import { levelCardPNG } from '../levelcard.js';
import { tier } from '../../core/scoring.js';
import { formatTime } from '../../core/models.js';
import { ZONES, WINDOW_DAYS, durationText, levels, bestWatts } from '../../core/levels.js';
import { day } from './common.js';

let selected = null, importMessage = '';

async function importRides() {
  const files = await app.native.invoke('openFiles', { title: 'Ride files', extensions: ['fit', 'tcx', 'gz'], multiple: true });
  if (!files.length) return;
  importMessage = 'Importing…';
  app.render();
  importMessage = await app.store.importRides(files);
  app.render();
}

export function historyView() {
  const { rides } = app.store;
  const ride = rides.find((r) => r.id === selected);
  return h('.history', null,
    h('aside', null,
      row(button('⬇ Import rides…', importRides)),
      importMessage && caption(importMessage),
      h('.rides', null, rides.map((r) => h(`.ride${r.id === selected ? '.on' : ''}`, { onClick: () => { selected = r.id; app.render(); } },
        h('b', null, r.workoutName),
        row(caption(day(r.date)), spacer(), r.score && h('span.green', null, Math.round(r.score.total)), r.ftpResult != null && h('span.orange', null, `${Math.trunc(r.ftpResult)} W`)))))),
    h('.report', null, ride ? reportView(ride, false) : h('.page', null, muted('Select a ride'))));
}

const color = (v) => (v >= 80 ? 'var(--green)' : v >= 60 ? '#ffd60a' : 'var(--orange)');
const bar = (label, v) => h('.bar-row', null, h('span', { style: 'width:110px' }, label),
  v == null ? muted('no data') : [h('.bar', null, h('i', { style: `width:${Math.min(100, v)}%;background:${color(v)}` })), h('span.nums', { style: 'width:30px;text-align:right' }, Math.round(v))]);

const cards = new Map(); // ride id + key -> object URL of its levels image

function levelSection(ride) {
  if (ride.samples.length < 60) return null;
  const ftp = app.store.profile.ftp ?? ride.ftp;
  const rides = app.store.levelRides.some((r) => r.id === ride.id) ? app.store.levelRides : [...app.store.levelRides, ride];
  const key = `${ride.id}:${ftp}:${rides.length}`;
  const file = `cards/${ride.id}.png`;
  const img = h('img.level-image', { hidden: true, alt: 'Athlete Levels' });
  const actions = h('.row', { hidden: true },
    button('Save Image…', () => app.native.invoke('saveFile', { name: `SummitRoad levels ${ride.workoutName}.png`, from: file })),
    button('Copy', () => app.native.invoke('copyImage', file)),
    button('Show in Folder', () => app.native.invoke('showInFolder', file)),
    spacer(), caption('Saved with this ride'));
  const show = (url) => { img.src = url; img.hidden = false; actions.hidden = false; };
  if (cards.has(key)) show(cards.get(key));
  else {
    levelCardPNG(ride, rides, ftp, app.native).then(async (png) => {
      await app.native.invoke('fs:write', file, png);
      const url = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
      cards.set(key, url);
      show(url);
    }).catch((e) => console.error(e));
  }
  return card(h('h2', null, 'Athlete Levels'), img, actions);
}

/** `refresh` redraws the dialog the report is shown in, if any. */
export function reportView(fallback, isReview, refresh) {
  const r = app.store.rides.find((x) => x.id === fallback.id) ?? (app.review?.id === fallback.id ? app.review : fallback);
  const { profile } = app.store;
  const metric = (label, value) => h('div', null, h('b.nums', null, value), caption(label));
  const fit = `fit/${r.id}.fit`;
  const send = (url) => { app.native.invoke('showInFolder', fit); app.native.invoke('openExternal', url); };
  const saved = app.store.rides.some((x) => x.id === r.id);
  const s = r.score;
  return h('.page', null,
    row(h('div', null, h('h1', null, r.workoutName), muted(`${day(r.date)} · ${formatTime(r.durationSeconds)}`)), spacer(),
      isReview && primary('Done', () => { app.review = null; app.render(); })),
    isReview && !saved && h('.orange', null, 'Rides of two minutes or less are not saved.'),
    r.ftpResult != null && card(row(h('div', null, h('.label', null, 'YOUR NEW FTP'), h('.huge', null, `${Math.trunc(r.ftpResult)} W`)), spacer(),
      Math.trunc(profile.ftp ?? 0) === Math.trunc(r.ftpResult) ? h('span.green', null, '✔ Applied')
        : primary('Use This FTP', () => { app.applyFTP(r.ftpResult, r); refresh?.(); }))),
    s && card(h('.row', { style: 'gap:24px' },
      h('.ring', { style: `background:conic-gradient(${color(s.total)} ${s.total}%, rgba(255,255,255,.12) 0)` },
        h('div', null, h('b', null, Math.round(s.total)), h('.label', null, tier(s.total).toUpperCase()))),
      h('.col.grow', null, h('h2', null, 'Training Score'), bar('Completion', s.completion), bar('Power accuracy', s.power), bar('Cadence', s.cadence), bar('Heart rate', s.heartRate),
        caption(`In target (±5%) ${Math.round(s.timeInTarget)}% of the time`)))),
    card(h('.metrics', null,
      metric('AVG POWER', Math.round(r.avgPower)), metric('NP', Math.round(r.np)), metric('IF', r.intensityFactor.toFixed(2)), metric('TSS', Math.round(r.tss)),
      metric('KJ', Math.round(r.kj)), metric('AVG HR', r.avgHR ?? '--'), metric('AVG CAD', r.avgCadence ?? '--'))),
    sampleChart(r.samples),
    (!r.estimatedPower || profile.countEstimatedPower) && levelSection(r),
    r.feedback.length > 0 && card(h('h2', null, 'Coach Feedback'), r.feedback.map((line) => h('div', null, `• ${line}`))),
    saved && card(row(h('div', null, h('h3', null, 'Strava'),
      r.stravaID ? h('.green', null, `Uploaded (activity ${r.stravaID})`)
        : muted(!app.strava.connected ? 'Not connected. Link Strava in Settings.' : app.uploadMessage || 'Ready to upload')), spacer(),
      button('Upload to Strava', async () => { await app.uploadToStrava(r); refresh?.(); }, { disabled: !app.strava.connected || !!r.stravaID }),
      button('Send to Strava (manual)', () => send('https://www.strava.com/upload/select')),
      button('Show .FIT', () => app.native.invoke('showInFolder', fit)))),
    saved && card(row(h('div.grow', null, h('h3', null, 'Garmin Connect'),
      muted('Opens the Garmin import page and shows the .FIT file in File Explorer. Drag it onto the page; Garmin can then sync it on to Strava.')),
      button('Send to Garmin', () => send('https://connect.garmin.com/modern/import-data')))));
}

export function levelsView() {
  const ftp = app.store.profile.ftp;
  if (!ftp) return h('.page', null, title('Levels'), h('.orange', null, 'Set your FTP first (take an FTP test, or enter it in Settings) so levels can be worked out.'));
  const rides = app.store.levelRides;
  const now = levels(rides, ftp), monthAgo = levels(rides, ftp, Date.now() - 30 * 86400000);
  const zoneRow = (z) => {
    const level = now[z.name], change = level - monthAgo[z.name], best = bestWatts(z, rides);
    return h('.level-row', { title: 'Change over the last 30 days is shown on the right.' },
      h('div', null, h('h3', null, z.name), caption(best === undefined ? `no ${durationText(z)} effort yet` : `best ${durationText(z)}: ${Math.round(best)} W`)),
      h('h2.nums', null, level.toFixed(1)),
      h('.level-bar', null, h('i', { style: `width:${level * 10}%` }), h('u', { style: `left:${level * 10}%` })),
      Math.abs(change) >= 0.05 ? h(`b.nums.${change > 0 ? 'green' : 'orange'}`, null, `${change > 0 ? '+' : ''}${change.toFixed(1)}`) : muted('–'));
  };
  return h('.page', null,
    title('Levels'),
    muted(`How strong you are in each zone, from 0 to 10, judged on your best effort of the right length in the last ${WINDOW_DAYS} days. Ride hard efforts and the bars move.`),
    card(h('.stack', null, ZONES.map(zoneRow))),
    caption(`Levels are measured against your current FTP of ${Math.trunc(ftp)} W. Each zone uses the best average power you held for its reference time (${ZONES.map((z) => `${z.name} ${durationText(z)}`).join(', ')}), so a zone only moves when a ride includes an effort that long. These are SummitRoad's own estimates, a guide to your progress rather than an official rating.`));
}
