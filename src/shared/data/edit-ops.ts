// Hand edits to a data page's data.json (documentation/specs/phase-4-data-technical.md AD-D13): the pure half the
// service (src/service/data/edits.ts) and the guest fake (src/guest/fakes/data.ts) share.
// - `parseDataEditOps` reads the body strictly: known ops and keys, ids by pattern, values within their caps.
// - `applyDataEdits` applies the ops in order to data.json as the agent wrote it (the object from JSON.parse), so
//   every key this build doesn't know is kept. A part the parser left out can't be edited.
// - Each change that did something gives one ledger entry: `data-text` with the words before and after, or
//   `data-layout` with a phrase in Design Chamber's own words that names the part by its id only. The ledger reader
//   accepts only these phrases (`DATA_LAYOUT_WHAT_PATTERN`), so nothing in a folder can put free text in a message.
//
// What it writes is the user's own text for the screen: one line for a title or summary, lines kept for a text part,
// control and direction characters removed (`stripDisplayControls`). What goes to the agent (the ledger's quotes) is
// cleaned again when the entry is made. Plain sentences for every refusal. Pure.

import { clip, oneLine } from '../agent/context.ts';
import { stripDisplayControls, stripInvisible } from '../display-text.ts';
import { DATA_EDIT_OPS_MAX, DATA_ID_PATTERN, DATA_LABEL_MAX, DATA_SUMMARY_MAX, DATA_TEXT_MAX, HAND_EDIT_QUOTE_MAX } from '../limits.ts';
import type { DataJson, Part } from './types.ts';

/** One hand-edit op as the route takes it (the shape of `DataEditOp` in src/shared/api.ts). */
export type DataEdit =
  | { op: 'set-text'; part: string; field: 'title' | 'text' | 'summary'; value: string }
  | { op: 'show-as'; part: string; kind: Part['kind'] }
  | { op: 'hide'; part: string; hidden: boolean }
  | { op: 'move'; part: string; dir: 'up' | 'down' }
  | { op: 'set-appearance'; value: 'light' | 'dark' | 'follow' };

/** The ledger entries a data.json edit makes (the `data-text` and `data-layout` kinds of `HandEdit`). */
export type DataLedgerEdit = { kind: 'data-text'; part: string; before: string; after: string } | { kind: 'data-layout'; what: string };

export type DataEditRefusal = { code: 'bad-request' | 'invalid' | 'not-found'; message: string };

const CHARTS = ['line', 'area', 'bar', 'scatter'] as const;
type ShowAsKind = (typeof CHARTS)[number] | 'donut';
const SHOW_AS_WORDS: Readonly<Record<ShowAsKind, string>> = { line: 'a line chart', area: 'an area chart', bar: 'a bar chart', scatter: 'a scatter chart', donut: 'a donut' };
const PART_KINDS: ReadonlySet<string> = new Set(['number', 'line', 'area', 'bar', 'scatter', 'combo', 'donut', 'table', 'filter', 'text']);
const KIND_WORDS: Readonly<Record<string, string>> = { number: 'A number', text: 'A text', filter: 'A filter', table: 'A table', donut: 'A donut', line: 'A chart', area: 'A chart', bar: 'A chart', scatter: 'A chart', combo: 'A chart' };
const APPEARANCE_WORDS: Readonly<Record<'light' | 'dark' | 'follow', string>> = { light: 'light', dark: 'dark', follow: "follow the app's light or dark mode" };

const ID = '[a-z][a-z0-9-]{0,47}';
/** Every `what` a data-layout entry may hold: the phrases below, with a part id, and nothing else. */
export const DATA_LAYOUT_WHAT_PATTERN = new RegExp(
  `^(?:Showed part ${ID} as (?:a line chart|an area chart|a bar chart|a scatter chart|a donut)|Hid part ${ID}|Showed part ${ID} again|Moved part ${ID} (?:up|down)|Set the page to (?:light|dark|follow the app's light or dark mode))$`,
);

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const refuse = (code: DataEditRefusal['code'], message: string): { ok: false; refusal: DataEditRefusal } => ({ ok: false, refusal: { code, message } });
const shown = (text: string): string => clip(stripInvisible(oneLine(text)), 40);

const OP_KEYS: Readonly<Record<DataEdit['op'], readonly string[]>> = {
  'set-text': ['op', 'part', 'field', 'value'],
  'show-as': ['op', 'part', 'kind'],
  hide: ['op', 'part', 'hidden'],
  move: ['op', 'part', 'dir'],
  'set-appearance': ['op', 'value'],
};
const isOp = (value: unknown): value is DataEdit['op'] => typeof value === 'string' && Object.hasOwn(OP_KEYS, value);

