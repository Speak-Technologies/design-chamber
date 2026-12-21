// Fake media routes for the whiteboard (documentation/specs/phase-4-whiteboard-technical.md §5 rows 4 to 14, AD-12),
// answering as the real service does (src/service/whiteboard/media/) over files held in memory. Registered by
// `./whiteboard.ts`; the board's `board.json` text comes from there (clean-up keeps what an item shows).
//   - uploads: the same start checks (the name's cap, the board's 800 files and 250 MB, 4 open at once), chunks by
//     index with their exact size, a finish that reads what the bytes are with the shared sniffer, reuses the same
//     bytes already in `assets/`, and never replaces a name (the shared name rules); a repeated finish answers the same;
//   - reads in chunks of at most 4 MB with the file's sha, the list with `used`, previews (`unavailable`, as the
//     service with no preview maker; a video answers its poster), posters (WebP for the video's current sha),
//     clean-up to a trash with a 30 s Undo, and copy from another board.
// The sentences are the service's own (src/shared/board/media-messages.ts). `files` events say `origin: 'user'`.
// A test or the harness puts a file in as the agent would with `media.agentAdd(slug, rel, bytes)`.

import { sha256HexOfBytes } from '../../shared/agent/ownership.ts';
import type {
  MediaAddResponse,
  MediaAsset,
  MediaChunkResponse,
  MediaCleanResponse,
  MediaCopyResponse,
  MediaListResponse,
  MediaPreviewResponse,
  MediaUploadChunkResponse,
  MediaUploadStartResponse,
  OkResponse,
} from '../../shared/api.ts';
import {
  declaredCapRefusal,
  MEDIA_BOARD_UNREADABLE_MESSAGE,
  MEDIA_GONE_MESSAGE,
  MEDIA_UNDO_GONE_MESSAGE,
  mediaOverBoardCapMessage,
  mediaTooManyFilesMessage,
  POSTER_REFUSED_MESSAGE,
  POSTER_STALE_MESSAGE,
  UPLOAD_GONE_MESSAGE,
  UPLOAD_INCOMPLETE_MESSAGE,
  UPLOADS_BUSY_MESSAGE,
} from '../../shared/board/media-messages.ts';
import { isBoardMediaRel, mediaFileName, mediaNameKey, usedMediaRels } from '../../shared/board/media-rel.ts';
import { bytesSource, isWebp, mediaDisplayName, sniffMedia, type MediaFacts } from '../../shared/board/media-sniff.ts';
import { parseBoard } from '../../shared/board/parse.ts';
import { uniqueReferenceName } from '../../shared/file-name.ts';
import {
  BOARD_MEDIA_BYTES_MAX,
  BOARD_MEDIA_FILES_MAX,
  BOARD_POSTER_BYTES_MAX,
  BOARD_PREVIEW_SIZES,
  MEDIA_READ_CHUNK_BYTES,
  MEDIA_UPLOAD_CHUNK_BYTES,
  MEDIA_UPLOAD_ID_PATTERN,
  MEDIA_UPLOADS_OPEN_MAX,
  REFERENCE_UNDO_MS,
  SHA256_PATTERN,
  SLUG_PATTERN,
  UPLOAD_ID_PATTERN,
} from '../../shared/limits.ts';
import type { FakeLane } from './lane.ts';

export type FakeMediaFile = { bytes: Uint8Array; sha: string };

export type WhiteboardMediaFakes = {
  /** Each board's media files by rel (`assets/…`), as on disk. */
  readonly files: Map<string, Map<string, FakeMediaFile>>;
  /** The agent puts a file in `assets/` (or anywhere the rel says): no check, a plain `files` event follows. */
  agentAdd(slug: string, rel: string, bytes: Uint8Array): void;
  /** Uploads still open (tests). */
  readonly openUploads: number;
};

/** As the service's upload start: the longest name an upload may give. */
const UPLOAD_NAME_MAX = 1_024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MEDIA_RELS_MAX = BOARD_MEDIA_FILES_MAX;
const NOT_MEDIA = 'That is not a picture or video in this board.';

const fromBase64 = (data: string): Uint8Array => {
  const text = atob(data);
  const out = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at += 1) out[at] = text.charCodeAt(at);
  return out;
};

