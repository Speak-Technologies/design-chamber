// The document bundler (docs/SPEC.md §4.1, §9.5): turns an agent-written HTML file and its
// local references into ONE self-contained HTML string, because a nested sandboxed frame
// cannot load guest blob URLs (F4) and relative URLs do not resolve inside a blob document.
//   <link rel=stylesheet>  → <style> with recursively processed CSS (@import, url())
//   <script src>           → inline script, `</script` escaped
//   images/fonts/media/srcset/poster/SVG href/style url() → data: URLs
//   <iframe src>           → recursively bundled data:text/html document
// Every reference is classified: local (inlined), missing, blocked (escapes the design
// folder, `<object data>`, file:/drive/UNC paths) or external (remote — left untouched, the
// host CSP blocks it and the UI reports it). Containment (paths.ts, SPEC §9.1): refs are
// classified with `isStrictlyInside`, and the live file source reads only through
// `resolveInside` (lexical rules + realpath, so symlink escapes are refused).
//
// Embedded data parts (documentation/specs/phase-4-data-technical.md AD-D18): an `<img data-dc-part="<slug>#<part>">`
// becomes a `<picture>` of two SVG `data:` URLs (dark `<source>`, light `<img>`) drawn by the data page's string
// backend, never a frame, a channel or a script. The pictures come from the one `PartPictures` provider that serves
// the design's folder (the data routes register it for the designs root); with none (a system folder, a test
// without one) the tag is left as authored. At most `DATA_EMBEDS_PER_DOC_MAX` per bundle, each page read once and
// each part drawn once per size; a part, page or link that can't be shown is a quiet picture with one sentence of
// ours. The picture is a leaf: its markup is ours and is never bundled again, so an embed can't embed anything.
//
// The tokenizer is deliberately tolerant (no HTML library): unknown markup passes through
// byte-for-byte, raw-text elements (script/style/title/textarea) follow the browser's
// "first closing tag wins" rule, and malformed attributes are kept as authored.

import type { Stats } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { BRIDGE_PLACEHOLDER } from '../shared/bridge-protocol.ts';
import { BUNDLE_CSS_DEPTH_MAX, BUNDLE_REFS_MAX, DATA_EMBED_SIDE_MAX, DATA_EMBEDS_PER_DOC_MAX, DATA_PART_REF_PATTERN, RENDER_DOC_MAX_BYTES } from '../shared/limits.ts';
import type { DesignWarning } from '../shared/types.ts';
import { findRawTextEnd, parseTagAt, RAW_TEXT_TAGS, WS, type Tag } from './html-tags.ts';
import { ApiError } from './http.ts';
import { isStrictlyInside, resolveInside } from './paths.ts';

/** Thrown by a FileSource when a reference resolves outside its root. */
export class RefBlocked extends Error {
  constructor(ref: string) {
    super(`Reference escapes the design folder: ${ref}`);
    this.name = 'RefBlocked';
  }
}

/** Thrown when the bundled output exceeds RENDER_DOC_MAX_BYTES. */
export class BundleTooLarge extends Error {
  readonly bytes: number;
  constructor(bytes: number) {
    super(`The bundled document is ${bytes} bytes, over the ${RENDER_DOC_MAX_BYTES}-byte limit.`);
    this.name = 'BundleTooLarge';
    this.bytes = bytes;
  }
}

/** Thrown when the entry document itself does not exist; callers map it to 422 `no-html`. */
export class BundleMissingEntry extends Error {
  constructor(entryRel: string) {
    super(`The document ${entryRel} does not exist.`);
    this.name = 'BundleMissingEntry';
  }
}

export type SourceFile = { bytes: Buffer; size: number; mtimeMs: number };

/**
 * Where the bundler reads design-relative paths (`/` separators) from: the live design
 * folder, or a version's object store. `read` answers `null` for "does not exist" and
 * throws `RefBlocked` for a reference that escapes the root.
 */
export type FileSource = {
  /** Absolute design folder: the lexical resolution base for references (both live and version sources). */
  root: string;
  read(rel: string): Promise<SourceFile | null>;
  /** Size+mtime without reading bytes (cache validation); `null` when absent. Optional: version sources are immutable. */
  stat?(rel: string): Promise<{ size: number; mtimeMs: number } | null>;
};

/** A file the bundle read — the render cache key is built from these (§9.5). */
export type BundleInput = { rel: string; size: number; mtimeMs: number };

export type BundleMode = 'render' | 'export';

export type BundleOptions = {
  /** `render` injects the bridge placeholder at the start of `<head>`; `export` never does. */
  mode: BundleMode;
  /** Test seam: the time for this bundle's part pictures (default `PART_PICTURES_TIME_MS`). */
  partsTimeMs?: number;
};

/** A data page one bundle embeds parts of, and the revision its pictures were drawn at (`''`: not settled, never matches). */
export type BundlePart = { slug: string; rev: string };

export type BundleResult = {
  html: string;
  /** Every file read while bundling (entry included), in first-read order. */
  inputs: BundleInput[];
  /** The data pages the document embeds parts of (AD-D18), in first-seen order; the render cache keys by them. */
  parts: BundlePart[];
  missing: string[];
  blocked: string[];
  external: string[];
  warnings: DesignWarning[];
};

