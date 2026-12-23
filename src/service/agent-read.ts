// The reads behind `dc list` and `dc read` (documentation/specs/use-the-project-and-native-agent.md
// §2.3, §2.4): the designs folder, one design's state, and what the user has open. Read only:
// nothing here writes a file, and the hand-edit ledger stays as it is (only a sent message clears it).
//
// Everything read is agent-reachable (the agent writes the design folders, any local program can
// write view.json), so:
//   - a design folder is a slug (`SLUG_PATTERN`), resolved with `resolveInside` under the root,
//     and must be that folder itself: a link at the slug (to anywhere) is skipped;
//   - every file in it is reached through `resolvePlainTarget` (no link followed, a regular file
//     only), checked again on the open handle and read bounded;
//   - no path taken from file content is opened, except check PNG names, which must have the shape
//     a check writes (`.chamber/check/<run>/<name>.png`) and are re-resolved the same way;
//   - view.json's slug is re-checked and re-resolved under the current root;
//   - the one read outside the root is a design's project folder, when the design follows it, and
//     only through discovery (bounded, read-only, links never followed, paths and headings only).

import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

import { clip, oneLine } from '../shared/agent/context.ts';
import type { DesignSystemLine, ListAnswer, ListRow, ListSystem, OpenView, ProjectFiles, ReadAnswer, ReadCheck, ReadLayout } from '../shared/agent/read-text.ts';
import { viewportLabel } from '../shared/agent/revision-prompt.ts';
import { countFindings, parseCheckReportText, sortFindings, withMessage } from '../shared/checks.ts';
import { applyServiceState, DESIGN_JSON_FILE, ENTRY_FILE, normalizeKind, normalizeServiceState, parseDesignJsonText, serviceStateOf } from '../shared/design-json.ts';
import { CHECK_FILE_MAX_BYTES, EDITS_FILE_MAX_BYTES, LAYOUT_JSON_MAX_BYTES, PAGE_FILL_VIEWPORT_ID, REFERENCES_FILES_MAX, SCREEN_ID_PATTERN, SLUG_PATTERN } from '../shared/limits.ts';
import { LAYOUT_FILE, parseLayoutText } from '../shared/layout-json.ts';
import { drawingsSummary } from '../shared/drawings.ts';
import { readDrawingsFile } from './drawings/read.ts';
import { DRAWINGS_LEDGER_SEGMENTS } from './drawings/store.ts';
import { sameDirectory } from '../shared/path-compare.ts';
import { resolveWalls } from '../shared/walls.ts';
import { COPY_DIR, COPY_JSON_FILE } from '../shared/system-copy.ts';
import { choiceSystemsOf } from '../shared/systems.ts';
import type { DesignJson, DesignKind, HandEdit, ServiceState, SettingsFile, SystemSummary } from '../shared/types.ts';
import { isViewFresh, VIEW_FILE, VIEW_SELECTION_TEXT_MAX, VIEW_SELECTOR_MAX, type ViewFile } from '../shared/view.ts';
import { isRunId } from './check/output.ts';
import { renderIsFresh } from './check/service.ts';
import { discoverProjectRules } from './discovery.ts';
import { runStaticChecks } from './check/static.ts';
import { cliSettingsStore, cliSystemStore, quietLog } from './check/system-run.ts';
import { parseEditsFile } from './edits/file.ts';
import { isPlainTarget, resolveInside, samePath } from './paths.ts';
import { classifyDir, DESIGN_FILE_READ_MAX_BYTES, isDesignFolder, isRealFolder, readOwnFileBounded, readPlainBounded, type PlainRead } from './root.ts';
import { CONFLICT_ITEM_MESSAGE, createArtifactRegistry, productionAdapters, type ArtifactRegistry } from './artifacts/registry.ts';
import { createArtifactStore, readArtifactState } from './artifacts/store.ts';
import type { ArtifactFacts, UnknownReason } from '../shared/artifact-types.ts';
import { formatBoardSection, readBoardSection, type BoardReadSection } from './whiteboard/board-read.ts';
import { parseBoardLedger } from './whiteboard/ledger.ts';
import { formatDataSection, readDataSection, type DataReadSection } from './data/data-read.ts';
import { listReferenceViews } from './references/store.ts';
import { readCopyRecord } from './store.ts';

