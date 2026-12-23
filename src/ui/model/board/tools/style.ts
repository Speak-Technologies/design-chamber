// The style a tool gives new items, and style changes on a selection (requirement spec "Sticky notes", "Shape menu",
// "Connectors": the new connector uses the last connector style). `applyStyleOps` is what the formatting row calls for
// any style it offers: colour, size, font and alignment go through the row's own `formatOps` (one rule for both), and
// the rest (fill, shape, line weight and style, heads, route, vertical alignment) is here. A locked item is never
// changed; an item that already has the value gets no operation. Pure.

import type { BoardConnectorHead, BoardConnectorRoute, BoardFont, BoardItem, BoardOp, BoardProps, BoardTextSize } from '../../../../shared/board/schema.ts';
import { BOARD_CONNECTOR_HEADS, BOARD_CONNECTOR_ROUTES, BOARD_FONTS, BOARD_SHAPES_W1, BOARD_TEXT_SIZES } from '../../../../shared/board/schema.ts';
import type { JsonValue } from '../../../../shared/types.ts';
import { formatOps } from '../../../whiteboard/chrome/format-model.ts';
import type { ShapeChoice } from '../../../whiteboard/chrome/port.ts';

export type ShapeFill = 'fill' | 'outline' | 'hollow';
export type LineWeight = 1 | 2 | 4;
export type LineStyle = 'solid' | 'dashed' | 'dotted';

export type ConnectorStyle = {
  route: BoardConnectorRoute;
  start: BoardConnectorHead;
  end: BoardConnectorHead;
  color: string | null;
  weight: LineWeight | null;
  style: LineStyle | null;
};

/** What each tool gives the next item it makes; null leaves the key out (the scene's default). */
export type ToolStyle = {
  sticky: { color: string | null };
  text: { color: string | null; size: BoardTextSize | null; font: BoardFont | null };
  shape: { kind: ShapeChoice; color: string | null; fill: ShapeFill | null };
  section: { color: string | null };
  connector: ConnectorStyle;
  line: ConnectorStyle;
};

export const DEFAULT_TOOL_STYLE: ToolStyle = Object.freeze({
  sticky: { color: null },
  text: { color: null, size: null, font: null },
  shape: { kind: 'rect', color: null, fill: null },
  section: { color: null },
  // Connectors bend at right angles and end in an arrow; a line is straight with no heads (Claude Slides, FigJam).
  connector: { route: 'elbow', start: 'none', end: 'arrow', color: null, weight: null, style: null },
  line: { route: 'straight', start: 'none', end: 'none', color: null, weight: null, style: null },
}) as ToolStyle;

