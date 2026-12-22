// What a whiteboard look draws (documentation/specs/phase-4-whiteboard-technical.md AD-26 "Close-ups and areas",
// phase-4-agent-playbook.md C.3). Pure: the board as an index of boxes in, the regions to picture out. The parser
// of the targets is `parseBoardWhat` (targets.ts); the browser and the files are board-run.ts's.
//
// - `page:<id>`: the page's content plus `PAGE_MARGIN`; `section:<id>`: the section's box plus `DETAIL_MARGIN` (the
//   check's own regions); `item:<id>` and `items:<id>,...`: the box around them plus `BOARD_LOOK_ITEM_MARGIN`;
//   `region:<page>:<x>,<y>,<w>,<h>`: that rectangle, as given.
// - Scale for every target: `max(0.5, min(1, 1600 / longest side))`, never below `LOOK_SCALE_MIN`. A region that does
//   not fit one `LOOK_SIDE_MAX` picture at that scale is cut into tiles of at most `LOOK_SIDE_MAX` px, in reading
//   order, and at most `LOOK_TILES_MAX` of them are drawn; the note says how many there are.
// - Ids are looked up in `Map`s built from the board, so a hostile id (`__proto__`, `constructor`) is only ever
//   "not on this board". An unknown id refuses the whole call with the ids that do exist, up to 20.

import type { LookPart } from '../../shared/artifact-types.ts';
import { pageLabel } from '../../shared/board/check-rules.ts';
import { DETAIL_MARGIN, EMPTY_PAGE_REGION, PAGE_MARGIN } from '../../shared/board/picture-plan.ts';
import { BOARD_LOOK_ITEM_MARGIN, LOOK_SCALE_MIN, LOOK_SIDE_MAX, LOOK_TILES_MAX } from '../../shared/limits.ts';
import type { Rect } from '../../shared/types.ts';
import { boardWhatShort, boardWhatText, LOOK_BOARD_NO_BOARD_PAGE, nameList, quoted, type BoardWhat } from './targets.ts';

/** The board as the look reads it: boxes by id, in file order, nothing else. */
export type BoardLookIndex = {
  /** Board pages in file order, each with the box of everything drawn on it (null for an empty page). */
  pages: readonly { id: string; content: Rect | null }[];
  /** Sections by id (the drawn box), across pages. */
  sections: ReadonlyMap<string, { page: string; box: Rect }>;
  /** Every item by id (everything drawn: its bounds). A mind map topic maps to its map's box, `map` naming the map. */
  items: ReadonlyMap<string, { page: string; box: Rect; map: string | null }>;
  /** Groups with no member drawn on the page: real items with no box, so a look says so instead of "no such item". */
  empty?: ReadonlySet<string>;
  /** Items the board hides, and the topics of hidden mind maps: there, but in no picture. */
  hidden?: ReadonlySet<string>;
};

export type BoardLookPicture = { region: Rect; scale: number; width: number; height: number; tile: number | null };

export type BoardLookTarget = {
  /** The target as asked (canonical text). */
  text: string;
  what: BoardWhat;
  /** The board page the pictures are on, and its place in the file (0-based). */
  page: string;
  pageIndex: number;
  /** What the pictures show, in words made of ids and numbers: "section sec_a". */
  words: string;
  /** File name parts before a tile number. */
  stem: string[];
  /** The ids a part carries (a section, an item, items). */
  ids: string[];
  /** The whole region, board units. */
  region: Rect;
  /** At most `LOOK_TILES_MAX` pictures; `total` is how many the region needs. */
  pictures: BoardLookPicture[];
  total: number;
  notes: string[];
};

export type BoardLookPlan = { ok: true; targets: BoardLookTarget[] } | { ok: false; message: string };

// ---- geometry ----

const floor4 = (value: number): number => Math.floor(value * 10_000) / 10_000;
const grow = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, w: rect.w + by * 2, h: rect.h + by * 2 });
const atLeastOne = (rect: Rect): Rect => ({ x: rect.x, y: rect.y, w: Math.max(1, rect.w), h: Math.max(1, rect.h) });
const px = (units: number, scale: number): number => Math.max(1, Math.min(LOOK_SIDE_MAX, Math.round(units * scale)));
const around = (boxes: readonly Rect[]): Rect => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
};

