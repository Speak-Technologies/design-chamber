// The options of the Draw, Connector and Shapes tools, as buttons of the formatting row (W3): the brush, the width
// (three steps) and the colour of the next stroke; how a connector runs (straight, right angles, curved); and the
// shape of a selected shape. They sit in the same row as the other formatting, drawn the same way, so the row stays the one
// place to change how a thing looks. Which buttons show, and what they say, come from `toolOptionSpec`; this file only
// draws them. Pure data first (the spec), then the buttons.

import { BRUSH_IDS, BRUSHES } from '../../../shared/board/ink/brushes.ts';
import { BOARD_CONNECTOR_ROUTES, type BoardConnectorRoute, type BoardItem } from '../../../shared/board/schema.ts';
import { h } from '../../components/dom.ts';
import { icon, type IconName } from '../../components/icons.ts';
import type { MenuEntry } from '../../components/kit.ts';
import { colourChoices, DEFAULT_DRAW, DRAW_WIDTHS, WIDTH_LABELS } from '../../model/board/draw-model.ts';
import { isMenuShape, labelOf, type MenuShape } from '../../model/board/shapes-menu-model.ts';
import { mountSwatchGrid } from './swatch-grid.ts';
import type { ChromeActions, ChromeState, Swatch } from './port.ts';
import { toolDef, type ToolSet } from './toolbar-model.ts';

// ---- what to show ----

export type OptionKind = 'draw' | 'route' | 'shape';

/** The tool whose options the row shows: Select stands for one the list gives no options (`ToolDef.options`). */
export const optionTool = (tool: ChromeState['tool'], set: ToolSet): ChromeState['tool'] => (toolDef(tool, set).options === false ? 'select' : tool);

/** The sets of buttons the row shows for this state, in order: the tool's own first, then the selection's. */
export const optionKinds = (tool: ChromeState['tool'], selected: readonly BoardItem[], connector: ChromeState['connector']): OptionKind[] => {
  const out: OptionKind[] = [];
  if (tool === 'draw') out.push('draw');
  // The Line tool is always straight; only the Connector tool takes a route.
  if (tool === 'connector' && connector === 'connector') out.push('route');
  const items = selected.filter((item) => item.lock !== true);
  if (items.length > 0 && items.every((item) => item.type === 'connector') && !out.includes('route')) out.push('route');
  if (items.length > 0 && items.every((item) => item.type === 'shape')) out.push('shape');
  return out;
};

export const ROUTE_LABELS: Readonly<Record<BoardConnectorRoute, string>> = Object.freeze({ straight: 'Straight', elbow: 'Right angles', curved: 'Curved' });
const ROUTE_ICONS: Readonly<Record<BoardConnectorRoute, IconName>> = Object.freeze({ straight: 'route-straight', elbow: 'connector', curved: 'route-curved' });

/** The routes offered, in the order shown. */
export const ROUTES: readonly BoardConnectorRoute[] = BOARD_CONNECTOR_ROUTES;

/** The route every selected connector shares, else null (mixed). The Connector tool with nothing selected shows the tool's own. */
export const shownRoute = (selected: readonly BoardItem[], tool: BoardConnectorRoute | undefined): BoardConnectorRoute | null => {
  const items = selected.filter((item) => item.type === 'connector' && item.lock !== true);
  if (items.length === 0) return tool ?? 'elbow';
  let found: BoardConnectorRoute | null = null;
  for (const item of items) {
    const value: BoardConnectorRoute = ROUTES.includes(item.route as BoardConnectorRoute) ? (item.route as BoardConnectorRoute) : 'elbow';
    if (found !== null && found !== value) return null;
    found = value;
  }
  return found;
};

/** The shape the selected shapes share (a menu choice), else null. A square ellipse is a circle only in the tool, not in a file. */
export const sharedShape = (selected: readonly BoardItem[]): MenuShape | null => {
  const items = selected.filter((item) => item.type === 'shape' && item.lock !== true);
  let found: MenuShape | null = null;
  for (const item of items) {
    const kind = typeof item.shape === 'string' && isMenuShape(item.shape) ? item.shape : 'rect';
    if (found !== null && found !== kind) return null;
    found = kind;
  }
  return found;
};

/** What the options row's signature must include so it draws again when a tool option changes. */
export const optionsSignature = (state: ChromeState): string => JSON.stringify([state.tool, state.connector, state.draw ?? null, state.route ?? null, state.shape]);

// ---- the buttons ----

