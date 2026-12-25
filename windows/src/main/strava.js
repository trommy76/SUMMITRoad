// Port of Strava.swift: OAuth with a loopback redirect on http://localhost:8723/callback, then FIT upload.
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const PORT = 8723;
let servers = [];
const closeServers = () => { servers.forEach((s) => s.close()); servers = []; };

async function token(params) {
  const res = await fetch('https://www.strava.com/oauth/token', { method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Strava error ${res.status}: ${await res.text()}`);
  return res.json();
}
async function save(secrets, t) {
  await secrets.set('strava.access', t.access_token);
  await secrets.set('strava.refresh', t.refresh_token);
  await secrets.set('strava.expires', String(t.expires_at));
}

/** Resolves with the athlete's name once the user approves in the browser. */
export async function connect({ clientID, secret, secrets, openExternal }) {
  secret ||= await secrets.get('strava.secret');
  if (!clientID || !secret) throw new Error('Enter your Strava Client ID and Client Secret first.');
  await secrets.set('strava.secret', secret);
  closeServers();
  const state = randomUUID();
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { closeServers(); reject(new Error('Timed out waiting for Strava approval.')); }, 5 * 60000);
    const handle = (req, res) => {
      const u = new URL(req.url, `http://localhost:${PORT}`);
      if (u.pathname !== '/callback' || u.searchParams.get('state') !== state) { res.writeHead(404).end(); return; }
      const c = u.searchParams.get('code');
      res.writeHead(200, { 'Content-Type': 'text/html', Connection: 'close' });
      res.end(`<html><body style='font-family:sans-serif;text-align:center;margin-top:80px'>${c ? '<h2>SummitRoad is connected to Strava.</h2><p>You can close this tab.</p>' : '<h2>Strava authorization failed.</h2>'}</body></html>`);
      clearTimeout(timer);
      closeServers();
      if (c) resolve(c); else reject(new Error('Strava authorization was denied.'));
    };
    // Loopback only: "localhost" can mean either address.
    for (const host of ['127.0.0.1', '::1']) {
      const s = http.createServer(handle);
      s.on('error', (e) => { if (host === '127.0.0.1') { clearTimeout(timer); reject(new Error(`Could not open local port ${PORT} for the Strava callback (${e.code}).`)); } });
      s.listen(PORT, host);
      servers.push(s);
    }
    const query = new URLSearchParams({ client_id: clientID, redirect_uri: `http://localhost:${PORT}/callback`, response_type: 'code', approval_prompt: 'auto', scope: 'activity:write,activity:read', state });
    openExternal(`https://www.strava.com/oauth/authorize?${query}`);
  });
  const t = await token({ client_id: clientID, client_secret: secret, code, grant_type: 'authorization_code' });
  await save(secrets, t);
  await secrets.set('strava.clientid', clientID);
  return [t.athlete?.firstname, t.athlete?.lastname].filter(Boolean).join(' ');
}

export async function disconnect(secrets) {
  for (const k of ['strava.access', 'strava.refresh', 'strava.expires']) await secrets.delete(k);
}

async function accessToken(secrets) {
  const refresh = await secrets.get('strava.refresh');
  const notConnected = new Error('Strava is not connected. Open Settings to connect.');
  if (!refresh) throw notConnected;
  const access = await secrets.get('strava.access');
  if (access && Number(await secrets.get('strava.expires')) > Date.now() / 1000 + 60) return access;
  const id = await secrets.get('strava.clientid'), secret = await secrets.get('strava.secret');
  if (!id || !secret) throw notConnected;
  const t = await token({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: 'refresh_token' });
  await save(secrets, t);
  return t.access_token;
}

/** Returns the Strava activity id once processing completes. */
export async function upload({ secrets, fit, name, description, virtual }) {
  const headers = { Authorization: `Bearer ${await accessToken(secrets)}` };
  const form = new FormData();
  const fields = { data_type: 'fit', name, description, trainer: virtual ? '0' : '1', commute: '0', sport_type: virtual ? 'VirtualRide' : 'Ride', external_id: `summit-${randomUUID()}` };
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', new Blob([fit]), 'ride.fit');
  const call = async (url, options) => {
    const res = await fetch(url, { ...options, headers, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`Strava error ${res.status}: ${await res.text()}`);
    return res.json();
  };
  const first = await call('https://www.strava.com/api/v3/uploads', { method: 'POST', body: form });
  if (!first.id) return first.activity_id;
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const s = await call(`https://www.strava.com/api/v3/uploads/${first.id}`, {});
    if (s.error) throw new Error(`Strava error: ${s.error}`);
    if (s.activity_id) return s.activity_id;
  }
  throw new Error('Strava is still processing the upload. Check your Strava feed shortly.');
}
