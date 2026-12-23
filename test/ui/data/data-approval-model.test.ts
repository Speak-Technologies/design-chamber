// The approval sheet's and Add a web address's rules (phase-5-data-plan.md T10): nothing an agent writes is hidden,
// reordered or cut, Approve waits until the text was read, and what is shown, hashed and sent is one address.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApprovalView, DataPreviewResponse } from '../../../src/shared/api.ts';
import { canonicalSource } from '../../../src/shared/data/approval.ts';
import {
  approvalSheetView, approveAll, approveBlock, BLANK_LINES_KEPT, CHANGED_WHILE_OPEN, changeLine, checkAddress, DECIDED_ELSEWHERE, formatOfAddress, hiddenCount, inlinePieces, LOCAL_HINT,
  nameOfAddress, nextToReview, paramRow, PROJECT_WHILE_OPEN, queryRows, readKey, readOfPreview, reviewList, SOURCE_LEFT, UNREAD_HINT, type AddressForm, type Piece,
} from '../../../src/ui/model/data-approval-model.ts';

const view = (over: Partial<ApprovalView> = {}): ApprovalView => ({
  dataset: 'orders', title: 'Orders', kind: 'agent', tool: 'warehouse_query', language: 'sql', text: 'select 1', format: null, jsonPath: null, hash: 'a'.repeat(64), params: [], expectedColumns: ['region'],
  state: 'pending', project: '/home/you/shop', projectAsk: null, looksLikeWrite: false, isToolOrScript: false, loopback: null, refused: null, held: null, ...over,
});
const form = (over: Partial<AddressForm> = {}): AddressForm => ({ address: '', format: 'csv', jsonPath: '', localOk: false, ...over });
const flat = (pieces: readonly Piece[]): string => pieces.map((piece) => ('marker' in piece ? piece.marker : piece.text)).join('');
const plain = (pieces: readonly Piece[]): string => pieces.map((piece) => ('marker' in piece ? '' : piece.text)).join('');

test('hidden, reordering and stacked characters are markers, never part of the text', () => {
  const hostile = 'select a\u202e, b\u200b from t\u2066 where x\u00a0= 1 \u{e0041}';
  const [row] = queryRows(hostile);
  assert.ok(row?.kind === 'line');
  assert.equal(flat(row.pieces), 'select a⟨U+202E⟩, b⟨U+200B⟩ from t⟨U+2066⟩ where x⟨U+00A0⟩= 1 ⟨U+E0041⟩');
  assert.doesNotMatch(plain(row.pieces), /[\u202a-\u202e\u2066-\u2069\u200b\u00a0]/);
  assert.equal(hiddenCount(hostile), 5);
  assert.match(approvalSheetView(view({ text: hostile })).hidden ?? '', /^5 hidden characters/);
  // Text that spells a marker stays text: only a real one is a marker piece.
  assert.deepEqual(inlinePieces('⟨U+202E⟩'), [{ text: '⟨U+202E⟩' }]);
  // A tower of marks can't draw over the lines around it.
  assert.equal(flat(inlinePieces(`a${'\u0301'.repeat(4)}b`)), 'a\u0301\u0301⟨U+0301⟩⟨U+0301⟩b');
  assert.equal(flat(inlinePieces('one\ntwo')), 'one⟨new line⟩two');
});

test('a query names the project it runs in; another project has to be read again and is said in words', () => {
  assert.equal(flat(approvalSheetView(view()).project ?? []), '/home/you/shop');
  assert.equal(flat(approvalSheetView(view({ project: '/home/you/\u202epohs' })).project ?? []), '/home/you/⟨U+202E⟩pohs');
  assert.equal(flat(approvalSheetView(view({ project: null })).project ?? []), 'None yet. Link one to refresh.');
  assert.equal(approvalSheetView(view({ kind: 'web' })).project, null);
  assert.equal(approvalSheetView(view({ state: 'changed', projectAsk: "This page's project changed." })).history, 'This page’s project changed.');
  assert.notEqual(readKey(view()), readKey(view({ project: '/home/you/other' })));
  assert.equal(changeLine(view(), view({ project: '/home/you/other' })), PROJECT_WHILE_OPEN);
  assert.equal(changeLine(view({ kind: 'web' }), view({ kind: 'web', project: '/home/you/other' })), null);
});

