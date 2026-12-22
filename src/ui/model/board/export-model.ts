// The whiteboard export sheet's rules (WP-W6, WB AD-22 and "Export"), pure: what can be exported, the request the
// service gets and the sentence that says what comes out. A section exports at exactly its own size (the service cuts
// it at its box), so its size is exact; a page or a selection is measured from what the board draws, so it says
// "about". The sheet itself is `whiteboard/export-sheet.ts`.

import type { BoardExportOptions, BoardExportWhat, ExportJobBody } from '../../../shared/api.ts';
import { fitScale } from '../../../shared/board/fit-scale.ts';
import { EMPTY_PAGE_REGION, PAGE_MARGIN, SELECTION_MARGIN } from '../../../shared/board/picture-plan.ts';
import { placedPage, presentStepsOf } from '../../../shared/board/present.ts';
import type { BoardFile, BoardPage } from '../../../shared/board/schema.ts';
import { frameOf, rotatedBounds } from '../../../shared/board/scene/build.ts';
import { EXPORT_PICTURE_PIXELS_MAX, EXPORT_PICTURE_SIDE_MAX } from '../../../shared/limits.ts';
import type { Rect } from '../../../shared/types.ts';

export type BoardFormat = 'png' | 'pdf' | 'svg' | 'zip';
export type BoardWhatChoice = BoardExportWhat['scope'];
export type BoardScale = 1 | 2 | 4;

export type BoardExportChoices = {
  format: BoardFormat;
  what: BoardWhatChoice;
  background: BoardExportOptions['background'];
  theme: BoardExportOptions['theme'];
  scale: BoardScale;
  includeComments: boolean;
};

export type BoardExportRemembered = Omit<BoardExportChoices, 'what'>;

export const BOARD_EXPORT_DEFAULTS: BoardExportRemembered = Object.freeze({ format: 'png', background: 'board', theme: 'light', scale: 2, includeComments: false });

export const boardExportKey = (slug: string): string => `export-board:${slug}`;

export const FORMATS: ReadonlyArray<{ id: BoardFormat; label: string; action: string }> = Object.freeze([
  { id: 'png', label: 'PNG', action: 'Export PNG' },
  { id: 'pdf', label: 'PDF', action: 'Export PDF' },
  { id: 'svg', label: 'SVG', action: 'Export SVG' },
  { id: 'zip', label: 'Board ZIP', action: 'Export Board ZIP' },
]);

