// WP2 — GET /designs/:slug/render, GET /designs/:slug/render/chunk, GET /designs/:slug/source (docs/SPEC.md §7, §9.5).
// `source?file=` (Phase 4 WP-C5b): one of the design's own stylesheets (`isDesignStylesheetRel`), contained.

import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';

import { isDesignStylesheetRel } from '../../shared/css-edit.ts';

import { SHA256_PATTERN, SCREEN_ID_PATTERN, SOURCE_TEXT_MAX } from '../../shared/limits.ts';
import type { RenderChunkResponse, SourceResponse } from '../../shared/api.ts';
import { ApiError, type Router } from '../http.ts';
import type { ServiceContext } from '../context.ts';
import { isPlainTarget, resolveInside } from '../paths.ts';
import { ensureRenderService } from '../render-cache.ts';
import { resolveEntryFile } from '../render-cache.ts';

/**
 * Registers:
 * - 'GET /designs/:slug/render'
 * - 'GET /designs/:slug/render/chunk'
 * - 'GET /designs/:slug/source'
 * Each handler validates its params and query at the boundary; every filesystem path comes
 * from the store (already contained) — the bundler contains each reference it resolves.
 */
export function registerRenderRoutes(router: Router, ctx: ServiceContext): void {
  // The service is created lazily (first request): until integration, main.ts passes
  // placeholder modules whose hub/store methods throw — registration itself must not.

  router.on('GET /designs/:slug/render', async ({ params, query }) => {
    const screen = query.get('screen') ?? undefined;
    const version = query.get('version') ?? undefined;
    if (screen !== undefined && !SCREEN_ID_PATTERN.test(screen)) throw new ApiError('bad-request', 'That is not a screen id.');
    return ensureRenderService(ctx).render(params.slug, { ...(screen !== undefined ? { screen } : {}), ...(version !== undefined ? { version } : {}) });
  });

  router.on('GET /designs/:slug/render/chunk', async ({ params, query }): Promise<RenderChunkResponse> => {
    // The slug is validated (existence + containment) even though the key addresses the cache:
    // a chunk of one design must not be readable through a fabricated slug's route.
    await ctx.store.dir(params.slug);
    const key = query.get('key') ?? '';
    if (!SHA256_PATTERN.test(key)) throw new ApiError('bad-request', 'That is not a render key.');
    const rawN = query.get('n') ?? '';
    if (!/^[0-9]{1,9}$/.test(rawN)) throw new ApiError('bad-request', 'That is not a chunk number.');
    return ensureRenderService(ctx).chunk(key, Number(rawN));
  });

  router.on('GET /designs/:slug/source', async ({ params, query }): Promise<SourceResponse> => {
    const screen = query.get('screen') ?? undefined;
    if (screen !== undefined && !SCREEN_ID_PATTERN.test(screen)) throw new ApiError('bad-request', 'That is not a screen id.');
    // Phase 4 WP-C5b (AD-H3, T7): one of the design's own stylesheets, for the Code panel and shared rule edits.
    const file = query.get('file') ?? undefined;
    if (file !== undefined && (screen !== undefined || !isDesignStylesheetRel(file))) throw new ApiError('bad-request', "That isn't one of this design's own stylesheets.");
    const record = await ctx.store.get(params.slug);
    const entryRel = file ?? resolveEntryFile(record.design, record.files, screen).entryRel;
    // Contained like render (bundle.ts): a junction inside the design never leads out of it.
    const abs = await resolveInside(record.path, entryRel.split('/')).catch(() => null);
    // A stylesheet past the edit cap is refused by its size before it is read.
    if (file !== undefined && abs !== null && ((await lstat(abs).catch(() => null))?.size ?? 0) > SOURCE_TEXT_MAX * 4) {
      throw new ApiError('too-large', 'This document is too large to copy out of Design Chamber.');
    }
    const bytes = abs === null ? null : await readFile(abs).catch(() => null);
    if (bytes === null) {
      if (file !== undefined) throw new ApiError('not-found', `${file} isn't in this design any more.`);
      throw new ApiError('no-html', `The document for this view (${entryRel}) has not been written yet.`);
    }
    const text = bytes.toString('utf8');
    if (text.length > SOURCE_TEXT_MAX) {
      throw new ApiError('too-large', 'This document is too large to copy out of Design Chamber.');
    }
    return {
      text,
      bytes: bytes.length,
      // Phase 2 §2.2: the stamp a text edit carries, the UTF-8 round-trip, and whether the
      // file (or a folder on its way) is a link — judged on the lexical path, not the realpath.
      sha256: createHash('sha256').update(bytes).digest('hex'),
      utf8: Buffer.from(text, 'utf8').equals(bytes),
      link: !(await isPlainTarget(record.path, entryRel.split('/'))),
    };
  });
}