export type OptionHooks = {
  state: ChromeState;
  actions: ChromeActions;
  /** A small box under `anchor` with `title`; `build` fills it and gets a way to close it, and returns what takes focus. */
  popup: (anchor: HTMLElement, title: string, build: (body: HTMLElement, close: () => void) => HTMLElement | null) => void;
  /** The small menu behind a button. */
  menu: (anchor: HTMLElement, entries: MenuEntry[], onSelect: (id: string) => void) => void;
  /** The shape menu hung from `anchor`. */
  shapes: (anchor: HTMLElement, current: MenuShape | null, onPick: (choice: MenuShape) => void) => void;
};

const swatchesFor = (hooks: OptionHooks, brush: keyof typeof BRUSHES): Swatch[] => {
  const { block, ink } = hooks.state.palettes;
  return colourChoices(brush)
    .map((name) => (brush === 'highlighter' ? (block.find((s) => s.name === name) ?? ink.find((s) => s.name === name)) : ink.find((s) => s.name === name)))
    .filter((swatch): swatch is Swatch => swatch !== undefined);
};

const drawButtons = (hooks: OptionHooks): HTMLElement[] => {
  const draw = hooks.state.draw ?? DEFAULT_DRAW;
  const spec = BRUSHES[draw.brush];
  const nodes: HTMLElement[] = [];

  const brush = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt dc-wb-fmt-font', 'data-key': 'brush', 'aria-label': `Brush: ${spec.label}`, title: 'Brush', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, h('span', { class: 'dc-wb-fmt-text' }, spec.label), icon('chevron', 10));
  brush.addEventListener('click', () => hooks.menu(brush, BRUSH_IDS.map((id) => ({ id, label: BRUSHES[id].label })), (id) => hooks.actions.setDraw?.({ brush: id })));
  nodes.push(brush);

  const widths = h('span', { class: 'dc-wb-fmt-group', role: 'group', 'aria-label': 'Line width' });
  for (const name of DRAW_WIDTHS) {
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt dc-wb-fmt-icon', 'data-key': `width-${name}`, 'aria-label': `${WIDTH_LABELS[name]} line`, title: `${WIDTH_LABELS[name]} line`, 'aria-pressed': String(draw.width === name) }, h('span', { class: 'dc-wb-width-dot', 'data-width': name, 'aria-hidden': 'true' }));
    button.addEventListener('click', () => hooks.actions.setDraw?.({ width: name }));
    widths.append(button);
  }
  nodes.push(widths);

  const swatches = swatchesFor(hooks, draw.brush);
  const name = draw.brush === 'highlighter' ? draw.highlight : draw.ink;
  const now = swatches.find((swatch) => swatch.name === name);
  const dot = h('span', { class: 'dc-wb-swatch', 'data-empty': now ? 'false' : 'true', 'aria-hidden': 'true' });
  if (now) dot.style.setProperty('--dc-swatch', now.css);
  const colour = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-key': 'color', 'aria-label': `Colour: ${now ? now.label : 'custom'}`, title: 'Colour', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, dot, icon('chevron', 10));
  colour.addEventListener('click', () =>
    hooks.popup(colour, 'Colour', (body, close) => {
      const grid = mountSwatchGrid({
        swatches,
        current: name,
        label: 'Colours',
        onPick: (picked) => {
          if (picked !== null) hooks.actions.setDraw?.({ color: picked });
          close();
        },
      });
      body.append(grid);
      return grid;
    }),
  );
  nodes.push(colour);
  return nodes;
};

const routeButtons = (hooks: OptionHooks): HTMLElement[] => {
  const now = shownRoute(hooks.state.selection.items, hooks.state.route);
  const group = h('span', { class: 'dc-wb-fmt-group', role: 'group', 'aria-label': 'Connector style' });
  for (const route of ROUTES) {
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt dc-wb-fmt-icon', 'data-key': `route-${route}`, 'aria-label': ROUTE_LABELS[route], title: ROUTE_LABELS[route], 'aria-pressed': String(now === route) }, icon(ROUTE_ICONS[route], 16));
    button.addEventListener('click', () => hooks.actions.setRoute?.(route));
    group.append(button);
  }
  return [group];
};

const shapeButtons = (hooks: OptionHooks): HTMLElement[] => {
  const now = sharedShape(hooks.state.selection.items);
  const words = now === null ? 'mixed' : labelOf(now);
  const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-key': 'shape', 'aria-label': `Shape: ${words}`, title: 'Change shape', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, h('span', { class: 'dc-wb-fmt-text' }, now === null ? 'Shape' : words), icon('chevron', 10));
  button.addEventListener('click', () => hooks.shapes(button, now, (choice) => hooks.actions.swapShape?.(choice)));
  return [button];
};

/** The buttons for the sets `optionKinds` names. */
export const optionButtons = (kinds: readonly OptionKind[], hooks: OptionHooks): HTMLElement[] =>
  kinds.flatMap((kind) => (kind === 'draw' ? drawButtons(hooks) : kind === 'route' ? routeButtons(hooks) : shapeButtons(hooks)));
