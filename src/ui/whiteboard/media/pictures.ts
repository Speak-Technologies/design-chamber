// The board’s pictures and video posters for the canvas (technical AD-12 "Reads" and "Level of detail"). The canvas
// asks `picture(rel, px)` while it draws a tile; the first ask starts the read, and the answer is whatever is ready now:
// a decoded picture at the level for its size on screen (512 or 2048 px wide, or the file itself when bigger), the
// nearest level while a sharper one is made, a placeholder while nothing is, or "missing" for a file that is gone.
//
// - Only what the canvas asks for is read and decoded: tiles are drawn for the view and a ring around it, so a board
//   of hundreds of pictures decodes the ones in view first. Four reads and two decodes at most at once.
// - Bytes come from the media cache (held while a picture is kept); a level is an `ImageBitmap` made by the browser’s
//   decoder, never a URL from the board file. Levels past the memory budget are let go, least recently drawn first,
//   never one drawn in the last second.
// - A video’s poster is the service’s preview when it has one, else the video’s frame at a tenth of a second, drawn
//   here (and sent to the service for a video this view uploaded, so thumbnails get it too).
// - `onChange` says which files have something new to draw, once per animation frame.

import { putPoster, type MediaCache, type MediaHandle } from '../../../guest/whiteboard/media-cache.ts';
import { isServiceError, type ServiceClient } from '../../../guest/service-client.ts';
import { BOARD_POSTER_BYTES_MAX } from '../../../shared/limits.ts';
import { pictureLevel } from '../../model/board/media/insert-plan.ts';
import type { PictureDraw, PictureSource } from '../render/board-view-types.ts';

/** Decoded pixels kept at most (bytes): about a hundred 2048 px pictures; less on a phone. */
const LEVEL_BUDGET = 384 * 1024 * 1024;
const LEVEL_BUDGET_PHONE = 128 * 1024 * 1024;
const READS_AT_ONCE = 4;
const DECODES_AT_ONCE = 2;
/** A picture drawn this recently is never let go. */
const KEEP_MS = 1000;
/** After a read fails for a reason that may pass (no answer), the next ask tries again after this long. */
const RETRY_MS = 5000;
const POSTER_WIDTH = 512;
const POSTER_WAIT_MS = 8000;

type Level = { image: CanvasImageSource & { close?: () => void }; width: number; height: number; bytes: number };

type Pic = {
  rel: string;
  video: boolean;
  state: 'idle' | 'reading' | 'ready' | 'missing' | 'broken' | 'retry';
  handle: MediaHandle | null;
  /** The file’s own size (from its bytes), when known. */
  natural: { w: number; h: number } | null;
  levels: Map<number, Level>;
  making: Set<number>;
  used: number;
  retryAt: number;
};

export type PictureStore = {
  source: PictureSource;
  /** Files with something new to draw (called once per frame at most). */
  onChange: (listener: (rels: readonly string[]) => void) => void;
  /** Make a video’s poster now and send it to the service (a video just uploaded). Never throws. */
  sendPoster: (rel: string, sha: string) => Promise<void>;
  /** Forget a file (it was replaced under the same name, or removed). */
  forget: (rel: string) => void;
  /** The files a picture or poster is kept for now (a restore with no file list reads them all again). */
  rels: () => string[];
  /** Whether a picture read here has more than one frame (an animated GIF, APNG or WebP), as its bytes say. */
  animated: (rel: string) => boolean;
  /** Decoded bytes kept now (tests, the harness). */
  bytes: () => number;
  dispose: () => void;
};

export type PictureStoreDeps = {
  slug: string;
  client: Pick<ServiceClient, 'call' | 'uploadBinary'>;
  cache: MediaCache;
  phone: boolean;
  doc: Document;
};

