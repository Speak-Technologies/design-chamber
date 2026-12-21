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
  !DEVICE_STEM.test(name.split('.')[0] ?? name) &&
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
