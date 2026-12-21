// WP1 — POST /designs/:slug/comments, PATCH /designs/:slug/comments/:id, DELETE /designs/:slug/comments/:id, POST /designs/:slug/comments/mark-sent (docs/SPEC.md §7, §6.2).
// Phase 4 (whiteboard AD-20): the same routes take a whiteboard's typed comments; pages and canvases are unchanged.

import type {
  CommentResponse,
  CreateCommentBody,
  CreateTypedCommentBody,
  MarkSentBody,
  MarkSentResponse,
  OkResponse,
  PatchCommentBody,
  TypedCommentResponse,
  TypedMarkSentResponse,
} from '../../shared/api.ts';
import { parseCommentAnchor } from '../../shared/design-json.ts';
import {
  COMMENT_BODY_MAX,
  COMMENT_ID_PATTERN,
  COMMENTS_MAX,
  SCREEN_ID_PATTERN,
  VIEWPORT_ID_PATTERN,
} from '../../shared/limits.ts';
import type { CommentStatus, JsonObject } from '../../shared/types.ts';
import { commentAnchorInput, ensureArtifactStore, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';

const isBodyRecord = (body: unknown): body is Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body);

const COMMENT_STATUSES: readonly CommentStatus[] = ['open', 'sent', 'resolved'];

/**
 * Where a comment (or an ask) points: screen id or null, viewport id, and the element anchor.
 * Shape only; whether the screen and viewport belong to the design is the caller's check.
 */
export const parseElement = (value: unknown): Omit<CreateCommentBody, 'body'> => {
  if (!isBodyRecord(value)) throw new ApiError('bad-request', 'The element must be a JSON object.');
  const { screen, viewport } = value;
  if (screen !== null && (typeof screen !== 'string' || !SCREEN_ID_PATTERN.test(screen))) {
    throw new ApiError('bad-request', 'The comment belongs to a screen id (lowercase letters, digits and -), or null on a page.');
  }
  if (typeof viewport !== 'string' || !VIEWPORT_ID_PATTERN.test(viewport)) {
    throw new ApiError('bad-request', 'The comment needs the viewport id it was made on.');
  }
  const anchor = parseCommentAnchor(value.anchor);
  if (anchor === null) throw new ApiError('bad-request', 'The element anchor (selector, text, html, rect, point) is not valid.');
  return { screen, viewport, anchor };
};

const validateCreate = (body: unknown): CreateCommentBody => {
  if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The comment must be a JSON object.');
  const element = parseElement(body);
  const text = body.body;
  if (typeof text !== 'string' || text.trim().length < 1 || text.length > COMMENT_BODY_MAX) {
    throw new ApiError('bad-request', `The comment text must be 1–${COMMENT_BODY_MAX} characters.`);
  }
  return { ...element, body: text };
};

const validatePatch = (body: unknown): PatchCommentBody => {
  if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The comment update must be a JSON object.');
  const patch: PatchCommentBody = {};
  let fields = 0;
  if (body.body !== undefined) {
    if (typeof body.body !== 'string' || body.body.trim().length < 1 || body.body.length > COMMENT_BODY_MAX) {
      throw new ApiError('bad-request', `The comment text must be 1–${COMMENT_BODY_MAX} characters.`);
    }
    patch.body = body.body;
    fields += 1;
  }
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !COMMENT_STATUSES.includes(body.status as CommentStatus)) {
      throw new ApiError('bad-request', 'The status is "open", "sent" or "resolved".');
    }
    patch.status = body.status as CommentStatus;
    fields += 1;
  }
  if (fields === 0) throw new ApiError('bad-request', 'Say what to change: "body" and/or "status".');
  return patch;
};

const validateMarkSent = (body: unknown): MarkSentBody => {
  if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The mark-sent request must be a JSON object.');
  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > COMMENTS_MAX) {
    throw new ApiError('bad-request', 'List the comment ids to mark as sent (at least one).');
  }
  for (const id of body.ids) {
    if (typeof id !== 'string' || !COMMENT_ID_PATTERN.test(id)) throw new ApiError('bad-request', 'That is not a comment id.');
  }
  const { version } = body;
  if (version !== null && (!Number.isInteger(version) || (version as number) < 1)) {
    throw new ApiError('bad-request', 'The version is a version number or null.');
  }
  // Safe: every id and the version were type-checked just above.
  return { ids: [...new Set(body.ids as string[])], version: version as number | null };
};

