// Reading `board.json` (documentation/specs/phase-4-whiteboard-technical.md AD-4, §12 item 7): the one parser and
// validator for the board file, a clipboard fragment and a patch's operation list. Pure: no Node, no DOM.
//
// Agent-written and hostile input is the normal case here, so:
// - sizes are checked before anything is parsed, counts before anything is walked;
// - every walk is iterative with a depth cap (no recursion over agent data), and nothing later recurses deeper than
//   `JSON_DEPTH_MAX` because the first walk refuses anything deeper;
// - ids are looked up in `Map`s and read with `Object.hasOwn`, so `__proto__` and `constructor` are ordinary ids, and
//   nothing assigns an agent key onto a plain object;
// - the parsed value is returned as JSON.parse built it, so every unknown key and unknown item type survives a round
//   trip through `serializeBoard`.
//
// Fatal problems (the board can't be shown): not JSON, too big, wrong schema, a wrong shape for a known key, a bad or
// duplicate id, a cycle, a number that is not finite or out of range, any cap passed. Tolerated problems (warnings,
// the board still shows): an unknown item type or closed-list value, a reference to a missing id, an unsafe link, a
// colour that is not a palette name or `#rrggbb`, hidden control characters in text.

import { stripDisplayControls } from '../display-text.ts';
import {
  BOARD_CLIPBOARD_ITEMS_MAX,
  BOARD_COORD_MAX,
  BOARD_LANE_MAX,
  BOARD_FILE_BYTES_MAX,
  BOARD_GROUP_DEPTH_MAX,
  BOARD_ID_PATTERN,
  BOARD_ILLUSTRATION_LAYER_BYTES_MAX,
  BOARD_ILLUSTRATION_LAYERS_MAX,
  BOARD_ILLUSTRATION_PATHS_MAX,
  BOARD_ITEM_SIDE_MAX,
  BOARD_ITEM_SIDE_MIN,
  BOARD_ITEMS_MAX,
  BOARD_MAP_DEPTH_MAX,
  BOARD_MAP_TOPICS_MAX,
  BOARD_PAGE_DEPTH_MAX,
  BOARD_PAGES_MAX,
  BOARD_PATCH_OPS_MAX,
  BOARD_RUNS_MAX,
  BOARD_SECTION_DEPTH_MAX,
  BOARD_STROKE_POINTS_MAX,
  BOARD_TABLE_CELL_CHARS_MAX,
  BOARD_TABLE_CELLS_MAX,
  BOARD_TABLE_COLS_MAX,
  BOARD_TABLE_ROWS_MAX,
  BOARD_TEXT_MAX,
  BOARD_TEXT_SIZE_MAX,
  BOARD_TEXT_SIZE_MIN,
  BOARD_TITLE_MAX,
  BOARD_VIDEO_SECONDS_MAX,
} from '../limits.ts';
import { BOARD_LINK_MAX, hasTextControls, localLinkTarget, RICH_INDENT_MAX, safeLink } from './rich-text.ts';
import { BLOCK_COLOURS } from './scene/look.ts';
import { partTargetOf } from '../data/part-ref.ts';
import { TIMER_SECONDS_MAX, WIDGET_TASK_TEXT_MAX, WIDGET_TASKS_MAX } from './widgets.ts';
import {
  BOARD_ARRANGE_RULES,
  BOARD_CONNECTOR_HEADS,
  BOARD_CONNECTOR_ROUTES,
  BOARD_FONTS,
  BOARD_GRIDS,
  BOARD_ITEM_TYPES,
  BOARD_MAP_LAYOUTS,
  BOARD_RICH_BLOCK_TYPES,
  BOARD_SCHEMA_PATTERN,
  BOARD_SECTION_PRESETS,
  BOARD_SIDES,
  BOARD_TEXT_SIZES,
  BOARD_WIDGETS,
  type BoardFile,
  type BoardItem,
  type BoardOp,
  type Topic,
} from './schema.ts';

// ---- local caps (not in limits.ts: they guard the parser itself) ----

/** Nesting of any JSON value in the file. The deepest legal board (a 32-deep mind map of rich text) is about 80. */
export const BOARD_JSON_DEPTH_MAX = 160;
/** Problems collected before the list stops; the first fatal one is always kept. */
export const BOARD_PROBLEMS_MAX = 50;
/** A media `src`, a design slug, a sticker name, a shape name and other short names. */
const NAME_MAX = 1_024;
const SHORT_MAX = 64;
/** A pen width, a picture's corner radius. */
const STROKE_WIDTH_MAX = 400;

// ---- small readers ----

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value[key]` only when it is the value's own key (never something inherited from `Object.prototype`). */
export const own = (value: Record<string, unknown>, key: string): unknown => (Object.hasOwn(value, key) ? value[key] : undefined);

/** UTF-8 length of `text` without encoding it. */
export const utf8Length = (text: string): number => {
  let bytes = 0;
  for (let n = 0; n < text.length; n += 1) {
    const code = text.charCodeAt(n);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && n + 1 < text.length && (text.charCodeAt(n + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      n += 1;
    } else bytes += 3;
  }
  return bytes;
};

const fmt = (n: number): string => n.toLocaleString('en-US');

/** An id or other agent string made safe to quote in a sentence. */
const quote = (value: unknown): string => {
  const text = typeof value === 'string' ? stripDisplayControls(value).replace(/\s+/g, ' ').trim() : String(value);
  return text.length > 40 ? `${text.slice(0, 40)}...` : text;
};

// ---- problems ----

export type BoardProblemCode =
  | 'board-too-big'
  | 'board-not-json'
  | 'board-schema'
  | 'board-newer'
  | 'board-shape'
  | 'board-id'
  | 'board-duplicate-id'
  | 'board-cycle'
  | 'board-number'
  | 'board-cap'
  | 'board-depth'
  | 'board-unknown-type'
  | 'board-unknown-value'
  | 'board-missing-ref'
  | 'board-link'
  | 'board-color'
  | 'board-controls';

export type BoardProblem = {
  code: BoardProblemCode;
  fatal: boolean;
  /** One plain sentence, safe to show (agent text quoted and cleaned). */
  message: string;
  /** The item, topic or page it is about. */
  id?: string;
  /** 1-based line of that id in the file, when the file shows it. */
  line?: number;
};

export type BoardCounts = { pages: number; items: number; topics: number };

export type ParseBoardResult =
  | {
      ok: true;
      board: BoardFile;
      /** Warnings only. */
      problems: BoardProblem[];
      /** Item types this build does not know, each once, in file order. */
      unknownTypes: string[];
      /** The `n` of `design-chamber/board@n`. */
      schemaVersion: number;
      /** A newer schema: show it, never write it. */
      readOnly: boolean;
      counts: BoardCounts;
    }
  | { ok: false; fatal: BoardProblem; problems: BoardProblem[] };

class Problems {
  readonly list: BoardProblem[] = [];
  fatal: BoardProblem | null = null;
  private readonly lineOf: LineOf;
  constructor(lineOf: LineOf) {
    this.lineOf = lineOf;
  }

  private push(problem: BoardProblem): void {
    if (problem.fatal && this.fatal === null) this.fatal = problem;
    if (this.list.length < BOARD_PROBLEMS_MAX) this.list.push(problem);
    else if (problem.fatal && this.fatal === problem) this.list[this.list.length - 1] = problem;
  }

  /** `nth` picks which appearance of the id gives the line (a duplicate points at its second one). */
  add(code: BoardProblemCode, fatal: boolean, message: string, id?: string, nth = 0): void {
    const problem: BoardProblem = { code, fatal, message };
    if (id !== undefined) {
      problem.id = id;
      const line = this.lineOf(id, nth);
      if (line !== undefined) problem.line = line;
    }
    this.push(problem);
  }

  get full(): boolean {
    return this.list.length >= BOARD_PROBLEMS_MAX && this.fatal !== null;
  }
}

type LineOf = (id: string, nth?: number) => number | undefined;

/** A lazy index of the lines each `"id":"..."` appears on (its first two), built in one pass the first time one is asked for. */
const lineIndex = (text: string): LineOf => {
  let lines: Map<string, number[]> | null = null;
  return (id, nth = 0) => {
    if (text === '') return undefined;
    if (lines === null) {
      lines = new Map();
      const pattern = /"id"\s*:\s*"([A-Za-z0-9_-]{1,64})"/g;
      let line = 1;
      let at = 0;
      for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
        for (let n = at; n < match.index; n += 1) if (text.charCodeAt(n) === 10) line += 1;
        at = match.index;
        const found = match[1] ?? '';
        const seen = lines.get(found);
        if (seen === undefined) lines.set(found, [line]);
        else if (seen.length < 2) seen.push(line);
      }
    }
    const seen = lines.get(id);
    return seen?.[Math.min(nth, seen.length - 1)];
  };
};

// ---- the generic walk: depth and finite numbers over every value ----

/** Refuses a value nested deeper than the cap or holding a non-finite number (JSON's `1e999` reads as Infinity). */
const walkJson = (root: unknown, problems: Problems): boolean => {
  const stack: { value: unknown; depth: number; owner: string | undefined }[] = [{ value: root, depth: 1, owner: undefined }];
  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry === undefined) break;
    const { value, depth } = entry;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        problems.add('board-number', true, entry.owner === undefined ? 'board.json has a number too large to use.' : `"${quote(entry.owner)}" has a number too large to use.`, entry.owner);
        return false;
      }
      continue;
    }
    if (typeof value !== 'object' || value === null) continue;
    if (depth > BOARD_JSON_DEPTH_MAX) {
      problems.add('board-depth', true, `board.json is nested more than ${BOARD_JSON_DEPTH_MAX} levels deep.`, entry.owner);
      return false;
    }
    if (Array.isArray(value)) {
      for (let n = value.length - 1; n >= 0; n -= 1) stack.push({ value: value[n], depth: depth + 1, owner: entry.owner });
    } else {
      const record = value as Record<string, unknown>;
      const id = own(record, 'id');
      const owner = typeof id === 'string' && BOARD_ID_PATTERN.test(id) ? id : entry.owner;
      const keys = Object.keys(record);
      for (let n = keys.length - 1; n >= 0; n -= 1) stack.push({ value: record[keys[n] as string], depth: depth + 1, owner });
    }
  }
  return true;
};

// ---- the validator ----

const ITEM_TYPES: ReadonlySet<string> = new Set(BOARD_ITEM_TYPES);
export const CONTAINER_TYPES: ReadonlySet<string> = new Set(['section', 'group']);
const COLOR_PATTERN = /^(?:[a-z][a-z0-9-]{0,31}|#[0-9a-fA-F]{6}|token:--[A-Za-z0-9_-]{1,64})$/;
const TYPE_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** A table cell's colours, as a sentence lists them: "yellow, orange, ... or white". */
const CELL_FILL_WORDS = `${BLOCK_COLOURS.slice(0, -1).join(', ')} or ${BLOCK_COLOURS[BLOCK_COLOURS.length - 1] ?? ''}`;

/** True for a colour the board can draw: a palette name, `#rrggbb` or `token:--name`. */
export const isBoardColor = (value: unknown): value is string => typeof value === 'string' && COLOR_PATTERN.test(value);

