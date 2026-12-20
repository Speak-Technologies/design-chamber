// Data page routes (documentation/specs/phase-4-data-technical.md §4, rows 1 to 23). The router has already checked
// the bearer token and refused encoded separators and NUL in every path parameter.
//
// T0-D stubs: each handler checks its id parameters against their patterns (`:dataset` and `:part` by
// `DATA_ID_PATTERN`, `:runId` by `DATA_RUN_ID_PATTERN`), runs the data guard (`assertDataPage`: the slug pattern and
// containment, the folder's classification, `assertKnownType`, then the type) and answers "Not built yet." until its
// work package replaces it. Nothing past the classification is read and nothing is written.

import type {
  DataApprovalsResponse,
  DataPageResponse,
  DataPictureResponse,
  DataPreviewResponse,
  DataResultsResponse,
  DataRowsResponse,
  DataTraceResponse,
  DuplicateDataResponse,
  OkResponse,
  RefreshResponse,
  RemoveDataSourceResponse,
  SavedRowsResponse,
} from '../../shared/api.ts';
import { DATA_ID_PATTERN, DATA_RUN_ID_PATTERN } from '../../shared/limits.ts';
import { ensureArtifactStore, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import { notBuilt } from './whiteboards.ts';

/** A data route asked for a page, a canvas or another type's item. */
export const NOT_A_DATA_PAGE_MESSAGE = "That item isn't a data page.";

/**
 * Every `/data/:slug/...` route starts here (DATA §4): `assertKnownType` checks the slug pattern and keeps it inside
 * the designs root; a folder that is no item is 404, an unknown or unreadable item (a data page included, while the
 * type is not shipped in this build) 409 with its sentence, and a known item of another type, or a design, 409.
 */
export const assertDataPage = async (ctx: ServiceContext, slug: string): Promise<KnownItem> => {
  const item = await ensureArtifactStore(ctx).assertKnownType(slug);
  if (item.as !== 'artifact' || item.type !== 'data') throw new ApiError('conflict', NOT_A_DATA_PAGE_MESSAGE);
  return item;
};

/** A dataset or part id from the path, before anything is read. */
const assertDataId = (value: string): string => {
  if (!DATA_ID_PATTERN.test(value)) throw new ApiError('bad-request', "That isn't a dataset or part name.");
  return value;
};

/** A refresh run id from the path, before anything is read. */
const assertRunId = (value: string): string => {
  if (!DATA_RUN_ID_PATTERN.test(value)) throw new ApiError('bad-request', "That isn't a refresh run.");
  return value;
};

/**
 * Registers:
 * - 'GET /data/:slug'
 * - 'POST /data/:slug/query'
 * - 'POST /data/:slug/trace'
 * - 'POST /data/:slug/rows'
 * - 'GET /data/:slug/parts/:part/picture'
 * - 'POST /data/:slug/sources/preview'
 * - 'POST /data/:slug/sources'
 * - 'POST /data/:slug/sources/:dataset/replace'
 * - 'POST /data/:slug/sources/:dataset/remove'
 * - 'POST /data/:slug/sources/undo'
 * - 'GET /data/:slug/approvals'
 * - 'POST /data/:slug/approvals'
 * - 'DELETE /data/:slug/approvals/:dataset'
 * - 'POST /data/:slug/held/:dataset'
 * - 'POST /data/:slug/refresh'
 * - 'GET /data/:slug/refresh'
 * - 'DELETE /data/:slug/refresh/:runId'
 * - 'POST /data/:slug/refresh/:runId/wait'
 * - 'PATCH /data/:slug/settings'
 * - 'POST /data/:slug/edits'
 * - 'PATCH /data/:slug/saved/:dataset'
 * - 'POST /data/:slug/saved/:dataset/undo'
 * - 'POST /data/:slug/duplicate'
 */
export function registerDataRoutes(router: Router, ctx: ServiceContext): void {
  router.on('GET /data/:slug', async ({ params }): Promise<DataPageResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/query', async ({ params }): Promise<DataResultsResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/trace', async ({ params }): Promise<DataTraceResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/rows', async ({ params }): Promise<DataRowsResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /data/:slug/parts/:part/picture', async ({ params }): Promise<DataPictureResponse> => {
    assertDataId(params.part);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/sources/preview', async ({ params }): Promise<DataPreviewResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/sources', async ({ params }): Promise<DataPageResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/sources/:dataset/replace', async ({ params }): Promise<DataPageResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/sources/:dataset/remove', async ({ params }): Promise<RemoveDataSourceResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/sources/undo', async ({ params }): Promise<DataPageResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /data/:slug/approvals', async ({ params }): Promise<DataApprovalsResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/approvals', async ({ params }): Promise<DataApprovalsResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('DELETE /data/:slug/approvals/:dataset', async ({ params }): Promise<DataApprovalsResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/held/:dataset', async ({ params }): Promise<DataPageResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/refresh', async ({ params }): Promise<RefreshResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /data/:slug/refresh', async ({ params }): Promise<RefreshResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('DELETE /data/:slug/refresh/:runId', async ({ params }): Promise<OkResponse> => {
    assertRunId(params.runId);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/refresh/:runId/wait', async ({ params }): Promise<RefreshResponse> => {
    assertRunId(params.runId);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('PATCH /data/:slug/settings', async ({ params }): Promise<DataPageResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/edits', async ({ params }): Promise<DataPageResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('PATCH /data/:slug/saved/:dataset', async ({ params }): Promise<SavedRowsResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/saved/:dataset/undo', async ({ params }): Promise<SavedRowsResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/duplicate', async ({ params }): Promise<DuplicateDataResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });
}