export { DESIGN_FILE_READ_MAX_BYTES, readPlainBounded, type PlainRead } from './root.ts';
/** view.json is a few hundred bytes; anything far bigger is not the service's and is not read. */
export const VIEW_FILE_READ_MAX_BYTES = 16 * 1024;
/** Time the static file check may take for the "before your latest changes" flag (the tool stops at 20 s). */
const READ_STATIC_BUDGET_MS = 5000;
/** Check pictures checked on disk; `dc read` names fewer. */
const PNGS_CHECKED_MAX = 64;

const jsonOf = (read: PlainRead): unknown => {
  if (read.kind !== 'ok') return null;
  try {
    return JSON.parse(read.text.charCodeAt(0) === 0xfeff ? read.text.slice(1) : read.text) as unknown;
  } catch {
    return null;
  }
};

// ---- the designs folder ----

export type RootFolder = {
  /** The root as given (what the agent is shown). */
  shown: string;
  /** Its realpath (what every read is built from, so a linked root is not a link inside itself). */
  real: string;
};

/** The root, which must exist; throws a plain sentence otherwise. */
export const openRoot = async (root: string): Promise<RootFolder> => {
  const real = await realpath(root).catch(() => null);
  const info = real === null ? null : await lstat(real).catch(() => null);
  if (real === null || info === null || !info.isDirectory()) throw new Error(`The designs folder ${root} does not exist.`);
  return { shown: root, real };
};

export type DesignFolder = { slug: string; dir: string; shown: string };

/**
 * The design folder for `slug`, or null: not a folder name, outside the root, a link (even one
 * pointing inside), not a folder, or the user's own folder that isn't a design.
 */
export const designFolderOf = async (root: RootFolder, slug: string): Promise<DesignFolder | null> => {
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) return null;
  let real: string;
  try {
    real = await resolveInside(root.real, [slug]);
  } catch {
    return null;
  }
  const dir = path.join(root.real, slug);
  if (!samePath(real, dir)) return null;
  const info = await lstat(dir).catch(() => null);
  if (info === null || info.isSymbolicLink() || !info.isDirectory()) return null;
  // Phase 4 §A.1: a page or canvas only; an item of a new type, or a design.json naming another kind, is not one.
  if (!(await isDesignFolder(dir)) || (await classifyDir(dir, slug)).as !== 'design') return null;
  return { slug, dir, shown: path.join(root.shown, slug) };
};

/** `dc read` of an item that is not a page or canvas (Phase 4 §A.8): its type, and its facts when this build knows it. */
export type ItemReadAnswer = {
  slug: string;
  folder: string;
  /** The type id: the item's own, or the one its file declares (null when it can't be read). */
  type: string | null;
  known: boolean;
  title: string | null;
  /** Unknown only: a later type, a file this build can't read, or a design.json naming another kind. */
  reason?: UnknownReason;
  sessionId?: string | null;
  projectDirectory?: string | null;
  openComments?: number;
  facts?: ArtifactFacts;
  /** A whiteboard only (whiteboard AD-21): its board pages, sections, pinned style, open comments and last check. */
  board?: BoardReadSection;
  /** A data page only (Data AD-D20): its datasets, columns, files and problems; never a row. */
  data?: DataReadSection;
};

/** The item at `slug` when it is a new-type folder (known or not), else null. Read only, bounded, no link followed. */
const readItemAt = async (root: RootFolder, slug: string, registry: ArtifactRegistry): Promise<ItemReadAnswer | null> => {
  let real: string;
  try {
    real = await resolveInside(root.real, [slug]);
  } catch {
    return null;
  }
  const dir = path.join(root.real, slug);
  if (!samePath(real, dir) || !(await isRealFolder(dir))) return null;
  const folder = await classifyDir(dir, slug, registry.types);
  const shown = path.join(root.shown, slug);
  if (folder.as === 'unknown') return { slug, folder: shown, type: folder.declared, known: false, title: folder.title, reason: folder.reason };
  if (folder.as !== 'artifact') return null;
  const adapter = registry.adapterOf(folder.type);
  const state = await readArtifactState(dir);
  const base: ItemReadAnswer = {
    slug,
    folder: shown,
    type: folder.type,
    known: adapter !== undefined,
    title: folder.parsed.contract.title,
    sessionId: state?.sessionId ?? null,
    projectDirectory: state?.projectDirectory ?? null,
    openComments: state?.comments.filter((comment) => comment.status === 'open').length ?? 0,
  };
  if (adapter === undefined) return base;
  // A board the agent has just made has no state yet; its outline is still worth reading.
  const board = folder.type === 'whiteboard' ? { board: await readBoardSection(dir, state?.comments ?? []) } : folder.type === 'data' ? { data: await readDataSection(slug, dir) } : {};
  if (state === null) return { ...base, ...board };
  const facts = await adapter.summarize(dir, state, AbortSignal.timeout(READ_STATIC_BUDGET_MS)).catch(() => null);
  return { ...base, ...(facts === null ? {} : { facts }), ...board };
};