// ---- MIME by extension (§9.5 table + html for iframe documents) ----

const MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.json': 'application/json',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.txt': 'text/plain',
};

export const mimeOf = (rel: string): string => MIME[path.extname(rel).toLowerCase()] ?? 'application/octet-stream';

export const dataUrlOf = (rel: string, bytes: Buffer): string => `data:${mimeOf(rel)};base64,${bytes.toString('base64')}`;

// ---- embedded data parts (AD-D18) ----

/** An embed's size in CSS px, whole, from `PART_SIDE_MIN` to `DATA_EMBED_SIDE_MAX`. */
export type PartSize = { width: number; height: number };
/**
 * For a whiteboard's card; a design's embed has neither. `inset`: the room left round the part inside the picture.
 * `exact`: a table too big for the size is cut at its edge, as the open board shows it, and not a larger picture.
 */
export type PartDrawOptions = { inset?: number; exact?: boolean };
/**
 * One part's picture in both schemes, SVG text drawn only from what the part shows. `asOf`: when its numbers are from.
 * `gone`: the page or the part isn't there, so the picture is the quiet sentence. `cut`: an `exact` picture that left
 * rows or columns out.
 */
export type PartSvgs = { light: string; dark: string; asOf?: string | null; gone?: true; cut?: true };

/**
 * A data page as one bundle sees it. `rev` changes whenever its pictures may (data.json and every dataset's file or
 * rows); `draw` never throws: a part that is gone or can't be drawn is a picture with its sentence.
 */
export type EmbeddedPage = { rev: string; draw(part: string, size: PartSize, options?: PartDrawOptions): Promise<PartSvgs> };

export type PartPictures = {
  /** Whether this provider serves documents of `designDir` (a design folder directly in its designs root). */
  claims(designDir: string): boolean;
  /** The page behind `slug` (pattern-checked by the caller); a slug that is no data page answers a page whose every part is gone. */
  page(slug: string): Promise<EmbeddedPage>;
  /** The quiet picture with one sentence of ours, for a link the bundler can't follow. */
  message(sentence: string, size: PartSize): PartSvgs;
  /** When a part's numbers are from, in the window's own way of writing it; absent, the caller's plain default. */
  asOfLine?(iso: string | null): Promise<string | null>;
};

const partProviders = new Set<PartPictures>();

/** Serve embedded parts for the designs `provider` claims; answers the unregister (called on dispose). */
export const registerPartPictures = (provider: PartPictures): (() => void) => {
  partProviders.add(provider);
  return () => void partProviders.delete(provider);
};

/** The provider for `designDir`, or null (then embeds are left as authored). */
export const partPicturesFor = (designDir: string): PartPictures | null => {
  for (const provider of partProviders) if (provider.claims(designDir)) return provider;
  return null;
};

/** The revision of each data page now (the render cache compares them with the ones a cached document was drawn at). */
export const partRevisions = async (designDir: string, slugs: readonly string[]): Promise<Map<string, string> | null> => {
  const provider = partPicturesFor(designDir);
  if (provider === null) return null;
  const out = new Map<string, string>();
  for (const slug of slugs) {
    try {
      out.set(slug, (await provider.page(slug)).rev);
    } catch {
      out.set(slug, '');
    }
  }
  return out;
};

export const PART_SIDE_MIN = 40;
/** An embed without a width or height: the size Copy part link suggests. */
export const PART_DEFAULT_SIZE: PartSize = { width: 600, height: 320 };
/** One scheme's SVG; a larger one is the quiet picture instead. */
export const PART_SVG_BYTES_MAX = 512 * 1024;
/** Every embed's SVG in one bundle, both schemes; past it the rest are quiet pictures. */
export const PART_SVG_BUNDLE_BYTES_MAX = 8 * 1024 * 1024;
/** Time for all the pictures of one bundle; a part not drawn by then is a quiet picture and the render is not cached as settled. */
export const PART_PICTURES_TIME_MS = 15_000;

export const PART_GONE = "This part isn't there any more.";
export const PART_LINK_UNREADABLE = "This part link isn't one Design Chamber reads. Copy the part link again.";
export const PART_TOO_BIG = 'This part is too big to show here. Open the data page to see it.';
export const PART_TOO_SLOW = 'This part took too long to draw. Reload to try again.';

const sideOf = (value: string | null | undefined, fallback: number): number => {
  if (typeof value !== 'string' || !/^\s*[0-9]{1,6}\s*$/.test(value)) return fallback;
  return Math.min(DATA_EMBED_SIDE_MAX, Math.max(PART_SIDE_MIN, Number(value)));
};

