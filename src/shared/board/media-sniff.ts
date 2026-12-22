// What a whiteboard picture or video really is, read from its bytes (documentation/specs/phase-4-whiteboard-technical.md
// AD-12 "Content checks", §12 item 5). Pure and bounded, shared by the service (an upload's finish, a copy, a read)
// and the guest (the fake service, and the type of the Blob the editor makes), so both decide the same way.
//
// The file NAME never decides anything here: a PNG called photo.jpg is a PNG, an HTML file called photo.png is
// refused. Each type is recognised by its magic bytes and then read far enough to know its pixel size or its length
// and codec, from headers only:
//   - PNG (IHDR; APNG by an `acTL` chunk before the first IDAT), JPEG (the SOF marker), WebP (VP8, VP8L, VP8X with
//     its animation flag), GIF (a bounded block walk: at least one frame, frames counted), AVIF (the `ispe` box);
//   - SVG: UTF-8 text whose first element is `<svg`, at most 5 MB, and only ever shown as a picture;
//   - MP4: a box walk over headers (at most `BOX_WALK_MAX` boxes, `moov` found by seeking past `mdat`), the
//     length from `mvhd`, every track's `mdhd` and the video track's `stts` sum (the longest wins, so a file whose
//     header claims less than its samples is measured by its samples), the codec from `stsd` (H.264, AV1, VP9);
//   - WebM: the EBML header with DocType `webm`, Segment Info's length, every Cluster's timestamp (the latest wins),
//     and the tracks' CodecID.
// Caps come from limits.ts: 50 MP a picture, 8 MP a frame of an animated one, 600 s a video. HEIC is refused (Chromium
// does not show it, WB §23 A6). A video whose length can't be read (a recording from Chrome's MediaRecorder: no
// Duration, a Segment and Clusters of unknown size; an MP4 whose `mvhd` says 0 or "not known", fragmented without
// `mehd`) is accepted with `seconds: null`, up to the byte cap only (owner decision, WB spec "Limits"). Every length a
// header, a cluster or the samples do say is a floor, so a file known to run past 600 s is still refused.
//
// Nothing here decodes pixels or frames, follows a reference, or runs anything a file holds.

import {
  BOARD_ANIMATED_PIXELS_MAX,
  BOARD_PICTURE_BYTES_MAX,
  BOARD_PICTURE_PIXELS_MAX,
  BOARD_SVG_PICTURE_BYTES_MAX,
  BOARD_VIDEO_BYTES_MAX,
  BOARD_VIDEO_SECONDS_MAX,
} from '../limits.ts';
import { stripDisplayControls } from '../display-text.ts';

export type BoardMediaType = 'png' | 'jpeg' | 'webp' | 'gif' | 'avif' | 'svg' | 'mp4' | 'webm';
export type BoardMediaKind = 'picture' | 'video';

/** Read access to the bytes of one file: `read` answers at most `length` bytes from `offset` (fewer at the end). */
export type MediaByteSource = { readonly size: number; read(offset: number, length: number): Promise<Uint8Array> };

export type MediaFacts = {
  kind: BoardMediaKind;
  type: BoardMediaType;
  width: number | null;
  height: number | null;
  seconds: number | null;
  codec: string | null;
  /** More than one frame (an animated GIF, APNG, WebP or AVIF sequence). */
  animated: boolean;
};

export type MediaSniff = { ok: true; facts: MediaFacts } | { ok: false; reason: string };

/** The data URL and Blob type of each sniffed type: an image or video type, never a document or a script. */
export const BOARD_MEDIA_MIME: Readonly<Record<BoardMediaType, string>> = Object.freeze({
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
});

/** The extension a file of this type is saved with (the name the user gave keeps its stem only). */
export const BOARD_MEDIA_EXTENSION: Readonly<Record<BoardMediaType, string>> = Object.freeze({
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
  gif: 'gif',
  avif: 'avif',
  svg: 'svg',
  mp4: 'mp4',
  webm: 'webm',
});

export const kindOfMediaType = (type: BoardMediaType): BoardMediaKind => (type === 'mp4' || type === 'webm' ? 'video' : 'picture');

/** Extensions that name a picture or a video (to refuse an oversized picture before any byte, and to find media in versions). */
const PICTURE_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'apng', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'avif', 'svg']);
const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set(['mp4', 'm4v', 'mov', 'webm']);
const HEIC_EXTENSIONS: ReadonlySet<string> = new Set(['heic', 'heif', 'hif']);

