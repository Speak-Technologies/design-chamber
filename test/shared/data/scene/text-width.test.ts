// The text-width estimator (documentation/specs/phase-4-data-technical.md AD-D2): the shipped board sans metrics,
// scaled by size; cuts by whole clusters with an ellipsis and keeps the full text; controls and bidi controls never
// reach a drawn line; long strings are capped before they are measured.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { faceMetrics } from '../../../../src/shared/board/fonts/metrics.ts';
import { cleanText, ELLIPSIS, fitText, keptChars, SCENE_TEXT_MAX, textWidth } from '../../../../src/shared/data/scene/text-width.ts';

describe('textWidth', () => {
  test('is the board sans advances times the size', () => {
    const face = faceMetrics('sans-regular');
    const expected = ((face.advance(0x41) ?? 0) + (face.advance(0x42) ?? 0)) * 20;
    assert.equal(textWidth('AB', 20), expected);
    assert.ok(textWidth('AB', 20, 700) > textWidth('AB', 20));
    assert.equal(textWidth('', 12), 0);
    assert.equal(textWidth('abc', 0), 0);
    assert.equal(textWidth('abc', NaN), 0);
  });

  test('wide characters are one em, combining marks nothing', () => {
    assert.equal(textWidth(String.fromCodePoint(0x4e2d), 10), 10);
    assert.equal(textWidth(`e${String.fromCodePoint(0x301)}`, 10), textWidth('e', 10));
  });
});

describe('fitText', () => {
  test('whole when it fits', () => {
    const fit = fitText('Revenue', 200, 12);
    assert.deepEqual(fit, { text: 'Revenue', full: 'Revenue', cut: false, w: textWidth('Revenue', 12) });
  });

  test('cut by clusters with an ellipsis, never wider than the room, full text kept', () => {
    const text = 'Revenue by region and channel';
    for (const room of [5, 20, 40, 80, 120]) {
      const fit = fitText(text, room, 12);
      assert.ok(fit.w <= room + 0.02, `${fit.w} > ${room}`);
      assert.equal(fit.full, text);
      if (fit.text !== '') assert.ok(fit.text.endsWith(ELLIPSIS));
    }
    assert.equal(fitText(text, 0, 12).text, '');
    assert.equal(fitText(text, NaN, 12).text, '');
  });

  test('never splits an emoji or a flag', () => {
    const family = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    const fit = fitText(`${family}${family}${family}`, 20, 12);
    assert.ok(fit.text === '' || fit.text === `${family}${ELLIPSIS}` || fit.text === ELLIPSIS);
  });

  test('keptChars counts what survived a cut', () => {
    assert.equal(keptChars(fitText('abcdef', 1000, 12)), 6);
    assert.equal(keptChars(fitText('abcdefghijkl', textWidth('ab', 12) + textWidth(ELLIPSIS, 12) + 0.5, 12)), 2);
  });
});

describe('cleanText', () => {
  test('one line, no controls, capped', () => {
    const rlo = String.fromCodePoint(0x202e);
    assert.equal(cleanText(`a\nb\tc${rlo}d\u0000e`), 'a b cde');
    assert.equal(cleanText(42), '');
    assert.equal(cleanText(null), '');
    assert.equal(Array.from(cleanText('x'.repeat(1_000_000))).length, SCENE_TEXT_MAX);
    assert.equal(cleanText('abcdef', 3), 'abc');
    // A cut never leaves half a surrogate pair.
    assert.equal(cleanText('\u{1f600}\u{1f600}', 1), '\u{1f600}');
  });
});
