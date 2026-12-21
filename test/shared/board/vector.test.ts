// W7 path grammar and illustration drawing (whiteboard technical design, "Vectors"): only M L H V C S Q T A Z with
// finite numbers, capped, and nothing but commands, two colours and a width comes out.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { IllustrationItem } from '../../../src/shared/board/schema.ts';
import { drawIllustration, parsePathData, VECTOR_TOTAL_COMMANDS_MAX } from '../../../src/shared/board/vector.ts';
import { BOARD_COORD_MAX, BOARD_ILLUSTRATION_LAYER_BYTES_MAX, BOARD_VECTOR_COMMANDS_MAX } from '../../../src/shared/limits.ts';
import { board, page, rng } from './helpers.ts';

/** The commands as one short line, numbers to three places. */
const show = (d: string): string => {
  const result = parsePathData(d);
  if (!result.ok) throw new Error(result.error);
  return result.commands.map((c) => c.map((v) => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000 + 0) : v)).join(' ')).join(' ');
};

const bad = (d: string): string => {
  const result = parsePathData(d);
  assert.equal(result.ok, false, `should be refused: ${d.slice(0, 60)}`);
  return result.ok ? '' : result.error;
};

describe('parsePathData', () => {
  test('every command, absolute and relative', () => {
    assert.equal(show('M10 20 L30 40 H50 V60 Z'), 'M 10 20 L 30 40 L 50 40 L 50 60 Z');
    assert.equal(show('m10 20 l30 40 h50 v60 z'), 'M 10 20 L 40 60 L 90 60 L 90 120 Z');
    assert.equal(show('M0 0 C1 2 3 4 5 6 c1 2 3 4 5 6'), 'M 0 0 C 1 2 3 4 5 6 C 6 8 8 10 10 12');
    assert.equal(show('M0 0 Q1 2 3 4 q1 2 3 4'), 'M 0 0 Q 1 2 3 4 Q 4 6 6 8');
  });

  test('S and T mirror the last control point, and only after their own kind', () => {
    assert.equal(show('M0 0 C0 10 8 10 10 0 S20 -10 20 0'), 'M 0 0 C 0 10 8 10 10 0 C 12 -10 20 -10 20 0');
    assert.equal(show('M5 5 S20 -10 20 0'), 'M 5 5 C 5 5 20 -10 20 0');
    assert.equal(show('M0 0 Q5 10 10 0 T20 0 T30 0'), 'M 0 0 Q 5 10 10 0 Q 15 -10 20 0 Q 25 10 30 0');
    assert.equal(show('M0 0 Q5 10 10 0 L12 0 T20 0'), 'M 0 0 Q 5 10 10 0 L 12 0 Q 12 0 20 0');
  });

  test('repeats, extra pairs after M, commas, signs, dots and exponents', () => {
    assert.equal(show('M0,0 1,1 2,2'), 'M 0 0 L 1 1 L 2 2');
    assert.equal(show('m1 1 1 1'), 'M 1 1 L 2 2');
    assert.equal(show('M10-5L1.5.5 +3e1-.5'), 'M 10 -5 L 1.5 0.5 L 30 -0.5');
    assert.equal(show('\n  M 1E2 ,\t2 \r\n'), 'M 100 2');
    assert.equal(show(''), '');
  });

  test('drawing on after Z starts again at the start of the part', () => {
    assert.equal(show('M1 1 L2 2 Z L3 3'), 'M 1 1 L 2 2 Z M 1 1 L 3 3');
    assert.equal(show('M1 1 L2 2 z m1 1 l1 0'), 'M 1 1 L 2 2 Z M 2 2 L 3 2');
  });

  test('arcs become curves of at most a quarter turn that stay on the ellipse and end where asked', () => {
    const half = parsePathData('M0 0 A10 10 0 0 1 20 0');
    assert.ok(half.ok);
    const curves = half.ok ? half.commands.slice(1) : [];
    assert.equal(curves.length, 2);
    let from = [0, 0];
    for (const c of curves) {
      assert.equal(c[0], 'C');
      const [, x1, y1, x2, y2, x, y] = c as readonly ['C', number, number, number, number, number, number];
      for (const t of [0.25, 0.5, 0.75]) {
        const u = 1 - t;
        const px = u ** 3 * (from[0] as number) + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x;
        const py = u ** 3 * (from[1] as number) + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y;
        assert.ok(Math.abs(Math.hypot(px - 10, py) - 10) < 0.01, `off the circle: ${px} ${py}`);
        // Sweep 1 goes the positive way round: from (0, 0) over the top (negative y).
        assert.ok(py < 0);
      }
      from = [x, y];
    }
    assert.equal(from.join(' '), '20 0');
    // Flags may touch each other and the next number.
    assert.equal(show('M0 0a10 10 0 0120 0'), show('M0 0 A10 10 0 0 1 20 0'));
    assert.equal(show('M0 0 A0 5 0 0 0 9 9'), 'M 0 0 L 9 9');
    assert.equal(show('M3 3 A5 5 0 1 1 3 3'), 'M 3 3');
    // Too small a radius is scaled up to reach the end.
    assert.equal(show('M0 0 A1 1 0 0 1 20 0'), show('M0 0 A10 10 0 0 1 20 0'));
  });

  test('anything else is refused with one sentence', () => {
    for (const d of [
      'L1 1', 'Z', '1 1', 'M', 'M1', 'M1 1 L', 'M1 1 R2 2', 'M1 1 <script>', 'M1 1 url(#a)', 'javascript:alert(1)', '<path d="M0 0"/>', 'M NaN 0', 'M Infinity 0', 'M 1e999 0',
      `M ${BOARD_COORD_MAX + 1} 0`, `M ${BOARD_COORD_MAX} 0 l 1 0`, 'M,1 1', 'M1,,1', 'M1 1,', 'M1 1,L2 2', 'M1 1 Z 2 2', 'M0 0 A1 1 0 2 0 5 5', 'M1e 1', 'M. 1', 'M- 1', 'M0 0 ; L1 1',
    ]) {
      const message = bad(d);
      assert.ok(/^The path data .{5,120} at character \d+\.$/.test(message), `${d}: ${message}`);
    }
  });

  test('caps: commands and length', () => {
    assert.ok(parsePathData(`M0 0${'h1'.repeat(BOARD_VECTOR_COMMANDS_MAX - 1)}`).ok);
    assert.ok(/more than 20,000 commands/.test(bad(`M0 0${'h1'.repeat(BOARD_VECTOR_COMMANDS_MAX)}`)));
    assert.ok(/more than 20,000 commands/.test(bad(`M0 0${' a5 5 0 1 1 1 1'.repeat(6_000)}`)));
    assert.ok(/too long/.test(bad(`M0 0${' '.repeat(BOARD_ILLUSTRATION_LAYER_BYTES_MAX)}`)));
  });

  test('about 200,000 hostile characters answer fast, and random text never throws', () => {
    const n = BOARD_ILLUSTRATION_LAYER_BYTES_MAX - 10;
    for (const d of [`M${' '.repeat(n)}`, `M${'9'.repeat(n)}`, `M0 0${'.0'.repeat(n / 2 - 2)}`, `M0 0${'-'.repeat(n)}`, `M0 0${',1'.repeat(n / 2 - 2)}`, `M0 0 ${'z'.repeat(n)}`, `M1e${'9'.repeat(n)} 0`, `M0 0${'a1 1 0 0 0 1 1'.repeat(n / 20)}`]) {
      const from = performance.now();
      parsePathData(d);
      assert.ok(performance.now() - from < 1_000, d.slice(0, 20));
    }
    const random = rng(7);
    const letters = 'MLHVCSQTAZmlhvcsqtaz0123456789 ,.-+eE';
    for (let i = 0; i < 3_000; i += 1) {
      let d = 'M0 0 ';
      for (let k = 0; k < 60; k += 1) d += letters[Math.floor(random() * letters.length)];
      const result = parsePathData(d);
      if (result.ok) assert.ok(result.commands.every((c) => c.slice(1).every((v) => Number.isFinite(v) && Math.abs(v as number) <= BOARD_COORD_MAX)), d);
    }
  });
});