const extensionOf = (name: string): string => {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

/** What the name suggests (a hint for an early refusal and for versions; the content decides what is kept). */
export const mediaKindByName = (name: string): BoardMediaKind | 'svg' | 'heic' | null => {
  const extension = extensionOf(name);
  if (extension === 'svg') return 'svg';
  if (PICTURE_EXTENSIONS.has(extension)) return 'picture';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  if (HEIC_EXTENSIONS.has(extension)) return 'heic';
  return null;
};

// ---- sentences (WB spec "Pictures and video", §11) ----

/** A file name as a sentence shows it: the base name, no control or bidi character, at most 80 characters. */
export const mediaDisplayName = (name: string): string => {
  const base = stripDisplayControls(name.split(/[\\/]/).at(-1) ?? '').trim();
  const shown = base === '' ? 'This file' : base;
  return shown.length > 80 ? `${shown.slice(0, 79)}…` : shown;
};

const MB = 1024 * 1024;
const megapixels = (pixels: number): string => String(Math.round(pixels / 1_000_000));

export const mediaSentences = {
  notMedia: (name: string): string => `${mediaDisplayName(name)} isn't a picture or video Design Chamber can show. Use PNG, JPEG, WebP, GIF, AVIF, SVG, MP4 or WebM.`,
  heic: (name: string): string => `${mediaDisplayName(name)} isn't a picture Design Chamber can show. Save it as JPEG or PNG first.`,
  pictureBytes: (name: string): string => `${mediaDisplayName(name)} is too large. Pictures can be up to ${BOARD_PICTURE_BYTES_MAX / MB} MB.`,
  svgBytes: (name: string): string => `${mediaDisplayName(name)} is too large. SVG pictures can be up to ${BOARD_SVG_PICTURE_BYTES_MAX / MB} MB.`,
  videoBytes: (name: string): string => `${mediaDisplayName(name)} is too large. Videos can be up to ${BOARD_VIDEO_BYTES_MAX / MB} MB.`,
  pixels: (name: string, width: number, height: number): string =>
    `${mediaDisplayName(name)} is too large: ${width} × ${height} pixels. Pictures can be up to ${megapixels(BOARD_PICTURE_PIXELS_MAX)} megapixels.`,
  animatedPixels: (name: string, width: number, height: number): string =>
    `${mediaDisplayName(name)} is too large: ${width} × ${height} pixels. Moving pictures can be up to ${megapixels(BOARD_ANIMATED_PIXELS_MAX)} megapixels.`,
  tooLong: (name: string, seconds: number): string =>
    `${mediaDisplayName(name)} is too long (${Math.ceil(seconds / 60)} minutes). Videos can be up to ${BOARD_VIDEO_SECONDS_MAX / 60} minutes.`,
  codec: (name: string, codec: string): string =>
    `${mediaDisplayName(name)} uses a video format Design Chamber can't play (${codec}). Save it as MP4 (H.264) or WebM first.`,
  damaged: (name: string): string => `${mediaDisplayName(name)} looks damaged, so it wasn't added.`,
} as const;

// ---- byte helpers ----

const u16be = (b: Uint8Array, at: number): number => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u32be = (b: Uint8Array, at: number): number => ((b[at] ?? 0) * 0x1000000 + (((b[at + 1] ?? 0) << 16) | ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0))) >>> 0;
const u16le = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16);
/** A 64-bit big-endian whole number, or null when it does not fit a safe integer. */
const u64be = (b: Uint8Array, at: number): number | null => {
  const high = u32be(b, at);
  const low = u32be(b, at + 4);
  if (high >= 0x200000) return null;
  return high * 0x100000000 + low;
};
const ascii = (b: Uint8Array, at: number, length: number): string => {
  let out = '';
  for (let n = 0; n < length; n += 1) out += String.fromCharCode(b[at + n] ?? 0);
  return out;
};
const startsWith = (b: Uint8Array, signature: readonly number[], at = 0): boolean => b.length >= at + signature.length && signature.every((byte, n) => b[at + n] === byte);

/** Reads exactly `length` bytes at `offset`, or null when the file ends first. */
const readExact = async (source: MediaByteSource, offset: number, length: number): Promise<Uint8Array | null> => {
  if (offset < 0 || length < 0 || offset + length > source.size) return null;
  const bytes = await source.read(offset, length);
  return bytes.length === length ? bytes : null;
};

/** Head bytes every type is told apart by. */
const HEAD_BYTES = 64;
/** Boxes or elements one MP4 or WebM walk looks at, and segments one JPEG walk looks at. */
export const BOX_WALK_MAX = 2_000;
/** Bytes of a WebM Info or Tracks element read whole (each is a few hundred bytes in practice). */
const EBML_MASTER_READ_MAX = 256 * 1024;
/** `stts` entries summed per track (8 bytes each); past it the samples are not measured and the length is unknown. */
const STTS_ENTRIES_MAX = 200_000;
/** Steps of one GIF block walk. */
const GIF_STEPS_MAX = 5_000_000;

// ---- pictures ----

type PictureHead = { type: BoardMediaType; width: number; height: number; animated: boolean } | { refused: string } | null;

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const sniffPng = async (source: MediaByteSource, name: string): Promise<PictureHead> => {
  const ihdr = await readExact(source, 8, 25);
  if (ihdr === null || u32be(ihdr, 0) !== 13 || ascii(ihdr, 4, 4) !== 'IHDR') return { refused: mediaSentences.damaged(name) };
  const width = u32be(ihdr, 8);
  const height = u32be(ihdr, 12);
  // APNG: an `acTL` chunk before the first IDAT. Chunk headers only, bounded.
  let animated = false;
  let at = 8 + 25;
  for (let step = 0; step < BOX_WALK_MAX; step += 1) {
    const head = await readExact(source, at, 8);
    if (head === null) break;
    const kind = ascii(head, 4, 4);
    if (kind === 'acTL') animated = true;
    if (kind === 'IDAT' || kind === 'IEND') break;
    at += 12 + u32be(head, 0);
  }
  return { type: 'png', width, height, animated };
};

