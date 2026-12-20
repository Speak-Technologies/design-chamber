// Phase 2.5 (documentation/specs/phase-2-5-technical.md §5.12, §7.4, AD-19, AD-23): the service's own
// code scans of a built system's code folder.
//
// `build` (adoption, and after each internal-home apply): the scan's certain values go to
// `.chamber/scan.json` for the building agent (the agent reads files, not routes), then the drift is
// counted from the same scan. `drift` (after a snapshot refresh, a user re-sync, a reconcile prompt):
// the count only. Both run through the scan jobs (`runInternal`: same walker, limits, running cap and
// root-change abort) and exclude the system's repo folder, its living page, the designs root and
// `_systems`, so the system is never compared with itself.
//
// The count covers CSS custom properties and token JSON only (rev 3): files the scanner can't read
// (Tailwind configs, JS themes) are listed in `unread`, and every sentence says so (`shared/checks.ts`).
// BUILD.json's own `drift` is the agent's number, shown on its own line and never added to this one.
//
// Read-only on the project: the scan only reads; every write lands under `_systems/<id>/.chamber/`.
//
// Phase 4 A6 (documentation/specs/phase-4-library-and-canvas-technical.md §L A6, §E row 7): `codeChanged`, the
// "Code changed since the last sync" hint. No walk and no write: it re-reads only the files the system's
// provenance names (the files its values came from), inside the recorded code folder, with no link followed,
// at most `SCAN_CANDIDATES_MAX` files of at most `SCAN_FILE_MAX_BYTES` each within `SCAN_TIME_MS`, and compares
// each recorded value with the same rule the re-sync review uses (`resyncReview`).

import { realpath } from 'node:fs/promises';
import path from 'node:path';

import type { CodeChangedResponse, LocationView, SystemCandidate } from '../../shared/api.ts';
import {
  CODE_DRIFT_NAMES_MAX,
  SCAN_CANDIDATES_MAX,
  SCAN_FILE_MAX_BYTES,
  SCAN_JSON_MAX_BYTES,
  SCAN_TIME_MS,
  SYSTEM_CANDIDATES_SHOWN_MAX,
  SYSTEM_TOKENS_MAX,
} from '../../shared/limits.ts';
import { normaliseValue } from '../../shared/css-normalise.ts';
import { linkDraftMessage } from '../../shared/review-updates-text.ts';
import { tokenValues } from '../../shared/system-copy.ts';
import { SYSTEMS_DIR } from '../../shared/system-json.ts';
import type { SystemState } from '../../shared/types.ts';
import type { ServiceContext } from '../context.ts';
import { withDeadline } from '../discovery.ts';
import { ApiError } from '../http.ts';
import { isInsideOrEqual, resolvePlainTarget, samePath, writeFileAtomic } from '../paths.ts';
import { findSystemCandidates, locationView } from './candidates.ts';
import { ensureScanJobs, registeredSystems, ScanStopped, type ScanResult } from './extract.ts';
import { extractFromCss, extractFromTokenJson, isCssFile, isSecretName, isTokenJsonFile, mergeTokens, type ExtractedToken } from './extract-rules.ts';
import { readProjectFile } from './project-file.ts';
import { SCAN_FOLDER_PATH_MAX, validateScanFolder } from './scan-folder.ts';
import { ensureSystemStore, guardSystemWrite } from './store.ts';

export const SCAN_JSON_SCHEMA = 'design-chamber/system-scan@1';
const SCAN_FILES_MAX = 200;
const SCAN_FOR_AGENT_MAX = 20;
const SCAN_SKIPPED_MAX = 50;
const UNREAD_MAX = 20;

type ModeValues = { name: string; light: string | null; dark: string | null };

/** Moved to `src/shared/css-normalise.ts` (the check and the handoff use it too); re-exported for the tests. */
export { normaliseValue };

const differs = (a: string | null, b: string | null): boolean => a !== null && b !== null && normaliseValue(a) !== normaliseValue(b);

/**
 * A name counts when the code defines it with a different light or dark value (§5.12). Names the code
 * lacks are not counted (it may use other names the scanner doesn't read), nor a mode only one side sets.
 */