type DesignRead = { design: DesignJson; state: ServiceState; readable: boolean };

/**
 * One design as the store reads it (§6.3): state.json's service-owned fields over design.json's
 * agent fields, comments from state.json. A design.json that is there but can't be parsed (or is
 * a link, or too large) reads with defaults and `readable: false`.
 */
export const readDesignAt = async (folder: DesignFolder): Promise<DesignRead> => {
  const { dir, slug } = folder;
  const folderTime = (await lstat(dir)).mtime.toISOString();
  const stateRaw = jsonOf(await readPlainBounded(dir, ['.chamber', 'state.json'], DESIGN_FILE_READ_MAX_BYTES));
  const state = stateRaw === null ? null : normalizeServiceState(stateRaw);
  const designRead = await readPlainBounded(dir, [DESIGN_JSON_FILE], DESIGN_FILE_READ_MAX_BYTES);
  const designText = designRead.kind === 'ok' ? designRead.text : null;
  const entry = await lstat(path.join(dir, ENTRY_FILE)).catch(() => null);
  const kind: DesignKind = state?.kind ?? (entry?.isFile() === true ? 'page' : 'canvas');
  const options = { fallbackTitle: slug, fallbackTime: folderTime };
  let parsed = parseDesignJsonText(designText ?? '{}', { ...options, kind });
  const agentKind = state === null && designText !== null && parsed.raw !== null ? normalizeKind(parsed.raw.kind) : null;
  if (agentKind !== null && agentKind !== kind) parsed = parseDesignJsonText(designText ?? '{}', { ...options, kind: agentKind });
  const finalState = state ?? serviceStateOf(parsed.design);
  const readable = designRead.kind === 'absent' || (designRead.kind === 'ok' && parsed.raw !== null);
  return { design: applyServiceState(parsed.design, finalState), state: finalState, readable };
};

/** The systems of the root, newest first; null when they can't be read. */
const systemsOf = async (root: string, settings: SettingsFile): Promise<SystemSummary[] | null> => {
  const store = cliSystemStore(root, settings);
  try {
    return await store.list();
  } catch {
    return null;
  } finally {
    await store.dispose().catch(() => undefined);
  }
};

const systemLineOf = async (folder: DesignFolder, decision: ServiceState['systemDecision'], systems: readonly SystemSummary[] | null, checkCopy: boolean): Promise<DesignSystemLine> => {
  const copy = await readCopyRecord(folder.dir).catch(() => ({ kind: 'invalid' as const }));
  if (copy.kind === 'ok') {
    const row = systems?.find((one) => one.id === copy.record.id);
    let complete: boolean | null = null;
    if (checkCopy) {
      complete = true;
      const copyDir = path.join(folder.dir, COPY_DIR);
      for (const rel of ['system.css', ...Object.keys(copy.record.files)]) {
        if (rel === COPY_JSON_FILE) continue;
        if (!(await isPlainTarget(copyDir, rel.split('/')))) {
          complete = false;
          break;
        }
      }
    }
    return { state: 'linked', name: row?.name ?? copy.record.name, revision: copy.record.revision, complete };
  }
  if (copy.kind === 'absent' && decision === 'project') return { state: 'project' };
  if (copy.kind === 'absent' && decision === 'ask') return { state: 'ask' };
  return { state: 'none' };
};

