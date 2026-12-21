// Sizes on the canvas (Phase 4 WP-C4, documentation/features/free-canvas.md Sizes, technical AD-C7): what the Add size picker
// offers, the plain sentence for every refusal the user can reach, the requests the size and layout edits are sent as, the width
// of a responsive board (drag, keys, readout) and the page strip of a print board. Pure: the DOM side is
// `src/ui/wall/{feature-sizes,size-dialogs}.ts`. The rules themselves (bounds, snap, paper boxes, names, sentences) are
// `src/shared/sizes.ts`; the service checks every request again, so a sentence here is only the user's first answer.

import type { EditRequest, SizeAction } from '../../shared/api.ts';
import { ARTBOARD_LABEL_HEIGHT, VIEWPORTS_MAX } from '../../shared/limits.ts';
import type { LayoutBoard } from '../../shared/layout-json.ts';
import { NO_DESIGN_JSON_MESSAGE } from '../../shared/screen-ops.ts';
import {
  clampResponsiveWidth,
  isResponsiveWidth,
  isViewportHeight,
  isViewportWidth,
  morePagesText,
  NO_RESPONSIVE_MESSAGE,
  PAPER_MESSAGE,
  paperBox,
  paperOf,
  parseSizeLabel,
  printPageCount,
  printPagesShown,
  RESPONSIVE_BOUNDS_MESSAGE,
  sameSize,
  SIZE_ALREADY_MESSAGE,
  SIZE_BOUNDS_MESSAGE,
  SIZE_LABEL_MESSAGE,
  SIZE_LAST_MESSAGE,
  SIZE_NAME_SAME_MESSAGE,
  SIZE_NAME_TAKEN_MESSAGE,
  SIZE_PRESETS,
  SIZE_SAME_MESSAGE,
  PAPER_LABELS,
  snapResponsiveWidth,
  SIZES_CAP_MESSAGE,
  type SizePreset,
} from '../../shared/sizes.ts';
import type { PaperOrientation, Viewport, ViewportKind } from '../../shared/types.ts';
import type { MenuEntry } from '../components/kit.ts';
import { curlyApostrophes, plural } from './format.ts';

export type SizeRequest = Extract<EditRequest, { op: 'size' }>;
/** What an Add size request carries: the new size's label, box and kind. */
export type AddViewport = Extract<SizeAction, { kind: 'add' }>['viewport'];

// ---------------------------------------------------------------- requests

/** The size edit for an action: the screen-list stamp the surface last saw. Null when the list has no stamp (no design.json). */
export const sizeRequest = (detail: { screensStamp: string | null }, screen: string, action: SizeAction): SizeRequest | null =>
  detail.screensStamp === null ? null : { op: 'size', screens: detail.screensStamp, screen, action };

/** The layout patch that makes an artboard (`<screen>@<size>`) the library thumbnail, or takes the choice away (the default is used again). */
export const thumbnailPatch = (artboard: string | null): [{ set: readonly ['thumbnail']; value: string } | { remove: readonly ['thumbnail'] }] =>
  artboard === null ? [{ remove: ['thumbnail'] }] : [{ set: ['thumbnail'], value: artboard }];

// ---------------------------------------------------------------- why a change is off

export const SIZES_VIEWING = 'Back to the current design to change sizes.';
export const THUMBNAIL_UNREADABLE = 'Your arrangement couldn’t be read, so the thumbnail can’t be set. Start a new arrangement first.';
export const CHANGE_FAMILY_MESSAGE = 'A size changes to one of its own kind. Add it as a new size to use another kind.';
export const DRAG_FIRST_MESSAGE = 'Drag this board to a new width first.';

/** Why no size can change right now, or null: an old version on show, no design.json. */
export const sizesOffReason = (input: { viewing: boolean; detail: { designJson: string; screensStamp: string | null } }): string | null => {
  if (input.viewing) return SIZES_VIEWING;
  if (input.detail.designJson !== 'ok' || input.detail.screensStamp === null) return curlyApostrophes(NO_DESIGN_JSON_MESSAGE.replace('its screens', 'its sizes'));
  return null;
};