export const codeDrift = (
  systemTokens: readonly ModeValues[],
  codeTokens: readonly ModeValues[],
): { differ: number; names: string[] } => {
  const code = new Map<string, ModeValues>();
  for (const token of codeTokens) if (!code.has(token.name)) code.set(token.name, token);
  const names: string[] = [];
  const seen = new Set<string>();
  for (const token of systemTokens) {
    if (seen.has(token.name)) continue;
    seen.add(token.name);
    const there = code.get(token.name);
    if (there === undefined) continue;
    if (differs(token.light, there.light) || differs(token.dark, there.dark)) names.push(token.name);
  }
  return { differ: names.length, names: names.slice(0, CODE_DRIFT_NAMES_MAX) };
};

// ---- scan.json (§7.4) ----

export type ScanJson = {
  v: 1;
  schema: typeof SCAN_JSON_SCHEMA;
  at: string;
  directory: string;
  partial: boolean;
  counts: ScanResult['summary']['counts'];
  files: { path: string; found: number }[];
  forAgent: { path: string; why: string }[];
  skipped: { path: string; reason: string }[];
  tokens: { name: string; light: string | null; dark: string | null; file: string; line: number }[];
  /** Phase 2.6 AD-11: folders that look like an existing design system, for the agent's round two (≤ 10). */
  candidates: SystemCandidate[];
};

/** The file's body: every list capped, and tokens dropped from the end until it fits the byte cap. */
export const scanJsonOf = (result: ScanResult, candidates: readonly SystemCandidate[] = []): string => {
  const tokens = result.tokens.slice(0, SYSTEM_TOKENS_MAX).map((token) => ({ name: token.name, light: token.light, dark: token.dark, file: token.file, line: token.line }));
  const body: ScanJson = {
    v: 1,
    schema: SCAN_JSON_SCHEMA,
    at: result.at,
    directory: result.directory,
    partial: result.summary.partial || result.tokens.length > SYSTEM_TOKENS_MAX,
    counts: result.summary.counts,
    files: result.summary.files.slice(0, SCAN_FILES_MAX),
    forAgent: result.summary.forAgent.slice(0, SCAN_FOR_AGENT_MAX),
    skipped: result.summary.skipped.slice(0, SCAN_SKIPPED_MAX),
    tokens,
    candidates: candidates.slice(0, SYSTEM_CANDIDATES_SHOWN_MAX),
  };
  let text = `${JSON.stringify(body, null, 2)}\n`;
  while (Buffer.byteLength(text, 'utf8') > SCAN_JSON_MAX_BYTES && body.tokens.length > 0) {
    body.tokens = body.tokens.slice(0, Math.floor(body.tokens.length / 2));
    body.partial = true;
    text = `${JSON.stringify(body, null, 2)}\n`;
  }
  return text;
};

/**
 * The page, docs and component files of an existing system folder (project-relative `location`), from
 * a scan of a folder that contains it (Phase 2.6 §5.10: `locationView` over the walk's files under it).
 */
export const existingReadOf = (result: Pick<ScanResult, 'directory' | 'walked' | 'tokens'>, project: string, location: string): LocationView['read'] => {
  const locationAbs = path.join(project, ...location.split('/').filter((part) => part !== ''));
  const inside = (rel: string): string | null => {
    const abs = path.join(result.directory, ...rel.split('/'));
    if (!isInsideOrEqual(locationAbs, abs)) return null;
    return path.relative(locationAbs, abs).split(path.sep).join('/');
  };
  const files: string[] = [];
  for (const rel of result.walked) {
    const inner = inside(rel);
    if (inner !== null && inner !== '') files.push(inner);
  }
  const tokens = result.tokens.flatMap((token) => {
    const inner = inside(token.file);
    return inner === null ? [] : [{ file: inner, section: token.section }];
  });
  return locationView({ location, files, tokens }).read;
};

// ---- the scans ----

type CodeFacts = { directory: string; mode: 'fix' | 'describe' };

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'error');

/**
 * What the code scan leaves out (§5.12): the repo folder and living page of a repo home, the designs
 * root and `_systems`. Compared as the walker sees them (under the code folder's realpath).
 */
