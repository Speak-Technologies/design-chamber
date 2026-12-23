// The filters of a data page (documentation/specs/phase-4-data.md "Filters and their rules"; technical AD-D12): the
// chips under the header, one per filter the page declares (and one for each bar the user clicked), what each opens, and
// the state behind them.
//
// A chip shows what its filter is set to. On the full-screen page it opens a small popover; on the rail and the phone a
// "Filters (2)" button and each chip open a bottom sheet with 44 px rows. A pick applies at once: `onChange` asks the
// service for the numbers again, and the old drawing stays until the new one is in. Reset is one click and shows only
// when something the agent did not set narrows the page.
//
// A filter that asks the source (T18) changes nothing by itself: the chip says "not applied" and Apply and refresh sends
// its value to the source. Otherwise the chip says what the rows on the page were loaded with (`loadedWith`, from the signed
// record), so the rail and the full page say the same whoever asked.
//
// State: the user's values are kept in the host's storage as `data-view:<surface>:<slug>` (`{ filters, ... }`: the keys
// that are not ours are kept as they were), never in the page. Clicks on bars are for this visit only. A filter whose
// column or value left the data is a chip that says "No longer available" with a clear; a value the service refuses
// shows its sentence on the chip. Every word is data or ours and is drawn with textContent.

import type { DataPageResponse, DataResultsResponse } from '../../shared/api.ts';
import type { FilterValue, TraceRef } from '../../shared/data/types.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { openPopover, btn } from '../components/kit.ts';
import {
  ASK_AGENT,
  ASK_APPLY,
  ASK_NOTE,
  ASK_PENDING,
  ASK_RUNNING,
  ASK_UNKNOWN,
  askedParam,
  asksOther,
  filterValueOf,
  loadedParam,
  paramTypeOf,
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
import { RUN_OVER } from '../model/data-sources-model.ts';
import type { DataLayout } from '../model/data-view-model.ts';
import { buildEditor, hasValue, openFiltersSheet, type Editor, type EditorDeps, type FiltersSheet, setMain } from './filters-sheet.ts';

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
  /** Apply and refresh: send these values to the source. Answers the run that started, or why none did. */
  onApplySource: (dataset: string, params: Record<string, string | number>) => Promise<{ run: string | null; message: string | null }>;
};

