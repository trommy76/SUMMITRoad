// Devices and Settings.
import { app } from '../context.js';
import { h, button, primary, card, row, spacer, muted, caption, title, checkbox, stepper, confirmDialog } from '../ui.js';

let liveTimer = null;

export function devicesView() {
  const { ble } = app;
  const live = h('.row.nums', { style: 'gap:30px;font-size:18px' });
  const showLive = () => {
    const r = ble.snapshot();
    live.replaceChildren(h('span', null, `Power: ${r.power === undefined ? '--' : `${r.power} W`}`), h('span', null, `Cadence: ${r.cadence ?? '--'}`), h('span', null, `HR: ${r.hr ?? '--'}`));
  };
  showLive();
  clearInterval(liveTimer);
  liveTimer = setInterval(() => { if (live.isConnected) showLive(); else clearInterval(liveTimer); }, 1000);
  const scanButton = (kind, label) => ble.scanning === kind ? button('Stop Scanning', () => ble.stopScan())
    : primary(label, () => ble.scan(kind), { disabled: !ble.available });
  return h('.page', null,
    title('Devices'),
    h(ble.available ? '.muted' : '.orange', null, ble.available ? 'Make sure Bluetooth is turned on in Windows Settings.' : 'Bluetooth is not available on this PC.'),
    card(h('h3', null, 'Connected'),
      row(h('span', null, `🚴 Trainer: ${ble.trainerName ?? 'none'}`), ble.ergReady && h('span.green', null, 'ERG ready'), ble.powerOnly && h('span.orange', null, 'power only (no ERG)'), spacer(),
        ble.trainerName && button('Disconnect', () => { ble.forget('trainer'); ble.disconnect('trainer'); app.store.updateProfile({ trainerID: undefined }); })),
      row(h('span', null, `❤️ Heart rate: ${ble.hrName ?? 'none'}`), spacer(), ble.hrName && button('Disconnect', () => { ble.forget('hr'); ble.disconnect('hr'); app.store.updateProfile({ hrID: undefined }); })),
      ble.hrStatus && h('.caption.orange', null, ble.hrStatus),
      ble.statusText && caption(ble.statusText),
      live),
    row(scanButton('trainer', 'Find a Trainer'), scanButton('hr', 'Find a Heart-Rate Monitor'), ble.scanning && muted('Searching…'), spacer(),
      checkbox('Demo mode (simulated trainer, no hardware)', ble.demoMode, (on) => { ble.demoMode = on; app.render(); })),
    ble.devices.map((d) => card(row(h('b', null, d.name || 'Unnamed device'), spacer(),
      button(ble.scanning === 'hr' ? 'Use as HR Monitor' : 'Use as Trainer', () => ble.pick(d.id))))),
    muted('Smart trainer: wake it by pedalling, close any other app connected to it (a trainer accepts one controller), then search. It appears under its own name. Any Bluetooth FTMS smart trainer works; power-only devices work without ERG.'));
}

// ----- Settings

const form = { url: null, user: null, pass: '', ftp: null, secret: '' };
const field = (key, props) => h('input', { type: 'text', ...props, value: form[key] ?? '', onInput: (e) => { form[key] = e.target.value; } });

async function connectToServer() {
  const { sync, store } = app;
  if (!(await sync.connect(form.url ?? '', form.user ?? '', form.pass))) return;
  form.pass = '';
  app.render();
  if (store.profile.syncUploadOK !== undefined) return sync.syncAll({ upload: store.profile.syncUploadOK === true, download: true });
  const answer = (upload) => () => { store.updateProfile({ syncUploadOK: upload }); sync.syncAll({ upload, download: true }); };
  confirmDialog('Upload your existing data?',
    `Copy your ${store.rides.length} saved rides, their .FIT files, FTP history, training plan and settings to this server profile? Anything already on the server is downloaded here too, and for the plan and settings the most recent change wins. You can upload later with Sync Now.`,
    [['Not Now', answer(false)], ['Upload Everything', answer(true), 'primary']]);
}

/** A summitroad://connect link was opened: ask before using it. */
export function offerConnect(link) {
  confirmDialog('Connect to your home server?', `${link.server} as ${link.user}`, [['Cancel'], ['Connect', () => {
    Object.assign(form, { url: link.server, user: link.user, pass: link.password });
    connectToServer();
  }, 'primary']]);
}

async function stravaConnect() {
  const { strava, store, native } = app;
  strava.status = 'Waiting for you to approve in the browser…';
  app.render();
  try {
    strava.athlete = await native.invoke('strava:connect', store.profile.stravaClientID, form.secret);
    strava.connected = true;
    strava.status = 'Connected to Strava.';
    form.secret = '';
  } catch (e) {
    strava.status = e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  }
  app.render();
}

