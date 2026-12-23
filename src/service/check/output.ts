// Where a check writes (documentation/specs/agent-render-and-check.md §4.6): PNGs under
// `<design>/.chamber/check/<runId>/` and the report `<design>/.chamber/check.json`; a look writes
// its pictures under `<design>/.chamber/look/<runId>/` and nothing else. The agent
// writes into design folders too, so `.chamber` and `.chamber/check` are refused when they are
// links; every path is resolved through `resolveInside`; the report is written last, atomically.

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { CHECK_RUN_KEEP_MS } from '../../shared/limits.ts';
import type { CheckReport } from '../../shared/types.ts';
import { resolveInside, writeFileAtomic } from '../paths.ts';

export class CheckOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckOutputError';
  }
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';

/** Whose folder a refusal names: a design's or a design system's. */
export type CheckOwner = "This design's" | "This design system's";

/** Create `<parent>/<name>` when absent; refuse a link or a plain file in its place (`label` names it in the message, `job` what was being saved). */
export const ensureNormalFolder = async (parent: string, name: string, label: string, owner: CheckOwner = "This design's", job: 'check' | 'look' = 'check'): Promise<string> => {
  const target = path.join(parent, name);
  const info = await lstat(target).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (info !== null && (info.isSymbolicLink() || !info.isDirectory())) {
    throw new CheckOutputError(
      job === 'check'
        ? `${owner} ${label} entry is not a normal folder, so Design Chamber cannot save the check there. Remove it and run the check again.`
        : `${owner} ${label} entry is not a normal folder, so Design Chamber cannot save pictures there. Remove it and run the look again.`,
    );
  }
  if (info === null) await mkdir(target);
  return target;
};

/** `<design>/.chamber`, created when absent; refuses a link or a file. */
export const ensureChamberDir = (designDir: string, owner: CheckOwner = "This design's"): Promise<string> => ensureNormalFolder(designDir, '.chamber', '.chamber', owner);

/** `<design>/.chamber/check`, created when absent; refuses a link or a file at either level. Answers the contained real path. */
export const ensureCheckDir = async (designDir: string, owner: CheckOwner = "This design's"): Promise<string> => {
  const chamber = await ensureChamberDir(designDir, owner);
  await ensureNormalFolder(chamber, 'check', '.chamber/check', owner);
  return resolveInside(designDir, ['.chamber', 'check']);
};

const RUN_ID_PATTERN = /^r-[0-9]{14}-[0-9a-f]{6}$/;

const stamp = (date: Date): string => date.toISOString().replace(/[-:T]/g, '').slice(0, 14);

/** `r-<yyyymmddhhmmss>-<6 hex>`. */
export const newRunId = (now: Date, random: () => string = () => randomBytes(3).toString('hex')): string => `r-${stamp(now)}-${random()}`;

export const isRunId = (value: string): boolean => RUN_ID_PATTERN.test(value);

const unsafeStemChars = /[^A-Za-z0-9@._-]/g;

/** `home@laptop`, with `-<n>` for the second and later slices of a tall page. `label` replaces the screen (the board's area id). */
export const pngStem = (input: { screen: string | null; viewport: string; slice: number; slices: number; label?: string }): string => {
  const base = `${(input.label ?? input.screen ?? 'page').replace(unsafeStemChars, '_')}@${input.viewport.replace(unsafeStemChars, '_')}`;
  return input.slices > 1 && input.slice > 1 ? `${base}-${input.slice}` : base;
};

/**
 * File names for `stems`, unique case-insensitively (Windows and macOS would merge `Laptop` and
 * `laptop`): a repeated name gets `-b`, `-c`, … before `.png`.
 */
