// The guard's rules for a data page's data.json (documentation/specs/phase-5-watch.md, part 5, "Data adapter"): what the
// user changed by hand on it (src/shared/data/edit-ops.ts), by part id and key. Pure: no disk, no clock.
//
// Held is one value at a time: a part's title, text or summary, whether it is hidden, how it is shown, the page's
// appearance, and the order of the parts the user moved, each with the values the user has seen there (`past`) and the
// one they left (`mine`). In the agent's data.json a value goes back only over one of the `past` ones. Where the agent
// wrote something else the agent's stays, and the user's is `lost` (listed, and in Versions). Datasets, formulas, filters
// and everything else in the file are never touched.

import { jsonEqual } from '../../shared/board/ops.ts';
import type { DataLedgerEdit } from '../../shared/data/edit-ops.ts';
import { parseDataJson } from '../../shared/data/data-json.ts';
import { DATA_ID_PATTERN, DATA_JSON_MAX_BYTES, EDIT_ID_PATTERN } from '../../shared/limits.ts';
import type { JsonValue, KeptEntry } from '../../shared/types.ts';
import type { KeptDraft } from './board-adapter.ts';
import { addFile, asJson, filesBlob, isObj, owed, ownedSha, readFiles, withFiles, type Owned, type OwnedAdapter, type OwnedApply } from './owned.ts';

const DATA_FILE = 'data.json';
const PAST_MAX = 8;
const WORDS = ['title', 'text', 'summary'] as const;
const SHAPE = ['kind', 'x', 'y', 'series', 'stacked', 'horizontal', 'slice', 'value'] as const;
const APPEARANCE = 'appearance';
const ORDER = 'order';

type Rec = Record<string, unknown>;
export type DataWant = { key: string; past: JsonValue[]; mine: JsonValue; words: string };
export type DataEdit = Owned & { want: DataWant | null; save?: { before: string; after: string } };

/** A save of data.json as an edit to hold; `fold` gives each value its own. */
export const dataEditOf = (id: string, at: number, before: string, after: string): DataEdit | null => (before === after ? null : { id, at, want: null, save: { before, after } });

const read = (text: string): Rec | null => {
  try {
    const raw: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return isObj(raw) ? raw : null;
  } catch {
    return null;
  }
};
const listOf = (raw: Rec): unknown[] => (Array.isArray(raw.parts) ? raw.parts : []);
/** The part with this id, when there is exactly one. */
const partOf = (raw: Rec, id: string): { part: Rec; index: number } | null => {
  const found = listOf(raw).flatMap((one, index) => (isObj(one) && one.id === id ? [{ part: one, index }] : []));
  return found.length === 1 ? (found[0] ?? null) : null;
};
/** Own keys only; `__proto__` stays a plain key. */
const withKeys = (rec: Rec, keys: Rec): Rec => {
  const kept = Object.entries(rec).filter(([key]) => !Object.hasOwn(keys, key) || keys[key] !== null);
  return Object.fromEntries([...kept.map(([key, value]) => [key, Object.hasOwn(keys, key) ? keys[key] : value] as const), ...Object.entries(keys).filter(([key, value]) => value !== null && !Object.hasOwn(rec, key))]);
};

// ---- the order the page shows ----