/** The thumbnail is saved in layout.json, which is left alone when it cannot be read. */
export const thumbnailOffReason = (layoutState: 'ok' | 'unreadable' | null): string | null => (layoutState === 'unreadable' ? THUMBNAIL_UNREADABLE : null);

/** The design already holds the most sizes it can (8): only a size it already has can be added. */
export const sizesFull = (count: number): boolean => count >= VIEWPORTS_MAX;

export const removeOffReason = (sizes: number): string | null => (sizes <= 1 ? SIZE_LAST_MESSAGE : null);

export const saveWidthOffReason = (input: { responsive: boolean; arranged: number | null; own: number }): string | null => {
  if (!input.responsive) return NO_RESPONSIVE_MESSAGE;
  return input.arranged === null || input.arranged === input.own ? DRAG_FIRST_MESSAGE : null;
};

/** The notice after Remove size: the service's line, then which screens now show another size. */
export const removeNoticeText = (edit: { label: string; detail?: string }): string =>
  edit.detail === undefined || edit.detail === '' ? edit.label : `${edit.label.replace(/\.$/, '')}. ${edit.detail}`;

// ---------------------------------------------------------------- numbers and names

/** A typed whole number: 1 to 5 plain digits. Nothing a script or the browser would stretch ("1e3", "12.5", "-5", full-width digits). */
export const parseWholeNumber = (typed: string): number | null => (/^[0-9]{1,5}$/.test(typed.trim()) ? Number(typed.trim()) : null);

const lower = (text: string): string => text.toLocaleLowerCase('en-US');

/** What is wrong with a typed size name, said next to the field; null when it can go. `except` is the size being renamed. */
export const sizeNameProblem = (typed: string, viewports: readonly Pick<Viewport, 'id' | 'label'>[], except: string | null): string | null => {
  const name = parseSizeLabel(typed);
  if (name === null) return SIZE_LABEL_MESSAGE;
  if (except === null) return null;
  if (viewports.some((one) => one.id === except && one.label === name)) return SIZE_NAME_SAME_MESSAGE;
  return viewports.some((one) => one.id !== except && lower(one.label) === lower(name)) ? SIZE_NAME_TAKEN_MESSAGE : null;
};

/** A name for Save as a size: the label rule only (the service picks the id; two sizes may read alike on Save). */
export const saveWidthProblem = (typed: string, viewports: readonly Pick<Viewport, 'id' | 'label'>[]): string | null => sizeNameProblem(typed, viewports, null);

/** The name as it will be sent (one line, trimmed, checked by the shared rule), or null. */
export const cleanSizeName = (typed: string): string | null => parseSizeLabel(typed);

// ---------------------------------------------------------------- the picker

export type PresetChoice = {
  id: string;
  label: string;
  /** "1280 × 800", "816 × 1056, portrait", "320 to 1,920 wide". */
  detail: string;
  width: number;
  height: number;
  kind: ViewportKind;
  paper?: SizePreset['paper'];
  orientation?: PaperOrientation;
  /** The Add size body for it. */
  viewport: AddViewport;
  /** Why it cannot be picked, or null. */
  off: string | null;
};

export type PresetGroup = { id: 'screens' | 'other' | 'print' | 'responsive'; title: string; choices: PresetChoice[] };

/** The responsive preset: wide like a laptop, and the user drags it from there. */
const RESPONSIVE_PRESET: SizePreset = { id: 'responsive', label: 'Responsive', width: 1280, height: 800, kind: 'responsive' };
const SCREEN_IDS = ['phone', 'tablet', 'laptop', 'desktop'];

const detailOf = (preset: Pick<PresetChoice, 'kind' | 'width' | 'height' | 'orientation'>): string =>
  preset.kind === 'responsive' ? '320 to 1,920 wide' : preset.kind === 'print' ? `${preset.width} × ${preset.height}, ${preset.orientation ?? 'portrait'}` : `${preset.width} × ${preset.height}`;

