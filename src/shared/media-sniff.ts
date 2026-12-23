// What a picture or video put into a design really is, read from its bytes (documentation/specs/phase-4-library-and-
// canvas-technical.md AD-H6, §J.2 T8; WP-C5b). Pure, so the service's op `media` and the guest fake decide the same way.
//
// The file NAME never decides: a PNG called photo.jpg is a PNG (saved as .png), an HTML file called photo.png is
// refused. Each type is recognised by its signature; a picture's pixel size is read from its header only (nothing is
// decoded) and bounded before anything is written: `MEDIA_PIXELS_MAX` and `MEDIA_SIDE_MAX` a side. A picture whose size
// can't be read from its header is refused. A GIF is walked block by block (bounded): every frame counts toward its
// size, since a browser draws a frame larger than the logical screen at the frame's own size. An SVG is UTF-8 text
// whose first element is `<svg`; it is only ever set as an `<img src>` (no script in it runs there) and never inlined. A video is an MP4 (an `ftyp` box first, a known brand)
// or a WebM (an EBML header whose DocType is `webm`); its frame size is not read here.
//
// The whiteboard has its own, longer sniffer (PR 6b, `src/shared/board/media-sniff.ts`: lengths, codecs, frames) and
// the design system's brand files their own signature checks (`src/service/systems/assets.ts`); the three follow the
// same rules and should become one (documentation/known-issues.md).

import { stripDisplayControls } from './display-text.ts';
import { DESIGN_PICTURE_BYTES_MAX, DESIGN_VIDEO_BYTES_MAX, MEDIA_PIXELS_MAX, MEDIA_SIDE_MAX } from './limits.ts';

export type CanvasMediaType = 'png' | 'jpeg' | 'webp' | 'gif' | 'svg' | 'mp4' | 'webm';
export type CanvasMediaKind = 'picture' | 'video';

export type CanvasMediaFacts = { type: CanvasMediaType; kind: CanvasMediaKind; extension: string; width: number | null; height: number | null };
export type CanvasMediaSniff = { ok: true; facts: CanvasMediaFacts } | { ok: false; reason: string };

/** The extension a file of this type is saved with (the name the person gave keeps its stem only). */
export const CANVAS_MEDIA_EXTENSION: Readonly<Record<CanvasMediaType, string>> = Object.freeze({
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
  gif: 'gif',
  svg: 'svg',
  mp4: 'mp4',
  webm: 'webm',
});

export const kindOfCanvasMedia = (type: CanvasMediaType): CanvasMediaKind => (type === 'mp4' || type === 'webm' ? 'video' : 'picture');

/** How a name is shown in a sentence: its base name, no control or direction characters, at most 60 characters. */
export const shownMediaName = (name: string): string => {
  const base = stripDisplayControls(name.split(/[\\/]/).at(-1) ?? '').replace(/\s+/g, ' ').trim();
  const shown = base === '' ? 'That file' : base;
  return shown.length > 60 ? `${shown.slice(0, 59)}…` : shown;
};

/** The type refusal (§M Media row). */
export const mediaTypeMessage = (name: string): string =>
  `${shownMediaName(name)} isn't a picture Design Chamber can use (png, jpg, webp, gif, svg, mp4, webm).`;
export const mediaPictureTooLargeMessage = (name: string): string => `${shownMediaName(name)} is too large. Pictures can be up to 10 MB.`;
export const mediaVideoTooLargeMessage = (name: string): string => `${shownMediaName(name)} is too large. Videos can be up to 32 MB.`;
export const mediaPixelsMessage = (name: string): string =>
  `${shownMediaName(name)} is too large. Pictures can be up to 64 megapixels and 16,384 pixels on a side.`;
export const mediaFramesMessage = (name: string): string => `${shownMediaName(name)} has too many frames. A moving picture can have up to ${GIF_FRAMES_MAX.toLocaleString('en-US')}.`;