const toBase64 = (bytes: Uint8Array): string => {
  let text = '';
  for (let at = 0; at < bytes.length; at += 8190) text += btoa(String.fromCharCode(...bytes.subarray(at, at + 8190)));
  return text;
};

const wholeNumber = (raw: string | undefined): number | null => (raw !== undefined && /^[0-9]{1,15}$/.test(raw) ? Number(raw) : null);

type Upload = { id: string; slug: string; name: string; bytes: number; chunks: number; data: Uint8Array; received: Set<number> };

/** The service's sentences for a slug that is no whiteboard (`assertWhiteboard` and the artifact store's `locate`). */
const NO_ITEM = 'That item does not exist.';
const NOT_A_WHITEBOARD = "That item isn't a whiteboard.";

export const registerWhiteboardMedia = (fake: FakeLane, boards: ReadonlyMap<string, string | null>): WhiteboardMediaFakes => {
  /** As the service's `assertWhiteboard`: a whiteboard goes on, a design is 409, anything else 404. */
  const guard = (slug: string): void => {
    if (!SLUG_PATTERN.test(slug)) fake.fail('bad-slug', 'That is not a design name.');
    if (boards.has(slug)) return;
    if (fake.designs.has(slug)) fake.fail('conflict', NOT_A_WHITEBOARD);
    fake.fail('not-found', NO_ITEM);
  };
  const files = new Map<string, Map<string, FakeMediaFile>>();
  const factsCache = new Map<string, MediaFacts | null>();
  const posters = new Map<string, string>();
  const uploads = new Map<string, Upload>();
  const done = new Map<string, { slug: string; answer: Promise<MediaAddResponse> }>();
  const undos = new Map<string, { slug: string; moved: { rel: string; file: FakeMediaFile }[]; until: number }>();
  let counter = 0;
  const nextId = (prefix: string): string => {
    counter += 1;
    return `${prefix}_fake${counter.toString().padStart(12, '0')}`;
  };

  const filesOf = (slug: string): Map<string, FakeMediaFile> => {
    let map = files.get(slug);
    if (map === undefined) {
      map = new Map();
      files.set(slug, map);
    }
    return map;
  };

  /** The file at exactly this rel, as on Linux (the service's CI disk); a name is never matched in another case. */
  const locate = (slug: string, rel: string): { rel: string; file: FakeMediaFile } | null => {
    const file = filesOf(slug).get(rel);
    return file === undefined ? null : { rel, file };
  };

  const factsOf = async (file: FakeMediaFile, name: string): Promise<MediaFacts | null> => {
    const key = `${file.sha}\0${name.slice(name.lastIndexOf('.'))}`;
    if (factsCache.has(key)) return factsCache.get(key) ?? null;
    const sniffed = await sniffMedia(bytesSource(file.bytes), name);
    const facts = sniffed.ok ? sniffed.facts : null;
    factsCache.set(key, facts);
    return facts;
  };

  const totals = (slug: string): { files: number; bytes: number } => {
    let bytes = 0;
    for (const file of filesOf(slug).values()) bytes += file.bytes.length;
    return { files: filesOf(slug).size, bytes };
  };

  const assetOf = (rel: string, file: FakeMediaFile, facts: MediaFacts, reused: boolean): MediaAsset => ({
    rel,
    sha: file.sha,
    bytes: file.bytes.length,
    kind: facts.kind,
    type: facts.type,
    width: facts.width,
    height: facts.height,
    seconds: facts.seconds,
    codec: facts.codec,
    reused,
  });

  const refusedOf = (name: string, reason: string): MediaAddResponse => ({ asset: null, refused: { name: mediaDisplayName(name), reason } });

  /** As the service's `add`: the same bytes reused, the caps, then a name that never replaces one. */
  const add = (slug: string, name: string, bytes: Uint8Array, facts: MediaFacts, sha: string): MediaAddResponse => {
    for (const [rel, file] of filesOf(slug)) {
      if (!rel.startsWith('assets/') || rel.split('/').length > 4 || file.bytes.length !== bytes.length || file.sha !== sha) continue;
      return { asset: assetOf(rel, file, facts, true), refused: null };
    }
    const now = totals(slug);
    if (now.files + 1 > BOARD_MEDIA_FILES_MAX) return refusedOf(name, mediaTooManyFilesMessage());
    if (now.bytes + bytes.length > BOARD_MEDIA_BYTES_MAX) return refusedOf(name, mediaOverBoardCapMessage(name));
    const clean = mediaFileName(name, facts.type);
    const taken = [...filesOf(slug).keys()].filter((rel) => rel.startsWith('assets/') && rel.split('/').length === 2).map((rel) => rel.slice('assets/'.length));
    const finalName = uniqueReferenceName(clean, taken);
    if (finalName === null) return refusedOf(name, `There are already too many files called ${mediaDisplayName(clean)} in this board.`);
    const rel = `assets/${finalName}`;
    if (!isBoardMediaRel(rel)) return refusedOf(name, `${mediaDisplayName(name)} has a name Design Chamber can't save. Rename it and try again.`);
    const file: FakeMediaFile = { bytes, sha };
    filesOf(slug).set(rel, file);
    factsCache.set(`${sha}\0${rel.slice(rel.lastIndexOf('.'))}`, facts);
    fake.emit(slug, 'files', [rel], 'user');
    return { asset: assetOf(rel, file, facts, false), refused: null };
  };

  const describe = async (slug: string, rel: unknown): Promise<{ rel: string; file: FakeMediaFile; facts: MediaFacts }> => {
    if (!isBoardMediaRel(rel, { allowEmbeds: true })) return fake.fail('bad-request', NOT_MEDIA);
    const found = locate(slug, rel);
    if (found === null) return fake.fail('not-found', MEDIA_GONE_MESSAGE(rel));
    const facts = await factsOf(found.file, found.rel);
    if (facts === null) return fake.fail('invalid', `${mediaDisplayName(rel)} isn't a picture or video Design Chamber can show.`);
    return { ...found, facts };
  };

  const strictBody = (body: Record<string, unknown>, keys: readonly string[], message: string): void => {
    if (Object.keys(body).some((key) => !keys.includes(key))) fake.fail('bad-request', message);
  };

  const relsOf = (value: unknown, message: string): string[] => {
    if (!Array.isArray(value) || value.length === 0 || value.length > MEDIA_RELS_MAX) return fake.fail('bad-request', message);
    const rels: string[] = [];
    for (const rel of value) {
      if (!isBoardMediaRel(rel)) return fake.fail('bad-request', NOT_MEDIA);
      rels.push(rel);
    }
    return [...new Set(rels)];
  };

  const uploadOf = (slug: string, uploadId: string): Upload => {
    if (!MEDIA_UPLOAD_ID_PATTERN.test(uploadId)) return fake.fail('bad-request', 'That is not an upload id.');
    const upload = uploads.get(uploadId);
    if (upload === undefined || upload.slug !== slug) return fake.fail('not-found', UPLOAD_GONE_MESSAGE);
    return upload;
  };

  const sweepUndos = (): void => {
    for (const [id, undo] of undos) if (undo.until <= Date.now()) undos.delete(id);
  };

  fake.on('POST /whiteboards/:slug/media-uploads', ({ params, body }): MediaUploadStartResponse => {
    const slug = params.slug ?? '';
    guard(slug);
    strictBody(body, ['name', 'bytes'], 'The upload request is not valid.');
    const { name, bytes } = body;
    if (typeof name !== 'string' || name.trim() === '' || name.length > UPLOAD_NAME_MAX || name.includes('\0')) return fake.fail('bad-request', 'The file has no name Design Chamber can use.');
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1) return fake.fail('bad-request', `${mediaDisplayName(name)} is empty.`);
    const capped = declaredCapRefusal(name, bytes);
    if (capped !== null) return fake.fail('invalid', capped);
    const now = totals(slug);
    if (now.files + 1 > BOARD_MEDIA_FILES_MAX) return fake.fail('invalid', mediaTooManyFilesMessage());
    if (now.bytes + bytes > BOARD_MEDIA_BYTES_MAX) return fake.fail('invalid', mediaOverBoardCapMessage(name));
    if (uploads.size >= MEDIA_UPLOADS_OPEN_MAX) return fake.fail('conflict', UPLOADS_BUSY_MESSAGE);
    const id = nextId('mu');
    const chunks = Math.ceil(bytes / MEDIA_UPLOAD_CHUNK_BYTES);
    uploads.set(id, { id, slug, name, bytes, chunks, data: new Uint8Array(bytes), received: new Set() });
    return { uploadId: id, chunkBytes: MEDIA_UPLOAD_CHUNK_BYTES, chunks };
  });

  fake.on('PUT /whiteboards/:slug/media-uploads/:uploadId/:index', ({ params, body }): MediaUploadChunkResponse => {
    const slug = params.slug ?? '';
    guard(slug);
    const upload = uploadOf(slug, params.uploadId ?? '');
    const raw = params.index ?? '';
    if (!/^[0-9]{1,9}$/.test(raw)) return fake.fail('bad-request', 'That is not a part number.');
    const index = Number(raw);
    if (index >= upload.chunks) return fake.fail('bad-request', 'That part of the upload is out of range.');
    strictBody(body, ['data'], 'The upload part is not valid.');
    const { data } = body;
    const want = index === upload.chunks - 1 ? upload.bytes - index * MEDIA_UPLOAD_CHUNK_BYTES : MEDIA_UPLOAD_CHUNK_BYTES;
    if (typeof data !== 'string' || data.length > Math.ceil(want / 3) * 4 || data.length % 4 !== 0 || !BASE64.test(data)) return fake.fail('bad-request', 'The upload part is not valid.');
    const bytes = fromBase64(data);
    if (bytes.length !== want) return fake.fail('bad-request', 'That part of the upload is the wrong size.');
    upload.data.set(bytes, index * MEDIA_UPLOAD_CHUNK_BYTES);
    upload.received.add(index);
    return { received: upload.received.size };
  });

  fake.on('POST /whiteboards/:slug/media-uploads/:uploadId/finish', ({ params }): Promise<MediaAddResponse> => {
    const slug = params.slug ?? '';
    guard(slug);
    const uploadId = params.uploadId ?? '';
    if (!MEDIA_UPLOAD_ID_PATTERN.test(uploadId)) return fake.fail('bad-request', 'That is not an upload id.');
    const finished = done.get(uploadId);
    if (finished !== undefined && finished.slug === slug) return finished.answer;
    const upload = uploadOf(slug, uploadId);
    if (upload.received.size !== upload.chunks) return fake.fail('conflict', UPLOAD_INCOMPLETE_MESSAGE);
    uploads.delete(uploadId);
    const answer = (async (): Promise<MediaAddResponse> => {
      const sniffed = await sniffMedia(bytesSource(upload.data), upload.name);
      if (!sniffed.ok) return refusedOf(upload.name, sniffed.reason);
      return add(slug, upload.name, upload.data, sniffed.facts, sha256HexOfBytes(upload.data));
    })();
    done.set(uploadId, { slug, answer });
    return answer;
  });

  fake.on('DELETE /whiteboards/:slug/media-uploads/:uploadId', ({ params }): OkResponse => {
    const slug = params.slug ?? '';
    guard(slug);
    const uploadId = params.uploadId ?? '';
    if (!MEDIA_UPLOAD_ID_PATTERN.test(uploadId)) return fake.fail('bad-request', 'That is not an upload id.');
    if (uploads.get(uploadId)?.slug === slug) uploads.delete(uploadId);
    return { ok: true };
  });

  fake.on('GET /whiteboards/:slug/media', async ({ params, query }): Promise<MediaChunkResponse> => {
    const slug = params.slug ?? '';
    guard(slug);
    if (!isBoardMediaRel(query.rel, { allowEmbeds: true })) return fake.fail('bad-request', NOT_MEDIA);
    const offset = wholeNumber(query.offset);
    const length = wholeNumber(query.length);
    if (offset === null || length === null || length === 0 || length > MEDIA_READ_CHUNK_BYTES) return fake.fail('bad-request', `Read a picture or video at most ${MEDIA_READ_CHUNK_BYTES / (1024 * 1024)} MB at a time.`);
    const found = locate(slug, query.rel);
    if (found === null) return fake.fail('not-found', MEDIA_GONE_MESSAGE(query.rel));
    if (offset > found.file.bytes.length) return fake.fail('bad-request', 'That read starts past the end of the file.');
    const { file } = await describe(slug, query.rel);
    return { data: toBase64(file.bytes.subarray(offset, offset + length)), total: file.bytes.length, sha: file.sha };
  });

  fake.on('GET /whiteboards/:slug/media/list', async ({ params }): Promise<MediaListResponse> => {
    const slug = params.slug ?? '';
    guard(slug);
    const text = boards.get(slug) ?? null;
    const parsed = text === null ? null : parseBoard(text);
    const used = parsed !== null && parsed.ok ? usedMediaRels(parsed.board) : null;
    const out: MediaListResponse['files'] = [];
    for (const [rel, file] of filesOf(slug)) {
      if (!isBoardMediaRel(rel)) continue;
      const facts = await factsOf(file, rel);
      if (facts === null) continue;
      out.push({ ...assetOf(rel, file, facts, false), used: used === null || used.has(mediaNameKey(rel)) });
    }
    return { files: out, bytes: totals(slug).bytes, limitBytes: BOARD_MEDIA_BYTES_MAX, limitFiles: BOARD_MEDIA_FILES_MAX };
  });

  fake.on('GET /whiteboards/:slug/media/preview', async ({ params, query }): Promise<MediaPreviewResponse> => {
    const slug = params.slug ?? '';
    guard(slug);
    if (!isBoardMediaRel(query.rel, { allowEmbeds: true })) return fake.fail('bad-request', NOT_MEDIA);
    if (!/^[0-9]{1,5}$/.test(query.size ?? '') || !BOARD_PREVIEW_SIZES.includes(Number(query.size))) return fake.fail('bad-request', `A preview is ${BOARD_PREVIEW_SIZES.join(' or ')} pixels wide.`);
    const { file, facts } = await describe(slug, query.rel);
    const poster = facts.kind === 'video' ? (posters.get(`${slug}\0${file.sha}`) ?? null) : null;
    return { state: poster === null ? 'unavailable' : 'ready', dataUrl: poster, width: facts.width, height: facts.height };
  });

  fake.on('PUT /whiteboards/:slug/media/poster', async ({ params, body }): Promise<OkResponse> => {
    const slug = params.slug ?? '';
    guard(slug);
    strictBody(body, ['rel', 'sha', 'data', 'uploadId'], 'The poster request is not valid.');
    const { rel, sha, data, uploadId } = body;
    if (!isBoardMediaRel(rel)) return fake.fail('bad-request', 'That is not a video in this board.');
    if (typeof sha !== 'string' || !SHA256_PATTERN.test(sha)) return fake.fail('bad-request', 'The poster does not say which video it is for.');
    if ((data === undefined) === (uploadId === undefined)) return fake.fail('bad-request', 'Send the poster or an upload of it, not both.');
    let bytes: Uint8Array;
    if (uploadId !== undefined) {
      if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) return fake.fail('bad-request', 'The upload id is not valid.');
      const uploaded = fake.takeUpload(uploadId);
      if (uploaded === null || !BASE64.test(uploaded)) return fake.fail('not-found', 'The upload expired. Try again.');
      bytes = fromBase64(uploaded);
    } else {
      if (typeof data !== 'string' || data.length > Math.ceil(BOARD_POSTER_BYTES_MAX / 3) * 4 || data.length % 4 !== 0 || !BASE64.test(data)) return fake.fail('invalid', POSTER_REFUSED_MESSAGE);
      bytes = fromBase64(data);
    }
    if (bytes.length > BOARD_POSTER_BYTES_MAX || !isWebp(bytes)) return fake.fail('invalid', POSTER_REFUSED_MESSAGE);
    const { file, facts } = await describe(slug, rel);
    if (facts.kind !== 'video') return fake.fail('bad-request', 'That is not a video in this board.');
    if (file.sha !== sha) return fake.fail('stale', POSTER_STALE_MESSAGE);
    posters.set(`${slug}\0${sha}`, `data:image/webp;base64,${toBase64(bytes)}`);
    return { ok: true };
  });

  fake.on('POST /whiteboards/:slug/media/clean', ({ params, body }): MediaCleanResponse => {
    const slug = params.slug ?? '';
    guard(slug);
    strictBody(body, ['rels'], 'The clean-up request is not valid.');
    const rels = relsOf(body.rels, 'Say which files to clean up.');
    const text = boards.get(slug) ?? null;
    const parsed = text === null ? null : parseBoard(text);
    if (parsed === null || !parsed.ok) return fake.fail('conflict', MEDIA_BOARD_UNREADABLE_MESSAGE);
    const used = usedMediaRels(parsed.board);
    const moved: { rel: string; file: FakeMediaFile }[] = [];
    for (const rel of rels) {
      if (used.has(mediaNameKey(rel))) continue;
      const found = locate(slug, rel);
      if (found === null) continue;
      filesOf(slug).delete(found.rel);
      moved.push({ rel: found.rel, file: found.file });
    }
    if (moved.length > 0) fake.emit(slug, 'files', moved.map((one) => one.rel), 'user');
    sweepUndos();
    const undoId = nextId('mc');
    if (moved.length > 0) undos.set(undoId, { slug, moved, until: Date.now() + REFERENCE_UNDO_MS });
    return { undoId, moved: moved.length };
  });

  fake.on('POST /whiteboards/:slug/media/clean/undo', ({ params, body }): OkResponse => {
    const slug = params.slug ?? '';
    guard(slug);
    strictBody(body, ['undoId'], 'The undo request is not valid.');
    const { undoId } = body;
    if (typeof undoId !== 'string' || !/^mc_[A-Za-z0-9_-]{8,40}$/.test(undoId)) return fake.fail('bad-request', 'That is not an undo id.');
    sweepUndos();
    const undo = undos.get(undoId);
    if (undo === undefined || undo.slug !== slug) return fake.fail('not-found', MEDIA_UNDO_GONE_MESSAGE);
    undos.delete(undoId);
    let blocked = 0;
    const back: string[] = [];
    for (const one of undo.moved) {
      if (locate(slug, one.rel) !== null) {
        blocked += 1;
        continue;
      }
      filesOf(slug).set(one.rel, one.file);
      back.push(one.rel);
    }
    if (back.length > 0) fake.emit(slug, 'files', back, 'user');
    if (blocked > 0) return fake.fail('conflict', `${blocked === 1 ? '1 file' : `${blocked} files`} couldn't be put back: a file of the same name is there now, or it left the trash.`);
    return { ok: true };
  });

  fake.on('POST /whiteboards/:slug/media/copy', async ({ params, body }): Promise<MediaCopyResponse> => {
    const slug = params.slug ?? '';
    guard(slug);
    const { fromSlug } = body;
    if (typeof fromSlug !== 'string') return fake.fail('bad-request', 'Say which board the files come from.');
    guard(fromSlug);
    strictBody(body, ['fromSlug', 'rels'], 'The paste request is not valid.');
    const rels = relsOf(body.rels, 'Say which files to paste.');
    const answers: MediaCopyResponse = [];
    for (const rel of rels) {
      const found = locate(fromSlug, rel);
      if (found === null) {
        answers.push(refusedOf(rel, MEDIA_GONE_MESSAGE(rel)));
        continue;
      }
      const sniffed = await sniffMedia(bytesSource(found.file.bytes), rel);
      if (!sniffed.ok) {
        answers.push(refusedOf(rel, `${mediaDisplayName(rel)} isn't a picture or video Design Chamber can show.`));
        continue;
      }
      const name = rel.slice(rel.lastIndexOf('/') + 1);
      answers.push(add(slug, name, found.file.bytes.slice(), sniffed.facts, found.file.sha));
    }
    return answers;
  });

  return {
    files,
    agentAdd: (slug, rel, bytes) => {
      filesOf(slug).set(rel, { bytes, sha: sha256HexOfBytes(bytes) });
      fake.emit(slug, 'files', [rel]);
    },
    get openUploads() {
      return uploads.size;
    },
  };
};