type Where = { id: string; label: string };
type ItemPlace = { page: number; type: string; record: Record<string, unknown> };

class Validator {
  readonly ids = new Map<string, 'page' | 'item' | 'topic'>();
  readonly items = new Map<string, ItemPlace>();
  readonly pages = new Map<string, Record<string, unknown>>();
  readonly unknownTypes: string[] = [];
  private readonly unknownSeen = new Set<string>();
  /** Every reference checked once all ids are known: `[from id, to id, what]`. */
  private readonly refs: { from: string; to: string; what: 'in' | 'end' | 'present' | 'parent' | 'link' | 'mention-page' | 'mention-item'; page: number }[] = [];
  topicCount = 0;
  /** Items across every page, counted before any is walked. */
  itemTotal = 0;
  stopped = false;

  readonly problems: Problems;
  constructor(problems: Problems) {
    this.problems = problems;
  }

  private fatal(code: BoardProblemCode, message: string, id?: string, nth = 0): void {
    this.problems.add(code, true, message, id, nth);
    if (code === 'board-cap' || code === 'board-depth' || this.problems.full) this.stopped = true;
  }

  private warn(code: BoardProblemCode, message: string, id?: string): void {
    this.problems.add(code, false, message, id);
  }

  // -- ids --

  claim(id: unknown, kind: 'page' | 'item' | 'topic', where: string): id is string {
    if (typeof id !== 'string' || !BOARD_ID_PATTERN.test(id)) {
      this.fatal('board-id', id === undefined ? `${where} has no id.` : `${where} has the id "${quote(id)}"; ids use only letters, digits, "-" and "_", up to 64 characters.`);
      return false;
    }
    if (this.ids.has(id)) {
      this.fatal('board-duplicate-id', `The id "${id}" is used twice; every page, item and topic needs its own id.`, id, 1);
      return false;
    }
    this.ids.set(id, kind);
    return true;
  }

  // -- values --

  number(record: Record<string, unknown>, key: string, at: Where, min: number, max: number, integer = false): void {
    if (!Object.hasOwn(record, key)) return;
    const value = record[key];
    if (typeof value !== 'number') return this.fatal('board-shape', `${at.label}: "${key}" must be a number.`, at.id);
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
      this.fatal('board-number', `${at.label}: "${key}" is ${quote(value)}; it must be ${integer ? 'a whole number ' : ''}from ${fmt(min)} to ${fmt(max)}.`, at.id);
  }

  bool(record: Record<string, unknown>, key: string, at: Where): void {
    if (Object.hasOwn(record, key) && typeof record[key] !== 'boolean') this.fatal('board-shape', `${at.label}: "${key}" must be true or false.`, at.id);
  }

  string(record: Record<string, unknown>, key: string, at: Where, max: number, required = false): string | undefined {
    if (!Object.hasOwn(record, key)) {
      if (required) this.fatal('board-shape', `${at.label} needs "${key}".`, at.id);
      return undefined;
    }
    const value = record[key];
    if (typeof value !== 'string') {
      this.fatal('board-shape', `${at.label}: "${key}" must be text.`, at.id);
      return undefined;
    }
    if (value.length > max) {
      this.fatal('board-cap', `${at.label}: "${key}" is ${fmt(value.length)} characters; the most is ${fmt(max)}.`, at.id);
      return undefined;
    }
    return value;
  }

  /** A closed list: a wrong type is fatal, an unknown name is kept and drawn with the default. */
  oneOf(record: Record<string, unknown>, key: string, at: Where, list: readonly string[]): void {
    const value = this.string(record, key, at, SHORT_MAX);
    if (value !== undefined && !list.includes(value)) this.warn('board-unknown-value', `${at.label}: "${key}" is "${quote(value)}", which this version doesn't know, so it is drawn as ${list[0] ?? 'the default'}.`, at.id);
  }

  color(record: Record<string, unknown>, key: string, at: Where): void {
    const value = this.string(record, key, at, SHORT_MAX + 16);
    if (value !== undefined && !COLOR_PATTERN.test(value)) this.warn('board-color', `${at.label}: "${key}" is "${quote(value)}"; use a palette name or #rrggbb. It is drawn in the default colour.`, at.id);
  }

  link(record: Record<string, unknown>, key: string, at: Where, page: number): void {
    const value = this.string(record, key, at, BOARD_LINK_MAX);
    if (value === undefined) return;
    if (safeLink(value) === null) return this.warn('board-link', `${at.label}: the link "${quote(value)}" isn't a web address or a board link, so it shows as text.`, at.id);
    const local = localLinkTarget(value);
    if (local !== null) this.refs.push({ from: at.id, to: local.id, what: 'link', page });
  }

  ref(from: string, to: unknown, what: 'in' | 'end' | 'present' | 'parent' | 'mention-page' | 'mention-item', at: Where, page: number): void {
    if (typeof to !== 'string' || !BOARD_ID_PATTERN.test(to)) return this.fatal('board-id', `${at.label}: "${what === 'end' ? 'item' : what.replace('mention-', '')}" must be an id.`, at.id);
    this.refs.push({ from, to, what, page });
  }

