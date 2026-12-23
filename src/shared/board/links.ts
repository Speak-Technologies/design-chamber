// Links inside a board (documentation/specs/phase-4-whiteboard.md "Board pages", "Copy link to an item"): a link from an
// item (its `link`), from a range of text (a run's `link`) or from an `@` chip (a run's `mention`) to a board page, an
// item, a section or a web address. A link is stored as `#page:<id>`, `#item:<id>` or an http(s) address (`safeLink`);
// this file reads one, finds what it points at, and answers where the camera goes.
//
// The target is looked up by id every time, so a renamed page or a retitled section keeps working and a deleted one
// answers a plain "broken" state with its sentence, never an error ("This page was deleted."). A link is followed one
// hop only: resolving never reads the target's own links, so two items that link to each other, an item that links to
// itself or a section that holds its own link cannot loop. Pure and total on a hostile board.

import { partTargetOf } from '../data/part-ref.ts';
import { cleanText, localLinkTarget, runsToPlain, safeLink, toBlocks } from './rich-text.ts';
import { findInText } from './find.ts';
import { CONTAINER_TYPES, isObject, own } from './parse.ts';
import { pageTree, pageBreadcrumb, type PageTree } from './pages.ts';
import type { BoardFile, BoardId, BoardOp } from './schema.ts';
import { topicIds } from './ops.ts';

type Obj = Record<string, unknown>;

export const PAGE_GONE_SENTENCE = 'This page was deleted.';
export const ITEM_GONE_SENTENCE = 'This item was deleted.';
export const LINK_SELF_SENTENCE = "An item can't link to itself.";
export const LINK_BAD_SENTENCE = "That link can't be used. Use a web address starting with http or https, or pick a page or item on this board.";

/** Links collected from one board at most; a board that has more is listed up to here. */
export const LINKS_MAX = 20_000;
/** Longest label a link target is shown with. */
export const LINK_LABEL_MAX = 60;

// ---- targets ----

export type LinkTarget = { kind: 'page' | 'item'; id: BoardId } | { kind: 'url'; url: string };

/** The target a stored link names, or null when it is not a link the board opens (it stays text). */
export const parseLinkTarget = (href: unknown): LinkTarget | null => {
  const safe = safeLink(href);
  if (safe === null) return null;
  const local = localLinkTarget(safe);
  return local !== null ? { kind: local.kind, id: local.id } : { kind: 'url', url: safe };
};

/** The stored form of a target (`#page:<id>`, `#item:<id>` or the address). */
export const linkHref = (target: LinkTarget): string => (target.kind === 'url' ? target.url : `#${target.kind}:${target.id}`);

/** What "Copy link" puts on the clipboard for a page or an item on this board. */
export const copyLinkHref = (kind: 'page' | 'item', id: BoardId): string => linkHref({ kind, id });

// ---- the id index ----

export type BoardIndex = {
  pages: Map<BoardId, { title: string }>;
  items: Map<BoardId, { page: BoardId; item: Obj }>;
  /** A mind-map topic's id to the map item that holds it. */
  topics: Map<BoardId, BoardId>;
  tree: PageTree;
};

/** One pass over the board: every page, item and topic by id. The first of a repeated id wins. */
export const indexBoard = (board: unknown): BoardIndex => {
  const tree = pageTree(board);
  const pages = new Map<BoardId, { title: string }>();
  const items = new Map<BoardId, { page: BoardId; item: Obj }>();
  const topics = new Map<BoardId, BoardId>();
  const list = isObject(board) && Array.isArray(board.pages) ? (board.pages as unknown[]) : [];
  for (const page of list) {
    if (!isObject(page) || typeof page.id !== 'string' || pages.has(page.id)) continue;
    pages.set(page.id, { title: typeof page.title === 'string' ? page.title : '' });
    if (!Array.isArray(page.items)) continue;
    for (const item of page.items as unknown[]) {
      if (!isObject(item) || typeof item.id !== 'string' || items.has(item.id)) continue;
      items.set(item.id, { page: page.id, item });
      if (item.type === 'mindmap') for (const id of topicIds(own(item, 'root'))) if (!topics.has(id) && !items.has(id)) topics.set(id, item.id);
    }
  }
  return { pages, items, topics, tree };
};

// ---- labels ----

