// The Files view's rules (Phase 4 S2): what a name is when it is drawn, the filters and sorts, picking and its cap, the
// request the picks make, how the service's refusals are sorted, and the 30 minute Undo window.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SystemFileRow } from '../../src/shared/api.ts';
import { fakeFileRow } from '../../src/guest/fakes/systems-files.ts';
import { SYSTEM_FILES_TRASH_MAX } from '../../src/shared/system-files.ts';
import {
  FILES_UNDO_MS,
  NO_FILTER,
  canPickMore,
  cleanFileSentence,
  countLimitNote,
  designsAmong,
  fileName,
  keepPicked,
  kindChoices,
  pickState,
  pickable,
  recentMoveLine,
  selectAllShown,
  shownText,
  toggled,
  totalsPercent,
  totalsText,
  trashBody,
  trashFailure,
  undoOpen,
  usedAmong,
  usedByList,
  usedByText,
  usesLine,
  visibleFiles,
  withoutFiles,
} from '../../src/ui/model/system-files-model.ts';

const rows = (): SystemFileRow[] => [
  fakeFileRow('assets/logos/mark.svg', 1_900, { uses: [{ kind: 'logo', variant: 'mark' }], usedBy: [{ slug: 'a', title: 'Checkout' }], usedByCount: 3 }),
  fakeFileRow('assets/media/hero.png', 800_000),
  fakeFileRow('assets/fonts/inter.woff2', 48_000, { uses: [{ kind: 'font', family: 'Inter' }] }),
  fakeFileRow('sources/big.mov', 90_000_000, { movable: false }),
];

test('a name is drawn without display controls, bidi marks or line breaks, and never empty', () => {
  assert.equal(fileName('assets/media/a\u202Eb\u0000c.png'), 'abc.png');
  assert.equal(fileName('assets/media/\u200B\u200E.png'.replace('.png', '')), 'Unnamed file');
  assert.equal(fileName('assets/media/two\nlines.png'), 'two lines.png');
});

test('a 100,000 character name is cut, not drawn whole', () => {
  const shown = shownText('x'.repeat(100_000));
  assert.ok([...shown].length <= 80);
  assert.ok(shown.endsWith('…'));
});

test('a name that looks like a path shows only its last part as the name', () => {
  assert.equal(fileName('assets/media/..%2F..%2Fetc%2Fpasswd'), '..%2F..%2Fetc%2Fpasswd');
  assert.equal(fileName('assets/media/x/../y.png'), 'y.png');
});

test('the used by line counts designs and says nothing when no design carries the file', () => {
  const [mark, hero] = rows();
  assert.equal(usedByText(mark as SystemFileRow), 'Used by 3 designs');
  assert.equal(usedByText(hero as SystemFileRow), null);
  assert.deepEqual(usedByList(mark as SystemFileRow), { titles: ['Checkout'], more: 2 });
  assert.equal(usesLine(hero as SystemFileRow), 'Not used');
});

test('the totals say how much of the byte limit is used', () => {
  const totals = { files: 212, bytes: 48 * 1024 * 1024, maxFiles: 1000, maxBytes: 256 * 1024 * 1024 };
  assert.match(totalsText(totals, 'en'), /212 files/);
  assert.match(totalsText(totals, 'en'), /of 256 MB/);
  assert.equal(totalsPercent(totals), 19);
  assert.equal(totalsText(totals, 'en'), '212 files, 48 MB of 256 MB');
  assert.equal(totalsPercent({ ...totals, bytes: 0 }), 0);
  assert.equal(totalsPercent({ ...totals, bytes: 1 }), 1);
});

test('the file count limit is said once it is close and not before', () => {
  const base = { files: 10, bytes: 1, maxFiles: 1000, maxBytes: 100 };
  assert.equal(countLimitNote(base), '');
  assert.equal(countLimitNote({ ...base, files: 1000 }), '1,000 of 1,000 files');
});

