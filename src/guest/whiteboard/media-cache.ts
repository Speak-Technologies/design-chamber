// A whiteboard's pictures and videos on the guest side (documentation/specs/phase-4-whiteboard-technical.md AD-12
// "Reads", "Uploads", §5 rows 4 to 11). Two parts for the editor:
//
// - `createMediaCache`: a file's bytes as a blob URL, read in chunks of at most 4 MB (`MEDIA_READ_CHUNK_BYTES`; the
//   host's answer cap rules out more). Every chunk must carry the same sha as the first; a file that changes while it
//   is read (`stale`, or a new sha) is read again from the start, once. The bytes are checked by the shared sniffer
//   before a URL is made, so the URL's type is what the bytes are, never what the name says (an SVG is only ever an
//   `image/svg+xml` blob, for an `<img>`). Entries are kept by sha (two names for the same bytes share one), least
//   recently used first out once over the budget (`BOARD_GUEST_MEDIA_BYTES_MAX`, less on a phone), never one that is
//   held: `load` answers a handle, and `release()` lets it go. Two loads of one file at once share one read.
// - `createUploadQueue`: files the user adds, sent in 44,997-byte chunks, up to 4 chunks at once, at most 4 files
//   open at once (the service's cap) and the rest waiting. Each task has a state, progress from 0 to 1, Cancel (the
//   service's upload is deleted) and Retry (a new upload from the start). A chunk that fails without an answer is sent
//   again, twice at most (writing a chunk twice leaves the same bytes); an answer with an error code is not retried.
//   The name's size cap is checked before anything is sent, with the service's own sentence.
// - `putPoster`: a video's first frame as WebP, inline when it fits the host's request cap, else as a bytes upload.
//
// Every service answer is checked here, at the boundary; a wrong shape is a `ServiceError('bad-response')`.

import type { MediaAddResponse, MediaAsset, MediaChunkResponse, MediaUploadStartResponse } from '../../shared/api.ts';
import { declaredCapRefusal } from '../../shared/board/media-messages.ts';
import { isBoardMediaRel } from '../../shared/board/media-rel.ts';
import { BOARD_MEDIA_MIME, bytesSource, mediaDisplayName, sniffMedia, type MediaFacts } from '../../shared/board/media-sniff.ts';
import { BOARD_GUEST_MEDIA_BYTES_MAX, MEDIA_READ_CHUNK_BYTES, MEDIA_UPLOAD_CHUNK_BYTES, MEDIA_UPLOAD_PARALLEL, MEDIA_UPLOADS_OPEN_MAX, SHA256_PATTERN, UPLOAD_CHUNK_MAX_CHARS } from '../../shared/limits.ts';
import { encodeBase64Chunks, isServiceError, ServiceError, toServiceError, type ServiceClient } from '../service-client.ts';

export const MEDIA_BAD_ANSWER = "Design Chamber got an answer about this board's pictures it couldn't read. Try again.";

const bad = (): ServiceError => new ServiceError('bad-response', MEDIA_BAD_ANSWER);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const fromBase64 = (data: string): Uint8Array => {
  const text = atob(data);
  const out = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at += 1) out[at] = text.charCodeAt(at);
  return out;
};

const chunkOf = (value: unknown): MediaChunkResponse => {
  if (!isRecord(value)) throw bad();
  const { data, total, sha } = value;
  if (typeof data !== 'string' || data.length % 4 !== 0 || !BASE64.test(data)) throw bad();
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw bad();
  if (typeof sha !== 'string' || !SHA256_PATTERN.test(sha)) throw bad();
  return { data, total, sha };
};

// ---- reads ----

export type MediaHandle = {
  /** A `blob:` URL of the bytes, typed by what they are. Valid until released and evicted. */
  readonly url: string;
  readonly sha: string;
  readonly bytes: number;
  readonly mime: string;
  readonly facts: MediaFacts;
  /** Lets the entry go: once nothing holds it, it may be evicted (its URL revoked). Twice is harmless. */
  release(): void;
};