/** SOF markers carry the frame size; the others are skipped by their length. */
const isSof = (marker: number): boolean => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

const sniffJpeg = async (source: MediaByteSource, name: string): Promise<PictureHead> => {
  let at = 2;
  for (let step = 0; step < BOX_WALK_MAX; step += 1) {
    const head = await readExact(source, at, 4);
    if (head === null || head[0] !== 0xff) return { refused: mediaSentences.damaged(name) };
    const marker = head[1] ?? 0;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      at += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break; // end, or the scan started before a frame header
    const length = u16be(head, 2);
    if (length < 2) return { refused: mediaSentences.damaged(name) };
    if (isSof(marker)) {
      const sof = await readExact(source, at + 4, 5);
      if (sof === null) return { refused: mediaSentences.damaged(name) };
      return { type: 'jpeg', width: u16be(sof, 3), height: u16be(sof, 1), animated: false };
    }
    at += 2 + length;
  }
  return { refused: mediaSentences.damaged(name) };
};

const sniffWebp = async (source: MediaByteSource, name: string): Promise<PictureHead> => {
  // The chunk header (8) and the first bytes of its data: VP8 needs 10, VP8L 5, VP8X 10.
  const head = await readExact(source, 12, Math.min(18, source.size - 12));
  if (head === null || head.length < 13) return { refused: mediaSentences.damaged(name) };
  const chunk = ascii(head, 0, 4);
  if (chunk !== 'VP8L' && head.length < 18) return { refused: mediaSentences.damaged(name) };
  if (chunk === 'VP8 ') {
    // Frame tag (3 bytes), start code 9d 01 2a, then 14-bit width and height.
    if (!startsWith(head, [0x9d, 0x01, 0x2a], 11)) return { refused: mediaSentences.damaged(name) };
    return { type: 'webp', width: u16le(head, 14) & 0x3fff, height: u16le(head, 16) & 0x3fff, animated: false };
  }
  if (chunk === 'VP8L') {
    if (head[8] !== 0x2f) return { refused: mediaSentences.damaged(name) };
    const b1 = head[10] ?? 0;
    const b2 = head[11] ?? 0;
    const b3 = head[12] ?? 0;
    const width = 1 + ((head[9] ?? 0) | ((b1 & 0x3f) << 8));
    const height = 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
    return { type: 'webp', width, height, animated: false };
  }
  if (chunk === 'VP8X') {
    const flags = head[8] ?? 0;
    return { type: 'webp', width: 1 + u24le(head, 12), height: 1 + u24le(head, 15), animated: (flags & 0x02) !== 0 };
  }
  return { refused: mediaSentences.damaged(name) };
};

/**
 * GIF: the logical screen, then a bounded walk over its blocks (extensions and image descriptors, each followed by
 * sub-blocks) to the trailer. It must hold at least one frame; more than one is a moving picture. The whole file is
 * read once (a picture is at most 20 MB).
 */
const sniffGif = async (source: MediaByteSource, name: string): Promise<PictureHead> => {
  if (source.size > BOARD_PICTURE_BYTES_MAX) return { refused: mediaSentences.pictureBytes(name) };
  const b = await readExact(source, 0, source.size);
  if (b === null || b.length < 13) return { refused: mediaSentences.damaged(name) };
  const width = u16le(b, 6);
  const height = u16le(b, 8);
  const packed = b[10] ?? 0;
  let at = 13 + ((packed & 0x80) !== 0 ? 3 * 2 ** ((packed & 0x07) + 1) : 0);
  let frames = 0;
  let steps = 0;
  const skipSubBlocks = (): boolean => {
    for (;;) {
      if (at >= b.length || (steps += 1) > GIF_STEPS_MAX) return false;
      const size = b[at] ?? 0;
      at += 1 + size;
      if (size === 0) return true;
    }
  };
  for (;;) {
    if (at >= b.length || (steps += 1) > GIF_STEPS_MAX) return { refused: mediaSentences.damaged(name) };
    const block = b[at];
    if (block === 0x3b) break; // trailer
    if (block === 0x21) {
      at += 2; // introducer and label
      if (!skipSubBlocks()) return { refused: mediaSentences.damaged(name) };
    } else if (block === 0x2c) {
      if (at + 10 > b.length) return { refused: mediaSentences.damaged(name) };
      const local = b[at + 9] ?? 0;
      at += 10 + ((local & 0x80) !== 0 ? 3 * 2 ** ((local & 0x07) + 1) : 0);
      at += 1; // LZW minimum code size
      if (!skipSubBlocks()) return { refused: mediaSentences.damaged(name) };
      frames += 1;
    } else {
      return { refused: mediaSentences.damaged(name) };
    }
  }
  if (frames === 0) return { refused: mediaSentences.damaged(name) };
  return { type: 'gif', width, height, animated: frames > 1 };
};

// ---- ISO boxes (AVIF, HEIC, MP4) ----

type Box = { type: string; start: number; content: number; end: number };

/** The box at `at`, inside `[at, limit)`; null when its header is cut off or its size does not fit. */
const boxAt = async (source: MediaByteSource, at: number, limit: number): Promise<Box | null> => {
  const head = await readExact(source, at, Math.min(16, limit - at));
  if (head === null || head.length < 8) return null;
  let size = u32be(head, 0);
  const type = ascii(head, 4, 4);
  let content = at + 8;
  if (size === 1) {
    if (head.length < 16) return null;
    const large = u64be(head, 8);
    if (large === null) return null;
    size = large;
    content = at + 16;
  } else if (size === 0) {
    size = limit - at;
  }
  if (size < content - at || at + size > limit) return null;
  return { type, start: at, content, end: at + size };
};

