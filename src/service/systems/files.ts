// The Files view of a design system (documentation/specs/phase-4-library-and-canvas-technical.md §L S2, §E row 6):
// `GET /systems/:id/files` lists every file in the system's `assets/` and `sources/` with its kind, size, what in the
// system uses it and which designs' copies carry it. Moving files to the trash is the `files-trash` system edit
// (`systems/edits.ts`), which asks this module what uses a file now.
//
// Read only. The walk starts at the system's files folder (`filesDir`: the system folder, or a repo-backed system's
// `snapshot/`), takes `assets` and `sources` only when each is a real folder (never a link, checked with
// `resolveInside` and the realpath equal to the lexical path), never follows a link or a junction below (a Dirent of a
// link is neither a file nor a folder), skips dot and temp names, goes at most `SYSTEM_FILES_DEPTH_MAX` folders down,
// and stops after `SYSTEM_FILES_MAX` files (`cut`) or a bounded number of entries looked at, so a folder of 10,000
// files answers quickly. File contents are never returned: only names, sizes and times. Examples are read (bounded) to
// find the files they name. Designs are reached through the design store and their copy records only.

import type { Dirent } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';

import type { SystemFileRow, SystemFileUse, SystemFilesView } from '../../shared/api.ts';
import { SYSTEM_BYTES_MAX, SYSTEM_EXAMPLE_MAX, SYSTEM_FILES_MAX } from '../../shared/limits.ts';
import { buildSystemDetail, SYSTEM_TOKEN_RULES } from '../../shared/system-json.ts';
import { isSystemFileRel, SYSTEM_FILE_TRASH_BYTES_MAX, SYSTEM_FILE_USED_BY_SHOWN, SYSTEM_FILES_DEPTH_MAX, SYSTEM_FILES_FOLDERS, systemFileKindOf, systemFileUsesOf } from '../../shared/system-files.ts';
import type { SystemDetail } from '../../shared/types.ts';
import type { DesignStore, Logger, ServiceContext } from '../context.ts';
import { isAtomicTempName, resolveInside, resolvePlainTarget, samePath } from '../paths.ts';
import { readCopyRecord } from '../store.ts';
import { ensureSystemStore, type SystemStore } from './store.ts';

/** Entries the walk looks at before it stops (folders and skipped names count too): a few per listed file. */
export const SYSTEM_FILES_LOOK_MAX = SYSTEM_FILES_MAX * 4;
/** Bytes of one example read to find the files it names (an example is at most `SYSTEM_EXAMPLE_MAX` characters). */
const EXAMPLE_READ_MAX = SYSTEM_EXAMPLE_MAX * 4;

export type ListedFile = { rel: string; bytes: number; mtime: string | null };

const byName = (a: Dirent, b: Dirent): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * The plain files under `filesDir`'s `assets/` and `sources/`, in path order, with their sizes and times: at most
 * `SYSTEM_FILES_MAX` (`cut` when there are more, or when the walk looked at `SYSTEM_FILES_LOOK_MAX` entries first).
 */
