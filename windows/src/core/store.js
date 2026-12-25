// Port of the Store class in AppState.swift. `fs` reads and writes files relative to the data folder.
import { uuid, isoDate } from './models.js';
import { routeFromGPX, cleanRouteName } from './route.js';
import { encodeFIT } from './fit.js';
import { rideFromFile } from './import.js';

export const defaultProfile = () => ({ maxHR: 185, voiceCues: false, autoUpload: false, ftpHistory: [], stravaClientID: '' });
const byDateDesc = (a, b) => Date.parse(b.date) - Date.parse(a.date);
const SHARED_SETTINGS = ['maxHR', 'voiceCues', 'autoUpload'];

export class Store {
  profile = defaultProfile();
  plan = null;
  rides = [];
  routes = [];
  hasPreviousPlan = false;
  planChangeCount = 0;
  settingsChangeCount = 0;
  hooks = {}; // rideSaved, rideDeleted, routeSaved, routeDeleted, ftpAdded, planChanged, settingsChanged
  onChange = () => {};
  #queue = Promise.resolve();

  constructor(fs) { this.fs = fs; }

  async load() {
    const json = async (name) => {
      const text = await this.fs.readText(name);
      if (text == null) return undefined;
      try { return JSON.parse(text); } catch { return undefined; }
    };
    const p = await json('profile.json');
    if (p) this.profile = { ...defaultProfile(), ...p };
    this.plan = (await json('plan.json')) ?? null;
    const rides = [];
    for (const f of await this.fs.list('rides')) {
      if (!f.endsWith('.json')) continue;
      const r = await json(`rides/${f}`);
      if (r?.id && Array.isArray(r.samples)) rides.push(r);
    }
    this.rides = rides.sort(byDateDesc);
    await this.reloadRoutes();
    this.hasPreviousPlan = (await this.fs.readText('plan.previous.json')) != null;
  }

