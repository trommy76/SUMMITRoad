import { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, powerSaveBlocker, protocol, net, Menu, clipboard, nativeImage } from 'electron';
import { promises as fs } from 'node:fs';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as strava from './strava.js';
import { installUpdate, checkForUpdate } from './updater.js';
import { addBuiltInRoutes } from './builtin-routes.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '..');
const version = app.isPackaged ? app.getVersion() : readFileSync(path.join(here, '../../../VERSION'), 'utf8').trim();
const dataDir = process.env.SUMMITROAD_DATA_DIR || path.join(app.getPath('appData'), 'SummitTrainer');
const backgrounds = app.isPackaged ? path.join(process.resourcesPath, 'Backgrounds') : path.join(here, '../../../Resources/Backgrounds');
const builtInRoutes = app.isPackaged ? path.join(process.resourcesPath, 'Routes') : path.join(here, '../../../Resources/Routes');
// A separate data folder also gets its own browser profile, so test runs don't disturb a running copy.
if (process.env.SUMMITROAD_DATA_DIR) app.setPath('userData', path.join(dataDir, 'browser'));

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win;
let chooser = null; // { callback, autoIds }
let autoPicked = null;

/** Data-folder paths come from the page: keep them inside the folder. */
function dataPath(name) {
  const p = path.resolve(dataDir, name);
  if (!p.startsWith(path.resolve(dataDir) + path.sep)) throw new Error('Path outside the data folder');
  return p;
}

async function writeAtomic(name, content) {
  const p = dataPath(name);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(`${p}.tmp`, content);
  await fs.rename(`${p}.tmp`, p);
}
const orNull = async (job) => { try { return await job(); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

async function readSecrets() {
  return (await orNull(async () => JSON.parse(await fs.readFile(dataPath('secrets.json'), 'utf8')))) ?? {};
}
export const secrets = {
  async get(key) {
    const v = (await readSecrets())[key];
    if (!v) return null;
    try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return null; }
  },
  async set(key, value) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows could not encrypt the password, so it was not saved.');
    const all = await readSecrets();
    all[key] = safeStorage.encryptString(value).toString('base64');
    await writeAtomic('secrets.json', JSON.stringify(all));
  },
  async delete(key) {
    const all = await readSecrets();
    delete all[key];
    await writeAtomic('secrets.json', JSON.stringify(all));
  },
};

const openExternal = (url) => (/^https?:\/\//i.test(url) ? shell.openExternal(url) : undefined);

const handlers = {
  info: () => ({ version, deviceName: os.hostname(), env: {
    startTab: process.env.SUMMITROAD_START_TAB, syncInterval: process.env.SUMMITROAD_SYNC_INTERVAL,
  }, connectLink: takeLink() }),
  'fs:readText': (name) => orNull(() => fs.readFile(dataPath(name), 'utf8')),
  'fs:write': (name, content) => writeAtomic(name, content),
  'fs:remove': (name) => fs.rm(dataPath(name), { force: true }),
  'fs:list': async (dir) => (await orNull(() => fs.readdir(dataPath(dir)))) ?? [],
  'secret:get': (k) => secrets.get(k),
  'secret:set': (k, v) => secrets.set(k, v),
  'secret:delete': (k) => secrets.delete(k),
  http: async ({ method, url, headers, body }) => {
    if (!/^https?:\/\//i.test(url)) throw new Error('Only http and https addresses are supported.');
    try {
      const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(30000) });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      return { error: e.name === 'TimeoutError' ? 'The server did not answer in time.' : `Could not reach the server (${e.cause?.code ?? e.message}).` };
    }
  },
  openExternal,
  openFiles: async ({ title, extensions, multiple }) => {
    const r = await dialog.showOpenDialog(win, { title, filters: [{ name: title, extensions }], properties: ['openFile', ...(multiple ? ['multiSelections'] : [])] });
    if (r.canceled) return [];
    return Promise.all(r.filePaths.map(async (p) => ({ name: path.basename(p), bytes: await fs.readFile(p).catch(() => new Uint8Array()) })));
  },
  saveFile: async ({ name, from }) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: name.replace(/[<>:"/\\|?*]/g, '-'), filters: [{ name: 'PNG image', extensions: ['png'] }] });
    if (!r.canceled) await fs.copyFile(dataPath(from), r.filePath);
  },
  showInFolder: (name) => shell.showItemInFolder(dataPath(name)),
  openFolder: async (name) => {
    const p = name ? dataPath(name) : dataDir;
    await fs.mkdir(p, { recursive: true });
    await shell.openPath(p);
  },
  copyImage: (name) => clipboard.writeImage(nativeImage.createFromPath(dataPath(name))),
  backgrounds: async () => {
    const images = async (dir) => ((await orNull(() => fs.readdir(dir))) ?? []).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort().map((f) => path.join(dir, f));
    const own = await images(dataPath('backgrounds'));
    return own.length ? own : images(backgrounds);
  },
  background: async (index) => {
    const all = await handlers.backgrounds();
    return all.length ? fs.readFile(all[index % all.length]) : null;
  },
  'strava:connected': async () => !!(await secrets.get('strava.refresh')),
  'strava:connect': (clientID, secret) => strava.connect({ clientID, secret, secrets, openExternal }),
  'strava:disconnect': () => strava.disconnect(secrets),
  'strava:upload': async ({ rideID, name, description, virtual }) =>
    strava.upload({ secrets, fit: await fs.readFile(dataPath(`fit/${rideID}.fit`)), name, description, virtual }),
  'update:check': () => checkForUpdate(version),
  'update:install': (url) => installUpdate(url),
};

for (const [channel, fn] of Object.entries(handlers)) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.senderFrame?.url.startsWith('app://summitroad/') !== true) throw new Error('Unexpected sender');
    return fn(...args);
  });
}