/**
 * The project's own design files for a design that follows it: discovery's bounded, read-only scan
 * (paths and headings only, links never followed, the designs folder never scanned as a project).
 * Null when the design has no project folder or the folder is not a project (inside the designs root).
 */
export const projectFilesOf = async (projectDirectory: string | null, designsRoot: string): Promise<ProjectFiles | null> => {
  if (projectDirectory === null) return null;
  const rules = await discoverProjectRules(projectDirectory, { designsRoot });
  if (rules.state === 'unreadable') return { state: 'unreadable', directory: projectDirectory };
  if (rules.state !== 'scanned') return null;
  const { components, screens } = rules.patterns;
  if (rules.sources.length === 0) return { state: 'empty', directory: projectDirectory, components, screens };
  return { state: 'found', directory: projectDirectory, files: rules.sources.map((source) => source.path), more: rules.sourcesOmitted, components, screens };
};

// ---- what the user has open (§2.4) ----

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** view.json as far as it validates and is fresh, or null. Its slug is only a slug here: the caller re-resolves it. */
export const parseViewFile = (raw: unknown, nowMs: number): ViewFile | null => {
  if (!isRecord(raw) || raw.v !== 1 || typeof raw.at !== 'string' || raw.at.length > 40) return null;
  if (raw.surface !== 'rail' && raw.surface !== 'page') return null;
  if (typeof raw.slug !== 'string' || !SLUG_PATTERN.test(raw.slug)) return null;
  const view: ViewFile = { v: 1, at: raw.at, surface: raw.surface, slug: raw.slug, title: null, screen: null, viewport: null, mode: null, selection: null };
  if (!isViewFresh(view, nowMs)) return null;
  if (typeof raw.title === 'string') view.title = clip(oneLine(raw.title), 200);
  if (typeof raw.screen === 'string' && SCREEN_ID_PATTERN.test(raw.screen)) view.screen = raw.screen;
  if (typeof raw.viewport === 'string' && raw.viewport.length <= 64 && !CONTROL.test(raw.viewport)) view.viewport = raw.viewport;
  if (raw.mode === 'edit' || raw.mode === 'play') view.mode = raw.mode;
  const selection = raw.selection;
  if (isRecord(selection) && typeof selection.selector === 'string' && typeof selection.text === 'string' && selection.selector.trim() !== '') {
    view.selection = { selector: clip(oneLine(selection.selector), VIEW_SELECTOR_MAX), text: clip(oneLine(selection.text), VIEW_SELECTION_TEXT_MAX) };
  }
  return view;
};

/** The fresh view.json in Design Chamber's data folder (beside settings.json), or null. */
export const readViewFile = async (dataDir: string, nowMs: number): Promise<ViewFile | null> => {
  const read = await readOwnFileBounded(path.join(dataDir, VIEW_FILE), VIEW_FILE_READ_MAX_BYTES).catch((): PlainRead => ({ kind: 'refused' }));
  return parseViewFile(jsonOf(read), nowMs);
};

/** The view against the design it names: its screen and viewport only when the design has them. */
const openViewOf = (view: ViewFile, slug: string, design: DesignJson | null, nowMs: number): OpenView => {
  const screen = design === null || view.screen === null ? null : (design.screens.find((one) => one.id === view.screen) ?? null);
  const viewportKnown = design !== null && view.viewport !== null && (design.viewports.some((one) => one.id === view.viewport) || (design.kind === 'page' && view.viewport === PAGE_FILL_VIEWPORT_ID));
  return {
    slug,
    title: design?.title ?? view.title ?? slug,
    surface: view.surface,
    screen: screen === null ? null : { id: screen.id, title: screen.title },
    viewport: viewportKnown && view.viewport !== null && design !== null ? viewportLabel(design.viewports, view.viewport) : null,
    mode: view.mode,
    selection: view.selection,
    ageMs: Math.max(0, nowMs - Date.parse(view.at)),
  };
};

/** What is open, re-resolved under the current root; null when nothing fresh names a design there. */
const resolveOpen = async (root: RootFolder, view: ViewFile | null, nowMs: number, known?: ReadonlyMap<string, DesignJson>): Promise<OpenView | null> => {
  if (view === null || view.slug === null) return null;
  const cached = known?.get(view.slug);
  if (cached !== undefined) return openViewOf(view, view.slug, cached, nowMs);
  const folder = await designFolderOf(root, view.slug);
  if (folder === null) return null;
  const read = await readDesignAt(folder).catch(() => null);
  return openViewOf(view, view.slug, read === null || !read.readable ? null : read.design, nowMs);
};