const choiceOf = (preset: SizePreset, orientation: PaperOrientation): PresetChoice => {
  const print = preset.kind === 'print' && preset.paper !== undefined;
  const box = print && preset.paper !== undefined ? paperBox(preset.paper, orientation) : { width: preset.width, height: preset.height };
  const turned = print && orientation === 'landscape';
  const label = turned ? `${PAPER_LABELS[preset.paper ?? 'a4']} landscape` : preset.label;
  const viewport: AddViewport =
    preset.kind === 'fixed'
      ? { label, width: box.width, height: box.height }
      : preset.kind === 'responsive'
        ? { label, width: box.width, height: box.height, kind: 'responsive' }
        : { label, width: box.width, height: box.height, kind: 'print', ...(preset.paper !== undefined ? { paper: preset.paper, orientation } : {}) };
  const partial = { kind: preset.kind, width: box.width, height: box.height, ...(print ? { orientation } : {}) };
  return {
    id: preset.id,
    label,
    detail: detailOf(partial),
    width: box.width,
    height: box.height,
    kind: preset.kind,
    ...(preset.paper !== undefined ? { paper: preset.paper } : {}),
    ...(print ? { orientation } : {}),
    viewport,
    off: null,
  };
};

export type PresetInput = {
  /** The sizes this screen already shows. */
  shown: readonly Viewport[];
  /** The orientation the print presets are turned to. */
  orientation: PaperOrientation;
  /** The design already holds the most sizes it can; only a size it already has can be added. */
  capped: boolean;
  /** Every size the design has (so a capped design still offers the ones it holds). */
  designSizes?: readonly Viewport[];
};

/** The Add size picker: Screens, Other sizes, Print (Letter and A4 in the chosen orientation) and Responsive. */
export const presetGroups = (input: PresetInput): PresetGroup[] => {
  const all = [...SIZE_PRESETS, RESPONSIVE_PRESET].map((preset) => choiceOf(preset, input.orientation));
  const withOff = all.map((one): PresetChoice => {
    const shape = { width: one.width, height: one.height, kind: one.kind, ...(one.paper !== undefined ? { paper: one.paper } : {}), ...(one.orientation !== undefined ? { orientation: one.orientation } : {}) };
    if (input.shown.some((viewport) => sameSize(viewport, shape))) return { ...one, off: SIZE_ALREADY_MESSAGE };
    const held = (input.designSizes ?? []).some((viewport) => sameSize(viewport, shape));
    return input.capped && !held ? { ...one, off: SIZES_CAP_MESSAGE } : one;
  });
  const pick = (test: (one: PresetChoice) => boolean): PresetChoice[] => withOff.filter(test);
  return [
    { id: 'screens', title: 'Screens', choices: pick((one) => one.kind === 'fixed' && SCREEN_IDS.includes(one.id)) },
    { id: 'other', title: 'Other sizes', choices: pick((one) => one.kind === 'fixed' && !SCREEN_IDS.includes(one.id)) },
    { id: 'print', title: 'Print', choices: pick((one) => one.kind === 'print') },
    { id: 'responsive', title: 'Responsive', choices: pick((one) => one.kind === 'responsive') },
  ];
};

/** The picker for Change size: the same list, with what this size cannot become turned off and the reason said. */
export const changeChoices = (current: Viewport, input: { orientation: PaperOrientation }): PresetGroup[] => {
  const kind = current.kind ?? 'fixed';
  return presetGroups({ shown: [], orientation: input.orientation, capped: false }).map((group) => ({
    ...group,
    choices: group.choices.map((one): PresetChoice => {
      if (kind === 'responsive' ? !isResponsiveWidth(one.width) : one.kind !== kind) return { ...one, off: kind === 'responsive' ? RESPONSIVE_BOUNDS_MESSAGE : CHANGE_FAMILY_MESSAGE };
      return one.width === current.width && one.height === current.height ? { ...one, off: SIZE_SAME_MESSAGE } : one;
    }),
  }));
};

// ---------------------------------------------------------------- custom sizes

export type CustomInput = { label: string; width: string; height: string; kind: ViewportKind };
export type CustomResult = { ok: true; viewport: AddViewport } | { ok: false; field: 'label' | 'width' | 'height'; problem: string };

