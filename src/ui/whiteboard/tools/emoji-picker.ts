// The emoji picker (requirement spec "Stickers and emoji"): Insert, Emoji… opens a box with a search field, the nine
// groups and Recent as tabs, a skin tone choice, and the emoji in a grid. Pick one and it is placed in the middle of the
// board, selected (the caller does that: `onPick`). The emoji are drawn by the computer's own emoji font: nothing is
// bundled to draw them and nothing is fetched. The names, search words and groups are the bundled list in
// `emoji/emoji-data.generated.ts`; the rules (search, tones, recents, the grid's keys) are `model/board/emoji-model.ts`.
//
// Only the rows in view (and two either side) are built, so the 1,900 emoji of Smileys and flags cost the same as ten:
// scrolling creates and drops rows, never more than `RENDER_MAX` cells at once. Everything typed or stored reaches the
// page through `textContent` and attributes. Recents and the skin tone are the user's own view settings in `host.storage`
// (never in the board file).
//
// Keys: type to search (Enter places the best match), Down goes into the grid, the arrows, Home, End, Page Up and Page
// Down move in it (Ctrl+Home and Ctrl+End to the first and last), Enter or Space places, Escape closes and gives the
// focus back to the button that opened it. Cells are 44 px under a coarse pointer.

import { h } from '../../components/dom.ts';
import { openPopover, type PopoverHandle } from '../../components/kit.ts';
import { host as hostCalls } from '../../guest.ts';
import {
  EMOJI_GROUPS,
  EMPTY_RECENTS,
  EMPTY_SEARCH_HINT,
  NO_FONT_NOTE,
  QUERY_MAX,
  RECENTS_MAX,
  SKIN_TONES,
  columnsFor,
  drawable,
  emojiList,
  emojiOfGroup,
  emptySearchSentence,
  lookupEmoji,
  moveCell,
  newReleases,
  pushRecent,
  readRecents,
  readTone,
  rowCountOf,
  searchEmoji,
  visibleRows,
  withTone,
  type EmojiEntry,
  type GridKey,
} from '../../model/board/emoji-model.ts';

export const EMOJI_RECENT_KEY = 'wb-emoji:recent';
export const EMOJI_TONE_KEY = 'wb-emoji:tone';

export type EmojiPickerOptions = {
  host: HTMLElement;
  anchor: HTMLElement;
  /** A touch screen: 44 px cells, and the search field is not focused first (its keyboard would cover the grid). */
  coarse?: boolean;
  /** The emoji as it is placed (with its skin tone). */
  onPick: (char: string) => void;
  onClose?: () => void;
};

// ---------------------------------------------------------------- what this computer can draw

export type EmojiSupport = {
  /** The computer draws no colour emoji at all (no emoji font). */
  noFont: boolean;
  /** Releases (13 and up) the computer's font does not have: those emoji are left out. */
  missing: ReadonlySet<number>;
};

let support: EmojiSupport | null = null;

/** Draw `char` in black on a small canvas: a colour emoji glyph brings its own colours, a missing glyph is a plain box. */
const drawsInColour = (ctx: CanvasRenderingContext2D, char: string): boolean => {
  ctx.clearRect(0, 0, 48, 48);
  ctx.fillStyle = '#000';
  ctx.fillText(char, 4, 4);
  const data = ctx.getImageData(0, 0, 48, 48).data;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) > 200 && (Math.abs((data[i] ?? 0) - (data[i + 1] ?? 0)) > 24 || Math.abs((data[i + 1] ?? 0) - (data[i + 2] ?? 0)) > 24)) return true;
  }
  return false;
};

