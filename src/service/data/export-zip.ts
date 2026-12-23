// A data page's ZIP (documentation/specs/phase-4-data-technical.md AD-D19, AD-D3): `POST /designs/:slug/export` with
// `format: "zip"` is dispatched here by the item's type. The archive holds the page's tracked files, the ones a version
// keeps (`artifact.json`, `data.json`, `sources/**`, `saved/**`, `assets/**`, and from `system/**` only the copy's
// stylesheets, fonts, logos and icons, never the agent's reference), under `<slug>/`.
//
// Never in it: anything under `.chamber/` (the service's state: `live.json`, held rows, the check's pictures),
// `incoming/` (the agent's drop box), `.versions/`, `references/`, `handoff/`, a link, a Mac metadata file. The one
// thing read from `.chamber/` is the loaded rows of the page's live sources, copied as `rows/<dataset>.json`, and only
// when their bytes are the ones Design Chamber signed for. A file of the page's own under that name wins.
//
// Written like every export job's file: staged in the export folder, moved into place under a name that never replaces
// a file, the staging removed whatever happens (`deliver.ts`). Every file is read through the no-link reader, bounded
// by the ZIP's entry cap before a byte is held. A file or folder that is there but can't be read (permissions, a lock)
// fails the export by name: a ZIP never says it was saved while a file of the page is silently missing from it.

import path from 'node:path';

import { exportIncludes } from '../export.ts';
import { DeliveryError, openDelivery, type DeliveryDeps } from '../export/deliver.ts';
import { ApiError } from '../http.ts';
import { foldsCase } from '../paths.ts';
import { DATA_SOURCE_KINDS_SHIPPED, type SourceKind } from '../../shared/data/types.ts';
import { isMacMetadata } from '../versions-index.ts';
import { listTracked } from '../versions.ts';
import { entryTooLargeSentence, writeZipFile, ZIP_ENTRY_MAX_BYTES, ZipError, type ZipSource } from '../zip.ts';
import { dataFileClass } from './adapter.ts';
import { readAcceptedBytes } from './accept-rows.ts';
import { readPlainBytes } from './files.ts';
import { readPageLive } from './live.ts';
import { readPage } from './page.ts';

export const NO_FILES_SENTENCE = 'This data page has no files to export yet.';
/** A file or folder of the page that is there but can't be read (`rel` from the page's folder). */
export const zipUnreadableSentence = (rel: string): string => `${rel === '' ? "The page's folder" : rel} can't be read, so the ZIP wasn't saved. Close any program that has it open, or check its permissions, then export again.`;

/**
 * The page's own content, by `dataFileClass`, with the whole path folded first on a disk that folds case: there
 * `.Chamber/` is the service's `.chamber/` (whichever spelling made the folder first), so it is never the page's.
 */
const isPageContent = (rel: string, caseFolds: boolean): boolean => dataFileClass(caseFolds ? rel.toLowerCase() : rel, caseFolds) === 'design';

/** Whether a page-relative path goes into the ZIP: a tracked file of the page, and of `system/` only the copy's assets. */
export const dataZipIncludes = (rel: string, caseFolds: boolean = foldsCase()): boolean => {
  if (!isPageContent(rel, caseFolds)) return false;
  if (isMacMetadata(rel.slice(rel.lastIndexOf('/') + 1))) return false;
  return exportIncludes(rel, null, caseFolds);
};

/** The page's files for the ZIP, sorted. Directories are walked only when they could hold one (a link is never followed); one that can't be listed is refused by name. */
export const dataZipRels = async (dir: string): Promise<string[]> => {
  const folds = foldsCase();
  // The walk keeps a folder when its own path is the page's content (so `.chamber` and `incoming` are never entered).
  const unreadable: string[] = [];
  const rels = await listTracked(dir, (rel) => isPageContent(rel, folds), (relDir) => unreadable.push(relDir));
  if (unreadable[0] !== undefined) throw new ApiError('conflict', zipUnreadableSentence(unreadable[0]));
  return rels.filter((rel) => dataZipIncludes(rel, folds));
};

