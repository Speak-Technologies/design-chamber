// What `dc look` and `design_look` may be asked to picture (documentation/specs/phase-4-agent-playbook.md
// C.3, C.4): the target grammar, the option values, and the plan of views for one design. Pure: the CLI,
// the plugin tool and the run all check input here, so a value the grammar refuses never reaches a browser,
// a path or a file name. Row and flow names are compared by exact equality to the parsed design.json marks
// and are never used as a path; file names come from `createNamer` (lower-case ASCII only).

import { flowGroups, rowMarkGroups, sharedViewports } from '../../shared/design-json.ts';
import {
  BOARD_ANCHOR_IDS_MAX,
  BOARD_COORD_MAX,
  BOARD_ID_PATTERN,
  DATA_ID_PATTERN,
  DATA_STORY_STEPS_MAX,
  FLOW_NAME_MAX,
  LOOK_FRAME_AT_MAX_MS,
  LOOK_FRAMES_MAX,
  LOOK_PICTURES_MAX,
  LOOK_SELECTOR_MAX,
  LOOK_TARGETS_MAX,
  SCREEN_ID_PATTERN,
  SYSTEM_ENTRY_ID_PATTERN,
  VIEWPORT_ID_PATTERN,
} from '../../shared/limits.ts';
import { pickViewport } from '../../shared/wall-rows.ts';
import { resolveWalls, type WallsResolution } from '../../shared/walls.ts';
import type { DesignJson, Screen, SystemArea, Viewport } from '../../shared/types.ts';

// ---- the words ----

export const LOOK_TOO_MANY_TARGETS = `Look at up to ${LOOK_TARGETS_MAX} targets at a time.`;
export const LOOK_TOO_MANY_PICTURES = `Showing ${LOOK_PICTURES_MAX} pictures; ask for fewer targets or use --from.`;
export const LOOK_INVALID_SELECTOR = "That isn't a CSS selector the browser accepts.";
export const LOOK_MID_WRITE = "design.json can't be read right now (it may be mid-write). Try again.";
export const LOOK_WALL_ID_SENTENCE = 'wall: needs a wall id, such as wall:main.';
export const LOOK_OPTIONS_FOR_VIEWS = '--size, --width, --from, --element and --frames work on a page or a screen. A row, a flow and the wall are drawn as the wall shows them.';
export const LOOK_SYSTEM_OPTIONS = '--system takes only --width wide or narrow and --scheme light or dark.';
export const LOOK_SYSTEM_NEEDS_TARGET = 'Say what to look at: foundations, components, patterns or brand, <area>/<entry id>, or screen:<id>.';
export const LOOK_WIDTH_SENTENCE = '--width needs a width from 320 to 1920 (CSS px).';
export const LOOK_SYSTEM_WIDTH_SENTENCE = '--width takes wide or narrow with --system.';
export const LOOK_FROM_SENTENCE = '--from needs a page height in px, 0 or more.';
export const LOOK_FRAMES_SENTENCE = `--frames takes up to ${LOOK_FRAMES_MAX} times in ms, each 0 to ${LOOK_FRAME_AT_MAX_MS}, such as 0,300,600.`;
export const LOOK_ELEMENT_SENTENCE = `--element needs a CSS selector of up to ${LOOK_SELECTOR_MAX} characters on one line.`;
export const LOOK_SIZE_SENTENCE = '--size needs a viewport id from design.json, such as laptop or phone.';
export const LOOK_SCHEME_SENTENCE = '--scheme takes light or dark for a look.';
export const LOOK_SCRIPT_MOTION = "Frames pause CSS and Web Animations only. Motion driven by script can't be sought, so it shows as it was.";

/** No browser: nothing to look at (the file checks are the way forward). */
export const lookNoBrowserSentence = (command: string): string => `No browser found, so nothing can be pictured. Run ${command} --static for the file checks.`;
/** An item of a type this build lists but can't picture. */
export const lookUnshippedSentence = (typeName: string): string => `This Design Chamber can't picture a ${typeName.toLowerCase()} yet.`;
export const lookNoMatchSentence = (target: string, selector: string): string => `Nothing on ${target} matches ${oneLine(selector, LOOK_SELECTOR_MAX)}.`;
export const lookTilesSentence = (shown: number, total: number, what: string, next: number): string =>
  `Showing ${shown} of ${total} pictures of ${what}; run again with --from ${next} to see further down.`;
