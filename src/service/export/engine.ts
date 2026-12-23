// One export job engine per service context (documentation/specs/phase-3-technical.md AD-1), wired
// to the context's store, versions, thumbnails, browser setting and reveal registry, with the
// picture kinds (PNG, whole wall, PDF, PPTX) registered. Later kinds (the handoff bundle, URL
// capture) call `ensureExportJobs(ctx).register(kind, handler)` when their routes register.

import path from 'node:path';

import { ensureArtifactStore } from '../artifacts/store.ts';
import { resolveBrowser } from '../chrome.ts';
import type { ServiceContext } from '../context.ts';
import { defaultDownloads } from '../export.ts';
import { issueForReveal } from '../routes/export.ts';
import { ensureThumbnailService } from '../thumbnails.ts';
import { ensureVersionsService } from '../versions.ts';
import { createDataExportKinds } from '../data/export-kinds.ts';
import { createHandoffKind, type HandoffKindDeps } from '../handoff/build.ts';
import { createBoardExportKinds } from '../whiteboard/export/kinds.ts';
import { openDelivery, sweepStaging } from './deliver.ts';
import { createExportJobs, notBuiltKinds, type ExportJobs } from './jobs.ts';
import { createPictureKinds, type PictureKindsDeps } from './runners.ts';

/** The embedded export probe; absent in a test run straight from source (pictures still work, without links or markers). */
export const defaultExportProbe = (): string | null => (typeof __DC_EXPORT_PROBE__ === 'string' ? __DC_EXPORT_PROBE__ : null);

/** Test seams for the picture kinds (a fake browser, a short timeout); production passes none. */
export type ExportEngineOverrides = Partial<Pick<PictureKindsDeps, 'launch' | 'render' | 'artboardTimeoutMs' | 'browserPath' | 'exportProbe' | 'pdfPagesMax'>> & Pick<HandoffKindDeps, 'projectTokens' | 'repoSystem'> & {
  downloadsDir?: () => string;
  /** Where the whiteboard's fonts are; default beside the bundle. */
  boardFontsDir?: string;
  budgetMs?: number;
};

const instances = new WeakMap<ServiceContext, ExportJobs>();

export const ensureExportJobs = (ctx: ServiceContext, overrides: ExportEngineOverrides = {}): ExportJobs => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const reserved = new Set<string>();
  const deliveryDeps = {
    settings: ctx.settings,
    reserved,
    issue: (absolutePath: string) => issueForReveal(ctx, absolutePath),
    ...(overrides.downloadsDir !== undefined ? { downloadsDir: overrides.downloadsDir } : {}),
  };
  const pictureDeps: PictureKindsDeps = {
    store: ctx.store,
    versions: ensureVersionsService(ctx),
    log: ctx.log,
    browserPath: overrides.browserPath ?? (() => resolveBrowser(ctx.settings.read()).path),
    exportProbe: overrides.exportProbe ?? defaultExportProbe,
    openDelivery: () => openDelivery(deliveryDeps),
    itemTitle: (slug) =>
      ensureArtifactStore(ctx)
        .summary(slug)
        .then(
          (item) => item.title,
          () => null,
        ),
    ...(overrides.launch !== undefined ? { launch: overrides.launch } : {}),
    ...(overrides.render !== undefined ? { render: overrides.render } : {}),
    ...(overrides.artboardTimeoutMs !== undefined ? { artboardTimeoutMs: overrides.artboardTimeoutMs } : {}),
    ...(overrides.pdfPagesMax !== undefined ? { pdfPagesMax: overrides.pdfPagesMax } : {}),
  };
  // The handoff bundle (WP-I) renders with the same deps, and reads the project through the context's scan jobs.
  // `board-import` stays "Not built yet." (C23; owner: no ZIP import); the other board kinds are WP-W6's, the data kinds WP-D8's.
  const kinds = { ...notBuiltKinds(), ...createBoardExportKinds({ ...pictureDeps, ctx, ...(overrides.boardFontsDir !== undefined ? { fontsDir: overrides.boardFontsDir } : {}) }), ...createDataExportKinds({ ...pictureDeps, ctx }), ...createPictureKinds(pictureDeps), handoff: createHandoffKind({ ...pictureDeps, ctx, ...(overrides.projectTokens !== undefined ? { projectTokens: overrides.projectTokens } : {}), ...(overrides.repoSystem !== undefined ? { repoSystem: overrides.repoSystem } : {}) }) };
  const jobs = createExportJobs({
    hub: ctx.hub,
    log: ctx.log,
    onDispose: ctx.onDispose,
    pauseThumbnails: () => ensureThumbnailService(ctx).pause(),
    handlers: kinds,
    ...(overrides.budgetMs !== undefined ? { budgetMs: overrides.budgetMs } : {}),
  });
  instances.set(ctx, jobs);
  // A service killed mid-export left staging folders behind: remove the ones over an hour old.
  void (async () => {
    // Read only: a folder that does not exist yet is not created just to look in it.
    const preferred = overrides.downloadsDir?.() ?? ctx.settings.read().downloadsDir ?? defaultDownloads();
    for (const dir of [preferred, path.join(ctx.settings.root(), '.exports')]) await sweepStaging(dir).catch(() => 0);
  })();
  return jobs;
};
