import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addBuiltInRoutes } from '../src/main/builtin-routes.js';
import { routeFromGPX, totalDistance, cleanRouteName } from '../src/core/route.js';

const bundled = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../Resources/Routes');
const gpx = (await fs.readdir(bundled)).filter((f) => f.endsWith('.gpx'));

async function dataDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sr-routes-'));
  await fs.mkdir(path.join(dir, 'routes'));
  return dir;
}

test('built-in routes are usable and have names that can sync', async () => {
  assert.ok(gpx.length);
  for (const f of gpx) {
    const name = f.slice(0, -4);
    assert.equal(cleanRouteName(name), name);
    assert.ok(totalDistance(routeFromGPX(await fs.readFile(path.join(bundled, f), 'utf8'), name)) > 1000);
  }
});

test('added once, and a removed route stays removed', async () => {
  const dir = await dataDir();
  await addBuiltInRoutes(bundled, dir);
  assert.deepEqual((await fs.readdir(path.join(dir, 'routes'))).sort(), [...gpx].sort());
  await fs.rm(path.join(dir, 'routes', gpx[0]));
  await addBuiltInRoutes(bundled, dir);
  assert.ok(!(await fs.readdir(path.join(dir, 'routes'))).includes(gpx[0]));
});

test('no second copy of a route the user already has', async () => {
  const dir = await dataDir();
  await fs.copyFile(path.join(bundled, gpx[0]), path.join(dir, 'routes', 'Mine.gpx'));
  await addBuiltInRoutes(bundled, dir);
  assert.ok(!(await fs.readdir(path.join(dir, 'routes'))).includes(gpx[0]));
});
