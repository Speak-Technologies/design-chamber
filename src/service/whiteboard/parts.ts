// The data parts of a board outside the editor (documentation/specs/phase-4-data-technical.md AD-D18): the thumbnail, the
// check and look pictures, and the exports draw each part as it is now, and the check says when one is gone.
//
// The pictures come from the same provider a design's embeds use (`partPicturesFor`): the page is found under the data
// guard, no link is followed, and the picture carries only what the part draws. Nothing goes to the internet and a live
// source is never refreshed. One document draws at most `BOARD_PARTS_DRAWN_MAX` pictures, within a size and a time;
// a part past any of them is one sentence. Without a provider (the `dc` command) a part stays its labelled box.

import path from 'node:path';

import { asOfLine } from '../../shared/data/as-of.ts';
import { partTargetOf } from '../../shared/data/part-ref.ts';
import { BOARD_PART_GONE, BOARD_PART_NOT_DRAWN, BOARD_PART_TOO_BIG, BOARD_PART_TOO_MANY, BOARD_PART_TOO_SLOW, BOARD_PARTS_DRAWN_MAX, partAskOf, partNameFor, type PartShown } from '../../shared/board/data-part.ts';
import { buildItem, type Scene, type SceneItem, type SceneLook } from '../../shared/board/scene/build.ts';
import type { BoardItem } from '../../shared/board/schema.ts';
import { PART_PICTURE_INSET } from '../../shared/data/part-picture-svg.ts';
import { PART_PICTURES_TIME_MS, PART_SVG_BUNDLE_BYTES_MAX, PART_SVG_BYTES_MAX, partPicturesFor, type EmbeddedPage } from '../bundle.ts';
import { readPage } from '../data/page.ts';
import { classifyDir, isRealFolder } from '../root.ts';

/** Data pages one check reads. */
export const BOARD_PART_PAGES_MAX = 60;

export type BoardParts = {
  shown: ReadonlyMap<string, PartShown>;
  /** The SVG of each part that was drawn, by its name in the scene. */
  svgs: ReadonlyMap<string, string>;
  /** Every data page the board points at, there or not. */
  slugs: string[];
};

const NONE: BoardParts = { shown: new Map(), svgs: new Map(), slugs: [] };

type ItemOf = (scene: Scene, id: string) => BoardItem | undefined;

/** The pictures these scenes need, each with how often it is shown, in the order they are drawn. */
const namesIn = (scenes: readonly Scene[], itemOf: ItemOf, theme: 'light' | 'dark'): Map<string, number> => {
  const names = new Map<string, number>();
  for (const scene of scenes) {
    for (const node of scene.items) {
      if (node.type !== 'data-part') continue;
      const name = partNameFor(itemOf(scene, node.id)?.ref, node.box, theme);
      if (name !== null) names.set(name, (names.get(name) ?? 0) + 1);
    }
  }
  return names;
};

const LATE = Symbol('late');
const withinTime = async <T>(work: Promise<T>, deadline: number): Promise<T | typeof LATE> => {
  const left = deadline - Date.now();
  if (left <= 0) {
    // Nobody reads the answer any more: a failure of it is not an unhandled one.
    work.catch(() => undefined);
    return LATE;
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<typeof LATE>((resolve) => (timer = setTimeout(() => resolve(LATE), left)))]);
  } finally {
    clearTimeout(timer);
  }
};

