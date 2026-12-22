// The pure rules of a design's `references/` folder (documentation/specs/phase-3-technical.md AD-15,
// §13): which files it takes, by name and by content, how big, under which name, and what a note may
// hold. No filesystem here; `store.ts` applies these before anything is written.
//
// Types are picked by the extension and the content must match it (magic bytes, or valid UTF-8
// without NUL for SVG, Markdown and text), the brand-file rules (`systems/assets.ts`) plus GIF. An SVG
// is kept as it is: it is only ever shown inside an `<img>` (a data URL), where its scripts never run,
// and it is never inlined into a page.

import { REFERENCE_DOCUMENT_BYTES_MAX, REFERENCE_NOTE_MAX, REFERENCE_PICTURE_BYTES_MAX } from '../../shared/limits.ts';
import type { ReferenceType } from '../../shared/api.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { isAtomicTempName } from '../../shared/design-files.ts';
import { contentMatches, displayName } from '../systems/assets.ts';

export type ReferenceGroup = 'picture' | 'document';

const TYPE_OF_EXTENSION: Readonly<Record<string, ReferenceType>> = {
  png: 'png',
  jpg: 'jpeg',
  jpeg: 'jpeg',
  webp: 'webp',
  gif: 'gif',
  svg: 'svg',
  pdf: 'pdf',
  md: 'md',
  txt: 'txt',
};

export const GROUP_OF_TYPE: Readonly<Record<ReferenceType, ReferenceGroup>> = {
  png: 'picture',
  jpeg: 'picture',
  webp: 'picture',
  gif: 'picture',
  svg: 'picture',
  pdf: 'document',
  md: 'document',
  txt: 'document',
};

/** The data URL type of a picture preview. */
export const MIME_OF_TYPE: Readonly<Record<ReferenceType, string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  md: 'text/markdown',
  txt: 'text/plain',
};

/** Slide decks: refused with their own sentence (spec §17). */
const DECK_EXTENSIONS: ReadonlySet<string> = new Set(['pptx', 'ppt', 'key']);

export const DECK_SENTENCE = 'Save the deck as PDF first, then add it.';

const extensionOf = (name: string): string => {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

/** The type a reference of this name is, or null for a name the folder doesn't take. */
export const referenceTypeOf = (name: string): ReferenceType | null => TYPE_OF_EXTENSION[extensionOf(name)] ?? null;

export type ReferenceCheck = { ok: true; type: ReferenceType } | { ok: false; reason: string };

const TOO_LARGE: Readonly<Record<ReferenceGroup, string>> = {
  picture: 'Pictures can be up to 10 MB.',
  document: 'PDF and text files can be up to 20 MB.',
};

const MAX_BYTES: Readonly<Record<ReferenceGroup, number>> = { picture: REFERENCE_PICTURE_BYTES_MAX, document: REFERENCE_DOCUMENT_BYTES_MAX };

/** The checks that need no bytes: the type by name, then the size cap of that type. */
export const checkReferenceMeta = (name: string, size: number): ReferenceCheck => {
  const extension = extensionOf(name);
  if (DECK_EXTENSIONS.has(extension)) return { ok: false, reason: DECK_SENTENCE };
  const type = referenceTypeOf(name);
  if (type === null) return { ok: false, reason: `${displayName(name)} isn't a picture, PDF or text file, so it wasn't added.` };
  const group = GROUP_OF_TYPE[type];
  if (size > MAX_BYTES[group]) return { ok: false, reason: `${displayName(name)} is too large. ${TOO_LARGE[group]}` };
  return { ok: true, type };
};

const GIF87 = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61];
const GIF89 = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean => bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte);

/** Does the content match the type? GIF here; every other type by the brand-file checks. */
export const matchesType = (type: ReferenceType, bytes: Uint8Array): boolean => {
  if (type === 'gif') return startsWith(bytes, GIF87) || startsWith(bytes, GIF89);
  return contentMatches(type === 'jpeg' ? 'jpg' : type, bytes);
};

const TYPE_LABEL: Readonly<Record<ReferenceType, string>> = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', gif: 'GIF', svg: 'SVG', pdf: 'PDF', md: 'Markdown', txt: 'text' };

/** Pure: is `bytes` a reference of the type its name says, within that type's size cap? */
export const checkReference = (name: string, bytes: Uint8Array): ReferenceCheck => {
  const meta = checkReferenceMeta(name, bytes.length);
  if (!meta.ok) return meta;
  if (!matchesType(meta.type, bytes)) return { ok: false, reason: `${displayName(name)} isn't a real ${TYPE_LABEL[meta.type]} file, so it wasn't added.` };
  return meta;
};

// ---- names ----

// The name rules are pure and shared with the guest's fake service (src/shared/file-name.ts).
export { cleanReferenceName, nameKey, nameWithSuffix, uniqueReferenceName } from '../../shared/file-name.ts';

/** `text` cut to `max` code points (never half a surrogate pair). */
const cutPoints = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

/** Longest on-disk name a route accepts (a name the agent or a file manager made, not only ours). */
export const REFERENCE_NAME_ON_DISK_MAX = 255;

/** Separators: a name is one segment. Controls and bidi characters are `stripDisplayControls`'s. */
const SEPARATOR = /[/\\]/;

/**
 * A name the list shows and the routes take: one plain segment (no separator, NUL or control or bidi
 * character), not `.`-leading (dot files and temp files are not references), not a temp name,
 * 1 to 255 characters. Everything the list shows passes this, so everything shown can be addressed.
 */
export const isReferenceName = (name: unknown): name is string =>
  typeof name === 'string' &&
  name.length >= 1 &&
  name.length <= REFERENCE_NAME_ON_DISK_MAX &&
  !name.startsWith('.') &&
  !SEPARATOR.test(name) &&
  stripDisplayControls(name) === name &&
  name.trim() === name &&
  !isAtomicTempName(name);

// ---- notes ----

/** A note as stored: one line, controls and bidi characters dropped, trimmed, ≤ `REFERENCE_NOTE_MAX`. */
export const cleanNote = (note: string): string => cutPoints(stripDisplayControls(note.replace(/[\s\u0085]+/g, ' ')).replace(/ {2,}/g, ' ').trim(), REFERENCE_NOTE_MAX).trim();

// ---- PDF pages ----

/**
 * Pages of a PDF read as bytes: the `/Type /Page` objects (not `/Pages`), white space between the two
 * names allowed. A count only for the drawer's line, so a PDF that hides its pages in object streams
 * reads as null (no count shown), never as 0.
 */
export const countPdfPages = (bytes: Uint8Array): number | null => {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
  const found = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
  return found > 0 ? found : null;
};
