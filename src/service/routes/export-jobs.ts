// Export job routes (documentation/specs/phase-3-technical.md §4 rows 1 to 5, AD-1). The router has
// already checked the bearer token and refused encoded separators and NUL in `:slug` and `:jobId`
// before a handler runs.
//
// T0 stub: every route answers "Not built yet." until WP-A2 replaces the handlers with the job engine
// (`src/service/export/jobs.ts`: the slug through the store, job ids by `EXPORT_JOB_ID_PATTERN`, every
// write staged under the export folder or `.chamber/`). Nothing here reads or writes a file.

import type { ExportJobResponse, ExportJobsResponse, ExportPlanResponse, OkResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

const notBuilt = (): never => {
  throw new ApiError('internal', 'Not built yet.');
};

/**
 * Registers:
 * - 'POST /designs/:slug/export-plan'
 * - 'POST /export-jobs'
 * - 'GET /export-jobs'
 * - 'GET /export-jobs/:jobId'
 * - 'DELETE /export-jobs/:jobId'
 */
export function registerExportJobRoutes(router: Router, _ctx: ServiceContext): void {
  router.on('POST /designs/:slug/export-plan', async (): Promise<ExportPlanResponse> => notBuilt());
  router.on('POST /export-jobs', async (): Promise<ExportJobResponse> => notBuilt());
  router.on('GET /export-jobs', async (): Promise<ExportJobsResponse> => notBuilt());
  router.on('GET /export-jobs/:jobId', async (): Promise<ExportJobResponse> => notBuilt());
  router.on('DELETE /export-jobs/:jobId', async (): Promise<OkResponse> => notBuilt());
}
