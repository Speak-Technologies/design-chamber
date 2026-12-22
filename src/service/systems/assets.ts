// Brand files of a design system (documentation/specs/phase-2-5-technical.md §5.6, AD-8): fonts, logos and
// source documents, added from a base64 upload (`POST /systems/:id/assets`) or read from a folder the
// user names (`POST /systems/:id/assets/from-folder`).
//
// Every file is checked twice, by its extension and by its content (`checkAsset`: magic bytes, or valid
// UTF-8 without NUL for text and SVG), and by size (per type, then ≤ 400 files and ≤ 100 MB across the
// system's `assets/` and `sources/`). Its name is made safe (`safeAssetName`: base name only, Windows
// device names, clashes ignoring case). It is written to a dot temp inside the target folder and
// published with `moveNoReplace`, so nothing already there is ever replaced, then recorded in
// system.json through one compare-and-swap write (retried 3 times) and in state.json's brand source.
// The whole addition runs under the system's lock.
//
// From a folder: the folder is validated like a scan folder (§7.1: absolute, outside the Designs
// folder, compared as realpaths), listed without recursion, links and dot files skipped, ≤ 200 files
// looked at. A file of a type no system uses is refused by its name and never opened; one over its
// size cap is refused by its size and never read. Files are read one at a time, so memory stays at one file.

import { createHash } from 'node:crypto';
import { constants as fsConstants, type Dirent } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import type { AddSystemAssetResponse, AssetsFromFolderResponse } from '../../shared/api.ts';
import {
  SYSTEM_BYTES_MAX,
  SYSTEM_DOCUMENT_MAX_BYTES,
  SYSTEM_FILES_MAX,
  SYSTEM_FONT_MAX_BYTES,
  SYSTEM_IMAGE_MAX_BYTES,
  SYSTEM_VIDEO_MAX_BYTES,
} from '../../shared/limits.ts';
import { ASSET_GROUP_GONE, ASSET_MEDIA_FOLDER, LOGOS_GROUP_ID, listedLogosOf, withGroupItem } from '../../shared/asset-groups.ts';
import { guessPictureRole, parseSystemJson, REFERENCES_FOLDER, safeAssetName } from '../../shared/system-json.ts';
import type { JsonObject, JsonValue } from '../../shared/types.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { atomicTempPath, isAtomicTempName, moveNoReplace, replaceFileIfHashUnchanged, resolveInside, resolvePlainTarget, samePath } from '../paths.ts';
import { systemSelfWritesKey } from '../watch.ts';
import { ensureStagedUploads, STAGED_CHANGED, type StagedFile } from '../staged-uploads.ts';
import { validateScanFolder } from './scan-folder.ts';
import { ensureSystemStore, refuseReadOnly } from './store.ts';

/**
 * `icon` is a file the agent writes and lists in `icons`; it is never uploaded. `reference` (Phase 4 A4) is a picture
 * kept for the agent: on the wire it is a picture sent as a `source`, and it lands in `sources/references/`.
 */
export type AssetKind = 'font' | 'logo' | 'source' | 'icon' | 'reference' | 'media';
/** What a user can add as a brand file. `media` (Phase 4 S1) is a picture, video or PDF for the asset groups. */
export type UploadKind = Exclude<AssetKind, 'icon'>;
type AssetGroup = 'font' | 'image' | 'document' | 'video';

export const FOLDER_OF_KIND: Readonly<Record<AssetKind, readonly string[]>> = {
  font: ['assets', 'fonts'],
  logo: ['assets', 'logos'],
  icon: ['assets', 'icons'],
  source: ['sources'],
  reference: REFERENCES_FOLDER.split('/'),
  media: ASSET_MEDIA_FOLDER.split('/'),
};

/** The kind a file of a type gets when the user gave none (a brand folder): a video can only be media. */
const KIND_OF_GROUP: Readonly<Record<AssetGroup, UploadKind>> = { font: 'font', image: 'logo', document: 'source', video: 'media' };

const MAX_BYTES_OF_GROUP: Readonly<Record<AssetGroup, number>> = {
  font: SYSTEM_FONT_MAX_BYTES,
  image: SYSTEM_IMAGE_MAX_BYTES,
  document: SYSTEM_DOCUMENT_MAX_BYTES,
  video: SYSTEM_VIDEO_MAX_BYTES,
};

const TOO_LARGE_OF_GROUP: Readonly<Record<AssetGroup, string>> = {
  font: 'Fonts can be up to 5 MB.',
  image: 'Pictures can be up to 10 MB.',
  document: 'Documents can be up to 32 MB.',
  video: 'Videos can be up to 32 MB.',
};

// ---- content checks ----

const startsWith = (bytes: Uint8Array, signature: readonly number[], at = 0): boolean =>
  bytes.length >= at + signature.length && signature.every((byte, index) => bytes[at + index] === byte);

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

/** UTF-8 text without NUL, or null (a fatal decoder: one invalid byte refuses the file). */
const utf8Text = (bytes: Uint8Array): string | null => {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
};

/**
 * An SVG: UTF-8 without NUL whose first element is `<svg`, after an optional BOM, an XML declaration,
 * comments and a doctype (and the white space between them).
 */