/** The boxes directly inside `[from, to)`, counting each against `budget`. */
const childBoxes = async (source: MediaByteSource, from: number, to: number, budget: { left: number }): Promise<Box[] | null> => {
  const boxes: Box[] = [];
  let at = from;
  while (at < to) {
    if ((budget.left -= 1) < 0) return null;
    const box = await boxAt(source, at, to);
    if (box === null) return null;
    boxes.push(box);
    at = box.end;
  }
  return boxes;
};

const findBox = (boxes: readonly Box[] | null, type: string): Box | undefined => boxes?.find((box) => box.type === type);

const ftypBrands = async (source: MediaByteSource, box: Box): Promise<string[]> => {
  const length = Math.min(box.end - box.content, 4 * 64);
  const bytes = await readExact(source, box.content, length);
  if (bytes === null || bytes.length < 8) return [];
  const brands = [ascii(bytes, 0, 4)];
  for (let at = 8; at + 4 <= bytes.length; at += 4) brands.push(ascii(bytes, at, 4));
  return brands;
};

const HEIF_BRANDS: ReadonlySet<string> = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1']);
const AVIF_BRANDS: ReadonlySet<string> = new Set(['avif', 'avis']);

/** AVIF: the largest `ispe` (image spatial extents) in `meta/iprp/ipco`. */
const sniffAvif = async (source: MediaByteSource, name: string, top: readonly Box[], animated: boolean, budget: { left: number }): Promise<PictureHead> => {
  const meta = findBox(top, 'meta');
  if (meta === undefined) return { refused: mediaSentences.damaged(name) };
  // `meta` is a full box: 4 bytes of version and flags before its children.
  const iprp = findBox(await childBoxes(source, meta.content + 4, meta.end, budget), 'iprp');
  const ipco = iprp === undefined ? undefined : findBox(await childBoxes(source, iprp.content, iprp.end, budget), 'ipco');
  const props = ipco === undefined ? null : await childBoxes(source, ipco.content, ipco.end, budget);
  let width = 0;
  let height = 0;
  for (const box of props ?? []) {
    if (box.type !== 'ispe') continue;
    const bytes = await readExact(source, box.content, 12);
    if (bytes === null) continue;
    const w = u32be(bytes, 4);
    const h = u32be(bytes, 8);
    if (w * h > width * height) {
      width = w;
      height = h;
    }
  }
  if (width === 0 || height === 0) return { refused: mediaSentences.damaged(name) };
  return { type: 'avif', width, height, animated };
};

/**
 * `mvhd` or `mdhd`: [timescale, duration], or null when unreadable. The duration is 0 when it isn't known: all ones
 * (ISO 14496-12 "indeterminate", 0xFFFFFFFF in a version 0 header) or past what a number holds exactly.
 */
const timing = async (source: MediaByteSource, box: Box): Promise<[number, number] | null> => {
  const bytes = await readExact(source, box.content, Math.min(32, box.end - box.content));
  if (bytes === null || bytes.length < 20) return null;
  if (bytes[0] === 1) {
    if (bytes.length < 32) return null;
    return [u32be(bytes, 20), u64be(bytes, 24) ?? 0];
  }
  const duration = u32be(bytes, 16);
  return [u32be(bytes, 12), duration === 0xffffffff ? 0 : duration];
};

/**
 * What a video says of its length: `floor` is the longest length any header, cluster or sample table states (0: none),
 * `whole` whether that is the whole length. Known (`whole` and a floor) is the length; a floor already past the cap is
 * the length too (refused by `capVideo`); anything else is unknown, null.
 */
const lengthOf = (floor: number, whole: boolean): number | null => (floor > BOARD_VIDEO_SECONDS_MAX || (whole && floor > 0) ? floor : null);

/** The MP4 codecs a board plays: the WebM list's H.264, AV1 and VP9 (Chrome's MediaRecorder writes VP9 for `video/mp4`). */
const VIDEO_CODECS: Readonly<Record<string, string>> = { avc1: 'avc1', avc3: 'avc1', av01: 'av01', vp09: 'vp09' };
const CODEC_NAMES: Readonly<Record<string, string>> = { hvc1: 'HEVC', hev1: 'HEVC', mp4v: 'MPEG-4 Part 2', apcn: 'ProRes', apch: 'ProRes' };

