// Checks GitHub Releases for a newer SummitRoad-Setup.exe and runs it.
import { app } from 'electron';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';

const REPO = 'trommy76/SUMMITRoad';
const ASSET = 'SummitRoad-Setup.exe';

export function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

export async function checkForUpdate(current) {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) });
    if (res.status === 404) return { status: 'No releases published yet.' };
    if (!res.ok) return { status: `Update check failed (HTTP ${res.status}).` };
    const rel = await res.json();
    const version = rel.tag_name.replace(/^v/, '');
    if (!isNewer(version, current)) return { status: `You're up to date (v${current}).` };
    const asset = rel.assets.find((a) => a.name === ASSET);
    if (!asset) return { status: `Version ${version} exists but has no ${ASSET} attached.` };
    return { status: `Version ${version} is available.`, available: { version, url: asset.browser_download_url, page: rel.html_url } };
  } catch (e) {
    return { status: `Update check failed: ${e.message}` };
  }
}

export async function installUpdate(url) {
  if (process.platform !== 'win32') throw new Error('Updates can only be installed on Windows.');
  if (!url.startsWith(`https://github.com/${REPO}/releases/download/`)) throw new Error('Unexpected download address.');
  const res = await fetch(url);
  if (!res.ok) throw new Error('Download failed.');
  const dir = await fs.mkdtemp(path.join(app.getPath('temp'), 'summitroad-update-'));
  const file = path.join(dir, ASSET);
  await fs.writeFile(file, Buffer.from(await res.arrayBuffer()));
  spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
  app.quit();
}