export type MediaCacheOptions = {
  /** Bytes kept at most (default `BOARD_GUEST_MEDIA_BYTES_MAX`; pass `BOARD_GUEST_MEDIA_PHONE_BYTES_MAX` on a phone). */
  budgetBytes?: number;
  /** Test seams: make and revoke blob URLs (default `URL.createObjectURL` / `URL.revokeObjectURL`). */
  createUrl?: (blob: Blob) => string;
  revokeUrl?: (url: string) => void;
};

export type MediaCache = {
  /** The file's bytes as a held blob URL. Rejects with the service's error (`not-found` when the file is gone). */
  load(slug: string, rel: string): Promise<MediaHandle>;
  /** Bytes kept now. */
  readonly bytes: number;
  /** Revokes every URL and forgets everything (the board closed). */
  clear(): void;
};

type Entry = { sha: string; url: string; bytes: number; mime: string; facts: MediaFacts; holds: number };

export const createMediaCache = (client: Pick<ServiceClient, 'call'>, options: MediaCacheOptions = {}): MediaCache => {
  const budget = options.budgetBytes ?? BOARD_GUEST_MEDIA_BYTES_MAX;
  const createUrl = options.createUrl ?? ((blob: Blob): string => URL.createObjectURL(blob));
  const revokeUrl = options.revokeUrl ?? ((url: string): void => URL.revokeObjectURL(url));
  /** By sha; Map order is the LRU order (oldest first). */
  const entries = new Map<string, Entry>();
  const inflight = new Map<string, Promise<Entry>>();
  let total = 0;

  const evict = (): void => {
    for (const [sha, entry] of entries) {
      if (total <= budget) return;
      if (entry.holds > 0) continue;
      entries.delete(sha);
      total -= entry.bytes;
      revokeUrl(entry.url);
    }
  };

  const touch = (entry: Entry): void => {
    entries.delete(entry.sha);
    entries.set(entry.sha, entry);
  };

  const readOnce = async (slug: string, rel: string): Promise<{ bytes: Uint8Array; sha: string }> => {
    const read = async (offset: number): Promise<MediaChunkResponse> =>
      chunkOf(await client.call('GET /whiteboards/:slug/media', { params: { slug }, query: { rel, offset: String(offset), length: String(MEDIA_READ_CHUNK_BYTES) } }));
    const first = await read(0);
    const bytes = new Uint8Array(first.total);
    let at = 0;
    let chunk = first;
    for (;;) {
      const part = fromBase64(chunk.data);
      if (chunk.sha !== first.sha || chunk.total !== first.total || at + part.length > first.total) throw new ServiceError('stale', 'The file changed while it was being read. Read it again.');
      bytes.set(part, at);
      at += part.length;
      if (at >= first.total) break;
      if (part.length === 0) throw bad();
      chunk = await read(at);
    }
    return { bytes, sha: first.sha };
  };

  const fetchEntry = async (slug: string, rel: string): Promise<Entry> => {
    let read: { bytes: Uint8Array; sha: string };
    try {
      read = await readOnce(slug, rel);
    } catch (error) {
      // Changed while it was read: once more from the start.
      if (!isServiceError(error, 'stale')) throw error;
      read = await readOnce(slug, rel);
    }
    const known = entries.get(read.sha);
    if (known !== undefined) return known;
    const sniffed = await sniffMedia(bytesSource(read.bytes), rel);
    if (!sniffed.ok) throw new ServiceError('invalid', sniffed.reason);
    const mime = BOARD_MEDIA_MIME[sniffed.facts.type];
    const entry: Entry = { sha: read.sha, url: createUrl(new Blob([read.bytes as Uint8Array<ArrayBuffer>], { type: mime })), bytes: read.bytes.length, mime, facts: sniffed.facts, holds: 0 };
    entries.set(entry.sha, entry);
    total += entry.bytes;
    return entry;
  };

  const handleOf = (entry: Entry): MediaHandle => {
    entry.holds += 1;
    touch(entry);
    let released = false;
    return {
      url: entry.url,
      sha: entry.sha,
      bytes: entry.bytes,
      mime: entry.mime,
      facts: entry.facts,
      release: () => {
        if (released) return;
        released = true;
        entry.holds -= 1;
        evict();
      },
    };
  };

  return {
    async load(slug, rel) {
      if (!isBoardMediaRel(rel, { allowEmbeds: true })) throw new ServiceError('bad-request', 'That is not a picture or video in this board.');
      const key = `${slug}\0${rel}`;
      let task = inflight.get(key);
      if (task === undefined) {
        task = fetchEntry(slug, rel).finally(() => inflight.delete(key));
        inflight.set(key, task);
      }
      let entry = await task;
      // Cleared or evicted while it was read (its URL is revoked): read once more.
      if (entries.get(entry.sha) !== entry) entry = await fetchEntry(slug, rel);
      const handle = handleOf(entry);
      evict();
      return handle;
    },
    get bytes() {
      return total;
    },
    clear() {
      for (const entry of entries.values()) revokeUrl(entry.url);
      entries.clear();
      total = 0;
    },
  };
};