type Slot = { id: string; put: (entry: unknown) => void; entry: unknown };
/** Every place a part stands in, in order, on a copy of the lists that hold them: the layout's, then the parts it leaves out. */
const slotsOf = (raw: Rec): { raw: Rec; slots: Slot[]; placed: Set<string>; twice: Set<string> } => {
  const next: Rec = { ...raw };
  const slots: Slot[] = [];
  const placed = new Set<string>();
  const twice = new Set<string>();
  if (isObj(raw.layout) && Array.isArray(raw.layout.rows)) {
    const rows = raw.layout.rows.map((row: unknown) => {
      if (!isObj(row) || !Array.isArray(row.parts)) return row;
      const parts = [...(row.parts as unknown[])];
      parts.forEach((entry, n) => {
        if (!isObj(entry) || typeof entry.part !== 'string') return;
        if (placed.has(entry.part)) twice.add(entry.part);
        placed.add(entry.part);
        slots.push({ id: entry.part, entry, put: (other) => void (parts[n] = other) });
      });
      return withKeys(row, { parts });
    });
    next.layout = withKeys(raw.layout, { rows });
  }
  const parts = [...listOf(raw)];
  if (Array.isArray(raw.parts)) next.parts = parts;
  const seen = new Set<string>();
  parts.forEach((entry, n) => {
    if (!isObj(entry) || typeof entry.id !== 'string') return;
    if (seen.has(entry.id)) twice.add(entry.id);
    seen.add(entry.id);
    if (!placed.has(entry.id)) slots.push({ id: entry.id, entry, put: (other) => void (parts[n] = other) });
  });
  return { raw: next, slots, placed, twice };
};
const orderOf = (raw: Rec): string[] => slotsOf(raw).slots.map((slot) => slot.id);
const only = (ids: readonly JsonValue[], keep: ReadonlySet<unknown>): JsonValue[] => ids.filter((id) => keep.has(id));

// ---- one value ----

const partKey = (id: string, field: string): string => `part:${id}:${field}`;
const fieldOf = (key: string): { id: string; field: string } | null => {
  const [, id, field] = /^part:([^:]+):([a-z]+)$/.exec(key) ?? [];
  return id === undefined || field === undefined || !DATA_ID_PATTERN.test(id) || ![...WORDS, 'hidden', 'shape'].includes(field) ? null : { id, field };
};
const fieldValue = (part: Rec, field: string): JsonValue => {
  if (field === 'hidden') return part.hidden === true;
  if (field === 'shape') return asJson(Object.fromEntries(SHAPE.flatMap((key) => (part[key] === undefined ? [] : [[key, part[key]]]))));
  return (part[field] ?? null) as JsonValue; // Safe: `part` came out of JSON.parse.
};
const appearanceOf = (raw: Rec): JsonValue => (raw.appearance === 'light' || raw.appearance === 'dark' ? raw.appearance : 'follow');
/** A want's value in a file; null when its part isn't there (or is there twice). */
const valueIn = (raw: Rec, key: string): { value: JsonValue } | null => {
  if (key === APPEARANCE) return { value: appearanceOf(raw) };
  const at = fieldOf(key);
  const found = at === null ? null : partOf(raw, at.id);
  return at === null || found === null ? null : { value: fieldValue(found.part, at.field) };
};
const kindOf = (shape: JsonValue): unknown => (isObj(shape) ? shape.kind : undefined);
const isDonut = (shape: JsonValue): boolean => kindOf(shape) === 'donut';

const putValue = (raw: Rec, key: string, value: JsonValue): Rec => {
  if (key === APPEARANCE) return withKeys(raw, { appearance: value });
  const at = fieldOf(key);
  const found = at === null ? null : partOf(raw, at.id);
  if (at === null || found === null) return raw;
  const keys: Rec = at.field === 'hidden' ? { hidden: value === true ? true : null } : at.field === 'shape' && isObj(value) ? { ...Object.fromEntries(SHAPE.map((one) => [one, null])), ...value } : { [at.field]: value };
  return withKeys(raw, { parts: listOf(raw).map((one, n) => (n === found.index ? withKeys(found.part, keys) : one)) });
};

type Met = { state: 'met' } | { state: 'put'; raw: Rec; theirs: JsonValue } | { state: 'lost' };

/** The parts the user moved, or moved past, back in the user's order, in the places they have in the agent's file. */
const meetOrder = (raw: Rec, want: DataWant): Met => {
  const mine = Array.isArray(want.mine) ? want.mine : [];
  const { raw: next, slots, placed, twice } = slotsOf(raw);
  const there = new Set<unknown>(slots.map((slot) => slot.id));
  const ids = only(mine, there);
  const wanted = new Set<unknown>(ids);
  const theirs = only(slots.map((slot) => slot.id), wanted);
  if (jsonEqual(theirs, ids)) return { state: 'met' };
  // Some in the layout and some not: a swap would take a part off the page's layout.
  if (ids.some((id) => twice.has(String(id))) || new Set(ids.map((id) => placed.has(String(id)))).size !== 1) return { state: 'lost' };
  if (!want.past.some((past) => Array.isArray(past) && jsonEqual(only(past, wanted), theirs))) return { state: 'lost' };
  const entries = new Map(slots.map((slot) => [slot.id, slot.entry]));
  slots.filter((slot) => wanted.has(slot.id)).forEach((slot, n) => slot.put(entries.get(String(ids[n]))));
  return { state: 'put', raw: next, theirs };
};

