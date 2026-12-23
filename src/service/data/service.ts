// The data service of one Design Chamber service (documentation/specs/phase-4-data-technical.md AD-D7, §4): ONE
// engine (and its dataset store) for every page, the disk-staged uploads, the versions of new-type items, the source
// and saved-row undos, a per-page lock for the service's own state writes, and the key file's path. A change to a page's files
// forgets that page's read tables; a root change forgets them all.

import { DATA_SOURCE_KINDS_SHIPPED, type SourceKind } from '../../shared/data/types.ts';
import type { ServiceContext } from '../context.ts';
import { ensureArtifactVersions, type VersionsService } from '../versions.ts';
import { ensureStagedUploads, type StagedUploads } from '../staged-uploads.ts';
import { viewFileBeside, windowDateOrder } from './date-order.ts';
import { createDataEngine, type DataEngine } from './engine.ts';
import { readPageLive } from './live.ts';
import { pageKeyPrefix, type LiveInput, type PageFiles } from './page.ts';
import type { SavedUndos } from './saved.ts';
import type { SourceUndos, WebPreviews } from './sources.ts';
import { setImmediateYield } from './store.ts';

export type DataService = {
  engine: DataEngine;
  staged: StagedUploads;
  versions: VersionsService;
  undos: SourceUndos;
  /** Saved-row deletes kept for Undo (route 22). */
  savedUndos: SavedUndos;
  keyFile: string;
  /** Web answers staged by a preview, by upload id (routes 6 and 7). */
  webPreviews: WebPreviews;
  /** The source kinds this build offers. */
  kinds: readonly SourceKind[];
  /** What a page's live sources are read with. */
  live: (page: Pick<PageFiles, 'slug' | 'dir'>) => Promise<LiveInput>;
  /** The window's date order (from view.json), the tie-break for a file whose slash dates are all ambiguous. */
  dateOrder: () => Promise<'dmy' | 'mdy' | undefined>;
  now: () => number;
  /** Runs `fn` alone among this page's service writes. */
  locked<T>(slug: string, fn: () => Promise<T>): Promise<T>;
};

const byContext = new WeakMap<ServiceContext, DataService>();

/** The context's data service when the data routes made one, else null (the chat reads with it when it is there). */
export const dataServiceOrNull = (ctx: ServiceContext): DataService | null => byContext.get(ctx) ?? null;

/**
 * The context's data service, made on first use with `keyFile` (beside settings.json; tests pass a scratch path). The
 * window's view.json is read beside it unless `viewFile` says where (null: none).
 */
export const ensureDataService = (ctx: ServiceContext, options: { keyFile: string; viewFile?: string | null; now?: () => number; engine?: DataEngine; kinds?: readonly SourceKind[] }): DataService => {
  const existing = byContext.get(ctx);
  if (existing !== undefined) return existing;
  const engine = options.engine ?? createDataEngine({ yieldNow: setImmediateYield });
  const now = options.now ?? Date.now;
  const kinds = options.kinds ?? DATA_SOURCE_KINDS_SHIPPED;
  const chains = new Map<string, Promise<unknown>>();
  const service: DataService = {
    engine,
    staged: ensureStagedUploads(ctx),
    versions: ensureArtifactVersions(ctx),
    undos: new Map(),
    savedUndos: new Map(),
    keyFile: options.keyFile,
    webPreviews: new Map(),
    kinds,
    live: async ({ slug, dir }) => {
      const again = async () => (await readPageLive(dir, slug, options.keyFile)).live;
      return { live: await again(), again, now, kinds };
    },
    dateOrder: () => windowDateOrder(options.viewFile === undefined ? viewFileBeside(options.keyFile) : options.viewFile),
    now,
    locked<T>(slug: string, fn: () => Promise<T>): Promise<T> {
      const previous = chains.get(slug) ?? Promise.resolve();
      const run = previous.then(fn, fn);
      const settled = run.catch(() => undefined);
      chains.set(slug, settled);
      void settled.then(() => {
        if (chains.get(slug) === settled) chains.delete(slug);
      });
      return run;
    },
  };
  // Keys change with a file's size, times and inode anyway; dropping on change frees the memory at once.
  const unsubscribe = ctx.hub.subscribe((event) => {
    if (event.kind === 'root') engine.store.drop();
    else if (event.slug !== null && (event.kind === 'files' || event.kind === 'removed' || event.kind === 'added' || event.kind === 'versions')) engine.store.drop(pageKeyPrefix(event.slug));
  });
  const offRoot = ctx.settings.onRootChange(() => {
    engine.store.drop();
    engine.clear();
    service.undos.clear();
    service.savedUndos.clear();
    service.webPreviews.clear();
  });
  ctx.onDispose(() => {
    unsubscribe();
    offRoot();
  });
  byContext.set(ctx, service);
  return service;
};