  /** Plain text or rich blocks. Answers the characters it holds. */
  text(value: unknown, at: Where, key: string, page: number, max = BOARD_TEXT_MAX): void {
    if (typeof value === 'string') {
      if (value.length > max) return this.fatal('board-cap', `${at.label}: "${key}" is ${fmt(value.length)} characters; the most is ${fmt(max)}.`, at.id);
      if (hasTextControls(value)) this.warn('board-controls', `${at.label}: "${key}" has hidden control characters; they are not shown.`, at.id);
      return;
    }
    if (!isObject(value)) return this.fatal('board-shape', `${at.label}: "${key}" must be text or { "blocks": [...] }.`, at.id);
    const blocks = own(value, 'blocks');
    if (!Array.isArray(blocks)) return this.fatal('board-shape', `${at.label}: "${key}" needs "blocks", a list.`, at.id);
    let chars = Math.max(0, blocks.length - 1);
    let runs = 0;
    let controls = false;
    if (blocks.length > max + 1) return this.fatal('board-cap', `${at.label}: "${key}" has ${fmt(blocks.length)} blocks; the most is ${fmt(max)} characters.`, at.id);
    for (const block of blocks) {
      if (!isObject(block)) return this.fatal('board-shape', `${at.label}: every block in "${key}" must be an object.`, at.id);
      this.oneOf(block, 'type', at, BOARD_RICH_BLOCK_TYPES);
      if (!Object.hasOwn(block, 'type')) return this.fatal('board-shape', `${at.label}: every block in "${key}" needs "type".`, at.id);
      this.bool(block, 'checked', at);
      this.number(block, 'indent', at, 0, RICH_INDENT_MAX, true);
      const blockRuns = own(block, 'runs');
      if (!Array.isArray(blockRuns)) return this.fatal('board-shape', `${at.label}: every block in "${key}" needs "runs", a list.`, at.id);
      runs += blockRuns.length;
      if (runs > BOARD_RUNS_MAX) return this.fatal('board-cap', `${at.label}: "${key}" has more than ${fmt(BOARD_RUNS_MAX)} runs.`, at.id);
      for (const run of blockRuns) {
        if (!isObject(run)) return this.fatal('board-shape', `${at.label}: every run in "${key}" must be an object.`, at.id);
        const t = own(run, 't');
        if (typeof t !== 'string') return this.fatal('board-shape', `${at.label}: every run in "${key}" needs "t", its text.`, at.id);
        chars += t.length;
        if (chars > max) return this.fatal('board-cap', `${at.label}: "${key}" has more than ${fmt(max)} characters.`, at.id);
        if (!controls && hasTextControls(t)) controls = true;
        for (const mark of ['b', 'i', 'u', 's', 'code']) this.bool(run, mark, at);
        if (Object.hasOwn(run, 'link')) this.link(run, 'link', at, page);
        if (Object.hasOwn(run, 'mention')) {
          const mention = run.mention;
          if (!isObject(mention)) return this.fatal('board-shape', `${at.label}: a mention must be an object.`, at.id);
          if (Object.hasOwn(mention, 'page')) this.ref(at.id, mention.page, 'mention-page', at, page);
          if (Object.hasOwn(mention, 'item')) this.ref(at.id, mention.item, 'mention-item', at, page);
        }
      }
    }
    if (controls) this.warn('board-controls', `${at.label}: "${key}" has hidden control characters; they are not shown.`, at.id);
  }

  line(value: unknown, at: Where): void {
    if (!isObject(value)) return this.fatal('board-shape', `${at.label}: "line" must be an object.`, at.id);
    this.color(value, 'color', at);
    if (Object.hasOwn(value, 'weight') && ![1, 2, 4].includes(value.weight as number)) {
      if (typeof value.weight !== 'number') return this.fatal('board-shape', `${at.label}: "line.weight" must be a number.`, at.id);
      this.warn('board-unknown-value', `${at.label}: "line.weight" is ${quote(value.weight)}; use 1, 2 or 4. It is drawn at 2.`, at.id);
    }
    this.oneOf(value, 'style', at, ['solid', 'dashed', 'dotted']);
  }

  // -- the parts of a board --

  geometry(item: Record<string, unknown>, at: Where, page: number): void {
    for (const key of ['x', 'y']) this.number(item, key, at, -BOARD_COORD_MAX, BOARD_COORD_MAX);
    for (const key of ['w', 'h']) this.number(item, key, at, BOARD_ITEM_SIDE_MIN, BOARD_ITEM_SIDE_MAX);
    this.number(item, 'rotation', at, -360, 360);
    if (Object.hasOwn(item, 'in')) this.ref(at.id, item.in, 'in', at, page);
    this.layer(item, at);
    this.bool(item, 'lock', at);
    this.oneOf(item, 'by', at, ['agent', 'user']);
    if (Object.hasOwn(item, 'link')) this.link(item, 'link', at, page);
  }

  /** `hidden` and `layerName`: open keys in a board from before them, so a wrong value is kept and said, never fatal. */
  layer(item: Record<string, unknown>, at: Where): void {
    const hidden = own(item, 'hidden');
    if (hidden !== undefined && typeof hidden !== 'boolean') this.warn('board-unknown-value', `${at.label}: "hidden" must be true or false, so the item is shown.`, at.id);
    const name = own(item, 'layerName');
    if (name === undefined) return;
    if (typeof name !== 'string' || name.length > BOARD_TITLE_MAX) this.warn('board-unknown-value', `${at.label}: "layerName" must be text of at most ${fmt(BOARD_TITLE_MAX)} characters, so it is not used.`, at.id);
    else if (hasTextControls(name)) this.warn('board-controls', `${at.label}: "layerName" has hidden control characters; they are not shown.`, at.id);
  }

  end(value: unknown, key: 'from' | 'to', at: Where, page: number): void {
    if (!isObject(value)) return this.fatal('board-shape', `${at.label} needs "${key}": { "item": "<id>" } or { "x": 0, "y": 0 }.`, at.id);
    if (Object.hasOwn(value, 'item')) {
      this.ref(at.id, value.item, 'end', at, page);
      this.oneOf(value, 'side', at, BOARD_SIDES);
      this.number(value, 'at', at, 0, 1);
      return;
    }
    if (typeof own(value, 'x') !== 'number' || typeof own(value, 'y') !== 'number')
      return this.fatal('board-shape', `${at.label}: "${key}" needs "item", or both "x" and "y".`, at.id);
    for (const axis of ['x', 'y']) this.number(value, axis, at, -BOARD_COORD_MAX, BOARD_COORD_MAX);
  }

  topics(map: Record<string, unknown>, at: Where, page: number): void {
    const root = own(map, 'root');
    if (!isObject(root)) return this.fatal('board-shape', `${at.label} needs "root", the map's first topic.`, at.id);
    let inMap = 0;
    const stack: { topic: unknown; depth: number }[] = [{ topic: root, depth: 1 }];
    while (stack.length > 0 && !this.stopped) {
      const entry = stack.pop();
      if (entry === undefined) break;
      if (entry.depth > BOARD_MAP_DEPTH_MAX) return this.fatal('board-cap', `${at.label}: the mind map is more than ${BOARD_MAP_DEPTH_MAX} topics deep.`, at.id);
      if (!isObject(entry.topic)) return this.fatal('board-shape', `${at.label}: every topic must be an object.`, at.id);
      const topic = entry.topic;
      inMap += 1;
      this.topicCount += 1;
      if (inMap > BOARD_MAP_TOPICS_MAX) return this.fatal('board-cap', `${at.label}: the mind map has more than ${fmt(BOARD_MAP_TOPICS_MAX)} topics.`, at.id);
      if (this.topicCount + this.itemTotal > BOARD_ITEMS_MAX) return this.fatal('board-cap', `board.json has more than ${fmt(BOARD_ITEMS_MAX)} items and topics; a board holds up to ${fmt(BOARD_ITEMS_MAX)}.`);
      const id = own(topic, 'id');
      if (!this.claim(id, 'topic', `A topic in ${at.label}`)) continue;
      const where = { id, label: `Topic "${id}"` };
      if (!Object.hasOwn(topic, 'text')) this.fatal('board-shape', `${where.label} needs "text".`, id);
      else this.text(topic.text, where, 'text', page);
      this.color(topic, 'color', where);
      this.bool(topic, 'collapsed', where);
      this.string(topic, 'shape', where, SHORT_MAX);
      for (const key of ['x', 'y']) this.number(topic, key, where, -BOARD_COORD_MAX, BOARD_COORD_MAX);
      if (!Object.hasOwn(topic, 'children')) continue;
      const children = topic.children;
      if (!Array.isArray(children)) {
        this.fatal('board-shape', `${where.label}: "children" must be a list.`, id);
        continue;
      }
      if (children.length > BOARD_MAP_TOPICS_MAX) return this.fatal('board-cap', `${at.label}: the mind map has more than ${fmt(BOARD_MAP_TOPICS_MAX)} topics.`, at.id);
      for (let n = children.length - 1; n >= 0; n -= 1) stack.push({ topic: children[n], depth: entry.depth + 1 });
    }
  }

