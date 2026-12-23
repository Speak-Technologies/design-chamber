// `<design>/layout.json`: everything the user arranges on a canvas (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-C1, D.2). The agent writes design.json and the screens;
// Design Chamber writes this file for the user, only through the `layout` edit op (AD-C3), so each
// file has one writer. It is a design file: versioned, restored, zipped, readable by the agent.
//
// Everything here is pure (the service, the guest and the tests share it) and every read is
// untrusted (anything that can write the design folder can write this file):
//   - `parseLayoutText` is tolerant: a bad entry is dropped with a warning and the rest is kept. A
//     file that is too large, not JSON, not an object or from a newer schema is `unreadable`, and no
//     layout write may replace it until the user confirms "Start a new arrangement" (the op's rule).
//   - `applyLayoutPatch` is strict for the paths it touches: a value that does not validate refuses the
//     whole patch. It works on the raw document, so keys this build does not know are kept on write.
//   - Undo is the inverse patch (the value each touched path held before), guarded per path by the
//     value the edit wrote (`wrote`), so an agent rewrite of design.json never blocks it.

import { FLOW_NAME_FORBIDDEN, parseCommentAnchor, parseFlowName } from './design-json.ts';
import {
  ARROW_LABEL_MAX,
  BOARD_GROUPS_MAX,
  BOARDS_MAX,
  ELEMENT_LOCKS_MAX,
  LAYOUT_JSON_MAX_BYTES,
  LINK_CARDS_MAX,
  NOTE_TEXT_MAX,
  SCREEN_ID_PATTERN,
  SECTION_TITLE_MAX,
  SLUG_PATTERN,
  STICKY_TEXT_MAX,
  VIEWPORT_ID_PATTERN,
  WALL_NAME_MAX,
  WALLS_MAX,
  WORLD_HALF,
} from './limits.ts';
import type { LayoutPath } from './api.ts';
import type { CommentAnchor, DesignWarning, JsonObject, JsonValue, NoteSize, StickyColor } from './types.ts';

// ---- constants ----

export const LAYOUT_FILE = 'layout.json';
export const LAYOUT_SCHEMA = 'design-chamber/layout@1';
/** Wall, note, group and arrow ids in layout.json (D.2): the screen id shape. */
export const LAYOUT_ID_PATTERN = SCREEN_ID_PATTERN;
/** Operations one layout patch may carry (a Tidy up of a full canvas is one remove per board). */
export const LAYOUT_PATCH_MAX = BOARDS_MAX;
/** Grid columns, and gutter or margin px, of one layout guide. */
export const GUIDE_COLUMNS_MAX = 24;
export const GUIDE_SPACING_MAX = 1_000;

/** The sentence the board cap refuses with (spec edge "Board cap"). */
export const BOARDS_CAP_MESSAGE = 'A canvas holds up to 3,000 boards.';

const SCHEMA_PATTERN = /^design-chamber\/layout@(\d{1,6})$/;

// ---- shapes (D.2) ----

/** A box in wall px. */
export type LayoutBox = { x: number; y: number; w: number; h: number };
/** A board's (or a grouped row's) arranged position on a wall; `w` and `h` only for a resized board. */
export type LayoutBoard = { wall: string; x: number; y: number; w?: number; h?: number };
export type LayoutWalls = { added?: { id: string; name: string }[]; names?: Record<string, string>; order?: string[]; removed?: string[] };
export type LayoutGroup = { id: string; wall: string; members: string[] };
export type LayoutNote =
  | { id: string; kind: 'note' | 'sticky'; wall: string; x: number; y: number; w: number; h: number; text: string; color?: StickyColor; size?: NoteSize }
  | { id: string; kind: 'section'; wall: string; x: number; y: number; w: number; h: number; title: string; members: string[] }
  | { id: string; kind: 'arrow'; wall: string; from: string; to: string; label?: string; shape: 'straight' | 'elbow' }
  | { id: string; kind: 'link'; wall: string; x: number; y: number; w: number; h: number; target: string };
export type LayoutNoteEdit = { text?: string; box?: LayoutBox; deleted?: true };
export type LayoutLocks = { boards?: string[]; elements?: { screen: string; anchor: CommentAnchor }[] };
export type LayoutGuide = { columns: number; gutter: number; margin: number };

export type LayoutJson = {
  schema: typeof LAYOUT_SCHEMA;
  walls?: LayoutWalls;
  screenWall?: Record<string, string>;
  boards?: Record<string, LayoutBoard>;
  groups?: LayoutGroup[];
  notes?: LayoutNote[];
  noteEdits?: Record<string, LayoutNoteEdit>;
  locks?: LayoutLocks;
  guides?: Record<string, LayoutGuide>;
  thumbnail?: string | null;
};

