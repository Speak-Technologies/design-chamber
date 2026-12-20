// `.chamber/references.json` (documentation/specs/phase-3-technical.md AD-9, AD-15): parse, the
// one-entry-per-name ledger, the told clear and reconciling with the folder.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { REFERENCES_LEDGER_MAX } from '../../../src/shared/limits.ts';
import {
  appendChange,
  clearTold,
  emptyRecord,
  parseReferencesRecord,
  reconcile,
  REFERENCES_SCHEMA,
  serializeReferencesRecord,
  type ReferencesRecord,
} from '../../../src/service/references/record.ts';

const AT = '2026-12-01T10:00:00.000Z';
const changes = (record: ReferencesRecord): string[] => record.ledger.entries.map((entry) => `${entry.seq}:${entry.change}:${entry.name}:${entry.note}`);

describe('the ledger', () => {
  test('one entry per name: a note rides on an untold add, an untold add then remove cancels', () => {
    let record = appendChange(emptyRecord(), 'added', 'logo.png', '');
    record = appendChange(record, 'note', 'logo.png', 'use the mark');
    assert.deepEqual(changes(record), ['2:added:logo.png:use the mark']);
    record = appendChange(record, 'removed', 'LOGO.png', '');
    assert.deepEqual(changes(record), [], 'never told it was there: nothing to tell');
    assert.equal(record.ledger.seq, 3, 'seq still moves on');
  });

  test('a told file that is removed says so; a told file re-noted says new note', () => {
    let record = clearTold(appendChange(emptyRecord(), 'added', 'brief.pdf', ''), 1);
    record = appendChange(record, 'note', 'brief.pdf', 'pages 2 to 4');
    assert.deepEqual(changes(record), ['2:note:brief.pdf:pages 2 to 4']);
    record = appendChange(record, 'removed', 'brief.pdf', '');
    assert.deepEqual(changes(record), ['3:removed:brief.pdf:']);
  });

  test('told clears up to upTo only, twice is the same, a newer change survives', () => {
    let record = appendChange(emptyRecord(), 'added', 'a.png', '');
    record = appendChange(record, 'added', 'b.png', '');
    const told = clearTold(record, 1);
    assert.deepEqual(changes(told), ['2:added:b.png:']);
    assert.deepEqual(clearTold(told, 1), told);
    // A change to a.png after the message was built takes a new seq, so the delivery's upTo misses it.
    const renoted = appendChange(record, 'note', 'a.png', 'x');
    assert.deepEqual(changes(clearTold(renoted, 2)), ['3:added:a.png:x']);
  });

  test('the ledger keeps its newest entries', () => {
    let record = emptyRecord();
    for (let i = 0; i < REFERENCES_LEDGER_MAX + 5; i += 1) record = appendChange(record, 'added', `f${i}.png`, '');
    assert.equal(record.ledger.entries.length, REFERENCES_LEDGER_MAX);
    assert.equal(record.ledger.entries[0]?.name, 'f5.png');
  });
});

describe('reconcile with the folder', () => {
  test('a file the agent added is recorded and told; a file removed outside is dropped and told', () => {
    const start: ReferencesRecord = { files: { 'old.png': { note: 'n', source: null, added: AT } }, ledger: { seq: 4, entries: [] } };
    const { record, changed } = reconcile(start, new Map([['new.md', AT]]));
    assert.equal(changed, true);
    assert.deepEqual(Object.keys(record.files), ['new.md']);
    assert.deepEqual(changes(record), ['5:removed:old.png:', '6:added:new.md:']);
    assert.equal(reconcile(record, new Map([['new.md', AT]])).changed, false);
  });

  test('a listing cut at the scan cap removes nothing', () => {
    const start: ReferencesRecord = { files: { 'old.png': { note: '', source: null, added: AT } }, ledger: { seq: 0, entries: [] } };
    const { record } = reconcile(start, new Map(), false);
    assert.deepEqual(Object.keys(record.files), ['old.png']);
    assert.deepEqual(changes(record), []);
  });
});

describe('parse', () => {
  test('round trip; another schema or junk reads as null; a bad entry is dropped, the rest kept', () => {
    const record = appendChange({ files: { 'a.png': { note: 'hi', source: { url: 'https://x.example', capturedAt: AT, width: 1280 }, added: AT } }, ledger: { seq: 0, entries: [] } }, 'added', 'a.png', 'hi');
    assert.equal(JSON.stringify(parseReferencesRecord(serializeReferencesRecord(record))), JSON.stringify(record));
    assert.equal(parseReferencesRecord('nope'), null);
    assert.equal(parseReferencesRecord(JSON.stringify({ schema: 'other', files: {}, ledger: {} })), null);
    const mixed = parseReferencesRecord(
      JSON.stringify({
        schema: REFERENCES_SCHEMA,
        files: { '../x.png': { note: '' }, 'ok.png': { note: 'line\none', source: { url: 'javascript:alert(1)', capturedAt: AT, width: 1 }, added: AT } },
        ledger: { seq: 2, entries: [{ seq: 9, change: 'added', name: 'ok.png', note: '' }, { seq: 1, change: 'deleted', name: 'ok.png' }, { seq: 2, change: 'added', name: 'ok.png', note: '' }] },
      }),
    );
    assert.ok(mixed);
    assert.deepEqual(Object.keys(mixed.files), ['ok.png']);
    assert.deepEqual(mixed.files['ok.png'], { note: 'line one', source: null, added: AT });
    assert.deepEqual(changes(mixed), ['2:added:ok.png:'], 'seq above the counter and unknown changes are dropped');
  });

  test('a file called __proto__ is an entry, not a prototype', () => {
    const parsed = parseReferencesRecord(`{"schema":"${REFERENCES_SCHEMA}","files":{"__proto__":{"note":"p","added":"${AT}"}},"ledger":{"seq":0,"entries":[]}}`);
    assert.ok(parsed);
    assert.equal(Object.hasOwn(parsed.files, '__proto__'), true);
    assert.equal(parsed.files['__proto__']?.note, 'p');
  });
});
