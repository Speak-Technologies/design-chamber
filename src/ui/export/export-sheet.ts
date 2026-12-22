// The export sheet for pictures and PDF (requirement spec §14): What, Sizes, Length, Scale (PNG), Include comments
// (PDF, B14-2), a summary from `export-plan` and one primary button. A dialog on the full-screen page; on the rail and
// the phone the same dialog sits at the bottom (styles.css, `.dc-export-sheet`). It remembers the choices per design
// (`export:<slug>` in host storage) and keeps them when a start fails. The rules are `model/export-sheet-model.ts`.

import { mountCheckbox, mountSelect } from '@openchamber/sdk/ui';

import type { ExportJobView, ExportPlanResponse, WallShowAt } from '../../shared/api.ts';
import type { Viewport } from '../../shared/types.ts';
import { client, host } from '../guest.ts';
import { createScope, debounce, errorText, h, nextId } from '../components/dom.ts';
import { btn, openSheet, type SheetHandle } from '../components/kit.ts';
import {
  BUSY_LINE,
  choicesProblem,
  exportBodyOf,
  exportStorageKey,
  initialChoices,
  readRememberedExport,
  rememberedOf,
  sheetLayout,
  skippedLines,
  summaryLine,
  type ExportChoices,
  type SheetKind,
  type RememberedExport,
} from '../model/export-sheet-model.ts';
import { isBusy, startExport, watchExports } from './export-jobs.ts';

export type ExportSheetOptions = {
  /** Where the dialog mounts (the app root). */
  host: HTMLElement;
  /** The rail or the phone: the dialog sits at the bottom with room for a thumb. */
  compact: boolean;
  kind: SheetKind;
  slug: string;
  isPage: boolean;
  viewports: readonly Viewport[];
  /** Preselects "This screen". */
  screen: { id: string; title: string } | null;
  /** B14-3: a saved version, "v12" and 12. */
  version: { id: string; n: number } | null;
  /** The wall's saved Show at choices, so the whole-wall picture is laid out as the user sees it; null when not known. */
  showAt: WallShowAt | null;
  /** Slides: the size Present was last used at, so the deck starts there; null when not known. */
  presentViewport?: string | null;
  /** The open wall when the canvas has several: the sheet offers This wall and All walls. */
  wall?: { id: string; name: string } | null;
  onStarted: (job: ExportJobView) => void;
};

/** How long the summary waits after a change before it asks the service again. */
const PLAN_DEBOUNCE_MS = 180;

type Option<T extends string> = { value: T; label: string; hint?: string | null; disabled?: boolean };

/** A group of native radios: arrow keys move, Space picks, the legend names the group. The board's sheet uses it too. */
export const radioGroup = <T extends string>(legend: string, options: readonly Option<T>[], value: T, onChange: (next: T) => void, look: 'rows' | 'segmented'): HTMLElement => {
  const name = nextId('dc-export-radio');
  const set = h('fieldset', { class: 'dc-export-field', 'data-look': look }, h('legend', { class: 'oc-sdk-field-label' }, legend));
  const list = h('div', { class: 'dc-export-options' });
  for (const option of options) {
    const id = nextId('dc-export-opt');
    const input = h('input', { type: 'radio', class: 'dc-export-radio', name, id, value: option.value, checked: option.value === value, disabled: option.disabled === true });
    input.addEventListener('change', () => {
      if (input.checked) onChange(option.value);
    });
    const hintId = option.hint ? `${id}-hint` : null;
    if (hintId) input.setAttribute('aria-describedby', hintId);
    list.append(
      h(
        'label',
        { class: 'dc-export-option', for: id, 'data-on': option.value === value ? 'true' : 'false', 'data-disabled': option.disabled ? 'true' : null },
        input,
        h('span', { class: 'dc-export-option-text' }, h('span', { class: 'dc-export-option-label' }, option.label), option.hint && look === 'rows' ? h('span', { class: 'dc-export-option-hint', id: hintId }, option.hint) : null),
      ),
    );
  }
  set.append(list);
  return set;
};