/** Why a layout.json cannot be used at all (the banner state). */
export type LayoutUnreadable = 'too-large' | 'not-json' | 'not-object' | 'no-schema' | 'newer';

export type ParsedLayout =
  | { state: 'ok'; layout: LayoutJson; raw: JsonObject; warnings: DesignWarning[] }
  | { state: 'unreadable'; reason: LayoutUnreadable; warnings: DesignWarning[] };

/** The banner sentence (spec state "Layout data unreadable"). */
export const LAYOUT_UNREADABLE_MESSAGE = "Your arrangement couldn't be read. The agent's layout is showing.";

// ---- keys ----

const STICKY_COLORS: readonly StickyColor[] = ['yellow', 'orange', 'pink', 'green', 'blue', 'purple', 'gray'];
const NOTE_SIZES: readonly NoteSize[] = ['h1', 'h2', 'h3', 'body'];
const VIEWPORT_PART = VIEWPORT_ID_PATTERN.source.slice(1, -1);
const SCREEN_PART = SCREEN_ID_PATTERN.source.slice(1, -1);
/** `<screen>@<viewport>`: an artboard id (`artboardIdOf`), the thumbnail choice and a guide's key. */
const ARTBOARD_ID = new RegExp(`^${SCREEN_PART}@${VIEWPORT_PART}$`);
/** Board keys (AD-C2): `a:` artboard, `r:` grouped row, `n:` note, sticky or section, `k:` arrow, `l:` link card. */
const BOARD_KEY = new RegExp(`^(?:a:${SCREEN_PART}@${VIEWPORT_PART}|[rnkl]:${SCREEN_PART})$`);
/** The keys `boards` may hold: an artboard or a grouped row (notes keep their own boxes). */
const POSITION_KEY = new RegExp(`^(?:a:${SCREEN_PART}@${VIEWPORT_PART}|r:${SCREEN_PART})$`);

export const isArtboardId = (value: unknown): value is string => typeof value === 'string' && ARTBOARD_ID.test(value);
export const isBoardKey = (value: unknown): value is string => typeof value === 'string' && BOARD_KEY.test(value);
export const isPositionKey = (value: unknown): value is string => typeof value === 'string' && POSITION_KEY.test(value);
const isId = (value: unknown): value is string => typeof value === 'string' && LAYOUT_ID_PATTERN.test(value);

// ---- JSON helpers ----

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (value: Rec, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** Two JSON values with the same content (object key order ignored). */
export const jsonEqual = (a: JsonValue | undefined, b: JsonValue | undefined): boolean => {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => jsonEqual(item, b[index]));
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => own(b, key) && jsonEqual(a[key], b[key]));
};

const cloneJson = <T extends JsonValue>(value: T): T => structuredClone(value);

// ---- value rules (one per entry kind; the tolerant read and the strict patch share them) ----

const isWorld = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= WORLD_HALF;
const isSize = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 2 * WORLD_HALF;

/** A one-line name by the flow-name rules (walls). */
const wallName = (value: unknown): string | null => {
  const name = parseFlowName(value);
  return name !== null && name.length <= WALL_NAME_MAX ? name : null;
};

/** Note text: line breaks allowed, no control, invisible or bidi character, not blank, within `max`. A section title is one line. */
const noteText = (value: unknown, max: number, oneLine: boolean): string | null => {
  if (typeof value !== 'string' || value.trim().length < 1 || value.length > max) return null;
  const body = oneLine ? value : value.replace(/\r?\n/g, '');
  return FLOW_NAME_FORBIDDEN.test(body) ? null : value;
};

const keyList = (value: unknown, max: number, test: (key: unknown) => key is string): string[] | null => {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: string[] = [];
  for (const item of value) {
    if (!test(item) || out.includes(item)) return null;
    out.push(item);
  }
  return out;
};

export const readBoard = (value: unknown): LayoutBoard | null => {
  if (!isRec(value) || !isId(value.wall) || !isWorld(value.x) || !isWorld(value.y)) return null;
  const board: LayoutBoard = { wall: value.wall, x: value.x, y: value.y };
  if (own(value, 'w')) {
    if (!isSize(value.w)) return null;
    board.w = value.w;
  }
  if (own(value, 'h')) {
    if (!isSize(value.h)) return null;
    board.h = value.h;
  }
  return board;
};

