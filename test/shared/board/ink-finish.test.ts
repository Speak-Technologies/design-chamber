// Simplifying, smoothing and finishing a stroke: the endpoints never move, a stroke never exceeds the point cap, the
// line never moves further than its bound, and 5,000 points take milliseconds. Property tests replay 1,000 seeds.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { finishStroke } from '../../../src/shared/board/ink/finish.ts';
import { INK_POINTS_MAX, type InkPoint } from '../../../src/shared/board/ink/points.ts';
import { decimate, lodIndexFor, lodSets, rdp, simplifyToCap, toleranceForZoom } from '../../../src/shared/board/ink/simplify.ts';
import { chaikinPass, smooth } from '../../../src/shared/board/ink/smooth.ts';
import { BRUSHES } from '../../../src/shared/board/ink/brushes.ts';
import { flatOf, handStroke, HOSTILE, maxDeviation } from './ink-helpers.ts';
import { int, rng } from './helpers.ts';

const same = (a: InkPoint | undefined, b: InkPoint | undefined): boolean => a !== undefined && b !== undefined && a.x === b.x && a.y === b.y && a.p === b.p;

describe('rdp', () => {
  test('drops points within the tolerance of the line, keeps the corner, and keeps both ends as they are', () => {
    const line: InkPoint[] = [{ x: 0, y: 0, p: 0.1 }, { x: 5, y: 0.2, p: 0.5 }, { x: 10, y: 0, p: 0.5 }, { x: 10, y: 10, p: 0.9 }];
    const out = rdp(line, 1);
    assert.deepEqual(out.map((p) => [p.x, p.y]), [[0, 0], [10, 0], [10, 10]]);
    assert.ok(same(out[0], line[0]) && same(out[out.length - 1], line[3]));
  });

  test('no tolerance, a bad tolerance, or two points keeps everything', () => {
    const line = handStroke(1, 50);
    for (const t of [0, -1, NaN, Infinity] as number[]) assert.equal(rdp(line, t).length, 50);
    assert.equal(rdp(line.slice(0, 2), 5).length, 2);
    assert.equal(rdp([], 5).length, 0);
  });

  test('a 50,000 point stroke does not overflow the stack', () => {
    const line = handStroke(9, 50_000);
    assert.ok(rdp(line, 0.5).length < 50_000);
  });

  test('every dropped point stays within the tolerance (1,000 seeds)', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const line = handStroke(seed, int(random, 2, 120));
      const tolerance = 0.2 + random() * 6;
      const out = rdp(line, tolerance);
      assert.ok(same(out[0], line[0]) && same(out[out.length - 1], line[line.length - 1]), `seed ${seed}: ends`);
      assert.ok(maxDeviation(line, out) <= tolerance + 1e-9, `seed ${seed}: deviation`);
    }
  });
});

describe('simplifyToCap and decimate', () => {
  test('the result never exceeds the cap, whatever the input, and keeps both ends', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = rng(seed);
      const line = handStroke(seed, int(random, 100, 3000));
      const cap = int(random, 2, 60);
      const out = simplifyToCap(line, 0.01, cap);
      assert.ok(out.length <= cap && out.length >= 2, `seed ${seed}: ${out.length} of ${cap}`);
      assert.ok(same(out[0], line[0]) && same(out[out.length - 1], line[line.length - 1]), `seed ${seed}: ends`);
    }
  });

  test('a zigzag that RDP cannot thin is decimated to the cap', () => {
    const zig: InkPoint[] = [];
    for (let i = 0; i < 400; i += 1) zig.push({ x: i, y: i % 2 === 0 ? 0 : 1000, p: 0.5 });
    assert.ok(simplifyToCap(zig, 0.001, 50).length <= 50);
    assert.ok(decimate(zig, 3).length === 3);
    assert.ok(same(decimate(zig, 3)[2], zig[399]));
  });

  test('a cap above the board limit is the board limit', () => {
    const out = finishStroke(flatOf(handStroke(3, 20_000)), { cap: 1e9 });
    assert.ok(out.points.length <= INK_POINTS_MAX);
  });

  test('tolerance follows the zoom (half a screen pixel) and the sets get coarser', () => {
    assert.equal(toleranceForZoom(1), 0.5);
    assert.ok(toleranceForZoom(0.1) > toleranceForZoom(1) && toleranceForZoom(4) < toleranceForZoom(1));
    assert.equal(toleranceForZoom(NaN), 0.5);
    const [fine, medium, coarse] = lodSets(handStroke(5, 2000));
    assert.ok(fine.length >= medium.length && medium.length >= coarse.length && coarse.length >= 2);
    assert.deepEqual([lodIndexFor(1), lodIndexFor(0.4), lodIndexFor(0.1), lodIndexFor(NaN)], [0, 1, 2, 0]);
  });
});

