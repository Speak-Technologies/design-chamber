// The filters of a data page (documentation/specs/phase-4-data.md "Filters and their rules"; technical AD-D12): the
// chips under the header, one per filter the page declares (and one for each bar the user clicked), what each opens, and
// the state behind them.
//
// A chip shows what its filter is set to. On the full-screen page it opens a small popover; on the rail and the phone a
// "Filters (2)" button and each chip open a bottom sheet with 44 px rows. A pick applies at once: `onChange` asks the
// service for the numbers again, and the old drawing stays until the new one is in. Reset is one click and shows only
// when something the agent did not set narrows the page.
//
// State: the user's values are kept in the host's storage as `data-view:<surface>:<slug>` (`{ filters, ... }`: the keys
// that are not ours are kept as they were), never in the page. Clicks on bars are for this visit only. A filter whose
// column or value left the data is a chip that says "No longer available" with a clear; a value the service refuses
// shows its sentence on the chip. Every word is data or ours and is drawn with textContent.

import type { DataResultsResponse } from '../../shared/api.ts';
import type { FilterValue, TraceRef } from '../../shared/data/types.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { openPopover, btn } from '../components/kit.ts';
import {
  bodyClicks,
  bodyFilters,
  chipsInUse,
  chipsOf,
  clearClick,
  clearValue,
  clickTargets,
  columnIndexOf,
  dropValue,
  effectiveValue,
  emptyState,
  filterDefsOf,
  filtersButtonLabel,
  filtersSentence,
  isEmptyValue,
  isNarrowed,
  optionsFor,
  readStoredFilters,
  setValue,
  storedWithFilters,
  targetIsOn,
  targetMenuLabel,
  toggleTarget,
  type ClickTarget,
  type ColumnIndex,
  type FilterChip,
  type FilterDef,
  type FilterOptions,
  type FilterState,
} from '../model/data-filters-model.ts';
import type { DataLayout } from '../model/data-view-model.ts';
import { buildEditor, hasValue, openFiltersSheet, type Editor, type EditorDeps, type FiltersSheet } from './filters-sheet.ts';

export type FiltersDeps = {
  /** The view's root: popovers and sheets are mounted in it. */
  host: HTMLElement;
  layout: DataLayout;
  /** What the host kept for this page (`data-view:<surface>:<slug>`). */
  stored: Promise<unknown>;
  /** Change what the host keeps, after it was read: the view's own keys in it stay. */
  keep: (change: (now: unknown) => Record<string, unknown>) => void;
  /** Say it to a screen reader, even when it is the last thing said. */
  say: (text: string) => void;
  /** The filters changed: ask for the numbers again. */
  onChange: () => void;
};

export type Filters = {
  el: HTMLElement;
  /** The stored filters are read: ask for the numbers after this. */
  ready: Promise<void>;
  setDefinition: (definition: unknown) => void;
  /** What the last answer said: the values to pick from and the values the service refused. */
  setAnswer: (answer: Pick<DataResultsResponse, 'filterOptions' | 'rejected'>) => void;
  /** The `filters` of a query, a trace and a rows request. */
  body: () => Record<string, FilterValue>;
  /** The clicks of a query. */
  clicks: () => { column: string; value: string }[];
  /** "Filtered by Region: EU." or ''. */
  sentence: () => string;
  /** Bars the user clicked narrow the page (a trace and the rows don't know them yet). */
  clicked: () => boolean;
  reset: () => void;
  targetsOf: (ref: TraceRef, shown: string) => ClickTarget[];
  isOn: (target: ClickTarget) => boolean;
  toggle: (target: ClickTarget) => void;
  menuLabel: (target: ClickTarget) => string;
  chips: () => readonly FilterChip[];
  dispose: () => void;
};

const todayLocal = (): { y: number; m: number; d: number } => {
  const now = new Date();
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
};

