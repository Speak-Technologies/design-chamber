// Picture export (PNG and PDF, requirement spec §14, B14-2, B14-3; technical design AD-1, §8): the decisions and
// words of the export sheet, the Export menus and the export notice, pure. The DOM side is `src/ui/export/**`; the
// jobs themselves run in the service (`src/service/export/**`), which checks every choice again.

import type { ExportJobBody, ExportJobView, ExportLength, ExportPlanBody, ExportPlanResponse, WallShowAt } from '../../shared/api.ts';
import type { Viewport } from '../../shared/types.ts';
import type { MenuEntry } from '../components/kit.ts';
import { fileSize, plural } from './format.ts';

export type PictureKind = 'png' | 'pdf';
/** What the sheet can be opened for: the two picture files, or the slides (PPTX, canvas only). */
export type SheetKind = PictureKind | 'pptx';
/**
 * `wall`: one picture of the whole wall (PNG, canvas only); `screen`: the screen the sheet was opened for; `openwall`: every
 * screen on the open wall (Phase 4 AD-C4, only when the canvas has several walls: `all` then means every wall).
 */
export type WhatChoice = 'all' | 'screen' | 'wall' | 'openwall';

export type ExportChoices = {
  what: WhatChoice;
  /** The screen "This screen" means; null when no screen is selected. */
  screen: string | null;
  /** Sizes the user unticked. Stored as the ones left out, so a size the agent adds later starts ticked. */
  off: string[];
  length: ExportLength;
  scale: 1 | 2;
  /** B14-2: PDF only, off by default. */
  includeComments: boolean;
  /** Slides only: the one size the deck is made at (a viewport id); null until the design's sizes are known. */
  slideSize: string | null;
  /** Slides only: also the alternate directions after each screen. Off by default. */
  includeDirections: boolean;
  /** Slides only: the screen's title and description go in each slide's speaker notes. On by default. */
  notes: boolean;
};

/**
 * What the sheet remembers per design (view state in host storage, never design.json). Not "Include comments"
 * (B14-2): every PDF export starts with it off, so an old stored value is ignored.
 */
export type RememberedExport = { what: 'all' | 'wall'; off: string[]; length: ExportLength; scale: 1 | 2; slideSize: string | null; includeDirections: boolean; notes: boolean };

export const exportStorageKey = (slug: string): string => `export:${slug}`;

export const EXPORT_DEFAULTS: RememberedExport = { what: 'all', off: [], length: 'full', scale: 2, slideSize: null, includeDirections: false, notes: true };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whatever is in storage, read field by field; anything odd falls back to the default for that field. */
export const readRememberedExport = (raw: unknown): RememberedExport => {
  if (!isRecord(raw)) return { ...EXPORT_DEFAULTS, off: [] };
  return {
    what: raw.what === 'wall' ? 'wall' : 'all',
    off: Array.isArray(raw.off) ? [...new Set(raw.off.filter((id): id is string => typeof id === 'string'))].slice(0, 32) : [],
    length: raw.length === 'visible' ? 'visible' : 'full',
    scale: raw.scale === 1 ? 1 : 2,
    slideSize: typeof raw.slideSize === 'string' && raw.slideSize !== '' ? raw.slideSize : null,
    includeDirections: raw.includeDirections === true,
    notes: raw.notes !== false,
  };
};

/** "This screen" is not remembered: it depends on where the sheet was opened from. */
export const rememberedOf = (choices: ExportChoices, previous: RememberedExport): RememberedExport => ({
  what: choices.what === 'screen' ? previous.what : choices.what === 'openwall' ? 'all' : choices.what,
  off: [...choices.off],
  length: choices.length,
  scale: choices.scale,
  slideSize: choices.slideSize,
  includeDirections: choices.includeDirections,
  notes: choices.notes,
});

export type SheetContext = {
  kind: SheetKind;
  isPage: boolean;
  viewports: readonly Viewport[];
  /** The screen to preselect (opened from a board's ⋯, or a screen is selected on the wall). */
  screen: string | null;
  /** Slides: the size Present was last used at, the deck's default when nothing was chosen before. */
  presentViewport?: string | null;
  /** The open wall, when the canvas has several (the sheet then offers "This wall" and "All walls"); null or absent otherwise. */
  wall?: { id: string; name: string } | null;
};

