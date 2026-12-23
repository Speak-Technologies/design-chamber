// The bottom toolbar (requirement spec "Bottom toolbar" and "Rail"; WB §9): the tools of `toolbarPlan` for this width,
// More tools under a menu, and Ask the agent as the one filled button at the end. A tool switch is instant: the pressed
// mark moves on the click, before the editor answers. One tab stop for the whole bar, arrow keys move inside it (the
// toolbar pattern), every button has a name and a tooltip with its key.

import { h } from '../../components/dom.ts';
import { icon, type IconName } from '../../components/icons.ts';
import { openMenu, type MenuEntry, type PopoverHandle } from '../../components/kit.ts';
import { BOARD_WIDGETS } from '../../../shared/board/schema.ts';
import { WIDGET_WORDS } from '../../model/board/widget-model.ts';
import { stickerTiles } from '../../model/board/sticker-model.ts';
import { openShapesMenu } from '../tools/shapes-menu.ts';
import { openEmojiPicker } from '../tools/emoji-picker.ts';
import { openStickerPicker } from '../tools/stickers.ts';
import { selectionActions } from './format-model.ts';
import type { ChromeActions, ChromeState, ConnectorChoice, ShapeChoice, ToolId } from './port.ts';
import { BOARD_TOOL_SET, INSERT, connectorDef as connectorOf, hintOf, rowFolds, shapeDef as shapeOf, shapeTileKeys, toolDef as toolOf, toolbarPlan, type ConnectorDef, type ShapeDef, type ToolbarPlan, type ToolDef, type ToolSet } from './toolbar-model.ts';

export type ToolbarHandle = {
  el: HTMLElement;
  update: (state: ChromeState) => void;
  dispose: () => void;
};

type Buttons = Map<string, HTMLButtonElement>;

/** `coarse`: a touch screen, where More tools also lists Duplicate and Delete while something is selected. */
/** The tools that make an item where the board is clicked (or in its middle, with Enter). */
const PLACING: ReadonlySet<ToolId> = new Set<ToolId>(['note', 'sticky', 'text', 'shape', 'section', 'mindmap', 'table', 'stickers']);

/** The tools whose button opens a picture picker (the shape menu, the stickers) when it is pressed. */
const PICKERS: ReadonlySet<ToolId> = new Set<ToolId>(['shape', 'stickers']);

