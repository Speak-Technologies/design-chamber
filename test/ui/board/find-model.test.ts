// Find and replace on the whiteboard, the pure part (WP-W5): the search the bar runs, the "3 of 12" it shows, how a
// step wraps, what a screen reader hears, the sentence after a replace and where the camera goes for a match.
// Mutations that must turn it red: stepIndex going the wrong way; "N of M" counting from 0; the cap sentence missing;
// the "No matches on this page" offer shown for an all-pages search; keepCurrent jumping to the first match; the
// replace summary dropping the skipped counts; matchCamera zooming past 100%; the scope ignored.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DEFAULT_FIND,
  FIND_MORE_SENTENCE,
  announcement,
  countView,
  keepCurrent,
  matchCamera,
  replaceSummary,
  runFind,
  stepIndex,
  type FindQuery,
} from '../../../src/ui/model/board/find-model.ts';
import { FIND_RESULTS_MAX, REPLACE_BREAK_SENTENCE, replaceAll, replaceOne } from '../../../src/shared/board/find.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';

const sticky = (id: string, x: number, y: number, text: string, more: Record<string, unknown> = {}): BoardItem => ({ id, type: 'sticky', x, y, w: 200, h: 200, text, color: 'yellow', ...more }) as BoardItem;

const board = (): BoardFile =>
  ({
    schema: 'design-chamber/board@1',
    pages: [
      {
        id: 'p1',
        title: 'Launch plan',
        items: [
          sticky('a', 0, 0, 'Launch email'),
          sticky('b', 240, 0, 'Café launch and the cafe menu'),
          sticky('c', 480, 0, 'Relaunching the blog'),
          sticky('lock', 720, 0, 'Locked launch', { lock: true }),
          { id: 'sec', type: 'section', x: 0, y: 300, w: 600, h: 300, title: 'Launch week', color: 'green' },
        ],
      },
      { id: 'p2', title: 'After launch', items: [sticky('d', 0, 0, 'Launch retro'), sticky('e', 240, 0, 'Nothing here')] },
      { id: 'p3', title: 'Empty', items: [sticky('f', 0, 0, 'Different words')] },
    ],
  }) as unknown as BoardFile;

const q = (text: string, more: Partial<FindQuery> = {}): FindQuery => ({ ...DEFAULT_FIND, text, ...more });

// ---- the search the bar runs ----

test('the search covers this page by default and every page when the scope is all pages', () => {
  const here = runFind(board(), q('launch'), 'p1');
  assert.deepEqual([...new Set(here.matches.map((m) => m.page))], ['p1']);
  const all = runFind(board(), q('launch', { scope: 'all' }), 'p1');
  assert.deepEqual([...new Set(all.matches.map((m) => m.page))], ['p1', 'p2']);
  assert.ok(all.matches.length > here.matches.length);
});

test('an empty query, no board or no page finds nothing', () => {
  assert.equal(runFind(board(), q(''), 'p1').matches.length, 0);
  assert.equal(runFind(null, q('launch'), 'p1').matches.length, 0);
  assert.equal(runFind(board(), q('launch'), null).matches.length, 0);
  // Every page is searched whatever page is on show: a, b, c, the locked one, the section title and the second page's note.
  assert.equal(runFind(board(), q('launch', { scope: 'all' }), null).matches.length, 6);
});

test('match case and whole word narrow the matches, accents are ignored', () => {
  const plain = runFind(board(), q('launch'), 'p1').matches.map((m) => m.item);
  assert.ok(plain.includes('c'), 'Relaunching holds launch');
  const whole = runFind(board(), q('launch', { wholeWord: true }), 'p1').matches.map((m) => m.item);
  assert.ok(!whole.includes('c'), 'whole word leaves Relaunching out');
  const cased = runFind(board(), q('launch', { matchCase: true }), 'p1').matches.map((m) => m.item);
  assert.ok(!cased.includes('a'), 'Launch email is not launch when the case counts');
  assert.ok(runFind(board(), q('cafe'), 'p1').matches.some((m) => m.item === 'b'), 'cafe finds Café');
});

