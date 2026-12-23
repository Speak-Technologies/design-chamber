// The whole-wall picture (documentation/specs/phase-3-technical.md AD-4): the wall laid out as the
// full-screen page lays it out (screen rows in viewport columns, direction rows with Current first,
// flows with numbered steps and chevrons, row groups that wrap at their columns), each row group under
// its header, each board under its label, as one HTML document we write. The job captures every board
// at the plan's scale, serves the pictures from memory at `https://design.invalid/wall/<n>.png`, and
// renders this document at deviceScaleFactor 1 into one PNG.
//
// Boards scale with the picture; labels, headers and gaps keep readable sizes in picture px, so a
// 40-screen wall at 20% still reads. Titles, flow names and direction names are agent-written: each
// is cleaned of controls and bidi marks, cut, and HTML-escaped; the document has no script and a CSP
// that allows images only from the in-memory host. The palette is fixed and light (a file must read
// the same anywhere), never the host theme. Pure: no I/O.

import { stripDisplayControls } from '../../shared/display-text.ts';
import { ARTBOARD_LABEL_HEIGHT, WALL_EXPORT_PIXELS_MAX, WALL_EXPORT_SIDE_MAX, WALL_GAP } from '../../shared/limits.ts';
import { notePlainText } from '../../shared/note-text.ts';
import type { Screen, StickyColor, Viewport } from '../../shared/types.ts';
import { drawingsSvg, type WallDrawings } from '../drawings/picture.ts';
import type { ArrangedWallInput, CssRect, WallBoardFill, WallBoardSlot, WallExportPlan, WallLayoutInput, WallLinkFill, WallNote } from './contracts.ts';

/** The scale is at most 1 (a board never larger than its viewport) and at least this. */
export const WALL_EXPORT_SCALE_MIN = 0.01;
/** Agent-written names are cut to this many characters before escaping. */
export const WALL_TEXT_MAX = 200;
/** The one address a board picture may come from (the job serves it from memory). */
export const WALL_PICTURE_SRC = /^https:\/\/design\.invalid\/wall\/\d{1,5}\.png$/;
export const wallPictureSrc = (index: number): string => `https://design.invalid/wall/${index}.png`;

// Picture px, independent of scale, so text stays readable on a large wall.
const MARGIN = 48;
const TITLE_BAND = 56;
const LABEL_BAND = 28;
const HEAD_BAND = 40;
const GAP_MIN = 16;
const FLOW_GAP_MIN = 32;
const CHEVRON = 14;

const PALETTE = { ground: '#f4f4f5', text: '#18181b', muted: '#71717a', rule: '#d4d4d8', board: '#ffffff', placeholder: '#e4e4e7' } as const;
const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Helvetica Neue",Arial,sans-serif';

/** A sticky's colours on this picture's light ground (the wall mixes them from the theme: `stickyBackgroundCss`). */
const STICKY_FILL: Readonly<Record<StickyColor, string>> = { yellow: '#f5e2a8', orange: '#f7cfae', pink: '#f3c4d2', green: '#c6e3c4', blue: '#bfd8f4', purple: '#d8caf0', gray: '#dcdce0' };
/** Text on a wall saved very small is never smaller than this, px. */
const NOTE_TEXT_MIN = 13;

/** A misuse by the caller (a picture source that is not ours, a plan that does not match its input): a bug in the job. */
export class WallComposeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WallComposeError';
  }
}

/** `&`, `<`, `>`, `"` and `'` as entities: safe in text and in quoted attributes. */
const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => (char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : char === '"' ? '&quot;' : '&#39;'));

/** One line of untrusted display text: no controls, no bidi marks, whitespace collapsed, at most `WALL_TEXT_MAX` code points. */
export const wallText = (text: string): string => [...stripDisplayControls(text.replace(/\s+/g, ' ')).trim()].slice(0, WALL_TEXT_MAX).join('');

/** A note's words, line by line: each line as untrusted as any other (`wallText`), at most as many as a note can hold. */
const noteWords = (text: string): string => notePlainText(text).split('\n').map((line) => [...stripDisplayControls(line)].join('')).join('\n');

const sizeText = (viewport: Viewport): string => `${viewport.label} ${viewport.width}×${viewport.height}`;
const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

