// The seam between the export job half (WP-A2a: jobs, capture, png-stream, deliver) and the pure file
// writers (WP-A2b: pdf-writer, comments-page, wall-compose), documentation/specs/phase-3-technical.md
// AD-2, AD-4, AD-5, B14-1, B14-2. The spec names the functions; this file fixes their shapes, so both
// halves build against one interface. Types only: no code runs from here.
//
// Units: every rect, size and point here is in CSS px of the artboard (or of the wall picture at its
// scale), origin top left. The PDF writer turns them into points (1 CSS px = 0.75 pt) and flips y.

import type { FileHandle } from 'node:fs/promises';

import type { CommentStatus, StickyColor, Viewport } from '../../shared/types.ts';
import type { WallDrawings } from '../drawings/picture.ts';
import type { WallRowPlan } from '../../shared/wall-rows.ts';

// ---- Pictures (AD-2) ----

/**
 * One finished picture as the streaming encoder wrote it: 8-bit RGB (alpha composited on white),
 * each row PNG-filtered, all rows in one zlib stream. `data` yields exactly the PNG's joined IDAT
 * payload, which is also a valid PDF image stream with `/Filter /FlateDecode /DecodeParms <<
 * /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns width >>`. `width` and `height` are device px.
 * `data` reads from the start each time it is called; nothing is held in memory beyond one chunk.
 */
export type EncodedRows = {
  width: number;
  height: number;
  data: () => AsyncIterable<Uint8Array>;
};

/** A rectangle in CSS px, origin top left. */
export type CssRect = { x: number; y: number; width: number; height: number };

// ---- PDF (AD-5, B14-1, B14-2) ----

/** Where a PDF link goes: a page of this file (0-based index, may be a later page) or an http(s) address. */
export type PdfLinkTarget = { kind: 'page'; page: number } | { kind: 'uri'; uri: string };
export type PdfLink = { rect: CssRect; target: PdfLinkTarget };
/** A numbered comment marker (B14-2) at the anchor's top-left, drawn as vector content. */
export type PdfMarker = { x: number; y: number; number: number };

/**
 * One page. The MediaBox is `cssWidth × 0.75` by `cssHeight × 0.75` pt; the picture fills it.
 * `bookmark` is the outline title ("Cart, Laptop", "Payment B, Phone"); `null` adds no outline entry
 * (comment list pages). Links whose page target never gets a page, or whose uri is not http(s), are
 * dropped by the writer; the job sends at most `PDF_LINKS_PER_PAGE_MAX` per page.
 */
export type PdfPageSpec = {
  cssWidth: number;
  cssHeight: number;
  bookmark: string | null;
  links: readonly PdfLink[];
  markers: readonly PdfMarker[];
};

export type PdfWriter = {
  /** Write one picture page; answers its 0-based page index. */
  addImagePage: (page: PdfPageSpec, image: EncodedRows) => Promise<number>;
  /** A failed artboard's labelled placeholder page ("Couldn't render Payment at Phone"). */
  addPlaceholderPage: (page: PdfPageSpec, text: string) => Promise<number>;
  /** Bytes written so far (the job stops at `EXPORT_FILE_BYTES_MAX`). */
  bytes: () => number;
  /** Outline, Info (`/Title` = title, `/Producer (Design Chamber)`, nothing else), xref, trailer. Answers the file's size. */
  finish: (title: string) => Promise<{ bytes: number }>;
};

/** `pdf-writer.ts`: the handle is open for writing at position 0; the job closes it after `finish`. */
export type CreatePdfWriter = (handle: FileHandle) => PdfWriter;

/** One comment on a PDF comment list page (B14-2): only open and sent comments are passed. */
export type CommentsPageItem = { number: number; status: CommentStatus; created: string; body: string };
/** `place`: what the page before is called ("the screen before"); a whiteboard says "page". Default "screen". */
export type CommentsPageInput = { screenTitle: string; viewportLabel: string; items: readonly CommentsPageItem[]; place?: 'screen' | 'page' };
/**
 * `comments-page.ts`: one or more complete, trusted HTML documents (every agent or user string
 * escaped, no script, no remote URL), each rendered by the job at `width` CSS px, full length, and
 * embedded as one picture page.
 */
export type CommentsPageHtml = (input: CommentsPageInput, width: number) => string[];

// ---- Whole wall (AD-4) ----

export type WallNote = { box: CssRect; text: string; kind: 'note' | 'sticky' | 'section'; px: number; color?: StickyColor };
/**
 * A wall the user arranged (Phase 4 AD-C2, `placeWall`): every box in wall px as the page places it. A
 * board's box holds its label strip and its frame (`artboardBox`); heads and notes carry agent or user
 * text, shown as escaped text only.
 */
export type ArrangedWallInput = {
  bounds: CssRect;
  boards: readonly { screen: string; title: string; viewport: Viewport; box: CssRect }[];
  heads: readonly { box: CssRect; name: string; detail: string }[];
  /** `px`: the text's size on the wall. A sticky has its colour. */
  notes: readonly WallNote[];
  /** Link cards: where each sits and the folder name it points at. The job says what goes in it. */
  links: readonly { box: CssRect; target: string }[];
  /** What the user drew on the wall, over everything else (drawings.json). */
  drawings?: WallDrawings;
};
/** What a link card shows: a title, then our in-memory picture of the target's thumbnail or a sentence, or the title alone. */
export type WallLinkFill = { title: string; picture?: string; say?: string };
/** `arranged` set: the picture is the placed wall, not `rows` (which stay for the plan's other uses). */
export type WallLayoutInput = { title: string; rows: readonly WallRowPlan[]; viewports: readonly Viewport[]; arranged?: ArrangedWallInput };
/** One board of the wall at the plan's scale: the job captures it at `viewport` with deviceScaleFactor `scale`. */
export type WallBoardSlot = { screen: string; viewport: Viewport; box: CssRect };
/**
 * `planWallExport` (wall-compose.ts, pure): the largest scale ≤ 1 whose picture fits
 * `WALL_EXPORT_SIDE_MAX` a side and `WALL_EXPORT_PIXELS_MAX`; `width` and `height` are the picture's
 * px at that scale (the composed page is rendered at deviceScaleFactor 1). `boards` in wall order.
 */
export type WallExportPlan = { width: number; height: number; scale: number; boards: readonly WallBoardSlot[]; input: WallLayoutInput };
export type PlanWallExport = (input: WallLayoutInput) => WallExportPlan | { error: 'too-large' };

/**
 * What fills a board: a picture served from memory at `src` (`https://design.invalid/wall/<n>.png`),
 * or a labelled placeholder (`text`, such as "Couldn't render Payment at Phone").
 */
export type WallBoardFill = { kind: 'picture'; src: string } | { kind: 'placeholder'; text: string };
/**
 * `composeWallHtml` (wall-compose.ts, pure): a complete trusted HTML document, `plan.width` by
 * `plan.height` CSS px, fixed light palette, every string escaped, no script. `fill` is called once
 * per board of `plan.boards` (same order).
 */
export type ComposeWallHtml = (plan: WallExportPlan, labels: { fill: (board: WallBoardSlot, index: number) => WallBoardFill }) => string;