/** The body's ops, read strictly, or the sentence why not. */
export const parseDataEditOps = (value: unknown): { ok: true; ops: DataEdit[] } | { ok: false; refusal: DataEditRefusal } => {
  if (!Array.isArray(value)) return refuse('bad-request', 'Send the changes as a list of changes in "ops".');
  if (value.length > DATA_EDIT_OPS_MAX) return refuse('bad-request', `Send at most ${DATA_EDIT_OPS_MAX} changes at a time.`);
  const ops: DataEdit[] = [];
  for (const one of value) {
    if (!isRec(one) || !isOp(one.op)) return refuse('bad-request', "That change isn't one Design Chamber knows.");
    const op = one.op;
    const extra = Object.keys(one).find((key) => !OP_KEYS[op].includes(key));
    if (extra !== undefined) return refuse('bad-request', `A change has no "${shown(extra)}".`);
    if (op === 'set-appearance') {
      if (one.value !== 'light' && one.value !== 'dark' && one.value !== 'follow') return refuse('bad-request', 'The appearance is light, dark or follow.');
      ops.push({ op, value: one.value });
      continue;
    }
    if (typeof one.part !== 'string' || !DATA_ID_PATTERN.test(one.part)) return refuse('bad-request', "That isn't a part name.");
    const part = one.part;
    switch (op) {
      case 'set-text':
        if (one.field !== 'title' && one.field !== 'text' && one.field !== 'summary') return refuse('bad-request', "A part's words are its title, its text or its summary.");
        if (typeof one.value !== 'string') return refuse('bad-request', 'The new words are text.');
        if (one.value.length > DATA_TEXT_MAX * 2) return refuse('bad-request', 'Those words are too long.');
        ops.push({ op, part, field: one.field, value: one.value });
        break;
      case 'show-as':
        if (typeof one.kind !== 'string' || !PART_KINDS.has(one.kind)) return refuse('bad-request', "That isn't a kind of part.");
        // Safe: PART_KINDS holds exactly the Part kinds.
        ops.push({ op, part, kind: one.kind as Part['kind'] });
        break;
      case 'hide':
        if (typeof one.hidden !== 'boolean') return refuse('bad-request', '"hidden" is true or false.');
        ops.push({ op, part, hidden: one.hidden });
        break;
      case 'move':
        if (one.dir !== 'up' && one.dir !== 'down') return refuse('bad-request', 'A part moves up or down.');
        ops.push({ op, part, dir: one.dir });
        break;
    }
  }
  return { ok: true, ops };
};

/** A copy of a record, own keys only (`__proto__` stays a plain key). */
const copyRec = (rec: Rec, without: readonly string[] = []): Rec => {
  const out: Rec = {};
  for (const key of Object.keys(rec)) if (!without.includes(key)) Object.defineProperty(out, key, { value: rec[key], enumerable: true, writable: true, configurable: true });
  return out;
};
const put = (rec: Rec, key: string, value: unknown): void => {
  Object.defineProperty(rec, key, { value, enumerable: true, writable: true, configurable: true });
};

/** A ledger quote: what the agent will read, one line, nothing invisible, clipped. */
const quote = (text: string): string => clip(stripInvisible(oneLine(text)), HAND_EDIT_QUOTE_MAX);

/** The user's words for one field, cleaned for the screen, or the sentence why not. */
const wordsFor = (field: 'title' | 'text' | 'summary', value: string): { ok: true; text: string } | { ok: false; message: string } => {
  if (field === 'text') {
    const text = value
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => stripDisplayControls(line).replace(/[ \t]+$/, ''))
      .join('\n')
      .trim();
    if (text === '') return { ok: false, message: "A text part can't be empty. Hide it instead." };
    if (text.length > DATA_TEXT_MAX) return { ok: false, message: `A text part holds at most ${DATA_TEXT_MAX.toLocaleString('en-US')} characters.` };
    return { ok: true, text };
  }
  const text = stripDisplayControls(value.replace(/\s+/g, ' ')).replace(/ {2,}/g, ' ').trim();
  const max = field === 'title' ? DATA_LABEL_MAX : DATA_SUMMARY_MAX;
  if (field === 'title' && text === '') return { ok: false, message: "A title can't be empty." };
  if (text.length > max) return { ok: false, message: `A ${field} holds at most ${max} characters.` };
  return { ok: true, text };
};

