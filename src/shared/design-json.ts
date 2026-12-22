// The design.json contract (docs/SPEC.md §6.2–§6.4): pure parse, normalise and merge.
//
// design.json is written by the user's chat agent, so it is untrusted input. Reading is
// tolerant: invalid agent fields are dropped with a `DesignWarning`, never fatal; unknown
// top-level keys are preserved (`extra`). Writing never re-serialises the normalised view —
// `mergeServiceFields` patches only the service-owned keys into the agent's raw object, so
// whatever the agent wrote (even fields this version cannot read) survives a service write.

import {
  AGENT_NOTES_MAX,
  ANCHOR_HTML_MAX,
  ANCHOR_SELECTOR_MAX,
  ANCHOR_TEXT_MAX,
  BRIDGE_COORD_MAX,
  BRIEF_MAX,
  COMMENT_BODY_MAX,
  COMMENT_ID_PATTERN,
  COMMENTS_MAX,
  DESIGN_JSON_VERSION,
  DIRECTION_NAME_MAX,
  FLOW_NAME_MAX,
  FLOW_STEPS_MAX,
  FLOW_STEPS_MIN,
  FOLDER_NAME_MAX,
  FOLDER_REQUEST_NAMES_MAX,
  PRESET_ID_PATTERN,
  NOTE_TEXT_MAX,
  PROJECT_DIRECTORY_MAX,
  ROW_COLUMNS_MAX,
  ROW_SCREENS_MAX,
  ROW_SCREENS_MIN,
  SCREEN_DESCRIPTION_MAX,
  SCREEN_ID_PATTERN,
  SCREENS_MAX,
  SECTION_TITLE_MAX,
  SESSION_ID_MAX,
  STATE_JSON_VERSION,
  STICKY_TEXT_MAX,
  TITLE_MAX,
  TWEAK_CHOICE_LABEL_MAX,
  TWEAK_CHOICE_VALUE_PATTERN,
  TWEAK_CHOICES_MAX,
  TWEAK_CHOICES_MIN,
  TWEAK_LABEL_MAX,
  TWEAK_NUMBER_ABS_MAX,
  TWEAK_UNIT_PATTERN,
  TWEAK_VAR_PATTERN,
  TWEAKS_MAX,
  SYSTEM_CHOICE_VALUE_MAX,
  SYSTEM_ID_PATTERN,
  VIEWPORT_HEIGHT_MAX,
  VIEWPORT_HEIGHT_MIN,
  VIEWPORT_ID_PATTERN,
  VIEWPORT_LABEL_MAX,
  VIEWPORT_WIDTH_MAX,
  VIEWPORT_WIDTH_MIN,
  VIEWPORTS_MAX,
  WALL_NAME_MAX,
  WALLS_MAX,
  WORLD_HALF,
} from './limits.ts';
import { isBalancedQuotes } from './tokens-css.ts';
import type {
  AgentNote,
  AgentOwnedField,
  AgentWall,
  Comment,
  CommentAnchor,
  CommentStatus,
  DesignJson,
  DesignKind,
  DesignSystemStatus,
  DesignWarning,
  DirectionLetter,
  DirectionMark,
  FlowProblem,
  FolderRequest,
  IsoDate,
  JsonObject,
  JsonValue,
  NoteSize,
  PaperOrientation,
  PaperSize,
  Rect,
  RelPoint,
  RowProblem,
  Screen,
  ServiceOwnedField,
  ServiceState,
  StickyColor,
  SystemChoiceProblem,
  Tweak,
  TweakChoice,
  TweakNumber,
  Viewport,
  ViewportKind,
} from './types.ts';

export const DESIGN_SCHEMA = 'design-chamber/design@1';
/** The page entry file; the agent may not change it. */
export const ENTRY_FILE = 'index.html';
export const DESIGN_JSON_FILE = 'design.json';

export const VIEWPORT_LAPTOP: Readonly<Viewport> = Object.freeze({ id: 'laptop', label: 'Laptop', width: 1280, height: 800 });
export const VIEWPORT_PHONE: Readonly<Viewport> = Object.freeze({ id: 'phone', label: 'Phone', width: 390, height: 844 });

/** Canvas: Laptop + Phone. Page: Laptop (BRIEF defaults, SPEC §6.2). Fresh copies. */
export const defaultViewports = (kind: DesignKind): Viewport[] =>
  kind === 'canvas' ? [{ ...VIEWPORT_LAPTOP }, { ...VIEWPORT_PHONE }] : [{ ...VIEWPORT_LAPTOP }];

export const SERVICE_OWNED_FIELDS: readonly ServiceOwnedField[] = [
  'version', 'kind', 'created', 'brief', 'sessionId', 'projectDirectory', 'preset', 'entry', 'comments',
];
export const AGENT_OWNED_FIELDS: readonly AgentOwnedField[] = ['title', 'updated', 'viewports', 'screens', 'designSystem', 'tweaks', 'systemChoice', 'folderRequest', 'walls', 'notes'];

/**
 * Canonical key order for files the service creates. `systemChoice` (Phase 2.5 §2.7) follows `tweaks`; `folderRequest`
 * (Phase 2.6 AD-16) follows it; `walls` and `notes` (Phase 4 AD-C4, AD-C6) follow that. The service never creates the
 * last four, so a new design's bytes are unchanged.
 */
const CANONICAL_ORDER: readonly (keyof DesignJson)[] = [
  'version', 'kind', 'title', 'created', 'updated', 'brief', 'sessionId', 'projectDirectory', 'preset', 'entry',
  'viewports', 'screens', 'designSystem', 'tweaks', 'systemChoice', 'folderRequest', 'walls', 'notes', 'comments',
];
const KNOWN_FIELDS: ReadonlySet<string> = new Set<string>(CANONICAL_ORDER);
const COMMENT_STATUSES: readonly CommentStatus[] = ['open', 'sent', 'resolved'];

/** The canvas screen file for a screen id. */
export const screenFileOf = (screenId: string): string => `screens/${screenId}.html`;

// ---- small guards ----

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (record: Rec, key: string): boolean => Object.hasOwn(record, key);
const isFiniteNum = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= BRIDGE_COORD_MAX;
const isIntIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
/**
 * The one place the old kind name lives: `"artifact"` (written before pages were renamed)
 * reads as `"page"`. Anything else that is not a kind is `null`. The writer always writes `"page"`.
 */
export const normalizeKind = (value: unknown): DesignKind | null => {
  if (value === 'page' || value === 'canvas') return value;
  if (value === 'artifact') return 'page';
  return null;
};

/** An ISO-8601-looking timestamp that `Date.parse` accepts. */
export const isIsoDate = (value: unknown): value is IsoDate =>
  typeof value === 'string' && value.length <= 40 && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));

const nonEmpty = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= max ? trimmed : null;
};

type WarningData = NonNullable<DesignWarning['data']>;

class Warnings {
  readonly list: DesignWarning[] = [];
  /** `data` only when given, so every warning without facts keeps today's exact shape. */
  add(code: string, field: string | undefined, message: string, data?: WarningData): void {
    this.list.push({ code, ...(field === undefined ? {} : { field }), message, ...(data === undefined ? {} : { data }) });
  }
}

// ---- element parsers (exported: routes validate request bodies with them) ----

const parseRect = (value: unknown): Rect | null =>
  isRec(value) && isFiniteNum(value.x) && isFiniteNum(value.y) && isFiniteNum(value.w) && isFiniteNum(value.h) && value.w >= 0 && value.h >= 0
    ? { x: value.x, y: value.y, w: value.w, h: value.h }
    : null;

const parseRelPoint = (value: unknown): RelPoint | null =>
  isRec(value) && isFiniteNum(value.x) && isFiniteNum(value.y) && value.x >= 0 && value.x <= 1 && value.y >= 0 && value.y <= 1
    ? { x: value.x, y: value.y }
    : null;

export const parseCommentAnchor = (value: unknown): CommentAnchor | null => {
  if (!isRec(value)) return null;
  const { selector, text, html } = value;
  if (typeof selector !== 'string' || selector.length < 1 || selector.length > ANCHOR_SELECTOR_MAX) return null;
  if (typeof text !== 'string' || text.length > ANCHOR_TEXT_MAX) return null;
  if (typeof html !== 'string' || html.length > ANCHOR_HTML_MAX) return null;
  const rect = parseRect(value.rect);
  const point = parseRelPoint(value.point);
  if (!rect || !point) return null;
  return { selector, text, html, rect, point };
};

