// What a whiteboard's comments are read, written and sent through (WB AD-20). The board's comments are `TypedComment`s
// in its `.chamber/artifact-state.json`, owned by the service; this file only names the calls the editor needs.
//
// Not wired to the service yet: the comment routes take a design's element anchor and the detail route answers 409 for
// a board, so no client is registered in the app and the Comment tool says comments come later. The visual harness
// registers an in-memory one (`test/ui/visual/fake-board-comments.ts`) so the editor's side can be built and seen. Once
// the service takes a board anchor on the generic comment routes, the app registers a client made of those routes.

import type { TypedComment } from '../../../shared/artifact-types.ts';
import type { BoardAnchor } from '../../../shared/board/schema.ts';
import type { ItemLink, SendCommentsResult } from '../../../guest/flows.ts';

export type BoardCommentPatch = { body?: string; status?: 'open' | 'resolved' };

export type BoardCommentsClient = {
  /** Every comment of the board, in the order the file holds them. */
  list: (slug: string) => Promise<TypedComment[]>;
  add: (slug: string, input: { anchor: BoardAnchor; body: string }) => Promise<TypedComment>;
  update: (slug: string, id: string, patch: BoardCommentPatch) => Promise<TypedComment>;
  remove: (slug: string, id: string) => Promise<void>;
  /** Send the open comments (these ids, or all when null) to the board's chat as one revision, and mark them sent. */
  send: (slug: string, ids: string[] | null, link: ItemLink) => Promise<SendCommentsResult>;
};

let registered: BoardCommentsClient | null = null;

/** Set the client the editor uses (null: comments are not available in this build). */
export const registerBoardComments = (client: BoardCommentsClient | null): void => {
  registered = client;
};

export const boardCommentsClient = (): BoardCommentsClient | null => registered;