export const walkSystemFiles = async (filesDir: string): Promise<{ files: ListedFile[]; cut: boolean }> => {
  const files: ListedFile[] = [];
  let looked = 0;
  let cut = false;
  const walk = async (relDir: string, absDir: string, depth: number): Promise<void> => {
    const entries = (await readdir(absDir, { withFileTypes: true }).catch(() => [] as Dirent[])).sort(byName);
    for (const entry of entries) {
      if (cut) return;
      if (looked >= SYSTEM_FILES_LOOK_MAX) {
        cut = true;
        return;
      }
      looked += 1;
      if (entry.name.startsWith('.') || isAtomicTempName(entry.name)) continue;
      const rel = `${relDir}/${entry.name}`;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (depth < SYSTEM_FILES_DEPTH_MAX) await walk(rel, abs, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue; // a link, a junction, a FIFO or a device: never listed, never followed
      if (files.length >= SYSTEM_FILES_MAX) {
        cut = true;
        return;
      }
      const info = await lstat(abs).catch(() => null);
      if (info === null || !info.isFile()) continue; // gone or replaced mid-walk
      files.push({ rel, bytes: info.size, mtime: Number.isFinite(info.mtimeMs) ? info.mtime.toISOString() : null });
    }
  };
  for (const top of SYSTEM_FILES_FOLDERS) {
    const lexical = path.join(filesDir, top);
    const info = await lstat(lexical).catch(() => null);
    if (info === null || !info.isDirectory() || info.isSymbolicLink()) continue;
    // Containment, and no link on the way (a junction reads as a folder to lstat on Windows).
    const real = await resolveInside(filesDir, [top]).catch(() => null);
    if (real === null || !samePath(real, lexical)) continue;
    await walk(top, lexical, 1);
    if (cut) break;
  }
  return { files, cut };
};

/** An example's text, bounded; null when absent, a link or not readable. */
const readExample = async (filesDir: string, rel: string): Promise<string | null> => {
  let file: string;
  try {
    file = await resolvePlainTarget(filesDir, rel.split('/'));
  } catch {
    return null;
  }
  try {
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(EXAMPLE_READ_MAX);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
};

/** What uses each file of a system now (S2): system.json entries, groups, tokens and live examples. */
export const systemFileUsesNow = async (detail: SystemDetail, filesDir: string): Promise<Map<string, SystemFileUse[]>> => {
  const examples = new Map<string, string>();
  const withExamples: [string, { id: string; example: unknown }[]][] = [
    ['components', detail.components],
    ['patterns', detail.patterns],
    ['brand', detail.brand],
  ];
  for (const [folder, entries] of withExamples) {
    for (const entry of entries) {
      if (entry.example === null) continue;
      const rel = `${folder}/${entry.id}.html`;
      const text = await readExample(filesDir, rel);
      if (text !== null) examples.set(rel, text);
    }
  }
  return systemFileUsesOf({ detail, examples });
};

/** Designs whose copy of system `id` carries each file, in title order (copy-relative paths are system-relative). */
const designsCarrying = async (store: Pick<DesignStore, 'list' | 'dir'>, id: string, wanted: ReadonlySet<string>, log: Logger): Promise<Map<string, { slug: string; title: string }[]>> => {
  const carrying = new Map<string, { slug: string; title: string }[]>();
  const designs = (await store.list()).filter((summary) => summary.system?.id === id).sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  for (const summary of designs) {
    try {
      const copy = await readCopyRecord(await store.dir(summary.slug));
      if (copy.kind !== 'ok' || copy.record.id !== id) continue;
      for (const rel of Object.keys(copy.record.files)) {
        if (!wanted.has(rel)) continue;
        const list = carrying.get(rel);
        const design = { slug: summary.slug, title: summary.title };
        if (list === undefined) carrying.set(rel, [design]);
        else list.push(design);
      }
    } catch (error) {
      // A design that went away or can't be read mid-list carries nothing here.
      log.warn('systems.files.design-skipped', { slug: summary.slug, code: (error as NodeJS.ErrnoException | null)?.code ?? 'error' });
    }
  }
  return carrying;
};

export type SystemFilesDeps = {
  systems: Pick<SystemStore, 'dir' | 'filesDir' | 'get' | 'readState'>;
  store: Pick<DesignStore, 'list' | 'dir'>;
  log: Logger;
};

/** `GET /systems/:id/files` (S2). 400 for a bad id, 404 when the system is gone (the store's `dir`). */
export const listSystemFiles = async (deps: SystemFilesDeps, id: string): Promise<SystemFilesView> => {
  await deps.systems.dir(id);
  const state = await deps.systems.readState(id);
  const filesDir = await deps.systems.filesDir(id);
  const { files, cut } = await walkSystemFiles(filesDir);
  const detail = buildSystemDetail(await deps.systems.get(id), SYSTEM_TOKEN_RULES);
  const uses = await systemFileUsesNow(detail, filesDir);
  const carrying = await designsCarrying(deps.store, id, new Set(files.map((file) => file.rel)), deps.log);
  const rows: SystemFileRow[] = files.map((file) => {
    const designs = carrying.get(file.rel) ?? [];
    return {
      path: file.rel,
      kind: systemFileKindOf(file.rel),
      bytes: file.bytes,
      stamp: { size: file.bytes, mtime: file.mtime },
      uses: uses.get(file.rel) ?? [],
      usedBy: designs.slice(0, SYSTEM_FILE_USED_BY_SHOWN),
      usedByCount: designs.length,
      movable: isSystemFileRel(file.rel) && file.bytes <= SYSTEM_FILE_TRASH_BYTES_MAX,
    };
  });
  return {
    files: rows,
    totals: { files: rows.length, bytes: rows.reduce((sum, row) => sum + row.bytes, 0), maxFiles: SYSTEM_FILES_MAX, maxBytes: SYSTEM_BYTES_MAX },
    cut,
    readOnly: state.home?.kind === 'repo',
  };
};

/** The one Files service input of a composed service. */
export const systemFilesDepsOf = (ctx: ServiceContext): SystemFilesDeps => ({ systems: ensureSystemStore(ctx), store: ctx.store, log: ctx.log });
