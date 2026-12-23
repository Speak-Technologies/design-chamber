// What the Link control and the link chips of a whiteboard say and do (WP-W5, item links). Pure: the board and a
// selection in, words and operations out; link-editor.ts draws it. A link on a whole item is stored as `#page:<id>`,
// `#item:<id>` or an http(s) address (src/shared/board/links.ts has the contract and the plain sentences). A range of
// text is linked from the text editor (Ctrl/Cmd+K), not here.
//
// Page titles, item text and addresses are agent-written data: every string here is for `textContent`, never markup.

import {
  copyLinkHref,
  indexBoard,
  linkCandidates,
  LINK_BAD_SENTENCE,
  parseLinkTarget,
  resolveTarget,
  setItemLinkOps,
  type BoardIndex,
  type GoTo,
  type LinkCandidate,
} from '../../../shared/board/links.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import { BOARD_LINK_MAX } from '../../../shared/board/rich-text.ts';
import type { BoardFile, BoardId, BoardOp } from '../../../shared/board/schema.ts';
import { rotatePoint } from './geometry.ts';

/** The part of an item these rules read. */
export type LinkItem = { id: BoardId; type: string; lock?: unknown; link?: unknown };

/** Said on a Link button that can't act on a locked item. */
export const LOCKED_REASON = 'Unlock it to add a link.';
/** The sentence on a chip (and its aria label) whose target is gone. */
export const BROKEN_CHIP = 'Link target was removed';
/** Said when the keys copy a link. */
export const LINK_COPIED = 'Link copied. Paste it into a Link box.';
/** Said when the clipboard refused the copy. */
export const LINK_COPY_FAILED = "The link couldn’t be copied. Try again.";
/** Said when Alt+Enter finds nothing to follow. */
export const NO_LINK_SENTENCE = 'This item has no link.';
/** The editor's note when a change was refused (the editor's own notice says why). */
export const LINK_NOT_SAVED = "The link couldn’t be saved. Try again.";
/** An empty list: where to go next. */
export const NO_MATCH_HINT = 'Nothing matches. Start a web address with https:// to link to it.';
export const NO_TARGETS_HINT = 'There is nothing else to link to yet. Start a web address with https:// to link to it.';

/** Longest chip label, characters. */
export const CHIP_LABEL_MAX = 24;
/** Chips are hidden when the board is zoomed out below this. */
export const CHIP_MIN_ZOOM = 0.35;
/** Chips in the DOM at once. */
export const CHIP_CAP = 60;
/** An item narrower than this on screen gets an icon only chip. */
export const CHIP_COMPACT_BELOW = 110;

const clip = (text: string, max = CHIP_LABEL_MAX): string => {
  const flat = plain(text);
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : flat;
};

const pageName = (title: string): string => {
  const flat = stripDisplayControls(title.replace(/\s+/g, ' ')).trim();
  return flat === '' ? 'Untitled page' : flat;
};

/** An item's own words for a chip or a row: no direction-override or other display-control characters. */
const plain = (text: string): string => stripDisplayControls(text.replace(/\s+/g, ' ')).trim();

// ---- what a link says ----

export type ChipPlan = {
  /** The item the chip sits on. */
  id: BoardId;
  /** ok: a page or item here; external: a web address; broken: the target is gone. */
  state: 'ok' | 'external' | 'broken';
  /** On the chip. */
  label: string;
  /** What a screen reader says (and the chip's tooltip). */
  aria: string;
  /** Where it goes, in words: "Roadmap", "Q1: ship the board on Roadmap", "example.com". */
  where: string;
  goTo: GoTo | null;
  url: string | null;
  /** The plain sentence of a broken link. */
  sentence: string | null;
  /** What "Copy link" writes for a page or item (also for a broken link). */
  copy: string | null;
};

/** The host name of a web address, `www.` dropped. */
export const hostName = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
};

/** What a stored link on an item says and does; null when the item has none (or one the board does not open). */
export const chipPlan = (index: BoardIndex, itemId: BoardId, href: unknown, currentPage: BoardId | null): ChipPlan | null => {
  const target = parseLinkTarget(href);
  if (target === null) return null;
  const resolved = resolveTarget(index, target);
  const base = { id: itemId, goTo: null, url: null, sentence: null, copy: null };
  switch (resolved.state) {
    case 'external': {
      const name = hostName(resolved.url);
      return { ...base, state: 'external', label: clip(name), aria: `Open web link ${name}`, where: name, url: resolved.url };
    }
    case 'page': {
      const name = pageName(resolved.title);
      return { ...base, state: 'ok', label: clip(name), aria: `Go to page ${name}`, where: name, goTo: resolved.goTo, copy: copyLinkHref('page', resolved.page) };
    }
    case 'item': {
      const title = index.pages.get(resolved.page)?.title ?? '';
      const here = currentPage === null || resolved.page === currentPage;
      const itemName = plain(resolved.label);
      const where = here ? itemName : `${itemName} on ${pageName(title)}`;
      // A link to another page names that page on the chip; one on this page names the item.
      return { ...base, state: 'ok', label: clip(here ? itemName : pageName(title)), aria: `Go to ${where}`, where, goTo: resolved.goTo, copy: copyLinkHref('item', resolved.item) };
    }
    case 'broken':
      return { ...base, state: 'broken', label: 'Removed', aria: BROKEN_CHIP, where: BROKEN_CHIP, sentence: resolved.sentence, copy: copyLinkHref(resolved.kind, resolved.id) };
    default:
      return null;
  }
};

