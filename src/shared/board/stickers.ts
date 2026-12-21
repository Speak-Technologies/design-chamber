// The sticker set (spec "Stickers and emoji"): small pictures drawn for this project as plain path commands in a
// 100 x 100 box, so they need no file, no network, no licence and no emoji font. A sticker item names one of them
// (`name`); a name this build does not know (a file from a newer build) draws as a placeholder, never as something else.
//
// Pure and total: `stickerLayers` never throws, whatever the box. The colours are fixed hex values on purpose, like
// the board colours (a sticker is content, not host chrome), chosen to read on a light and a dark board.

import { ellipsePath, type Box, type PathCommand } from './scene/shapes.ts';

/** One painted piece of a sticker. `stroke` pieces use round caps and joins. */
export type StickerLayer = {
  commands: PathCommand[];
  fill: string | null;
  stroke: string | null;
  /** Line width in the sticker's own 100 x 100 units (0 with no stroke). */
  strokeWidth: number;
};

export type StickerDef = {
  name: string;
  /** What a screen reader and the picker call it. */
  label: string;
  layers: readonly StickerLayer[];
};

export const STICKER_VIEW = 100;

const C = Object.freeze({ red: '#e5484d', yellow: '#f5c542', orange: '#f2994a', green: '#3fa35a', blue: '#3e82f7', ink: '#1f2328', white: '#ffffff' });

type Cmd = PathCommand;
const poly = (pts: readonly (readonly [number, number])[], close = false): Cmd[] => {
  const out: Cmd[] = pts.map(([x, y], i) => (i === 0 ? ['M', x, y] : ['L', x, y]) as Cmd);
  if (close) out.push(['Z']);
  return out;
};
const fillOnly = (commands: Cmd[], fill: string, outline = true): StickerLayer => ({ commands, fill, stroke: outline ? C.ink : null, strokeWidth: outline ? 4 : 0 });
const line = (commands: Cmd[], stroke: string, strokeWidth: number): StickerLayer => ({ commands, fill: null, stroke, strokeWidth });

const star = (): Cmd[] => {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 44 : 19;
    pts.push([50 + Math.cos(a) * r, 54 + Math.sin(a) * r]);
  }
  return poly(pts, true);
};

const disc = (fill: string): StickerLayer => fillOnly(ellipsePath({ x: 8, y: 8, w: 84, h: 84 }), fill);

/** A hand-drawn arrow pointing right; the others are this one turned or mirrored. */
const arrowRight = (): StickerLayer[] => {
  const shaft: Cmd[] = [['M', 12, 58], ['C', 32, 40, 56, 66, 84, 48]];
  const head = poly([[68, 30], [86, 48], [66, 64]]);
  // A white halo under the ink, so the arrow reads on a dark board as well as a light one (on a light board it vanishes).
  return [line(shaft, C.white, 13), line(head, C.white, 13), line(shaft, C.ink, 7), line(head, C.ink, 7)];
};

const mapLayer = (layer: StickerLayer, f: (x: number, y: number) => readonly [number, number]): StickerLayer => ({
  ...layer,
  commands: layer.commands.map((c): Cmd => {
    if (c[0] === 'Z') return c;
    const out: (string | number)[] = [c[0]];
    for (let i = 1; i + 1 < c.length; i += 2) out.push(...f(c[i] as number, c[i + 1] as number));
    return out as unknown as Cmd;
  }),
});

// Monoline capitals for the labels, each stroke a list of points in a 0..1 box (x across, y down).
const GLYPHS: Readonly<Record<string, readonly (readonly (readonly [number, number])[])[]>> = Object.freeze({
  Y: [[[0, 0], [0.5, 0.5], [1, 0]], [[0.5, 0.5], [0.5, 1]]],
  E: [[[1, 0], [0, 0], [0, 1], [1, 1]], [[0, 0.5], [0.8, 0.5]]],
  S: [[[1, 0.15], [0.8, 0], [0.2, 0], [0, 0.2], [0, 0.35], [0.2, 0.5], [0.8, 0.5], [1, 0.65], [1, 0.8], [0.8, 1], [0.2, 1], [0, 0.85]]],
  N: [[[0, 1], [0, 0], [1, 1], [1, 0]]],
  O: [[[0.2, 0], [0.8, 0], [1, 0.2], [1, 0.8], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.2], [0.2, 0]]],
  L: [[[0, 0], [0, 1], [1, 1]]],
  A: [[[0, 1], [0.5, 0], [1, 1]], [[0.2, 0.65], [0.8, 0.65]]],
  T: [[[0, 0], [1, 0]], [[0.5, 0], [0.5, 1]]],
  R: [[[0, 1], [0, 0], [0.8, 0], [1, 0.15], [1, 0.4], [0.8, 0.55], [0, 0.55]], [[0.5, 0.55], [1, 1]]],
});

