// `<design>/.chamber/references.json` (documentation/specs/phase-3-technical.md AD-9, AD-15): the
// user's notes, capture details and the ledger of changes the linked agent has not been told of yet.
// Pure: parse, serialise and the ledger rules. The file is service-owned but sits in a folder the
// agent can write, so every value is checked on read and an unreadable file reads as empty (the
// files on disk stay the truth; only notes are lost, and the caller logs that).
//
// The ledger holds at most one entry per name, its latest change: a removal of a reference the agent
// was never told of cancels the addition; a note on one not told of yet rides on its addition. So the
// block never says "added logo.png" and "removed logo.png" together. A replaced entry takes a new seq,
// so a delivery that carried the older one does not clear the newer change.

import type { ReferenceView } from '../../shared/api.ts';
import { REFERENCES_LEDGER_MAX } from '../../shared/limits.ts';
import type { IsoDate } from '../../shared/types.ts';
import { cleanNote, isReferenceName, nameKey } from './types.ts';

export const REFERENCES_SCHEMA = 'design-chamber/references@1';

export type ReferenceSource = NonNullable<ReferenceView['source']>;
export type ReferenceInfo = { note: string; source: ReferenceSource | null; added: IsoDate };
export type LedgerChange = 'added' | 'removed' | 'note';
export type LedgerEntry = { seq: number; change: LedgerChange; name: string; note: string };
export type ReferencesRecord = {
  files: Record<string, ReferenceInfo>;
  ledger: { seq: number; entries: LedgerEntry[] };
};

/**
 * A names map without a prototype: a file may be called `__proto__` or `constructor`, and assigning
 * that key on a plain object would change its prototype instead of adding an entry.
 */
export const namesMap = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

export const emptyRecord = (): ReferencesRecord => ({ files: namesMap(), ledger: { seq: 0, entries: [] } });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isIso = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));
const isSeq = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

const sourceOf = (value: unknown): ReferenceSource | null => {
  if (!isObject(value)) return null;
  const { url, capturedAt, width } = value;
  if (typeof url !== 'string' || url.length > 2000 || !/^https?:\/\//i.test(url)) return null;
  if (!isIso(capturedAt) || typeof width !== 'number' || !Number.isInteger(width) || width < 1 || width > 100_000) return null;
  return { url, capturedAt, width };
};

/**
 * The record in `text`, or null when it can't be read as one (not JSON, another schema, wrong shape at
 * the top). Inside a readable record, an entry that is wrong on its own is dropped and the rest kept.
 */
export const parseReferencesRecord = (text: string): ReferencesRecord | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.schema !== REFERENCES_SCHEMA || !isObject(raw.files) || !isObject(raw.ledger)) return null;
  const record = emptyRecord();
  for (const [name, value] of Object.entries(raw.files)) {
    if (!isReferenceName(name) || !isObject(value)) continue;
    const note = typeof value.note === 'string' ? cleanNote(value.note) : '';
    record.files[name] = { note, source: sourceOf(value.source), added: isIso(value.added) ? value.added : new Date(0).toISOString() };
  }
  const { seq, entries } = raw.ledger;
  record.ledger.seq = isSeq(seq) ? seq : 0;
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (!isObject(entry) || !isSeq(entry.seq) || entry.seq > record.ledger.seq || !isReferenceName(entry.name)) continue;
      if (entry.change !== 'added' && entry.change !== 'removed' && entry.change !== 'note') continue;
      const note = typeof entry.note === 'string' ? cleanNote(entry.note) : '';
      record.ledger.entries.push({ seq: entry.seq, change: entry.change, name: entry.name, note });
    }
    record.ledger.entries.sort((a, b) => a.seq - b.seq);
    record.ledger.entries = record.ledger.entries.slice(-REFERENCES_LEDGER_MAX);
  }
  return record;
};

export const serializeReferencesRecord = (record: ReferencesRecord): string =>
  `${JSON.stringify({ schema: REFERENCES_SCHEMA, files: record.files, ledger: record.ledger }, null, 2)}\n`;

/**
 * Pure: the record with one change appended to the ledger under the one-entry-per-name rule (top of
 * file). Answers a new record; the input is not changed.
 */
export const appendChange = (record: ReferencesRecord, change: LedgerChange, name: string, note: string): ReferencesRecord => {
  const key = nameKey(name);
  const pending = record.ledger.entries.find((entry) => nameKey(entry.name) === key);
  const others = record.ledger.entries.filter((entry) => entry !== pending);
  const seq = record.ledger.seq + 1;
  let next: LedgerEntry | null;
  if (change === 'removed') {
    // Never told it was there: nothing to tell now.
    next = pending?.change === 'added' ? null : { seq, change: 'removed', name, note: '' };
  } else if (change === 'note') {
    next = pending?.change === 'added' ? { seq, change: 'added', name, note } : { seq, change: 'note', name, note };
  } else {
    next = { seq, change: 'added', name, note };
  }
  const entries = next === null ? others : [...others, next];
  return { files: record.files, ledger: { seq, entries: entries.slice(-REFERENCES_LEDGER_MAX) } };
};

/** Pure: the ledger without the entries a delivered message carried (`seq ≤ upTo`). Idempotent. */
export const clearTold = (record: ReferencesRecord, upTo: number): ReferencesRecord => ({
  files: record.files,
  ledger: { seq: record.ledger.seq, entries: record.ledger.entries.filter((entry) => entry.seq > upTo) },
});

/**
 * Pure: the record brought in line with the folder (`onDisk`, the names listed there now). A file with
 * no entry was added outside Design Chamber (the agent, a file manager): it is recorded with an empty
 * note and `added` = its time on disk, and the ledger says it was added. An entry with no file was
 * removed outside: it is dropped and the ledger says so. `changed` is false when nothing moved.
 * `complete: false` (a listing cut at the scan cap) removes nothing: an unlisted name may be there.
 */
export const reconcile = (record: ReferencesRecord, onDisk: ReadonlyMap<string, IsoDate>, complete = true): { record: ReferencesRecord; changed: boolean } => {
  let next = record;
  let changed = false;
  const files = namesMap<ReferenceInfo>();
  for (const [name, info] of Object.entries(record.files)) {
    if (onDisk.has(name) || !complete) files[name] = info;
    else {
      next = appendChange(next, 'removed', name, '');
      changed = true;
    }
  }
  for (const [name, at] of onDisk) {
    if (Object.hasOwn(files, name)) continue;
    files[name] = { note: '', source: null, added: at };
    next = appendChange(next, 'added', name, '');
    changed = true;
  }
  return { record: { files, ledger: next.ledger }, changed };
};