const FIELDS_OF: Readonly<Record<string, readonly string[]>> = {
  number: ['title', 'summary'],
  line: ['title', 'summary'],
  area: ['title', 'summary'],
  bar: ['title', 'summary'],
  scatter: ['title', 'summary'],
  combo: ['title', 'summary'],
  donut: ['title', 'summary'],
  table: ['title'],
  text: ['text'],
  filter: [],
};

/** A chart that can be a donut: one value, no series, no date buckets. */
const donutFits = (part: Rec): boolean =>
  Array.isArray(part.y) && part.y.length === 1 && isRec(part.y[0]) && isRec(part.y[0].measure) && part.series === undefined && isRec(part.x) && typeof part.x.column === 'string' && part.x.bucket === undefined;

/** The part shown as `kind`, its own keys kept, or the sentence why it can't be. */
const showAs = (part: Rec, kind: Part['kind']): { ok: true; part: Rec } | { ok: false; message: string } => {
  const from = String(part.kind);
  const id = String(part.id);
  const isChart = (CHARTS as readonly string[]).includes(from) || from === 'combo';
  if (!isChart && from !== 'donut') return { ok: false, message: `Part ${id} can't be shown another way.` };
  if (kind !== 'donut' && !(CHARTS as readonly string[]).includes(kind)) return { ok: false, message: 'Design Chamber can show this part as a line, area, bar or scatter chart, or a donut.' };
  if (kind === 'donut') {
    if (from === 'donut') return { ok: true, part };
    if (!donutFits(part)) return { ok: false, message: `Part ${id} can't be shown as a donut: a donut needs one value, no series and no date buckets.` };
    const next = copyRec(part, ['x', 'y', 'series', 'stacked', 'horizontal']);
    put(next, 'kind', 'donut');
    // Checked by donutFits just above: x is an object with a column, y one entry with a measure.
    put(next, 'slice', { column: (part.x as Rec).column });
    put(next, 'value', ((part.y as unknown[])[0] as Rec).measure);
    return { ok: true, part: next };
  }
  if (from === 'donut') {
    if (!isRec(part.slice) || typeof part.slice.column !== 'string' || !isRec(part.value)) return { ok: false, message: `Part ${id} can't be shown another way.` };
    const next = copyRec(part, ['slice', 'value']);
    put(next, 'kind', kind);
    put(next, 'x', { column: part.slice.column });
    put(next, 'y', [{ measure: part.value }]);
    return { ok: true, part: next };
  }
  const next = copyRec(part);
  put(next, 'kind', kind);
  return { ok: true, part: next };
};

export type DataEditsApplied = { ok: true; raw: Rec; edits: DataLedgerEdit[] };

/**
 * Applies the ops in order to `raw` (data.json as JSON.parse gave it; changed in place, so pass a fresh parse and drop
 * it on a refusal). `definition` is the parser's reading of the same text: a part it left out can't be edited.
 */
export const applyDataEdits = (raw: Rec, definition: DataJson, ops: readonly DataEdit[]): DataEditsApplied | { ok: false; refusal: DataEditRefusal } => {
  const edits: DataLedgerEdit[] = [];
  const known = new Set(definition.parts.map((part) => part.id));
  const parts = Array.isArray(raw.parts) ? [...(raw.parts as unknown[])] : [];
  put(raw, 'parts', parts);
  const indexOf = (id: string): number => parts.findIndex((one) => isRec(one) && one.id === id);
  const isHidden = (one: unknown): boolean => isRec(one) && one.hidden === true;
  const gone = (): { ok: false; refusal: DataEditRefusal } => refuse('not-found', "That part isn't on this page any more.");

  for (const op of ops) {
    if (op.op === 'set-appearance') {
      const before = raw.appearance === 'light' || raw.appearance === 'dark' ? raw.appearance : 'follow';
      if (before === op.value) continue;
      put(raw, 'appearance', op.value);
      edits.push({ kind: 'data-layout', what: `Set the page to ${APPEARANCE_WORDS[op.value]}` });
      continue;
    }
    const at = indexOf(op.part);
    const part = parts[at];
    if (!isRec(part) || !known.has(op.part)) return gone();
    const kind = String(part.kind);
    switch (op.op) {
      case 'set-text': {
        if (!(FIELDS_OF[kind] ?? []).includes(op.field)) return refuse('invalid', `${KIND_WORDS[kind] ?? 'This'} part has no ${op.field}.`);
        const words = wordsFor(op.field, op.value);
        if (!words.ok) return refuse('invalid', words.message);
        const before = typeof part[op.field] === 'string' ? (part[op.field] as string) : '';
        if (before === words.text) break;
        const next = copyRec(part);
        put(next, op.field, words.text);
        parts[at] = next;
        edits.push({ kind: 'data-text', part: op.part, before: quote(before), after: quote(words.text) });
        break;
      }
      case 'show-as': {
        if (kind === op.kind) break;
        const switched = showAs(part, op.kind);
        if (!switched.ok) return refuse('invalid', switched.message);
        parts[at] = switched.part;
        // Checked in showAs: the target is a chart or a donut.
        edits.push({ kind: 'data-layout', what: `Showed part ${op.part} as ${SHOW_AS_WORDS[op.kind as ShowAsKind]}` });
        break;
      }
      case 'hide': {
        if (isHidden(part) === op.hidden) break;
        const next = copyRec(part, ['hidden']);
        if (op.hidden) put(next, 'hidden', true);
        parts[at] = next;
        edits.push({ kind: 'data-layout', what: op.hidden ? `Hid part ${op.part}` : `Showed part ${op.part} again` });
        break;
      }
      case 'move': {
        if (isHidden(part)) return refuse('invalid', "A hidden part can't be moved. Show it first.");
        const moved = moveOf(raw, parts, known, op.part, op.dir);
        if (!moved.ok) return refuse('invalid', moved.message);
        edits.push({ kind: 'data-layout', what: `Moved part ${op.part} ${op.dir}` });
        break;
      }
    }
  }
  return { ok: true, raw, edits };
};