/** The size a deck starts at: the one chosen last time, else the Present size, else the first; null when the design has no sizes. */
export const initialSlideSize = (viewports: readonly Viewport[], remembered: string | null, presentViewport: string | null | undefined): string | null => {
  const has = (id: string | null | undefined): id is string => id !== null && id !== undefined && viewports.some((viewport) => viewport.id === id);
  if (has(remembered)) return remembered;
  if (has(presentViewport)) return presentViewport;
  return viewports[0]?.id ?? null;
};

/** The sheet's first choices: the remembered ones, checked against the sizes the design has now. Include comments always starts off. */
export const initialChoices = (context: SheetContext, remembered: RememberedExport): ExportChoices => {
  const ids = new Set(context.viewports.map((viewport) => viewport.id));
  let off = remembered.off.filter((id) => ids.has(id));
  if (off.length >= ids.size) off = [];
  const several = !context.isPage && context.wall !== undefined && context.wall !== null;
  const what: WhatChoice = context.isPage ? 'all' : context.screen !== null ? 'screen' : remembered.what === 'wall' && context.kind === 'png' ? 'wall' : several ? 'openwall' : 'all';
  return {
    what,
    screen: context.isPage ? null : context.screen,
    off,
    length: remembered.length,
    scale: remembered.scale,
    includeComments: false,
    slideSize: initialSlideSize(context.viewports, remembered.slideSize, context.presentViewport),
    includeDirections: remembered.includeDirections,
    notes: remembered.notes,
  };
};

export type WhatOption = { id: WhatChoice; label: string; hint: string | null; disabled: boolean };

export type SheetLayout = {
  title: string;
  /** Null on a page design (it has one thing to export). */
  what: WhatOption[] | null;
  /** Null when there is one size, or for the whole wall. */
  sizes: Array<{ id: string; label: string; detail: string; checked: boolean }> | null;
  length: boolean;
  scale: boolean;
  comments: boolean;
  /** Slides: the Size choice, and the two switches. Null for the pictures and the PDF. */
  slides: { sizes: Array<{ id: string; label: string; detail: string }>; size: string | null; note: string } | null;
  /** The primary button's words. */
  action: string;
};

/** The sheet says this before the export, so nobody opens the deck expecting text they can edit (the saved notice repeats it). */
export const SLIDES_PICTURES_NOTE = 'Slides are pictures of each screen. Text isn’t editable in PowerPoint.';

export const SCREEN_HINT_NONE = 'Select a screen on the wall first, or use a screen’s ⋯ menu.';

export const sheetLayout = (context: SheetContext & { screenTitle: string | null; version: number | null }, choices: ExportChoices): SheetLayout => {
  const of = context.version === null ? '' : ` of v${context.version}`;
  if (context.kind === 'pptx') {
    const sizes = context.viewports.map((viewport) => ({ id: viewport.id, label: viewport.label, detail: `${viewport.width} × ${viewport.height}` }));
    return { title: 'Export slides', what: null, sizes: null, length: false, scale: false, comments: false, slides: { sizes, size: choices.slideSize, note: SLIDES_PICTURES_NOTE }, action: 'Export slides' };
  }
  const title = context.kind === 'png' ? `Export pictures${of}` : `Export PDF${of}`;
  const what: WhatOption[] | null = context.isPage
    ? null
    : [
        ...(context.kind === 'png' ? [{ id: 'wall' as const, label: 'Whole wall', hint: 'One picture, laid out like the wall', disabled: false }] : []),
        ...(context.wall ? [{ id: 'openwall' as const, label: `This wall: ${context.wall.name}`, hint: context.kind === 'png' ? 'One picture per screen on this wall, in a ZIP' : 'One page per screen on this wall', disabled: false }] : []),
        { id: 'all', label: context.wall ? 'All walls' : 'Every screen', hint: context.kind === 'png' ? 'One picture per screen and size, in a ZIP' : 'One page per screen and size', disabled: false },
        { id: 'screen', label: 'This screen', hint: context.screenTitle ?? SCREEN_HINT_NONE, disabled: context.screen === null },
      ];
  const wall = choices.what === 'wall';
  return {
    title,
    what,
    sizes: wall || context.viewports.length <= 1 ? null : context.viewports.map((viewport) => ({ id: viewport.id, label: viewport.label, detail: `${viewport.width}×${viewport.height}`, checked: !choices.off.includes(viewport.id) })),
    length: !wall,
    scale: context.kind === 'png' && !wall,
    comments: context.kind === 'pdf',
    slides: null,
    action: context.kind === 'png' ? 'Export pictures' : 'Export PDF',
  };
};

