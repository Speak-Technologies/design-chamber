// One artboard's export picture (documentation/specs/phase-3-technical.md AD-2, AD-3, amendment A1),
// on the check's offline browser: the render loop (`check/render.ts`, `renderArtboards`) has already
// served the bundled document from memory, emulated light, set the artboard's `deviceScaleFactor` and
// waited for the page to settle; this runs as its `inspect` hook. It runs the export probe when the
// job needs links, copy or anchors, measures the document, decides the picture's size, and captures
// it in strips of at most `EXPORT_STRIP_DEVICE_PX` output rows that go straight into the streaming
// encoder: memory holds one strip, never the picture.

import type { ExportLength } from '../../shared/api.ts';
import {
  EXPORT_PICTURE_PIXELS_MAX,
  EXPORT_PICTURE_SIDE_MAX,
  EXPORT_STRIP_DEVICE_PX,
  PDF_PAGE_CSS_PX_MAX,
  PRINT_EXPORT_PAGES_MAX,
} from '../../shared/limits.ts';
import { printPageCount } from '../../shared/sizes.ts';
import type { Viewport } from '../../shared/types.ts';
import type { ExportProbeOptions } from '../../guest/probe/export-probe.ts';
import { decodePng, PNG_STITCH_PIXELS_MAX, type DecodedPng } from '../check/png-stitch.ts';
import type { InspectPage } from '../check/render.ts';

/** PDF images are 2x, lowered so no side passes the picture cap (AD-3). */
export const PDF_IMAGE_SCALE = 2;

/** Where the rows go: opened once the picture's size is known (a PNG file, a PDF page's image). */
export type RowSink = { writeRows: (rows: readonly Uint8Array[], channels: 3 | 4) => Promise<void> };

/**
 * The picture's CSS size and its output size; `scale` is output px per CSS px; `cut` says the length
 * stopped short of the document (the notice names it).
 */
export type PictureSize = { cssWidth: number; cssHeight: number; width: number; height: number; scale: number; cut: boolean };

const wantedLength = (viewport: Viewport, length: ExportLength, docHeight: number | null): number =>
  length === 'visible' ? viewport.height : Math.max(viewport.height, Math.ceil(docHeight ?? viewport.height));

/**
 * A picture's size (pure, AD-3): visible area is the viewport height, full length the document
 * height, cut so no side passes `sideMax` output px and the picture stays within `pixelsMax`. At 2x a
 * full-length screen therefore stops at 8 192 CSS px (amendment A1).
 */
export const pictureSize = (input: { viewport: Viewport; length: ExportLength; docHeight: number | null; scale: number; sideMax?: number; pixelsMax?: number }): PictureSize => {
  const { viewport, scale } = input;
  const sideMax = input.sideMax ?? EXPORT_PICTURE_SIDE_MAX;
  const pixelsMax = input.pixelsMax ?? EXPORT_PICTURE_PIXELS_MAX;
  const cssWidth = viewport.width;
  const width = Math.max(1, Math.round(cssWidth * scale));
  const wanted = wantedLength(viewport, input.length, input.docHeight);
  const rowsAllowed = Math.max(1, Math.min(sideMax, Math.floor(pixelsMax / width)));
  const cssHeight = Math.max(1, Math.min(wanted, Math.floor(rowsAllowed / scale)));
  return { cssWidth, cssHeight, width, height: Math.max(1, Math.round(cssHeight * scale)), scale, cut: cssHeight < wanted };
};

/**
 * A PDF page's picture (pure, AD-3): the page is cut at `PDF_PAGE_CSS_PX_MAX` CSS px (the page size
 * stays under PDF viewers' 14 400 pt), and the image is 2x unless that would pass the picture's side
 * or pixel cap, in which case its scale is lowered instead of cutting more.
 */
export const pdfPictureSize = (input: { viewport: Viewport; length: ExportLength; docHeight: number | null; sideMax?: number; pixelsMax?: number }): PictureSize => {
  const sideMax = input.sideMax ?? EXPORT_PICTURE_SIDE_MAX;
  const pixelsMax = input.pixelsMax ?? EXPORT_PICTURE_PIXELS_MAX;
  const cssWidth = input.viewport.width;
  const wanted = wantedLength(input.viewport, input.length, input.docHeight);
  const cssHeight = Math.max(1, Math.min(wanted, PDF_PAGE_CSS_PX_MAX));
  let scale = Math.min(PDF_IMAGE_SCALE, sideMax / cssWidth, sideMax / cssHeight, Math.sqrt(pixelsMax / (cssWidth * cssHeight)));
  // Rounding can tip the product a few pixels over the cap: step down until it fits.
  while (Math.round(cssWidth * scale) * Math.round(cssHeight * scale) > pixelsMax || Math.round(cssWidth * scale) > sideMax || Math.round(cssHeight * scale) > sideMax) scale *= 0.999;
  return { cssWidth, cssHeight, width: Math.max(1, Math.round(cssWidth * scale)), height: Math.max(1, Math.round(cssHeight * scale)), scale, cut: cssHeight < wanted };
};