export const isSvgText = (bytes: Uint8Array): boolean => {
  const text = utf8Text(bytes);
  if (text === null) return false;
  let rest = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (;;) {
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
};

type AssetType = { group: AssetGroup; label: string; matches: (bytes: Uint8Array) => boolean };

/**
 * An MP4 (Phase 4 S1): an `ftyp` box first, of a sane size, whose major brand is not QuickTime's (a .mov renamed to .mp4
 * is refused). Only the head is looked at, so a disk-staged 32 MB file is never read whole for this.
 */
export const isMp4Head = (bytes: Uint8Array): boolean => {
  if (!startsWith(bytes, ascii('ftyp'), 4) || bytes.length < 12) return false;
  const size = u32be(bytes, 0);
  if (size < 8 || size > 4096) return false;
  const brand = String.fromCharCode(...bytes.subarray(8, 12));
  return /^[\x20-\x7e]{4}$/.test(brand) && brand !== 'qt  ';
};

/** A WebM (Phase 4 S1): the EBML magic, and the DocType `webm` in the header (a Matroska `.mkv` renamed is refused). */
export const isWebmHead = (bytes: Uint8Array): boolean => {
  if (!startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return false;
  const head = bytes.subarray(0, Math.min(bytes.length, 64));
  // DocType element (0x42 0x82), a one-byte size 0x84, then the four letters.
  for (let at = 4; at + 7 <= head.length; at += 1) {
    if (head[at] === 0x42 && head[at + 1] === 0x82 && head[at + 2] === 0x84) return startsWith(head, ascii('webm'), at + 3);
  }
  return false;
};

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const jpeg: AssetType = { group: 'image', label: 'JPEG', matches: (bytes) => startsWith(bytes, JPEG) };
const text = (label: string): AssetType => ({ group: 'document', label, matches: (bytes) => utf8Text(bytes) !== null });

/** The types a design system takes, by lower-cased extension (§5.6; RS S2's accepted list). */
const TYPES: Readonly<Record<string, AssetType>> = {
  woff2: { group: 'font', label: 'WOFF2', matches: (bytes) => startsWith(bytes, ascii('wOF2')) },
  woff: { group: 'font', label: 'WOFF', matches: (bytes) => startsWith(bytes, ascii('wOFF')) },
  ttf: { group: 'font', label: 'TrueType', matches: (bytes) => startsWith(bytes, [0x00, 0x01, 0x00, 0x00]) || startsWith(bytes, ascii('true')) },
  otf: { group: 'font', label: 'OpenType', matches: (bytes) => startsWith(bytes, ascii('OTTO')) },
  png: { group: 'image', label: 'PNG', matches: (bytes) => startsWith(bytes, PNG) },
  jpg: jpeg,
  jpeg,
  webp: { group: 'image', label: 'WebP', matches: (bytes) => startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8) },
  svg: { group: 'image', label: 'SVG', matches: isSvgText },
  gif: { group: 'image', label: 'GIF', matches: (bytes) => startsWith(bytes, ascii('GIF87a')) || startsWith(bytes, ascii('GIF89a')) },
  pdf: { group: 'document', label: 'PDF', matches: (bytes) => startsWith(bytes, ascii('%PDF-')) },
  mp4: { group: 'video', label: 'MP4', matches: isMp4Head },
  webm: { group: 'video', label: 'WebM', matches: isWebmHead },
  md: text('Markdown'),
  txt: text('text'),
};

/** Does `bytes` match the brand-file type of this lower-cased extension? False for an extension no system takes. Shared with references (Phase 3 AD-15). */
export const contentMatches = (extension: string, bytes: Uint8Array): boolean => TYPES[extension]?.matches(bytes) ?? false;

const extensionOf = (name: string): string => {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

/** A file name as shown in a sentence: the base name, control characters dropped, ≤ 80 characters. */
export const displayName = (name: string): string => {
  const base = (name.split(/[\\/]/).at(-1) ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const shown = base === '' ? 'This file' : base;
  return shown.length > 80 ? `${shown.slice(0, 79)}…` : shown;
};

const notAType = (name: string): string => `${displayName(name)} isn't a file type design systems use.`;

export type AssetCheck = { ok: true; group: AssetGroup; kind: AssetKind } | { ok: false; reason: string };

/** The type and size checks that need no bytes (a folder file is refused by these before it is opened). */
export const checkAssetMeta = (name: string, kind: AssetKind | null, size: number): AssetCheck => {
  const type = TYPES[extensionOf(name)];
  if (type === undefined) return { ok: false, reason: notAType(name) };
  const resolvedKind = kind ?? KIND_OF_GROUP[type.group];
  // A source may be any type a system takes (a brand guide, a picture of the brand); fonts and logos must be their own kind.
  // Video and GIF come in only when asked for as media (a brand folder adds neither, as before groups existed).
  if (kind !== 'media' && type.group === 'video') return { ok: false, reason: `${displayName(name)} is a video. Add it to an asset group.` };
  if (kind !== 'media' && extensionOf(name) === 'gif') return { ok: false, reason: notAType(name) };
  if (resolvedKind === 'font' && type.group !== 'font') return { ok: false, reason: `${displayName(name)} isn't a font file.` };
  if (resolvedKind === 'logo' && type.group !== 'image') return { ok: false, reason: `${displayName(name)} isn't a logo picture. Use SVG, PNG, JPEG or WebP.` };
  if (resolvedKind === 'icon' && extensionOf(name) !== 'svg') return { ok: false, reason: `${displayName(name)} isn't an SVG icon.` };
  // The asset groups take pictures, video and PDF (S1); a video is only ever media, never a font, logo or source.
  if (resolvedKind === 'media' && type.group !== 'image' && type.group !== 'video' && extensionOf(name) !== 'pdf') {
    return { ok: false, reason: `${displayName(name)} can't go in an asset group. Use a picture, an MP4 or WebM video, or a PDF.` };
  }
  if (size > MAX_BYTES_OF_GROUP[type.group]) return { ok: false, reason: `${displayName(name)} is too large. ${TOO_LARGE_OF_GROUP[type.group]}` };
  return { ok: true, group: type.group, kind: resolvedKind };
};

/**
 * Pure (§5.6): is `bytes` a file of the type its name says, of a kind that fits, within its size cap?
 * The extension picks the type; the content must match it (magic bytes, or UTF-8 for text and SVG).
 */
export const checkAsset = (name: string, kind: AssetKind | null, bytes: Uint8Array): AssetCheck => {
  const meta = checkAssetMeta(name, kind, bytes.length);
  if (!meta.ok) return meta;
  const type = TYPES[extensionOf(name)];
  // Safe: checkAssetMeta answered ok only for a known extension.
  if (type === undefined || !type.matches(bytes)) {
    return { ok: false, reason: meta.group === 'font' ? "This font file can't be used." : `${displayName(name)} isn't a real ${type?.label ?? ''} file.` };
  }
  return meta;
};

// ---- names into system.json ----

const WEIGHT_WORDS: readonly [RegExp, number][] = [
  [/extra-?light|ultra-?light/, 200],
  [/semi-?bold|demi-?bold/, 600],
  [/extra-?bold|ultra-?bold/, 800],
  [/hairline|thin/, 100],
  [/light/, 300],
  [/medium/, 500],
  [/bold/, 700],
  [/black|heavy/, 900],
  [/regular|normal|book|roman/, 400],
];

const FACE_WORD = /extra-?light|ultra-?light|semi-?bold|demi-?bold|extra-?bold|ultra-?bold|hairline|thin|light|regular|normal|book|roman|medium|bold|black|heavy|italic|oblique|variable|[1-9]00/g;

const FONT_FAMILY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;

/**
 * Pure (§5.6): `Inter-SemiBoldItalic.woff2` → `{ family: "Inter", weight: 600, style: "italic" }`. The
 * family is the stem before the first weight or style word at a word boundary (a separator, or a
 * lower-to-upper case change), the weight from `thin…black` or a number, the style from `italic`.
 */
export const guessFontFace = (file: string): { family: string; weight: number; style: 'normal' | 'italic' } => {
  const base = file.split('/').at(-1) ?? file;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const lower = stem.toLowerCase();
  let cut = stem.length;
  for (const match of lower.matchAll(FACE_WORD)) {
    const at = match.index;
    if (at === 0) continue;
    const before = stem.charAt(at - 1);
    const boundary = /[-_ .]/.test(before) || (/[a-z0-9]/.test(before) && /[A-Z0-9]/.test(stem.charAt(at)));
    if (boundary) {
      cut = at;
      break;
    }
  }
  const family = stem
    .slice(0, cut)
    .replace(/[^A-Za-z0-9 _-]/g, ' ')
    .replace(/[-_ ]+/g, ' ')
    .trim()
    .slice(0, 64)
    .trim();
  const rest = lower.slice(cut);
  const number = /(?:^|[^0-9])([1-9]00)(?:[^0-9]|$)/.exec(rest);
  const word = WEIGHT_WORDS.find(([pattern]) => pattern.test(rest));
  const weight = word !== undefined ? word[1] : number?.[1] !== undefined ? Number(number[1]) : 400;
  return { family: FONT_FAMILY_PATTERN.test(family) ? family : 'Brand font', weight, style: /italic|oblique/.test(rest) ? 'italic' : 'normal' };
};

/** Pure (§5.6): the first of `mark icon dark light white mono` among the name's words, else `primary`. */
export const guessLogoVariant = (file: string): string => {
  const base = file.split('/').at(-1) ?? file;
  const dot = base.lastIndexOf('.');
  const words = (dot > 0 ? base.slice(0, dot) : base).toLowerCase().split(/[^a-z0-9]+/);
  return words.find((word) => ['mark', 'icon', 'dark', 'light', 'white', 'mono'].includes(word)) ?? 'primary';
};

const u16be = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
const u16le = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u24le = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
const u32be = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) * 0x1000000) + (((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));

/** JPEG start-of-frame markers: the ones that carry the picture's size. */
const isJpegFrame = (marker: number): boolean => marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/**
 * Pure (Phase 4 A4): a PNG, JPEG or WebP's pixel size read from its header, or null when it can't be read (an SVG, a
 * short or damaged file). Nothing is decoded: only the few header bytes that hold the size are looked at.
 */
export const imageSize = (bytes: Uint8Array): { width: number; height: number } | null => {
  if (startsWith(bytes, PNG) && bytes.length >= 24 && startsWith(bytes, ascii('IHDR'), 12)) return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
  if (startsWith(bytes, JPEG)) {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1] ?? 0;
      if (marker === 0xff) {
        at += 1; // fill byte
        continue;
      }
      if (isJpegFrame(marker)) return at + 9 <= bytes.length ? { width: u16be(bytes, at + 7), height: u16be(bytes, at + 5) } : null;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) at += 2; // no length
      else at += 2 + u16be(bytes, at + 2);
    }
    return null;
  }
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) {
    if (startsWith(bytes, ascii('VP8 '), 12) && bytes.length >= 30 && startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) return { width: u16le(bytes, 26) & 0x3fff, height: u16le(bytes, 28) & 0x3fff };
    if (startsWith(bytes, ascii('VP8L'), 12) && bytes.length >= 25 && bytes[20] === 0x2f) {
      const [b0 = 0, b1 = 0, b2 = 0, b3 = 0] = bytes.subarray(21, 25);
      return { width: 1 + (b0 | ((b1 & 0x3f) << 8)), height: 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10)) };
    }
    if (startsWith(bytes, ascii('VP8X'), 12) && bytes.length >= 30) return { width: 1 + u24le(bytes, 24), height: 1 + u24le(bytes, 27) };
  }
  return null;
};