// ---- dc list ----

/**
 * Every item that is not a page or canvas (whiteboards, data pages, items of a later type or that can't be read), as
 * rows, read the way the library reads them. Nothing is written.
 */
const itemRows = async (root: RootFolder, settings: SettingsFile, systems: readonly SystemSummary[] | null): Promise<ListRow[]> => {
  const store = createArtifactStore({ settings: cliSettingsStore(root.real, settings), log: quietLog });
  const items = await store.list().finally(() => store.dispose());
  const rows: ListRow[] = [];
  for (const item of items) {
    if (item.type === 'unknown') {
      rows.push({ slug: item.slug, readable: false, updated: item.updated, reason: item.reason, kind: item.declared, title: item.title });
      continue;
    }
    const folder = { slug: item.slug, dir: path.join(root.real, item.slug), shown: path.join(root.shown, item.slug) };
    const state = await readArtifactState(folder.dir);
    rows.push({
      slug: item.slug,
      readable: true,
      kind: item.type,
      title: item.title,
      projectDirectory: item.projectDirectory,
      updated: item.updated,
      openPins: item.openComments,
      system: await systemLineOf(folder, state?.systemDecision, systems, false),
    });
  }
  return rows;
};

export type ListInput = {
  root: string;
  settings: SettingsFile;
  /** Design Chamber's data folder (where settings.json and view.json live). */
  dataDir: string;
  now: Date;
  project: string | null;
  kind: DesignKind | null;
  text: string | null;
};

export const listDesigns = async (input: ListInput): Promise<ListAnswer> => {
  const root = await openRoot(input.root);
  const nowMs = input.now.getTime();
  const entries = await readdir(root.real, { withFileTypes: true });
  // A Dirent of a link is never isDirectory(): a linked design folder is skipped here, and again in designFolderOf.
  const slugs = entries.filter((entry) => entry.isDirectory() && SLUG_PATTERN.test(entry.name)).map((entry) => entry.name);
  const systems = await systemsOf(root.real, input.settings);

  const all: { row: ListRow; design: DesignJson | null }[] = [];
  for (const slug of slugs) {
    const folder = await designFolderOf(root, slug);
    if (folder === null) continue;
    const read = await readDesignAt(folder).catch(() => null);
    if (read === null || !read.readable) {
      all.push({ row: { slug, readable: false, updated: read?.design.updated ?? new Date(0).toISOString() }, design: null });
      continue;
    }
    const { design, state } = read;
    all.push({
      row: {
        slug,
        readable: true,
        kind: design.kind,
        title: design.title,
        projectDirectory: design.projectDirectory,
        updated: design.updated,
        openPins: design.comments.filter((comment) => comment.status === 'open').length,
        system: await systemLineOf(folder, state.systemDecision, systems, false),
      },
      design,
    });
  }

  for (const row of await itemRows(root, input.settings, systems)) all.push({ row, design: null });

  const text = input.text?.trim().toLowerCase() ?? '';
  const matches = all.filter(({ row }) => {
    // What can't be read has no project or kind to match: only its folder name (or a later item's title) can.
    if (!row.readable) return input.project === null && input.kind === null && (text === '' || row.slug.includes(text) || (row.title?.toLowerCase().includes(text) ?? false));
    if (input.project !== null && (row.projectDirectory === null || !sameDirectory(row.projectDirectory, input.project))) return false;
    if (input.kind !== null && row.kind !== input.kind) return false;
    if (text !== '' && !row.slug.includes(text) && !row.title.toLowerCase().includes(text)) return false;
    return true;
  });
  const rows = matches.map(({ row }) => row).sort((a, b) => (a.updated === b.updated ? a.slug.localeCompare(b.slug) : b.updated.localeCompare(a.updated)));

  const known = new Map<string, DesignJson>();
  for (const one of all) if (one.design !== null) known.set(one.row.slug, one.design);
  const open = await resolveOpen(root, await readViewFile(input.dataDir, nowMs), nowMs, known);
  // The project each system belongs to, by the choice rules' own reading (use-the-project spec §1.2); an unreadable one belongs to none.
  const owners = new Map((systems === null ? [] : choiceSystemsOf(systems)).map((system) => [system.id, system.belongsTo]));
  const listed: ListSystem[] | null =
    systems === null ? null : systems.map((row) => ({ id: row.id, name: row.name, status: row.status, project: owners.get(row.id) ?? null, unreadable: row.unreadable !== null }));
  return { root: root.shown, open, rows, total: all.length, filtered: input.project !== null || input.kind !== null || text !== '', systems: listed };
};

