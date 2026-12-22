// Find and replace on the whiteboard (WP-W5; documentation/specs/phase-4-whiteboard.md "Find"): a bar over the board
// that searches the words of stickies, text, shapes, topics, table cells, labels, section titles and alt text on this
// board page or on every page, says "3 of 12", steps with Enter and Shift+Enter (wrapping), shows each match's item on
// the board and moves the camera to it, and replaces one match or all of them as one undo step. The search, the
// sentences and the camera maths are `model/board/find-model.ts`; the shared contract is `shared/board/find.ts`.
// The board's words are agent-written data: they reach the DOM through `textContent` only, and the bar never touches
// the board's own DOM: the highlight is drawn on the canvas through `view.addOverlay`.

import { replaceAll, replaceOne, type FindResult } from '../../shared/board/find.ts';
import type { BoardId } from '../../shared/board/schema.ts';
import type { Rect } from '../../shared/types.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { frameAabb, type Box } from '../model/board/geometry.ts';
import {
  DEFAULT_FIND,
  announcement,
  countView,
  findOptions,
  keepCurrent,
  matchCamera,
  replaceSummary,
  runFind,
  stepIndex,
  type FindQuery,
} from '../model/board/find-model.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';
import { readChromeTheme, type ChromeTheme } from './render/chrome-theme.ts';

export type FindPart = OrganisePart & {
  /** Show the bar and put the cursor in it. `replace`: with the Replace row open. */
  open: (replace?: boolean) => void;
  close: () => void;
  isOpen: () => boolean;
};

/** Typing waits this long before the search runs (a quiet moment, so a 3,000 item board never janks). */
const TYPE_WAIT_MS = 120;
/** Most characters of the page's own selection taken as the first query. */
const PREFILL_MAX = 80;
/** Room kept under the board's toolbar when a match is brought into view, screen px. */
const TOOLBAR_ROOM = 64;

type Note = { text: string; tone: 'info' | 'warning' };

