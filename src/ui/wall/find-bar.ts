// The Find and Replace bar (Phase 4 WP-C6 UI): a card over the top of the wall with the two fields, the two toggles, the scope, the
// count, the results as a window of fixed-height rows (a thousand matches draw twenty rows), and Replace and Replace all. It draws what
// `feature-find.ts` hands it and starts nothing: every key and press is a handler the feature turns into a search, a step or an edit.
// Text from the design reaches the page only as `textContent`, cleaned by the model (no control or bidi characters, capped).

import { createScope, h, nextId } from '../components/dom.ts';
import { btn, iconBtn, loadingRow } from '../components/kit.ts';
import { icon } from '../components/icons.ts';
import {
  contextOf,
  FIND_COPY,
  itemName,
  noteContextOf,
  ROW_PX,
  ROW_PX_TOUCH,
  type FindItem,
  type FindQuery,
  type FindScope,
  type ListRow,
  type ReplaceAllView,
  type Refusal,
} from '../model/find-model.ts';
import { scrollToReveal, windowOf } from '../model/layers-model.ts';

export type FindStatus =
  | { kind: 'idle' }
  | { kind: 'searching' }
  /** The typed text can't be used: the sentence says why. */
  | { kind: 'problem'; sentence: string }
  | { kind: 'empty'; text: string }
  | { kind: 'none'; text: string }
  | { kind: 'error'; text: string }
  | { kind: 'results'; rows: readonly ListRow[] };

export type FindView = {
  query: FindQuery;
  scope: FindScope;
  scopes: readonly FindScope[];
  page: boolean;
  status: FindStatus;
  /** "6 places on 3 screens", spoken politely whenever it changes. */
  count: string;
  /** Locked, unreadable, failed and capped sentences under the count. */
  lines: readonly string[];
  /** The step in `items` the bar is on, or -1. */
  current: number;
  /** Position text for the stepper: "2 of 6" (empty with no results). */
  position: string;
  replaceOne: { off: string | null; busy: boolean };
  replaceAll: ReplaceAllView & { busy: boolean };
  refusal: Refusal | null;
  /** A muted or warning sentence (an old version, a phone, the agent working). */
  note: { text: string; tone: 'muted' | 'warning' } | null;
  /** What Replace all did, e.g. "1 place in locked parts was left as it was.": a polite line under the buttons. */
  result: string | null;
  touch: boolean;
  /** The note-only row hint. */
  hasNotes: boolean;
};

export type FindHandlers = {
  onFind: (text: string) => void;
  onReplace: (text: string) => void;
  onToggle: (which: 'matchCase' | 'wholeWord') => void;
  onScope: (scope: FindScope) => void;
  onStep: (delta: 1 | -1) => void;
  onPick: (index: number) => void;
  onReplaceOne: () => void;
  onReplaceAll: () => void;
  onSearchAgain: () => void;
  onClose: () => void;
};

export type FindBarHandle = {
  el: HTMLElement;
  paint: (view: FindView) => void;
  /** Put the keyboard in the Find field with its text selected. */
  focus: () => void;
  /** The bar has the keyboard (so Escape and the shortcuts are its own). */
  hasFocus: () => boolean;
  dispose: () => void;
};

const SCOPE_NAMES: Record<FindScope, string> = { screen: FIND_COPY.scope.screen, wall: FIND_COPY.scope.wall, all: FIND_COPY.scope.all };

