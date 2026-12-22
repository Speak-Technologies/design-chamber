// Building a chart from the keyboard (borrowed features, 3): Ctrl/Cmd+arrow adds a connected shape on that side, and
// Alt+arrow moves to the next shape that way. Where the new one lands and which one is next follow Excalidraw's
// flowchart rules (`placeCluster`, `findNearestFreeSlot` and its navigator score, packages/element/src/flowchart.ts,
// MIT, see THIRD-PARTY.md). Pure.

import { BOARD_COORD_MAX } from '../../../shared/limits.ts';
import type { BoardItem, BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import type { JsonObject, JsonValue } from '../../../shared/types.ts';
import { boxContains, centerOf, frameAabb, roundUnit, type Box, type Frame } from './geometry.ts';
import { connectorOps, sideAnchors, type ConnectTarget, type Side } from './tools/connect.ts';
import { clickSize, containerFor, newId, toolTable, type ToolItem } from './tools/create.ts';
import type { ConnectorStyle } from './tools/style.ts';

export type Direction = 'up' | 'right' | 'down' | 'left';

export type FlowKeyInput = { key: string; shift: boolean; ctrl: boolean; meta: boolean; alt: boolean; mac: boolean; repeat: boolean };
export type FlowAction = { kind: 'add' | 'go'; direction: Direction };

const ARROWS: Readonly<Record<string, Direction>> = Object.freeze({ ArrowUp: 'up', ArrowRight: 'right', ArrowDown: 'down', ArrowLeft: 'left' });

/** Ctrl (Cmd on a Mac)+arrow adds, once however long it is held; Alt+arrow goes. Any other chord is left alone. */
export const flowKey = (input: FlowKeyInput): FlowAction | null => {
  const direction = ARROWS[input.key];
  const command = input.mac ? input.meta : input.ctrl;
  const other = input.mac ? input.ctrl : input.meta;
  if (direction === undefined || input.shift || other || command === input.alt) return null;
  if (command) return input.repeat ? null : { kind: 'add', direction };
  return { kind: 'go', direction };
};

/** Types that offer no connect dots, so neither key starts or lands on one (`NO_DOTS` in connect-handles.ts). */
export const NO_FLOW: ReadonlySet<string> = new Set(['connector', 'group', 'mindmap', 'stroke']);

/** Board units between a shape and the one added beside it, and round anything in the way. */
const GAP = 100;
/** Rounding noise: a neighbour exactly a gap away is not in the way. */
const EPSILON = 0.01;

/** The start nearest `ideal` for a length of `size` clear of every taken stretch; a tie goes the positive way. */
const nearestFree = (ideal: number, size: number, taken: [number, number][]): number => {
  const merged: [number, number][] = [];
  for (const [start, end] of [...taken].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  if (merged.every(([start, end]) => ideal + size <= start || ideal >= end)) return ideal;
  let best = ideal;
  let distance = Infinity;
  for (let i = 0; i <= merged.length; i += 1) {
    const low = merged[i - 1]?.[1] ?? -Infinity;
    const high = merged[i]?.[0] ?? Infinity;
    if (high - low < size) continue;
    const start = Math.min(high - size, Math.max(low, ideal));
    if (Math.abs(start - ideal) <= distance) {
      best = start;
      distance = Math.abs(start - ideal);
    }
  }
  return best;
};

/** Where a new box of `size` goes: one gap away on that side of `from`, at the free place nearest its centre line. */
export const freeSpot = (from: Box, size: { w: number; h: number }, direction: Direction, others: readonly Box[]): Box => {
  const across = direction === 'left' || direction === 'right';
  const ahead = direction === 'right' || direction === 'down';
  const fromStart = across ? from.x : from.y;
  const fromEnd = fromStart + (across ? from.w : from.h);
  const length = across ? size.w : size.h;
  const width = across ? size.h : size.w;
  const main = ahead ? fromEnd + GAP : fromStart - GAP - length;
  const zone: [number, number] = ahead ? [fromEnd, main + length + GAP] : [main - GAP, fromStart];
  const taken = others
    .filter((box) => (across ? box.x : box.y) < zone[1] - EPSILON && (across ? box.x + box.w : box.y + box.h) > zone[0] + EPSILON)
    .map((box): [number, number] => [(across ? box.y : box.x) - GAP, (across ? box.y + box.h : box.x + box.w) + GAP]);
  const cross = nearestFree((across ? from.y + from.h / 2 : from.x + from.w / 2) - width / 2, width, taken);
  return across ? { x: main, y: cross, w: size.w, h: size.h } : { x: cross, y: main, w: size.w, h: size.h };
};

export type FlowItem = { id: string; type: string; box: Box };
/** The items a connector's two ends sit on; null for a free end. */
export type FlowLink = { from: string | null; to: string | null };

/** How much farther something off to the side counts (Excalidraw's `NAVIGATION_SIDEWAYS_WEIGHT`). */
const SIDEWAYS = 1.5;

/** Everything joined to `start` by connectors, however many steps away. */
const chartOf = (start: string, links: readonly FlowLink[]): ReadonlySet<string> => {
  const next = new Map<string, string[]>();
  for (const { from, to } of links) {
    if (from === null || to === null) continue;
    for (const [a, b] of [[from, to], [to, from]] as const) {
      const list = next.get(a);
      if (list === undefined) next.set(a, [b]);
      else list.push(b);
    }
  }
  const seen = new Set([start]);
  // A set's walk takes in what is added while it runs.
  for (const id of seen) for (const other of next.get(id) ?? []) seen.add(other);
  return seen;
};

const scoreToward = (from: Box, to: Box, direction: Direction): { score: number; off: number } | null => {
  const across = direction === 'left' || direction === 'right';
  const sign = direction === 'right' || direction === 'down' ? 1 : -1;
  const main = (b: Box): [number, number] => (across ? [b.x + b.w / 2, b.w] : [b.y + b.h / 2, b.h]);
  const cross = (b: Box): [number, number] => (across ? [b.y + b.h / 2, b.h] : [b.x + b.w / 2, b.w]);
  const [a, aLength] = main(from);
  const [b, bLength] = main(to);
  const forward = (b - a) * sign - Math.abs(bLength - aLength) / 2;
  // Its centre has to lie past this one's edge.
  if (forward <= Math.min(aLength, bLength) / 2) return null;
  const [c, cWidth] = cross(from);
  const [d, dWidth] = cross(to);
  const off = Math.abs(d - c);
  const sideways = Math.max(off - Math.abs(dWidth - cWidth) / 2, 0);
  return { score: forward + (SIDEWAYS * sideways) ** 2 / forward, off };
};

/** The shape Alt+arrow goes to: the best one of the same chart, else any other shape or sticky that way. */
export const nextInDirection = (from: string, items: readonly FlowItem[], connectors: readonly FlowLink[], direction: Direction): string | null => {
  const source = items.find((item) => item.id === from);
  if (source === undefined) return null;
  const chart = chartOf(from, connectors);
  const best = (pool: readonly FlowItem[]): string | null =>
    pool
      .flatMap((item) => {
        const scored = item.id === from || NO_FLOW.has(item.type) ? null : scoreToward(source.box, item.box, direction);
        return scored === null ? [] : [{ ...scored, item }];
      })
      .sort((a, b) => a.score - b.score || a.off - b.off || a.item.box.y - b.item.box.y || a.item.box.x - b.item.box.x)[0]?.item.id ?? null;
  return best(items.filter((item) => chart.has(item.id))) ?? best(items.filter((item) => item.type === 'shape' || item.type === 'sticky'));
};

/** What a new shape or sticky takes from the old one: its look, never its words, link, lock or name. */
const LOOK: Readonly<Record<string, readonly string[]>> = Object.freeze({
  sticky: ['color', 'size', 'fit'],
  shape: ['shape', 'color', 'fill', 'line', 'align', 'valign', 'textSize'],
});

export const FLOW_OFF_BOARD = 'There’s no room for a shape on that side. The board ends there.';

export type FlowAddInput = {
  page: BoardPage;
  source: string;
  /** The source as drawn now. */
  frame: Frame;
  items: readonly ToolItem[];
  direction: Direction;
  style: ConnectorStyle;
  taken: (id: string) => boolean;
};

export type FlowAdd = { ok: true; id: string; kind: 'sticky' | 'shape'; box: Box; ops: BoardOp[] } | { ok: false; message: string };

const OPPOSITE: Readonly<Record<Direction, Direction>> = Object.freeze({ up: 'down', down: 'up', left: 'right', right: 'left' });

/** The end on the side that faces `direction` as the item is drawn (a turned item's sides turn with it). */
const endOn = (id: string, frame: Frame, direction: Direction): ConnectTarget => {
  const reach = (p: { x: number; y: number }): number => (direction === 'right' ? p.x : direction === 'left' ? -p.x : direction === 'down' ? p.y : -p.y);
  const anchors = sideAnchors(frame);
  const side: Side = [...anchors].sort((a, b) => reach(b.point) - reach(a.point))[0]?.side ?? 'right';
  return { id, side, at: 0.5, point: centerOf(frame), anchors, frame };
};

/** One new shape on that side of the source and the connector to it: one transaction. */
export const planFlowAdd = (input: FlowAddInput): FlowAdd => {
  const source = input.page.items.find((item) => item.id === input.source) as (BoardItem & Record<string, unknown>) | undefined;
  if (source === undefined) return { ok: false, message: 'That item isn’t on this page.' };
  const look = LOOK[source.type];
  const kind = source.type === 'sticky' ? 'sticky' : 'shape';
  const size = look === undefined ? clickSize('shape', 'rounded') : { w: input.frame.w, h: input.frame.h };
  const outer = frameAabb(input.frame);
  // Connectors and group boxes are not in the way, and nor is what the source sits on (its section, a backdrop).
  const others = input.items
    .filter((item) => item.id !== input.source && item.type !== 'connector' && item.type !== 'group')
    .map((item) => frameAabb(item.frame))
    .filter((box) => !boxContains(box, outer));
  const spot = freeSpot(outer, size, input.direction, others);
  const box: Box = { x: roundUnit(spot.x), y: roundUnit(spot.y), w: roundUnit(spot.w), h: roundUnit(spot.h) };
  if (box.x < -BOARD_COORD_MAX || box.y < -BOARD_COORD_MAX || box.x + box.w > BOARD_COORD_MAX || box.y + box.h > BOARD_COORD_MAX) return { ok: false, message: FLOW_OFF_BOARD };

  const id = newId(kind, input.taken);
  const item: JsonObject = { id, type: kind, x: box.x, y: box.y, w: box.w, h: box.h };
  if (look === undefined) item.shape = 'rounded';
  else for (const key of look) if (source[key] !== undefined) item[key] = source[key] as JsonValue;
  // It joins a section only when the whole of it fits inside.
  const container = containerFor(toolTable(input.items.filter((one) => one.type !== 'section' || boxContains(frameAabb(one.frame), box))), 'shape', box);
  if (container !== null) item.in = container;

  const line = connectorOps(input.page, { target: endOn(input.source, input.frame, input.direction) }, { target: endOn(id, { ...box, rotation: 0 }, OPPOSITE[input.direction]) }, input.style, input.taken);
  return { ok: true, id, kind, box, ops: [{ op: 'add', page: input.page.id, item }, ...line.ops] };
};
