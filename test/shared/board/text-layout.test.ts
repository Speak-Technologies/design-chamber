// Text layout from our own font metrics (documentation/specs/phase-4-whiteboard-technical.md AD-2, §19.1
// text-layout row). Golden widths below were computed independently with fontTools from the shipped font files
// (sum of hmtx advances / unitsPerEm × size), so an off-by-one in the metrics or the decoder turns them red.
// The metrics drift test is in font-metrics.test.ts.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_TEXT_MAX } from '../../../src/shared/limits.ts';
import { BOARD_FACES } from '../../../src/shared/board/fonts/faces.ts';
import { faceMetrics } from '../../../src/shared/board/fonts/metrics.ts';
import {
  CHECK_BOX_EM,
  FALLBACK_EM,
  INDENT_EM,
  LINE_HEIGHT,
  MARKER_EM,
  WIDE_EM,
  clustersOf,
  fitLadder,
  fitText,
  layoutText,
  type LayoutStyle,
  type TextLayout,
} from '../../../src/shared/board/fonts/layout.ts';
import type { RichText } from '../../../src/shared/board/schema.ts';

const SANS: LayoutStyle = { font: 'sans', size: 16 };
const texts = (layout: TextLayout): string[] => layout.lines.map((line) => line.spans.map((span) => span.text).join(''));
const near = (actual: number, expected: number, what: string): void => assert.ok(Math.abs(actual - expected) < 0.002, `${what}: ${actual} vs ${expected}`);

describe('widths from the bundled fonts (golden, from fontTools)', () => {
  test('Inter, Source Serif 4 bold, Shantell Sans italic and JetBrains Mono measure as the fonts say', () => {
    near(layoutText('Hello world,', SANS, null).width, 90.0546875, 'Inter Regular 16');
    near(layoutText('this is a sticky', SANS, null).width, 106.2890625, 'Inter Regular 16');
    near(layoutText('Quarterly plan', { font: 'serif', size: 20, bold: true }, null).width, 136.02, 'Source Serif 4 Bold 20');
    near(layoutText('Sketch idea', { font: 'hand', size: 24, italic: true }, null).width, 137.088, 'Shantell Sans Italic 24');
    near(layoutText('const x = 1;', { font: 'mono', size: 14 }, null).width, 100.8, 'JetBrains Mono 14');
  });

  test('a code run is measured in mono, a bold run in the bold face', () => {
    const rich: RichText = { blocks: [{ type: 'p', runs: [{ t: 'const x = 1;', code: true }] }] };
    const layout = layoutText(rich, { font: 'hand', size: 14 }, null);
    near(layout.width, 100.8, 'code run');
    assert.equal(layout.lines[0]?.spans[0]?.face, 'mono-regular');
    const bold = layoutText({ blocks: [{ type: 'p', runs: [{ t: 'Quarterly plan', b: true }] }] }, { font: 'serif', size: 20 }, null);
    near(bold.width, 136.02, 'bold run');
    assert.deepEqual(bold.faces, ['serif-bold']);
  });

  test('fallbacks: CJK and emoji 1 em, other uncovered characters 0.6 em, a character the hand face lacks takes the sans width', () => {
    near(layoutText('日本', SANS, null).width, 2 * WIDE_EM * 16, 'CJK');
    near(layoutText('😀', SANS, null).width, WIDE_EM * 16, 'emoji');
    near(layoutText('👨‍👩‍👧', SANS, null).width, WIDE_EM * 16, 'a ZWJ family is one emoji');
    near(layoutText('🇬🇧', SANS, null).width, WIDE_EM * 16, 'a flag is one emoji');
    near(layoutText('اب', SANS, null).width, 2 * FALLBACK_EM * 16, 'Arabic (no bundled face)');
    const hand = faceMetrics('hand-regular');
    const sans = faceMetrics('sans-regular');
    let cp = 0x370;
    while (cp < 0x2000 && !(hand.advance(cp) === undefined && sans.advance(cp) !== undefined && (sans.advance(cp) ?? 0) > 0)) cp += 1;
    assert.ok(cp < 0x2000, 'a character in the sans subset but not the hand one exists');
    const layout = layoutText(String.fromCodePoint(cp), { font: 'hand', size: 10 }, null);
    near(layout.width, (sans.advance(cp) ?? 0) * 10, `U+${cp.toString(16)} from the sans`);
    assert.deepEqual(layout.faces, ['hand-regular', 'sans-regular'], 'the sans is listed so an export embeds it');
  });

  test('zero-width characters and bidi controls take no width; tabs take four spaces', () => {
    const plain = layoutText('ab', SANS, null).width;
    near(layoutText('a​b­⁠', SANS, null).width, plain, 'ZWSP, soft hyphen, word joiner');
    const cleaned = layoutText('a‮b⁦‏', SANS, null);
    near(cleaned.width, plain, 'bidi controls are removed');
    assert.equal(texts(cleaned)[0], 'ab', 'and never reach a renderer');
    near(layoutText('a\tb', SANS, null).width, plain + 4 * (faceMetrics('sans-regular').advance(32) ?? 0) * 16, 'tab');
  });
});