test('blank lines and spaces can not push the rest out of view, and every line is counted', () => {
  const rows = queryRows(`select 1${'\n'.repeat(500)}; drop table orders`);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1], { kind: 'blank', n: 2, count: 499 });
  assert.deepEqual(rows[2], { kind: 'line', n: 501, pieces: [{ text: '; drop table orders' }] });
  const [wide] = queryRows(`select 1${' '.repeat(900)}; drop table orders`);
  assert.ok(wide?.kind === 'line');
  assert.equal(flat(wide.pieces), 'select 1⟨900 spaces⟩; drop table orders');
  // Ordinary spacing stays as it is.
  assert.equal(queryRows(`a${'\n'.repeat(BLANK_LINES_KEPT + 1)}b`).length, BLANK_LINES_KEPT + 2);
  assert.deepEqual(queryRows('\tselect  1'), [{ kind: 'line', n: 1, pieces: [{ text: '\tselect  1' }] }]);
});

test('20,000 characters show whole', () => {
  const text = Array.from({ length: 400 }, (_, i) => `${String(i).padStart(4, '0')} ${'x'.repeat(44)}`).join('\n');
  const rows = queryRows(text);
  assert.equal(rows.length, 400);
  assert.equal(rows.map((row) => (row.kind === 'line' ? flat(row.pieces) : '')).join('\n'), text);
  assert.equal(approvalSheetView(view({ text })).size, `400 lines, ${text.length} characters`);
  const one = 'y'.repeat(20_000);
  assert.equal(queryRows(one).map((row) => (row.kind === 'line' ? flat(row.pieces) : '')).join(''), one);
});

test('each parameter says its limits and its default', () => {
  const words = (param: Parameters<typeof paramRow>[0]): string[] => {
    const row = paramRow(param);
    return [flat(row.name), row.type, [flat(row.rule), ...row.choices.map(flat)].join(' | '), flat(row.default)];
  };
  assert.deepEqual(words({ name: 'since', type: 'date', min: '2026-01-01', default: '2026-10-01' }), ['since', 'Date', 'From 2026-01-01', '2026-10-01']);
  assert.deepEqual(words({ name: 'top', type: 'number', min: 0, max: 50, default: 0 }), ['top', 'Number', 'From 0 to 50', '0']);
  assert.deepEqual(words({ name: 'top', type: 'number', max: 50, default: 5 }), ['top', 'Number', 'Up to 50', '5']);
  assert.deepEqual(words({ name: 'q', type: 'text', default: '' }), ['q', 'Text', 'Any text up to 100 characters', '(empty)']);
  assert.deepEqual(words({ name: 'r', type: 'choice', choices: ['EU', 'U\u202eK'], default: 'EU' }), ['r', 'Choice', 'One of | EU | U⟨U+202E⟩K', 'EU']);
  // A choice with a comma in it is one choice, not two.
  assert.deepEqual(paramRow({ name: 'r', type: 'choice', choices: ['EU, UK', 'US'], default: 'US' }).choices.map(flat), ['EU, UK', 'US']);
  // Bounds on a text parameter are never checked (`allowed()` in approval.ts), so the sheet doesn't promise them.
  assert.deepEqual(words({ name: 'q', type: 'text', min: 'EU', max: 'EU', default: 'EU' }), ['q', 'Text', 'Any text up to 100 characters', 'EU']);
});

