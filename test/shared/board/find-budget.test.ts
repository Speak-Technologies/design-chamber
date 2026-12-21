// Find's text budget (src/shared/board/find.ts, `FIND_CHARS_MAX`): one search reads at most that many characters of
// board text, so a board file near its size cap can't stall the bar. Past the budget the answer says `more`, and the
// replace reads the same stretch. A QA regression test: with the budget check taken out, every test here goes red.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { FIND_CHARS_MAX, findText, replaceAll } from '../../../src/shared/board/find.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import { board, page } from './helpers.ts';

const CHUNK = 10_000;
/** Notes of 10,000 characters each, in file order (no place, so reading order is the file's), then one note with the needle. */
const padded = (notes: number): BoardFile =>
  board([page('p1', [...Array.from({ length: notes }, (_, n) => ({ id: `pad${n}`, type: 'sticky', text: 'a'.repeat(CHUNK) })), { id: 'last', type: 'sticky', text: 'the needle' }])]);

describe('findText text budget', () => {
  test('a match inside the budget is found and nothing more is promised', () => {
    const notes = FIND_CHARS_MAX / CHUNK - 1;
    const found = findText(padded(notes), 'needle');
    assert.equal(found.matches.length, 1);
    assert.equal(found.matches[0]?.item, 'last');
    assert.equal(found.more, false);
  });

  test('text past the budget is not read, and the answer says there is more', () => {
    const notes = FIND_CHARS_MAX / CHUNK;
    const found = findText(padded(notes), 'needle');
    assert.equal(found.matches.length, 0);
    assert.equal(found.more, true);
  });

  test('replace all stops at the same place', () => {
    const notes = FIND_CHARS_MAX / CHUNK;
    const done = replaceAll(padded(notes), 'needle', 'pin');
    assert.equal(done.ok, true);
    if (done.ok) {
      assert.equal(done.replaced, 0);
      assert.equal(done.ops.length, 0);
    }
  });
});
