// Runs two "PCs" against the real home server in ../server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/core/store.js';
import { SyncClient, parseConnectLink } from '../src/core/sync.js';
import { makeWorkout } from '../src/core/workouts.js';
import { generatePlan, defaultQuestionnaire } from '../src/core/plan.js';
import { memoryFS, ride } from './fixtures.js';
import { gpx } from './gpx.js';

const server = fileURLToPath(new URL('../../server/server.py', import.meta.url));
const port = 18000 + Math.floor(Math.random() * 1000);

const http = async ({ method, url, headers, body }) => {
  const res = await fetch(url, { method, headers, body });
  return { status: res.status, text: await res.text() };
};
async function pc(name) {
  const store = new Store(memoryFS());
  await store.load();
  const values = new Map();
  const sync = new SyncClient({ store, http, deviceName: name, secrets: { get: async (k) => values.get(k), set: async (k, v) => values.set(k, v), delete: async (k) => values.delete(k) } });
  await sync.init();
  return { store, sync };
}

const skip = process.platform === 'win32' && 'the home server needs Linux or macOS';
test('two PCs share rides, plan, settings, FTP and routes, and conflicts are not overwritten', { skip }, async (t) => {
  const data = await mkdtemp(path.join(os.tmpdir(), 'summit-server-'));
  const env = { ...process.env, SUMMITROAD_DATA: data, SUMMITROAD_PORT: String(port), SUMMITROAD_USER: 'tester', SUMMITROAD_PASSWORD: 'test-password-123' };
  const proc = spawn('python3', ['-I', server], { env, stdio: 'ignore' });
  t.after(async () => { proc.kill(); await rm(data, { recursive: true, force: true }); });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }

  const a = await pc('A'), b = await pc('B');
  a.store.setFTP(240, 'Manual');
  a.store.setPlan(generatePlan(defaultQuestionnaire(), 240));
  a.store.updateProfile({ maxHR: 190 });
  a.store.saveRide(ride(makeWorkout('tempo', 1, 240)));
  await a.store.importRoute(gpx(), 'Big Hill (v2)');
  await a.store.flush();

  for (const p of [a, b]) assert.ok(await p.sync.connect(`127.0.0.1:${port}`, 'tester', 'test-password-123'), p.sync.status);
  await a.sync.syncAll({ upload: true, download: true });
  await b.sync.syncAll({ upload: true, download: true });
  await b.store.flush();
  assert.equal(b.store.rides.length, 1, b.sync.status);
  assert.equal(b.store.profile.ftp, 240);
  assert.equal(b.store.profile.maxHR, 190);
  assert.equal(b.store.plan?.workouts.length, a.store.plan.workouts.length, b.sync.status);
  assert.equal(b.store.routes[0]?.name, 'Big Hill (v2)', b.sync.status);

  // Both change the plan: B must be asked, not overwritten.
  a.store.setPlan({ ...a.store.plan, levelAdjust: 1 });
  await a.sync.syncAll({ upload: true, download: true });
  b.store.setPlan({ ...b.store.plan, levelAdjust: -1 });
  await b.sync.syncAll({ upload: true, download: true });
  assert.ok(b.sync.planConflict);
  assert.equal(b.store.plan.levelAdjust, -1);
  await b.sync.keepServerPlan();
  assert.equal(b.store.plan.levelAdjust, 1);

  // Deleting on one removes it from the other.
  a.sync.attach();
  a.store.deleteRide(a.store.rides[0]);
  await new Promise((r) => setTimeout(r, 500));
  await b.sync.syncAll({ upload: true, download: true });
  assert.equal(b.store.rides.length, 0, b.sync.status);

  assert.equal(await b.sync.connect(`127.0.0.1:${port}`, 'tester', 'wrong'), false);
});

test('connect links', () => {
  assert.deepEqual(parseConnectLink('summitroad://connect?server=http%3A%2F%2Fpi%3A8787&user=k&password=abc'), { server: 'http://pi:8787', user: 'k', password: 'abc' });
  assert.equal(parseConnectLink('https://connect?server=x'), null);
});
