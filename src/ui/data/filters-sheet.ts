// What one filter's chip opens (documentation/specs/phase-4-data.md "Filters and their rules", technical AD-D12): the
// editor for its kind (a list to pick one or several values from, a date range with its quick ranges, a search box)
// and, on the rail and the phone, the bottom sheet that holds one editor or all of them with 44 px rows. The editor is
// the same on the page's popover. It applies on choice: each pick calls `onApply` (the view asks again), and it says in
// words why a value was not sent. With all of them in one sheet, each filter is a field that says its value and folds open
// in place, one at a time, so the sheet stays short on a phone. Every word is data or ours and is drawn with textContent.
//
// Keys: arrows, Home and End move between the values; Space or Enter picks; Escape closes (the popover and the sheet
// give focus back to the chip); Enter in the search box applies at once and closes.

import type { FilterValue } from '../../shared/data/types.ts';
import { h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, openSheet, type SheetHandle } from '../components/kit.ts';
import { foldBlock } from '../components/motion.ts';
import {
  ASK_NOTE,
  ASK_UNKNOWN,
  checkRange,
  checkSearch,
  FILTER_GONE_NOTE,
  isEmptyValue,
  PRESET_LABEL,
  presetRange,
  toggleIn,
  type FilterChip,
  type FilterDef,
} from '../model/data-filters-model.ts';

/** A list longer than this gets a box to find a value in. */
export const FIND_FROM = 10;
/** How long typing waits before a search applies. */
const SEARCH_WAIT_MS = 300;

export type EditorDeps = {
  def: FilterDef;
  /** What the filter is set to now (null: All). */
  value: () => FilterValue | null;
  /** The values a select or multi offers, and how many more there are than are listed. */
  options: () => { values: string[]; more: number };
  today: () => { y: number; m: number; d: number };
  /** Apply a value; an empty one (`''`, `[]`, `{}`) is All. */
  onApply: (value: FilterValue) => void;
  /** The pick is done: a one-value choice or Enter in the search box. */
  onPicked: () => void;
};

export type Editor = {
  el: HTMLElement;
  /** The first control, or the chosen value. */
  focus: () => void;
  /** The filter changed from outside (Reset, a clear, a new answer): show it. */
  sync: () => void;
  dispose: () => void;
};

