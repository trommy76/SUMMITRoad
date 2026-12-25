// Port of FIT.swift (activity encoder) and the FIT decoder in RideImport.swift.
const FIT_EPOCH = 631065600; // 1989-12-31 00:00:00 UTC, in Unix seconds

const CRC = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
export function crc16(bytes) {
  let crc = 0;
  for (const b of bytes) {
    let t = CRC[crc & 0xF];
    crc = ((crc >> 4) & 0x0FFF) ^ t ^ CRC[b & 0xF];
    t = CRC[crc & 0xF];
    crc = ((crc >> 4) & 0x0FFF) ^ t ^ CRC[(b >> 4) & 0xF];
  }
  return crc;
}

class Writer {
  data = [];
  u8(v) { this.data.push(v & 0xFF); }
  u16(v) { this.data.push(v & 0xFF, (v >> 8) & 0xFF); }
  u32(v) { this.data.push(v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF); }
  definition(local, global, fields) {
    this.u8(0x40 | local); this.u8(0); this.u8(0);
    this.u16(global);
    this.u8(fields.length);
    for (const f of fields) f.forEach((x) => this.u8(x));
  }
}

const tEnum = 0x00, tU8 = 0x02, tU16 = 0x84, tU32 = 0x86, tU32z = 0x8C, tS16 = 0x83, tS32 = 0x85;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const u16v = (v) => Math.round(clamp(v, 0, 65534));
const u8v = (v) => (v == null ? 0xFF : clamp(v, 0, 254));
const semicircles = (deg) => (deg == null ? 0x7FFFFFFF : Math.round(clamp((deg * 2147483648) / 180, -2147483647, 2147483646)));

export function encodeFIT(r) {
  const w = new Writer();
  const startSec = Date.parse(r.date) / 1000;
  const ts = (unix) => Math.trunc(Math.max(0, unix - FIT_EPOCH));
  const end = startSec + r.durationSeconds;

  w.definition(0, 0, [[0, 1, tEnum], [1, 2, tU16], [2, 2, tU16], [3, 4, tU32z], [4, 4, tU32]]);
  w.u8(0); w.u8(4); w.u16(255); w.u16(1); w.u32(0x5A170001); w.u32(ts(startSec));

  const speeds = r.samples.filter((s) => s.speed != null).map((s) => s.speed);
  const hasSpeed = speeds.length > 0;
  let distance = 0;
  const dist = () => Math.round(clamp(distance * 100, 0, 4294967294));
  w.definition(1, 20, [[253, 4, tU32], [0, 4, tS32], [1, 4, tS32], [5, 4, tU32], [6, 2, tU16], [2, 2, tU16], [9, 2, tS16], [3, 1, tU8], [4, 1, tU8], [7, 2, tU16]]);
  for (const s of r.samples) {
    if (s.speed != null) distance += s.speed / 3.6;
    w.u8(1);
    w.u32(ts(startSec + s.t));
    w.u32(semicircles(s.lat));
    w.u32(semicircles(s.lon));
    w.u32(hasSpeed ? dist() : 0xFFFFFFFF);
    w.u16(s.speed != null ? u16v((s.speed / 3.6) * 1000) : 0xFFFF);
    w.u16(s.alt != null ? u16v((s.alt + 500) * 5) : 0xFFFF);
    w.u16(s.grade != null ? clamp(Math.round(s.grade * 100), -32768, 32767) : 0x7FFF);
    w.u8(u8v(s.hr));
    w.u8(u8v(s.cad));
    w.u16(clamp(s.power, 0, 65534));
  }

  const elapsedMs = r.durationSeconds * 1000;
  const alts = r.samples.filter((s) => s.alt != null).map((s) => s.alt);
  let ascent = 0, descent = 0;
  for (let k = 1; k < alts.length; k++) {
    const dz = alts[k] - alts[k - 1];
    if (dz > 0) ascent += dz; else descent -= dz;
  }
  const firstPos = r.samples.find((s) => s.lat != null && s.lon != null);
  const totalDistance = hasSpeed ? dist() : 0xFFFFFFFF;
  const avgSpeed = hasSpeed ? u16v((speeds.reduce((a, b) => a + b, 0) / speeds.length / 3.6) * 1000) : 0xFFFF;
  const maxSpeed = hasSpeed ? u16v((speeds.reduce((a, b) => Math.max(a, b), 0) / 3.6) * 1000) : 0xFFFF;

  w.definition(2, 19, [[253, 4, tU32], [2, 4, tU32], [7, 4, tU32], [8, 4, tU32], [0, 1, tEnum], [1, 1, tEnum], [9, 4, tU32], [13, 2, tU16], [14, 2, tU16]]);
  w.u8(2); w.u32(ts(end)); w.u32(ts(startSec)); w.u32(elapsedMs); w.u32(elapsedMs); w.u8(9); w.u8(1);
  w.u32(totalDistance); w.u16(avgSpeed); w.u16(maxSpeed);

  w.definition(3, 18, [[253, 4, tU32], [2, 4, tU32], [7, 4, tU32], [8, 4, tU32], [5, 1, tEnum], [6, 1, tEnum],
    [20, 2, tU16], [21, 2, tU16], [34, 2, tU16], [16, 1, tU8], [17, 1, tU8], [18, 1, tU8],
    [25, 2, tU16], [26, 2, tU16], [0, 1, tEnum], [1, 1, tEnum],
    [9, 4, tU32], [14, 2, tU16], [15, 2, tU16], [22, 2, tU16], [23, 2, tU16], [3, 4, tS32], [4, 4, tS32]]);
  w.u8(3); w.u32(ts(end)); w.u32(ts(startSec)); w.u32(elapsedMs); w.u32(elapsedMs);
  w.u8(2); w.u8(firstPos ? 58 : 6); // cycling / virtual_activity (route rides) or indoor_cycling
  w.u16(u16v(r.avgPower));
  w.u16(u16v(r.samples.reduce((a, s) => Math.max(a, s.power), 0)));
  w.u16(u16v(r.np));
  w.u8(u8v(r.avgHR)); w.u8(u8v(r.maxHR)); w.u8(u8v(r.avgCadence));
  w.u16(0); w.u16(1);
  w.u8(8); w.u8(1);
  w.u32(totalDistance); w.u16(avgSpeed); w.u16(maxSpeed);
  w.u16(alts.length ? u16v(ascent) : 0xFFFF); w.u16(alts.length ? u16v(descent) : 0xFFFF);
  w.u32(semicircles(firstPos?.lat)); w.u32(semicircles(firstPos?.lon));

  w.definition(4, 34, [[253, 4, tU32], [0, 4, tU32], [1, 2, tU16], [2, 1, tEnum], [3, 1, tEnum], [4, 1, tEnum]]);
  w.u8(4); w.u32(ts(end)); w.u32(elapsedMs); w.u16(1); w.u8(0); w.u8(26); w.u8(1);

  const header = new Writer();
  header.u8(14); header.u8(0x20); header.u16(2132);
  header.u32(w.data.length);
  header.data.push(46, 70, 73, 84); // ".FIT"
  header.u16(crc16(header.data));

  const body = header.data.concat(w.data);
  const c = crc16(body);
  body.push(c & 0xFF, c >> 8);
  return Uint8Array.from(body);
}

