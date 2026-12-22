// A whiteboard's comments over the service (whiteboard technical AD-20): the editor's comments client
// (`src/ui/whiteboard/editor/board-comments-port.ts`) made of the generic comment routes, which take a board anchor for
// a board, and the board read, which answers the board's comments. Send is the comments' one revision request
// (`flows.sendComments`) with the board's chat link, since a board has no `GET /designs/:slug` to read it from.
//
// Every answer is checked here, at the boundary, with the same reader the service keeps the file with
// (`parseTypedComment`); one of the wrong shape becomes a `ServiceError('bad-response')` with a sentence. The anchors
// are checked again where they are drawn (`chrome/pins-model.ts`).

import { parseTypedComment, type TypedComment } from '../../shared/artifact-types.ts';
import type { BoardAnchor } from '../../shared/board/schema.ts';
import { COMMENTS_MAX } from '../../shared/limits.ts';
import type { JsonObject } from '../../shared/types.ts';
import type { Flows, ItemLink, SendCommentsResult } from '../flows.ts';
import { ServiceError, type ServiceClient } from '../service-client.ts';

export const BOARD_COMMENTS_BAD_ANSWER = "Design Chamber got an answer about this board's comments it couldn't read. Try again.";

/** The calls the board editor makes (the shape of `BoardCommentsClient` in the editor's port). */
export type BoardCommentsService = {
  list: (slug: string) => Promise<TypedComment[]>;
  add: (slug: string, input: { anchor: BoardAnchor; body: string }) => Promise<TypedComment>;
  update: (slug: string, id: string, patch: { body?: string; status?: 'open' | 'resolved' }) => Promise<TypedComment>;
  remove: (slug: string, id: string) => Promise<void>;
  send: (slug: string, ids: string[] | null, link: ItemLink | undefined) => Promise<SendCommentsResult>;
};

const bad = (): ServiceError => new ServiceError('bad-response', BOARD_COMMENTS_BAD_ANSWER);

const commentOf = (value: unknown): TypedComment => {
  const comment = parseTypedComment(value);
  if (comment === null) throw bad();
  return comment;
};

export const createBoardCommentsClient = (client: ServiceClient, flows: Pick<Flows, 'sendComments'>): BoardCommentsService => ({
  list: async (slug) => {
    const answer: unknown = await client.call('GET /whiteboards/:slug/board', { params: { slug } });
    const comments: unknown = typeof answer === 'object' && answer !== null ? (answer as { comments?: unknown }).comments : undefined;
    if (!Array.isArray(comments) || comments.length > COMMENTS_MAX) throw bad();
    return comments.map(commentOf);
  },
  add: async (slug, input) => {
    // Safe: a BoardAnchor is plain JSON by construction; the service judges it again.
    const anchor = input.anchor as unknown as JsonObject;
    return commentOf((await client.call('POST /designs/:slug/comments', { params: { slug }, body: { anchor, body: input.body } })).comment);
  },
  update: async (slug, id, patch) => commentOf((await client.call('PATCH /designs/:slug/comments/:id', { params: { slug, id }, body: patch })).comment),
  remove: async (slug, id) => {
    await client.call('DELETE /designs/:slug/comments/:id', { params: { slug, id } });
  },
  send: (slug, ids, link) => flows.sendComments(slug, ids ?? undefined, undefined, link),
});
