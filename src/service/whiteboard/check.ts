// The whiteboard's check (documentation/specs/phase-4-whiteboard-technical.md AD-26, AD-21; §12 item 18, §13): the
// `CheckAdapter` the generic engine shell runs in `dc check`, `design_check` and the service's Checks badge, the
// trusted render of a part, and the parts `dc look` can name. Nothing here uses the editor: the picture is the pure
// scene builder, the exports' page drawing and the SVG writer, so it works with no OpenChamber window open.
//
// - static: the folder's design files, board.json read bounded and parsed, the rules of check-rules.ts on the placed,
//   laid-out model, the media the board names, and the bundled fonts.
// - plan: `planBoardPictures` (picture-plan.ts); `--screen` on a board is refused with its sentence (exit 2).
// - renderTrusted(part): our own HTML around the SVG of the items that meet the part's region; every agent string
//   went through the SVG writer's `xmlText`/`xmlAttr`; fonts and pictures only as `data:` URLs of checked bytes; no
//   script. The engine serves it with `TRUSTED_DOCUMENT_CSP`, unchanged.
// - inspect: waits for the embedded fonts, then one capture of the part, named from validated ids only.
// - record: `render.board.pictures` instead of artboards.
//
// Reads go through `readPlainBounded` / `resolvePlainTarget` (no link is followed, every size is capped first);
// this module writes nothing itself: the engine writes the PNGs and check.json under `<dir>/.chamber/`.

import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { LookPart } from '../../shared/artifact-types.ts';
import { boardFindings, boardModel, boardPlain, lineIndexOf, pageLabel, parseFindings, planPagesOf, BOARD_FILE_REL, type BoardModel, type DrawFn, type PlaceFn } from '../../shared/board/check-rules.ts';
import { BOARD_FACES, type FaceId } from '../../shared/board/fonts/faces.ts';
import { flattenTopics } from '../../shared/board/mindmap/tree.ts';
import { parseBoard, type ParseBoardResult } from '../../shared/board/parse.ts';
import type { BoardFile, BoardItem } from '../../shared/board/schema.ts';
import { hiddenIds } from '../../shared/board/visible.ts';
import { planBoardPictures, type PlannedBoardPicture } from '../../shared/board/picture-plan.ts';
import { bytesSource, sniffMedia } from '../../shared/board/media-sniff.ts';
import { boxesMeet, type Scene, type SceneLook } from '../../shared/board/scene/build.ts';
import type { Box } from '../../shared/board/scene/shapes.ts';
import { sceneToSvg } from '../../shared/board/scene/svg-backend.ts';
import { cleanDetail, isDesignRelativeFile } from '../../shared/checks.ts';
import {
  BOARD_CHECK_PICTURE_SIDE_MAX,
  BOARD_CHECK_PNGS_MAX,
  BOARD_COORD_MAX,
  BOARD_FILE,
  BOARD_FILE_BYTES_MAX,
  BOARD_ID_PATTERN,
  BOARD_MEDIA_BYTES_MAX,
  BOARD_MEDIA_FILES_MAX,
  BOARD_PICTURE_BYTES_MAX,
  BOARD_SVG_PICTURE_BYTES_MAX,
  BOARD_VIDEO_BYTES_MAX,
  CHECK_FINDINGS_PER_CODE,
  THUMB_WIDTH,
} from '../../shared/limits.ts';
import type { BoardPictureRecord, CheckFindingData, Rect } from '../../shared/types.ts';
import type { CheckAdapter } from '../artifacts/registry.ts';
import type { BoardLookIndex } from '../look/board-plan.ts';
import type { InspectPage, InspectResult } from '../check/render.ts';
import { readPlainBounded } from '../root.ts';
import { resolvePlainTarget } from '../paths.ts';
import { contentMatches } from '../systems/assets.ts';
import { isSafeRel } from '../versions-index.ts';
import { picturesOf } from './export/pictures.ts';
import { drawPage } from './export/sheets.ts';
import { createLetterCase, type LetterCase, type ReadNames } from './letter-case.ts';
import { drawBoardParts, missingParts, withBoardParts } from './parts.ts';

/** `dc check --screen` / `design_check` `screens` on a board (AD-26). */
export const BOARD_SCREENS_REFUSAL = 'screens is for a canvas. To look closer at a whiteboard use dc look (design_look) with page:, section: or item:.';

/** Files at the top of a folder that belong to a page or canvas (contract A.9). */
const DESIGN_FILES = ['design.json', 'index.html', 'screens'] as const;
/** One bundled font file: a face is well under this. */
const FONT_BYTES_MAX = 2 * 1024 * 1024;
/** A picture embedded in a check picture as it is (no preview cache in W1): larger ones draw as a grey box. */
const INLINE_PICTURE_BYTES_MAX = 8 * 1024 * 1024;
/** All pictures embedded in one check picture together. */
const INLINE_PICTURES_TOTAL_MAX = 32 * 1024 * 1024;
/** The board's background in a picture when the look's is not a plain hex colour. */
const FALLBACK_BACKGROUND = '#ffffff';
const HEX_PAINT = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;