/** A label sticker: a pill in `fill` with `word` lettered across it. */
const labelSticker = (word: string, fill: string, ink: string): StickerLayer[] => {
  const glyphW = 12;
  const gap = 5;
  const glyphH = 24;
  const total = word.length * glyphW + (word.length - 1) * gap;
  const pillW = Math.min(96, total + 28);
  const left = (STICKER_VIEW - total) / 2;
  const top = (STICKER_VIEW - glyphH) / 2;
  const pill = fillOnly(
    [
      ['M', (STICKER_VIEW - pillW) / 2 + 22, 28],
      ['L', (STICKER_VIEW + pillW) / 2 - 22, 28],
      ['C', (STICKER_VIEW + pillW) / 2 - 8, 28, (STICKER_VIEW + pillW) / 2, 38, (STICKER_VIEW + pillW) / 2, 50],
      ['C', (STICKER_VIEW + pillW) / 2, 62, (STICKER_VIEW + pillW) / 2 - 8, 72, (STICKER_VIEW + pillW) / 2 - 22, 72],
      ['L', (STICKER_VIEW - pillW) / 2 + 22, 72],
      ['C', (STICKER_VIEW - pillW) / 2 + 8, 72, (STICKER_VIEW - pillW) / 2, 62, (STICKER_VIEW - pillW) / 2, 50],
      ['C', (STICKER_VIEW - pillW) / 2, 38, (STICKER_VIEW - pillW) / 2 + 8, 28, (STICKER_VIEW - pillW) / 2 + 22, 28],
      ['Z'],
    ],
    fill,
  );
  const letters: StickerLayer[] = [];
  [...word].forEach((ch, i) => {
    const x0 = left + i * (glyphW + gap);
    for (const stroke of GLYPHS[ch] ?? []) letters.push(line(poly(stroke.map(([u, v]) => [x0 + u * glyphW, top + v * glyphH] as const)), ink, 4.5));
  });
  return [pill, ...letters];
};