export const mountFind = (host: OrganiseHost): FindPart => {
  const doc = host.stage.ownerDocument;
  const win = doc.defaultView ?? window;
  const { view } = host;

  // ---------------------------------------------------------------- state
  let query: FindQuery = { ...DEFAULT_FIND };
  let run: FindResult = { matches: [], more: false };
  let current: number | null = null;
  let opened = false;
  let replaceOpen = false;
  let note: Note | null = null;
  let timer: number | null = null;
  let sayTimer: number | null = null;
  let stopOverlay: (() => void) | null = null;
  let lastBoard: unknown = null;
  let lastPage: BoardId | null = null;
  let advanceNext = false;
  let pending: number | null = null;
  let theme: ChromeTheme | null = null;
  /** The boxes (board units) of the items on the page on show that hold a match, and the current match's item: what the overlay draws. */
  let marks: Box[] = [];
  let markCurrent: Box | null = null;

  // ---------------------------------------------------------------- DOM
  const button = (label: string, className: string, content: string | SVGElement, title = label): HTMLButtonElement => {
    const b = h('button', { type: 'button', class: `oc-sdk dc-wb-find-btn ${className}`.trim(), 'aria-label': label, title }, content);
    return b;
  };
  const toggleReplace = button('Show replace', 'dc-wb-find-expand', icon('chevron', 14));
  toggleReplace.setAttribute('aria-expanded', 'false');
  const input = h('input', { type: 'text', class: 'oc-sdk dc-wb-find-input', role: 'searchbox', 'aria-label': 'Find on the board', placeholder: 'Find on the board', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const count = h('span', { class: 'dc-wb-find-count' });
  const prev = button('Previous match', 'dc-wb-find-step', icon('chevron', 14), 'Previous match (Shift+Enter)');
  const next = button('Next match', 'dc-wb-find-step', icon('chevron', 14), 'Next match (Enter)');
  prev.dataset.direction = 'previous';
  next.dataset.direction = 'next';
  const close = button('Close find', 'dc-wb-find-close', icon('close', 14), 'Close (Esc)');
  const caseBtn = button('Match case', 'dc-wb-find-opt', 'Match case', 'Match upper and lower case');
  const wordBtn = button('Whole word', 'dc-wb-find-opt', 'Whole word', 'Match whole words only');
  const pageBtn = button('Search this page', 'dc-wb-find-opt', 'This page', 'Search this board page');
  const allBtn = button('Search all pages', 'dc-wb-find-opt', 'All pages', 'Search every board page');
  const scope = h('div', { class: 'dc-wb-find-scope', role: 'group', 'aria-label': 'Search in' }, pageBtn, allBtn);
  const options = h('div', { class: 'dc-wb-find-options' }, caseBtn, wordBtn, scope);
  const replaceInput = h('input', { type: 'text', class: 'oc-sdk dc-wb-find-input dc-wb-find-with', 'aria-label': 'Replace with', placeholder: 'Replace with', autocomplete: 'off', spellcheck: 'false' });
  const replaceOneBtn = button('Replace', 'dc-wb-find-act', 'Replace', 'Replace this match (Enter)');
  const replaceAllBtn = button('Replace all', 'dc-wb-find-act', 'Replace all', 'Replace every match');
  const replaceRow = h('div', { class: 'dc-wb-find-replace', hidden: true }, replaceInput, replaceOneBtn, replaceAllBtn);
  const message = h('p', { class: 'dc-wb-find-msg', role: 'status', 'aria-live': 'polite', hidden: true });
  const messageText = h('span', { class: 'dc-wb-find-msg-text' });
  const searchAll = h('button', { type: 'button', class: 'oc-sdk dc-wb-find-link', hidden: true }, 'Search all pages');
  message.append(messageText, searchAll);
  const panel = h('div', { class: 'dc-wb-find-panel', hidden: true }, toggleReplace, input, count, prev, next, close, options, replaceRow, message);
  /** Outside the panel, so it keeps speaking while the panel is hidden. */
  const live = h('span', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const root = h('div', { class: 'dc-wb-find', 'data-layout': host.layout, role: 'search', 'aria-label': 'Find on the board' }, panel, live);
  host.stage.append(root);

  // ---------------------------------------------------------------- reading the board
  const pageCount = (): number => host.board()?.pages.length ?? 0;
  const pageTitleOf = (id: BoardId): string | null => host.board()?.pages.find((page) => page.id === id)?.title ?? null;

  /** Where the page on show holds each item, so matches read in the order the screen does. */
  const boxes = (): ReadonlyMap<BoardId, Rect> => {
    const out = new Map<BoardId, Rect>();
    for (const item of view.page()?.items ?? []) {
      const frame = view.itemFrame(item.id);
      if (frame === undefined) continue;
      const box = frameAabb(frame);
      out.set(item.id, { x: box.x, y: box.y, w: box.w, h: box.h });
    }
    return out;
  };

  const selectedItem = (): BoardId | null => host.selection()[0] ?? null;

  // ---------------------------------------------------------------- drawing the matches
  /** One path for every match, then the current one on top: 500 matches stay cheap on a 3,000 item board. */
  const draw = (ctx: CanvasRenderingContext2D): void => {
    if (marks.length === 0 && markCurrent === null) return;
    if (theme === null || theme.mode !== view.scheme()) theme = readChromeTheme(doc.documentElement, win);
    const t = theme;
    const cam = view.camera();
    const k = ctx.getTransform().a || 1;
    const width = ctx.canvas.width / k;
    const height = ctx.canvas.height / k;
    const edge = (box: Box, grow: number): { x: number; y: number; w: number; h: number } => ({
      x: box.x * cam.scale + cam.x - grow,
      y: box.y * cam.scale + cam.y - grow,
      w: box.w * cam.scale + grow * 2,
      h: box.h * cam.scale + grow * 2,
    });
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = t.guide;
    ctx.lineWidth = 2;
    // Dashes are costly to stroke in bulk: past a few dozen matches (or zoomed far out) the outlines are solid.
    const dashed = marks.length <= 40 && cam.scale >= 0.4;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    for (const box of marks) {
      const r = edge(box, 3);
      if (r.x > width || r.y > height || r.x + r.w < 0 || r.y + r.h < 0) continue;
      ctx.rect(r.x, r.y, r.w, r.h);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (markCurrent !== null) {
      const r = edge(markCurrent, 4);
      ctx.strokeStyle = t.focus;
      ctx.lineWidth = 7;
      ctx.globalAlpha = 0.45;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = t.accent;
      ctx.lineWidth = 3;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
    ctx.restore();
  };

  /** The boxes of the items that hold a match, on the page on show (not the current one), and the current one's box. */
  const setMarks = (): void => {
    const page = host.pageId();
    const ids = new Set<BoardId>();
    for (const match of run.matches) if (match.page === page) ids.add(match.item);
    const at = current === null ? undefined : run.matches[current];
    const now = at !== undefined && at.page === page ? at.item : null;
    const boxOf = (id: BoardId): Box | null => {
      const frame = view.itemFrame(id);
      return frame === undefined ? null : frameAabb(frame);
    };
    marks = [];
    for (const id of ids) {
      if (id === now) continue;
      const box = boxOf(id);
      if (box !== null) marks.push(box);
    }
    markCurrent = now === null ? null : boxOf(now);
    view.requestOverlay();
  };

  // ---------------------------------------------------------------- what the bar shows
  const writeMessage = (text: string | null, tone: Note['tone'], offerAll: boolean): void => {
    message.hidden = text === null;
    messageText.textContent = text ?? '';
    message.dataset.tone = tone;
    searchAll.hidden = !offerAll;
  };

  const paint = (): void => {
    const counts = countView(query, run, current, pageCount());
    count.textContent = counts.kind === 'count' ? counts.text : '';
    count.hidden = counts.kind !== 'count';
    const none = run.matches.length === 0;
    const hasQuery = query.text !== '';
    prev.disabled = none;
    next.disabled = none;
    caseBtn.setAttribute('aria-pressed', String(query.matchCase));
    wordBtn.setAttribute('aria-pressed', String(query.wholeWord));
    pageBtn.setAttribute('aria-pressed', String(query.scope === 'page'));
    allBtn.setAttribute('aria-pressed', String(query.scope === 'all'));
    scope.hidden = pageCount() < 2;
    const canReplace = !host.readOnly();
    toggleReplace.hidden = !canReplace;
    const showReplace = canReplace && replaceOpen;
    replaceRow.hidden = !showReplace;
    toggleReplace.setAttribute('aria-expanded', String(showReplace));
    toggleReplace.setAttribute('aria-label', showReplace ? 'Hide replace' : 'Show replace');
    toggleReplace.title = showReplace ? 'Hide replace' : 'Show replace (Ctrl+H)';
    const why = !hasQuery ? 'Type what to find first.' : none ? 'There is nothing to replace.' : '';
    replaceOneBtn.disabled = why !== '';
    replaceAllBtn.disabled = why !== '';
    replaceOneBtn.title = why === '' ? 'Replace this match (Enter)' : why;
    replaceAllBtn.title = why === '' ? 'Replace every match' : why;
    if (note !== null) writeMessage(note.text, note.tone, false);
    else if (counts.kind === 'none') writeMessage(counts.text, 'info', counts.offerAll);
    else if (counts.note !== null) writeMessage(counts.note, 'info', false);
    else writeMessage(null, 'info', false);
    setMarks();
  };

  const say = (text: string): void => {
    live.textContent = '';
    // A change of text is what a screen reader waits for: set it after the clear has been seen.
    if (sayTimer !== null) win.clearTimeout(sayTimer);
    sayTimer = win.setTimeout(() => {
      sayTimer = null;
      live.textContent = text;
    }, 30);
  };

  // ---------------------------------------------------------------- moving to a match
  /** How much of the board's top the bar covers, so a match is not brought in under it. */
  const insetTop = (): number => {
    if (panel.hidden) return 0;
    const bar = panel.getBoundingClientRect();
    const stage = host.stage.getBoundingClientRect();
    return Math.max(0, bar.bottom - stage.top);
  };

  const reveal = (index: number): void => {
    const match = run.matches[index];
    if (match === undefined) return;
    if (match.page !== host.pageId()) {
      pending = index;
      host.selectPage(match.page);
      // The editor switches the page at once and calls `update`, which finishes the job; if it could not, `update` will.
      if (pending === null || host.pageId() !== match.page) return;
    }
    const frame = view.itemFrame(match.item);
    if (frame === undefined) return;
    pending = null;
    view.setSelection([match.item]);
    if (match.field.kind === 'topic') host.focusTopic(match.item, match.field.topic);
    const rect = view.element.getBoundingClientRect();
    const box = frameAabb(frame);
    const to = matchCamera({ x: box.x, y: box.y, w: box.w, h: box.h }, view.camera(), { width: rect.width, height: rect.height }, { top: insetTop(), right: 0, bottom: TOOLBAR_ROOM, left: 0 });
    if (to !== null) view.setCamera(to, { animate: true });
    setMarks();
  };

  const go = (index: number | null, speak: boolean): void => {
    current = index;
    paint();
    if (index === null) return;
    reveal(index);
    if (speak) {
      const at = run.matches[index];
      say(announcement(run, index, at === undefined ? null : pageTitleOf(at.page)));
    }
  };

  // ---------------------------------------------------------------- searching
  /**
   * Run the search again. `fresh`: the query changed (start at the match near the selection and go to it); otherwise
   * the board changed under the person and the place is kept on the same words.
   */
  const refresh = (fresh: boolean): void => {
    const board = host.board();
    const before = current === null ? null : (run.matches[current] ?? null);
    run = runFind(board, query, host.pageId(), boxes());
    lastBoard = board;
    lastPage = host.pageId();
    const advance = advanceNext;
    advanceNext = false;
    const index = keepCurrent(fresh ? null : before, fresh ? null : current, run.matches, selectedItem(), advance && !fresh);
    if (fresh) go(index, true);
    else {
      current = index;
      paint();
      if (advance && index !== null) reveal(index);
    }
  };

  const flush = (): void => {
    if (timer === null) return;
    win.clearTimeout(timer);
    timer = null;
    refresh(true);
  };

  const later = (): void => {
    note = null;
    if (timer !== null) win.clearTimeout(timer);
    timer = win.setTimeout(() => {
      timer = null;
      refresh(true);
    }, TYPE_WAIT_MS);
  };

  const step = (direction: 1 | -1): void => {
    flush();
    note = null;
    const index = stepIndex(run.matches.length, current, direction);
    go(index, true);
  };

  // ---------------------------------------------------------------- replace
  const doReplace = (all: boolean): void => {
    flush();
    const board = host.board();
    if (board === null || host.readOnly() || query.text === '') return;
    const options = findOptions(query, host.pageId(), boxes());
    const match = current === null ? undefined : run.matches[current];
    if (!all && match === undefined) return;
    const result = all || match === undefined ? replaceAll(board, query.text, replaceInput.value, options) : replaceOne(board, query.text, replaceInput.value, match, options);
    if (!result.ok) {
      note = { text: result.message, tone: 'warning' };
      replaceInput.setAttribute('aria-invalid', 'true');
      paint();
      return;
    }
    replaceInput.setAttribute('aria-invalid', 'false');
    if (result.ops.length === 0) {
      note = { text: replaceSummary(result), tone: 'info' };
      paint();
      say(note.text);
      return;
    }
    advanceNext = !all;
    const landed = host.commit(result.ops, all ? 'Replace all' : 'Replace');
    if (!landed) {
      // The editor has said why in its notices band; the words in the bar stay as they were.
      advanceNext = false;
      return;
    }
    note = { text: replaceSummary(result), tone: result.skippedLocked + result.skippedChips + result.skippedTooLong > 0 ? 'warning' : 'info' };
    // If the editor did not call `update` on its own, bring the results up to date now.
    if (host.board() !== lastBoard) refresh(false);
    else paint();
    say(note.text);
  };

  // ---------------------------------------------------------------- open and close
  const prefill = (): string => {
    const selected = doc.getSelection()?.toString().trim() ?? '';
    return selected !== '' && selected.length <= PREFILL_MAX && !/[\n\r]/.test(selected) ? selected : '';
  };

  const open = (withReplace = false): void => {
    if (!opened) {
      opened = true;
      if (query.text === '') {
        const words = prefill();
        if (words !== '') {
          query = { ...query, text: words };
          input.value = words;
        }
      }
      panel.hidden = false;
      root.dataset.open = 'true';
      stopOverlay = view.addOverlay?.(draw) ?? null;
      theme = readChromeTheme(doc.documentElement, win);
    }
    if (withReplace && !host.readOnly()) replaceOpen = true;
    place();
    input.focus({ preventScroll: true });
    input.select();
    refresh(true);
  };

  /** Under the board's top row (pages, undo), so the bar never covers a control that is there. */
  const place = (): void => {
    const top = host.stage.querySelector('.dc-wb-top');
    const stage = host.stage.getBoundingClientRect();
    const under = top === null ? 0 : Math.max(0, top.getBoundingClientRect().bottom - stage.top);
    root.style.setProperty('--dc-find-top', `${Math.round(under)}px`);
  };

  const closeBar = (): void => {
    if (!opened) return;
    flush();
    opened = false;
    panel.hidden = true;
    delete root.dataset.open;
    stopOverlay?.();
    stopOverlay = null;
    marks = [];
    markCurrent = null;
    note = null;
    view.requestOverlay();
  };

  // ---------------------------------------------------------------- events
  const listeners: Array<() => void> = [];
  const on = <E extends Event>(target: EventTarget, type: string, fn: (event: E) => void): void => {
    const typed = fn as EventListener;
    target.addEventListener(type, typed);
    listeners.push(() => target.removeEventListener(type, typed));
  };

  const modKey = (event: KeyboardEvent): boolean => event.ctrlKey || event.metaKey;
  const isKey = (event: KeyboardEvent, letter: string): boolean => event.key.toLowerCase() === letter || event.code === `Key${letter.toUpperCase()}`;
  /** Ctrl/Cmd+F opens find, Ctrl+H (and Cmd+Option+F on a Mac) opens it with Replace. */
  const opener = (event: KeyboardEvent): 'find' | 'replace' | null => {
    if (event.shiftKey) return null;
    if (modKey(event) && !event.altKey && isKey(event, 'f')) return 'find';
    if (event.ctrlKey && !event.altKey && isKey(event, 'h')) return 'replace';
    if (event.metaKey && event.altKey && isKey(event, 'f')) return 'replace';
    return null;
  };

  on<KeyboardEvent>(panel, 'keydown', (event) => {
    const wants = opener(event);
    if (wants !== null) {
      event.preventDefault();
      event.stopPropagation();
      open(wants === 'replace');
      return;
    }
    // The bar owns its keys: nothing here reaches the board's own shortcuts (Delete, arrows, letters).
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
      return;
    }
    if (event.key === 'Enter' && !event.isComposing && event.target === input) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Enter' && !event.isComposing && event.target === replaceInput) {
      event.preventDefault();
      doReplace(event.ctrlKey || event.metaKey);
    }
  });
  for (const type of ['copy', 'cut', 'paste', 'keyup']) on<Event>(panel, type, (event) => event.stopPropagation());

  on(input, 'input', () => {
    query = { ...query, text: input.value };
    later();
  });
  on(replaceInput, 'input', () => {
    replaceInput.setAttribute('aria-invalid', 'false');
    if (note !== null) {
      note = null;
      paint();
    }
  });
  on(prev, 'click', () => step(-1));
  on(next, 'click', () => step(1));
  on(close, 'click', () => dismiss());
  on(toggleReplace, 'click', () => {
    replaceOpen = !replaceOpen;
    paint();
    (replaceOpen ? replaceInput : input).focus({ preventScroll: true });
  });
  const option = (apply: (q: FindQuery) => FindQuery): void => {
    flush();
    query = apply(query);
    note = null;
    refresh(true);
  };
  on(caseBtn, 'click', () => option((q) => ({ ...q, matchCase: !q.matchCase })));
  on(wordBtn, 'click', () => option((q) => ({ ...q, wholeWord: !q.wholeWord })));
  on(pageBtn, 'click', () => option((q) => ({ ...q, scope: 'page' })));
  on(allBtn, 'click', () => option((q) => ({ ...q, scope: 'all' })));
  on(searchAll, 'click', () => {
    option((q) => ({ ...q, scope: 'all' }));
    input.focus({ preventScroll: true });
  });
  on(replaceOneBtn, 'click', () => doReplace(false));
  on(replaceAllBtn, 'click', () => doReplace(true));

  /** Esc and the × both: the bar goes, the board has the keys again with the current match selected. */
  const dismiss = (): void => {
    flush();
    const at = current === null ? undefined : run.matches[current];
    const page = host.pageId();
    closeBar();
    if (at !== undefined && at.page === page && host.selection()[0] !== at.item) view.setSelection([at.item]);
    host.focusBoard();
  };

  // ---------------------------------------------------------------- the part
  paint();
  return {
    open,
    close: closeBar,
    isOpen: () => opened,
    update: () => {
      if (!opened) return;
      const board = host.board();
      const page = host.pageId();
      if (board !== lastBoard || (query.scope === 'page' && page !== lastPage)) {
        place();
        // The agent can write the board while the bar is open: the words stay, and so does the place.
        refresh(false);
      } else {
        lastPage = page;
        paint();
      }
      if (pending !== null) reveal(pending);
    },
    key: (event) => {
      const wants = opener(event);
      if (wants === null) return false;
      open(wants === 'replace');
      return true;
    },
    dispose: () => {
      if (timer !== null) win.clearTimeout(timer);
      if (sayTimer !== null) win.clearTimeout(sayTimer);
      timer = null;
      sayTimer = null;
      stopOverlay?.();
      stopOverlay = null;
      for (const off of listeners.splice(0)) off();
      root.remove();
    },
  };
};
