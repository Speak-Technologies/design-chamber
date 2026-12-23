// Op `size` (documentation/specs/phase-4-library-and-canvas-technical.md AD-C7): Add size, Change size and
// Save as a size on a canvas screen.
//
// Plans only, like every op. It writes design.json's `viewports` and the screens' `viewports` subsets in
// ONE store write (`store.writeScreens` with its `viewports` change), stamp-checked under the store lock:
// the screen-list stamp the wall acted on (`screens`) and, inside the write, the raw `viewports` value
// exactly as this plan read it. The pipeline takes the version first and keeps one undo record and one
// ledger line. The agent's later write wins: an Undo after the agent changed the sizes is refused.
//   - Add size: the size joins the design (or an identical one is reused) and only this screen shows
//     it. Screens that showed every size get their current list written out, so they don't gain it.
//   - Change size: this screen's artboard (with its flow, row or direction group, so a group keeps a
//     shared size) moves to the new width and height. When no other screen uses the size it is
//     changed in place, so comments and arranged positions stay; otherwise a new size is made.
//   - Save as a size: a responsive board's dragged width becomes a fixed size of this screen.
// Every raw entry and key the agent wrote that Design Chamber does not show travels unchanged.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { SizeAction } from '../../shared/api.ts';
import { DESIGN_JSON_FILE, parseDesignJsonText } from '../../shared/design-json.ts';
import { SCREEN_ID_PATTERN, SHA256_PATTERN, VIEWPORT_ID_PATTERN, VIEWPORT_LABEL_MAX, VIEWPORTS_MAX } from '../../shared/limits.ts';
import { listedSlots, DESIGN_JSON_UNREADABLE_MESSAGE } from '../../shared/screen-ops.ts';
import {
  SIZE_STALE_MESSAGE,
  BAD_SIZE_REQUEST_MESSAGE,
  SIZE_LABEL_MESSAGE,
  SIZE_BOUNDS_MESSAGE,
  RESPONSIVE_BOUNDS_MESSAGE,
  PAPER_MESSAGE,
  SIZES_CAP_MESSAGE,
  SIZES_UNREADABLE_MESSAGE,
  SIZE_ALREADY_MESSAGE,
  SIZE_SAME_MESSAGE,
  NO_RESPONSIVE_MESSAGE,
  NO_SIZE_ID_MESSAGE,
  SIZES_NOT_CANVAS_MESSAGE,
  SIZE_NAME_TAKEN_MESSAGE,
  SIZE_NAME_SAME_MESSAGE,
  SIZE_LAST_MESSAGE,
  isResponsiveWidth,
  sizeNameKey,
  isViewportHeight,
  isViewportWidth,
  newViewportId,
  paperBox,
  paperOf,
  parseSizeLabel,
  sameSize,
  viewportJson,
} from '../../shared/sizes.ts';
import type { DesignJson, JsonObject, JsonValue, PaperOrientation, PaperSize, Screen, Viewport, ViewportKind } from '../../shared/types.ts';
import { unitsOf } from '../../shared/wall-place.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf } from '../../shared/wall-rows.ts';
import { ApiError } from '../http.ts';
import { screensStampOf, viewportsShaOf } from '../store.ts';
import type { OpModule, OpPlan, PlannedStep, RequestOf } from './op-module.ts';
import { quoted, readScreenList } from './ops-screens.ts';

export type SizeRequest = RequestOf<'size'>;

// ---- sentences (shared with the harness fake, src/guest/fakes/sizes.ts) ----

