// Instants and civil days in a time zone (documentation/specs/phase-4-data-technical.md AD-D7 "Dates"): a datetime is
// bucketed by the civil day it falls on in the computer's zone, so a daylight saving day is one bucket. `Intl` only,
// one formatter per zone, and the zone's offset kept per quarter hour (zones change on quarter hours), so half a
// million instants cost a few thousand formatter calls. A zone `Intl` refuses is UTC. Pure, no Node imports.

const QUARTER_HOUR_MS = 900_000;
const DAY_MS = 86_400_000;
const OFFSETS_KEPT = 200_000;
const ZONES_KEPT = 16;

type Zone = { format: Intl.DateTimeFormat | null; offsets: Map<number, number> };
const zones = new Map<string, Zone>();

const zoneOf = (timeZone: string): Zone => {
  const known = zones.get(timeZone);
  if (known !== undefined) return known;
  let format: Intl.DateTimeFormat | null = null;
  if (timeZone !== 'UTC') {
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short' });
    } catch {
      format = null;
    }
  }
  const zone: Zone = { format, offsets: new Map() };
  if (zones.size >= ZONES_KEPT) zones.clear();
  zones.set(timeZone, zone);
  return zone;
};

const offsetNow = (format: Intl.DateTimeFormat, ms: number): number => {
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let bc = false;
  for (const part of format.formatToParts(ms)) {
    switch (part.type) {
      case 'year':
        year = Number(part.value);
        break;
      case 'month':
        month = Number(part.value);
        break;
      case 'day':
        day = Number(part.value);
        break;
      case 'hour':
        hour = Number(part.value) % 24;
        break;
      case 'minute':
        minute = Number(part.value);
        break;
      case 'second':
        second = Number(part.value);
        break;
      case 'era':
        bc = part.value.startsWith('B');
        break;
      default:
        break;
    }
  }
  const wall = Date.UTC(bc ? 1 - year : year, month - 1, day, hour, minute, second);
  const floored = ms - (((ms % 1000) + 1000) % 1000);
  const offset = wall - floored;
  return Number.isFinite(offset) ? offset : 0;
};

/** The zone's offset from UTC at instant `ms`, in milliseconds (positive east of Greenwich). */
export const zoneOffsetMs = (ms: number, timeZone: string): number => {
  if (!Number.isFinite(ms)) return 0;
  const zone = zoneOf(timeZone);
  if (zone.format === null) return 0;
  const key = Math.floor(ms / QUARTER_HOUR_MS);
  const known = zone.offsets.get(key);
  if (known !== undefined) return known;
  let offset = 0;
  try {
    offset = offsetNow(zone.format, key * QUARTER_HOUR_MS);
  } catch {
    offset = 0;
  }
  if (zone.offsets.size >= OFFSETS_KEPT) zone.offsets.clear();
  zone.offsets.set(key, offset);
  return offset;
};

/** The civil day number (days since 1970-01-01) instant `ms` falls on in the zone. */
export const dayOfInstant = (ms: number, timeZone: string): number => Math.floor((ms + zoneOffsetMs(ms, timeZone)) / DAY_MS);

/** Whether `Intl` knows the zone. */
export const isTimeZone = (timeZone: unknown): timeZone is string => {
  if (typeof timeZone !== 'string' || timeZone.length === 0 || timeZone.length > 64) return false;
  if (timeZone === 'UTC') return true;
  return zoneOf(timeZone).format !== null;
};