/** The strips of a picture: `[y, height]` in CSS px, each at most `stripPx` output rows, together covering the length. */
export const stripPlan = (cssHeight: number, scale: number, stripPx: number = EXPORT_STRIP_DEVICE_PX): { y: number; height: number }[] => {
  const step = Math.max(1, Math.floor(stripPx / scale));
  const strips: { y: number; height: number }[] = [];
  for (let y = 0; y < cssHeight; y += step) strips.push({ y, height: Math.min(step, cssHeight - y) });
  return strips;
};

/** Output rows a strip contributes: its rounded end minus its rounded start, so the strips add up to the picture exactly. */
export const stripRows = (strip: { y: number; height: number }, scale: number): number => Math.round((strip.y + strip.height) * scale) - Math.round(strip.y * scale);

/**
 * Exactly `width` × `rows` of a decoded strip: wider is cut, narrower padded white; extra rows dropped,
 * missing rows repeat the last (a fractional scale can round a strip one row either way).
 */
export const fitRows = (decoded: DecodedPng, width: number, rows: number): Buffer[] => {
  const rowBytes = width * decoded.channels;
  const out: Buffer[] = [];
  for (let y = 0; y < rows; y += 1) {
    const source = decoded.rows[Math.min(y, decoded.rows.length - 1)];
    if (source === undefined) {
      out.push(Buffer.alloc(rowBytes, 0xff));
      continue;
    }
    if (source.length === rowBytes) {
      out.push(source);
      continue;
    }
    const row = Buffer.alloc(rowBytes, 0xff);
    source.copy(row, 0, 0, Math.min(rowBytes, source.length));
    out.push(row);
  }
  return out;
};

export type CaptureSpec = {
  viewport: Viewport;
  length: ExportLength;
  /** The `deviceScaleFactor` the page was loaded with (the artboard's `scale`). */
  deviceScale: number;
  /**
   * `picture`: output scale = `deviceScale`; `pdf`: `pdfPictureSize` picks it (the page loads at 1);
   * `print` (Phase 4 sizes): a print artboard as one PDF page per print page (`capturePrintPages`).
   */
  mode: 'picture' | 'pdf' | 'print';
  /** Picture caps; the wall passes its own (`WALL_EXPORT_*`). */
  sideMax?: number;
  pixelsMax?: number;
  /** Write the picture with its transparency (the artboard is rendered `transparent`); default: on white. Pictures only, never a PDF page. */
  alpha?: boolean;
  /** Output rows per strip; a test seam (default `EXPORT_STRIP_DEVICE_PX`). */
  stripPx?: number;
  /** The export probe source and what to ask it; null runs no probe. */
  probe: { source: string; options: ExportProbeOptions } | null;
};

export type CaptureResult = PictureSize & { docHeight: number | null; probe: unknown };

const DOC_HEIGHT_EXPRESSION = 'Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)';

/**
 * Picture one settled artboard into the sink `open` gives for its size. The probe (when asked) runs
 * first, on the page as loaded; its raw answer is returned for `sanitizeExportProbe`. Throws whatever
 * the page or the sink throws (the render loop turns a page failure into a failed artboard).
 */
export const captureArtboard = async (page: InspectPage, spec: CaptureSpec, open: (size: PictureSize) => Promise<RowSink>): Promise<CaptureResult> => {
  let probe: unknown = null;
  if (spec.probe !== null) {
    probe = await page.evaluate(`${spec.probe.source};__dcExportProbe.collect(${JSON.stringify(spec.probe.options)})`, { awaitPromise: false });
  }
  const measured = await page.evaluate(DOC_HEIGHT_EXPRESSION, { awaitPromise: false });
  const docHeight = typeof measured === 'number' && Number.isFinite(measured) && measured > 0 ? measured : null;
  const caps = { ...(spec.sideMax !== undefined ? { sideMax: spec.sideMax } : {}), ...(spec.pixelsMax !== undefined ? { pixelsMax: spec.pixelsMax } : {}) };
  const size =
    spec.mode === 'pdf'
      ? pdfPictureSize({ viewport: spec.viewport, length: spec.length, docHeight, ...caps })
      : pictureSize({ viewport: spec.viewport, length: spec.length, docHeight, scale: spec.deviceScale, ...caps });
  const sink = await open(size);
  // The viewport stays at the top: a strip past it is captured with `captureBeyondViewport`.
  await page.scrollTo(0);
  const clipScale = size.scale / spec.deviceScale;
  // A strip is decoded whole, so it stays inside what `decodePng` reads: a 16 384 px wall strip is shorter.
  const stripPx = Math.max(1, Math.min(spec.stripPx ?? EXPORT_STRIP_DEVICE_PX, Math.floor(PNG_STITCH_PIXELS_MAX / size.width)));
  for (const strip of stripPlan(size.cssHeight, size.scale, stripPx)) {
    const png = await page.capture({ y: strip.y, height: strip.height, x: 0, width: size.cssWidth, scale: clipScale, beyond: strip.y + strip.height > spec.viewport.height });
    const decoded = decodePng(png);
    await sink.writeRows(fitRows(decoded, size.width, stripRows(strip, size.scale)), decoded.channels);
  }
  return { ...size, docHeight, probe };
};