test('boxes from the screen put the matches in the order the board reads', () => {
  const boxes = new Map([
    ['a', { x: 900, y: 0, w: 200, h: 200 }],
    ['b', { x: 0, y: 0, w: 200, h: 200 }],
  ]);
  const order = runFind(board(), q('launch'), 'p1', boxes).matches.map((m) => m.item);
  assert.ok(order.indexOf('b') < order.indexOf('a'));
});

// ---- stepping ----

test('Enter goes to the next match and Shift+Enter to the one before, wrapping at both ends', () => {
  assert.equal(stepIndex(12, 2, 1), 3);
  assert.equal(stepIndex(12, 2, -1), 1);
  assert.equal(stepIndex(12, 11, 1), 0);
  assert.equal(stepIndex(12, 0, -1), 11);
  assert.equal(stepIndex(1, 0, 1), 0);
  assert.equal(stepIndex(0, null, 1), null);
});

test('with no match shown yet, next starts at the first and previous at the last', () => {
  assert.equal(stepIndex(5, null, 1), 0);
  assert.equal(stepIndex(5, null, -1), 4);
});

// ---- what the bar says ----

test('the count reads "3 of 12", counting from one', () => {
  const run = { matches: Array.from({ length: 12 }, (_, index) => ({ index, page: 'p1', item: `i${index}`, field: { kind: 'text' as const }, start: 0, end: 1 })), more: false };
  const view = countView(q('x'), run, 2, 3);
  assert.equal(view.text, '3 of 12');
  assert.equal(view.note, null);
  assert.equal(view.kind, 'count');
  assert.equal(countView(q('x'), run, 0, 3).text, '1 of 12');
  assert.equal(countView(q('x'), run, null, 3).text, '12 matches');
  assert.equal(countView(q('x'), { ...run, matches: run.matches.slice(0, 1) }, null, 3).text, '1 match');
});

test('past the cap the count says so and a plain sentence asks for a narrower search', () => {
  const matches = Array.from({ length: FIND_RESULTS_MAX }, (_, index) => ({ index, page: 'p1', item: `i${index}`, field: { kind: 'text' as const }, start: 0, end: 1 }));
  const view = countView(q('x'), { matches, more: true }, 2, 1);
  assert.equal(view.text, '3 of 500+');
  assert.equal(view.note, FIND_MORE_SENTENCE);
  assert.equal(FIND_MORE_SENTENCE, 'More matches than shown. Narrow the search.');
  assert.equal(countView(q('x'), { matches, more: true }, null, 1).text, '500+ matches');
});

test('no matches on this page offers Search all pages, and an all pages search just says no matches', () => {
  const none = { matches: [], more: false };
  const page = countView(q('zzz'), none, null, 3);
  assert.equal(page.text, 'No matches on this page.');
  assert.equal(page.offerAll, true);
  assert.equal(page.kind, 'none');
  const all = countView(q('zzz', { scope: 'all' }), none, null, 3);
  assert.equal(all.text, 'No matches.');
  assert.equal(all.offerAll, false);
  // A board with one page has no other page to offer.
  const single = countView(q('zzz'), none, null, 1);
  assert.equal(single.text, 'No matches.');
  assert.equal(single.offerAll, false);
});

test('an empty query says nothing', () => {
  const view = countView(q(''), { matches: [], more: false }, null, 3);
  assert.equal(view.text, '');
  assert.equal(view.kind, 'idle');
  assert.equal(view.offerAll, false);
});

