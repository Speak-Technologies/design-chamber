// The one pipeline every hand edit runs through (Phase 2 technical design §2.4, AD-1 to AD-7;
// PS E1 to E12).
//
//   apply(slug, body):
//     design resolved (404 "no longer in your Designs folder") → request shape (400/413)
//     → versions.userEdit (the per-slug chain):
//         precheck: the op module plans from the bytes on disk (stale check against the
//                   request's stamps, caps, link refusal, verify); every step checked against
//                   the writable set (07-7). Nothing written, no version.
//         version first ("Before your edits", or coalesced, AD-4)
//         apply:    the steps in order, each a compare-and-swap or a no-replace move, the
//                   self-write recorded right before its rename; a failed multi-step op rolls
//                   back the steps done (§2.9); the user's events (origin "user"); the undo
//                   record and ledger entry appended through the edits.json queue.
//   undo(slug, id): the recorded reverse steps through the same chain, each guarded by the hash
//                   or stamp this edit left (E9).
//
// E1: nothing here is reachable from a frame. The only callers are the routes, which only the
// page and the rail call, from Design Chamber's own controls (§2.11).
//
// The file mechanics (compare-and-swap, no-replace creates and moves, busy retries, self-write
// records, rollback order) live in `execute.ts`, shared with a design system's hand edits
// (Phase 2.5 §5.3); what each step means for a design stays here.

import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import type { EditRequest, EditResponse, EditStamps, EditTarget, FileStamp, LayoutEditRequest, LayoutReason, TokensResponse, TweakValue, UndoEditResponse } from '../../shared/api.ts';
import { isDesignStylesheetRel } from '../../shared/css-edit.ts';
import { isMediaAssetRel } from '../../shared/media-sniff.ts';
import { DESIGN_JSON_FILE, ENTRY_FILE } from '../../shared/design-json.ts';
import { applyLayoutPatch, checkPatch, guardsHold, LAYOUT_FILE, LayoutPatchError, patchOf, serializeLayout, utf8Length, type CheckedOp } from '../../shared/layout-json.ts';
import type { JsonObject, JsonValue } from '../../shared/types.ts';
import {
  DIRECTION_OPTIONS_MAX,
  EDIT_ID_PATTERN,
  EDIT_PROBE_ID_MAX,
  EDIT_PROBE_SCAN_MAX,
  LAYOUT_JSON_MAX_BYTES,
  SCREEN_ID_PATTERN,
  SCREENS_MAX,
  SHA256_PATTERN,
  SYSTEM_TOKEN_NAME_PATTERN,
  TEXT_EDIT_MAX,
  TWEAK_VAR_PATTERN,
  TWEAKS_MAX,
  BRIDGE_TAG_MAX,
} from '../../shared/limits.ts';
import type { ChangeHub, DesignRecord, DesignStore, Logger, SelfWrites, ServiceContext, SettingsStore, WriteHooks } from '../context.ts';
import type { Guard } from '../guard/guard.ts';
import { textEditOf, textFileName, type TextStep } from '../guard/text-adapter.ts';
import { ApiError } from '../http.ts';
import { resolvePlainTarget } from '../paths.ts';
import { folderErrorSentence } from '../root.ts';
import { screensStampOf, viewportsShaOf } from '../store.ts';
import { ensureVersionsService, toSummary, VERSION_BYTES_WORDS, VERSION_FILES_WORDS, type UserEditReason, type VersionsService, type WrittenFile } from '../versions.ts';
import { BUSY_MESSAGE, codeOf, createStepExecutor, executeSteps, ROLLED_BACK_MESSAGE, sha256, UNDO_GONE_MESSAGE, type ExecPlace, type ExecRun, type MoveAlternatives } from './execute.ts';
import { applyUndone, appendEdit, clearLedger, createEditsFile, findUndo, isDrawingsRel, isEditableRel, isLayoutRel, screenIdOfFile, type EditsFileStore, type UndoRecord, type UndoStep } from './file.ts';
import { readLayoutFile } from '../layout-file.ts';
import type { OpInput, OpModules, OpPlan, PlannedStep } from './op-module.ts';
import { cssOp, parseCssRequest } from './ops-css.ts';
import { ensureAssetsFolder, mediaOp, mediaPastVersionsMessage, parseMediaRequest } from './ops-media.ts';
import { elementOp, parseElementRequest } from './ops-element.ts';
import { gotoOp, parseGotoRequest } from './ops-goto.ts';
import { LAYOUT_STALE_MESSAGE, layoutOp } from './ops-layout.ts';
import { parseReplaceRequest, replaceTextOp } from './ops-replace.ts';
import { screensOp } from './ops-screens.ts';
import { parseSizeRequest, sizeOp } from './ops-sizes.ts';
import { parseStyleRequest, parseWhere, styleOp } from './ops-style.ts';
import { textOp } from './ops-text.ts';
import { readTokens, tokensOp } from './ops-tokens.ts';
import { tokensResetOp } from './ops-tokens-reset.ts';
import { parseUseTokenRequest, useTokenOp } from './ops-use-token.ts';
import { parseWallRequest, WALL_STALE_MESSAGE, wallOp } from './ops-walls.ts';
import { ensureTrashDir, isOwnTrashPlace, nextTrashPlace, trashPlaceOf, trashStampOf, TRASH_PREFIX } from './trash.ts';

// ---- the fixed op map (T3, T4, T5 replace only their module, never this table) ----

export const DEFAULT_OPS: OpModules = {
  text: textOp,
  tokens: tokensOp,
  reorder: screensOp,
  duplicate: screensOp,
  'trash-screen': screensOp,
  'keep-direction': screensOp,
  // Phase 2.5 §6.4 "Reset to system" (T7).
  'token-reset': tokensResetOp,
  // Phase 4 library and canvas §F: T0 stubs, each replaced by its package.
  layout: layoutOp,
  wall: wallOp,
  size: sizeOp,
  style: styleOp,
  css: cssOp,
  element: elementOp,
  media: mediaOp,
  goto: gotoOp,
  'replace-text': replaceTextOp,
  // Borrowed features, item 5b: Use this token.
  'use-token': useTokenOp,
};

