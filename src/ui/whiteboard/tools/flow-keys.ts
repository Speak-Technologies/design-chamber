// Ctrl/Cmd+arrow adds a connected shape and Alt+arrow moves between shapes, with one item selected that offers connect
// dots. The rules (where the new one lands, which one is next) are `model/board/flow.ts`; this file is the keys, the
// selection, bringing the item into view and what a screen reader hears. A mind map keeps these keys for its topics.

import { orderedItems } from '../../../shared/board/find.ts';
import type { BoardConnectorEnd, BoardPage } from '../../../shared/board/schema.ts';
import { flowKey, nextInDirection, NO_FLOW, planFlowAdd, type Direction, type FlowItem, type FlowLink } from '../../model/board/flow.ts';
import { frameAabb, type Box } from '../../model/board/geometry.ts';
import { isMacPlatform } from '../../model/board/keys.ts';
import type { ConnectorStyle } from '../../model/board/tools/style.ts';
import { itemLabel, labelContext } from '../a11y-model.ts';
import type { TextEditorDeps } from '../text-editor/text-editor.ts';
import type { ToolHost } from './tool-host.ts';

export type FlowKeysDeps = {
  /** A new item was made from the keyboard. */
  onMade?: (id: string) => void;
  host: ToolHost;
  /** The connector style the next connector takes. */
  style: () => ConnectorStyle;
  /** The part of the board no bar floats over. */
  reveal?: TextEditorDeps['reveal'];
};

/** Screen px kept between a revealed item and the edge of the free area. */
const MARGIN = 24;

const WHERE: Readonly<Record<Direction, string>> = Object.freeze({ up: 'above', right: 'to the right', down: 'below', left: 'to the left' });

const endItem = (end: BoardConnectorEnd | undefined): string | null => (typeof end === 'object' && end !== null && 'item' in end && typeof end.item === 'string' ? end.item : null);

/** Pan just enough that the box shows whole, clear of the bars (the surface cuts the move under reduced motion). */
const bringIntoView = ({ host, reveal }: FlowKeysDeps, box: Box): void => {
  const view = host.view;
  const size = view.size?.();
  if (size === undefined) return;
  const bars = reveal?.()?.area;
  const a = view.toScreen({ x: box.x, y: box.y });
  const b = view.toScreen({ x: box.x + box.w, y: box.y + box.h });
  const shift = (from: number, to: number, low: number, high: number): number => (from < low ? low - from : to > high ? Math.max(high - to, low - from) : 0);
  const dx = shift(a.x, b.x, MARGIN, size.width - MARGIN);
  const dy = shift(a.y, b.y, (bars?.top ?? 0) + MARGIN, size.height - (bars?.bottom ?? 0) - MARGIN);
  if (dx === 0 && dy === 0) return;
  const camera = view.camera();
  view.setCamera({ ...camera, x: camera.x + dx, y: camera.y + dy }, { animate: true });
};

const add = (deps: FlowKeysDeps, page: BoardPage, source: string, direction: Direction): void => {
  const { host } = deps;
  const frame = host.view.itemFrame(source);
  if (frame === undefined || host.readOnly()) return;
  const plan = planFlowAdd({ page, source, frame, items: host.items(), direction, style: deps.style(), taken: host.taken });
  if (!plan.ok) {
    host.say?.(plan.message, 'warning');
    host.announce?.(plan.message);
    return;
  }
  const what = plan.kind === 'sticky' ? 'sticky note' : 'shape';
  // A full board is refused by the commit, which says the limit.
  if (!host.commit(plan.ops, `Add connected ${what}`)) return;
  host.made(plan.id, 'select');
  deps.onMade?.(plan.id);
  bringIntoView(deps, plan.box);
  host.announce?.(`Added a connected ${what} ${WHERE[direction]}. Press Enter to type.`);
};

const go = (deps: FlowKeysDeps, page: BoardPage, source: string, direction: Direction): void => {
  const { host } = deps;
  const view = host.view;
  // What a hidden section holds is not on the board.
  const shown = new Set(orderedItems(page).filter((entry) => entry.hidden === null).map((entry) => entry.item.id));
  const items: FlowItem[] = [];
  const links: FlowLink[] = [];
  for (const item of page.items) {
    if (item.type === 'connector') links.push({ from: endItem(item.from as BoardConnectorEnd), to: endItem(item.to as BoardConnectorEnd) });
    const frame = view.itemFrame(item.id);
    if (frame !== undefined && shown.has(item.id)) items.push({ id: item.id, type: item.type, box: frameAabb(frame) });
  }
  const next = nextInDirection(source, items, links, direction);
  const item = page.items.find((one) => one.id === next);
  const box = items.find((one) => one.id === next)?.box;
  if (next === null || item === undefined || box === undefined) {
    host.announce?.(`Nothing ${WHERE[direction]}.`);
    return;
  }
  view.setSelection([next]);
  bringIntoView(deps, box);
  host.announce?.(itemLabel(item, labelContext(page)));
};

/** True when the key was one of these and there was something to act from. */
export const flowKeys = (event: KeyboardEvent, deps: FlowKeysDeps): boolean => {
  const view = deps.host.view;
  const nav = view.element.ownerDocument.defaultView?.navigator;
  const mac = nav !== undefined && isMacPlatform(nav.platform, nav.userAgent);
  const input = { key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, mac, repeat: false };
  const action = flowKey(input);
  if (action === null) return false;
  const [source, ...more] = view.selection();
  const page = view.page();
  const item = source === undefined ? undefined : view.item(source);
  if (more.length > 0 || page === null || source === undefined || item === undefined || NO_FLOW.has(item.type)) return false;
  // Alt+Left and Alt+Right would otherwise leave the page.
  event.preventDefault();
  // A held key adds one shape, not a stream.
  if (flowKey({ ...input, repeat: event.repeat }) === null) return true;
  (action.kind === 'add' ? add : go)(deps, page, source, action.direction);
  return true;
};