export const parseComment = (value: unknown): Comment | null => {
  if (!isRec(value)) return null;
  const { id, screen, viewport, body, status, created } = value;
  if (typeof id !== 'string' || !COMMENT_ID_PATTERN.test(id)) return null;
  if (screen !== null && (typeof screen !== 'string' || !SCREEN_ID_PATTERN.test(screen))) return null;
  if (typeof viewport !== 'string' || !VIEWPORT_ID_PATTERN.test(viewport)) return null;
  if (typeof body !== 'string' || body.trim().length < 1 || body.length > COMMENT_BODY_MAX) return null;
  if (!COMMENT_STATUSES.includes(status as CommentStatus)) return null;
  if (!isIsoDate(created)) return null;
  const anchor = parseCommentAnchor(value.anchor);
  if (!anchor) return null;
  const sentAt = value.sentAt === undefined || value.sentAt === null ? null : isIsoDate(value.sentAt) ? value.sentAt : undefined;
  const sentVersion =
    value.sentVersion === undefined || value.sentVersion === null ? null : isIntIn(value.sentVersion, 1, Number.MAX_SAFE_INTEGER) ? value.sentVersion : undefined;
  if (sentAt === undefined || sentVersion === undefined) return null;
  return { id, screen, viewport, anchor, body, status: status as CommentStatus, created, sentAt, sentVersion };
};

const parseViewport = (value: unknown, index: number, warnings: Warnings): Viewport | null => {
  const field = `viewports[${index}]`;
  if (!isRec(value) || typeof value.id !== 'string' || !VIEWPORT_ID_PATTERN.test(value.id)) {
    warnings.add('invalid-viewport', field, `Viewport ${index + 1} has no valid id (letters, digits, - or _), so it is not shown.`);
    return null;
  }
  const { id } = value;
  if (!isIntIn(value.width, VIEWPORT_WIDTH_MIN, VIEWPORT_WIDTH_MAX) || !isIntIn(value.height, VIEWPORT_HEIGHT_MIN, VIEWPORT_HEIGHT_MAX)) {
    warnings.add(
      'invalid-viewport',
      field,
      `Viewport "${id}" needs a whole-number width ${VIEWPORT_WIDTH_MIN}–${VIEWPORT_WIDTH_MAX} and height ${VIEWPORT_HEIGHT_MIN}–${VIEWPORT_HEIGHT_MAX}, so it is not shown.`,
    );
    return null;
  }
  let label = nonEmpty(value.label, VIEWPORT_LABEL_MAX);
  if (label === null) {
    if (has(value, 'label')) warnings.add('invalid-viewport-label', `${field}.label`, `Viewport "${id}" has an unusable label; its id is shown instead.`);
    label = id;
  }
  const viewport: Viewport = { id, label, width: value.width, height: value.height };
  readViewportKind(value, viewport, field, warnings);
  return viewport;
};

const VIEWPORT_KINDS: readonly ViewportKind[] = ['fixed', 'responsive', 'print'];
const PAPER_SIZES: readonly PaperSize[] = ['letter', 'a4'];
const PAPER_ORIENTATIONS: readonly PaperOrientation[] = ['portrait', 'landscape'];

/**
 * Phase 4 sizes (library and canvas AD-C7): `kind`, and for a print size `paper` and
 * `orientation`. Each key is set only when the agent wrote a usable value, so a viewport without
 * them reads exactly as before. A bad value is dropped with a warning and the size stays fixed.
 */
const readViewportKind = (value: Rec, viewport: Viewport, field: string, warnings: Warnings): void => {
  const { id } = viewport;
  if (has(value, 'kind')) {
    const kind = VIEWPORT_KINDS.find((one) => one === value.kind);
    if (kind === undefined) warnings.add('invalid-viewport-kind', `${field}.kind`, `Viewport "${id}" has a kind Design Chamber can't read (fixed, responsive or print), so it shows as a fixed size.`);
    else viewport.kind = kind;
  }
  const print = viewport.kind === 'print';
  if (has(value, 'paper')) {
    const paper = PAPER_SIZES.find((one) => one === value.paper);
    if (!print || paper === undefined) warnings.add('invalid-viewport-paper', `${field}.paper`, `Viewport "${id}" has a paper size that is ignored: it needs kind "print" and letter or a4.`);
    else viewport.paper = paper;
  }
  if (has(value, 'orientation')) {
    const orientation = PAPER_ORIENTATIONS.find((one) => one === value.orientation);
    if (!print || orientation === undefined) warnings.add('invalid-viewport-orientation', `${field}.orientation`, `Viewport "${id}" has an orientation that is ignored: it needs kind "print" and portrait or landscape.`);
    else viewport.orientation = orientation;
  }
};

const normalizeFilePath = (value: string): string => value.replace(/\\/g, '/').replace(/^(\.\/)+/, '');

const parseScreen = (value: unknown, index: number, viewportIds: ReadonlySet<string>, warnings: Warnings): Screen | null => {
  const field = `screens[${index}]`;
  if (!isRec(value) || typeof value.id !== 'string' || !SCREEN_ID_PATTERN.test(value.id)) {
    warnings.add('invalid-screen', field, `Screen ${index + 1} has no valid id (lower-case letters, digits and -), so it is not shown.`);
    return null;
  }
  const { id } = value;
  const file = screenFileOf(id);
  if (has(value, 'file') && (typeof value.file !== 'string' || normalizeFilePath(value.file) !== file)) {
    warnings.add('invalid-screen-file', `${field}.file`, `Screen "${id}" must live in ${file}, so it is not shown.`);
    return null;
  }
  let title = nonEmpty(value.title, TITLE_MAX);
  if (title === null) {
    if (has(value, 'title')) warnings.add('invalid-screen-title', `${field}.title`, `Screen "${id}" has an unusable title; its id is shown instead.`);
    title = id;
  }
  const screen: Screen = { id, title, file };
  if (has(value, 'viewports')) {
    if (!Array.isArray(value.viewports)) {
      warnings.add('invalid-screen-viewports', `${field}.viewports`, `Screen "${id}" lists its viewports wrongly, so it shows at every viewport.`);
    } else {
      const known = value.viewports.filter((v): v is string => typeof v === 'string' && viewportIds.has(v));
      const unique = [...new Set(known)];
      if (unique.length !== value.viewports.length) {
        warnings.add('unknown-screen-viewport', `${field}.viewports`, `Screen "${id}" names viewports this design does not have; those are skipped.`);
      }
      if (unique.length > 0) screen.viewports = unique;
    }
  }
  if (has(value, 'description')) {
    if (typeof value.description === 'string' && value.description.length <= SCREEN_DESCRIPTION_MAX) {
      screen.description = value.description;
    } else {
      warnings.add('invalid-screen-description', `${field}.description`, `Screen "${id}" has a description over ${SCREEN_DESCRIPTION_MAX} characters; it is not shown.`);
    }
  }
  if (has(value, 'direction')) {
    const mark = parseDirectionMark(value.direction, id);
    if (mark === null) {
      warnings.add('invalid-direction', `${field}.direction`, `Screen "${id}" has a direction mark Design Chamber can't read, so it shows as a normal screen.`);
    } else {
      screen.direction = mark;
    }
  }
  // `null` is the agent saying "none" (flow rows A11): no mark, no warning.
  if (has(value, 'flow') && value.flow !== null) {
    const name = parseFlowName(value.flow);
    if (name === null) {
      warnings.add(FLOW_WARNING_CODES.invalid, `${field}.flow`, flowProblemSentence('invalid', { screen: id }), { screen: id });
    } else {
      screen.flow = { key: flowKeyOf(name), name };
    }
  }
  // Read like a flow name (row marks T2). `rowColumns` is read later, only for a kept member (§2.4).
  if (has(value, 'row') && value.row !== null) {
    const name = parseFlowName(value.row);
    if (name === null) {
      warnings.add(ROW_WARNING_CODES.invalid, `${field}.row`, rowProblemSentence('invalid', { screen: id }), { screen: id });
    } else {
      screen.row = { key: flowKeyOf(name), name };
    }
  }
  // Phase 4 walls (AD-C4): only the id's shape is read here; a wall the design does not list is
  // the wall resolver's `unknown-wall` (the screen goes to the first wall). `null` means none.
  if (has(value, 'wall') && value.wall !== null) {
    if (typeof value.wall === 'string' && SCREEN_ID_PATTERN.test(value.wall)) screen.wall = value.wall;
    else warnings.add('invalid-screen-wall', `${field}.wall`, `Screen "${id}" names a wall Design Chamber can't read, so it shows on the first wall.`);
  }
  return screen;
};

// ---- Flow marks (documentation/specs/flow-rows-technical.md §2) ----

/**
 * Characters a flow name may never hold: C0, DEL and C1 controls; the soft hyphen; the combining
 * grapheme joiner; the Arabic letter mark; the Mongolian vowel separator; the zero-width space,
 * joiners and the LRM/RLM marks; the line and paragraph separators, the bidi embeddings and
 * overrides; the word joiner, invisible operators, bidi isolates and deprecated format characters;
 * the Hangul filler; the variation selectors; the BOM (zero-width no-break space); the halfwidth
 * Hangul filler; the interlinear annotation characters; and the tag characters. Written as escapes
 * on purpose: a raw one here would be invisible in review. A name with any of these is refused, not
 * cleaned, so two flows can never look alike and a name can never reorder the text around it. The
 * `u` flag puts the tag range (above the BMP) in the class; `.test` stays stateless (no `g` flag).
 */
export const FLOW_NAME_FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]/u;

/**
 * A flow name's display form, or `null` when the value is not one: a string, trimmed, every
 * whitespace run collapsed to one space, 1..`FLOW_NAME_MAX` long, with no `FLOW_NAME_FORBIDDEN`
 * character anywhere (checked before trimming, so a trailing newline is refused too).
 */