const meet = (raw: Rec, want: DataWant): Met => {
  if (want.key === ORDER) return meetOrder(raw, want);
  const now = valueIn(raw, want.key);
  if (now === null) return { state: want.key.endsWith(':hidden') && want.mine === true ? 'met' : 'lost' };
  const { value } = now;
  if (jsonEqual(value, want.mine)) return { state: 'met' };
  if (want.key.endsWith(':shape')) {
    // How it is shown is the user's; what it shows is the agent's.
    if (kindOf(value) === kindOf(want.mine)) return { state: 'met' };
    if (![value, want.mine].some(isDonut) && want.past.some((past) => kindOf(past) === kindOf(value))) return { state: 'put', theirs: value, raw: putValue(raw, want.key, asJson({ ...(value as Rec), kind: kindOf(want.mine) })) };
  }
  return want.past.some((past) => jsonEqual(past, value)) ? { state: 'put', raw: putValue(raw, want.key, want.mine), theirs: value } : { state: 'lost' };
};

// ---- what the user changed ----

const titleIn = (raw: Rec, key: string): string => {
  const at = fieldOf(key);
  const part = at === null ? undefined : partOf(raw, at.id)?.part;
  const words = part === undefined ? undefined : [part.title, part.text, at?.id].find((one) => typeof one === 'string' && one !== '');
  return typeof words === 'string' ? words : key === APPEARANCE ? 'light or dark' : 'the order of the parts';
};

const fold = (held: readonly DataEdit[], next: DataEdit): DataEdit[] => {
  const { save } = next;
  const [before, after] = [read(save?.before ?? ''), read(save?.after ?? '')];
  if (save === undefined || before === null || after === null) return [...held];
  const files = addFile(owed(held), ownedSha(save.before), { sha: ownedSha(save.after), text: save.after });
  let edits = withFiles(held, []);
  let made = 0;
  const change = (key: string, past: readonly JsonValue[], mine: JsonValue, words: string): void => {
    const known = edits.find((edit) => edit.want?.key === key);
    const all = [...(known?.want?.past ?? []), ...past].filter((one, n, list) => !jsonEqual(one, mine) && !list.slice(n + 1).some((later) => jsonEqual(one, later)));
    const want: DataWant = { key, mine, words, past: all.length <= PAST_MAX ? all : [...all.slice(0, 1), ...all.slice(1 - PAST_MAX)] };
    edits = [...edits.filter((edit) => edit !== known), { id: known?.id ?? `${next.id.slice(0, 20)}${(made += 1)}`, at: next.at, want }];
  };
  const mineOf = (key: string): JsonValue[] => edits.flatMap((edit) => (edit.want?.key === key ? [edit.want.mine] : []));
  if (appearanceOf(before) !== appearanceOf(after)) change(APPEARANCE, [...mineOf(APPEARANCE), appearanceOf(before)], appearanceOf(after), titleIn(after, APPEARANCE));
  for (const one of listOf(after)) {
    if (!isObj(one) || typeof one.id !== 'string' || !DATA_ID_PATTERN.test(one.id)) continue;
    const was = partOf(before, one.id)?.part;
    if (was === undefined || partOf(after, one.id) === null) continue;
    for (const field of [...WORDS, 'hidden', 'shape']) {
      const [old, now] = [fieldValue(was, field), fieldValue(one, field)];
      const key = partKey(one.id, field);
      if (!jsonEqual(old, now)) change(key, [...mineOf(key), old], now, field === 'hidden' || field === 'shape' ? titleIn(after, key) : typeof now === 'string' && now !== '' ? now : titleIn(after, key));
    }
  }
  const [was, now] = [orderOf(before), orderOf(after)];
  const place = new Map(was.map((id, n) => [id, n]));
  const moved = new Set(now.filter((id, n) => now.some((other, k) => k !== n && place.has(id) && place.has(other) && (k < n) !== ((place.get(other) ?? 0) < (place.get(id) ?? 0)))));
  if (moved.size > 0) {
    const earlier = edits.find((edit) => edit.want?.key === ORDER)?.want;
    const ids = (Array.isArray(earlier?.mine) ? earlier.mine : []).filter((id) => !moved.has(String(id)));
    // On top of an agent's save that undid an earlier move: that move still stands, but for what was moved now.
    const met = earlier == null ? null : meetOrder(after, { ...earlier, mine: ids });
    for (const id of ids) moved.add(String(id));
    change(ORDER, [...(earlier?.past ?? []), was], only(met?.state === 'put' ? orderOf(met.raw) : now, moved), titleIn(after, ORDER));
    // Every order the user has seen, whole: the next move can be about more parts.
    const at = edits.at(-1);
    if (at?.want != null) edits = [...edits.slice(0, -1), { ...at, want: { ...at.want, past: [...at.want.past.slice(0, 1), ...[...at.want.past.slice(1), now].slice(1 - PAST_MAX)] } }];
  }
  return withFiles(edits, files);
};