// ---- byte readers ----

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean =>
  bytes.length >= at + signature.length && signature.every((byte, index) => bytes[at + index] === byte);
const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
const u16be = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const u16le = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u24le = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
const u32be = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) * 0x1000000 + (((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const EBML = [0x1a, 0x45, 0xdf, 0xa3];

/** A JPEG start-of-frame marker (not DHT, JPG or DAC, which share the range). */
const isJpegFrame = (marker: number): boolean => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

type Size = { width: number; height: number };

const pngSize = (bytes: Uint8Array): Size | null =>
  bytes.length >= 24 && startsWith(bytes, ascii('IHDR'), 12) ? { width: u32be(bytes, 16), height: u32be(bytes, 20) } : null;

/** A bounded marker walk to the first frame header. */
const jpegSize = (bytes: Uint8Array): Size | null => {
  let at = 2;
  for (let steps = 0; at + 4 <= bytes.length && steps < 10_000; steps += 1) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1; // a fill byte
      continue;
    }
    if (isJpegFrame(marker)) return at + 9 <= bytes.length ? { width: u16be(bytes, at + 7), height: u16be(bytes, at + 5) } : null;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) at += 2; // no length
    else {
      const length = u16be(bytes, at + 2);
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
};

const webpSize = (bytes: Uint8Array): Size | null => {
  if (startsWith(bytes, ascii('VP8 '), 12) && bytes.length >= 30 && startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
  if (startsWith(bytes, ascii('VP8L'), 12) && bytes.length >= 25 && bytes[20] === 0x2f) {
    const [b0 = 0, b1 = 0, b2 = 0, b3 = 0] = bytes.subarray(21, 25);
    return { width: 1 + (b0 | ((b1 & 0x3f) << 8)), height: 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)) };
  }
  if (startsWith(bytes, ascii('VP8X'), 12) && bytes.length >= 30) return { width: 1 + u24le(bytes, 24), height: 1 + u24le(bytes, 27) };
  return null;
};

/**
 * Steps of one GIF block walk. Each step moves on at least one byte and a real GIF's sub-blocks are up to 256 bytes,
 * so a real picture needs a small part of this; a file of millions of empty blocks runs into it and is refused.
 */
const GIF_STEPS_MAX = 5_000_000;
/**
 * Frames in one GIF. Nothing in limits.ts caps an animated picture's frames yet, so this is ours: 2,000 frames is
 * over a minute at 30 frames a second, far more than any picture on a screen needs.
 */
export const GIF_FRAMES_MAX = 2_000;

/** The size a colour table after a packed byte takes (none when its top bit is clear). */
const gifTableBytes = (packed: number): number => ((packed & 0x80) !== 0 ? 3 * 2 ** ((packed & 0x07) + 1) : 0);

/**
 * A GIF's size: the logical screen and every frame's extent (its left and top plus its width and height), whichever
 * is larger, because a browser draws a frame larger than the screen at the frame's own size. A bounded walk over its
 * blocks (extensions and image descriptors, each followed by sub-blocks) to the trailer: at least one frame, at most
 * `GIF_FRAMES_MAX`; anything the walk can't follow (cut short, an unknown block, too many steps) is null.
 */
export const gifSize = (bytes: Uint8Array): (Size & { frames: number }) | 'frames' | null => {
  if (bytes.length < 13) return null;
  let width = u16le(bytes, 6);
  let height = u16le(bytes, 8);
  let at = 13 + gifTableBytes(bytes[10] ?? 0);
  let frames = 0;
  let steps = 0;
  /** Past a run of sub-blocks and its zero-length end; false when it runs off the file or the steps run out. */
  const skipSubBlocks = (): boolean => {
    for (;;) {
      if (at >= bytes.length || (steps += 1) > GIF_STEPS_MAX) return false;
      const size = bytes[at] ?? 0;
      at += 1 + size;
      if (size === 0) return true;
    }
  };
  for (;;) {
    if (at >= bytes.length || (steps += 1) > GIF_STEPS_MAX) return null;
    const block = bytes[at];
    if (block === 0x3b) break; // the trailer
    if (block === 0x21) {
      at += 2; // the introducer and the label
      if (!skipSubBlocks()) return null;
    } else if (block === 0x2c) {
      if (at + 11 > bytes.length) return null;
      frames += 1;
      if (frames > GIF_FRAMES_MAX) return 'frames';
      width = Math.max(width, u16le(bytes, at + 1) + u16le(bytes, at + 5));
      height = Math.max(height, u16le(bytes, at + 3) + u16le(bytes, at + 7));
      at += 10 + gifTableBytes(bytes[at + 9] ?? 0) + 1; // the descriptor, its colour table, the LZW code size
      if (!skipSubBlocks()) return null;
    } else {
      return null;
    }
  }
  return frames === 0 ? null : { width, height, frames };
};

/** UTF-8 text without NUL, or null (a fatal decoder: one invalid byte refuses the file). */
const utf8Text = (bytes: Uint8Array): string | null => {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
};

/** An SVG: UTF-8 without NUL whose first element is `<svg`, after an optional BOM, XML declaration, comments and doctype. */
export const isSvgBytes = (bytes: Uint8Array): boolean => {
  const text = utf8Text(bytes);
  if (text === null) return false;
  let rest = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let steps = 0; steps < 1_000; steps += 1) {
    rest = rest.replace(/^\s+/, '');
    let end = -1;
    if (rest.startsWith('<?xml')) end = rest.indexOf('?>') + (rest.includes('?>') ? 2 : 0);
    else if (rest.startsWith('<!--')) end = rest.indexOf('-->', 4) + (rest.includes('-->', 4) ? 3 : 0);
    else if (/^<!doctype/i.test(rest)) end = rest.indexOf('>') + (rest.includes('>') ? 1 : 0);
    else return /^<svg[\s>/]/.test(rest);
    if (end <= 0) return false;
    rest = rest.slice(end);
  }
  return false;
};