export const openExportSheet = (options: ExportSheetOptions): SheetHandle => {
  const scope = createScope();
  const locale = host.snapshot()?.locale ?? 'en';
  const context = { kind: options.kind, isPage: options.isPage, viewports: options.viewports, screen: options.screen?.id ?? null, presentViewport: options.presentViewport ?? null, wall: options.wall ?? null };
  let remembered: RememberedExport = readRememberedExport(undefined);
  let choices: ExportChoices = initialChoices(context, remembered);
  let plan: { state: 'loading' } | { state: 'ready'; data: ExportPlanResponse } | { state: 'error'; message: string } = { state: 'loading' };
  let planToken = 0;
  let starting = false;
  let startError: string | null = null;
  /** A choice was made before the remembered ones arrived: theirs win, the stored ones are not laid over them. */
  let touched = false;
  /** The last size line the service gave: it stays, dimmed, while the next one is worked out, so a tick never blanks it. */
  let lastSummary: string | null = null;

  const layoutOf = () => sheetLayout({ ...context, screenTitle: options.screen?.title ?? null, version: options.version?.n ?? null }, choices);
  const sheet = openSheet(options.host, { title: layoutOf().title, variant: 'dialog', onClose: () => scope.dispose() });
  sheet.el.classList.add('dc-export-sheet');
  sheet.el.dataset.compact = options.compact ? 'true' : 'false';

  const fields = h('div', { class: 'dc-export-fields' });
  const problem = h('p', { class: 'dc-form-error dc-export-problem', role: 'alert', hidden: true });
  const summary = h('p', { class: 'dc-export-summary', 'aria-live': 'polite' });
  const extra = h('ul', { class: 'dc-export-skipped', hidden: true });
  const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  const outcome = h('div', { class: 'dc-export-outcome' }, summary, extra, problem, failure);
  sheet.body.append(fields, outcome);

  const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet.close() });
  const go = btn({ label: layoutOf().action, variant: 'default', emphasis: 'primary', onClick: () => void start() });
  sheet.foot.append(cancel.el, go.el);

  const change = (next: Partial<ExportChoices>): void => {
    touched = true;
    const wallBefore = choices.what === 'wall';
    choices = { ...choices, ...next };
    startError = null;
    // The fields themselves change only when the whole wall comes or goes (sizes, length and scale hide for it).
    if ((choices.what === 'wall') !== wallBefore) paintFields();
    else syncFields();
    paintOutcome();
    replanSoon();
  };

  let fieldScope = createScope();
  scope.add(() => fieldScope.dispose());
  const paintFields = (): void => {
    const layout = layoutOf();
    const hadFocus = fields.contains(document.activeElement);
    fieldScope.dispose();
    fieldScope = createScope();
    fields.replaceChildren();
    if (layout.what) {
      fields.append(radioGroup('What', layout.what.map((option) => ({ value: option.id, label: option.label, hint: option.hint, disabled: option.disabled })), choices.what, (what) => change({ what }), 'rows'));
    }
    if (layout.sizes) {
      const set = h('fieldset', { class: 'dc-export-field', 'data-look': 'checks' }, h('legend', { class: 'oc-sdk-field-label' }, 'Sizes'));
      const list = h('div', { class: 'dc-export-checks' });
      for (const size of layout.sizes) {
        const holder = h('div', { class: 'dc-export-check', 'data-size': size.id });
        // The kit's checkbox is controlled: it reports the press and shows the tick it is given back.
        const handle = mountCheckbox(holder, {
          label: size.label,
          description: size.detail,
          checked: size.checked,
          onChange: (on) => {
            handle.update({ checked: on });
            change({ off: on ? choices.off.filter((id) => id !== size.id) : [...choices.off, size.id] });
          },
        });
        fieldScope.own(handle);
        list.append(holder);
      }
      set.append(list);
      fields.append(set);
    }
    if (layout.slides) {
      const holder = h('div', { class: 'dc-export-select' });
      const select = mountSelect(holder, {
        label: 'Size',
        value: layout.slides.size,
        options: layout.slides.sizes.map((size) => ({ id: size.id, label: `${size.label} (${size.detail})` })),
        onChange: (id) => change({ slideSize: id }),
      });
      fieldScope.own(select);
      fields.append(holder);
      const switches = h('div', { class: 'dc-export-switches' });
      const directionsHost = h('div', { class: 'dc-export-check' });
      const notesHost = h('div', { class: 'dc-export-check' });
      switches.append(directionsHost, notesHost);
      const directions = mountCheckbox(directionsHost, {
        label: 'Include directions',
        description: 'Adds each screen’s alternate directions after it.',
        checked: choices.includeDirections,
        onChange: (on) => {
          directions.update({ checked: on });
          change({ includeDirections: on });
        },
      });
      const notes = mountCheckbox(notesHost, {
        label: 'Speaker notes',
        description: 'Each slide’s notes hold the screen’s title and description.',
        checked: choices.notes,
        onChange: (on) => {
          notes.update({ checked: on });
          change({ notes: on });
        },
      });
      fieldScope.own(directions);
      fieldScope.own(notes);
      fields.append(switches);
      fields.append(h('p', { class: 'dc-export-note' }, layout.slides.note));
    }
    const twoUp = h('div', { class: 'dc-export-pair' });
    if (layout.length) {
      twoUp.append(
        radioGroup(
          'Length',
          [
            { value: 'full', label: 'Full length' },
            { value: 'visible', label: 'Visible area' },
          ],
          choices.length,
          (length) => change({ length }),
          'segmented',
        ),
      );
    }
    if (layout.scale) {
      twoUp.append(
        radioGroup(
          'Scale',
          [
            { value: '1', label: '1x' },
            { value: '2', label: '2x' },
          ],
          String(choices.scale) as '1' | '2',
          (scale) => change({ scale: scale === '1' ? 1 : 2 }),
          'segmented',
        ),
      );
    }
    if (twoUp.childElementCount > 0) fields.append(twoUp);
    if (layout.comments) {
      const holder = h('div', { class: 'dc-export-check dc-export-comments' });
      const comments = mountCheckbox(holder, {
        label: 'Include comments',
        description: 'Numbers each pin on its page, then lists the comments after each screen.',
        checked: choices.includeComments,
        onChange: (on) => {
          comments.update({ checked: on });
          change({ includeComments: on });
        },
      });
      fieldScope.own(comments);
      fields.append(holder);
    }
    syncFields();
    if (hadFocus) focusFirstField();
  };

  /** The chosen radio of the first group, else the first control: where the keyboard starts. */
  const focusFirstField = (): void => {
    const target = fields.querySelector<HTMLElement>('input[type=radio]:checked, input:not([disabled]), button:not([disabled])');
    target?.focus({ preventScroll: true });
  };

  /** Radios and their rows say which is on; nothing is rebuilt, so focus stays where it is. */
  const syncFields = (): void => {
    for (const label of fields.querySelectorAll<HTMLElement>('.dc-export-option')) {
      const input = label.querySelector<HTMLInputElement>('input');
      label.dataset.on = input?.checked ? 'true' : 'false';
    }
  };

  const busyNow = (): boolean => isBusy(options.slug);

  const paintOutcome = (): void => {
    const issue = choicesProblem(choices, options.viewports, options.kind);
    problem.textContent = issue ?? '';
    problem.hidden = issue === null;
    failure.textContent = startError ?? '';
    failure.hidden = startError === null;
    const busy = busyNow();
    if (busy) {
      summary.textContent = `${BUSY_LINE} It shows in the notice behind this sheet.`;
      summary.dataset.tone = 'muted';
      extra.hidden = true;
    } else if (issue !== null) {
      summary.textContent = '';
      extra.hidden = true;
    } else if (plan.state === 'loading') {
      summary.textContent = lastSummary ?? 'Working out the size…';
      summary.dataset.tone = 'muted';
      if (lastSummary === null) extra.hidden = true;
    } else if (plan.state === 'error') {
      summary.textContent = `Couldn’t work out the size. ${plan.message}`;
      summary.dataset.tone = 'muted';
      extra.hidden = true;
    } else {
      summary.textContent = summaryLine(options.kind, choices, plan.data, locale, options.viewports);
      lastSummary = summary.textContent;
      summary.dataset.tone = plan.data.refusal ? 'error' : 'default';
      const lines = plan.data.refusal ? [] : skippedLines(plan.data, options.kind, options.viewports.find((viewport) => viewport.id === choices.slideSize)?.label ?? null);
      extra.replaceChildren(...lines.map((line) => h('li', null, line)));
      extra.hidden = lines.length === 0;
    }
    const refused = plan.state === 'ready' && plan.data.refusal !== null;
    go.set({ label: starting || busy ? 'Exporting…' : layoutOf().action, loading: starting, disabled: issue !== null || refused || busy });
  };

  const replan = async (): Promise<void> => {
    planToken += 1;
    const mine = planToken;
    if (choicesProblem(choices, options.viewports, options.kind) !== null) return;
    plan = { state: 'loading' };
    paintOutcome();
    try {
      const data = await client.call('POST /designs/:slug/export-plan', { params: { slug: options.slug }, body: exportBodyOf({ kind: options.kind, slug: options.slug, viewports: options.viewports, version: options.version?.id ?? null, showAt: options.showAt, wall: options.wall?.id ?? null }, choices) });
      if (mine === planToken) plan = { state: 'ready', data };
    } catch (error) {
      if (mine === planToken) plan = { state: 'error', message: errorText(error) };
    }
    if (mine === planToken) paintOutcome();
  };
  const replanSoon = debounce(() => void replan(), PLAN_DEBOUNCE_MS);

  const start = async (): Promise<void> => {
    if (starting || busyNow() || choicesProblem(choices, options.viewports, options.kind) !== null) return;
    starting = true;
    startError = null;
    paintOutcome();
    try {
      const job = await startExport(exportBodyOf({ kind: options.kind, slug: options.slug, viewports: options.viewports, version: options.version?.id ?? null, showAt: options.showAt, wall: options.wall?.id ?? null }, choices));
      remembered = rememberedOf(choices, remembered);
      void host.storage.set(exportStorageKey(options.slug), remembered);
      starting = false;
      sheet.close();
      options.onStarted(job);
    } catch (error) {
      starting = false;
      startError = errorText(error);
      paintOutcome();
      go.el.focus();
    }
  };

  // A job of this design starting or ending elsewhere changes the button.
  scope.add(watchExports(options.slug, () => paintOutcome()));

  // The fields are drawn at once with the defaults, so the sheet never opens on a loading line. The remembered choices
  // (a quick read of host storage) are laid over them only when they differ and nothing was touched in the meantime.
  paintFields();
  paintOutcome();
  void replan();
  queueMicrotask(() => focusFirstField());
  void host.storage.get(exportStorageKey(options.slug)).then((raw) => {
    if (!sheet.el.isConnected) return;
    remembered = readRememberedExport(raw);
    if (touched) return;
    const next = initialChoices(context, remembered);
    if (JSON.stringify(next) === JSON.stringify(choices)) return;
    choices = next;
    paintFields();
    paintOutcome();
    void replan();
  });
  return sheet;
};
