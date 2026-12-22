// The Properties panel's body and foot (Phase 4 WP-C5a-UI, AD-H4): the selected part's name, the blocked or failed
// line, one row per property in collapsible groups (Text, Fill and border, Spacing, Layout, Size and position, Effects,
// Picture), Arrange (move, group, ungroup, delete), the styles that apply (read only), and the pinned foot (the one
// note, Put back, Apply). It lives in the drawer the design view opened (a dock on the page, a sheet on the rail),
// draws what `feature-properties.ts` hands it (built by `model/properties-model.ts`) and starts nothing itself: every
// change, key and button goes back to the feature, which owns the preview and the writes.
//
// Everything the frame reported reaches the DOM as text through `h()` (T12): values go in `input.value`, names and
// selectors in `textContent`. Rows are built once per selected part and patched after that, so the field being typed
// in keeps its caret.

import { mountSelect, type SelectHandle } from '@openchamber/sdk/ui';

import { createScope, h, nextId, replace } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { banner, bannerWithActions, btn, iconBtn, loadingRow, type BtnHandle, type SheetHandle } from '../components/kit.ts';
import { sameTokenText, type ContrastLine, type PanelToken } from '../model/properties-look-model.ts';
import {
  fieldKeyAction,
  hexOfColour,
  pickedColour,
  rgbaOf,
  PROPERTIES_COPY,
  PROPERTY_GROUPS,
  type ElementActionId,
  type ElementActionView,
  type FieldView,
  type GroupId,
  type RuleView,
} from '../model/properties-model.ts';

export type PanelBlock = { text: string; ask: boolean };

/** A field as the panel draws it: the model's view, the tokens it lists, a token its raw value equals, and (the text colour) its contrast. */
export type PanelField = FieldView & {
  tokens: PanelToken[];
  /** Where the tokens come from, the list's heading: "From Tidepool" (the linked system) or "From this design" (its tokens.css). */
  tokensFrom: string;
  same: PanelToken | null;
  contrast: ContrastLine | null;
};

export type PanelView =
  | { kind: 'empty' }
  | { kind: 'loading'; title: string | null }
  | { kind: 'failed'; text: string; retry: boolean }
  | {
      kind: 'ready';
      /** A key for the selected part: a new one rebuilds the rows. */
      key: string;
      title: string;
      where: string;
      /** The part can't be styled (or changed at all) here, and why. */
      block: PanelBlock | null;
      fields: PanelField[];
      fieldsDisabled: boolean;
      actions: ElementActionView[] | null;
      actionsBusy: ElementActionId | null;
      actionError: string | null;
      rules: { rows: RuleView[]; notes: string[] };
      foot: {
        note: { text: string; tone: 'muted' | 'warning' | 'error' } | null;
        apply: { disabled: boolean; reason: string | null; busy: boolean };
        putBack: boolean;
        reload: boolean;
        reloading: boolean;
        ask: boolean;
      };
    };

export type PropertiesPanelOptions = {
  sheet: SheetHandle;
  onField: (write: string, value: string) => void;
  /** A key in a field: apply, put back or step (`model/properties-model.ts` `fieldKeyAction`). Returns true when it was used. */
  onFieldKey: (write: string, action: NonNullable<ReturnType<typeof fieldKeyAction>>) => boolean;
  onFlip: (axis: 'x' | 'y') => void;
  onApply: () => void;
  onPutBack: () => void;
  onReload: () => void;
  onAsk: () => void;
  onRetry: () => void;
  onAction: (id: ElementActionId) => void;
  /** A token chosen for a field: the feature writes `var(--name)`. */
  onToken: (write: string, name: string) => void;
  onCopyLook: () => void;
  onPasteLook: () => void;
};

export type PropertiesPanelHandle = {
  paint: (view: PanelView) => void;
  /** Focus a field by the property it writes (the first one with an error, after a refused Enter). */
  focusField: (write: string) => boolean;
  dispose: () => void;
};

/**
 * A colour as the browser normalises it (`red`, `hsl()` and the rest become `#rrggbb` or `rgba()`), for drawing the
 * swatch and filling the picker only: the value written is always what the field holds. Null when it is not a colour the
 * browser can draw on its own (`var()`, a typo).
 */