const clip = (text: string): string => {
  const flat = cleanText(text).replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > LINK_LABEL_MAX ? `${chars.slice(0, LINK_LABEL_MAX - 1).join('')}…` : flat;
};

/** A short name for an item in a list: a section's title, else the first words of its text, else its type. */
export const itemLabel = (item: unknown): string => {
  if (!isObject(item)) return '';
  const type = typeof item.type === 'string' ? item.type : 'item';
  const title = own(item, 'title');
  if (type === 'section' && typeof title === 'string' && title.trim() !== '') return clip(title);
  for (const key of ['text', 'label', 'alt']) {
    const words = clip(runsToPlain(own(item, key)));
    if (words !== '') return words;
  }
  if (type === 'linkcard') {
    const design = own(item, 'design');
    if (typeof design === 'string' && design !== '') return clip(design);
  }
  if (type === 'data-part') {
    const target = partTargetOf(own(item, 'ref'));
    return target === null ? 'data part' : clip(`${target.part} on ${target.slug}`);
  }
  if (type === 'mindmap') {
    const root = own(item, 'root');
    const words = isObject(root) ? clip(runsToPlain(own(root, 'text'))) : '';
    if (words !== '') return words;
  }
  return type;
};

// ---- resolving ----

/** Where the camera goes for a link: switch to `page`, show what hides it, select `item`, fit to it. */
export type GoTo = {
  page: BoardId;
  /** The item (or the mind map that holds the topic) to select and zoom to; null fits the whole page. */
  item: BoardId | null;
  /** The topic to focus inside the map, when the link names one. */
  topic: BoardId | null;
  /** The outermost thing hiding the item, which the jump should show first (`revealIds` has all of them); null when it is on view. */
  reveal: BoardId | null;
};

export type LinkResolution =
  | { state: 'external'; url: string }
  | { state: 'page'; page: BoardId; title: string; goTo: GoTo }
  | { state: 'item'; page: BoardId; item: BoardId; label: string; goTo: GoTo }
  | { state: 'broken'; kind: 'page' | 'item'; id: BoardId; sentence: string }
  | { state: 'text' };

/**
 * The outermost thing that keeps an item off its page: a hidden section or group above it, the item itself (a hidden
 * section already shows its title) or, for a line, what it is attached to. A chain that loops stops.
 */
const hiddenAbove = (index: BoardIndex, page: BoardId, item: Obj, seen = new Set<Obj>()): BoardId | null => {
  let found: BoardId | null = item.hidden === true && item.type !== 'section' && typeof item.id === 'string' ? item.id : null;
  seen.add(item);
  for (let at = item.in; typeof at === 'string'; ) {
    const holder = index.items.get(at);
    if (holder === undefined || holder.page !== page || seen.has(holder.item)) break;
    seen.add(holder.item);
    if (typeof holder.item.type !== 'string' || !CONTAINER_TYPES.has(holder.item.type)) break;
    if (holder.item.hidden === true) found = typeof holder.item.id === 'string' ? holder.item.id : found;
    at = holder.item.in;
  }
  if (found !== null || item.type !== 'connector') return found;
  for (const end of [item.from, item.to]) {
    const to = isObject(end) ? end.item : undefined;
    if (typeof to !== 'string') continue;
    const held = index.items.get(to) ?? index.items.get(index.topics.get(to) ?? '');
    if (held === undefined || held.page !== page || seen.has(held.item)) continue;
    const under = hiddenAbove(index, page, held.item, seen);
    if (under !== null) return under;
  }
  return null;
};

/** What a target points at now. Never throws; one hop only (the target's own links are not read). */
export const resolveTarget = (index: BoardIndex, target: LinkTarget): LinkResolution => {
  if (target.kind === 'url') return { state: 'external', url: target.url };
  if (target.kind === 'page') {
    const page = index.pages.get(target.id);
    if (page === undefined) return { state: 'broken', kind: 'page', id: target.id, sentence: PAGE_GONE_SENTENCE };
    return { state: 'page', page: target.id, title: page.title, goTo: { page: target.id, item: null, topic: null, reveal: null } };
  }
  const found = index.items.get(target.id);
  if (found !== undefined) {
    return { state: 'item', page: found.page, item: target.id, label: itemLabel(found.item), goTo: { page: found.page, item: target.id, topic: null, reveal: hiddenAbove(index, found.page, found.item) } };
  }
  const map = index.topics.get(target.id);
  const holder = map === undefined ? undefined : index.items.get(map);
  if (map !== undefined && holder !== undefined) {
    return { state: 'item', page: holder.page, item: map, label: itemLabel(holder.item), goTo: { page: holder.page, item: map, topic: target.id, reveal: hiddenAbove(index, holder.page, holder.item) } };
  }
  return { state: 'broken', kind: 'item', id: target.id, sentence: ITEM_GONE_SENTENCE };
};