const readBox = (value: unknown): LayoutBox | null =>
  isRec(value) && isWorld(value.x) && isWorld(value.y) && isSize(value.w) && isSize(value.h) ? { x: value.x, y: value.y, w: value.w, h: value.h } : null;

const readAddedWall = (value: unknown): { id: string; name: string } | null => {
  if (!isRec(value) || !isId(value.id)) return null;
  const name = wallName(value.name);
  return name === null ? null : { id: value.id, name };
};

const readGroup = (value: unknown): LayoutGroup | null => {
  if (!isRec(value) || !isId(value.id) || !isId(value.wall)) return null;
  const members = keyList(value.members, BOARDS_MAX, isBoardKey);
  return members === null || members.length < 2 ? null : { id: value.id, wall: value.wall, members };
};

export const readNote = (value: unknown): LayoutNote | null => {
  if (!isRec(value) || !isId(value.id) || !isId(value.wall)) return null;
  const { id, wall } = value;
  switch (value.kind) {
    case 'note':
    case 'sticky': {
      const box = readBox(value);
      const text = noteText(value.text, value.kind === 'sticky' ? STICKY_TEXT_MAX : NOTE_TEXT_MAX, false);
      if (box === null || text === null) return null;
      const note: LayoutNote = { id, kind: value.kind, wall, ...box, text };
      if (own(value, 'color')) {
        const color = STICKY_COLORS.find((one) => one === value.color);
        if (color === undefined) return null;
        note.color = color;
      }
      if (own(value, 'size')) {
        const size = NOTE_SIZES.find((one) => one === value.size);
        if (size === undefined) return null;
        note.size = size;
      }
      return note;
    }
    case 'section': {
      const box = readBox(value);
      const title = noteText(value.title, SECTION_TITLE_MAX, true);
      const members = keyList(value.members, BOARDS_MAX, isBoardKey);
      return box === null || title === null || members === null ? null : { id, kind: 'section', wall, ...box, title, members };
    }
    case 'arrow': {
      if (!isBoardKey(value.from) || !isBoardKey(value.to) || value.from === value.to) return null;
      if (value.shape !== 'straight' && value.shape !== 'elbow') return null;
      const arrow: LayoutNote = { id, kind: 'arrow', wall, from: value.from, to: value.to, shape: value.shape };
      if (own(value, 'label')) {
        const label = noteText(value.label, ARROW_LABEL_MAX, true);
        if (label === null) return null;
        arrow.label = label;
      }
      return arrow;
    }
    case 'link': {
      const box = readBox(value);
      return box === null || typeof value.target !== 'string' || !SLUG_PATTERN.test(value.target) ? null : { id, kind: 'link', wall, ...box, target: value.target };
    }
    default:
      return null;
  }
};

const readNoteEdit = (value: unknown): LayoutNoteEdit | null => {
  if (!isRec(value)) return null;
  const edit: LayoutNoteEdit = {};
  if (own(value, 'text')) {
    const text = noteText(value.text, NOTE_TEXT_MAX, false);
    if (text === null) return null;
    edit.text = text;
  }
  if (own(value, 'box')) {
    const box = readBox(value.box);
    if (box === null) return null;
    edit.box = box;
  }
  if (own(value, 'deleted')) {
    if (value.deleted !== true) return null;
    edit.deleted = true;
  }
  return Object.keys(edit).length === 0 ? null : edit;
};

const readElementLocks = (value: unknown): { screen: string; anchor: CommentAnchor }[] | null => {
  if (!Array.isArray(value) || value.length > ELEMENT_LOCKS_MAX) return null;
  const out: { screen: string; anchor: CommentAnchor }[] = [];
  for (const item of value) {
    if (!isRec(item) || !isId(item.screen)) return null;
    const anchor = parseCommentAnchor(item.anchor);
    if (anchor === null) return null;
    out.push({ screen: item.screen, anchor });
  }
  return out;
};

const readGuide = (value: unknown): LayoutGuide | null => {
  if (!isRec(value)) return null;
  const { columns, gutter, margin } = value;
  const spacing = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= GUIDE_SPACING_MAX;
  if (typeof columns !== 'number' || !Number.isSafeInteger(columns) || columns < 1 || columns > GUIDE_COLUMNS_MAX || !spacing(gutter) || !spacing(margin)) return null;
  return { columns, gutter, margin };
};

const readThumbnail = (value: unknown): string | null | undefined => (value === null ? null : isArtboardId(value) ? value : undefined);

// ---- the tolerant read ----

type Warn = (field: string, message: string) => void;