const excludesFor = async (ctx: ServiceContext, state: SystemState): Promise<string[]> => {
  const root = ctx.settings.root();
  const rootReal = await realpath(root).catch(() => path.resolve(root));
  const out = [rootReal, path.join(rootReal, SYSTEMS_DIR)];
  const home = state.home;
  if (home?.kind === 'repo') {
    const repoReal = await realpath(home.directory).catch(() => path.resolve(home.directory));
    out.push(path.join(repoReal, ...home.folder.split('/')), path.join(repoReal, ...home.livingPage.split('/')));
  }
  return out;
};

/** The code folder and mode a drift count needs, or null when the system has none (§5.12). */
const codeFactsOf = async (ctx: ServiceContext, id: string): Promise<{ facts: CodeFacts | null; state: SystemState; tokensCss: string | null }> => {
  const source = await ensureSystemStore(ctx).get(id);
  const mode = source.build?.mode;
  const directory = source.state.sources.code?.directory ?? null;
  const facts = directory !== null && (mode === 'fix' || mode === 'describe') ? { directory, mode } : null;
  return { facts, state: source.state, tokensCss: source.tokensCss };
};

const storeDrift = async (ctx: ServiceContext, id: string, next: SystemState['codeDrift'] | null): Promise<void> => {
  const systems = ensureSystemStore(ctx);
  let changed = false;
  await systems.withLock(id, () =>
    systems.updateStateLocked(id, (current) => {
      if (next === null && (current.codeDrift ?? null) === null) return null;
      changed = true;
      return { ...current, codeDrift: next };
    }),
  );
  if (changed) ctx.hub.emit({ slug: null, kind: 'system', system: id, systemChange: 'state' });
};

const driftFrom = (mode: 'fix' | 'describe', tokensCss: string | null, result: ScanResult): NonNullable<SystemState['codeDrift']> => {
  const system = [...tokenValues(tokensCss)].map(([name, values]) => ({ name, light: values.light, dark: values.dark }));
  const counted = codeDrift(system, result.tokens);
  return {
    at: result.at,
    mode,
    differ: counted.differ,
    names: counted.names,
    partial: result.summary.partial,
    unread: result.summary.forAgent.slice(0, UNREAD_MAX).map((one) => one.path),
  };
};

/** One internal scan of the code folder; a folder that no longer passes the scan rules is no scan. */
const scanCode = async (ctx: ServiceContext, purpose: 'build' | 'drift', state: SystemState, directory: string): Promise<ScanResult | null> => {
  const root = ctx.settings.root();
  let real: string;
  try {
    real = await validateScanFolder(directory, root);
  } catch {
    ctx.log.warn('systems.code-scan-folder-refused', { system: state.id, purpose });
    return null;
  }
  return ensureScanJobs(ctx).runInternal(purpose, real, await excludesFor(ctx, state));
};

/**
 * §5.12: count the code drift again and store it in `state.codeDrift` (null when the system has no
 * code folder or no fix/describe mode). A stopped scan keeps the last count.
 */
export const recomputeDrift = async (ctx: ServiceContext, id: string): Promise<void> => {
  const { facts, state, tokensCss } = await codeFactsOf(ctx, id);
  if (facts === null) {
    await storeDrift(ctx, id, null);
    return;
  }
  let result: ScanResult | null;
  try {
    result = await scanCode(ctx, 'drift', state, facts.directory);
  } catch (error) {
    if (error instanceof ScanStopped) return;
    throw error;
  }
  if (result === null) return;
  const drift = driftFrom(facts.mode, tokensCss, result);
  await storeDrift(ctx, id, drift);
  ctx.log.info('systems.drift', { system: id, differ: drift.differ, unread: drift.unread?.length ?? 0, partial: drift.partial });
};

/**
 * §7.4 `build` scan: the code folder scanned, its certain values written to `.chamber/scan.json`
 * (the building agent reads it), `sources.code` updated, then the drift counted from the same scan.
 */