test('the sheet says what runs it, warns about a write, and what it can not read', () => {
  const sql = approvalSheetView(view({ looksLikeWrite: true, title: 'Or\u202eders', tool: 'x\u200by' }));
  assert.equal(sql.heading, 'Approve this query');
  assert.equal(sql.title, 'Orders');
  assert.equal(flat(sql.runs), 'x⟨U+200B⟩y');
  assert.equal(sql.write, 'This query looks like it changes data.');
  assert.match(approvalSheetView(view({ language: 'tool', isToolOrScript: true })).caution, /tool call, and Design Chamber can’t read what it does/);
  assert.match(approvalSheetView(view({ language: 'script', isToolOrScript: true })).caution, /This is a script/);
  const web = approvalSheetView(view({ kind: 'web', tool: null, language: null, text: 'https://good.example.com.evil.test/a.csv' }));
  assert.equal(web.heading, 'Approve this address');
  assert.equal(flat(web.runs), 'good.example.com.evil.test');
  assert.doesNotMatch(web.caution, /values above/);
  assert.match(approvalSheetView(view({ kind: 'web', text: 'https://a.example/{d}', params: [{ name: 'd', type: 'date', default: '2026-10-01' }] })).caution, /with the values above filled in/);
  assert.deepEqual(sql.reads, [], 'a query has no file format');
  const reads = (over: Partial<ApprovalView>): string[] => approvalSheetView({ ...view({ kind: 'web', tool: null, language: null }), ...over }).reads.map((one) => `${one.label}: ${flat(one.value)}`);
  assert.deepEqual(reads({ format: 'csv' }), ['Format: CSV']);
  assert.deepEqual(reads({ format: 'json' }), ['Format: JSON', 'Rows at: (the top of the file)']);
  assert.deepEqual(reads({ format: 'json', jsonPath: 'data.\u202esmeti' }), ['Format: JSON', 'Rows at: data.⟨U+202E⟩smeti']);
  assert.match(approvalSheetView(view({ state: 'changed' })).history ?? '', /changed since you approved it/);
});

test('Approve waits for the end of the text, a local tick and an address that is not refused', () => {
  const one = view();
  const none = { read: new Set<string>(), localOk: new Set<string>() };
  const seen = { read: new Set([readKey(one)]), localOk: new Set<string>() };
  assert.equal(approveBlock(one, none), UNREAD_HINT);
  assert.equal(approveBlock(one, seen), null);
  assert.equal(approveBlock({ ...one, hash: 'b'.repeat(64) }, seen), UNREAD_HINT, 'a changed text is read again');
  assert.notEqual(approveBlock({ ...one, refused: 'No.' }, seen), null);
  const local = { ...one, loopback: { host: 'localhost', port: 3000 } };
  assert.equal(approveBlock(local, seen), LOCAL_HINT);
  assert.equal(approveBlock(local, { ...seen, localOk: new Set([readKey(one)]) }), null);
});

test('Approve all needs every one read, and never covers a write or a refusal', () => {
  const [a, b] = [view(), view({ dataset: 'b', title: 'B' })];
  const read = new Set([readKey(a)]);
  const review = { read, localOk: new Set<string>() };
  assert.equal(approveAll([a], review).shown, false);
  assert.match(approveAll([a, b], review).block ?? '', /1 to go/);
  read.add(readKey(b));
  assert.equal(approveAll([a, b], review).block, null);
  assert.deepEqual(approveAll([a, b, view({ dataset: 'c', state: 'approved' })], review).views.map((one) => one.dataset), ['orders', 'b']);
  assert.match(approveAll([a, { ...b, looksLikeWrite: true }], review).block ?? '', /B needs its own answer/);
  assert.match(approveAll([a, { ...b, refused: 'No.' }], review).block ?? '', /B needs its own answer/);
});

test('the review goes through what waits, and says what changed under the reader', () => {
  const list = [view({ dataset: 'a' }), view({ dataset: 'b', state: 'approved' }), view({ dataset: 'c', state: 'changed' })];
  assert.deepEqual(reviewList(list, null).map((one) => one.dataset), ['a', 'c']);
  assert.deepEqual(reviewList(list, 'b').map((one) => one.dataset), ['a', 'b', 'c']);
  assert.equal(nextToReview(list, 'a'), 'c');
  assert.equal(nextToReview(list, 'c'), 'a');
  assert.equal(nextToReview([view({ state: 'approved' })], 'orders'), null);
  assert.equal(changeLine(view(), undefined), SOURCE_LEFT);
  assert.equal(changeLine(view(), view({ hash: 'c'.repeat(64) })), CHANGED_WHILE_OPEN);
  assert.equal(changeLine(view(), view({ state: 'approved' })), DECIDED_ELSEWHERE.approved);
  assert.equal(changeLine(view(), view()), null);
});