test('kinds offered are only the kinds the list has, with counts', () => {
  const choices = kindChoices(rows()).map((choice) => choice.id);
  assert.deepEqual(choices, ['all', 'font', 'logo', 'picture', 'source']);
});

test('search, kind and unused only narrow the list together; sort changes the order', () => {
  const all = rows();
  assert.deepEqual(visibleFiles(all, { ...NO_FILTER, query: 'HERO' }, 'name').map((row) => row.path), ['assets/media/hero.png']);
  assert.deepEqual(visibleFiles(all, { ...NO_FILTER, unusedOnly: true }, 'name').map((row) => row.path), ['sources/big.mov', 'assets/media/hero.png']);
  assert.deepEqual(visibleFiles(all, { ...NO_FILTER, kind: 'font' }, 'name').map((row) => row.path), ['assets/fonts/inter.woff2']);
  assert.equal(visibleFiles(all, NO_FILTER, 'size')[0]?.path, 'sources/big.mov');
  assert.equal(visibleFiles(all, NO_FILTER, 'used')[0]?.path, 'assets/logos/mark.svg');
});

test('a file that can not be moved, or any file in a read only system, can not be picked', () => {
  const [, , , big] = rows();
  assert.equal(pickable(big as SystemFileRow, false), false);
  assert.equal(pickable(rows()[1] as SystemFileRow, false), true);
  assert.equal(pickable(rows()[1] as SystemFileRow, true), false);
});

test('select all picks only what can be moved and stops at the request limit, saying so', () => {
  const many = Array.from({ length: 250 }, (_, i) => fakeFileRow(`assets/media/f${i}.png`, 10));
  const result = selectAllShown(many, new Set(), false);
  assert.equal(result.selected.size, SYSTEM_FILES_TRASH_MAX);
  assert.equal(result.capped, true);
  const few = selectAllShown(rows(), new Set(), false);
  assert.equal(few.selected.size, 3);
  assert.equal(few.capped, false);
  assert.equal(selectAllShown(rows(), new Set(), true).selected.size, 0);
});

test('picking one more is refused at the limit', () => {
  assert.equal(canPickMore(new Set(Array.from({ length: SYSTEM_FILES_TRASH_MAX - 1 }, (_, i) => String(i)))), true);
  assert.equal(canPickMore(new Set(Array.from({ length: SYSTEM_FILES_TRASH_MAX }, (_, i) => String(i)))), false);
});

test('toggling picks and unpicks without touching the set it was given', () => {
  const start = new Set(['a']);
  const next = toggled(start, 'b');
  assert.deepEqual([...start], ['a']);
  assert.deepEqual([...next].sort(), ['a', 'b']);
  assert.deepEqual([...toggled(next, 'a')], ['b']);
});

test('after a fresh read the picks keep what is still there and can still move, and drop the rest', () => {
  const kept = keepPicked(new Set(['assets/media/hero.png', 'sources/big.mov', 'gone.png']), rows(), false);
  assert.deepEqual([...kept], ['assets/media/hero.png']);
  assert.equal(keepPicked(new Set(['assets/media/hero.png']), rows(), true).size, 0);
});

test('the select all box reads none, some or all of what can be picked', () => {
  const all = rows();
  assert.equal(pickState(all, new Set(), false), 'none');
  assert.equal(pickState(all, new Set(['assets/media/hero.png']), false), 'some');
  assert.equal(pickState(all, new Set(['assets/media/hero.png', 'assets/logos/mark.svg', 'assets/fonts/inter.woff2']), false), 'all');
});

test('the request carries each picked file with the stamp the list showed, and the confirm flag', () => {
  const body = trashBody(rows(), new Set(['assets/logos/mark.svg']), true);
  assert.equal(body.op, 'files-trash');
  assert.equal(body.confirmUsed, true);
  assert.deepEqual(body.files, [{ path: 'assets/logos/mark.svg', stamp: { size: 1_900, mtime: '2026-12-01T10:00:00.000Z' } }]);
  assert.equal(trashBody(rows(), new Set(['assets/logos/mark.svg']), false).confirmUsed, false);
});

