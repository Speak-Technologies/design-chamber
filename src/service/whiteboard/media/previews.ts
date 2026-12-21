// Picture previews and video posters for a whiteboard (documentation/specs/phase-4-whiteboard-technical.md AD-12
// "Reads", "Video", §5 rows 10 and 11, §11 "Preview | no browser").
//
// Both live in `<board>/.chamber/media-previews/`, named by the media's sha256 (`<sha>-512.webp`, `<sha>-2048.webp`,
// `<sha>-poster.webp`), so a changed file never shows an old preview and two boards' files never mix.
// - **Preview**: a cached WebP answers `ready` with a data URL. Without one, a picture is handed to `make` (the offline
//   browser, when the service has one) and answers `queued`; with no maker it answers `unavailable` and the guest makes
//   previews in memory for the session. A video answers its poster when there is one.
// - **Poster**: the guest's WebP of a video's first frame, at most `BOARD_POSTER_BYTES_MAX`, inline when it fits the
//   host's request cap, else through a bytes upload (`POST /uploads`), for the video whose sha it names (a poster for bytes that changed since is refused as stale). Checked by its RIFF/WEBP header and size, written
//   atomically through `resolveInside`. It is never run or decoded here.

import { lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { MediaPreviewResponse, OkResponse } from '../../../shared/api.ts';
import { isBoardMediaRel } from '../../../shared/board/media-rel.ts';
import { BOARD_POSTER_BYTES_MAX, BOARD_PREVIEW_SIZES, SHA256_PATTERN, UPLOAD_ID_PATTERN } from '../../../shared/limits.ts';
import type { Logger, UploadStore } from '../../context.ts';
import { ApiError } from '../../http.ts';
import { CHAMBER_REFUSED, ensureChamberFolder, resolveInside, resolvePlainTarget, writeFileAtomic } from '../../paths.ts';
import type { BoardTarget } from '../board-store.ts';
import type { MediaStore } from './store.ts';

export const PREVIEW_SEGMENTS: readonly string[] = ['.chamber', 'media-previews'];
/** A cached preview read back (a 2048 px WebP is far smaller in practice). */
const PREVIEW_READ_MAX = 4 * 1024 * 1024;
/** Previews waiting for the maker at once; more answer `unavailable` until it catches up. */
const QUEUE_MAX = 64;

export const POSTER_REFUSED_MESSAGE = "That poster isn't a WebP picture Design Chamber can keep.";
export const POSTER_STALE_MESSAGE = 'The video changed since that poster was made.';

/** Makes one preview WebP of a picture (the offline browser); null when it can't. */
export type PreviewMaker = (input: { file: string; type: string; width: number; height: number; size: number }) => Promise<Uint8Array | null>;

/** A WebP by its container: `RIFF`, the size it says matching the bytes, `WEBP`, then a VP8, VP8L or VP8X chunk. */
export const isWebp = (bytes: Uint8Array): boolean => {
  if (bytes.length < 20) return false;
  const text = (at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));
  const riff = (bytes[4] ?? 0) | ((bytes[5] ?? 0) << 8) | ((bytes[6] ?? 0) << 16) | ((bytes[7] ?? 0) * 0x1000000);
  return text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP' && riff + 8 === bytes.length && ['VP8 ', 'VP8L', 'VP8X'].includes(text(12, 4));
};

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export type MediaPreviews = {
  preview(board: BoardTarget, query: URLSearchParams): Promise<MediaPreviewResponse>;
  poster(board: BoardTarget, body: unknown): Promise<OkResponse>;
};