type Caption = { box: CssRect; name: string; detail: string };
type Layout = { width: number; height: number; boards: WallBoardSlot[]; heads: Caption[]; labels: Caption[]; chevrons: { x: number; y: number }[]; notes: WallNote[]; links: ArrangedWallInput['links']; drawings: { box: CssRect; drawn: WallDrawings } | null };

const boardSize = (viewport: Viewport, scale: number): { width: number; height: number } => ({
  width: Math.max(1, Math.round(viewport.width * scale)),
  height: Math.max(1, Math.round(viewport.height * scale)),
});

/**
 * Lay the wall out at `scale`, in picture px. Rows in the plan's order, top to bottom, under the
 * title band. Screen rows put each design viewport in its own column (a screen's `viewports` subset
 * leaves the other cells empty; a row with no cell is dropped, as on the page); grouped rows sit on
 * their own size under a header.
 */
const layoutAt = (input: WallLayoutInput, scale: number): Layout => {
  if (input.arranged !== undefined) return arrangedAt(input.arranged, scale);
  const gap = Math.max(GAP_MIN, Math.round(WALL_GAP * scale));
  const flowGap = Math.max(FLOW_GAP_MIN, gap);
  const columns = input.viewports.map((viewport) => boardSize(viewport, scale).width);
  const columnX: number[] = [];
  let cursor = MARGIN;
  for (const width of columns) {
    columnX.push(cursor);
    cursor += width + gap;
  }

  const boards: WallBoardSlot[] = [];
  const heads: Caption[] = [];
  const labels: Caption[] = [];
  const chevrons: { x: number; y: number }[] = [];
  let right = MARGIN;
  let y = MARGIN + TITLE_BAND;

  const place = (screen: Screen, viewport: Viewport, x: number, top: number, label: { name: string; detail: string }): void => {
    const size = boardSize(viewport, scale);
    labels.push({ box: { x, y: top, width: size.width, height: LABEL_BAND }, ...label });
    boards.push({ screen: screen.id, viewport, box: { x, y: top + LABEL_BAND, width: size.width, height: size.height } });
    right = Math.max(right, x + size.width);
  };
  const head = (width: number, name: string, detail: string): void => {
    heads.push({ box: { x: MARGIN, y, width: Math.max(width, 1), height: HEAD_BAND }, name, detail });
    y += HEAD_BAND;
  };

  for (const row of input.rows) {
    if (row.kind === 'screen') {
      const { screen } = row;
      const cells = input.viewports
        .map((viewport, index) => ({ viewport, index }))
        .filter(({ viewport }) => screen.viewports === undefined || screen.viewports.includes(viewport.id));
      if (cells.length === 0) continue;
      let tallest = 0;
      for (const { viewport, index } of cells) {
        place(screen, viewport, columnX[index] ?? MARGIN, y, { name: screen.title, detail: sizeText(viewport) });
        tallest = Math.max(tallest, boardSize(viewport, scale).height);
      }
      y += LABEL_BAND + tallest + gap;
    } else if (row.kind === 'directions') {
      const plan = row.row;
      const cells = [plan.root, ...plan.members];
      const size = boardSize(plan.viewport, scale);
      head(cells.length * size.width + (cells.length - 1) * gap, `${plan.root.title} · ${plural(plan.members.length, 'direction', 'directions')}`, sizeText(plan.viewport));
      cells.forEach((screen, index) => {
        const label = screen.direction === undefined || index === 0
          ? { name: 'Current', detail: sizeText(plan.viewport) }
          : { name: screen.direction.letter, detail: screen.direction.name };
        place(screen, plan.viewport, MARGIN + index * (size.width + gap), y, label);
      });
      y += LABEL_BAND + size.height + gap;
    } else if (row.kind === 'flow') {
      const plan = row.row;
      const size = boardSize(plan.viewport, scale);
      head(plan.steps.length * size.width + (plan.steps.length - 1) * flowGap, `${plan.name} · ${plural(plan.steps.length, 'step', 'steps')}`, sizeText(plan.viewport));
      plan.steps.forEach((screen, index) => {
        const x = MARGIN + index * (size.width + flowGap);
        place(screen, plan.viewport, x, y, { name: String(index + 1), detail: screen.title });
        if (index < plan.steps.length - 1) chevrons.push({ x: x + size.width + flowGap / 2, y: y + LABEL_BAND + size.height / 2 });
      });
      y += LABEL_BAND + size.height + gap;
    } else {
      const plan = row.row;
      const size = boardSize(plan.viewport, scale);
      const count = plan.members.length;
      const perLine = Math.max(1, Math.min(plan.columns ?? count, count));
      const lines = Math.ceil(count / perLine);
      head(perLine * size.width + (perLine - 1) * gap, `${plan.name} · ${plural(count, 'screen', 'screens')}`, sizeText(plan.viewport));
      plan.members.forEach((screen, index) => {
        const line = Math.floor(index / perLine);
        place(screen, plan.viewport, MARGIN + (index % perLine) * (size.width + gap), y + line * (LABEL_BAND + size.height + gap), { name: screen.title, detail: '' });
      });
      y += lines * (LABEL_BAND + size.height + gap);
    }
  }

  // The last row's trailing gap becomes the bottom margin; the title band is at least a readable width.
  const height = boards.length === 0 ? MARGIN * 2 + TITLE_BAND : y - gap + MARGIN;
  for (const caption of heads) right = Math.max(right, caption.box.x + caption.box.width);
  return { width: Math.max(right, MARGIN + 320) + MARGIN, height, boards, heads, labels, chevrons, notes: [], links: [], drawings: null };
};

