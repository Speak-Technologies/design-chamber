// Link cards on the free canvas (documentation/features/free-canvas.md "Link cards", technical AD-C8): another design of
// this designs folder shown on a wall. The rules here are pure: what a card's target is (a page runs live, a canvas shows a
// picture, so a card never draws a wall inside a wall), which designs the picker offers, which cards may hold a loaded
// frame, and where a new card goes. A target is only ever a folder name (`SLUG_PATTERN`, checked where layout.json and
// design.json are read), looked up in the library list by equality, never used as a key of an object.

import type { DesignListResponse, LayoutPatchOp } from '../../shared/api.ts';
import type { FrameToPageMessage } from '../../shared/bridge-protocol.ts';
import type { LayoutBox } from '../../shared/layout-json.ts';
import { LINK_CARD_MISSING, LINK_CARD_UNSUPPORTED } from '../../shared/link-card.ts';
import { WORLD_HALF } from '../../shared/limits.ts';
import type { DesignSummary, Viewport } from '../../shared/types.ts';
import type { Camera } from '../../guest/camera.ts';
import { liveBoards } from './wall-model.ts';

export const LINK_COPY = {
  add: 'Add link card…',
  addOff: 'Link cards can be added on the full-screen page.',
  picker: 'Add a link card',
  pickerHint: 'Pick a page or canvas. The card shows it on this wall.',
  search: 'Search designs',
  loading: 'Loading designs…',
  empty: 'There’s nothing else to show yet. Ask the agent to make a page or canvas, then add it here.',
  noMatch: 'No designs match your search.',
  listFailed: 'Couldn’t load your designs.',
  retry: 'Try again',
  open: 'Open',
  remove: 'Remove card',
  missing: LINK_CARD_MISSING,
  unsupported: LINK_CARD_UNSUPPORTED,
  waiting: 'Waiting for the agent.',
  frameFailed: 'This design didn’t load.',
  full: 'A canvas holds up to 50 link cards.',
  added: 'Added a link card',
  removed: 'Removed the link card',
  resized: 'Resized the link card',
  locked: 'This card is locked. Unlock it to delete it.',
  lockedMove: 'This card is locked. Unlock it to move it.',
  unlocked: 'Unlocked the link card',
  lockedDone: 'Locked the link card',
} as const;

export const KIND_LABEL: Readonly<Record<'page' | 'canvas', string>> = { page: 'Page', canvas: 'Canvas' };

/** What a card's target is right now. */
export type LinkTarget =
  | { state: 'loading' }
  | { state: 'missing' }
  | { state: 'unsupported'; title: string }
  | { state: 'ok'; kind: 'page' | 'canvas'; design: DesignSummary };

/** `list` is null until the library has been read once. An item that is no page or canvas is never drawn. */
export const linkTargetOf = (list: Pick<DesignListResponse, 'designs' | 'artifacts'> | null, target: string): LinkTarget => {
  if (list === null) return { state: 'loading' };
  const design = list.designs.find((entry) => entry.slug === target);
  if (design !== undefined) return { state: 'ok', kind: design.kind, design };
  const other = list.artifacts?.find((entry) => entry.slug === target);
  return other === undefined ? { state: 'missing' } : { state: 'unsupported', title: other.title ?? target };
};

/**
 * Whether a card may hold a running frame. Only a page: a canvas is drawn as its picture, never as a wall, and a page's own HTML
 * holds no cards, so two designs that link each other stop after one level.
 */
export const linkRuns = (found: LinkTarget): boolean => found.state === 'ok' && found.kind === 'page' && !found.design.pending;

/** The card's title: the design's, or the folder name when it is gone. */
export const linkTitle = (target: string, found: LinkTarget): string => (found.state === 'ok' ? found.design.title : found.state === 'unsupported' ? found.title : target);

/** The card's name for a screen reader. */
export const linkName = (target: string, found: LinkTarget): string => {
  const title = linkTitle(target, found);
  if (found.state === 'ok') return `Link card: ${title}, ${KIND_LABEL[found.kind].toLowerCase()}`;
  if (found.state === 'missing') return `Link card: ${title}. ${LINK_COPY.missing}`;
  return `Link card: ${title}`;
};

/** The designs the picker offers: every page and canvas but this one, newest first, matching the search by title or folder name. */
export const pickableDesigns = (list: Pick<DesignListResponse, 'designs'>, self: string, query: string): DesignSummary[] => {
  const needle = query.trim().toLocaleLowerCase();
  return list.designs
    .filter((entry) => entry.slug !== self && (needle === '' || entry.title.toLocaleLowerCase().includes(needle) || entry.slug.includes(needle)))
    .sort((a, b) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title));
};