/** What the computer's emoji font draws, found once by drawing one emoji of each newer release (cached). */
export const emojiSupport = (doc: Document = document): EmojiSupport => {
  if (support !== null) return support;
  const none: EmojiSupport = { noFont: false, missing: new Set() };
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = 48;
    canvas.height = 48;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx === null) return (support = none);
    ctx.font = '32px sans-serif';
    ctx.textBaseline = 'top';
    if (!drawsInColour(ctx, '\u{1F600}')) return (support = { noFont: true, missing: new Set() });
    const one = ctx.measureText('\u{1F600}').width;
    const list = emojiList();
    const missing = new Set<number>();
    for (const release of newReleases(list)) {
      const ofRelease = list.filter((entry) => entry.version === release);
      // A single character of the release tells the most (a missing one is a box); a sequence (a family, a person with an object) is a miss when it is drawn as its parts side by side.
      const sample = ofRelease.find((entry) => Array.from(entry.char).length === 1) ?? ofRelease[0];
      if (sample === undefined) continue;
      const wide = ctx.measureText(sample.char).width > one * 1.5;
      if (wide || !drawsInColour(ctx, sample.char)) missing.add(release);
    }
    return (support = { noFont: false, missing });
  } catch {
    return (support = none);
  }
};

/** Forget what was found (a test changes the font). */
export const resetEmojiSupport = (): void => {
  support = null;
};

// ---------------------------------------------------------------- the picker

type Cell = { char: string; name: string };
type Mode = { kind: 'recent' } | { kind: 'group'; id: number };

