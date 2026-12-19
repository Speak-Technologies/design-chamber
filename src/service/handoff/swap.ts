// The handoff bundle's staging and swap (documentation/specs/phase-3-technical.md AD-13 step 2 and 4,
// §10, §13 Locks), on the system copy's pattern (`systems/link.ts`, `recoverCopy`):
//
//   staging  `<design>/.chamber/handoff-staging-<rand>/`  (a dot folder: the watcher, versions and
//            exports never see it); HANDOFF.md is written last, so a staging folder with it is whole
//   swap     `handoff/` → `.chamber/handoff-old-<rand>`, staging → `handoff/`, old removed; a failed
//            second rename puts the old bundle back, so there is always the old one or the new one
//   recover  (before a build, and when the sheet opens with no build running) with no `handoff/`: a
//            whole staging folder goes into place, else an old one goes back; other leftovers removed
//
// A `handoff` that is a link or a file is never replaced (nor followed). Every path is a fixed name
// under the design folder, checked with `resolveInside`; nothing here writes outside the design.

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { ApiError } from '../http.ts';
import { renameWithRetry, resolveInside } from '../paths.ts';
import { LINK_SWAP_BUSY_MESSAGE } from '../systems/link.ts';
import { chamberDir } from './record.ts';

export const BUNDLE_DIR = 'handoff';
export const STAGING_PREFIX = 'handoff-staging-';
export const OLD_PREFIX = 'handoff-old-';
/** Written last into a staging folder: its presence makes the staging whole (recovery's test). */
export const COMPLETE_MARKER = 'HANDOFF.md';

export const HANDOFF_LINK_SENTENCE = "This design's handoff folder is a link, so Design Chamber can't replace it.";
export const HANDOFF_NOT_FOLDER_SENTENCE = "This design has a file called handoff, so Design Chamber can't put the bundle there. Rename or remove it, then hand off again.";

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

export type BundleFolderKind = 'absent' | 'folder' | 'link' | 'file';

/** What `<design>/handoff` is now, without following a link. */
export const bundleFolderKind = async (designDir: string): Promise<BundleFolderKind> => {
  const info = await lstat(path.join(designDir, BUNDLE_DIR)).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  });
  // A link is named as one before containment, which would refuse it with a vaguer sentence.
  if (info !== null && info.isSymbolicLink()) return 'link';
  // The name is fixed, so this refuses only a design folder (or a junction) that left the root.
  await resolveInside(designDir, [BUNDLE_DIR]);
  if (info === null) return 'absent';
  return info.isDirectory() ? 'folder' : 'file';
};

/** Refuse a bundle folder Design Chamber must not replace (409-free: a plain 422 with the sentence). */
export const assertReplaceable = async (designDir: string): Promise<void> => {
  const kind = await bundleFolderKind(designDir);
  if (kind === 'link') throw new ApiError('invalid', HANDOFF_LINK_SENTENCE);
  if (kind === 'file') throw new ApiError('invalid', HANDOFF_NOT_FOLDER_SENTENCE);
};

const rand = (): string => randomBytes(8).toString('hex');

/** A new, empty staging folder under the design's `.chamber/`. */
export const makeStaging = async (designDir: string): Promise<string> => {
  await chamberDir(designDir);
  const staging = await resolveInside(designDir, ['.chamber', `${STAGING_PREFIX}${rand()}`]);
  await mkdir(staging);
  return staging;
};

/**
 * Put a whole staging folder in place of `handoff/`. The old bundle is moved aside first and put
 * back when the staging cannot be moved in (a Windows lock past `renameWithRetry`'s retries).
 */
export const swapIntoPlace = async (designDir: string, staging: string): Promise<string> => {
  await assertReplaceable(designDir);
  const live = path.join(designDir, BUNDLE_DIR);
  const kind = await bundleFolderKind(designDir);
  let old: string | null = null;
  if (kind === 'folder') {
    old = await resolveInside(designDir, ['.chamber', `${OLD_PREFIX}${rand()}`]);
    try {
      await renameWithRetry(live, old);
    } catch {
      throw new ApiError('conflict', LINK_SWAP_BUSY_MESSAGE);
    }
  }
  try {
    await renameWithRetry(staging, live);
  } catch {
    if (old !== null) await renameWithRetry(old, live).catch(() => undefined); // recovery puts it back if this fails too
    throw new ApiError('conflict', LINK_SWAP_BUSY_MESSAGE);
  }
  if (old !== null) await rm(old, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  return live;
};

const isWhole = async (staging: string): Promise<boolean> => {
  const info = await lstat(path.join(staging, COMPLETE_MARKER)).catch(() => null);
  return info !== null && info.isFile();
};

/**
 * Finish or undo a swap a restart interrupted: with no `handoff/`, a whole staging folder goes into
 * place, else an old bundle goes back. Every other staging and old folder is Design Chamber's own
 * leftover and is removed. Must not run while this design's bundle is being built.
 */
export const recoverHandoff = async (designDir: string): Promise<void> => {
  const chamber = path.join(designDir, '.chamber');
  // A `.chamber` that is a link is never walked: what it points at is not this design's to move or remove.
  const info = await lstat(chamber).catch(() => null);
  if (info === null || !info.isDirectory() || info.isSymbolicLink()) return;
  const entries = await readdir(chamber, { withFileTypes: true }).catch(() => []);
  const withPrefix = (prefix: string): string[] => entries.filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix)).map((entry) => path.join(chamber, entry.name));
  const staged = withPrefix(STAGING_PREFIX);
  const old = withPrefix(OLD_PREFIX);
  if (staged.length === 0 && old.length === 0) return;
  let used: string | null = null;
  if ((await bundleFolderKind(designDir)) === 'absent') {
    for (const candidate of staged) {
      if (await isWhole(candidate)) {
        used = candidate;
        break;
      }
    }
    used ??= old[0] ?? null;
    if (used !== null) await renameWithRetry(used, path.join(designDir, BUNDLE_DIR));
  }
  for (const leftover of [...staged, ...old]) {
    if (leftover !== used) await rm(leftover, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
};
