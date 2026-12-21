// Layout guides (Phase 4 WP-C6 UI, the layout-guides item of WP-C5b; documentation/specs/phase-4-library-and-canvas.md "Layout guides").
// Columns, a gutter and a margin for one artboard, kept in layout.json `guides` by the artboard's id (`<screen>@<viewport>`) so the
// agent can read them. They are view only: nothing in the design changes. Pure: the defaults, what typed numbers become (hostile ones
// refused or clamped with a plain sentence), the bands the overlay draws, the layout patch, why the controls are off and the menu entries.

import type { LayoutEditRequest, LayoutPatchOp } from '../../shared/api.ts';
import { artboardIdOf } from '../../shared/bridge-protocol.ts';
import { GUIDE_COLUMNS_MAX, GUIDE_SPACING_MAX, type LayoutGuide } from '../../shared/layout-json.ts';
import type { MenuEntry } from '../components/kit.ts';

export const GUIDES_COPY = {
  title: 'Layout guides',
  show: 'Show layout guides',
  hide: 'Hide layout guides',
  settings: 'Layout guides…',
  columns: 'Columns',
  gutter: 'Gutter',
  margin: 'Margin',
  apply: 'Apply',
  cancel: 'Cancel',
  reset: 'Reset',
  hint: 'Guides show on this size only and change nothing in the design. The agent can read them.',
  viewing: 'You’re viewing an old version. Go back to the current design to change guides.',
  rail: 'Layout guides are set on the full-screen page. They show here.',
  phone: 'Layout guides are set on a computer. They show here.',
  unreadable: 'Your arrangement couldn’t be read, so guides can’t be changed. Start a new arrangement first.',
  saved: 'Layout guides changed',
  removed: 'Layout guides hidden',
  for: (label: string): string => `Layout guides for ${label}`,
} as const;

export const GUIDE_FIELDS = ['columns', 'gutter', 'margin'] as const;
export type GuideField = (typeof GUIDE_FIELDS)[number];

/** The smallest a column may be drawn, px: past it the bands are a smear and the numbers are surely a mistake. */
export const COLUMN_MIN_PX = 4;

export const guideKey = (screen: string, viewport: string): string => artboardIdOf(screen, viewport);

/** Columns, gutter and margin to start from, by the board's width: a phone gets four columns, a laptop twelve. */
export const defaultGuide = (width: number): LayoutGuide => {
  if (width < 600) return { columns: 4, gutter: 16, margin: 16 };
  if (width < 1000) return { columns: 8, gutter: 16, margin: 24 };
  return { columns: 12, gutter: 24, margin: 32 };
};

const RANGE: Record<GuideField, { min: number; max: number }> = {
  columns: { min: 1, max: GUIDE_COLUMNS_MAX },
  gutter: { min: 0, max: GUIDE_SPACING_MAX },
  margin: { min: 0, max: GUIDE_SPACING_MAX },
};

export const rangeOf = (field: GuideField): { min: number; max: number } => RANGE[field];

export const fieldLabel = (field: GuideField): string => GUIDES_COPY[field];

export type TypedGuide = Record<GuideField, string>;
export type FieldResult = { ok: true; value: number; note: string | null } | { ok: false; note: string };

const rangeSentence = (field: GuideField): string => `${GUIDES_COPY[field]} ${field === 'columns' ? 'go' : 'goes'} from ${RANGE[field].min.toLocaleString('en-US')} to ${RANGE[field].max.toLocaleString('en-US')}.`;

/**
 * What a typed number becomes. Empty, a letter or NaN is refused (the old value stays and the sentence says what to type); a decimal
 * is rounded; a negative or a huge number is clamped to the range with a sentence saying so.
 */
export const readField = (field: GuideField, typed: string): FieldResult => {
  const range = RANGE[field];
  const text = typed.trim();
  if (text === '' || !/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(text)) return { ok: false, note: `${rangeSentence(field)} Type a number.` };
  const number = Number(text);
  if (!Number.isFinite(number)) return { ok: false, note: `${rangeSentence(field)} Type a number.` };
  const rounded = Math.round(number);
  if (rounded < range.min) return { ok: true, value: range.min, note: `${rangeSentence(field)} Using ${range.min}.` };
  if (rounded > range.max) return { ok: true, value: range.max, note: `${rangeSentence(field)} Using ${range.max.toLocaleString('en-US')}.` };
  return { ok: true, value: rounded, note: null };
};

export type GuideResult = { ok: true; guide: LayoutGuide; notes: Partial<Record<GuideField, string>> } | { ok: false; field: GuideField | null; sentence: string; notes: Partial<Record<GuideField, string>> };