  /** Writes happen one at a time and in the order they were asked for. */
  #enqueue(job) {
    this.#queue = this.#queue.then(job).catch((e) => this.onError?.(e));
    return this.#queue;
  }
  flush() { return this.#queue; }
  #write(name, value) {
    const text = typeof value === 'string' || value instanceof Uint8Array ? value : JSON.stringify(value);
    return this.#enqueue(() => this.fs.write(name, text));
  }
  #remove(name) { return this.#enqueue(() => this.fs.remove(name)); }
  #saveProfile() { this.#write('profile.json', this.profile); this.onChange(); }

  // ----- Profile

  updateProfile(changes) {
    const synced = SHARED_SETTINGS.some((k) => k in changes && changes[k] !== this.profile[k]);
    this.profile = { ...this.profile, ...changes };
    if (synced) {
      this.profile.settingsUpdatedAt = Date.now() / 1000;
      this.profile.settingsDirty = true;
      this.settingsChangeCount++;
      this.hooks.settingsChanged?.();
    }
    this.#saveProfile();
  }

  setFTP(ftp, method) {
    const entry = { id: uuid(), date: isoDate(), ftp, method };
    this.updateProfile({ ftp, ftpDate: entry.date, ftpHistory: [...this.profile.ftpHistory, entry] });
    this.hooks.ftpAdded?.(entry);
  }

  // ----- Plan

  get planIsDirty() { return this.profile.planDirty ?? (this.profile.planRev == null && this.profile.planUpdatedAt != null); }
  get settingsIsDirty() { return this.profile.settingsDirty ?? (this.profile.settingsRev == null && this.profile.settingsUpdatedAt != null); }

  #storePlan(plan) {
    this.plan = plan;
    if (plan) this.#write('plan.json', plan); else this.#remove('plan.json');
  }

  setPlan(plan) {
    this.#storePlan(plan);
    Object.assign(this.profile, { planUpdatedAt: Date.now() / 1000, planDirty: true });
    this.planChangeCount++;
    this.#saveProfile();
    this.hooks.planChanged?.();
  }

  /** Adopt the server's plan. Unsent local changes are kept as the "previous plan" so nothing is lost. */
  applyRemotePlan(plan, rev, updated) {
    if (this.plan && this.planIsDirty) {
      this.#write('plan.previous.json', this.plan);
      this.hasPreviousPlan = true;
    }
    this.#storePlan(plan);
    Object.assign(this.profile, { planRev: rev, planUpdatedAt: updated, planDirty: false });
    this.#saveProfile();
  }
  markPlanPushed(rev, changeCount) {
    this.profile.planRev = rev;
    if (this.planChangeCount === changeCount) this.profile.planDirty = false;
    this.#saveProfile();
  }
  applyRemoteSettings({ maxHR, voiceCues, autoUpload }, rev, updated) {
    Object.assign(this.profile, { maxHR, voiceCues, autoUpload, settingsRev: rev, settingsUpdatedAt: updated, settingsDirty: false });
    this.#saveProfile();
  }
  markSettingsPushed(rev, changeCount) {
    this.profile.settingsRev = rev;
    if (this.settingsChangeCount === changeCount) this.profile.settingsDirty = false;
    this.#saveProfile();
  }
  async restorePreviousPlan() {
    const text = await this.fs.readText('plan.previous.json');
    if (text == null) return;
    this.hasPreviousPlan = false;
    this.#remove('plan.previous.json');
    this.setPlan(JSON.parse(text));
  }

  // ----- Rides

  saveRide(ride, { fromSync = false } = {}) {
    const i = this.rides.findIndex((r) => r.id === ride.id);
    if (i >= 0) this.rides[i] = ride; else this.rides.unshift(ride);
    this.rides.sort(byDateDesc);
    this.#write(`rides/${ride.id}.json`, ride);
    this.#write(`fit/${ride.id}.fit`, encodeFIT(ride));
    if (!fromSync) this.#enqueue(() => { this.hooks.rideSaved?.(ride); });
    this.onChange();
  }

  deleteRide(ride, { fromSync = false } = {}) {
    this.rides = this.rides.filter((r) => r.id !== ride.id);
    this.#remove(`rides/${ride.id}.json`);
    this.#remove(`fit/${ride.id}.fit`);
    this.#remove(`cards/${ride.id}.png`);
    if (!fromSync) this.hooks.rideDeleted?.(ride.id);
    this.onChange();
  }

  get levelRides() {
    return this.profile.countEstimatedPower ? this.rides : this.rides.filter((r) => !r.estimatedPower);
  }

  /** files: [{ name, bytes }]. Returns a one-line summary for the user. */
  async importRides(files) {
    let added = 0, duplicates = 0;
    const failures = [];
    for (const f of files) {
      try {
        const r = await rideFromFile(f.name, f.bytes, this.profile.ftp ?? 0, this.profile.riderWeightKg ?? 80);
        if (this.rides.some((x) => Math.abs(Date.parse(x.date) - Date.parse(r.date)) < 60000 && Math.abs(x.durationSeconds - r.durationSeconds) < 120)) {
          duplicates++;
          continue;
        }
        this.saveRide(r);
        added++;
      } catch (e) {
        failures.push(`${f.name}: ${e.message}`);
      }
    }
    const parts = [`Imported ${added} ride${added === 1 ? '' : 's'}`];
    if (duplicates) parts.push(`${duplicates} already in your history`);
    if (failures.length) parts.push(`skipped ${failures.join('; ')}`);
    return `${parts.join(' · ')}.`;
  }

  // ----- Routes

  async reloadRoutes() {
    const routes = [];
    for (const f of await this.fs.list('routes')) {
      if (!f.toLowerCase().endsWith('.gpx')) continue;
      try {
        const text = await this.fs.readText(`routes/${f}`);
        routes.push(routeFromGPX(text, f.slice(0, -4)));
      } catch { /* not a usable GPX file */ }
    }
    this.routes = routes.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    this.onChange();
  }

  /** Validates a GPX file and copies it into the routes folder. Throws if it isn't usable. */
  async importRoute(text, name) {
    const clean = cleanRouteName(name);
    routeFromGPX(text, clean);
    await this.#write(`routes/${clean}.gpx`, text);
    await this.reloadRoutes();
    this.hooks.routeSaved?.(clean);
  }
  async deleteRoute(name) {
    await this.#remove(`routes/${name}.gpx`);
    await this.reloadRoutes();
    this.hooks.routeDeleted?.(name);
  }
  async saveDownloadedRoute(name, text) {
    if (name !== cleanRouteName(name)) return false; // never let a server pick a path
    try { routeFromGPX(text, name); } catch { return false; }
    await this.#write(`routes/${name}.gpx`, text);
    return true;
  }
  removeRouteFile(name) { return this.#remove(`routes/${name}.gpx`); }
}
