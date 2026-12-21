// Tidy up (requirement spec "Moving, arranging, editing": "arranges the selection, or a section's contents, into a neat
// grid with even gaps, keeping reading order"). Pure: boxes in, how far each one moves out.
//
// The rule, in words: the items are put in reading order (rows from the top, left to right in a row, the same rule
// find and the pictures use), laid in a grid with the same gap between every column and every row, and the grid keeps
// the top left corner the selection had. Each column is as wide as its widest item and each row as tall as its
// tallest, and a smaller item sits in the middle of its cell. The number of columns is the one whose grid is closest
// to a landscape 16 by 10 page, so ten notes make two short rows, not one long line or one tall column.

import { readingOrder } from '../../../shared/board/picture-plan.ts';
import { roundUnit, unionBox, type Box } from './geometry.ts';

/** The even gap between cells, board units (the paste offset's size, so a tidy board matches a duplicated one). */
export const TIDY_GAP = 24;
/** The shape a grid aims for: width over height. */
export const TIDY_ASPECT = 1.6;
/** Columns tried at most (a thousand items still choose in a blink). */
export const TIDY_COLUMNS_MAX = 64;

export type TidyUnit = { id: string; box: Box };
export type Move = { dx: number; dy: number };

type Grid = { cols: number; colW: number[]; rowH: number[]; width: number; height: number };

const gridFor = (boxes: readonly Box[], cols: number, gap: number): Grid => {
  const colW: number[] = Array.from({ length: cols }, () => 0);
  const rows = Math.ceil(boxes.length / cols);
  const rowH: number[] = Array.from({ length: rows }, () => 0);
  boxes.forEach((box, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colW[c] = Math.max(colW[c] ?? 0, box.w);
    rowH[r] = Math.max(rowH[r] ?? 0, box.h);
  });
  const width = colW.reduce((sum, w) => sum + w, 0) + gap * (cols - 1);
  const height = rowH.reduce((sum, h) => sum + h, 0) + gap * (rows - 1);
  return { cols, colW, rowH, width, height };
};

/** The number of columns whose grid is nearest the wanted shape (the fewest on a tie). */
export const tidyColumns = (boxes: readonly Box[], gap: number = TIDY_GAP): number => {
  const n = boxes.length;
  if (n <= 1) return Math.max(1, n);
  let best = 1;
  let bestOff = Infinity;
  for (let cols = 1; cols <= Math.min(n, TIDY_COLUMNS_MAX); cols += 1) {
    const grid = gridFor(boxes, cols, gap);
    const off = Math.abs(Math.log(Math.max(1, grid.width) / Math.max(1, grid.height) / TIDY_ASPECT));
    if (off < bestOff - 1e-9) {
      bestOff = off;
      best = cols;
    }
  }
  return best;
};

/** How far each unit moves to sit in its cell. Units that stay put are left out. Fewer than two units: nothing moves. */
export const tidyMoves = (units: readonly TidyUnit[], gap: number = TIDY_GAP): Map<string, Move> => {
  const out = new Map<string, Move>();
  if (units.length < 2) return out;
  const ordered = readingOrder(units.map((unit) => ({ ...unit })));
  const boxes = ordered.map((unit) => unit.box);
  const union = unionBox(boxes);
  if (union === null) return out;
  const grid = gridFor(boxes, tidyColumns(boxes, gap), gap);
  const colX: number[] = [];
  let x = union.x;
  for (const w of grid.colW) {
    colX.push(x);
    x += w + gap;
  }
  const rowY: number[] = [];
  let y = union.y;
  for (const h of grid.rowH) {
    rowY.push(y);
    y += h + gap;
  }
  ordered.forEach((unit, i) => {
    const c = i % grid.cols;
    const r = Math.floor(i / grid.cols);
    const cellW = grid.colW[c] ?? unit.box.w;
    const cellH = grid.rowH[r] ?? unit.box.h;
    const left = (colX[c] ?? union.x) + (cellW - unit.box.w) / 2;
    const top = (rowY[r] ?? union.y) + (cellH - unit.box.h) / 2;
    const dx = roundUnit(left - unit.box.x);
    const dy = roundUnit(top - unit.box.y);
    if (Math.abs(dx) >= 0.005 || Math.abs(dy) >= 0.005) out.set(unit.id, { dx, dy });
  });
  return out;
};