// ---- print pages (Phase 4 sizes, AD-C7) ----

/**
 * The pages a PDF export makes of a print artboard (pure): one per print page of `viewport.height`,
 * `visible` only the first, at most `PRINT_EXPORT_PAGES_MAX` (checked before anything is captured).
 * `total` is the document's own page count; `cut` says the export stops short of it. Each page is the
 * paper size exactly (`pdfPictureSize` of one page: 2x, lowered to fit the picture caps).
 */
export const printExportPages = (input: { viewport: Viewport; length: ExportLength; docHeight: number | null; pagesMax?: number }): { pages: number; total: number; cut: boolean; size: PictureSize } => {
  const pageHeight = input.viewport.height;
  const total = input.length === 'visible' ? 1 : printPageCount(input.docHeight ?? pageHeight, pageHeight);
  const pages = Math.max(1, Math.min(total, input.pagesMax ?? PRINT_EXPORT_PAGES_MAX));
  const size = pdfPictureSize({ viewport: input.viewport, length: 'visible', docHeight: pageHeight });
  return { pages, total, cut: pages < total, size };
};

/** One print page's sink: its rows, then `done` when the page is whole (the runner closes its file there). */
export type PageSink = RowSink & { done: () => Promise<void> };

export type PrintCaptureResult = { size: PictureSize; pages: number; total: number; cut: boolean; docHeight: number | null; probe: unknown };

/**
 * Picture a settled print artboard (loaded with print styles) as PDF pages: each page `viewport.height`
 * CSS px tall from its page edge, captured past the viewport in strips straight into that page's sink.
 * Memory holds one strip; the page count is decided (and capped) before the first capture.
 */
export const capturePrintPages = async (
  page: InspectPage,
  spec: Pick<CaptureSpec, 'viewport' | 'length' | 'deviceScale' | 'stripPx' | 'probe'> & { pagesMax?: number },
  open: (index: number, size: PictureSize) => Promise<PageSink>,
): Promise<PrintCaptureResult> => {
  let probe: unknown = null;
  if (spec.probe !== null) {
    probe = await page.evaluate(`${spec.probe.source};__dcExportProbe.collect(${JSON.stringify(spec.probe.options)})`, { awaitPromise: false });
  }
  const measured = await page.evaluate(DOC_HEIGHT_EXPRESSION, { awaitPromise: false });
  const docHeight = typeof measured === 'number' && Number.isFinite(measured) && measured > 0 ? measured : null;
  const plan = printExportPages({ viewport: spec.viewport, length: spec.length, docHeight, ...(spec.pagesMax !== undefined ? { pagesMax: spec.pagesMax } : {}) });
  const { size } = plan;
  await page.scrollTo(0);
  const clipScale = size.scale / spec.deviceScale;
  const stripPx = Math.max(1, Math.min(spec.stripPx ?? EXPORT_STRIP_DEVICE_PX, Math.floor(PNG_STITCH_PIXELS_MAX / size.width)));
  for (let index = 0; index < plan.pages; index += 1) {
    const top = index * spec.viewport.height;
    const sink = await open(index, size);
    for (const strip of stripPlan(size.cssHeight, size.scale, stripPx)) {
      const y = top + strip.y;
      const png = await page.capture({ y, height: strip.height, x: 0, width: size.cssWidth, scale: clipScale, beyond: y + strip.height > spec.viewport.height });
      const decoded = decodePng(png);
      await sink.writeRows(fitRows(decoded, size.width, stripRows(strip, size.scale)), decoded.channels);
    }
    await sink.done();
  }
  return { size, pages: plan.pages, total: plan.total, cut: plan.cut, docHeight, probe };
};