/** Pure (Phase 4 A4): the role a picture added without a choice (a brand folder) gets. */
export const pictureRoleOf = (name: string, bytes: Uint8Array): 'logo' | 'reference' => {
  const size = imageSize(bytes);
  return guessPictureRole({ svg: extensionOf(name) === 'svg', width: size?.width ?? null, height: size?.height ?? null });
};

/**
 * The system.json list and entry for one added file (§2.3 shapes). A reference is a `logos` entry with its role. A
 * media file (S1) is in no list: it shows in the group it is filed in, else in Other.
 */
const entryOf = (rel: string, kind: UploadKind): { key: 'fonts' | 'logos' | 'sources'; entry: JsonObject } | null => {
  if (kind === 'font') return { key: 'fonts', entry: { file: rel, ...guessFontFace(rel) } };
  if (kind === 'logo') return { key: 'logos', entry: { file: rel, variant: guessLogoVariant(rel) } };
  if (kind === 'reference') return { key: 'logos', entry: { file: rel, role: 'reference' } };
  if (kind === 'media') return null;
  return { key: 'sources', entry: { file: rel } };
};

/** What the routes answer for a kind: the wire knows font, logo, source and media; a reference is a source picture. */
const wireKind = (kind: UploadKind): 'font' | 'logo' | 'source' | 'media' => (kind === 'reference' ? 'source' : kind);

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Pure: system.json text (null when absent) with the entries appended to their lists, every other key
 * kept; null when the file can't take them (not JSON, or a list key that is not a list). An entry whose
 * file is already listed is not added again.
 */