/** A record section: each valid entry kept (at most `max`), each bad one dropped with a warning. */
const readRecord = <T>(raw: unknown, field: string, max: number, keyOk: (key: string) => boolean, read: (value: unknown) => T | null, warn: Warn): Record<string, T> | undefined => {
  if (raw === undefined) return undefined;
  if (!isRec(raw)) {
    warn(field, `The ${field} part of layout.json is not an object, so it is ignored.`);
    return undefined;
  }
  const out: Record<string, T> = {};
  let kept = 0;
  for (const [key, value] of Object.entries(raw)) {
    const entry = keyOk(key) ? read(value) : null;
    if (entry === null) {
      warn(`${field}.${key}`, `An entry in ${field} is not readable, so it is ignored.`);
      continue;
    }
    if (kept >= max) {
      warn(field, `Only the first ${max} entries of ${field} are used.`);
      break;
    }
    out[key] = entry;
    kept += 1;
  }
  return out;
};

/** A list section of entries with ids: each valid entry kept once (at most `max`), each bad or repeated one dropped with a warning. */
const readList = <T extends { id: string }>(raw: unknown, field: string, max: number, read: (value: unknown) => T | null, warn: Warn): T[] | undefined => {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    warn(field, `The ${field} part of layout.json is not a list, so it is ignored.`);
    return undefined;
  }
  const out: T[] = [];
  const seen = new Set<string>();
  raw.forEach((value: unknown, index) => {
    const entry = read(value);
    if (entry === null || seen.has(entry.id)) {
      warn(`${field}[${index}]`, `An entry in ${field} is not readable or is listed twice, so it is ignored.`);
      return;
    }
    if (out.length >= max) {
      if (out.length === max) warn(field, `Only the first ${max} entries of ${field} are used.`);
      return;
    }
    seen.add(entry.id);
    out.push(entry);
  });
  return out;
};

const readWalls = (raw: unknown, warn: Warn): LayoutWalls | undefined => {
  if (raw === undefined) return undefined;
  if (!isRec(raw)) {
    warn('walls', 'The walls part of layout.json is not an object, so it is ignored.');
    return undefined;
  }
  const walls: LayoutWalls = {};
  const added = readList(raw.added, 'walls.added', WALLS_MAX, readAddedWall, warn);
  if (added !== undefined) walls.added = added;
  const names = readRecord(raw.names, 'walls.names', WALLS_MAX * 2, (key) => LAYOUT_ID_PATTERN.test(key), wallName, warn);
  if (names !== undefined) walls.names = names;
  for (const field of ['order', 'removed'] as const) {
    if (raw[field] === undefined) continue;
    const list = keyList(raw[field], WALLS_MAX * 2, isId);
    if (list === null) warn(`walls.${field}`, `walls.${field} in layout.json is not readable, so it is ignored.`);
    else walls[field] = list;
  }
  return walls;
};

const readLocks = (raw: unknown, warn: Warn): LayoutLocks | undefined => {
  if (raw === undefined) return undefined;
  if (!isRec(raw)) {
    warn('locks', 'The locks part of layout.json is not an object, so it is ignored.');
    return undefined;
  }
  const locks: LayoutLocks = {};
  if (raw.boards !== undefined) {
    const boards = keyList(raw.boards, BOARDS_MAX, isBoardKey);
    if (boards === null) warn('locks.boards', 'The board locks in layout.json are not readable, so they are ignored.');
    else locks.boards = boards;
  }
  if (raw.elements !== undefined) {
    const elements = readElementLocks(raw.elements);
    if (elements === null) warn('locks.elements', 'The element locks in layout.json are not readable, so they are ignored.');
    else locks.elements = elements;
  }
  return locks;
};

/** Link cards past `LINK_CARDS_MAX` dropped with a warning (they count inside the note list too). */
const capLinks = (notes: LayoutNote[], warn: Warn): LayoutNote[] => {
  let links = 0;
  return notes.filter((note) => {
    if (note.kind !== 'link') return true;
    links += 1;
    if (links === LINK_CARDS_MAX + 1) warn('notes', `Only the first ${LINK_CARDS_MAX} link cards are used.`);
    return links <= LINK_CARDS_MAX;
  });
};