/** What a stored link points at, from the board. `text` for a value that is not a link the board opens. */
export const resolveLink = (board: unknown, href: unknown, index: BoardIndex = indexBoard(board)): LinkResolution => {
  const target = parseLinkTarget(href);
  return target === null ? { state: 'text' } : resolveTarget(index, target);
};

// ---- every link on a board ----

export type LinkSource = 'item' | 'text' | 'mention';

export type LinkRef = {
  /** The page the link sits on. */
  page: BoardId;
  /** The item that holds it (the mind map for a topic's text, the table for a cell's). */
  item: BoardId;
  topic: BoardId | null;
  source: LinkSource;
  /** The stored link, or for a mention the `#page:`/`#item:` it stands for. */
  href: string;
  target: LinkTarget;
};

const TEXT_KEYS = ['text', 'label'];

const runLinks = (text: unknown, visit: (source: 'text' | 'mention', href: string) => void): void => {
  for (const block of toBlocks(text)) {
    const runs = Array.isArray(block.runs) ? (block.runs as unknown[]) : [];
    for (const run of runs) {
      if (!isObject(run)) continue;
      const link = safeLink(run.link);
      if (link !== null) visit('text', link);
      const mention = run.mention;
      if (isObject(mention)) {
        if (typeof mention.item === 'string') visit('mention', `#item:${mention.item}`);
        else if (typeof mention.page === 'string') visit('mention', `#page:${mention.page}`);
      }
    }
  }
};

/** Every link, mention and item link on the board with what it names. Up to `LINKS_MAX`. Never throws. */
export const collectLinks = (board: unknown, index: BoardIndex = indexBoard(board)): LinkRef[] => {
  const out: LinkRef[] = [];
  const push = (page: BoardId, item: BoardId, topic: BoardId | null, source: LinkSource, href: string): void => {
    if (out.length >= LINKS_MAX) return;
    const target = parseLinkTarget(href);
    if (target !== null) out.push({ page, item, topic, source, href, target });
  };
  const list = isObject(board) && Array.isArray(board.pages) ? (board.pages as unknown[]) : [];
  const seenPage = new Set<string>();
  for (const page of list) {
    if (!isObject(page) || typeof page.id !== 'string' || seenPage.has(page.id) || !Array.isArray(page.items)) continue;
    seenPage.add(page.id);
    for (const item of page.items as unknown[]) {
      if (!isObject(item) || typeof item.id !== 'string' || index.items.get(item.id)?.item !== item) continue;
      const here = (source: LinkSource, href: string, topic: BoardId | null = null): void => push(page.id as string, item.id as string, topic, source, href);
      const itemLink = safeLink(item.link);
      if (itemLink !== null) here('item', itemLink);
      for (const key of TEXT_KEYS) runLinks(own(item, key), (source, href) => here(source, href));
      if (item.type === 'table' && Array.isArray(item.rows)) {
        for (const row of item.rows as unknown[]) {
          if (!Array.isArray(row)) continue;
          for (const cell of row as unknown[]) if (isObject(cell)) runLinks(cell.text, (source, href) => here(source, href));
        }
      }
      if (item.type === 'mindmap') {
        // Preorder over the topic tree without recursion; a topic reached twice is read once.
        const seen = new Set<unknown>();
        const stack: unknown[] = [own(item, 'root')];
        while (stack.length > 0 && out.length < LINKS_MAX) {
          const topic = stack.pop();
          if (!isObject(topic) || seen.has(topic)) continue;
          seen.add(topic);
          if (typeof topic.id === 'string') runLinks(topic.text, (source, href) => here(source, href, topic.id as string));
          if (Array.isArray(topic.children)) for (let n = topic.children.length - 1; n >= 0; n -= 1) stack.push(topic.children[n]);
        }
      }
    }
  }
  return out;
};