export const parseFlowName = (value: unknown): string | null => {
  if (typeof value !== 'string' || FLOW_NAME_FORBIDDEN.test(value)) return null;
  const name = value.trim().replace(/\s+/g, ' ');
  return name.length >= 1 && name.length <= FLOW_NAME_MAX ? name : null;
};

/** The key steps group by: case and Unicode composition ignored (no locale, so every machine agrees). */
export const flowKeyOf = (name: string): string => name.normalize('NFC').toLowerCase();

/** The design's viewports, in design order, that every screen shows (`screen.viewports` absent = all). */
export const sharedViewports = (screens: readonly Pick<Screen, 'viewports'>[], viewports: readonly Viewport[]): Viewport[] =>
  viewports.filter((viewport) => screens.every((screen) => screen.viewports === undefined || screen.viewports.includes(viewport.id)));

/** The flows of a screen list by key: groups in order of first appearance, steps in list order. */
export const flowGroups = (screens: readonly Screen[]): { key: string; name: string; steps: Screen[] }[] => {
  const groups = new Map<string, { key: string; name: string; steps: Screen[] }>();
  for (const screen of screens) {
    const mark = screen.flow;
    if (mark === undefined) continue;
    const group = groups.get(mark.key);
    if (group === undefined) groups.set(mark.key, { key: mark.key, name: mark.name, steps: [screen] });
    else group.steps.push(screen);
  }
  return [...groups.values()];
};

/** The design.json warning code of each flow problem (the check maps them back with `flowProblemOf`). */
export const FLOW_WARNING_CODES: Readonly<Record<FlowProblem, string>> = Object.freeze({
  invalid: 'invalid-flow',
  'single-step': 'flow-single-step',
  'too-long': 'flow-too-long',
  'on-direction': 'flow-on-direction',
  split: 'flow-split',
  'no-shared-size': 'flow-no-shared-size',
  paused: 'flow-paused',
});

const FLOW_PROBLEM_BY_CODE: ReadonlyMap<string, FlowProblem> = new Map(
  // Safe: the keys of FLOW_WARNING_CODES are exactly the FlowProblem union (its Record type).
  (Object.entries(FLOW_WARNING_CODES) as [FlowProblem, string][]).map(([problem, code]) => [code, problem]),
);

/** The flow problem a warning code names, or `null` for any other code. */
export const flowProblemOf = (code: string): FlowProblem | null => FLOW_PROBLEM_BY_CODE.get(code) ?? null;

/**
 * The plain sentence for a flow problem, shared by the design-warnings band and the check so both
 * say the same words. A `"` in the name becomes `'` (the name sits inside quotes); a missing fact
 * reads as `?`.
 */
