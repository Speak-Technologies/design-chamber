// What the organising parts of the whiteboard (minimap, find, item links, nested pages, align and tidy; WP-W5) are
// given by the board editor. One small port, so each part is tested and built without the editor: it can read the
// board and the view, make one undo step, say a sentence in the notices band and move the camera. Nothing here is
// markup. Page titles, item text and links are agent-written data: they reach the DOM through `textContent` only.

import type { SheetHandle } from '../components/kit.ts';
import type { GoTo } from '../../shared/board/links.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp } from '../../shared/board/schema.ts';
import type { BoardLayout, ExtraControl } from './chrome/port.ts';
import type { BoardView } from './render/board-view-types.ts';

export type OrganiseHost = {
  view: BoardView;
  /** The board's stage: a part that draws over the board mounts its element here (it is `position: relative`). */
  stage: HTMLElement;
  layout: BoardLayout;
  /** A coarse pointer: 44 px targets and taps, not keys, in what a part says. */
  coarse: boolean;
  /** The board as the doc has it now (null while it loads or when it can't be read). */
  board: () => BoardFile | null;
  /** The page on show. */
  pageId: () => BoardId | null;
  selectPage: (id: BoardId) => void;
  /** The board can't be changed right now (a view mount, a broken file, an old version). */
  readOnly: () => boolean;
  /**
   * One undo step. A change the board refuses (a cap, read only) is said in the notices band and `false` comes back.
   * `true`: it landed (or there was nothing to change).
   */
  commit: (ops: BoardOp[], label: string) => boolean;
  /** A passing sentence of the editor's own in the notices band. A repeat under the same `key` takes the place of the last. */
  say: (text: string, tone: 'info' | 'warning', key?: string) => void;
  /** Said through the screen reader's live region (not shown). */
  announce: (text: string) => void;
  /** Where popovers, menus and dialogs mount. */
  popupHost: () => HTMLElement;
  /** The keyboard goes back to the board. */
  focusBoard: () => void;
  /** Undo or Redo pressed in a part's own panel, outside the board: true when it was one of them, and done. */
  historyKey: (event: KeyboardEvent) => boolean;
  /** A part is about to open a panel beside the board: the editor closes its own where the window can't take both. */
  makeRoom: () => void;
  /** The rail of a computer or tablet: the drawer docked under the board, where a part's panel goes instead of a sheet over it. */
  dockPanel?: (title: string, onClose: () => void) => SheetHandle;
  /** A web address: ask first, then open it in the user's browser (the same path every other link takes). Never `javascript:`. */
  openExternal: (url: string) => void;
  /** Show a link target: switch page, show a hidden section, select the item and move the camera there (smooth, instant under reduced motion). */
  goTo: (target: GoTo) => void;
  /** Select one topic of the selected mind map (a Find match or a link that names a topic). */
  focusTopic: (map: BoardId, topic: BoardId) => void;
  /** The items selected now. */
  selection: () => readonly BoardId[];
};

/**
 * What a mounted part gives back. `update` is called when the board, the page or the selection changed; `follow` when
 * the camera moved (once per camera change: keep it cheap, no layout reads). `controls`: buttons for the selected
 * item's toolbar (Link, Arrange). `key`: a key the part owns (Ctrl/Cmd+F); answer true when it was used, and the editor
 * stops the browser's own action.
 */
export type OrganisePart = {
  update: () => void;
  follow?: () => void;
  controls?: (items: readonly BoardItem[]) => ExtraControl[];
  key?: (event: KeyboardEvent) => boolean;
  dispose: () => void;
};