/** The links whose target is gone, each with its sentence. */
export const brokenLinks = (board: unknown): (LinkRef & { sentence: string })[] => {
  const index = indexBoard(board);
  const out: (LinkRef & { sentence: string })[] = [];
  for (const ref of collectLinks(board, index)) {
    const resolved = resolveTarget(index, ref.target);
    if (resolved.state === 'broken') out.push({ ...ref, sentence: resolved.sentence });
  }
  return out;
};

/** The links that name this page or item (a topic id counts as its own target). */
export const linksTo = (board: unknown, id: BoardId): LinkRef[] => collectLinks(board).filter((ref) => ref.target.kind !== 'url' && ref.target.id === id);

/**
 * The links on other pages that name this page or anything on it: what deleting the page would break. Links from the
 * page's own items go with it, so they are not counted.
 */
export const linksIntoPage = (board: unknown, pageId: BoardId): LinkRef[] => {
  const index = indexBoard(board);
  return collectLinks(board, index).filter((ref) => {
    if (ref.page === pageId || ref.target.kind === 'url') return false;
    const resolved = resolveTarget(index, ref.target);
    return (resolved.state === 'page' || resolved.state === 'item') && resolved.page === pageId;
  });
};

// ---- ops ----

export type LinkEdit = { ok: true; ops: BoardOp[] } | { ok: false; message: string };

/** Set or clear the link on a whole item (`href` null clears). The target must exist, and an item can't link to itself. */
export const setItemLinkOps = (board: BoardFile, itemId: BoardId, href: string | null): LinkEdit => {
  const index = indexBoard(board);
  if (!index.items.has(itemId)) return { ok: false, message: ITEM_GONE_SENTENCE };
  if (href === null) return { ok: true, ops: own(index.items.get(itemId)?.item ?? {}, 'link') === undefined ? [] : [{ op: 'set', id: itemId, props: { link: null } }] };
  const target = parseLinkTarget(href);
  if (target === null) return { ok: false, message: LINK_BAD_SENTENCE };
  if (target.kind === 'item' && target.id === itemId) return { ok: false, message: LINK_SELF_SENTENCE };
  const resolved = resolveTarget(index, target);
  if (resolved.state === 'broken') return { ok: false, message: resolved.sentence };
  return { ok: true, ops: [{ op: 'set', id: itemId, props: { link: linkHref(target) } }] };
};

// ---- the picker ("Link to page", the `@` list) ----

export type LinkCandidate =
  | { kind: 'page'; id: BoardId; label: string; crumbs: string[] }
  | { kind: 'item'; id: BoardId; label: string; type: string; page: BoardId; pageTitle: string };

export const LINK_CANDIDATES_MAX = 50;

/**
 * What the `@` list and "Link to page" offer: board pages (menu order, with where they sit) and titled items (sections,
 * and anything with words), narrowed by what was typed (case and accents ignored). Pages come first.
 */
export const linkCandidates = (board: unknown, query = '', options: { pagesOnly?: boolean; limit?: number } = {}): LinkCandidate[] => {
  const index = indexBoard(board);
  const limit = Math.max(1, Math.min(LINK_CANDIDATES_MAX, Math.trunc(options.limit ?? LINK_CANDIDATES_MAX)));
  const out: LinkCandidate[] = [];
  const wanted = (label: string): boolean => query === '' || findInText(label, query).length > 0;
  for (const id of index.tree.order) {
    const node = index.tree.nodes.get(id);
    if (node === undefined || !wanted(node.title)) continue;
    out.push({ kind: 'page', id, label: node.title, crumbs: pageBreadcrumb(index.tree, id).map((entry) => entry.title) });
    if (out.length >= limit) return out;
  }
  if (options.pagesOnly === true) return out;
  for (const [id, entry] of index.items) {
    const type = typeof entry.item.type === 'string' ? entry.item.type : 'item';
    if (type === 'connector' || type === 'group' || type === 'stroke') continue;
    const label = itemLabel(entry.item);
    if (label === type && type !== 'section' && type !== 'linkcard' && type !== 'image' && type !== 'video' && type !== 'table' && type !== 'mindmap') continue;
    if (!wanted(label)) continue;
    out.push({ kind: 'item', id, label, type, page: entry.page, pageTitle: index.pages.get(entry.page)?.title ?? '' });
    if (out.length >= limit) break;
  }
  return out;
};