const DEFS: readonly StickerDef[] = Object.freeze([
  {
    name: 'thumbs-up',
    label: 'Thumbs up',
    layers: [
      fillOnly([['M', 12, 46], ['L', 28, 46], ['L', 28, 90], ['L', 12, 90], ['Z']], C.blue),
      fillOnly(
        [['M', 32, 48], ['C', 44, 38, 50, 28, 52, 12], ['C', 62, 10, 70, 22, 64, 38], ['L', 86, 38], ['C', 92, 38, 95, 44, 93, 52], ['L', 88, 80], ['C', 87, 86, 82, 90, 76, 90], ['L', 32, 90], ['Z']],
        C.yellow,
      ),
    ],
  },
  {
    name: 'heart',
    label: 'Heart',
    layers: [fillOnly([['M', 50, 88], ['C', 8, 58, 4, 30, 24, 18], ['C', 38, 11, 48, 20, 50, 28], ['C', 52, 20, 62, 11, 76, 18], ['C', 96, 30, 92, 58, 50, 88], ['Z']], C.red)],
  },
  { name: 'star', label: 'Star', layers: [fillOnly(star(), C.yellow)] },
  { name: 'check', label: 'Check', layers: [disc(C.green), line(poly([[28, 52], [44, 68], [74, 34]]), C.white, 10)] },
  { name: 'cross', label: 'Cross', layers: [disc(C.red), line(poly([[34, 34], [66, 66]]), C.white, 10), line(poly([[66, 34], [34, 66]]), C.white, 10)] },
  {
    name: 'question',
    label: 'Question mark',
    layers: [disc(C.blue), line([['M', 36, 38], ['C', 36, 22, 64, 22, 64, 38], ['C', 64, 50, 50, 50, 50, 62]], C.white, 9), fillOnly(ellipsePath({ x: 44, y: 70, w: 12, h: 12 }), C.white, false)],
  },
  {
    name: 'fire',
    label: 'Fire',
    layers: [
      fillOnly([['M', 50, 8], ['C', 54, 28, 80, 38, 80, 62], ['C', 80, 80, 66, 92, 50, 92], ['C', 34, 92, 20, 80, 20, 62], ['C', 20, 48, 30, 42, 34, 30], ['C', 38, 38, 44, 40, 46, 36], ['C', 50, 28, 48, 18, 50, 8], ['Z']], C.orange),
      fillOnly([['M', 50, 52], ['C', 56, 62, 66, 66, 66, 76], ['C', 66, 85, 58, 90, 50, 90], ['C', 42, 90, 34, 85, 34, 76], ['C', 34, 66, 46, 62, 50, 52], ['Z']], C.yellow, false),
    ],
  },
  { name: 'arrow-right', label: 'Arrow pointing right', layers: arrowRight() },
  { name: 'arrow-left', label: 'Arrow pointing left', layers: arrowRight().map((l) => mapLayer(l, (x, y) => [STICKER_VIEW - x, y])) },
  { name: 'arrow-down', label: 'Arrow pointing down', layers: arrowRight().map((l) => mapLayer(l, (x, y) => [STICKER_VIEW - y, x])) },
  { name: 'arrow-up', label: 'Arrow pointing up', layers: arrowRight().map((l) => mapLayer(l, (x, y) => [y, STICKER_VIEW - x])) },
  { name: 'label-yes', label: 'Yes', layers: labelSticker('YES', C.green, C.white) },
  { name: 'label-no', label: 'No', layers: labelSticker('NO', C.red, C.white) },
  { name: 'label-later', label: 'Later', layers: labelSticker('LATER', C.yellow, C.ink) },
]);

const BY_NAME: ReadonlyMap<string, StickerDef> = new Map(DEFS.map((d) => [d.name, d]));

/** Every sticker's name, in the order the picker lists them. */
export const STICKER_NAMES: readonly string[] = Object.freeze(DEFS.map((d) => d.name));
export const STICKER_DEFS: readonly StickerDef[] = DEFS;

/** The sticker with this name, or null for a name this build does not draw. */
export const stickerOf = (name: unknown): StickerDef | null => (typeof name === 'string' ? (BY_NAME.get(name) ?? null) : null);

/** The square a sticker is drawn in inside its item's box: the largest square, centred. Null for a box with no size. */
export function stickerFit(box: Box): Box | null {
  if (![box.x, box.y, box.w, box.h].every(Number.isFinite) || box.w <= 0 || box.h <= 0) return null;
  const side = Math.min(box.w, box.h);
  return { x: box.x + (box.w - side) / 2, y: box.y + (box.h - side) / 2, w: side, h: side };
}

/**
 * A sticker's layers placed and scaled into `box` (line widths scale with it). Null for an unknown name or a box with
 * no size: the caller then draws its placeholder.
 */
export function stickerLayers(name: unknown, box: Box): StickerLayer[] | null {
  const def = stickerOf(name);
  const fit = stickerFit(box);
  if (def === null || fit === null) return null;
  const k = fit.w / STICKER_VIEW;
  return def.layers.map((layer) => ({ ...mapLayer(layer, (x, y) => [fit.x + x * k, fit.y + y * k]), strokeWidth: layer.strokeWidth * k }));
}

/** The box a sticker's own drawing reaches, in its 100 x 100 units (control points included). */
export function stickerExtent(name: unknown): Box | null {
  const def = stickerOf(name);
  if (def === null) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const layer of def.layers) {
    const pad = layer.stroke === null ? 0 : layer.strokeWidth / 2;
    for (const c of layer.commands) {
      for (let i = 1; i + 1 < c.length; i += 2) {
        const x = c[i] as number;
        const y = c[i + 1] as number;
        minX = Math.min(minX, x - pad);
        minY = Math.min(minY, y - pad);
        maxX = Math.max(maxX, x + pad);
        maxY = Math.max(maxY, y + pad);
      }
    }
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY } : null;
}