// ----- Keep the PC (and display) awake while riding
let blocker = null;
ipcMain.on('keepAwake', (_e, on) => {
  if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  if (!on && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
});

// ----- Bluetooth: the page calls requestDevice(); Chromium asks us which device to use.
function finishChooser(id) {
  const c = chooser;
  chooser = null;
  c?.callback(id);
}
ipcMain.on('ble:prepare', (_e, options) => {
  finishChooser('');
  chooser = { autoIds: options.autoIds ?? null, callback: null };
});
ipcMain.on('ble:pick', (_e, id) => finishChooser(id));
ipcMain.on('ble:cancel', () => finishChooser(''));
/** Reconnecting to a saved device needs requestDevice() without a click, which only the app itself can grant. */
ipcMain.handle('ble:auto', async () => {
  autoPicked = null;
  return (await win.webContents.executeJavaScript('window.__bleAuto()', true)) ? autoPicked : null;
});

// ----- summitroad://connect links (the "Connect an app" QR code on the server website)
let pendingLink = process.argv.find((a) => a.startsWith('summitroad://')) ?? null;
const takeLink = () => { const l = pendingLink; pendingLink = null; return l; };
function deliverLink(url) {
  if (win && !win.webContents.isLoading()) win.webContents.send('connectLink', url);
  else pendingLink = url;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 1000, minHeight: 720, backgroundColor: '#1c1c1e', title: 'SummitRoad',
    ...(app.isPackaged ? {} : { icon: path.join(here, '../../build/icon.png') }), // the installed app uses the .exe's icon
    webPreferences: { preload: path.join(here, 'preload.cjs'), backgroundThrottling: false }, // the ride clock must keep running when minimised
  });
  const wc = win.webContents;
  wc.on('select-bluetooth-device', (event, list, callback) => {
    event.preventDefault();
    if (!chooser) return callback('');
    chooser.callback = callback;
    if (chooser.autoIds) { // reconnecting: take the first saved device that turns up, and wait until one does
      const found = list.find((d) => chooser.autoIds.includes(d.deviceId));
      if (found) { autoPicked = found.deviceId; finishChooser(found.deviceId); }
    } else wc.send('ble:devices', list.map((d) => ({ id: d.deviceId, name: d.deviceName })));
  });
  wc.session.setBluetoothPairingHandler?.((details, callback) => callback({ confirmed: details.pairingKind === 'confirm' }));
  wc.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.on('console-message', (e) => { if (process.env.SUMMITROAD_LOG) console.log('[page]', e.message); });
  win.on('focus', () => wc.send('focus'));
  win.loadURL('app://summitroad/renderer/index.html');
  if (process.env.SUMMITROAD_SCRIPT) runScript(process.env.SUMMITROAD_SCRIPT);
}

/** Test hook for unpackaged runs: a script that drives the window and takes screenshots. */
async function runScript(file) {
  if (app.isPackaged) return;
  const { default: script } = await import(pathToFileURL(path.resolve(file)));
  win.webContents.once('did-finish-load', async () => {
    try { await script(win); app.exit(0); } catch (e) { console.error(e); app.exit(1); }
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    const link = argv.find((a) => a.startsWith('summitroad://'));
    if (link) deliverLink(link);
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.on('open-url', (e, url) => { e.preventDefault(); deliverLink(url); });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    protocol.handle('app', (request) => {
      const file = path.join(src, decodeURIComponent(new URL(request.url).pathname));
      if (!file.startsWith(src + path.sep)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    for (const d of ['rides', 'fit', 'routes', 'cards']) await fs.mkdir(path.join(dataDir, d), { recursive: true });
    await addBuiltInRoutes(builtInRoutes, dataDir).catch((e) => console.error('Built-in routes:', e));
    if (app.isPackaged) app.setAsDefaultProtocolClient('summitroad');
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
    createWindow();
  });
}
