// Visual harness only: a data page's comments (T13), kept in memory and answered as the service answers them
// (src/service/routes/comments.ts and the artifact store): the same checks, statuses and sentences.
// test/service/data/comments.test.ts runs one script against this and the real routes and compares every answer.

import type { RouteKey } from '../../../src/shared/api.ts';
import type { TypedComment } from '../../../src/shared/artifact-types.ts';
import { parseDataAnchorInput } from '../../../src/shared/data/anchor.ts';
import { COMMENT_BODY_MAX, COMMENT_ID_PATTERN, COMMENTS_MAX } from '../../../src/shared/limits.ts';
import { ServiceError } from './service-error.ts';

type Req = { params: Record<string, string>; query: Record<string, string>; body: unknown };
type Handler = (req: Req) => unknown;

export type FakeDataComments = {
  /** A page's comments, as held now. */
  of: (slug: string) => TypedComment[];
  routes: Partial<Record<RouteKey, Handler>>;
};

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (message: string): never => {
  throw new ServiceError('bad-request', message);
};
const bodyOf = (value: unknown): string => (typeof value === 'string' && value.trim() !== '' && value.length <= COMMENT_BODY_MAX ? value : bad(`The comment text must be 1–${COMMENT_BODY_MAX} characters.`));

export const fakeDataComments = (deps: { known: (slug: string) => boolean; changed: (slug: string) => void }): FakeDataComments => {
  const books = new Map<string, TypedComment[]>();
  let serial = 0;
  const of = (slug: string): TypedComment[] => books.get(slug) ?? [];
  const slugOf = (req: Req): string => {
    const slug = req.params.slug ?? '';
    if (!deps.known(slug)) throw new ServiceError('not-found', 'That design does not exist.');
    return slug;
  };
  const save = (slug: string, next: TypedComment[]): void => {
    books.set(slug, next);
    deps.changed(slug);
  };
  const idOf = (req: Req): string => (COMMENT_ID_PATTERN.test(req.params.id ?? '') ? (req.params.id ?? '') : bad('That is not a comment id.'));
  const find = (slug: string, id: string): TypedComment => {
    const comment = of(slug).find((one) => one.id === id);
    if (comment === undefined) throw new ServiceError('not-found', 'That comment does not exist.');
    return comment;
  };

  const routes: FakeDataComments['routes'] = {
    'POST /designs/:slug/comments': (req) => {
      const slug = slugOf(req);
      const input = isRec(req.body) ? req.body : bad('The comment must be a JSON object.');
      if (Object.keys(input).some((key) => key !== 'anchor' && key !== 'body')) bad('A comment here is its "anchor" and "body", nothing else.');
      const body = bodyOf(input.body);
      const anchor = parseDataAnchorInput(input.anchor) ?? bad('That is not a place a comment can go.');
      if (of(slug).length >= COMMENTS_MAX) throw new ServiceError('conflict', `This data already carries ${COMMENTS_MAX} comments. Resolve or delete some before adding more.`);
      serial += 1;
      const comment: TypedComment = { id: `c_${serial.toString(16).padStart(12, '0')}`, anchor, body, status: 'open', created: new Date().toISOString(), sentAt: null, sentVersion: null };
      save(slug, [...of(slug), comment]);
      return { comment: { ...comment } };
    },
    'PATCH /designs/:slug/comments/:id': (req) => {
      const slug = slugOf(req);
      const id = idOf(req);
      const patch = isRec(req.body) ? req.body : bad('The comment update must be a JSON object.');
      const next: Partial<TypedComment> = {};
      if (patch.body !== undefined) next.body = bodyOf(patch.body);
      if (patch.status !== undefined) {
        const { status } = patch;
        next.status = status === 'open' || status === 'sent' || status === 'resolved' ? status : bad('The status is "open", "sent" or "resolved".');
      }
      if (Object.keys(next).length === 0) bad('Say what to change: "body" and/or "status".');
      const comment = { ...find(slug, id), ...next };
      save(slug, of(slug).map((one) => (one.id === id ? comment : one)));
      return { comment: { ...comment } };
    },
    'DELETE /designs/:slug/comments/:id': (req) => {
      const slug = slugOf(req);
      const { id } = find(slug, idOf(req));
      save(slug, of(slug).filter((one) => one.id !== id));
      return { ok: true };
    },
    'POST /designs/:slug/comments/mark-sent': (req) => {
      const slug = slugOf(req);
      const input = isRec(req.body) ? req.body : bad('The mark-sent request must be a JSON object.');
      const ids: unknown[] = Array.isArray(input.ids) && input.ids.length > 0 && input.ids.length <= COMMENTS_MAX ? input.ids : bad('List the comment ids to mark as sent (at least one).');
      if (ids.some((id) => typeof id !== 'string' || !COMMENT_ID_PATTERN.test(id))) bad('That is not a comment id.');
      const { version } = input;
      const sentVersion = version === null || (typeof version === 'number' && Number.isInteger(version) && version >= 1) ? version : bad('The version is a version number or null.');
      const found: TypedComment[] = [];
      const next = of(slug).map((one) => {
        if (!ids.includes(one.id)) return one;
        const sent: TypedComment = { ...one, status: 'sent', sentAt: new Date().toISOString(), sentVersion };
        found.push(sent);
        return sent;
      });
      if (found.length > 0) save(slug, next);
      return { comments: found.map((one) => ({ ...one })) };
    },
  };
  return { of, routes };
};