/** The `<picture>` that stands for one embed: our markup, base64 `data:` URLs (no quote, `<` or `&` can occur), the agent's other attributes kept on the `<img>`. */
const pictureMarkup = (ref: string | null, svgs: PartSvgs, size: PartSize, keptAttrs: string, altAttr: string): string => {
  const url = (svg: string): string => `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  const refAttr = ref === null ? '' : ` data-dc-part="${escapeAttr(ref)}"`;
  return (
    `<picture${refAttr}><source media="(prefers-color-scheme: dark)" srcset="${url(svgs.dark)}">` +
    `<img${keptAttrs} src="${url(svgs.light)}" width="${size.width}" height="${size.height}"${altAttr}></picture>`
  );
};

// ---- reference classification (pure) ----

export type RefClass =
  | { kind: 'skip' } // empty, fragment, data:, blob:, javascript:, mailto:… — left untouched, not reported
  | { kind: 'external'; url: string }
  | { kind: 'blocked'; why: string }
  | { kind: 'local'; rel: string };

const SKIP_SCHEMES = new Set(['data', 'blob', 'about', 'javascript', 'mailto', 'tel', 'sms', 'callto']);
const EXTERNAL_SCHEMES = new Set(['http', 'https', 'ws', 'wss', 'ftp']);

const stripQueryFragment = (ref: string): string => {
  const at = ref.search(/[?#]/);
  return at === -1 ? ref : ref.slice(0, at);
};

const tryDecode = (ref: string): string => {
  try {
    return decodeURIComponent(ref);
  } catch {
    return ref;
  }
};

/**
 * Classify one reference found in a document or CSS file.
 * `baseRelDir` is the design-relative directory of the file containing the ref (`/` separators,
 * `''` at the design root); `designDir` is the absolute design folder.
 * Root-relative refs (`/assets/x.png`) resolve against the design root — tolerant, because a
 * blob document has no server root to resolve against.
 */
export const classifyRef = (rawRef: string, baseRelDir: string, designDir: string): RefClass => {
  const ref = rawRef.trim();
  if (ref === '' || ref.startsWith('#')) return { kind: 'skip' };
  if (ref.startsWith('\\\\')) return { kind: 'blocked', why: 'UNC paths are not rendered' };
  if (/^[A-Za-z]:[/\\]/.test(ref)) return { kind: 'blocked', why: 'absolute drive paths are not rendered' };
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(ref);
  if (scheme) {
    const name = (scheme[1] ?? '').toLowerCase();
    if (SKIP_SCHEMES.has(name)) return { kind: 'skip' };
    if (EXTERNAL_SCHEMES.has(name)) return { kind: 'external', url: ref };
    if (name === 'file') return { kind: 'blocked', why: 'file: URLs are not rendered' };
    // Unknown scheme (chrome-extension:, app schemes): left untouched, reported so the user sees it did not load.
    return { kind: 'external', url: ref };
  }
  if (ref.startsWith('//')) return { kind: 'external', url: ref };

  const cleaned = stripQueryFragment(ref).replace(/\\/g, '/');
  if (cleaned === '') return { kind: 'skip' };
  const decoded = tryDecode(cleaned);
  if (decoded.includes('\u0000')) return { kind: 'blocked', why: 'the reference contains a NUL character' };
  const absolute = decoded.startsWith('/')
    ? path.resolve(designDir, `.${decoded}`)
    : path.resolve(designDir, ...baseRelDir.split('/').filter(Boolean), decoded);
  if (!isStrictlyInside(designDir, absolute)) return { kind: 'blocked', why: 'the reference points outside the design folder' };
  return { kind: 'local', rel: path.relative(path.resolve(designDir), absolute).split(path.sep).join('/') };
};

// ---- tolerant HTML tokenizer ----

const escapeAttr = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
/** An attribute value we write (a quiet picture's sentence): every markup character escaped. */
const escapeText = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const serializeTag = (tag: Tag, drop: ReadonlySet<string> = new Set()): string => {
  let out = `<${tag.name}`;
  for (const attr of tag.attrs) {
    if (drop.has(attr.name)) continue;
    out += attr.replaced !== undefined ? ` ${attr.name}="${escapeAttr(attr.replaced)}"` : ` ${attr.raw}`;
  }
  return out + (tag.selfClosing ? ' />' : '>');
};

/** The render-only mark on a `<style>` made from a `<link>` (AD-H3); dropped from any `<style>` the design wrote. */
const SOURCE_MARK: ReadonlySet<string> = new Set(['data-dc-src']);

/** `</script` inside inlined JS would end the element early in a browser; `<\/script` is the standard escape (case preserved). */
export const escapeScriptBody = (js: string): string => js.replace(/<\/script/gi, (match) => `<\\${match.slice(1)}`);

// ---- bundler state ----

type BundleState = {
  source: FileSource;
  designDir: string;
  inputs: Map<string, { size: number; mtimeMs: number }>;
  inlined: Set<string>;
  missing: Set<string>;
  blocked: Set<string>;
  external: Set<string>;
  warnings: DesignWarning[];
  warned: Set<string>;
  /** Documents currently being bundled (iframe recursion cycle + depth guard). */
  docStack: Set<string>;
  parts: PartState;
  /**
   * Render only (Phase 4 AD-H3): a `<style>` made from a `<link>` carries `data-dc-src` with the sheet's
   * design-relative path, so the Properties panel can say which file a rule came from. Exports stay clean.
   */
  markSources: boolean;
};

type PartState = {
  provider: PartPictures | null;
  /** Embeds seen in this bundle (the cap counts every one, shown or not). */
  count: number;
  /** One read per data page per bundle; the revision of the first read is the one recorded. */
  pages: Map<string, Promise<EmbeddedPage | null>>;
  /** One drawing per part and size per bundle. */
  drawn: Map<string, Promise<PartSvgs | null>>;
  revs: Map<string, string>;
  svgBytes: number;
  deadline: number;
};

const warn = (state: BundleState, code: string, message: string): void => {
  if (state.warned.has(code)) return;
  state.warned.add(code);
  state.warnings.push({ code, message });
};

type ResolveResult = { kind: 'file'; file: SourceFile } | { kind: 'missing' } | { kind: 'blocked' } | { kind: 'skip' };

/** Read one classified local ref, enforcing the 500-ref cap and recording the input for the cache key. */
const resolveLocal = async (rel: string, originalRef: string, state: BundleState): Promise<ResolveResult> => {
  if (!state.inlined.has(rel) && state.inlined.size >= BUNDLE_REFS_MAX) {
    warn(state, 'too-many-refs', `This design references more than ${BUNDLE_REFS_MAX} local files; the rest are left as they are and will not load.`);
    return { kind: 'skip' };
  }
  try {
    const file = await state.source.read(rel);
    if (file === null) {
      state.missing.add(originalRef.trim());
      return { kind: 'missing' };
    }
    state.inputs.set(rel, { size: file.size, mtimeMs: file.mtimeMs });
    state.inlined.add(rel);
    return { kind: 'file', file };
  } catch (error) {
    if (error instanceof RefBlocked) {
      state.blocked.add(originalRef.trim());
      return { kind: 'blocked' };
    }
    throw error;
  }
};

/** Classify + resolve; answers the data URL to write, or `null` to leave the reference as authored. */
const inlineRef = async (rawRef: string, baseRelDir: string, state: BundleState): Promise<string | null> => {
  const classified = classifyRef(rawRef, baseRelDir, state.designDir);
  if (classified.kind === 'skip') return null;
  if (classified.kind === 'external') {
    state.external.add(classified.url);
    return null;
  }
  if (classified.kind === 'blocked') {
    state.blocked.add(rawRef.trim());
    return null;
  }
  const resolved = await resolveLocal(classified.rel, rawRef, state);
  if (resolved.kind !== 'file') return null;
  return dataUrlOf(classified.rel, resolved.file.bytes);
};

// ---- CSS ----

/**
 * One `@import … ;` and what follows its address. Linear: an address without quotes stops at a bracket, a condition at a
 * line break, a quote, a brace or an `@`, and no run of spaces can be split two ways. An import that is never ended is none.
 */
export const IMPORT_RE = /@import\s+(?:url\(\s*(?!\s)(?:"([^"]*)"|'([^']*)'|([^\s'"()]+(?:\s+[^\s'"()]+)*)?)\s*\)|"([^"]*)"|'([^']*)')\s*([^\s;"'{}@][^;"'{}@\r\n]*)?;/gi;

/**
 * Where a CSS comment or string starts and ends, in order: an `@import` found inside one is not an import (the
 * browser never fetches it, and the Code panel's reader does not see one). One linear pass: an unclosed comment runs
 * to the end, an unclosed string to the end of its line, a backslash escapes the character after it.
 */
export const cssInertSpans = (css: string): [start: number, end: number][] => {
  const spans: [number, number][] = [];
  let i = 0;
  while (i < css.length) {
    const char = css[i];
    if (char === '\\') i += 2;
    else if (char === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      const end = close === -1 ? css.length : close + 2;
      spans.push([i, end]);
      i = end;
    } else if (char === '"' || char === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== char && css[j] !== '\n' && css[j] !== '\r' && css[j] !== '\f') j += css[j] === '\\' ? 2 : 1;
      const end = Math.min(css.length, j + 1);
      spans.push([i, end]);
      i = end;
    } else i += 1;
  }
  return spans;
};

const dirOfRel = (rel: string): string => {
  const dir = path.posix.dirname(rel);
  return dir === '.' ? '' : dir;
};

const processCss = async (css: string, baseRelDir: string, state: BundleState, depth: number, importStack: ReadonlySet<string>): Promise<string> => {
  if (depth > BUNDLE_CSS_DEPTH_MAX) {
    warn(state, 'css-depth', `CSS @import nesting is deeper than ${BUNDLE_CSS_DEPTH_MAX} levels; deeper files are not inlined.`);
    return css;
  }

  // 1. @import → inline the imported sheet (wrapped in @media when one was given).
  const jobs: Promise<{ start: number; end: number; replacement: string }>[] = [];
  const inert = cssInertSpans(css);
  let span = 0;
  const imports = new RegExp(IMPORT_RE.source, IMPORT_RE.flags);
  for (let match = imports.exec(css); match !== null; match = imports.exec(css)) {
    const start = match.index;
    // Matches come in order, so the spans are walked once. One inside a comment or a string is no import: the
    // search goes on from the end of that span, so an import right after the comment is still found.
    while (span < inert.length && (inert[span]?.[1] ?? 0) <= start) span += 1;
    const around = inert[span];
    if (around !== undefined && around[0] <= start) {
      imports.lastIndex = around[1];
      continue;
    }
    const rawUrl = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '';
    const media = (match[6] ?? '').trim();
    const end = start + match[0].length;
    jobs.push(
      (async () => {
        const classified = classifyRef(rawUrl, baseRelDir, state.designDir);
        if (classified.kind === 'external') {
          state.external.add(classified.url);
          return { start, end, replacement: match[0] };
        }
        if (classified.kind === 'skip') return { start, end, replacement: match[0] };
        if (classified.kind === 'blocked') {
          state.blocked.add(rawUrl.trim());
          return { start, end, replacement: match[0] };
        }
        if (importStack.has(classified.rel)) {
          warn(state, 'css-cycle', 'A CSS @import loop was found; the repeated file is not inlined again.');
          return { start, end, replacement: `/* Design Chamber: skipped @import cycle ${classified.rel} */` };
        }
        const resolved = await resolveLocal(classified.rel, rawUrl, state);
        if (resolved.kind !== 'file') {
          return { start, end, replacement: `/* Design Chamber: missing @import ${rawUrl.trim()} */` };
        }
        const inner = await processCss(resolved.file.bytes.toString('utf8'), dirOfRel(classified.rel), state, depth + 1, new Set([...importStack, classified.rel]));
        return { start, end, replacement: media === '' ? inner : `@media ${media} {\n${inner}\n}` };
      })(),
    );
  }
  const replacements = await Promise.all(jobs);
  if (replacements.length > 0) {
    replacements.sort((a, b) => a.start - b.start);
    let out = '';
    let pos = 0;
    for (const r of replacements) {
      out += css.slice(pos, r.start) + r.replacement;
      pos = r.end;
    }
    css = out + css.slice(pos);
  }

  // 2. url() → data URLs. Manual scan: quotes and spaces inside values must not confuse it.
  const lower = css.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const idx = lower.indexOf('url(', i);
    if (idx === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, idx);
    let j = idx + 4;
    while (j < css.length && WS.has(css[j] ?? '')) j += 1;
    const quote = css[j];
    let urlText: string;
    let after: number;
    if (quote === '"' || quote === "'") {
      const close = css.indexOf(quote, j + 1);
      if (close === -1) {
        out += css.slice(idx);
        break;
      }
      urlText = css.slice(j + 1, close);
      after = close + 1;
      while (after < css.length && WS.has(css[after] ?? '')) after += 1;
      if (css[after] !== ')') {
        out += css.slice(idx, idx + 4);
        i = idx + 4;
        continue;
      }
      after += 1;
    } else {
      const urlStart = j;
      while (j < css.length && css[j] !== ')' && !WS.has(css[j] ?? '')) j += 1;
      urlText = css.slice(urlStart, j);
      while (j < css.length && WS.has(css[j] ?? '')) j += 1;
      if (css[j] !== ')') {
        out += css.slice(idx, idx + 4);
        i = idx + 4;
        continue;
      }
      after = j + 1;
    }
    const dataUrl = await inlineRef(urlText, baseRelDir, state);
    // data: URLs contain no space, quote or `)`, so an unquoted url() token stays valid CSS.
    out += dataUrl === null ? css.slice(idx, after) : `url(${dataUrl})`;
    i = after;
  }
  return out;
};

// ---- HTML ----

const MODULE_IMPORT_RE = /(?:\bfrom|\bimport)\s*\(?\s*['"]\.{1,2}\//;

type UrlAttrPlan = 'data' | 'srcset' | 'css' | 'object-data' | 'iframe-src';

const urlAttrPlan = (tagLower: string, attrName: string): UrlAttrPlan | null => {
  if (attrName === 'srcset' && (tagLower === 'img' || tagLower === 'source')) return 'srcset';
  if (attrName === 'style') return 'css';
  if (attrName === 'data' && tagLower === 'object') return 'object-data';
  if (attrName === 'src') return tagLower === 'iframe' || tagLower === 'frame' ? 'iframe-src' : 'data';
  if (attrName === 'poster' && (tagLower === 'video' || tagLower === 'audio')) return 'data';
  // SVG: <image href>, <use href>, and xlink:href on any element.
  if (attrName === 'xlink:href') return 'data';
  if (attrName === 'href' && (tagLower === 'image' || tagLower === 'use')) return 'data';
  return null;
};

const rewriteSrcset = async (value: string, baseRelDir: string, state: BundleState): Promise<string> => {
  const parts = value.split(',').map(async (candidate) => {
    const trimmed = candidate.trim();
    if (trimmed === '') return candidate;
    const split = trimmed.split(/\s+/);
    const url = split[0] ?? '';
    const descriptor = split.slice(1).join(' ');
    const dataUrl = await inlineRef(url, baseRelDir, state);
    const rewritten = dataUrl ?? url;
    return descriptor === '' ? rewritten : `${rewritten} ${descriptor}`;
  });
  return (await Promise.all(parts)).join(', ');
};

/** Bundle a nested document for an `<iframe src>`; returns its data: URL, or null to leave as authored. */
const bundleSubDocument = async (rel: string, originalRef: string, state: BundleState): Promise<string | null> => {
  if (state.docStack.has(rel)) {
    warn(state, 'iframe-cycle', 'An iframe embeds a document that embeds it back; the repeated frame is not inlined.');
    state.blocked.add(originalRef.trim());
    return null;
  }
  if (state.docStack.size >= BUNDLE_CSS_DEPTH_MAX) {
    warn(state, 'iframe-depth', `Nested iframes are deeper than ${BUNDLE_CSS_DEPTH_MAX} levels; deeper frames are not inlined.`);
    return null;
  }
  const resolved = await resolveLocal(rel, originalRef, state);
  if (resolved.kind !== 'file') return null;
  state.docStack.add(rel);
  try {
    const html = await processHtml(resolved.file.bytes.toString('utf8'), dirOfRel(rel), state);
    return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  } finally {
    state.docStack.delete(rel);
  }
};

const handleIframeSrc = async (rawRef: string, baseRelDir: string, state: BundleState): Promise<string | null> => {
  const classified = classifyRef(rawRef, baseRelDir, state.designDir);
  if (classified.kind === 'skip') return null;
  if (classified.kind === 'external') {
    state.external.add(classified.url);
    return null;
  }
  if (classified.kind === 'blocked') {
    state.blocked.add(rawRef.trim());
    return null;
  }
  return bundleSubDocument(classified.rel, rawRef, state);
};

/** Attributes the picture writes itself, so the agent's are dropped from the `<img>`. */
const PART_OWN_ATTRS: ReadonlySet<string> = new Set(['data-dc-part', 'src', 'srcset', 'sizes', 'width', 'height', 'alt']);

const withinTime = async <T>(work: Promise<T>, deadline: number): Promise<T | 'late'> => {
  const left = deadline - Date.now();
  if (left <= 0) return 'late';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), left);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * One `<img data-dc-part>` as its `<picture>`, or null to leave it as authored (past the cap). Never throws: a
 * provider failure, a slow page or an oversized picture is the quiet picture, and the page's revision is then
 * recorded as unsettled so the render cache never keeps it.
 */
const embedPart = async (tag: Tag, baseRelDir: string, state: BundleState): Promise<string | null> => {
  const parts = state.parts;
  const provider = parts.provider;
  if (provider === null) return null;
  if (parts.count >= DATA_EMBEDS_PER_DOC_MAX) {
    warn(state, 'too-many-parts', `This design shows more than ${DATA_EMBEDS_PER_DOC_MAX} data parts; the rest show their text instead.`);
    return null;
  }
  parts.count += 1;
  const attrOf = (name: string): string | null => tag.attrs.find((attr) => attr.name === name)?.value ?? null;
  const size: PartSize = { width: sideOf(attrOf('width'), PART_DEFAULT_SIZE.width), height: sideOf(attrOf('height'), PART_DEFAULT_SIZE.height) };
  // The agent's other attributes stay on the <img> as authored (its class, its style with its url() inlined).
  const kept = tag.attrs.filter((attr) => !PART_OWN_ATTRS.has(attr.name));
  await Promise.all(
    kept.map(async (attr) => {
      if (attr.value !== null && attr.name === 'style') attr.replaced = await processCss(attr.value, baseRelDir, state, 0, new Set());
    }),
  );
  const keptAttrs = kept.map((attr) => (attr.replaced !== undefined ? ` ${attr.name}="${escapeAttr(attr.replaced)}"` : ` ${attr.raw}`)).join('');
  // The agent's alt as authored (its own document); the quiet picture says its own sentence instead.
  const authoredAlt = tag.attrs.find((attr) => attr.name === 'alt');
  const quiet = (sentence: string): string => pictureMarkup(null, provider.message(sentence, size), size, keptAttrs, ` alt="${escapeText(sentence)}"`);

  const ref = attrOf('data-dc-part') ?? '';
  if (!DATA_PART_REF_PATTERN.test(ref)) return quiet(PART_LINK_UNREADABLE);
  const hash = ref.indexOf('#');
  const slug = ref.slice(0, hash);
  const partId = ref.slice(hash + 1);

  let pageAsk = parts.pages.get(slug);
  if (pageAsk === undefined) {
    pageAsk = provider.page(slug).catch(() => null);
    parts.pages.set(slug, pageAsk);
  }
  const page = await withinTime(pageAsk, parts.deadline);
  if (page === 'late' || page === null) {
    parts.revs.set(slug, '');
    return quiet(page === 'late' ? PART_TOO_SLOW : PART_GONE);
  }
  if (!parts.revs.has(slug)) parts.revs.set(slug, page.rev);

  const drawKey = `${slug}#${partId}@${size.width}x${size.height}`;
  let drawAsk = parts.drawn.get(drawKey);
  if (drawAsk === undefined) {
    drawAsk = page.draw(partId, size).catch(() => null);
    parts.drawn.set(drawKey, drawAsk);
  }
  const svgs = await withinTime(drawAsk, parts.deadline);
  if (svgs === 'late' || svgs === null) {
    parts.revs.set(slug, '');
    return quiet(svgs === 'late' ? PART_TOO_SLOW : PART_GONE);
  }
  const bytes = Buffer.byteLength(svgs.light, 'utf8') + Buffer.byteLength(svgs.dark, 'utf8');
  if (Buffer.byteLength(svgs.light, 'utf8') > PART_SVG_BYTES_MAX || Buffer.byteLength(svgs.dark, 'utf8') > PART_SVG_BYTES_MAX) return quiet(PART_TOO_BIG);
  // Every use is inlined again, so every use counts towards the bundle's budget (a repeat is drawn only once).
  if (parts.svgBytes + bytes > PART_SVG_BUNDLE_BYTES_MAX) return quiet(PART_TOO_BIG);
  parts.svgBytes += bytes;
  return pictureMarkup(ref, svgs, size, keptAttrs, authoredAlt === undefined ? ' alt=""' : ` ${authoredAlt.raw}`);
};