const sniffMp4 = async (source: MediaByteSource, name: string, top: readonly Box[], budget: { left: number }): Promise<MediaSniff> => {
  const moov = findBox(top, 'moov');
  if (moov === undefined) return { ok: false, reason: mediaSentences.damaged(name) };
  const inMoov = await childBoxes(source, moov.content, moov.end, budget);
  if (inMoov === null) return { ok: false, reason: mediaSentences.damaged(name) };
  let seconds = 0;
  let whole = true;
  const mvhd = findBox(inMoov, 'mvhd');
  const movie = mvhd === undefined ? null : await timing(source, mvhd);
  if (movie !== null && movie[0] > 0) seconds = Math.max(seconds, movie[1] / movie[0]);
  // A fragmented file says its length in `mvex/mehd` (in the movie's timescale); without it the rest of the length is
  // in fragments not read here (Chrome's MediaRecorder writes none): unknown.
  const mvex = findBox(inMoov, 'mvex');
  if (mvex !== undefined) {
    const mehd = findBox(await childBoxes(source, mvex.content, mvex.end, budget), 'mehd');
    const bytes = mehd === undefined ? null : await readExact(source, mehd.content, Math.min(12, mehd.end - mehd.content));
    const fragment = bytes === null || bytes.length < 8 ? null : bytes[0] === 1 ? (bytes.length < 12 ? null : u64be(bytes, 4)) : u32be(bytes, 4);
    if (fragment === null || movie === null || movie[0] === 0 || fragment === 0 || fragment === 0xffffffff) whole = false;
    else seconds = Math.max(seconds, fragment / movie[0]);
  }
  let codec: string | null = null;
  let refusedCodec: string | null = null;
  let width: number | null = null;
  let height: number | null = null;
  for (const trak of inMoov.filter((box) => box.type === 'trak')) {
    const inTrak = await childBoxes(source, trak.content, trak.end, budget);
    const mdia = findBox(inTrak, 'mdia');
    const inMdia = mdia === undefined ? null : await childBoxes(source, mdia.content, mdia.end, budget);
    if (inMdia === null) return { ok: false, reason: mediaSentences.damaged(name) };
    const mdhd = findBox(inMdia, 'mdhd');
    const track = mdhd === undefined ? null : await timing(source, mdhd);
    if (track !== null && track[0] > 0) seconds = Math.max(seconds, track[1] / track[0]);
    const hdlr = findBox(inMdia, 'hdlr');
    const handler = hdlr === undefined ? null : await readExact(source, hdlr.content + 8, 4);
    if (handler === null || ascii(handler, 0, 4) !== 'vide') continue;
    const minf = findBox(inMdia, 'minf');
    const stbl = minf === undefined ? undefined : findBox(await childBoxes(source, minf.content, minf.end, budget), 'stbl');
    const inStbl = stbl === undefined ? null : await childBoxes(source, stbl.content, stbl.end, budget);
    const stsd = findBox(inStbl, 'stsd');
    // stsd: version and flags (4), entry count (4), then the first entry: size (4), format (4), 6 reserved, 2
    // data reference index, 16 pre-defined and reserved, then width and height (2 each).
    const entry = stsd === undefined ? null : await readExact(source, stsd.content, Math.min(44, stsd.end - stsd.content));
    if (entry === null || entry.length < 16) return { ok: false, reason: mediaSentences.damaged(name) };
    const format = ascii(entry, 12, 4);
    const known = Object.hasOwn(VIDEO_CODECS, format) ? VIDEO_CODECS[format] : undefined;
    if (known === undefined) refusedCodec = (Object.hasOwn(CODEC_NAMES, format) ? CODEC_NAMES[format] : undefined) ?? format.replace(/[^\x20-\x7e]/g, '?');
    else {
      codec = known;
      if (entry.length >= 44) {
        width = u16be(entry, 40);
        height = u16be(entry, 42);
      }
    }
    // The samples' own length: a header that claims less than its samples is measured by the samples.
    const stts = findBox(inStbl, 'stts');
    if (stts !== undefined && track !== null && track[0] > 0) {
      const head = await readExact(source, stts.content, 8);
      const count = head === null ? 0 : u32be(head, 4);
      if (stts.content + 8 + count * 8 > stts.end) return { ok: false, reason: mediaSentences.damaged(name) };
      // Too many entries to sum: the samples can't be measured, so the length is not known for sure.
      if (count > STTS_ENTRIES_MAX) {
        whole = false;
        continue;
      }
      const table = count === 0 ? new Uint8Array(0) : await readExact(source, stts.content + 8, count * 8);
      if (table === null) return { ok: false, reason: mediaSentences.damaged(name) };
      let units = 0;
      for (let at = 0; at < table.length; at += 8) units += u32be(table, at) * u32be(table, at + 4);
      seconds = Math.max(seconds, units / track[0]);
    }
  }
  if (codec === null) return { ok: false, reason: refusedCodec === null ? mediaSentences.notMedia(name) : mediaSentences.codec(name, refusedCodec) };
  if (refusedCodec !== null) return { ok: false, reason: mediaSentences.codec(name, refusedCodec) };
  return { ok: true, facts: { kind: 'video', type: 'mp4', width, height, seconds: lengthOf(seconds, whole), codec, animated: false } };
};

// ---- WebM (EBML) ----

type Ebml = { id: number; size: number | null; content: number; end: number | null };