/** The "record" messages of a FIT file as points: { time (ms), power, hr, cad, speed (km/h), alt, lat, lon }. */
export function decodeFIT(b) {
  const out = [];
  if (b.length <= 14 || b[0] < 12) return out;
  const uint = (at, n, big) => {
    let v = 0;
    for (let i = 0; i < n; i++) v += b[at + (big ? n - 1 - i : i)] * 256 ** i;
    return v;
  };
  let pos = b[0];
  const end = Math.min(b.length, pos + uint(4, 4, false));
  const defs = new Map();
  let lastStamp = 0;

  const record = (def, start, stamp) => {
    let time = stamp, at = start, enhSpeed, enhAlt;
    const p = {};
    for (const f of def.fields) {
      const here = at;
      at += f.size;
      if (![1, 2, 4].includes(f.size)) continue;
      const raw = uint(here, f.size, def.big);
      const valid = raw !== 256 ** f.size - 1;
      if (f.num === 253) { if (valid) time = raw; }
      else if (f.num === 0 || f.num === 1) {
        if (f.size === 4 && raw !== 0x7FFFFFFF) p[f.num === 0 ? 'lat' : 'lon'] = ((raw | 0) * 180) / 2147483648;
      } else if (!valid) continue;
      else if (f.num === 2 && f.size === 2) p.alt = raw / 5 - 500;
      else if (f.num === 78 && f.size === 4) enhAlt = raw / 5 - 500;
      else if (f.num === 3) p.hr = raw;
      else if (f.num === 4) p.cad = raw;
      else if (f.num === 6 && f.size === 2) p.speed = (raw / 1000) * 3.6;
      else if (f.num === 73 && f.size === 4) enhSpeed = (raw / 1000) * 3.6;
      else if (f.num === 7 && f.size === 2) p.power = raw;
    }
    if (time === undefined) return;
    p.time = (FIT_EPOCH + time) * 1000;
    if (enhSpeed !== undefined) p.speed = enhSpeed;
    if (enhAlt !== undefined) p.alt = enhAlt;
    out.push(p);
  };

  while (pos < end) {
    const h = b[pos++];
    if (h & 0x80) { // compressed-timestamp data message
      const def = defs.get((h >> 5) & 0x03);
      if (!def || pos + def.size > b.length) break;
      const off = h & 0x1F;
      let stamp = lastStamp - (lastStamp % 32) + off;
      if (off < lastStamp % 32) stamp += 32;
      lastStamp = stamp;
      if (def.global === 20) record(def, pos, stamp);
      pos += def.size;
    } else if (h & 0x40) { // definition
      if (pos + 5 > b.length) break;
      const big = b[pos + 1] === 1;
      const global = uint(pos + 2, 2, big);
      const n = b[pos + 4];
      pos += 5;
      if (pos + n * 3 > b.length) break;
      const fields = [];
      for (let i = 0; i < n; i++) fields.push({ num: b[pos + i * 3], size: b[pos + i * 3 + 1] });
      pos += n * 3;
      let dev = 0;
      if (h & 0x20) {
        if (pos >= b.length) break;
        const m = b[pos++];
        if (pos + m * 3 > b.length) break;
        for (let i = 0; i < m; i++) dev += b[pos + i * 3 + 1];
        pos += m * 3;
      }
      defs.set(h & 0x0F, { big, global, fields, size: fields.reduce((a, f) => a + f.size, 0) + dev });
    } else {
      const def = defs.get(h & 0x0F);
      if (!def || pos + def.size > b.length) break;
      if (def.global === 20) {
        record(def, pos);
        let at = pos;
        for (const f of def.fields) {
          if (f.num === 253 && f.size === 4) lastStamp = uint(at, 4, def.big);
          at += f.size;
        }
      }
      pos += def.size;
    }
  }
  return out;
}