// ---- the values put into the agent's data.json ----

const draftOf = (edit: DataEdit, undo: JsonValue | null): KeptDraft => {
  const key = edit.want?.key ?? '';
  const kind: KeptEntry['what']['kind'] = /:(title|text|summary)$/.test(key) ? 'text' : 'part';
  return { key, what: { kind, where: '', words: edit.want?.words ?? '' }, undo };
};
const partIds = (text: string): string[] => parseDataJson(text).definition?.parts.map((part) => part.id) ?? [];

const apply = (theirs: string, held: readonly DataEdit[]): OwnedApply => {
  const start = read(theirs);
  if (start === null) return { text: null, kept: [], lost: held.map((edit) => draftOf(edit, null)), met: [], held: [...held], unread: true };
  const parsed = parseDataJson(theirs.charCodeAt(0) === 0xfeff ? theirs.slice(1) : theirs);
  const readable = parsed.definition !== null && !parsed.readOnly;
  const shown = parsed.definition?.parts.map((part) => part.id) ?? [];
  let raw = start;
  let text: string | null = null;
  const kept: KeptDraft[] = [];
  const lost: KeptDraft[] = [];
  const met: string[] = [];
  for (const edit of held) {
    const { want } = edit;
    if (want === null) continue;
    const result = meet(raw, want);
    if (result.state === 'met') met.push(want.key);
    else if (result.state === 'lost' || !readable) lost.push(draftOf(edit, null));
    else {
      const next = `${JSON.stringify(result.raw, null, 2)}\n`;
      // Never a file Design Chamber would show less of than the agent's.
      const still = new Set(partIds(next));
      if (Buffer.byteLength(next) > DATA_JSON_MAX_BYTES || !shown.every((id) => still.has(id))) lost.push(draftOf(edit, null));
      else {
        raw = result.raw;
        text = next;
        kept.push(draftOf(edit, asJson({ key: want.key, mine: want.key.endsWith(':shape') ? (valueIn(raw, want.key)?.value ?? null) : want.mine, theirs: result.theirs })));
      }
    }
  }
  return { text, kept, lost, met: [...met, ...kept.map((draft) => draft.key)], held: [...held] };
};

const isKey = (key: unknown): key is string => typeof key === 'string' && (key === ORDER || key === APPEARANCE || fieldOf(key) !== null);