const TYPED_COMMENT_KEYS: ReadonlySet<string> = new Set(['anchor', 'body']);

/**
 * A new comment on an item of a new type: `{ anchor, body }` and nothing else (a design's screen and viewport
 * included), the anchor judged by the type's request reader (`parseAnchorInput`).
 */
const validateTypedCreate = (body: unknown, parseAnchor: (raw: unknown) => JsonObject | null): CreateTypedCommentBody => {
  if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The comment must be a JSON object.');
  if (!Object.keys(body).every((key) => TYPED_COMMENT_KEYS.has(key))) throw new ApiError('bad-request', 'A comment here is its "anchor" and "body", nothing else.');
  const text = body.body;
  if (typeof text !== 'string' || text.trim().length < 1 || text.length > COMMENT_BODY_MAX) {
    throw new ApiError('bad-request', `The comment text must be 1–${COMMENT_BODY_MAX} characters.`);
  }
  const anchor = parseAnchor(body.anchor);
  if (anchor === null) throw new ApiError('bad-request', 'The comment anchor (kind, page, id, rect, point, text) is not valid.');
  return { anchor, body: text };
};

/**
 * The item of a new type at `slug` (Phase 4 §A.4 Routes: the generic routes classify the folder first), or null for
 * a page or canvas, so the design store answers as it always has. Null too when no folder is there or the name is
 * not a slug: the design store's own sentence answers. An item this build can't use (a later type, an unreadable
 * artifact.json) is refused here with its 409, before the body is read and before anything is written.
 */
const itemOrNull = async (ctx: ServiceContext, slug: string): Promise<KnownItem | null> => {
  try {
    const item = await ensureArtifactStore(ctx).assertKnownType(slug);
    return item.as === 'artifact' ? item : null;
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'not-found' || error.code === 'bad-slug')) return null;
    throw error;
  }
};

/**
 * Registers:
 * - 'POST /designs/:slug/comments'
 * - 'PATCH /designs/:slug/comments/:id'
 * - 'DELETE /designs/:slug/comments/:id'
 * - 'POST /designs/:slug/comments/mark-sent'
 * Comments are service-owned (§6.3): the store writes state.json first, then the mirror. An item of a new type
 * (a whiteboard, AD-20) keeps its typed comments in `.chamber/artifact-state.json` through the artifact store.
 */
export function registerCommentsRoutes(router: Router, ctx: ServiceContext): void {
  router.on('POST /designs/:slug/comments', async ({ params, body }): Promise<CommentResponse | TypedCommentResponse> => {
    const item = await itemOrNull(ctx, params.slug);
    if (item !== null) return { comment: await ensureArtifactStore(ctx).addComment(params.slug, validateTypedCreate(body, commentAnchorInput(item))) };
    return { comment: await ctx.store.addComment(params.slug, validateCreate(body)) };
  });

  router.on('PATCH /designs/:slug/comments/:id', async ({ params, body }): Promise<CommentResponse | TypedCommentResponse> => {
    const item = await itemOrNull(ctx, params.slug);
    if (!COMMENT_ID_PATTERN.test(params.id)) throw new ApiError('bad-request', 'That is not a comment id.');
    if (item !== null) {
      commentAnchorInput(item);
      return { comment: await ensureArtifactStore(ctx).updateComment(params.slug, params.id, validatePatch(body)) };
    }
    return { comment: await ctx.store.updateComment(params.slug, params.id, validatePatch(body)) };
  });

  router.on('DELETE /designs/:slug/comments/:id', async ({ params }): Promise<OkResponse> => {
    const item = await itemOrNull(ctx, params.slug);
    if (!COMMENT_ID_PATTERN.test(params.id)) throw new ApiError('bad-request', 'That is not a comment id.');
    if (item !== null) await ensureArtifactStore(ctx).deleteComment(params.slug, params.id);
    else await ctx.store.deleteComment(params.slug, params.id);
    return { ok: true };
  });

  router.on('POST /designs/:slug/comments/mark-sent', async ({ params, body }): Promise<MarkSentResponse | TypedMarkSentResponse> => {
    const item = await itemOrNull(ctx, params.slug);
    const validated = validateMarkSent(body);
    if (item !== null) return { comments: await ensureArtifactStore(ctx).markSent(params.slug, validated.ids, validated.version) };
    return { comments: await ctx.store.markSent(params.slug, validated.ids, validated.version) };
  });
}
