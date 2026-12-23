// Check findings as markers on the wall (documentation/specs/borrowed-features.md, item 5a). Pure: no DOM, no host calls.
// `markersOf` decides which findings show and on what; `placeMarkers` puts them on the surface for one camera, merging the
// ones that would crowd each other and pinning the ones off screen to the edge in their direction.
//
// The corner placing, the merging and the edge pins follow OpenPencil's `packages/core/src/canvas/issues/layout.ts` and
// `canvas/marks/group.ts` (MIT, Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors), rewritten for our boards.

import type { ChecksResponse } from '../../shared/api.ts';
import { ENTRY_FILE } from '../../shared/design-json.ts';
import type { CheckFinding, Rect } from '../../shared/types.ts';
import { rendersCounted } from './checks-model.ts';
import { plural } from './format.ts';

/** A marker's box in surface px: the smallest target that is comfortable to press. */
export const MARKER_SIZE = 24;
/** Markers whose centres are closer than this become one with a count. */
export const MARKER_GAP = 24;
/** Room an edge pin keeps from the surface edge, for the arrow that points the way. */
const EDGE_INSET = 10;
const CLEAR = 4;
/** Px a marker's number adds on each side of its box: one that stands for several keeps that much more from the edge. */
const COUNT_ROOM = 8;

export type MarkerSeverity = 'error' | 'warning';
type Point = { x: number; y: number };

export type MarkerBoard = {
  id: string;
  /** The screen it was laid out for; null on a page. */
  screen: string | null;
  viewport: string;
  /** The frame in world px. */
  rect: Rect;
  /** The frame's own scroll, document px. */
  scroll: Point;
};

export type Marker = {
  key: string;
  board: string;
  /** The board's place on the wall, which is the Tab order. */
  order: number;
  selector: string | null;
  /** The board's frame, world px. */
  frame: Rect;
  /** The element, world px; null when the finding names none or it was not found (the board's corner then). */
  rect: Rect | null;
  severity: MarkerSeverity;
  /** Errors first. */
  findings: CheckFinding[];
};

export type Placed = {
  key: string;
  /** The marker's centre, surface px. */
  x: number;
  y: number;
  count: number;
  severity: MarkerSeverity;
  /** Pinned to the edge because what it marks is off screen. */
  edge: boolean;
  /** An edge pin's way to what it marks (unit vector). */
  direction: Point | null;
  /** Errors first. */
  findings: CheckFinding[];
  /** What was merged into it: the worst first, then (for an edge pin) the nearest. */
  targets: Marker[];
};

export const locatedKey = (board: string, selector: string): string => `${board}\n${selector}`;

const rank = (severity: CheckFinding['severity']): number => (severity === 'error' ? 0 : 1);

/** Errors and warnings, the ones the badge counts; the rendering's only while they are fresh. */
const counted = (response: ChecksResponse): CheckFinding[] =>
  [...response.static.findings, ...(rendersCounted(response) ? response.render.findings : [])].filter((finding) => finding.severity !== 'info');

/** The screen a finding is on, or null for one about the whole design (those stay in the badge). */
const screenOf = (finding: CheckFinding): string | null => finding.screen ?? /^screens\/([^/]+)\.html$/.exec(finding.file ?? '')?.[1] ?? null;

const boardFor = (finding: CheckFinding, boards: readonly MarkerBoard[], isPage: boolean): MarkerBoard | undefined => {
  if (isPage && finding.file !== ENTRY_FILE && finding.selector === undefined && finding.viewport === null) return undefined;
  const screen = isPage ? null : screenOf(finding);
  if (!isPage && screen === null) return undefined;
  const shown = boards.filter((board) => board.screen === screen);
  return shown.find((board) => board.viewport === finding.viewport) ?? shown[0];
};