export const createMediaPreviews = (deps: { store: MediaStore; log: Logger; uploads: Pick<UploadStore, 'takeBytes'>; make?: PreviewMaker | null }): MediaPreviews => {
  const { store, log } = deps;
  const make = deps.make ?? null;
  const queued = new Map<string, Promise<void>>();

  const folderOf = async (dir: string): Promise<string> => {
    try {
      await ensureChamberFolder(dir);
    } catch (error) {
      if (error instanceof Error && error.message === CHAMBER_REFUSED) throw new ApiError('invalid', "This board's .chamber folder is a link, so Design Chamber can't keep previews in it.");
      throw error;
    }
    const folder = await resolveInside(dir, PREVIEW_SEGMENTS);
    const info = await lstat(path.join(dir, ...PREVIEW_SEGMENTS)).catch(() => null);
    if (info === null) await mkdir(folder).catch(() => undefined);
    const again = await lstat(path.join(dir, ...PREVIEW_SEGMENTS));
    if (!again.isDirectory() || again.isSymbolicLink()) throw new ApiError('invalid', "This board's previews folder is a link, so Design Chamber can't keep previews in it.");
    return folder;
  };

  /** A cached WebP as a data URL, or null (absent, a link, too large, not WebP). */
  const cached = async (dir: string, name: string): Promise<string | null> => {
    const file = await resolvePlainTarget(dir, [...PREVIEW_SEGMENTS, name]).catch(() => null);
    if (file === null) return null;
    const info = await lstat(file).catch(() => null);
    if (info === null || !info.isFile() || info.size > PREVIEW_READ_MAX) return null;
    const bytes = await readFile(file).catch(() => null);
    if (bytes === null || !isWebp(bytes)) return null;
    return `data:image/webp;base64,${bytes.toString('base64')}`;
  };

  return {
    async preview(board, query) {
      const rel = query.get('rel');
      if (!isBoardMediaRel(rel, { allowEmbeds: true })) throw new ApiError('bad-request', 'That is not a picture or video in this board.');
      const size = Number(query.get('size') ?? '');
      if (!BOARD_PREVIEW_SIZES.includes(size)) throw new ApiError('bad-request', `A preview is ${BOARD_PREVIEW_SIZES.join(' or ')} pixels wide.`);
      const asset = await store.describe(board, rel);
      if (asset.facts.kind === 'video') {
        const poster = await cached(board.dir, `${asset.sha}-poster.webp`);
        return { state: poster === null ? 'unavailable' : 'ready', dataUrl: poster, width: asset.facts.width, height: asset.facts.height };
      }
      const name = `${asset.sha}-${size}.webp`;
      const ready = await cached(board.dir, name);
      if (ready !== null) return { state: 'ready', dataUrl: ready, width: asset.facts.width, height: asset.facts.height };
      // A picture already as small as the preview, an SVG (drawn sharp at any size) or no maker: the guest draws it.
      const small = asset.facts.width !== null && asset.facts.height !== null && Math.max(asset.facts.width, asset.facts.height) <= size;
      if (make === null || asset.facts.type === 'svg' || small) return { state: 'unavailable', dataUrl: null, width: asset.facts.width, height: asset.facts.height };
      const key = `${board.dir}\0${name}`;
      if (!queued.has(key)) {
        if (queued.size >= QUEUE_MAX) return { state: 'unavailable', dataUrl: null, width: asset.facts.width, height: asset.facts.height };
        const located = await resolvePlainTarget(board.dir, rel.split('/'));
        const job = (async () => {
          try {
            const bytes = await make({ file: located, type: asset.facts.type, width: size, height: size, size: asset.size });
            if (bytes === null || !isWebp(bytes)) return;
            const folder = await folderOf(board.dir);
            await writeFileAtomic(path.join(folder, name), bytes, { createDirs: false });
          } catch (error) {
            log.warn('board.media-preview-failed', { slug: board.slug, code: (error as NodeJS.ErrnoException | null)?.code ?? 'error' });
          } finally {
            queued.delete(key);
          }
        })();
        queued.set(key, job);
      }
      return { state: 'queued', dataUrl: null, width: asset.facts.width, height: asset.facts.height };
    },

    async poster(board, body) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError('bad-request', 'The poster request is not valid.');
      const record = body as Record<string, unknown>;
      if (Object.keys(record).some((key) => !['rel', 'sha', 'data', 'uploadId'].includes(key))) throw new ApiError('bad-request', 'The poster request is not valid.');
      const { rel, sha, data, uploadId } = record;
      if (!isBoardMediaRel(rel)) throw new ApiError('bad-request', 'That is not a video in this board.');
      if (typeof sha !== 'string' || !SHA256_PATTERN.test(sha)) throw new ApiError('bad-request', 'The poster does not say which video it is for.');
      if ((data === undefined) === (uploadId === undefined)) throw new ApiError('bad-request', 'Send the poster or an upload of it, not both.');
      let bytes: Buffer;
      if (uploadId !== undefined) {
        if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'The upload id is not valid.');
        bytes = deps.uploads.takeBytes(uploadId);
      } else {
        if (typeof data !== 'string' || data.length > Math.ceil(BOARD_POSTER_BYTES_MAX / 3) * 4 || data.length % 4 !== 0 || !BASE64.test(data)) throw new ApiError('invalid', POSTER_REFUSED_MESSAGE);
        bytes = Buffer.from(data, 'base64');
      }
      if (bytes.length > BOARD_POSTER_BYTES_MAX || !isWebp(bytes)) throw new ApiError('invalid', POSTER_REFUSED_MESSAGE);
      const asset = await store.describe(board, rel);
      if (asset.facts.kind !== 'video') throw new ApiError('bad-request', 'That is not a video in this board.');
      if (asset.sha !== sha) throw new ApiError('stale', POSTER_STALE_MESSAGE);
      await folderOf(board.dir);
      const target = await resolvePlainTarget(board.dir, [...PREVIEW_SEGMENTS, `${sha}-poster.webp`], { allowAbsent: true });
      await writeFileAtomic(target, bytes, { createDirs: false });
      return { ok: true };
    },
  };
};
