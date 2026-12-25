import test from 'node:test';
import assert from 'node:assert/strict';
import { ride, fakeBLE, noTimers, memoryFS } from './fixtures.js';
import { makeWorkout, rampTest, ADHOC } from '../src/core/workouts.js';
import { generatePlan, defaultQuestionnaire, postpone, nextWorkout } from '../src/core/plan.js';
import { totalSeconds, formatTime, isoDate } from '../src/core/models.js';
import { encodeFIT, decodeFIT, crc16 } from '../src/core/fit.js';
import { routeFromGPX, totalDistance, sampleAt, speed, endDistance, estimatedSeconds, cleanRouteName } from '../src/core/route.js';
import { parseXML } from '../src/core/xml.js';
import { rideFromFile } from '../src/core/import.js';
import { levels } from '../src/core/levels.js';
import { RideSession } from '../src/core/session.js';
import { Store } from '../src/core/store.js';
import { parseIndoorBike, parseCyclingPower, parseHeartRate, commands } from '../src/core/ble-parse.js';
import { gpx } from './gpx.js';

test('workouts build for every level and every ad-hoc option', () => {
  for (const kind of ['endurance', 'tempo', 'sweetSpot', 'threshold', 'overUnder', 'vo2', 'vo2OnOff', 'ftpRamp', 'ftp20']) {
    for (let level = 1; level <= 8; level++) assert.ok(totalSeconds(makeWorkout(kind, level, 220)) > 0);
  }
  for (const a of ADHOC) for (const [, v] of a.options) assert.ok(a.build(220, v).segments.every((s) => s.seconds > 0), a.id);
});