export type DataZipDeps = Pick<DeliveryDeps, 'settings' | 'issue'> & { downloadsDir?: () => string; maxEntryBytes?: number; keyFile: string; kinds?: readonly SourceKind[] };

/** One set of names still moving into place per service context, shared by every data ZIP. */
const reservedOf = new WeakMap<object, Set<string>>();

/** Write `<slug>.zip` of the page's files into the export folder; answers its path (issued for Show in folder) and size. */
export const exportDataZip = async (owner: object, deps: DataZipDeps, item: { slug: string; dir: string }): Promise<{ path: string; bytes: number }> => {
  const rels = await dataZipRels(item.dir);
  if (rels.length === 0) throw new ApiError('no-html', NO_FILES_SENTENCE);
  const maxEntryBytes = deps.maxEntryBytes ?? ZIP_ENTRY_MAX_BYTES;
  let reserved = reservedOf.get(owner);
  if (reserved === undefined) {
    reserved = new Set();
    reservedOf.set(owner, reserved);
  }
  const delivery = await openDelivery({ settings: deps.settings, issue: deps.issue, reserved, ...(deps.downloadsDir !== undefined ? { downloadsDir: deps.downloadsDir } : {}) }).catch((error: unknown) => {
    throw error instanceof DeliveryError ? new ApiError('bad-path', error.message) : error;
  });
  try {
    const sources: ZipSource[] = rels.map((rel) => ({
      name: `${item.slug}/${rel}`,
      label: rel,
      read: async () => {
        const read = await readPlainBytes(item.dir, rel.split('/'), maxEntryBytes);
        if (read.kind === 'too-large') throw new ZipError(entryTooLargeSentence(rel, maxEntryBytes));
        if (read.kind === 'unreadable') throw new ApiError('conflict', zipUnreadableSentence(rel));
        // Gone, or turned into a link since the walk: the ZIP simply lacks it.
        return read.kind === 'ok' ? read.bytes : null;
      },
    }));
    const { definition } = await readPage(item.slug, item.dir);
    const { live } = await readPageLive(item.dir, item.slug, deps.keyFile);
    const kinds = deps.kinds ?? DATA_SOURCE_KINDS_SHIPPED;
    for (const { id, source } of definition.datasets) {
      const record = live.rows[id];
      const rel = `rows/${id}.json`;
      if (record === undefined || (source.kind !== 'web' && source.kind !== 'agent') || !kinds.includes(source.kind) || rels.includes(rel)) continue;
      // Rows changed by something else are not the page's: the ZIP lacks them, as the page doesn't draw them.
      const read = async (): Promise<Buffer | null> => {
        const rows = await readAcceptedBytes(item.dir, id, record);
        if (rows.ok && rows.bytes.byteLength > maxEntryBytes) throw new ZipError(entryTooLargeSentence(rel, maxEntryBytes));
        return rows.ok ? rows.bytes : null;
      };
      sources.push({ name: `${item.slug}/${rel}`, label: rel, read });
    }
    const staged = await delivery.staged('export.zip');
    let written: { bytes: number; entries: number };
    try {
      written = await writeZipFile(staged, sources, { maxEntryBytes });
    } catch (error) {
      if (error instanceof ZipError) throw new ApiError('too-large', error.message);
      throw error;
    }
    if (written.entries === 0) throw new ApiError('no-html', NO_FILES_SENTENCE);
    const target = await delivery.place(staged, `${path.basename(item.slug)}.zip`).catch((error: unknown) => {
      throw error instanceof DeliveryError ? new ApiError('bad-path', error.message) : error;
    });
    return { path: target, bytes: written.bytes };
  } finally {
    await delivery.cleanup();
  }
};