/** A style change; only the keys given change. */
export type StylePatch = {
  color?: string;
  size?: string;
  font?: BoardFont;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  fill?: ShapeFill;
  shape?: ShapeChoice;
  weight?: LineWeight;
  lineStyle?: LineStyle;
  headStart?: BoardConnectorHead;
  headEnd?: BoardConnectorHead;
  route?: BoardConnectorRoute;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The object at `key` with `changes` set, keeping its other keys (unknown ones included) in their order. */
const merged = (value: unknown, changes: Readonly<Record<string, JsonValue>>): Record<string, JsonValue> => {
  const out: Record<string, JsonValue> = {};
  if (isRecord(value)) for (const [key, v] of Object.entries(value)) out[key] = v as JsonValue;
  for (const [key, v] of Object.entries(changes)) out[key] = v;
  return out;
};

const sameKeys = (value: unknown, changes: Readonly<Record<string, JsonValue>>): boolean => isRecord(value) && Object.entries(changes).every(([key, v]) => value[key] === v);

const FILLS = new Set<string>(['fill', 'outline', 'hollow']);
const WEIGHTS = new Set<number>([1, 2, 4]);
const LINE_STYLES = new Set<string>(['solid', 'dashed', 'dotted']);
const VALIGNS = new Set<string>(['top', 'middle', 'bottom']);

/** The props the non-row part of a patch sets on one item (only what the item takes and does not already have). */
const extraProps = (item: BoardItem, patch: StylePatch): BoardProps => {
  const props: BoardProps = {};
  const line: Record<string, JsonValue> = {};
  if (patch.weight !== undefined && WEIGHTS.has(patch.weight)) line.weight = patch.weight;
  if (patch.lineStyle !== undefined && LINE_STYLES.has(patch.lineStyle)) line.style = patch.lineStyle;
  if (item.type === 'shape') {
    if (patch.fill !== undefined && FILLS.has(patch.fill) && item.fill !== patch.fill) props.fill = patch.fill;
    if (patch.shape !== undefined && (BOARD_SHAPES_W1 as readonly string[]).includes(patch.shape) && item.shape !== patch.shape) props.shape = patch.shape;
    if (patch.valign !== undefined && VALIGNS.has(patch.valign) && item.valign !== patch.valign) props.valign = patch.valign;
    if (Object.keys(line).length > 0 && !sameKeys(item.line, line)) props.line = merged(item.line, line);
  }
  if (item.type === 'connector') {
    if (Object.keys(line).length > 0 && !sameKeys(item.line, line)) props.line = merged(item.line, line);
    const heads: Record<string, JsonValue> = {};
    if (patch.headStart !== undefined && (BOARD_CONNECTOR_HEADS as readonly string[]).includes(patch.headStart)) heads.start = patch.headStart;
    if (patch.headEnd !== undefined && (BOARD_CONNECTOR_HEADS as readonly string[]).includes(patch.headEnd)) heads.end = patch.headEnd;
    if (Object.keys(heads).length > 0 && !sameKeys(item.heads, heads)) props.heads = merged(item.heads, heads);
    if (patch.route !== undefined && (BOARD_CONNECTOR_ROUTES as readonly string[]).includes(patch.route) && item.route !== patch.route) props.route = patch.route;
  }
  return props;
};

/**
 * The operations for a style change over the selection: at most one `set` per item, with every key the change
 * touches, so one change is one undo step. Locked items and items that take none of it are left out.
 */
export const applyStyleOps = (selection: readonly BoardItem[], patch: StylePatch): BoardOp[] => {
  const byId = new Map<string, BoardProps>();
  const order: string[] = [];
  const add = (ops: readonly BoardOp[]): void => {
    for (const op of ops) {
      if (op.op !== 'set') continue;
      if (!byId.has(op.id)) order.push(op.id);
      byId.set(op.id, { ...(byId.get(op.id) ?? {}), ...op.props });
    }
  };
  if (patch.color !== undefined) add(formatOps(selection, { control: 'color', value: patch.color }));
  if (patch.size !== undefined) add(formatOps(selection, { control: 'size', value: patch.size }));
  if (patch.font !== undefined && (BOARD_FONTS as readonly string[]).includes(patch.font)) add(formatOps(selection, { control: 'font', value: patch.font }));
  if (patch.align !== undefined) add(formatOps(selection, { control: 'align', value: patch.align }));
  for (const item of selection) {
    if (item.lock === true) continue;
    // A connector's colour lives in `line` too: the weight and style go on top of the row's new `line`, so both
    // changes are one `line` value.
    const fromRow = byId.get(item.id);
    const props = extraProps(fromRow?.line !== undefined ? { ...item, line: fromRow.line } : item, patch);
    if (Object.keys(props).length === 0) continue;
    if (!byId.has(item.id)) order.push(item.id);
    byId.set(item.id, { ...(fromRow ?? {}), ...props });
  }
  return order.map((id) => ({ op: 'set', id, props: byId.get(id) ?? {} }));
};

/** The style the tools remember after the user applied `patch` to items of `types` (so the next item matches). */
export const rememberStyle = (style: ToolStyle, types: ReadonlySet<string>, patch: StylePatch): ToolStyle => {
  const next: ToolStyle = { ...style, sticky: { ...style.sticky }, text: { ...style.text }, shape: { ...style.shape }, section: { ...style.section }, connector: { ...style.connector }, line: { ...style.line } };
  if (types.has('sticky') && patch.color !== undefined) next.sticky.color = patch.color;
  if (types.has('text')) {
    if (patch.color !== undefined) next.text.color = patch.color;
    // Only a size the board names is remembered for new text (the row offers no other).
    if (patch.size !== undefined && (BOARD_TEXT_SIZES as readonly string[]).includes(patch.size)) next.text.size = patch.size as BoardTextSize;
    if (patch.font !== undefined) next.text.font = patch.font;
  }
  if (types.has('shape')) {
    if (patch.color !== undefined) next.shape.color = patch.color;
    if (patch.fill !== undefined) next.shape.fill = patch.fill;
  }
  if (types.has('section') && patch.color !== undefined) next.section.color = patch.color;
  if (types.has('connector')) {
    for (const key of ['connector', 'line'] as const) {
      const c = next[key];
      if (patch.color !== undefined) c.color = patch.color;
      if (patch.weight !== undefined) c.weight = patch.weight;
      if (patch.lineStyle !== undefined) c.style = patch.lineStyle;
    }
    // Heads and route are what make a connector a connector or a line: only the connector remembers them.
    if (patch.headStart !== undefined) next.connector.start = patch.headStart;
    if (patch.headEnd !== undefined) next.connector.end = patch.headEnd;
    if (patch.route !== undefined) next.connector.route = patch.route;
  }
  return next;
};