export const lookRowCutSentence = (shown: number, total: number, what: string, next: string): string =>
  `Showing ${shown} of ${total} pictures of ${what}; look at the rest one screen at a time, starting with ${next}.`;
export const lookBudgetSentence = (seconds: number, saved: number, planned: number): string => `Stopped after ${seconds} s; ${saved} of ${planned} pictures saved.`;

const NAMES_SHOWN = 20;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** One line, clipped: an agent's own text echoed back. */
const oneLine = (text: string, max: number): string => {
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** "a, b, c" with at most 20 names, then "and N more". */
export const nameList = (names: readonly string[]): string =>
  names.length <= NAMES_SHOWN ? names.join(', ') : `${names.slice(0, NAMES_SHOWN).join(', ')} and ${names.length - NAMES_SHOWN} more`;

export const quoted = (text: string): string => `"${oneLine(text, 60).replace(/"/g, "'")}"`;

export const noScreenSentence = (id: string, ids: readonly string[]): string =>
  ids.length === 0 ? `No screen ${quoted(id)}. This canvas has no screens yet.` : `No screen ${quoted(id)}. Screens: ${nameList(ids)}.`;

// ---- option values ----

export type LookScheme = 'light' | 'dark';
export type BoardWidth = 'wide' | 'narrow';

export const LOOK_WIDTH_MIN = 320;
export const LOOK_WIDTH_MAX = 1920;
/** A --from past this is not a page anyone draws. */
export const LOOK_FROM_MAX = 1_000_000;

const wholeNumber = (text: string): number | null => (/^\d{1,7}$/.test(text) ? Number(text) : null);

export const parseWidthValue = (value: unknown): number | null => {
  const width = typeof value === 'number' ? value : typeof value === 'string' ? wholeNumber(value) : null;
  return width !== null && Number.isInteger(width) && width >= LOOK_WIDTH_MIN && width <= LOOK_WIDTH_MAX ? width : null;
};

export const parseFromValue = (value: unknown): number | null => {
  const from = typeof value === 'number' ? value : typeof value === 'string' ? wholeNumber(value) : null;
  return from !== null && Number.isInteger(from) && from >= 0 && from <= LOOK_FROM_MAX ? from : null;
};

/** `0,300,600` or a list of numbers: each a whole ms from 0 to 10,000, at most six, repeats dropped in order. */
export const parseFramesValue = (value: unknown): number[] | null => {
  const parts: unknown[] = typeof value === 'string' ? value.split(',').map((part) => part.trim()) : Array.isArray(value) ? value : [];
  if (parts.length === 0) return null;
  const frames: number[] = [];
  for (const part of parts) {
    const ms = typeof part === 'number' ? part : typeof part === 'string' ? wholeNumber(part) : null;
    if (ms === null || !Number.isInteger(ms) || ms < 0 || ms > LOOK_FRAME_AT_MAX_MS) return null;
    if (!frames.includes(ms)) frames.push(ms);
  }
  return frames.length <= LOOK_FRAMES_MAX ? frames : null;
};

/** A selector as text only: never empty, one line, within the cap. What it matches is the browser's question. */
export const parseSelectorValue = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= LOOK_SELECTOR_MAX && !CONTROL.test(value) ? value : null;

export const parseSizeValue = (value: unknown): string | null => (typeof value === 'string' && VIEWPORT_ID_PATTERN.test(value) ? value : null);

export const parseSchemeValue = (value: unknown): LookScheme | null => (value === 'light' || value === 'dark' ? value : null);

export const parseBoardWidthValue = (value: unknown): BoardWidth | null => (value === 'wide' || value === 'narrow' ? value : null);

// ---- targets ----

export type DesignWhat =
  | { kind: 'page' }
  | { kind: 'screen'; id: string }
  | { kind: 'mark'; mark: 'row' | 'flow'; name: string }
  | { kind: 'wall'; id?: string }
  | { kind: 'open' }
  /** A whiteboard target (`page:<id>`, `section:<id>`, `item:<id>`, `items:<id>,<id>`, `region:<page id>:<x>,<y>,<w>,<h>`). */
  | { kind: 'board'; what: BoardWhat }
  /** A data page target that only a data page has (`step:<n>`, `part:<id>`); `dashboard` and `story` arrive as screen ids. */
  | { kind: 'data'; what: DataWhat };

// ---- data page targets (playbook C.3, PB-4b; data technical AD-D24) ----

/** The four data page targets: the dashboard, the whole story, one story step, one part. Ids checked, steps in range. */
export type DataWhat = { kind: 'dashboard' } | { kind: 'story' } | { kind: 'step'; step: number } | { kind: 'part'; id: string };

export const LOOK_DATA_TARGETS = 'Use dashboard, story, step:<n> or part:<id>.';
export const LOOK_DATA_OPTIONS = '--size, --from, --element and --frames are for a page or a canvas. A data page takes --width 1400, 400 or 390 and --scheme light or dark.';
export const LOOK_DATA_WIDTH = 'A data page is pictured at --width 1400 (the full page), 400 (beside the chat) or 390 (a phone).';
const DATA_WORD = /^(?:step|part):/;
const STEP_TEXT = /^[1-9][0-9]?$/;

/** A data target written by the agent; any other text answers a sentence, never a throw. */
export const parseDataWhat = (text: string): DataWhat | { error: string } => {
  if (text === 'dashboard') return { kind: 'dashboard' };
  if (text === 'story') return { kind: 'story' };
  if (text.startsWith('step:')) {
    const step = text.slice('step:'.length);
    return STEP_TEXT.test(step) && Number(step) <= DATA_STORY_STEPS_MAX ? { kind: 'step', step: Number(step) } : { error: `step: needs a story step number from 1 to ${DATA_STORY_STEPS_MAX}, such as step:2.` };
  }
  if (text.startsWith('part:')) {
    const id = text.slice('part:'.length);
    return DATA_ID_PATTERN.test(id) ? { kind: 'part', id } : { error: `${plainEcho(text)} isn't a data page look target. A part id is small letters, digits and -, up to 48 characters, starting with a letter.` };
  }
  return { error: `${plainEcho(text)} isn't a data page look target. ${LOOK_DATA_TARGETS}` };
};

/** A data target as the agent writes it, for file names and the words of a picture. */
/**
 * A `dc check --screen` or `design_check` `screens` value (AD-D24): a screen id, or a data page's story step written
 * `step:<n>` as the check and look name it (n from 1 to `DATA_STORY_STEPS_MAX`, no leading zero). Null when it is
 * fine; else the sentence to answer: the step sentence for a bad `step:` number, `sentence` for anything else. Only a
 * data page takes a step (`isDataStepScreen`); every other type refuses one with its own sentence, as before.
 */
export const checkScreenRefusal = (text: string, sentence: string): string | null => {
  if (!isDataStepScreen(text)) return SCREEN_ID_PATTERN.test(text) ? null : sentence;
  const parsed = parseDataWhat(text);
  return 'error' in parsed ? parsed.error : null;
};

/** A `--screen` value in the data step form, `step:...`, good or not. */
export const isDataStepScreen = (text: string): boolean => text.startsWith('step:');

export const dataWhatText = (what: DataWhat): string => (what.kind === 'step' ? `step:${what.step}` : what.kind === 'part' ? `part:${what.id}` : what.kind);

// ---- whiteboard targets (playbook C.3, whiteboard technical AD-26 "Close-ups and areas") ----

/** The five whiteboard targets, every id already checked against `BOARD_ID_PATTERN` and every number finite and in range. */
export type BoardWhat =
  | { kind: 'page'; id: string }
  | { kind: 'section'; id: string }
  | { kind: 'item'; id: string }
  | { kind: 'items'; ids: string[] }
  | { kind: 'region'; page: string; x: number; y: number; w: number; h: number };

export const LOOK_BOARD_TARGETS = `Use page:<id>, section:<id>, item:<id>, items:<id>,<id> (up to ${BOARD_ANCHOR_IDS_MAX}) or region:<page id>:<x>,<y>,<w>,<h>.`;
export const LOOK_BOARD_REGION_SENTENCE = `region needs a board page id and four plain numbers: x and y from -${BOARD_COORD_MAX.toLocaleString('en-US')} to ${BOARD_COORD_MAX.toLocaleString('en-US')}, w and h above 0 up to ${(BOARD_COORD_MAX * 2).toLocaleString('en-US')}, such as region:pg_main:0,0,800,600.`;
export const LOOK_BOARD_IDS_SENTENCE = `items: takes up to ${BOARD_ANCHOR_IDS_MAX} item ids separated by commas, such as items:st_a,st_b.`;
export const LOOK_BOARD_ID_SENTENCE = 'A board id is letters, digits, _ and - only, up to 64 characters.';
export const LOOK_BOARD_OPTIONS = '--size, --width, --from, --element and --frames are for a page or a canvas. A whiteboard takes only --scheme light or dark.';
export const LOOK_BOARD_NO_BOARD_PAGE = 'This whiteboard has no board pages yet, so there is nothing to picture.';
/** A design look target on a whiteboard (a screen id, a row, a flow, the wall, a bare `page`). */
export const lookBoardNeedsBoardTarget = (): string => `A whiteboard has board pages, not screens, rows or a wall. ${LOOK_BOARD_TARGETS}`;

/** The most text a whiteboard target may have: 50 ids of 64 characters, their commas and a prefix. */
const BOARD_TARGET_TEXT_MAX = BOARD_ANCHOR_IDS_MAX * 65 + 16;
const BOARD_WORD = /^(?:page|section|items?|region):/;
const BOARD_COORD_TEXT = /^-?\d{1,8}(?:\.\d{1,6})?$/;

/** Agent text echoed back: only plain characters stay, so no control or bidi character comes through. */
const plainEcho = (text: string): string => {
  const flat = text.replace(/[^A-Za-z0-9_:,.\-]/g, '?');
  return `"${flat.length > 60 ? `${flat.slice(0, 59)}…` : flat}"`;
};

const notABoardTarget = (text: string): string => `${plainEcho(text)} isn't a whiteboard look target. ${LOOK_BOARD_TARGETS}`;

/** `region:<page id>:<x>,<y>,<w>,<h>` and the other four, strictly: anything off the grammar answers a sentence, never a throw. */
export const parseBoardWhat = (text: string): BoardWhat | { error: string } => {
  if (typeof text !== 'string' || text.length > BOARD_TARGET_TEXT_MAX || !BOARD_WORD.test(text)) return { error: notABoardTarget(String(text).slice(0, 80)) };
  const colon = text.indexOf(':');
  const word = text.slice(0, colon);
  const rest = text.slice(colon + 1);
  if (word === 'page' || word === 'section' || word === 'item') {
    return BOARD_ID_PATTERN.test(rest) ? { kind: word, id: rest } : { error: `${notABoardTarget(text)} ${LOOK_BOARD_ID_SENTENCE}` };
  }
  if (word === 'items') {
    const ids = rest.split(',');
    if (ids.length > BOARD_ANCHOR_IDS_MAX) return { error: LOOK_BOARD_IDS_SENTENCE };
    if (!ids.every((id) => BOARD_ID_PATTERN.test(id))) return { error: `${notABoardTarget(text)} ${LOOK_BOARD_ID_SENTENCE}` };
    return { kind: 'items', ids: [...new Set(ids)] };
  }
  const parts = rest.split(':');
  const numbers = parts[1]?.split(',') ?? [];
  const page = parts[0] ?? '';
  if (parts.length !== 2 || !BOARD_ID_PATTERN.test(page) || numbers.length !== 4 || !numbers.every((one) => BOARD_COORD_TEXT.test(one))) return { error: LOOK_BOARD_REGION_SENTENCE };
  const [x = NaN, y = NaN, w = NaN, h = NaN] = numbers.map(Number);
  const inside = (value: number): boolean => Number.isFinite(value) && Math.abs(value) <= BOARD_COORD_MAX;
  const size = (value: number): boolean => Number.isFinite(value) && value > 0 && value <= BOARD_COORD_MAX * 2;
  if (!inside(x) || !inside(y) || !size(w) || !size(h)) return { error: LOOK_BOARD_REGION_SENTENCE };
  return { kind: 'region', page, x, y, w, h };
};

/** `items:` of many ids as its first five and a count, for a sentence (the target itself stays whole). */
export const boardWhatShort = (what: BoardWhat): string =>
  what.kind === 'items' && what.ids.length > 5 ? `items:${what.ids.slice(0, 5).join(',')} (and ${what.ids.length - 5} more)` : boardWhatText(what);

/** A call asked for more than `LOOK_PICTURES_MAX` pictures: which targets lost some. A whiteboard has no --from. */
export const lookBoardCapSentence = (texts: readonly string[]): string => `Showing ${LOOK_PICTURES_MAX} pictures. Not pictured: ${nameList(texts)}. Look at them in another call.`;

/** A whiteboard target as the agent wrote it (canonical), for file names and the words of a picture. */
export const boardWhatText = (what: BoardWhat): string =>
  what.kind === 'items' ? `items:${what.ids.join(',')}` : what.kind === 'region' ? `region:${what.page}:${what.x},${what.y},${what.w},${what.h}` : `${what.kind}:${what.id}`;

export const SYSTEM_LOOK_AREAS: readonly SystemArea[] = Object.freeze(['foundations', 'components', 'patterns', 'brand']);

export type SystemWhat = { kind: 'area'; area: SystemArea } | { kind: 'entry'; area: SystemArea; id: string } | { kind: 'screen'; id: string };

const notATarget = (text: string): string => `${quoted(text)} isn't a look target. Use a screen id, row:<name>, flow:<name>, wall, wall:<id>, page or open.`;
const notASystemTarget = (text: string): string => `${quoted(text)} isn't a look target for a design system. Use foundations, components, patterns or brand, <area>/<entry id>, or screen:<id>.`;

/**
 * One design target. `wall` (the first wall), `wall:<id>` (AD-C4, one wall) and `open` are words of the
 * grammar; a screen with one of those ids is reached with `screen:<id>`. `page` is a word on a page and a
 * screen id on a canvas (the resolver decides).
 */
export const parseDesignWhat = (text: string): DesignWhat | { error: string } => {
  if (text === 'wall') return { kind: 'wall' };
  if (text === 'open') return { kind: 'open' };
  if (text === 'page') return { kind: 'page' };
  if (text.startsWith('wall:')) {
    const id = text.slice('wall:'.length);
    return SCREEN_ID_PATTERN.test(id) ? { kind: 'wall', id } : { error: LOOK_WALL_ID_SENTENCE };
  }
  if (BOARD_WORD.test(text)) {
    const board = parseBoardWhat(text);
    return 'error' in board ? board : { kind: 'board', what: board };
  }
  if (DATA_WORD.test(text)) {
    const data = parseDataWhat(text);
    return 'error' in data ? data : { kind: 'data', what: data };
  }
  for (const mark of ['row', 'flow'] as const) {
    if (!text.startsWith(`${mark}:`)) continue;
    const name = text.slice(mark.length + 1);
    if (name.trim() === '' || name.length > FLOW_NAME_MAX || CONTROL.test(name)) return { error: `${mark}: needs the ${mark} name from design.json, up to ${FLOW_NAME_MAX} characters.` };
    return { kind: 'mark', mark, name };
  }
  const id = text.startsWith('screen:') ? text.slice('screen:'.length) : text;
  if (SCREEN_ID_PATTERN.test(id)) return { kind: 'screen', id };
  return { error: notATarget(text) };
};

export const parseSystemWhat = (text: string): SystemWhat | { error: string } => {
  if ((SYSTEM_LOOK_AREAS as readonly string[]).includes(text)) return { kind: 'area', area: text as SystemArea };
  if (text.startsWith('screen:')) {
    const id = text.slice('screen:'.length);
    return SYSTEM_ENTRY_ID_PATTERN.test(id) ? { kind: 'screen', id } : { error: notASystemTarget(text) };
  }
  const slash = text.indexOf('/');
  if (slash > 0) {
    const area = text.slice(0, slash);
    const id = text.slice(slash + 1);
    if ((SYSTEM_LOOK_AREAS as readonly string[]).includes(area) && SYSTEM_ENTRY_ID_PATTERN.test(id)) return { kind: 'entry', area: area as SystemArea, id };
  }
  return { error: notASystemTarget(text) };
};

// ---- file names ----

const NAME_PART_MAX = 40;

/** Lower-case ASCII letters, digits and single hyphens, at most 40 characters; '' becomes `x`. */
export const reduceName = (text: string, max: number = NAME_PART_MAX): string => {
  const reduced = text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
  return reduced === '' ? 'x' : reduced;
};

/**
 * File names for one run: every part reduced, joined with hyphens, `.png` added, a counter (`-2`, `-3`)
 * on a clash. The names are lower case, so two can't differ only by case (Windows, macOS).
 */
export const createNamer = (): ((parts: readonly string[]) => string) => {
  const taken = new Set<string>();
  return (parts) => {
    const stem = parts.map((part) => reduceName(part)).join('-');
    let name = `${stem}.png`;
    for (let n = 2; taken.has(name); n += 1) name = `${stem}-${n}.png`;
    taken.add(name);
    return name;
  };
};

// ---- the plan for one design ----

export type LookOptions = {
  size: string | null;
  width: number | null;
  from: number | null;
  element: string | null;
  frames: number[] | null;
  scheme: LookScheme | null;
};

export const NO_LOOK_OPTIONS: LookOptions = Object.freeze({ size: null, width: null, from: null, element: null, frames: null, scheme: null });

/** One screen (or the page) at one viewport: tiles, an element close up, or animation frames. */
export type ViewJob = {
  kind: 'view';
  /** What the text calls it: the screen id, or `page`. */
  target: string;
  file: string;
  screen: string | null;
  /** The size it is drawn at (`--width` already applied). */
  viewport: Viewport;
};

/** A row or a flow as the wall shows it: its boards side by side at the row's viewport. */
export type RowJob = {
  kind: 'row';
  mark: 'row' | 'flow';
  name: string;
  viewport: Viewport;
  members: { id: string; title: string; file: string }[];
};

/** A wall as the user sees it: `id` absent is the first wall (`wall`), present is `wall:<id>`. */
export type WallJob = { kind: 'wall'; id?: string };

export type LookJob = ViewJob | RowJob | WallJob;

/** What the user has open now, from view.json (`dc read`'s source); null when nothing fresh is open. */
export type OpenHint = { slug: string; screen: string | null; viewport: string | null };

export type DesignLookPlan = { ok: true; jobs: LookJob[]; notes: string[] } | { ok: false; message: string };

const viewportsOfScreen = (design: DesignJson, screen: Screen): Viewport[] =>
  screen.viewports === undefined ? [...design.viewports] : design.viewports.filter((viewport) => screen.viewports?.includes(viewport.id));

const usesViewOptions = (options: LookOptions): boolean =>
  options.size !== null || options.width !== null || options.from !== null || options.element !== null || options.frames !== null;

/**
 * The views for one design: each target resolved against the parsed design.json, `--size` and `--width`
 * applied, repeats dropped. Any unknown target or size refuses the whole call with one sentence, before
 * anything is drawn. `targets` empty means the default: `page` for a page, `wall` for a canvas.
 * `walls` is the canvas's walls with the user's arrangement (the agent's alone when not given).
 */
export const planDesignLook = (input: { slug: string; design: DesignJson; targets: readonly DesignWhat[]; options: LookOptions; open: OpenHint | null; walls?: WallsResolution }): DesignLookPlan => {
  const { design, options } = input;
  const isPage = design.kind === 'page';
  const targets: DesignWhat[] = input.targets.length === 0 ? [isPage ? { kind: 'page' } : { kind: 'wall' }] : [...input.targets];
  if (targets.length > LOOK_TARGETS_MAX) return { ok: false, message: LOOK_TOO_MANY_TARGETS };
  const screenIds = design.screens.map((screen) => screen.id);
  const notes: string[] = [];
  const jobs: LookJob[] = [];
  const seen = new Set<string>();
  const push = (key: string, job: LookJob): void => {
    if (seen.has(key)) return;
    seen.add(key);
    jobs.push(job);
  };

  if (options.size !== null && !design.viewports.some((viewport) => viewport.id === options.size)) {
    return { ok: false, message: `No viewport ${quoted(options.size)}. Viewports: ${nameList(design.viewports.map((viewport) => viewport.id))}.` };
  }
  const sized = (viewport: Viewport): Viewport => (options.width === null ? viewport : { ...viewport, width: options.width });

  /** A screen (or the page) at the viewports it shows, or at `only` when the user has one open. */
  const addView = (target: string, file: string, screen: string | null, shown: readonly Viewport[], only: string | null): string | null => {
    let chosen = [...shown];
    if (options.size !== null) {
      chosen = shown.filter((viewport) => viewport.id === options.size);
      if (chosen.length === 0) return `${target} isn't shown at ${options.size}. Its viewports: ${nameList(shown.map((viewport) => viewport.id))}.`;
    } else if (only !== null && shown.some((viewport) => viewport.id === only)) {
      chosen = shown.filter((viewport) => viewport.id === only);
    }
    for (const viewport of chosen) push(`view|${target}|${viewport.id}`, { kind: 'view', target, file, screen, viewport: sized(viewport) });
    return null;
  };
  const addScreen = (id: string, only: string | null): string | null => {
    const screen = design.screens.find((candidate) => candidate.id === id);
    if (screen === undefined) return noScreenSentence(id, screenIds);
    return addView(screen.id, screen.file, screen.id, viewportsOfScreen(design, screen), only);
  };

  for (const what of targets) {
    let refusal: string | null = null;
    switch (what.kind) {
      case 'board':
        refusal = `${plainEcho(boardWhatText(what.what))} is for a whiteboard, and this is a ${isPage ? 'page' : 'canvas'}. ${isPage ? 'Use page or open.' : 'Use a screen id, row:<name>, flow:<name>, wall or open.'}`;
        break;
      case 'data':
        refusal = `${plainEcho(dataWhatText(what.what))} is for a data page, and this is a ${isPage ? 'page' : 'canvas'}. ${isPage ? 'Use page or open.' : 'Use a screen id, row:<name>, flow:<name>, wall or open.'}`;
        break;
      case 'page':
        // On a canvas `page` is a screen id like any other.
        refusal = isPage ? addView('page', 'index.html', null, design.viewports, null) : addScreen('page', null);
        break;
      case 'screen':
        refusal = isPage ? `${quoted(what.id)} isn't a look target for a page. Use page or open.` : addScreen(what.id, null);
        break;
      case 'wall': {
        if (isPage) {
          refusal = 'A page has no wall. Use page or open.';
          break;
        }
        if (what.id === undefined) {
          push('wall', { kind: 'wall' });
          break;
        }
        const walls = (input.walls ?? resolveWalls(design, null)).walls;
        const wall = walls.find((candidate) => candidate.id === what.id);
        if (wall === undefined) refusal = `No wall ${quoted(what.id)}. Walls: ${nameList(walls.map((candidate) => candidate.id))}.`;
        else push(`wall:${wall.id}`, { kind: 'wall', id: wall.id });
        break;
      }
      case 'open': {
        const open = input.open;
        if (open === null || open.slug !== input.slug) {
          refusal = `The user doesn't have ${input.slug} open now. Name what to look at instead.`;
          break;
        }
        if (isPage) refusal = addView('page', 'index.html', null, design.viewports, open.viewport);
        else if (open.screen !== null && screenIds.includes(open.screen)) refusal = addScreen(open.screen, open.viewport);
        else push('wall', { kind: 'wall' });
        break;
      }
      case 'mark': {
        if (isPage) {
          refusal = `A page has no ${what.mark}s. Use page or open.`;
          break;
        }
        const groups = what.mark === 'flow' ? flowGroups(design.screens).map((group) => ({ name: group.name, members: group.steps })) : rowMarkGroups(design.screens).map((group) => ({ name: group.name, members: group.members }));
        const group = groups.find((candidate) => candidate.name === what.name);
        if (group === undefined) {
          const names = groups.map((candidate) => candidate.name);
          refusal = names.length === 0 ? `This canvas has no ${what.mark}s.` : `No ${what.mark} ${quoted(what.name)}. ${what.mark === 'flow' ? 'Flows' : 'Rows'}: ${nameList(names.map((name) => quoted(name)))}.`;
          break;
        }
        const viewport = pickViewport(sharedViewports(group.members, design.viewports), undefined);
        if (viewport === null) {
          refusal = `The screens of ${what.mark} ${quoted(what.name)} share no viewport, so it isn't drawn as one ${what.mark}.`;
          break;
        }
        push(`mark|${what.mark}|${what.name}`, { kind: 'row', mark: what.mark, name: what.name, viewport, members: group.members.map((member) => ({ id: member.id, title: member.title, file: member.file })) });
        break;
      }
    }
    if (refusal !== null) return { ok: false, message: refusal };
  }

  if (usesViewOptions(options)) {
    const views = jobs.filter((job) => job.kind === 'view').length;
    if (views === 0) return { ok: false, message: LOOK_OPTIONS_FOR_VIEWS };
    if (views < jobs.length) notes.push(LOOK_OPTIONS_FOR_VIEWS);
  }
  return { ok: true, jobs, notes };
};