export const flowProblemSentence = (problem: FlowProblem, facts: WarningData): string => {
  const screen = facts.screen ?? '?';
  const name = facts.name === undefined ? '?' : facts.name.replace(/"/g, "'");
  const count = facts.count === undefined ? '?' : String(facts.count);
  switch (problem) {
    case 'invalid':
      return `Screen "${screen}" has a flow mark Design Chamber can't read, so it shows as a normal screen.`;
    case 'single-step':
      return `Flow "${name}" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.`;
    case 'too-long':
      return `Flow "${name}" has ${count} steps. Design Chamber shows the first ${FLOW_STEPS_MAX} as the flow and the rest as normal screens.`;
    case 'on-direction':
      return `Screen "${screen}" is a direction, so its flow mark is ignored. Put the flow mark on the original screen only.`;
    case 'split':
      return `The steps of flow "${name}" are not next to each other in screens. The wall draws them together where the first step is.`;
    case 'no-shared-size':
      return `The steps of flow "${name}" have no device size in common, so they show as normal screens.`;
    case 'paused':
      return `Flow "${name}" shows as separate rows while screen "${screen}" has directions. It comes back when the user keeps one.`;
  }
};

// ---- The group rules flows and rows share (row marks T3) ----

type RawById = ReadonlyMap<string, { entry: Rec; index: number }>;

/** The problems both grouped kinds share; each wrapper maps `single` to its own word. */
type GroupProblem = 'single' | 'too-long' | 'no-shared-size' | 'split' | 'paused';

type MarkGroupInput = {
  /** One group, list order, every member already carrying this kind's mark. */
  members: readonly Screen[];
  /** The group's title (its first member's spelling). */
  name: string;
  min: number;
  max: number;
  /** The cut list, after direction validation. */
  screens: readonly Screen[];
  viewports: readonly Viewport[];
  position: ReadonlyMap<string, number>;
  /** Ids of screens that have at least one valid direction. */
  directionRoots: ReadonlySet<string>;
  /** Delete this kind's mark from a screen. */
  drop: (screen: Screen) => void;
  warn: (problem: GroupProblem, at: Screen, facts: WarningData) => void;
};

/**
 * One group's fate under the shared rules: fewer than `min` members drops the group; more than
 * `max` keeps the first `max`; no viewport every kept member shows drops the group. A kept group
 * whose members are not next to each other (a direction row in between does not count) or that
 * holds a screen with directions keeps its marks and gets a note. Answers the kept members, or
 * `null` when the group was dropped. Warnings come in today's flow order.
 */
const settleMarkGroup = (input: MarkGroupInput): Screen[] | null => {
  const { members, name, warn, drop } = input;
  const first = members[0];
  if (first === undefined) return null;
  if (members.length < input.min) {
    warn('single', first, { screen: first.id, name });
    for (const screen of members) drop(screen);
    return null;
  }
  let kept = [...members];
  if (kept.length > input.max) {
    warn('too-long', first, { screen: first.id, name, count: kept.length });
    for (const screen of kept.slice(input.max)) drop(screen);
    kept = kept.slice(0, input.max);
  }
  if (sharedViewports(kept, input.viewports).length === 0) {
    warn('no-shared-size', first, { screen: first.id, name });
    for (const screen of kept) drop(screen);
    return null;
  }
  const keptIds = new Set(kept.map((screen) => screen.id));
  const last = kept[kept.length - 1] ?? first;
  const from = input.position.get(first.id) ?? 0;
  const to = input.position.get(last.id) ?? from;
  // A direction row between two members is drawn with its original, so it does not split the group.
  const split = input.screens.slice(from, to + 1).some((screen) => !keptIds.has(screen.id) && screen.direction === undefined);
  if (split) warn('split', first, { screen: first.id, name });
  const paused = kept.find((screen) => input.directionRoots.has(screen.id));
  if (paused !== undefined) warn('paused', paused, { screen: paused.id, name });
  return kept;
};

/** The list facts `settleMarkGroup` needs, computed once per kind. */
const listFacts = (screens: readonly Screen[]): { position: Map<string, number>; directionRoots: Set<string> } => {
  const position = new Map(screens.map((screen, index) => [screen.id, index]));
  const directionRoots = new Set<string>();
  for (const screen of screens) if (screen.direction !== undefined) directionRoots.add(screen.direction.of);
  return { position, directionRoots };
};

/** A warning's field: `screens[<raw index>].<key>`, or `screens.<key>` when the entry is unknown (unreachable after a parse). */
const markFieldOf = (rawById: RawById, id: string, key: string): string => {
  const raw = rawById.get(id);
  return raw === undefined ? `screens.${key}` : `screens[${raw.index}].${key}`;
};

/**
 * The list-wide flow rules (§2.3), after `validateDirections` so only valid direction marks count.
 * A flow mark stays only on a step of a valid flow: never on a direction, 2..`FLOW_STEPS_MAX`
 * steps (the rest are normal screens), at least one viewport every step shows. Split and paused
 * flows keep their marks and get a note. Every consumer then just groups by key.
 */
const validateFlows = (rawById: RawById, screens: Screen[], viewports: readonly Viewport[], warnings: Warnings): void => {
  const warn = (problem: FlowProblem, at: Screen, facts: WarningData): void => {
    warnings.add(FLOW_WARNING_CODES[problem], markFieldOf(rawById, at.id, 'flow'), flowProblemSentence(problem, facts), facts);
  };

  // 1. A direction is never a step: drop its mark first, so the groups below never count it.
  for (const screen of screens) {
    if (screen.flow === undefined || screen.direction === undefined) continue;
    warn('on-direction', screen, { screen: screen.id, name: screen.flow.name });
    delete screen.flow;
  }

  const { position, directionRoots } = listFacts(screens);
  // 2. Each flow, by key, in order of first appearance. flowGroups takes the name from the first step.
  for (const group of flowGroups(screens)) {
    const steps = settleMarkGroup({
      members: group.steps,
      name: group.name,
      min: FLOW_STEPS_MIN,
      max: FLOW_STEPS_MAX,
      screens,
      viewports,
      position,
      directionRoots,
      drop: (screen) => { delete screen.flow; },
      warn: (problem, at, facts) => warn(problem === 'single' ? 'single-step' : problem, at, facts),
    });
    // Every step carries the row's title (the first step's spelling); the key already matched.
    if (steps !== null) for (const screen of steps) screen.flow = { key: group.key, name: group.name };
  }
};

// ---- Row marks (documentation/specs/row-marks-technical.md §2) ----

/** The row groups of a screen list by key: groups in order of first appearance, members in list order. */
export const rowMarkGroups = (screens: readonly Screen[]): { key: string; name: string; members: Screen[] }[] => {
  const groups = new Map<string, { key: string; name: string; members: Screen[] }>();
  for (const screen of screens) {
    const mark = screen.row;
    if (mark === undefined) continue;
    const group = groups.get(mark.key);
    if (group === undefined) groups.set(mark.key, { key: mark.key, name: mark.name, members: [screen] });
    else group.members.push(screen);
  }
  return [...groups.values()];
};

/** The design.json warning code of each row problem (the check maps them back with `rowProblemOf`). */
export const ROW_WARNING_CODES: Readonly<Record<RowProblem, string>> = Object.freeze({
  invalid: 'invalid-row',
  'single-screen': 'row-single-screen',
  'too-long': 'row-too-long',
  'on-direction': 'row-on-direction',
  'on-flow': 'row-on-flow',
  split: 'row-split',
  'no-shared-size': 'row-no-shared-size',
  paused: 'row-paused',
  columns: 'row-columns',
});

const ROW_PROBLEM_BY_CODE: ReadonlyMap<string, RowProblem> = new Map(
  // Safe: the keys of ROW_WARNING_CODES are exactly the RowProblem union (its Record type).
  (Object.entries(ROW_WARNING_CODES) as [RowProblem, string][]).map(([problem, code]) => [code, problem]),
);

/** The row problem a warning code names, or `null` for any other code. */
export const rowProblemOf = (code: string): RowProblem | null => ROW_PROBLEM_BY_CODE.get(code) ?? null;

/**
 * The plain sentence for a row problem, shared by the design-warnings band and the check. Same
 * quoting as `flowProblemSentence`: a `"` in the name becomes `'`, a missing fact reads as `?`.
 */
export const rowProblemSentence = (problem: RowProblem, facts: WarningData): string => {
  const screen = facts.screen ?? '?';
  const name = facts.name === undefined ? '?' : facts.name.replace(/"/g, "'");
  const count = facts.count === undefined ? '?' : String(facts.count);
  switch (problem) {
    case 'invalid':
      return `Screen "${screen}" has a row mark Design Chamber can't read, so it shows as a normal screen.`;
    case 'single-screen':
      return `Row "${name}" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark.`;
    case 'too-long':
      return `Row "${name}" has ${count} screens. Design Chamber shows the first ${ROW_SCREENS_MAX} as the row and the rest as normal screens.`;
    case 'on-direction':
      return `Screen "${screen}" is a direction, so its row mark is ignored. Its directions already sit in one row with the original.`;
    case 'on-flow':
      return `Screen "${screen}" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both.`;
    case 'split':
      return `The screens of row "${name}" are not next to each other in screens. The wall draws them together where the first one is.`;
    case 'no-shared-size':
      return `The screens of row "${name}" have no device size in common, so they show as normal screens.`;
    case 'paused':
      return `Row "${name}" shows as separate rows while screen "${screen}" has directions. It comes back when the user keeps one.`;
    case 'columns':
      return `Row "${name}" asks for a number of screens per line Design Chamber can't use (a whole number from 1 to ${ROW_COLUMNS_MAX}), so it shows on one line.`;
  }
};

/**
 * The list-wide row rules (§2.4), after `validateFlows` so only valid direction marks and the flow
 * marks that survived count. A row mark stays only on a member of a valid row group: never on a
 * direction, never on a flow step (valid or paused, T6), 2..`ROW_SCREENS_MAX` members, a viewport
 * every member shows. The group's `rowColumns` (L1) is the first kept member's that carries one:
 * readable (a whole number 1..`ROW_COLUMNS_MAX`) it is set on every member, else a note.
 */
const validateRows = (rawById: RawById, screens: Screen[], viewports: readonly Viewport[], warnings: Warnings): void => {
  const warn = (problem: RowProblem, at: Screen, facts: WarningData, key = 'row'): void => {
    warnings.add(ROW_WARNING_CODES[problem], markFieldOf(rawById, at.id, key), rowProblemSentence(problem, facts), facts);
  };

  // 1. A direction is never a member: drop its mark first, so the groups below never count it.
  for (const screen of screens) {
    if (screen.row === undefined || screen.direction === undefined) continue;
    warn('on-direction', screen, { screen: screen.id, name: screen.row.name });
    delete screen.row;
  }
  // 2. A flow step stays a step (R9): only flow marks that survived validateFlows are left here.
  for (const screen of screens) {
    if (screen.row === undefined || screen.flow === undefined) continue;
    warn('on-flow', screen, { screen: screen.id, name: screen.row.name });
    delete screen.row;
  }

  const { position, directionRoots } = listFacts(screens);
  // 3. Each row group, by key, in order of first appearance. rowMarkGroups takes the first member's name.
  for (const group of rowMarkGroups(screens)) {
    const kept = settleMarkGroup({
      members: group.members,
      name: group.name,
      min: ROW_SCREENS_MIN,
      max: ROW_SCREENS_MAX,
      screens,
      viewports,
      position,
      directionRoots,
      drop: (screen) => { delete screen.row; },
      warn: (problem, at, facts) => warn(problem === 'single' ? 'single-screen' : problem, at, facts),
    });
    if (kept === null) continue;
    let columns: number | undefined;
    const carrier = kept.find((screen) => {
      const entry = rawById.get(screen.id)?.entry;
      return entry !== undefined && has(entry, 'rowColumns') && entry.rowColumns !== null;
    });
    if (carrier !== undefined) {
      const value = rawById.get(carrier.id)?.entry.rowColumns;
      if (isIntIn(value, 1, ROW_COLUMNS_MAX)) columns = value;
      else warn('columns', carrier, { screen: carrier.id, name: group.name }, 'rowColumns');
    }
    // Every member carries the row's title (the first member's spelling); the key already matched.
    for (const screen of kept) screen.row = { key: group.key, name: group.name, ...(columns === undefined ? {} : { columns }) };
  }
};

// ---- Direction marks (Phase 2 §6.1) ----

const DIRECTION_LETTERS: readonly DirectionLetter[] = ['A', 'B', 'C', 'D'];

/** The mark's own shape: `of` a screen id (never itself), a letter A to D, a name 1..40. */
const parseDirectionMark = (value: unknown, ownId: string): DirectionMark | null => {
  if (!isRec(value)) return null;
  if (typeof value.of !== 'string' || !SCREEN_ID_PATTERN.test(value.of) || value.of === ownId) return null;
  if (!DIRECTION_LETTERS.includes(value.letter as DirectionLetter)) return null;
  const name = nonEmpty(value.name, DIRECTION_NAME_MAX);
  if (name === null) return null;
  // Safe: membership in DIRECTION_LETTERS was checked just above.
  return { of: value.of, letter: value.letter as DirectionLetter, name };
};

/**
 * The list-wide mark rules, after the screens are parsed: `of` must be a listed screen, must
 * carry no direction key of its own as written (which makes cycles and chains impossible
 * without a graph walk), and each letter is used once per group, first in list order winning.
 * A broken mark is dropped and the screen shows as a normal row.
 */
const validateDirections = (rawById: ReadonlyMap<string, { entry: Rec; index: number }>, screens: Screen[], warnings: Warnings): void => {
  const listed = new Set(screens.map((screen) => screen.id));
  const letters = new Map<string, Map<DirectionLetter, string>>();
  for (const screen of screens) {
    const mark = screen.direction;
    if (mark === undefined) continue;
    const raw = rawById.get(screen.id);
    const field = raw === undefined ? 'screens.direction' : `screens[${raw.index}].direction`;
    const drop = (code: string, message: string): void => {
      warnings.add(code, field, message);
      delete screen.direction;
    };
    if (!listed.has(mark.of)) {
      drop('direction-orphan', `Screen "${screen.id}" is marked as a direction of "${mark.of}", which is not a screen here, so it shows as a normal screen.`);
      continue;
    }
    const ofRaw = rawById.get(mark.of);
    if (ofRaw !== undefined && has(ofRaw.entry, 'direction')) {
      drop('direction-chain', `Screen "${screen.id}" is marked as a direction of "${mark.of}", which is itself a direction, so it shows as a normal screen.`);
      continue;
    }
    const taken = letters.get(mark.of);
    const owner = taken?.get(mark.letter);
    if (owner !== undefined) {
      drop('direction-letter-taken', `Screen "${screen.id}" uses direction letter ${mark.letter}, which "${owner}" already has, so it shows as a normal screen.`);
      continue;
    }
    if (taken === undefined) letters.set(mark.of, new Map([[mark.letter, screen.id]]));
    else taken.set(mark.letter, screen.id);
  }
};

/**
 * The direction groups of a normalised screen list: one per root screen with at least one
 * valid member, members in letter order (Phase 2 §6.1). Roots are not members of their group.
 */
export const directionGroups = (screens: readonly Screen[]): { of: string; members: Screen[] }[] => {
  const groups = new Map<string, Screen[]>();
  for (const screen of screens) {
    if (screen.direction === undefined) continue;
    const members = groups.get(screen.direction.of);
    if (members === undefined) groups.set(screen.direction.of, [screen]);
    else members.push(screen);
  }
  return [...groups.entries()].map(([of, members]) => ({
    of,
    members: [...members].sort((a, b) => (a.direction?.letter ?? '').localeCompare(b.direction?.letter ?? '')),
  }));
};

const parseViewports = (raw: Rec, kind: DesignKind, warnings: Warnings): Viewport[] => {
  if (!has(raw, 'viewports')) return defaultViewports(kind);
  if (!Array.isArray(raw.viewports)) {
    warnings.add('invalid-viewports', 'viewports', 'The viewport list is not a list, so the default viewports are used.');
    return defaultViewports(kind);
  }
  const result: Viewport[] = [];
  const seen = new Set<string>();
  raw.viewports.forEach((entry, index) => {
    const viewport = parseViewport(entry, index, warnings);
    if (!viewport) return;
    if (seen.has(viewport.id)) {
      warnings.add('duplicate-viewport', `viewports[${index}]`, `Viewport "${viewport.id}" is listed twice; only the first is shown.`);
      return;
    }
    seen.add(viewport.id);
    result.push(viewport);
  });
  if (result.length > VIEWPORTS_MAX) {
    warnings.add('too-many-viewports', 'viewports', `Only the first ${VIEWPORTS_MAX} viewports are shown.`);
    result.length = VIEWPORTS_MAX;
  }
  if (result.length === 0) {
    warnings.add('no-valid-viewports', 'viewports', 'No usable viewport is listed, so the default viewports are used.');
    return defaultViewports(kind);
  }
  return result;
};

const parseScreens = (raw: Rec, kind: DesignKind, viewports: Viewport[], warnings: Warnings): Screen[] => {
  if (!has(raw, 'screens')) return [];
  if (kind === 'page') {
    if (Array.isArray(raw.screens) && raw.screens.length > 0) {
      warnings.add('screens-ignored', 'screens', 'This design is a page, so its screen list is ignored (it shows index.html).');
    }
    return [];
  }
  if (!Array.isArray(raw.screens)) {
    warnings.add('invalid-screens', 'screens', 'The screen list is not a list, so no screens are shown.');
    return [];
  }
  const viewportIds = new Set(viewports.map((v) => v.id));
  const result: Screen[] = [];
  const seen = new Set<string>();
  /** The raw entry each listed screen came from, for the direction rules ("as written", §6.1). */
  const rawById = new Map<string, { entry: Rec; index: number }>();
  raw.screens.forEach((entry, index) => {
    const screen = parseScreen(entry, index, viewportIds, warnings);
    if (!screen) return;
    if (seen.has(screen.id)) {
      warnings.add('duplicate-screen', `screens[${index}]`, `Screen "${screen.id}" is listed twice; only the first is shown.`);
      return;
    }
    seen.add(screen.id);
    result.push(screen);
    // Safe: parseScreen answered a screen, so this entry is a record with a valid id.
    rawById.set(screen.id, { entry: entry as Rec, index });
  });
  if (result.length > SCREENS_MAX) {
    warnings.add('too-many-screens', 'screens', `Only the first ${SCREENS_MAX} screens are shown.`);
    result.length = SCREENS_MAX;
  }
  validateDirections(rawById, result, warnings);
  validateFlows(rawById, result, viewports, warnings);
  validateRows(rawById, result, viewports, warnings);
  return result;
};

// ---- Tweaks knobs (Phase 2 §4.1; agent values are untrusted, dropped with a warning, never fatal) ----

const CHOICE_REASON = 'a choice needs 2 to 6 options with distinct plain values';

const invalidTweak = (warnings: Warnings, index: number, reason: string): null => {
  warnings.add('invalid-tweak', `tweaks[${index}]`, `Tweak ${index + 1} in design.json is not usable (${reason}), so it is not shown.`);
  return null;
};

const parseTweakNumber = (value: Rec, index: number, warnings: Warnings, base: { var: string; label: string }): TweakNumber | null => {
  const { min, max, step } = value;
  if (
    !isFiniteNum(min) || !isFiniteNum(max) ||
    Math.abs(min) > TWEAK_NUMBER_ABS_MAX || Math.abs(max) > TWEAK_NUMBER_ABS_MAX ||
    min >= max
  ) {
    return invalidTweak(warnings, index, 'min must be below max');
  }
  // At most 4 decimals: the string form of a positive number shows them (an exponent means more).
  if (typeof step !== 'number' || !Number.isFinite(step) || step <= 0 || step > max - min || !/^\d+(\.\d{1,4})?$/.test(String(step))) {
    return invalidTweak(warnings, index, 'step must be above 0 and fit the range');
  }
  const unit = value.unit === undefined ? '' : value.unit;
  if (typeof unit !== 'string' || !TWEAK_UNIT_PATTERN.test(unit)) {
    return invalidTweak(warnings, index, 'the unit must be letters or %');
  }
  return { ...base, kind: 'number', min, max, step, unit };
};

const parseTweakChoice = (value: Rec, index: number, warnings: Warnings, base: { var: string; label: string }): TweakChoice | null => {
  if (!Array.isArray(value.options) || value.options.length < TWEAK_CHOICES_MIN || value.options.length > TWEAK_CHOICES_MAX) {
    return invalidTweak(warnings, index, CHOICE_REASON);
  }
  const options: { label: string; value: string }[] = [];
  const seen = new Set<string>();
  for (const option of value.options) {
    if (!isRec(option)) return invalidTweak(warnings, index, CHOICE_REASON);
    const label = nonEmpty(option.label, TWEAK_CHOICE_LABEL_MAX);
    if (
      label === null ||
      typeof option.value !== 'string' ||
      !TWEAK_CHOICE_VALUE_PATTERN.test(option.value) ||
      !isBalancedQuotes(option.value) ||
      seen.has(option.value)
    ) {
      return invalidTweak(warnings, index, CHOICE_REASON);
    }
    seen.add(option.value);
    options.push({ label, value: option.value });
  }
  return { ...base, kind: 'choice', options };
};

const parseTweak = (value: unknown, index: number, warnings: Warnings): Tweak | null => {
  if (!isRec(value) || typeof value.var !== 'string' || !TWEAK_VAR_PATTERN.test(value.var)) {
    return invalidTweak(warnings, index, 'it needs a var like --accent');
  }
  const label = nonEmpty(value.label, TWEAK_LABEL_MAX);
  if (label === null) return invalidTweak(warnings, index, `its label must be 1 to ${TWEAK_LABEL_MAX} characters`);
  const base = { var: value.var, label };
  if (value.kind === 'number') return parseTweakNumber(value, index, warnings, base);
  if (value.kind === 'choice') return parseTweakChoice(value, index, warnings, base);
  return invalidTweak(warnings, index, 'its kind must be "number" or "choice"');
};

/** The knob list: invalid knobs dropped one by one, duplicate vars keep the first, at most `TWEAKS_MAX`. */
const parseTweaks = (raw: Rec, warnings: Warnings): Tweak[] => {
  if (!has(raw, 'tweaks')) return [];
  if (!Array.isArray(raw.tweaks)) {
    warnings.add('invalid-tweaks', 'tweaks', 'The tweak list is not a list, so no tweaks are shown.');
    return [];
  }
  const result: Tweak[] = [];
  const seen = new Set<string>();
  raw.tweaks.forEach((entry, index) => {
    const tweak = parseTweak(entry, index, warnings);
    if (tweak === null) return;
    if (seen.has(tweak.var)) {
      warnings.add('duplicate-tweak', `tweaks[${index}]`, `Two tweaks use ${tweak.var}; only the first is shown.`);
      return;
    }
    seen.add(tweak.var);
    result.push(tweak);
  });
  if (result.length > TWEAKS_MAX) {
    warnings.add('too-many-tweaks', 'tweaks', `Only the first ${TWEAKS_MAX} tweaks are shown.`);
    result.length = TWEAKS_MAX;
  }
  return result;
};

const parseComments = (raw: Rec, warnings: Warnings): Comment[] => {
  if (!has(raw, 'comments')) return [];
  if (!Array.isArray(raw.comments)) {
    warnings.add('invalid-comments', 'comments', 'The comment list is not a list, so no comments are shown.');
    return [];
  }
  const result: Comment[] = [];
  const seen = new Set<string>();
  raw.comments.forEach((entry, index) => {
    const comment = parseComment(entry);
    if (!comment || seen.has(comment.id)) {
      warnings.add('invalid-comment', `comments[${index}]`, `Comment ${index + 1} is damaged or repeated, so it is not shown.`);
      return;
    }
    seen.add(comment.id);
    result.push(comment);
  });
  if (result.length > COMMENTS_MAX) {
    warnings.add('too-many-comments', 'comments', `Only the first ${COMMENTS_MAX} comments are shown.`);
    result.length = COMMENTS_MAX;
  }
  return result;
};

const optionalString = (raw: Rec, key: string, max: number, warnings: Warnings, label: string): string | null => {
  const value = raw[key];
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.length >= 1 && value.length <= max) return value;
  warnings.add(`invalid-${key}`, key, `The ${label} in design.json is not usable and is ignored.`);
  return null;
};

/**
 * The agent's recorded design-system answer (Phase 2.5 §2.7): a system id (`SYSTEM_ID_PATTERN`)
 * or `"none"`. Anything else is dropped with `invalid-system-choice`. The service only reads it;
 * linking is its own decision (AD-6), so this never grants anything.
 */
const parseSystemChoice = (raw: Rec, warnings: Warnings): string | null => {
  if (!has(raw, 'systemChoice')) return null;
  const value = raw.systemChoice;
  if (typeof value === 'string' && (value === 'none' || SYSTEM_ID_PATTERN.test(value))) return value;
  warnings.add('invalid-system-choice', 'systemChoice', 'systemChoice must be a design system id or "none"; it was ignored.');
  return null;
};

/**
 * The agent's filing request (Phase 2.6 AD-16): folder names to tag or untag, never ids. Names
 * are NFKC-normalised and trimmed; a wrong shape, an empty request, an over-long list or a name
 * in both lists is dropped with `invalid-folder-request`. Acting on it is the service's job
 * (folder-requests.ts); parsing never creates anything.
 */
const parseFolderRequest = (raw: Rec, warnings: Warnings): FolderRequest | null => {
  if (!has(raw, 'folderRequest')) return null;
  const bad = (): null => {
    warnings.add('invalid-folder-request', 'folderRequest', 'folderRequest must list folder names to add or remove; it was ignored.');
    return null;
  };
  const value = raw.folderRequest;
  if (!isRec(value)) return bad();
  const names = (key: 'add' | 'remove'): string[] | null => {
    const list = value[key];
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list) || list.length > FOLDER_REQUEST_NAMES_MAX) return null;
    const out: string[] = [];
    for (const entry of list) {
      if (typeof entry !== 'string') return null;
      const name = entry.normalize('NFKC').trim();
      const control = [...name].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127);
      if (name.length < 1 || name.length > FOLDER_NAME_MAX || control) return null;
      out.push(name);
    }
    return out;
  };
  const add = names('add');
  const remove = names('remove');
  if (add === null || remove === null) return bad();
  if (add.length === 0 && remove.length === 0) return bad();
  if (add.some((name) => remove.includes(name))) return bad();
  const at = value.at;
  if (at !== undefined && at !== null && (typeof at !== 'string' || at.length > 40 || Number.isNaN(Date.parse(at)))) return bad();
  return {
    ...(add.length > 0 ? { add } : {}),
    ...(remove.length > 0 ? { remove } : {}),
    ...(typeof at === 'string' ? { at } : {}),
  };
};