/**
 * An arranged wall (Phase 4 AD-C2) at `scale`: the whole wall scaled as one under the title band, so
 * the picture is what the user arranged. Each frame sits where the page puts it; its label is a fixed
 * band in picture px just above the frame (readable at any scale), drawn over whatever is there.
 */
const arrangedAt = (wall: ArrangedWallInput, scale: number): Layout => {
  const top = MARGIN + TITLE_BAND + LABEL_BAND;
  const to = (box: CssRect): CssRect => ({
    x: MARGIN + Math.round((box.x - wall.bounds.x) * scale),
    y: top + Math.round((box.y - wall.bounds.y) * scale),
    width: Math.max(1, Math.round(box.width * scale)),
    height: Math.max(1, Math.round(box.height * scale)),
  });
  const boards: WallBoardSlot[] = [];
  const labels: Caption[] = [];
  for (const board of wall.boards) {
    const frame = to({ x: board.box.x, y: board.box.y + ARTBOARD_LABEL_HEIGHT, width: board.box.width, height: Math.max(1, board.box.height - ARTBOARD_LABEL_HEIGHT) });
    boards.push({ screen: board.screen, viewport: board.viewport, box: frame });
    labels.push({ box: { x: frame.x, y: frame.y - LABEL_BAND, width: frame.width, height: LABEL_BAND }, name: board.title, detail: sizeText(board.viewport) });
  }
  const heads = wall.heads.map((head) => ({ box: { ...to(head.box), height: HEAD_BAND }, name: head.name, detail: head.detail }));
  const notes = wall.notes.map((note) => ({ ...note, box: to(note.box), px: Math.max(NOTE_TEXT_MIN, Math.round(note.px * scale)) }));
  const links = wall.links.map((card) => ({ box: to(card.box), target: card.target }));
  return {
    width: Math.max(2 * MARGIN + Math.max(1, Math.round(wall.bounds.width * scale)), 2 * MARGIN + 320),
    height: top + Math.max(1, Math.round(wall.bounds.height * scale)) + MARGIN,
    boards,
    heads,
    labels,
    chevrons: [],
    notes,
    links,
    drawings: wall.drawings === undefined ? null : { box: to(wall.drawings.bounds), drawn: wall.drawings },
  };
};

const fits = (layout: Pick<Layout, 'width' | 'height'>): boolean =>
  layout.width <= WALL_EXPORT_SIDE_MAX && layout.height <= WALL_EXPORT_SIDE_MAX && layout.width * layout.height <= WALL_EXPORT_PIXELS_MAX;

/**
 * The largest scale in [`WALL_EXPORT_SCALE_MIN`, 1] whose picture fits `WALL_EXPORT_SIDE_MAX` a side
 * and `WALL_EXPORT_PIXELS_MAX` (1 when it fits as it is, else a 30-step binary search: the picture
 * grows with the scale). Not even the minimum fits → `{ error: 'too-large' }`.
 */