export type BoardExportContext = {
  board: BoardFile;
  /** The board page on show. */
  pageId: string;
  selection: readonly string[];
  /** The box of an item of the page on show, as the board draws it. */
  boxOf: (id: string) => (Rect & { rotation?: number }) | undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const readRememberedBoardExport = (raw: unknown): BoardExportRemembered => {
  if (!isRecord(raw)) return { ...BOARD_EXPORT_DEFAULTS };
  return {
    format: FORMATS.find((one) => one.id === raw.format)?.id ?? BOARD_EXPORT_DEFAULTS.format,
    background: raw.background === 'white' || raw.background === 'none' ? raw.background : 'board',
    theme: raw.theme === 'dark' ? 'dark' : 'light',
    scale: raw.scale === 1 || raw.scale === 4 ? raw.scale : 2,
    includeComments: raw.includeComments === true,
  };
};

const pageOf = (context: BoardExportContext): BoardPage | null => context.board.pages.find((page) => page.id === context.pageId) ?? null;

/** The one selected section, or null (nothing selected, more than one item, or not a section). */
export const selectedSection = (context: BoardExportContext): { id: string; title: string } | null => {
  const [id, more] = context.selection;
  if (id === undefined || more !== undefined) return null;
  const item = pageOf(context)?.items.find((one) => one.id === id);
  if (item === undefined || item.type !== 'section') return null;
  return { id, title: typeof item.title === 'string' && item.title.trim() !== '' ? item.title.trim() : 'A section without a name' };
};

export type BoardWhatOption = { id: BoardWhatChoice; label: string; hint: string | null };

export const boardWhatOptions = (context: BoardExportContext): BoardWhatOption[] => {
  const section = selectedSection(context);
  const count = context.selection.length;
  return [
    { id: 'page', label: 'This board page', hint: null },
    ...(context.board.pages.length > 1 ? [{ id: 'pages' as const, label: 'Every board page', hint: `${context.board.pages.length} board pages` }] : []),
    ...(section === null ? [] : [{ id: 'section' as const, label: 'Selected section', hint: section.title }]),
    ...(section === null && count > 0 ? [{ id: 'selection' as const, label: 'Selection', hint: count === 1 ? '1 item' : `${count} items` }] : []),
  ];
};

/** The choices the sheet opens with: the selected section when there is one, else this board page. */
export const initialBoardChoices = (context: BoardExportContext, remembered: BoardExportRemembered): BoardExportChoices => ({
  ...remembered,
  what: selectedSection(context) === null ? 'page' : 'section',
});

const whatOf = (context: BoardExportContext, choices: BoardExportChoices): BoardExportWhat => {
  const section = selectedSection(context);
  switch (choices.what) {
    case 'pages':
      return { scope: 'pages' };
    case 'section':
      return section === null ? { scope: 'page', page: context.pageId } : { scope: 'section', page: context.pageId, section: section.id };
    case 'selection':
      return { scope: 'selection', page: context.pageId, ids: [...context.selection] };
    case 'page':
      return { scope: 'page', page: context.pageId };
  }
};

export const boardExportBody = (slug: string, context: BoardExportContext, choices: BoardExportChoices): ExportJobBody => {
  if (choices.format === 'zip') return { kind: 'board-zip', slug };
  const what = whatOf(context, choices);
  const base = { what, theme: choices.theme };
  if (choices.format === 'pdf') return { kind: 'board-pdf', slug, options: { ...base, background: 'board', includeComments: choices.includeComments } };
  if (choices.format === 'svg') return { kind: 'board-svg', slug, options: { ...base, background: choices.background } };
  return { kind: 'board-png', slug, options: { ...base, background: choices.background, scale: choices.scale } };
};

// ---- nothing to export ----

/** What the service answers for a PNG, PDF or SVG of nothing (its `BOARD_NOT_WRITTEN_SENTENCE`); the sheet says it first. */
export const NOTHING_TO_EXPORT_SENTENCE = 'This board has nothing on it to export yet.';

/**
 * A picture or a document of the chosen board pages would be blank. The Board ZIP is the board's files, so it is always
 * there, and a section or a selection is only offered when there is one, so neither is ever nothing.
 */
export const boardExportIsEmpty = (context: BoardExportContext, choices: Pick<BoardExportChoices, 'format' | 'what'>): boolean => {
  if (choices.format === 'zip' || choices.what === 'section' || choices.what === 'selection') return false;
  const pages = choices.what === 'pages' ? context.board.pages : context.board.pages.filter((page) => page.id === context.pageId);
  return pages.every((page) => page.items.length === 0);
};

// ---- sizes ----

const union = (boxes: readonly Rect[]): Rect | null => {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  return { x: left, y: top, w: Math.max(...boxes.map((b) => b.x + b.w)) - left, h: Math.max(...boxes.map((b) => b.y + b.h)) - top };
};

const grow = (b: Rect, by: number): Rect => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });

const sectionRegion = (context: BoardExportContext, id: string): Rect | null => {
  const page = pageOf(context);
  const item = page === null ? undefined : placedPage(page).items.find((one) => one.id === id);
  const frame = item === undefined ? null : frameOf(item);
  return item === undefined || frame === null ? null : rotatedBounds(frame, typeof item.rotation === 'number' ? item.rotation : 0);
};

/** The boxes of these ids and of everything they hold, as the board draws them. */
const boxesOf = (context: BoardExportContext, ids: (item: { id: string; in?: string }) => boolean): Rect[] =>
  (pageOf(context)?.items ?? []).flatMap((item) => {
    const box = ids(item) ? context.boxOf(item.id) : undefined;
    return box === undefined ? [] : [rotatedBounds(box, box.rotation ?? 0)];
  });

const HOLDERS_MAX = 64;