/** A typed custom size, checked field by field with the service's sentences, in the order the fields are read. */
export const customViewport = (input: CustomInput): CustomResult => {
  const label = cleanSizeName(input.label);
  if (label === null) return { ok: false, field: 'label', problem: SIZE_LABEL_MESSAGE };
  const width = parseWholeNumber(input.width);
  if (width === null || !isViewportWidth(width)) return { ok: false, field: 'width', problem: SIZE_BOUNDS_MESSAGE };
  const height = parseWholeNumber(input.height);
  if (height === null || !isViewportHeight(height)) return { ok: false, field: 'height', problem: SIZE_BOUNDS_MESSAGE };
  if (input.kind === 'responsive') {
    if (!isResponsiveWidth(width)) return { ok: false, field: 'width', problem: RESPONSIVE_BOUNDS_MESSAGE };
    return { ok: true, viewport: { label, width, height, kind: 'responsive' } };
  }
  return { ok: true, viewport: input.kind === 'print' ? { label, width, height, kind: 'print' } : { label, width, height } };
};

export type ChangeResult = { ok: true; width: number; height: number } | { ok: false; field: 'width' | 'height'; problem: string };

/** A typed width and height for Change size: the bounds, then what this size's kind allows (a paper stays a paper box). */
export const customChange = (current: Viewport, widthText: string, heightText: string): ChangeResult => {
  const width = parseWholeNumber(widthText);
  if (width === null || !isViewportWidth(width)) return { ok: false, field: 'width', problem: SIZE_BOUNDS_MESSAGE };
  const height = parseWholeNumber(heightText);
  if (height === null || !isViewportHeight(height)) return { ok: false, field: 'height', problem: SIZE_BOUNDS_MESSAGE };
  if ((current.kind ?? 'fixed') === 'responsive' && !isResponsiveWidth(width)) return { ok: false, field: 'width', problem: RESPONSIVE_BOUNDS_MESSAGE };
  if (current.kind === 'print' && current.paper !== undefined && paperOf(width, height) === null) return { ok: false, field: 'width', problem: PAPER_MESSAGE };
  if (width === current.width && height === current.height) return { ok: false, field: 'width', problem: SIZE_SAME_MESSAGE };
  return { ok: true, width, height };
};

// ---------------------------------------------------------------- the width of a responsive board

/** The arrow keys move a responsive board's width this far (Shift: ten times as far). */
export const KEY_STEP_PX = 12;
export const KEY_STEP_SHIFT_PX = 120;

const finite = (value: number): boolean => Number.isFinite(value);

/**
 * The width a drag ends on: `start` plus `delta` screen px at `scale`, clamped to 320 to 1,920, whole pixels, pulled onto the
 * nearest design width within 12 px. A delta or scale that is not a real number moves nothing.
 */
export const widthFromDrag = (start: number, delta: number, scale: number, designWidths: readonly number[]): { width: number; snapped: number | null } => {
  const moved = finite(delta) && finite(scale) && scale > 0 ? delta / scale : 0;
  return snapResponsiveWidth(start + moved, designWidths);
};

/** The width after a key on the handle, or null for a key it does not use. Clamped, never snapped, so a step never sticks. */
export const responsiveKey = (current: number, key: string, shift: boolean): number | null => {
  const step = shift ? KEY_STEP_SHIFT_PX : KEY_STEP_PX;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return clampResponsiveWidth(current + step);
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampResponsiveWidth(current - step);
    case 'Home':
      return clampResponsiveWidth(0);
    case 'End':
      return clampResponsiveWidth(Number.MAX_SAFE_INTEGER);
    default:
      return null;
  }
};

const grouped = (value: number): string => value.toLocaleString('en-US');

/** The live readout while a width is dragged: "1,104 wide", or "1,280 wide, same as Laptop" when it snapped. */
export const widthReadout = (width: number, matches: string | null): string => `${grouped(width)} wide${matches === null ? '' : `, same as ${matches}`}`;

/** The handle's `aria-valuetext`. */
export const widthValueText = (width: number): string => `${grouped(width)} px wide`;

/** The name of the design's size that has this width (a snap target), or null. */
export const sizeNamed = (viewports: readonly Viewport[], width: number | null): string | null => (width === null ? null : (viewports.find((one) => one.width === width && one.kind !== 'responsive')?.label ?? viewports.find((one) => one.width === width)?.label ?? null));

/**
 * The layout patch that saves a board's new width where the user left the board: its stored place, or the one it shows now,
 * and any height the user gave it. Empty when the width is the one it already has.
 */