/**
 * `systemChoice` and `folderRequest` read by design.json's rules from any agent contract object
 * (`artifact.json` uses the same fields, library and canvas §A.2).
 */
export const readAgentFilingFields = (record: Record<string, unknown>): { systemChoice: string | null; folderRequest: FolderRequest | null; warnings: DesignWarning[] } => {
  const warnings = new Warnings();
  const systemChoice = parseSystemChoice(record, warnings);
  const folderRequest = parseFolderRequest(record, warnings);
  return { systemChoice, folderRequest, warnings: warnings.list };
};

// ---- Phase 4: the agent's walls and notes (library and canvas AD-C4, AD-C6) ----

/**
 * design.json `walls`: `[{ id, name }]`, ids as screen ids, names by the flow-name rules. A bad
 * entry is dropped with a warning; past `WALLS_MAX` the rest are not shown. Absent stays absent
 * (one wall "Main"); a value that is not a list is ignored with a warning.
 */
const parseWalls = (raw: Rec, warnings: Warnings): AgentWall[] | null => {
  if (!has(raw, 'walls')) return null;
  if (!Array.isArray(raw.walls)) {
    warnings.add('invalid-walls', 'walls', 'The wall list is not a list, so the design shows one wall.');
    return null;
  }
  const result: AgentWall[] = [];
  const seen = new Set<string>();
  raw.walls.forEach((entry: unknown, index) => {
    const field = `walls[${index}]`;
    const id = isRec(entry) && typeof entry.id === 'string' && SCREEN_ID_PATTERN.test(entry.id) ? entry.id : null;
    const name = isRec(entry) ? parseFlowName(entry.name) : null;
    if (id === null || name === null || name.length > WALL_NAME_MAX) {
      warnings.add('invalid-wall', field, `Wall ${index + 1} needs an id (lower-case letters, digits and -) and a name of 1 to ${WALL_NAME_MAX} characters, so it is not shown.`);
      return;
    }
    if (seen.has(id)) {
      warnings.add('duplicate-wall', field, `Wall "${id}" is listed twice; only the first is shown.`);
      return;
    }
    seen.add(id);
    result.push({ id, name });
  });
  if (result.length > WALLS_MAX) {
    warnings.add('too-many-walls', 'walls', `Only the first ${WALLS_MAX} walls are shown.`);
    result.length = WALLS_MAX;
  }
  return result;
};