/** The width one column gets, px; zero or less when the margins and gutters leave none. */
export const columnWidth = (width: number, guide: LayoutGuide): number => (width - guide.margin * 2 - guide.gutter * (guide.columns - 1)) / guide.columns;

/** Whether the guide fits a board `width` px wide with columns that can still be seen. */
export const fits = (width: number, guide: LayoutGuide): boolean => columnWidth(width, guide) >= COLUMN_MIN_PX;

/** The three typed fields, read together against the board's width. Nothing is saved from a refused one. */
export const readGuide = (typed: TypedGuide, width: number): GuideResult => {
  const notes: Partial<Record<GuideField, string>> = {};
  const values: Partial<Record<GuideField, number>> = {};
  let refused: { field: GuideField; sentence: string } | null = null;
  for (const field of GUIDE_FIELDS) {
    const result = readField(field, typed[field]);
    if (result.note !== null) notes[field] = result.note;
    if (result.ok) values[field] = result.value;
    else refused ??= { field, sentence: result.note };
  }
  if (refused !== null) return { ok: false, field: refused.field, sentence: refused.sentence, notes };
  const guide: LayoutGuide = { columns: values.columns ?? 1, gutter: values.gutter ?? 0, margin: values.margin ?? 0 };
  if (!fits(width, guide)) return { ok: false, field: null, sentence: `Those columns don’t fit in ${Math.round(width).toLocaleString('en-US')} px. Use fewer columns or less space between them.`, notes };
  return { ok: true, guide, notes };
};

export const typedOf = (guide: LayoutGuide): TypedGuide => ({ columns: String(guide.columns), gutter: String(guide.gutter), margin: String(guide.margin) });

/** One step of a stepper, kept in range. */
export const stepField = (field: GuideField, typed: string, delta: 1 | -1): string => {
  const read = readField(field, typed);
  const from = read.ok ? read.value : RANGE[field].min;
  return String(Math.min(RANGE[field].max, Math.max(RANGE[field].min, from + delta)));
};

export type Bands = { margins: { x: number; w: number }[]; columns: { x: number; w: number }[] };

/** The overlay's bands in the board's own px: a margin at each side, and the columns between them. Empty when the guide doesn't fit. */
export const bandsOf = (width: number, guide: LayoutGuide): Bands => {
  const each = columnWidth(width, guide);
  if (!(each >= 1)) return { margins: [], columns: [] };
  const columns: Bands['columns'] = [];
  for (let at = 0; at < guide.columns; at += 1) columns.push({ x: guide.margin + at * (each + guide.gutter), w: each });
  return { margins: guide.margin > 0 ? [{ x: 0, w: guide.margin }, { x: width - guide.margin, w: guide.margin }] : [], columns };
};

/** The layout patch for one board: set its guide, or take it away (null). */
export const guidePatch = (key: string, guide: LayoutGuide | null): LayoutPatchOp[] => (guide === null ? [{ remove: ['guides', key] }] : [{ set: ['guides', key], value: { columns: guide.columns, gutter: guide.gutter, margin: guide.margin } }]);

export const guideRequest = (base: string | null, key: string, guide: LayoutGuide | null): LayoutEditRequest => ({ op: 'layout', base, patch: guidePatch(key, guide), reason: 'guides' });

export const sameGuide = (a: LayoutGuide | null | undefined, b: LayoutGuide | null | undefined): boolean => {
  if (a === undefined || a === null || b === undefined || b === null) return (a ?? null) === (b ?? null);
  return a.columns === b.columns && a.gutter === b.gutter && a.margin === b.margin;
};

/** Why the guide controls are off here, or null: an old version, the rail or a phone (they show the guides and change none), an unreadable layout.json. */
export const guidesOff = (input: { viewing: boolean; editable: boolean; phone: boolean; unreadable: boolean }): string | null => {
  if (input.viewing) return GUIDES_COPY.viewing;
  if (input.unreadable) return GUIDES_COPY.unreadable;
  if (!input.editable) return input.phone ? GUIDES_COPY.phone : GUIDES_COPY.rail;
  return null;
};

export const GUIDES_ENTRY = { show: 'guides-show', settings: 'guides-settings', hide: 'guides-hide' } as const;

/** The board ⋯ menu's guide entries: Show when there are none; Layout guides… and Hide when there are. Off entries keep their reason. */
export const guideEntries = (current: LayoutGuide | null, off: string | null): MenuEntry[] => {
  const base = off === null ? {} : { disabled: true, reason: off };
  if (current === null) return [{ separator: true }, { id: GUIDES_ENTRY.show, label: GUIDES_COPY.show, ...base }];
  return [
    { separator: true },
    { id: GUIDES_ENTRY.settings, label: GUIDES_COPY.settings, ...base },
    { id: GUIDES_ENTRY.hide, label: GUIDES_COPY.hide, ...base },
  ];
};