export const withAssetEntries = (current: string | null, added: readonly { rel: string; kind: UploadKind }[], group: string | null = null): string | null => {
  const next = withAssetRecords(current, added, group);
  return next === null ? null : next.text;
};

/**
 * Pure (§5.6, Phase 4 S1): `withAssetEntries`, and each added logo or media file filed at the end of `group` when one
 * is named. `filed` is false when the group was not there (the files are recorded all the same and show in Other).
 */
export const withAssetRecords = (current: string | null, added: readonly { rel: string; kind: UploadKind }[], group: string | null): { text: string; filed: boolean } | null => {
  let raw: JsonObject;
  if (current === null) raw = { version: 1 };
  else {
    const parsed = parseSystemJson(current);
    if (parsed.raw === null) return null;
    raw = parsed.raw;
  }
  for (const { rel, kind } of added) {
    const listed = entryOf(rel, kind);
    if (listed === null) continue;
    const { key, entry } = listed;
    const list = Object.hasOwn(raw, key) ? raw[key] : [];
    if (!Array.isArray(list)) return null;
    if (list.some((item: JsonValue) => isObject(item) && item.file === rel)) continue;
    raw[key] = [...list, entry];
  }
  let filed = group === null;
  if (group !== null) {
    filed = true;
    for (const { rel, kind } of added) {
      if (kind !== 'logo' && kind !== 'media') continue;
      const next = withGroupItem(raw, group, rel, listedLogosOf(raw));
      if (next === null) filed = false;
    }
  }
  return { text: `${JSON.stringify(raw, null, 2)}\n`, filed };
};

/** Whether `group` can take a file now: a group system.json lists, or the virtual Logos group while there are none. */
export const groupExists = (current: string | null, group: string): boolean => {
  const raw = current === null ? { version: 1 } : parseSystemJson(current).raw;
  if (raw === null) return false;
  const groups = Object.hasOwn(raw, 'assetGroups') ? raw.assetGroups : undefined;
  if (groups === undefined || groups === null) return group === LOGOS_GROUP_ID;
  return Array.isArray(groups) && groups.some((one) => isObject(one) && one.id === group);
};

// ---- the store side ----

