// The app's shared services and actions (AppState in AppState.swift).
import { Store } from '../core/store.js';
import { SyncClient } from '../core/sync.js';
import { RideSession } from '../core/session.js';
import { feedback as makeFeedback } from '../core/scoring.js';
import { assessPlan } from '../core/plan.js';
import { estimatedSeconds } from '../core/route.js';
import { segment, uuid, isoDate, isTest, kindTitle } from '../core/models.js';
import { BLE } from './ble.js';

const native = window.native;

const fs = {
  readText: (name) => native.invoke('fs:readText', name),
  write: (name, content) => native.invoke('fs:write', name, content),
  remove: (name) => native.invoke('fs:remove', name),
  list: (dir) => native.invoke('fs:list', dir),
};
const secrets = {
  get: (k) => native.invoke('secret:get', k),
  set: (k, v) => native.invoke('secret:set', k, v),
  delete: (k) => native.invoke('secret:delete', k),
};
const http = async (request) => {
  const res = await native.invoke('http', request);
  if (res.error) throw new Error(res.error);
  return res;
};

export const app = {
  native,
  info: { version: 'dev', env: {} },
  store: new Store(fs),
  ble: null,
  sync: null,
  strava: { connected: false, athlete: null, status: '' },
  updater: { status: '', available: null, busy: false },
  session: null,
  review: null,
  uploadMessage: '',
  pendingConnect: null,
  tab: 'calendar',
  render: () => {},

  async start() {
    this.info = await native.invoke('info');
    this.ble = new BLE(native);
    this.sync = new SyncClient({ store: this.store, http, secrets, deviceName: this.info.deviceName });
    await this.store.load();
    await this.sync.init();
    this.sync.attach();
    this.sync.isRiding = () => !!this.session;
    this.strava.connected = await native.invoke('strava:connected');
    this.ble.onRemember = (kind, id) => this.store.updateProfile(kind === 'hr' ? { hrID: id } : { trainerID: id });
  },

  startWorkout(workout, planned, intensity = 1) {
    if (this.session) return;
    const { profile } = this.store;
    this.beginRide(workout, { workout, planned, ftp: isTest(workout.kind) ? workout.ftp : (profile.ftp ?? workout.ftp) }, intensity);
  },

  /** A simulated route ride: the trainer's resistance follows the road's gradient. */
  startRoute(ride, effort = 0.65) {
    if (this.session) return;
    const ftp = this.store.profile.ftp ?? 200;
    const estimate = estimatedSeconds(ride.route, ride.startM, ride.endM, ftp * effort, ride.mass);
    const workout = {
      id: uuid(), name: `${ride.route.name} · ${((ride.endM - ride.startM) / 1000).toFixed(1)} km`, kind: 'adhoc', ftp,
      segments: [segment({ label: 'Route', seconds: Math.max(60, Math.trunc(estimate)), startPct: 0, kind: 'endurance', erg: false })],
      note: "Simulated ride: the trainer's resistance follows the road's gradient, so your effort decides your speed.",
    };
    this.beginRide(workout, { workout, ftp }, 1, ride);
  },

  beginRide(workout, options, intensity, route) {
    const { profile } = this.store;
    const s = new RideSession({ ...options, ble: this.ble, maxHR: profile.maxHR, voice: profile.voiceCues, speak: (text) => {
      const u = new SpeechSynthesisUtterance(text);
      speechSynthesis.speak(u);
    } });
    Object.assign(s, { route, intensityScale: intensity, waitForPedal: profile.waitForPedal ?? true, autoPause: profile.autoPause ?? true });
    s.onFinish = (summary) => this.finishRide(summary, workout);
    this.ble.stopScan();
    this.session = s;
    native.send('keepAwake', true);
    this.render();
  },

  discardSession() {
    if (this.session) {
      this.session.onFinish = null;
      this.session.end();
    }
    this.leaveRide();
    this.render();
  },

  leaveRide() {
    this.session = null;
    speechSynthesis.cancel();
    native.send('keepAwake', false);
  },

  finishRide(r, workout) {
    const { store } = this;
    r.feedback = makeFeedback(r, workout, store.profile.maxHR, store.profile.ftp);
    const plan = store.plan;
    const i = plan?.workouts.findIndex((w) => w.id === r.plannedID) ?? -1;
    if (i >= 0 && r.durationSeconds > 120) {
      const next = structuredClone(plan);
      Object.assign(next.workouts[i], { completedDate: isoDate(), completedScore: r.score?.total });
      if (!isTest(workout.kind)) {
        const advice = assessPlan(next, [r, ...store.rides]);
        next.levelAdjust = Math.max(-2, Math.min(2, next.levelAdjust + advice.levelDelta));
        r.feedback.push(`${advice.headline}. ${advice.detail}`);
        if (advice.retest) r.feedback.push('Recommendation: schedule an FTP test within the next week.');
      }
      store.setPlan(next);
    }
    if (r.durationSeconds > 120) store.saveRide(r);
    this.leaveRide();
    this.review = r;
    this.uploadMessage = '';
    this.render();
    if (r.durationSeconds > 120 && store.profile.autoUpload && this.strava.connected) store.flush().then(() => this.uploadToStrava(r));
  },

  applyFTP(ftp, ride) { this.store.setFTP(ftp, kindTitle(ride.workoutKind)); },

  async uploadToStrava(ride) {
    this.uploadMessage = 'Uploading to Strava…';
    this.render();
    try {
      await this.store.flush();
      const description = `SummitRoad · ${ride.workoutName} · NP ${Math.trunc(ride.np)} W · TSS ${Math.trunc(ride.tss)}${ride.score ? ` · Score ${Math.trunc(ride.score.total)}` : ''}`;
      const id = await native.invoke('strava:upload', { rideID: ride.id, name: ride.workoutName, description, virtual: ride.samples.some((s) => s.lat != null) });
      const updated = { ...ride, stravaID: id };
      this.store.saveRide(updated);
      if (this.review?.id === ride.id) this.review = updated;
      this.uploadMessage = 'Uploaded to Strava.';
    } catch (e) {
      this.uploadMessage = e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
    }
    this.render();
  },

  async checkForUpdate(silent) {
    if (this.updater.busy) return;
    this.updater.busy = true;
    if (!silent) { this.updater.status = 'Checking for updates…'; this.render(); }
    const r = await native.invoke('update:check');
    this.updater.busy = false;
    this.updater.available = r.available ?? null;
    this.updater.status = !silent || r.available ? r.status : '';
    this.render();
  },
};