export const resizePatch = (input: { key: string; wall: string; box: { x: number; y: number; w: number; h: number }; stored: LayoutBoard | undefined; width: number }): { set: readonly ['boards', string]; value: LayoutBoard }[] => {
  const { stored } = input;
  if ((stored?.w ?? Math.round(input.box.w)) === input.width) return [];
  const value: LayoutBoard = stored === undefined ? { wall: input.wall, x: Math.round(input.box.x), y: Math.round(input.box.y), w: input.width } : { wall: stored.wall, x: stored.x, y: stored.y, w: input.width };
  if (stored?.h !== undefined) value.h = stored.h;
  return [{ set: ['boards', input.key], value }];
};

// ---------------------------------------------------------------- print pages

export const morePagesLine = morePagesText;

/** The whole box height (label strip and frame) that shows `pages` print pages of `pageHeight` px each, in whole px. */
export const printBoxHeight = (pages: number, pageHeight: number): number => ARTBOARD_LABEL_HEIGHT + Math.max(1, Math.floor(pages)) * Math.max(1, Math.round(pageHeight));

/**
 * The layout patch that gives a print board the height of all its pages (`height`), or takes the height away so it is one page again
 * (`null`). The board stays where it is and keeps any width the user gave it. Empty when nothing changes.
 */
export const heightPatch = (input: { key: string; wall: string; box: { x: number; y: number }; stored: LayoutBoard | undefined; height: number | null }): { set: readonly ['boards', string]; value: LayoutBoard }[] => {
  const { stored, height } = input;
  if ((stored?.h ?? null) === height) return [];
  const value: LayoutBoard = stored === undefined ? { wall: input.wall, x: Math.round(input.box.x), y: Math.round(input.box.y) } : { wall: stored.wall, x: stored.x, y: stored.y };
  if (stored?.w !== undefined) value.w = stored.w;
  if (height !== null) value.h = height;
  return [{ set: ['boards', input.key], value }];
};

export type PageStrip = { total: number; shown: number; more: number; summary: string; moreLine: string };

/** What a print board's strip draws for a document `docHeight` px tall at `pageHeight` px a page: at most 20 pages, then the rest in words. */
export const pageStrip = (docHeight: number, pageHeight: number): PageStrip => {
  const total = printPageCount(docHeight, pageHeight);
  const { shown, more } = printPagesShown(total);
  return { total, shown, more, summary: plural(total, 'page'), moreLine: morePagesText(more) };
};

// ---------------------------------------------------------------- the menu

export type SizeMenuInput = {
  /** Why every change is off (an old version on show, no design.json), or null. */
  off: string | null;
  /** The size of the board whose menu this is. */
  viewport: Viewport;
  /** How many sizes the design has. */
  sizes: number;
  /** A responsive board's arranged width, or null when it has none. */
  arranged: number | null;
  /** This board is the library thumbnail now. */
  thumbnail: boolean;
  /** Why the thumbnail cannot change (an unreadable arrangement), or null. */
  layoutOff: string | null;
};

/** Ids: `size-add`, `size-change`, `size-save` (responsive only), `size-rename`, `size-remove`, `size-thumbnail`. A row that cannot act stays, with its reason. */
export const sizeMenuEntries = (input: SizeMenuInput): MenuEntry[] => {
  const { off, viewport } = input;
  const gate = (reason: string | null): { disabled?: true; reason?: string } => (reason === null ? {} : { disabled: true, reason });
  const responsive = viewport.kind === 'responsive';
  return [
    { id: 'size-add', label: 'Add size…', ...gate(off) },
    { id: 'size-change', label: 'Change size…', hint: viewport.label, ...gate(off) },
    ...(responsive ? [{ id: 'size-save', label: 'Save as a size…', ...gate(off ?? saveWidthOffReason({ responsive, arranged: input.arranged, own: viewport.width })) }] : []),
    { separator: true },
    { id: 'size-rename', label: 'Rename size…', hint: viewport.label, ...gate(off) },
    { id: 'size-remove', label: 'Remove size', hint: viewport.label, destructive: true, ...gate(off ?? removeOffReason(input.sizes)) },
    { separator: true },
    { id: 'size-thumbnail', label: input.thumbnail ? 'Use the default thumbnail' : 'Set as thumbnail', ...gate(off ?? input.layoutOff) },
  ];
};