describe('drawIllustration', () => {
  const item = (layers: unknown): IllustrationItem => ({ id: 'art', type: 'illustration', x: 100, y: 200, layers }) as unknown as IllustrationItem;
  const layer = (paths: unknown[], extra: Record<string, unknown> = {}) => ({ name: 'l', visible: true, paths, ...extra });

  test('visible layers in order, placed at the item, with the fixed keys only', () => {
    const art = item([
      layer([{ d: 'M0 0 L10 10', stroke: 'red', width: 4, onload: 'x', href: 'http://x', style: 'a' }, { d: 'M1 1 h1' }]),
      layer([{ d: 'M0 0 h500' }], { visible: false }),
      layer([{ d: 'M0 0 h2', fill: 'url(#a)', stroke: '#12ab34' }], { recolor: 'blue' }),
      layer([{ d: 'M0 0 h2', fill: 'yellow', stroke: 'ink' }], { recolor: 'javascript:x' }),
    ]);
    const read = parseBoard(JSON.stringify(board([page('pg_1', [art])])));
    // The file itself is accepted: a bad colour is only a warning there, and it is not passed on here.
    assert.ok(read.ok);
    const drawn = drawIllustration(art);
    assert.equal(
      JSON.stringify(drawn.shapes),
      JSON.stringify([
        { layer: 0, commands: [['M', 100, 200], ['L', 110, 210]], width: 4, stroke: 'red' },
        { layer: 0, commands: [['M', 101, 201], ['L', 102, 201]], width: 2, fill: 'ink' },
        { layer: 2, commands: [['M', 100, 200], ['L', 102, 200]], width: 2, stroke: 'blue' },
        { layer: 3, commands: [['M', 100, 200], ['L', 102, 200]], width: 2, fill: 'yellow', stroke: 'ink' },
      ]),
    );
    assert.equal(JSON.stringify(drawn.bounds), JSON.stringify({ x: 98, y: 198, w: 14, h: 14 }));
    assert.equal(drawn.problems.length, 0);
  });

  test('a path that cannot be read is left out and said, the rest draws', () => {
    const drawn = drawIllustration(item([layer([{ d: '<svg/>' }, { d: 'M0 0 h1' }, { d: 5 }, null, { d: 'M0 0 h1', stroke: 'red', width: 0 }])]));
    assert.equal(drawn.shapes.length, 1);
    assert.equal(drawn.problems.length, 1);
    assert.equal(drawIllustration(item('nope')).shapes.length, 0);
    assert.equal(drawIllustration(item([])).bounds, null);
  });

  test('caps: layers, paths and the whole drawing', () => {
    const many = drawIllustration(item(Array.from({ length: 40 }, () => layer([{ d: 'M0 0 h1' }]))));
    assert.equal(many.shapes.length, 30);
    const paths = drawIllustration(item([layer(Array.from({ length: 2_500 }, () => ({ d: 'M0 0h1' }))), layer([{ d: 'M0 0h1' }])]));
    assert.equal(paths.shapes.length, 2_000);
    const big = `M0 0${'h1'.repeat(19_000)}`;
    const detailed = drawIllustration(item(Array.from({ length: 10 }, () => layer([{ d: big }]))));
    const commands = detailed.shapes.reduce((sum, shape) => sum + shape.commands.length, 0);
    assert.ok(commands > 0 && commands <= VECTOR_TOTAL_COMMANDS_MAX, String(commands));
    assert.ok(detailed.problems.length > 0);
  });
});
