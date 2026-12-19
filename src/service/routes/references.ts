// References routes (documentation/specs/phase-3-technical.md §4 rows 8 to 14, AD-15). The router has
// already checked the bearer token and refused encoded separators and NUL in `:slug` before a handler
// runs. Every body and query is validated here (strict keys, lengths from `limits.ts`) before
// `references/store.ts` sees it; a name from a body is only ever one plain segment (`isReferenceName`),
// joined there with `resolveInside(designDir, ['references', name])` through `resolvePlainTarget`.

import type { AddReferenceResponse, OkResponse, ReferencePreviewResponse, ReferencesResponse, RemoveReferenceResponse } from '../../shared/api.ts';
import { REFERENCE_NOTE_MAX, UPLOAD_ID_PATTERN } from '../../shared/limits.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import { assertSlug } from '../paths.ts';
import { ensureReferences } from '../references/store.ts';
import { cleanNote, isReferenceName, REFERENCE_NAME_ON_DISK_MAX } from '../references/types.ts';

/** Characters of a file name the guest may suggest for a new reference (a browser `File.name`). */
const SUGGESTED_NAME_MAX = 255;
/** Undo ids the store mints: `ru_` and 12 base64url characters. */
const UNDO_ID_PATTERN = /^ru_[A-Za-z0-9_-]{8,40}$/;

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

const strictBody = (body: unknown, keys: readonly string[], optional: readonly string[], what: string): Rec => {
  if (!isRec(body)) throw new ApiError('bad-request', `Send ${what} as a JSON object.`);
  for (const key of Object.keys(body)) {
    if (!keys.includes(key) && !optional.includes(key)) throw new ApiError('bad-request', `${what.charAt(0).toUpperCase()}${what.slice(1)} has a field Design Chamber doesn't know: ${key.slice(0, 40)}.`);
  }
  return body;
};

const NOT_A_NAME = 'That is not the name of a reference.';

const referenceName = (value: unknown): string => {
  if (!isReferenceName(value)) throw new ApiError('bad-request', NOT_A_NAME);
  return value;
};

const noteOf = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  // The cap is on what the user typed; the stored note is the cleaned one (one line, no bidi controls).
  if (typeof value !== 'string' || value.length > REFERENCE_NOTE_MAX) throw new ApiError('bad-request', `A note is text of at most ${REFERENCE_NOTE_MAX} characters.`);
  return cleanNote(value);
};

export const validateAddReference = (body: unknown): { uploadId: string; name: string; note: string } => {
  const record = strictBody(body, ['uploadId', 'name'], ['note'], 'the reference');
  const { uploadId, name } = record;
  if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'That is not an upload id.');
  if (typeof name !== 'string' || name.trim() === '' || name.length > SUGGESTED_NAME_MAX || name.includes('\u0000')) {
    throw new ApiError('bad-request', `A file name is 1 to ${SUGGESTED_NAME_MAX} characters.`);
  }
  return { uploadId, name, note: noteOf(record.note) };
};

export const validatePatchReference = (body: unknown): { name: string; note: string } => {
  const record = strictBody(body, ['name', 'note'], [], 'the note');
  if (typeof record.note !== 'string') throw new ApiError('bad-request', `A note is text of at most ${REFERENCE_NOTE_MAX} characters.`);
  return { name: referenceName(record.name), note: noteOf(record.note) };
};

export const validateNameBody = (body: unknown): { name: string } => {
  const record = strictBody(body, ['name'], [], 'the reference');
  return { name: referenceName(record.name) };
};

export const validatePreviewQuery = (query: URLSearchParams): { name: string } => {
  const name = query.get('name');
  if (name === null || name.length > REFERENCE_NAME_ON_DISK_MAX) throw new ApiError('bad-request', NOT_A_NAME);
  return { name: referenceName(name) };
};

export const validateUndoBody = (body: unknown): { undoId: string } => {
  const record = strictBody(body, ['undoId'], [], 'the undo');
  if (typeof record.undoId !== 'string' || !UNDO_ID_PATTERN.test(record.undoId)) throw new ApiError('bad-request', 'That is not an undo id.');
  return { undoId: record.undoId };
};

export const validateToldBody = (body: unknown): { upTo: number } => {
  const record = strictBody(body, ['upTo'], [], 'the delivery');
  const { upTo } = record;
  if (typeof upTo !== 'number' || !Number.isSafeInteger(upTo) || upTo < 1) throw new ApiError('bad-request', 'That references position is not one Design Chamber handed out.');
  return { upTo };
};

/**
 * Registers:
 * - 'GET /designs/:slug/references'
 * - 'POST /designs/:slug/references'
 * - 'PATCH /designs/:slug/references'
 * - 'GET /designs/:slug/references/preview'
 * - 'POST /designs/:slug/references/remove'
 * - 'POST /designs/:slug/references/undo'
 * - 'POST /designs/:slug/references/told'
 */
export function registerReferencesRoutes(router: Router, ctx: ServiceContext): void {
  router.on('GET /designs/:slug/references', async ({ params }): Promise<ReferencesResponse> => ensureReferences(ctx).list(assertSlug(params.slug)));

  router.on('POST /designs/:slug/references', async ({ params, body }): Promise<AddReferenceResponse> => {
    const slug = assertSlug(params.slug);
    return ensureReferences(ctx).add(slug, validateAddReference(body));
  });

  router.on('PATCH /designs/:slug/references', async ({ params, body }): Promise<ReferencesResponse> => {
    const slug = assertSlug(params.slug);
    const { name, note } = validatePatchReference(body);
    return ensureReferences(ctx).setNote(slug, name, note);
  });

  router.on('GET /designs/:slug/references/preview', async ({ params, query }): Promise<ReferencePreviewResponse> => {
    const slug = assertSlug(params.slug);
    return ensureReferences(ctx).preview(slug, validatePreviewQuery(query).name);
  });

  router.on('POST /designs/:slug/references/remove', async ({ params, body }): Promise<RemoveReferenceResponse> => {
    const slug = assertSlug(params.slug);
    return ensureReferences(ctx).remove(slug, validateNameBody(body).name);
  });

  router.on('POST /designs/:slug/references/undo', async ({ params, body }): Promise<ReferencesResponse> => {
    const slug = assertSlug(params.slug);
    return ensureReferences(ctx).undo(slug, validateUndoBody(body).undoId);
  });

  router.on('POST /designs/:slug/references/told', async ({ params, body }): Promise<OkResponse> => {
    const slug = assertSlug(params.slug);
    await ensureReferences(ctx).told(slug, validateToldBody(body).upTo);
    return { ok: true };
  });
}