/** Attempts of the system.json compare-and-swap before the file is left for the agent to record (§5.6). */
const SYSTEM_JSON_CAS_ATTEMPTS = 3;
/** Entries the measure of `assets/` and `sources/` looks at (the policy cap is `SYSTEM_FILES_MAX`). */
const MEASURE_ENTRIES_MAX = 2000;
const MEASURE_DEPTH_MAX = 4;
/** Files of a folder the from-folder flow looks at (§5.6). */
const FOLDER_FILES_MAX = 200;
/** Name attempts when a file appears at the chosen name between the listing and the move. */
const NAME_ATTEMPTS = 3;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const notRecorded = (files: readonly string[]): string =>
  files.length === 1
    ? `Couldn't record ${files[0] ?? ''} in system.json. Ask the agent to add it.`
    : `Added ${files.length} files, but couldn't record them in system.json. Ask the agent to add them.`;

/** Files and bytes under the system's `assets/` and `sources/` (links not followed, dot and temp names skipped). */
const measure = async (systemDir: string): Promise<{ files: number; bytes: number }> => {
  let files = 0;
  let bytes = 0;
  let budget = MEASURE_ENTRIES_MAX;
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (budget <= 0) return;
      budget -= 1;
      if (entry.name.startsWith('.') || isAtomicTempName(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < MEASURE_DEPTH_MAX) await walk(abs, depth + 1);
      } else if (entry.isFile()) {
        const info = await lstat(abs).catch(() => null);
        if (info === null) continue;
        files += 1;
        bytes += info.size;
      }
    }
  };
  for (const top of ['assets', 'sources']) {
    const abs = path.join(systemDir, top);
    const info = await lstat(abs).catch(() => null);
    if (info !== null && info.isDirectory() && !info.isSymbolicLink()) await walk(abs, 1);
  }
  return { files, bytes };
};

/** `assets/fonts` and friends, made one level at a time; each level must be a real folder (never a link). Also the Code scan's seed (§7.2). */
export const ensureFolder = async (systemDir: string, segments: readonly string[]): Promise<string> => {
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const part = segments.slice(0, depth);
    const abs = await resolveInside(systemDir, part);
    const lexical = path.join(systemDir, ...part);
    try {
      await mkdir(lexical);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const info = await lstat(lexical);
    if (!info.isDirectory() || info.isSymbolicLink() || !samePath(abs, lexical)) {
      throw new ApiError('invalid', `${part.join('/')} in this design system isn't a plain folder, so Design Chamber won't write there. Ask the agent to fix it.`);
    }
  }
  return path.join(systemDir, ...segments);
};

type AddEnv = { ctx: ServiceContext; id: string; systemDir: string; totals: { files: number; bytes: number } };

/** A file to add: its bytes in memory, or (S1, a disk-staged upload) a checked file to move into place. */
export type AddFile = { name: string; kind: UploadKind | null; bytes: Buffer } | { name: string; kind: 'media'; staged: StagedFile };

/** The totals refusal for one more file of `size` bytes, or null. */
const overTotals = (env: AddEnv, name: string, size: number): string | null => {
  if (env.totals.files >= SYSTEM_FILES_MAX) return `This design system already holds ${SYSTEM_FILES_MAX} files.`;
  if (env.totals.bytes >= SYSTEM_BYTES_MAX) return 'This design system already holds 256 MB of files.';
  if (env.totals.bytes + size > SYSTEM_BYTES_MAX) return `${displayName(name)} would take this design system over 256 MB of files.`;
  return null;
};

/**
 * Publishes one checked file under a safe, unused name in `segments` (never over a file already there): `place` puts
 * the bytes at a free path (`moveNoReplace` from a temp or from staging) and answers the outcome.
 */
const publish = async (
  env: AddEnv,
  name: string,
  segments: readonly string[],
  digest: { sha: string; size: number },
  place: (target: string) => Promise<'moved' | 'exists' | 'busy'>,
): Promise<{ rel: string } | { reason: string }> => {
  const folder = await ensureFolder(env.systemDir, segments);
  const taken = (await readdir(folder)).filter((entry) => !isAtomicTempName(entry));
  for (let attempt = 0; attempt < NAME_ATTEMPTS; attempt += 1) {
    let finalName: string;
    try {
      finalName = safeAssetName(name, taken);
    } catch {
      return { reason: `There are already 99 files called ${displayName(name)} in this design system.` };
    }
    const target = await resolvePlainTarget(env.systemDir, [...segments, finalName], { allowAbsent: true });
    const rel = [...segments, finalName].join('/');
    // Before the move, so the watcher can tell this write from the agent's.
    env.ctx.selfWrites.record(systemSelfWritesKey(env.id), rel, digest.sha, digest.size);
    const outcome = await place(target);
    if (outcome === 'moved') {
      env.totals.files += 1;
      env.totals.bytes += digest.size;
      return { rel };
    }
    env.ctx.selfWrites.forget(systemSelfWritesKey(env.id), rel);
    if (outcome === 'busy') throw new ApiError('conflict', `Another program is using ${segments.join('/')} in this design system. Close it and try again.`);
    taken.push(finalName); // `exists`: someone wrote that name meanwhile; nothing of theirs was touched
  }
  throw new ApiError('conflict', `Files keep appearing in ${segments.join('/')} while Design Chamber writes. Try again.`);
};