export type ChipFollow = { type: 'goto'; goTo: GoTo } | { type: 'open'; url: string } | { type: 'broken' };

/** What pressing a chip does. */
export const followOf = (plan: ChipPlan): ChipFollow => {
  if (plan.state === 'broken') return { type: 'broken' };
  if (plan.url !== null) return { type: 'open', url: plan.url };
  return plan.goTo !== null ? { type: 'goto', goTo: plan.goTo } : { type: 'broken' };
};

export type BrokenAction = { id: 'remove' | 'copy'; label: string };

/** The buttons in a broken link's small popover: Remove link only where the board can change. */
export const brokenActions = (readOnly: boolean): BrokenAction[] => [...(readOnly ? [] : [{ id: 'remove' as const, label: 'Remove link' }]), { id: 'copy', label: 'Copy link' }];

// ---- the Link control in an item's toolbar ----

export type LinkControl = {
  itemId: BoardId;
  /** The item already has a link. */
  pressed: boolean;
  aria: string;
  title: string;
  /** Why the button can't act (it stays reachable and says so), or null. */
  disabled: string | null;
};

/**
 * The Link button for a selection: exactly one item, not a connector (a connector has no box to hang a chip on).
 * A locked item keeps the button, switched off with the reason. Many items: no button.
 */
export const linkControl = (items: readonly LinkItem[], index: BoardIndex | null, currentPage: BoardId | null): LinkControl | null => {
  const one = items.length === 1 ? items[0] : undefined;
  if (one === undefined || one.type === 'connector') return null;
  const plan = index === null || one.link === undefined ? null : chipPlan(index, one.id, one.link, currentPage);
  const pressed = plan !== null;
  return {
    itemId: one.id,
    pressed,
    aria: plan === null ? 'Add link' : `Link: ${plan.where}`,
    title: plan === null ? 'Add a link to a page, an item or a web address' : `${plan.where}. Alt+Enter goes there`,
    disabled: one.lock === true ? LOCKED_REASON : null,
  };
};

// ---- the editor: a typed web address and the list of targets ----

export type AddressCheck = { kind: 'none' } | { kind: 'ok'; url: string } | { kind: 'bad'; sentence: string };

/** Text that is clearly meant as an address (a scheme with slashes, or one of the schemes people paste). */
const ADDRESS_ATTEMPT = /^(?:[a-z][a-z0-9+.-]*:\/\/|(?:https?|javascript|data|vbscript|file|ftp|mailto|tel|blob|about|chrome|view-source):)/i;

/** A typed address: only http and https are links; anything else that looks like an address says why not. Words are a search. */
export const checkAddress = (text: string): AddressCheck => {
  const typed = text.trim();
  if (typed === '' || !ADDRESS_ATTEMPT.test(typed)) return { kind: 'none' };
  if (typed.length > BOARD_LINK_MAX) return { kind: 'bad', sentence: LINK_BAD_SENTENCE };
  const target = parseLinkTarget(typed);
  return target !== null && target.kind === 'url' ? { kind: 'ok', url: target.url } : { kind: 'bad', sentence: LINK_BAD_SENTENCE };
};

export type LinkRow = {
  /** Stable key of the row. */
  key: string;
  kind: 'url' | 'page' | 'item';
  label: string;
  /** The muted line: "Page", "Page in Plan", "on Roadmap", the address. */
  where: string;
  /** The row's accessible name: "Roadmap page", "Q1: ship the board on Roadmap". */
  name: string;
  /** What is stored when it is chosen. */
  href: string;
};

export type EditorList = { rows: LinkRow[]; error: string | null; hint: string | null; address: AddressCheck };