describe('smooth', () => {
  test('Chaikin never moves the first or last point, and carries pressure along', () => {
    const line: InkPoint[] = [{ x: 0, y: 0, p: 0 }, { x: 10, y: 0, p: 1 }, { x: 10, y: 10, p: 0.5 }];
    const pass = chaikinPass(line);
    assert.ok(same(pass[0], line[0]) && same(pass[pass.length - 1], line[2]));
    assert.equal(pass[1]?.p, 0.75, 'pressure interpolated a quarter and three quarters along');
    assert.deepEqual(chaikinPass(line.slice(0, 2)), line.slice(0, 2));
  });

  test('the line moves no further than maxError, and smoothing a corner under a small bound stops', () => {
    const corner: InkPoint[] = [{ x: 0, y: 0, p: 0.5 }, { x: 100, y: 0, p: 0.5 }, { x: 100, y: 100, p: 0.5 }];
    assert.equal(smooth(corner, { maxError: 0.5 }).passes, 0, 'a right angle moves more than 0.5, so no pass is made');
    const loose = smooth(corner, { maxError: 50 });
    assert.ok(loose.passes >= 1 && loose.error <= 50);
  });

  test('every seed: ends untouched, error within the bound, the old line within the reported error of the new one (1,000 seeds)', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const line = handStroke(seed, int(random, 3, 80));
      const maxError = 0.3 + random() * 5;
      const out = smooth(line, { maxError, maxPasses: 4 });
      assert.ok(same(out.points[0], line[0]) && same(out.points[out.points.length - 1], line[line.length - 1]), `seed ${seed}: ends`);
      assert.ok(out.error <= maxError + 1e-9, `seed ${seed}: error ${out.error} > ${maxError}`);
      assert.ok(maxDeviation(line, out.points) <= out.error + 1e-6, `seed ${seed}: deviation ${maxDeviation(line, out.points)} > ${out.error}`);
    }
  });
});

describe('finishStroke', () => {
  test('keeps the pen\'s first and last point exactly, and the stroke stays near what was drawn (1,000 seeds)', () => {
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const line = handStroke(seed, int(random, 2, 400));
      const zoom = 0.2 + random() * 3;
      const width = 1 + random() * 20;
      const out = finishStroke(flatOf(line), { zoom, width, brush: BRUSHES.pen });
      assert.ok(out.points.length >= 2 && out.points.length <= INK_POINTS_MAX, `seed ${seed}: ${out.points.length} points`);
      const first = line[0] as InkPoint;
      const last = line[line.length - 1] as InkPoint;
      const clamp = (n: number): number => Math.min(1_000_000, Math.max(-1_000_000, n));
      assert.equal(out.points[0]?.x, clamp(first.x), `seed ${seed}: first x`);
      assert.equal(out.points[0]?.y, clamp(first.y));
      assert.equal(out.points[out.points.length - 1]?.x, clamp(last.x), `seed ${seed}: last x`);
      assert.equal(out.points[out.points.length - 1]?.y, clamp(last.y));
      const tolerance = toleranceForZoom(zoom);
      // thinned by half a tolerance, smoothed within `error`, thinned again by a quarter: the sum bounds the move.
      const bound = tolerance * 0.5 + out.error + tolerance * 0.25 + 1e-6;
      assert.ok(maxDeviation(line, out.points) <= bound + tolerance * 0.01, `seed ${seed}: moved ${maxDeviation(line, out.points)} > ${bound}`);
    }
  });

  test('a tap becomes a dot (two equal points); nothing usable gives nothing', () => {
    const dot = finishStroke([5, 6, 0.5]);
    assert.equal(dot.points.length, 2);
    assert.ok(same(dot.points[0], dot.points[1]));
    assert.deepEqual(finishStroke([]).points, []);
    assert.deepEqual(finishStroke(null).points, []);
    assert.deepEqual(finishStroke([NaN, NaN, 0.5]).points, []);
  });

  test('accepts points as objects, and never throws on hostile data', () => {
    assert.equal(finishStroke([{ x: 0, y: 0, p: 0.5 }, { x: 50, y: 0, p: 0.5 }]).points.length, 2);
    for (const bad of HOSTILE) {
      assert.doesNotThrow(() => finishStroke(bad));
      assert.doesNotThrow(() => finishStroke([bad, bad, bad, 0, 0, 0.5, 10, 10, 0.5]));
      assert.doesNotThrow(() => finishStroke([0, 0, 0.5, 9, 9, 0.5], { zoom: bad as number, width: bad as number, cap: bad as number }));
    }
  });

  test('a stroke of 20,000 jittery points is cut down to the cap', () => {
    const out = finishStroke(flatOf(handStroke(77, 20_000)), { zoom: 8 });
    assert.ok(out.points.length <= INK_POINTS_MAX);
  });

  test('turning smoothing off keeps the corners the user drew', () => {
    const corner = [0, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5];
    const raw = finishStroke(corner, { smooth: false });
    assert.deepEqual(raw.points.map((p) => [p.x, p.y]), [[0, 0], [100, 0], [100, 100]]);
  });
});

describe('speed', () => {
  test('simplifying and smoothing a 5,000 point stroke takes a few milliseconds', () => {
    const flat = flatOf(handStroke(42, 5000));
    for (let i = 0; i < 20; i += 1) finishStroke(flat); // warm the JIT, as a drawing session would
    const runs: number[] = [];
    for (let i = 0; i < 15; i += 1) {
      const t = performance.now();
      finishStroke(flat);
      runs.push(performance.now() - t);
    }
    runs.sort((a, b) => a - b);
    const median = runs[Math.floor(runs.length / 2)] as number;
    process.stderr.write(`ink: finishStroke(5,000 points) median ${median.toFixed(2)} ms, best ${(runs[0] as number).toFixed(2)} ms, worst ${(runs[runs.length - 1] as number).toFixed(2)} ms\n`);
    // The budget is for slow CI runners (11.66 ms on a shared runner against 6 ms here); a quadratic pass costs hundreds.
    assert.ok(median < 40, `median ${median} ms`);
  });
});
