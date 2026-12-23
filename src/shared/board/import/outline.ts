// A Markdown outline (`#` headings and `-`, `*`, `+` or `1.` bullets) read for the board (documentation/specs/
// phase-4-whiteboard-technical.md AD-24, W9): as one mind map, or as stickies in a section per heading. Pure and
// bounded. The words are data: nothing in them is read as markup, and every pattern here is anchored or linear.
//
// Lines are trimmed and their runs of spaces collapsed before anything else reads them, so a long run of spaces
// cannot make a later pattern backtrack.

import { BOARD_MAP_DEPTH_MAX, BOARD_TEXT_MAX, BOARD_TITLE_MAX } from '../../limits.ts';
import type { JsonObject } from '../../types.ts';
import { layoutText } from '../fonts/layout.ts';
import { fromOutline, type FromOutlineResult } from '../mindmap/outline.ts';
import { SECTION_PADDING, SECTION_TITLE_BAND } from '../placement.ts';
import { cleanText } from '../rich-text.ts';
import { lightLook } from '../scene/look.ts';
import type { BoardOp } from '../schema.ts';

/** Stickies and sections one outline may become. */
export const IMPORT_STICKIES_MAX = 500;

export type OutlineRow = { depth: number; heading: boolean; text: string; more: string[] };

export type OutlineRead =
  /** `marks`: headings and bullets that have words. `prose`: paragraph lines of their own (a paste weighs one against the other). */
  { ok: true; rows: OutlineRow[]; notes: string[]; marks: number; prose: number } | { ok: false };

