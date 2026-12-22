// The context formatting row (requirement spec "Selection model": colour, text size, alignment; the task adds the
// font family). Which controls a selection gets, the value they show, and the operations a change makes. Pure.
//
// Rules: a locked item is never changed; a control shows only when every changeable item takes it, so the row never
// offers something that would be ignored; a colour palette is the block palette (stickies, shapes, sections) or the
// ink palette (text, connector lines), never a mix.

import { BOARD_CONNECTOR_HEADS, BOARD_FONTS, type BoardConnectorHead, type BoardFont, type BoardItem, type BoardOp, type BoardProps } from '../../../shared/board/schema.ts';
import { DEFAULT_COLOURS, DEFAULT_SIZE } from '../../../shared/board/scene/look.ts';
import { BOARD_TITLE_MAX } from '../../../shared/limits.ts';
import type { FormatChange } from './port.ts';

export type SizeOption = { value: string; label: string };

/** The named sizes of text and shapes; a sticky has the first three. */
export const TEXT_SIZES: readonly SizeOption[] = Object.freeze([
  { value: 's', label: 'Small' },
  { value: 'm', label: 'Medium' },
  { value: 'l', label: 'Large' },
  { value: 'xl', label: 'Extra large' },
  { value: 'xxl', label: 'Huge' },
]);
export const STICKY_SIZES: readonly SizeOption[] = TEXT_SIZES.slice(0, 3);

/** A short mark for the size buttons. */
export const SIZE_MARKS: Readonly<Record<string, string>> = Object.freeze({ s: 'S', m: 'M', l: 'L', xl: 'XL', xxl: 'XXL' });

export const FONT_LABELS: Readonly<Record<BoardFont, string>> = Object.freeze({ sans: 'Sans', serif: 'Serif', mono: 'Mono', hand: 'Hand-drawn' });
export const FONT_CHOICES: readonly BoardFont[] = BOARD_FONTS;

export type Align = 'left' | 'center' | 'right';
export const ALIGN_LABELS: Readonly<Record<Align, string>> = Object.freeze({ left: 'Align left', center: 'Align centre', right: 'Align right' });

export type FormatControls = {
  /** Which palette the colour control offers, or null for no colour control. */
  color: 'block' | 'ink' | null;
  /** The size choices every changeable item takes, or null. */
  size: readonly SizeOption[] | null;
  font: boolean;
  align: boolean;
};

export type FormatValues = { color: string | null; size: string | null; font: BoardFont | null; align: Align | null };

const BLOCK_TYPES = new Set(['sticky', 'shape', 'section']);
const INK_TYPES = new Set(['text', 'connector']);

/** Items the row may change: known, unlocked. */
export const changeable = (items: readonly BoardItem[]): BoardItem[] => items.filter((item) => item.lock !== true);

const sizeOptionsOf = (item: BoardItem): readonly SizeOption[] | null => {
  if (item.type === 'sticky') return STICKY_SIZES;
  if (item.type === 'text' || item.type === 'shape') return TEXT_SIZES;
  return null;
};

export const formatControls = (selected: readonly BoardItem[]): FormatControls => {
  const items = changeable(selected);
  const none: FormatControls = { color: null, size: null, font: false, align: false };
  if (items.length === 0) return none;
  const allBlock = items.every((item) => BLOCK_TYPES.has(item.type));
  const allInk = items.every((item) => INK_TYPES.has(item.type));
  let size: readonly SizeOption[] | null = null;
  const lists = items.map(sizeOptionsOf);
  if (lists.every((list): list is readonly SizeOption[] => list !== null)) {
    const [first, ...rest] = lists;
    size = (first ?? []).filter((option) => rest.every((list) => list.some((other) => other.value === option.value)));
    if (size.length === 0) size = null;
  }
  return {
    color: allBlock ? 'block' : allInk ? 'ink' : null,
    size,
    font: items.every((item) => item.type === 'text'),
    align: items.every((item) => item.type === 'text' || item.type === 'shape'),
  };
};

export const hasFormatControls = (controls: FormatControls): boolean => controls.color !== null || controls.size !== null || controls.font || controls.align;

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The colour an item is drawn in: its own, else the default for its type. */
const colorOf = (item: BoardItem): string | null => {
  const color = item.type === 'connector' ? record(item.line).color : item.color;
  if (typeof color === 'string') return color;
  if (item.type === 'sticky' || item.type === 'shape' || item.type === 'section') return DEFAULT_COLOURS[item.type];
  return item.type === 'text' || item.type === 'connector' ? DEFAULT_COLOURS.ink : null;
};