/** One EBML element header at `at`: its id (marker kept), its size (null = unknown), where its content starts. */
const ebmlAt = async (source: MediaByteSource, at: number, limit: number): Promise<Ebml | null> => {
  const head = await readExact(source, at, Math.min(12, limit - at));
  if (head === null || head.length < 2) return null;
  const first = head[0] ?? 0;
  const idLength = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
  if (idLength === 0 || head.length < idLength + 1) return null;
  let id = 0;
  for (let n = 0; n < idLength; n += 1) id = id * 256 + (head[n] ?? 0);
  const sizeFirst = head[idLength] ?? 0;
  let sizeLength = 0;
  for (let mask = 0x80; mask > 0 && sizeLength < 8; mask >>= 1) {
    sizeLength += 1;
    if ((sizeFirst & mask) !== 0) break;
  }
  if ((sizeFirst & (0x100 >> sizeLength)) === 0 || head.length < idLength + sizeLength) return null;
  let size = sizeFirst & ((0x100 >> sizeLength) - 1);
  let allOnes = size === (0x100 >> sizeLength) - 1;
  for (let n = 1; n < sizeLength; n += 1) {
    const byte = head[idLength + n] ?? 0;
    if (byte !== 0xff) allOnes = false;
    size = size * 256 + byte;
  }
  const content = at + idLength + sizeLength;
  if (allOnes) return { id, size: null, content, end: null };
  if (!Number.isSafeInteger(size) || content + size > limit) return null;
  return { id, size, content, end: content + size };
};

const EBML_HEADER = 0x1a45dfa3;
const EBML_DOCTYPE = 0x4282;
const SEGMENT = 0x18538067;
const INFO = 0x1549a966;
const TIMESTAMP_SCALE = 0x2ad7b1;
const DURATION = 0x4489;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const TRACK_TYPE = 0x83;
const CODEC_ID = 0x86;
const CLUSTER = 0x1f43b675;
const CLUSTER_TIMESTAMP = 0xe7;
const PIXEL_WIDTH = 0xb0;
const PIXEL_HEIGHT = 0xba;
const VIDEO = 0xe0;

const uintOf = (bytes: Uint8Array): number => bytes.reduce((sum, byte) => sum * 256 + byte, 0);
const floatOf = (bytes: Uint8Array): number | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length === 4) return view.getFloat32(0);
  if (bytes.length === 8) return view.getFloat64(0);
  return null;
};

/** The children of an EBML master held whole in `bytes` (Info, Tracks: small). */
const ebmlChildren = (bytes: Uint8Array): { id: number; data: Uint8Array }[] | null => {
  const out: { id: number; data: Uint8Array }[] = [];
  let at = 0;
  let steps = 0;
  while (at < bytes.length) {
    if ((steps += 1) > BOX_WALK_MAX) return null;
    const first = bytes[at] ?? 0;
    const idLength = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
    if (idLength === 0 || at + idLength >= bytes.length) return null;
    let id = 0;
    for (let n = 0; n < idLength; n += 1) id = id * 256 + (bytes[at + n] ?? 0);
    const sizeFirst = bytes[at + idLength] ?? 0;
    let sizeLength = 0;
    for (let mask = 0x80; mask > 0 && sizeLength < 8; mask >>= 1) {
      sizeLength += 1;
      if ((sizeFirst & mask) !== 0) break;
    }
    if ((sizeFirst & (0x100 >> sizeLength)) === 0) return null;
    let size = sizeFirst & ((0x100 >> sizeLength) - 1);
    for (let n = 1; n < sizeLength; n += 1) size = size * 256 + (bytes[at + idLength + n] ?? 0);
    const content = at + idLength + sizeLength;
    if (content + size > bytes.length) return null;
    out.push({ id, data: bytes.subarray(content, content + size) });
    at = content + size;
  }
  return out;
};

const WEBM_CODECS: ReadonlySet<string> = new Set(['V_VP8', 'V_VP9', 'V_AV1']);

