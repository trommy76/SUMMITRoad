// Port of Sync.swift. `http(request)` -> { status, text }; `secrets` holds the server password.
import { encodeFIT } from './fit.js';

const PASSWORD = 'sync.password';
const ID_RE = /^[0-9a-fA-F-]{36}$/; // ids from the server become file names, so only accept UUIDs

export function normalizeServer(raw) {
  let s = raw.trim();
  if (!s) return s;
  if (!s.includes('://')) s = `http://${s}`;
  return s.replace(/\/+$/, '');
}
const basic = (user, password) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))}`;

export class SyncClient {
  status = ''; busy = false; lastSync; serverVersion; planConflict = false; hasPassword = false;
  isRiding = () => false;
  onChange = () => {};
  #lastAutoPull = 0; #settingsTimer;

  constructor({ store, http, secrets, deviceName }) {
    Object.assign(this, { store, http, secrets, deviceName });
  }

  async init() { this.hasPassword = !!(await this.secrets.get(PASSWORD)); }

  get configured() { return !!(this.store.profile.syncURL && this.store.profile.syncUser && this.hasPassword); }
  #status(text) { this.status = text; this.onChange(); }
  #failed(e) { this.#status(`Sync failed: ${e.message}`); }

  async #send(method, path, { body, type = 'application/json', base, auth } = {}) {
    base ??= this.store.profile.syncURL;
    if (!base) throw new Error('Sync is not set up.');
    if (!auth) {
      const password = await this.secrets.get(PASSWORD);
      if (!this.store.profile.syncUser || !password) throw new Error('Sync is not set up.');
      auth = basic(this.store.profile.syncUser, password);
    }
    const headers = { Authorization: auth, 'X-Requested-With': 'SummitRoad' };
    if (body !== undefined) headers['Content-Type'] = type;
    const res = await this.http({ method, url: `${base}/${path}`, headers, body });
    if (res.status === 401) throw new Error("The server rejected the username or password. If two-factor sign-in is on, use an app password from the website's Settings page instead of your normal password.");
    return res;
  }
  #expect(res, ok = res.status >= 200 && res.status < 300) {
    if (!ok) throw new Error(`Server error ${res.status}.`);
    return res;
  }

  async connect(urlString, user, password) {
    const base = normalizeServer(urlString), u = user.trim();
    if (!URL.canParse(base) || !/^https?:/i.test(base) || !u || !password) {
      this.#status('Enter the server address, username and password.');
      return false;
    }
    this.busy = true;
    this.#status('Connecting…');
    try {
      const res = await this.#send('GET', 'api/ping', { base, auth: basic(u, password) });
      this.#expect(res, res.status === 200);
      this.#readVersion(res.text);
      await this.secrets.set(PASSWORD, password);
      this.hasPassword = true;
      this.store.updateProfile({ syncURL: base, syncUser: u });
      this.#status(`Connected as ${u}${this.serverVersion ? ` (server v${this.serverVersion})` : ''}.`);
      return true;
    } catch (e) {
      this.#status(`Could not connect: ${e.message}`);
      return false;
    } finally {
      this.busy = false;
      this.onChange();
    }
  }

  async disconnect() {
    this.store.updateProfile({ syncURL: undefined, syncUser: undefined, syncUploadOK: undefined });
    await this.secrets.delete(PASSWORD);
    this.hasPassword = false;
    this.planConflict = false;
    this.#status('Sync turned off. Your local data is untouched.');
  }

  // ----- Automatic hooks

  attach() {
    Object.assign(this.store.hooks, {
      rideSaved: (r) => this.configured && this.#pushRide(r),
      rideDeleted: (id) => this.configured && this.#send('DELETE', `api/rides/${id}`).catch((e) => this.#failed(e)),
      routeSaved: (n) => this.configured && this.#pushRoute(n),
      routeDeleted: (n) => this.configured && this.#send('DELETE', `api/routes/${encodeURIComponent(n)}`).catch((e) => this.#failed(e)),
      ftpAdded: (e) => this.configured && this.#pushFTP(e),
      planChanged: () => this.configured && this.#pushPlan(),
      settingsChanged: () => {
        if (!this.configured) return;
        clearTimeout(this.#settingsTimer); // wait a moment so repeated clicks on a stepper send one update
        this.#settingsTimer = setTimeout(() => this.#pushSettings(), 1500);
      },
    });
  }

  async autoSync() {
    if (!this.configured) return;
    this.#lastAutoPull = Date.now();
    await this.syncAll({ upload: this.store.profile.syncUploadOK === true, download: true, quiet: true });
  }
  /** Skipped during a ride so the plan never changes underneath you. */
  async backgroundPull(minGapMs = 0) {
    if (!this.configured || this.busy || this.isRiding() || Date.now() - this.#lastAutoPull < minGapMs) return;
    await this.autoSync();
  }

  #readVersion(text) {
    try { this.serverVersion = JSON.parse(text).server; } catch { this.serverVersion = undefined; }
  }

  // ----- Push

  async #pushRide(r) {
    try {
      const res = await this.#send('PUT', `api/rides/${r.id}`, { body: JSON.stringify(r) });
      if (res.status === 410) { this.store.deleteRide(r, { fromSync: true }); return false; } // deleted elsewhere
      this.#expect(res);
      this.#expect(await this.#send('PUT', `api/rides/${r.id}/fit`, { body: encodeFIT(r), type: 'application/octet-stream' }));
      return true;
    } catch (e) { this.#failed(e); return false; }
  }
  async #pushRoute(name) {
    try {
      const gpx = await this.store.fs.readText(`routes/${name}.gpx`);
      this.#expect(await this.#send('PUT', `api/routes/${encodeURIComponent(name)}`, { body: gpx, type: 'application/gpx+xml' }));
      return true;
    } catch (e) { this.#failed(e); return false; }
  }
  async #pushFTP(entry) {
    try {
      this.#expect(await this.#send('PUT', `api/ftp/${entry.id}`, { body: JSON.stringify(entry) }));
      return true;
    } catch (e) { this.#failed(e); return false; }
  }

  // ----- Full sync

  async syncAll({ upload, download, quiet = false }) {
    if (!this.configured || this.busy) return;
    this.busy = true;
    if (!quiet) this.#status('Syncing…');
    const n = { up: 0, down: 0, removed: 0, failed: 0 };
    try {
      const ping = await this.#send('GET', 'api/ping');
      if (ping.status === 200) this.#readVersion(ping.text);
      const remote = JSON.parse(this.#expect(await this.#send('GET', 'api/rides')).text);
      const active = new Set(remote.filter((r) => !r.deleted && ID_RE.test(r.id)).map((r) => r.id.toUpperCase()));
      const deleted = new Set(remote.filter((r) => r.deleted).map((r) => r.id.toUpperCase()));

      for (const r of [...this.store.rides]) {
        const id = r.id.toUpperCase();
        if (deleted.has(id)) {
          if (download) { this.store.deleteRide(r, { fromSync: true }); n.removed++; }
        } else if (upload && !active.has(id)) {
          if (await this.#pushRide(r)) n.up++; else n.failed++;
        }
      }
      if (download) {
        const local = new Set(this.store.rides.map((r) => r.id.toUpperCase()));
        for (const id of active) {
          if (local.has(id)) continue;
          const res = await this.#send('GET', `api/rides/${id}`);
          let ride;
          try { ride = res.status === 200 ? JSON.parse(res.text) : undefined; } catch { /* counted as failed */ }
          if (ride?.id?.toUpperCase() === id && Array.isArray(ride.samples)) {
            this.store.saveRide({ ...ride, id }, { fromSync: true });
            n.down++;
          } else n.failed++;
        }
      }
      await this.#syncFTP(upload, download, n);
      await this.#syncRoutes(upload, download, n);
      const notes = await this.#syncDocs(upload, download);
      this.lastSync = new Date();
      const parts = [];
      if (n.up) parts.push(`uploaded ${n.up}`);
      if (n.down) parts.push(`downloaded ${n.down}`);
      if (n.removed) parts.push(`removed ${n.removed} deleted`);
      if (n.failed) parts.push(`${n.failed} failed`);
      parts.push(...notes);
      if (!quiet || parts.length) this.status = `Sync complete: ${parts.length ? `${parts.join(', ')}.` : 'everything is up to date.'}`;
    } catch (e) {
      this.status = `Sync failed: ${e.message}`;
    } finally {
      this.busy = false;
      this.onChange();
    }
  }

  // ----- Plan and settings: versioned documents (see Sync.swift for the conflict rules)

  async #fetchDoc(name) {
    const res = await this.#send('GET', `api/docs/${name}`);
    if (res.status === 404) return null;
    return JSON.parse(this.#expect(res, res.status === 200).text);
  }
  /** Returns the new revision, or null on a conflict. */
  async #putDoc(name, { updated = Date.now() / 1000, data, baseRev, force = false }) {
    const body = JSON.stringify({ updated, deleted: !data, data: data ?? undefined, baseRev, force, device: this.deviceName });
    const res = await this.#send('PUT', `api/docs/${name}`, { body });
    if (res.status === 409) return null;
    this.#expect(res);
    try { return JSON.parse(res.text).rev ?? baseRev + 1; } catch { return baseRev + 1; }
  }

  get #settings() {
    const { maxHR, voiceCues, autoUpload } = this.store.profile;
    return { maxHR, voiceCues, autoUpload };
  }

  async #sendPlan(baseRev, { force = false, updated = this.store.profile.planUpdatedAt ?? Date.now() / 1000 } = {}) {
    const count = this.store.planChangeCount;
    const rev = await this.#putDoc('plan', { updated, data: this.store.plan, baseRev, force });
    if (rev != null) this.store.markPlanPushed(rev, count);
    return rev != null;
  }
  async #sendSettings(baseRev, force = false) {
    const count = this.store.settingsChangeCount;
    const rev = await this.#putDoc('settings', { updated: this.store.profile.settingsUpdatedAt ?? Date.now() / 1000, data: this.#settings, baseRev, force });
    if (rev != null) this.store.markSettingsPushed(rev, count);
    return rev != null;
  }

  async #pushPlan() {
    try {
      this.planConflict = !(await this.#sendPlan(this.store.profile.planRev ?? 0));
      if (this.planConflict) this.status = 'Your training plan was also changed on another computer. Nothing was overwritten. Open Settings > Home Server to choose which to keep.';
      this.onChange();
    } catch (e) { this.#failed(e); }
  }
  async #pushSettings() {
    try {
      if (!(await this.#sendSettings(this.store.profile.settingsRev ?? 0))) await this.#syncDocs(false, true);
    } catch (e) { this.#failed(e); }
  }

  async keepServerPlan() {
    try {
      const r = await this.#fetchDoc('plan');
      if (!r) return;
      this.store.applyRemotePlan(r.deleted ? null : r.data, r.rev ?? 1, r.updated);
      this.planConflict = false;
      this.#status("Using the server's plan. The version on this PC was kept: Settings > Home Server > Restore the plan this PC replaced.");
    } catch (e) { this.#failed(e); }
  }
  async useThisPlan() {
    try {
      if (await this.#sendPlan(this.store.profile.planRev ?? 0, { force: true, updated: Date.now() / 1000 })) {
        this.planConflict = false;
        this.#status("This PC's plan is now the server's plan. The other version is in the website's version history.");
      }
    } catch (e) { this.#failed(e); }
  }

  async #syncDocs(upload, download) {
    const notes = [];
    const { store } = this;
    try {
      const remotePlan = await this.#fetchDoc('plan');
      const planDirty = store.planIsDirty;
      const planRev = store.profile.planRev ?? 0;
      if (remotePlan) {
        const rev = remotePlan.rev ?? 1;
        if (rev === planRev) {
          this.planConflict = false;
          if (planDirty) {
            if (await this.#sendPlan(planRev)) notes.push('training plan uploaded');
            else this.planConflict = true;
          }
        } else if (!planDirty) {
          this.planConflict = false;
          if (download) {
            store.applyRemotePlan(remotePlan.deleted ? null : remotePlan.data, rev, remotePlan.updated);
            notes.push('training plan updated from the server');
          }
        } else {
          this.planConflict = true;
          notes.push('plan conflict: choose which to keep in Settings');
        }
      } else if (store.plan && (planDirty || upload)) {
        if (await this.#sendPlan(0)) notes.push('training plan uploaded');
      }

      const remote = await this.#fetchDoc('settings');
      const dirty = store.settingsIsDirty;
      const localRev = store.profile.settingsRev ?? 0;
      if (remote) {
        const rev = remote.rev ?? 1;
        const take = () => {
          if (!download || !remote.data) return;
          store.applyRemoteSettings(remote.data, rev, remote.updated);
          notes.push('settings updated from the server');
        };
        if (rev === localRev) { if (dirty) await this.#sendSettings(localRev); }
        else if (!dirty) take();
        else if ((store.profile.settingsUpdatedAt ?? 0) > remote.updated) await this.#sendSettings(localRev, true);
        else take();
      } else if (dirty || upload) await this.#sendSettings(0);
    } catch (e) { this.status = `Sync failed: ${e.message}`; }
    return notes;
  }

  async #syncRoutes(upload, download, n) {
    const res = await this.#send('GET', 'api/routes');
    if (res.status !== 200) return; // an older server without routes
    const remote = JSON.parse(res.text);
    const active = new Set(remote.filter((r) => !r.deleted).map((r) => r.name));
    const gone = new Set(remote.filter((r) => r.deleted).map((r) => r.name));
    const local = new Set(this.store.routes.map((r) => r.name));
    let changed = false;
    for (const name of local) {
      if (gone.has(name)) {
        if (download) { await this.store.removeRouteFile(name); n.removed++; changed = true; }
      } else if (upload && !active.has(name) && (await this.#pushRoute(name))) n.up++;
    }
    if (download) {
      for (const name of active) {
        if (local.has(name)) continue;
        const r = await this.#send('GET', `api/routes/${encodeURIComponent(name)}`);
        if (r.status === 200 && (await this.store.saveDownloadedRoute(name, r.text))) { n.down++; changed = true; }
      }
    }
    if (changed) await this.store.reloadRoutes();
  }

  async #syncFTP(upload, download, n) {
    const res = await this.#send('GET', 'api/ftp');
    const remote = JSON.parse(this.#expect(res, res.status === 200).text);
    const remoteIDs = new Set(remote.map((e) => e.id.toUpperCase()));
    const localIDs = new Set(this.store.profile.ftpHistory.map((e) => e.id.toUpperCase()));
    if (upload) {
      for (const e of this.store.profile.ftpHistory) {
        if (!remoteIDs.has(e.id.toUpperCase()) && (await this.#pushFTP(e))) n.up++;
      }
    }
    if (!download) return;
    const missing = remote.filter((e) => !localIDs.has(e.id.toUpperCase()));
    if (!missing.length) return;
    const history = [...this.store.profile.ftpHistory, ...missing].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const latest = history.at(-1);
    const changes = { ftpHistory: history };
    if (!this.store.profile.ftpDate || Date.parse(this.store.profile.ftpDate) < Date.parse(latest.date)) Object.assign(changes, { ftp: latest.ftp, ftpDate: latest.date });
    this.store.updateProfile(changes);
    n.down += missing.length;
  }
}

/** summitroad://connect?server=…&user=…&password=… (the server website's "Connect an app" link). */
export function parseConnectLink(text) {
  let u;
  try { u = new URL(text); } catch { return null; }
  if (u.protocol !== 'summitroad:' || u.host.toLowerCase() !== 'connect') return null;
  const get = (k) => u.searchParams.get(k) ?? '';
  const link = { server: get('server').trim(), user: get('user').trim(), password: get('password') };
  return link.server && link.user && link.password ? link : null;
}