/**
 * The pictures of one region: one at `min(1, 1600 / longest side)` when that is at least the readable floor, else
 * tiles of `LOOK_SIDE_MAX / LOOK_SCALE_MIN` units a side at the floor, row by row from the top left. Only the first
 * `LOOK_TILES_MAX` are made; `total` counts them all (worked out, never listed, so a huge region costs nothing).
 */
export const lookTiling = (input: Rect): { scale: number; pictures: BoardLookPicture[]; total: number } => {
  const region = atLeastOne(input);
  const single = Math.min(1, LOOK_SIDE_MAX / Math.max(region.w, region.h));
  if (single >= LOOK_SCALE_MIN) {
    const scale = floor4(single);
    return { scale, pictures: [{ region, scale, width: px(region.w, scale), height: px(region.h, scale), tile: null }], total: 1 };
  }
  const side = LOOK_SIDE_MAX / LOOK_SCALE_MIN;
  const cols = Math.ceil(region.w / side);
  const rows = Math.ceil(region.h / side);
  const total = cols * rows;
  // Tiles of one size (the length shared out evenly), so a region a unit past a multiple of the side is two halves, not a sliver.
  const tileW = region.w / cols;
  const tileH = region.h / rows;
  const pictures: BoardLookPicture[] = [];
  for (let n = 0; n < Math.min(total, LOOK_TILES_MAX); n += 1) {
    const col = n % cols;
    const row = Math.floor(n / cols);
    const tile = atLeastOne({ x: region.x + col * tileW, y: region.y + row * tileH, w: tileW, h: tileH });
    pictures.push({ region: tile, scale: LOOK_SCALE_MIN, width: px(tile.w, LOOK_SCALE_MIN), height: px(tile.h, LOOK_SCALE_MIN), tile: n + 1 });
  }
  return { scale: LOOK_SCALE_MIN, pictures, total };
};

// ---- sentences ----

const count = (n: number): string => n.toLocaleString('en-US');
export const lookBoardCutSentence = (shown: number, total: number, text: string): string =>
  `Showing ${shown} of ${count(total)} parts of ${text}. Look at a smaller region or a section inside it.`;
const noneSentence = (what: string): string => `This whiteboard has no ${what} yet.`;

const unknownSentence = (kind: 'board page' | 'section' | 'item', unknown: readonly string[], known: readonly string[]): string => {
  const names = unknown.map((id) => quoted(id)).join(', ');
  const plural = kind === 'board page' ? 'Board pages' : kind === 'section' ? 'Sections' : 'Items';
  if (known.length === 0) return `No ${kind} ${names}. ${noneSentence(kind === 'board page' ? 'board pages' : `${kind}s`)}`;
  return `No ${kind} ${names}. ${plural}: ${nameList(known)}.`;
};

// ---- the plan ----

