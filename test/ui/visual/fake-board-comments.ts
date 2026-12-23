// Visual harness only: a whiteboard's comments kept in memory, registered as the board editor's comments client
// (`src/ui/whiteboard/editor/board-comments-port.ts`). The real service does not take a board anchor on the comment
// routes yet, so the app registers no client; this one lets the scenario build, see and walk the editor's side.
//
// It answers as the service will: comments in creation order, ids `c_<n>`, a body of 1 to COMMENT_BODY_MAX characters,
// a `comments` change event after every write, and Send marks the open ones sent and starts a chat when none is linked.

import type { TypedComment } from '../../../src/shared/artifact-types.ts';
import type { BoardAnchor } from '../../../src/shared/board/schema.ts';
import { COMMENT_BODY_MAX } from '../../../src/shared/limits.ts';
import type { ChangeEvent, JsonObject } from '../../../src/shared/types.ts';
import type { SendCommentsResult } from '../../../src/guest/flows.ts';
import type { BoardCommentsClient } from '../../../src/ui/whiteboard/editor/board-comments-port.ts';
import { ServiceError } from './service-error.ts';

export type FakeBoardCommentsDeps = {
  emitEvent: (event: Omit<ChangeEvent, 'seq'>) => void;
  /** The board's linked chat, and a way to link one (a send with none starts a new chat). */
  sessionOf: (slug: string) => string | null;
  linkSession: (slug: string, sessionId: string) => void;
  /** The open count changed: the library card follows. */
  onCount: (slug: string, open: number) => void;
};

export type FailPoint = 'list' | 'add' | 'update' | 'send';

export type FakeBoardCommentsHooks = {
  /** Every comment of a board, as held now. */
  all: (slug: string) => TypedComment[];
  /** A comment made elsewhere (another view, or seeded): a `comments` event follows. */
  put: (slug: string, anchor: BoardAnchor, body: string, status?: TypedComment['status']) => TypedComment;
  /** A comment resolved or reopened elsewhere: a `comments` event follows. */
  setStatus: (slug: string, id: string, status: TypedComment['status']) => void;
  /** The next call at this point fails once with this message (a scenario's error state). */
  failNext: (point: FailPoint, message: string) => void;
  /** The revisions sent: which comments, in which order. */
  sends: () => { slug: string; ids: string[] }[];
};

const NOW = '2026-12-19T09:00:00.000Z';

export const createFakeBoardComments = (deps: FakeBoardCommentsDeps): { client: BoardCommentsClient; hooks: FakeBoardCommentsHooks } => {
  const books = new Map<string, TypedComment[]>();
  const failures = new Map<FailPoint, string>();
  const sent: { slug: string; ids: string[] }[] = [];
  let serial = 0;
  let sessionSerial = 0;

  const book = (slug: string): TypedComment[] => {
    let list = books.get(slug);
    if (!list) {
      list = [];
      books.set(slug, list);
    }
    return list;
  };

  const trip = (point: FailPoint): void => {
    const message = failures.get(point);
    if (message === undefined) return;
    failures.delete(point);
    throw new ServiceError('internal', message);
  };

  const wrote = (slug: string): void => {
    deps.onCount(slug, book(slug).filter((comment) => comment.status === 'open').length);
    deps.emitEvent({ slug, kind: 'comments' });
  };

  const checkBody = (body: string): void => {
    if (body.trim() === '' || body.length > COMMENT_BODY_MAX) throw new ServiceError('invalid', `A comment needs 1 to ${COMMENT_BODY_MAX} characters.`);
  };

  const put = (slug: string, anchor: BoardAnchor, body: string, status: TypedComment['status'] = 'open'): TypedComment => {
    serial += 1;
    const comment: TypedComment = { id: `c_${serial}`, anchor: anchor as unknown as JsonObject, body, status, created: new Date(Date.parse(NOW) + serial * 60_000).toISOString(), sentAt: status === 'sent' ? NOW : null, sentVersion: null };
    book(slug).push(comment);
    wrote(slug);
    return comment;
  };

  const find = (slug: string, id: string): TypedComment => {
    const found = book(slug).find((comment) => comment.id === id);
    if (found === undefined) throw new ServiceError('not-found', 'That comment is gone.');
    return found;
  };

  const client: BoardCommentsClient = {
    list: async (slug) => {
      trip('list');
      return book(slug).map((comment) => ({ ...comment }));
    },
    add: async (slug, input) => {
      trip('add');
      checkBody(input.body);
      return { ...put(slug, input.anchor, input.body) };
    },
    update: async (slug, id, patch) => {
      trip('update');
      const comment = find(slug, id);
      if (patch.body !== undefined) {
        checkBody(patch.body);
        comment.body = patch.body;
      }
      if (patch.status !== undefined) comment.status = patch.status;
      wrote(slug);
      return { ...comment };
    },
    remove: async (slug, id) => {
      const list = book(slug);
      const index = list.findIndex((comment) => comment.id === id);
      if (index === -1) throw new ServiceError('not-found', 'That comment is gone.');
      list.splice(index, 1);
      wrote(slug);
    },
    send: async (slug, ids, link): Promise<SendCommentsResult> => {
      trip('send');
      const chosen = book(slug).filter((comment) => comment.status === 'open' && (ids === null || ids.includes(comment.id)));
      if (chosen.length === 0) return { outcome: 'nothing', sessionId: link?.sessionId ?? null, commentIds: [], omitted: [] };
      let sessionId = link?.sessionId ?? deps.sessionOf(slug);
      const fresh = sessionId === null;
      if (sessionId === null) {
        sessionSerial += 1;
        sessionId = `ses_board_${sessionSerial}`;
        deps.linkSession(slug, sessionId);
      }
      for (const comment of chosen) {
        comment.status = 'sent';
        comment.sentAt = new Date().toISOString();
      }
      sent.push({ slug, ids: chosen.map((comment) => comment.id) });
      wrote(slug);
      return { outcome: fresh ? 'new-session' : 'sent', sessionId, commentIds: chosen.map((comment) => comment.id), omitted: [] };
    },
  };

  const hooks: FakeBoardCommentsHooks = {
    all: (slug) => book(slug).map((comment) => ({ ...comment })),
    put,
    setStatus: (slug, id, status) => {
      find(slug, id).status = status;
      wrote(slug);
    },
    failNext: (point, message) => void failures.set(point, message),
    sends: () => sent.map((entry) => ({ slug: entry.slug, ids: [...entry.ids] })),
  };

  return { client, hooks };
};