  table(item: Record<string, unknown>, at: Where, page: number): void {
    const rows = own(item, 'rows');
    if (!Array.isArray(rows)) return this.fatal('board-shape', `${at.label} needs "rows", a list of rows.`, at.id);
    if (rows.length > BOARD_TABLE_ROWS_MAX) return this.fatal('board-cap', `${at.label} has ${fmt(rows.length)} rows; a table holds up to ${fmt(BOARD_TABLE_ROWS_MAX)}.`, at.id);
    let cells = 0;
    for (const [r, row] of rows.entries()) {
      if (!Array.isArray(row)) return this.fatal('board-shape', `${at.label}: every row must be a list of cells.`, at.id);
      if (row.length > BOARD_TABLE_COLS_MAX) return this.fatal('board-cap', `${at.label} has a row of ${fmt(row.length)} cells; a table holds up to ${fmt(BOARD_TABLE_COLS_MAX)} columns.`, at.id);
      cells += row.length;
      if (cells > BOARD_TABLE_CELLS_MAX) return this.fatal('board-cap', `${at.label} has more than ${fmt(BOARD_TABLE_CELLS_MAX)} cells.`, at.id);
      for (const [c, cell] of row.entries()) {
        if (cell === null || typeof cell === 'number') continue;
        if (typeof cell === 'string') {
          if (cell.length > BOARD_TABLE_CELL_CHARS_MAX) return this.fatal('board-cap', `${at.label} has a cell of ${fmt(cell.length)} characters; the most is ${fmt(BOARD_TABLE_CELL_CHARS_MAX)}.`, at.id);
          continue;
        }
        if (!isObject(cell) || !Object.hasOwn(cell, 'text')) return this.fatal('board-shape', `${at.label}: a cell must be text, a number, null or { "text": ... }.`, at.id);
        this.text(cell.text, at, 'rows', page, BOARD_TABLE_CELL_CHARS_MAX);
        // A cell's colour (table/fill.ts): a block colour name; anything else is kept and drawn without one.
        if (Object.hasOwn(cell, 'fill')) this.cellFill(cell.fill, at, r, c);
      }
    }
    if (Object.hasOwn(item, 'cols')) {
      const cols = item.cols;
      if (!Array.isArray(cols)) return this.fatal('board-shape', `${at.label}: "cols" must be a list.`, at.id);
      if (cols.length > BOARD_TABLE_COLS_MAX) return this.fatal('board-cap', `${at.label} has ${fmt(cols.length)} columns; a table holds up to ${fmt(BOARD_TABLE_COLS_MAX)}.`, at.id);
      for (const col of cols) {
        if (!isObject(col)) return this.fatal('board-shape', `${at.label}: every entry of "cols" must be an object.`, at.id);
        this.number(col, 'w', at, BOARD_ITEM_SIDE_MIN, BOARD_ITEM_SIDE_MAX);
        this.oneOf(col, 'align', at, ['left', 'center', 'right']);
      }
    }
    if (Object.hasOwn(item, 'header')) {
      const header = item.header;
      if (!isObject(header)) return this.fatal('board-shape', `${at.label}: "header" must be an object.`, at.id);
      this.bool(header, 'row', at);
      this.bool(header, 'col', at);
    }
    if (Object.hasOwn(item, 'heat')) {
      const heat = item.heat;
      if (!isObject(heat)) return this.fatal('board-shape', `${at.label}: "heat" must be an object.`, at.id);
      this.oneOf(heat, 'axis', at, ['row', 'col']);
      this.number(heat, 'index', at, 0, BOARD_TABLE_ROWS_MAX, true);
      this.string(heat, 'scale', at, SHORT_MAX);
    }
  }

  cellFill(value: unknown, at: Where, r: number, c: number): void {
    const cell = `the cell in row ${fmt(r + 1)}, column ${fmt(c + 1)}`;
    if (typeof value !== 'string') return this.fatal('board-shape', `${at.label}: ${cell} has a "fill" that isn't text; use a block colour such as "yellow".`, at.id);
    if (value.length > SHORT_MAX) return this.fatal('board-cap', `${at.label}: ${cell} has a "fill" of ${fmt(value.length)} characters; use a block colour such as "yellow".`, at.id);
    if (!(BLOCK_COLOURS as readonly string[]).includes(value))
      this.warn('board-color', `${at.label}: ${cell} has the fill "${quote(value)}"; use ${CELL_FILL_WORDS}. It is drawn without a colour.`, at.id);
  }

  illustration(item: Record<string, unknown>, at: Where): void {
    const layers = own(item, 'layers');
    if (!Array.isArray(layers)) return this.fatal('board-shape', `${at.label} needs "layers", a list.`, at.id);
    if (layers.length > BOARD_ILLUSTRATION_LAYERS_MAX) return this.fatal('board-cap', `${at.label} has ${fmt(layers.length)} layers; an illustration holds up to ${BOARD_ILLUSTRATION_LAYERS_MAX}.`, at.id);
    let paths = 0;
    for (const layer of layers) {
      if (!isObject(layer)) return this.fatal('board-shape', `${at.label}: every layer must be an object.`, at.id);
      this.string(layer, 'name', at, BOARD_TITLE_MAX, true);
      if (typeof own(layer, 'visible') !== 'boolean') return this.fatal('board-shape', `${at.label}: every layer needs "visible": true or false.`, at.id);
      this.color(layer, 'recolor', at);
      const list = own(layer, 'paths');
      if (!Array.isArray(list)) return this.fatal('board-shape', `${at.label}: every layer needs "paths", a list.`, at.id);
      paths += list.length;
      if (paths > BOARD_ILLUSTRATION_PATHS_MAX) return this.fatal('board-cap', `${at.label} has more than ${fmt(BOARD_ILLUSTRATION_PATHS_MAX)} paths.`, at.id);
      let bytes = 0;
      for (const path of list) {
        if (!isObject(path)) return this.fatal('board-shape', `${at.label}: every path must be an object.`, at.id);
        const d = this.string(path, 'd', at, BOARD_ILLUSTRATION_LAYER_BYTES_MAX, true);
        bytes += d?.length ?? 0;
        if (bytes > BOARD_ILLUSTRATION_LAYER_BYTES_MAX) return this.fatal('board-cap', `${at.label} has a layer over ${fmt(BOARD_ILLUSTRATION_LAYER_BYTES_MAX)} bytes of paths.`, at.id);
        this.color(path, 'fill', at);
        this.color(path, 'stroke', at);
        this.number(path, 'width', at, 0, STROKE_WIDTH_MAX);
      }
    }
  }

  widget(item: Record<string, unknown>, at: Where): void {
    const kind = this.string(item, 'widget', at, SHORT_MAX, true);
    if (kind === undefined) return;
    // A kind this version doesn't have is kept untouched, its keys unread.
    if (!(BOARD_WIDGETS as readonly string[]).includes(kind))
      return this.warn('board-unknown-value', `${at.label}: "widget" is "${quote(kind)}", which this version doesn't have; it is kept and shown as a placeholder.`, at.id);
    const title = this.string(item, 'title', at, BOARD_TITLE_MAX);
    if (title !== undefined && hasTextControls(title)) this.warn('board-controls', `${at.label}: "title" has hidden control characters; they are not shown.`, at.id);
    this.string(item, 'section', at, SHORT_MAX);
    this.color(item, 'countColor', at);
    this.number(item, 'seconds', at, 1, TIMER_SECONDS_MAX);
    if (!Object.hasOwn(item, 'tasks')) return;
    const tasks = item.tasks;
    if (!Array.isArray(tasks)) return this.fatal('board-shape', `${at.label}: "tasks" must be a list of { "text", "done" }.`, at.id);
    if (tasks.length > WIDGET_TASKS_MAX) return this.fatal('board-cap', `${at.label} has ${fmt(tasks.length)} tasks; a checklist holds up to ${WIDGET_TASKS_MAX}.`, at.id);
    for (const task of tasks) {
      if (!isObject(task)) return this.fatal('board-shape', `${at.label}: every task must be an object.`, at.id);
      this.string(task, 'text', at, WIDGET_TASK_TEXT_MAX, true);
      this.bool(task, 'done', at);
    }
  }