const canvas2d = ((): CanvasRenderingContext2D | null => {
  try {
    return document.createElement('canvas').getContext('2d');
  } catch {
    return null;
  }
})();
export const normalisedColour = (value: string): string | null => {
  const text = value.trim();
  // A canvas has no element to take currentcolor from and reads it as black: it is no colour of its own.
  if (text === '' || canvas2d === null || /currentcolor/i.test(text)) return null;
  // Two different starting colours: a value the canvas refuses leaves each as it was, so it is caught either way.
  canvas2d.fillStyle = '#010203';
  canvas2d.fillStyle = text;
  const first = String(canvas2d.fillStyle);
  canvas2d.fillStyle = '#040506';
  canvas2d.fillStyle = text;
  return first === String(canvas2d.fillStyle) ? first : null;
};

type Row = {
  view: PanelField;
  el: HTMLElement;
  input: HTMLInputElement | null;
  swatch: HTMLInputElement | null;
  swatchFill: HTMLElement | null;
  select: SelectHandle | null;
  selectHost: HTMLElement | null;
  error: HTMLElement;
  note: HTMLElement;
  /** The token list (a disclosure under the field) and its button; "Same as --x. Use the token?"; the contrast line. */
  tokensButton: HTMLButtonElement | null;
  tokensList: HTMLElement | null;
  same: HTMLElement;
  contrast: HTMLElement | null;
  key: string;
};

/** Which groups the user opened or closed, kept while the page is open (the next part shows the same groups). */
const groupOpen = new Map<GroupId | 'arrange' | 'rules', boolean>();

