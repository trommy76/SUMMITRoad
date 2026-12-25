// Copies the routes that ship with the app into the routes folder, once each, so a removed route stays removed.
import { promises as fs } from 'node:fs';
import path from 'node:path';

export async function addBuiltInRoutes(bundled, dataDir) {
  const routes = path.join(dataDir, 'routes');
  const marker = path.join(dataDir, 'routes.seeded.json');
  const seeded = await fs.readFile(marker, 'utf8').then(JSON.parse).catch(() => []);
  const existing = await Promise.all((await fs.readdir(routes)).map((f) => fs.readFile(path.join(routes, f))));
  for (const name of await fs.readdir(bundled)) {
    if (!name.toLowerCase().endsWith('.gpx') || seeded.includes(name)) continue;
    const data = await fs.readFile(path.join(bundled, name));
    // Don't add a second copy of a route the user already imported, under any name.
    if (!existing.some((e) => e.equals(data))) {
      await fs.writeFile(path.join(routes, name), data, { flag: 'wx' }).catch((e) => { if (e.code !== 'EEXIST') throw e; });
    }
    seeded.push(name);
  }
  await fs.writeFile(marker, JSON.stringify(seeded));
}
