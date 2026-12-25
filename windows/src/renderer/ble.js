// Web Bluetooth version of BLEManager: FTMS smart trainers, Cycling Power devices, heart-rate monitors and a demo simulator.
import { parseIndoorBike, parseCyclingPower, parseHeartRate, commands } from '../core/ble-parse.js';

const FTMS = 0x1826, BIKE_DATA = 0x2AD2, CONTROL = 0x2AD9, CPS = 0x1818, CPS_MEAS = 0x2A63, HRS = 0x180D, HR_MEAS = 0x2A37;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (promise, ms) => Promise.race([promise, sleep(ms).then(() => { throw new Error('no answer'); })]);

export class BLE {
  available = true;
  devices = []; // found by the current scan: { id, name }
  scanning = null; // 'trainer' | 'hr' | null
  trainerName; hrName; ergReady = false; powerOnly = false; demoMode = false;
  statusText = ''; hrStatus = '';
  onChange = () => {};
  onRemember = () => {}; // (kind, id)

  #links = { trainer: null, hr: null }; // { device, id }
  #values = {}; // name -> { v, at }
  #control; #writes = Promise.resolve(); #lastCrank;
  #simTarget = 100; #simHR = 80;
  #picked; #saved = {}; #autoDevice; #seeking = false;

  constructor(native) {
    this.native = native;
    this.available = !!navigator.bluetooth;
    native.on('ble:devices', (list) => { this.devices = list; this.onChange(); });
    window.__bleAuto = () => this.#request('saved').then((d) => { this.#autoDevice = d; return true; }, () => false);
  }

  get hasTrainer() { return this.demoMode || !!this.trainerName; }