const NOTE_KINDS: readonly AgentNote['kind'][] = ['note', 'sticky', 'section'];
const STICKY_COLORS: readonly StickyColor[] = ['yellow', 'orange', 'pink', 'green', 'blue', 'purple', 'gray'];
const NOTE_SIZES: readonly NoteSize[] = ['h1', 'h2', 'h3', 'body'];
const noteTextMax = (kind: AgentNote['kind']): number => (kind === 'sticky' ? STICKY_TEXT_MAX : kind === 'section' ? SECTION_TITLE_MAX : NOTE_TEXT_MAX);
const isWorldNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= WORLD_HALF;

/**
 * Note text: line breaks allowed, every other character the flow-name rules forbid refused (no
 * control, invisible or bidi character can reorder or hide what the user reads), not blank, within
 * the kind's cap. A section's text is its title: one line.
 */
const noteText = (value: unknown, kind: AgentNote['kind']): string | null => {
  if (typeof value !== 'string' || value.trim().length < 1 || value.length > noteTextMax(kind)) return null;
  const body = kind === 'section' ? value : value.replace(/\r?\n/g, '');
  return FLOW_NAME_FORBIDDEN.test(body) ? null : value;
};

/**
 * design.json `notes` (AD-C6): `{ id, kind, text, wall?, at?, color?, size? }`. A note without a
 * usable id, kind or text is dropped with a warning; a bad optional field is dropped alone, with a
 * warning. Past `AGENT_NOTES_MAX` the rest are not shown. Absent stays absent.
 */
const parseNotes = (raw: Rec, warnings: Warnings): AgentNote[] | null => {
  if (!has(raw, 'notes')) return null;
  if (!Array.isArray(raw.notes)) {
    warnings.add('invalid-notes', 'notes', 'The note list is not a list, so no notes are shown.');
    return null;
  }
  const result: AgentNote[] = [];
  const seen = new Set<string>();
  raw.notes.forEach((entry: unknown, index) => {
    const field = `notes[${index}]`;
    const id = isRec(entry) && typeof entry.id === 'string' && SCREEN_ID_PATTERN.test(entry.id) ? entry.id : null;
    const kind = isRec(entry) ? NOTE_KINDS.find((one) => one === entry.kind) : undefined;
    const text = isRec(entry) && kind !== undefined ? noteText(entry.text, kind) : null;
    if (!isRec(entry) || id === null || kind === undefined || text === null) {
      warnings.add('invalid-note', field, `Note ${index + 1} needs an id, a kind (note, sticky or section) and text within its length, so it is not shown.`);
      return;
    }
    if (seen.has(id)) {
      warnings.add('duplicate-note', field, `Note "${id}" is listed twice; only the first is shown.`);
      return;
    }
    seen.add(id);
    const note: AgentNote = { id, kind, text };
    if (has(entry, 'wall') && entry.wall !== null) {
      if (typeof entry.wall === 'string' && SCREEN_ID_PATTERN.test(entry.wall)) note.wall = entry.wall;
      else warnings.add('invalid-note-wall', `${field}.wall`, `Note "${id}" names a wall Design Chamber can't read, so it shows on the first wall.`);
    }
    if (has(entry, 'at') && entry.at !== null) {
      const at = entry.at;
      if (isRec(at) && isWorldNum(at.x) && isWorldNum(at.y) && !has(at, 'above')) note.at = { x: at.x, y: at.y };
      else if (isRec(at) && typeof at.above === 'string' && SCREEN_ID_PATTERN.test(at.above) && !has(at, 'x') && !has(at, 'y')) note.at = { above: at.above };
      else warnings.add('invalid-note-at', `${field}.at`, `Note "${id}" has a place Design Chamber can't read ({ "x", "y" } or { "above": a screen id }), so it is placed for you.`);
    }
    if (has(entry, 'color')) {
      const color = STICKY_COLORS.find((one) => one === entry.color);
      if (color === undefined) warnings.add('invalid-note-color', `${field}.color`, `Note "${id}" has a colour that is not one of ${STICKY_COLORS.join(', ')}, so it shows the default.`);
      else note.color = color;
    }
    if (has(entry, 'size')) {
      const size = NOTE_SIZES.find((one) => one === entry.size);
      if (size === undefined) warnings.add('invalid-note-size', `${field}.size`, `Note "${id}" has a text size that is not one of ${NOTE_SIZES.join(', ')}, so it shows as body text.`);
      else note.size = size;
    }
    result.push(note);
  });
  if (result.length > AGENT_NOTES_MAX) {
    warnings.add('too-many-notes', 'notes', `Only the first ${AGENT_NOTES_MAX} notes are shown.`);
    result.length = AGENT_NOTES_MAX;
  }
  return result;
};