export const planWallExport = (input: WallLayoutInput): WallExportPlan | { error: 'too-large' } => {
  if (!fits(layoutAt(input, WALL_EXPORT_SCALE_MIN))) return { error: 'too-large' };
  let scale = 1;
  if (!fits(layoutAt(input, scale))) {
    let lo = WALL_EXPORT_SCALE_MIN;
    let hi = 1;
    for (let step = 0; step < 30; step += 1) {
      const mid = (lo + hi) / 2;
      if (fits(layoutAt(input, mid))) lo = mid;
      else hi = mid;
    }
    scale = lo;
  }
  const layout = layoutAt(input, scale);
  return { width: layout.width, height: layout.height, scale, boards: layout.boards, input };
};

/** The notice's line for a wall saved smaller than life ("Saved at 50% so the whole wall fits."); null at full size. */
export const wallScaleNote = (scale: number): string | null =>
  scale >= 1 ? null : `Saved at ${Math.max(1, Math.round(scale * 100))}% so the whole wall fits.`;

const px = (value: number): string => `${Math.round(value)}px`;
const at = (box: CssRect): string => `left:${px(box.x)};top:${px(box.y)};width:${px(box.width)};height:${px(box.height)}`;

const captionHtml = (className: string, caption: Caption): string => {
  const name = escapeHtml(wallText(caption.name));
  const detail = escapeHtml(wallText(caption.detail));
  return `<div class="${className}" style="${at(caption.box)}"><b>${name}</b>${detail === '' ? '' : `<span>${detail}</span>`}</div>`;
};