const LINK_URL_RELS = new Set(['icon', 'shortcut', 'apple-touch-icon', 'preload', 'modulepreload']);

const processHtml = async (text: string, baseRelDir: string, state: BundleState): Promise<string> => {
  let out = '';
  let pos = 0;
  const len = text.length;
  while (pos < len) {
    const lt = text.indexOf('<', pos);
    if (lt === -1) {
      out += text.slice(pos);
      break;
    }
    out += text.slice(pos, lt);
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      const stop = end === -1 ? len : end + 3;
      out += text.slice(lt, stop);
      pos = stop;
      continue;
    }
    if (text.startsWith('<!', lt) || text.startsWith('<?', lt) || text.startsWith('</', lt)) {
      const gt = text.indexOf('>', lt);
      const stop = gt === -1 ? len : gt + 1;
      out += text.slice(lt, stop);
      pos = stop;
      continue;
    }
    const tag = parseTagAt(text, lt);
    if (tag === null) {
      out += '<';
      pos = lt + 1;
      continue;
    }

    // Raw-text elements: their content is text, ended by the first matching close tag.
    if (RAW_TEXT_TAGS.has(tag.lower)) {
      const contentEnd = findRawTextEnd(text, tag.end, tag.lower);
      const content = text.slice(tag.end, contentEnd);
      if (tag.lower === 'script') {
        const src = tag.attrs.find((attr) => attr.name === 'src');
        if (src?.value) {
          const classified = classifyRef(src.value, baseRelDir, state.designDir);
          let body: string | null = null;
          if (classified.kind === 'local') {
            const resolved = await resolveLocal(classified.rel, src.value, state);
            if (resolved.kind === 'file') body = escapeScriptBody(resolved.file.bytes.toString('utf8'));
          } else if (classified.kind === 'external') {
            state.external.add(classified.url);
          } else if (classified.kind === 'blocked') {
            state.blocked.add(src.value.trim());
          }
          if (body === null) {
            // External, blocked or missing: leave the tag exactly as authored (the CSP-blocked load stays visible).
            out += serializeTag(tag) + content;
          } else {
            if (MODULE_IMPORT_RE.test(body)) {
              warn(state, 'module-import', 'A script imports another file with a relative path; imports cannot load inside Design Chamber. Ask the agent to bundle the script into one file.');
            }
            out += serializeTag(tag, new Set(['src'])) + body;
          }
        } else {
          if (content !== '' && MODULE_IMPORT_RE.test(content)) {
            warn(state, 'module-import', 'A script imports another file with a relative path; imports cannot load inside Design Chamber. Ask the agent to bundle the script into one file.');
          }
          out += serializeTag(tag) + content;
        }
      } else if (tag.lower === 'style') {
        // Render (AD-H3): only the bundler names a rule's file, so a `data-dc-src` the design wrote itself is dropped.
        out += serializeTag(tag, state.markSources ? SOURCE_MARK : undefined) + (await processCss(content, baseRelDir, state, 0, new Set()));
      } else {
        // title/textarea: text only, never rewritten.
        out += text.slice(lt, contentEnd);
      }
      pos = contentEnd;
      continue;
    }

    if (tag.lower === 'link') {
      const rel = (tag.attrs.find((attr) => attr.name === 'rel')?.value ?? '').toLowerCase();
      const relTokens = new Set(rel.split(/[\s,]+/).filter(Boolean));
      const href = tag.attrs.find((attr) => attr.name === 'href');
      if (relTokens.has('stylesheet') && href?.value) {
        const classified = classifyRef(href.value, baseRelDir, state.designDir);
        let css: string | null = null;
        if (classified.kind === 'local') {
          const resolved = await resolveLocal(classified.rel, href.value, state);
          if (resolved.kind === 'file') css = await processCss(resolved.file.bytes.toString('utf8'), dirOfRel(classified.rel), state, 0, new Set([classified.rel]));
        } else if (classified.kind === 'external') {
          state.external.add(classified.url);
        } else if (classified.kind === 'blocked') {
          state.blocked.add(href.value.trim());
        }
        if (css === null) {
          out += serializeTag(tag);
        } else {
          const media = tag.attrs.find((attr) => attr.name === 'media');
          const mark = state.markSources && classified.kind === 'local' ? ` data-dc-src="${escapeAttr(classified.rel)}"` : '';
          out += `<style${mark}${media?.value ? ` media="${escapeAttr(media.value)}"` : ''}>${css}</style>`;
        }
        pos = tag.end;
        continue;
      }
      if (href?.value && [...relTokens].some((token) => LINK_URL_RELS.has(token))) {
        const dataUrl = await inlineRef(href.value, baseRelDir, state);
        if (dataUrl !== null) href.replaced = dataUrl;
      }
      out += serializeTag(tag);
      pos = tag.end;
      continue;
    }

    if (tag.lower === 'img' && state.parts.provider !== null && tag.attrs.some((attr) => attr.name === 'data-dc-part')) {
      const picture = await embedPart(tag, baseRelDir, state);
      if (picture !== null) {
        out += picture;
        pos = tag.end;
        continue;
      }
    }

    // Generic attribute rewriting (img/video/source/input/embed/object/svg…).
    const jobs: Promise<void>[] = [];
    for (const attr of tag.attrs) {
      if (attr.value === null) continue;
      const plan = urlAttrPlan(tag.lower, attr.name);
      if (plan === null) continue;
      if (plan === 'object-data') {
        // CSP object-src 'none': plugin content never renders. Report, leave as authored.
        state.blocked.add(attr.value.trim());
        continue;
      }
      const value = attr.value;
      jobs.push(
        (async () => {
          let replaced: string | null = null;
          if (plan === 'srcset') replaced = await rewriteSrcset(value, baseRelDir, state);
          else if (plan === 'css') replaced = await processCss(value, baseRelDir, state, 0, new Set());
          else if (plan === 'iframe-src') replaced = await handleIframeSrc(value, baseRelDir, state);
          else replaced = await inlineRef(value, baseRelDir, state);
          if (replaced !== null) attr.replaced = replaced;
        })(),
      );
    }
    await Promise.all(jobs);
    out += serializeTag(tag);
    pos = tag.end;
  }
  return out;
};