// ---- sentences (§2.8) ----

export const GONE_MESSAGE = 'That design is no longer in your Designs folder.';
export const BAD_EDIT_MESSAGE = "Design Chamber couldn't read that edit. Nothing was saved.";
export const TOO_LONG_MESSAGE = "That's too long to edit here. Ask the agent instead.";
/** Any other edit that would leave the design too large to keep a version (op `media`'s Replace has its own sentence). */
export const editPastVersionsMessage = (over: 'bytes' | 'files'): string =>
  `This change would take the design past ${over === 'bytes' ? VERSION_BYTES_WORDS : VERSION_FILES_WORDS}, which is the most it can keep versions of. Ask the agent to remove files you no longer use, then try again.`;
export { BUSY_MESSAGE, ROLLED_BACK_MESSAGE, UNDO_GONE_MESSAGE };
export const UNDO_STALE_MESSAGE = "This file changed after your edit, so it can't be undone here. Restore the version 'Before your edits' from Versions.";

const SCREEN_LIST_STALE = 'The screen list changed while you were working. Nothing was changed.';
const FILE_STALE = 'This file changed while you were editing. Nothing was saved.';

/** Each op's stale sentence: a stamp or hash that moved, a lost compare-and-swap, or a torn version first. */
export const STALE_MESSAGES: Readonly<Record<EditRequest['op'], string>> = {
  text: FILE_STALE,
  tokens: 'tokens.css changed since you started. Your values are still shown.',
  reorder: SCREEN_LIST_STALE,
  duplicate: SCREEN_LIST_STALE,
  'trash-screen': SCREEN_LIST_STALE,
  'keep-direction': SCREEN_LIST_STALE,
  'token-reset': 'This override changed since you opened the update. Reload and try again.',
  // Phase 4 library and canvas: each package may refine its own sentence.
  layout: LAYOUT_STALE_MESSAGE,
  wall: WALL_STALE_MESSAGE,
  size: "The design's sizes changed while you were working. Nothing was changed.",
  style: FILE_STALE,
  css: FILE_STALE,
  element: FILE_STALE,
  media: FILE_STALE,
  goto: FILE_STALE,
  'replace-text': 'A file changed since you searched. Search again; nothing was replaced.',
  'use-token': FILE_STALE,
};

const VERSION_LABELS: Readonly<Record<UserEditReason, string>> = {
  'user-edit': 'Before your edits',
  'keep-direction': 'Before keeping a direction',
  // Phase 2.5 §5.4 (the link service's versions; the labels match the versions list).
  'system-change': 'Before changing the design system',
  'system-update': 'Before updating the design system',
  // Phase 2.5 §6.3 (a system's re-sync, `systems/edits.ts`).
  resync: 'Before re-sync',
  // Phase 2.5 §5.10 (an agent-triggered snapshot refresh of a repo-backed system).
  'repo-read': 'Before reading the repo',
};

export const partWayMessage = (reason: UserEditReason): string =>
  `Something went wrong part way. The version '${VERSION_LABELS[reason]}' holds everything as it was; restore it from Versions.`;

/** Phase 2.5 §3.2: overrides one Reset to system may remove at once. */
export const TOKEN_RESET_NAMES_MAX = 200;

// ---- request shape (pure, §10.2) ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (): never => {
  throw new ApiError('bad-request', BAD_EDIT_MESSAGE);
};
const sha = (value: unknown): string => (typeof value === 'string' && SHA256_PATTERN.test(value) ? value : bad());
const screenId = (value: unknown): string => (typeof value === 'string' && SCREEN_ID_PATTERN.test(value) ? value : bad());
const count = (value: unknown, max: number): number => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : bad());
/** Editor text: a string; over `TEXT_EDIT_MAX` is the 413 sentence (content rules are the text op's, §3.4). */
const editorText = (value: unknown): string => {
  if (typeof value !== 'string') return bad();
  if (value.length > TEXT_EDIT_MAX) throw new ApiError('too-large', TOO_LONG_MESSAGE);
  return value;
};

const fileStamp = (value: unknown): FileStamp => {
  if (!isObj(value)) return bad();
  const size = count(value.size, Number.MAX_SAFE_INTEGER);
  const { mtime } = value;
  if (mtime !== null && !(typeof mtime === 'string' && mtime.length <= 40 && Number.isFinite(Date.parse(mtime)))) return bad();
  return { size, mtime };
};

const editTarget = (value: unknown): EditTarget => {
  if (!isObj(value)) return bad();
  const { tag, id, text } = value;
  if (typeof tag !== 'string' || !/^[a-z][a-z0-9-]*$/.test(tag) || tag.length > BRIDGE_TAG_MAX) return bad();
  if (!(id === null || (typeof id === 'string' && id.length >= 1 && id.length <= EDIT_PROBE_ID_MAX))) return bad();
  if (typeof text !== 'string' || text.length > TEXT_EDIT_MAX + 1) return bad();
  const sameCount = count(value.sameCount, EDIT_PROBE_SCAN_MAX);
  const sameIndex = count(value.sameIndex, EDIT_PROBE_SCAN_MAX);
  if (sameCount > 0 && sameIndex >= sameCount) return bad();
  return { tag, id, text, sameIndex, sameCount };
};

const uniqueIds = (ids: readonly string[]): boolean => new Set(ids).size === ids.length;

const LAYOUT_REASONS: ReadonlySet<LayoutReason> = new Set<LayoutReason>(['move', 'resize', 'tidy', 'lock', 'group', 'note', 'guides', 'thumbnail', 'align']);