// ---- uploads ----

export type UploadState = 'waiting' | 'sending' | 'checking' | 'done' | 'refused' | 'failed' | 'cancelled';

export type UploadTaskView = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly bytes: number;
  readonly state: UploadState;
  /** 0 to 1, by bytes the service took. */
  readonly progress: number;
  /** The file in the board once `done` (reused: the same bytes were already there). */
  readonly asset: MediaAsset | null;
  /** The sentence to show when `refused` or `failed`. */
  readonly message: string | null;
};

export type UploadFile = Blob & { readonly name: string };

/**
 * Whether a dropped or pasted file may be decoded here to size its tile: only a picture the board would keep, judged
 * by its bytes before anything decodes them (a 30-byte GIF can ask for a 65,535 px frame).
 */
export const isDecodablePicture = async (file: UploadFile): Promise<boolean> => {
  const source = { size: file.size, read: async (offset: number, length: number) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()) };
  try {
    const sniffed = await sniffMedia(source, file.name);
    return sniffed.ok && sniffed.facts.kind === 'picture';
  } catch {
    return false; // a file that can't be read: the upload says so
  }
};

export type UploadQueue = {
  /** Adds files to send to the board; answers their task ids. */
  add(slug: string, files: readonly UploadFile[]): string[];
  /** Every task, oldest first. */
  tasks(): readonly UploadTaskView[];
  /** Called after every change of any task; answers the unsubscribe. */
  subscribe(listener: (tasks: readonly UploadTaskView[]) => void): () => void;
  /** Stops a waiting or sending task (its upload is deleted on the service). */
  cancel(id: string): void;
  /** Sends a failed or cancelled task again, from the start. */
  retry(id: string): void;
  /** Forgets finished tasks (done, refused, cancelled). */
  clearFinished(): void;
  /** Resolves when no task is waiting or sending (tests, and closing the board). */
  idle(): Promise<void>;
};

/** A chunk that got no answer is sent again this many times at most. */
const CHUNK_RETRIES = 2;
/** Error codes that come from no answer at all (the host's), so a retry may help. */
const NO_ANSWER: ReadonlySet<string> = new Set(['REQUEST_FAILED', 'HOST_TIMEOUT', 'SERVICE_FAILED']);

type Task = {
  id: string;
  slug: string;
  file: UploadFile;
  state: UploadState;
  sent: number;
  asset: MediaAsset | null;
  message: string | null;
  uploadId: string | null;
  /** Bumped by cancel and retry: a run that sees another generation stops. */
  generation: number;
};

const CANCELLED = Symbol('cancelled');

const startOf = (value: unknown, size: number): MediaUploadStartResponse => {
  if (!isRecord(value)) throw bad();
  const { uploadId, chunkBytes, chunks } = value;
  if (typeof uploadId !== 'string' || typeof chunkBytes !== 'number' || !Number.isSafeInteger(chunkBytes) || chunkBytes < 1) throw bad();
  if (chunkBytes > MEDIA_UPLOAD_CHUNK_BYTES || typeof chunks !== 'number' || !Number.isSafeInteger(chunks) || chunks !== Math.ceil(size / chunkBytes)) throw bad();
  return { uploadId, chunkBytes, chunks };
};