export const markersOf = (response: ChecksResponse, boards: readonly MarkerBoard[], located: ReadonlyMap<string, Rect | null>, isPage: boolean): Marker[] => {
  const markers = new Map<string, Marker>();
  for (const finding of counted(response)) {
    const board = boardFor(finding, boards, isPage);
    if (board === undefined) continue;
    const selector = finding.selector ?? null;
    const key = locatedKey(board.id, selector ?? '');
    let marker = markers.get(key);
    if (marker === undefined) {
      const element = selector === null ? null : (located.get(key) ?? null);
      const rect = element === null ? null : { x: board.rect.x + element.x - board.scroll.x, y: board.rect.y + element.y - board.scroll.y, w: element.w, h: element.h };
      marker = { key, board: board.id, order: boards.indexOf(board), selector, frame: board.rect, rect, severity: 'warning', findings: [] };
      markers.set(key, marker);
    }
    marker.findings.push(finding);
    if (finding.severity === 'error') marker.severity = 'error';
  }
  for (const marker of markers.values()) marker.findings.sort((a, b) => rank(a.severity) - rank(b.severity));
  return [...markers.values()].sort((a, b) => a.order - b.order);
};

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high));

/** `centre` moved off every obstacle, to the nearest side of one that is still on the surface; between two of them, to the nearest spot clear of both (not `besideOnly`). */
const clearOf = (centre: Point, area: { w: number; h: number }, obstacles: readonly Rect[], besideOnly = false): Point => {
  const half = MARKER_SIZE / 2;
  const covered = (p: Point): Rect | undefined => obstacles.find((o) => p.x + half + CLEAR > o.x && p.x - half - CLEAR < o.x + o.w && p.y + half + CLEAR > o.y && p.y - half - CLEAR < o.y + o.h);
  const hit = covered(centre);
  if (hit === undefined) return centre;
  const sides: Point[] = [
    { x: hit.x - half - CLEAR, y: centre.y },
    { x: hit.x + hit.w + half + CLEAR, y: centre.y },
    { x: centre.x, y: hit.y - half - CLEAR },
    { x: centre.x, y: hit.y + hit.h + half + CLEAR },
  ];
  const distance = (p: Point): number => Math.hypot(p.x - centre.x, p.y - centre.y);
  const nearest = (spots: Point[]): Point | undefined =>
    spots.filter((p) => p.x >= half && p.y >= half && p.x <= area.w - half && p.y <= area.h - half && covered(p) === undefined).sort((a, b) => distance(a) - distance(b))[0];
  const beside = nearest(sides);
  if (beside !== undefined || besideOnly) return beside ?? centre;
  const xs = [centre.x, ...obstacles.flatMap((o) => [o.x - half - CLEAR, o.x + o.w + half + CLEAR])];
  const ys = [centre.y, ...obstacles.flatMap((o) => [o.y - half - CLEAR, o.y + o.h + half + CLEAR])];
  return nearest(xs.flatMap((x) => ys.map((y) => ({ x, y })))) ?? centre;
};

type Candidate = { marker: Marker; at: Point; direction: Point | null; distance: number };

/** Close enough to be in each other's way. */
const near = (a: Point, b: Point): boolean => Math.hypot(a.x - b.x, a.y - b.y) < MARKER_GAP;

/** Worst first, then nearest: each joins the first group within reach, which stays where its first one is. */
const merge = (candidates: Candidate[]): Candidate[][] => {
  candidates.sort((a, b) => rank(a.marker.severity) - rank(b.marker.severity) || a.distance - b.distance || a.at.y - b.at.y || a.at.x - b.at.x);
  const groups: Candidate[][] = [];
  for (const candidate of candidates) {
    const group = groups.find(([lead]) => lead !== undefined && near(lead.at, candidate.at));
    if (group === undefined) groups.push([candidate]);
    else group.push(candidate);
  }
  return groups;
};

