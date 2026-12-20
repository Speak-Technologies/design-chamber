// The References drawer's pure decisions (src/ui/model/references-model.ts, phase-3-technical.md AD-15).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ReferenceView } from '../../src/shared/api.ts';
import { REFERENCE_NOTE_MAX, REFERENCE_UNDO_MS, REFERENCES_BYTES_MAX, REFERENCES_FILES_MAX } from '../../src/shared/limits.ts';
import {
  ADD_BATCH_MAX,
  addNotice,
  addOffReason,
  addingLine,
  capturedSince,
  dragHasFiles,
  newestFirst,
  noteChanged,
  noteCounter,
  noteToSend,
  pastedPictures,
  planAdd,
  referencesIconLabel,
  referencesLabel,
  rowMeta,
  sourceLabel,
  tellAgentText,
  undoLeftMs,
  undoOpen,
  usedLine,
} from '../../src/ui/model/references-model.ts';

const ref = (name: string, patch: Partial<ReferenceView> = {}): ReferenceView => ({
  name,
  path: `references/${name}`,
  bytes: 2048,
  type: 'png',
  note: '',
  source: null,
  added: '2026-12-19T10:00:00.000Z',
  ...patch,
});

test('the label counts the whole folder and the icon names it for a screen reader', () => {
  assert.equal(referencesLabel(0), 'References');
  assert.equal(referencesLabel(3), 'References · 3');
  assert.equal(referencesIconLabel(0), 'References');
  assert.equal(referencesIconLabel(1), 'References, 1 file');
  assert.equal(referencesIconLabel(4), 'References, 4 files');
});

test('the used line says files and room, and nothing for an empty folder', () => {
  assert.equal(usedLine(0, 0, 0, 'en'), '');
  assert.equal(usedLine(3, 0, 4_300_000, 'en'), `3 of ${REFERENCES_FILES_MAX} files, 4.1 MB of 100 MB`);
  // Files past the 50 the list names still count against the room.
  assert.equal(usedLine(50, 4, 90 * 1024 * 1024, 'en'), `54 of ${REFERENCES_FILES_MAX} files, 90 MB of ${REFERENCES_BYTES_MAX / 1024 / 1024} MB`);
});

test('a row says its type and size, and for a capture where it came from, never the query', () => {
  assert.equal(rowMeta(ref('a.png'), 'en'), 'PNG · 2 KB');
  const captured = ref('example.com.png', { source: { url: 'https://example.com/pricing?token=secret#x', capturedAt: '2026-12-19T10:00:00.000Z', width: 1280 } });
  assert.equal(rowMeta(captured, 'en'), 'PNG · 2 KB · captured from example.com/pricing, 1280 px wide');
  assert.ok(!rowMeta(captured, 'en').includes('secret'));
  assert.equal(sourceLabel('https://example.com/'), 'example.com');
  assert.equal(sourceLabel('not a url'), 'not a url');
});

test('newest first, ties by name', () => {
  const list = [ref('old.png', { added: '2026-12-19T09:00:00.000Z' }), ref('b.png'), ref('a.png'), ref('new.png', { added: '2026-12-19T11:00:00.000Z' })];
  assert.deepEqual(newestFirst(list).map((one) => one.name), ['new.png', 'a.png', 'b.png', 'old.png']);
});

test('a note is trimmed and cut to the cap, and the counter shows only near it', () => {
  assert.equal(noteToSend('  match the header  '), 'match the header');
  assert.equal(noteToSend('x'.repeat(REFERENCE_NOTE_MAX + 20)).length, REFERENCE_NOTE_MAX);
  assert.deepEqual(noteCounter('short'), { text: '', near: false });
  assert.deepEqual(noteCounter('x'.repeat(420)), { text: `420 of ${REFERENCE_NOTE_MAX}`, near: false });
  assert.deepEqual(noteCounter('x'.repeat(470)), { text: `470 of ${REFERENCE_NOTE_MAX}`, near: true });
  assert.equal(noteChanged('  same ', 'same'), false);
  assert.equal(noteChanged('new', 'same'), true);
});