test('used files and the designs that carry them are found among the picks, each design once', () => {
  const picks = new Set(['assets/logos/mark.svg', 'assets/media/hero.png', 'assets/fonts/inter.woff2']);
  assert.deepEqual(usedAmong(rows(), picks).map((row) => row.path), ['assets/logos/mark.svg', 'assets/fonts/inter.woff2']);
  const twice = [fakeFileRow('assets/a.png', 1, { usedBy: [{ slug: 'x', title: 'Checkout' }], usedByCount: 1 }), fakeFileRow('assets/b.png', 1, { usedBy: [{ slug: 'x', title: 'Checkout' }], usedByCount: 1 })];
  assert.deepEqual(designsAmong(twice, new Set(['assets/a.png', 'assets/b.png'])).titles, ['Checkout']);
});

test('the service refusals are sorted: conflict is the question, stale keeps the picks, the rest is a plain failure', () => {
  assert.deepEqual(trashFailure('conflict', 'Mark is the Logos group’s first item. Remove it anyway?'), { kind: 'ask', sentence: 'Mark is the Logos group’s first item. Remove it anyway?' });
  assert.equal(trashFailure('stale', 'A file changed').kind, 'stale');
  assert.equal(trashFailure('internal', 'No').kind, 'other');
});

test('the rows that just moved leave the list and its totals count down', () => {
  const view = { files: rows(), totals: { files: 4, bytes: 90_850_900, maxFiles: 1000, maxBytes: 268_435_456 }, cut: false, readOnly: false };
  const next = withoutFiles(view, new Set(['assets/media/hero.png']));
  assert.equal(next.files.length, 3);
  assert.equal(next.totals.files, 3);
  assert.equal(next.totals.bytes, 90_850_900 - 800_000);
});

test('Undo lasts 30 minutes, then the page says it is gone', () => {
  const move = { editId: 'e1', label: 'Moved mark.svg to the trash', detail: '', at: 1_000 };
  assert.equal(undoOpen(move, 1_000 + FILES_UNDO_MS - 1), true);
  assert.equal(undoOpen(move, 1_000 + FILES_UNDO_MS), false);
  assert.equal(recentMoveLine(move, 2_000), 'Moved mark.svg to the trash.');
  assert.match(recentMoveLine(move, 1_000 + FILES_UNDO_MS + 5), /Undo is no longer available/);
});

test('a sentence built from a file name swaps the raw name for the one the rows show', () => {
  const raw = `mark\u202Egnp.svg`;
  const question = cleanFileSentence(`${raw} is the Logos group's first item. Remove it anyway?`, [`assets/logos/${raw}`]);
  assert.equal(question, 'markgnp.svg is the Logos group\'s first item. Remove it anyway?');
  assert.doesNotMatch(question, /[\u202A-\u202E\u2066-\u2069]/);
});

test('a very long name is cut in the sentence and the question still ends the sentence', () => {
  const long = `${'x'.repeat(480)}.png`;
  const line = cleanFileSentence(`Moved ${long} to the trash`, [`assets/media/${long}`]);
  assert.ok(line.length < 200, `${line.length}`);
  assert.match(line, /^Moved x+… to the trash$/);
  const question = cleanFileSentence(`${long} is the Logos group's first item. Remove it anyway?`, [`assets/media/${long}`]);
  assert.ok(question.endsWith('Remove it anyway?'));
});

test('a name of nothing but hidden characters reads Unnamed file in the sentence', () => {
  assert.equal(cleanFileSentence('Moved \u200B\u200B to the trash', ['assets/media/\u200B\u200B']), 'Moved Unnamed file to the trash');
});

test('a sentence about several files keeps its words and loses its controls', () => {
  assert.equal(cleanFileSentence('Moved 3 files to the trash\u202E', ['a/x.png', 'a/y.png', 'a/z.png']), 'Moved 3 files to the trash');
});