/** A parsed object as layout.json (D.2 read rules). Not an object or no current schema → unreadable. */
export const parseLayoutValue = (value: unknown): ParsedLayout => {
  const warnings: DesignWarning[] = [];
  const warn: Warn = (field, message) => {
    warnings.push({ code: 'layout-entry-ignored', field, message });
  };
  if (!isRec(value)) return { state: 'unreadable', reason: 'not-object', warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };
  const schema = typeof value.schema === 'string' ? SCHEMA_PATTERN.exec(value.schema) : null;
  if (schema === null) return { state: 'unreadable', reason: 'no-schema', warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };
  if (Number(schema[1]) !== 1) {
    // A newer major (or a nonsense 0): never read, never written over.
    return { state: 'unreadable', reason: 'newer', warnings: [{ code: 'layout-newer', message: "Your arrangement was saved by a newer Design Chamber. The agent's layout is showing." }] };
  }
  const layout: LayoutJson = { schema: LAYOUT_SCHEMA };
  const walls = readWalls(value.walls, warn);
  if (walls !== undefined) layout.walls = walls;
  const screenWall = readRecord(value.screenWall, 'screenWall', BOARDS_MAX, (key) => LAYOUT_ID_PATTERN.test(key), (one) => (isId(one) ? one : null), warn);
  if (screenWall !== undefined) layout.screenWall = screenWall;
  const boards = readRecord(value.boards, 'boards', BOARDS_MAX, (key) => POSITION_KEY.test(key), readBoard, warn);
  if (boards !== undefined) layout.boards = boards;
  const groups = readList(value.groups, 'groups', BOARD_GROUPS_MAX, readGroup, warn);
  if (groups !== undefined) layout.groups = groups;
  const notes = readList(value.notes, 'notes', BOARDS_MAX, readNote, warn);
  if (notes !== undefined) layout.notes = capLinks(notes, warn);
  const noteEdits = readRecord(value.noteEdits, 'noteEdits', BOARDS_MAX, (key) => LAYOUT_ID_PATTERN.test(key), readNoteEdit, warn);
  if (noteEdits !== undefined) layout.noteEdits = noteEdits;
  const locks = readLocks(value.locks, warn);
  if (locks !== undefined) layout.locks = locks;
  const guides = readRecord(value.guides, 'guides', BOARDS_MAX, (key) => ARTBOARD_ID.test(key), readGuide, warn);
  if (guides !== undefined) layout.guides = guides;
  if (own(value, 'thumbnail')) {
    const thumbnail = readThumbnail(value.thumbnail);
    if (thumbnail === undefined) warn('thumbnail', 'The thumbnail choice in layout.json is not readable, so the default is used.');
    else layout.thumbnail = thumbnail;
  }
  // Safe: `value` came from JSON.parse (or a JSON route body), so it is plain JSON.
  return { state: 'ok', layout, raw: value as JsonObject, warnings };
};

/** layout.json's text as read from disk. Over `LAYOUT_JSON_MAX_BYTES` or not JSON → unreadable. */
export const parseLayoutText = (text: string): ParsedLayout => {
  if (utf8Length(text) > LAYOUT_JSON_MAX_BYTES) return { state: 'unreadable', reason: 'too-large', warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { state: 'unreadable', reason: 'not-json', warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };
  }
  return parseLayoutValue(value);
};

/** UTF-8 byte length without `Buffer` (the guest has none). */
export const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/** The layout a surface received in `LayoutView.layout` (plain JSON), read again by the same rules; null for none or unreadable. */
export const layoutOfJson = (value: JsonObject | null | undefined): LayoutJson | null => {
  if (value === null || value === undefined) return null;
  const parsed = parseLayoutValue(value);
  return parsed.state === 'ok' ? parsed.layout : null;
};

/** The file's text: two-space JSON, `schema` first, a final newline. Unknown keys stay. */
export const serializeLayout = (raw: JsonObject): string => {
  const { schema: _schema, ...rest } = raw;
  return `${JSON.stringify({ schema: LAYOUT_SCHEMA, ...rest }, null, 2)}\n`;
};

// ---- paths (AD-C3: a closed set of tuples) ----

/** Where a patch may write. Record entries by key; list entries (walls.added, groups, notes) by their id. */
export type LayoutTarget =
  | { at: 'boards'; key: string }
  | { at: 'walls.added'; id: string }
  | { at: 'walls.names'; id: string }
  | { at: 'walls.order' }
  | { at: 'walls.removed' }
  | { at: 'screenWall'; id: string }
  | { at: 'groups'; id: string }
  | { at: 'notes'; id: string }
  | { at: 'noteEdits'; id: string }
  | { at: 'locks.boards' }
  | { at: 'locks.elements' }
  | { at: 'guides'; key: string }
  | { at: 'thumbnail' };