/** Every part these scenes show, drawn now; null when nothing here can draw parts. `stop` throws when the work was cancelled. */
export const drawBoardParts = async (
  boardDir: string,
  scenes: readonly Scene[],
  itemOf: ItemOf,
  theme: 'light' | 'dark',
  options: { stop: () => void; timeMs?: number; bytesMax?: number },
): Promise<BoardParts | null> => {
  const names = namesIn(scenes, itemOf, theme);
  if (names.size === 0) return NONE;
  const provider = partPicturesFor(boardDir);
  if (provider === null) return null;
  const deadline = Date.now() + (options.timeMs ?? PART_PICTURES_TIME_MS);
  const bytesMax = options.bytesMax ?? PART_SVG_BUNDLE_BYTES_MAX;
  const pages = new Map<string, Promise<EmbeddedPage>>();
  const shown = new Map<string, PartShown>();
  const svgs = new Map<string, string>();
  const say = (name: string, text: string): void => void shown.set(name, { kind: 'message', text });
  let held = 0;
  let asked = 0;
  for (const [name, uses] of names) {
    options.stop();
    const ask = partAskOf(name);
    if (ask === null) continue;
    let page = pages.get(ask.slug);
    if (asked >= BOARD_PARTS_DRAWN_MAX) {
      say(name, BOARD_PART_TOO_MANY);
      continue;
    }
    asked += 1;
    if (page === undefined) {
      page = provider.page(ask.slug);
      pages.set(ask.slug, page);
    }
    try {
      const read = await withinTime(page, deadline);
      const drawn = read === LATE ? LATE : await withinTime(read.draw(ask.part, { width: ask.width, height: ask.height }, { inset: PART_PICTURE_INSET, exact: true }), deadline);
      if (drawn === LATE) {
        say(name, BOARD_PART_TOO_SLOW);
        continue;
      }
      if (drawn.gone === true) {
        say(name, BOARD_PART_GONE);
        continue;
      }
      const svg = drawn[theme];
      const bytes = Buffer.byteLength(svg, 'utf8');
      // A document writes a picture once for every place it is shown.
      if (bytes > PART_SVG_BYTES_MAX || held + bytes * uses > bytesMax) {
        say(name, BOARD_PART_TOO_BIG);
        continue;
      }
      held += bytes * uses;
      svgs.set(name, svg);
      const asOf = drawn.asOf ?? null;
      shown.set(name, { kind: 'picture', cut: drawn.cut === true, asOf: provider.asOfLine === undefined ? asOfLine(asOf, { locale: 'en-US', timeZone: 'UTC' }) : await provider.asOfLine(asOf) });
    } catch {
      say(name, BOARD_PART_NOT_DRAWN);
    }
  }
  const slugs = new Set([...names.keys()].map((name) => partAskOf(name)?.slug).filter((slug) => slug !== undefined));
  return { shown, svgs, slugs: [...slugs] };
};

/** The scene with its data parts drawn; the same scene when there are none or nothing drew them. */
export const withBoardParts = (scene: Scene, itemOf: ItemOf, look: SceneLook, parts: BoardParts | null): Scene => {
  if (parts === null || parts.shown.size === 0) return scene;
  const items = scene.items.map((node): SceneItem => {
    const item = node.type === 'data-part' ? itemOf(scene, node.id) : undefined;
    if (item === undefined) return node;
    // The box the page was laid out with: an item without a place of its own has one here.
    return buildItem({ ...item, ...node.box }, { look, frameOf: () => undefined, part: (name) => parts.shown.get(name) ?? { kind: 'message', text: BOARD_PART_NOT_DRAWN } }) ?? node;
  });
  return { ...scene, items, faces: [...new Set(items.flatMap((node) => [...node.faces]))].sort() };
};

export type MissingPart = { id: string; page: string; ref: string; gone: 'page' | 'part' };

/**
 * The data parts whose page or part isn't there, from the files alone (the `dc` command has no service). The slug and
 * the part are pattern-checked, so the folder is always a sibling of the board's; a link is no page. A page that can't
 * be read right now, or that a newer Design Chamber made, is not called gone.
 */
export const missingParts = async (boardDir: string, pages: readonly { id: string; items: readonly BoardItem[] }[], signal: AbortSignal): Promise<MissingPart[]> => {
  const out: MissingPart[] = [];
  const known = new Map<string, ReadonlySet<string> | 'gone' | 'unknown'>();
  const partsOf = async (slug: string): Promise<ReadonlySet<string> | 'gone' | 'unknown'> => {
    const dir = path.join(path.dirname(path.resolve(boardDir)), slug);
    if (!(await isRealFolder(dir))) return 'gone';
    const folder = await classifyDir(dir, slug);
    if (folder.as === 'unknown') return 'unknown';
    if (folder.as !== 'artifact' || folder.type !== 'data') return 'gone';
    const files = await readPage(slug, dir);
    if (files.parsed.definition === null) return files.data.kind === 'missing' ? 'gone' : 'unknown';
    return new Set(files.definition.parts.map((part) => part.id));
  };
  for (const page of pages) {
    for (const item of page.items) {
      if (item.type !== 'data-part' || signal.aborted) continue;
      const target = partTargetOf(item.ref);
      if (target === null) continue; // The parser has said so.
      let parts = known.get(target.slug);
      if (parts === undefined) {
        if (known.size >= BOARD_PART_PAGES_MAX) continue;
        parts = await partsOf(target.slug).catch(() => 'unknown' as const);
        known.set(target.slug, parts);
      }
      if (parts === 'unknown' || (parts !== 'gone' && parts.has(target.part))) continue;
      out.push({ id: item.id, page: page.id, ref: `${target.slug}#${target.part}`, gone: parts === 'gone' ? 'page' : 'part' });
    }
  }
  return out;
};