/** Inject the bridge placeholder at the start of `<head>` (creating one when the document has none). */
export const injectBridgePlaceholder = (html: string): string => {
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + BRIDGE_PLACEHOLDER + html.slice(at);
  }
  const htmlTag = /<html(?:\s[^>]*)?>/i.exec(html);
  const anchor = htmlTag ?? /<!doctype[^>]*>/i.exec(html);
  if (anchor) {
    const at = anchor.index + anchor[0].length;
    return `${html.slice(0, at)}<head>${BRIDGE_PLACEHOLDER}</head>${html.slice(at)}`;
  }
  // A fragment without html/head: the comment is inert and the guest still finds it.
  return BRIDGE_PLACEHOLDER + html;
};

/**
 * Bundle one design document into a single self-contained HTML string.
 * `entryRel` is design-relative with `/` separators (`index.html`, `screens/home.html`).
 * Throws `BundleMissingEntry` when the entry does not exist and `BundleTooLarge` over the cap.
 */
export const bundleDocument = async (source: FileSource, entryRel: string, options: BundleOptions): Promise<BundleResult> => {
  const entry = await source.read(entryRel).catch((error: unknown) => {
    if (error instanceof RefBlocked) throw new BundleMissingEntry(entryRel);
    throw error;
  });
  if (entry === null) throw new BundleMissingEntry(entryRel);
  const designDir = path.resolve(source.root);
  const state: BundleState = {
    source,
    designDir,
    inputs: new Map([[entryRel, { size: entry.size, mtimeMs: entry.mtimeMs }]]),
    inlined: new Set(),
    missing: new Set(),
    blocked: new Set(),
    external: new Set(),
    warnings: [],
    warned: new Set(),
    docStack: new Set([entryRel]),
    parts: {
      provider: partPicturesFor(designDir),
      count: 0,
      pages: new Map(),
      drawn: new Map(),
      revs: new Map(),
      svgBytes: 0,
      deadline: Date.now() + (options.partsTimeMs ?? PART_PICTURES_TIME_MS),
    },
    markSources: options.mode === 'render',
  };
  let html = await processHtml(entry.bytes.toString('utf8'), dirOfRel(entryRel), state);
  if (options.mode === 'render') html = injectBridgePlaceholder(html);

  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > RENDER_DOC_MAX_BYTES) throw new BundleTooLarge(bytes);

  return {
    html,
    inputs: [...state.inputs.entries()].map(([rel, meta]) => ({ rel, ...meta })),
    parts: [...state.parts.revs.entries()].map(([slug, rev]) => ({ slug, rev })),
    missing: [...state.missing],
    blocked: [...state.blocked],
    external: [...state.external],
    warnings: state.warnings,
  };
};