const rowOf = (candidate: LinkCandidate): LinkRow => {
  if (candidate.kind === 'page') {
    const parent = candidate.crumbs.length > 1 ? candidate.crumbs[candidate.crumbs.length - 2] : undefined;
    const label = pageName(candidate.label);
    return { key: `page:${candidate.id}`, kind: 'page', label, where: parent === undefined ? 'Page' : `Page in ${pageName(parent)}`, name: `${label} page`, href: `#page:${candidate.id}` };
  }
  const page = pageName(candidate.pageTitle);
  const label = plain(candidate.label);
  return { key: `item:${candidate.id}`, kind: 'item', label, where: `on ${page}`, name: `${label} on ${page}`, href: `#item:${candidate.id}` };
};

/**
 * The list under the search field: a typed web address first (when it parses), then pages and items matching the words,
 * 50 at most, never the item itself. A typed address that can't be used says so (`error`); an empty list says what to try.
 */
export const editorList = (board: BoardFile | null, itemId: BoardId, query: string): EditorList => {
  const address = checkAddress(query);
  if (address.kind === 'bad') return { rows: [], error: address.sentence, hint: null, address };
  if (address.kind === 'ok') return { rows: [{ key: `url:${address.url}`, kind: 'url', label: 'Link to this web address', where: address.url, name: `Link to this web address ${address.url}`, href: address.url }], error: null, hint: null, address };
  if (board === null) return { rows: [], error: null, hint: NO_TARGETS_HINT, address };
  const rows = linkCandidates(board, query.trim())
    .filter((candidate) => !(candidate.kind === 'item' && candidate.id === itemId))
    .map(rowOf);
  return { rows, error: null, hint: rows.length > 0 ? null : query.trim() === '' ? NO_TARGETS_HINT : NO_MATCH_HINT, address };
};

/** Where the row the item links to now sits in a fresh list (so the editor starts on it); -1 when it is not there. */
export const currentRow = (rows: readonly LinkRow[], link: unknown): number => (typeof link === 'string' ? rows.findIndex((row) => row.href === link) : -1);

/** Step the highlighted row with an arrow, Home or End; wraps. */
export const stepRow = (count: number, at: number, key: string): number => {
  if (count <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return at < 0 ? 0 : (at + 1) % count;
  if (key === 'ArrowUp') return at <= 0 ? count - 1 : at - 1;
  return at;
};

// ---- the operations ----

export type LinkChange = { ok: true; ops: BoardOp[]; label: string } | { ok: false; message: string };

/** Set the link of one item (a target that is gone, itself or an unusable address is refused with a plain sentence). */
export const linkOps = (board: BoardFile, itemId: BoardId, href: string, hadLink: boolean): LinkChange => {
  const edit = setItemLinkOps(board, itemId, href);
  return edit.ok ? { ok: true, ops: edit.ops, label: hadLink ? 'Change link' : 'Add link' } : { ok: false, message: edit.message };
};

/** Take the link off an item. Nothing to do (no ops) when it has none. */
export const unlinkOps = (board: BoardFile, itemId: BoardId): LinkChange => {
  const edit = setItemLinkOps(board, itemId, null);
  return edit.ok ? { ok: true, ops: edit.ops, label: 'Remove link' } : { ok: false, message: edit.message };
};

/** The board's index, or null while there is no board. */
export const indexOf = (board: BoardFile | null): BoardIndex | null => (board === null ? null : indexBoard(board));

// ---- where the chips go ----

/** The top right corner of an item's box, turned with the item, in board units. */
export const chipCorner = (frame: { x: number; y: number; w: number; h: number; rotation: number }): { x: number; y: number } =>
  rotatePoint({ x: frame.x + frame.w, y: frame.y }, { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 }, frame.rotation);

/** Chips show from this zoom up. */
export const chipsShown = (scale: number): boolean => Number.isFinite(scale) && scale >= CHIP_MIN_ZOOM;

export type ChipSpot = { id: BoardId; x: number; y: number; /** The item's width on screen, px. */ width: number };

/**
 * The chips to draw: those whose corner is on screen (a chip's own size of margin), at most `CHIP_CAP`. The selected
 * item's chip is kept first when the cap bites.
 */
export const chipsInView = (spots: readonly ChipSpot[], size: { w: number; h: number }, selected: ReadonlySet<BoardId>, cap = CHIP_CAP): ChipSpot[] => {
  const margin = 24;
  const on = spots.filter((spot) => Number.isFinite(spot.x) && Number.isFinite(spot.y) && spot.x >= -margin && spot.y >= -margin && spot.x <= size.w + margin && spot.y <= size.h + margin);
  if (on.length <= cap) return on;
  const first = on.filter((spot) => selected.has(spot.id));
  const rest = on.filter((spot) => !selected.has(spot.id));
  return [...first, ...rest].slice(0, cap);
};

/** An icon only chip on a narrow item. */
export const chipCompact = (width: number): boolean => width < CHIP_COMPACT_BELOW;