const moveKey = (key: string, index: number, count: number): number | null => {
  if (count === 0) return null;
  if (key === 'ArrowDown' || key === 'ArrowRight') return Math.min(count - 1, index + 1);
  if (key === 'ArrowUp' || key === 'ArrowLeft') return Math.max(0, index - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
};

/** Arrow keys move focus among `items`; the handler returns false for a key it leaves alone. */
const arrows = (host: HTMLElement, items: () => HTMLElement[]): void => {
  host.addEventListener('keydown', (event) => {
    const list = items();
    const index = list.findIndex((node) => node === event.target);
    if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = moveKey(event.key, index, list.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    list[next]?.focus();
  });
};

const moreLine = (more: number): HTMLElement | null => (more > 0 ? h('p', { class: 'dc-data-ed-more' }, `${more.toLocaleString('en-US')} more ${more === 1 ? 'value isn’t' : 'values aren’t'} listed.`) : null);

// ---------------------------------------------------------------- one value, or several

const listEditor = (deps: EditorDeps): Editor => {
  const { def } = deps;
  const multi = def.kind === 'multi';
  const root = h('div', { class: 'dc-data-ed', 'data-kind': def.kind });
  const find = h('input', { type: 'search', class: 'oc-sdk oc-sdk-input dc-data-ed-find', placeholder: 'Find a value', 'aria-label': `Find a value in ${def.label}`, autocomplete: 'off', spellcheck: 'false' });
  const list = h('div', { class: 'dc-data-ed-list', role: multi ? 'group' : 'listbox', 'aria-label': def.label });
  const foot = h('div', { class: 'dc-data-ed-foot' });
  const count = h('p', { class: 'dc-data-ed-count', 'aria-live': 'polite' });
  let built = '';
  let rows: { value: string | null; el: HTMLElement; input: HTMLInputElement | null }[] = [];

  const chosen = (): string[] => {
    const value = deps.value();
    return typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  };

  const paint = (): void => {
    const on = new Set(chosen());
    for (const row of rows) {
      const selected = row.value === null ? on.size === 0 : on.has(row.value);
      row.el.dataset.selected = String(selected);
      if (row.input !== null) row.input.checked = selected;
      else row.el.setAttribute('aria-selected', String(selected));
    }
    if (!multi) {
      const stop = rows.find((r) => r.el.dataset.selected === 'true') ?? rows[0];
      for (const row of rows) row.el.tabIndex = row === stop ? 0 : -1;
    }
    const total = deps.options();
    if (multi) count.textContent = `${on.size} of ${total.values.length + total.more} selected`;
  };

  const rebuild = (): void => {
    const options = deps.options();
    const key = JSON.stringify([options.values, options.more]);
    if (key === built) return;
    built = key;
    rows = [];
    const nodes: HTMLElement[] = [];
    if (!multi) {
      const all = h('button', { type: 'button', class: 'dc-data-ed-row', role: 'option', 'aria-selected': 'false', tabindex: '-1' }, h('span', { class: 'dc-data-ed-tick', 'aria-hidden': 'true' }), h('span', { class: 'dc-data-ed-text' }, 'All'));
      all.addEventListener('click', () => {
        deps.onApply('');
        deps.onPicked();
      });
      rows.push({ value: null, el: all, input: null });
      nodes.push(all);
    }
    for (const value of options.values) {
      if (multi) {
        const input = h('input', { type: 'checkbox', class: 'dc-data-ed-box' });
        const el = h('label', { class: 'dc-data-ed-row', 'data-value': '' }, input, h('span', { class: 'dc-data-ed-text' }, value));
        input.addEventListener('change', () => deps.onApply(toggleIn(chosen(), value)));
        rows.push({ value, el, input });
        nodes.push(el);
      } else {
        const el = h('button', { type: 'button', class: 'dc-data-ed-row', role: 'option', 'aria-selected': 'false', tabindex: '-1' }, h('span', { class: 'dc-data-ed-tick', 'aria-hidden': 'true' }), h('span', { class: 'dc-data-ed-text' }, value));
        el.addEventListener('click', () => {
          deps.onApply(value);
          deps.onPicked();
        });
        rows.push({ value, el, input: null });
        nodes.push(el);
      }
    }
    list.replaceChildren(...nodes);
    foot.replaceChildren(...(moreLine(options.more) ? [moreLine(options.more) as HTMLElement] : []));
    find.hidden = options.values.length <= FIND_FROM;
    if (options.values.length === 0) list.replaceChildren(h('p', { class: 'dc-data-ed-more' }, 'No values to pick from yet.'));
    paint();
  };

  find.addEventListener('input', () => {
    const needle = find.value.trim().toLowerCase();
    for (const row of rows) row.el.hidden = row.value !== null && needle !== '' && !row.value.toLowerCase().includes(needle);
  });
  const focusable = (): HTMLElement[] => rows.filter((r) => !r.el.hidden).map((r) => r.input ?? r.el);
  arrows(list, focusable);
  find.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusable()[0]?.focus();
    }
  });
  root.append(find, list, ...(multi ? [count] : []), foot);
  rebuild();
  return {
    el: root,
    // The chosen value, else the first (a list with a Find box starts on the box, so typing narrows it).
    focus: () => {
      if (!find.hidden && chosen().length === 0) {
        find.focus();
        return;
      }
      const target = rows.find((r) => r.el.dataset.selected === 'true' && r.value !== null && !r.el.hidden) ?? rows.find((r) => !r.el.hidden);
      (target?.input ?? target?.el)?.focus();
    },
    sync: () => {
      rebuild();
      paint();
    },
    dispose: () => undefined,
  };
};

