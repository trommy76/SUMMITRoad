const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set(['info', 'fs:readText', 'fs:write', 'fs:remove', 'fs:list', 'secret:get', 'secret:set', 'secret:delete', 'http',
  'openExternal', 'openFiles', 'saveFile', 'showInFolder', 'openFolder', 'copyImage', 'background', 'backgrounds',
  'strava:connected', 'strava:connect', 'strava:disconnect', 'strava:upload', 'update:check', 'update:install', 'ble:auto']);
const SEND = new Set(['keepAwake', 'ble:prepare', 'ble:pick', 'ble:cancel']);
const ON = new Set(['ble:devices', 'connectLink', 'focus']);

contextBridge.exposeInMainWorld('native', {
  invoke: (channel, ...args) => (INVOKE.has(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error(channel))),
  send: (channel, ...args) => { if (SEND.has(channel)) ipcRenderer.send(channel, ...args); },
  on: (channel, fn) => { if (ON.has(channel)) ipcRenderer.on(channel, (_e, ...args) => fn(...args)); },
});