export type WhiteboardCheckDeps = {
  /** The light and dark renderings (scene/look.ts). Pictures use the light one. */
  looks: { light: SceneLook; dark: SceneLook };
  /** placement.ts `placeMissing`, so unpositioned items are placed as the editor places them. */
  place?: PlaceFn;
  /** Where the bundled `.woff2` files are; default: `dist/panel/fonts/` beside this bundle, else the source folder. */
  fontsDir?: string;
  /** Test seam: a folder's entry names, as a disk that ignores letter case lists them. */
  readNames?: ReadNames;
};

// ---- reading the board, once per file state ----

type Loaded =
  | { ok: true; key: string; text: string; parsed: Extract<ParseBoardResult, { ok: true }>; model: BoardModel; lineOf: (id: string) => number | undefined }
  | { ok: false; key: string; findings: CheckFindingData[] };

/** A board.json that could not be read: absent, a link, or over the size cap. */
const unreadable = async (dir: string, kind: 'absent' | 'refused'): Promise<CheckFindingData> => {
  const base = { file: BOARD_FILE_REL, screen: null, viewport: null } as const;
  if (kind === 'absent') return { code: 'board-invalid', ...base, detail: 'board.json is missing' };
  const info = await lstat(path.join(dir, BOARD_FILE)).catch(() => null);
  if (info !== null && info.isFile() && info.size > BOARD_FILE_BYTES_MAX) {
    return { code: 'board-cap', ...base, params: { count: info.size, max: BOARD_FILE_BYTES_MAX }, detail: `board.json is ${Math.ceil(info.size / (1024 * 1024))} MB, over the ${BOARD_FILE_BYTES_MAX / (1024 * 1024)} MB limit` };
  }
  return { code: 'board-invalid', ...base, detail: "board.json is a link or not a plain file, and Design Chamber doesn't follow links" };
};

/**
 * board.json read bounded and parsed, for `dc board` and the check text: the text and the board, or the sentence
 * that says why it can't be read (never a throw for a bad file).
 */
export const readBoardSource = async (dir: string): Promise<{ ok: true; text: string; board: BoardFile } | { ok: false; message: string }> => {
  const read = await readPlainBounded(dir, [BOARD_FILE], BOARD_FILE_BYTES_MAX);
  if (read.kind === 'absent') return { ok: false, message: 'This whiteboard has no board.json yet.' };
  if (read.kind !== 'ok') return { ok: false, message: `board.json can't be read: ${(await unreadable(dir, 'refused')).detail ?? 'it is not a plain file'}.` };
  const parsed = parseBoard(read.text);
  if (!parsed.ok) return { ok: false, message: `board.json can't be read: ${parseFindings(parsed)[0]?.detail ?? 'it is not a board'}. Fix it, then run this again.` };
  return { ok: true, text: read.text, board: parsed.board };
};

const fileKey = async (dir: string): Promise<string> => {
  const info = await lstat(path.join(dir, BOARD_FILE)).catch(() => null);
  return info === null ? `${dir}|-` : `${dir}|${info.size}|${info.mtimeMs}|${info.ctimeMs}|${info.ino}`;
};

// ---- fonts ----

const fontCandidates = (given: string | undefined): string[] => {
  if (given !== undefined) return [given];
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Bundled: dist/cli/dc.mjs and dist/service/main.js sit beside dist/panel/. From source: the font files themselves.
  return [path.resolve(here, '..', 'panel', 'fonts'), path.resolve(here, '..', '..', 'shared', 'board', 'fonts', 'files')];
};

