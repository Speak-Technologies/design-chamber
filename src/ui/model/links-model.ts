// Link to..., Show links and Play from here (Phase 4 WP-C6 UI; documentation/specs/phase-4-c6-ui-contract.md). Pure: the closed list of
// screens a part can link to, the `goto` request, why linking is off, what Show links draws (a connector from a part to the screen it
// leads to, as one path and two end marks in world px) and how Play decides between moving the camera and swapping the frame.
// The feature reads the sources and the frames' rects and sends the request; nothing here touches the DOM.

import type { EditRequest } from '../../shared/api.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { destinationsOf, type Destination } from '../../shared/goto-edit.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import type { ElementTarget, Screen } from '../../shared/types.ts';

export type GotoRequest = Extract<EditRequest, { op: 'goto' }>;

export const LINK_COPY = {
  action: 'Link to…',
  title: 'Link to a screen',
  pickerLabel: 'Pick the screen this part leads to',
  remove: 'Remove link',
  here: 'this screen',
  none: 'This part doesn’t link anywhere yet. Pick a screen to link it.',
  gone: 'This part links to a screen that isn’t on this canvas any more. Pick another one, or remove the link.',
  agentLink: 'This link is written in the page itself, so only the agent can change it.',
  empty: 'This canvas has no screens to link to yet. When the agent adds some, you can link to them here.',
  reading: 'Reading this part…',
  phone: 'Linking parts is on a computer.',
  page: 'Links to screens work on a canvas.',
  viewing: 'You’re viewing an old version. Go back to the current design to change links.',
  showLinks: 'Show links',
  hideLinks: 'Hide links',
  showLinksHint: 'Draw a line from each linked part to its screen',
  noLinks: 'No links on this wall yet. Pick a part and choose Link to… to add one.',
  linksReading: 'Reading the links…',
  linksFailed: 'Design Chamber couldn’t read the links on some screens. The lines shown are the ones it could read.',
  playFromHere: 'Play from here',
  playOff: 'Play from here starts a screen like a prototype. Pick a screen that has been written first.',
  connector: (from: string, to: string): string => `Link from ${from} to ${to}`,
  saved: (title: string): string => `Linked to ${title}`,
  removed: 'Link removed',
} as const;

/** A screen's name as the picker shows it: no control or bidi characters, one line, capped. */
export const linkTitle = (title: string, id: string): string => {
  const clean = stripDisplayControls(title).replace(/\s+/g, ' ').trim();
  const text = clean === '' ? id : clean;
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
};

export type LinkChoice = { id: string; title: string; here: boolean; current: boolean };

/** Every screen of the canvas, in the design's order (a closed list: the request can only name one of these). */
export const linkChoices = (screens: readonly Screen[], here: string | null, current: string | null): LinkChoice[] =>
  screens.map((screen) => ({ id: screen.id, title: linkTitle(screen.title, screen.id), here: screen.id === here, current: screen.id === current }));

/** Why linking is off right now, or null. */
export const linkOff = (input: { canvas: boolean; viewing: boolean; phone: boolean }): string | null => {
  if (!input.canvas) return LINK_COPY.page;
  if (input.viewing) return LINK_COPY.viewing;
  if (input.phone) return LINK_COPY.phone;
  return null;
};

/** What a part's link is: none, to a screen (and whether it is the agent's own href), or to a screen that is gone. */
export type LinkState = { kind: 'none' } | { kind: 'goto'; to: string } | { kind: 'href'; to: string } | { kind: 'gone' };

/** The link on one part, read from the screen's destinations by the part's source selector. */
export const linkOf = (destinations: readonly Destination[], selector: string | null): LinkState => {
  if (selector === null) return { kind: 'none' };
  const one = destinations.find((entry) => entry.selector === selector);
  if (one === undefined) return { kind: 'none' };
  if (one.to === null) return { kind: 'gone' };
  return one.kind === 'goto' ? { kind: 'goto', to: one.to } : { kind: 'href', to: one.to };
};

/** What the picker says about the part's link now. */
export const linkLine = (state: LinkState, titleOf: (id: string) => string): string => {
  if (state.kind === 'none') return LINK_COPY.none;
  if (state.kind === 'gone') return LINK_COPY.gone;
  return state.kind === 'href' ? `${LINK_COPY.agentLink} It goes to ${titleOf(state.to)}.` : `Links to ${titleOf(state.to)}.`;
};

/** The edit the picker sends: `to` a screen id of this canvas, or null to remove the link. */
export const gotoRequest = (input: { screen: string; base: string; target: ElementTarget; to: string | null }): GotoRequest => ({ op: 'goto', screen: input.screen, base: input.base, target: input.target, to: input.to });

// ---------------------------------------------------------------- Show links

/** One link to draw: where it starts (a screen and a part) and the screen it leads to. */
export type LinkMark = { from: string; selector: string | null; element: number; kind: 'goto' | 'href'; to: string };