/** Each target resolved against the board. Any unknown id refuses the whole call before anything is drawn. */
export const planBoardLook = (index: BoardLookIndex, targets: readonly BoardWhat[]): BoardLookPlan => {
  if (index.pages.length === 0) return { ok: false, message: LOOK_BOARD_NO_BOARD_PAGE };
  const pageIds = index.pages.map((page) => page.id);
  const pageAt = new Map(index.pages.map((page, at) => [page.id, at] as const));
  const out: BoardLookTarget[] = [];
  const seen = new Set<string>();

  for (const what of targets) {
    const asked = what.kind === 'section' || what.kind === 'item' ? [what.id] : what.kind === 'items' ? what.ids : [];
    const hidden = asked.find((id) => index.hidden?.has(id) === true);
    if (hidden !== undefined) return { ok: false, message: `${quoted(hidden)} is hidden on the board, so there is nothing to picture.` };
    const text = boardWhatText(what);
    if (seen.has(text)) continue;
    seen.add(text);
    let page = '';
    let words = '';
    let ids: string[] = [];
    let region: Rect;
    const notes: string[] = [];

    if (what.kind === 'page') {
      const at = pageAt.get(what.id);
      const found = at === undefined ? undefined : index.pages[at];
      if (found === undefined) return { ok: false, message: unknownSentence('board page', [what.id], pageIds) };
      page = found.id;
      words = 'the whole page';
      region = found.content === null ? { ...EMPTY_PAGE_REGION } : grow(found.content, PAGE_MARGIN);
    } else if (what.kind === 'section') {
      const found = index.sections.get(what.id);
      if (found === undefined) return { ok: false, message: unknownSentence('section', [what.id], [...index.sections.keys()]) };
      page = found.page;
      words = `section ${what.id}`;
      ids = [what.id];
      region = grow(found.box, DETAIL_MARGIN);
    } else if (what.kind === 'item' || what.kind === 'items') {
      const wanted = what.kind === 'item' ? [what.id] : what.ids;
      const empty = wanted.find((id) => index.empty?.has(id) === true && !index.items.has(id));
      if (empty !== undefined) return { ok: false, message: `Group ${quoted(empty)} has no items on the page, so there is nothing to picture.` };
      const unknown = wanted.filter((id) => !index.items.has(id));
      if (unknown.length > 0) return { ok: false, message: unknownSentence('item', unknown, [...index.items.keys()]) };
      const found = wanted.flatMap((id) => {
        const one = index.items.get(id);
        return one === undefined ? [] : [{ id, ...one }];
      });
      const pages = [...new Set(found.map((one) => one.page))];
      if (pages.length > 1) {
        const labels = pages.map((id) => pageLabel(pageAt.get(id) ?? 0));
        return { ok: false, message: `Those items are on different board pages (${labels.join(', ')}). Look at one page at a time.` };
      }
      page = pages[0] ?? '';
      ids = wanted;
      words = what.kind === 'item' ? `item ${what.id}` : `${wanted.length} items`;
      const maps = found.filter((one) => one.map !== null).map((one) => one.id);
      if (maps.length > 0) notes.push(`${nameList(maps)} ${maps.length === 1 ? 'is a topic' : 'are topics'} of a mind map, so the whole map is shown.`);
      region = grow(around(found.map((one) => one.box)), BOARD_LOOK_ITEM_MARGIN);
    } else {
      const at = pageAt.get(what.page);
      if (at === undefined) return { ok: false, message: unknownSentence('board page', [what.page], pageIds) };
      page = what.page;
      words = `a region of the page (x ${what.x}, y ${what.y}, ${what.w} by ${what.h})`;
      region = { x: what.x, y: what.y, w: what.w, h: what.h };
    }

    const tiling = lookTiling(region);
    if (tiling.total > tiling.pictures.length) notes.push(lookBoardCutSentence(tiling.pictures.length, tiling.total, boardWhatShort(what)));
    const stem = what.kind === 'items' ? ['items', what.ids[0] ?? '', `${what.ids.length}`] : what.kind === 'region' ? ['region', what.page] : [what.kind, what.id];
    out.push({ text, what, page, pageIndex: pageAt.get(page) ?? 0, words, stem, ids, region: atLeastOne(region), pictures: tiling.pictures, total: tiling.total, notes });
  }
  return { ok: true, targets: out };
};

/** The part the adapter's `renderTrusted` draws: the plan's region and scale, with the scheme. Fields are plain JSON. */
export const boardLookPart = (target: BoardLookTarget, picture: BoardLookPicture, number: number, scheme: 'light' | 'dark'): LookPart => ({
  type: 'whiteboard',
  label: `${pageLabel(target.pageIndex)}, ${target.words}${picture.tile === null ? '' : `, part ${picture.tile}`}`,
  kind: target.what.kind,
  page: target.page,
  ...(target.what.kind === 'section' || target.what.kind === 'item' ? { id: target.ids[0] ?? '' } : {}),
  ...(target.what.kind === 'items' ? { ids: [...target.ids] } : {}),
  region: { ...picture.region },
  scale: picture.scale,
  tile: picture.tile,
  name: `look-${number}`,
  width: picture.width,
  height: picture.height,
  readable: picture.scale >= LOOK_SCALE_MIN,
  cut: null,
  scheme,
});