/** The size an item is drawn at: its own, else the default for its type; a size in board units as itself. */
const sizeOf = (item: BoardItem): string | null => {
  const value = item.type === 'shape' ? item.textSize : item.size;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return item.type === 'sticky' || item.type === 'text' || item.type === 'shape' ? DEFAULT_SIZE[item.type] : null;
};

/** The one value every changeable item shares, or null when they differ or have none set. */
const shared = <T>(items: readonly BoardItem[], read: (item: BoardItem) => T | null): T | null => {
  let found: T | null = null;
  for (const item of items) {
    const value = read(item);
    if (value === null) return null;
    if (found !== null && found !== value) return null;
    found = value;
  }
  return found;
};

const FONTS = new Set<string>(BOARD_FONTS);
const ALIGNS = new Set(['left', 'center', 'right']);

export const formatValues = (selected: readonly BoardItem[]): FormatValues => {
  const items = changeable(selected);
  return {
    color: shared(items, colorOf),
    size: shared(items, sizeOf),
    font: shared(items, (item) => (typeof item.font === 'string' && FONTS.has(item.font) ? (item.font as BoardFont) : null)),
    align: shared(items, (item) => (typeof item.align === 'string' && ALIGNS.has(item.align) ? (item.align as Align) : null)),
  };
};

/** The properties a change sets on one item, or null when the item does not take it. */
const propsFor = (item: BoardItem, change: FormatChange): BoardProps | null => {
  switch (change.control) {
    case 'color':
      if (item.type === 'connector') {
        // The line is an object: keep its other keys (weight, style, unknown ones).
        const line: BoardProps = {};
        for (const [key, value] of Object.entries(record(item.line))) line[key] = value as BoardProps[string];
        line.color = change.value;
        return { line };
      }
      return BLOCK_TYPES.has(item.type) || item.type === 'text' ? { color: change.value } : null;
    case 'size':
      if (item.type === 'sticky' && !STICKY_SIZES.some((option) => option.value === change.value)) return null;
      if (item.type === 'text') return { size: change.value };
      if (item.type === 'sticky') return { size: change.value };
      if (item.type === 'shape') return { textSize: change.value };
      return null;
    case 'font':
      return item.type === 'text' ? { font: change.value } : null;
    case 'align':
      return item.type === 'text' || item.type === 'shape' ? { align: change.value } : null;
  }
};

/** The operations for one change over the selection: one `set` per item that takes it and does not already have it. */
export const formatOps = (selected: readonly BoardItem[], change: FormatChange): BoardOp[] => {
  const ops: BoardOp[] = [];
  for (const item of changeable(selected)) {
    const props = propsFor(item, change);
    if (props === null) continue;
    const same = Object.entries(props).every(([key, value]) => (key === 'line' ? record(item.line).color === change.value : item[key] === value));
    if (same) continue;
    ops.push({ op: 'set', id: item.id, props });
  }
  return ops;
};

/** The undo step's name: "Change colour". */
export const formatLabel = (change: FormatChange): string => {
  switch (change.control) {
    case 'color':
      return 'Change colour';
    case 'size':
      return 'Change size';
    case 'font':
      return 'Change font';
    case 'align':
      return 'Change alignment';
  }
};

export type SelectionAction = { id: 'duplicate' | 'delete'; label: string; aria: string };

/**
 * Duplicate and Delete for the selection bar on a touch screen, where there is no Delete key or Ctrl+D. Each names
 * what it acts on ("Delete 2 sticky notes"); a locked item is left out, and with only locked items there are none.
 */
export const selectionActions = (items: readonly BoardItem[], touch: boolean): SelectionAction[] => {
  const free = changeable(items);
  if (!touch || free.length === 0) return [];
  const types = new Set(free.map((item) => item.type));
  const what = free.length === 1 ? `the ${typeName(free[0]?.type ?? '').toLowerCase()}` : `${free.length} ${types.size === 1 ? typeName(free[0]?.type ?? '', true) : 'items'}`;
  return [
    { id: 'duplicate', label: 'Duplicate', aria: `Duplicate ${what}` },
    { id: 'delete', label: 'Delete', aria: `Delete ${what}` },
  ];
};

/** "3 stickies selected", "1 text selected": what the row is about, read aloud by the row's label. */
export const selectionLabel = (items: readonly BoardItem[]): string => {
  if (items.length === 0) return 'Nothing selected';
  if (items.length === 1) return `${typeName(items[0]?.type ?? '')} selected`;
  const types = new Set(items.map((item) => item.type));
  if (types.size === 1) return `${items.length} ${typeName(items[0]?.type ?? '', true)} selected`;
  return `${items.length} items selected`;
};

