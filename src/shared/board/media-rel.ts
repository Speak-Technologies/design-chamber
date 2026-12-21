// Which paths a whiteboard's media routes and the editor accept for a picture or a video
// (documentation/specs/phase-4-whiteboard-technical.md §5, §13 `isBoardMediaRel`). Pure and lexical, shared by the
// service (every route that takes a `rel`, before `resolvePlainTarget`) and the guest (before it asks for one).
//
// A rel is a `/` path inside the board folder whose first step is `assets` (or `embeds` where an embed snapshot is
// read). Each step must be a name every platform can hold and nobody can use to step out or hide: no `..` or `.`, no
// backslash, colon (drive letters, Windows streams) or other character Windows reserves, no NUL, control or bidi
// character, no leading dot (hidden and temp files) or space, no trailing dot or space (Windows drops them, so two
// names would be one file), no Windows device name (`con`, `nul.png`), and at most 255 UTF-8 bytes. Names are not
// required to be NFC: an agent on macOS may write NFD names and point at them; clashes are compared NFC and case-folded.

import { stripDisplayControls } from '../display-text.ts';
import { cleanReferenceName } from '../file-name.ts';
import { BOARD_MEDIA_EXTENSION, type BoardMediaType } from './media-sniff.ts';
import type { BoardFile } from './schema.ts';

/** Longest rel a route takes. */
export const BOARD_MEDIA_REL_MAX = 1_024;
/** Steps a rel may have, `assets` included (`assets/photos/2026/a.png`). */
export const BOARD_MEDIA_REL_DEPTH_MAX = 4;
/** Longest name of one step, in UTF-8 bytes (the limit of most filesystems). */
export const BOARD_MEDIA_NAME_BYTES_MAX = 255;

const RESERVED = /[<>:"\\|?*]/;
const DEVICE_STEM = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).byteLength;

/** One step of a media rel, as above. */
export const isMediaName = (name: string): boolean =>
  name !== '' &&
  name !== '.' &&
  name !== '..' &&
  !name.startsWith('.') &&
  !name.startsWith(' ') &&
  !/[. ]$/.test(name) &&
  !RESERVED.test(name) &&
  !name.includes('/') &&
  stripDisplayControls(name) === name &&
  // Windows drops the spaces before the first dot too, so `CON .png` is the console: judge the stem trimmed.
  !DEVICE_STEM.test((name.split('.')[0] ?? name).replace(/[. ]+$/, '')) &&
  utf8Bytes(name) <= BOARD_MEDIA_NAME_BYTES_MAX;

/** A media rel the routes take: first step `assets` (or `embeds` when `allowEmbeds`), every step a media name. */
export const isBoardMediaRel = (rel: unknown, options: { allowEmbeds?: boolean } = {}): rel is string => {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > BOARD_MEDIA_REL_MAX) return false;
  if (rel.includes('\0') || rel.includes('\\') || rel.startsWith('/')) return false;
  const steps = rel.split('/');
  if (steps.length < 2 || steps.length > BOARD_MEDIA_REL_DEPTH_MAX) return false;
  const first = steps[0];
  if (first !== 'assets' && !(options.allowEmbeds === true && first === 'embeds')) return false;
  return steps.slice(1).every(isMediaName);
};

/** How two names compare for a clash: NFC, case folded (Windows and macOS fold; folding everywhere keeps one answer). */
export const mediaNameKey = (name: string): string => name.normalize('NFC').toLowerCase();

/** Extensions that name each type as the user gave it: kept when they match what the bytes are. */
const EXTENSIONS_OF: Readonly<Record<BoardMediaType, readonly string[]>> = {
  png: ['png', 'apng'],
  jpeg: ['jpg', 'jpeg', 'jfif'],
  webp: ['webp'],
  gif: ['gif'],
  avif: ['avif'],
  svg: ['svg'],
  mp4: ['mp4', 'm4v'],
  webm: ['webm'],
};

/** The name a file of `type` is saved as: the user's name, cleaned, with an extension that says what it really is. */
export const mediaFileName = (name: string, type: BoardMediaType): string => {
  const clean = cleanReferenceName(name);
  const dot = clean.lastIndexOf('.');
  let stem = dot > 0 ? clean.slice(0, dot) : clean;
  const extension = dot > 0 ? clean.slice(dot + 1).toLowerCase() : '';
  const suffix = `.${EXTENSIONS_OF[type].includes(extension) ? extension : BOARD_MEDIA_EXTENSION[type]}`;
  // At most 255 UTF-8 bytes on disk with room for a `-999` that keeps it unique: the stem is cut by bytes, at a whole
  // character (86 CJK characters or 64 emoji are already too many for the 120-character rule alone).
  // `cleanReferenceName` fixes a device stem only when nothing sits between it and the first dot; `con .tar` is still the console.
  const [first = stem, ...rest] = stem.split('.');
  if (DEVICE_STEM.test(first.replace(/[. ]+$/, ''))) stem = [`${first.replace(/[. ]+$/, '')}-file`, ...rest].join('.');
  const room = BOARD_MEDIA_NAME_BYTES_MAX - NAME_SUFFIX_ROOM - utf8Bytes(suffix);
  if (utf8Bytes(stem) > room) {
    const points = Array.from(stem);
    while (points.length > 0 && utf8Bytes(points.join('')) > room) points.pop();
    stem = points.join('').replace(/[. ]+$/, '');
    if (stem === '') stem = 'file';
  }
  return `${stem}${suffix}`;
};

/** Bytes kept free in a saved name for the `-2` to `-999` that makes it unique. */
const NAME_SUFFIX_ROOM = 4;

/** Every `assets/` or `embeds/` file an item names (pictures, videos, embed snapshots): what clean-up keeps. */
export const usedMediaRels = (board: BoardFile): Set<string> => {
  const used = new Set<string>();
  for (const page of board.pages) {
    for (const item of page.items) {
      const record = item as { type?: unknown; src?: unknown; snapshot?: unknown };
      if ((record.type === 'image' || record.type === 'video') && typeof record.src === 'string') used.add(mediaNameKey(record.src));
      if (record.type === 'embed' && typeof record.snapshot === 'string') used.add(mediaNameKey(record.snapshot));
    }
  }
  return used;
};