export const runBuildScan = async (ctx: ServiceContext, id: string, directory: string): Promise<void> => {
  const systems = ensureSystemStore(ctx);
  const state = await systems.readState(id);
  let result: ScanResult | null;
  try {
    result = await scanCode(ctx, 'build', state, directory);
  } catch (error) {
    if (error instanceof ScanStopped) return;
    throw error;
  }
  if (result === null) return;
  const scanned = result;
  // Phase 2.6 AD-11: the same walk names candidates for round two, and what the existing folder holds.
  const candidates = findSystemCandidates({ files: scanned.walked, tokens: scanned.tokens, registered: await registeredSystems(ctx), root: scanned.directory }).candidates;
  const systemDir = await systems.dir(id);
  await systems.withLock(id, async () => {
    const file = await resolvePlainTarget(systemDir, ['.chamber', 'scan.json'], { allowAbsent: true });
    await guardSystemWrite(ctx.settings.root(), file, id, ctx.log);
    await writeFileAtomic(file, scanJsonOf(scanned, candidates), { createDirs: false });
    await systems.updateStateLocked(id, (current) => {
      if (current.sources.code === null) return null;
      // This scan's answer replaces the last one's, so a removed import is forgotten.
      const { tailwind: _before, ...code } = current.sources.code;
      const existing = code.existing === undefined || code.project === undefined ? code.existing : { ...code.existing, read: existingReadOf(scanned, code.project, code.existing.location) };
      return {
        ...current,
        sources: {
          ...current.sources,
          code: {
            ...code,
            lastScan: scanned.at,
            partial: scanned.summary.partial,
            scanned: scanned.scanned.slice(0, SCAN_FILES_MAX),
            forAgent: scanned.summary.forAgent.slice(0, SCAN_FOR_AGENT_MAX),
            ...(scanned.tailwind === true ? { tailwind: true } : {}),
            ...(existing === undefined ? {} : { existing }),
          },
        },
      };
    });
  });
  ctx.log.info('systems.build-scan', { system: id, tokens: scanned.tokens.length, files: scanned.scanned.length, partial: scanned.summary.partial });
  const { facts, tokensCss } = await codeFactsOf(ctx, id);
  if (facts === null) {
    await storeDrift(ctx, id, null);
    return;
  }
  await storeDrift(ctx, id, driftFrom(facts.mode, tokensCss, scanned)).catch((error: unknown) => ctx.log.warn('systems.drift-failed', { system: id, error: errorName(error) }));
  ctx.hub.emit({ slug: null, kind: 'system', system: id, systemChange: 'state' });
};

// ---- Phase 4 A6: code changed since the last sync ----

type Recorded = { name: string; light: string | null; dark: string | null };

/**
 * Pure (§L A6): one recorded file no longer gives the names recorded from it their values. The rule is
 * `resyncReview`'s, read per file: a name gone from its file is a change, and so is a mode both sides set to
 * different text; a mode only one side sets is not (the review compares values). Within the file the first
 * value of each mode stands, as the scan merges.
 */
export const recordedFileChanged = (recorded: readonly Recorded[], tokens: readonly ExtractedToken[]): boolean => {
  const now = new Map<string, { light: string | null; dark: string | null }>();
  for (const token of tokens) {
    const there = now.get(token.name);
    if (there === undefined) now.set(token.name, { light: token.light, dark: token.dark });
    else {
      there.light ??= token.light;
      there.dark ??= token.dark;
    }
  }
  return recorded.some((was) => {
    const there = now.get(was.name);
    if (there === undefined) return true;
    return (['light', 'dark'] as const).some((mode) => was[mode] !== null && there[mode] !== null && was[mode] !== there[mode]);
  });
};

/**
 * A provenance `file` as the scan could have recorded it, as path steps, or null: project-relative with `/`,
 * no empty, `.` or `..` step, no backslash, colon or control character, a CSS or token JSON file and never a
 * secret's name. state.json is on disk, so a name that fails is counted as changed and never opened.
 */
export const recordedFileSteps = (rel: string): string[] | null => {
  if (rel.length === 0 || rel.length > SCAN_FOLDER_PATH_MAX || /[\u0000-\u001f\u007f\\:]/.test(rel)) return null;
  const steps = rel.split('/');
  if (steps.some((step) => step === '' || step === '.' || step === '..')) return null;
  if (!(isTokenJsonFile(rel) || isCssFile(rel)) || isSecretName(rel)) return null;
  return steps;
};

export type CodeChangedOptions = {
  /** Clock for the time bound (tests); `Date.now` by default. */
  now?: () => number;
  /** The time bound, `SCAN_TIME_MS` by default (tests shorten it). */
  timeMs?: number;
};