/** Why the choices cannot be exported as they are, said next to the problem; null when they can. */
export const choicesProblem = (choices: ExportChoices, viewports: readonly Viewport[], kind: SheetKind = 'png'): string | null => {
  if (kind === 'pptx') return choices.slideSize !== null && viewports.some((viewport) => viewport.id === choices.slideSize) ? null : 'Pick the size for the slides.';
  if (choices.what === 'screen' && choices.screen === null) return SCREEN_HINT_NONE;
  if (choices.what !== 'wall' && viewports.every((viewport) => choices.off.includes(viewport.id))) return 'Tick at least one size.';
  return null;
};

/**
 * The wall's saved Show at choices (the view state `view:<slug>` the wall reads: a direction row by its original's
 * screen id, a flow by its key, a row group by its key, each to a viewport id), copied for the whole-wall request.
 * Own keys with string values only; null when there are none, so the request leaves it out and the service uses the
 * defaults, as the wall does.
 */
export const wallShowAt = (saved: { directionViewport: Readonly<Record<string, string>>; flowViewport: Readonly<Record<string, string>>; rowViewport: Readonly<Record<string, string>> }): WallShowAt | null => {
  const copy = (from: Readonly<Record<string, string>>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const key of Object.keys(from)) {
      const value = from[key];
      if (typeof value === 'string') Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
    }
    return out;
  };
  const showAt = { direction: copy(saved.directionViewport), flow: copy(saved.flowViewport), row: copy(saved.rowViewport) };
  return Object.keys(showAt.direction).length + Object.keys(showAt.flow).length + Object.keys(showAt.row).length === 0 ? null : showAt;
};

/** The request for these choices. `version` (B14-3) exports a saved version, "v12"; `showAt` lays the whole wall out as the user sees it. */
export const exportBodyOf = (input: { kind: SheetKind; slug: string; viewports: readonly Viewport[]; version: string | null; showAt?: WallShowAt | null; wall?: string | null }, choices: ExportChoices): ExportPlanBody => {
  if (input.kind === 'pptx') return { kind: 'pptx', slug: input.slug, options: { viewport: choices.slideSize ?? input.viewports[0]?.id ?? '', includeDirections: choices.includeDirections, notes: choices.notes } };
  const version = input.version === null ? {} : { version: input.version };
  if (input.kind === 'png' && choices.what === 'wall') return { kind: 'wall', slug: input.slug, ...version, ...(input.showAt ? { showAt: input.showAt } : {}) };
  const what =
    choices.what === 'screen' && choices.screen !== null
      ? { scope: 'screens' as const, screens: [choices.screen] }
      : choices.what === 'openwall' && input.wall !== undefined && input.wall !== null
        ? { scope: 'wall' as const, wall: input.wall }
        : { scope: 'all' as const };
  const viewports = input.viewports.map((viewport) => viewport.id).filter((id) => !choices.off.includes(id));
  return input.kind === 'png'
    ? { kind: 'png', slug: input.slug, ...version, options: { what, viewports, length: choices.length, scale: choices.scale } }
    : { kind: 'pdf', slug: input.slug, ...version, options: { what, viewports, length: choices.length, includeComments: choices.includeComments } };
};

/** One click (a board's ⋯, a page with one size): that screen at that size, full length, 2x, no comments. */
export const oneClickBody = (input: { kind: PictureKind; slug: string; screen: string | null; viewport: string }): ExportJobBody => {
  const what = input.screen === null ? { scope: 'all' as const } : { scope: 'screens' as const, screens: [input.screen] };
  return input.kind === 'png'
    ? { kind: 'png', slug: input.slug, options: { what, viewports: [input.viewport], length: 'full', scale: 2 } }
    : { kind: 'pdf', slug: input.slug, options: { what, viewports: [input.viewport], length: 'full', includeComments: false } };
};

const about = (bytes: number, locale: string): string => `about ${fileSize(bytes, locale)}`;

