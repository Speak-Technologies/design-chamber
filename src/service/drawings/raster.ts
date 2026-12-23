// What a browser and the disk add to a wall's drawings (picture.ts): the board fonts for their words, and a
// see-through PNG of them for the pictures that are put together in Node.

import { renderArtboards, type LoadedDocument, type RenderDeps } from '../check/render.ts';
import { loadFonts, pictureDocument } from '../whiteboard/check.ts';

/** The board's fonts, for the drawings' words. */
export const drawingFonts = async (): Promise<ReadonlyMap<string, string>> => (await loadFonts(undefined)).fonts;

/** A page that shows only the drawings, with nothing behind them. */
export const drawingsDocument = (svg: string): string => pictureDocument(svg, null);

/** How long the browser gets for the drawings' own picture: the launch and the shot together, and the shot alone. */
const RASTER_MS = 8_000;
const RASTER_SHOT_MS = 4_000;

/**
 * One see-through PNG of `svg`, `width` by `height`, drawn by a browser of its own (the check draws its wall.png in
 * Node, which can't paint SVG). Null when it couldn't be drawn; the caller says so.
 */
export const rasterDrawings = async (input: {
  svg: string;
  width: number;
  height: number;
  openBrowser: RenderDeps['openBrowser'];
  probeSource: string;
  deadlineAt: number;
  signal?: AbortSignal;
  render?: typeof renderArtboards;
}): Promise<Buffer | null> => {
  let picture: Buffer | null = null;
  const viewport = { id: 'drawings', label: 'Drawings', width: input.width, height: input.height };
  const loadDocument = async (): Promise<LoadedDocument> => ({ ok: true, html: drawingsDocument(input.svg), trusted: true });
  try {
    await (input.render ?? renderArtboards)({
      openBrowser: input.openBrowser,
      deadlineAt: Math.min(input.deadlineAt, Date.now() + RASTER_MS),
      runBudgetMs: RASTER_MS,
      artboardTimeoutMs: RASTER_SHOT_MS,
      plan: [{ file: 'drawings.html', screen: null, viewport, transparent: true }],
      kind: 'canvas',
      loadDocument,
      probeSource: input.probeSource,
      knownExternal: new Set(),
      savePng: async () => {
        throw new Error('The drawings picture is kept in memory.');
      },
      inspect: async (page) => {
        await page.evaluate('document.fonts.ready.then(() => true)', { awaitPromise: true });
        picture = await page.capture({ x: 0, y: 0, width: input.width, height: input.height });
        return { findings: [], docHeight: input.height, pngs: [] };
      },
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch {
    return null;
  }
  return picture;
};
