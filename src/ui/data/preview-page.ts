// The preview page's note (model/preview-page-model.ts) on the real host storage, service and timers.

import { client, host, isServiceError } from '../guest.ts';
import { holdPreviewPage, PREVIEW_PAGE_SURFACES, previewPageKey, sweepPreviewPage } from '../model/preview-page-model.ts';

export const holdPreview = (surface: (typeof PREVIEW_PAGE_SURFACES)[number], slug: string): (() => void) =>
  holdPreviewPage(
    {
      storage: host.storage,
      now: Date.now,
      every: (run, ms) => {
        const timer = setInterval(run, ms);
        return () => clearInterval(timer);
      },
    },
    previewPageKey(surface),
    slug,
  );

/** Removes the page only while it still has no source; one already gone is done with. */
const removeIfEmpty = async (slug: string): Promise<void> => {
  try {
    const page = await client.call('GET /data/:slug', { params: { slug } });
    if (page.datasets.length === 0) await client.call('DELETE /designs/:slug', { params: { slug } });
  } catch (error) {
    if (!(isServiceError(error) && error.code === 'not-found')) throw error;
  }
};

export const sweepPreviewPages = (): void => {
  const deps = { storage: host.storage, now: Date.now, wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)), removeIfEmpty };
  for (const surface of PREVIEW_PAGE_SURFACES) void sweepPreviewPage(deps, previewPageKey(surface));
};