  item(item: unknown, page: number, pageLabel: string): void {
    if (!isObject(item)) return this.fatal('board-shape', `Every item on ${pageLabel} must be an object.`);
    const id = own(item, 'id');
    if (!this.claim(id, 'item', `An item on ${pageLabel}`)) return;
    const type = own(item, 'type');
    if (typeof type !== 'string' || !TYPE_PATTERN.test(type)) return this.fatal('board-shape', `Item "${id}" needs "type", such as "sticky".`, id);
    this.items.set(id, { page, type, record: item });
    const at: Where = { id, label: `Item "${id}"` };
    this.geometry(item, at, page);
    if (!ITEM_TYPES.has(type)) {
      if (!this.unknownSeen.has(type)) {
        this.unknownSeen.add(type);
        this.unknownTypes.push(type);
      }
      return this.warn('board-unknown-type', `Item "${id}" is a "${quote(type)}", which this version doesn't know; it is kept and shown as a placeholder.`, id);
    }
    switch (type) {
      case 'sticky':
        if (Object.hasOwn(item, 'text')) this.text(item.text, at, 'text', page);
        this.color(item, 'color', at);
        this.oneOf(item, 'size', at, ['m', 's', 'l']);
        this.oneOf(item, 'fit', at, ['auto', 'fixed']);
        return;
      case 'text':
        if (Object.hasOwn(item, 'text')) this.text(item.text, at, 'text', page);
        if (typeof own(item, 'size') === 'number') this.number(item, 'size', at, BOARD_TEXT_SIZE_MIN, BOARD_TEXT_SIZE_MAX);
        else this.oneOf(item, 'size', at, ['m', ...BOARD_TEXT_SIZES.filter((size) => size !== 'm')]);
        this.oneOf(item, 'font', at, BOARD_FONTS);
        this.color(item, 'color', at);
        this.oneOf(item, 'align', at, ['left', 'center', 'right']);
        this.oneOf(item, 'width', at, ['auto', 'fixed']);
        return;
      case 'shape':
        this.string(item, 'shape', at, SHORT_MAX);
        this.oneOf(item, 'fill', at, ['fill', 'outline', 'hollow']);
        this.color(item, 'color', at);
        if (Object.hasOwn(item, 'line')) this.line(item.line, at);
        if (Object.hasOwn(item, 'text')) this.text(item.text, at, 'text', page);
        this.oneOf(item, 'align', at, ['center', 'left', 'right']);
        this.oneOf(item, 'valign', at, ['middle', 'top', 'bottom']);
        if (typeof own(item, 'textSize') === 'number') this.number(item, 'textSize', at, BOARD_TEXT_SIZE_MIN, BOARD_TEXT_SIZE_MAX);
        else this.oneOf(item, 'textSize', at, ['m', ...BOARD_TEXT_SIZES.filter((size) => size !== 'm')]);
        return;
      case 'section': {
        const title = this.string(item, 'title', at, BOARD_TITLE_MAX);
        if (title !== undefined && hasTextControls(title)) this.warn('board-controls', `${at.label}: "title" has hidden control characters; they are not shown.`, id);
        this.color(item, 'color', at);
        this.oneOf(item, 'preset', at, BOARD_SECTION_PRESETS);
        this.oneOf(item, 'arrange', at, BOARD_ARRANGE_RULES);
        return;
      }
      case 'group':
        return;
      case 'connector': {
        this.end(own(item, 'from'), 'from', at, page);
        this.end(own(item, 'to'), 'to', at, page);
        this.oneOf(item, 'route', at, BOARD_CONNECTOR_ROUTES);
        if (Object.hasOwn(item, 'heads')) {
          const heads = item.heads;
          if (!isObject(heads)) return this.fatal('board-shape', `${at.label}: "heads" must be an object.`, id);
          this.oneOf(heads, 'start', at, BOARD_CONNECTOR_HEADS);
          this.oneOf(heads, 'end', at, BOARD_CONNECTOR_HEADS);
        }
        if (Object.hasOwn(item, 'line')) this.line(item.line, at);
        const label = this.string(item, 'label', at, BOARD_TEXT_MAX);
        if (label !== undefined && hasTextControls(label)) this.warn('board-controls', `${at.label}: "label" has hidden control characters; they are not shown.`, id);
        this.number(item, 'labelAt', at, 0, 1);
        this.number(item, 'lane', at, 0, BOARD_LANE_MAX, true);
        return;
      }
      case 'mindmap':
        this.oneOf(item, 'layout', at, BOARD_MAP_LAYOUTS);
        this.bool(item, 'free', at);
        this.string(item, 'branchStyle', at, SHORT_MAX);
        this.string(item, 'topicShape', at, SHORT_MAX);
        return this.topics(item, at, page);
      case 'image':
        this.string(item, 'src', at, NAME_MAX, true);
        this.string(item, 'alt', at, BOARD_TEXT_MAX);
        if (Object.hasOwn(item, 'crop')) {
          const crop = item.crop;
          if (!isObject(crop)) return this.fatal('board-shape', `${at.label}: "crop" must be { "x", "y", "w", "h" } from 0 to 1.`, id);
          for (const key of ['x', 'y', 'w', 'h']) {
            if (typeof own(crop, key) !== 'number') return this.fatal('board-shape', `${at.label}: "crop" needs "${key}".`, id);
            this.number(crop, key, at, 0, 1);
          }
        }
        this.number(item, 'radius', at, 0, BOARD_ITEM_SIDE_MAX);
        this.string(item, 'frame', at, SHORT_MAX);
        this.bool(item, 'flipX', at);
        this.bool(item, 'flipY', at);
        return;
      case 'video':
        this.string(item, 'src', at, NAME_MAX, true);
        this.string(item, 'alt', at, BOARD_TEXT_MAX);
        this.number(item, 'poster', at, 0, BOARD_VIDEO_SECONDS_MAX);
        this.bool(item, 'loop', at);
        if (Object.hasOwn(item, 'trim')) {
          const trim = item.trim;
          if (!isObject(trim)) return this.fatal('board-shape', `${at.label}: "trim" must be an object.`, id);
          this.number(trim, 'start', at, 0, BOARD_VIDEO_SECONDS_MAX);
          this.number(trim, 'end', at, 0, BOARD_VIDEO_SECONDS_MAX);
        }
        return;
      case 'table':
        return this.table(item, at, page);
      case 'stroke': {
        this.string(item, 'brush', at, SHORT_MAX);
        this.color(item, 'color', at);
        this.number(item, 'width', at, 0, STROKE_WIDTH_MAX);
        const points = own(item, 'points');
        if (!Array.isArray(points)) return this.fatal('board-shape', `${at.label} needs "points", a list of numbers.`, id);
        if (points.length > BOARD_STROKE_POINTS_MAX * 3) return this.fatal('board-cap', `${at.label} has more than ${fmt(BOARD_STROKE_POINTS_MAX)} points.`, id);
        if (points.length % 3 !== 0) return this.fatal('board-shape', `${at.label}: "points" must be x, y, pressure triples.`, id);
        for (const value of points) {
          if (typeof value !== 'number') return this.fatal('board-shape', `${at.label}: "points" must hold numbers only.`, id);
          if (value < -BOARD_COORD_MAX || value > BOARD_COORD_MAX) return this.fatal('board-number', `${at.label}: a point is further than ${fmt(BOARD_COORD_MAX)} from the item.`, id);
        }
        return;
      }
      case 'sticker':
        this.string(item, 'name', at, SHORT_MAX, true);
        return;
      case 'emoji':
        this.string(item, 'char', at, 32, true);
        return;
      case 'dot':
        this.color(item, 'color', at);
        this.string(item, 'initials', at, 8);
        return;
      case 'linkcard':
        this.string(item, 'design', at, NAME_MAX);
        if (Object.hasOwn(item, 'url')) {
          const url = this.string(item, 'url', at, BOARD_LINK_MAX);
          if (url !== undefined && safeLink(url) === null) this.warn('board-link', `${at.label}: "url" isn't a web address, so the card shows it as text.`, id);
        }
        return;
      case 'illustration':
        return this.illustration(item, at);
      case 'widget':
        return this.widget(item, at);
      case 'embed':
        this.string(item, 'src', at, NAME_MAX, true);
        this.string(item, 'snapshot', at, NAME_MAX);
        return;
      case 'data-part': {
        const ref = this.string(item, 'ref', at, NAME_MAX, true);
        if (ref !== undefined && partTargetOf(ref) === null) this.warn('board-link', `${at.label}: "ref" isn't a data page and a part, such as "sales#revenue", so it shows as a part that isn't there.`, id);
        return;
      }
    }
  }

  page(page: unknown, index: number): void {
    const where = `Board page ${index + 1}`;
    if (!isObject(page)) return this.fatal('board-shape', `${where} must be an object.`);
    const id = own(page, 'id');
    if (!this.claim(id, 'page', where)) return;
    this.pages.set(id, page);
    const at: Where = { id, label: `Board page "${id}"` };
    const title = this.string(page, 'title', at, BOARD_TITLE_MAX, true);
    if (title !== undefined && hasTextControls(title)) this.warn('board-controls', `${at.label}: "title" has hidden control characters; they are not shown.`, id);
    if (Object.hasOwn(page, 'parent') && page.parent !== null) this.ref(id, page.parent, 'parent', at, index);
    if (Object.hasOwn(page, 'present')) {
      const present = page.present;
      if (!Array.isArray(present)) this.fatal('board-shape', `${at.label}: "present" must be a list of section ids.`, id);
      else if (present.length > BOARD_ITEMS_MAX) this.fatal('board-cap', `${at.label}: "present" lists more than ${fmt(BOARD_ITEMS_MAX)} steps.`, id);
      else for (const step of present) this.ref(id, step, 'present', at, index);
    }
    const items = own(page, 'items');
    if (!Array.isArray(items)) return this.fatal('board-shape', `${at.label} needs "items", a list.`, id);
    for (const item of items) {
      if (this.stopped) return;
      this.item(item, index, `board page "${id}"`);
    }
  }