// ---- live-folder file source ----

const readFileSafe = (file: string): Promise<Buffer | null> => readFile(file).catch(() => null);
const statSafe = (file: string): Promise<Stats | null> => stat(file).catch(() => null);

/** Design-folder source: every path goes through `resolveInside` (lexical rules + realpath, so symlink/junction escapes are refused). */
export const createLiveFileSource = (designDir: string): FileSource => {
  /** The contained real path of `rel`; `RefBlocked` on any escape, `null` when the filesystem cannot answer (→ missing). */
  const resolveContained = async (rel: string): Promise<string | null> => {
    try {
      return await resolveInside(designDir, rel.split('/').filter((part) => part !== '' && part !== '.'));
    } catch (error) {
      if (error instanceof ApiError && error.code === 'bad-path') throw new RefBlocked(rel);
      return null; // ENOTDIR, EACCES… while resolving: treated as a missing file
    }
  };

  return {
    root: designDir,
    async read(rel) {
      const real = await resolveContained(rel);
      if (real === null) return null;
      const [bytes, info] = await Promise.all([readFileSafe(real), statSafe(real)]);
      if (bytes === null || info === null || !info.isFile()) return null; // absent, vanished mid-bundle, or a folder → missing
      return { bytes, size: info.size, mtimeMs: info.mtimeMs };
    },
    async stat(rel) {
      const real = await resolveContained(rel);
      if (real === null) return null;
      const info = await statSafe(real);
      if (info === null || !info.isFile()) return null;
      return { size: info.size, mtimeMs: info.mtimeMs };
    },
  };
};