test('Tell the agent names what was added here, with its notes, and says nothing for an empty folder', () => {
  assert.equal(tellAgentText([], new Set()), null);
  const list = [ref('logo.png', { note: 'use the mark only' }), ref('header.png', { note: 'match this header', added: '2026-12-19T10:05:00.000Z' }), ref('old.pdf', { type: 'pdf', added: '2026-12-18T10:00:00.000Z' })];
  // A name is said once, with its note in brackets; the closing sentence tells the agent what to do.
  assert.equal(tellAgentText(list, new Set(['logo.png', 'header.png'])), 'I added 2 references: logo.png (use the mark only), header.png (match this header). Read them before your next change.');
  // Nothing new in this viewer: the newest few, so the button still has something to say.
  assert.equal(tellAgentText(list, new Set()), 'I added 3 references: old.pdf, logo.png (use the mark only), header.png (match this header). Read them before your next change.');
});

test('Tell the agent says one file in the singular, with or without its note, and drops a note\u2019s own full stop', () => {
  assert.equal(tellAgentText([ref('logo.png', { note: 'use the mark only, not the wordmark.' })], new Set(['logo.png'])), 'I added a reference, logo.png (use the mark only, not the wordmark). Read it before your next change.');
  assert.equal(tellAgentText([ref('logo.png')], new Set(['logo.png'])), 'I added a reference, logo.png. Read it before your next change.');
  assert.equal(tellAgentText([ref('logo.png', { note: '   ' })], new Set(['logo.png'])), 'I added a reference, logo.png. Read it before your next change.');
});

test('Tell the agent keeps to one line per name, cuts long notes and counts the rest', () => {
  const many = Array.from({ length: 9 }, (_, i) => ref(`shot-${i + 1}.png`, { added: `2026-12-19T10:0${i}:00.000Z`, note: i === 0 ? `line one\nline two ${'x'.repeat(400)}` : '' }));
  const text = tellAgentText(many, new Set(many.map((one) => one.name)));
  assert.ok(text !== null);
  assert.ok(!text.includes('\n'));
  assert.match(text, /and 3 more\. Read them before your next change\.$/);
  assert.match(text, /^I added 9 references: /);
  assert.ok(text.length <= 1200);
  // Even with every note at its longest, the closing sentence is what survives the cut.
  const loud = Array.from({ length: 6 }, (_, i) => ref(`${'long-name-'.repeat(8)}${i}.png`, { added: `2026-12-19T10:0${i}:00.000Z`, note: 'y'.repeat(300) }));
  const cut = tellAgentText(loud, new Set(loud.map((one) => one.name)));
  assert.ok(cut !== null && cut.length <= 1200 && cut.endsWith('Read them before your next change.'), cut ?? '');
  const hostile = tellAgentText([ref('a‮b.png', { note: 'ok‮' })], new Set(['a‮b.png']));
  assert.ok(hostile !== null && !/[‪-‮⁦-⁩]/.test(hostile));
});

test('only a drag with files raises the drop layer', () => {
  assert.equal(dragHasFiles(['Files']), true);
  assert.equal(dragHasFiles(['text/plain', 'Files']), true);
  assert.equal(dragHasFiles(['text/uri-list']), false);
  assert.equal(dragHasFiles(undefined), false);
});

test('a paste takes pictures and leaves text alone', () => {
  assert.deepEqual(pastedPictures([{ type: 'image/png' }, { type: 'text/plain' }, { type: 'IMAGE/JPEG' }]).map((one) => one.type), ['image/png', 'IMAGE/JPEG']);
  assert.deepEqual(pastedPictures([]), []);
});

