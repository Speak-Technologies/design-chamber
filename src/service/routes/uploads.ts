// WP1 — POST /uploads, PUT /uploads/:id/:index (docs/SPEC.md §7): the chunked door for payloads
// bigger than one host serviceRequest (F7), text or (Phase 2.5 §5.6) a base64 file. Chunk bounds
// are enforced here (chars after JSON.stringify and UTF-8 bytes) so the host transport limits can
// never be exceeded; the store checks and decodes base64 chunks.

import type { CreateUploadResponse, OkResponse, PutUploadChunkResponse } from '../../shared/api.ts';
import { UPLOAD_CHUNK_MAX_BYTES, UPLOAD_CHUNK_MAX_CHARS, UPLOAD_ID_PATTERN } from '../../shared/limits.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import { ensureStagedUploads, isStagedPurpose } from '../staged-uploads.ts';

const isBodyRecord = (body: unknown): body is Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body);

/**
 * Registers:
 * - 'POST /uploads'
 * - 'PUT /uploads/:id/:index'
 * - 'DELETE /uploads/:id'
 */
export function registerUploadsRoutes(router: Router, ctx: ServiceContext): void {
  // Made at start, so the `.part` files an earlier run left behind are swept now (AD-D22).
  const staged = ensureStagedUploads(ctx);

  router.on('POST /uploads', async ({ body }): Promise<CreateUploadResponse> => {
    if (!isBodyRecord(body) || !Number.isInteger(body.total)) {
      throw new ApiError('bad-request', 'Announce the upload with { "total": <character count> }.');
    }
    for (const key of Object.keys(body)) {
      if (key !== 'total' && key !== 'encoding' && key !== 'purpose') throw new ApiError('bad-request', `An upload has no "${key}".`);
    }
    const encoding = body.encoding ?? 'text';
    if (encoding !== 'text' && encoding !== 'base64') throw new ApiError('bad-request', 'An upload is sent as "text" or "base64".');
    const total = body.total as number; // Safe: isInteger checked above.
    if (body.purpose !== undefined) {
      // Phase 4 Data AD-D22: a purpose means a file staged on disk, always sent as base64.
      if (!isStagedPurpose(body.purpose)) throw new ApiError('bad-request', "That upload purpose isn't one Design Chamber knows.");
      if (encoding !== 'base64') throw new ApiError('bad-request', 'A file with a purpose is sent as "base64".');
      return { uploadId: await staged.create(total, body.purpose) };
    }
    return { uploadId: ctx.uploads.create(total, encoding) };
  });

  router.on('PUT /uploads/:id/:index', async ({ params, body }): Promise<PutUploadChunkResponse> => {
    if (!UPLOAD_ID_PATTERN.test(params.id)) throw new ApiError('not-found', 'That upload is gone or has expired. Send the text again.');
    // Plain digits only: `Number()` alone would take `0x0` or `1e0` as a chunk number.
    const index = /^\d+$/.test(params.index) ? Number(params.index) : Number.NaN;
    if (!Number.isSafeInteger(index)) throw new ApiError('bad-request', 'The chunk number must be a whole number starting at 0.');
    if (!isBodyRecord(body) || typeof body.data !== 'string') throw new ApiError('bad-request', 'An upload chunk is { "data": "<text>" }.');
    const data: string = body.data;
    if (JSON.stringify(data).length > UPLOAD_CHUNK_MAX_CHARS) {
      throw new ApiError('too-large', `One upload chunk must stay under ${UPLOAD_CHUNK_MAX_CHARS.toLocaleString('en-US')} characters.`);
    }
    if (Buffer.byteLength(data, 'utf8') > UPLOAD_CHUNK_MAX_BYTES) {
      throw new ApiError('too-large', 'One upload chunk is too big. Send it in smaller pieces.');
    }
    if (staged.has(params.id)) return staged.put(params.id, index, data);
    return ctx.uploads.put(params.id, index, data);
  });

  // Idempotent: the guest calls it after a failed chunk and ignores the answer, so a gone upload is fine.
  router.on('DELETE /uploads/:id', async ({ params }): Promise<OkResponse> => {
    if (!UPLOAD_ID_PATTERN.test(params.id)) throw new ApiError('bad-request', 'That is not an upload id.');
    // Cancel of a staged file removes its `.part`; any other id is the in-memory store's.
    const wasStaged = staged.has(params.id);
    await staged.discard(params.id); // also sweeps expired staged files
    if (!wasStaged) ctx.uploads.discard(params.id);
    return { ok: true };
  });
}