/** The links of one screen's source that lead to a screen of the canvas (a link to a screen that is gone is not drawn). */
export const marksOf = (screen: string, text: string, screenIds: readonly string[]): LinkMark[] => {
  const marks: LinkMark[] = [];
  for (const entry of destinationsOf(scanHtml(text), `screens/${screen}.html`, screenIds)) {
    if (entry.to === null) continue;
    marks.push({ from: screen, selector: entry.selector, element: entry.element, kind: entry.kind, to: entry.to });
  }
  return marks;
};

export type Box = { x: number; y: number; w: number; h: number };
export type Side = 'left' | 'right' | 'top' | 'bottom';

/** The two end marks (the dot on the part, the arrowhead on the board) and the line between them, all in world px. */
export type Connector = { d: string; start: { x: number; y: number }; end: { x: number; y: number; side: Side }; length: number };

const BEND_MIN = 40;
const BEND_MAX = 360;

/**
 * A curve from a part's box to the screen's board. It leaves the part's right edge when the board lies to the right (its left
 * edge otherwise) and arrives at the board's near edge: the left or right side when the boards are side by side, the top or
 * bottom when the target lies above or below with no room beside. A link to the screen's own board loops out of the part's right edge.
 */
export const connectorOf = (part: Box, board: Box, own: boolean): Connector => {
  const partCx = part.x + part.w / 2;
  const partCy = part.y + part.h / 2;
  if (own) {
    const start = { x: part.x + part.w, y: partCy };
    const end = { x: board.x + board.w, y: Math.min(board.y + board.h - 8, partCy + 40) };
    const bend = 60;
    return { d: `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x + bend} ${end.y}, ${end.x} ${end.y}`, start, end: { ...end, side: 'right' }, length: bend * 2 };
  }
  const boardCx = board.x + board.w / 2;
  const boardCy = board.y + board.h / 2;
  const beside = board.x >= partCx || board.x + board.w <= partCx;
  if (beside) {
    const right = board.x >= partCx;
    const start = { x: right ? part.x + part.w : part.x, y: partCy };
    const end = { x: right ? board.x : board.x + board.w, y: Math.min(Math.max(boardCy, board.y + 12), board.y + board.h - 12) };
    const bend = Math.min(BEND_MAX, Math.max(BEND_MIN, Math.abs(end.x - start.x) / 2));
    const sign = right ? 1 : -1;
    return { d: `M ${start.x} ${start.y} C ${start.x + sign * bend} ${start.y}, ${end.x - sign * bend} ${end.y}, ${end.x} ${end.y}`, start, end: { ...end, side: right ? 'left' : 'right' }, length: Math.abs(end.x - start.x) + Math.abs(end.y - start.y) };
  }
  const below = boardCy > partCy;
  const start = { x: partCx, y: below ? part.y + part.h : part.y };
  const end = { x: Math.min(Math.max(partCx, board.x + 12), board.x + board.w - 12), y: below ? board.y : board.y + board.h };
  const bend = Math.min(BEND_MAX, Math.max(BEND_MIN, Math.abs(end.y - start.y) / 2));
  const sign = below ? 1 : -1;
  return { d: `M ${start.x} ${start.y} C ${start.x} ${start.y + sign * bend}, ${end.x} ${end.y - sign * bend}, ${end.x} ${end.y}`, start, end: { ...end, side: below ? 'top' : 'bottom' }, length: Math.abs(end.x - start.x) + Math.abs(end.y - start.y) };
};

/** A part's box in world px: its document rect, minus how far the frame is scrolled, kept inside the board. */
export const partBox = (board: Box, rect: Box, scroll: { x: number; y: number }): Box => {
  const x = Math.min(Math.max(rect.x - scroll.x, 0), Math.max(0, board.w - 1));
  const y = Math.min(Math.max(rect.y - scroll.y, 0), Math.max(0, board.h - 1));
  const w = Math.max(1, Math.min(rect.w, board.w - x));
  const h = Math.max(1, Math.min(rect.h, board.h - y));
  return { x: board.x + x, y: board.y + y, w, h };
};

/** The angle (degrees) an arrowhead turns to point into the side it arrives at. */
export const arrowTurn = (side: Side): number => (side === 'left' ? 0 : side === 'right' ? 180 : side === 'top' ? 90 : 270);

/** How many connectors one wall draws at most: a canvas holds 120 screens, so a few hundred links is already a thicket. */
export const CONNECTORS_MAX = 400;

// ---------------------------------------------------------------- Play from here

/**
 * Play follows a link by moving the camera when it leads to a screen on the open wall (and the view is the full-screen page), and by
 * swapping the frame otherwise. Returns the screen to centre on, or null for "swap as today".
 */
export const playMoveTarget = (input: { href: string; screens: readonly Screen[]; onWall: ReadonlySet<string>; compact: boolean }): string | null => {
  if (input.compact) return null;
  const target = input.screens.find((screen) => screen.file === input.href);
  return target !== undefined && input.onWall.has(target.id) ? target.id : null;
};

/** Play from here is on when the screen exists and has been written. */
export const playFromHereOff = (input: { hasFile: boolean; viewing: boolean }): string | null => (input.viewing ? LINK_COPY.viewing : input.hasFile ? null : LINK_COPY.playOff);