export const mountFindBar = (handlers: FindHandlers): FindBarHandle => {
  const scope = createScope();
  const titleId = nextId('dc-find-title');
  const listId = nextId('dc-find-list');
  const findId = nextId('dc-find-field');
  const replaceId = nextId('dc-replace-field');

  const find = h('input', { type: 'text', class: 'oc-sdk oc-sdk-input dc-find-input', id: findId, 'aria-label': FIND_COPY.findLabel, placeholder: FIND_COPY.findLabel, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'data-find': 'find' });
  const replace = h('input', { type: 'text', class: 'oc-sdk oc-sdk-input dc-find-input', id: replaceId, 'aria-label': FIND_COPY.replaceLabel, placeholder: FIND_COPY.replaceLabel, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'data-find': 'replace' });
  const matchCase = btn({ label: FIND_COPY.matchCase, variant: 'outline', size: 'xs', pressed: false, onClick: () => handlers.onToggle('matchCase') });
  const wholeWord = btn({ label: FIND_COPY.wholeWord, variant: 'outline', size: 'xs', pressed: false, onClick: () => handlers.onToggle('wholeWord') });
  const scopeSelect = h('select', { class: 'oc-sdk oc-sdk-input dc-find-scope', 'aria-label': FIND_COPY.scopeLabel });
  const stepPrev = iconBtn({ icon: 'chevron', label: FIND_COPY.previous, size: 'sm', onClick: () => handlers.onStep(-1) });
  const stepNext = iconBtn({ icon: 'chevron', label: FIND_COPY.next, size: 'sm', onClick: () => handlers.onStep(1) });
  for (const handle of [stepPrev, stepNext]) {
    handle.title = handle === stepPrev ? FIND_COPY.previous : FIND_COPY.next;
    handle.classList.add('dc-find-step');
  }
  stepPrev.dataset.dir = 'up';
  const position = h('span', { class: 'dc-find-position', 'aria-hidden': 'true' });
  const close = iconBtn({ icon: 'close', label: FIND_COPY.close, size: 'sm', onClick: handlers.onClose });
  close.title = `${FIND_COPY.close} (Esc)`;
  close.classList.add('dc-find-close');
  const replaceOne = btn({ label: FIND_COPY.replaceOne, variant: 'outline', size: 'xs', onClick: handlers.onReplaceOne });
  replaceOne.el.classList.add('dc-find-one');
  const replaceAll = btn({ label: FIND_COPY.replaceAll, variant: 'default', size: 'xs', onClick: handlers.onReplaceAll });
  replaceAll.el.classList.add('dc-find-all');

  const live = h('p', { class: 'dc-find-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const lines = h('div', { class: 'dc-find-lines' });
  const note = h('p', { class: 'dc-find-note', hidden: true });
  const refusalText = h('p', { class: 'dc-find-refusal', role: 'alert' });
  const searchAgain = btn({ label: FIND_COPY.searchAgain, variant: 'outline', size: 'xs', onClick: handlers.onSearchAgain });
  const refusal = h('div', { class: 'dc-find-refusal-row', hidden: true }, refusalText, searchAgain.el);
  const statusHost = h('div', { class: 'dc-find-state' });
  const spacer = h('div', { class: 'dc-find-rows' });
  const list = h('div', { class: 'dc-find-list', id: listId, role: 'listbox', 'aria-label': FIND_COPY.results, tabindex: '0', 'aria-describedby': titleId }, spacer);

  const findRow = h('div', { class: 'dc-find-row' }, find, h('div', { class: 'dc-find-steps', role: 'group', 'aria-label': 'Step through matches' }, stepPrev, position, stepNext));
  const fields = h('div', { class: 'dc-find-fields' }, h('div', { class: 'dc-find-row' }, replace));
  const options = h('div', { class: 'dc-find-options', role: 'group', 'aria-label': 'Search options' }, matchCase.el, wholeWord.el, scopeSelect);
  const actions = h('div', { class: 'dc-find-actions' }, replaceOne.el, replaceAll.el);
  const head = h('div', { class: 'dc-find-head' }, h('h2', { class: 'dc-find-title', id: titleId }, FIND_COPY.title), close);
  // Three boxes that only matter on a short window (a phone on its side): the title, Close and the Find field stay at the top of the
  // controls, which sit beside the results. Everywhere else the two wrappers draw nothing of their own (`display: contents`).
  const topBox = h('div', { class: 'dc-find-top' }, head, findRow);
  const side = h('div', { class: 'dc-find-side' }, topBox, fields, options, actions, live, lines, note, refusal);
  const found = h('div', { class: 'dc-find-found' }, statusHost, list);
  const el = h('section', { class: 'dc-find', role: 'search', 'aria-labelledby': titleId }, side, found);

  let view: FindView | null = null;
  let lastWindow = '';
  let frame = 0;
  const rowPx = (): number => (view?.touch === true ? ROW_PX_TOUCH : ROW_PX);

  const itemIndexOfRow = new Map<number, number>();

  const rowEl = (row: ListRow, at: number, current: FindView): HTMLElement => {
    if (row.kind === 'group') {
      const text = h('span', { class: 'dc-find-group-name' }, row.title);
      const count = h('span', { class: 'dc-find-group-count' }, `${row.count.toLocaleString('en-US')}${row.locked > 0 ? ` · ${row.locked} locked` : ''}`);
      return h('div', { class: 'dc-find-group', role: 'presentation', 'aria-hidden': 'true', 'data-at': String(at) }, text, count);
    }
    const item: FindItem = row.item;
    const step = itemIndexOfRow.get(at) ?? -1;
    const context = item.kind === 'match' ? contextOf(item.text, item.match) : noteContextOf(item.note, current.query);
    const locked = item.kind === 'match' && item.match.locked;
    const words = h('span', { class: 'dc-find-words' }, h('span', { class: 'dc-find-before' }, context.before), h('mark', { class: 'dc-find-match' }, context.match), h('span', { class: 'dc-find-after' }, context.after));
    const badge = locked ? h('span', { class: 'dc-find-badge', title: item.kind === 'match' && item.drawing !== undefined ? 'Locked drawing' : 'In a locked part' }, icon('lock', 12)) : item.kind === 'note' && item.count > 1 ? h('span', { class: 'dc-find-badge dc-find-badge-count' }, `×${item.count}`) : null;
    return h(
      'div',
      {
        class: 'dc-find-item',
        role: 'option',
        id: `${listId}-${step}`,
        'aria-selected': String(step === current.current),
        'aria-label': itemName(item, context),
        'data-at': String(at),
        'data-step': String(step),
        'data-locked': String(locked),
      },
      words,
      badge,
    );
  };

  const indexRows = (rows: readonly ListRow[]): number => {
    itemIndexOfRow.clear();
    let step = 0;
    rows.forEach((row, at) => {
      if (row.kind === 'item') {
        itemIndexOfRow.set(at, step);
        step += 1;
      }
    });
    return step;
  };
  const rowOfStep = (step: number): number => {
    for (const [at, value] of itemIndexOfRow) if (value === step) return at;
    return -1;
  };

  const drawRows = (force: boolean): void => {
    if (view === null || view.status.kind !== 'results') return;
    const rows = view.status.rows;
    const window = windowOf(rows.length, list.scrollTop, list.clientHeight || 220, rowPx());
    const key = `${window.start}:${window.end}:${rows.length}:${view.current}`;
    if (!force && key === lastWindow) return;
    lastWindow = key;
    spacer.style.paddingTop = `${window.padTop}px`;
    spacer.style.paddingBottom = `${window.padBottom}px`;
    const out: HTMLElement[] = [];
    for (let at = window.start; at < window.end; at += 1) {
      const row = rows[at];
      if (row !== undefined) out.push(rowEl(row, at, view));
    }
    spacer.replaceChildren(...out);
    if (view.current >= 0) list.setAttribute('aria-activedescendant', `${listId}-${view.current}`);
    else list.removeAttribute('aria-activedescendant');
  };

  const revealCurrent = (): void => {
    if (view === null || view.current < 0) return;
    const at = rowOfStep(view.current);
    if (at < 0) return;
    // Show the header of its screen above it when it is the first row of the group.
    const top = scrollToReveal(at, list.scrollTop, list.clientHeight || 220, rowPx());
    if (top !== null) list.scrollTop = top;
    drawRows(true);
  };

  list.addEventListener('scroll', () => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      drawRows(false);
    });
  });
  scope.add(() => cancelAnimationFrame(frame));

  list.addEventListener('click', (event) => {
    const node = event.target instanceof Element ? event.target.closest<HTMLElement>('.dc-find-item') : null;
    if (node === null) return;
    const step = Number(node.dataset.step);
    if (Number.isInteger(step) && step >= 0) handlers.onPick(step);
  });
  list.addEventListener('keydown', (event) => {
    if (view === null) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      handlers.onStep(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' && view.current >= 0) {
      event.preventDefault();
      handlers.onPick(view.current);
    }
  });

  find.addEventListener('input', () => handlers.onFind(find.value));
  replace.addEventListener('input', () => handlers.onReplace(replace.value));
  find.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handlers.onStep(event.shiftKey ? -1 : 1);
    }
  });
  replace.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handlers.onReplaceOne();
    }
  });
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      handlers.onClose();
    }
  });
  scopeSelect.addEventListener('change', () => handlers.onScope(scopeSelect.value === 'screen' || scopeSelect.value === 'all' ? scopeSelect.value : 'wall'));

  const setState = (status: FindStatus): void => {
    if (status.kind === 'searching') statusHost.replaceChildren(loadingRow(FIND_COPY.searching));
    else if (status.kind === 'idle') statusHost.replaceChildren(h('p', { class: 'dc-find-empty' }, FIND_COPY.idle));
    else if (status.kind === 'problem') statusHost.replaceChildren(h('p', { class: 'dc-find-empty', 'data-tone': 'error' }, status.sentence));
    else if (status.kind === 'empty' || status.kind === 'none') statusHost.replaceChildren(h('p', { class: 'dc-find-empty' }, status.text));
    else if (status.kind === 'error') statusHost.replaceChildren(h('p', { class: 'dc-find-empty', role: 'alert', 'data-tone': 'error' }, status.text));
    else statusHost.replaceChildren();
  };

  const paint = (v: FindView): void => {
    const previous = view;
    view = v;
    if (find.value !== v.query.find) find.value = v.query.find;
    if (replace.value !== v.query.replace) replace.value = v.query.replace;
    matchCase.set({ pressed: v.query.matchCase });
    wholeWord.set({ pressed: v.query.wholeWord });
    const signature = `${v.scopes.join(',')}|${v.page}`;
    if (scopeSelect.dataset.sig !== signature) {
      scopeSelect.dataset.sig = signature;
      scopeSelect.replaceChildren(...v.scopes.map((one) => h('option', { value: one }, SCOPE_NAMES[one])));
    }
    scopeSelect.hidden = v.scopes.length === 0;
    if (v.scopes.length > 0) scopeSelect.value = v.scope;
    el.dataset.page = String(v.page);
    el.dataset.touch = String(v.touch);

    const results = v.status.kind === 'results';
    position.textContent = v.position;
    stepPrev.disabled = !results;
    stepNext.disabled = !results;

    replaceOne.set({ disabled: v.replaceOne.off !== null || v.replaceOne.busy || !results, loading: v.replaceOne.busy, title: v.replaceOne.off ?? 'Replace this match' });
    replaceAll.set({ label: v.replaceAll.label, disabled: v.replaceAll.off !== null || v.replaceAll.busy, loading: v.replaceAll.busy, title: v.replaceAll.off ?? 'Replace every match that isn’t in a locked part' });
    // The reason a button is off is also text on the card, for a finger and a screen reader (a title is neither).
    const wanted = !results ? null : (v.replaceAll.off ?? v.replaceOne.off);
    // The same sentence is already the card's note (a phone, an old version): not said twice. "Searching" is not a line either: it is over in
    // a moment, and a line that comes and goes would push the results down and back each time Replace refreshes the list.
    const offText = wanted !== null && (wanted === v.note?.text || wanted === FIND_COPY.searching) ? null : wanted;
    actions.dataset.off = wanted === null ? 'false' : 'true';

    live.textContent = [results ? v.count : '', v.result ?? ''].filter((text) => text !== '').join('. ');
    lines.replaceChildren(...v.lines.map((text) => h('p', { class: 'dc-find-line' }, text)), ...(offText === null ? [] : [h('p', { class: 'dc-find-line', 'data-tone': 'muted' }, offText)]));
    lines.hidden = lines.childElementCount === 0;
    note.hidden = v.note === null;
    note.textContent = v.note?.text ?? '';
    note.dataset.tone = v.note?.tone ?? 'muted';
    refusal.hidden = v.refusal === null;
    refusalText.textContent = v.refusal?.text ?? '';
    searchAgain.el.hidden = v.refusal?.stale !== true;

    setState(v.status);
    list.hidden = !results;
    if (v.status.kind === 'results') {
      const rows = v.status.rows;
      const steps = indexRows(rows);
      list.setAttribute('aria-label', `${FIND_COPY.results}, ${steps.toLocaleString('en-US')}`);
      const sameRows = previous !== null && previous.status.kind === 'results' && previous.status.rows === rows;
      if (!sameRows) {
        lastWindow = '';
        list.scrollTop = 0;
      }
      drawRows(true);
      if (previous === null || previous.current !== v.current || !sameRows) revealCurrent();
    } else {
      lastWindow = '';
      itemIndexOfRow.clear();
      spacer.replaceChildren();
      spacer.style.paddingTop = '0px';
      spacer.style.paddingBottom = '0px';
    }
  };

  return {
    el,
    paint,
    focus: () => {
      find.focus();
      find.select();
    },
    hasFocus: () => el.contains(document.activeElement),
    dispose: () => {
      scope.dispose();
      el.remove();
    },
  };
};