  /** Every reference resolved, then `in` chains and page parents checked for cycles and depth. */
  links(): void {
    for (const ref of this.refs) {
      if (this.stopped) return;
      const kind = this.ids.get(ref.to);
      const target = this.items.get(ref.to);
      const label = `"${ref.from}"`;
      switch (ref.what) {
        case 'in':
          if (ref.to === ref.from) {
            this.fatal('board-cycle', `Item ${label} is inside itself.`, ref.from);
            break;
          }
          if (target === undefined) this.warn('board-missing-ref', `Item ${label} is "in" "${ref.to}", which isn't on the board, so it is shown on its own.`, ref.from);
          else if (!CONTAINER_TYPES.has(target.type)) this.warn('board-missing-ref', `Item ${label} is "in" "${ref.to}", which isn't a section or group, so it is shown on its own.`, ref.from);
          else if (target.page !== ref.page) this.warn('board-missing-ref', `Item ${label} is "in" "${ref.to}", which is on another board page, so it is shown on its own.`, ref.from);
          break;
        case 'end':
          if (target === undefined) this.warn('board-missing-ref', `Connector ${label} ends at "${ref.to}", which isn't on the board, so that end is drawn loose.`, ref.from);
          break;
        case 'present':
          if (target === undefined || target.type !== 'section') this.warn('board-missing-ref', `Board page ${label} presents "${ref.to}", which isn't a section on the board, so that step is skipped.`, ref.from);
          break;
        case 'parent':
          if (kind !== 'page') this.warn('board-missing-ref', `Board page ${label} is under "${ref.to}", which isn't a board page, so it is shown at the top.`, ref.from);
          break;
        case 'link':
          if (kind === undefined) this.warn('board-missing-ref', `${label} links to "${ref.to}", which isn't on the board, so the link shows as text.`, ref.from);
          break;
        case 'mention-page':
          if (kind !== 'page') this.warn('board-missing-ref', `${label} mentions the board page "${ref.to}", which isn't there.`, ref.from);
          break;
        case 'mention-item':
          if (target === undefined) this.warn('board-missing-ref', `${label} mentions the item "${ref.to}", which isn't there.`, ref.from);
          break;
      }
    }
    this.chains();
    this.pageChains();
  }

  /** `in` chains: no cycles; sections inside sections and groups inside groups within their caps. */
  private chains(): void {
    const parentOf = (id: string): string | undefined => {
      const place = this.items.get(id);
      if (place === undefined) return undefined;
      const parent = own(place.record, 'in');
      if (typeof parent !== 'string') return undefined;
      const target = this.items.get(parent);
      if (target === undefined || target.page !== place.page || !CONTAINER_TYPES.has(target.type)) return undefined;
      return parent;
    };
    const done = new Set<string>();
    for (const [id, place] of this.items) {
      if (this.stopped) return;
      if (done.has(id) || own(place.record, 'in') === undefined) continue;
      // One walk up from here; it can't be longer than the item count without a cycle.
      const seen = new Set<string>();
      let sections = place.type === 'section' ? 1 : 0;
      let groups = place.type === 'group' ? 1 : 0;
      let at: string | undefined = id;
      let from = id;
      while (at !== undefined) {
        if (seen.has(at)) {
          // `from` is the item whose "in" closed the loop at `at`; they are the same item when it names itself.
          this.fatal('board-cycle', from === at ? `Item "${at}" is inside itself.` : `Items "${at}" and "${from}" are inside each other through "in".`, id);
          break;
        }
        seen.add(at);
        const parent = parentOf(at);
        if (parent === undefined) break;
        from = at;
        const type = this.items.get(parent)?.type;
        if (type === 'section') sections += 1;
        if (type === 'group') groups += 1;
        at = parent;
      }
      if (sections > BOARD_SECTION_DEPTH_MAX) this.fatal('board-cap', `Item "${id}" is ${sections} sections deep; sections nest up to ${BOARD_SECTION_DEPTH_MAX} deep.`, id);
      else if (groups > BOARD_GROUP_DEPTH_MAX) this.fatal('board-cap', `Item "${id}" is ${groups} groups deep; groups nest up to ${BOARD_GROUP_DEPTH_MAX} deep.`, id);
      done.add(id);
    }
  }

  private pageChains(): void {
    for (const [id] of this.pages) {
      if (this.stopped) return;
      const seen = new Set<string>();
      let depth = 0;
      let at: string | undefined = id;
      let from = id;
      while (at !== undefined) {
        if (seen.has(at)) {
          this.fatal('board-cycle', from === at ? `Board page "${at}" is under itself.` : `Board pages "${at}" and "${from}" are under each other.`, id);
          break;
        }
        seen.add(at);
        depth += 1;
        const parent: unknown = own(this.pages.get(at) ?? {}, 'parent');
        from = at;
        at = typeof parent === 'string' && this.pages.has(parent) ? parent : undefined;
      }
      if (depth > BOARD_PAGE_DEPTH_MAX) this.fatal('board-cap', `Board page "${id}" is ${depth} levels deep; pages nest up to ${BOARD_PAGE_DEPTH_MAX} deep.`, id);
    }
  }

  board(root: Record<string, unknown>): void {
    const pages = own(root, 'pages');
    if (!Array.isArray(pages)) return this.fatal('board-shape', 'board.json needs "pages", a list of board pages.');
    if (pages.length === 0) return this.fatal('board-shape', 'board.json needs at least one board page.');
    if (pages.length > BOARD_PAGES_MAX) return this.fatal('board-cap', `board.json has ${fmt(pages.length)} board pages; a board holds up to ${fmt(BOARD_PAGES_MAX)}.`);
    // Count before walking: a board with too many items is refused before any of them is looked at.
    let items = 0;
    for (const page of pages) {
      const list = isObject(page) ? own(page, 'items') : undefined;
      if (Array.isArray(list)) items += list.length;
    }
    if (items > BOARD_ITEMS_MAX) return this.fatal('board-cap', `board.json has ${fmt(items)} items; a board holds up to ${fmt(BOARD_ITEMS_MAX)}.`);
    this.itemTotal = items;
    pages.forEach((page, index) => {
      if (!this.stopped) this.page(page, index);
    });
    if (Object.hasOwn(root, 'style') && root.style !== null && !isObject(root.style)) this.fatal('board-shape', 'board.json: "style" must be an object or null.');
    if (Object.hasOwn(root, 'settings')) {
      const settings = root.settings;
      const at = { id: '', label: 'board.json settings' };
      if (!isObject(settings)) this.fatal('board-shape', 'board.json: "settings" must be an object.');
      else {
        this.bool(settings, 'agentMarks', at);
        this.oneOf(settings, 'grid', at, BOARD_GRIDS);
      }
    }
    if (Object.hasOwn(root, 'dots')) {
      const dots = root.dots;
      const at = { id: '', label: 'board.json dots' };
      if (!isObject(dots)) this.fatal('board-shape', 'board.json: "dots" must be an object.');
      else this.string(dots, 'initials', at, 3, true);
    }
    if (!this.stopped) this.links();
  }
}

// ---- parseBoard ----

/**
 * Where JSON text first breaks the grammar, by one iterative pass (V8's own message gives no position). Only run after
 * `JSON.parse` has refused the text. Answers an offset, or -1 when it finds nothing wrong.
 */
export const jsonErrorAt = (s: string): number => {
  const n = s.length;
  const stack: number[] = [];
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  let i = 0;
  let state: 'value' | 'value-or-end' | 'key' | 'key-or-end' | 'colon' | 'after' = 'value';
  /** Past one string starting at `i`; false when it breaks. */
  const string = (): boolean => {
    i += 1;
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 34) {
        i += 1;
        return true;
      }
      if (c < 32) return false;
      if (c === 92) {
        const e = s[i + 1];
        if (e === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) return false;
          i += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2;
        else return false;
        continue;
      }
      i += 1;
    }
    return false;
  };
  for (;;) {
    while (i < n) {
      const c = s.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i += 1;
      else break;
    }
    if (i >= n) return stack.length === 0 && state === 'after' ? -1 : i;
    const c = s[i];
    if (state === 'value' || state === 'value-or-end') {
      if (state === 'value-or-end' && c === ']') {
        stack.pop();
        i += 1;
        state = 'after';
      } else if (c === '{') {
        stack.push(0);
        i += 1;
        state = 'key-or-end';
      } else if (c === '[') {
        stack.push(1);
        i += 1;
        state = 'value-or-end';
      } else if (c === '"') {
        if (!string()) return i;
        state = 'after';
      } else {
        const literal = ['true', 'false', 'null'].find((word) => s.startsWith(word, i));
        if (literal !== undefined) i += literal.length;
        else {
          number.lastIndex = i;
          const match = number.exec(s);
          if (match === null) return i;
          i += match[0].length;
        }
        state = 'after';
      }
    } else if (state === 'key' || state === 'key-or-end') {
      if (state === 'key-or-end' && c === '}') {
        stack.pop();
        i += 1;
        state = 'after';
      } else {
        if (c !== '"' || !string()) return i;
        state = 'colon';
      }
    } else if (state === 'colon') {
      if (c !== ':') return i;
      i += 1;
      state = 'value';
    } else {
      const top = stack[stack.length - 1];
      if (top === undefined) return i;
      if (c === ',') {
        i += 1;
        state = top === 0 ? 'key' : 'value';
      } else if (c === (top === 0 ? '}' : ']')) {
        stack.pop();
        i += 1;
      } else return i;
    }
  }
};