/** Bytes of a regular file, at most `max`, or null (absent, a link, too big, unreadable). */
const readSmallFile = async (file: string, max: number): Promise<Buffer | null> => {
  try {
    const info = await lstat(file);
    // `!(size <= max)` also refuses a cap that is not a number.
    if (!info.isFile() || !(info.size <= max)) return null;
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(info.size);
      const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
};

const WOFF2 = Buffer.from('wOF2', 'latin1');

/** Every bundled face as a `data:` URL, and the faces that could not be read. */
export const loadFonts = async (given: string | undefined): Promise<{ fonts: Map<string, string>; missing: FaceId[] }> => {
  for (const dir of fontCandidates(given)) {
    const fonts = new Map<string, string>();
    const missing: FaceId[] = [];
    for (const face of BOARD_FACES) {
      const bytes = await readSmallFile(path.join(dir, ...face.file.split('/')), FONT_BYTES_MAX);
      if (bytes === null || !bytes.subarray(0, 4).equals(WOFF2)) missing.push(face.id);
      else fonts.set(face.id, `data:font/woff2;base64,${bytes.toString('base64')}`);
    }
    if (fonts.size > 0 || given !== undefined) return { fonts, missing };
  }
  return { fonts: new Map(), missing: BOARD_FACES.map((face) => face.id) };
};

// ---- media ----

const MEDIA_TYPES: Readonly<Record<string, { kind: 'picture' | 'svg' | 'video'; matches: (bytes: Uint8Array) => boolean; mime: string }>> = {
  png: { kind: 'picture', matches: (b) => contentMatches('png', b), mime: 'image/png' },
  jpg: { kind: 'picture', matches: (b) => contentMatches('jpg', b), mime: 'image/jpeg' },
  jpeg: { kind: 'picture', matches: (b) => contentMatches('jpeg', b), mime: 'image/jpeg' },
  webp: { kind: 'picture', matches: (b) => contentMatches('webp', b), mime: 'image/webp' },
  gif: { kind: 'picture', matches: (b) => Buffer.from(b.subarray(0, 6)).toString('latin1').startsWith('GIF8'), mime: 'image/gif' },
  avif: { kind: 'picture', matches: (b) => Buffer.from(b.subarray(4, 12)).toString('latin1').startsWith('ftypavi'), mime: 'image/avif' },
  svg: { kind: 'svg', matches: (b) => contentMatches('svg', b), mime: 'image/svg+xml' },
  mp4: { kind: 'video', matches: (b) => Buffer.from(b.subarray(4, 8)).toString('latin1') === 'ftyp', mime: 'video/mp4' },
  m4v: { kind: 'video', matches: (b) => Buffer.from(b.subarray(4, 8)).toString('latin1') === 'ftyp', mime: 'video/mp4' },
  mov: { kind: 'video', matches: (b) => Buffer.from(b.subarray(4, 8)).toString('latin1') === 'ftyp', mime: 'video/quicktime' },
  webm: { kind: 'video', matches: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3, mime: 'video/webm' },
};
const CAP_OF = { picture: BOARD_PICTURE_BYTES_MAX, svg: BOARD_SVG_PICTURE_BYTES_MAX, video: BOARD_VIDEO_BYTES_MAX } as const;

/** The media type of a file name, by its extension: own keys of `MEDIA_TYPES` only (never `constructor`, `__proto__`). */
const mediaTypeOf = (rel: string): (typeof MEDIA_TYPES)[string] | undefined => {
  const ext = extensionOf(rel);
  return Object.hasOwn(MEDIA_TYPES, ext) ? MEDIA_TYPES[ext] : undefined;
};

/** The byte cap of a media kind (own keys only), or 0 when the kind is not one of ours. */
const capOf = (kind: string): number => (Object.hasOwn(CAP_OF, kind) ? CAP_OF[kind as keyof typeof CAP_OF] : 0);

const extensionOf = (rel: string): string => {
  const base = rel.split('/').at(-1) ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

/** A media `src` the board may name: `assets/...`, lexically safe. */
const isMediaRel = (value: unknown): value is string => typeof value === 'string' && value.startsWith('assets/') && isSafeRel(value) && value.length <= 1_024;

/** The first bytes of a contained, plain file (no link followed), with its size; null when absent or refused. */
const headOf = async (dir: string, rel: string, length: number): Promise<{ size: number; head: Buffer } | null> => {
  try {
    const file = await resolvePlainTarget(dir, rel.split('/'));
    const handle = await open(file, 'r');
    try {
      const info = await handle.stat();
      const head = Buffer.alloc(Math.min(length, info.size));
      await handle.read(head, 0, head.length, 0);
      return { size: info.size, head };
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
};

const MB = 1024 * 1024;

/** The media findings: each `src` the board names, once, checked for presence, letter case, type and caps. */
const mediaFindings = async (dir: string, model: BoardModel, lineOf: (id: string) => number | undefined, signal: AbortSignal, readNames: ReadNames | undefined): Promise<CheckFindingData[]> => {
  const out: CheckFindingData[] = [];
  const perCode = new Map<CheckFindingData['code'], number>();
  const push = (finding: CheckFindingData): void => {
    const n = perCode.get(finding.code) ?? 0;
    perCode.set(finding.code, n + 1);
    if (n < CHECK_FINDINGS_PER_CODE) out.push(finding);
  };
  const seen = new Map<string, { size: number }>();
  const caseOf = createLetterCase(dir, readNames);
  let total = 0;
  for (const page of model.pages) {
    for (const item of page.page.items) {
      if (item.type !== 'image' && item.type !== 'video') continue;
      if (signal.aborted) return out;
      const src = item.src;
      const where = (code: CheckFindingData['code'], extra: Partial<CheckFindingData> = {}): CheckFindingData => {
        const line = lineOf(item.id);
        // The src is the finding's file only when it is under assets/ AND a name check.json keeps (`FILE_PATTERN`):
        // anything else (a space, an accent, a line break, a bidi control, a very long name) would go raw into the
        // agent's text and be dropped on read-back. Then the file is board.json and the src is the cleaned detail.
        const file = isMediaRel(src) && isDesignRelativeFile(src) ? src : BOARD_FILE_REL;
        // An assets/ name a check can't report: its own sentence ("rename it"), never "outside assets/".
        const unnamed = file === BOARD_FILE_REL && isMediaRel(src);
        const params = unnamed || extra.params !== undefined ? { params: { ...extra.params, ...(unnamed && extra.params?.field === undefined ? { field: 'name' } : {}) } } : {};
        return {
          code,
          file,
          screen: page.page.id,
          viewport: null,
          board: { page: page.page.id, ids: BOARD_ID_PATTERN.test(item.id) ? [item.id] : [], ...(line !== undefined ? { line } : {}) },
          ...(file === BOARD_FILE_REL && typeof src === 'string' ? { detail: cleanDetail(boardPlain(src), 80) } : {}),
          ...extra,
          ...params,
        };
      };
      if (!isMediaRel(src)) {
        push(where('board-media-missing'));
        continue;
      }
      if (seen.has(src) || seen.size >= BOARD_MEDIA_FILES_MAX + 1) continue;
      const type = mediaTypeOf(src);
      const read = await headOf(dir, src, type?.kind === 'svg' ? 4_096 : 64);
      const lettersWrong = (await caseOf(src)) === 'case';
      if (read === null || lettersWrong) {
        // Missing, or there only in another letter case. A disk that ignores case (Windows, macOS) still opens that
        // one, so it counts for nothing on every disk alike, as where it can't be opened: the findings never depend on the OS.
        push(where(lettersWrong ? 'board-media-case' : 'board-media-missing'));
        seen.set(src, { size: 0 });
        continue;
      }
      seen.set(src, { size: read.size });
      total += read.size;
      if (type === undefined || !type.matches(read.head) || (item.type === 'video') !== (type.kind === 'video')) {
        push(where('board-media-type'));
        continue;
      }
      const cap = capOf(type.kind);
      if (read.size > cap) push(where('board-media-cap', { params: { count: Math.ceil(read.size / MB), max: cap / MB, field: type.kind } }));
    }
  }
  // Past the cap of a code: one "and N more" entry (no file, no ids; `field: 'more'` keeps it apart from a cap finding).
  for (const [code, n] of perCode) {
    if (n > CHECK_FINDINGS_PER_CODE) out.push({ code, file: null, screen: null, viewport: null, params: { count: n - CHECK_FINDINGS_PER_CODE, field: 'more' } });
  }
  if (seen.size > BOARD_MEDIA_FILES_MAX) out.push({ code: 'board-media-cap', file: BOARD_FILE_REL, screen: null, viewport: null, params: { count: seen.size, max: BOARD_MEDIA_FILES_MAX, field: 'files' } });
  if (total > BOARD_MEDIA_BYTES_MAX) out.push({ code: 'board-media-cap', file: BOARD_FILE_REL, screen: null, viewport: null, params: { count: Math.ceil(total / MB), max: BOARD_MEDIA_BYTES_MAX / MB, field: 'total' } });
  return out;
};

/** The data parts whose page or part isn't there: a finding each, the first of the code's limit, then "and N more". */
const partFindings = async (dir: string, model: BoardModel, lineOf: (id: string) => number | undefined, signal: AbortSignal): Promise<CheckFindingData[]> => {
  const missing = await missingParts(dir, model.pages.map((page) => page.page), signal);
  const out = missing.slice(0, CHECK_FINDINGS_PER_CODE).map(({ id, page, ref, gone }): CheckFindingData => {
    const line = lineOf(id);
    return {
      code: 'board-part-missing',
      file: BOARD_FILE_REL,
      screen: page,
      viewport: null,
      board: { page, ids: BOARD_ID_PATTERN.test(id) ? [id] : [], ...(line !== undefined ? { line } : {}) },
      params: { field: gone },
      detail: ref,
    };
  });
  const more = missing.length - out.length;
  if (more > 0) out.push({ code: 'board-part-missing', file: null, screen: null, viewport: null, params: { count: more, field: 'more' } });
  return out;
};

/** A picture's bytes as a `data:` URL for a check picture: contained, named exactly, sniffed, capped; null otherwise (a grey box). */
const pictureDataUrl = async (dir: string, rel: string, caseOf: (rel: string) => Promise<LetterCase>): Promise<{ url: string; bytes: number } | null> => {
  if (!isMediaRel(rel)) return null;
  const type = mediaTypeOf(rel);
  if (type === undefined || type.kind === 'video') return null;
  try {
    const file = await resolvePlainTarget(dir, rel.split('/'));
    if ((await caseOf(rel)) === 'case') return null;
    const bytes = await readSmallFile(file, Math.min(INLINE_PICTURE_BYTES_MAX, capOf(type.kind)));
    if (bytes === null || !type.matches(bytes)) return null;
    // Only what the board itself would show: the magic alone lets a tiny file ask Chrome for an enormous decode.
    if (!(await sniffMedia(bytesSource(bytes), rel)).ok) return null;
    return { url: `data:${type.mime};base64,${bytes.toString('base64')}`, bytes: bytes.length };
  } catch {
    return null;
  }
};

// ---- parts ----

/** A planned picture as the engine carries it (a `LookPart`). */
const partOf = (picture: PlannedBoardPicture, pageIndex: number): LookPart => {
  const where = pageLabel(pageIndex);
  const what = picture.kind === 'page' ? 'whole page' : picture.kind === 'section' ? `section ${picture.section ?? ''}` : `items outside sections ${picture.area ?? ''}`;
  return {
    type: 'whiteboard',
    label: `${where}, ${what}${picture.tile === null ? '' : `, part ${picture.tile}`}`,
    kind: picture.kind,
    page: picture.page,
    ...(picture.section !== null ? { id: picture.section } : {}),
    region: { ...picture.region },
    scale: picture.scale,
    tile: picture.tile,
    name: picture.name,
    width: picture.width,
    height: picture.height,
    readable: picture.readable,
    cut: picture.cut,
  };
};

type CheckedPart = {
  kind: 'page' | 'section' | 'area' | 'item' | 'items' | 'region';
  page: string;
  section: string | null;
  region: Rect;
  scale: number;
  tile: number | null;
  name: string;
  width: number;
  height: number;
  readable: boolean;
  /** `dark` only when the part says exactly so (a look's `--scheme dark`); anything else is light. */
  scheme: 'light' | 'dark';
};

/** The part kinds a part may name: the check's three and the look's three (own words only, never a key lookup). */
const PART_KINDS: readonly string[] = ['page', 'section', 'area', 'item', 'items', 'region'];

/** How many holders up a group walk goes (a group in a group in a section ...), so a loop of groups ends. */
const GROUP_DEPTH_MAX = 64;

const REGION_LIMIT = BOARD_COORD_MAX * 4;
const NAME_PATTERN = /^[A-Za-z0-9_-]{1,110}$/;
const finiteIn = (value: unknown, limit: number): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/** A part handed back by the engine, checked before it is drawn (it is a plain JSON object). */
export const checkPart = (part: LookPart): CheckedPart | null => {
  const region = part.region;
  if (typeof region !== 'object' || region === null || Array.isArray(region)) return null;
  const { x, y, w, h } = region as Record<string, unknown>;
  if (!finiteIn(x, REGION_LIMIT) || !finiteIn(y, REGION_LIMIT) || !finiteIn(w, REGION_LIMIT) || !finiteIn(h, REGION_LIMIT) || w <= 0 || h <= 0) return null;
  const kind = typeof part.kind === 'string' && PART_KINDS.includes(part.kind) ? (part.kind as CheckedPart['kind']) : null;
  const scale = part.scale;
  if (kind === null || typeof part.page !== 'string' || !BOARD_ID_PATTERN.test(part.page)) return null;
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0 || scale > 1) return null;
  if (typeof part.name !== 'string' || !NAME_PATTERN.test(part.name)) return null;
  const section = typeof part.id === 'string' && BOARD_ID_PATTERN.test(part.id) ? part.id : null;
  const tile = typeof part.tile === 'number' && Number.isInteger(part.tile) && part.tile >= 1 && part.tile <= 99 ? part.tile : null;
  const width = Math.max(1, Math.min(BOARD_CHECK_PICTURE_SIDE_MAX, Math.round(w * scale)));
  const height = Math.max(1, Math.min(BOARD_CHECK_PICTURE_SIDE_MAX, Math.round(h * scale)));
  return { kind, page: part.page, section, region: { x, y, w, h }, scale, tile, name: part.name, width, height, readable: part.readable === true, scheme: part.scheme === 'dark' ? 'dark' : 'light' };
};

/** What a check or look page runs before its picture is taken: ours, constant, no board text in it. */
export const FONTS_READY = '(async () => { try { await document.fonts.ready; } catch (e) {} return true; })()';

/**
 * The page document around one SVG: ours, no script; the board background under it (null: nothing, for an export with
 * no background); an empty icon so the browser asks for no favicon.
 */
export const pictureDocument = (svg: string, background: string | null): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Board picture</title><link rel="icon" href="data:,"><style>html,body{margin:0;padding:0;overflow:hidden;background:${background === null ? 'transparent' : HEX_PAINT.test(background) ? background : FALLBACK_BACKGROUND}}svg{display:block}</style></head><body>${svg}</body></html>`;

// ---- the adapter ----

export type WhiteboardCheck = {
  check: CheckAdapter;
  renderTrusted: (dir: string, signal: AbortSignal, part?: LookPart) => Promise<{ html: string; width: number; height: number; dataPages?: string[] }>;
  lookParts: (dir: string, signal: AbortSignal) => Promise<LookPart[]>;
  /** The boxes `dc look` resolves its targets against (pages, sections, items, topics by id); null when board.json can't be read. */
  lookIndex: (dir: string, signal: AbortSignal) => Promise<BoardLookIndex | null>;
  /** What the check text names: board pages (in file order) and items; null when board.json can't be read. */
  facts: (dir: string) => Promise<{ pages: string[]; items: number } | null>;
};

/** A page as the exports draw it, so the check, thumbnails and `dc look` show what the editor shows. */
const asExported: DrawFn = (page, look, textCache) => drawPage(page, look, textCache).scene;

/** The library's cards and a chat card's preview are 16:10. */
const THUMB_ASPECT = 16 / 10;

/**
 * What the thumbnail pictures: everything on the page with a margin round it. A board wider than a card gets room above
 * and below, so a card shows all of it instead of its left end; a taller one keeps its shape and is cut at the bottom.
 */
export const thumbRegion = (bounds: Box | null): Box => {
  if (bounds === null) return { x: 0, y: 0, w: 960, h: 600 };
  const margin = Math.max(24, Math.max(bounds.w, bounds.h) * 0.05);
  const w = bounds.w + margin * 2;
  const own = bounds.h + margin * 2;
  const h = Math.max(own, w / THUMB_ASPECT);
  return { x: bounds.x - margin, y: bounds.y - margin - (h - own) / 2, w, h };
};

export const createWhiteboardCheck = (deps: WhiteboardCheckDeps): WhiteboardCheck => {
  let memo: Loaded | null = null;
  let darkMemo: { key: string; model: BoardModel } | null = null;
  let fontMemo: Promise<{ fonts: Map<string, string>; missing: FaceId[] }> | null = null;
  const fonts = (): Promise<{ fonts: Map<string, string>; missing: FaceId[] }> => {
    fontMemo ??= loadFonts(deps.fontsDir);
    return fontMemo;
  };

  /** The board read, parsed and placed, once per file state (static, plan and every part share it). */
  const load = async (dir: string): Promise<Loaded> => {
    const key = await fileKey(dir);
    if (memo !== null && memo.key === key) return memo;
    const read = await readPlainBounded(dir, [BOARD_FILE], BOARD_FILE_BYTES_MAX);
    if (read.kind !== 'ok') {
      memo = { ok: false, key, findings: [await unreadable(dir, read.kind)] };
      return memo;
    }
    const parsed = parseBoard(read.text);
    if (!parsed.ok) {
      memo = { ok: false, key, findings: parseFindings(parsed) };
      return memo;
    }
    const model = boardModel(parsed.board, deps.looks.light, deps.place, asExported);
    memo = { ok: true, key, text: read.text, parsed, model, lineOf: lineIndexOf(read.text) };
    return memo;
  };

  /** The same board built with the dark look (a look's `--scheme dark`), once per file state. */
  const darkModel = (loaded: Extract<Loaded, { ok: true }>): BoardModel => {
    if (darkMemo === null || darkMemo.key !== loaded.key) darkMemo = { key: loaded.key, model: boardModel(loaded.parsed.board, deps.looks.dark, deps.place, asExported) };
    return darkMemo.model;
  };

  const stopIfAborted = (signal: AbortSignal): void => {
    if (signal.aborted) throw new Error('The board check ran out of time before the files were read.');
  };

  const staticPass = async (dir: string, signal: AbortSignal): Promise<{ findings: CheckFindingData[] }> => {
    const findings: CheckFindingData[] = [];
    for (const name of DESIGN_FILES) {
      if ((await lstat(path.join(dir, name)).catch(() => null)) !== null) findings.push({ code: 'board-design-files', file: name, screen: null, viewport: null });
    }
    stopIfAborted(signal);
    const loaded = await load(dir);
    if (!loaded.ok) return { findings: [...findings, ...loaded.findings] };
    findings.push(...parseFindings(loaded.parsed));
    stopIfAborted(signal);
    findings.push(...boardFindings(loaded.model, deps.looks, loaded.lineOf));
    findings.push(...(await mediaFindings(dir, loaded.model, loaded.lineOf, signal, deps.readNames)));
    findings.push(...(await partFindings(dir, loaded.model, loaded.lineOf, signal)));
    if ((await fonts()).missing.length > 0) findings.push({ code: 'board-fonts-missing', file: null, screen: null, viewport: null });
    return { findings };
  };

  const plan: CheckAdapter['plan'] = async (dir, _signal, only) => {
    if (only !== null) return { refused: BOARD_SCREENS_REFUSAL };
    const loaded = await load(dir);
    // A board that can't be read is reported by the static pass; there is nothing to picture.
    if (!loaded.ok) return { parts: [], skipped: 0, notes: [] };
    const planned = planBoardPictures(planPagesOf(loaded.model));
    const indexOf = new Map(loaded.model.pages.map((page) => [page.page.id, page.index]));
    const parts = planned.pictures.map((picture) => partOf(picture, indexOf.get(picture.page) ?? 0));
    const notes: CheckFindingData[] = planned.gaps.slice(0, CHECK_FINDINGS_PER_CODE).map((gap) => {
      const field = gap.overview ? 'page' : gap.sections.length > 0 ? 'sections' : gap.areas > 0 ? 'areas' : 'tiles';
      const count = field === 'sections' ? gap.sections.length : field === 'areas' ? gap.areas : gap.pictures;
      return { code: 'board-pictures-partial', file: BOARD_FILE_REL, screen: gap.page, viewport: null, board: { page: gap.page, ids: gap.sections.slice(0, 20) }, params: { count, field } };
    });
    // Pages past the cap of 5 notes: one "and N more" (pages), like every other capped code.
    const morePages = planned.gaps.length - notes.length;
    if (morePages > 0) notes.push({ code: 'board-pictures-partial', file: BOARD_FILE_REL, screen: null, viewport: null, params: { count: morePages, field: 'more' } });
    return { parts, skipped: planned.skipped, notes };
  };

  const renderTrusted: WhiteboardCheck['renderTrusted'] = async (dir, signal, part) => {
    const loaded = await load(dir);
    if (!loaded.ok) throw new Error("board.json can't be read, so the board can't be pictured.");
    const first = loaded.model.pages[0];
    let checked: CheckedPart | null;
    if (part === undefined) {
      // The thumbnail: page 1 fit to `THUMB_WIDTH`, framed for the library's cards.
      if (first === undefined) throw new Error('The board has no pages.');
      const region = thumbRegion(first.scene.bounds);
      const scale = Math.min(1, THUMB_WIDTH / Math.max(1, region.w));
      checked = { kind: 'page', page: first.page.id, section: null, region, scale, tile: null, name: 'thumb', width: Math.max(1, Math.round(region.w * scale)), height: Math.max(1, Math.round(region.h * scale)), readable: false, scheme: 'light' };
    } else checked = checkPart(part);
    if (checked === null) throw new Error("That part of the board can't be pictured.");
    const model = checked.scheme === 'dark' ? darkModel(loaded) : loaded.model;
    const page = model.pages.find((one) => one.page.id === checked.page);
    if (page === undefined) throw new Error('That board page is not in board.json any more.');
    stopIfAborted(signal);
    const items = page.scene.items.filter((node) => boxesMeet(node.bounds, checked.region));
    const base: Scene = { ...page.scene, items, faces: [...new Set(items.flatMap((node) => [...node.faces]))].sort() };
    const itemOf = (_scene: Scene, id: string): BoardItem | undefined => page.items.get(id);
    const look = deps.looks[checked.scheme];
    // Drawn on every ask, never kept with the board: the data page may have changed since.
    const parts = await drawBoardParts(dir, [base], itemOf, look.theme, { stop: () => stopIfAborted(signal) });
    const scene = withBoardParts(base, itemOf, look, parts);
    const assets = new Map<string, string>();
    const caseOf = createLetterCase(dir, deps.readNames);
    // Our own SVGs, the only ones a picture document may hold as SVG: named here one by one.
    const served = new Set<string>();
    for (const [name, picture] of parts?.svgs ?? []) {
      const url = `data:image/svg+xml;base64,${Buffer.from(picture, 'utf8').toString('base64')}`;
      assets.set(name, url);
      served.add(url);
    }
    let inlined = 0;
    // The SVG writes a picture once for every place it is shown, so it costs that many times (as an SVG export does).
    for (const wanted of picturesOf([scene])) {
      if (wanted.kind !== 'image' || assets.has(wanted.rel) || inlined >= INLINE_PICTURES_TOTAL_MAX) continue;
      const picture = await pictureDataUrl(dir, wanted.rel, caseOf);
      if (picture !== null && inlined + picture.bytes * wanted.uses <= INLINE_PICTURES_TOTAL_MAX) {
        assets.set(wanted.rel, picture.url);
        inlined += picture.bytes * wanted.uses;
      }
    }
    const background = deps.looks[checked.scheme].background;
    const svg = sceneToSvg(scene, assets, (await fonts()).fonts, { region: checked.region, scale: checked.scale, background: HEX_PAINT.test(background) ? background : FALLBACK_BACKGROUND, served });
    return { html: pictureDocument(svg, background), width: checked.width, height: checked.height, ...(parts !== null && parts.slugs.length > 0 ? { dataPages: parts.slugs } : {}) };
  };

  const inspect = async (part: LookPart, page: InspectPage, _signal: AbortSignal): Promise<InspectResult> => {
    const checked = checkPart(part);
    if (checked === null) return { findings: [], docHeight: 0, pngs: [] };
    // The embedded faces must be in before the picture is taken (the page runs no script; this is the isolated world).
    await page.evaluate(FONTS_READY, { awaitPromise: true });
    const bytes = await page.capture({ x: 0, y: 0, width: checked.width, height: checked.height });
    return { findings: [], docHeight: checked.height, pngs: [await page.save(checked.name, 1, 1, bytes)] };
  };

  const record: NonNullable<CheckAdapter['record']> = (drawn) => {
    const pictures: BoardPictureRecord[] = [];
    for (const { part, artboard } of drawn) {
      const checked = checkPart(part);
      const png = artboard.pngs[0];
      if (checked === null || !artboard.ok || png === undefined) continue;
      pictures.push({ path: png, page: checked.page, section: checked.section, region: checked.region, scale: checked.scale, readable: checked.readable, tile: checked.tile });
    }
    return { artboards: [], board: { pictures } };
  };

  const lookParts: WhiteboardCheck['lookParts'] = async (dir) => {
    const loaded = await load(dir);
    if (!loaded.ok) return [];
    const planned = planBoardPictures(planPagesOf(loaded.model).map((page) => ({ ...page, itemCount: Number.MAX_SAFE_INTEGER })));
    const indexOf = new Map(loaded.model.pages.map((page) => [page.page.id, page.index]));
    // Board pages and top-level sections (one entry each, the first tile standing for a tiled one).
    return planned.pictures.filter((picture) => picture.kind !== 'area' && (picture.tile === null || picture.tile === 1)).map((picture) => partOf(picture, indexOf.get(picture.page) ?? 0));
  };

  const lookIndex: WhiteboardCheck['lookIndex'] = async (dir) => {
    const loaded = await load(dir);
    if (!loaded.ok) return null;
    const pages: BoardLookIndex['pages'][number][] = [];
    const sections = new Map<string, { page: string; box: Rect }>();
    const items = new Map<string, { page: string; box: Rect; map: string | null }>();
    const empty = new Set<string>();
    const hidden = new Set<string>();
    for (const page of loaded.model.pages) {
      for (const id of hiddenIds(page.page)) hidden.add(id);
      pages.push({ id: page.page.id, content: page.scene.bounds === null ? null : { ...page.scene.bounds } });
      for (const node of page.scene.items) {
        const item = page.items.get(node.id);
        if (item === undefined) continue;
        if (!items.has(node.id)) items.set(node.id, { page: page.page.id, box: { ...node.bounds }, map: null });
        if (item.type === 'section' && !sections.has(node.id)) sections.set(node.id, { page: page.page.id, box: { ...node.box } });
      }
      // A group draws nothing and has no node: it stands for its members, so its box is the box around the bounds of
      // everything it holds, through nested groups (as the editor's `groupScene` does). Walks stop at a bounded depth,
      // so a loop of groups ends.
      const around = new Map<string, Rect>();
      for (const node of page.scene.items) {
        let holder = page.items.get(node.id)?.in;
        for (let steps = 0; typeof holder === 'string' && steps < GROUP_DEPTH_MAX; steps += 1) {
          const parent = page.items.get(holder);
          if (parent === undefined) break;
          if (parent.type === 'group') {
            const known = around.get(parent.id);
            const b = node.bounds;
            if (known === undefined) around.set(parent.id, { x: b.x, y: b.y, w: b.w, h: b.h });
            else {
              const x = Math.min(known.x, b.x);
              const y = Math.min(known.y, b.y);
              around.set(parent.id, { x, y, w: Math.max(known.x + known.w, b.x + b.w) - x, h: Math.max(known.y + known.h, b.y + b.h) - y });
            }
          }
          holder = parent.in;
        }
      }
      for (const item of page.items.values()) {
        if (item.type !== 'group' || items.has(item.id)) continue;
        const box = around.get(item.id);
        if (box === undefined) empty.add(item.id); // A hidden one too: the look says hidden first.
        else items.set(item.id, { page: page.page.id, box, map: null });
      }
      // A mind map is drawn whole in the scene, so a topic id stands for its map's box.
      for (const item of page.items.values()) {
        const node = page.nodes.get(item.id);
        if (item.type !== 'mindmap' || node === undefined) continue;
        for (const topic of flattenTopics((item as { root?: unknown }).root).list) {
          if (!items.has(topic.id)) items.set(topic.id, { page: page.page.id, box: { ...node.bounds }, map: item.id });
        }
      }
    }
    return { pages, sections, items, empty, hidden };
  };

  const facts: WhiteboardCheck['facts'] = async (dir) => {
    const loaded = await load(dir);
    return loaded.ok ? { pages: loaded.model.pages.map((page) => page.page.id), items: loaded.model.items } : null;
  };

  return {
    check: { static: staticPass, plan, inspect, partsMax: BOARD_CHECK_PNGS_MAX, record },
    renderTrusted,
    lookParts,
    lookIndex,
    facts,
  };
};