/** One checked file into its folder under a safe, unused name. Answers the system-relative path, or the refusal sentence. */
const writeOne = async (env: AddEnv, name: string, kind: UploadKind | null, bytes: Buffer): Promise<{ rel: string; kind: UploadKind } | { reason: string }> => {
  const check = checkAsset(name, kind, bytes);
  if (!check.ok) return { reason: check.reason };
  // Never asked for: `kind` is an upload kind, and a type's own kind is never `icon`.
  if (check.kind === 'icon') return { reason: notAType(name) };
  const over = overTotals(env, name, bytes.length);
  if (over !== null) return { reason: over };

  // A picture sent as a source is a reference; a picture with no kind (a brand folder) is a logo or a reference by its look.
  const placed: UploadKind = check.group !== 'image' ? check.kind : kind === 'source' ? 'reference' : kind === null ? pictureRoleOf(name, bytes) : check.kind;
  const written = await publish(env, name, FOLDER_OF_KIND[placed], { sha: sha256(bytes), size: bytes.length }, async (target) => {
    const tmp = atomicTempPath(target);
    try {
      await writeFile(tmp, bytes, { flag: 'wx' });
      return await moveNoReplace(tmp, target);
    } finally {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  });
  return 'reason' in written ? written : { rel: written.rel, kind: placed };
};

/** Bytes of a staged file's head that the content check of a video or PDF reads (never the whole 32 MB). */
const STAGED_HEAD_BYTES = 4096;

/** The first `count` bytes of a staged file, through a handle that must still be the file the store wrote. */
const readStagedHead = async (staged: StagedFile, count: number): Promise<Buffer> => {
  const handle = await open(staged.file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== staged.dev || info.ino !== staged.ino || info.size !== staged.size) throw new ApiError('conflict', STAGED_CHANGED);
    const bytes = Buffer.alloc(Math.min(count, staged.size));
    let filled = 0;
    while (filled < bytes.length) {
      const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return bytes.subarray(0, filled);
  } finally {
    await handle.close();
  }
};

/** sha256 of a staged file, read in pieces (the watcher's record of the user's own write). */
const hashStaged = async (staged: StagedFile): Promise<string> => {
  const hash = createHash('sha256');
  const handle = await open(staged.file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== staged.dev || info.ino !== staged.ino || info.size !== staged.size) throw new ApiError('conflict', STAGED_CHANGED);
    const piece = Buffer.alloc(1024 * 1024);
    let at = 0;
    for (;;) {
      const { bytesRead } = await handle.read(piece, 0, piece.length, at);
      if (bytesRead === 0) break;
      hash.update(piece.subarray(0, bytesRead));
      at += bytesRead;
    }
    if (at !== staged.size) throw new ApiError('conflict', STAGED_CHANGED);
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
};

/**
 * A disk-staged media file (S1): judged by its name and size first, then by its content (a picture is read whole, at
 * most 10 MB, and goes the in-memory way; a video or PDF by its head), then moved into `assets/media/` under a safe,
 * unused name. The staged file is never read whole into memory past the picture cap.
 */
const writeStagedOne = async (env: AddEnv, name: string, staged: StagedFile): Promise<{ rel: string; kind: UploadKind } | { reason: string }> => {
  const meta = checkAssetMeta(name, 'media', staged.size);
  if (!meta.ok) return { reason: meta.reason };
  if (meta.group === 'image') return writeOne(env, name, 'media', await readStagedHead(staged, staged.size));
  const head = await readStagedHead(staged, STAGED_HEAD_BYTES);
  const type = TYPES[extensionOf(name)];
  if (type === undefined || !type.matches(head)) return { reason: `${displayName(name)} isn't a real ${type?.label ?? ''} file.` };
  const over = overTotals(env, name, staged.size);
  if (over !== null) return { reason: over };
  const sha = await hashStaged(staged);
  const written = await publish(env, name, FOLDER_OF_KIND.media, { sha, size: staged.size }, (target) => moveNoReplace(staged.file, target));
  return 'reason' in written ? written : { rel: written.rel, kind: 'media' };
};

/** Record the added files in system.json by compare-and-swap; `recorded` false when it can't (the files stay either way). */
const recordInSystemJson = async (env: AddEnv, added: readonly { rel: string; kind: UploadKind }[], group: string | null): Promise<{ recorded: boolean; filed: boolean }> => {
  // Media files filed in no group need no record: they show in Other from the folder alone.
  if (group === null && added.every((one) => one.kind === 'media')) return { recorded: true, filed: true };
  let file: string;
  try {
    file = await resolvePlainTarget(env.systemDir, ['system.json'], { allowAbsent: true });
  } catch (error) {
    if (error instanceof ApiError) return { recorded: false, filed: false }; // a link or a folder: never written through
    throw error;
  }
  for (let attempt = 0; attempt < SYSTEM_JSON_CAS_ATTEMPTS; attempt += 1) {
    let current: Buffer | null;
    try {
      const handle = await open(file, 'r');
      try {
        current = await handle.readFile();
      } finally {
        await handle.close();
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      current = null;
    }
    const next = withAssetRecords(current === null ? null : current.toString('utf8'), added, group);
    if (next === null) return { recorded: false, filed: false }; // broken or wrong-shaped: the agent's file is never overwritten
    const bytes = Buffer.from(next.text, 'utf8');
    env.ctx.selfWrites.record(systemSelfWritesKey(env.id), 'system.json', sha256(bytes), bytes.length);
    const outcome = await replaceFileIfHashUnchanged(file, current === null ? null : sha256(current), bytes);
    if (outcome === 'replaced') return { recorded: true, filed: next.filed };
  }
  env.ctx.selfWrites.forget(systemSelfWritesKey(env.id), 'system.json');
  return { recorded: false, filed: false };
};

/** The system.json text as it is now (null when absent, a link or unreadable), for the group check before writing. */
const currentSystemJson = async (systemDir: string): Promise<string | null> => {
  try {
    const file = await resolvePlainTarget(systemDir, ['system.json'], { allowAbsent: true });
    return (await readFile(file)).toString('utf8');
  } catch {
    return null;
  }
};

/**
 * Under the system's lock: the files one at a time, then one system.json write and one state.json write
 * for all of them. Answers what was added and refused, whether system.json took the entries and whether the files
 * went into `group`.
 */
const addUnderLock = async (
  ctx: ServiceContext,
  id: string,
  files: AsyncIterable<AddFile | { name: string; reason: string }>,
  group: string | null = null,
): Promise<{ added: { rel: string; kind: UploadKind; bytes: number }[]; refused: { name: string; reason: string }[]; recorded: boolean; filed: boolean }> => {
  const store = ensureSystemStore(ctx);
  const result = await store.withLock(id, async () => {
    const systemDir = await store.dir(id);
    const state = await store.readState(id);
    // A repo-backed system refuses brand files with 422 `read-only` (S8, AD-20): again under the lock,
    // so a home adopted while the request waited is honoured before anything is written.
    refuseReadOnly(state);
    // S1: a group named for the file must be there before anything is written.
    if (group !== null && !groupExists(await currentSystemJson(systemDir), group)) throw new ApiError('stale', ASSET_GROUP_GONE);
    const env: AddEnv = { ctx, id, systemDir, totals: await measure(systemDir) };
    const added: { rel: string; kind: UploadKind; bytes: number }[] = [];
    const refused: { name: string; reason: string }[] = [];
    for await (const file of files) {
      if ('reason' in file) {
        refused.push({ name: displayName(file.name), reason: file.reason });
        continue;
      }
      const outcome = 'staged' in file ? await writeStagedOne(env, file.name, file.staged) : await writeOne(env, file.name, file.kind, file.bytes);
      if ('reason' in outcome) refused.push({ name: displayName(file.name), reason: outcome.reason });
      else added.push({ ...outcome, bytes: 'staged' in file ? file.staged.size : file.bytes.length });
    }
    if (added.length === 0) return { added, refused, recorded: true, filed: true };
    const record = await recordInSystemJson(env, added, group);
    await store.updateStateLocked(id, (current) => {
      const brand = current.sources.brand?.files ?? [];
      const merged = [...brand, ...added.map((one) => one.rel).filter((rel) => !brand.includes(rel))].slice(0, 1000);
      return { ...current, sources: { ...current.sources, brand: { files: merged } } };
    });
    return { added, refused, ...record };
  });
  if (result.added.length > 0) {
    const touchedJson = result.recorded && !(group === null && result.added.every((one) => one.kind === 'media'));
    const changed = [...result.added.map((one) => one.rel), ...(touchedJson ? ['system.json'] : [])].sort();
    ctx.hub.emit({ slug: null, kind: 'system', system: id, systemChange: 'files', files: changed, origin: 'user' });
    // A user's addition is a new revision at once (AD-13), not after the agent's quiet period.
    await store.settleRevision(id);
  }
  return result;
};

/**
 * `POST /systems/:id/assets`: the upload is taken once (it is gone whatever the answer). A disk-staged upload (purpose
 * `media`, S1) is claimed for the media kind only and its file never outlives the call.
 */
export const addSystemAsset = async (ctx: ServiceContext, id: string, input: { uploadId: string; name: string; kind: UploadKind; group?: string }): Promise<AddSystemAssetResponse> => {
  const store = ensureSystemStore(ctx);
  const staged = ensureStagedUploads(ctx);
  const isStaged = staged.has(input.uploadId);
  const drop = async (): Promise<void> => {
    try {
      if (isStaged) await staged.discard(input.uploadId);
      else ctx.uploads.takeBytes(input.uploadId); // gone whatever the answer
    } catch {
      /* already gone or never there: the answer still stands */
    }
  };
  await store.dir(id); // 404 before the upload is consumed
  const state = await store.readState(id);
  if (state.home?.kind === 'repo') {
    await drop();
    refuseReadOnly(state);
  }
  const group = input.group ?? null;
  // Refused by type before the bytes are taken out of memory (they are dropped with the upload either way).
  const meta = checkAssetMeta(input.name, input.kind, 0);
  if (isStaged && input.kind !== 'media') {
    await drop();
    throw new ApiError('bad-request', 'Only a picture, video or PDF for an asset group is sent this way.');
  }
  let file: AddFile;
  let release: (() => Promise<void>) | null = null;
  if (isStaged) {
    const claimed = await staged.claim(input.uploadId, 'media');
    release = claimed.release;
    file = { name: input.name, kind: 'media', staged: claimed };
  } else {
    file = { name: input.name, kind: input.kind, bytes: ctx.uploads.takeBytes(input.uploadId) };
  }
  try {
    if (!meta.ok) throw new ApiError('invalid', meta.reason);
    const result = await addUnderLock(
      ctx,
      id,
      (async function* () {
        yield file;
      })(),
      group,
    );
    const refusal = result.refused[0];
    if (refusal !== undefined) throw new ApiError('invalid', refusal.reason);
    const added = result.added[0];
    if (added === undefined) throw new Error('assets: one file in, nothing added and nothing refused.');
    if (!result.recorded) throw new ApiError('conflict', notRecorded([added.rel.split('/').at(-1) ?? added.rel]));
    // `group` answers only where groups apply (media, or a file asked into one), so older answers keep their shape.
    const filedIn = group !== null && result.filed ? group : null;
    return { asset: { file: added.rel, kind: wireKind(added.kind), bytes: added.bytes, ...(group !== null || added.kind === 'media' ? { group: filedIn } : {}) }, refused: null };
  } finally {
    // A staged file that was moved into place is gone from staging; one that was refused is removed here.
    await release?.();
  }
};

/** A listed file that is something else once opened (swapped for a folder, a device or a pipe meanwhile). */
export const notPlainFileReason = (name: string): string => `${displayName(name)} isn't a plain file, so it wasn't added.`;

export type FolderFilesDeps = {
  /** Test seam: what the opened file is (default `handle.stat()`). */
  statOf?: (handle: FileHandle, abs: string) => Promise<{ isFile(): boolean; size: number }>;
};

/**
 * Read one regular file of the brand folder, refusing by name and size before opening and never following
 * a link. Every regular file the listing names ends as a file or a refusal, never dropped unsaid (KI-24).
 */
export async function* folderFiles(
  directory: string,
  deps: FolderFilesDeps = {},
): AsyncGenerator<{ name: string; kind: UploadKind | null; bytes: Buffer } | { name: string; reason: string }> {
  const statOf = deps.statOf ?? ((handle: FileHandle): Promise<{ isFile(): boolean; size: number }> => handle.stat());
  let listed: Dirent[];
  try {
    listed = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    const reason = code === 'EACCES' || code === 'EPERM' ? "Design Chamber isn't allowed to open it." : code === 'ENOENT' ? "It doesn't exist." : "It can't be opened right now.";
    throw new ApiError('bad-path', `Design Chamber can't read ${directory}. ${reason}`);
  }
  const entries = listed.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  let looked = 0;
  for (const entry of entries) {
    // A Dirent of a link is never isFile(): links are skipped, as are folders and dot files.
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    if (looked >= FOLDER_FILES_MAX) break;
    looked += 1;
    const abs = path.join(directory, entry.name);
    const byName = checkAssetMeta(entry.name, null, 0);
    if (!byName.ok) {
      yield { name: entry.name, reason: byName.reason }; // never opened (a key or .env file stays unread)
      continue;
    }
    // O_NOFOLLOW where the platform has it: a file swapped for a link after the listing is not followed.
    const handle = await open(abs, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)).catch(() => null);
    if (handle === null) {
      yield { name: entry.name, reason: `Design Chamber can't open ${displayName(entry.name)}.` };
      continue;
    }
    try {
      const info = await statOf(handle, abs);
      if (!info.isFile()) {
        yield { name: entry.name, reason: notPlainFileReason(entry.name) };
        continue;
      }
      const bySize = checkAssetMeta(entry.name, null, info.size);
      if (!bySize.ok) {
        yield { name: entry.name, reason: bySize.reason };
        continue;
      }
      const cap = info.size;
      const bytes = Buffer.alloc(cap);
      let filled = 0;
      while (filled < cap) {
        const { bytesRead } = await handle.read(bytes, filled, cap - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      // `byName` and `bySize` were checked with no kind, so this is the type's own, never `icon`.
      // A picture goes with no kind: whether it is a logo or a reference is decided from what it looks like (Phase 4 A4).
      yield { name: entry.name, kind: bySize.group === 'image' ? null : (bySize.kind as UploadKind), bytes: bytes.subarray(0, filled) };
    } finally {
      await handle.close();
    }
  }
}

/** `POST /systems/:id/assets/from-folder`. */
export const addAssetsFromFolder = async (ctx: ServiceContext, id: string, directory: string): Promise<AssetsFromFolderResponse> => {
  const store = ensureSystemStore(ctx);
  await store.dir(id);
  refuseReadOnly(await store.readState(id)); // before the folder is even looked at
  const folder = await validateScanFolder(directory, ctx.settings.root(), { insideRootSentence: 'Pick a folder outside your Designs folder.' });
  const result = await addUnderLock(ctx, id, folderFiles(folder));
  if (!result.recorded) throw new ApiError('conflict', notRecorded(result.added.map((one) => one.rel.split('/').at(-1) ?? one.rel)));
  return { added: result.added.map(({ rel, kind }) => ({ file: rel, kind: wireKind(kind) })), refused: result.refused };
};
