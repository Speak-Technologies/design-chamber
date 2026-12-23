// Writing `board.json` in its one canonical form (documentation/specs/phase-4-whiteboard-technical.md AD-4, AD-5):
// a two-space skeleton with one item per line inside each `items` array, so an agent can grep an id and edit one line.
// Known keys come first in a fixed order, then every unknown key in the order it was read. LF line endings, a trailing
// newline, no BOM. Pure and deterministic: `serializeBoard(parse(serializeBoard(b))) === serializeBoard(b)`.
//
// It trusts its input: it is only given boards that `parseBoard` accepted or `applyOps` built from one, so every value
// is JSON and nested at most `BOARD_JSON_DEPTH_MAX` deep (JSON.stringify's own recursion stays within that).

import type { BoardFile } from './schema.ts';

/** Top-level keys of the file, in order. */
export const BOARD_KEY_ORDER = Object.freeze(['schema', 'pages', 'style', 'settings', 'dots'] as const);

/** Keys of a board page, in order (`items` is written last of the known keys, one item per line). */
export const PAGE_KEY_ORDER = Object.freeze(['id', 'title', 'parent', 'present'] as const);

const BASE_HEAD = ['id', 'type', 'in', 'x', 'y', 'w', 'h', 'rotation'] as const;
const BASE_TAIL = ['hidden', 'layerName', 'lock', 'by', 'link'] as const;

/** Each known type's own keys, in schema order (schema.ts). Unknown types write the base keys, then theirs as read. */
const TYPE_KEYS: Readonly<Record<string, readonly string[]>> = {
  sticky: ['text', 'color', 'size', 'fit'],
  text: ['text', 'size', 'font', 'color', 'align', 'width'],
  shape: ['shape', 'fill', 'color', 'line', 'text', 'align', 'valign', 'textSize'],
  section: ['title', 'color', 'preset', 'arrange'],
  group: [],
  connector: ['from', 'to', 'route', 'heads', 'line', 'label', 'labelAt', 'lane'],
  mindmap: ['layout', 'free', 'branchStyle', 'topicShape', 'root'],
  image: ['src', 'alt', 'crop', 'radius', 'frame', 'flipX', 'flipY'],
  video: ['src', 'alt', 'poster', 'loop', 'trim'],
  table: ['rows', 'cols', 'header', 'heat'],
  stroke: ['brush', 'color', 'width', 'points'],
  sticker: ['name'],
  emoji: ['char'],
  dot: ['color', 'initials'],
  linkcard: ['design', 'url'],
  illustration: ['layers'],
  widget: ['widget', 'title', 'section', 'countColor', 'tasks', 'seconds'],
  embed: ['src', 'snapshot'],
  'data-part': ['ref'],
};

/** The fixed key order of an item of `type`: base keys, the type's keys, then hidden, layerName, lock, by and link. */
export const itemKeyOrder = (type: string): readonly string[] => [...BASE_HEAD, ...(Object.hasOwn(TYPE_KEYS, type) ? (TYPE_KEYS[type] ?? []) : []), ...BASE_TAIL];

type Entry = [string, unknown];

/** The value's own entries: the known keys present in `order` first, then the rest in their own order. */
const ordered = (value: Record<string, unknown>, order: readonly string[]): Entry[] => {
  const known = new Set(order);
  const out: Entry[] = [];
  for (const key of order) if (Object.hasOwn(value, key) && value[key] !== undefined) out.push([key, value[key]]);
  for (const key of Object.keys(value)) if (!known.has(key) && value[key] !== undefined) out.push([key, value[key]]);
  return out;
};

/** `JSON.stringify` of an object built from entries without assigning keys (a `__proto__` key stays an own key). */
const stringifyEntries = (entries: readonly Entry[]): string => JSON.stringify(Object.fromEntries(entries));

/** One item on one line, known keys first. */
export const serializeItem = (item: Record<string, unknown>): string => {
  const type = typeof item.type === 'string' ? item.type : '';
  return stringifyEntries(ordered(item, itemKeyOrder(type)));
};

const field = (key: string, value: unknown): string => `${JSON.stringify(key)}: ${JSON.stringify(value)}`;

const serializePage = (page: Record<string, unknown>, indent: string): string => {
  const inner = `${indent}  `;
  const lines: string[] = [];
  const items = Array.isArray(page.items) ? (page.items as Record<string, unknown>[]) : [];
  for (const [key, value] of ordered(page, [...PAGE_KEY_ORDER, 'items'])) {
    if (key === 'items') {
      if (items.length === 0) lines.push(`${inner}"items": []`);
      else lines.push(`${inner}"items": [\n${items.map((item) => `${inner}  ${serializeItem(item)}`).join(',\n')}\n${inner}]`);
    } else lines.push(`${inner}${field(key, value)}`);
  }
  return `${indent}{\n${lines.join(',\n')}\n${indent}}`;
};

/** The canonical text of a board, as the service writes it. */
export const serializeBoard = (board: BoardFile): string => {
  const root = board as unknown as Record<string, unknown>;
  const lines: string[] = [];
  for (const [key, value] of ordered(root, BOARD_KEY_ORDER)) {
    if (key === 'pages' && Array.isArray(value)) {
      const pages = value as Record<string, unknown>[];
      lines.push(pages.length === 0 ? '  "pages": []' : `  "pages": [\n${pages.map((page) => serializePage(page, '    ')).join(',\n')}\n  ]`);
    } else lines.push(`  ${field(key, value)}`);
  }
  return `{\n${lines.join(',\n')}\n}\n`;
};