/** `set`: the tools the bar holds, their order, names and keys (default: the whiteboard's own). */
export const mountToolbar = (actions: ChromeActions, initial: ChromeState, coarse = false, popupHost?: () => HTMLElement, set: ToolSet = BOARD_TOOL_SET): ToolbarHandle => {
  const toolDef = (id: ToolId): ToolDef => toolOf(id, set);
  const shapeDef = (id: ShapeChoice): ShapeDef => shapeOf(id, set);
  const connectorDef = (id: ConnectorChoice): ConnectorDef => connectorOf(id, set);
  const ASK = set.ask;
  let state = initial;
  let picker: PopoverHandle | null = null;
  const host = (): HTMLElement => popupHost?.() ?? document.body;
  let plan: ToolbarPlan = toolbarPlan(initial.layout, initial.width, effectiveMode(initial), set, coarse);
  let planKey = '';
  let buttons: Buttons = new Map();
  let askButton: HTMLButtonElement | null = null;
  let closeMenu: (() => void) | null = null;

  const el = h('div', { class: 'dc-wb-toolbar', role: 'toolbar', 'aria-label': set.label, 'aria-orientation': 'horizontal' });

  const optionOf = (id: ToolId): ShapeChoice | ConnectorChoice | undefined => (id === 'shape' ? state.shape : id === 'connector' ? state.connector : undefined);

  /** Picked from a menu or with the keyboard, a tool that makes an item hands the keyboard to the board: Enter makes it. */
  const handOver = (id: ToolId): void => {
    if (PLACING.has(id)) actions.focusBoard();
  };

  const pick = (id: ToolId, option?: ShapeChoice | ConnectorChoice): void => {
    // Instant: the bar answers before the editor does.
    state = { ...state, tool: id, ...(id === 'shape' && option ? { shape: option as ShapeChoice } : {}), ...(id === 'connector' && option ? { connector: option as ConnectorChoice } : {}) };
    paintState();
    actions.setTool(id, option ?? optionOf(id));
  };

  const iconFor = (id: ToolId): IconName => (id === 'shape' ? shapeDef(state.shape).icon : id === 'connector' ? connectorDef(state.connector).icon : toolDef(id).icon);
  const labelFor = (id: ToolId): string => (id === 'shape' ? shapeDef(state.shape).label : id === 'connector' ? connectorDef(state.connector).label : toolDef(id).label);
  const keyFor = (id: ToolId): string => (id === 'shape' ? shapeDef(state.shape).key : id === 'connector' ? connectorDef(state.connector).key : toolDef(id).key);

  /** The shape menu or the sticker picker, hung from `anchor`. One at a time; the same call closes it again. */
  const openPicker = (anchor: HTMLElement, id: 'shape' | 'stickers'): void => {
    closeMenu?.();
    closeMenu = null;
    if (picker !== null) {
      picker.close(false);
      return;
    }
    const done = (): void => {
      picker = null;
    };
    picker =
      id === 'shape'
        ? openShapesMenu({
            host: host(),
            anchor,
            current: state.shape,
            coarse,
            keys: shapeTileKeys(set),
            onClose: done,
            onPick: (choice) => {
              pick('shape', choice);
              handOver('shape');
            },
          })
        : openStickerPicker({
            host: host(),
            anchor,
            current: state.sticker ?? null,
            coarse,
            onClose: done,
            onPick: (name) => {
              state = { ...state, sticker: name };
              actions.pickSticker?.(name);
              pick('stickers');
              handOver('stickers');
            },
          });
  };

  /** The emoji picker, hung from the Insert button. One at a time; a pick puts the emoji in the middle of the board and gives the board the keyboard. */
  const openEmoji = (anchor: HTMLElement): void => {
    closeMenu?.();
    closeMenu = null;
    picker?.close(false);
    picker = openEmojiPicker({
      host: host(),
      anchor,
      coarse: coarse || state.layout === 'phone',
      onClose: () => {
        picker = null;
      },
      onPick: (char) => {
        actions.placeEmoji?.(char);
        actions.focusBoard();
      },
    });
  };

  /** The small menu behind Connector (a connector with an arrow, or a plain line). */
  const openChoices = (anchor: HTMLElement, id: 'connector'): void => {
    closeMenu?.();
    const entries: MenuEntry[] = set.connectors.map((entry) => ({ id: entry.id, label: entry.label, hint: entry.key }));
    anchor.setAttribute('aria-label', `${toolDef(id).label} menu`);
    closeMenu = openMenu(anchor, entries, (choice) => {
      pick(id, choice as ShapeChoice | ConnectorChoice);
      handOver(id);
    });
  };

  const toolButton = (id: ToolId): HTMLButtonElement => {
    const def = toolDef(id);
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-tool', 'data-tool': id, ...(def.key === '' ? {} : { 'aria-keyshortcuts': def.key }) });
    const glyph = h('span', { class: 'dc-wb-tool-glyph' });
    button.append(glyph);
    const opensPicker = PICKERS.has(id);
    const hasMenu = (id === 'connector' && set.connectors.length > 0) || opensPicker;
    if (hasMenu) {
      button.setAttribute('aria-haspopup', opensPicker ? 'dialog' : 'menu');
      button.append(h('span', { class: 'dc-wb-tool-caret', 'aria-hidden': 'true' }, icon('chevron', 10)));
    }
    button.addEventListener('click', (event) => {
      if (opensPicker) {
        // The first press picks the tool and shows its pictures; a click on the board then places the last choice.
        if (state.tool !== id) pick(id, id === 'shape' ? state.shape : undefined);
        openPicker(button, id as 'shape' | 'stickers');
      } else if (hasMenu && state.tool === id) openChoices(button, id as 'connector');
      else {
        pick(id);
        // detail 0: Enter or Space on the button, not a click.
        if (event.detail === 0) handOver(id);
      }
    });
    if (hasMenu) {
      button.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (opensPicker) openPicker(button, id as 'shape' | 'stickers');
          else openChoices(button, id as 'connector');
        }
      });
      // A right click or a long press opens the choices without having to pick the tool first.
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        if (opensPicker) openPicker(button, id as 'shape' | 'stickers');
        else openChoices(button, id as 'connector');
      });
    }
    return button;
  };

  const moreButton = (more: readonly ToolId[]): HTMLButtonElement => {
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-tool', 'data-tool': 'more', 'aria-label': 'More tools', title: 'More tools', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, h('span', { class: 'dc-wb-tool-glyph' }, icon('more', 18)));
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-expanded') === 'true') {
        closeMenu?.();
        closeMenu = null;
        return;
      }
      closeMenu?.();
      const entries: MenuEntry[] = [];
      // The selection's own actions first, so a long tool list never pushes them past the screen's edge (a phone, the
      // rail on a touch screen), then a line and the tools.
      if (effectiveMode(state) === 'edit') for (const action of selectionActions(state.selection.items, coarse || state.layout === 'phone')) entries.push({ id: `selection:${action.id}`, label: action.aria, ...(action.id === 'delete' ? { destructive: true } : {}) });
      if (entries.length > 0) entries.push({ separator: true });
      for (const id of more) {
        if (id === 'shape') entries.push({ id: 'picker:shape', label: 'Shapes…', hint: toolDef('shape').key });
        else if (id === 'stickers') entries.push({ id: 'picker:stickers', label: 'Stickers…' });
        else if (id === 'connector' && set.connectors.length > 0) for (const entry of set.connectors) entries.push({ id: `connector:${entry.id}`, label: entry.label, hint: entry.key });
        else entries.push({ id, label: toolDef(id).label, ...(toolDef(id).key === '' ? {} : { hint: toolDef(id).key }) });
      }
      const own = rowFolds(state.layout, state.width, set).insert ? set.insert : undefined;
      if (own !== undefined) entries.push({ separator: true }, ...own.entries().map((entry) => ('id' in entry ? { ...entry, id: `insert:${entry.id}` } : entry)));
      closeMenu = openMenu(button, entries, (choice) => {
        if (own !== undefined && choice.startsWith('insert:')) return own.pick(choice.slice('insert:'.length));
        if (choice === 'selection:duplicate') return actions.duplicateSelection();
        if (choice === 'selection:delete') return actions.deleteSelection();
        if (choice === 'picker:shape' || choice === 'picker:stickers') {
          const id = choice === 'picker:shape' ? 'shape' : 'stickers';
          pick(id, id === 'shape' ? state.shape : undefined);
          // The menu gives the focus back to this button when it closes; the picker opens after that.
          picker?.close(false);
          picker = null;
          openPicker(button, id);
          return;
        }
        const [tool, option] = choice.split(':');
        if (tool === 'connector') pick(tool, option as ConnectorChoice);
        else pick(choice as ToolId);
        handOver((tool === 'connector' ? tool : choice) as ToolId);
      });
    });
    return button;
  };

  /** Insert: Picture or video (the file picker, opened inside the click), Table, Diagram or outline, Emoji (its picker), Template and the built-in widgets. Only where the board can change. */
  const insertButton = (): HTMLButtonElement => {
    const button = h(
      'button',
      { type: 'button', class: 'oc-sdk dc-wb-tool', 'data-tool': 'insert', 'aria-label': INSERT.label, title: INSERT.label, 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      h('span', { class: 'dc-wb-tool-glyph' }, icon(INSERT.icon, 18)),
    );
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-expanded') === 'true') {
        closeMenu?.();
        closeMenu = null;
        return;
      }
      closeMenu?.();
      const entries: MenuEntry[] = [{ id: 'picture', label: INSERT.picture }, { id: 'table', label: toolDef('table').label, hint: toolDef('table').key }];
      if (actions.insertDiagram !== undefined) entries.push({ id: 'diagram', label: INSERT.diagram });
      if (actions.placeEmoji !== undefined) entries.push({ id: 'emoji', label: INSERT.emoji });
      if (actions.insertTemplate !== undefined) entries.push({ id: 'template', label: INSERT.template });
      if (actions.insertWidget !== undefined) entries.push({ separator: true }, ...BOARD_WIDGETS.map((kind) => ({ id: kind, label: WIDGET_WORDS[kind] })));
      closeMenu = openMenu(button, entries, (choice) => {
        const widget = BOARD_WIDGETS.find((kind) => kind === choice);
        if (widget !== undefined) actions.insertWidget?.(widget);
        else if (choice === 'template') actions.insertTemplate?.();
        else if (choice === 'picture') actions.insertMedia?.();
        else if (choice === 'diagram') actions.insertDiagram?.();
        else if (choice === 'emoji') openEmoji(button);
        else {
          pick('table');
          handOver('table');
        }
      });
    });
    return button;
  };

  /** The list's own last button and its menu, where it has one (`ToolSet.insert`). */
  const ownInsertButton = (own: NonNullable<ToolSet['insert']>): HTMLButtonElement => {
    const button = h(
      'button',
      { type: 'button', class: 'oc-sdk dc-wb-tool', 'data-tool': 'insert', 'aria-label': own.label, title: own.label, 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      h('span', { class: 'dc-wb-tool-glyph' }, icon(own.icon, 18)),
    );
    button.addEventListener('click', () => {
      const open = button.getAttribute('aria-expanded') === 'true';
      closeMenu?.();
      closeMenu = open ? null : openMenu(button, own.entries(), own.pick);
    });
    return button;
  };

  const ask = (): HTMLButtonElement => {
    const button = h(
      'button',
      { type: 'button', class: 'oc-sdk oc-sdk-btn dc-wb-ask', 'data-emphasis': 'primary', 'data-variant': 'default', 'data-size': 'default', 'aria-label': ASK.label, title: hintOf(ASK.label, ASK.key), 'aria-keyshortcuts': ASK.key },
      icon(ASK.icon, 16),
      h('span', { class: 'dc-wb-ask-label dc-wb-ask-full' }, ASK.label),
      h('span', { class: 'dc-wb-ask-label dc-wb-ask-short', 'aria-hidden': 'true' }, 'Ask'),
    );
    button.addEventListener('click', () => actions.toggleAsk());
    return button;
  };

  const build = (): void => {
    closeMenu?.();
    closeMenu = null;
    buttons = new Map();
    const nodes: HTMLElement[] = [];
    for (const id of plan.row) {
      const button = toolButton(id);
      buttons.set(id, button);
      nodes.push(button);
    }
    const folds = rowFolds(state.layout, state.width, set);
    el.toggleAttribute('data-ask-icon', folds.ask);
    if (effectiveMode(state) === 'edit' && !folds.insert && (set.insert !== undefined || actions.insertMedia !== undefined)) {
      const insert = set.insert !== undefined ? ownInsertButton(set.insert) : insertButton();
      buttons.set('insert', insert);
      nodes.push(insert);
    }
    if (plan.more.length > 0) {
      const more = moreButton(plan.more);
      buttons.set('more', more);
      nodes.push(more);
    }
    nodes.push(h('span', { class: 'dc-wb-tool-gap', role: 'separator', 'aria-orientation': 'vertical' }));
    askButton = ask();
    nodes.push(askButton);
    el.replaceChildren(...nodes);
    paintState();
  };

  const paintAsk = (): void => {
    if (!askButton) return;
    const { open, draft } = state.ask ?? { open: false, draft: false };
    const name = draft && !open ? `${ASK.label} (unsent message)` : ASK.label;
    askButton.setAttribute('aria-expanded', String(open));
    askButton.toggleAttribute('data-draft', draft);
    askButton.setAttribute('aria-label', name);
    askButton.title = hintOf(name, ASK.key);
  };

  const paintState = (): void => {
    paintAsk();
    for (const id of plan.row) {
      const button = buttons.get(id);
      if (!button) continue;
      const on = state.tool === id;
      const label = labelFor(id);
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', label);
      button.title = hintOf(label, keyFor(id));
      if (keyFor(id) === '') button.removeAttribute('aria-keyshortcuts');
      else button.setAttribute('aria-keyshortcuts', keyFor(id));
      const glyph = button.querySelector('.dc-wb-tool-glyph');
      const name = iconFor(id);
      if (glyph && glyph.getAttribute('data-icon') !== name) {
        glyph.replaceChildren(icon(name, 18));
        glyph.setAttribute('data-icon', name);
      }
    }
    // One tab stop: the pressed tool, else the first button.
    const stop = buttons.get(state.tool) ?? buttons.get('select');
    for (const [id, button] of buttons) button.tabIndex = button === stop || (stop === undefined && id === 'select') ? 0 : -1;
    const more = buttons.get('more');
    if (more) more.dataset.active = String(plan.more.includes(state.tool));
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const focusable = [...buttons.values(), ...(askButton ? [askButton] : [])];
    const at = focusable.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    let next = -1;
    if (event.key === 'ArrowRight') next = (at + 1) % focusable.length;
    else if (event.key === 'ArrowLeft') next = (at - 1 + focusable.length) % focusable.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = focusable.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const target = focusable[next];
    if (!target) return;
    for (const button of focusable) button.tabIndex = button === target ? 0 : -1;
    target.focus();
  };
  el.addEventListener('keydown', onKeydown);

  const update = (next: ChromeState): void => {
    state = next;
    plan = toolbarPlan(state.layout, state.width, effectiveMode(state), set, coarse);
    const key = `${plan.row.join(',')}|${plan.more.join(',')}|${effectiveMode(state)}|${JSON.stringify(rowFolds(state.layout, state.width, set))}`;
    if (key !== planKey) {
      planKey = key;
      build();
    } else paintState();
  };
  update(initial);

  return {
    el,
    update,
    dispose: () => {
      closeMenu?.();
      picker?.close(false);
      el.removeEventListener('keydown', onKeydown);
    },
  };
};

/** A board that can't be changed right now offers what a `view` mount does. */
export const effectiveMode = (state: Pick<ChromeState, 'mode' | 'readOnlyReason'>): 'edit' | 'view' => (state.mode === 'view' || state.readOnlyReason !== null ? 'view' : 'edit');