const TYPE_NAMES: Readonly<Record<string, [string, string]>> = Object.freeze({
  sticky: ['Sticky note', 'sticky notes'],
  text: ['Text', 'texts'],
  shape: ['Shape', 'shapes'],
  section: ['Section', 'sections'],
  connector: ['Connector', 'connectors'],
  group: ['Group', 'groups'],
  mindmap: ['Mind map', 'mind maps'],
  image: ['Picture', 'pictures'],
  video: ['Video', 'videos'],
  table: ['Table', 'tables'],
  emoji: ['Emoji', 'emoji'],
  sticker: ['Sticker', 'stickers'],
  stroke: ['Drawing', 'drawings'],
  illustration: ['Illustration', 'illustrations'],
  widget: ['Widget', 'widgets'],
  'data-part': ['Data part', 'data parts'],
});

export const typeName = (type: string, many = false): string => {
  const names = Object.hasOwn(TYPE_NAMES, type) ? TYPE_NAMES[type] : undefined;
  if (!names) return many ? 'items' : 'Item';
  return many ? names[1] : names[0];
};

/** The picture or video the row offers Alt text and Replace file for: one selected, unlocked. */
export const mediaTarget = (selected: readonly BoardItem[]): BoardItem | null => {
  if (selected.length !== 1) return null;
  const item = selected[0];
  return item !== undefined && item.lock !== true && (item.type === 'image' || item.type === 'video') ? item : null;
};

export type Arrows = 'none' | 'end' | 'start' | 'both';
export const ARROW_LABELS: Readonly<Record<Arrows, string>> = Object.freeze({ none: 'No arrows', end: 'End arrow', start: 'Start arrow', both: 'Both ends' });
export const WEIGHTS = [1, 2, 4] as const;
export type Weight = (typeof WEIGHTS)[number];
export const WEIGHT_LABELS: Readonly<Record<Weight, string>> = Object.freeze({ 1: 'Thin', 2: 'Medium', 4: 'Thick' });

/** The connectors a line control changes: the selection, when it is nothing but connectors. */
export const lineTargets = (selected: readonly BoardItem[]): BoardItem[] => {
  const items = changeable(selected);
  return items.every((item) => item.type === 'connector') ? items : [];
};

const headOf = (item: BoardItem, end: 'start' | 'end'): string => {
  const value = record(item.heads)[end];
  return typeof value === 'string' ? value : end === 'end' ? 'arrow' : 'none';
};

const arrowsOf = (item: BoardItem): Arrows => {
  const start = headOf(item, 'start') !== 'none';
  const end = headOf(item, 'end') !== 'none';
  return start ? (end ? 'both' : 'start') : end ? 'end' : 'none';
};

export type LineValues = { arrows: Arrows | null; dashed: boolean | null; weight: Weight | null };

/** What the selected connectors share, as they are drawn: null where they differ. */
export const lineValues = (selected: readonly BoardItem[]): LineValues => {
  const items = lineTargets(selected);
  return {
    arrows: shared(items, arrowsOf),
    dashed: shared(items, (item) => record(item.line).style === 'dashed'),
    weight: shared(items, (item) => {
      const weight = record(item.line).weight;
      return weight === 1 || weight === 4 ? weight : 2;
    }),
  };
};

/** The heads for a choice of ends. A single connector keeps the kind of head it already has (a filled one stays filled). */
export const arrowPatch = (arrows: Arrows, selected: readonly BoardItem[]): { headStart: BoardConnectorHead; headEnd: BoardConnectorHead } => {
  const items = lineTargets(selected);
  const only = items.length === 1 ? items[0] : undefined;
  const has = only === undefined ? undefined : [headOf(only, 'end'), headOf(only, 'start')].find((head) => head !== 'none');
  const kind = (BOARD_CONNECTOR_HEADS as readonly string[]).includes(has ?? '') ? (has as BoardConnectorHead) : 'arrow';
  return { headStart: arrows === 'start' || arrows === 'both' ? kind : 'none', headEnd: arrows === 'end' || arrows === 'both' ? kind : 'none' };
};

/** Alt text as stored: one line, trimmed, at most `BOARD_TITLE_MAX` characters; empty removes it. */
export const altOps = (item: BoardItem, typed: string): BoardOp[] => {
  const next = typed.replace(/\s+/g, ' ').trim().slice(0, BOARD_TITLE_MAX);
  const now = typeof item.alt === 'string' ? item.alt : '';
  if (next === now) return [];
  return [{ op: 'set', id: item.id, props: { alt: next === '' ? null : next } }];
};