const notJson = (text: string): string => {
  const at = jsonErrorAt(text);
  if (at < 0) return "board.json isn't valid JSON.";
  let line = 1;
  for (let n = 0; n < at; n += 1) if (text.charCodeAt(n) === 10) line += 1;
  return `board.json isn't valid JSON (line ${line}).`;
};

const noLines: LineOf = () => undefined;

const fail = (problems: Problems): ParseBoardResult => {
  const fatal = problems.fatal ?? { code: 'board-shape', fatal: true, message: "board.json can't be read." };
  return { ok: false, fatal, problems: problems.list.length > 0 ? problems.list : [fatal] };
};

const validate = (value: unknown, problems: Problems): { root: Record<string, unknown>; version: number; validator: Validator } | null => {
  if (!walkJson(value, problems)) return null;
  if (!isObject(value)) {
    problems.add('board-shape', true, 'board.json must hold one object with "schema" and "pages".');
    return null;
  }
  const schema = own(value, 'schema');
  const match = typeof schema === 'string' ? BOARD_SCHEMA_PATTERN.exec(schema) : null;
  if (match === null) {
    const said = schema === undefined ? 'has no "schema"' : `says "schema": "${quote(schema)}"`;
    problems.add('board-schema', true, `board.json ${said}; it must be "design-chamber/board@1".`);
    return null;
  }
  const version = Number(match[1]);
  const validator = new Validator(problems);
  validator.board(value);
  if (version > 1) problems.add('board-newer', false, 'This board was saved by a newer Design Chamber, so it opens read only here.');
  return { root: value, version, validator };
};

/**
 * Reads and validates `board.json` text. The size is checked before parsing, counts before walking; nothing throws.
 * Answers the board exactly as written (unknown keys and item types kept) with its warnings, or the first fatal problem.
 */
export const parseBoard = (text: string): ParseBoardResult => {
  const lineOf = lineIndex(text);
  const problems = new Problems(lineOf);
  if (typeof text !== 'string') {
    problems.add('board-shape', true, "board.json can't be read.");
    return fail(problems);
  }
  if (text.length > BOARD_FILE_BYTES_MAX || utf8Length(text) > BOARD_FILE_BYTES_MAX) {
    problems.add('board-too-big', true, `board.json is larger than ${fmt(BOARD_FILE_BYTES_MAX / (1024 * 1024))} MB; a board file holds up to ${fmt(BOARD_FILE_BYTES_MAX)} bytes.`);
    return fail(problems);
  }
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (error) {
    if (error instanceof RangeError) problems.add('board-depth', true, 'board.json is nested too deeply to read.');
    else problems.add('board-not-json', true, notJson(body));
    return fail(problems);
  }
  const checked = validate(value, problems);
  if (checked === null || problems.fatal !== null) return fail(problems);
  const { root, version, validator } = checked;
  return {
    ok: true,
    board: root as BoardFile,
    problems: problems.list,
    unknownTypes: validator.unknownTypes,
    schemaVersion: version,
    readOnly: version > 1,
    counts: { pages: validator.pages.size, items: validator.items.size, topics: validator.topicCount },
  };
};

// ---- parseFragment: what the board's own clipboard format carries ----

export const BOARD_FRAGMENT_SCHEMA = 'design-chamber/board-fragment@1';

export type BoardFragment = {
  schema: typeof BOARD_FRAGMENT_SCHEMA;
  /** Items in z-order, bottom first; ids are re-minted on paste. */
  items: BoardItem[];
  /** Mind-map topics copied on their own (each with its subtree). */
  topics: Topic[];
  /** Media the items name, with the bytes' sha256, so another board can copy them. */
  assets: { rel: string; sha: string }[];
  /** The board the copy came from (its folder name), when known. */
  source: string | null;
};

const FRAGMENT_PAGE = '__fragment_page__';
const FRAGMENT_MAP = '__fragment_map__';
const FRAGMENT_ROOT = '__fragment_root__';
const SHA_PATTERN = /^[0-9a-f]{64}$/;
const SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * Validates a pasted fragment by the same rules as the file (it is checked as a one-page board). Answers the fragment or
 * the first fatal problem as a sentence. Missing references are expected in a fragment and are not reported.
 */
export const parseFragment = (text: string): { ok: true; fragment: BoardFragment } | { ok: false; message: string } => {
  if (typeof text !== 'string' || text.length > BOARD_FILE_BYTES_MAX || utf8Length(text) > BOARD_FILE_BYTES_MAX) return { ok: false, message: 'That copy is too big to paste.' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, message: "That copy can't be read." };
  }
  const problems = new Problems(noLines);
  if (!walkJson(value, problems)) return { ok: false, message: problems.fatal?.message ?? "That copy can't be read." };
  if (!isObject(value) || own(value, 'schema') !== BOARD_FRAGMENT_SCHEMA) return { ok: false, message: "That copy isn't from a Design Chamber board." };
  const items = own(value, 'items') ?? [];
  const topics = own(value, 'topics') ?? [];
  const assets = own(value, 'assets') ?? [];
  const source = own(value, 'source') ?? null;
  if (!Array.isArray(items) || !Array.isArray(topics) || !Array.isArray(assets)) return { ok: false, message: "That copy can't be read." };
  if (items.length + topics.length > BOARD_CLIPBOARD_ITEMS_MAX) return { ok: false, message: `That copy holds more than ${fmt(BOARD_CLIPBOARD_ITEMS_MAX)} items.` };
  if (assets.length > BOARD_CLIPBOARD_ITEMS_MAX) return { ok: false, message: "That copy can't be read." };
  for (const asset of assets) {
    if (!isObject(asset) || typeof own(asset, 'rel') !== 'string' || (asset.rel as string).length > NAME_MAX || typeof own(asset, 'sha') !== 'string' || !SHA_PATTERN.test(asset.sha as string))
      return { ok: false, message: "That copy can't be read." };
  }
  if (source !== null && (typeof source !== 'string' || !SLUG_PATTERN.test(source))) return { ok: false, message: "That copy can't be read." };
  const wrapped: unknown[] = [...items];
  if (topics.length > 0) wrapped.push({ id: FRAGMENT_MAP, type: 'mindmap', root: { id: FRAGMENT_ROOT, text: '', children: topics } });
  const board = { schema: 'design-chamber/board@1', pages: [{ id: FRAGMENT_PAGE, title: '', items: wrapped }] };
  const validator = new Validator(problems);
  validator.board(board);
  if (problems.fatal !== null) return { ok: false, message: problems.fatal.message };
  return {
    ok: true,
    fragment: {
      schema: BOARD_FRAGMENT_SCHEMA,
      items: items as BoardItem[],
      topics: topics as Topic[],
      assets: assets as { rel: string; sha: string }[],
      source: source as string | null,
    },
  };
};

// ---- parseOps: a patch's operation list ----

/** A key an op may set: a plain name (never `__proto__`), up to 64 characters. */
export const BOARD_PROP_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** Keys in one `set`. */
export const BOARD_PROPS_MAX = 64;

const OP_KEYS: Readonly<Record<string, { required: readonly string[]; optional: readonly string[] }>> = {
  add: { required: ['op', 'page', 'item'], optional: ['index'] },
  set: { required: ['op', 'id', 'props'], optional: [] },
  remove: { required: ['op', 'id'], optional: [] },
  z: { required: ['op', 'id', 'index'], optional: [] },
  'move-to-page': { required: ['op', 'id', 'page'], optional: ['index'] },
  'topic-add': { required: ['op', 'map', 'parent', 'index', 'topic'], optional: [] },
  'topic-set': { required: ['op', 'map', 'id', 'props'], optional: [] },
  'topic-remove': { required: ['op', 'map', 'id'], optional: [] },
  'topic-move': { required: ['op', 'map', 'id', 'parent', 'index'], optional: [] },
  cells: { required: ['op', 'id', 'cells'], optional: [] },
  rows: { required: ['op', 'id', 'at', 'insert', 'remove'], optional: ['data'] },
  cols: { required: ['op', 'id', 'at', 'insert', 'remove'], optional: ['data'] },
  'page-add': { required: ['op', 'page', 'index'], optional: [] },
  'page-set': { required: ['op', 'id', 'props'], optional: [] },
  'page-remove': { required: ['op', 'id'], optional: [] },
  'page-move': { required: ['op', 'id', 'parent', 'index'], optional: [] },
  'board-set': { required: ['op', 'props'], optional: [] },
};