/**
 * Op `layout` (Phase 4 AD-C3): the patch checked strictly here (closed paths, every value against its
 * path), so a bad patch is a 400 before anything is read. `restart: true` is the user's yes to "Start a
 * new arrangement?" over an unreadable layout.json; it is only read here and by the op.
 */
const layoutRequest = (body: Obj): LayoutEditRequest => {
  const keys = Object.keys(body).filter((key) => key !== 'op' && key !== 'restart');
  if (keys.length !== 3 || !keys.includes('base') || !keys.includes('patch') || !keys.includes('reason')) return bad();
  const base = body.base === null ? null : sha(body.base);
  const reason = typeof body.reason === 'string' && LAYOUT_REASONS.has(body.reason as LayoutReason) ? (body.reason as LayoutReason) : bad();
  if (!(body.restart === undefined || body.restart === true)) return bad();
  let patch: CheckedOp[];
  try {
    patch = checkPatch(body.patch);
  } catch (error) {
    if (error instanceof LayoutPatchError) throw new ApiError('bad-request', error.message);
    throw error;
  }
  // Safe: `patchOf` writes every path with `pathOf`, which never answers an empty tuple.
  const request: LayoutEditRequest = { op: 'layout', base, patch: patchOf(patch) as LayoutEditRequest['patch'], reason };
  return { ...request, ...(body.restart === true ? { restart: true as const } : {}) };
};

/**
 * The request as a fresh, fully typed object (only known keys), or 400 with one sentence. Rules
 * that need the design (the exact screen set, a knob's range) are the op module's.
 */
export const parseEditRequest = (body: unknown): EditRequest => {
  if (!isObj(body)) return bad();
  switch (body.op) {
    case 'text': {
      const screen = body.screen === null ? null : screenId(body.screen);
      return { op: 'text', screen, base: sha(body.base), target: editTarget(body.target), before: editorText(body.before), after: editorText(body.after) };
    }
    case 'tokens': {
      if (!Array.isArray(body.values) || body.values.length === 0 || body.values.length > TWEAKS_MAX) return bad();
      const values: TweakValue[] = body.values.map((entry: unknown): TweakValue => {
        if (!isObj(entry) || typeof entry.var !== 'string' || !TWEAK_VAR_PATTERN.test(entry.var)) return bad();
        const { value } = entry;
        if (typeof value === 'number' && Number.isFinite(value)) return { var: entry.var, value };
        if (typeof value === 'string' && value.length >= 1 && value.length <= 100) return { var: entry.var, value };
        return bad();
      });
      if (!uniqueIds(values.map((entry) => entry.var))) return bad();
      return { op: 'tokens', base: sha(body.base), values };
    }
    case 'reorder': {
      if (!Array.isArray(body.order) || body.order.length === 0 || body.order.length > SCREENS_MAX) return bad();
      const order = body.order.map(screenId);
      if (!uniqueIds(order)) return bad();
      return { op: 'reorder', screens: sha(body.screens), order };
    }
    case 'duplicate':
      return { op: 'duplicate', screens: sha(body.screens), id: screenId(body.id), file: fileStamp(body.file) };
    case 'trash-screen':
      return { op: 'trash-screen', screens: sha(body.screens), id: screenId(body.id), file: body.file === null ? null : fileStamp(body.file) };
    case 'keep-direction': {
      if (!Array.isArray(body.files) || body.files.length < 2 || body.files.length > DIRECTION_OPTIONS_MAX + 1) return bad();
      const files = body.files.map((entry: unknown) => {
        if (!isObj(entry)) return bad();
        return { id: screenId(entry.id), file: entry.file === null ? null : fileStamp(entry.file) };
      });
      if (!uniqueIds(files.map((entry) => entry.id))) return bad();
      return { op: 'keep-direction', screens: sha(body.screens), of: screenId(body.of), keep: screenId(body.keep), files };
    }
    case 'token-reset': {
      // Phase 2.5 §6.4: 1..200 distinct token names; whether each is an override is the op's rule.
      if (!Array.isArray(body.names) || body.names.length === 0 || body.names.length > TOKEN_RESET_NAMES_MAX) return bad();
      const names = body.names.map((name: unknown) => (typeof name === 'string' && SYSTEM_TOKEN_NAME_PATTERN.test(name) ? name : bad()));
      if (!uniqueIds(names)) return bad();
      return { op: 'token-reset', base: sha(body.base), names };
    }
    // Phase 4 library and canvas §F: each package adds its request check here with its module. Until then the
    // op is refused before anything is read beyond the design's record.
    case 'layout':
      return layoutRequest(body);
    // WP-C5a: hand styling and element moves (AD-H1, AD-H2, AD-H5).
    case 'style':
      return parseStyleRequest(body);
    case 'element':
      return parseElementRequest(body);
    // WP-C3 walls (AD-C4).
    case 'wall':
      return parseWallRequest(body);
    // WP-C4 sizes (AD-C7).
    case 'size':
      return parseSizeRequest(body);
    // WP-C5b: the Code panel's Save (AD-H4).
    case 'css':
      return parseCssRequest(body, parseWhere);
    // WP-C5b: Replace and Crop (AD-H6).
    case 'media':
      return parseMediaRequest(body);
    // WP-C6: destinations, and find and replace (AD-H7).
    case 'goto':
      return parseGotoRequest(body);
    case 'replace-text':
      return parseReplaceRequest(body);
    // Borrowed features, item 5b: Use this token.
    case 'use-token':
      return parseUseTokenRequest(body);
    default:
      return bad();
  }
};

// ---- writable set (pure, §2.3, 07-7) ----

const listedScreen = (record: DesignRecord, rel: string): boolean => {
  const id = screenIdOfFile(rel);
  return id !== null && record.design.screens.some((screen) => screen.id === id);
};

/**
 * Whether an op may take this step on this design. A module that plans anything else is a bug:
 * the pipeline refuses the whole plan before the version, so no op can reach assets, DESIGN.md,
 * `.chamber`, `.versions`, another design's trash or a path outside the design.
 */
