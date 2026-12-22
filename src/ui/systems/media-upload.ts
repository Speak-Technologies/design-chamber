// One file into a design system's asset groups (Phase 4 S1): a picture goes up in memory, a video or PDF is staged on the
// service's disk (`purpose: 'media'`, in 45 000-byte base64 pieces, one request at a time so the bar means something),
// then `POST /systems/:id/assets` with `kind: 'media'` files it. Cancelling stops between pieces and tells the service to
// drop what it holds, so nothing is left behind. A refusal is the service's own sentence, shown as it is; the file the
// user picked stays in the row so they can try again or choose another.

import { BASE64_CHUNK_BYTES, encodeBase64Chunks, toServiceError } from '../../guest/service-client.ts';
import { client } from '../guest.ts';
import { needsStaging, stagedTotal } from '../model/asset-groups-model.ts';
import { curlyApostrophes } from '../model/format.ts';

export type UploadOutcome =
  | { ok: true; file: string; group: string | null }
  | { ok: false; cancelled: true }
  /** `retry`: nothing the user can fix in the file (the service didn't answer, or was busy), so trying again may work. */
  | { ok: false; cancelled: false; sentence: string; retry: boolean; stale: boolean };

export type UploadJob = { cancel: () => void; done: Promise<UploadOutcome> };

const CANCELLED = Symbol('cancelled');

const sendStaged = async (file: File, progress: (fraction: number) => void, cancelled: () => boolean, opened: (uploadId: string) => void): Promise<string> => {
  const total = stagedTotal(file.size);
  const { uploadId } = await client.call('POST /uploads', { body: { total, encoding: 'base64', purpose: 'media' } });
  opened(uploadId);
  const pieces = Math.max(1, Math.ceil(file.size / BASE64_CHUNK_BYTES));
  for (let index = 0; index < pieces; index += 1) {
    if (cancelled()) throw CANCELLED;
    const bytes = new Uint8Array(await file.slice(index * BASE64_CHUNK_BYTES, (index + 1) * BASE64_CHUNK_BYTES).arrayBuffer());
    const data = encodeBase64Chunks(bytes)[0] ?? '';
    await client.call('PUT /uploads/:id/:index', { params: { id: uploadId, index: String(index) }, body: { data } });
    progress((index + 1) / pieces);
  }
  return uploadId;
};

const refusalOf = (error: unknown): Extract<UploadOutcome, { sentence: string }> => {
  const failure = toServiceError(error);
  const down = failure.status === null || failure.status >= 500;
  return { ok: false, cancelled: false, sentence: curlyApostrophes(failure.message), retry: down || failure.code === 'conflict', stale: failure.code === 'stale' };
};

export const startMediaUpload = (system: string, file: File, group: string | null, progress: (fraction: number) => void): UploadJob => {
  let stop = false;
  let open: string | null = null;
  const done = (async (): Promise<UploadOutcome> => {
    try {
      let uploadId: string;
      if (needsStaging(file.name)) uploadId = await sendStaged(file, progress, () => stop, (opened) => void (open = opened));
      else {
        uploadId = await client.uploadBinary(file, (fraction) => {
          // Thrown from the progress callback, the client drops the service's slot and rethrows.
          if (stop) throw CANCELLED;
          progress(fraction);
        });
      }
      open = uploadId;
      if (stop) throw CANCELLED;
      const answer = await client.call('POST /systems/:id/assets', { params: { id: system }, body: { uploadId, name: file.name, kind: 'media', ...(group === null ? {} : { group }) } });
      open = null;
      return { ok: true, file: answer.asset.file, group: answer.asset.group ?? null };
    } catch (error) {
      // Whatever the service still holds for this file goes now, so a cancelled or refused upload leaves nothing.
      if (open !== null) await client.call('DELETE /uploads/:id', { params: { id: open } }).catch(() => undefined);
      if (error === CANCELLED) return { ok: false, cancelled: true };
      return refusalOf(error);
    }
  })();
  return {
    cancel: () => {
      stop = true;
    },
    done,
  };
};