export const mountPropertiesPanel = (options: PropertiesPanelOptions): PropertiesPanelHandle => {
  const { sheet } = options;
  const scope = createScope();
  const prefix = nextId('dc-props');
  sheet.body.classList.add('dc-props-body');
  sheet.foot.classList.add('dc-props-foot');

  // ---- body ----
  const head = h('div', { class: 'dc-props-head' });
  const state = h('div', { class: 'dc-props-state' });
  const groupsEl = h('div', { class: 'dc-props-groups' });
  sheet.body.append(head, state, groupsEl);

  // ---- foot ----
  const noteEl = h('p', { class: 'dc-props-note', id: `${prefix}-note` });
  const putBack = btn({ label: PROPERTIES_COPY.putBack, variant: 'ghost', icon: 'reset', onClick: () => options.onPutBack() });
  const reload = btn({ label: PROPERTIES_COPY.reload, variant: 'outline', icon: 'restore', onClick: () => options.onReload() });
  const apply = btn({ label: PROPERTIES_COPY.apply, variant: 'default', emphasis: 'primary', icon: 'check', onClick: () => options.onApply() });
  // A disabled Apply says what is missing: the reason is its description (and the note shows it).
  apply.el.setAttribute('aria-describedby', noteEl.id);
  sheet.foot.append(noteEl, h('div', { class: 'dc-sheet-foot-row' }, putBack.el, reload.el, apply.el));

  let rows: Row[] = [];
  let rowsKey = '';
  let actionButtons: { id: ElementActionId; handle: BtnHandle }[] = [];
  let actionReason: HTMLElement | null = null;
  let actionError: HTMLElement | null = null;
  let flipButtons: BtnHandle[] = [];
  let lookButtons: BtnHandle[] = [];
  let rulesEl: HTMLElement | null = null;
  let headKey = '';
  let stateKey = '';

  // ---------------------------------------------------------------- one field

  /** A swatch drawn from numbers the panel parsed (a colour token), never from the text itself. */
  const swatchOf = (value: string): HTMLElement => {
    const normal = normalisedColour(value);
    const rgba = normal === null ? null : rgbaOf(normal);
    const fill = h('span', { class: 'dc-prop-swatch-fill', 'aria-hidden': 'true', 'data-unknown': String(rgba === null) });
    if (rgba !== null) fill.style.backgroundColor = `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${rgba.a})`;
    return h('span', { class: 'dc-prop-swatch', 'data-size': 'small', 'aria-hidden': 'true' }, fill);
  };

  /** The tokens a field lists, as buttons (the system's names first, with swatches for colours); choosing one closes the list. */
  const buildTokens = (view: PanelField, field: HTMLInputElement, id: string): { button: HTMLButtonElement; list: HTMLElement } => {
    const listId = `${id}-tokens`;
    const list = h('div', { class: 'dc-prop-tokens', id: listId, role: 'group', 'aria-label': `${view.spec.label} tokens`, hidden: true });
    const button = iconBtn({
      icon: 'tune',
      size: 'sm',
      label: `${view.spec.label} tokens`,
      onClick: () => {
        list.hidden = !list.hidden;
        button.setAttribute('aria-expanded', String(!list.hidden));
        if (!list.hidden) list.querySelector<HTMLElement>('button')?.focus();
      },
    });
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', listId);
    if (view.tokensFrom !== '') list.append(h('p', { class: 'dc-prop-tokens-from' }, view.tokensFrom));
    for (const token of view.tokens) {
      const choose = h(
        'button',
        { type: 'button', class: 'dc-prop-token', 'data-token': token.name, title: `${token.name}: ${token.value}` },
        view.spec.kind === 'colour' ? swatchOf(token.value) : null,
        h('span', { class: 'dc-prop-token-name' }, token.name),
        h('span', { class: 'dc-prop-token-value' }, token.value),
      );
      choose.addEventListener('click', () => {
        list.hidden = true;
        button.setAttribute('aria-expanded', 'false');
        options.onToken(view.spec.write, token.name);
        field.focus();
      });
      list.append(choose);
    }
    list.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      list.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      button.focus();
    });
    return { button, list };
  };

  const buildRow = (view: PanelField): Row => {
    const { spec } = view;
    const id = `${prefix}-${spec.write}`;
    const errorId = `${id}-error`;
    const noteId = `${id}-note`;
    const error = h('p', { class: 'dc-prop-error', id: errorId, hidden: true });
    const note = h('p', { class: 'dc-prop-note', id: noteId, hidden: true });
    const own = h('span', { class: 'dc-prop-own', title: PROPERTIES_COPY.ownMark }, h('span', { class: 'dc-sr-only' }, `, ${PROPERTIES_COPY.ownMark.toLowerCase()}`));
    let input: HTMLInputElement | null = null;
    let swatch: HTMLInputElement | null = null;
    let swatchFill: HTMLElement | null = null;
    let select: SelectHandle | null = null;
    let selectHost: HTMLElement | null = null;
    let tokensButton: HTMLButtonElement | null = null;
    let tokensList: HTMLElement | null = null;
    const same = h('p', { class: 'dc-prop-note dc-prop-same', hidden: true });
    const contrast = spec.write === 'color' ? h('p', { class: 'dc-prop-contrast', id: `${id}-contrast`, hidden: true }) : null;
    let control: HTMLElement;
    let label: HTMLElement;
    if (spec.kind === 'choice') {
      label = h('span', { class: 'dc-prop-label', id: `${id}-label` }, spec.label, own);
      selectHost = h('div', { class: 'dc-prop-select' });
      select = mountSelect(selectHost, { value: view.value || null, options: view.options.map((option) => ({ id: option, label: option })), onChange: (next) => options.onField(spec.write, next) });
      const trigger = selectHost.querySelector('button');
      trigger?.setAttribute('aria-labelledby', `${id}-label`);
      trigger?.setAttribute('aria-describedby', `${errorId} ${noteId}`);
      control = selectHost;
    } else {
      label = h('label', { class: 'dc-prop-label', for: id }, spec.label, own);
      const field = h('input', {
        id,
        type: 'text',
        class: 'oc-sdk oc-sdk-input dc-prop-input',
        autocomplete: 'off',
        spellcheck: 'false',
        'aria-describedby': `${errorId} ${noteId}`,
        'data-kind': spec.kind,
      });
      input = field;
      field.value = view.value;
      if (contrast) field.setAttribute('aria-describedby', `${errorId} ${noteId} ${contrast.id}`);
      field.addEventListener('input', () => options.onField(spec.write, field.value));
      field.addEventListener('keydown', (event) => {
        if (event.isComposing) return;
        const action = fieldKeyAction({ key: event.key, shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey }, spec.kind);
        if (action === null) return;
        if (!options.onFieldKey(spec.write, action)) return;
        event.preventDefault();
        event.stopPropagation();
      });
      if (spec.kind === 'colour') {
        // The swatch is drawn from the value (a checkerboard shows through a clear or see-through colour); the browser's
        // own colour picker sits on it and writes #rrggbb into the field, keeping a part-transparent colour's alpha.
        const picker = h('input', { type: 'color', class: 'dc-prop-picker', 'aria-label': `${spec.label} picker`, tabindex: '-1' });
        const fill = h('span', { class: 'dc-prop-swatch-fill', 'aria-hidden': 'true' });
        swatch = picker;
        swatchFill = fill;
        picker.addEventListener('input', () => {
          const shown = normalisedColour(rows.find((one) => one.input === field)?.view.value ?? field.value);
          const next = pickedColour(picker.value, shown === null ? null : rgbaOf(shown));
          field.value = next;
          options.onField(spec.write, next);
        });
        control = h('div', { class: 'dc-prop-colour' }, h('span', { class: 'dc-prop-swatch' }, fill, picker), field);
      } else control = field;
      if (view.tokens.length > 0) {
        const tokens = buildTokens(view, field, id);
        tokensButton = tokens.button;
        tokensList = tokens.list;
        control = h('div', { class: 'dc-prop-with-tokens' }, control, tokens.button);
      }
    }
    const el = h('div', { class: 'dc-prop', 'data-prop': spec.write, 'data-kind': spec.kind, 'data-wide': String(spec.wide === true || spec.kind === 'text' || spec.kind === 'colour' || view.tokens.length > 0) }, label, control, tokensList, error, note, same, contrast);
    return { view, el, input, swatch, swatchFill, select, selectHost, error, note, tokensButton, tokensList, same, contrast, key: '' };
  };

  const paintRow = (row: Row, view: PanelField, disabled: boolean): void => {
    row.view = view;
    row.el.hidden = !view.shown;
    row.el.dataset.changed = String(view.changed);
    row.el.dataset.origin = view.origin;
    row.el.dataset.invalid = String(view.error !== null);
    const key = JSON.stringify([view.value, view.error, view.removing, view.options, disabled, view.same?.name ?? null, view.contrast]);
    if (key === row.key) return;
    row.key = key;
    if (row.input) {
      // What the user typed stays as typed (spaces, caret) while it means the same value; a step, Put back or a new
      // reading writes the field.
      if (row.input.value.trim() !== view.value) row.input.value = view.value;
      row.input.disabled = disabled;
      row.input.setAttribute('aria-invalid', String(view.error !== null));
      row.input.placeholder = view.removing ? view.initial : '';
    }
    if (row.swatch && row.swatchFill) {
      const normal = normalisedColour(view.value);
      const rgba = normal === null ? null : rgbaOf(normal);
      const hex = normal === null ? null : hexOfColour(normal);
      row.swatch.disabled = disabled || hex === null;
      if (hex !== null) row.swatch.value = hex;
      row.swatch.title = hex === null ? 'The picker works with a plain colour' : `${row.view.spec.label} picker`;
      // Drawn from numbers the panel parsed, never from the text itself.
      row.swatchFill.style.backgroundColor = rgba === null ? '' : `rgba(${rgba.r}, ${rgba.g}, ${rgba.b}, ${rgba.a})`;
      row.swatchFill.dataset.unknown = String(rgba === null);
    }
    if (row.select) {
      row.select.update({ value: view.value || null, options: view.options.map((option) => ({ id: option, label: option })), disabled });
      const trigger = row.selectHost?.querySelector('button');
      trigger?.setAttribute('aria-invalid', String(view.error !== null));
    }
    row.error.textContent = view.error ?? '';
    row.error.hidden = view.error === null;
    const noteText = view.removing ? PROPERTIES_COPY.removeNote : view.error === null ? view.hint : null;
    row.note.textContent = noteText ?? '';
    row.note.hidden = noteText === null;
    if (row.tokensButton) {
      row.tokensButton.disabled = disabled;
      if (disabled && row.tokensList) row.tokensList.hidden = true;
    }
    // "Same as --brand. Use the token?" with the button that writes var(--brand).
    const token = disabled ? null : view.same;
    if (token === null) {
      row.same.hidden = true;
      row.same.replaceChildren();
    } else {
      const use = btn({ label: 'Use the token', variant: 'ghost', size: 'xs', onClick: () => options.onToken(view.spec.write, token.name) });
      row.same.replaceChildren(h('span', null, sameTokenText(token.name)), use.el);
      row.same.hidden = false;
    }
    if (row.contrast) {
      row.contrast.textContent = view.contrast?.text ?? '';
      row.contrast.dataset.tone = view.contrast?.tone ?? 'unknown';
      row.contrast.hidden = view.contrast === null;
    }
  };

  // ---------------------------------------------------------------- groups

  const details = (id: GroupId | 'arrange' | 'rules', title: string, open: boolean, ...children: (Node | null)[]): HTMLDetailsElement => {
    const el = h('details', { class: 'dc-prop-group', 'data-group': id });
    el.open = groupOpen.get(id) ?? open;
    el.addEventListener('toggle', () => groupOpen.set(id, el.open));
    el.append(h('summary', { class: 'dc-prop-summary' }, icon('chevron', 14), h('span', null, title)), ...children.filter((child): child is Node => child !== null));
    return el;
  };

  const buildGroups = (view: Extract<PanelView, { kind: 'ready' }>): void => {
    for (const row of rows) row.select?.dispose();
    rows = view.fields.map(buildRow);
    flipButtons = [];
    const sections: HTMLElement[] = [];
    // Copy and paste the look: the visual properties only, one edit on paste.
    const copy = btn({ label: 'Copy look', variant: 'outline', size: 'xs', icon: 'copy', onClick: () => options.onCopyLook() });
    const paste = btn({ label: 'Paste look', variant: 'outline', size: 'xs', icon: 'brush', onClick: () => options.onPasteLook() });
    copy.el.setAttribute('aria-keyshortcuts', 'Control+Alt+C Meta+Alt+C');
    paste.el.setAttribute('aria-keyshortcuts', 'Control+Alt+V Meta+Alt+V');
    lookButtons = [copy, paste];
    sections.push(h('div', { class: 'dc-prop-buttons dc-prop-look' }, copy.el, paste.el));
    for (const group of PROPERTY_GROUPS) {
      const own = rows.filter((row) => row.view.spec.group === group.id);
      if (own.length === 0) continue;
      let extra: HTMLElement | null = null;
      if (group.id === 'effects') {
        const flipX = btn({ label: PROPERTIES_COPY.flipX, variant: 'outline', size: 'xs', onClick: () => options.onFlip('x') });
        const flipY = btn({ label: PROPERTIES_COPY.flipY, variant: 'outline', size: 'xs', onClick: () => options.onFlip('y') });
        flipX.el.setAttribute('aria-keyshortcuts', 'Shift+H');
        flipY.el.setAttribute('aria-keyshortcuts', 'Shift+V');
        flipButtons = [flipX, flipY];
        extra = h('div', { class: 'dc-prop-buttons' }, flipX.el, flipY.el);
      }
      sections.push(details(group.id, group.title, group.open, h('div', { class: 'dc-prop-grid' }, ...own.map((row) => row.el)), extra));
    }
    // Arrange: element moves, group and delete (op `element`); Delete sits apart.
    actionButtons = [];
    actionReason = null;
    actionError = null;
    if (view.actions !== null) {
      const reasonId = `${prefix}-action-reason`;
      actionReason = h('p', { class: 'dc-prop-note', id: reasonId, hidden: true });
      actionError = h('p', { class: 'dc-prop-error', role: 'alert', hidden: true });
      const icons: Partial<Record<ElementActionId, 'arrow-up' | 'arrow-down' | 'trash'>> = { up: 'arrow-up', down: 'arrow-down', delete: 'trash' };
      const make = (action: ElementActionView): HTMLElement => {
        const iconName = icons[action.id];
        const handle = btn({
          label: action.label,
          variant: action.id === 'delete' ? 'destructive' : 'outline',
          size: 'xs',
          ...(iconName ? { icon: iconName } : {}),
          onClick: () => {
            // An action that can't be used stays focusable so its reason can be heard; pressing it does nothing.
            if (handle.el.getAttribute('aria-disabled') === 'true') return;
            options.onAction(action.id);
          },
        });
        handle.el.dataset.action = action.id;
        const showReason = (): void => {
          const current = view.actions?.find((one) => one.id === action.id);
          if (!actionReason) return;
          const reason = handle.el.getAttribute('aria-disabled') === 'true' ? (handle.el.dataset.reason ?? '') : '';
          actionReason.textContent = reason;
          actionReason.hidden = reason === '' || current === undefined;
        };
        handle.el.addEventListener('focus', showReason);
        handle.el.addEventListener('mouseenter', showReason);
        actionButtons.push({ id: action.id, handle });
        return handle.el;
      };
      const moves = view.actions.filter((action) => action.id !== 'delete').map(make);
      const remove = view.actions.filter((action) => action.id === 'delete').map(make);
      sections.push(details('arrange', PROPERTIES_COPY.arrange, true, h('div', { class: 'dc-prop-buttons dc-prop-arrange' }, ...moves, h('span', { class: 'dc-prop-spacer' }), ...remove), actionReason, actionError));
    }
    rulesEl = h('div', { class: 'dc-prop-rules' });
    sections.push(details('rules', PROPERTIES_COPY.rules, false, rulesEl));
    groupsEl.replaceChildren(...sections);
  };

  const paintActions = (view: Extract<PanelView, { kind: 'ready' }>): void => {
    for (const { id, handle } of actionButtons) {
      const action = view.actions?.find((one) => one.id === id);
      const off = action === undefined || !action.available || view.actionsBusy !== null;
      handle.set({ loading: view.actionsBusy === id });
      if (off) {
        handle.el.setAttribute('aria-disabled', 'true');
        handle.el.dataset.reason = action?.reason ?? '';
        if (action?.reason) handle.el.setAttribute('aria-describedby', `${prefix}-action-reason`);
        handle.el.title = action?.reason ?? action?.label ?? '';
      } else {
        handle.el.removeAttribute('aria-disabled');
        handle.el.removeAttribute('aria-describedby');
        delete handle.el.dataset.reason;
        handle.el.title = action.label;
      }
    }
    if (actionError) {
      actionError.textContent = view.actionError ?? '';
      actionError.hidden = view.actionError === null;
    }
  };

  const paintRules = (rules: { rows: RuleView[]; notes: string[] }): void => {
    if (!rulesEl) return;
    const summary = rulesEl.closest('details')?.querySelector('summary span');
    if (summary) summary.textContent = rules.rows.length > 0 ? `${PROPERTIES_COPY.rules} (${rules.rows.length})` : PROPERTIES_COPY.rules;
    const list =
      rules.rows.length === 0
        ? h('p', { class: 'dc-prop-note' }, PROPERTIES_COPY.noRules)
        : h(
            'ul',
            { class: 'dc-prop-rule-list' },
            ...rules.rows.map((row) =>
              h(
                'li',
                { class: 'dc-prop-rule', 'data-system': String(row.system) },
                h('code', { class: 'dc-prop-selector' }, row.selector),
                h('span', { class: 'dc-prop-where' }, [row.where, row.shared !== null ? `${row.shared} parts` : null, row.system ? 'Design system' : null].filter((part) => part !== null).join(' · ')),
              ),
            ),
          );
    replace(rulesEl, ...rules.notes.map((note) => h('p', { class: 'dc-prop-note' }, note)), list);
  };

  // ---------------------------------------------------------------- paint

  const paintState = (view: PanelView): void => {
    let key: string;
    let nodes: Node[];
    if (view.kind === 'empty') {
      key = 'empty';
      nodes = [h('div', { class: 'dc-empty' }, h('p', { class: 'dc-empty-title' }, 'Nothing selected'), h('p', { class: 'dc-empty-body' }, PROPERTIES_COPY.empty))];
    } else if (view.kind === 'loading') {
      key = 'loading';
      // The shape of the panel while the frame and the file answer: a heading and two groups of fields.
      const bar = (wide: boolean): HTMLElement => h('span', { class: 'dc-props-skel', 'data-wide': String(wide), 'aria-hidden': 'true' });
      nodes = [loadingRow(PROPERTIES_COPY.loading), h('div', { class: 'dc-props-skels' }, bar(true), bar(false), bar(false), bar(true), bar(false), bar(false))];
    } else if (view.kind === 'failed') {
      key = `failed|${view.text}|${view.retry}`;
      const retry = view.retry ? btn({ label: PROPERTIES_COPY.tryAgain, variant: 'outline', size: 'xs', onClick: () => options.onRetry() }).el : null;
      const wrap = h('div', { class: 'dc-banner dc-props-banner', 'data-actions': 'stack' });
      wrap.append(...bannerWithActions('warning', view.text, [], retry ? [retry] : []));
      nodes = [wrap];
    } else if (view.block !== null) {
      key = `block|${view.block.text}|${view.block.ask}`;
      if (view.block.ask) {
        const ask = btn({ label: PROPERTIES_COPY.askAgent, variant: 'outline', size: 'xs', icon: 'chat', onClick: () => options.onAsk() });
        const wrap = h('div', { class: 'dc-banner dc-props-banner', 'data-actions': 'stack' });
        wrap.append(...bannerWithActions('warning', view.block.text, [], [ask.el]));
        nodes = [wrap];
      } else nodes = [banner({ tone: 'info', title: view.block.text })];
    } else {
      key = 'ready';
      nodes = [];
    }
    if (key === stateKey) return;
    stateKey = key;
    replace(state, ...nodes);
    state.hidden = nodes.length === 0;
  };

  const paintHead = (view: PanelView): void => {
    const title = view.kind === 'ready' ? view.title : view.kind === 'loading' ? view.title : null;
    const where = view.kind === 'ready' ? view.where : '';
    const key = JSON.stringify([title, where]);
    if (key === headKey) return;
    headKey = key;
    head.hidden = title === null;
    replace(head, title === null ? null : h('p', { class: 'dc-props-title', title }, title), where === '' ? null : h('p', { class: 'dc-props-where' }, where));
  };

  const paintFoot = (view: PanelView): void => {
    const ready = view.kind === 'ready';
    sheet.foot.hidden = !ready;
    if (!ready) return;
    const { foot } = view;
    noteEl.textContent = foot.note?.text ?? '';
    noteEl.hidden = foot.note === null;
    noteEl.dataset.tone = foot.note?.tone ?? 'muted';
    noteEl.setAttribute('role', foot.note?.tone === 'error' ? 'alert' : 'status');
    apply.set({ disabled: foot.apply.disabled, loading: foot.apply.busy, title: foot.apply.reason ?? PROPERTIES_COPY.keyHint });
    putBack.set({ disabled: !foot.putBack || foot.apply.busy });
    reload.el.hidden = !foot.reload;
    reload.set({ loading: foot.reloading });
  };

  const paint = (view: PanelView): void => {
    const hadFocus = sheet.el.contains(document.activeElement);
    paintHead(view);
    paintState(view);
    if (view.kind !== 'ready') {
      for (const row of rows) row.select?.dispose();
      rows = [];
      rowsKey = '';
      actionButtons = [];
      groupsEl.replaceChildren();
    } else {
      if (view.key !== rowsKey) {
        rowsKey = view.key;
        buildGroups(view);
      }
      view.fields.forEach((field, at) => {
        const row = rows[at];
        if (row) paintRow(row, field, view.fieldsDisabled);
      });
      // A group with nothing that applies goes out of the way (a picture group on a heading).
      for (const group of groupsEl.querySelectorAll<HTMLDetailsElement>('details[data-group]')) {
        const id = group.dataset.group;
        if (id === 'arrange' || id === 'rules') continue;
        group.hidden = rows.every((row) => row.view.spec.group !== id || !row.view.shown);
      }
      for (const button of flipButtons) button.set({ disabled: view.fieldsDisabled });
      // Copy reads only, so it works on a part that can't be styled; paste writes.
      lookButtons[1]?.set({ disabled: view.fieldsDisabled });
      paintActions(view);
      paintRules(view.rules);
    }
    paintFoot(view);
    // A control that had focus and went away hands it to the panel, never to the page behind.
    if (hadFocus && !sheet.el.contains(document.activeElement)) sheet.el.querySelector<HTMLElement>('.dc-sheet-panel')?.focus({ preventScroll: true });
  };

  return {
    paint,
    focusField: (write) => {
      const row = rows.find((one) => one.view.spec.write === write);
      const target = row?.input ?? row?.selectHost?.querySelector('button') ?? null;
      if (!row || !target) return false;
      const group = row.el.closest('details');
      if (group && !group.open) group.open = true;
      target.focus();
      return true;
    },
    dispose: () => {
      scope.dispose();
      for (const row of rows) row.select?.dispose();
      rows = [];
    },
  };
};