export const stepAllowed = (op: EditRequest['op'], record: DesignRecord, slug: string, step: PlannedStep): boolean => {
  const screenOp = op === 'reorder' || op === 'duplicate' || op === 'trash-screen' || op === 'keep-direction';
  switch (step.kind) {
    case 'write':
      if (op === 'layout' || op === 'wall') return record.design.kind === 'canvas' && isLayoutRel(step.rel);
      // A shared rule (WP-C5b, T7): one of the design's own stylesheets, never system/ or tokens.css.
      if ((op === 'style' || op === 'css') && isDesignStylesheetRel(step.rel)) return true;
      // Replace all (AD-H7, T5): the page's entry or listed screens; on a canvas also layout.json for the notes' text, and drawings.json.
      if (op === 'replace-text' && (isLayoutRel(step.rel) || isDrawingsRel(step.rel))) return record.design.kind === 'canvas';
      // Text, style, element, media, link, replace and token edits only ever write an artboard's own file (AD-H2, AD-H6, AD-H7, T7).
      if (op === 'text' || op === 'style' || op === 'css' || op === 'element' || op === 'media' || op === 'goto' || op === 'replace-text' || op === 'use-token') return record.design.kind === 'page' ? step.rel === ENTRY_FILE : record.design.kind === 'canvas' && listedScreen(record, step.rel);
      return (op === 'tokens' || op === 'token-reset') && step.rel === 'tokens.css';
    case 'create':
      if (op === 'layout' || op === 'replace-text') return record.design.kind === 'canvas' && isLayoutRel(step.rel);
      // A Replace adds one new file under assets/ (AD-H6, T8): a cleaned name, a media extension, never a replace.
      if (op === 'media') return isMediaAssetRel(step.rel);
      // A wall op creates layout.json when there is none yet; a wall duplicate also creates its copies' screen files.
      if (op === 'wall' && record.design.kind === 'canvas' && isLayoutRel(step.rel)) return true;
      return (op === 'duplicate' || op === 'wall') && record.design.kind === 'canvas' && screenIdOfFile(step.rel) !== null && !listedScreen(record, step.rel);
    case 'move':
      if (record.design.kind !== 'canvas' || !listedScreen(record, step.from)) return false;
      if (op === 'trash-screen' || op === 'wall') return isOwnTrashPlace(step.to, slug);
      if (op === 'keep-direction') return isOwnTrashPlace(step.to, slug) || listedScreen(record, step.to);
      return false;
    case 'screens':
      // Only op `size` changes the design's sizes along with the list.
      if (step.viewports !== undefined) return op === 'size' && record.design.kind === 'canvas';
      return (screenOp || op === 'wall' || op === 'size') && record.design.kind === 'canvas';
    case 'comments':
      return op === 'keep-direction' && record.design.kind === 'canvas';
  }
};

// ---- the service ----

export type EditService = {
  /** Brand so `ensureEditService` recognises an already-wired instance. */
  __dcEditService?: true;
  apply(slug: string, body: unknown): Promise<EditResponse>;
  undo(slug: string, id: string): Promise<UndoEditResponse>;
  /** Ledger entries with `seq ≤ upTo` removed (idempotent); 400 for a position never handed out. */
  clearHandEdits(slug: string, upTo: number): Promise<void>;
  readTokens(slug: string): Promise<TokensResponse>;
  /** The design's edits.json queue (T6 reads the ledger through it). */
  editsFile: EditsFileStore;
};

export type EditServiceDeps = {
  store: DesignStore;
  versions: VersionsService;
  hub: ChangeHub;
  selfWrites: SelfWrites;
  settings: SettingsStore;
  log: Logger;
  now?: () => Date;
  /** The op map (tests pass fakes); `DEFAULT_OPS` otherwise. */
  ops?: OpModules;
  editsFile?: EditsFileStore;
  /** The GET /tokens reader; `readTokens` from ops-tokens.ts otherwise. */
  readTokens?: (record: DesignRecord, dir: string) => Promise<TokensResponse>;
  /** Pause before a busy retry (40/80/120 ms outside tests). */
  pause?: (ms: number) => Promise<void>;
  /** Keeps what was just saved while the agent's turn runs (guard/guard.ts): asked per save, as the guard comes later. */
  guard?: () => Pick<Guard, 'note' | 'replaced'> | undefined;
  /** A finished file upload's bytes, once (op `media`): `ctx.uploads.takeBytes` in the service. */
  takeUpload?: (uploadId: string) => Buffer;
};

/** `e_` + 20 hex characters (inside `EDIT_ID_PATTERN`). */
const mintEditId = (): string => `e_${randomBytes(10).toString('hex')}`;

/** A trash destination taken meanwhile moves on to the next `-n`; any other taken destination is stale. */
const TRASH_ALTERNATIVES: MoveAlternatives = {
  renamable: (place) => place.startsWith(TRASH_PREFIX),
  next: (place) => nextTrashPlace(place),
};

/** What one run of steps (forward or reverse) left: for the events, the answer and the coalescing tree. */
type Run = ExecRun & {
  slug: string;
  dir: string;
  staleMessage: string;
  trashDir: () => Promise<string>;
  hooks: WriteHooks;
  written: WrittenFile[];
  /** The text writes, per file: the file before the first, and each with the stretches it changed. */
  saves: Map<string, { base: string; bytes: Uint8Array; steps: TextStep[] }>;
  files: Set<string>;
  designJson: boolean;
  stamps: EditStamps;
};