// ---- frames ----

/** A card narrower than this on screen shows its picture, not a running frame. */
export const LINK_LIVE_MIN_PX = 160;
/** How far past the view (in view widths) a card still keeps its frame. */
const LINK_UNLOAD_MARGIN = 0.25;

/** Running frames a wall's cards may hold, on top of its artboards: a quarter of the artboard budget, at least one. */
export const linkLiveBudget = (artboardBudget: number): number => Math.max(1, Math.floor(artboardBudget / 4));

/** The keys of the cards that may run: pages, large enough on screen, in view, nearest the middle first, within the budget. */
export const linkLiveKeys = (cards: readonly { key: string; box: { x: number; y: number; w: number; h: number } }[], camera: Camera, surface: { w: number; h: number }, budget: number): Set<string> => {
  const big = cards.filter((card) => card.box.w * camera.scale >= LINK_LIVE_MIN_PX);
  if (big.length === 0 || surface.w === 0) return new Set();
  return new Set(liveBoards(big.map((card) => ({ id: card.key, rect: card.box })), camera, surface, budget, LINK_UNLOAD_MARGIN).map((card) => card.id));
};

/** The size a page is laid out at inside its card: its first viewport, else a laptop. */
export const linkViewport = (viewports: readonly Viewport[]): { width: number; height: number } => {
  const first = viewports[0];
  return first === undefined ? { width: 1280, height: 800 } : { width: first.width, height: first.height };
};

/** The frame inside a card body of `box`: laid out at the viewport's width, scaled down to the card's, as tall as fills it. */
export const linkFrameLayout = (box: { w: number; h: number }, viewport: { width: number }): { width: number; height: number; scale: number } => {
  const scale = box.w / viewport.width;
  return { width: viewport.width, height: Math.max(1, Math.round(box.h / scale)), scale };
};

// ---- what a card's page may say ----

export type LinkFrameInput = { type: 'zoom'; x: number; y: number; deltaY: number } | { type: 'key'; key: string; shift: boolean };

/**
 * The two things a card's page sends that the wall hears, so the canvas zooms over a card as it does over a board: Ctrl+wheel,
 * and a wall key once the user has pressed in the card. Only while the page can take input at all (`input`: Play or an old
 * version), so in Edit it is deaf. Every other message (navigate, open a link, saved data, files) is ignored.
 */
export const linkFrameInput = (message: FrameToPageMessage, state: { input: boolean; focused: boolean }): LinkFrameInput | null => {
  if (!state.input) return null;
  if (message.type === 'wheel') return message.ctrl ? { type: 'zoom', x: message.x, y: message.y, deltaY: message.deltaY } : null;
  if (message.type !== 'key' || !state.focused || message.ctrl || message.meta || message.key === ' ') return null;
  return { type: 'key', key: message.key, shift: message.shift };
};

// ---- new cards ----

/** A new card is at least this wide on screen, so it can be read when the wall is zoomed out. */
const NEW_SCREEN_PX = 360;
const NEW_MAX = 6000;
const snap8 = (value: number): number => Math.round(value / 8) * 8;
const inWorld = (value: number, size: number): number => Math.min(Math.max(value, -WORLD_HALF), WORLD_HALF - size);

/** A new card's box, centred on a world point: the shape of the design's first size, on the 8 px grid. */
export const newLinkBox = (viewports: readonly Viewport[], centre: { x: number; y: number }, scale: number): LayoutBox => {
  const view = linkViewport(viewports);
  const base = view.width >= 700 ? 960 : Math.min(view.width, 480);
  const ratio = Math.min(2.2, Math.max(0.4, view.height / view.width));
  const grow = Math.max(1, NEW_SCREEN_PX / Math.max(scale, 0.02) / base);
  const w = snap8(Math.min(base * grow, NEW_MAX));
  const h = snap8(Math.min(w * ratio, NEW_MAX));
  return { x: inWorld(snap8(centre.x - w / 2), w), y: inWorld(snap8(centre.y - h / 2), h), w, h };
};

export const addLinkOp = (id: string, wall: string, box: LayoutBox, target: string): LayoutPatchOp => ({ set: ['notes', id], value: { id, kind: 'link', wall, ...box, target } });
