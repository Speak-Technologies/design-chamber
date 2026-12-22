// The keyboard route into a selected item's toolbar, for every kind of item (`itemKeyAction` and `stepControl` in
// model/board/item-keys.ts have the rules). Tab on the board steps the selection, so without this a picture's Alt
// text, Replace file and Crop, a text's colour, size and font, or a table's Cell colour could only be reached with a
// mouse. The toolbar is the format row, after a table's own buttons when a table is selected.
//
// On the board (focus on the board itself): F6 or Alt+F10 moves focus to the toolbar's first button and says how many
// there are; Shift+F10 or the Menu key opens a table's menu, or the toolbar of anything else; F2 opens a picture's or
// video's Alt text; Enter on a picture opens Crop. On a toolbar button: the arrows, Home, End, Tab and Shift+Tab move
// along it; past either end, or on Escape, focus goes back to the board with the item still selected.

import { controlsSentence, itemKeyAction, stepControl, ITEM_KEYS } from '../../model/board/item-keys.ts';
import type { BoardItem } from '../../../shared/board/schema.ts';

export type ItemControlsDeps = {
  element: HTMLElement;
  /** The selected items. */
  selected: () => BoardItem[];
  /** The toolbar's buttons in order, while they show. */
  controls: () => HTMLElement[];
  /** Opens the selected table's menu; false when there is none. */
  tableMenu: () => boolean;
  /** Opens Crop on a picture (absent while the board can't be changed). */
  crop: () => ((id: string) => void) | null;
  announce: (text: string) => void;
  /** The editor is showing a board it can act on. */
  live: () => boolean;
};

export const mountItemControls = (deps: ItemControlsDeps): { dispose: () => void } => {
  const { element } = deps;
  const doc = element.ownerDocument;
  element.setAttribute('aria-keyshortcuts', ITEM_KEYS);

  const toControls = (): void => {
    const list = deps.controls();
    deps.announce(controlsSentence(deps.selected(), list.length));
    list[0]?.focus({ preventScroll: true });
  };

  const onBoardKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.target !== element || event.repeat || !deps.live()) return;
    const selected = deps.selected();
    const action = itemKeyAction({ key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, typing: false, composing: event.isComposing }, selected);
    if (action === null) return;
    if (action.type === 'alt') {
      const alt = deps.controls().find((button) => button.dataset.key === 'alt');
      if (alt === undefined) return;
      event.preventDefault();
      alt.click();
      return;
    }
    if (action.type === 'crop') {
      const crop = deps.crop();
      const id = selected[0]?.id;
      if (crop === null || id === undefined) return;
      event.preventDefault();
      crop(id);
      return;
    }
    event.preventDefault();
    if (action.type === 'menu' && deps.tableMenu()) return;
    toControls();
  };

  // Capture on the document: the toolbar's keys win over the format row's own arrows and the board's.
  const onControlKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing) return;
    const list = deps.controls();
    const at = list.indexOf(doc.activeElement as HTMLElement);
    if (at < 0) return;
    const next = stepControl(list.length, at, { key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey });
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (next === 'board') element.focus({ preventScroll: true });
    else list[next]?.focus({ preventScroll: true });
  };

  element.addEventListener('keydown', onBoardKey);
  doc.addEventListener('keydown', onControlKey, true);
  return {
    dispose: () => {
      element.removeEventListener('keydown', onBoardKey);
      doc.removeEventListener('keydown', onControlKey, true);
      element.removeAttribute('aria-keyshortcuts');
    },
  };
};