test('a screen reader hears the place and the page', () => {
  const run = runFind(board(), q('launch', { scope: 'all' }), 'p1');
  assert.equal(announcement(run, 2, 'Launch plan'), `Match 3 of ${run.matches.length} on page Launch plan`);
  assert.equal(announcement({ matches: run.matches, more: true }, 0, 'Launch plan'), `Match 1 of ${run.matches.length} or more on page Launch plan`);
  assert.equal(announcement(run, 0, null), `Match 1 of ${run.matches.length}`);
  assert.equal(announcement({ matches: [], more: false }, null, null), 'No matches');
});

// ---- keeping the place while the board changes ----

test('the current match stays on the same words when the board changes around it', () => {
  const before = runFind(board(), q('launch'), 'p1');
  const at = before.matches.findIndex((m) => m.item === 'b');
  const prev = before.matches[at] ?? null;
  const moved = board();
  moved.pages[0]?.items.unshift(sticky('new', -300, 0, 'Launch first'));
  const after = runFind(moved, q('launch'), 'p1');
  const next = keepCurrent(prev, at, after.matches, null, false);
  assert.equal(after.matches[next ?? -1]?.item, 'b');
});

test('when the current match is gone the same item comes first, then the nearest place', () => {
  const before = runFind(board(), q('launch'), 'p1');
  const at = before.matches.findIndex((m) => m.item === 'lock');
  const prev = before.matches[at] ?? null;
  const gone = board();
  const items = gone.pages[0]?.items ?? [];
  gone.pages[0]?.items.splice(0, items.length, ...items.filter((i) => i.id !== 'lock'));
  const after = runFind(gone, q('launch'), 'p1');
  const next = keepCurrent(prev, at, after.matches, null, false);
  assert.equal(next, Math.min(at, after.matches.length - 1));
  assert.equal(keepCurrent(prev, 40, [], null, false), null);
});

test('with no current match the search starts at the selected item, or the first match', () => {
  const run = runFind(board(), q('launch'), 'p1');
  const lockAt = run.matches.findIndex((m) => m.item === 'lock');
  assert.equal(keepCurrent(null, null, run.matches, 'lock', false), lockAt);
  assert.equal(keepCurrent(null, null, run.matches, null, false), 0);
  assert.equal(keepCurrent(null, null, run.matches, 'not-there', false), 0);
});

test('after Replace a match that is still there (the new words hold the query) is stepped past', () => {
  const run = runFind(board(), q('launch'), 'p1');
  assert.equal(keepCurrent(run.matches[1] ?? null, 1, run.matches, null, true), 2);
  assert.equal(keepCurrent(run.matches[run.matches.length - 1] ?? null, run.matches.length - 1, run.matches, null, true), 0);
});

// ---- replace ----

test('replace all in one go says how many, in how many items, and what it skipped', () => {
  const b = board();
  const result = replaceAll(b, 'launch', 'start', { page: 'p1' });
  assert.ok(result.ok);
  if (!result.ok) return;
  const said = replaceSummary(result);
  assert.match(said, /^Replaced \d+ in \d+ items?\./);
  assert.match(said, /Skipped 1 in a locked item\.$/);
  assert.ok(!said.includes('—'));
});

test('the summary uses plain singular and plural forms and joins the skipped counts', () => {
  const base = { ok: true as const, ops: [], replaced: 1, items: 1, skippedLocked: 0, skippedChips: 0, skippedTooLong: 0 };
  assert.equal(replaceSummary(base), 'Replaced 1 in 1 item.');
  assert.equal(replaceSummary({ ...base, replaced: 8, items: 5, skippedLocked: 2, skippedChips: 1 }), 'Replaced 8 in 5 items. Skipped 2 in locked items and 1 in a mention.');
  assert.equal(replaceSummary({ ...base, replaced: 8, items: 5, skippedLocked: 1, skippedChips: 3, skippedTooLong: 2 }), 'Replaced 8 in 5 items. Skipped 1 in a locked item, 3 in mentions and 2 that would be too long.');
  assert.equal(replaceSummary({ ...base, replaced: 0, items: 0, skippedLocked: 1 }), 'Nothing was replaced. Skipped 1 in a locked item.');
  assert.equal(replaceSummary({ ...base, replaced: 0, items: 0 }), 'Nothing to replace.');
});