/** The summary under the choices: "12 pictures in one ZIP, about 8 MB", "1 PDF, 12 pages, about 9 MB". The refusal's own sentence when there is one. */
export const summaryLine = (kind: SheetKind, choices: ExportChoices, plan: ExportPlanResponse, locale: string, viewports: readonly Viewport[] = []): string => {
  if (plan.refusal) return plan.refusal.message;
  if (kind === 'pptx') {
    const size = viewports.find((viewport) => viewport.id === choices.slideSize);
    const at = size ? ` at ${size.label} (${size.width} × ${size.height})` : '';
    // A phone size makes a tall slide: say so, so the shape is no surprise in PowerPoint.
    const tall = size !== undefined && size.height > size.width ? '. The slides are tall.' : '';
    return `${plural(plan.pages, 'slide')}${at}${tall}`;
  }
  if (kind === 'png' && choices.what === 'wall') {
    const scale = plan.wallScale !== undefined && plan.wallScale < 1 ? `, at ${Math.max(1, Math.round(plan.wallScale * 100))}% so it fits` : '';
    return `1 picture of the whole wall, ${about(plan.estimateBytes, locale)}${scale}`;
  }
  if (kind === 'pdf') return `1 PDF, ${plural(plan.pages, 'page')}, ${about(plan.estimateBytes, locale)}`;
  return plan.artboards === 1 ? `1 picture, ${about(plan.estimateBytes, locale)}` : `${plural(plan.artboards, 'picture')} in one ZIP, ${about(plan.estimateBytes, locale)}`;
};

/**
 * What the export leaves out, one line each; empty when nothing is. For slides the service names a screen that is not
 * made at the chosen size as "Title, Size"; the size is named by the summary line, so only the titles are listed here.
 */
export const skippedLines = (plan: ExportPlanResponse, kind: SheetKind = 'png', sizeLabel: string | null = null): string[] => {
  const missing = kind === 'pptx' ? plan.skipped.missingSize.map((entry) => (sizeLabel !== null && entry.endsWith(`, ${sizeLabel}`) ? entry.slice(0, -(sizeLabel.length + 2)) : entry)) : plan.skipped.missingSize;
  return [
    ...(plan.skipped.unwritten.length > 0 ? [`Not written yet, so left out: ${listOf(plan.skipped.unwritten)}.`] : []),
    ...(missing.length > 0 ? [kind === 'pptx' ? `Not made at ${sizeLabel ?? 'this size'}, so left out: ${listOf(missing)}.` : `Not made at every size you ticked, so left out there: ${listOf(missing)}.`] : []),
  ];
};

const LIST_SHOWN = 4;
const listOf = (names: readonly string[]): string => (names.length <= LIST_SHOWN ? names.join(', ') : `${names.slice(0, LIST_SHOWN).join(', ')} and ${names.length - LIST_SHOWN} more`);

// ---------------------------------------------------------------- menus

/** The sentence for an entry that is off because no browser is set (spec, Shared rules). */
export const NO_BROWSER_REASON = 'Needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.';
export const NO_SCREENS_REASON = 'This canvas has no screens yet.';
export const CURRENT_DESIGN_HINT = 'uses the current design';

export type PictureEntriesInput = {
  isPage: boolean;
  /** Screens on a canvas (a page always has its one). */
  screenCount: number;
  /** The design's sizes: a page with one size exports in one click, so its entries carry no "…". */
  viewportCount: number;
  /** False when Settings has no browser; null while not known yet (the plan says it then). */
  browser: boolean | null;
  /** An old version is on show: the entries say they use the current design. */
  viewing: boolean;
};

/** Why picture export is off for this design, or null. */
export const pictureOffReason = (input: Pick<PictureEntriesInput, 'isPage' | 'screenCount' | 'browser'>): string | null =>
  input.browser === false ? NO_BROWSER_REASON : !input.isPage && input.screenCount === 0 ? NO_SCREENS_REASON : null;

/**
 * The picture entries, ids `png` and `pdf`. "…" when a sheet opens; a page with one size exports in one click, so
 * its entries carry none. `where`: the full-screen page's Export menu, or the rail's ⋯ (whose words start with Export).
 */