/** The patch paths a request may name, checked (null for anything else). Every segment is a string the JSON allows. */
export const parseLayoutPath = (value: unknown): LayoutTarget | null => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3 || !value.every((part) => typeof part === 'string')) return null;
  const [head, second, third] = value as string[];
  switch (head) {
    case 'boards':
      return value.length === 2 && isPositionKey(second) ? { at: 'boards', key: second } : null;
    case 'walls':
      if (value.length === 3 && (second === 'added' || second === 'names') && isId(third)) return { at: second === 'added' ? 'walls.added' : 'walls.names', id: third };
      if (value.length === 2 && (second === 'order' || second === 'removed')) return { at: second === 'order' ? 'walls.order' : 'walls.removed' };
      return null;
    case 'screenWall':
    case 'groups':
    case 'notes':
    case 'noteEdits':
      return value.length === 2 && isId(second) ? { at: head, id: second } : null;
    case 'locks':
      return value.length === 2 && (second === 'boards' || second === 'elements') ? { at: second === 'boards' ? 'locks.boards' : 'locks.elements' } : null;
    case 'guides':
      return value.length === 2 && isArtboardId(second) ? { at: 'guides', key: second } : null;
    case 'thumbnail':
      return value.length === 1 ? { at: 'thumbnail' } : null;
    default:
      return null;
  }
};

/** The tuple form of a target, as a patch and an undo record carry it. */
export const pathOf = (target: LayoutTarget): LayoutPath => {
  switch (target.at) {
    case 'boards':
    case 'guides':
      return [target.at, target.key];
    case 'walls.added':
      return ['walls', 'added', target.id];
    case 'walls.names':
      return ['walls', 'names', target.id];
    case 'walls.order':
      return ['walls', 'order'];
    case 'walls.removed':
      return ['walls', 'removed'];
    case 'screenWall':
    case 'groups':
    case 'notes':
    case 'noteEdits':
      return [target.at, target.id];
    case 'locks.boards':
      return ['locks', 'boards'];
    case 'locks.elements':
      return ['locks', 'elements'];
    case 'thumbnail':
      return ['thumbnail'];
  }
};

/** Whether `value` may be written at `target` (the strict half: the same rules the read uses, plus the id in the path). */
export const validLayoutValue = (target: LayoutTarget, value: unknown): boolean => {
  switch (target.at) {
    case 'boards':
      return readBoard(value) !== null;
    case 'walls.added': {
      const wall = readAddedWall(value);
      return wall !== null && wall.id === target.id;
    }
    case 'walls.names':
      return wallName(value) !== null;
    case 'walls.order':
    case 'walls.removed':
      return keyList(value, WALLS_MAX * 2, isId) !== null;
    case 'screenWall':
      return isId(value);
    case 'groups': {
      const group = readGroup(value);
      return group !== null && group.id === target.id;
    }
    case 'notes': {
      const note = readNote(value);
      return note !== null && note.id === target.id;
    }
    case 'noteEdits':
      return readNoteEdit(value) !== null;
    case 'locks.boards':
      return keyList(value, BOARDS_MAX, isBoardKey) !== null;
    case 'locks.elements':
      return readElementLocks(value) !== null;
    case 'guides':
      return readGuide(value) !== null;
    case 'thumbnail':
      return readThumbnail(value) !== undefined;
  }
};

// ---- get, set, remove on the raw document ----

/** Where a target lives: an object record under `parent` keys, or a list of `{ id }` entries. */
type Slot = { container: string[]; kind: 'record'; key: string } | { container: string[]; kind: 'list'; id: string } | { container: string[]; kind: 'field'; key: string };

const slotOf = (target: LayoutTarget): Slot => {
  switch (target.at) {
    case 'boards':
    case 'guides':
      return { container: [target.at], kind: 'record', key: target.key };
    case 'walls.names':
      return { container: ['walls', 'names'], kind: 'record', key: target.id };
    case 'screenWall':
    case 'noteEdits':
      return { container: [target.at], kind: 'record', key: target.id };
    case 'walls.added':
      return { container: ['walls', 'added'], kind: 'list', id: target.id };
    case 'groups':
    case 'notes':
      return { container: [target.at], kind: 'list', id: target.id };
    case 'walls.order':
      return { container: ['walls'], kind: 'field', key: 'order' };
    case 'walls.removed':
      return { container: ['walls'], kind: 'field', key: 'removed' };
    case 'locks.boards':
      return { container: ['locks'], kind: 'field', key: 'boards' };
    case 'locks.elements':
      return { container: ['locks'], kind: 'field', key: 'elements' };
    case 'thumbnail':
      return { container: [], kind: 'field', key: 'thumbnail' };
  }
};