export {
  SIZE_STALE_MESSAGE,
  BAD_SIZE_REQUEST_MESSAGE,
  SIZE_LABEL_MESSAGE,
  SIZE_BOUNDS_MESSAGE,
  RESPONSIVE_BOUNDS_MESSAGE,
  PAPER_MESSAGE,
  SIZES_CAP_MESSAGE,
  SIZES_UNREADABLE_MESSAGE,
  SIZE_ALREADY_MESSAGE,
  SIZE_SAME_MESSAGE,
  NO_RESPONSIVE_MESSAGE,
  NO_SIZE_ID_MESSAGE,
  SIZES_NOT_CANVAS_MESSAGE,
  SIZE_NAME_TAKEN_MESSAGE,
  SIZE_NAME_SAME_MESSAGE,
  SIZE_LAST_MESSAGE,
} from '../../shared/sizes.ts';

const stale = (): ApiError => new ApiError('stale', SIZE_STALE_MESSAGE);
const bad = (): never => {
  throw new ApiError('bad-request', BAD_SIZE_REQUEST_MESSAGE);
};

// ---- the request (checked in the route through `parseEditRequest`, strict keys) ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const exactKeys = (value: Obj, keys: readonly string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
};
const onlyKeys = (value: Obj, required: readonly string[], optional: readonly string[]): boolean =>
  required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => required.includes(key) || optional.includes(key));

const labelOf = (value: unknown): string => {
  const label = parseSizeLabel(value);
  if (label === null) throw new ApiError('bad-request', SIZE_LABEL_MESSAGE);
  return label;
};
const dimensionsOf = (width: unknown, height: unknown): { width: number; height: number } => {
  if (!isViewportWidth(width) || !isViewportHeight(height)) throw new ApiError('bad-request', SIZE_BOUNDS_MESSAGE);
  return { width, height };
};

type NewSize = Extract<SizeAction, { kind: 'add' }>['viewport'];

const KINDS: readonly ViewportKind[] = ['fixed', 'responsive', 'print'];
const PAPERS: readonly PaperSize[] = ['letter', 'a4'];
const ORIENTATIONS: readonly PaperOrientation[] = ['portrait', 'landscape'];

/** A new size's shape: label and bounds, a responsive width in range, a paper only on print and then exactly its box. */
const newSizeOf = (value: unknown): NewSize => {
  if (!isObj(value) || !onlyKeys(value, ['label', 'width', 'height'], ['kind', 'paper', 'orientation'])) return bad();
  const label = labelOf(value.label);
  const { width, height } = dimensionsOf(value.width, value.height);
  const kind = value.kind === undefined ? 'fixed' : KINDS.find((one) => one === value.kind);
  if (kind === undefined) return bad();
  if (kind === 'responsive' && !isResponsiveWidth(width)) throw new ApiError('bad-request', RESPONSIVE_BOUNDS_MESSAGE);
  if (kind !== 'print') {
    if (value.paper !== undefined || value.orientation !== undefined) throw new ApiError('bad-request', PAPER_MESSAGE);
    return kind === 'fixed' ? { label, width, height } : { label, width, height, kind };
  }
  if (value.paper === undefined) {
    if (value.orientation !== undefined) throw new ApiError('bad-request', PAPER_MESSAGE);
    return { label, width, height, kind };
  }
  const paper = PAPERS.find((one) => one === value.paper);
  const orientation = value.orientation === undefined ? 'portrait' : ORIENTATIONS.find((one) => one === value.orientation);
  if (paper === undefined || orientation === undefined) throw new ApiError('bad-request', PAPER_MESSAGE);
  const box = paperBox(paper, orientation);
  if (box.width !== width || box.height !== height) throw new ApiError('bad-request', PAPER_MESSAGE);
  return { label, width, height, kind, paper, orientation };
};