const sniffWebm = async (source: MediaByteSource, name: string): Promise<MediaSniff> => {
  const header = await ebmlAt(source, 0, source.size);
  if (header === null || header.id !== EBML_HEADER || header.end === null || header.end - header.content > 4096) return { ok: false, reason: mediaSentences.damaged(name) };
  const headerBytes = await readExact(source, header.content, header.end - header.content);
  const docType = (ebmlChildren(headerBytes ?? new Uint8Array(0)) ?? []).find((child) => child.id === EBML_DOCTYPE);
  if (docType === undefined || new TextDecoder().decode(docType.data).replace(/\0+$/, '') !== 'webm') return { ok: false, reason: mediaSentences.notMedia(name) };
  const segment = await ebmlAt(source, header.end, source.size);
  if (segment === null || segment.id !== SEGMENT) return { ok: false, reason: mediaSentences.damaged(name) };
  const segmentEnd = segment.end ?? source.size;
  let scale = 1_000_000;
  let duration: number | null = null;
  let latestCluster = 0;
  let codec: string | null = null;
  let refusedCodec: string | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let at = segment.content;
  for (let steps = 0; at < segmentEnd; steps += 1) {
    if (steps > BOX_WALK_MAX) break;
    const element = await ebmlAt(source, at, segmentEnd);
    if (element === null) return { ok: false, reason: mediaSentences.damaged(name) };
    if (element.id === INFO || element.id === TRACKS) {
      if (element.end === null || element.end - element.content > EBML_MASTER_READ_MAX) return { ok: false, reason: mediaSentences.damaged(name) };
      const bytes = await readExact(source, element.content, element.end - element.content);
      const children = bytes === null ? null : ebmlChildren(bytes);
      if (children === null) return { ok: false, reason: mediaSentences.damaged(name) };
      if (element.id === INFO) {
        for (const child of children) {
          if (child.id === TIMESTAMP_SCALE && child.data.length >= 1 && child.data.length <= 8) scale = uintOf(child.data);
          if (child.id === DURATION) duration = floatOf(child.data);
        }
      } else {
        for (const entry of children.filter((child) => child.id === TRACK_ENTRY)) {
          const fields = ebmlChildren(entry.data);
          if (fields === null) return { ok: false, reason: mediaSentences.damaged(name) };
          const type = fields.find((field) => field.id === TRACK_TYPE);
          if (type === undefined || uintOf(type.data) !== 1) continue;
          const id = fields.find((field) => field.id === CODEC_ID);
          const codecId = id === undefined ? '' : new TextDecoder().decode(id.data).replace(/\0+$/, '');
          if (WEBM_CODECS.has(codecId)) {
            codec = codecId;
            const video = fields.find((field) => field.id === VIDEO);
            const dims = video === undefined ? null : ebmlChildren(video.data);
            const w = dims?.find((field) => field.id === PIXEL_WIDTH);
            const h = dims?.find((field) => field.id === PIXEL_HEIGHT);
            if (w !== undefined && h !== undefined) {
              width = uintOf(w.data);
              height = uintOf(h.data);
            }
          } else refusedCodec = codecId.replace(/[^\x20-\x7e]/g, '?').slice(0, 24) || 'unknown';
        }
      }
    }
    if (element.id === CLUSTER) {
      // A cluster's timestamp is its first child in practice; read only that header.
      const first = await ebmlAt(source, element.content, element.end ?? segmentEnd);
      if (first !== null && first.id === CLUSTER_TIMESTAMP && first.size !== null && first.size >= 1 && first.size <= 8) {
        const bytes = await readExact(source, first.content, first.size);
        if (bytes !== null) latestCluster = Math.max(latestCluster, uintOf(bytes));
      }
    }
    // An element of unknown size (a live recording's cluster) can't be stepped over: the walk ends there.
    if (element.end === null) break;
    at = element.end;
  }
  if (codec === null) return { ok: false, reason: refusedCodec === null ? mediaSentences.notMedia(name) : mediaSentences.codec(name, refusedCodec) };
  if (refusedCodec !== null) return { ok: false, reason: mediaSentences.codec(name, refusedCodec) };
  // TimestampScale 0 makes every time in the file meaningless.
  if (scale <= 0) return { ok: false, reason: mediaSentences.damaged(name) };
  // No Duration, or 0, NaN, Infinity (a recording from Chrome's MediaRecorder): the length is unknown, and the latest
  // cluster read (the walk ends at the first one of unknown size) is a floor only.
  const said = duration !== null && Number.isFinite(duration) && duration > 0 ? duration : null;
  const seconds = Math.max(said ?? 0, latestCluster) * (scale / 1e9);
  if (!Number.isFinite(seconds)) return { ok: false, reason: mediaSentences.damaged(name) };
  return { ok: true, facts: { kind: 'video', type: 'webm', width, height, seconds: lengthOf(seconds, said !== null), codec, animated: false } };
};

// ---- SVG ----

/** UTF-8 text without NUL whose first element is `<svg`, after a BOM, an XML declaration, comments and a doctype. */
export const isSvgPicture = (bytes: Uint8Array): boolean => {
  if (bytes.includes(0)) return false;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  let rest = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let steps = 0; steps < 1000; steps += 1) {
    rest = rest.replace(/^\s+/, '');
    if (rest.startsWith('<?xml')) {
      const end = rest.indexOf('?>');
      if (end < 0) return false;
      rest = rest.slice(end + 2);
    } else if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->', 4);
      if (end < 0) return false;
      rest = rest.slice(end + 3);
    } else if (/^<!doctype/i.test(rest)) {
      const end = rest.indexOf('>');
      if (end < 0) return false;
      rest = rest.slice(end + 1);
    } else {
      return /^<svg[\s>/]/.test(rest);
    }
  }
  return false;
};

// ---- the check ----

/** The type the head bytes say, before any deeper read; null when no type of ours starts like this. */
export const mediaTypeOfHead = (head: Uint8Array): BoardMediaType | 'iso' | 'svg?' | null => {
  if (startsWith(head, PNG)) return 'png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') return 'webp';
  if (ascii(head, 0, 6) === 'GIF87a' || ascii(head, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(head, 4, 4) === 'ftyp') return 'iso';
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm';
  // Text that may be SVG: no NUL in the head (the whole file is checked later).
  if (head.length > 0 && !head.includes(0)) return 'svg?';
  return null;
};

/**
 * What the file is, from its bytes, with every cap that needs its content applied: the type, the picture's size
 * and frames, the video's length and codec. `name` is only used in the sentence of a refusal.
 */