describe('line breaking', () => {
  test('wraps at spaces on a fixed width; spaces at a line end hang', () => {
    const layout = layoutText('Hello world, this is a sticky note with some text', SANS, 120);
    assert.deepEqual(texts(layout), ['Hello world,', 'this is a sticky', 'note with some', 'text']);
    for (const line of layout.lines) assert.ok(line.width <= 120, `${line.width} fits`);
    near(layout.lines[0]?.width ?? 0, 90.0546875, 'no trailing space counted');
    assert.equal(layout.broken, false);
    near(layout.height, 4 * 16 * LINE_HEIGHT, 'four lines');
  });

  test('a word wider than the line alone is split by cluster, and says so', () => {
    const layout = layoutText('Supercalifragilisticexpialidocious', SANS, 80);
    assert.equal(layout.broken, true);
    assert.equal(texts(layout).join(''), 'Supercalifragilisticexpialidocious');
    for (const line of layout.lines) assert.ok(line.width <= 80);
    const tiny = layoutText('abc', SANS, 0);
    assert.deepEqual(texts(tiny), ['a', 'b', 'c'], 'at least one cluster a line, even with no room');
  });

  test('a split never cuts a cluster: emoji sequences, flags, combining marks', () => {
    const text = 'é́👨‍👩‍👧🇬🇧👍🏽';
    assert.deepEqual(clustersOf(text), ['é́', '👨‍👩‍👧', '🇬🇧', '👍🏽']);
    assert.deepEqual(texts(layoutText(text, SANS, 1)), clustersOf(text));
  });

  test('CJK breaks between ideographs, never before closing or after opening punctuation', () => {
    const layout = layoutText('日本語のテキスト、改行。テスト', SANS, 70);
    assert.deepEqual(texts(layout), ['日本語の', 'テキス', 'ト、改', '行。テス', 'ト']);
    assert.equal(layout.broken, false, 'CJK breaks are allowed breaks, not split words');
    for (const line of texts(layout)) assert.ok(!/^[、。」』）]/u.test(line), `no line starts with closing punctuation: ${line}`);
    const opening = layoutText('ab「日本」', SANS, layoutText('ab「', SANS, null).width + 1);
    assert.deepEqual(texts(opening)[0], 'ab', 'the opening bracket goes down with the ideograph after it');
    for (const line of texts(layoutText('「日本」「日本」「日本」', SANS, 50))) assert.ok(!line.endsWith('「'), `no line ends with opening punctuation: ${line}`);
  });

  test('hyphens break after, not before a digit; no-break spaces and word joiners glue', () => {
    const wordWidth = Math.max(layoutText('well-', SANS, null).width, layoutText('known', SANS, null).width) + 1;
    assert.deepEqual(texts(layoutText('well-known', SANS, wordWidth)), ['well-', 'known']);
    const minus = layoutText('a -5', SANS, layoutText('a -', SANS, null).width + 1);
    assert.ok(!texts(minus).includes('a -'), '"-5" stays together');
    const glued = layoutText('100 km', SANS, 30);
    assert.equal(glued.broken, true, 'a no-break space joins the two words into one');
    assert.ok(!texts(glued).some((line) => line === '100 '), 'never breaks after the no-break space as if it were a space');
    assert.deepEqual(texts(layoutText('one​two', SANS, layoutText('one', SANS, null).width + 1)), ['one​', 'two'], 'zero width space is a break');
  });

  test('explicit line breaks; \\r dropped; empty lines kept; empty text has no lines', () => {
    assert.deepEqual(texts(layoutText('a\r\n\nb', SANS, 200)), ['a', '', 'b']);
    const empty = layoutText('', SANS, 200);
    assert.deepEqual(texts(empty), ['']);
    assert.deepEqual(layoutText({ blocks: [] }, SANS, 200).lines, []);
    assert.deepEqual(layoutText(null, SANS, 200).lines, []);
  });

  test('no wrapping when the width is null: the width is the widest line', () => {
    const layout = layoutText('short\na much longer line here', SANS, null);
    assert.equal(layout.lines.length, 2);
    near(layout.width, layout.lines[1]?.width ?? 0, 'widest line');
    assert.equal(layout.boxWidth, layout.width);
  });
});