export const pngNames = (stems: readonly string[]): string[] => {
  const taken = new Set<string>();
  return stems.map((stem) => {
    let candidate = `${stem}.png`;
    for (let n = 0; taken.has(candidate.toLowerCase()); n += 1) candidate = `${stem}-${String.fromCharCode(98 + (n % 25))}${n >= 25 ? String(Math.floor(n / 25)) : ''}.png`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
};

/** Design-relative path (`/`) of a PNG in a run. */
export const pngRelOf = (runId: string, name: string): string => `.chamber/check/${runId}/${name}`;

/**
 * `<dir>/<names...>` when every step is a real folder (no link, no junction, no file): the lexical path, or null.
 * Checked right before a removal, so a `.chamber` the agent swapped for a link while a run was going is never
 * followed: whatever it points at (another design, a folder outside the root) is left alone.
 */
const plainFolderPath = async (dir: string, names: readonly string[]): Promise<string | null> => {
  let at = dir;
  for (const name of names) {
    at = path.join(at, name);
    const info = await lstat(at).catch(() => null);
    if (info === null || info.isSymbolicLink() || !info.isDirectory()) return null;
  }
  return at;
};

/**
 * Remove a check run's folder, only through real folders (`.chamber`, `check`, the run); a link anywhere on the way
 * removes nothing. True when it was tried (a real run folder was there).
 */
export const removeRunDir = async (designDir: string, runId: string): Promise<boolean> => {
  if (!isRunId(runId)) return false;
  const runDir = await plainFolderPath(designDir, ['.chamber', 'check', runId]);
  if (runDir === null) return false;
  await rm(runDir, { recursive: true, force: true }).catch(() => undefined);
  return true;
};

/** Remove one picture of a check run, only through real folders and only a plain file; a link anywhere removes nothing. */
export const removeRunFile = async (designDir: string, runId: string, name: string): Promise<void> => {
  if (!isRunId(runId) || name !== path.basename(name)) return;
  const runDir = await plainFolderPath(designDir, ['.chamber', 'check', runId]);
  if (runDir === null) return;
  const file = path.join(runDir, name);
  const info = await lstat(file).catch(() => null);
  if (info !== null && info.isFile()) await rm(file, { force: true }).catch(() => undefined);
};

/** Create the run folder; answers its contained real path. */
export const createRunDir = async (designDir: string, runId: string, owner: CheckOwner = "This design's"): Promise<string> => {
  const checkDir = await ensureCheckDir(designDir, owner);
  const runDir = path.join(checkDir, runId);
  await mkdir(runDir, { recursive: true });
  return resolveInside(designDir, ['.chamber', 'check', runId]);
};

export const writePng = async (designDir: string, runId: string, name: string, bytes: Uint8Array): Promise<string> => {
  const target = await resolveInside(designDir, ['.chamber', 'check', runId, name]);
  await writeFile(target, bytes);
  return target;
};

/** Absolute path of the report. */
export const reportPathOf = (designDir: string): string => path.join(designDir, '.chamber', 'check.json');

/** Write `check.json` atomically (last writer wins). Refuses a linked `.chamber`. */
export const writeCheckReport = async (designDir: string, report: CheckReport): Promise<string> => {
  await ensureChamberDir(designDir);
  const target = await resolveInside(designDir, ['.chamber', 'check.json']);
  await writeFileAtomic(target, `${JSON.stringify(report, null, 2)}\n`);
  return target;
};

// ---- look runs (documentation/specs/phase-4-agent-playbook.md C.3, C.4) ----
// `dc look` writes only pictures, under `<design>/.chamber/look/<runId>/`: never check.json, so the Checks
// badge never moves. The watcher ignores every `.chamber/**` path but check.json, so a look raises no event.

/** `<dir>/.chamber/look`, created when absent; a link (a reparse point on Windows) or a file at either level is refused. */
export const ensureLookDir = async (dir: string, owner: CheckOwner = "This design's"): Promise<string> => {
  const chamber = await ensureNormalFolder(dir, '.chamber', '.chamber', owner, 'look');
  await ensureNormalFolder(chamber, 'look', '.chamber/look', owner, 'look');
  return resolveInside(dir, ['.chamber', 'look']);
};

/** A look run's folder, created inside the refused-when-linked `.chamber/look`; answers its contained real path. */
export const createLookRunDir = async (dir: string, runId: string, owner: CheckOwner = "This design's"): Promise<string> => {
  if (!isRunId(runId)) throw new CheckOutputError('That is not a look run id.');
  await ensureLookDir(dir, owner);
  const runDir = await resolveInside(dir, ['.chamber', 'look', runId]);
  await mkdir(runDir);
  return runDir;
};

/** Remove a look run's folder, only through real folders (`.chamber`, `look`, the run); a link anywhere on the way removes nothing. */
export const removeLookRunDir = async (dir: string, runId: string): Promise<void> => {
  if (!isRunId(runId)) return;
  const runDir = await plainFolderPath(dir, ['.chamber', 'look', runId]);
  if (runDir !== null) await rm(runDir, { recursive: true, force: true }).catch(() => undefined);
};

/** Only names the look makes itself: lower-case ASCII, digits and hyphens, then `.png`. */
const LOOK_FILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,159}\.png$/;

/** Write one look picture through `resolveInside`, to a temp file then renamed, so a reader never sees half a PNG. */
export const writeLookPng = async (dir: string, runId: string, name: string, bytes: Uint8Array): Promise<string> => {
  if (!isRunId(runId) || !LOOK_FILE_PATTERN.test(name)) throw new CheckOutputError('That is not a look picture name.');
  const target = await resolveInside(dir, ['.chamber', 'look', runId, name]);
  await writeFileAtomic(target, bytes, { createDirs: false });
  return target;
};

/**
 * Prune old look runs: the `keepNewest` newest run folders and any younger than `keepMs` stay, and the
 * run named in `keep` always does. Only `r-*` folders directly under `.chamber/look` are touched; a link
 * there is never followed (a Dirent of a link is not a directory).
 */
export const cleanupLookRuns = async (dir: string, keep: ReadonlySet<string>, nowMs: number, keepNewest: number, keepMs: number = CHECK_RUN_KEEP_MS, owner: CheckOwner = "This design's"): Promise<string[]> => {
  const removed: string[] = [];
  let lookDir: string;
  try {
    lookDir = await ensureLookDir(dir, owner);
  } catch {
    return removed;
  }
  const entries = await readdir(lookDir, { withFileTypes: true }).catch(() => []);
  const runs: { name: string; mtimeMs: number }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isRunId(entry.name)) continue;
    const info = await lstat(path.join(lookDir, entry.name)).catch(() => null);
    if (info === null || !info.isDirectory()) continue;
    runs.push({ name: entry.name, mtimeMs: info.mtimeMs });
  }
  // Newest first: the run id starts with its UTC time, and the folder time breaks a tie.
  runs.sort((a, b) => (a.name === b.name ? 0 : a.name < b.name ? 1 : -1) || b.mtimeMs - a.mtimeMs);
  for (const [index, run] of runs.entries()) {
    if (index < keepNewest || keep.has(run.name) || nowMs - run.mtimeMs < keepMs) continue;
    // Checked again right before the removal: `.chamber` may have been swapped for a link since it was listed.
    const runDir = await plainFolderPath(dir, ['.chamber', 'look', run.name]);
    if (runDir === null) continue;
    await rm(runDir, { recursive: true, force: true }).catch(() => undefined);
    removed.push(run.name);
  }
  return removed;
};

/**
 * Remove run folders the new report does not name and that are older than `CHECK_RUN_KEEP_MS`
 * (a concurrent run's folder is young, so it survives). Only `r-*` folders directly under
 * `.chamber/check`; nothing else is touched.
 */
export const cleanupRuns = async (designDir: string, keep: ReadonlySet<string>, nowMs: number, keepMs: number = CHECK_RUN_KEEP_MS): Promise<string[]> => {
  const removed: string[] = [];
  let checkDir: string;
  try {
    checkDir = await ensureCheckDir(designDir);
  } catch {
    return removed;
  }
  const entries = await readdir(checkDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !isRunId(entry.name) || keep.has(entry.name)) continue;
    const target = path.join(checkDir, entry.name);
    const info = await stat(target).catch(() => null);
    if (info === null || nowMs - info.mtimeMs < keepMs) continue;
    // Checked again right before the removal: `.chamber` may have been swapped for a link since it was listed.
    if (await removeRunDir(designDir, entry.name)) removed.push(entry.name);
  }
  return removed;
};