test('the address shown is the one hashed and sent', () => {
  const check = checkAddress(form({ address: '  Example.com/a b.csv?day=1#top ' }));
  assert.ok(check.state === 'ready');
  assert.equal(check.web.url, 'https://example.com/a%20b.csv?day=1');
  assert.equal(check.web.hash, canonicalSource({ kind: 'web', url: check.web.url, format: 'csv' }).hash);
  assert.equal(check.web.allowLoopback, undefined);
  // Another alphabet reads as its real name, and an invisible character can't hide in one.
  const lookalike = checkAddress(form({ address: 'https://ex\u0430mple.com/a.csv' }));
  assert.ok(lookalike.state === 'ready');
  assert.match(lookalike.host, /^xn--/);
  const path = checkAddress(form({ address: 'https://example.com/a.json', format: 'json', jsonPath: 'data.items' }));
  assert.ok(path.state === 'ready');
  assert.equal(path.web.jsonPath, 'data.items');
  const notJson = checkAddress(form({ address: 'https://example.com/a.csv', jsonPath: 'data.items' }));
  assert.ok(notJson.state === 'ready' && notJson.web.jsonPath === undefined);
});

test('an address with a key, a sign-in, a placeholder or another scheme is refused before anything is sent', () => {
  const refused = (address: string, over: Partial<AddressForm> = {}): string => {
    const check = checkAddress(form({ address, ...over }));
    assert.equal(check.state, 'refused', address);
    return check.state === 'refused' ? check.message : '';
  };
  assert.match(refused('https://example.com/a.csv?api_key=abc'), /carries a key/);
  assert.match(refused('https://me:pw@example.com/a.csv'), /carries a key/);
  assert.match(refused('https://example.com/a.csv?day={day}'), /whole address/);
  for (const address of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/a.csv', 'https://']) refused(address);
  refused(`https://example.com/${'a'.repeat(3_000)}`);
  refused('https://example.com/a.json', { format: 'json', jsonPath: 'a..b' });
  assert.equal(checkAddress(form()).state, 'empty');
});

test('an address on this computer needs its own tick', () => {
  for (const [address, local] of [['localhost:3000/a.csv', 'localhost:3000'], ['http://127.1/a.csv', '127.0.0.1:80'], ['http://[::1]:8080/a.csv', '[::1]:8080']] as const) {
    const check = checkAddress(form({ address }));
    assert.ok(check.state === 'ready', address);
    assert.deepEqual([check.local, check.needsLocal, check.web.allowLoopback], [local, true, undefined]);
    const ticked = checkAddress(form({ address, localOk: true }));
    assert.ok(ticked.state === 'ready' && !ticked.needsLocal && ticked.web.allowLoopback === true);
  }
});

test('the format and the first name come from the address', () => {
  assert.equal(formatOfAddress('https://example.com/a.TSV?x=1'), 'tsv');
  assert.equal(formatOfAddress('example.com/export?format=json'), 'json');
  assert.equal(formatOfAddress('https://example.com/export'), null);
  assert.equal(nameOfAddress('https://example.com/reports/daily_orders.csv'), 'Daily orders');
  assert.equal(nameOfAddress('https://www.example.com/'), 'Example');
  assert.equal(nameOfAddress('https://example.com/%E0%A4%A.csv'), 'Example');
});

test('Add reads the answer as the preview did', () => {
  const preview: DataPreviewResponse = { refused: null, encoding: 'windows-1252', delimiter: ';', header: true, headerSure: true, decimal: ',', dateOrder: 'dmy', sheets: null, columns: [], rows: [], duplicateNames: [] };
  assert.deepEqual(readOfPreview(preview), { header: true, decimal: ',', delimiter: ';', encoding: 'windows-1252', dateOrder: 'dmy' });
  assert.deepEqual(readOfPreview({ ...preview, encoding: 'x', delimiter: null, dateOrder: null }), { header: true, decimal: ',' });
});