// ---- dc read ----

export type ReadInput = { root: string; settings: SettingsFile; dataDir: string; now: Date; slug: string; /** Test seam: this build's types and adapters. */ registry?: ArtifactRegistry };

export type ReadResult = { ok: true; answer: ReadAnswer } | { ok: false; message: string };

/** One line per kind of hand edit, at most one per kind and screen. */
const handEditKinds = (ledger: readonly HandEdit[]): string[] => {
  const kinds: string[] = [];
  const add = (kind: string): void => {
    if (!kinds.includes(kind)) kinds.push(kind);
  };
  for (const entry of ledger) {
    if (entry.kind === 'text') add(`text on ${entry.screen ?? entry.file}`);
    else if (entry.kind === 'tweaks') add('tweaks');
    else if (entry.kind === 'reorder' || entry.kind === 'reorder-many') add('screen order');
    else if (entry.kind === 'duplicate') add(`duplicated ${entry.screen}`);
    else if (entry.kind === 'trash') add(`${entry.screen} moved to the trash`);
    else if (entry.kind === 'keep') add(`kept a direction of ${entry.screen}`);
    else if (entry.kind === 'undo') add('an undo');
    else if (entry.kind === 'layout') add(`arranged boards on ${entry.wall} (layout.json only)`);
    else if (entry.kind === 'note') add('notes on the wall');
  }
  return kinds;
};

const PNG_NAME = /^[A-Za-z0-9@._-]{1,120}\.png$/;

/** Items per list in the layout summary (the text form shows fewer). */
const READ_LAYOUT_ITEMS_MAX = 50;
const READ_LAYOUT_TEXT_MAX = 80;
const shortText = (text: string): string => clip(oneLine(text), READ_LAYOUT_TEXT_MAX);

/**
 * A canvas's arrangement from its layout.json read (Phase 4 §K, T14): walls with their screen counts, how
 * many boards the user placed, what they locked, the agent notes they edited and their own notes. Pure.
 */
export const readLayoutOf = (design: DesignJson, read: PlainRead): ReadLayout => {
  const parsed = read.kind === 'ok' ? parseLayoutText(read.text) : null;
  const layout = parsed?.state === 'ok' ? parsed.layout : null;
  const state: ReadLayout['state'] = read.kind === 'absent' ? 'none' : layout === null ? 'unreadable' : 'ok';
  const walls = resolveWalls(design, layout);
  const counts = new Map<string, number>();
  for (const wall of walls.wallOf.values()) counts.set(wall, (counts.get(wall) ?? 0) + 1);
  const board = (key: string): string => key.replace(/^[ar]:/, '');
  const agentNotes = new Map((design.notes ?? []).map((note) => [note.id, note.text]));
  return {
    state,
    walls: walls.walls.map((wall) => ({ id: wall.id, name: shortText(wall.name), screens: counts.get(wall.id) ?? 0 })),
    arranged: Object.keys(layout?.boards ?? {}).length,
    lockedBoards: (layout?.locks?.boards ?? []).slice(0, READ_LAYOUT_ITEMS_MAX).map(board),
    lockedElements: (layout?.locks?.elements ?? []).slice(0, READ_LAYOUT_ITEMS_MAX).map((one) => ({ screen: one.screen, selector: one.anchor.selector, text: shortText(one.anchor.text) })),
    editedNotes: Object.keys(layout?.noteEdits ?? {}).flatMap((id) => {
      const text = agentNotes.get(id);
      return text === undefined ? [] : [shortText(text)];
    }).slice(0, READ_LAYOUT_ITEMS_MAX),
    userNotes: (layout?.notes ?? []).flatMap((note) => (note.kind === 'note' || note.kind === 'sticky' ? [shortText(note.text)] : note.kind === 'section' ? [shortText(note.title)] : [])).filter((text) => text !== '').slice(0, READ_LAYOUT_ITEMS_MAX),
  };
};