export const pictureEntries = (input: PictureEntriesInput, where: 'menu' | 'rail'): MenuEntry[] => {
  const reason = pictureOffReason(input);
  const dots = !(input.isPage && input.viewportCount <= 1);
  const hint = input.viewing ? CURRENT_DESIGN_HINT : undefined;
  const png = where === 'menu' ? (input.isPage ? 'Picture (PNG)' : 'Pictures (PNG)') : input.isPage ? 'Export picture' : 'Export pictures';
  const pdf = where === 'menu' ? 'PDF' : 'Export PDF';
  const entry = (id: SheetKind, label: string, withDots: boolean = dots): MenuEntry => ({ id, label: withDots ? `${label}…` : label, ...(hint ? { hint } : {}), ...(reason !== null ? { disabled: true, reason } : {}) });
  // Slides come from the screens of a canvas, so a page has no such entry; the sheet always opens (a size to pick), hence the dots.
  return [entry('png', png), entry('pdf', pdf), ...(input.isPage ? [] : [entry('pptx', where === 'menu' ? 'Slides (PPTX)' : 'Export slides', true)])];
};

/** The full-screen page's Export menu (page and canvas): the two file exports, then the pictures. */
export const exportMenuEntries = (input: PictureEntriesInput): MenuEntry[] => [
  { id: 'zip', label: 'Export ZIP', hint: 'HTML + assets' },
  { id: 'html', label: input.isPage ? 'Export single-file HTML' : 'Export screen as HTML…', hint: 'assets inlined' },
  { separator: true },
  ...pictureEntries(input, 'menu'),
];

/** A board's ⋯ (a screen at the size the board shows): one click each, off with the same reasons. */
export const boardExportEntries = (input: { browser: boolean | null; written: boolean }): MenuEntry[] => {
  const reason = input.browser === false ? NO_BROWSER_REASON : !input.written ? 'Nothing to export until the agent writes this screen.' : null;
  const off = reason === null ? {} : { disabled: true, reason };
  return [
    { id: 'export-png', label: 'Export picture', ...off },
    { id: 'export-pdf', label: 'Export PDF', ...off },
  ];
};

// ---------------------------------------------------------------- the notice

export type NoticeAction = 'cancel' | 'show' | 'run-check' | 'again' | 'dismiss' | 'recheck';

export type ExportNotice = {
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  /** The saved file, shown whole (its name may carry " (2)"). */
  path: string | null;
  /** 0 to 1 while running; null otherwise. */
  progress: number | null;
  /** While running, what the bar is on ("Picture 3 of 12"): the title says what is being made, this says how far. Null otherwise. */
  step: string | null;
  lines: string[];
  /** Failed artboards, "Payment at Phone: it took too long". */
  details: string[];
  actions: NoticeAction[];
  /** Leaves by itself after a while (a clean success or a cancel); the others stay until dismissed. */
  fades: boolean;
};

// The board and data kinds (Phase 4 C23) are in the contract before W6 and WP-D8 build them; their words are theirs to settle.
const KIND_NOUN: Record<ExportJobView['kind'], string> = {
  png: 'picture',
  wall: 'picture',
  pdf: 'page',
  pptx: 'slide',
  handoff: 'file',
  capture: 'picture',
  'board-png': 'picture',
  'board-pdf': 'page',
  'board-svg': 'picture',
  'board-zip': 'file',
  'board-import': 'file',
  'data-png': 'picture',
  'data-pdf': 'page',
  'data-html': 'file',
  'data-csv': 'file',
};

/** The running title, by what is being made: the count lives in the bar's own line, so the two never say the same thing. */
const RUNNING_TITLE: Record<ExportJobView['kind'], string> = {
  png: 'Exporting pictures…',
  wall: 'Exporting the wall…',
  pdf: 'Exporting the PDF…',
  pptx: 'Exporting slides…',
  handoff: 'Exporting…',
  capture: 'Exporting…',
  'board-png': 'Exporting pictures…',
  'board-pdf': 'Exporting the PDF…',
  'board-svg': 'Exporting pictures…',
  'board-zip': 'Exporting…',
  'board-import': 'Importing the board…',
  'data-png': 'Exporting pictures…',
  'data-pdf': 'Exporting the PDF…',
  'data-html': 'Exporting…',
  'data-csv': 'Exporting…',
};
/** What one step of a running job is called ("Screen 2 of 6" for the wall, whose count is screens). */
const STEP_NOUN: Partial<Record<ExportJobView['kind'], string>> = { png: 'Picture', wall: 'Screen', pdf: 'Page', pptx: 'Slide', 'board-png': 'Picture', 'board-pdf': 'Page', 'board-svg': 'File', 'board-zip': 'File' };

