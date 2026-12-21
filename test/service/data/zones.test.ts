// A date and time written with no offset is a wall time (AD-D4 step 6): it is the same day and the same hour on every
// computer, so its buckets, filters, comparisons and the way it is written never follow the service's time zone. A
// date and time WITH an offset is an instant, and falls on the day it is in the computer's zone (AD-D7).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const child = path.join(path.dirname(fileURLToPath(import.meta.url)), 'zone-child.ts');
const ZONES = ['UTC', 'America/New_York', 'Europe/Berlin', 'Pacific/Kiritimati'];
const DAY = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

type Out = { zone: string; wall: unknown; instant: { chart: { x: number[]; y: number[] }; shown: string[] } };
const inZone = async (zone: string, mode = 'inferred'): Promise<Out> => {
  const { stdout } = await run(process.execPath, [child, mode], { env: { ...process.env, TZ: zone }, timeout: 60_000 });
  return JSON.parse(stdout) as Out;
};

const WALL = {
  chart: { x: [DAY('2026-03-01'), DAY('2026-03-02')], y: [30, 40] },
  after: 40,
  exact: 20,
  filtered: 40,
  filteredChart: [40],
  shown: ['Mar 1, 2026, 02:00 AM', 'Mar 1, 2026, 11:30 PM', 'Mar 2, 2026, 09:00 AM'],
  latest: 'Mar 2, 2026, 09:00 AM',
  calc: [[DAY('2026-03-01'), 30], [DAY('2026-03-02'), 40]],
};

describe('time zones', () => {
  for (const mode of ['inferred', 'hinted']) {
    test(`a column with no time zone gives the same days, numbers and words in every zone (${mode} types)`, { timeout: 120_000 }, async () => {
      const outs = await Promise.all(ZONES.map((zone) => inZone(zone, mode)));
      assert.deepEqual(outs.map((out) => out.zone), ZONES, 'each child ran in its zone');
      for (const out of outs) assert.deepEqual(out.wall, WALL, out.zone);
    });
  }

  test('a column with offsets falls on the day it is in the computer\'s zone', { timeout: 120_000 }, async () => {
    const [utc, newYork, kiritimati] = await Promise.all([inZone('UTC'), inZone('America/New_York'), inZone('Pacific/Kiritimati')]);
    assert.deepEqual(utc?.instant.chart, { x: [DAY('2026-03-01'), DAY('2026-03-02')], y: [30, 40] });
    // 02:00Z is still 28 February in New York (21:00).
    assert.deepEqual(newYork?.instant.chart, { x: [DAY('2026-02-28'), DAY('2026-03-01'), DAY('2026-03-02')], y: [10, 20, 40] });
    // Kiritimati is 14 hours ahead: 23:30Z and 09:00Z are both 2 March there.
    assert.deepEqual(kiritimati?.instant.chart, { x: [DAY('2026-03-01'), DAY('2026-03-02')], y: [10, 60] });
    assert.equal(newYork?.instant.shown[0], 'Feb 28, 2026, 09:00 PM');
  });
});