// ---- normalise ----

export type NormalizeOptions = {
  /** Authoritative kind (from `.chamber/state.json`, or the service's file-based guess). Without it, design.json's kind is used, else inferred. */
  kind?: DesignKind;
  /** Title when design.json has none (the service passes the slug). */
  fallbackTitle: string;
  /** Timestamp when `created`/`updated` are missing (the service passes the folder mtime). */
  fallbackTime: IsoDate;
};

export type NormalizedDesign = {
  design: DesignJson;
  /** Unknown top-level keys, verbatim. */
  extra: JsonObject;
  warnings: DesignWarning[];
};

/** The normalised view of an already-parsed design.json value. Never throws. */
export const normalizeDesign = (raw: unknown, options: NormalizeOptions): NormalizedDesign => {
  const warnings = new Warnings();
  const record: Rec = isRec(raw) ? raw : {};
  if (!isRec(raw)) warnings.add('invalid-design-json', undefined, 'design.json is not a JSON object, so defaults are shown.');

  if (has(record, 'version') && record.version !== DESIGN_JSON_VERSION) {
    warnings.add('unsupported-version', 'version', `design.json says version ${String(record.version)}; this Design Chamber reads version ${DESIGN_JSON_VERSION} and shows what it can.`);
  }

  let kind: DesignKind;
  const recordKind = normalizeKind(record.kind);
  if (options.kind) {
    kind = options.kind;
  } else if (recordKind !== null) {
    kind = recordKind;
  } else {
    kind = Array.isArray(record.screens) && record.screens.length > 0 ? 'canvas' : 'page';
    warnings.add('invalid-kind', 'kind', `design.json does not say whether this is a page or a canvas; it is shown as a ${kind}.`);
  }

  let title = nonEmpty(record.title, TITLE_MAX);
  if (title === null) {
    if (has(record, 'title')) warnings.add('invalid-title', 'title', `The title must be 1–${TITLE_MAX} characters; "${options.fallbackTitle}" is shown instead.`);
    title = options.fallbackTitle;
  }

  const time = (key: 'created' | 'updated'): IsoDate => {
    const value = record[key];
    if (isIsoDate(value)) return value;
    if (value !== undefined) warnings.add(`invalid-${key}`, key, `The ${key} time in design.json is not an ISO date and is ignored.`);
    return options.fallbackTime;
  };

  let brief = '';
  if (typeof record.brief === 'string') {
    brief = record.brief.length > BRIEF_MAX ? record.brief.slice(0, BRIEF_MAX) : record.brief;
    if (record.brief.length > BRIEF_MAX) warnings.add('brief-truncated', 'brief', `The brief is over ${BRIEF_MAX} characters; the rest is not shown.`);
  } else if (record.brief !== undefined && record.brief !== null) {
    warnings.add('invalid-brief', 'brief', 'The brief in design.json is not text and is ignored.');
  }

  const sessionId = optionalString(record, 'sessionId', SESSION_ID_MAX, warnings, 'linked chat id');
  const projectDirectory = optionalString(record, 'projectDirectory', PROJECT_DIRECTORY_MAX, warnings, 'project folder');
  let preset = optionalString(record, 'preset', 60, warnings, 'preset');
  if (preset !== null && !PRESET_ID_PATTERN.test(preset)) {
    warnings.add('invalid-preset', 'preset', 'The preset in design.json is not a preset id and is ignored.');
    preset = null;
  }

  let entry: string | null = null;
  if (kind === 'page') {
    entry = ENTRY_FILE;
    if (has(record, 'entry') && record.entry !== ENTRY_FILE) {
      warnings.add('invalid-entry', 'entry', `A page always shows ${ENTRY_FILE}; the entry in design.json is ignored.`);
    }
  }

  const viewports = parseViewports(record, kind, warnings);
  const screens = parseScreens(record, kind, viewports, warnings);

  let designSystem: DesignSystemStatus = { confirmed: false };
  if (has(record, 'designSystem')) {
    const value = record.designSystem;
    if (isRec(value) && typeof value.confirmed === 'boolean') designSystem = { confirmed: value.confirmed };
    else warnings.add('invalid-design-system', 'designSystem', 'designSystem must be { "confirmed": true | false }; it is treated as not confirmed.');
  }

  const tweaks = parseTweaks(record, warnings);
  const systemChoice = parseSystemChoice(record, warnings);
  const folderRequest = parseFolderRequest(record, warnings);
  const walls = parseWalls(record, warnings);
  const notes = parseNotes(record, warnings);
  const comments = parseComments(record, warnings);

  const extra: JsonObject = Object.fromEntries(
    // Safe: `record` came from JSON.parse (or is {}), so every value is JSON.
    Object.entries(record).filter(([key]) => !KNOWN_FIELDS.has(key)) as [string, JsonValue][],
  );

  return {
    design: {
      version: 1,
      kind,
      title,
      created: time('created'),
      updated: time('updated'),
      brief,
      sessionId,
      projectDirectory,
      preset,
      entry,
      viewports,
      screens,
      designSystem,
      tweaks,
      // Absent stays absent, so a design without the key normalises exactly as before.
      ...(systemChoice !== null ? { systemChoice } : {}),
      ...(folderRequest !== null ? { folderRequest } : {}),
      ...(walls !== null ? { walls } : {}),
      ...(notes !== null ? { notes } : {}),
      comments,
    },
    extra,
    warnings: warnings.list,
  };
};

export type ParsedDesignFile = NormalizedDesign & {
  /** The parsed object, or `null` when the text was not a JSON object (the agent may be mid-write: never write over it). */
  raw: JsonObject | null;
};

/** Parse design.json text. Invalid JSON yields defaults, `raw: null` and an `invalid-json` warning. */
export const parseDesignJsonText = (text: string, options: NormalizeOptions): ParsedDesignFile => {
  let value: unknown;
  try {
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    const fallback = normalizeDesign({}, options);
    return { ...fallback, raw: null, warnings: [{ code: 'invalid-json', message: 'design.json is not valid JSON yet, so defaults are shown until the agent fixes it.' }, ...fallback.warnings] };
  }
  const normalized = normalizeDesign(value, options);
  // Safe: JSON.parse output that is a non-array object is a JsonObject.
  return { ...normalized, raw: isRec(value) ? (value as JsonObject) : null };
};

// ---- .chamber/state.json [§6.3] ----

const SYSTEM_CHOICE_PROBLEM_REASONS: readonly SystemChoiceProblem['reason'][] = ['unknown', 'draft', 'being-changed', 'too-large', 'failed'];

/** Read state.json content. `null` when it is unusable (the store then rebuilds state from design.json). */
export const normalizeServiceState = (raw: unknown): ServiceState | null => {
  if (!isRec(raw) || raw.version !== STATE_JSON_VERSION || !isIsoDate(raw.created)) return null;
  const kind = normalizeKind(raw.kind);
  if (kind === null) return null;
  const check = new Warnings();
  const brief = typeof raw.brief === 'string' ? raw.brief.slice(0, BRIEF_MAX) : '';
  const sessionId = optionalString(raw, 'sessionId', SESSION_ID_MAX, check, '');
  const projectDirectory = optionalString(raw, 'projectDirectory', PROJECT_DIRECTORY_MAX, check, '');
  const presetValue = optionalString(raw, 'preset', 60, check, '');
  const preset = presetValue !== null && PRESET_ID_PATTERN.test(presetValue) ? presetValue : null;
  const comments = parseComments(raw, check);
  const state: ServiceState = {
    version: 1,
    kind,
    created: raw.created,
    brief,
    sessionId,
    projectDirectory,
    preset,
    entry: kind === 'page' ? ENTRY_FILE : null,
    comments,
  };
  // Only a literal `true` marks a provisional seed; any other value means final.
  if (raw.provisional === true) state.provisional = true;
  // Phase 2.5 §2.7: service-owned system fields; an unusable value is dropped, never fatal.
  // `project` (use-the-project spec §1.4): an older build reads it as absent and shows Phase 0 text.
  if (raw.systemDecision === 'ask' || raw.systemDecision === 'none' || raw.systemDecision === 'system' || raw.systemDecision === 'project') state.systemDecision = raw.systemDecision;
  if (typeof raw.systemChoiceSeen === 'string' && (raw.systemChoiceSeen === 'none' || SYSTEM_ID_PATTERN.test(raw.systemChoiceSeen))) {
    state.systemChoiceSeen = raw.systemChoiceSeen;
  }
  const problem = raw.systemChoiceProblem;
  if (isRec(problem) && typeof problem.value === 'string' && SYSTEM_CHOICE_PROBLEM_REASONS.some((reason) => reason === problem.reason)) {
    // Safe: `reason` was just matched against the closed list.
    state.systemChoiceProblem = { value: problem.value.slice(0, SYSTEM_CHOICE_VALUE_MAX), reason: problem.reason as SystemChoiceProblem['reason'] };
  }
  // Phase 2.6 AD-16: the filing stamp and its unknown-name problem; an unusable value is dropped.
  if (typeof raw.folderRequestSeen === 'string' && /^[0-9a-f]{64}$/.test(raw.folderRequestSeen)) {
    state.folderRequestSeen = raw.folderRequestSeen;
  }
  const filingProblem = raw.folderRequestProblem;
  if (isRec(filingProblem) && Array.isArray(filingProblem.unknown)) {
    const unknown = filingProblem.unknown
      .filter((name): name is string => typeof name === 'string' && name.length >= 1 && name.length <= FOLDER_NAME_MAX)
      .slice(0, FOLDER_REQUEST_NAMES_MAX);
    const waiting = filingProblem.waiting === true;
    // `reason` only qualifies a wait; absent reads as the registry couldn't load (files before KI-30).
    const reason = waiting && filingProblem.reason === 'write' ? { reason: 'write' as const } : {};
    if (unknown.length > 0 || waiting) state.folderRequestProblem = { unknown, ...(waiting ? { waiting: true as const } : {}), ...reason };
  }
  return state;
};