// ---------------------------------------------------------------- dates

const dateEditor = (deps: EditorDeps): Editor => {
  const { def } = deps;
  const root = h('div', { class: 'dc-data-ed', 'data-kind': 'date-range' });
  const fromId = nextId('dc-data-from');
  const toId = nextId('dc-data-to');
  const from = h('input', { type: 'date', class: 'oc-sdk oc-sdk-input dc-data-ed-date', id: fromId, min: def.from, max: def.to });
  const to = h('input', { type: 'date', class: 'oc-sdk oc-sdk-input dc-data-ed-date', id: toId, min: def.from, max: def.to });
  const error = h('p', { class: 'dc-form-error dc-data-ed-error', role: 'alert', hidden: true });
  const presets = h('div', { class: 'dc-data-ed-presets', role: 'group', 'aria-label': `Quick ranges for ${def.label}` });
  const buttons: { preset: string; el: HTMLButtonElement; range: { from: string; to: string } | null }[] = [];

  const read = (): { from?: string; to?: string } => ({ ...(from.value !== '' ? { from: from.value } : {}), ...(to.value !== '' ? { to: to.value } : {}) });
  const apply = (): void => {
    const range = read();
    const checked = checkRange(range, def);
    error.hidden = checked.ok;
    error.textContent = checked.ok ? '' : checked.message;
    from.setAttribute('aria-invalid', String(!checked.ok));
    to.setAttribute('aria-invalid', String(!checked.ok));
    if (checked.ok) deps.onApply(range);
  };
  from.addEventListener('change', apply);
  to.addEventListener('change', apply);

  const now = deps.today();
  for (const preset of def.presets) {
    const range = presetRange(preset, now, def);
    const el = h('button', { type: 'button', class: 'dc-data-ed-preset', 'aria-pressed': 'false', disabled: range === null, title: range === null ? 'This page doesn’t have data for these dates.' : `${range.from} to ${range.to}` }, PRESET_LABEL[preset]);
    el.addEventListener('click', () => {
      if (range === null) return;
      from.value = range.from;
      to.value = range.to;
      apply();
      deps.onPicked();
    });
    buttons.push({ preset, el, range });
    presets.append(el);
  }

  // The boxes are filled again only when the filter itself changed (Reset, a clear, a quick range): an answer that comes
  // in while a refused date is being put right leaves what was typed where it is.
  let shown: string | null = null;
  const paint = (): void => {
    const value = deps.value();
    const range = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const now = `${range.from ?? ''}/${range.to ?? ''}`;
    if (now !== shown) {
      shown = now;
      const doc = root.ownerDocument;
      if (doc.activeElement !== from) from.value = range.from ?? '';
      if (doc.activeElement !== to) to.value = range.to ?? '';
      error.hidden = true;
      from.setAttribute('aria-invalid', 'false');
      to.setAttribute('aria-invalid', 'false');
    }
    for (const b of buttons) b.el.setAttribute('aria-pressed', String(b.range !== null && b.range.from === range.from && b.range.to === range.to));
  };
  root.append(
    ...(buttons.length > 0 ? [presets] : []),
    h('div', { class: 'dc-data-ed-dates' }, h('label', { class: 'dc-data-ed-field', for: fromId }, h('span', null, 'From'), from), h('label', { class: 'dc-data-ed-field', for: toId }, h('span', null, 'To'), to)),
    error,
  );
  paint();
  return { el: root, focus: () => (buttons.find((b) => !b.el.disabled)?.el ?? from).focus(), sync: paint, dispose: () => undefined };
};

// ---------------------------------------------------------------- search

