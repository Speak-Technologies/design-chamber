// The pictures of a board export (documentation/specs/phase-4-whiteboard-technical.md AD-22): each file board.json
// names, read through `BoardFiles`, told apart by its bytes (never its name), and handed to the SVG writer either as a
// `data:` URL (the SVG file) or as an address served from memory to the offline browser (PNG and PDF), so a board full of
// large pictures never becomes one giant document. All pictures of one file are held within `bytesMax`: past it a picture's
// cached 2048 px preview is used when there is one, else it shows as a grey box and the notice says so. In the SVG file a
// picture is written once for every place it is shown, so there it counts against the cap that many times: a large photo
// placed five hundred times can't make a file no program could open (or a string this one could not hold).
// An SVG picture never goes into the SVG file as it is: the caller draws it to a PNG first (`svg-pictures.ts`).

import { BOARD_MEDIA_MIME, bytesSource, sniffMedia } from '../../../shared/board/media-sniff.ts';
import type { BoardFile } from '../../../shared/board/schema.ts';
import type { Scene, ScenePrim } from '../../../shared/board/scene/build.ts';
import { BOARD_MEDIA_BYTES_MAX, BOARD_PICTURE_BYTES_MAX } from '../../../shared/limits.ts';
import { DOCUMENT_ORIGIN } from '../../check/render.ts';
import type { BoardFiles } from './files.ts';
import type { Sheet } from './sheets.ts';

export type LeftOut = { missing: number; tooMuch: number; undrawn: number; noPoster: number; /** Data parts that were drawn but aren't in the file. */ parts: number };

export type LoadedPictures = {
  /** File rel to what the SVG writer puts in `href`. */
  assets: Map<string, string>;
  /** Pictures served from memory, by address (PNG and PDF); empty for the SVG file. */
  resources: Map<string, { mime: string; body: Buffer }>;
  leftOut: LeftOut;
};

type Size = { w: number; h: number };
/** An SVG picture to draw, and the largest size it is shown at, in board units (the whole picture, past any crop). */
export type SvgPicture = { rel: string; body: Buffer; size: Size };
/** Draws SVG pictures to PNG; one that could not be drawn is not in the answer. */
export type DrawSvgPictures = (pictures: readonly SvgPicture[]) => Promise<ReadonlyMap<string, () => Promise<Buffer>>>;

export type PictureOptions = {
  /** `served`: from memory at our own address; `inline`: as `data:` in the file. */
  as: 'served' | 'inline';
  bytesMax: number;
  stop: () => void;
  /** How an SVG picture gets into an SVG file (`inline`); without it, it is left out as not drawn. */
  drawSvg?: DrawSvgPictures;
  /** Data parts drawn by Design Chamber (parts.ts), by their name in the scene: never a file of the board. */
  parts?: ReadonlyMap<string, string>;
};

/** `snapshot`: an embed's own picture; without it the embed keeps its labelled box, so nothing is counted as left out. */
type Wanted = { rel: string; kind: 'image' | 'video' | 'snapshot'; uses: number; size: Size };

/** The files a scene shows, each once, in the order it draws them; `snapshots`: the picture of each embed, by item id. */
export const picturesOf = (scenes: readonly Scene[], snapshots: ReadonlyMap<string, string> = new Map()): Wanted[] => {
  const wanted = new Map<string, Wanted>();
  const add = (rel: string, kind: Wanted['kind'], size: Size): void => {
    const known = wanted.get(rel);
    if (known === undefined) {
      wanted.set(rel, { rel, kind, uses: 1, size });
      return;
    }
    known.uses += 1;
    known.size = { w: Math.max(known.size.w, size.w), h: Math.max(known.size.h, size.h) };
    if (known.kind === 'snapshot') known.kind = kind;
  };
  const visit = (prim: ScenePrim): void => {
    if (prim.kind === 'group-clip') prim.prims.forEach(visit);
    else if (prim.kind === 'image' || prim.kind === 'video-poster') {
      const crop = prim.kind === 'image' && prim.crop !== null && prim.crop.w > 0 && prim.crop.h > 0 ? prim.crop : { w: 1, h: 1 };
      add(prim.rel, prim.kind === 'image' ? 'image' : 'video', { w: Math.max(1, prim.w / crop.w), h: Math.max(1, prim.h / crop.h) });
    }
  };
  for (const scene of scenes) {
    for (const item of scene.items) {
      item.prims.forEach(visit);
      const snapshot = item.type === 'embed' ? snapshots.get(item.id) : undefined;
      if (snapshot !== undefined) add(snapshot, 'snapshot', { w: Math.max(1, item.box.w), h: Math.max(1, item.box.h) });
    }
  }
  return [...wanted.values()];
};

/**
 * Pictures and videos the scene draws as "not found" because their `src` can't be a file of the board (a web address,
 * a bare name, nothing): `picturesOf` never sees them, so they are counted here, each name once like a missing file.
 */
export const misnamedCount = (board: BoardFile, sheets: readonly Sheet[]): number => {
  const names = new Set<string>();
  for (const sheet of sheets) {
    const items = new Map(board.pages.find((page) => page.id === sheet.page)?.items.map((item) => [item.id, item]));
    for (const node of sheet.scene.items) {
      if ((node.type !== 'image' && node.type !== 'video') || node.prims.some((prim) => prim.kind === 'image' || prim.kind === 'video-poster')) continue;
      const src: unknown = items.get(node.id)?.src;
      names.add(typeof src === 'string' && src !== '' ? `src ${src}` : `item ${sheet.page} ${node.id}`);
    }
  }
  return names.size;
};