/** Sentence the job tracker uses when the service no longer knows a job (it restarted). */
export const JOB_LOST_SENTENCE = 'The export stopped because Design Chamber restarted. Export again.';
/** Polls failed several times in a row: the service may be down; the job may still finish. */
export const SERVICE_SILENT_SENTENCE = 'Design Chamber’s service isn’t answering, so the progress can’t be shown. The export may still finish.';
export const NOTHING_RENDERED = 'Nothing could be rendered. Run Check to see why.';

/** Client-side states the service does not report: a lost job (404 on poll) and a silent service. */
export type TrackedState = { job: ExportJobView; lost: boolean; silent: boolean; cancelling: boolean };

export const noticeOf = (tracked: TrackedState): ExportNotice => {
  const { job } = tracked;
  const base = { path: null, progress: null, step: null, lines: [] as string[], details: [] as string[], fades: false };
  if (tracked.lost) return { ...base, tone: 'warning', title: 'Export stopped', lines: [JOB_LOST_SENTENCE], actions: ['again', 'dismiss'] };
  if (tracked.silent && (job.state === 'running' || job.state === 'queued')) return { ...base, tone: 'warning', title: job.progress.label || 'Exporting', lines: [SERVICE_SILENT_SENTENCE], actions: ['recheck', 'dismiss'] };
  switch (job.state) {
    case 'queued':
      return { ...base, tone: 'info', title: 'Export waiting', progress: 0, lines: ['Another export is running. This one starts when it finishes.'], actions: ['cancel'] };
    case 'running': {
      const { done, total } = job.progress;
      const noun = STEP_NOUN[job.kind];
      const step = noun !== undefined && total > 0 ? `${noun} ${Math.min(total, done + 1)} of ${total}` : null;
      return { ...base, tone: 'info', title: tracked.cancelling ? 'Cancelling the export' : RUNNING_TITLE[job.kind], step: tracked.cancelling ? null : step, progress: total > 0 ? Math.min(1, done / total) : 0, actions: ['cancel'] };
    }
    case 'cancelled':
      return { ...base, tone: 'info', title: 'Export cancelled.', actions: ['dismiss'], fades: true };
    case 'failed': {
      const sentence = job.error ?? 'The export didn’t finish. Try again.';
      const nothing = sentence === NOTHING_RENDERED;
      return { ...base, tone: 'error', title: nothing ? 'Nothing was saved' : 'Export didn’t finish', lines: [sentence], actions: nothing ? ['run-check', 'dismiss'] : ['again', 'dismiss'] };
    }
    case 'done': {
      const result = job.result;
      const failed = result?.failed ?? [];
      const notes = result?.notes ?? [];
      const noun = KIND_NOUN[job.kind];
      const title = failed.length > 0 ? `Saved, ${plural(failed.length, noun)} couldn’t be made` : 'Export saved';
      const clean = failed.length === 0 && notes.length === 0;
      return {
        ...base,
        tone: failed.length > 0 ? 'warning' : 'success',
        title,
        path: result?.path ?? null,
        lines: notes,
        details: failed.map((one) => `${one.screen} at ${one.viewport}: ${one.reason}`),
        actions: result?.path ? ['show', 'dismiss'] : ['dismiss'],
        fades: clean,
      };
    }
  }
};

/** What a screen reader hears for a progress change: only the start, every quarter, and the end, never each step. */
export const progressAnnouncement = (previous: number | null, next: number | null): boolean => {
  if (next === null) return true;
  if (previous === null) return true;
  return Math.floor(previous * 4) !== Math.floor(next * 4);
};

/** The host toast for a job that finished while no viewer of its design was open. */
export const finishedToast = (job: ExportJobView): { kind: 'success' | 'error' | 'info'; message: string; copy: string | null } | null => {
  if (job.state === 'done') {
    const failed = job.result?.failed.length ?? 0;
    const path = job.result?.path ?? null;
    const lead = failed > 0 ? `Saved “${job.title}”, ${plural(failed, KIND_NOUN[job.kind])} couldn’t be made.` : `Saved “${job.title}”.`;
    return { kind: failed > 0 ? 'info' : 'success', message: path ? `${lead} ${path}` : lead, copy: path };
  }
  if (job.state === 'failed') return { kind: 'error', message: `Couldn’t export “${job.title}”. ${job.error ?? ''}`.trim(), copy: null };
  return null;
};

/** The started-from words a busy sheet shows while this design already has a job. */
export const BUSY_LINE = 'An export of this design is already running.';