/** The project's folder name the hint names ("shop changed since the last sync."), never a full path. */
const projectNameOf = (code: NonNullable<SystemState['sources']['code']>): string | null => path.basename(code.project ?? code.directory) || null;

/**
 * `GET /systems/:id/code-changed` (§L A6, §E row 7). 404 for an unknown system and 422 for a draft, as the review
 * updates routes answer; every other failure answers "not changed" (the hint stays quiet, never an error). Reads
 * nothing for a repo-backed system or one with no recorded values. Never writes, never re-syncs.
 */
export const codeChanged = async (ctx: ServiceContext, id: string, options: CodeChangedOptions = {}): Promise<CodeChangedResponse> => {
  const systems = ensureSystemStore(ctx);
  await systems.dir(id);
  let state: SystemState;
  try {
    state = await systems.readState(id);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    ctx.log.warn('systems.code-changed-failed', { system: id, error: errorName(error) });
    return { changed: false, project: null, files: 0 };
  }
  if (state.status !== 'ready') throw new ApiError('invalid', linkDraftMessage(state.name));
  const code = state.sources.code;
  const project = code === null ? null : projectNameOf(code);
  const quiet: CodeChangedResponse = { changed: false, project, files: 0 };
  if (code === null || state.home?.kind === 'repo') return quiet;

  const byFile = new Map<string, Recorded[]>();
  for (const [name, entry] of Object.entries(state.provenance)) {
    const list = byFile.get(entry.file) ?? [];
    list.push({ name, light: entry.light, dark: entry.dark });
    byFile.set(entry.file, list);
  }
  if (byFile.size === 0) return quiet;

  try {
    const changed = await changedFiles(ctx, code, byFile, options);
    if (changed === null) return quiet;
    ctx.log.info('systems.code-changed', { system: id, compared: Math.min(byFile.size, SCAN_CANDIDATES_MAX), changed });
    return { changed: changed > 0, project, files: changed };
  } catch (error) {
    ctx.log.warn('systems.code-changed-failed', { system: id, error: errorName(error) });
    return quiet;
  }
};

/**
 * How many of the recorded files changed, or null when the code folder can't be read as it was recorded. The
 * folder must still pass the scan rules and be the same real folder (not now a link elsewhere), inside the
 * recorded project; each file is read without following a link (`readProjectFile`), never inside the Designs
 * folder, at most `SCAN_CANDIDATES_MAX` of them, each at most `SCAN_FILE_MAX_BYTES`, all within the time bound.
 * A file missing, unreadable, too large or behind a link counts as changed.
 */
const changedFiles = async (
  ctx: ServiceContext,
  code: NonNullable<SystemState['sources']['code']>,
  byFile: ReadonlyMap<string, readonly Recorded[]>,
  options: CodeChangedOptions,
): Promise<number | null> => {
  const root = ctx.settings.root();
  const real = await validateScanFolder(code.directory, root).catch(() => null);
  if (real === null || !samePath(real, path.resolve(code.directory))) return null;
  if (code.project !== undefined && !isInsideOrEqual(code.project, real)) return null;
  const rootReal = await realpath(root).catch(() => path.resolve(root));
  const now = options.now ?? Date.now;
  const timeMs = options.timeMs ?? SCAN_TIME_MS;
  const started = now();
  const left = (): number => timeMs - (now() - started);

  let changed = 0;
  for (const [rel, recorded] of [...byFile].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, SCAN_CANDIDATES_MAX)) {
    if (left() <= 0) break;
    const steps = recordedFileSteps(rel);
    if (steps === null || isInsideOrEqual(rootReal, path.join(real, ...steps))) {
      changed += 1;
      continue;
    }
    const bytes = await withDeadline<Buffer | null | 'timeout'>(readProjectFile(real, rel, SCAN_FILE_MAX_BYTES), left(), 'timeout');
    if (bytes === 'timeout') break;
    if (bytes === null) {
      changed += 1;
      continue;
    }
    const text = bytes.toString('utf8');
    const extraction = isTokenJsonFile(rel) ? extractFromTokenJson(text, rel) : extractFromCss(text, rel);
    if (recordedFileChanged(recorded, extraction.tokens)) changed += 1;
  }
  return changed;
};