export const mountFilters = (deps: FiltersDeps): Filters => {
  const compact = deps.layout !== 'page';
  let defs: FilterDef[] = [];
  let columns: ColumnIndex = new Map();
  let state: FilterState = emptyState();
  let options: FilterOptions = {};
  let rejected: Record<string, string> = {};
  /** The user changed a filter before the kept ones were read: theirs stay. */
  let touched = false;
  let disposed = false;
  let current: { close: () => void; sync: () => void } | null = null;
  let chips: FilterChip[] = [];
  let definitionNow: unknown = null;

  const list = h('ul', { class: 'dc-data-fchips' });
  const el = h('div', { class: 'dc-data-filters', role: 'group', 'aria-label': 'Filters on this page', hidden: true }, list);
  const items = new Map<string, HTMLLIElement>();

  const narrowed = (): boolean => isNarrowed(defs, state);
  const defOf = (id: string): FilterDef | undefined => defs.find((d) => d.id === id);

  // ---------------------------------------------------------------- state

  const persist = (): void => {
    const { values } = state;
    deps.keep((now) => storedWithFilters(now, values));
  };
  const compute = (): void => {
    chips = chipsOf({ defs, state, columns, options, rejected, today: todayLocal() });
  };
  /** Something changed that narrows the page: keep it, show it, say it, ask again. */
  const changed = (): void => {
    touched = true;
    persist();
    compute();
    render();
    current?.sync();
    const said = filtersSentence(chips);
    deps.say(said === '' ? 'No filters on.' : said);
    deps.onChange();
  };

  const apply = (def: FilterDef, value: FilterValue): void => {
    delete rejected[def.id];
    const wanted = isEmptyValue(value);
    // "All" on a filter the agent gave no default is just the default again.
    state = wanted ? (isEmptyValue(def.default) ? dropValue(state, def.id) : clearValue(state, def)) : setValue(state, def.id, value);
    changed();
  };
  const clearChip = (chip: FilterChip): void => {
    if (chip.kind === 'click') {
      state = clearClick(state, chip.key.slice(2));
      changed();
      return;
    }
    const def = defOf(chip.id);
    delete rejected[chip.id];
    if (def === undefined || chip.kind === 'gone') state = dropValue(state, chip.id);
    else state = isEmptyValue(def.default) ? dropValue(state, def.id) : clearValue(state, def);
    changed();
  };
  const reset = (): void => {
    state = emptyState();
    rejected = {};
    changed();
    deps.say('Filters reset.');
  };

  // ---------------------------------------------------------------- the editors

  /** Focus after a sheet closes: what opened it, or the Filters button when that chip went away with its value. */
  const giveFocusBack = (anchor: HTMLElement): void => {
    (anchor.isConnected ? anchor : (filtersLi?.querySelector('button') ?? null))?.focus({ preventScroll: true });
  };

  const editorDeps = (def: FilterDef, done: () => void): EditorDeps => ({
    def,
    value: () => effectiveValue(def, state),
    options: () => optionsFor(def, options),
    today: todayLocal,
    onApply: (value) => apply(def, value),
    onPicked: done,
  });

  const openOne = (def: FilterDef, anchor: HTMLButtonElement): void => {
    current?.close();
    if (compact) {
      const sheet: FiltersSheet = openFiltersSheet({
        host: deps.host,
        only: def.id,
        defs: () => defs,
        chips: () => chips,
        editorDeps: (d, close) => editorDeps(d, close),
        onReset: reset,
        canReset: narrowed,
        onClose: () => {
          current = null;
          anchor.setAttribute('aria-expanded', 'false');
          giveFocusBack(anchor);
        },
      });
      anchor.setAttribute('aria-expanded', 'true');
      current = sheet;
      return;
    }
    let editor: Editor | null = null;
    const pop = openPopover(deps.host, anchor, {
      title: def.label,
      onClose: () => {
        editor?.dispose();
        current = null;
      },
    });
    pop.el.classList.add('dc-data-fpop');
    const note = h('p', { class: 'dc-data-ed-note', role: 'status', hidden: true });
    editor = buildEditor(editorDeps(def, () => pop.close()));
    const clear = btn({ label: 'Clear', variant: 'ghost', size: 'sm', onClick: () => apply(def, def.kind === 'multi' ? [] : def.kind === 'date-range' ? {} : '') });
    const done = btn({ label: 'Done', variant: 'default', emphasis: 'primary', size: 'sm', onClick: () => pop.close() });
    pop.body.append(note, editor.el);
    pop.foot.append(clear.el, done.el);
    const sync = (): void => {
      editor?.sync();
      const chip = chips.find((c) => c.id === def.id && c.kind !== 'click');
      note.hidden = chip?.note == null;
      note.textContent = chip?.note ?? '';
      clear.el.hidden = !hasValue(effectiveValue(def, state)) && chip?.canClear !== true;
      pop.reposition();
    };
    current = { close: () => pop.close(false), sync };
    sync();
    queueMicrotask(() => editor?.focus());
  };

  const openAll = (anchor: HTMLButtonElement): void => {
    current?.close();
    const sheet = openFiltersSheet({
      host: deps.host,
      only: null,
      defs: () => defs,
      chips: () => chips,
      editorDeps: (d, close) => editorDeps(d, close),
      onReset: reset,
      canReset: narrowed,
      onClose: () => {
        current = null;
        anchor.setAttribute('aria-expanded', 'false');
        giveFocusBack(anchor);
      },
    });
    anchor.setAttribute('aria-expanded', 'true');
    current = sheet;
  };

  // ---------------------------------------------------------------- drawing the chips

  const chipEl = (chip: FilterChip): HTMLLIElement => {
    const li = h('li', { class: 'dc-data-fchip', 'data-key': chip.key, 'data-new': 'true' });
    li.addEventListener('animationend', () => li.removeAttribute('data-new'), { once: true });
    // Without an animation (reduced motion) there is no animationend: the mark comes off on its own.
    setTimeout(() => li.removeAttribute('data-new'), 400);
    return li;
  };

  const paintChip = (li: HTMLLIElement, chip: FilterChip): void => {
    li.dataset.kind = chip.kind;
    li.dataset.active = String(chip.active);
    li.dataset.tone = chip.tone;
    // The button is built once and its words change in place, so focus and an open popover stay where they are.
    let main = li.querySelector<HTMLElement>('.dc-data-fchip-main');
    if (main === null || (main instanceof HTMLButtonElement) !== chip.editable) {
      let next: HTMLElement;
      if (chip.editable) {
        const button = h('button', { type: 'button', class: 'dc-data-fchip-main', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
        button.addEventListener('click', () => {
          const now = chips.find((c) => c.key === li.dataset.key);
          const def = now === undefined ? undefined : defOf(now.id);
          if (button.getAttribute('aria-expanded') === 'true') current?.close();
          else if (def !== undefined) openOne(def, button);
        });
        next = button;
      } else next = h('span', { class: 'dc-data-fchip-main' });
      next.append(h('span', { class: 'dc-data-fchip-label' }), h('span', { class: 'dc-data-fchip-value' }), ...(chip.editable && !compact ? [icon('chevron', 12)] : []));
      if (main === null) li.prepend(next);
      else main.replaceWith(next);
      main = next;
    }
    const [label, value] = [main.querySelector('.dc-data-fchip-label'), main.querySelector('.dc-data-fchip-value')];
    if (label !== null && label.textContent !== chip.label) label.textContent = chip.label;
    if (value !== null && value.textContent !== chip.text) value.textContent = chip.text;
    main.title = chip.note ?? chip.name;
    if (chip.editable) main.setAttribute('aria-label', chip.name);
    const clearButton = li.querySelector<HTMLButtonElement>('.dc-data-fchip-clear');
    if (chip.canClear) {
      const name = chip.kind === 'gone' ? `Clear ${chip.label}` : `Clear the ${chip.label} filter`;
      if (clearButton === null) {
        const next = h('button', { type: 'button', class: 'dc-data-fchip-clear', 'aria-label': name, title: name }, icon('close', 12));
        next.addEventListener('click', () => {
          const now = chips.find((c) => c.key === li.dataset.key);
          if (now !== undefined) clearChip(now);
        });
        li.append(next);
      } else {
        clearButton.setAttribute('aria-label', name);
        clearButton.title = name;
      }
    } else clearButton?.remove();
  };

  /** The Filters button of a narrow rail and the Reset chip. */
  let filtersLi: HTMLLIElement | null = null;
  let resetLi: HTMLLIElement | null = null;
  const ensureButtons = (): void => {
    if (compact && filtersLi === null) {
      const button = h('button', { type: 'button', class: 'dc-data-fchip-main dc-data-filters-btn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, icon('tune', 14), h('span', { class: 'dc-data-filters-btn-text' }, 'Filters'));
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-expanded') === 'true') current?.close();
        else openAll(button);
      });
      filtersLi = h('li', { class: 'dc-data-fchip', 'data-kind': 'button', 'data-active': 'false' }, button);
    }
    if (resetLi === null) {
      const button = h('button', { type: 'button', class: 'dc-data-fchip-main dc-data-fchip-reset' }, icon('reset', 14), h('span', null, 'Reset filters'));
      button.addEventListener('click', reset);
      resetLi = h('li', { class: 'dc-data-fchip', 'data-kind': 'reset', 'data-active': 'false' }, button);
    }
  };

  const render = (): void => {
    if (disposed) return;
    ensureButtons();
    const doc = el.ownerDocument;
    const hadFocus = el.contains(doc.activeElement);
    const on = defs.length > 0 || chips.length > 0;
    el.hidden = !on;
    const wanted: HTMLLIElement[] = [];
    if (filtersLi !== null) {
      const label = filtersButtonLabel(chips);
      const button = filtersLi.querySelector('button');
      const text = filtersLi.querySelector('.dc-data-filters-btn-text');
      if (text !== null) text.textContent = label.text;
      button?.setAttribute('aria-label', label.name);
      filtersLi.dataset.active = String(chips.some((c) => c.active && c.kind !== 'gone'));
      filtersLi.hidden = defs.length === 0;
      wanted.push(filtersLi);
    }
    const seen = new Set<string>();
    for (const chip of compact ? chipsInUse(chips) : chips) {
      seen.add(chip.key);
      let li = items.get(chip.key);
      if (li === undefined) {
        li = chipEl(chip);
        items.set(chip.key, li);
      }
      paintChip(li, chip);
      wanted.push(li);
    }
    for (const [key, li] of items) {
      if (seen.has(key)) continue;
      li.remove();
      items.delete(key);
    }
    if (resetLi !== null) {
      resetLi.hidden = !narrowed();
      wanted.push(resetLi);
    }
    wanted.forEach((li, i) => {
      if (list.children[i] !== li) list.insertBefore(li, list.children[i] ?? null);
    });
    // A chip that held the focus went away (its clear was pressed): focus goes to the next one, never to the page's top.
    if (hadFocus && !el.contains(doc.activeElement)) {
      const next = list.querySelector<HTMLElement>('.dc-data-fchip:not([hidden]) .dc-data-fchip-main:is(button)') ?? null;
      next?.focus({ preventScroll: true });
    }
  };

  // ---------------------------------------------------------------- the page tells us

  const ready = deps.stored.then((raw) => {
    if (disposed || touched) return;
    state = { values: readStoredFilters(raw), clicks: [] };
    compute();
    render();
  });

  return {
    el,
    ready,
    setDefinition: (definition) => {
      definitionNow = definition;
      defs = filterDefsOf(definition);
      columns = columnIndexOf(definition);
      compute();
      render();
      current?.sync();
    },
    setAnswer: (answer) => {
      if (answer.filterOptions !== undefined && typeof answer.filterOptions === 'object') options = { ...options, ...answer.filterOptions };
      const refused: Record<string, string> = {};
      for (const one of Array.isArray(answer.rejected) ? answer.rejected : []) if (typeof one?.filter === 'string' && typeof one.message === 'string') refused[one.filter] = one.message;
      rejected = refused;
      compute();
      render();
      current?.sync();
    },
    body: () => bodyFilters(defs, state, columns),
    clicks: () => bodyClicks(state),
    sentence: () => filtersSentence(chips),
    clicked: () => state.clicks.length > 0,
    reset,
    targetsOf: (ref, shown) => clickTargets(definitionNow, ref, shown, columns),
    isOn: (target) => targetIsOn(defs, state, target),
    toggle: (target) => {
      state = toggleTarget(defs, state, target);
      changed();
    },
    menuLabel: (target) => targetMenuLabel(defs, state, target),
    chips: () => chips,
    dispose: () => {
      disposed = true;
      current?.close();
    },
  };
};