/**
 * Keys a `set` of each kind may not touch: the ones that give an item, topic, page or the board its identity or
 * structure. A page's `parent` changes only through `page-move`, which checks for cycles and depth.
 */
export const PROTECTED_KEYS = Object.freeze({
  item: Object.freeze(['id', 'type']),
  topic: Object.freeze(['id', 'children']),
  page: Object.freeze(['id', 'items', 'parent']),
  board: Object.freeze(['schema', 'pages']),
});

const isId = (value: unknown): value is string => typeof value === 'string' && BOARD_ID_PATTERN.test(value);
const isIndex = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

const propsProblem = (props: unknown, protectedKeys: readonly string[]): string | null => {
  if (!isObject(props)) return 'needs "props", an object';
  const keys = Object.keys(props);
  if (keys.length === 0) return 'sets nothing';
  if (keys.length > BOARD_PROPS_MAX) return `sets more than ${BOARD_PROPS_MAX} keys`;
  for (const key of keys) {
    if (!BOARD_PROP_KEY_PATTERN.test(key)) return `sets the key "${quote(key)}", which isn't allowed`;
    if (protectedKeys.includes(key)) return `can't set "${key}"`;
  }
  return null;
};

const opProblem = (op: Record<string, unknown>): string | null => {
  const name = own(op, 'op');
  if (typeof name !== 'string' || !Object.hasOwn(OP_KEYS, name)) return 'is not an operation Design Chamber knows';
  const shape = OP_KEYS[name];
  if (shape === undefined) return 'is not an operation Design Chamber knows';
  for (const key of shape.required) if (!Object.hasOwn(op, key)) return `needs "${key}"`;
  for (const key of Object.keys(op)) if (!shape.required.includes(key) && !shape.optional.includes(key)) return `has the key "${quote(key)}", which it doesn't take`;
  switch (name) {
    case 'add':
      if (!isId(op.page)) return 'needs a board page id';
      if (!isObject(op.item) || !isId(own(op.item, 'id')) || typeof own(op.item, 'type') !== 'string') return 'needs an item with an id and a type';
      if (Object.hasOwn(op, 'index') && !isIndex(op.index, BOARD_ITEMS_MAX)) return 'has an index out of range';
      return null;
    case 'set':
      if (!isId(op.id)) return 'needs an item id';
      return propsProblem(op.props, PROTECTED_KEYS.item);
    case 'remove':
    case 'page-remove':
      return isId(op.id) ? null : 'needs an id';
    case 'z':
      if (!isId(op.id)) return 'needs an item id';
      return isIndex(op.index, BOARD_ITEMS_MAX) ? null : 'has an index out of range';
    case 'move-to-page':
      if (!isId(op.id) || !isId(op.page)) return 'needs an item id and a board page id';
      if (Object.hasOwn(op, 'index') && !isIndex(op.index, BOARD_ITEMS_MAX)) return 'has an index out of range';
      return null;
    case 'topic-add':
      if (!isId(op.map) || !isId(op.parent)) return 'needs a map id and a parent topic id';
      if (!isIndex(op.index, BOARD_MAP_TOPICS_MAX)) return 'has an index out of range';
      return isObject(op.topic) && isId(own(op.topic, 'id')) ? null : 'needs a topic with an id';
    case 'topic-set':
      if (!isId(op.map) || !isId(op.id)) return 'needs a map id and a topic id';
      return propsProblem(op.props, PROTECTED_KEYS.topic);
    case 'topic-remove':
      return isId(op.map) && isId(op.id) ? null : 'needs a map id and a topic id';
    case 'topic-move':
      if (!isId(op.map) || !isId(op.id) || !isId(op.parent)) return 'needs a map, a topic and a parent id';
      return isIndex(op.index, BOARD_MAP_TOPICS_MAX) ? null : 'has an index out of range';
    case 'cells': {
      if (!isId(op.id)) return 'needs a table id';
      const cells = op.cells;
      if (!Array.isArray(cells) || cells.length === 0 || cells.length > BOARD_TABLE_CELLS_MAX) return 'needs a list of cells';
      for (const cell of cells) {
        if (!isObject(cell) || !isIndex(own(cell, 'r'), BOARD_TABLE_ROWS_MAX - 1) || !isIndex(own(cell, 'c'), BOARD_TABLE_COLS_MAX - 1) || !Object.hasOwn(cell, 'value')) return 'has a cell without a row, a column or a value';
        if (Object.keys(cell).length !== 3) return 'has a cell with extra keys';
      }
      return null;
    }
    case 'rows':
    case 'cols': {
      if (!isId(op.id)) return 'needs a table id';
      const max = name === 'rows' ? BOARD_TABLE_ROWS_MAX : BOARD_TABLE_COLS_MAX;
      if (!isIndex(op.at, max) || !isIndex(op.insert, max) || !isIndex(op.remove, max)) return 'has a count out of range';
      if (op.insert === 0 && op.remove === 0) return 'changes nothing';
      if (Object.hasOwn(op, 'data') && (!Array.isArray(op.data) || op.data.length !== op.insert)) return 'needs one entry of "data" per inserted line';
      return null;
    }
    case 'page-add': {
      const page = op.page;
      if (!isObject(page) || !isId(own(page, 'id')) || typeof own(page, 'title') !== 'string' || (page.title as string).length > BOARD_TITLE_MAX) return 'needs a page with an id and a title';
      const parent = own(page, 'parent');
      if (parent !== null && parent !== undefined && !isId(parent)) return 'has a parent that is not a page id';
      if (Object.keys(page).some((key) => !['id', 'title', 'parent'].includes(key))) return 'has a page with extra keys';
      return isIndex(op.index, BOARD_PAGES_MAX) ? null : 'has an index out of range';
    }
    case 'page-set':
      if (!isId(op.id)) return 'needs a board page id';
      return propsProblem(op.props, PROTECTED_KEYS.page);
    case 'page-move':
      if (!isId(op.id) || (op.parent !== null && !isId(op.parent))) return 'needs a board page id and a parent id or null';
      return isIndex(op.index, BOARD_PAGES_MAX) ? null : 'has an index out of range';
    case 'board-set':
      return propsProblem(op.props, PROTECTED_KEYS.board);
  }
  return 'is not an operation Design Chamber knows';
};

/**
 * True when `undefined` (or a hole in a list) is anywhere in a value. Ops read from JSON never hold one; ops the view
 * builds might, and JSON would drop it on the way to the service, so the file would not get what the view shows (a
 * `set` of only undefined values is a save of nothing, refused every time). Iterative; runs after `walkJson` capped
 * the depth.
 */
const holdsUndefined = (root: unknown): boolean => {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === undefined) return true;
    if (typeof value !== 'object' || value === null) continue;
    if (Array.isArray(value)) for (let n = 0; n < value.length; n += 1) stack.push(value[n]);
    else for (const key of Object.keys(value)) stack.push((value as Record<string, unknown>)[key]);
  }
  return false;
};

/**
 * Validates a patch's operations: a list of at most `BOARD_PATCH_OPS_MAX`, each with exactly its keys, ids by the id
 * pattern, indexes in range, keys it may set. Values are JSON, depth-capped, finite. The result of applying them is
 * validated again by `parseBoard`; this only guarantees the shape `applyOps` reads.
 */
export const parseOps = (value: unknown): { ok: true; ops: BoardOp[] } | { ok: false; message: string; index?: number } => {
  if (!Array.isArray(value)) return { ok: false, message: 'The change list must be a list.' };
  if (value.length > BOARD_PATCH_OPS_MAX) return { ok: false, message: `One save holds up to ${fmt(BOARD_PATCH_OPS_MAX)} changes.` };
  const problems = new Problems(noLines);
  if (!walkJson(value, problems) || holdsUndefined(value)) return { ok: false, message: 'A change holds a value Design Chamber can\'t save.' };
  for (let index = 0; index < value.length; index += 1) {
    const op = value[index];
    if (!isObject(op)) return { ok: false, message: `Change ${index + 1} must be an object.`, index };
    const problem = opProblem(op);
    if (problem !== null) return { ok: false, message: `Change ${index + 1} ${problem}.`, index };
  }
  return { ok: true, ops: value as BoardOp[] };
};
