// Artifact routes (documentation/specs/phase-4-library-and-canvas-technical.md §A.4 Create, §E row 1). The
// router has already checked the bearer token before a handler runs.
//
// `POST /artifacts` makes an item of a new type in Design Chamber, without a chat: the body is checked with
// strict keys, the type is refused unless this build ships it, the slug is minted in the one namespace every type
// shares, and every file is written through `resolveInside` and an atomic rename (`artifacts/create.ts`).

import type { CreateArtifactBody, CreateArtifactResponse } from '../../shared/api.ts';
import { ARTIFACT_TYPE_PATTERN, BRIEF_MAX, SESSION_ID_MAX, TITLE_MAX } from '../../shared/limits.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import { createArtifact } from '../artifacts/create.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import { isChatFolder } from '../../shared/path-compare.ts';
import { projectDirectoryOf } from './chat.ts';

const BODY_KEYS: ReadonlySet<string> = new Set(['type', 'title', 'brief', 'projectDirectory', 'sessionId']);

/** The request, strictly: these five keys only, each of its type and size. The type id is only a well-formed id here. */
export const parseCreateArtifactBody = (body: unknown): Omit<CreateArtifactBody, 'type'> & { type: string; sessionId: string | null } => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('bad-request', 'The new-item request must be a JSON object.');
  const record = body as Record<string, unknown>; // Safe: a non-array object, just checked.
  const extra = Object.keys(record).find((key) => !BODY_KEYS.has(key));
  if (extra !== undefined) throw new ApiError('bad-request', `The new-item request has a field Design Chamber doesn't know: "${extra.slice(0, 40)}".`);
  const { type, title, brief, sessionId } = record;
  if (typeof type !== 'string' || !ARTIFACT_TYPE_PATTERN.test(type)) throw new ApiError('bad-request', 'Say which type to make.');
  if (typeof title !== 'string' || title.trim().length === 0 || title.length > TITLE_MAX) throw new ApiError('bad-request', `The title must be 1 to ${TITLE_MAX} characters of text.`);
  if (typeof brief !== 'string' || brief.length > BRIEF_MAX) throw new ApiError('bad-request', `The brief must be text of at most ${BRIEF_MAX} characters.`);
  if (!Object.hasOwn(record, 'projectDirectory')) throw new ApiError('bad-request', 'Say which project this belongs to, or null for none.');
  const given = projectDirectoryOf(record.projectDirectory);
  const projectDirectory = given !== null && isChatFolder(given) ? null : given;
  if (sessionId !== undefined && sessionId !== null && (typeof sessionId !== 'string' || sessionId.length < 1 || sessionId.length > SESSION_ID_MAX)) {
    throw new ApiError('bad-request', 'That is not a chat session id.');
  }
  return { type, title: title.trim(), brief, projectDirectory, sessionId: typeof sessionId === 'string' ? sessionId : null };
};

/**
 * Registers:
 * - 'POST /artifacts'
 */
export function registerArtifactsRoutes(router: Router, ctx: ServiceContext): void {
  router.on('POST /artifacts', async ({ body }): Promise<CreateArtifactResponse> => {
    const input = parseCreateArtifactBody(body);
    const store = ensureArtifactStore(ctx);
    // `createArtifact` refuses an id this build does not make (400) or does not ship (409) before anything is written.
    const slug = await createArtifact(
      { settings: ctx.settings, store, log: ctx.log, hub: ctx.hub, selfWrites: ctx.selfWrites },
      { ...input, from: 'library' },
    );
    return { slug, summary: await store.summary(slug) };
  });
}