const STYLE = [
  '*{box-sizing:border-box;margin:0;padding:0}',
  `html,body{background:${PALETTE.ground};color:${PALETTE.text};overflow:hidden}`,
  `body{position:relative;font-family:${FONT}}`,
  'h1,.l,.h,.b,.p,.c,.n,.k,.d{position:absolute}',
  '.d{overflow:hidden}.d>svg{display:block}',
  `h1{font-size:22px;line-height:32px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
  `.l,.h{display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden}`,
  `.l{font-size:13px;line-height:${LABEL_BAND}px}`,
  `.h{font-size:15px;line-height:${HEAD_BAND}px}`,
  '.l b,.h b{font-weight:600;overflow:hidden;text-overflow:ellipsis;flex:0 1 auto;min-width:0}',
  // The size gives way long before the name does: on a narrow board it is the name that tells screens apart.
  `.l span,.h span{color:${PALETTE.muted};overflow:hidden;text-overflow:ellipsis;flex:0 1000 auto;min-width:0}`,
  `.l span::before,.h span::before{content:"· ";color:${PALETTE.muted}}`,
  `.b{display:block;background:${PALETTE.board};box-shadow:0 0 0 1px ${PALETTE.rule}}`,
  `.p{display:flex;align-items:center;justify-content:center;text-align:center;padding:8px;background:${PALETTE.placeholder};box-shadow:0 0 0 1px ${PALETTE.rule};color:${PALETTE.muted};font-size:13px;line-height:18px;overflow:hidden;overflow-wrap:anywhere}`,
  `.c{width:${CHEVRON}px;height:${CHEVRON}px}`,
  `.n{padding:.45em .6em;color:${PALETTE.text};line-height:1.3;white-space:pre-wrap;overflow:hidden;overflow-wrap:anywhere}`,
  `.note{background:${PALETTE.board};box-shadow:0 0 0 1px ${PALETTE.rule}}`,
  '.sticky{box-shadow:0 1px 4px rgba(0,0,0,.25)}',
  `.section{border:2px dashed ${PALETTE.rule};font-weight:600}`,
  `.k{display:flex;flex-direction:column;background:${PALETTE.board};box-shadow:0 0 0 1px ${PALETTE.rule};font-size:13px;line-height:18px;overflow:hidden}`,
  '.k b{flex:none;padding:6px 8px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.k img{flex:1 1 0;min-height:0;width:100%;object-fit:cover;object-position:top}',
  `.k span{padding:0 8px 8px;color:${PALETTE.muted};overflow-wrap:anywhere}`,
].join('');

/**
 * The wall as one trusted HTML document, `plan.width` by `plan.height` CSS px. `fill` says what each
 * board shows, in `plan.boards` order: our in-memory picture (any other source throws) or a labelled
 * placeholder. `link` says what each link card shows (absent: its folder name alone). The layout is recomputed from
 * `plan.input` at `plan.scale`, so it is exactly the planned one.
 */
export const composeWallHtml = (
  plan: WallExportPlan,
  labels: { fill: (board: WallBoardSlot, index: number) => WallBoardFill; link?: (target: string) => WallLinkFill; fonts?: ReadonlyMap<string, string> },
): string => {
  const layout = layoutAt(plan.input, plan.scale);
  if (layout.boards.length !== plan.boards.length || layout.width !== plan.width || layout.height !== plan.height) {
    throw new WallComposeError('The wall plan does not match its input.');
  }
  const title = escapeHtml(wallText(plan.input.title));
  const parts: string[] = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https://design.invalid; style-src 'unsafe-inline'${layout.drawings === null ? '' : '; font-src data:'}">`,
    `<meta name="viewport" content="width=${plan.width}">`,
    `<title>${title}</title>`,
    `<style>${STYLE}body{width:${plan.width}px;height:${plan.height}px}h1{left:${MARGIN}px;top:${MARGIN}px;width:${plan.width - 2 * MARGIN}px}</style>`,
    '</head><body>',
    `<h1>${title}</h1>`,
  ];
  const noteHtml = (note: WallNote): string => {
    const fill = note.kind === 'sticky' ? `;background:${STICKY_FILL[note.color ?? 'yellow']}` : '';
    return `<div class="n ${note.kind}" style="${at(note.box)};font-size:${px(note.px)}${fill}">${escapeHtml(noteWords(note.text))}</div>`;
  };
  // Sections lie under the screens, as on the wall; every other note over them.
  for (const note of layout.notes) if (note.kind === 'section') parts.push(noteHtml(note));
  for (const chevron of layout.chevrons) {
    parts.push(
      `<svg class="c" style="left:${px(chevron.x - CHEVRON / 2)};top:${px(chevron.y - CHEVRON / 2)}" viewBox="0 0 14 14" aria-hidden="true">` +
        `<path d="M5 2l5 5-5 5" fill="none" stroke="${PALETTE.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    );
  }
  layout.boards.forEach((board, index) => {
    const fill = labels.fill(board, index);
    if (fill.kind === 'picture') {
      if (!WALL_PICTURE_SRC.test(fill.src)) throw new WallComposeError('A wall picture must come from the in-memory host.');
      parts.push(`<img class="b" style="${at(board.box)}" src="${escapeHtml(fill.src)}" width="${Math.round(board.box.width)}" height="${Math.round(board.box.height)}" alt="">`);
    } else {
      parts.push(`<div class="p" style="${at(board.box)}">${escapeHtml(wallText(fill.text))}</div>`);
    }
  });
  for (const note of layout.notes) if (note.kind !== 'section') parts.push(noteHtml(note));
  // Link cards lie over the boards, as on the wall.
  for (const card of layout.links) {
    const fill = labels.link?.(card.target) ?? { title: card.target };
    if (fill.picture !== undefined && !WALL_PICTURE_SRC.test(fill.picture)) throw new WallComposeError('A wall picture must come from the in-memory host.');
    const picture = fill.picture === undefined ? '' : `<img src="${escapeHtml(fill.picture)}" alt="">`;
    const say = fill.say === undefined ? '' : `<span>${escapeHtml(wallText(fill.say))}</span>`;
    parts.push(`<div class="k" style="${at(card.box)}"><b>${escapeHtml(wallText(fill.title))}</b>${picture}${say}</div>`);
  }
  // The names of the screens and rows are never covered by a note.
  for (const caption of layout.heads) parts.push(captionHtml('h', caption));
  for (const caption of layout.labels) parts.push(captionHtml('l', caption));
  // The user's drawings lie over everything, as on the wall. The SVG writer escapes every word in them.
  if (layout.drawings !== null) {
    const { box, drawn } = layout.drawings;
    parts.push(`<div class="d" style="${at(box)}">${drawingsSvg(drawn, labels.fonts ?? new Map(), { scale: plan.scale })}</div>`);
  }
  parts.push('</body></html>');
  return parts.join('\n');
};