export const sniffMedia = async (source: MediaByteSource, name: string): Promise<MediaSniff> => {
  if (source.size === 0) return { ok: false, reason: mediaSentences.notMedia(name) };
  const head = await source.read(0, Math.min(HEAD_BYTES, source.size));
  const guess = mediaTypeOfHead(head);
  if (guess === null) return { ok: false, reason: mediaSentences.notMedia(name) };
  const budget = { left: BOX_WALK_MAX };

  if (guess === 'svg?') {
    if (source.size > BOARD_SVG_PICTURE_BYTES_MAX) {
      // Too large to read whole: refused as a large SVG only when the head starts like markup.
      const start = new TextDecoder().decode(head).replace(/^\ufeff/, '').trimStart();
      return { ok: false, reason: start.startsWith('<') ? mediaSentences.svgBytes(name) : mediaSentences.notMedia(name) };
    }
    const bytes = await readExact(source, 0, source.size);
    if (bytes === null || !isSvgPicture(bytes)) return { ok: false, reason: mediaSentences.notMedia(name) };
    return { ok: true, facts: { kind: 'picture', type: 'svg', width: null, height: null, seconds: null, codec: null, animated: false } };
  }

  if (guess === 'webm') {
    if (source.size > BOARD_VIDEO_BYTES_MAX) return { ok: false, reason: mediaSentences.videoBytes(name) };
    return capVideo(await sniffWebm(source, name), name);
  }

  let picture: PictureHead;
  if (guess === 'iso') {
    // The brands first, so a file over its cap is refused before the walk reads it.
    const ftyp = await boxAt(source, 0, source.size);
    if (ftyp === null || ftyp.type !== 'ftyp') return { ok: false, reason: mediaSentences.damaged(name) };
    const brands = await ftypBrands(source, ftyp);
    const isAvif = brands.some((brand) => AVIF_BRANDS.has(brand));
    if (!isAvif && brands.some((brand) => HEIF_BRANDS.has(brand))) return { ok: false, reason: mediaSentences.heic(name) };
    if (isAvif && source.size > BOARD_PICTURE_BYTES_MAX) return { ok: false, reason: mediaSentences.pictureBytes(name) };
    if (!isAvif && source.size > BOARD_VIDEO_BYTES_MAX) return { ok: false, reason: mediaSentences.videoBytes(name) };
    const top = await childBoxes(source, 0, source.size, budget);
    if (top === null) return { ok: false, reason: mediaSentences.damaged(name) };
    if (isAvif) {
      picture = await sniffAvif(source, name, top, brands[0] === 'avis' || (brands.includes('avis') && !brands.includes('avif')), budget);
    } else {
      return capVideo(await sniffMp4(source, name, top, budget), name);
    }
  } else {
    if (source.size > BOARD_PICTURE_BYTES_MAX) return { ok: false, reason: mediaSentences.pictureBytes(name) };
    picture = guess === 'png' ? await sniffPng(source, name) : guess === 'jpeg' ? await sniffJpeg(source, name) : guess === 'webp' ? await sniffWebp(source, name) : await sniffGif(source, name);
  }
  if (picture === null) return { ok: false, reason: mediaSentences.notMedia(name) };
  if ('refused' in picture) return { ok: false, reason: picture.refused };
  const { width, height, animated } = picture;
  if (width <= 0 || height <= 0) return { ok: false, reason: mediaSentences.damaged(name) };
  const pixels = width * height;
  if (animated && pixels > BOARD_ANIMATED_PIXELS_MAX) return { ok: false, reason: mediaSentences.animatedPixels(name, width, height) };
  if (pixels > BOARD_PICTURE_PIXELS_MAX) return { ok: false, reason: mediaSentences.pixels(name, width, height) };
  return { ok: true, facts: { kind: 'picture', type: picture.type, width, height, seconds: null, codec: null, animated } };
};

const capVideo = (sniff: MediaSniff, name: string): MediaSniff => {
  if (!sniff.ok) return sniff;
  const { seconds } = sniff.facts;
  // Length unknown: accepted, held by the byte cap alone (owner decision, WB spec "Limits").
  if (seconds === null) return sniff;
  if (!Number.isFinite(seconds) || seconds < 0) return { ok: false, reason: mediaSentences.damaged(name) };
  if (seconds > BOARD_VIDEO_SECONDS_MAX) return { ok: false, reason: mediaSentences.tooLong(name, seconds) };
  return { ok: true, facts: { ...sniff.facts, seconds: Math.round(seconds * 1000) / 1000 } };
};

/** A source over bytes held in memory (tests, the fake service, a guest Blob read whole). */
export const bytesSource = (bytes: Uint8Array): MediaByteSource => ({
  size: bytes.length,
  read: async (offset, length) => bytes.subarray(Math.max(0, offset), Math.max(0, Math.min(bytes.length, offset + length))),
});

/** The byte cap of a picture, an SVG or a video. */
export const mediaBytesCap = (facts: Pick<MediaFacts, 'kind' | 'type'>): number =>
  facts.type === 'svg' ? BOARD_SVG_PICTURE_BYTES_MAX : facts.kind === 'video' ? BOARD_VIDEO_BYTES_MAX : BOARD_PICTURE_BYTES_MAX;

/** A WebP by its container: `RIFF`, the size it says matching the bytes, `WEBP`, then a VP8, VP8L or VP8X chunk. */
export const isWebp = (bytes: Uint8Array): boolean => {
  if (bytes.length < 20) return false;
  const text = (at: number, length: number): string => String.fromCharCode(...bytes.subarray(at, at + length));
  const riff = (bytes[4] ?? 0) | ((bytes[5] ?? 0) << 8) | ((bytes[6] ?? 0) << 16) | ((bytes[7] ?? 0) * 0x1000000);
  return text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP' && riff + 8 === bytes.length && ['VP8 ', 'VP8L', 'VP8X'].includes(text(12, 4));
};