export const createEditService = (deps: EditServiceDeps): EditService => {
  const { store, versions, hub, selfWrites, settings, log } = deps;
  const now = deps.now ?? (() => new Date());
  const ops = deps.ops ?? DEFAULT_OPS;
  const editsFile = deps.editsFile ?? createEditsFile({ log });
  const tokensReader = deps.readTokens ?? readTokens;
  const pause = deps.pause ?? ((ms: number) => delay(ms));
  const exec = createStepExecutor({ selfWrites, pause });

  const stale = (run: Run): ApiError => exec.stale(run);

  /** The design as it is now; gone → the edit routes' own 404 sentence. */
  const recordOf = async (slug: string): Promise<DesignRecord> => {
    try {
      return await store.get(slug);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not-found') throw new ApiError('not-found', GONE_MESSAGE);
      throw error;
    }
  };

  /** A `not-found` from anywhere is the gone sentence only when the design really is gone (a missing screen is not). */
  const goneOr = async (slug: string, error: unknown): Promise<unknown> => {
    if (!(error instanceof ApiError) || error.code !== 'not-found' || error.message === UNDO_GONE_MESSAGE || error.message === GONE_MESSAGE) return error;
    const present = await store.dir(slug).then(
      () => true,
      () => false,
    );
    return present ? error : new ApiError('not-found', GONE_MESSAGE);
  };

  const newRun = (slug: string, dir: string, staleMessage: string): Run => {
    let trash: Promise<string> | null = null;
    const trashDir = (): Promise<string> => (trash ??= ensureTrashDir(settings.root()));
    const run: Run = {
      key: slug,
      slug,
      dir,
      staleMessage,
      trashDir,
      hooks: { beforeRename: (bytes) => selfWrites.record(slug, DESIGN_JSON_FILE, sha256(bytes), bytes.length) },
      written: [],
      saves: new Map(),
      files: new Set(),
      designJson: false,
      stamps: {},
      resolve: (place, allowAbsent) => resolvePlace(slug, dir, trashDir, place, allowAbsent),
      noteWrite: (rel, bytes) => noteWrite(run, rel, bytes),
    };
    return run;
  };

  /** A place's absolute path: design-relative editable files under the design, own trash names under `<root>/.trash`. */
  const resolvePlace = async (slug: string, dir: string, trashDir: () => Promise<string>, place: string, allowAbsent: boolean): Promise<ExecPlace> => {
    if (place.startsWith(TRASH_PREFIX)) {
      if (!isOwnTrashPlace(place, slug)) throw new ApiError('internal', ROLLED_BACK_MESSAGE);
      return { abs: await resolvePlainTarget(await trashDir(), [place.slice(TRASH_PREFIX.length)], { allowAbsent }), rel: null };
    }
    if (!isEditableRel(place) && !isLayoutRel(place) && !isDrawingsRel(place) && !isDesignStylesheetRel(place) && !isMediaAssetRel(place)) throw new ApiError('internal', ROLLED_BACK_MESSAGE);
    return { abs: await resolvePlainTarget(dir, place.split('/'), { allowAbsent }), rel: place };
  };

  const shaOnDisk = (run: Run, place: string): Promise<string | null> => exec.shaOnDisk(run, place);

  const noteWrite = (run: Run, rel: string | null, bytes: Uint8Array | null): void => {
    if (rel === null) return;
    run.written.push([rel, bytes]);
    run.files.add(rel);
    // A media file added under assets/ (op `media`) and the drawings are not the file the page edits, so they never set a stamp.
    if (bytes !== null && !isMediaAssetRel(rel) && !isDrawingsRel(rel)) {
      if (rel === 'tokens.css') run.stamps.tokens = sha256(bytes);
      else run.stamps.file = sha256(bytes);
    }
  };

  /** `runs`: where each changed stretch starts and ends in `bytes`, and the text it replaced. */
  const noteText = (run: Run, rel: string, base: string, bytes: Uint8Array, runs: TextStep['runs']): void => {
    if (textFileName(rel) === null) return;
    const step: TextStep = { after: Buffer.from(bytes).toString('utf8'), runs };
    const known = run.saves.get(rel);
    run.saves.set(rel, { base: known?.base ?? base, bytes, steps: [...(known?.steps ?? []), step] });
  };

  /**
   * After a hand edit or its Undo, outside the versions chain: the guard holds the values it left in the text files, and
   * forgets a file that was moved away or replaced as a whole. It never throws, and does nothing between turns.
   */
  const tellGuard = async (run: Run, titleOf: (rel: string) => string): Promise<void> => {
    const guard = deps.guard?.();
    if (guard === undefined) return;
    const at = Date.now();
    for (const rel of run.files) {
      const saved = run.saves.get(rel);
      if (saved !== undefined) await guard.note(run.slug, rel, () => textEditOf(mintEditId(), at, saved.steps, titleOf(rel)), { base: saved.base, sha: sha256(saved.bytes), bytes: Buffer.from(saved.bytes) });
      else if (textFileName(rel) !== null) await guard.replaced(run.slug, rel);
    }
  };
  const titlesOf = (record: DesignRecord) => (rel: string): string => {
    if (rel.endsWith('.css')) return rel;
    const id = screenIdOfFile(rel);
    return id === null ? record.design.title : (record.design.screens.find((screen) => screen.id === id)?.title ?? id);
  };

  const tellGuardOf = (done: { run: Run; record: DesignRecord } | null): Promise<void> => (done === null ? Promise.resolve() : tellGuard(done.run, titlesOf(done.record)));

  const readMoveSource = (run: Run, from: string, expect: { sha: string } | FileStamp): Promise<ExecPlace & { bytes: Buffer }> => exec.readMoveSource(run, from, expect);
  const movePlace = (run: Run, from: ExecPlace, to: string, bytes: Buffer): Promise<string> => exec.movePlace(run, from, to, bytes, TRASH_ALTERNATIVES);

  // ---- forward steps ----

  const runStep = async (run: Run, step: PlannedStep): Promise<UndoStep> => {
    switch (step.kind) {
      case 'write': {
        const { abs } = await run.resolve(step.rel, false);
        await exec.casWrite(run, abs, step.rel, step.expectSha, step.bytes);
        const { undo } = step;
        const runs = undo.kind === 'splice' ? [undo] : undo.kind === 'splices' ? undo.runs : [];
        if (runs.length > 0) noteText(run, step.rel, step.expectSha, step.bytes, runs.map((one) => ({ start: one.start, end: one.start + one.inserted, was: one.removed })));
        return step.undo;
      }
      case 'create': {
        // A media file's folder is made on first use, contained, never through a link (op `media`, AD-H6).
        if (isMediaAssetRel(step.rel)) await ensureAssetsFolder(run.dir);
        await exec.createFile(run, step.rel, step.bytes);
        return step.undo;
      }
      case 'move': {
        const source = await readMoveSource(run, step.from, step.expect);
        const used = await movePlace(run, source, step.to, source.bytes);
        // The undo names the trash entry actually used, never the one first planned.
        return step.undo.kind === 'move' && step.undo.to === step.to && used !== step.to ? { ...step.undo, to: used } : step.undo;
      }
      case 'screens': {
        const result = await store.writeScreens(run.slug, step.expectStamp, step.mutate, run.hooks, step.viewports);
        run.written.push([DESIGN_JSON_FILE, result.bytes]);
        run.files.add(DESIGN_JSON_FILE);
        run.designJson = true;
        run.stamps.screens = result.stamp;
        return step.undo(result.stamp);
      }
      case 'comments': {
        const result = await store.moveComments(run.slug, step.moves, run.hooks);
        if (result.bytes !== null) {
          run.written.push([DESIGN_JSON_FILE, result.bytes]);
          run.files.add(DESIGN_JSON_FILE);
          run.designJson = true;
        }
        return step.undo(result.moved);
      }
    }
  };

  // ---- reverse steps (undo, and the rollback of a failed multi-step op) ----

  const runReverse = async (run: Run, step: UndoStep): Promise<void> => {
    switch (step.kind) {
      case 'splice':
      case 'splices': {
        // Read for the guard only; the reverse itself reads and checks the file again.
        const before = await run.resolve(step.file, false).then(({ abs }) => readFile(abs, 'utf8'), () => '');
        await (step.kind === 'splice' ? exec.reverseSplice(run, step) : exec.reverseSplices(run, step));
        const bytes = run.written.at(-1)?.[1];
        let shift = 0;
        const runs = (step.kind === 'splice' ? [step] : step.runs).map((one) => {
          const start = one.start + shift;
          shift += one.removed.length - one.inserted;
          return { start, end: start + one.removed.length, was: before.slice(one.start, one.start + one.inserted) };
        });
        if (bytes != null) noteText(run, step.file, step.afterSha, bytes, runs);
        return;
      }
      case 'screens': {
        const before = step.before;
        const sizes = step.viewports;
        // A size edit's undo puts the sizes back only while they are still what the edit wrote (the agent's later write wins).
        const viewports =
          sizes === undefined
            ? undefined
            : (raw: JsonValue | undefined): JsonValue[] | null => {
                if (viewportsShaOf(raw) !== sizes.afterSha) throw stale(run);
                return sizes.before === null ? null : structuredClone(sizes.before);
              };
        const result = await store.writeScreens(run.slug, step.afterStamp, () => structuredClone(before), run.hooks, viewports);
        run.written.push([DESIGN_JSON_FILE, result.bytes]);
        run.files.add(DESIGN_JSON_FILE);
        run.designJson = true;
        run.stamps.screens = result.stamp;
        return;
      }
      case 'move': {
        const source = await readMoveSource(run, step.to, { sha: step.sha });
        await movePlace(run, source, step.from, source.bytes);
        return;
      }
      case 'create': {
        const source = await readMoveSource(run, step.file, { sha: step.sha });
        const id = screenIdOfFile(step.file);
        if (id === null) throw new ApiError('invalid', UNDO_GONE_MESSAGE);
        await movePlace(run, source, trashPlaceOf(run.slug, id, trashStampOf(now())), source.bytes);
        return;
      }
      case 'layout':
        return reverseLayout(run, step);
      // The media file stays (ops-media.ts): the splice the same undo reverses stops naming it.
      case 'asset':
        return;
      case 'comments': {
        // The reverse of each pair that moved, limited to the comment ids that moved: a comment
        // that was already on the destination before the edit stays there.
        const pairs = new Map<string, { from: string; to: string; ids: string[] }>();
        for (const move of step.moves) {
          const key = `${move.to}\0${move.from}`;
          const pair = pairs.get(key);
          if (pair === undefined) pairs.set(key, { from: move.to, to: move.from, ids: [move.id] });
          else pair.ids.push(move.id);
        }
        if (pairs.size === 0) return;
        const result = await store.moveComments(run.slug, [...pairs.values()], run.hooks);
        if (result.bytes !== null) {
          run.written.push([DESIGN_JSON_FILE, result.bytes]);
          run.files.add(DESIGN_JSON_FILE);
          run.designJson = true;
        }
        return;
      }
    }
  };

  /**
   * Every undo guard checked before the first change, walking the reverse order over a virtual
   * view of what the earlier reverse steps leave: hashes, screen stamps, destinations absent.
   */
  const checkUndoGuards = async (run: Run, record: UndoRecord): Promise<void> => {
    const virtual = new Map<string, string | null>();
    const shaAt = async (place: string): Promise<string | null> => (virtual.has(place) ? (virtual.get(place) ?? null) : shaOnDisk(run, place));
    let stamp: string | null | undefined;
    for (const step of [...record.steps].reverse()) {
      switch (step.kind) {
        case 'splice':
        case 'splices':
          if ((await shaAt(step.file)) !== step.afterSha) throw stale(run);
          virtual.set(step.file, step.beforeSha);
          break;
        case 'screens':
          stamp ??= (await recordOf(run.slug)).screensStamp;
          if (stamp !== step.afterStamp) throw stale(run);
          stamp = screensStampOf({ screens: step.before });
          break;
        case 'move':
          if ((await shaAt(step.to)) !== step.sha || (await shaAt(step.from)) !== null) throw stale(run);
          virtual.set(step.to, null);
          virtual.set(step.from, step.sha);
          break;
        case 'create':
          if ((await shaAt(step.file)) !== step.sha) throw stale(run);
          virtual.set(step.file, null);
          break;
        case 'comments':
        case 'asset':
          break;
        case 'layout':
          // Per path (AD-C3): what this edit wrote must still be there; anything else in the file may have moved on.
          if (!layoutGuardsHold(await layoutNow(run), step)) throw stale(run);
          break;
      }
    }
  };

  /** layout.json now, as a document an undo may patch: absent, a link or unreadable is null. */
  const layoutNow = async (run: Run): Promise<{ raw: JsonObject; sha: string } | null> => {
    const file = await readLayoutFile(run.dir);
    if (file.kind !== 'read' || file.parsed.state !== 'ok') return null;
    return { raw: file.parsed.raw, sha: file.sha };
  };

  /** The per-path guard (AD-C3): every path this edit touched still holds what it wrote. Stored patches were checked on read. */
  const layoutGuardsHold = (current: { raw: JsonObject } | null, step: Extract<UndoStep, { kind: 'layout' }>): boolean =>
    current !== null && guardsHold(current.raw, checkPatch(step.wrote, false));

  /** Undo of a layout patch: the inverse applied to the file as it is now, written over exactly those bytes. */
  const reverseLayout = async (run: Run, step: Extract<UndoStep, { kind: 'layout' }>): Promise<void> => {
    const current = await layoutNow(run);
    if (current === null || !layoutGuardsHold(current, step)) throw stale(run);
    let raw: JsonObject;
    try {
      raw = applyLayoutPatch(current.raw, checkPatch(step.inverse, false)).raw;
    } catch (error) {
      // A cap reached since (notes added in another window): putting this back would pass it.
      if (error instanceof LayoutPatchError) throw stale(run);
      throw error;
    }
    // Notes added since can leave too little room to put this back: a file over the cap would read as unreadable.
    const text = serializeLayout(raw);
    if (utf8Length(text) > LAYOUT_JSON_MAX_BYTES) throw stale(run);
    const { abs } = await run.resolve(LAYOUT_FILE, false);
    await exec.casWrite(run, abs, LAYOUT_FILE, current.sha, Buffer.from(text, 'utf8'));
  };

  const announce = (run: Run): void => {
    const files = [...run.files].filter((rel) => rel !== DESIGN_JSON_FILE).sort();
    if (files.length > 0) hub.emit({ slug: run.slug, kind: 'files', files, origin: 'user' });
    if (run.designJson) hub.emit({ slug: run.slug, kind: 'design', origin: 'user' });
  };

  /** A raw filesystem error as the user's sentence (logged with its code only, never content). */
  const asUserError = async (slug: string, dir: string, op: string, error: unknown): Promise<unknown> => {
    if (error instanceof ApiError) return error;
    if (codeOf(error) === 'ENOENT') {
      const left = await stat(dir).then((info) => info.isDirectory(), () => false);
      if (!left) return new ApiError('not-found', GONE_MESSAGE);
    }
    log.error('edits.write-failed', { slug, op, code: codeOf(error) ?? 'error' });
    return new ApiError('internal', folderErrorSentence(error, dir));
  };

  /** The steps in order; on a failure, the done steps undone newest first (§2.9). */
  const runForward = (run: Run, op: EditRequest['op'], reason: UserEditReason, steps: readonly PlannedStep[]): Promise<UndoStep[]> =>
    executeSteps<PlannedStep, UndoStep>(steps, {
      forward: (step) => runStep(run, step),
      reverse: (undoStep) => runReverse(run, undoStep),
      asUserError: (error) => asUserError(run.slug, run.dir, op, error),
      rollbackFailed: (undoStep) => {
        log.error('edits.rollback-failed', { slug: run.slug, op, step: undoStep.kind });
        announce(run);
        return new ApiError('internal', partWayMessage(reason));
      },
      rolledBack: (step, cause) => log.warn('edits.rolled-back', { slug: run.slug, op, step: step.kind, code: cause instanceof ApiError ? cause.code : 'error' }),
    });

  const planOf = (base: Omit<OpInput, 'request'>, request: EditRequest): Promise<OpPlan> => {
    switch (request.op) {
      case 'text':
        return ops.text.plan({ ...base, request });
      case 'tokens':
        return ops.tokens.plan({ ...base, request });
      case 'reorder':
        return ops.reorder.plan({ ...base, request });
      case 'duplicate':
        return ops.duplicate.plan({ ...base, request });
      case 'trash-screen':
        return ops['trash-screen'].plan({ ...base, request });
      case 'keep-direction':
        return ops['keep-direction'].plan({ ...base, request });
      case 'token-reset':
        return ops['token-reset'].plan({ ...base, request });
      case 'layout':
        return ops.layout.plan({ ...base, request });
      case 'wall':
        return ops.wall.plan({ ...base, request });
      case 'size':
        return ops.size.plan({ ...base, request });
      case 'style':
        return ops.style.plan({ ...base, request });
      case 'css':
        return ops.css.plan({ ...base, request });
      case 'element':
        return ops.element.plan({ ...base, request });
      case 'media':
        return ops.media.plan({ ...base, request });
      case 'goto':
        return ops.goto.plan({ ...base, request });
      case 'replace-text':
        return ops['replace-text'].plan({ ...base, request });
      case 'use-token':
        return ops['use-token'].plan({ ...base, request });
    }
  };

  const service: EditService = {
    __dcEditService: true,
    editsFile,

    async apply(slug, body) {
      await recordOf(slug);
      const request = parseEditRequest(body);
      const { op } = request;
      const reason: UserEditReason = op === 'keep-direction' ? 'keep-direction' : 'user-edit';
      const editId = mintEditId();
      let done: { run: Run; record: DesignRecord } | null = null;
      try {
        const result = await versions.userEdit(slug, reason, {
          staleMessage: STALE_MESSAGES[op],
          precheck: async () => {
            // Read again inside the chain: an edit queued behind another sees what that one left.
            const record = await recordOf(slug);
            const run = newRun(slug, record.path, STALE_MESSAGES[op]);
            const plan = await planOf({ slug, record, dir: record.path, store, trashDir: run.trashDir, now, ...(deps.takeUpload ? { takeUpload: deps.takeUpload } : {}) }, request).catch(async (error: unknown) => {
              throw await asUserError(slug, record.path, op, error);
            });
            if (!plan.steps.every((step) => stepAllowed(op, record, slug, step))) {
              log.error('edits.plan-refused', { slug, op });
              throw new ApiError('internal', ROLLED_BACK_MESSAGE);
            }
            return { plan, run, record };
          },
          apply: async ({ plan, run, record }) => {
            const undoSteps = await runForward(run, op, reason, plan.steps);
            announce(run);
            done = { run, record };
            let undoable = false;
            if (plan.steps.length > 0) {
              try {
                const at = now();
                const after = await editsFile.update(slug, run.dir, (file) =>
                  appendEdit(file, { editId, at: at.toISOString(), label: plan.label, body: plan.ledger, steps: plan.undoable === false ? [] : undoSteps }, at.getTime()),
                );
                undoable = after.undo.some((record) => record.id === editId);
              } catch (error) {
                // The edit stands; the notice just has no Undo.
                log.warn('edits.record-failed', { slug, op, code: error instanceof ApiError ? error.code : (codeOf(error) ?? 'error') });
              }
            }
            const response: Omit<EditResponse, 'version' | 'coalesced'> = {
              edit: { id: editId, label: plan.label, ...(plan.detail ? { detail: plan.detail } : {}), files: [...run.files].sort(), undoable },
              stamps: run.stamps,
              ...(plan.created ? { created: plan.created } : {}),
            };
            return { response, written: run.written };
          },
          // Never leave a design too large to keep a version: its next hand edit and Undo would be refused.
          grows: ({ plan }) => ({
            files: plan.steps.flatMap((step) => (step.kind === 'write' || step.kind === 'create' ? [[step.rel, step.bytes] as const] : [])),
            refusal: request.op === 'media' && request.upload !== null ? mediaPastVersionsMessage : editPastVersionsMessage,
          }),
        });
        await tellGuardOf(done);
        log.info('edits.applied', { slug, op, coalesced: result.coalesced });
        return { ...result.response, version: result.version === null ? null : toSummary(result.version), coalesced: result.coalesced };
      } catch (error) {
        throw await goneOr(slug, error);
      }
    },

    async undo(slug, id) {
      if (!EDIT_ID_PATTERN.test(id)) throw new ApiError('bad-request', 'That is not an edit id.');
      await recordOf(slug);
      let done: { run: Run; record: DesignRecord } | null = null;
      try {
        const result = await versions.userEdit(slug, 'user-edit', {
          staleMessage: UNDO_STALE_MESSAGE,
          precheck: async () => {
            const design = await recordOf(slug);
            const file = await editsFile.read(slug, design.path);
            const record = findUndo(file, id, now().getTime());
            if (record === null) throw new ApiError('not-found', UNDO_GONE_MESSAGE);
            const run = newRun(slug, design.path, UNDO_STALE_MESSAGE);
            await checkUndoGuards(run, record).catch(async (error: unknown) => {
              throw await asUserError(slug, design.path, 'undo', error);
            });
            return { record, run, design };
          },
          apply: async ({ record, run, design }) => {
            let reversed = 0;
            for (const step of [...record.steps].reverse()) {
              try {
                await runReverse(run, step);
                reversed += 1;
              } catch (error) {
                if (reversed === 0) throw await asUserError(slug, run.dir, 'undo', error);
                log.error('edits.undo-failed', { slug, step: step.kind });
                announce(run);
                throw new ApiError('internal', partWayMessage('user-edit'));
              }
            }
            announce(run);
            done = { run, record: design };
            try {
              const at = now();
              await editsFile.update(slug, run.dir, (file) => {
                const still = file.undo.find((one) => one.id === record.id);
                return still === undefined ? file : applyUndone(file, still, at.toISOString(), at.getTime());
              });
            } catch (error) {
              // The files are back; a later undo of this id is refused by its guards.
              log.warn('edits.record-failed', { slug, op: 'undo', code: error instanceof ApiError ? error.code : (codeOf(error) ?? 'error') });
            }
            const response: Omit<UndoEditResponse, 'version'> = { files: [...run.files].sort(), stamps: run.stamps };
            return { response, written: run.written };
          },
        });
        await tellGuardOf(done);
        log.info('edits.undone', { slug });
        return { ...result.response, version: result.version === null ? null : toSummary(result.version) };
      } catch (error) {
        throw await goneOr(slug, error);
      }
    },

    async clearHandEdits(slug, upTo) {
      const record = await recordOf(slug);
      await editsFile.update(slug, record.path, (file) => clearLedger(file, upTo));
    },

    async readTokens(slug) {
      const record = await recordOf(slug);
      return tokensReader(record, record.path);
    },
  };
  return service;
};

// ---- wiring (the routes share one instance per context) ----

const instances = new WeakMap<ServiceContext, EditService>();

export const ensureEditService = (ctx: ServiceContext): EditService => {
  const existing = instances.get(ctx);
  if (existing) return existing;
  const created = createEditService({
    store: ctx.store,
    versions: ensureVersionsService(ctx),
    hub: ctx.hub,
    selfWrites: ctx.selfWrites,
    settings: ctx.settings,
    log: ctx.log,
    guard: () => ctx.guard,
    takeUpload: (uploadId) => ctx.uploads.takeBytes(uploadId),
  });
  instances.set(ctx, created);
  return created;
};