test('a batch refuses by type and size with the attach dialog’s sentences and keeps what fits', () => {
  const plan = planAdd(
    [
      { name: 'logo.png', bytes: 1000 },
      { name: 'deck.pptx', bytes: 1000 },
      { name: 'notes.docx', bytes: 1000 },
      { name: 'huge.pdf', bytes: 25 * 1024 * 1024 },
    ],
    { count: 0, bytes: 0 },
  );
  assert.deepEqual(plan.queue.map((file) => file.name), ['logo.png']);
  assert.equal(plan.refused.find((file) => file.name === 'deck.pptx')?.reason, 'Save the deck as PDF first, then add it.');
  assert.equal(plan.refused.find((file) => file.name === 'notes.docx')?.reason, 'Not a picture, PDF or text file, so it wasn’t added.');
  assert.equal(plan.refused.find((file) => file.name === 'huge.pdf')?.reason, 'Too large. PDF and text files can be up to 20 MB.');
  assert.equal(plan.clipped, 0);
});

test('the 51st file is refused by name and the ones before it go in', () => {
  const plan = planAdd(
    [
      { name: 'a.png', bytes: 10 },
      { name: 'b.png', bytes: 10 },
      { name: 'c.png', bytes: 10 },
    ],
    { count: REFERENCES_FILES_MAX - 2, bytes: 100 },
  );
  assert.deepEqual(plan.queue.map((file) => file.name), ['a.png', 'b.png']);
  assert.deepEqual(plan.refused.map((file) => file.name), ['c.png']);
  assert.match(plan.refused[0]?.reason ?? '', /can hold 50 references/);
});

test('past 100 MB the file that would not fit is named', () => {
  const plan = planAdd([{ name: 'big.png', bytes: 9 * 1024 * 1024 }], { count: 5, bytes: REFERENCES_BYTES_MAX - 1024 });
  assert.equal(plan.queue.length, 0);
  assert.match(plan.refused[0]?.reason ?? '', /over 100 MB/);
});

test('one drop takes at most a batch, and says how many were left for the next one', () => {
  const input = Array.from({ length: ADD_BATCH_MAX + 7 }, (_, i) => ({ name: `f${i}.txt`, bytes: 1 }));
  const plan = planAdd(input, { count: 0, bytes: 0 });
  assert.equal(plan.files.length, ADD_BATCH_MAX);
  assert.equal(plan.clipped, 7);
});

test('the result says what went in and names each file that did not', () => {
  const added = [ref('a.png'), ref('b.png')];
  assert.deepEqual(addNotice({ added, refused: [], failed: [], clipped: 0, stopped: false }), { tone: 'success', title: 'Added 2 references', lines: [] });
  assert.equal(addNotice({ added: [ref('a.png')], refused: [], failed: [], clipped: 0, stopped: false }).title, 'Added 1 reference');
  const some = addNotice({ added, refused: [{ name: 'deck.pptx', reason: 'Save the deck as PDF first, then add it.' }], failed: [], clipped: 0, stopped: false });
  assert.equal(some.tone, 'warning');
  // The title says what went in and how many did not, so the list under it never reads as added.
  assert.equal(some.title, 'Added 2 references. 1 file wasn’t added:');
  assert.deepEqual(some.lines, ['deck.pptx: Save the deck as PDF first, then add it.']);
  // A reason that already names its file is not given the name twice.
  assert.deepEqual(addNotice({ added, refused: [{ name: 'x.docx', reason: 'x.docx isn’t a picture.' }], failed: [], clipped: 0, stopped: false }).lines, ['x.docx isn’t a picture.']);
  const two = addNotice({ added, refused: [{ name: 'a.pptx', reason: 'Save the deck as PDF first, then add it.' }, { name: 'b.key', reason: 'Save the deck as PDF first, then add it.' }], failed: [], clipped: 0, stopped: false });
  assert.deepEqual(two.lines, ['a.pptx: Save the deck as PDF first, then add it.', 'b.key: Save the deck as PDF first, then add it.']);
  assert.equal(two.title, 'Added 2 references. 2 files weren’t added:');
  const none = addNotice({ added: [], refused: [{ name: 'x.docx', reason: 'x.docx isn’t a picture.' }], failed: [], clipped: 0, stopped: false });
  assert.equal(none.tone, 'error');
  assert.equal(none.title, 'Nothing was added');
  assert.equal(addNotice({ added: [], refused: [], failed: [{ name: 'a', reason: 'r' }], clipped: 0, stopped: true }).title, 'Stopped before anything was added');
});