/** A canvas's drawings for `dc read`, each wall under its name; undefined when nothing is drawn. */
const readDrawingsOf = async (dir: string, walls: ReadLayout['walls']): Promise<ReadAnswer['drawings']> => {
  const read = await readDrawingsFile(dir);
  if (read.state === 'none') return undefined;
  if (read.state === 'unreadable') return { state: 'unreadable', walls: [] };
  const summary = drawingsSummary(read.file);
  if (summary.length === 0) return undefined;
  const title = (id: string): string => walls.find((wall) => wall.id === id)?.name ?? shortText(read.file.pages.find((page) => page.id === id)?.title ?? id);
  return { state: 'ok', walls: summary.map(({ wall, ...rest }) => ({ id: wall, name: title(wall), ...rest })) };
};

/** The last check, from `.chamber/check.json`: counts, whether the files changed since, and the pictures that are really there. No render. */
const lastCheckOf = async (folder: DesignFolder, design: DesignJson): Promise<ReadCheck> => {
  const read = await readPlainBounded(folder.dir, ['.chamber', 'check.json'], CHECK_FILE_MAX_BYTES);
  const report = read.kind === 'ok' ? parseCheckReportText(read.text) : null;
  if (report === null) return { state: 'none' };
  const findings = sortFindings([...report.static.findings, ...(report.render?.findings ?? [])].map((finding) => withMessage(finding, design.viewports))).filter((finding) => finding.code !== 'page-height');
  let stale = false;
  if (report.render !== null) {
    const current = await runStaticChecks(folder.dir, READ_STATIC_BUDGET_MS).catch(() => null);
    stale = current === null || !renderIsFresh(report, current);
  }
  const pngs: string[] = [];
  for (const rel of (report.render?.artboards ?? []).flatMap((artboard) => artboard.pngs).slice(0, PNGS_CHECKED_MAX)) {
    const parts = rel.split('/');
    if (parts.length !== 4 || parts[0] !== '.chamber' || parts[1] !== 'check' || !isRunId(parts[2] ?? '') || !PNG_NAME.test(parts[3] ?? '')) continue;
    if (await isPlainTarget(folder.dir, parts)) pngs.push(path.join(folder.shown, ...parts));
  }
  return { state: 'report', at: report.createdAt, counts: countFindings(findings), stale, pngs };
};

/**
 * `dc read` of a slug that is not a page or canvas (Phase 4 §A.8): an item of a new type answers its type, and its
 * facts when this build knows it; null when the slug is no item at all.
 */
export const readOneItem = async (input: ReadInput): Promise<ItemReadAnswer | null> => {
  const root = await openRoot(input.root);
  if (!SLUG_PATTERN.test(input.slug)) return null;
  return readItemAt(root, input.slug, input.registry ?? createArtifactRegistry(undefined, productionAdapters()));
};

/** `dc read` text for an item that is not a page or canvas. */
export const formatItemText = (item: ItemReadAnswer, typeName: string | null): string => {
  const lines = [`${item.title ?? item.slug} (${item.slug})`, `Folder: ${item.folder}`];
  if (!item.known) {
    lines.push(
      // A design.json naming another kind: the fix is its "kind", not a newer build or an artifact.json.
      item.reason === 'conflict'
        ? CONFLICT_ITEM_MESSAGE
        : item.reason === 'unreadable' || item.type === null
          ? "Design Chamber can't read this item's artifact.json. Fix the file to open it."
          : `This Design Chamber doesn't know the type "${item.type}". It was made with a newer Design Chamber.`,
    );
    return `${lines.join('\n')}\n`;
  }
  lines.push(`Type: ${typeName ?? item.type ?? 'unknown'}`);
  if (item.projectDirectory) lines.push(`Project: ${item.projectDirectory}`);
  if (item.openComments !== undefined) lines.push(`Open pins: ${item.openComments}`);
  for (const count of item.facts?.counts ?? []) lines.push(`${count.label}: ${count.n}`);
  for (const warning of item.facts?.warnings ?? []) lines.push(`Warning: ${warning.message}`);
  if (item.board !== undefined) lines.push(...formatBoardSection(item.board, item.slug));
  if (item.data !== undefined) lines.push(...formatDataSection(item.data, item.slug, { handEdits: true }));
  return `${lines.join('\n')}\n`;
};