export const dataAdapter: OwnedAdapter<DataEdit> = {
  names: (rel) => (rel === DATA_FILE ? DATA_FILE : null),
  maxBytes: DATA_JSON_MAX_BYTES,
  empty: () => null,
  fold,
  drop: (held, count) => withFiles(held.slice(count), owed(held)),
  apply,
  useAgents: (now, undo) => {
    const raw = read(now);
    if (raw === null || !isObj(undo) || !isKey(undo.key) || undo.theirs === undefined || undo.mine === undefined) return null;
    const { key } = undo;
    if (key === ORDER) {
      const back = meetOrder(raw, { key, mine: undo.theirs as JsonValue, past: [undo.mine as JsonValue], words: '' }); // Safe: out of JSON.parse.
      return back.state === 'put' ? `${JSON.stringify(back.raw, null, 2)}\n` : null;
    }
    const value = valueIn(raw, key);
    return value === null || !jsonEqual(value.value, undo.mine) ? null : `${JSON.stringify(putValue(raw, key, undo.theirs as JsonValue), null, 2)}\n`;
  },
  release: (held, key) => withFiles(held.filter((edit) => edit.want?.key !== key), owed(held)),
  lose: (held) => held.map((edit) => draftOf(edit, null)),
  gone: () => [],
  toJson: (edit) => ({ json: asJson({ id: edit.id, at: edit.at, want: edit.want }), blob: filesBlob(edit, DATA_JSON_MAX_BYTES) }),
  fromJson: (json, blob) => {
    const files = readFiles(blob);
    if (!isObj(json) || files === null || typeof json.id !== 'string' || !EDIT_ID_PATTERN.test(json.id) || typeof json.at !== 'number' || !isObj(json.want)) return null;
    const { key, past, mine, words } = json.want;
    if (!isKey(key) || !Array.isArray(past) || past.length > PAST_MAX || mine === undefined || typeof words !== 'string') return null;
    if (key === ORDER && ![mine, ...past].every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === 'string'))) return null;
    return { id: json.id, at: json.at, want: { key, past: past as JsonValue[], mine: mine as JsonValue, words }, ...(files.length > 0 ? { files } : {}) }; // Safe: out of JSON.parse.
  },
  owed,
  paid: (held) => withFiles(held, []),
};

const APPEARANCE_WORDS: Readonly<Record<string, string>> = { light: 'light', dark: 'dark', follow: "follow the app's light or dark mode" };
const SHOWN_WORDS: Readonly<Record<string, string>> = { line: 'a line chart', area: 'an area chart', bar: 'a bar chart', scatter: 'a scatter chart', donut: 'a donut' };
/** "Use the agent's" as lines of the hand-edit list, in the words a hand edit uses (`DATA_LAYOUT_WHAT_PATTERN`). */
export const dataLedgerEdits = (before: string, after: string): DataLedgerEdit[] => {
  const [was, now] = [read(before), read(after)];
  if (was === null || now === null) return [];
  const out: DataLedgerEdit[] = [];
  if (appearanceOf(was) !== appearanceOf(now)) out.push({ kind: 'data-layout', what: `Set the page to ${APPEARANCE_WORDS[String(appearanceOf(now))] ?? ''}` });
  for (const one of listOf(now)) {
    const old = isObj(one) && typeof one.id === 'string' ? partOf(was, one.id)?.part : undefined;
    if (!isObj(one) || typeof one.id !== 'string' || old === undefined) continue;
    for (const field of WORDS) if (one[field] !== old[field]) out.push({ kind: 'data-text', part: one.id, before: String(old[field] ?? ''), after: String(one[field] ?? '') });
    if ((one.hidden === true) !== (old.hidden === true)) out.push({ kind: 'data-layout', what: one.hidden === true ? `Hid part ${one.id}` : `Showed part ${one.id} again` });
    const shown = SHOWN_WORDS[String(one.kind)];
    if (one.kind !== old.kind && shown !== undefined) out.push({ kind: 'data-layout', what: `Showed part ${one.id} as ${shown}` });
  }
  const [first, second] = [orderOf(was), orderOf(now)];
  const at = second.findIndex((id, n) => id !== first[n]);
  if (at !== -1 && first.includes(second[at] ?? '')) out.push({ kind: 'data-layout', what: `Moved part ${second[at]} up` });
  return out;
};