test('a long list of refusals shows four and counts the rest', () => {
  const refused = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}`, reason: `reason ${i}` }));
  const notice = addNotice({ added: [ref('a.png')], refused, failed: [], clipped: 0, stopped: false });
  assert.equal(notice.lines.length, 5);
  assert.equal(notice.lines[4], 'and 2 more didn’t go in.');
  assert.match(addNotice({ added: [ref('a.png')], refused: [], failed: [], clipped: 3, stopped: false }).lines[0] ?? '', /first 100 files/);
  // Nothing was refused: no "weren’t added:" before a line that is not a file.
  assert.equal(addNotice({ added: [ref('a.png')], refused: [], failed: [], clipped: 3, stopped: false }).title, 'Added 1 reference');
});

test('the running line counts from one and never passes the total', () => {
  assert.equal(addingLine(0, 3), 'Adding 1 of 3…');
  assert.equal(addingLine(2, 3), 'Adding 3 of 3…');
  assert.equal(addingLine(3, 3), 'Adding 3 of 3…');
});

test('Undo is open for 30 seconds after a remove, then over', () => {
  assert.equal(undoLeftMs(1000, 1000), REFERENCE_UNDO_MS);
  assert.equal(undoOpen(1000, 1000 + REFERENCE_UNDO_MS - 1), true);
  assert.equal(undoOpen(1000, 1000 + REFERENCE_UNDO_MS), false);
  assert.equal(undoLeftMs(1000, 1000 + REFERENCE_UNDO_MS * 3), 0);
});

test('Add and Capture go off at the 50 file limit, counting the files past what the list names', () => {
  assert.equal(addOffReason(49, 0), null);
  assert.match(addOffReason(50, 0) ?? '', /already has 50 references/);
  assert.match(addOffReason(50, 3) ?? '', /already has 50 references/);
  // The files past the list count too: 40 shown and 10 more is a full folder, 40 and 9 is not.
  assert.match(addOffReason(40, 10) ?? '', /already has 50 references/);
  assert.equal(addOffReason(40, 9), null);
});

test('a capture at several sizes names every picture it saved, and none from before', () => {
  const shot = (name: string, capturedAt: string): ReferenceView => ref(name, { source: { url: 'https://example.com', capturedAt, width: 1280 } });
  const refs = [shot('old.png', '2026-12-19T09:00:00.000Z'), shot('example.com-laptop.png', '2026-12-19T10:00:01.000Z'), shot('example.com-phone.png', '2026-12-19T10:00:02.000Z'), ref('logo.png')];
  assert.deepEqual(capturedSince(refs, '2026-12-19T10:00:00.000Z'), ['example.com-laptop.png', 'example.com-phone.png']);
  const text = tellAgentText(refs, new Set(capturedSince(refs, '2026-12-19T10:00:00.000Z')));
  assert.ok(text?.includes('example.com-laptop.png') && text.includes('example.com-phone.png'), text ?? '');
  assert.ok(!text?.includes('old.png') && !text?.includes('logo.png'), text ?? '');
});

test('a picture captured at the very moment the job started counts, one a moment before does not', () => {
  const shot = (name: string, capturedAt: string): ReferenceView => ref(name, { source: { url: 'https://example.com', capturedAt, width: 1280 } });
  const since = '2026-12-19T10:00:00.000Z';
  const refs = [shot('before.png', '2026-12-19T09:59:59.999Z'), shot('exactly.png', since), shot('after.png', '2026-12-19T10:00:00.001Z')];
  assert.deepEqual(capturedSince(refs, since), ['exactly.png', 'after.png']);
});
