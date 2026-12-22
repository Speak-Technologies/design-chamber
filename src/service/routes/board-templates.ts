// Board template routes (documentation/specs/phase-4-whiteboard-technical.md §5 rows 15 to 17, AD-22). Root routes
// with no item (contract §A.11 item 8). The router has already checked the bearer token and refused encoded
// separators and NUL in `:templateId`; the id's pattern, the containment and the file's own checks are in
// `src/service/whiteboard/templates.ts`.

import type { BoardTemplatesResponse, BoardTemplateView, OkResponse } from '../../shared/api.ts';
import type { ServiceContext } from '../context.ts';
import type { Router } from '../http.ts';
import { ensureBoardTemplates } from '../whiteboard/templates.ts';

/**
 * Registers:
 * - 'GET /board-templates' (every template; `?id=` one of them with its items)
 * - 'POST /board-templates'
 * - 'DELETE /board-templates/:templateId'
 */
export function registerBoardTemplatesRoutes(router: Router, ctx: ServiceContext): void {
  router.on('GET /board-templates', async ({ query }): Promise<BoardTemplatesResponse> => ensureBoardTemplates(ctx).list(query.get('id')));
  router.on('POST /board-templates', async ({ body }): Promise<BoardTemplateView> => ensureBoardTemplates(ctx).create(body));
  router.on('DELETE /board-templates/:templateId', async ({ params }): Promise<OkResponse> => {
    await ensureBoardTemplates(ctx).remove(params.templateId);
    return { ok: true };
  });
}