/** MP4 (ISO BMFF): an `ftyp` box first, whose major or a compatible brand is a video one a browser plays. */
const MP4_BRANDS: ReadonlySet<string> = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'msnv', 'mmp4', 'M4V ', 'av01']);
const isMp4 = (bytes: Uint8Array): boolean => {
  if (!startsWith(bytes, ascii('ftyp'), 4)) return false;
  const size = u32be(bytes, 0);
  if (size < 16 || size > 4_096 || size > bytes.length) return false;
  const brand = (at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (MP4_BRANDS.has(brand(8))) return true;
  for (let at = 16; at + 4 <= size; at += 4) if (MP4_BRANDS.has(brand(at))) return true;
  return false;
};

/** WebM: an EBML header whose DocType element (0x4282) reads `webm`, within the header's first 64 bytes. */
const isWebm = (bytes: Uint8Array): boolean => {
  if (!startsWith(bytes, EBML)) return false;
  const head = bytes.subarray(0, Math.min(bytes.length, 64));
  for (let at = 4; at + 7 <= head.length; at += 1) {
    if (head[at] === 0x42 && head[at + 1] === 0x82 && head[at + 2] === 0x84 && startsWith(head, ascii('webm'), at + 3)) return true;
  }
  return false;
};

/** The type a file's bytes say it is, or null. */
export const canvasMediaTypeOf = (bytes: Uint8Array): CanvasMediaType | null => {
  if (startsWith(bytes, PNG)) return 'png';
  if (startsWith(bytes, JPEG)) return 'jpeg';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'webp';
  if (startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a'))) return 'gif';
  if (isMp4(bytes)) return 'mp4';
  if (isWebm(bytes)) return 'webm';
  if (isSvgBytes(bytes)) return 'svg';
  return null;
};

/**
 * What `bytes` (named `name` by the person) is, checked against the caps: the type by content, the byte cap of
 * its kind, and a picture's pixel bound from its header. `name` is used for the sentence only.
 */
export const sniffCanvasMedia = (bytes: Uint8Array, name: string): CanvasMediaSniff => {
  const type = canvasMediaTypeOf(bytes);
  if (type === null) return { ok: false, reason: mediaTypeMessage(name) };
  const kind = kindOfCanvasMedia(type);
  if (kind === 'video') {
    if (bytes.length > DESIGN_VIDEO_BYTES_MAX) return { ok: false, reason: mediaVideoTooLargeMessage(name) };
    return { ok: true, facts: { type, kind, extension: CANVAS_MEDIA_EXTENSION[type], width: null, height: null } };
  }
  if (bytes.length > DESIGN_PICTURE_BYTES_MAX) return { ok: false, reason: mediaPictureTooLargeMessage(name) };
  if (type === 'svg') return { ok: true, facts: { type, kind, extension: 'svg', width: null, height: null } };
  const size = type === 'png' ? pngSize(bytes) : type === 'jpeg' ? jpegSize(bytes) : type === 'webp' ? webpSize(bytes) : gifSize(bytes);
  if (size === 'frames') return { ok: false, reason: mediaFramesMessage(name) };
  if (size === null || size.width < 1 || size.height < 1) return { ok: false, reason: mediaTypeMessage(name) };
  if (size.width > MEDIA_SIDE_MAX || size.height > MEDIA_SIDE_MAX || size.width * size.height > MEDIA_PIXELS_MAX) return { ok: false, reason: mediaPixelsMessage(name) };
  return { ok: true, facts: { type, kind, extension: CANVAS_MEDIA_EXTENSION[type], width: size.width, height: size.height } };
};

/**
 * The name a new file takes under `assets/`: the stem the person gave (base name only, NFKC, anything outside
 * `[A-Za-z0-9._-]` as `-`, no leading dot or dash, no trailing dot, a Windows device name before the first dot as
 * `<device>-file`, at most 80 characters) with the extension of the type its bytes are. A name taken (ignoring case, as Windows and macOS do)
 * gets `-2`, `-3`, … `-99`; null when all are taken. Never a name already there: the write is a no-replace create too.
 */
export const mediaFileName = (name: string, type: CanvasMediaType, taken: readonly string[]): string | null => {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  let stem = (dot > 0 ? base.slice(0, dot) : base)
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/([._-])\1+/g, '$1')
    .replace(/^[._-]+/, '')
    .replace(/[._-]+$/, '');
  if (stem === '') stem = 'picture';
  // Windows reads the name up to its first dot, so `-file` goes there: `CON.tar` is `CON-file.tar`, never `CON.tar-file`.
  const dotAt = stem.indexOf('.');
  const head = dotAt === -1 ? stem : stem.slice(0, dotAt);
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i.test(head)) stem = `${head}-file${stem.slice(head.length)}`;
  const extension = `.${CANVAS_MEDIA_EXTENSION[type]}`;
  const fit = (tail: string): string => `${stem.slice(0, 80 - extension.length - tail.length).replace(/[._-]+$/, '') || 'picture'}${tail}${extension}`;
  const folded = new Set(taken.map((one) => one.normalize('NFC').toLowerCase()));
  for (let n = 1; n <= 99; n += 1) {
    const candidate = fit(n === 1 ? '' : `-${n}`);
    if (!folded.has(candidate.toLowerCase())) return candidate;
  }
  return null;
};

/** A design-relative media file the op may create: `assets/<name>` with a cleaned name and a media extension. */
export const isMediaAssetRel = (rel: string): boolean =>
  /^assets\/[A-Za-z0-9_][A-Za-z0-9._-]{0,79}$/.test(rel) &&
  !rel.endsWith('.') &&
  /\.(png|jpg|webp|gif|svg|mp4|webm)$/.test(rel) &&
  !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(rel.slice('assets/'.length));
