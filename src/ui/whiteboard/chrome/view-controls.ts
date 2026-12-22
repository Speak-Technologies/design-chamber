// The controls around the board that are not tools: undo and redo, the zoom control with Fit, the quiet save status,
// and on a read-only rail the way into the full-screen page. Buttons say what they do; undo and redo name the step
// when the editor knows it.

import { h } from '../../components/dom.ts';
import { icon } from '../../components/icons.ts';
import { openMenu, type MenuEntry } from '../../components/kit.ts';
import { BOARD_ZOOM_PRESETS } from '../../model/board/camera.ts';
import { saveText } from './notice-model.ts';
import type { ChromeActions, ChromeState } from './port.ts';
import { effectiveMode } from './toolbar.ts';
import { zoomLabel } from './toolbar-model.ts';

export type ViewControlsHandle = {
  /** Undo, redo, save status and open-in-page: the top right of the board. */
  history: HTMLElement;
  /** Zoom and Fit: the bottom right of the board. */
  zoom: HTMLElement;
  update: (state: ChromeState) => void;
  dispose: () => void;
};

export const mountViewControls = (actions: ChromeActions, initial: ChromeState): ViewControlsHandle => {
  let state = initial;
  let closeMenu: (() => void) | null = null;

  const mk = (name: string, glyph: 'undo' | 'redo' | 'fit' | 'plus' | 'minus', onClick: () => void): HTMLButtonElement => {
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-ctl', 'aria-label': name, title: name }, icon(glyph, 16));
    button.addEventListener('click', onClick);
    return button;
  };

  /**
   * A mouse or touch press hands the keys back to the board, so Shift+L and the tool letters still work. A keyboard
   * press (`detail` 0) keeps the focus, so Enter can be pressed again.
   */
  const backToBoard = (event: Event): void => {
    if ((event as MouseEvent).detail > 0) actions.focusBoard();
  };

  const undo = mk('Undo', 'undo', () => actions.undo());
  const redo = mk('Redo', 'redo', () => actions.redo());
  undo.title = 'Undo (Ctrl+Z)';
  redo.title = 'Redo (Ctrl+Shift+Z)';
  const saveChip = h('button', { type: 'button', class: 'oc-sdk dc-wb-save', 'data-state': 'saved' });
  saveChip.addEventListener('click', () => {
    if (state.save.kind === 'failed') actions.retrySave();
  });
  const open = h('button', { type: 'button', class: 'oc-sdk dc-wb-ctl dc-wb-open', 'aria-label': 'Open full screen', title: 'Open full screen' }, icon('external', 16), h('span', { class: 'dc-wb-open-label' }, 'Open full screen'));
  open.addEventListener('click', () => actions.openInPage?.());
  const historyGroup = h('span', { class: 'dc-wb-group', role: 'group', 'aria-label': 'History' }, undo, redo);
  const history = h('div', { class: 'dc-wb-history' }, historyGroup, saveChip, open);

  const zoomOut = mk('Zoom out', 'minus', () => actions.zoomBy(1 / 1.25));
  const zoomIn = mk('Zoom in', 'plus', () => actions.zoomBy(1.25));
  const percent = h('button', { type: 'button', class: 'oc-sdk dc-wb-zoom-value', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  const fit = mk('Fit board to view', 'fit', () => actions.fit('page'));
  for (const button of [undo, redo, zoomOut, zoomIn, fit]) button.addEventListener('click', backToBoard);
  const zoom = h('div', { class: 'dc-wb-zoom', role: 'group', 'aria-label': 'Zoom' }, zoomOut, percent, zoomIn, fit);

  percent.addEventListener('click', () => {
    if (percent.getAttribute('aria-expanded') === 'true') {
      closeMenu?.();
      closeMenu = null;
      return;
    }
    const some = state.selection.items.length > 0;
    const entries: MenuEntry[] = [
      { id: 'in', label: 'Zoom in', hint: 'Ctrl +' },
      { id: 'out', label: 'Zoom out', hint: 'Ctrl -' },
      { separator: true },
      ...BOARD_ZOOM_PRESETS.map((scale) => ({ id: `to:${scale}`, label: `${Math.round(scale * 100)}%`, ...(scale === 1 ? { hint: 'Ctrl 1' } : {}) })),
      { separator: true },
      { id: 'fit-page', label: 'Fit this page', hint: 'Ctrl 0' },
      { id: 'fit-all', label: 'Fit everything', hint: 'Shift 1' },
      some ? { id: 'fit-selection', label: 'Fit selection', hint: 'Shift 2' } : { id: 'fit-selection', label: 'Fit selection', disabled: true, reason: 'Select something first.' },
    ];
    closeMenu = openMenu(percent, entries, (id) => {
      if (id === 'in') actions.zoomBy(1.25);
      else if (id === 'out') actions.zoomBy(0.8);
      else if (id.startsWith('to:')) actions.zoomTo(Number(id.slice(3)));
      else if (id === 'fit-page') actions.fit('page');
      else if (id === 'fit-all') actions.fit('all');
      else if (id === 'fit-selection') actions.fit('selection');
      // The menu gives the focus back to its button: the board takes it, as that is where the keys act.
      actions.focusBoard();
    });
  });

  const paint = (): void => {
    const editing = effectiveMode(state) === 'edit';
    historyGroup.hidden = !editing;
    undo.disabled = !state.canUndo;
    redo.disabled = !state.canRedo;
    const label = zoomLabel(state.zoom);
    percent.textContent = label;
    percent.setAttribute('aria-label', `Zoom ${label}`);
    percent.title = 'Zoom';
    const save = state.save;
    saveChip.dataset.state = save.kind;
    saveChip.textContent = saveText(save);
    saveChip.disabled = save.kind !== 'failed';
    saveChip.setAttribute('aria-label', save.kind === 'failed' ? 'Not saved. Try again.' : saveText(save));
    saveChip.hidden = !editing && save.kind === 'saved';
    open.hidden = !(state.mode === 'view' && state.layout !== 'page' && actions.openInPage !== undefined);
  };

  const update = (next: ChromeState): void => {
    state = next;
    paint();
  };
  paint();

  return { history, zoom, update, dispose: () => closeMenu?.() };
};