/** The part of the board a single picture of this choice shows; null when it can't be measured. */
export const boardExportRegion = (context: BoardExportContext, choices: Pick<BoardExportChoices, 'what'>): Rect | null => {
  const section = selectedSection(context);
  if (choices.what === 'section' && section !== null) return sectionRegion(context, section.id);
  if (choices.what === 'selection') {
    const chosen = new Set(context.selection);
    const byId = new Map((pageOf(context)?.items ?? []).map((item) => [item.id, item]));
    const within = (item: { id: string }): boolean => {
      let at: string | undefined = item.id;
      for (let steps = 0; at !== undefined && steps <= HOLDERS_MAX; steps += 1) {
        if (chosen.has(at)) return true;
        at = byId.get(at)?.in;
      }
      return false;
    };
    const box = union(boxesOf(context, within));
    return box === null ? null : grow(box, SELECTION_MARGIN);
  }
  if (choices.what === 'pages') return null;
  const box = union(boxesOf(context, () => true));
  return box === null ? { ...EMPTY_PAGE_REGION } : grow(box, PAGE_MARGIN);
};

const CAPS = { side: EXPORT_PICTURE_SIDE_MAX, pixels: EXPORT_PICTURE_PIXELS_MAX };
const size = (w: number, h: number): string => `${Math.round(w).toLocaleString('en-US')} × ${Math.round(h).toLocaleString('en-US')}`;

/** PDF pages for one board page: one per Present step (each section, else the whole board page). */
const stepsOf = (page: BoardPage): number => presentStepsOf(placedPage(page)).length;
const hasSections = (page: BoardPage): boolean => page.items.some((item) => item.type === 'section');

const pdfLine = (context: BoardExportContext, choices: BoardExportChoices): string => {
  if (choices.what === 'section') {
    const region = boardExportRegion(context, choices);
    return region === null ? 'One PDF page with the section.' : `One PDF page, the size of the section (${size(region.w, region.h)}).`;
  }
  if (choices.what === 'selection') return 'One PDF page with the selection.';
  const pages = choices.what === 'pages' ? context.board.pages : context.board.pages.filter((page) => page.id === context.pageId);
  const count = pages.reduce((sum, page) => sum + stepsOf(page), 0);
  const sectioned = pages.some(hasSections);
  if (count === 1) return sectioned ? 'One PDF page with the section.' : 'One PDF page with the whole board page.';
  if (!sectioned) return `${count} PDF pages, one for each board page.`;
  // A board page with no sections goes in whole.
  return pages.every(hasSections) ? `${count} PDF pages: one for each section, in Present order.` : `${count} PDF pages: one for each section, and one for each board page without sections.`;
};

export type BoardExportSummary = {
  /** What comes out. */
  line: string;
  /** A second line under the choices: what 1x means for a section, or why a picture is smaller than asked. */
  note: string | null;
};

export const boardExportSummary = (context: BoardExportContext, choices: BoardExportChoices): BoardExportSummary => {
  if (choices.format === 'zip') return { line: 'The board and its pictures in one folder. Unzip it into your designs folder to open it again.', note: 'Comments and the linked chat are left out.' };
  if (boardExportIsEmpty(context, choices)) {
    const elsewhere = choices.what === 'page' && context.board.pages.some((page) => page.items.length > 0);
    return { line: NOTHING_TO_EXPORT_SENTENCE, note: elsewhere ? 'Choose Every board page to export the others.' : null };
  }
  if (choices.format === 'pdf') return { line: pdfLine(context, choices), note: 'Text in the PDF can’t be selected.' };
  if (choices.what === 'pages') {
    const count = context.board.pages.length;
    return { line: choices.format === 'png' ? `${count} pictures in a ZIP, one for each board page.` : `${count} SVG files in a ZIP, one for each board page.`, note: null };
  }
  const region = boardExportRegion(context, choices);
  if (region === null) return { line: choices.format === 'png' ? 'One picture.' : 'One SVG file.', note: null };
  const exact = choices.what === 'section';
  if (choices.format === 'svg') return { line: `One SVG file, ${exact ? '' : 'about '}${size(region.w, region.h)}.`, note: null };
  const made = fitScale(region, choices.scale, CAPS);
  const lowered = made.scale < choices.scale;
  const line = `One picture, ${exact && !lowered ? '' : 'about '}${size(made.width, made.height)} px.`;
  if (lowered) return { line, note: 'This is larger than the biggest picture, so it is made smaller to fit.' };
  return { line, note: exact && choices.scale !== 1 ? `At 1x the picture is the section’s own size, ${size(region.w, region.h)} px.` : null };
};