/** The object at `path` under `raw`, or undefined when a step is missing or not an object. */
const objectAt = (raw: JsonObject, path: readonly string[]): JsonObject | undefined => {
  let at: JsonValue = raw;
  for (const key of path) {
    if (!isRec(at)) return undefined;
    const next: JsonValue | undefined = (at as JsonObject)[key];
    if (next === undefined) return undefined;
    at = next;
  }
  return isRec(at) ? (at as JsonObject) : undefined;
};

/**
 * The object at `path`, made on the way when missing. A step that holds something else (a part the
 * tolerant read already ignored) is replaced: the version taken before every layout write keeps it.
 */
const ensureObject = (raw: JsonObject, path: readonly string[]): JsonObject => {
  let at = raw;
  for (const key of path) {
    const next = at[key];
    if (isRec(next)) at = next as JsonObject;
    else {
      const made: JsonObject = {};
      at[key] = made;
      at = made;
    }
  }
  return at;
};

const listIndex = (list: readonly JsonValue[], id: string): number => list.findIndex((entry) => isRec(entry) && (entry as JsonObject).id === id);

/** The value at a target now (a copy), or undefined when absent. */
export const layoutValueAt = (raw: JsonObject | null, target: LayoutTarget): JsonValue | undefined => {
  if (raw === null) return undefined;
  const slot = slotOf(target);
  if (slot.kind === 'list') {
    const parent = objectAt(raw, slot.container.slice(0, -1));
    const list = parent?.[slot.container[slot.container.length - 1] ?? ''];
    if (!Array.isArray(list)) return undefined;
    const index = listIndex(list, slot.id);
    const entry = index < 0 ? undefined : list[index];
    return entry === undefined ? undefined : cloneJson(entry);
  }
  const parent = objectAt(raw, slot.container);
  const value = parent !== undefined && own(parent, slot.key) ? parent[slot.key] : undefined;
  return value === undefined ? undefined : cloneJson(value);
};

/** Write (`value` defined) or remove (`value` undefined) one target in place. */
const putAt = (raw: JsonObject, target: LayoutTarget, value: JsonValue | undefined): void => {
  const slot = slotOf(target);
  if (slot.kind === 'list') {
    const parent = ensureObject(raw, slot.container.slice(0, -1));
    const name = slot.container[slot.container.length - 1] ?? '';
    const existing = parent[name];
    const list: JsonValue[] = Array.isArray(existing) ? existing : [];
    if (!Array.isArray(existing)) {
      if (value === undefined) return;
      parent[name] = list;
    }
    const index = listIndex(list, slot.id);
    if (value === undefined) {
      if (index >= 0) list.splice(index, 1);
    } else if (index >= 0) list[index] = cloneJson(value);
    else list.push(cloneJson(value));
    return;
  }
  if (value === undefined) {
    const parent = objectAt(raw, slot.container);
    if (parent !== undefined) delete parent[slot.key];
    return;
  }
  ensureObject(raw, slot.container)[slot.key] = cloneJson(value);
};

// ---- patches ----

/** A patch operation as the request carries it (the shape `LayoutPatchOp` in api.ts). */
export type PatchOp = { set: readonly string[]; value: JsonValue } | { remove: readonly string[] };
/** A checked operation. */
export type CheckedOp = { target: LayoutTarget; value: JsonValue | undefined };

/** A patch the rules refuse; `kind` picks the route's answer (400 bad shape, 413 too large or too many). */
export class LayoutPatchError extends Error {
  readonly kind: 'bad' | 'too-many' | 'too-large';
  constructor(kind: 'bad' | 'too-many' | 'too-large', message: string) {
    super(message);
    this.name = 'LayoutPatchError';
    this.kind = kind;
  }
}

export const BAD_PATCH_MESSAGE = "Design Chamber couldn't read that change to the arrangement. Nothing was saved.";
export const LAYOUT_TOO_LARGE_MESSAGE = 'The arrangement is too large to save. Tidy up a wall or remove some notes, then try again.';

/** The request's patch as checked operations, or a `bad` error. `strict` also checks each value against its path. */
export const checkPatch = (patch: unknown, strict = true): CheckedOp[] => {
  if (!Array.isArray(patch) || patch.length < 1 || patch.length > LAYOUT_PATCH_MAX) throw new LayoutPatchError('bad', BAD_PATCH_MESSAGE);
  return patch.map((op: unknown): CheckedOp => {
    if (!isRec(op)) throw new LayoutPatchError('bad', BAD_PATCH_MESSAGE);
    const keys = Object.keys(op).sort().join(',');
    if (keys === 'remove') {
      const target = parseLayoutPath(op.remove);
      if (target === null) throw new LayoutPatchError('bad', BAD_PATCH_MESSAGE);
      return { target, value: undefined };
    }
    if (keys !== 'set,value') throw new LayoutPatchError('bad', BAD_PATCH_MESSAGE);
    const target = parseLayoutPath(op.set);
    if (target === null || (strict && !validLayoutValue(target, op.value))) throw new LayoutPatchError('bad', BAD_PATCH_MESSAGE);
    // Safe: a value that validated (or, lenient, came from our own undo record) is plain JSON.
    return { target, value: op.value as JsonValue };
  });
};