const searchEditor = (deps: EditorDeps): Editor => {
  const { def } = deps;
  const root = h('div', { class: 'dc-data-ed', 'data-kind': 'search' });
  const errorId = nextId('dc-data-search-error');
  const input = h('input', { type: 'text', class: 'oc-sdk oc-sdk-input dc-data-ed-search', 'aria-label': `${def.label}: contains`, placeholder: 'Contains…', maxlength: def.maxLength, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': errorId });
  const error = h('p', { class: 'dc-form-error dc-data-ed-error', id: errorId, role: 'alert', hidden: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the text is one the service will take; says why not, next to the box. */
  const valid = (): boolean => {
    const checked = checkSearch(input.value, def);
    error.hidden = checked.ok;
    error.textContent = checked.ok ? '' : checked.message;
    input.setAttribute('aria-invalid', String(!checked.ok));
    return checked.ok;
  };
  const send = (): void => {
    clearTimeout(timer);
    if (valid()) deps.onApply(input.value.trim());
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    if (valid()) timer = setTimeout(send, SEARCH_WAIT_MS);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!valid()) return;
    send();
    deps.onPicked();
  });
  // As the dates: what was typed and refused stays until the filter itself changes.
  let shown: string | null = null;
  const paint = (): void => {
    const value = deps.value();
    const now = typeof value === 'string' ? value : '';
    if (now === shown) return;
    shown = now;
    if (root.ownerDocument.activeElement !== input) {
      input.value = now;
      valid();
    }
  };
  root.append(input, error);
  paint();
  return {
    el: root,
    focus: () => input.focus(),
    sync: paint,
    dispose: () => clearTimeout(timer),
  };
};

export const buildEditor = (deps: EditorDeps): Editor => (deps.def.kind === 'date-range' ? dateEditor(deps) : deps.def.kind === 'search' ? searchEditor(deps) : listEditor(deps));

// ---------------------------------------------------------------- the bottom sheet (rail and phone)

export type FiltersSheetOptions = {
  host: HTMLElement;
  /** One filter's editor, or all of them (`null`). */
  only: string | null;
  defs: () => readonly FilterDef[];
  chips: () => readonly FilterChip[];
  /** The editor's wiring; `done` runs when a pick is final (the sheet closes, or the filter's field folds shut). */
  editorDeps: (def: FilterDef, done: () => void) => EditorDeps;
  /** Put the filters back to what the agent set. */
  onReset: () => void;
  canReset: () => boolean;
  /** Apply and refresh, while a filter that asks the source waits. */
  apply?: { waits: () => boolean; busy: () => boolean; label: () => string; run: () => void };
  onClose: () => void;
};

export type FiltersSheet = { close: () => void; sync: () => void; el: HTMLElement };

/** The sheet's own sections: a name, the chip's note when there is one, and the editor. */
/** Filled when it is the one main action, plain while Apply and refresh is. */
export const setMain = (button: HTMLElement, main: boolean): void => {
  button.dataset.variant = main ? 'default' : 'outline';
  if (main) button.dataset.emphasis = 'primary';
  else delete button.dataset.emphasis;
};

export const openFiltersSheet = (options: FiltersSheetOptions): FiltersSheet => {
  let sheet: SheetHandle | null = null;
  const editors = new Map<string, Editor>();
  const notes = new Map<string, HTMLElement>();
  const close = (): void => sheet?.close();
  const list = options.defs().filter((d) => options.only === null || d.id === options.only);
  const title = options.only === null ? 'Filters' : (list[0]?.label ?? 'Filter');
  sheet = openSheet(options.host, {
    title,
    variant: 'bottom',
    onClose: () => {
      for (const editor of editors.values()) editor.dispose();
      options.onClose();
    },
  });
  sheet.el.classList.add('dc-data-fsheet');
  const sections: HTMLElement[] = [];
  const all = options.only === null;
  /** The fields of the sheet with every filter: each says its value and folds its editor open, one at a time. */
  const fields = new Map<string, { button: HTMLButtonElement; value: HTMLElement; box: HTMLElement }>();
  const fold = (id: string, open: boolean): void => {
    for (const [other, field] of fields) {
      const next = other === id && open;
      if ((field.button.getAttribute('aria-expanded') === 'true') === next) continue;
      field.button.setAttribute('aria-expanded', String(next));
      foldBlock(field.box, next);
    }
  };
  const fieldOf = (def: FilterDef, editor: Editor): HTMLElement[] => {
    const boxId = nextId('dc-data-ffield');
    const value = h('span', { class: 'dc-data-ffield-value' });
    const button = h('button', { type: 'button', class: 'oc-sdk oc-sdk-input dc-data-ffield', 'aria-expanded': 'false', 'aria-controls': boxId }, value, icon('chevron', 14));
    const box = h('div', { class: 'dc-data-ffold', id: boxId, hidden: true }, editor.el);
    button.addEventListener('click', () => fold(def.id, button.getAttribute('aria-expanded') !== 'true'));
    fields.set(def.id, { button, value, box });
    return [button, box];
  };
  for (const def of list) {
    // A search box is a field already: it is shown as it is, and Enter in it closes the sheet.
    const folds = all && def.kind !== 'search';
    const picked = (): void => {
      if (!folds) {
        close();
        return;
      }
      fold(def.id, false);
      fields.get(def.id)?.button.focus({ preventScroll: true });
    };
    const editor = buildEditor(options.editorDeps(def, picked));
    editors.set(def.id, editor);
    const note = h('p', { class: 'dc-data-ed-note', role: 'status', hidden: true });
    notes.set(def.id, note);
    sections.push(h('section', { class: 'dc-data-fsec', 'aria-label': def.label, 'data-filter': def.id }, ...(options.only === null ? [h('h3', { class: 'dc-data-fsec-title' }, def.label)] : []), note, ...(folds ? fieldOf(def, editor) : [editor.el])));
  }
  if (list.length === 0) sections.push(h('p', { class: 'dc-data-ed-more' }, 'This page has no filters.'));
  sheet.body.append(...sections);
  const reset = btn({ label: 'Reset filters', variant: 'ghost', size: 'sm', icon: 'reset', onClick: () => options.onReset() });
  const done = btn({ label: all ? 'Show results' : 'Done', variant: 'default', emphasis: 'primary', size: 'sm', onClick: () => close() });
  const send = btn({ label: 'Apply and refresh', variant: 'default', emphasis: 'primary', size: 'sm', onClick: () => options.apply?.run() });
  send.el.hidden = true;
  sheet.foot.append(reset.el, send.el, done.el);
  const sync = (): void => {
    const chips = options.chips();
    for (const [id, editor] of editors) {
      editor.sync();
      const chip = chips.find((c) => c.id === id && c.kind !== 'click');
      const field = fields.get(id);
      if (field !== undefined && chip !== undefined) {
        field.value.textContent = chip.text;
        field.button.dataset.active = String(chip.active);
        field.button.setAttribute('aria-label', chip.name);
      }
      const note = notes.get(id);
      if (note !== undefined) {
        note.hidden = chip?.note == null;
        note.textContent = chip?.note ?? '';
        note.dataset.tone = chip?.note === FILTER_GONE_NOTE || chip?.note === ASK_NOTE || chip?.note === ASK_UNKNOWN ? 'info' : 'warning';
      }
    }
    reset.el.hidden = !options.canReset();
    const waits = options.apply !== undefined && list.some((def) => def.asks !== null) && options.apply.waits();
    send.el.hidden = !waits;
    if (waits) send.set({ disabled: options.apply?.busy() === true, label: options.apply?.label() ?? '' });
    // One filled button at a time.
    setMain(done.el, !waits);
  };
  sync();
  // The first control takes focus (the kit's own pick is the first button, which would be a close).
  queueMicrotask(() => {
    const field = [...fields.values()][0];
    if (field !== undefined) field.button.focus({ preventScroll: true });
    else [...editors.values()][0]?.focus();
  });
  return { close, sync, el: sheet.el };
};

/** Whether this value narrows the page (used for the Clear button of a popover). */
export const hasValue = (value: FilterValue | null): boolean => !isEmptyValue(value);
