// Diagrams and outlines brought onto a board (requirement spec "Import"): the small menu at the paste point, a dropped
// or copied `.mmd` or `.md` file, and Insert → Diagram or outline, the way in where nothing can be dropped (a phone).
// What a text is and what it becomes is model/board/diagram-paste.ts; this file asks and puts it on the board.
//
// A paste is never lost: however the menu closes without a choice (Escape, a press elsewhere, leaving the board,
// Present), the words go on as they would have. A choice the importer refuses does the same and says why. Each
// outcome is one undo step. Pasted and file text is data: it reaches the page through `textContent` and a field's value.

import { pasteText } from '../../guest/whiteboard/clipboard.ts';
import { importKind } from '../../shared/board/import/index.ts';
import { MERMAID_ONLY } from '../../shared/board/import/mermaid.ts';
import type { BoardFile, BoardId, BoardOp } from '../../shared/board/schema.ts';
import { partRefOfText } from '../../shared/data/part-ref.ts';
import { BOARD_MERMAID_CHARS_MAX, BOARD_TEXT_MAX } from '../../shared/limits.ts';
import { h } from '../components/dom.ts';
import { btn, openMenu, openSheet, type SheetHandle } from '../components/kit.ts';
import {
  addedBounds,
  buildDiagram,
  CHOICE_WORDS,
  detectDiagram,
  DIAGRAM_CHOICES,
  DIAGRAM_READ_ONLY,
  DIAGRAM_WORDS,
  emptyFile,
  isMermaidFile,
  KEPT_AS_STICKY,
  notADiagramFile,
  oneAtATime,
  TEXT_CUT,
  type DiagramChoice,
  type DiagramKind,
  type DiagramOffer,
} from '../model/board/diagram-paste.ts';
import type { Point } from '../model/board/geometry.ts';
import type { BoardView } from './render/board-view-types.ts';

export type DiagramPasteDeps = {
  view: BoardView;
  /** What the menu's anchor sits in (the board's stage). */
  stage: HTMLElement;
  board: () => BoardFile | null;
  pageId: () => BoardId | null;
  readOnly: () => boolean;
  presenting: () => boolean;
  /** One undo step; false when it was refused (the editor says why). */
  commit: (ops: BoardOp[], label: string) => boolean;
  /** Where the pointer is over the board (board units), or null. */
  pointer: () => Point | null;
  /** How much of the view the floating bars cover, top and bottom (surface px). */
  bars: () => { top: number; bottom: number };
  say: (text: string, tone: 'info' | 'warning', key?: string) => void;
  popupHost: () => HTMLElement;
  compact: boolean;
  coarse: boolean;
};

export type DiagramPaste = {
  /** Pasted words: true when they are a diagram or outline and were taken here. */
  paste: (text: string) => boolean;
  /** Dropped or pasted `.mmd` and `.md` files, at `at`. */
  files: (files: readonly File[], at: Point) => void;
  /** Insert → Diagram or outline. */
  open: () => void;
  /** A menu still waiting keeps its words now; the box closes. Before Present, leaving and closing. */
  settle: () => void;
  dispose: () => void;
};

const KEY = 'diagram-paste';
/** Four bytes a character at most: enough to read past the importer's own cap, which then refuses in its words. */
const FILE_READ_BYTES = BOARD_MERMAID_CHARS_MAX * 4 + 4;

/** The words of an explicit import (a file, the box): whatever the importer would read, not only a likely paste. */
const intended = (text: string): DiagramOffer | null => detectDiagram(text) ?? importKind(text);