const sizeAction = (value: unknown): SizeAction => {
  if (!isObj(value)) return bad();
  switch (value.kind) {
    case 'add':
      return exactKeys(value, ['kind', 'viewport']) ? { kind: 'add', viewport: newSizeOf(value.viewport) } : bad();
    case 'change': {
      if (!exactKeys(value, ['kind', 'viewport', 'width', 'height'])) return bad();
      if (typeof value.viewport !== 'string' || !VIEWPORT_ID_PATTERN.test(value.viewport)) return bad();
      return { kind: 'change', viewport: value.viewport, ...dimensionsOf(value.width, value.height) };
    }
    case 'save-width':
      if (!exactKeys(value, ['kind', 'width', 'label'])) return bad();
      if (!isResponsiveWidth(value.width)) throw new ApiError('bad-request', RESPONSIVE_BOUNDS_MESSAGE);
      return { kind: 'save-width', width: value.width, label: labelOf(value.label) };
    case 'rename':
      if (!exactKeys(value, ['kind', 'viewport', 'label'])) return bad();
      if (typeof value.viewport !== 'string' || !VIEWPORT_ID_PATTERN.test(value.viewport)) return bad();
      return { kind: 'rename', viewport: value.viewport, label: labelOf(value.label) };
    case 'remove':
      if (!exactKeys(value, ['kind', 'viewport'])) return bad();
      if (typeof value.viewport !== 'string' || !VIEWPORT_ID_PATTERN.test(value.viewport)) return bad();
      return { kind: 'remove', viewport: value.viewport };
    default:
      return bad();
  }
};

/** Op `size`'s body as a fresh, fully typed request, or 400 with one sentence. Rules that need the design are the plan's. */
export const parseSizeRequest = (body: Obj): SizeRequest => {
  if (!exactKeys(body, ['op', 'screens', 'screen', 'action'])) return bad();
  if (typeof body.screens !== 'string' || !SHA256_PATTERN.test(body.screens)) return bad();
  if (typeof body.screen !== 'string' || !SCREEN_ID_PATTERN.test(body.screen)) return bad();
  return { op: 'size', screens: body.screens, screen: body.screen, action: sizeAction(body.action) };
};

// ---- the read ----

