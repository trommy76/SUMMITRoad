import { app } from './context.js';
import { h, button, closeAllModals } from './ui.js';
import { parseConnectLink } from '../core/sync.js';
import { calendarView } from './views/calendar.js';
import { todayView, planView, ftpView } from './views/training.js';
import { workoutsView } from './views/workouts.js';
import { historyView, reportView, levelsView } from './views/history.js';
import { devicesView, settingsView, offerConnect } from './views/settings.js';
import { rideView } from './views/ride.js';

const MAIN = [['calendar', 'Calendar', '📅'], ['today', 'Today', '⚡'], ['plan', 'Training Plan', '📋'], ['workouts', 'Workouts', '🚴'], ['ftp', 'FTP Test', '🎯'], ['levels', 'Levels', '📊'], ['history', 'History', '🕘']];
const FOOTER = [['devices', 'Devices', '📡'], ['settings', 'Settings', '⚙️']];
const VIEWS = { calendar: calendarView, today: todayView, plan: planView, workouts: workoutsView, ftp: ftpView, levels: levelsView, history: historyView, devices: devicesView, settings: settingsView };

const root = document.getElementById('root');
let shown = null; // what is on screen, so scroll positions survive a redraw
let ride = null;

const go = (tab) => { app.tab = tab; app.render(); };

function navButton([id, label, icon], small) {
  return button([h('span', null, icon), label], () => go(id), { class: `nav ${small ? 'small' : ''} ${app.tab === id ? 'on' : ''}` });
}

function layout() {
  const sidebar = h('nav', null,
    h('.brand', null, h('b', null, 'SUMMIT'), h('span', null, 'ROAD')),
    MAIN.map((t) => navButton(t)),
    h('.spacer'),
    h('.footer', null),
    FOOTER.map((t) => navButton(t, true)),
    app.sync.planConflict && button('⚠️ Plan conflict: click to resolve', () => go('settings'), { class: 'notice orange' }),
    app.updater.available && button(`⬇️ Update available: v${app.updater.available.version}`, () => go('settings'), { class: 'notice', style: 'color:var(--purple)' }),
    h('.version', null, `v${app.info.version}`));
  return h('.split', null, sidebar, h('main', null, VIEWS[app.tab]()));
}

function render() {
  if (app.session) {
    if (ride?.session !== app.session) {
      closeAllModals();
      ride = rideView(app.session);
      root.replaceChildren(ride.el);
      shown = 'ride';
    }
    ride.update();
    return;
  }
  ride = null;
  const key = app.review ? `review:${app.review.id}` : app.tab;
  const scrolls = () => [...root.querySelectorAll('main, .cal-body, .history .rides, .history .report, .review')];
  const saved = key === shown ? scrolls().map((e) => e.scrollTop) : [];
  // Don't take a text field away from someone typing in it.
  const active = document.activeElement;
  if (key === shown && root.contains(active) && active.matches('input[type=text], input[type=password], input[type=number]')) {
    active.addEventListener('blur', () => setTimeout(render, 150), { once: true });
    return;
  }
  shown = key;
  root.replaceChildren(app.review ? h('main.review', { style: 'height:100%' }, reportView(app.review, true)) : layout());
  scrolls().forEach((e, i) => { e.scrollTop = saved[i] ?? e.scrollTop; });
}

let queued = false;
const schedule = () => {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; render(); });
};

function takeLink(url) {
  const link = url && parseConnectLink(url);
  if (!link || app.session) return;
  app.review = null;
  app.tab = 'settings';
  render();
  offerConnect(link);
}

async function main() {
  await app.start();
  app.render = schedule;
  app.store.onChange = () => { if (!app.session) schedule(); };
  app.store.onError = (e) => alert(`Your data could not be saved: ${e.message}`);
  app.sync.onChange = () => { if (!app.session) schedule(); };
  // Live Bluetooth readings update in place (devices and ride screens); only connection changes redraw.
  app.ble.onChange = () => { if (app.session) app.session.onChange(); else if (app.tab === 'devices' || app.tab === 'today') schedule(); };
  if (VIEWS[app.info.env.startTab]) app.tab = app.info.env.startTab;
  render();

  app.native.on('connectLink', takeLink);
  takeLink(app.info.connectLink);
  app.ble.reconnect({ trainer: app.store.profile.trainerID, hr: app.store.profile.hrID });
  const interval = Math.max(1, Number(app.info.env.syncInterval) || 300);
  setInterval(() => app.sync.backgroundPull(), interval * 1000);
  app.native.on('focus', () => app.sync.backgroundPull(60000));
  setTimeout(async () => { await app.checkForUpdate(true); await app.sync.autoSync(); }, 3000);
}

main().catch((e) => { root.textContent = `SummitRoad could not start: ${e.message}`; console.error(e); });
window.summit = app; // for the test scripts and the developer console