/** The service-owned fields of a normalised design (used to seed state.json for a folder that had none). */
export const serviceStateOf = (design: DesignJson): ServiceState => ({
  version: 1,
  kind: design.kind,
  created: design.created,
  brief: design.brief,
  sessionId: design.sessionId,
  projectDirectory: design.projectDirectory,
  preset: design.preset,
  entry: design.kind === 'page' ? ENTRY_FILE : null,
  comments: design.comments,
});

export type AdoptInput = {
  /** state.json as read (it may carry `provisional: true`). */
  state: ServiceState;
  /** design.json as parsed. Only call this with a file that parsed to an object. */
  raw: JsonObject;
  /** The normalised view of `raw`. For a provisional state its kind is design.json's own (given, else inferred from `screens`); otherwise the state's. */
  normalized: DesignJson;
  /** No entry or screen file written yet (`DesignRecord.pending`). */
  pending: boolean;
};

/**
 * The state the agent's design.json calls for, or `null` to keep `state` (§6.3 P2, P5).
 *
 * P2 (adoption): a provisional state was seeded from files before design.json landed. Now that
 * it parses, the agent's values win: kind (`normalizeKind(raw.kind)`, else the normalised kind),
 * created, brief, sessionId, projectDirectory and preset from the normalised design (so an invalid
 * agent value becomes the normalised one), comments = state's plus design.json's whose id state
 * does not hold (state wins a clash). The flag is dropped.
 *
 * P5 (kind switch): a final state adopts design.json's valid kind only while nothing is written
 * yet and nobody has commented; otherwise state wins as before.
 */
export const adoptAgentFields = ({ state, raw, normalized, pending }: AdoptInput): ServiceState | null => {
  const agentKind = normalizeKind(raw.kind);
  if (state.provisional === true) {
    const kind = agentKind ?? normalized.kind;
    const known = new Set(state.comments.map((comment) => comment.id));
    const comments = [...state.comments, ...normalized.comments.filter((comment) => !known.has(comment.id))].slice(0, COMMENTS_MAX);
    return {
      version: 1,
      kind,
      created: normalized.created,
      brief: normalized.brief,
      sessionId: normalized.sessionId,
      projectDirectory: normalized.projectDirectory,
      preset: normalized.preset,
      entry: kind === 'page' ? ENTRY_FILE : null,
      comments,
    };
  }
  if (pending && state.comments.length === 0 && agentKind !== null && agentKind !== state.kind) {
    return { ...state, kind: agentKind, entry: agentKind === 'page' ? ENTRY_FILE : null };
  }
  return null;
};

/** The view the service answers: design.json's agent fields with state.json's service fields on top. */
export const applyServiceState = (design: DesignJson, state: ServiceState): DesignJson => ({
  ...design,
  version: 1,
  kind: state.kind,
  created: state.created,
  brief: state.brief,
  sessionId: state.sessionId,
  projectDirectory: state.projectDirectory,
  preset: state.preset,
  entry: state.kind === 'page' ? ENTRY_FILE : null,
  comments: state.comments,
});

const stateValue = (state: ServiceState, key: ServiceOwnedField): JsonValue | undefined => {
  if (key === 'entry') return state.kind === 'page' ? ENTRY_FILE : undefined;
  // Safe: every ServiceState field is plain JSON (strings, nulls, numbers, Comment objects).
  return state[key] as unknown as JsonValue;
};

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** design.json's mirror of a service-owned field; `kind` goes through the alias so an old `"artifact"` matches `"page"`. */
const rawValue = (raw: JsonObject, key: ServiceOwnedField): unknown => {
  if (!has(raw, key)) return undefined;
  if (key === 'kind') return normalizeKind(raw.kind) ?? raw.kind;
  return raw[key];
};

/**
 * True when design.json's mirror of any service-owned field differs from state.json (§6.3 merge trigger).
 * The old `"artifact"` alias alone is not a difference, so it never triggers a write (it is rewritten
 * as `"page"` on the next real service write).
 */
export const serviceFieldsDiffer = (raw: JsonObject, state: ServiceState): boolean =>
  SERVICE_OWNED_FIELDS.some((key) => !sameJson(rawValue(raw, key), stateValue(state, key)));

/**
 * Agent-owned values the service itself writes: a user rename, the `updated` bump on service
 * writes, and the screen list for the user's screen actions (Phase 2 §5.1; the agent's later
 * write of the list still wins).
 */
/**
 * The agent fields the service writes for the user. `viewports` (Phase 4 sizes, AD-C7): a list replaces
 * the key, `null` removes it (an Undo back to a design that never listed its sizes).
 */
export type ServiceWrite = { title?: string; updated?: IsoDate; screens?: JsonValue[]; viewports?: JsonValue[] | null };

/**
 * design.json with state.json's service-owned fields merged into the agent's raw object.
 * Key order and every other key (agent fields, unknown keys, even invalid values) are kept;
 * missing service keys are appended. Never call it with a file that failed to parse.
 */
export const mergeServiceFields = (raw: JsonObject, state: ServiceState, write: ServiceWrite = {}): JsonObject => {
  const replacements = new Map<string, JsonValue | undefined>();
  for (const key of SERVICE_OWNED_FIELDS) replacements.set(key, stateValue(state, key));
  if (write.title !== undefined) replacements.set('title', write.title);
  if (write.updated !== undefined) replacements.set('updated', write.updated);
  if (write.screens !== undefined) replacements.set('screens', write.screens);
  if (write.viewports !== undefined) replacements.set('viewports', write.viewports ?? undefined);

  const entries: [string, JsonValue][] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!replacements.has(key)) {
      entries.push([key, value]);
      continue;
    }
    const next = replacements.get(key);
    replacements.delete(key);
    if (next !== undefined) entries.push([key, next]);
  }
  for (const key of CANONICAL_ORDER) {
    if (!replacements.has(key)) continue;
    const next = replacements.get(key);
    if (next !== undefined) entries.push([key, next]);
  }
  return Object.fromEntries(entries);
};

/** The exact bytes the service writes for a JSON file (stable, so equal content means equal bytes). */
export const serializeJson = (value: JsonValue): string => `${JSON.stringify(value, null, 2)}\n`;

export type NewDesignInput = {
  kind: DesignKind;
  title: string;
  brief: string;
  sessionId: string | null;
  projectDirectory: string | null;
  preset: string | null;
  now: IsoDate;
};

/** state.json and design.json content for a design the service creates (§9.3). */
export const createDesignDocument = (input: NewDesignInput): { state: ServiceState; json: JsonObject } => {
  const state: ServiceState = {
    version: 1,
    kind: input.kind,
    created: input.now,
    brief: input.brief.slice(0, BRIEF_MAX),
    sessionId: input.sessionId,
    projectDirectory: input.projectDirectory,
    preset: input.preset,
    entry: input.kind === 'page' ? ENTRY_FILE : null,
    comments: [],
  };
  const agentPart: JsonObject = {
    title: input.title,
    updated: input.now,
    viewports: defaultViewports(input.kind),
    ...(input.kind === 'canvas' ? { screens: [] } : {}),
    designSystem: { confirmed: false },
  };
  return { state, json: orderCanonically(mergeServiceFields(agentPart, state)) };
};

const orderCanonically = (value: JsonObject): JsonObject =>
  Object.fromEntries(CANONICAL_ORDER.filter((key) => has(value, key)).map((key) => [key, value[key] as JsonValue]));

/** design.json as stored in a version snapshot: comments removed (§6.4). */
export const stripForVersion = (raw: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'comments'));