export const createPictureStore = (deps: PictureStoreDeps): PictureStore => {
  const { slug, client, cache, doc } = deps;
  const win = doc.defaultView ?? window;
  const budget = deps.phone ? LEVEL_BUDGET_PHONE : LEVEL_BUDGET;
  const pics = new Map<string, Pic>();
  let total = 0;
  let disposed = false;
  let listener: ((rels: readonly string[]) => void) | null = null;
  const changed = new Set<string>();
  let frame = 0;
  const now = (): number => win.performance.now();

  const flush = (): void => {
    frame = 0;
    if (disposed || changed.size === 0) return;
    const rels = [...changed];
    changed.clear();
    listener?.(rels);
  };
  const changedSoon = (rel: string): void => {
    changed.add(rel);
    if (frame === 0 && !disposed) frame = win.requestAnimationFrame(flush);
  };

  // ---- the queues: reads and decodes, a few at a time, the most recently asked first ----
  type Job = { pic: Pic; run: () => Promise<void> };
  const makeQueue = (limit: number): ((job: Job) => void) => {
    const waiting: Job[] = [];
    let running = 0;
    const next = (): void => {
      while (running < limit && waiting.length > 0 && !disposed) {
        // The picture asked for most recently first: what is in view now beats what was in view a moment ago.
        waiting.sort((a, b) => b.pic.used - a.pic.used);
        const job = waiting.shift();
        if (job === undefined) return;
        running += 1;
        void job.run().finally(() => {
          running -= 1;
          next();
        });
      }
    };
    return (job) => {
      waiting.push(job);
      next();
    };
  };
  const readQueue = makeQueue(READS_AT_ONCE);
  const decodeQueue = makeQueue(DECODES_AT_ONCE);

  const fail = (pic: Pic, error: unknown): void => {
    if (isServiceError(error, 'not-found')) pic.state = 'missing';
    else if (isServiceError(error, 'invalid') || isServiceError(error, 'bad-request')) pic.state = 'broken';
    else {
      pic.state = 'retry';
      pic.retryAt = now() + RETRY_MS;
    }
    changedSoon(pic.rel);
  };

  const keep = (pic: Pic, key: number, level: Level): void => {
    // A picture forgotten (replaced, removed) or a store closed while this decoded: the pixels go, never counted,
    // or the budget would shrink for good (nothing walks a forgotten picture's levels to let them go).
    if (disposed || pics.get(pic.rel) !== pic) {
      level.image.close?.();
      return;
    }
    const before = pic.levels.get(key);
    if (before !== undefined) {
      total -= before.bytes;
      before.image.close?.();
    }
    pic.levels.set(key, level);
    total += level.bytes;
    changedSoon(pic.rel);
    trim();
  };

  /** Let go of levels past the budget, least recently drawn first; never one drawn in the last second. */
  const trim = (): void => {
    if (total <= budget) return;
    const old = [...pics.values()].filter((pic) => pic.levels.size > 0 && now() - pic.used > KEEP_MS).sort((a, b) => a.used - b.used);
    for (const pic of old) {
      if (total <= budget) break;
      drop(pic);
    }
  };

  const drop = (pic: Pic): void => {
    for (const level of pic.levels.values()) {
      total -= level.bytes;
      level.image.close?.();
    }
    pic.levels.clear();
    pic.making.clear();
    pic.handle?.release();
    pic.handle = null;
    if (pic.state === 'ready' || pic.state === 'reading') pic.state = 'idle';
  };

  const imageOf = async (url: string): Promise<HTMLImageElement> => {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  };

  // ---- pictures ----
  const read = (pic: Pic): void => {
    pic.state = 'reading';
    readQueue({
      pic,
      run: async () => {
        try {
          const handle = await cache.load(slug, pic.rel);
          if (disposed || pics.get(pic.rel) !== pic) {
            handle.release();
            return;
          }
          pic.handle = handle;
          const { width, height } = handle.facts;
          pic.natural = width !== null && height !== null && width > 0 && height > 0 ? { w: width, h: height } : null;
          pic.state = 'ready';
          changedSoon(pic.rel);
        } catch (error) {
          if (!disposed) fail(pic, error);
        }
      },
    });
  };

  /** The key a level is kept under: 0 is the file itself (also for a file no wider than the level asked for). */
  const keyFor = (pic: Pic, screenPx: number): number => {
    const want = pictureLevel(screenPx);
    return want === 0 || (pic.natural !== null && pic.natural.w <= want) ? 0 : want;
  };

  const decode = (pic: Pic, key: number): void => {
    if (pic.making.has(key)) return;
    pic.making.add(key);
    decodeQueue({
      pic,
      run: async () => {
        const handle = pic.handle;
        if (handle === null || disposed) {
          pic.making.delete(key);
          return;
        }
        let img: HTMLImageElement | null = null;
        try {
          img = await imageOf(handle.url);
          const w = img.naturalWidth || pic.natural?.w || 0;
          const h = img.naturalHeight || pic.natural?.h || 0;
          if (w === 0 || h === 0) throw new Error('no size');
          pic.natural ??= { w, h };
          if (key === 0 || w <= key) {
            keep(pic, key, { image: img, width: w, height: h, bytes: w * h * 4 });
            img = null;
          } else {
            const height = Math.max(1, Math.round((h * key) / w));
            const bitmap = await win.createImageBitmap(img, { resizeWidth: key, resizeHeight: height, resizeQuality: 'high' });
            keep(pic, key, { image: bitmap, width: key, height, bytes: key * height * 4 });
          }
        } catch {
          // The browser can’t draw these bytes (a format it lacks): say so on the board, calmly.
          if (!disposed && pic.levels.size === 0) {
            pic.state = 'broken';
            changedSoon(pic.rel);
          }
        } finally {
          pic.making.delete(key);
          if (img !== null) img.src = '';
        }
      },
    });
  };

  /** The level nearest to the one wanted, or null. */
  const nearest = (pic: Pic, key: number): Level | null => {
    if (pic.levels.size === 0) return null;
    const exact = pic.levels.get(key);
    if (exact !== undefined) return exact;
    const target = key === 0 ? Infinity : key;
    let best: Level | null = null;
    let bestScore = Infinity;
    for (const [k, level] of pic.levels) {
      const size = k === 0 ? level.width : k;
      // A sharper one is better than a softer one; among sharper ones the smaller.
      const score = size >= target ? size - target : (target - size) * 4;
      if (score < bestScore) {
        best = level;
        bestScore = score;
      }
    }
    return best;
  };

  const entry = (rel: string, video: boolean): Pic => {
    let pic = pics.get(rel);
    if (pic === undefined) {
      pic = { rel, video, state: 'idle', handle: null, natural: null, levels: new Map(), making: new Set(), used: now(), retryAt: 0 };
      pics.set(rel, pic);
    }
    pic.used = now();
    return pic;
  };

  const stateDraw = (pic: Pic): PictureDraw => (pic.state === 'missing' ? { kind: 'missing' } : pic.state === 'broken' ? { kind: 'broken' } : { kind: 'loading' });

  const picture = (rel: string, screenPx: number): PictureDraw => {
    if (disposed) return { kind: 'loading' };
    const pic = entry(rel, false);
    if (pic.state === 'idle' || (pic.state === 'retry' && now() >= pic.retryAt)) read(pic);
    if (pic.state === 'missing' || pic.state === 'broken') return stateDraw(pic);
    if (pic.state !== 'ready') {
      const shown = nearest(pic, 512);
      return shown === null ? { kind: 'loading' } : { kind: 'image', image: shown.image, width: shown.width, height: shown.height };
    }
    const key = keyFor(pic, screenPx);
    if (!pic.levels.has(key)) decode(pic, key);
    const shown = nearest(pic, key);
    return shown === null ? { kind: 'loading' } : { kind: 'image', image: shown.image, width: shown.width, height: shown.height };
  };

  // ---- video posters ----
  /** The video’s frame at `at` seconds, drawn `POSTER_WIDTH` wide. */
  const frameOf = async (url: string): Promise<HTMLCanvasElement> => {
    const video = doc.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const wait = (event: string): Promise<void> =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), POSTER_WAIT_MS);
        video.addEventListener(event, () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
        video.addEventListener('error', () => {
          clearTimeout(timer);
          reject(new Error('error'));
        }, { once: true });
      });
    try {
      const loaded = wait('loadeddata');
      video.src = url;
      await loaded;
      const at = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(0.1, video.duration / 2) : 0;
      if (at > 0) {
        const seeked = wait('seeked');
        video.currentTime = at;
        await seeked;
      }
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (!(w > 0 && h > 0)) throw new Error('no frame');
      const canvas = doc.createElement('canvas');
      canvas.width = Math.min(POSTER_WIDTH, w);
      canvas.height = Math.max(1, Math.round((h * canvas.width) / w));
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      video.removeAttribute('src');
      video.load();
    }
  };

  const posterRead = (pic: Pic): void => {
    pic.state = 'reading';
    readQueue({
      pic,
      run: async () => {
        try {
          // The service’s poster first (the agent’s, or one made earlier).
          const preview = await client.call('GET /whiteboards/:slug/media/preview', { params: { slug }, query: { rel: pic.rel, size: '512' } });
          if (disposed) return;
          if (preview.state === 'ready' && typeof preview.dataUrl === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(preview.dataUrl)) {
            const img = await imageOf(preview.dataUrl);
            keep(pic, 0, { image: img, width: img.naturalWidth, height: img.naturalHeight, bytes: img.naturalWidth * img.naturalHeight * 4 });
            pic.state = 'ready';
            return;
          }
          const handle = await cache.load(slug, pic.rel);
          try {
            const canvas = await frameOf(handle.url);
            const bitmap = await win.createImageBitmap(canvas);
            keep(pic, 0, { image: bitmap, width: bitmap.width, height: bitmap.height, bytes: bitmap.width * bitmap.height * 4 });
            pic.state = 'ready';
          } catch {
            // The video can’t be decoded here: its box says so, and playing it says why.
            pic.state = 'broken';
            changedSoon(pic.rel);
          } finally {
            handle.release();
          }
        } catch (error) {
          if (!disposed) fail(pic, error);
        }
      },
    });
  };

  const poster = (rel: string): PictureDraw => {
    if (disposed) return { kind: 'loading' };
    const pic = entry(rel, true);
    if (pic.state === 'idle' || (pic.state === 'retry' && now() >= pic.retryAt)) posterRead(pic);
    const shown = pic.levels.get(0);
    if (shown !== undefined) return { kind: 'image', image: shown.image, width: shown.width, height: shown.height };
    return stateDraw(pic);
  };

  const sendPoster = async (rel: string, sha: string): Promise<void> => {
    try {
      const handle = await cache.load(slug, rel);
      try {
        const canvas = await frameOf(handle.url);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
        if (blob === null || blob.type !== 'image/webp' || blob.size > BOARD_POSTER_BYTES_MAX || disposed) return;
        await putPoster(client, slug, rel, sha, new Uint8Array(await blob.arrayBuffer()));
      } finally {
        handle.release();
      }
    } catch {
      // A poster is a nicety: the board shows the video’s frame itself when the service has none.
    }
  };

  return {
    source: { picture, poster },
    onChange: (next) => {
      listener = next;
    },
    sendPoster,
    forget: (rel) => {
      const pic = pics.get(rel);
      if (pic === undefined) return;
      drop(pic);
      pics.delete(rel);
      changedSoon(rel);
    },
    rels: () => [...pics.keys()],
    animated: (rel) => pics.get(rel)?.handle?.facts.animated === true,
    bytes: () => total,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (frame !== 0) win.cancelAnimationFrame(frame);
      for (const pic of pics.values()) drop(pic);
      pics.clear();
      listener = null;
    },
  };
};