const isRecord = (value: JsonValue | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

type SizesRead = {
  design: DesignJson;
  /** The raw `screens` list, exactly as read. */
  rawScreens: JsonValue[];
  /** The raw `viewports` value: a list, or null when design.json has no `viewports` key (the defaults). */
  rawViewports: JsonValue[] | null;
  /** The hash every write and undo is checked against. */
  viewportsSha: string;
};

/**
 * design.json as the size op sees it: a canvas, the screen list the wall acted on, and a `viewports`
 * value it can safely add to (absent is the defaults; a value that isn't a list, or a list with no
 * usable size, is refused rather than written over).
 */
const readSizes = async (input: Parameters<OpModule<SizeRequest>['plan']>[0]): Promise<SizesRead> => {
  const { record, dir, request } = input;
  if (record.design.kind !== 'canvas') throw new ApiError('invalid', SIZES_NOT_CANVAS_MESSAGE);
  // The canvas, design.json and screen-list checks, with their own sentences.
  await readScreenList(record, dir, request.screens);
  const text = await readFile(path.join(dir, DESIGN_JSON_FILE), 'utf8').catch(() => {
    throw stale();
  });
  const { raw, design } = parseDesignJsonText(text, { kind: 'canvas', fallbackTitle: record.slug, fallbackTime: record.design.created });
  if (raw === null) throw new ApiError('invalid', DESIGN_JSON_UNREADABLE_MESSAGE);
  // The file changed between the two reads: not the list the wall acted on.
  if (screensStampOf(raw) !== request.screens || !Array.isArray(raw.screens)) throw stale();
  const value = raw.viewports;
  if (value !== undefined) {
    if (!Array.isArray(value)) throw new ApiError('invalid', SIZES_UNREADABLE_MESSAGE);
    const rawIds = new Set(value.flatMap((entry) => (isRecord(entry) && typeof entry.id === 'string' ? [entry.id] : [])));
    // No usable size listed: the wall shows the defaults, which aren't in the file to add to.
    if (!design.viewports.every((viewport) => rawIds.has(viewport.id))) throw new ApiError('invalid', SIZES_UNREADABLE_MESSAGE);
  }
  return { design, rawScreens: raw.screens, rawViewports: value === undefined ? null : value, viewportsSha: viewportsShaOf(value) };
};

// ---- planning helpers ----

/** The ids a screen shows, in design order. */
const shownIds = (screen: Pick<Screen, 'viewports'>, design: DesignJson): string[] =>
  design.viewports.filter((viewport) => screen.viewports === undefined || screen.viewports.includes(viewport.id)).map((viewport) => viewport.id);

/** Every id taken by a raw or shown size, so a new one never takes over an entry the agent wrote. */
const takenIds = (read: SizesRead): Set<string> =>
  new Set([...read.design.viewports.map((viewport) => viewport.id), ...(read.rawViewports ?? []).flatMap((entry) => (isRecord(entry) && typeof entry.id === 'string' ? [entry.id] : []))]);

/** The raw list a change appends to: the file's own list, or the defaults written out when it had none. */
const baseRawViewports = (read: SizesRead): JsonValue[] => read.rawViewports ?? read.design.viewports.map((viewport) => viewportJson(viewport));

/**
 * The raw screen list with `changes` (screen id → its new `viewports` subset) applied to the listed
 * entries; null when a screen to change is no longer listed (the list moved on).
 */
const withSubsets = (raw: readonly JsonValue[], changes: ReadonlyMap<string, readonly string[]>): JsonValue[] | null => {
  const next = [...raw];
  const done = new Set<string>();
  for (const slot of listedSlots(raw)) {
    const subset = changes.get(slot.id);
    const entry = raw[slot.index];
    if (subset === undefined || !isRecord(entry)) continue;
    next[slot.index] = { ...entry, viewports: [...subset] };
    done.add(slot.id);
  }
  return done.size === changes.size ? next : null;
};

/**
 * When a NEW size joins the design, every listed screen that showed every size (no subset) gets the
 * current list written out, so only the screens the user chose show the new one.
 */
const pinOthers = (design: DesignJson, changes: Map<string, readonly string[]>): void => {
  const all = design.viewports.map((viewport) => viewport.id);
  for (const screen of design.screens) {
    if (screen.viewports === undefined && !changes.has(screen.id)) changes.set(screen.id, all);
  }
};

type Planned = { label: string; detail?: string; ledger: OpPlan['ledger']; subsets: Map<string, readonly string[]>; nextViewports: JsonValue[] | null };

/** The one design.json step: the subsets and the sizes in one stamp-checked write, undone as one. */
const sizesStep = (request: SizeRequest, read: SizesRead, planned: Planned): PlannedStep => {
  const nextScreens = withSubsets(read.rawScreens, planned.subsets);
  if (nextScreens === null) throw stale();
  const subsets = planned.subsets;
  // What the write leaves in `viewports`: the new list, or the value as read (absent stays absent).
  const written: JsonValue[] | null = planned.nextViewports ?? read.rawViewports;
  return {
    kind: 'screens',
    expectStamp: request.screens,
    mutate: (raw) => {
      const next = Array.isArray(raw) ? withSubsets(raw, subsets) : null;
      if (next === null) throw stale();
      return next;
    },
    viewports: (raw) => {
      // Inside the store lock, on every attempt: the sizes must still be exactly what this plan read.
      if (viewportsShaOf(raw) !== read.viewportsSha) throw stale();
      return written === null ? null : structuredClone(written);
    },
    undo: (afterStamp) => ({
      kind: 'screens',
      before: structuredClone(read.rawScreens),
      afterStamp,
      viewports: { before: read.rawViewports === null ? null : structuredClone(read.rawViewports), afterSha: viewportsShaOf(written ?? undefined) },
    }),
  };
};

/** A new size's design.json entry, or the identical size the design already has. */
const findOrMake = (read: SizesRead, shape: NewSize): { viewport: Viewport; isNew: boolean } => {
  const existing = read.design.viewports.find((viewport) => sameSize(viewport, shape));
  if (existing !== undefined) return { viewport: existing, isNew: false };
  if (read.design.viewports.length >= VIEWPORTS_MAX) throw new ApiError('invalid', SIZES_CAP_MESSAGE);
  const id = newViewportId(shape.label, takenIds(read));
  if (id === null) throw new ApiError('conflict', NO_SIZE_ID_MESSAGE);
  return { viewport: { id, ...shape }, isNew: true };
};

/** Add a size to one screen: shared by Add size and Save as a size. */
const addToScreen = (read: SizesRead, screen: Screen, shape: NewSize): { viewport: Viewport; subsets: Map<string, readonly string[]>; nextViewports: JsonValue[] | null } => {
  const shown = shownIds(screen, read.design);
  const { viewport, isNew } = findOrMake(read, shape);
  if (shown.includes(viewport.id)) throw new ApiError('invalid', SIZE_ALREADY_MESSAGE);
  const subsets = new Map<string, readonly string[]>();
  if (isNew) pinOthers(read.design, subsets);
  const order = [...read.design.viewports.map((one) => one.id), ...(isNew ? [viewport.id] : [])];
  subsets.set(screen.id, order.filter((id) => id === viewport.id || shown.includes(id)));
  return { viewport, subsets, nextViewports: isNew ? [...baseRawViewports(read), viewportJson(viewport)] : null };
};

const screenOf = (read: SizesRead, id: string): Screen => {
  const screen = read.design.screens.find((one) => one.id === id);
  // The stamp matched, so the list is the one the wall showed: a screen that isn't on it is a wrong request.
  if (screen === undefined) return bad();
  return screen;
};

const sizeText = (width: number, height: number): string => `${width}×${height}`;

// ---- the actions ----

const planAdd = (read: SizesRead, screen: Screen, action: Extract<SizeAction, { kind: 'add' }>): Planned => {
  const added = addToScreen(read, screen, action.viewport);
  const name = quoted(added.viewport.label);
  const title = quoted(screen.title);
  return {
    label: `Added the size ${name} to ${title}`,
    ledger: { kind: 'size', screen: title, action: 'add', label: name },
    subsets: added.subsets,
    nextViewports: added.nextViewports,
  };
};

const planSaveWidth = (read: SizesRead, screen: Screen, action: Extract<SizeAction, { kind: 'save-width' }>): Planned => {
  const responsive = read.design.viewports.find((viewport) => viewport.kind === 'responsive' && shownIds(screen, read.design).includes(viewport.id));
  if (responsive === undefined) throw new ApiError('invalid', NO_RESPONSIVE_MESSAGE);
  const added = addToScreen(read, screen, { label: action.label, width: action.width, height: responsive.height });
  const title = quoted(screen.title);
  return {
    label: `Saved ${title} at ${action.width.toLocaleString('en-US')} wide as the size ${quoted(added.viewport.label)}`,
    ledger: { kind: 'size', screen: title, action: 'save-width', label: String(action.width) },
    subsets: added.subsets,
    nextViewports: added.nextViewports,
  };
};

/** The screens that change with this one: its flow, row or direction group, each only where it shows `viewport`. */
const groupShowing = (design: DesignJson, screen: Screen, viewport: string): Screen[] => {
  const plan = planWall(design.screens, design.viewports, NO_CHOICES);
  const unit = unitsOf(plan).get(screen.id) ?? screen.id;
  const ids = new Set([screen.id, ...rowScreenIdsOf(plan, unit)]);
  return design.screens.filter((one) => ids.has(one.id) && shownIds(one, design).includes(viewport));
};

const planChange = (read: SizesRead, screen: Screen, action: Extract<SizeAction, { kind: 'change' }>): Planned => {
  const { design } = read;
  const from = design.viewports.find((viewport) => viewport.id === action.viewport);
  // The size the wall showed is gone, or this screen no longer shows it.
  if (from === undefined || !shownIds(screen, design).includes(from.id)) throw stale();
  const kind = from.kind ?? 'fixed';
  let shape: NewSize = { label: from.label, width: action.width, height: action.height, ...(kind === 'fixed' ? {} : { kind }) };
  if (kind === 'responsive' && !isResponsiveWidth(action.width)) throw new ApiError('bad-request', RESPONSIVE_BOUNDS_MESSAGE);
  if (kind === 'print' && from.paper !== undefined) {
    const paper = paperOf(action.width, action.height);
    if (paper === null) throw new ApiError('bad-request', PAPER_MESSAGE);
    shape = { ...shape, ...paper };
  }
  if (sameSize(from, shape)) throw new ApiError('invalid', SIZE_SAME_MESSAGE);

  const group = groupShowing(design, screen, from.id);
  const moving = new Set(group.map((one) => one.id));
  const users = design.screens.filter((one) => shownIds(one, design).includes(from.id));
  const title = quoted(screen.title);
  const more = group.length - 1;
  const who = more > 0 ? `${title} and ${more} more` : title;
  const label = `Changed ${who} at ${quoted(from.label)} to ${sizeText(action.width, action.height)}`;
  const ledger: OpPlan['ledger'] = { kind: 'size', screen: title, action: 'change', label: sizeText(action.width, action.height) };
  const identical = design.viewports.find((viewport) => viewport.id !== from.id && sameSize(viewport, shape));

  if (identical === undefined && users.every((one) => moving.has(one.id))) {
    // Only these screens use the size: change it in place, so its comments and arranged positions stay.
    const base = baseRawViewports(read);
    const at = base.findIndex((entry) => isRecord(entry) && entry.id === from.id);
    const entry = base[at];
    if (!isRecord(entry)) throw stale();
    const changed: JsonObject = { ...entry, width: action.width, height: action.height };
    if (shape.paper !== undefined && shape.orientation !== undefined) {
      changed.paper = shape.paper;
      changed.orientation = shape.orientation;
    }
    const nextViewports = [...base];
    nextViewports[at] = changed;
    return { label, ledger, subsets: new Map(), nextViewports };
  }

  // Other screens keep the old size: these move to an identical size the design has, or to a new one.
  const target = identical ?? findOrMake(read, { ...shape, label: newLabelOf(from.label, action.width, action.height) }).viewport;
  const isNew = identical === undefined;
  const subsets = new Map<string, readonly string[]>();
  if (isNew) pinOthers(design, subsets);
  for (const one of group) {
    const shown = shownIds(one, design);
    const swapped = shown.map((id) => (id === from.id ? target.id : id));
    subsets.set(one.id, [...new Set(swapped)]);
  }
  return { label, ledger, subsets, nextViewports: isNew ? [...baseRawViewports(read), viewportJson(target)] : null };
};

/** The size the user acted on: it must still be on the design and on this screen (the board's menu named it). */
const sizeOnScreen = (read: SizesRead, screen: Screen, id: string): Viewport => {
  const viewport = read.design.viewports.find((one) => one.id === id);
  if (viewport === undefined || !shownIds(screen, read.design).includes(id)) throw stale();
  return viewport;
};

const planRename = (read: SizesRead, screen: Screen, action: Extract<SizeAction, { kind: 'rename' }>): Planned => {
  const from = sizeOnScreen(read, screen, action.viewport);
  if (action.label.normalize('NFC') === from.label.normalize('NFC')) throw new ApiError('invalid', SIZE_NAME_SAME_MESSAGE);
  const wanted = sizeNameKey(action.label);
  if (read.design.viewports.some((one) => one.id !== from.id && sizeNameKey(one.label) === wanted)) throw new ApiError('invalid', SIZE_NAME_TAKEN_MESSAGE);
  // Only the first raw entry with this id is the one the wall shows (a repeat is skipped), so only it is renamed.
  const nextViewports = [...baseRawViewports(read)];
  const at = nextViewports.findIndex((entry) => isRecord(entry) && entry.id === from.id);
  const entry = nextViewports[at];
  if (!isRecord(entry)) throw stale();
  nextViewports[at] = { ...entry, label: action.label };
  const name = quoted(action.label);
  return {
    label: `Renamed the size ${quoted(from.label)} to ${name}`,
    ledger: { kind: 'size', screen: quoted(screen.title), action: 'rename', label: name, from: quoted(from.label) },
    subsets: new Map(),
    nextViewports,
  };
};

/**
 * Remove a size from the design. Screens that showed it with others keep the others; a screen that showed
 * only it keeps its file and falls back to a size its flow, row or direction group still shows (so the group
 * stays one), else the design's first size. Screens that showed every size show the rest. The last size stays.
 */
const planRemove = (read: SizesRead, screen: Screen, action: Extract<SizeAction, { kind: 'remove' }>): Planned => {
  const { design } = read;
  const gone = sizeOnScreen(read, screen, action.viewport);
  const rest = design.viewports.filter((one) => one.id !== gone.id);
  const first = rest[0];
  if (first === undefined) throw new ApiError('invalid', SIZE_LAST_MESSAGE);
  const after = new Map(design.screens.map((one) => [one.id, shownIds(one, design).filter((id) => id !== gone.id)]));
  const plan = planWall(design.screens, design.viewports, NO_CHOICES);
  const units = unitsOf(plan);
  const subsets = new Map<string, readonly string[]>();
  const fellBack: { title: string; to: Viewport }[] = [];
  for (const one of design.screens) {
    if (one.viewports === undefined || !one.viewports.includes(gone.id)) continue;
    const left = after.get(one.id) ?? [];
    if (left.length > 0) {
      subsets.set(one.id, left);
      continue;
    }
    const group = rowScreenIdsOf(plan, units.get(one.id) ?? one.id);
    const shared = rest.find((size) => group.some((id) => id !== one.id && (after.get(id) ?? []).includes(size.id))) ?? first;
    subsets.set(one.id, [shared.id]);
    fellBack.push({ title: quoted(one.title), to: shared });
  }
  const nextViewports = baseRawViewports(read).filter((entry) => !(isRecord(entry) && entry.id === gone.id));
  const name = quoted(gone.label);
  const targets = new Set(fellBack.map((one) => one.to.id));
  const detail =
    fellBack.length === 0
      ? undefined
      : targets.size > 1
        ? `${fellBack.length} screens now show another size.`
        : `${fellBack.length === 1 ? (fellBack[0]?.title ?? '') : `${fellBack.length} screens`} now ${fellBack.length === 1 ? 'shows' : 'show'} ${quoted(fellBack[0]?.to.label ?? '')}.`;
  return {
    label: `Removed the size ${name}`,
    ...(detail !== undefined ? { detail } : {}),
    ledger: { kind: 'size', screen: quoted(screen.title), action: 'remove', label: name },
    subsets,
    nextViewports,
  };
};

/** "Laptop 1200×800", cut to the label limit from the name's end, never mid-size. */
const newLabelOf = (label: string, width: number, height: number): string => {
  const size = ` ${sizeText(width, height)}`;
  return `${label.slice(0, Math.max(1, VIEWPORT_LABEL_MAX - size.length)).trimEnd()}${size}`;
};

export const sizeOp: OpModule<SizeRequest> = {
  async plan(input): Promise<OpPlan> {
    const { request } = input;
    const read = await readSizes(input);
    const screen = screenOf(read, request.screen);
    const { action } = request;
    const planned =
      action.kind === 'add'
        ? planAdd(read, screen, action)
        : action.kind === 'save-width'
          ? planSaveWidth(read, screen, action)
          : action.kind === 'rename'
            ? planRename(read, screen, action)
            : action.kind === 'remove'
              ? planRemove(read, screen, action)
              : planChange(read, screen, action);
    return { label: planned.label, ...(planned.detail !== undefined ? { detail: planned.detail } : {}), steps: [sizesStep(request, read, planned)], ledger: planned.ledger };
  },
};