test('a ride at target power scores highly and records every second', () => {
  const w = makeWorkout('sweetSpot', 1, 220);
  const r = ride(w);
  assert.equal(r.durationSeconds, totalSeconds(w));
  assert.ok(r.score.total > 90, `score ${r.score.total}`);
  assert.match(r.date, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
});

test('ramp test ends on failure and works out FTP', () => {
  const r = ride(rampTest(200), { power: 200 });
  assert.equal(r.ftpResult, 150);
});

test('auto-pause after five stopped seconds', () => {
  const ble = fakeBLE({ power: 0, cadence: 0 });
  const s = new RideSession({ workout: makeWorkout('tempo', 1, 220), ble, ftp: 220, maxHR: 185, voice: false, timers: noTimers });
  s.begin();
  for (let i = 0; i < 6; i++) s.tick();
  assert.equal(s.state, 'paused');
  assert.equal(s.samples.length, 4);
});

test('plan fills the chosen days, and postponing keeps it ordered', () => {
  const plan = generatePlan(defaultQuestionnaire(), 220);
  assert.ok(plan.workouts.length > 30);
  assert.ok(plan.workouts.every((w) => [2, 4, 6, 7].includes(new Date(w.date).getDay() + 1)));
  assert.equal(plan.workouts.at(-1).week, 12);
  const moved = postpone(plan, plan.workouts[0].id, 3, false);
  assert.deepEqual(moved.workouts.map((w) => w.date), [...moved.workouts.map((w) => w.date)].sort());
  assert.ok(nextWorkout(moved));
});

test('FIT file has valid CRCs and decodes back', () => {
  const r = ride(makeWorkout('tempo', 1, 220));
  const fit = encodeFIT(r);
  assert.equal(crc16(fit.slice(0, 12)), fit[12] | (fit[13] << 8));
  assert.equal(crc16(fit), 0);
  const points = decodeFIT(fit);
  assert.equal(points.length, r.samples.length);
  assert.equal(points[100].power, r.samples[100].power);
  assert.equal(points[100].time, Date.parse(r.date) + 100000);
});

test('imports FIT, gzipped FIT and TCX without power', async () => {
  const fit = encodeFIT(ride(makeWorkout('tempo', 1, 220)));
  const gz = new Uint8Array(await new Response(new Blob([fit]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  assert.equal((await rideFromFile('a.fit.gz', gz, 220)).workoutName, 'Imported: a');
  const tcx = `<TrainingCenterDatabase>${Array.from({ length: 60 }, (_, i) => `<Trackpoint><Time>2026-01-01T10:00:${String(i).padStart(2, '0')}.000Z</Time><Extensions><ns3:TPX><ns3:Speed>8</ns3:Speed></ns3:TPX></Extensions></Trackpoint>`).join('')}</TrainingCenterDatabase>`;
  const r = await rideFromFile('b.tcx', new TextEncoder().encode(tcx), 220);
  assert.equal(r.estimatedPower, true);
  assert.ok(r.avgPower > 50);
  await assert.rejects(rideFromFile('c.txt', new Uint8Array(20), 220), /only .fit and .tcx/);
});

test('GPX routes and physics', () => {
  const route = routeFromGPX(gpx(), 'Test');
  assert.ok(Math.abs(totalDistance(route) - 3320) < 40);
  assert.ok(sampleAt(route, 800).grade > 4);
  assert.ok(speed(200, 0, 80) > speed(200, 6, 80));
  const end = endDistance(route, 0, 120, 200, 80);
  assert.ok(Math.abs(estimatedSeconds(route, 0, end, 200, 80) - 120) < 2);
  assert.throws(() => routeFromGPX('not xml <', 'x'));
  assert.equal(parseXML('<a><b></a>', () => {}, () => {}), false);
  assert.equal(cleanRouteName('../..\\evil?/name'), 'evilname');
});

test('route ride ends at the finish with a position track', () => {
  const route = routeFromGPX(gpx(), 'Test');
  const workout = { id: 'x', name: 'r', kind: 'adhoc', ftp: 220, segments: [{ label: 'Route', seconds: 600, startPct: 0, endPct: 0, kind: 'endurance', erg: false }] };
  const r = ride(workout, { route: { route, startM: 0, endM: 1500, mass: 80 }, power: 200 });
  assert.ok(r.samples.length > 100 && r.samples[0].lat > 48);
  assert.equal(r.score, undefined);
});

test('levels move with a long enough effort', () => {
  const r = ride(makeWorkout('threshold', 8, 220));
  const l = levels([r], 220);
  assert.ok(l.Threshold > 0 && l.Anaerobic >= 0);
});

test('store round-trips and skips duplicate imports', async () => {
  const fs = memoryFS();
  const a = new Store(fs);
  await a.load();
  a.setFTP(230, 'Manual');
  a.setPlan(generatePlan(defaultQuestionnaire(), 230));
  const r = ride(makeWorkout('tempo', 1, 230));
  a.saveRide(r);
  await a.importRoute(gpx(), 'Hill');
  await a.flush();
  const b = new Store(fs);
  await b.load();
  assert.equal(b.profile.ftp, 230);
  assert.equal(b.rides.length, 1);
  assert.equal(b.routes[0].name, 'Hill');
  assert.equal(b.plan.workouts.length, a.plan.workouts.length);
  assert.match(await b.importRides([{ name: 'x.fit', bytes: encodeFIT(r) }]), /1 already in your history/);
});

test('Bluetooth packets', () => {
  // flags: speed present (bit 0 clear), cadence, power
  assert.deepEqual(parseIndoorBike(Uint8Array.from([0x44, 0x00, 0xB8, 0x0B, 180, 0, 250, 0])), { speed: 30, cadence: 90, power: 250 });
  assert.equal(parseHeartRate(Uint8Array.from([0, 142])), 142);
  const first = parseCyclingPower(Uint8Array.from([0x20, 0, 200, 0, 10, 0, 0, 4]), undefined, 0);
  const second = parseCyclingPower(Uint8Array.from([0x20, 0, 210, 0, 13, 0, 0, 12]), first.last, 2000);
  assert.equal(second.cadence, 90);
  assert.deepEqual(commands.targetPower(300), [5, 44, 1]);
  assert.deepEqual(commands.grade(-2.5), [0x11, 0, 0, 0x06, 0xFF, 40, 51]);
  assert.equal(formatTime(3725), '1:02:05');
  assert.equal(isoDate('2026-01-02T03:04:05.678Z'), '2026-01-02T03:04:05Z');
});
