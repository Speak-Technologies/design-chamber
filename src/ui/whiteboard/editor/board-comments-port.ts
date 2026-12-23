// What a whiteboard's comments are read, written and sent through (WB AD-20). The board's comments are `TypedComment`s
// in its `.chamber/artifact-state.json`, owned by the service; this file only names the calls the editor needs.
//
// In the app the editor uses the service's client (`src/guest/whiteboard/board-comments-client.ts`: the generic comment
// routes, which take a board anchor for a board, and the board read, which answers the board's comments). A client
// registered here replaces it: the visual harness registers an in-memory one (`test/ui/visual/fake-board-comments.ts`).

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
  send: (slug: string, ids: string[] | null, link: ItemLink | undefined) => Promise<SendCommentsResult>;
};

let registered: BoardCommentsClient | null = null;

/** Set the client the editor uses instead of the service's (null: the service's). */
export const registerBoardComments = (client: BoardCommentsClient | null): void => {
  registered = client;
};

export const boardCommentsClient = (): BoardCommentsClient | null => registered;