/**
 * Moves a part one place up or down in the order the page shows: within the layout when the part has a place there
 * (the two places swap, each part keeping its span), else in the parts list among the parts the layout doesn't place.
 * Hidden parts and filter parts are stepped over: the user moves past what they see.
 */
const moveOf = (raw: Rec, parts: unknown[], known: ReadonlySet<string>, id: string, dir: 'up' | 'down'): { ok: true } | { ok: false; message: string } => {
  const visible = (partId: unknown): boolean => {
    if (typeof partId !== 'string' || !known.has(partId)) return false;
    const one = parts.find((entry) => isRec(entry) && entry.id === partId);
    return isRec(one) && one.hidden !== true && one.kind !== 'filter';
  };
  const edge = (): { ok: false; message: string } => ({ ok: false, message: dir === 'up' ? 'This part is already first.' : 'This part is already last.' });

  const layout = isRec(raw.layout) && Array.isArray(raw.layout.rows) ? raw.layout : null;
  const places: { row: number; at: number; part: string }[] = [];
  const placed = new Set<string>();
  if (layout !== null) {
    (layout.rows as unknown[]).forEach((row, r) => {
      if (!isRec(row) || !Array.isArray(row.parts)) return;
      row.parts.forEach((entry: unknown, i: number) => {
        if (!isRec(entry) || typeof entry.part !== 'string' || placed.has(entry.part)) return;
        placed.add(entry.part);
        if (visible(entry.part)) places.push({ row: r, at: i, part: entry.part });
      });
    });
  }
  const mine = places.findIndex((place) => place.part === id);
  if (layout !== null && mine >= 0) {
    const other = places[dir === 'up' ? mine - 1 : mine + 1];
    const here = places[mine];
    if (other === undefined || here === undefined) return edge();
    const rows = (layout.rows as unknown[]).map((row) => (isRec(row) && Array.isArray(row.parts) ? (() => {
      const copy = copyRec(row);
      put(copy, 'parts', [...(row.parts as unknown[])]);
      return copy;
    })() : row));
    const rowA = rows[here.row] as Rec;
    const rowB = rows[other.row] as Rec;
    const listA = rowA.parts as unknown[];
    const listB = rowB.parts as unknown[];
    const entryA = listA[here.at];
    listA[here.at] = listB[other.at];
    listB[other.at] = entryA;
    const nextLayout = copyRec(layout);
    put(nextLayout, 'rows', rows);
    put(raw, 'layout', nextLayout);
    return { ok: true };
  }
  const order = parts.map((one, n) => ({ one, n })).filter(({ one }) => isRec(one) && !placed.has(String(one.id)) && visible(one.id));
  const index = order.findIndex(({ one }) => isRec(one) && one.id === id);
  const other = order[dir === 'up' ? index - 1 : index + 1];
  const here = order[index];
  if (other === undefined || here === undefined) return edge();
  parts[here.n] = other.one;
  parts[other.n] = here.one;
  return { ok: true };
};