const MARKER = /^(?:[-*+]|\d{1,9}[.)])(?=$|[ \t])/;
const RULE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const FENCE = /^(?:`{3}|~{3})/;

const isSpace = (c: string | undefined): boolean => c === ' ' || c === '\t';
/** At most `max` characters, never half of a two-part character. */
const cut = (text: string, max: number): string => text.slice(0, max).replace(/[\ud800-\udbff]$/, '');
const tidy = (text: string): string => cleanText(text).replace(/[ \t]+/g, ' ').trim();

/** The rows of an outline, or `ok: false` when the text has neither a heading nor a bullet. */
export const readOutline = (source: string): OutlineRead => {
  const rows: OutlineRow[] = [];
  const headings: number[] = [];
  let bullets: number[] = [];
  let marked = false;
  let marks = 0;
  let prose = 0;
  let fenced = false;
  let code = false;
  for (const raw of source.split('\n')) {
    let start = 0;
    let indent = 0;
    while (isSpace(raw[start])) {
      indent += raw[start] === '\t' ? 4 : 1;
      start += 1;
    }
    const content = raw.slice(start).trim();
    if (FENCE.test(content)) {
      fenced = !fenced;
      code = true;
      continue;
    }
    if (fenced || content === '' || RULE.test(content.replace(/[ \t]+/g, ''))) continue;
    let level = 0;
    while (content[level] === '#') level += 1;
    if (indent <= 3 && level >= 1 && level <= 6 && (level === content.length || isSpace(content[level]))) {
      let title = content.slice(level).trim();
      let end = title.length;
      while (end > 0 && title[end - 1] === '#') end -= 1;
      if (end < title.length && (end === 0 || isSpace(title[end - 1]))) title = title.slice(0, end);
      while (headings.length > 0 && (headings[headings.length - 1] as number) >= level) headings.pop();
      const depth = headings.length;
      headings.push(level);
      bullets = [];
      marked = true;
      rows.push({ depth, heading: true, text: tidy(title), more: [] });
      if (rows[rows.length - 1]?.text !== '') marks += 1;
      continue;
    }
    const marker = MARKER.exec(content);
    if (marker !== null) {
      while (bullets.length > 0 && (bullets[bullets.length - 1] as number) >= indent) bullets.pop();
      const depth = headings.length + bullets.length;
      bullets.push(indent);
      marked = true;
      rows.push({ depth, heading: false, text: tidy(content.slice(marker[0].length)), more: [] });
      if (rows[rows.length - 1]?.text !== '') marks += 1;
      continue;
    }
    const last = rows[rows.length - 1];
    if (last !== undefined && !last.heading && bullets.length > 0 && indent > (bullets[bullets.length - 1] as number)) {
      last.more.push(tidy(content));
      continue;
    }
    // A paragraph ends the list and sits under the heading above it.
    bullets = [];
    prose += 1;
    rows.push({ depth: headings.length, heading: false, text: tidy(content), more: [] });
  }
  if (!marked) return { ok: false };
  return { ok: true, rows, notes: code ? ['Code blocks were left out.'] : [], marks, prose };
};

/** The rows as one topic tree, through the mind map's own outline reader (its caps and its sentences). */
export const outlineToTopic = (rows: readonly OutlineRow[], options: { taken: (id: string) => boolean; maxTopics: number }): FromOutlineResult => {
  const lines: string[] = [];
  for (const row of rows) {
    // Deeper than a map goes is left out there anyway; the indent stays short.
    const pad = '  '.repeat(Math.min(row.depth, BOARD_MAP_DEPTH_MAX + 1));
    lines.push(`${pad}- ${row.text}`);
    for (const more of row.more) lines.push(`${pad}  ${more}`);
  }
  return fromOutline(lines.join('\n'), { rootText: 'Outline', idPrefix: 't', taken: options.taken, maxTopics: options.maxTopics });
};

const STICKY_W = 200;
const STICKY_GAP = 24;
const STICKY_COLUMNS = 3;
const SECTION_GAP = 80;
const ROW_WIDTH = 2_400;

type Group = { title: string | null; texts: string[] };

const stickyHeight = (text: string): number => {
  const pad = lightLook.padding.sticky * 2;
  const laid = layoutText(text, { font: lightLook.stickyFont, size: lightLook.textSize(undefined, 'sticky'), align: 'center' }, STICKY_W - pad);
  return Math.max(STICKY_W, Math.ceil((laid.height + pad) / 8) * 8);
};

export type StickiesResult =
  /** `notes`: sentences for anything cut. */
  { ok: true; ops: BoardOp[]; ids: string[]; notes: string[] } | { ok: false; message: string };

const TEXT_WAS_CUT = `Some text was longer than ${BOARD_TEXT_MAX.toLocaleString('en-US')} characters and was cut.`;

/**
 * One section per heading, its bullets as stickies in three columns; lines before the first heading stand alone. A
 * heading too long for a section title is also the section's first sticky, in full.
 */
export const outlineToStickies = (rows: readonly OutlineRow[], place: { page: string; origin: { x: number; y: number }; mint: (base: string) => string }): StickiesResult => {
  const groups: Group[] = [];
  let count = 0;
  let clipped = false;
  for (const row of rows) {
    const whole = [row.text, ...row.more].filter((part) => part !== '').join('\n');
    const text = cut(whole, BOARD_TEXT_MAX);
    if (text !== whole) clipped = true;
    if (row.heading) {
      const texts = text.length > BOARD_TITLE_MAX ? [text] : [];
      groups.push({ title: cut(text, BOARD_TITLE_MAX), texts });
      count += 1 + texts.length;
      continue;
    }
    if (text === '') continue;
    if (groups.length === 0) groups.push({ title: null, texts: [] });
    (groups[groups.length - 1] as Group).texts.push(text);
    count += 1;
  }
  if (count > IMPORT_STICKIES_MAX) return { ok: false, message: `That outline is too long for stickies. The most is ${IMPORT_STICKIES_MAX} headings and lines.` };
  if (count === 0) return { ok: false, message: 'The outline has no lines to turn into stickies.' };

  const ops: BoardOp[] = [];
  const ids: string[] = [];
  let x = place.origin.x;
  let y = place.origin.y;
  let tallest = 0;
  for (const group of groups) {
    const columns = Math.max(1, Math.min(STICKY_COLUMNS, group.texts.length));
    const inset = group.title === null ? 0 : SECTION_PADDING;
    const titleWidth = group.title === null ? 0 : layoutText(group.title, { font: 'sans', size: lightLook.textSize(undefined, 'section'), bold: true }, null).width;
    const width = Math.ceil(Math.max(columns * STICKY_W + (columns - 1) * STICKY_GAP, titleWidth) + inset * 2);
    if (x > place.origin.x && x + width > place.origin.x + ROW_WIDTH) {
      x = place.origin.x;
      y += tallest + SECTION_GAP;
      tallest = 0;
    }
    const boxes: { x: number; y: number; h: number; text: string }[] = [];
    let rowTop = group.title === null ? 0 : SECTION_TITLE_BAND;
    for (let n = 0; n < group.texts.length; n += columns) {
      const line = group.texts.slice(n, n + columns).map((text) => ({ text, h: stickyHeight(text) }));
      line.forEach((entry, c) => boxes.push({ x: inset + c * (STICKY_W + STICKY_GAP), y: rowTop, h: entry.h, text: entry.text }));
      rowTop += Math.max(...line.map((entry) => entry.h)) + STICKY_GAP;
    }
    const height = Math.max(group.title === null ? 0 : SECTION_TITLE_BAND + SECTION_PADDING * 2, boxes.length === 0 ? 0 : rowTop - STICKY_GAP + inset);
    let section: string | null = null;
    if (group.title !== null) {
      section = place.mint('section');
      ids.push(section);
      const item: JsonObject = { id: section, type: 'section', title: group.title, x, y, w: width, h: height };
      ops.push({ op: 'add', page: place.page, item });
    }
    for (const box of boxes) {
      const id = place.mint('sticky');
      ids.push(id);
      const item: JsonObject = { id, type: 'sticky', text: box.text, x: x + box.x, y: y + box.y, w: STICKY_W, h: box.h, ...(section === null ? {} : { in: section }) };
      ops.push({ op: 'add', page: place.page, item });
    }
    x += width + SECTION_GAP;
    tallest = Math.max(tallest, height);
  }
  return { ok: true, ops, ids, notes: clipped ? [TEXT_WAS_CUT] : [] };
};
