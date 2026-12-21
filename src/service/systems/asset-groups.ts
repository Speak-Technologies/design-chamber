// Asset groups on the service side (Phase 4 S1): the groupable files a system folder holds, and the page counts of
// its PDFs. The rules themselves are pure, in src/shared/asset-groups.ts.

import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';

import { ASSET_LOGOS_FOLDER, ASSET_MEDIA_FOLDER, assetItemKindOf } from '../../shared/asset-groups.ts';
import { SYSTEM_DOCUMENT_MAX_BYTES, SYSTEM_FILES_MAX } from '../../shared/limits.ts';
import { countPdfPages } from '../references/types.ts';
import { resolveInside } from '../paths.ts';

/**
 * The plain files directly in `assets/logos/` and `assets/media/` that a group may hold, with their sizes. Links,
 * folders and names the group rules refuse are left out; a missing folder is empty. Every path is resolved inside
 * the system folder first.
 */
export const listAssetFiles = async (systemDir: string): Promise<Map<string, number>> => {
  const files = new Map<string, number>();
  for (const folder of [ASSET_LOGOS_FOLDER, ASSET_MEDIA_FOLDER]) {
    const segments = folder.split('/');
    let entries: Dirent[];
    try {
      entries = await readdir(await resolveInside(systemDir, segments), { withFileTypes: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') continue;
      throw error;
    }
    for (const entry of entries) {
      if (files.size >= SYSTEM_FILES_MAX) return files;
      const rel = `${folder}/${entry.name}`;
      if (!entry.isFile() || assetItemKindOf(rel) === null) continue;
      const info = await lstat(await resolveInside(systemDir, [...segments, entry.name])).catch(() => null);
      if (info !== null && info.isFile()) files.set(rel, info.size);
    }
  }
  return files;
};

/**
 * Page counts by a key naming the content (its hash, or its path, size and time), so a PDF is read once per content.
 * As many as a system may hold files (KI-135: a smaller cap missed on every file of a system with more PDFs than it), and
 * least recently used first out: a read moves its entry to the end.
 */
const PAGE_CACHE_MAX = SYSTEM_FILES_MAX;
const pageCache = new Map<string, number | null>(); // insertion order = LRU order

const remember = (sha: string, pages: number | null): void => {
  pageCache.delete(sha);
  if (pageCache.size >= PAGE_CACHE_MAX) {
    const oldest = pageCache.keys().next().value;
    if (oldest !== undefined) pageCache.delete(oldest);
  }
  pageCache.set(sha, pages);
};

/** A remembered count, moved to the most recent end; undefined when unknown. */
const recall = (key: string): number | null | undefined => {
  if (!pageCache.has(key)) return undefined;
  const pages = pageCache.get(key) ?? null;
  pageCache.delete(key);
  pageCache.set(key, pages);
  return pages;
};

/** Test hook: forget every counted page. */
export const clearPdfPageCache = (): void => pageCache.clear();

/**
 * The page counts of the PDFs under `assets/media/` among `rels` (null when it can't be counted: too large, unreadable
 * or no page found). `keyOf` answers a key for a file's content when the caller has one (its sha256, or its path, size
 * and modified time), so a known PDF is not read again; `read` reads a file (null when it is gone or over the cap).
 */
export const pdfPagesOf = async (
  rels: readonly { rel: string; bytes: number }[],
  keyOf: (rel: string) => Promise<string | undefined> | string | undefined,
  read: (rel: string) => Promise<Buffer | null>,
): Promise<Record<string, number | null>> => {
  const pages: Record<string, number | null> = {};
  for (const { rel, bytes } of rels) {
    if (assetItemKindOf(rel) !== 'pdf' || !rel.startsWith(`${ASSET_MEDIA_FOLDER}/`)) continue;
    if (bytes > SYSTEM_DOCUMENT_MAX_BYTES) {
      pages[rel] = null;
      continue;
    }
    const known = await keyOf(rel);
    const recalled = known === undefined ? undefined : recall(known);
    if (recalled !== undefined) {
      pages[rel] = recalled;
      continue;
    }
    const content = await read(rel).catch(() => null);
    if (content === null || content.length > SYSTEM_DOCUMENT_MAX_BYTES) {
      pages[rel] = null;
      continue;
    }
    const count = countPdfPages(content);
    remember(known ?? createHash('sha256').update(content).digest('hex'), count);
    pages[rel] = count;
  }
  return pages;
};