export type Filters = {
  el: HTMLElement;
  /** The stored filters are read: ask for the numbers after this. */
  ready: Promise<void>;
  setDefinition: (definition: unknown) => void;
  /** Every read of the page: what each source's rows were loaded with, and how the runs started here went. */
  setSource: (page: Pick<DataPageResponse, 'datasets' | 'runs'>) => void;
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
  /** Filters that ask the source: the ones the user changed, and the run each sent value went with while it goes. */
  const sent = new Map<string, { run: string; value: string }>();
  const picked = new Set<string>();
  const pending = new Set<string>();
  let pageNow: Pick<DataPageResponse, 'datasets' | 'runs'> | null = null;
  let sending = false;
  let askError: string | null = null;
  /** Runs started here that no read of the page has shown yet: not being in one says nothing. */
  const unread = new Set<string>();

  const list = h('ul', { class: 'dc-data-fchips' });
  const el = h('div', { class: 'dc-data-filters', role: 'group', 'aria-label': 'Filters on this page', hidden: true }, list);
  const items = new Map<string, HTMLLIElement>();

  const narrowed = (): boolean => isNarrowed(defs, state);
  const defOf = (id: string): FilterDef | undefined => defs.find((d) => d.id === id);

  // ---------------------------------------------------------------- state

  const persist = (): void => {
    const values = Object.fromEntries(Object.entries(state.values).filter(([id]) => defOf(id)?.asks == null));
    deps.keep((now) => storedWithFilters(now, values));
  };
  const loadedOf = (def: FilterDef): ReturnType<typeof loadedParam> => loadedParam(def, pageNow?.datasets ?? []);
  const typeOf = (def: FilterDef): string | undefined => paramTypeOf(definitionNow, def.asks?.dataset ?? '', def.asks?.param ?? '').type;
  const otherRows = (def: FilterDef): boolean => asksOther(def, effectiveValue(def, state), loadedOf(def).value, typeOf(def));
  const running = (): boolean => sending || sent.size > 0;
  const compute = (): void => {
    for (const def of defs) {
      if (def.asks === null) continue;
      // A pick that ended up at what the page has is no pick any more.
      if (picked.has(def.id) && !sent.has(def.id) && !otherRows(def)) picked.delete(def.id);
      if (picked.has(def.id)) continue;
      // Otherwise the chip says what the rows were loaded with, whoever asked for them and wherever.
      const loaded = loadedOf(def).value;
      state = loaded === undefined ? dropValue(state, def.id) : setValue(state, def.id, filterValueOf(def, loaded, effectiveValue(def, state), typeOf(def)));
    }
    chips = chipsOf({ defs, state, columns, options, rejected, today: todayLocal() });
    pending.clear();
    chips = chips.map((chip) => {
      const def = chip.kind === 'click' ? undefined : defOf(chip.id);
      if (def === undefined || def.asks === null || chip.kind === 'gone') return chip;
      const busy = sent.get(def.id)?.value === JSON.stringify(effectiveValue(def, state));
      const waits = !busy && otherRows(def);
      if (waits || busy) pending.add(def.id);
      const mark = busy ? ' (refreshing)' : waits ? ' (not applied)' : '';
      const note = waits ? ASK_PENDING : loadedOf(def).known ? ASK_NOTE : ASK_UNKNOWN;
      return { ...chip, text: `${chip.text}${mark}`, name: `${chip.name}${mark}`, note: chip.note ?? note };
    });
  };
  const said = (): string => filtersSentence(chips.filter((chip) => !pending.has(chip.id)));
  /** Something changed that narrows the page: keep it, show it, say it, ask again. */
  const changed = (): void => {
    touched = true;
    persist();
    compute();
    render();
    current?.sync();
    const words = said();
    deps.say(!running() && pending.size > 0 ? ASK_PENDING : words === '' ? 'No filters on.' : words);
    deps.onChange();
  };

  const apply = (def: FilterDef, value: FilterValue): void => {
    delete rejected[def.id];
    if (def.asks !== null) {
      picked.add(def.id);
      askError = null;
    }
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
    if (def?.asks != null) picked.add(def.id);
    if (def === undefined || chip.kind === 'gone') state = dropValue(state, chip.id);
    else state = isEmptyValue(def.default) ? dropValue(state, def.id) : clearValue(state, def);
    changed();
  };
  const reset = (): void => {
    for (const def of defs) if (def.asks !== null) picked.add(def.id);
    askError = null;
    state = emptyState();
    rejected = {};
    changed();
    deps.say('Filters reset.');
  };

  // ---------------------------------------------------------------- asking the source

  const draw = (): void => {
    if (disposed) return;
    compute();
    render();
    current?.sync();
  };
  const applySource = async (): Promise<void> => {
    if (running() || pending.size === 0) return;
    const datasets = new Set(defs.filter((def) => pending.has(def.id)).map((def) => def.asks?.dataset ?? ''));
    askError = null;
    sending = true;
    draw();
    for (const dataset of datasets) {
      // Every filter of this source goes along: a value left out would fall back to its default.
      const own = defs.filter((def) => def.asks?.dataset === dataset);
      const params: Record<string, string | number> = {};
      for (const def of own) {
        const name = def.asks?.param ?? '';
        const answer = askedParam(effectiveValue(def, state), paramTypeOf(definitionNow, dataset, name).type);
        if (!answer.ok) askError = `${def.label}: ${answer.message}`;
        else if (answer.param !== undefined) params[name] = answer.param;
      }
      if (askError !== null) break;
      const result = await deps.onApplySource(dataset, params);
      if (disposed) return;
      if (result.run === null) {
        askError = result.message;
        continue;
      }
      unread.add(result.run);
      for (const def of own) {
        picked.add(def.id);
        sent.set(def.id, { run: result.run, value: JSON.stringify(effectiveValue(def, state)) });
      }
    }
    sending = false;
    draw();
    deps.say(askError ?? (running() ? 'Asking the source.' : 'Applied.'));
  };
  /** Lets go of a run that is over: the chips follow the rows again, or the pick stays for another press. */
  const settleSent = (): void => {
    const page = pageNow;
    if (page === null) return;
    for (const [id, one] of sent) {
      const dataset = defOf(id)?.asks?.dataset;
      const entry = page.runs.find((run) => run.id === one.run)?.datasets.find((each) => each.id === dataset);
      if (entry !== undefined) unread.delete(one.run);
      else if (unread.has(one.run)) continue;
      if (entry !== undefined && !RUN_OVER.has(entry.state)) continue;
      sent.delete(id);
      if (entry?.state === 'done') picked.delete(id);
      else if (entry?.state === 'failed' || entry?.state === 'held') askError = entry.message;
    }
  };

  const applyLabel = (): string => (running() ? ASK_RUNNING : ASK_APPLY);
  const applyWaits = (): boolean => pending.size > 0 || running();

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
        apply: { waits: applyWaits, busy: running, label: applyLabel, run: () => void applySource() },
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
    const send = btn({ label: ASK_APPLY, variant: 'default', emphasis: 'primary', size: 'sm', onClick: () => void applySource() });
    pop.foot.append(clear.el, ...(def.asks === null ? [] : [send.el]), done.el);
    const sync = (): void => {
      editor?.sync();
      const chip = chips.find((c) => c.id === def.id && c.kind !== 'click');
      note.hidden = chip?.note == null;
      note.textContent = chip?.note ?? '';
      note.dataset.tone = chip?.note === ASK_NOTE || chip?.note === ASK_UNKNOWN ? 'info' : 'warning';
      clear.el.hidden = !hasValue(effectiveValue(def, state)) && chip?.canClear !== true;
      if (def.asks !== null) {
        send.el.hidden = !applyWaits();
        send.set({ disabled: running(), label: applyLabel() });
        setMain(done.el, send.el.hidden);
      }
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
      apply: { waits: applyWaits, busy: running, label: applyLabel, run: () => void applySource() },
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
  let applyLi: HTMLLIElement | null = null;
  const applyButton = btn({ label: ASK_APPLY, variant: 'default', emphasis: 'primary', size: compact ? 'default' : 'sm', icon: 'reset', onClick: () => void applySource() });
  const applyNote = h('p', { class: 'dc-data-ask-note', role: 'status' });
  const paintApply = (): void => {
    applyLi ??= h('li', { class: 'dc-data-ask', 'data-kind': 'apply' }, applyButton.el, applyNote);
    applyLi.hidden = !applyWaits() && askError === null;
    applyButton.el.hidden = !applyWaits();
    applyButton.set({ disabled: running(), loading: running(), label: applyLabel() });
    const agent = defs.some((def) => def.asks !== null && (pending.has(def.id) || sent.has(def.id)) && paramTypeOf(definitionNow, def.asks.dataset, def.asks.param).agent);
    const words = askError ?? (running() ? 'The numbers stay as they are until the new rows arrive.' : `Nothing changes until you press it.${agent ? ` ${ASK_AGENT}` : ''}`);
    if (applyNote.textContent !== words) applyNote.textContent = words;
    applyNote.dataset.tone = askError === null ? 'info' : 'error';
  };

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
    paintApply();
    if (applyLi !== null) wanted.push(applyLi);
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
    setSource: (page) => {
      pageNow = page;
      settleSent();
      draw();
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
    body: () => bodyFilters(defs.filter((def) => def.asks === null), state, columns),
    clicks: () => bodyClicks(state),
    sentence: said,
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