export const placeMarkers = (markers: readonly Marker[], camera: { x: number; y: number; scale: number }, area: { w: number; h: number }, obstacles: readonly Rect[]): Placed[] => {
  const half = MARKER_SIZE / 2;
  const onSurface = (box: Rect): Rect => ({ x: camera.x + box.x * camera.scale, y: camera.y + box.y * camera.scale, w: box.w * camera.scale, h: box.h * camera.scale });
  const shown: Candidate[] = [];
  const pinned: Candidate[] = [];
  for (const marker of markers) {
    const frame = onSurface(marker.frame);
    const box = marker.rect === null ? frame : onSurface(marker.rect);
    if (box.x <= area.w && box.y <= area.h && box.x + box.w >= 0 && box.y + box.h >= 0) {
      // The top right corner, kept on its own board (an element scrolled away) and on the surface.
      const at = {
        x: clamp(clamp(box.x + box.w, frame.x, frame.x + frame.w), half, area.w - half),
        y: clamp(clamp(box.y, frame.y, frame.y + frame.h), half, area.h - half),
      };
      shown.push({ marker, at: clearOf(at, area, obstacles), direction: null, distance: 0 });
      continue;
    }
    // Where the line from the middle of the surface to the thing leaves it.
    const centre = { x: area.w / 2, y: area.h / 2 };
    const dx = box.x + box.w / 2 - centre.x;
    const dy = box.y + box.h / 2 - centre.y;
    const distance = Math.hypot(dx, dy) || 1;
    const direction = { x: dx / distance, y: dy / distance };
    const reach = Math.min(direction.x === 0 ? Infinity : (centre.x - half - EDGE_INSET) / Math.abs(direction.x), direction.y === 0 ? Infinity : (centre.y - half - EDGE_INSET) / Math.abs(direction.y));
    const at = { x: centre.x + direction.x * reach, y: centre.y + direction.y * reach };
    pinned.push({ marker, at: clearOf(at, area, obstacles), direction, distance });
  }
  // An edge pin moves clear of the markers on screen; with no room to, it joins the one it would have covered.
  const onScreen = merge(shown);
  const taken = onScreen.map((group) => {
    const { at } = group[0] as Candidate; // a group is made with its first member
    return { x: at.x - half, y: at.y - half, w: MARKER_SIZE, h: MARKER_SIZE };
  });
  const under = (at: Point): Candidate[] | undefined => onScreen.find(([lead]) => lead !== undefined && near(lead.at, at));
  const loose: Candidate[] = [];
  for (const pin of pinned) {
    const at = under(pin.at) === undefined ? pin.at : clearOf(pin.at, area, [...obstacles, ...taken], true);
    const host = under(at);
    if (host === undefined) loose.push({ ...pin, at });
    else host.push(pin);
  }
  const placedOf = (group: Candidate[], edge: boolean): Placed => {
    const lead = group[0] as Candidate; // a group is made with its first member
    const findings = group.flatMap((one) => one.marker.findings).sort((a, b) => rank(a.severity) - rank(b.severity));
    return {
      key: `${edge ? 'edge ' : ''}${lead.marker.key}`,
      x: Math.round(findings.length > 1 ? clamp(lead.at.x, half + COUNT_ROOM, area.w - half - COUNT_ROOM) : lead.at.x),
      y: Math.round(lead.at.y),
      count: findings.length,
      severity: group.some((one) => one.marker.severity === 'error') ? 'error' : 'warning',
      edge,
      direction: lead.direction,
      findings,
      targets: group.map((one) => one.marker),
    };
  };
  const first = (placed: Placed): number => Math.min(...placed.targets.map((one) => one.order));
  return [...onScreen.map((group) => placedOf(group, false)), ...merge(loose).map((group) => placedOf(group, true))].sort((a, b) => first(a) - first(b) || a.y - b.y || a.x - b.x);
};

export const severityWords = (findings: readonly CheckFinding[]): string => {
  const errors = findings.filter((finding) => finding.severity === 'error').length;
  const warnings = findings.length - errors;
  return [errors > 0 ? plural(errors, 'error') : '', warnings > 0 ? plural(warnings, 'warning') : ''].filter(Boolean).join(', ');
};

/** What a screen reader and the tooltip say: severity, count and the first sentence. */
export const placedName = (placed: Placed): string => `${placed.edge ? 'Off screen, ' : ''}${severityWords(placed.findings)}: ${placed.findings[0]?.message ?? ''}`;