export function settingsView() {
  const { store, sync, strava, updater } = app;
  const p = store.profile;
  form.url ??= p.syncURL ?? '';
  form.user ??= p.syncUser ?? '';
  form.ftp = p.ftp ? String(Math.trunc(p.ftp)) : '';
  const set = (changes) => store.updateProfile(changes);
  const link = (label, url) => button(label, () => app.native.invoke('openExternal', url), { class: 'plain', style: 'color:var(--blue)' });
  return h('.page', null,
    title('Settings'),
    card(h('h3', null, 'Athlete'),
      row(h('span', null, 'FTP (W)'), field('ftp', { class: 'short', placeholder: 'e.g. 210' }), button('Save FTP', () => {
        const v = Number(form.ftp);
        if (v > 50 && v < 600) store.setFTP(v, 'Manual');
      })),
      stepper(`Max heart rate: ${p.maxHR} bpm`, p.maxHR, 120, 220, (v) => set({ maxHR: v })),
      checkbox('Voice coaching cues (spoken)', p.voiceCues, (v) => set({ voiceCues: v })),
      stepper(`Rider + bike weight (for route rides): ${Math.trunc(p.riderWeightKg ?? 80)} kg`, p.riderWeightKg ?? 80, 40, 200, (v) => set({ riderWeightKg: v })),
      checkbox('Wait until I start pedalling before the workout begins', p.waitForPedal ?? true, (v) => set({ waitForPedal: v })),
      checkbox('Count rides with estimated power (imported without a power meter) towards levels', p.countEstimatedPower ?? false, (v) => set({ countEstimatedPower: v })),
      checkbox('Pause automatically when I stop pedalling (resumes when I start again)', p.autoPause ?? true, (v) => set({ autoPause: v }))),

    card(h('h3', null, 'Strava'),
      muted('1. Create an API app (link below). 2. Set “Authorization Callback Domain” to localhost. 3. Paste the Client ID and Secret below and click Connect.'),
      link('Open strava.com/settings/api ↗', 'https://www.strava.com/settings/api'),
      row(h('input', { type: 'text', placeholder: 'Client ID', value: p.stravaClientID, style: 'width:140px', onChange: (e) => set({ stravaClientID: e.target.value.trim() }) }),
        field('secret', { type: 'password', placeholder: 'Client Secret', style: 'width:260px' })),
      row(button('Connect to Strava', stravaConnect),
        strava.connected && button('Disconnect', async () => { await app.native.invoke('strava:disconnect'); Object.assign(strava, { connected: false, athlete: null, status: 'Disconnected.' }); app.render(); }),
        strava.connected && h('span.green', null, `✔ ${strava.athlete || 'Connected'}`)),
      checkbox('Automatically upload rides when finished', p.autoUpload, (v) => set({ autoUpload: v })),
      strava.status && caption(strava.status)),

    card(h('h3', null, 'Home Server (optional)'),
      muted("Keep your rides, FTP history, training plan, settings and .FIT files on your own SummitRoad server (Docker, on your home network) so other machines see them and you can browse them in a browser. Leave this blank to keep everything only on this PC. If you turn on two-factor sign-in on the server, create an app password in the website's Settings and enter that here as the password."),
      row(field('url', { placeholder: 'Server address, e.g. 192.168.1.20:8787', style: 'width:280px' }), field('user', { placeholder: 'Username', style: 'width:130px' }),
        field('pass', { type: 'password', placeholder: 'Password', style: 'width:150px' })),
      row(button(sync.configured ? 'Update Login' : 'Connect', connectToServer, { disabled: sync.busy }),
        sync.configured && [
          button('Sync Now', () => { set({ syncUploadOK: true }); sync.syncAll({ upload: true, download: true }); }, { disabled: sync.busy }),
          link('Open Dashboard', p.syncURL),
          button('Disconnect', () => { Object.assign(form, { url: '', user: '' }); sync.disconnect(); }, { disabled: sync.busy })]),
      sync.status && caption(sync.status),
      sync.configured && sync.serverVersion && caption(`Server version: v${sync.serverVersion}`),
      sync.planConflict && h('.col', null,
        h('.orange', null, 'Your training plan was changed on this PC and on another computer. Nothing has been overwritten. Choose which one to keep:'),
        row(button("Keep the server's plan", () => sync.keepServerPlan()), button("Use this PC's plan", () => sync.useThisPlan())),
        caption("The version you don't pick is kept: on this PC as the previous plan, or on the server in the website's version history.")),
      store.hasPreviousPlan && button('Restore the plan this PC replaced', () => store.restorePreviousPlan()),
      sync.lastSync && caption(`Last sync: ${sync.lastSync.toLocaleString()}`)),

    card(h('h3', null, 'Software Update'),
      muted(`Installed version: v${app.info.version}`),
      row(button('Check for Updates', () => app.checkForUpdate(false), { disabled: updater.busy }),
        updater.available && [
          button(`Install v${updater.available.version} and Restart`, async () => {
            Object.assign(updater, { busy: true, status: `Downloading v${updater.available.version}…` });
            app.render();
            try { await app.native.invoke('update:install', updater.available.url); }
            catch (e) { Object.assign(updater, { busy: false, status: e.message }); app.render(); }
          }, { class: 'purple', disabled: updater.busy }),
          link('Release notes', updater.available.page)]),
      updater.status && caption(updater.status)),

    card(h('h3', null, 'Data'),
      muted('Rides, plan and .FIT files are stored in your AppData\\Roaming\\SummitTrainer folder.'),
      button('Open Data Folder', () => app.native.invoke('openFolder', '')),
      button('Open .FIT Folder', () => app.native.invoke('openFolder', 'fit')),
      button('Delete Training Plan', () => confirmDialog('Are you sure you want to delete your training plan?', 'Planned workouts are removed. Your ride history and FTP are kept.',
        [['Cancel'], ['Delete Plan', () => store.setPlan(null), 'destructive']]), { class: 'destructive', disabled: !store.plan })));
}