export const readOneDesign = async (input: ReadInput): Promise<ReadResult> => {
  const root = await openRoot(input.root);
  const notHere = { ok: false as const, message: `That is not a design in ${root.shown}.` };
  if (!SLUG_PATTERN.test(input.slug)) return notHere;
  const folder = await designFolderOf(root, input.slug);
  if (folder === null) return notHere;
  const nowMs = input.now.getTime();
  const { design, state, readable } = await readDesignAt(folder);
  // The systems list only names a linked copy (a renamed system); without a copy folder it isn't read.
  const hasCopy = (await lstat(path.join(folder.dir, COPY_DIR)).catch(() => null)) !== null;
  const systems = hasCopy ? await systemsOf(root.real, input.settings) : null;
  const followed = await systemLineOf(folder, state.systemDecision, systems, true);
  // A design that follows its project: name the project's own design files, as RULES.md layer 2 does.
  const system: DesignSystemLine = followed.state === 'project' ? { state: 'project', files: await projectFilesOf(design.projectDirectory, root.real) } : followed;

  const editsRaw = jsonOf(await readPlainBounded(folder.dir, ['.chamber', 'edits.json'], EDITS_FILE_MAX_BYTES));
  // Phase 3 AD-15: the references with notes and capture addresses. A read only (the record is never written here).
  const references = await listReferenceViews(folder.dir).then(
    ({ views }) => ({ count: views.length, files: views.slice(0, REFERENCES_FILES_MAX).map((view) => ({ name: view.name, note: view.note, source: view.source?.url ?? null })) }),
    () => ({ count: 0, files: [] }),
  );
  const edits = editsRaw === null ? null : parseEditsFile(editsRaw, folder.slug).file;
  // A canvas's drawings keep their hand changes in a ledger of their own; the next message carries both.
  const drawnRaw = design.kind === 'canvas' ? jsonOf(await readPlainBounded(folder.dir, DRAWINGS_LEDGER_SEGMENTS, EDITS_FILE_MAX_BYTES)) : null;
  const drawn = drawnRaw === null ? null : parseBoardLedger(drawnRaw).file;
  const drawnCount = drawn === null ? 0 : drawn.ledger.length + drawn.dropped;
  // Phase 4: the user's arrangement, read without following a link and never past the cap.
  const layout = design.kind === 'canvas' ? readLayoutOf(design, await readPlainBounded(folder.dir, [LAYOUT_FILE], LAYOUT_JSON_MAX_BYTES)) : undefined;

  const drawings = layout === undefined ? undefined : await readDrawingsOf(folder.dir, layout.walls);

  const view = await readViewFile(input.dataDir, nowMs);
  let open: ReadAnswer['open'] = { state: 'none' };
  if (view !== null && view.slug === folder.slug) open = { state: 'here', view: openViewOf(view, folder.slug, readable ? design : null, nowMs) };
  else if (view !== null) {
    const other = await resolveOpen(root, view, nowMs);
    if (other !== null) open = { state: 'other', view: other };
  }

  return {
    ok: true,
    answer: {
      slug: folder.slug,
      title: design.title,
      kind: design.kind,
      folder: folder.shown,
      projectDirectory: design.projectDirectory,
      readable,
      screens: design.screens,
      viewports: design.viewports,
      system,
      open,
      comments: design.comments,
      handEdits: {
        count: (edits === null ? 0 : edits.ledger.length + edits.dropped) + drawnCount,
        kinds: [...(edits === null ? [] : handEditKinds(edits.ledger)), ...(drawnCount > 0 ? ['drawings over the screens'] : [])],
      },
      check: await lastCheckOf(folder, design),
      references,
      ...(layout === undefined ? {} : { layout }),
      ...(drawings === undefined ? {} : { drawings }),
    },
  };
};