/** The tuple patch of checked operations (what an undo record stores). */
export const patchOf = (ops: readonly CheckedOp[]): PatchOp[] =>
  ops.map((op) => (op.value === undefined ? { remove: pathOf(op.target) } : { set: pathOf(op.target), value: op.value }));

const targetKey = (target: LayoutTarget): string => JSON.stringify(pathOf(target));

export type PatchResult = {
  /** The new document (a fresh copy; `raw` is not changed). */
  raw: JsonObject;
  /** Undo: the previous value of every touched path, newest first. */
  inverse: CheckedOp[];
  /** What the patch left at each touched path (undefined = absent): the per-path undo guard. */
  wrote: CheckedOp[];
};

/**
 * Apply checked operations to a copy of `raw` (null = no file yet). Later operations on the same path
 * win. The result is checked against the list caps; it is not re-read as a whole, so entries the
 * tolerant read ignores (and keys this build does not know) are kept as they were.
 */
export const applyLayoutPatch = (raw: JsonObject | null, ops: readonly CheckedOp[]): PatchResult => {
  const next: JsonObject = raw === null ? { schema: LAYOUT_SCHEMA } : cloneJson(raw);
  next.schema = LAYOUT_SCHEMA;
  const before = new Map<string, CheckedOp>();
  const order: string[] = [];
  for (const op of ops) {
    const key = targetKey(op.target);
    if (!before.has(key)) {
      before.set(key, { target: op.target, value: layoutValueAt(next, op.target) });
      order.push(key);
    }
    putAt(next, op.target, op.value);
  }
  checkCaps(next);
  const inverse = [...order].reverse().flatMap((key) => {
    const one = before.get(key);
    return one === undefined ? [] : [one];
  });
  const wrote = order.flatMap((key) => {
    const one = before.get(key);
    return one === undefined ? [] : [{ target: one.target, value: layoutValueAt(next, one.target) }];
  });
  return { raw: next, inverse, wrote };
};

/** The inverse of a patch over `raw` (AD-C3 `inverseOf`): applying it to the result gives `raw`'s values back at every touched path. */
export const inverseOf = (raw: JsonObject | null, ops: readonly CheckedOp[]): CheckedOp[] => applyLayoutPatch(raw, ops).inverse;

const listLength = (raw: JsonObject, path: readonly string[]): number => {
  const parent = objectAt(raw, path.slice(0, -1));
  const list = parent?.[path[path.length - 1] ?? ''];
  return Array.isArray(list) ? list.length : 0;
};

/** The caps a write may not pass (D.2, §G): each list's own, the boards record, link cards. */
const checkCaps = (raw: JsonObject): void => {
  const boards = objectAt(raw, ['boards']);
  if (boards !== undefined && Object.keys(boards).length > BOARDS_MAX) throw new LayoutPatchError('too-many', BOARDS_CAP_MESSAGE);
  if (listLength(raw, ['notes']) > BOARDS_MAX) throw new LayoutPatchError('too-many', BOARDS_CAP_MESSAGE);
  if (listLength(raw, ['groups']) > BOARD_GROUPS_MAX) throw new LayoutPatchError('too-many', `A canvas holds up to ${BOARD_GROUPS_MAX} board groups.`);
  if (listLength(raw, ['walls', 'added']) > WALLS_MAX) throw new LayoutPatchError('too-many', `A canvas holds up to ${WALLS_MAX} walls.`);
  const notes = raw.notes;
  const links = Array.isArray(notes) ? notes.filter((note) => isRec(note) && (note as JsonObject).kind === 'link').length : 0;
  if (links > LINK_CARDS_MAX) throw new LayoutPatchError('too-many', `A canvas holds up to ${LINK_CARDS_MAX} link cards.`);
};

/** Whether every guarded path still holds what the edit wrote (the per-path undo guard, AD-C3). */
export const guardsHold = (raw: JsonObject | null, wrote: readonly CheckedOp[]): boolean =>
  wrote.every((guard) => jsonEqual(layoutValueAt(raw, guard.target), guard.value));