test('Replace on one match changes just that one and counts a locked match as skipped', () => {
  const b = board();
  const run = runFind(b, q('launch'), 'p1');
  const one = run.matches.find((m) => m.item === 'a');
  assert.ok(one);
  if (!one) return;
  const result = replaceOne(b, 'launch', 'go', one, { page: 'p1' });
  assert.ok(result.ok);
  if (result.ok) {
    assert.equal(result.replaced, 1);
    assert.equal(replaceSummary(result), 'Replaced 1 in 1 item.');
  }
  const lock = run.matches.find((m) => m.item === 'lock');
  assert.ok(lock);
  if (!lock) return;
  const refused = replaceOne(b, 'launch', 'go', lock, { page: 'p1' });
  assert.ok(refused.ok);
  if (refused.ok) assert.equal(replaceSummary(refused), 'Nothing was replaced. Skipped 1 in a locked item.');
});

test('a replacement with a line break is refused in the shared sentence', () => {
  const result = replaceAll(board(), 'launch', 'a\nb', { page: 'p1' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.message, REPLACE_BREAK_SENTENCE);
});

// ---- where the camera goes ----

const VIEW = { width: 1000, height: 700 };
const NO_INSET = { top: 0, right: 0, bottom: 0, left: 0 };

test('a match already in view and readable leaves the camera alone', () => {
  assert.equal(matchCamera({ x: 100, y: 100, w: 200, h: 200 }, { x: 0, y: 0, scale: 1 }, VIEW, NO_INSET), null);
});

test('a match out of view is centred at no more than 100%', () => {
  const to = matchCamera({ x: 3000, y: 2000, w: 200, h: 200 }, { x: 0, y: 0, scale: 1 }, VIEW, NO_INSET);
  assert.ok(to);
  if (!to) return;
  assert.equal(to.scale, 1);
  assert.equal(to.x + 3100, 500);
  assert.equal(to.y + 2100, 350);
});

test('a match seen from far away is zoomed to, never past 100%', () => {
  const to = matchCamera({ x: 100, y: 100, w: 60, h: 40 }, { x: 0, y: 0, scale: 0.1 }, VIEW, NO_INSET);
  assert.ok(to);
  if (!to) return;
  assert.equal(to.scale, 1);
  const big = matchCamera({ x: 100, y: 100, w: 400, h: 300 }, { x: 0, y: 0, scale: 0.1 }, VIEW, NO_INSET);
  assert.ok(big && big.scale <= 1);
});

test('the match is centred in the space the bar leaves free', () => {
  const to = matchCamera({ x: 3000, y: 2000, w: 200, h: 200 }, { x: 0, y: 0, scale: 1 }, VIEW, { top: 100, right: 0, bottom: 0, left: 0 });
  assert.ok(to);
  if (!to) return;
  // The free area runs from y = 100 to 700: its middle is 400.
  assert.equal(to.y + 2100, 400);
  assert.equal(to.x + 3100, 500);
});

test('a match tucked under the bar is moved out from under it', () => {
  const to = matchCamera({ x: 100, y: 10, w: 200, h: 100 }, { x: 0, y: 0, scale: 1 }, VIEW, { top: 120, right: 0, bottom: 0, left: 0 });
  assert.ok(to, 'the item sits under the bar, so the camera moves');
});

test('an item bigger than the view is shown from its top left at a readable size', () => {
  const to = matchCamera({ x: 0, y: 0, w: 20000, h: 12000 }, { x: 0, y: 0, scale: 1 }, VIEW, NO_INSET);
  assert.ok(to);
  if (!to) return;
  assert.ok(to.scale >= 0.3 - 1e-9, `scale ${to.scale} stays readable`);
  assert.ok(to.x >= 0 && to.y >= 0, `the item's top left (${to.x}, ${to.y}) is on screen`);
});
