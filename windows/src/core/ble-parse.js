// Bluetooth LE packet parsing and commands, ported from Bluetooth.swift. `b` is a Uint8Array.
const u16 = (b, i) => b[i] | (b[i + 1] << 8);
const s16 = (v) => (v << 16) >> 16;

export function parseIndoorBike(b) {
  const out = {};
  if (b.length < 2) return out;
  const flags = u16(b, 0);
  let i = 2;
  const next = () => {
    if (i + 2 > b.length) return undefined;
    const v = u16(b, i);
    i += 2;
    return v;
  };
  let v;
  if (!(flags & 0x0001) && (v = next()) !== undefined) out.speed = v / 100;
  if (flags & 0x0002) i += 2;
  if (flags & 0x0004 && (v = next()) !== undefined) out.cadence = Math.round(v / 2);
  if (flags & 0x0008) i += 2;
  if (flags & 0x0010) i += 3;
  if (flags & 0x0020) i += 2;
  if (flags & 0x0040 && (v = next()) !== undefined) out.power = Math.max(0, s16(v));
  if (flags & 0x0080) i += 2;
  if (flags & 0x0100) i += 5;
  if (flags & 0x0200 && i < b.length && b[i] > 0) out.hr = b[i];
  return out;
}

/** `last` is the previous crank reading, carried between calls for cadence. */
export function parseCyclingPower(b, last, now) {
  if (b.length < 4) return { last };
  const flags = u16(b, 0);
  const out = { power: Math.max(0, s16(u16(b, 2))), last };
  let i = 4;
  if (flags & 0x0001) i += 1;
  if (flags & 0x0004) i += 2;
  if (flags & 0x0010) i += 6;
  if (flags & 0x0020 && i + 4 <= b.length) {
    const revs = u16(b, i), time = u16(b, i + 2);
    if (last) {
      const dRev = (revs - last.revs) & 0xFFFF;
      const dT = (time - last.time) & 0xFFFF;
      if (dT > 0) {
        out.cadence = Math.round((dRev / (dT / 1024)) * 60);
        out.last = { revs, time, at: now };
      } else if (now - last.at > 2000) out.cadence = 0;
    } else out.last = { revs, time, at: now };
  }
  return out;
}

export function parseHeartRate(b) {
  if (b.length < 2) return undefined;
  if (!(b[0] & 0x01)) return b[1] || undefined;
  return b.length >= 3 ? u16(b, 1) || undefined : undefined;
}

const le = (v) => [v & 0xFF, (v >> 8) & 0xFF];
export const commands = {
  requestControl: () => [0x00],
  start: () => [0x07],
  pause: () => [0x08, 0x02],
  stop: () => [0x08, 0x01],
  targetPower: (watts) => [0x05, ...le(Math.max(0, Math.min(2000, Math.trunc(watts))))],
  grade: (percent) => [0x11, 0x00, 0x00, ...le(Math.trunc(percent * 100) & 0xFFFF), 40, 51],
};