describe('alignment, direction, overflow', () => {
  test('left, center and right place the line in the box', () => {
    const w = layoutText('Hello', SANS, null).width;
    assert.equal(layoutText('Hello', { ...SANS, align: 'left' }, 200).lines[0]?.left, 0);
    near(layoutText('Hello', { ...SANS, align: 'center' }, 200).lines[0]?.left ?? 0, (200 - w) / 2, 'center');
    near(layoutText('Hello', { ...SANS, align: 'right' }, 200).lines[0]?.left ?? 0, 200 - w, 'right');
  });

  test('a right-to-left paragraph aligns right by default and places its spans from the right', () => {
    const rich: RichText = { blocks: [{ type: 'p', runs: [{ t: 'שלום ' }, { t: 'עולם', b: true }] }] };
    const layout = layoutText(rich, SANS, 200);
    const line = layout.lines[0];
    assert.equal(line?.dir, 'rtl');
    near((line?.left ?? 0) + (line?.width ?? 0), 200, 'right aligned');
    const [first, second] = line?.spans ?? [];
    assert.ok(first !== undefined && second !== undefined);
    assert.equal(first.dir, 'rtl');
    assert.ok(first.x > second.x, 'the first run in reading order is on the right');
    near(first.x + first.width, 200, 'first run ends at the right edge');
    assert.equal(layoutText('hello שלום', SANS, 200).lines[0]?.dir, 'ltr', 'first strong character decides');
    assert.equal(layoutText('123 שלום', SANS, 200).lines[0]?.dir, 'rtl', 'digits are not strong');
    assert.equal(layoutText('שלום', { ...SANS, dir: 'ltr' }, 200).lines[0]?.dir, 'ltr', 'a forced direction wins');
  });

  test('overflow: taller than maxHeight; text past the caps is cut and reported', () => {
    assert.equal(layoutText('one\ntwo', { ...SANS, maxHeight: 16 * LINE_HEIGHT * 2 }, 100).overflow, false);
    assert.equal(layoutText('one\ntwo\nthree', { ...SANS, maxHeight: 16 * LINE_HEIGHT * 2 }, 100).overflow, true);
    const long = layoutText('x'.repeat(BOARD_TEXT_MAX + 50), SANS, null);
    assert.equal(long.truncated, true);
    assert.equal(long.overflow, true);
    assert.equal(texts(long)[0]?.length, BOARD_TEXT_MAX);
    const pair = layoutText('a'.repeat(BOARD_TEXT_MAX - 1) + '😀', SANS, null);
    assert.ok(!/[\ud800-\udbff]$/.test(texts(pair)[0] ?? ''), 'never ends on half a surrogate pair');
  });
});

describe('rich text', () => {
  test('lists: bullets, numbers that count per level and restart, check boxes; indent per level', () => {
    const rich: RichText = {
      blocks: [
        { type: 'li', runs: [{ t: 'one' }] },
        { type: 'oli', runs: [{ t: 'first' }] },
        { type: 'oli', indent: 1, runs: [{ t: 'inner' }] },
        { type: 'oli', runs: [{ t: 'second' }] },
        { type: 'p', runs: [{ t: 'break' }] },
        { type: 'oli', runs: [{ t: 'again' }] },
        { type: 'check', checked: true, runs: [{ t: 'done' }] },
      ],
    };
    const layout = layoutText(rich, SANS, 300);
    const markers = layout.lines.map((line) => (line.marker === null ? null : line.marker.kind === 'check' ? `check:${line.marker.checked}` : line.marker.text));
    assert.deepEqual(markers, ['•', '1.', '1.', '2.', null, '1.', 'check:true']);
    near(layout.lines[0]?.left ?? 0, MARKER_EM * 16, 'list text after the marker column');
    near(layout.lines[2]?.left ?? 0, (INDENT_EM + MARKER_EM) * 16, 'indent 1');
    near(layout.lines[4]?.left ?? 0, 0, 'a paragraph has no marker column');
    const check = layout.lines[6]?.marker;
    assert.ok(check?.kind === 'check');
    near(check.box.w, CHECK_BOX_EM * 16, 'check box size');
    assert.equal(layout.lines[6]?.checked, true);
  });

  test('a line break inside a run starts a new line of the same block; the marker is only on the first', () => {
    const layout = layoutText({ blocks: [{ type: 'li', runs: [{ t: 'a\nb' }] }] }, SANS, 300);
    assert.equal(layout.lines.length, 2);
    assert.notEqual(layout.lines[0]?.marker, null);
    assert.equal(layout.lines[1]?.marker, null);
    near(layout.lines[1]?.left ?? 0, MARKER_EM * 16, 'continuation keeps the indent');
  });

  test('runs keep their marks; a link or mention is never merged into the text beside it', () => {
    const rich: RichText = { blocks: [{ type: 'p', runs: [{ t: 'see ' }, { t: 'here', link: 'https://example.com' }, { t: ' and ' }, { t: '@Page', mention: { page: 'p1' } }, { t: ' ok', u: true }] }] };
    const spans = layoutText(rich, SANS, 400).lines[0]?.spans ?? [];
    assert.deepEqual(spans.map((s) => [s.text, s.link, s.mention, s.underline]), [
      ['see ', null, false, false],
      ['here', 'https://example.com', false, false],
      [' and ', null, false, false],
      ['@Page', null, true, false],
      [' ok', null, false, true],
    ]);
    for (let i = 1; i < spans.length; i += 1) near(spans[i]?.x ?? 0, (spans[i - 1]?.x ?? 0) + (spans[i - 1]?.width ?? 0), 'spans are contiguous');
  });

  test('malformed rich text reads as what it can: bad blocks and runs are skipped, never thrown', () => {
    const bad = { blocks: [null, 3, { type: 'nope', runs: [{ t: 5 }, { t: 'ok' }, null] }, { runs: 'x' }] } as unknown as RichText;
    assert.deepEqual(texts(layoutText(bad, SANS, 300)), ['ok', '']);
    assert.deepEqual(layoutText({ nope: 1 } as unknown as RichText, SANS, 300).lines, []);
    assert.deepEqual(layoutText(42 as unknown as RichText, SANS, 300).lines, []);
  });
});

