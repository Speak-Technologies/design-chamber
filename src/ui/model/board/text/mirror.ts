// What the text editor's mirror shows (WB AD-15): the value as blocks of text pieces with their marks, the list
// marker of each block, and the stretch an IME is composing, underlined. The mirror sits under the input field with
// the same font, size and width, so its marks line up with the caret; its DOM is built from these pieces with
// `textContent` only. Pure.

import { toBlocks, safeLink } from '../../../../shared/board/rich-text.ts';
import type { BoardRichRun, RichText } from '../../../../shared/board/schema.ts';
import type { Marks, Range } from './edit-text.ts';

export type MirrorPiece = { t: string; marks: Marks; link: boolean; composing: boolean };
export type MirrorBlock = { marker: string | null; checked: boolean; indent: number; pieces: MirrorPiece[] };

const MARKS = ['b', 'i', 'u', 's', 'code'] as const;
const BULLETS = ['•', '◦', '▪'];

const marksOf = (run: BoardRichRun): Marks => {
  const out: Marks = {};
  for (const key of MARKS) if (run[key] === true) out[key] = true;
  return out;
};

/** The marker a list block shows: a bullet by depth, "3." by its place in the list, a box for a checklist. */
const markerOf = (type: string, indent: number, number: number, checked: boolean): string | null => {
  if (type === 'li') return BULLETS[indent % BULLETS.length] ?? '•';
  if (type === 'oli') return `${number}.`;
  if (type === 'check') return checked ? '☑' : '☐';
  return null;
};

/** The value as the mirror draws it; `composing` is the stretch of the plain text an IME holds open, or null. */
export const mirrorBlocks = (value: RichText, composing: Range | null): MirrorBlock[] => {
  const blocks = toBlocks(value);
  if (blocks.length === 0) return [{ marker: null, checked: false, indent: 0, pieces: [] }];
  const out: MirrorBlock[] = [];
  const counters: number[] = [];
  let at = 0;
  for (const block of blocks) {
    const indent = typeof block.indent === 'number' && block.type !== 'p' ? Math.max(0, Math.min(4, Math.trunc(block.indent))) : 0;
    // A numbered list counts on while it continues at its depth; anything else at that depth starts it again.
    if (block.type === 'oli') {
      counters.length = indent + 1;
      counters[indent] = (counters[indent] ?? 0) + 1;
    } else counters.length = block.type === 'p' ? 0 : indent;
    const checked = block.checked === true;
    const pieces: MirrorPiece[] = [];
    for (const run of Array.isArray(block.runs) ? block.runs : []) {
      if (typeof run.t !== 'string' || run.t.length === 0) continue;
      const start = at;
      const end = at + run.t.length;
      const cuts = [start, end];
      if (composing !== null) for (const edge of [composing.start, composing.end]) if (edge > start && edge < end) cuts.push(edge);
      cuts.sort((a, b) => a - b);
      for (let n = 0; n + 1 < cuts.length; n += 1) {
        const s = cuts[n] ?? start;
        const e = cuts[n + 1] ?? end;
        if (e <= s) continue;
        pieces.push({ t: run.t.slice(s - start, e - start), marks: marksOf(run), link: safeLink(run.link) !== null, composing: composing !== null && s >= composing.start && e <= composing.end && composing.end > composing.start });
      }
      at = end;
    }
    out.push({ marker: markerOf(block.type, indent, counters[indent] ?? 1, checked), checked, indent, pieces });
    at += 1;
  }
  return out;
};

/** Whether any block shows a marker (the editor then keeps a gutter on the left for them). */
export const hasMarkers = (blocks: readonly MirrorBlock[]): boolean => blocks.some((block) => block.marker !== null);