export const createDiagramPaste = (deps: DiagramPasteDeps): DiagramPaste => {
  const { view } = deps;
  let disposed = false;
  let closeMenu: (() => void) | null = null;
  let sheet: SheetHandle | null = null;
  /** The box's words, kept until they are on the board, so a stray Escape loses nothing. */
  let draft = '';

  const anchor = h('span', { class: 'dc-wb-menu-anchor', tabindex: '-1', 'aria-label': 'Paste as' });
  anchor.addEventListener('focus', () => view.element.focus({ preventScroll: true }));
  deps.stage.append(anchor);

  const middle = (): Point => {
    const rect = view.element.getBoundingClientRect();
    return view.toWorld({ x: rect.width / 2, y: rect.height / 2 });
  };
  const here = (): Point => deps.pointer() ?? middle();

  /** The board and page a change can go on now, or null with the sentence said. */
  const target = (): { board: BoardFile; page: BoardId } | null => {
    const board = deps.board();
    const page = deps.pageId();
    if (board !== null && page !== null && !deps.readOnly() && !deps.presenting()) return { board, page };
    deps.say(DIAGRAM_READ_ONLY, 'warning', KEY);
    return null;
  };

  /** On the board, selected, and in sight. */
  const put = (ops: BoardOp[], ids: readonly string[]): boolean => {
    const box = addedBounds(ops);
    if (!deps.commit(ops, 'Paste')) return false;
    view.setSelection(ids);
    if (box !== null) {
      const from = view.toScreen({ x: box.x, y: box.y });
      const to = view.toScreen({ x: box.x + box.w, y: box.y + box.h });
      const frame = view.element.getBoundingClientRect();
      const bars = deps.bars();
      if (from.x < 0 || from.y < bars.top || to.x > frame.width || to.y > frame.height - bars.bottom) view.fit('selection', bars);
    }
    return true;
  };

  /** The words as a sticky note, as any paste; `why` when this stands in for a diagram that could not be made. */
  const asText = (text: string, at: Point, why?: string): void => {
    const on = target();
    if (on === null) return;
    const result = pasteText(on.board, on.page, text, at);
    if (!result.ok) {
      deps.say(why === undefined ? result.message : `${why} ${result.message}`, 'warning', KEY);
      return;
    }
    if (!put(result.ops, result.ids)) return;
    const words = [why, why === undefined ? undefined : KEPT_AS_STICKY, result.cut === true ? TEXT_CUT : undefined].filter((part) => part !== undefined).join(' ');
    if (words !== '') deps.say(words, 'warning', KEY);
  };

  const asDiagram = (text: string, choice: Exclude<DiagramChoice, 'text'>, at: Point, refused: (why: string) => void): void => {
    const on = target();
    if (on === null) return;
    const result = buildDiagram(on.board, on.page, text, choice, at);
    if (!result.ok) {
      refused(result.message);
      return;
    }
    if (put(result.ops, result.ids) && result.notes.length > 0) deps.say(result.notes.join(' '), 'info', KEY);
  };

  /** The menu at `at`. Closing it any other way keeps the words. */
  const ask = (text: string, kind: DiagramKind, at: Point, refused: (why: string) => void): void => {
    closeMenu?.();
    const screen = view.toScreen(at);
    const board = view.element.getBoundingClientRect();
    const stage = deps.stage.getBoundingClientRect();
    const clamp = (value: number, max: number): number => Math.max(0, Math.min(max, value));
    anchor.style.left = `${Math.round(clamp(board.left - stage.left + screen.x, stage.width))}px`;
    anchor.style.top = `${Math.round(clamp(board.top - stage.top + screen.y, stage.height))}px`;
    closeMenu = openMenu(
      anchor,
      DIAGRAM_CHOICES[kind].map((choice) => ({ id: choice, label: CHOICE_WORDS[choice] })),
      (id) => {
        closeMenu = null;
        const choice = DIAGRAM_CHOICES[kind].find((each) => each === id);
        if (choice === undefined || choice === 'text') asText(text, at);
        else asDiagram(text, choice, at, refused);
      },
      { title: DIAGRAM_WORDS[kind], foot: deps.coarse ? 'Tap anywhere else to keep it as text.' : 'Esc keeps it as text.' },
      () => {
        closeMenu = null;
        asText(text, at);
      },
    );
  };

  const readFile = async (file: File, at: Point): Promise<void> => {
    let text: string;
    try {
      text = await file.slice(0, FILE_READ_BYTES).text();
    } catch {
      deps.say(`${file.name} couldn’t be read. Try again.`, 'warning', KEY);
      return;
    }
    if (disposed) return;
    if (text.trim() === '') {
      deps.say(emptyFile(file.name), 'warning', KEY);
      return;
    }
    const refused = (why: string): void => deps.say(`${file.name}: ${why}`, 'warning', KEY);
    if (isMermaidFile(file.name) || text.length > BOARD_MERMAID_CHARS_MAX) {
      // A `.mmd` file says what it is, and the importer tells a flowchart from a mind map itself. Past its cap it
      // refuses any file, in its own words.
      asDiagram(text, 'shapes', at, refused);
      return;
    }
    const kind = intended(text);
    if (kind === null) deps.say(notADiagramFile(file.name), 'warning', KEY);
    else if (kind === 'unsupported') refused(MERMAID_ONLY);
    else if (kind === 'outline') ask(text, kind, at, (why) => asText(text, at, why));
    else asDiagram(text, kind === 'mindmap' ? 'mindmap' : 'shapes', at, refused);
  };

  // ---- Insert → Diagram or outline ----
  const open = (): void => {
    if (sheet !== null || target() === null) return;
    const at = middle();
    const made = openSheet(deps.popupHost(), {
      title: 'Diagram or outline',
      variant: 'dialog',
      onClose: () => {
        sheet = null;
      },
    });
    sheet = made;
    made.el.classList.add('dc-wb-diagram-sheet');
    made.el.dataset.compact = String(deps.compact);

    const area = h('textarea', {
      class: 'oc-sdk oc-sdk-input dc-textarea dc-wb-diagram-text',
      rows: 8,
      spellcheck: 'false',
      autocapitalize: 'off',
      'aria-label': 'Diagram or outline text',
      'aria-describedby': 'dc-wb-diagram-hint',
      placeholder: 'flowchart TD\n  A[Start] --> B[Done]\n\nor\n\n- Plan\n  - First step',
    }) as HTMLTextAreaElement;
    area.value = draft;
    const hint = h('p', { class: 'dc-wb-diagram-hint', id: 'dc-wb-diagram-hint' }, 'Paste a Mermaid flowchart or mind map, a list that uses - or #, or a part link from a data page.');
    const status = h('p', { class: 'dc-wb-diagram-status', role: 'status' });
    const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
    const picker = h('input', { type: 'file', class: 'dc-wb-file-input', accept: '.mmd,.mermaid,.md,.markdown,.txt,text/plain,text/markdown', tabindex: '-1', 'aria-hidden': 'true' }) as HTMLInputElement;
    const openFile = btn({ label: 'Open a file…', variant: 'outline', size: 'sm', onClick: () => picker.click() });
    // A file takes the box's place; what was in it can be had back until the file's words are changed.
    let typed = '';
    const restore = btn({
      label: 'Put my text back',
      variant: 'ghost',
      size: 'sm',
      onClick: () => {
        area.value = typed;
        draft = typed;
        restore.el.hidden = true;
        paint();
        area.focus({ preventScroll: true });
      },
    });
    restore.el.hidden = true;
    made.body.append(hint, area, h('div', { class: 'dc-wb-diagram-file' }, openFile.el, restore.el, picker), status, failure);

    const fail = (why: string): void => {
      failure.textContent = why;
      failure.hidden = false;
    };
    const done = (): void => {
      draft = '';
      made.close();
      view.element.focus({ preventScroll: true });
    };
    const add = (choice: DiagramChoice): void => {
      const on = target();
      if (on === null) return;
      const text = area.value;
      if (choice === 'text' && text.trim().length > BOARD_TEXT_MAX) {
        fail(`One sticky note holds up to ${BOARD_TEXT_MAX.toLocaleString('en-US')} characters. Shorten the text to add it as one.`);
        return;
      }
      const result = choice === 'text' ? pasteText(on.board, on.page, text, at) : buildDiagram(on.board, on.page, text, choice, at);
      if (!result.ok) {
        fail(result.message);
        return;
      }
      if (!put(result.ops, result.ids)) {
        fail('Nothing was added. Close this to read why on the board.');
        return;
      }
      if ('notes' in result && result.notes.length > 0) deps.say(result.notes.join(' '), 'info', KEY);
      done();
    };

    const buttonWords: Readonly<Record<DiagramChoice, string>> = { shapes: 'Add shapes', mindmap: 'Add mind map', stickies: 'Add stickies', text: 'Add as text' };
    let painted = '';
    const paint = (): void => {
      failure.hidden = true;
      const text = area.value;
      const empty = text.trim() === '';
      const kind = empty ? null : intended(text);
      const choices: readonly DiagramChoice[] = kind === null || kind === 'unsupported' ? ['text'] : DIAGRAM_CHOICES[kind];
      const part = partRefOfText(text) !== null;
      const words = empty
        ? 'Paste or type something first.'
        : part
          ? 'A part of a data page. It stays up to date with the page.'
          : kind === null
            ? 'This isn’t a diagram or an outline, so it goes on as a sticky note.'
            : kind === 'unsupported'
              ? MERMAID_ONLY
              : `${DIAGRAM_WORDS[kind]}.`;
      if (status.textContent !== words) status.textContent = words;
      // Nothing typed, nothing to add: no greyed button. The row keeps its room, so the box doesn't jump on the first key.
      made.foot.dataset.empty = String(empty);
      const key = `${choices.join()} ${empty} ${part}`;
      if (key === painted) return;
      painted = key;
      // The best way first in the list, last in the row: the primary button sits where every dialog has it.
      made.foot.replaceChildren(
        ...[...choices].reverse().map((choice) => {
          const button = btn({ label: part ? 'Add data part' : buttonWords[choice], variant: choice === choices[0] ? 'default' : 'ghost', disabled: empty, onClick: () => add(choice) });
          button.el.dataset.choice = choice;
          return button.el;
        }),
      );
    };
    area.addEventListener('input', () => {
      draft = area.value;
      restore.el.hidden = true;
      paint();
    });
    picker.addEventListener('change', () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (file === undefined) return;
      file
        .slice(0, FILE_READ_BYTES)
        .text()
        .then(
          (text) => {
            // An empty file takes nothing's place: what was typed stays, and the box says why.
            if (text.trim() === '') {
              fail(emptyFile(file.name));
              return;
            }
            typed = area.value;
            restore.el.hidden = typed.trim() === '' || typed === text;
            area.value = text;
            draft = text;
            paint();
          },
          () => fail(`${file.name} couldn’t be read. Try again.`),
        );
    });
    paint();
    // On a touch screen the keyboard should not cover the box before it is wanted.
    if (!deps.coarse) queueMicrotask(() => area.focus({ preventScroll: true }));
  };

  const settle = (): void => {
    closeMenu?.();
    closeMenu = null;
    sheet?.close();
  };

  return {
    paste: (text) => {
      const offer = detectDiagram(text);
      if (offer === null) return false;
      const at = here();
      if (deps.readOnly() || deps.presenting()) deps.say(DIAGRAM_READ_ONLY, 'warning', KEY);
      else if (offer === 'unsupported') asText(text, at, MERMAID_ONLY);
      else ask(text, offer, at, (why) => asText(text, at, why));
      return true;
    },
    files: (files, at) => {
      const [first] = files;
      if (first === undefined) return;
      if (target() === null) return;
      if (files.length > 1) deps.say(oneAtATime(files.length - 1), 'warning', `${KEY}-many`);
      void readFile(first, at);
    },
    open,
    settle,
    dispose: () => {
      if (disposed) return;
      settle();
      disposed = true;
      anchor.remove();
    },
  };
};