export const openEmojiPicker = (options: EmojiPickerOptions): PopoverHandle => {
  const coarse = options.coarse === true;
  const cell = coarse ? 44 : 36;
  const doc = options.host.ownerDocument;
  const popover = openPopover(options.host, options.anchor, {
    title: 'Emoji',
    // On a short window (a phone on its side) it covers the tool bar and takes the window's height, so the search stays in view and the grid scrolls.
    tall: true,
    onClose: () => {
      teardown();
      options.onClose?.();
    },
  });
  popover.el.classList.add('dc-wb-emoji-pop');
  popover.el.style.setProperty('--dc-emoji-cell', `${cell}px`);

  const found = emojiSupport(doc);
  const list = drawable(emojiList(), (version) => !found.missing.has(version));
  let tone = 0;
  let recents: string[] = [];
  let query = '';
  let tab: Mode = { kind: 'group', id: 0 };
  let cells: Cell[] = [];
  let active = 0;
  let cols = 8;
  let ready = false;
  let touched = false;
  let disposed = false;
  let frame = 0;
  let watch: ResizeObserver | null = null;
  const teardown = (): void => {
    disposed = true;
    if (frame !== 0) cancelAnimationFrame(frame);
    watch?.disconnect();
  };

  // ---- the parts ----
  const search = h('input', { type: 'search', class: 'oc-sdk oc-sdk-input dc-wb-emoji-search', 'aria-label': 'Search emoji', placeholder: 'Search emoji', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search' }) as HTMLInputElement;
  // `maxlength` counts UTF-16 units: a paste is cut at the box and read again (and cut) by the search.
  search.maxLength = QUERY_MAX * 2;
  const toneButton = h('button', { type: 'button', class: 'oc-sdk dc-wb-emoji-tone', 'aria-haspopup': 'true', 'aria-expanded': 'false' }) as HTMLButtonElement;
  const toneRow = h('div', { class: 'dc-wb-emoji-tones', role: 'radiogroup', 'aria-label': 'Skin tone', hidden: true });
  const tabs = h('div', { class: 'dc-wb-emoji-tabs', role: 'tablist', 'aria-label': 'Emoji groups' });
  const gridId = `dc-wb-emoji-grid-${Math.round(Math.random() * 1e9).toString(36)}`;
  const space = h('div', { class: 'dc-wb-emoji-space', role: 'presentation' });
  const grid = h('div', { class: 'dc-wb-emoji-grid', role: 'grid', id: gridId, 'aria-label': 'Emoji', 'aria-rowcount': '0', 'aria-colcount': '8' }, space);
  const scroller = h('div', { class: 'dc-wb-emoji-scroll', tabindex: '-1' }, grid);
  const empty = h('div', { class: 'dc-wb-emoji-empty', hidden: true });
  const nameLine = h('div', { class: 'dc-wb-emoji-name', 'aria-hidden': 'true' });
  const note = h('p', { class: 'dc-wb-emoji-note', role: 'note', hidden: !found.noFont }, NO_FONT_NOTE);
  const status = h('div', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });

  const tabButtons = new Map<string, HTMLButtonElement>();
  const modeKey = (mode: Mode): string => (mode.kind === 'group' ? `g${mode.id}` : mode.kind);
  const addTab = (mode: Mode, glyph: string, label: string): void => {
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-emoji-tab', role: 'tab', 'aria-label': label, title: label, 'aria-controls': gridId, 'data-tab': modeKey(mode), tabindex: '-1', 'aria-selected': 'false' }, h('span', { class: 'dc-wb-emoji-glyph', 'aria-hidden': 'true' }, glyph));
    button.addEventListener('click', () => select(mode, true));
    tabButtons.set(modeKey(mode), button);
    tabs.append(button);
  };
  addTab({ kind: 'recent' }, '\u{1F552}', 'Recently used');
  for (const group of EMOJI_GROUPS) addTab({ kind: 'group', id: group.id }, group.glyph, group.label);

  popover.body.append(h('div', { class: 'dc-wb-emoji' }, h('div', { class: 'dc-wb-emoji-top' }, search, toneButton), toneRow, tabs, scroller, empty, nameLine, note, status));

  // ---- tone ----
  const paintTone = (): void => {
    const now = SKIN_TONES[tone] ?? SKIN_TONES[0];
    const hand = withTone({ char: '\u{1F44B}', tone: true }, tone);
    toneButton.replaceChildren(h('span', { class: 'dc-wb-emoji-glyph', 'aria-hidden': 'true' }, hand));
    toneButton.setAttribute('aria-label', `Skin tone: ${(now?.label ?? 'Default').toLowerCase()}`);
    toneButton.title = 'Skin tone';
    for (const radio of toneRow.querySelectorAll<HTMLElement>('[role="radio"]')) {
      const on = Number(radio.dataset.tone) === tone;
      radio.setAttribute('aria-checked', String(on));
      radio.tabIndex = on ? 0 : -1;
    }
  };
  for (const one of SKIN_TONES) {
    const radio = h('button', { type: 'button', class: 'oc-sdk dc-wb-emoji-tone-choice', role: 'radio', 'data-tone': String(one.id), 'aria-label': one.label, title: one.label, 'aria-checked': 'false', tabindex: '-1' }, h('span', { class: 'dc-wb-emoji-glyph', 'aria-hidden': 'true' }, withTone({ char: '\u{1F44B}', tone: true }, one.id)));
    radio.addEventListener('click', () => {
      tone = one.id;
      void hostCalls.storage.set(EMOJI_TONE_KEY, tone);
      paintTone();
      setTone(false);
      refill(true);
    });
    toneRow.append(radio);
  }
  const setTone = (open: boolean): void => {
    toneRow.hidden = !open;
    toneButton.setAttribute('aria-expanded', String(open));
    if (open) toneRow.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
    else toneButton.focus({ preventScroll: true });
    popover.reposition();
  };
  toneButton.addEventListener('click', () => setTone(toneRow.hidden));
  toneRow.addEventListener('keydown', (event) => {
    const radios = [...toneRow.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const at = radios.indexOf(doc.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0 || at < 0) return;
    event.preventDefault();
    const next = radios[(at + step + radios.length) % radios.length];
    for (const radio of radios) radio.tabIndex = radio === next ? 0 : -1;
    next?.focus();
  });
  paintTone();

  // ---- what the grid holds ----
  const cellOf = (entry: EmojiEntry): Cell => ({ char: withTone(entry, tone), name: entry.name });
  const recentCells = (): Cell[] =>
    recents.map((char) => ({ char, name: lookupEmoji(char)?.name ?? 'emoji' }));

  const compute = (): Cell[] => {
    if (query !== '') return searchEmoji(query, list).map(cellOf);
    if (tab.kind === 'recent') return recentCells();
    const group = tab.id;
    return emojiOfGroup(group, list).map(cellOf);
  };

  const paintTabs = (): void => {
    const current = query === '' ? modeKey(tab) : '';
    let stop: HTMLButtonElement | undefined;
    for (const [key, button] of tabButtons) {
      const on = key === current;
      button.setAttribute('aria-selected', String(on));
      button.dataset.on = String(on);
      if (on) stop = button;
    }
    // One tab stop: the group in use, else the first.
    const first = tabButtons.values().next().value as HTMLButtonElement | undefined;
    for (const button of tabButtons.values()) button.tabIndex = button === (stop ?? first) ? 0 : -1;
  };

  // ---- the virtual rows ----
  const rows = new Map<number, HTMLElement>();
  const cellButtons = new Map<number, HTMLButtonElement>();

  const makeRow = (row: number): HTMLElement => {
    const el = h('div', { class: 'dc-wb-emoji-row', role: 'row', 'aria-rowindex': String(row + 1) });
    el.style.top = `${row * cell}px`;
    for (let col = 0; col < cols; col += 1) {
      const index = row * cols + col;
      const entry = cells[index];
      if (entry === undefined) break;
      const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-emoji-cell', 'data-index': String(index), 'aria-label': entry.name, title: entry.name, tabindex: index === active ? '0' : '-1' }, entry.char) as HTMLButtonElement;
      button.addEventListener('click', () => choose(index));
      const cellWrap = h('span', { class: 'dc-wb-emoji-slot', role: 'gridcell', 'aria-colindex': String(col + 1) }, button);
      cellButtons.set(index, button);
      el.append(cellWrap);
    }
    return el;
  };

  const render = (): void => {
    frame = 0;
    if (disposed) return;
    const total = rowCountOf(cells.length, cols);
    space.style.height = `${total * cell}px`;
    grid.setAttribute('aria-rowcount', String(total));
    grid.setAttribute('aria-colcount', String(cols));
    grid.style.setProperty('--dc-emoji-cols', String(cols));
    const { first, last } = visibleRows(scroller.scrollTop, scroller.clientHeight || cell * 6, cell, total, cols);
    for (const [row, el] of rows) {
      if (row >= first && row <= last) continue;
      for (const button of el.querySelectorAll<HTMLButtonElement>('button')) cellButtons.delete(Number(button.dataset.index));
      el.remove();
      rows.delete(row);
    }
    for (let row = first; row <= last; row += 1) {
      if (rows.has(row)) continue;
      const el = makeRow(row);
      rows.set(row, el);
      space.append(el);
    }
  };

  const schedule = (): void => {
    if (frame === 0 && !disposed) frame = requestAnimationFrame(render);
  };

  const clearRows = (): void => {
    for (const el of rows.values()) el.remove();
    rows.clear();
    cellButtons.clear();
  };

  const measure = (): void => {
    cols = columnsFor(scroller.clientWidth, cell);
  };

  /** Build the list again for the tab, query or tone now (`keep`: the highlighted emoji stays where it is). */
  const refill = (keep: boolean): void => {
    const was = keep ? cells[active]?.name : undefined;
    cells = compute();
    active = was === undefined ? 0 : Math.max(0, cells.findIndex((entry) => entry.name === was));
    measure();
    clearRows();
    if (!keep) scroller.scrollTop = 0;
    render();
    paintTabs();
    paintEmpty();
  };

  const paintEmpty = (): void => {
    const none = cells.length === 0;
    let text: string | null = null;
    let hint: string | null = null;
    if (none && ready) {
      if (query !== '') {
        text = emptySearchSentence(query);
        hint = EMPTY_SEARCH_HINT;
      } else if (tab.kind === 'recent') text = EMPTY_RECENTS;
    }
    empty.hidden = text === null;
    empty.replaceChildren();
    if (text !== null) {
      empty.append(h('p', { class: 'dc-wb-emoji-empty-title' }, text));
      if (hint !== null) empty.append(h('p', { class: 'dc-wb-emoji-empty-hint' }, hint));
    }
    scroller.hidden = text !== null;
    status.textContent = query === '' ? '' : cells.length === 0 ? (text ?? '') : cells.length === 1 ? '1 emoji' : `${cells.length} emoji`;
    nameLine.textContent = '';
  };

  const select = (mode: Mode, focus: boolean): void => {
    touched = true;
    tab = mode;
    if (query !== '') {
      query = '';
      search.value = '';
    }
    refill(false);
    if (focus) tabButtons.get(modeKey(mode))?.focus({ preventScroll: true });
  };

  // ---- choosing ----
  const choose = (index: number): void => {
    const entry = cells[index];
    if (entry === undefined) return;
    recents = pushRecent(recents, entry.char);
    void hostCalls.storage.set(EMOJI_RECENT_KEY, recents);
    // Closed first: it gives the focus back to the button that opened it, and the pick moves it on (to the board).
    popover.close();
    options.onPick(entry.char);
  };

  // ---- moving in the grid ----
  const focusCell = (index: number): void => {
    if (cells.length === 0) return;
    active = Math.max(0, Math.min(cells.length - 1, index));
    const row = Math.floor(active / cols);
    const top = row * cell;
    const view = scroller.clientHeight || cell * 6;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + cell > scroller.scrollTop + view) scroller.scrollTop = top + cell - view;
    render();
    for (const [at, button] of cellButtons) button.tabIndex = at === active ? 0 : -1;
    cellButtons.get(active)?.focus({ preventScroll: true });
    nameLine.textContent = cells[active] === undefined ? '' : `${cells[active]?.char ?? ''} ${cells[active]?.name ?? ''}`;
  };

  const GRID_KEYS: readonly string[] = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'];
  grid.addEventListener('keydown', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (target === null) return;
    // Enter places the cell in focus (a button does this itself; saying it here keeps it to one placement everywhere).
    if (event.key === 'Enter' && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      target.click();
      return;
    }
    if (!GRID_KEYS.includes(event.key) || event.altKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    // Up from the first row goes back to the search field.
    if (event.key === 'ArrowUp' && Number(target.dataset.index) < cols) {
      search.focus();
      return;
    }
    const page = Math.max(1, Math.floor((scroller.clientHeight || cell * 6) / cell) - 1);
    focusCell(moveCell(Number(target.dataset.index), event.key as GridKey, cells.length, cols, page, event.ctrlKey));
  });
  grid.addEventListener('focusin', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (target === null) return;
    active = Number(target.dataset.index);
    nameLine.textContent = `${cells[active]?.char ?? ''} ${cells[active]?.name ?? ''}`;
  });
  grid.addEventListener('pointerover', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (target === null) return;
    const entry = cells[Number(target.dataset.index)];
    nameLine.textContent = entry === undefined ? '' : `${entry.char} ${entry.name}`;
  });
  scroller.addEventListener('scroll', schedule, { passive: true });

  // ---- the tabs' keys ----
  tabs.addEventListener('keydown', (event) => {
    const buttons = [...tabButtons.values()];
    const at = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const next = event.key === 'ArrowRight' ? at + 1 : event.key === 'ArrowLeft' ? at - 1 : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const target = buttons[(next + buttons.length) % buttons.length];
    target?.click();
    target?.focus({ preventScroll: true });
  });

  // ---- search ----
  search.addEventListener('input', () => {
    touched = true;
    query = search.value;
    refill(false);
  });
  search.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown') {
      if (cells.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      focusCell(active);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (cells.length > 0 && query.trim() !== '') choose(0);
    }
  });

  // ---- load what the user kept, then show ----
  if (typeof ResizeObserver === 'function') {
    watch = new ResizeObserver(() => {
      if (disposed) return;
      if (columnsFor(scroller.clientWidth, cell) !== cols) refill(true);
    });
    watch.observe(scroller);
  }

  measure();
  refill(false);
  paintTabs();
  // After the parts are in, so a window with room only above the button (a phone) opens upwards.
  popover.reposition();
  const done = (): void => {
    if (disposed) return;
    ready = true;
    // Recent first when there are some (and the user has not looked elsewhere meanwhile).
    if (!touched) tab = recents.length > 0 ? { kind: 'recent' } : { kind: 'group', id: 0 };
    paintTone();
    refill(false);
  };
  void Promise.all([hostCalls.storage.get(EMOJI_RECENT_KEY), hostCalls.storage.get(EMOJI_TONE_KEY)]).then(
    ([savedRecents, savedTone]) => {
      recents = readRecents(savedRecents).slice(0, RECENTS_MAX);
      tone = readTone(savedTone);
      done();
    },
    done,
  );
  if (!coarse) search.focus({ preventScroll: true });
  return popover;
};