describe('shrink then grow (sticky fit: auto)', () => {
  test('the ladder steps down by 10% to the minimum', () => {
    assert.deepEqual(fitLadder(24, 8), [24, 21.5, 19.25, 17.25, 15.5, 14, 12.5, 11.25, 10.25, 9.25, 8.25, 8]);
    assert.deepEqual(fitLadder(8, 8), [8]);
    assert.deepEqual(fitLadder(10, 20), [10], 'a minimum above the size is the size');
  });

  test('picks the largest size that fits without splitting a word, else the smallest and a taller box', () => {
    const box = { w: 100, h: 60 };
    const fit = fitText('a b c d e f g h i j k l m n o p', { font: 'sans', size: 24 }, box);
    assert.equal(fit.size, 14);
    assert.ok(fit.layout.height <= 60 && !fit.layout.broken && fit.shrunk && !fit.grew);
    const bigger = layoutText('a b c d e f g h i j k l m n o p', { font: 'sans', size: 15.5 }, 100);
    assert.ok(bigger.height > 60, 'the next size up does not fit');
    const short = fitText('Hi', { font: 'sans', size: 24 }, box);
    assert.equal(short.size, 24);
    assert.equal(short.shrunk, false);
    const huge = fitText('word '.repeat(200), { font: 'sans', size: 24 }, box);
    assert.equal(huge.size, 8);
    assert.equal(huge.grew, true);
    assert.equal(huge.height, huge.layout.height);
    assert.equal(huge.layout.overflow, false, 'a grown sticky does not overflow');
  });

  test('stable while typing: each added character keeps or lowers the size, never raises it', () => {
    const sentence = 'The quick brown fox jumps over the lazy dog, then naps in the warm afternoon sun for a while.';
    for (const box of [{ w: 160, h: 160 }, { w: 90, h: 120 }, { w: 220, h: 60 }]) {
      let previous = Infinity;
      for (let n = 0; n <= sentence.length; n += 1) {
        const { size } = fitText(sentence.slice(0, n), { font: 'hand', size: 24 }, box);
        assert.ok(size <= previous, `at ${n} chars the size went from ${previous} up to ${size}`);
        previous = size;
      }
    }
  });
});

test('deterministic: the same input gives the same layout, run after run', () => {
  const rich: RichText = { blocks: [{ type: 'p', runs: [{ t: 'Mixed 日本 שלום text 👍🏽 ' }, { t: 'with marks', b: true, i: true, s: true }] }, { type: 'check', runs: [{ t: 'item' }] }] };
  const first = JSON.stringify(layoutText(rich, { font: 'serif', size: 18, align: 'center' }, 140));
  for (let i = 0; i < 20; i += 1) assert.equal(JSON.stringify(layoutText(rich, { font: 'serif', size: 18, align: 'center' }, 140)), first);
});

test('vertical metrics: line height and the baseline from the face', () => {
  const layout = layoutText('a\nb', SANS, 100);
  const m = faceMetrics('sans-regular');
  const lh = 16 * LINE_HEIGHT;
  near(layout.lines[1]?.top ?? 0, lh, 'second line top');
  near(layout.lines[0]?.baseline ?? 0, (lh - (m.ascent + m.descent) * 16) / 2 + m.ascent * 16, 'half leading');
  near(layoutText('a', { ...SANS, lineHeight: 2 }, 100).height, 32, 'own line height');
  assert.equal(BOARD_FACES.length, 16);
});