export const loadPictures = async (files: BoardFiles, wanted: readonly Wanted[], options: PictureOptions): Promise<LoadedPictures> => {
  const out: LoadedPictures = { assets: new Map(), resources: new Map(), leftOut: { missing: 0, tooMuch: 0, undrawn: 0, noPoster: 0, parts: 0 } };
  let held = 0;
  const keep = (rel: string, mime: string, body: Buffer, uses: number): boolean => {
    const cost = body.length * (options.as === 'inline' ? uses : 1);
    if (held + cost > options.bytesMax) return false;
    held += cost;
    if (options.as === 'inline') out.assets.set(rel, `data:${mime};base64,${body.toString('base64')}`);
    else {
      const address = `${DOCUMENT_ORIGIN}/board/${out.resources.size + 1}`;
      out.resources.set(address, { mime, body });
      out.assets.set(rel, address);
    }
    return true;
  };
  /** The picture, else its cached smaller copy; false when neither fits. */
  const keepOrSmaller = async (rel: string, mime: string, body: Buffer, uses: number): Promise<boolean> => {
    if (keep(rel, mime, body, uses)) return true;
    const sha = await files.sha(rel);
    const smaller = sha === null ? null : await files.preview(sha, '2048');
    return smaller !== null && keep(rel, BOARD_MEDIA_MIME.webp, smaller, uses);
  };
  const vectors: (SvgPicture & { uses: number; leftOut: LeftOut; part: boolean })[] = [];
  let vectorBytes = 0;
  for (const { rel, kind, uses, size } of wanted) {
    options.stop();
    const part = options.parts?.get(rel);
    if (part !== undefined) {
      const body = Buffer.from(part, 'utf8');
      if (options.as === 'inline') vectors.push({ rel, body, size, uses, leftOut: out.leftOut, part: true });
      else if (!keep(rel, BOARD_MEDIA_MIME.svg, body, uses)) out.leftOut.parts += 1;
      continue;
    }
    if (kind === 'video') {
      const sha = await files.sha(rel);
      const poster = sha === null ? null : await files.preview(sha, 'poster');
      if (sha === null) out.leftOut.missing += 1;
      else if (poster === null) out.leftOut.noPoster += 1;
      else if (!keep(rel, BOARD_MEDIA_MIME.webp, poster, uses)) out.leftOut.tooMuch += 1;
      continue;
    }
    const leftOut = kind === 'snapshot' ? { missing: 0, tooMuch: 0, undrawn: 0, noPoster: 0, parts: 0 } : out.leftOut;
    const read = await files.read(rel, BOARD_PICTURE_BYTES_MAX);
    if (read.kind !== 'ok') {
      if (read.kind === 'too-large') leftOut.tooMuch += 1;
      else leftOut.missing += 1;
      continue;
    }
    const sniff = await sniffMedia(bytesSource(read.bytes), rel);
    if (!sniff.ok || sniff.facts.kind !== 'picture') {
      leftOut.missing += 1;
      continue;
    }
    const { type } = sniff.facts;
    if (type === 'svg' && options.as === 'inline') {
      // All held at once while they are drawn, so capped together as the browser's pictures are.
      if (vectorBytes + read.bytes.length > BOARD_MEDIA_BYTES_MAX) leftOut.tooMuch += 1;
      else {
        vectorBytes += read.bytes.length;
        vectors.push({ rel, body: read.bytes, size, uses, leftOut, part: false });
      }
      continue;
    }
    if (!(await keepOrSmaller(rel, BOARD_MEDIA_MIME[type], read.bytes, uses))) leftOut.tooMuch += 1;
  }
  if (vectors.length === 0) return out;
  const drawn = await options.drawSvg?.(vectors);
  for (const { rel, uses, leftOut, part } of vectors) {
    options.stop();
    const png = await drawn?.get(rel)?.();
    if (part) {
      if (png === undefined || !keep(rel, BOARD_MEDIA_MIME.png, png, uses)) leftOut.parts += 1;
    } else if (png === undefined) leftOut.undrawn += 1;
    else if (!(await keepOrSmaller(rel, BOARD_MEDIA_MIME.png, png, uses))) leftOut.tooMuch += 1;
  }
  return out;
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** What the notice says about pictures that show as a grey box. */
export const leftOutNotes = (leftOut: LeftOut): string[] => {
  const notes: string[] = [];
  if (leftOut.missing > 0) notes.push(`${count(leftOut.missing, "picture or video couldn't be read, so it shows", "pictures or videos couldn't be read, so they show")} as a grey box. Run Check to see which.`);
  if (leftOut.tooMuch > 0) notes.push(`${count(leftOut.tooMuch, 'picture was too large for this file, so it shows', 'pictures were too large for this file, so they show')} as a grey box.`);
  if (leftOut.undrawn > 0) notes.push(`${count(leftOut.undrawn, "SVG picture couldn't be drawn, so it shows", "SVG pictures couldn't be drawn, so they show")} as a grey box.`);
  if (leftOut.parts > 0) notes.push(`${count(leftOut.parts, "data part couldn't be put in this file, so it shows", "data parts couldn't be put in this file, so they show")} as a grey box.`);
  if (leftOut.noPoster > 0) notes.push(`${count(leftOut.noPoster, 'video has no still picture yet, so it shows', 'videos have no still picture yet, so they show')} as a grey box. Open the board once, then export again.`);
  return notes;
};