  /** Latest readings; anything older than 4 s is dropped. */
  snapshot() {
    if (this.demoMode) return this.#demo();
    const fresh = (k) => (this.#values[k] && Date.now() - this.#values[k].at < 4000 ? this.#values[k].v : undefined);
    return { power: fresh('power'), cadence: fresh('cadence'), speed: fresh('speed'), hr: fresh('strapHR') ?? fresh('trainerHR') };
  }
  #set(name, v) { if (v !== undefined) this.#values[name] = { v, at: Date.now() }; }

  #demo() {
    const p = Math.max(0, Math.trunc(this.#simTarget * (1 + (Math.random() * 0.06 - 0.03))));
    this.#simHR += (65 + p * 0.45 - this.#simHR) * 0.04;
    return { power: p, hr: Math.trunc(this.#simHR), cadence: 84 + Math.floor(Math.random() * 9) };
  }

  // ----- Scanning

  #request(kind) {
    const services = kind === 'hr' ? [HRS] : kind === 'saved' ? [FTMS, CPS, HRS] : [FTMS, CPS];
    return navigator.bluetooth.requestDevice({ filters: services.map((s) => ({ services: [s] })), optionalServices: services });
  }

  /** Must be called straight from a click. */
  async scan(kind) {
    this.stopScan();
    this.devices = [];
    this.scanning = kind;
    this.#picked = null;
    this.native.send('ble:prepare', {});
    const request = this.#request(kind);
    this.onChange();
    try {
      const device = await request;
      if (this.#picked) await this.#adopt(kind, device, this.#picked);
    } catch (e) {
      if (this.scanning === kind && e.name !== 'NotFoundError') this.#note(kind, `Scan failed: ${e.message}`);
    } finally {
      if (this.scanning === kind) this.scanning = null;
      this.onChange();
      this.#seek(); // carry on looking for any saved device still missing
    }
  }
  pick(id) {
    this.#picked = id;
    this.native.send('ble:pick', id);
  }
  stopScan() {
    if (!this.scanning) return;
    this.scanning = null;
    this.devices = [];
    this.native.send('ble:cancel');
    this.onChange();
  }

  /** Looks for previously used devices and connects to each when it turns up. */
  reconnect(saved) {
    this.#saved = { ...saved };
    return this.#seek();
  }

  forget(kind) { delete this.#saved[kind]; }

  async #seek() {
    if (!this.available || this.#seeking) return;
    this.#seeking = true;
    try {
      while (!this.scanning) {
        const wanted = Object.entries(this.#saved).filter(([kind, id]) => id && !this.#links[kind]);
        if (!wanted.length) break;
        this.native.send('ble:prepare', { autoIds: wanted.map(([, id]) => id) });
        const id = await this.native.invoke('ble:auto'); // stays pending until one is found or a scan replaces it
        const match = wanted.find(([, x]) => x === id);
        if (!match || !this.#autoDevice) break;
        this.#adopt(match[0], this.#autoDevice, id); // not awaited: keep looking for the other one
      }
    } catch { /* Bluetooth is off or unavailable */ } finally {
      this.#seeking = false;
    }
  }

  // ----- Connecting

  #note(kind, text) {
    if (kind === 'hr') this.hrStatus = text; else this.statusText = text;
    this.onChange();
  }

  async #adopt(kind, device, id) {
    this.disconnect(kind);
    const link = { device, id };
    this.#links[kind] = link;
    device.addEventListener('gattserverdisconnected', link.onDrop = () => this.#dropped(kind, link));
    this.#note(kind, `Connecting to ${device.name ?? 'the device'}…`);
    await this.#connect(kind, link);
  }

  /** Keeps trying until connected, or until the user disconnects or chooses another device. */
  async #connect(kind, link) {
    for (let attempt = 1; this.#links[kind] === link; attempt++) {
      try {
        await withTimeout(link.device.gatt.connect(), 10000);
        if (this.#links[kind] !== link) return link.device.gatt.disconnect();
        if (kind === 'hr') await this.#setupHR(link); else await this.#setupTrainer(link);
        this.onRemember(kind, link.id);
        return;
      } catch (e) {
        if (this.#links[kind] !== link) return;
        link.device.gatt.disconnect();
        this.#note(kind, attempt < 3 ? `Still connecting to ${link.device.name}… trying again.`
          : `Could not connect to ${link.device.name} (${e.message}). Retrying… A device usually accepts one connection at a time: close other apps using it.`);
        await sleep(Math.min(3000 * attempt, 15000));
      }
    }
  }

  async #listen(service, uuid, handler) {
    const c = await service.getCharacteristic(uuid);
    c.oncharacteristicvaluechanged = (e) => handler(new Uint8Array(e.target.value.buffer, e.target.value.byteOffset, e.target.value.byteLength));
    await c.startNotifications();
    return c;
  }

  async #setupHR(link) {
    const gatt = link.device.gatt;
    const service = await gatt.getPrimaryService(HRS);
    await this.#listen(service, HR_MEAS, (b) => {
      this.#set('strapHR', parseHeartRate(b));
      if (this.hrStatus) this.#note('hr', '');
    });
    this.hrName = link.device.name ?? 'HR monitor';
    this.#note('hr', `Connected to ${this.hrName}. Waiting for heart rate…`);
  }

  async #setupTrainer(link) {
    const gatt = link.device.gatt;
    const ftms = await gatt.getPrimaryService(FTMS).catch(() => null);
    this.powerOnly = !ftms;
    if (ftms) {
      await this.#listen(ftms, BIKE_DATA, (b) => {
        const r = parseIndoorBike(b);
        this.#set('power', r.power); this.#set('cadence', r.cadence); this.#set('speed', r.speed); this.#set('trainerHR', r.hr);
      });
      this.trainerName = link.device.name ?? 'Trainer';
      this.statusText = `Connected to ${this.trainerName}`;
      this.#control = await this.#listen(ftms, CONTROL, (b) => this.#controlReply(b)); // indications carry the replies
      this.#write(commands.requestControl());
    } else {
      const cps = await gatt.getPrimaryService(CPS);
      await this.#listen(cps, CPS_MEAS, (b) => {
        const r = parseCyclingPower(b, this.#lastCrank, Date.now());
        this.#lastCrank = r.last;
        this.#set('power', r.power); this.#set('cadence', r.cadence);
      });
      this.trainerName = link.device.name ?? 'Power meter';
      this.statusText = `Connected to ${this.trainerName}`;
    }
    this.onChange();
  }

  #controlReply(b) {
    if (b.length < 3 || b[0] !== 0x80 || b[1] !== 0x00) return;
    if (b[2] === 0x01) {
      this.ergReady = true;
      this.statusText = 'Trainer ready (ERG control granted)';
      this.#write(commands.start());
    } else this.statusText = 'Trainer refused control. Close other apps connected to it.';
    this.onChange();
  }

  #dropped(kind, link) {
    if (this.#links[kind] !== link || link.reconnecting) return;
    if (kind === 'trainer') { this.ergReady = false; this.#control = null; }
    this.#note(kind, kind === 'hr' ? 'Heart-rate monitor disconnected. Reconnecting…' : 'Trainer disconnected. Reconnecting…');
    link.reconnecting = true;
    sleep(1000).then(() => this.#connect(kind, link)).finally(() => { link.reconnecting = false; });
  }

  disconnect(kind) {
    const link = this.#links[kind];
    this.#links[kind] = null;
    if (link) {
      link.device.removeEventListener('gattserverdisconnected', link.onDrop);
      link.device.gatt.disconnect();
    }
    if (kind === 'trainer') { this.trainerName = undefined; this.ergReady = false; this.powerOnly = false; this.#control = null; this.statusText = ''; }
    else { this.hrName = undefined; this.hrStatus = ''; }
    this.onChange();
  }

  // ----- Trainer control (FTMS)

  /** Writes are queued: Web Bluetooth rejects a write while another is in flight. */
  #write(bytes) {
    const control = this.#control;
    if (!control) return;
    this.#writes = this.#writes
      .then(() => withTimeout(control.writeValueWithResponse(Uint8Array.from(bytes)), 5000))
      .catch((e) => console.warn('Trainer write failed:', e.message));
  }
  setTargetPower(watts) { this.#simTarget = watts; this.#write(commands.targetPower(watts)); }
  setGrade(percent) { this.#write(commands.grade(percent)); this.#simTarget = 220; }
  startWorkout() { this.#write(commands.start()); }
  pauseWorkout() { this.#write(commands.pause()); }
  stopWorkout() { this.#write(commands.stop()); }
}
