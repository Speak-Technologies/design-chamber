// Sending a data file to the service (technical AD-D22): `POST /uploads` with `purpose: 'data-file'`, then the file in
// base64 chunks, read off the disk one chunk at a time so a 50 MB file is never held whole, with progress after each
// chunk and a Cancel that stops at the next chunk and frees the staged file (`DELETE /uploads/:id`). The consumer route
// (`POST /data/:slug/sources`, `.../replace`) moves the finished upload into place.

import { encodeBase64Chunks } from '../../guest/service-client.ts';
import { client } from '../guest.ts';
import { DATA_UPLOAD_CHUNK_BYTES, uploadChunkCount } from '../model/data-import-model.ts';

/** Thrown by `done` after Cancel: nothing was added, and the caller says so. */
export class UploadCancelled extends Error {
  constructor() {
    super('Stopped. Nothing was added.');
    this.name = 'UploadCancelled';
  }
}

export type DataUpload = {
  /** The upload id once every chunk is in. */
  done: Promise<string>;
  /** Stops at the next chunk and removes what was staged. */
  cancel: () => void;
};

/** One data file is staged at a time, so a new upload waits for the ones being stopped or freed (else 409). */
let freeing: Promise<unknown> = Promise.resolve();
const alsoFreeing = (work: Promise<unknown>): void => {
  freeing = Promise.all([freeing, work.catch(() => undefined)]);
};

/** Frees a finished upload nobody will use (its sheet closed before the file was added). A failed delete expires. */
export const freeUpload = (uploadId: string): Promise<void> => {
  const work = client.call('DELETE /uploads/:id', { params: { id: uploadId } }).then(
    () => undefined,
    () => undefined,
  );
  alsoFreeing(work);
  return work;
};

/** Characters of the whole file as base64: what `total` counts for a base64 upload. */
const base64Length = (bytes: number): number => 4 * Math.ceil(bytes / 3);

export const uploadDataFile = (file: Blob, onProgress: (fraction: number) => void): DataUpload => {
  let cancelled = false;
  let uploadId: string | null = null;
  const free = async (): Promise<void> => {
    if (uploadId === null) return;
    const id = uploadId;
    uploadId = null;
    // The error the person needs is the one that stopped the upload; a failed delete expires on its own.
    await client.call('DELETE /uploads/:id', { params: { id } }).catch(() => undefined);
  };
  const before = freeing;
  const run = async (): Promise<string> => {
    await before;
    if (cancelled) throw new UploadCancelled();
    const created = await client.call('POST /uploads', { body: { total: base64Length(file.size), encoding: 'base64', purpose: 'data-file' } });
    uploadId = created.uploadId;
    if (cancelled) throw new UploadCancelled();
    const chunks = uploadChunkCount(file.size);
    onProgress(0);
    for (let index = 0; index < chunks; index += 1) {
      const at = index * DATA_UPLOAD_CHUNK_BYTES;
      const bytes = new Uint8Array(await file.slice(at, at + DATA_UPLOAD_CHUNK_BYTES).arrayBuffer());
      if (cancelled) throw new UploadCancelled();
      const data = encodeBase64Chunks(bytes, DATA_UPLOAD_CHUNK_BYTES)[0] ?? '';
      await client.call('PUT /uploads/:id/:index', { params: { id: created.uploadId, index: String(index) }, body: { data } });
      if (cancelled) throw new UploadCancelled();
      onProgress((index + 1) / chunks);
    }
    const id = created.uploadId;
    uploadId = null;
    return id;
  };
  const done = run().catch(async (error: unknown) => {
    await free();
    throw cancelled ? new UploadCancelled() : error;
  });
  return {
    done,
    cancel: () => {
      cancelled = true;
      alsoFreeing(done);
    },
  };
};