const addOf = (value: unknown): MediaAddResponse => {
  if (!isRecord(value)) throw bad();
  const { asset, refused } = value;
  if (asset !== null && (!isRecord(asset) || typeof asset.rel !== 'string' || !isBoardMediaRel(asset.rel) || typeof asset.sha !== 'string')) throw bad();
  if (refused !== null && (!isRecord(refused) || typeof refused.name !== 'string' || typeof refused.reason !== 'string')) throw bad();
  if ((asset === null) === (refused === null)) throw bad();
  return value as MediaAddResponse;
};

export const createUploadQueue = (client: Pick<ServiceClient, 'call'>, options: { newId?: () => string } = {}): UploadQueue => {
  const tasks: Task[] = [];
  const listeners = new Set<(tasks: readonly UploadTaskView[]) => void>();
  let counter = 0;
  const newId = options.newId ?? ((): string => `up${(counter += 1)}`);
  let running = 0;
  let idleWaiters: (() => void)[] = [];

  const viewOf = (task: Task): UploadTaskView => ({
    id: task.id,
    slug: task.slug,
    name: task.file.name,
    bytes: task.file.size,
    state: task.state,
    progress: task.state === 'done' ? 1 : task.file.size === 0 ? 0 : Math.min(1, task.sent / task.file.size),
    asset: task.asset,
    message: task.message,
  });
  const views = (): UploadTaskView[] => tasks.map(viewOf);
  const changed = (): void => {
    const now = views();
    for (const listener of listeners) listener(now);
    if (running === 0 && !tasks.some((task) => task.state === 'waiting')) {
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const resolve of waiters) resolve();
    }
  };

  const withRetry = async <T>(task: Task, generation: number, run: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      if (task.generation !== generation) throw CANCELLED;
      try {
        return await run();
      } catch (error) {
        const failure = toServiceError(error);
        if (attempt >= CHUNK_RETRIES || !NO_ANSWER.has(failure.code)) throw failure;
      }
    }
  };

  const send = async (task: Task): Promise<void> => {
    const generation = task.generation;
    const { slug, file } = task;
    const live = (): void => {
      if (task.generation !== generation) throw CANCELLED;
    };
    const start = startOf(await client.call('POST /whiteboards/:slug/media-uploads', { params: { slug }, body: { name: file.name, bytes: file.size } }), file.size);
    if (task.generation !== generation) {
      // Cancelled (or retried) while the start was on its way: this upload is nobody's, so it goes now rather than
      // holding one of the service's 4 slots for 30 minutes.
      void client.call('DELETE /whiteboards/:slug/media-uploads/:uploadId', { params: { slug, uploadId: start.uploadId } }).catch(() => undefined);
      throw CANCELLED;
    }
    task.uploadId = start.uploadId;
    const indexes = [...Array(start.chunks).keys()];
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < indexes.length) {
        live();
        const index = next;
        next += 1;
        const from = index * start.chunkBytes;
        const part = new Uint8Array(await file.slice(from, Math.min(file.size, from + start.chunkBytes)).arrayBuffer());
        const data = encodeBase64Chunks(part, part.length)[0] ?? '';
        await withRetry(task, generation, () => client.call('PUT /whiteboards/:slug/media-uploads/:uploadId/:index', { params: { slug, uploadId: start.uploadId, index: String(index) }, body: { data } }));
        if (task.generation !== generation) return;
        task.sent += part.length;
        changed();
      }
    };
    await Promise.all(Array.from({ length: Math.min(MEDIA_UPLOAD_PARALLEL, indexes.length) }, worker));
    live();
    task.state = 'checking';
    changed();
    const answer = addOf(await withRetry(task, generation, () => client.call('POST /whiteboards/:slug/media-uploads/:uploadId/finish', { params: { slug, uploadId: start.uploadId } })));
    live();
    task.uploadId = null;
    if (answer.asset !== null) {
      task.state = 'done';
      task.asset = answer.asset;
    } else {
      task.state = 'refused';
      task.message = answer.refused?.reason ?? MEDIA_BAD_ANSWER;
    }
  };

  const pump = (): void => {
    while (running < MEDIA_UPLOADS_OPEN_MAX) {
      const task = tasks.find((one) => one.state === 'waiting');
      if (task === undefined) break;
      const capped = declaredCapRefusal(task.file.name, task.file.size);
      if (capped !== null || task.file.size === 0) {
        task.state = 'refused';
        task.message = capped ?? `${mediaDisplayName(task.file.name)} is empty.`;
        continue;
      }
      task.state = 'sending';
      task.sent = 0;
      running += 1;
      const generation = task.generation;
      void send(task)
        .catch((error: unknown) => {
          if (error === CANCELLED || task.generation !== generation) return;
          task.state = 'failed';
          task.message = toServiceError(error).message;
          const uploadId = task.uploadId;
          task.uploadId = null;
          if (uploadId !== null) void client.call('DELETE /whiteboards/:slug/media-uploads/:uploadId', { params: { slug: task.slug, uploadId } }).catch(() => undefined);
        })
        .finally(() => {
          running -= 1;
          pump();
          changed();
        });
    }
    changed();
  };

  const taskOf = (id: string): Task | undefined => tasks.find((task) => task.id === id);

  return {
    add(slug, files) {
      const ids: string[] = [];
      for (const file of files) {
        const id = newId();
        tasks.push({ id, slug, file, state: 'waiting', sent: 0, asset: null, message: null, uploadId: null, generation: 0 });
        ids.push(id);
      }
      pump();
      return ids;
    },
    tasks: views,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    cancel(id) {
      const task = taskOf(id);
      if (task === undefined || (task.state !== 'waiting' && task.state !== 'sending' && task.state !== 'checking')) return;
      task.generation += 1;
      task.state = 'cancelled';
      task.message = null;
      const uploadId = task.uploadId;
      task.uploadId = null;
      // The service's half-sent file goes now, not after its 30 minute expiry; a failed delete changes nothing here.
      if (uploadId !== null) void client.call('DELETE /whiteboards/:slug/media-uploads/:uploadId', { params: { slug: task.slug, uploadId } }).catch(() => undefined);
      changed();
    },
    retry(id) {
      const task = taskOf(id);
      if (task === undefined || (task.state !== 'failed' && task.state !== 'cancelled')) return;
      task.generation += 1;
      task.state = 'waiting';
      task.sent = 0;
      task.message = null;
      task.asset = null;
      pump();
    },
    clearFinished() {
      for (let at = tasks.length - 1; at >= 0; at -= 1) {
        const state = tasks[at]?.state;
        if (state === 'done' || state === 'refused' || state === 'cancelled') tasks.splice(at, 1);
      }
      changed();
    },
    idle: () =>
      running === 0 && !tasks.some((task) => task.state === 'waiting')
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            idleWaiters.push(resolve);
          }),
  };
};

// ---- posters ----

/** The longest inline poster (base64 characters) that keeps the request under the host's body cap. */
export const POSTER_INLINE_CHARS_MAX = UPLOAD_CHUNK_MAX_CHARS - 1_000;

/** Sends a video's poster (WebP bytes) for the video with this sha: inline when small, else through a bytes upload. */
export const putPoster = async (client: Pick<ServiceClient, 'call' | 'uploadBinary'>, slug: string, rel: string, sha: string, webp: Uint8Array): Promise<void> => {
  const data = encodeBase64Chunks(webp, Math.max(1, webp.length))[0] ?? '';
  if (data.length <= POSTER_INLINE_CHARS_MAX) {
    await client.call('PUT /whiteboards/:slug/media/poster', { params: { slug }, body: { rel, sha, data } });
    return;
  }
  const uploadId = await client.uploadBinary(new Blob([webp as Uint8Array<ArrayBuffer>], { type: 'image/webp' }));
  await client.call('PUT /whiteboards/:slug/media/poster', { params: { slug }, body: { rel, sha, uploadId } });
};
