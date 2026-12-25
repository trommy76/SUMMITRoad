// Drives the Bluetooth layer against a simulated FTMS trainer and heart-rate strap.
import test from 'node:test';
import assert from 'node:assert/strict';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function characteristic(log, onWrite) {
  const c = {
    startNotifications: async () => {},
    writeValueWithResponse: async (bytes) => { log.push([...bytes]); onWrite?.(c, [...bytes]); },
    notify: (bytes) => c.oncharacteristicvaluechanged({ target: { value: new DataView(Uint8Array.from(bytes).buffer) } }),
  };
  return c;
}
function device(name, services) {
  const d = Object.assign(new EventTarget(), { name });
  d.gatt = {
    connect: async () => d.gatt,
    disconnect: () => {},
    getPrimaryService: async (id) => {
      if (!services[id]) throw new Error('no service');
      return { getCharacteristic: async (c) => services[id][c] };
    },
  };
  return d;
}

const log = [];
const control = characteristic(log, (c, bytes) => { if (bytes[0] === 0) setTimeout(() => c.notify([0x80, 0x00, 0x01])); });
const bike = characteristic(log), hr = characteristic(log);
const trainer = device('Sim Trainer', { [0x1826]: { [0x2AD2]: bike, [0x2AD9]: control } });
const strap = device('Sim Strap', { [0x180D]: { [0x2A37]: hr } });

let next;
globalThis.window = {};
Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: { requestDevice: async () => next } }, configurable: true });
const found = [['AA', trainer], ['BB', strap]];
const native = {
  on: () => {},
  send: () => {},
  invoke: async () => {
    const [id, d] = found.shift() ?? [];
    next = d;
    return d && (await window.__bleAuto()) ? id : null;
  },
};

test('reconnects saved devices, takes ERG control, sends targets, and recovers from a drop', async () => {
  const { BLE } = await import('../src/renderer/ble.js');
  const ble = new BLE(native);
  const remembered = [];
  ble.onRemember = (kind, id) => remembered.push([kind, id]);
  await ble.reconnect({ trainer: 'AA', hr: 'BB' });
  await sleep(50);
  assert.equal(ble.trainerName, 'Sim Trainer');
  assert.equal(ble.hrName, 'Sim Strap');
  assert.ok(ble.ergReady);
  assert.deepEqual(remembered.sort(), [['hr', 'BB'], ['trainer', 'AA']]);

  ble.setTargetPower(250);
  await sleep(20);
  assert.deepEqual(log.at(-1), [5, 250, 0]);

  bike.notify([0x44, 0x00, 0xB8, 0x0B, 180, 0, 250, 0]);
  hr.notify([0, 142]);
  assert.deepEqual(ble.snapshot(), { power: 250, cadence: 90, speed: 30, hr: 142 });

  trainer.dispatchEvent(new Event('gattserverdisconnected'));
  assert.equal(ble.ergReady, false);
  await sleep(1100);
  assert.ok(ble.ergReady);

  ble.disconnect('trainer');
  assert.equal(ble.trainerName, undefined);
});
