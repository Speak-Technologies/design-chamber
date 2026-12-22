// The whiteboard's export sheet (WP-W6, "Export"): Format (PNG, PDF, SVG, Board ZIP), What, Background, Theme, Scale
// and Include comments, a line that says what comes out and one primary button. It is the Phase 3 sheet's look and its
// job engine: the start goes through `export-jobs.ts`, so progress, Cancel and Show in folder are the same notice.
// The rules are `model/board/export-model.ts`. Choices are remembered per board; a failed start keeps them.

import { mountCheckbox } from '@openchamber/sdk/ui';

import type { ExportJobView } from '../../shared/api.ts';
import { host } from '../guest.ts';
import { createScope, errorText, h } from '../components/dom.ts';
import { btn, openSheet, type SheetHandle } from '../components/kit.ts';
import { isBusy, startExport, watchExports } from '../export/export-jobs.ts';
import { radioGroup } from '../export/export-sheet.ts';
import {
  boardExportBody,
  boardExportIsEmpty,
  boardExportKey,
  boardExportSummary,
  boardWhatOptions,
  FORMATS,
  initialBoardChoices,
  readRememberedBoardExport,
  BOARD_EXPORT_DEFAULTS,
  type BoardExportChoices,
  type BoardExportContext,
  type BoardScale,
} from '../model/board/export-model.ts';
import { BUSY_LINE } from '../model/export-sheet-model.ts';

export const NOT_SAVED_SENTENCE = 'Your last changes aren’t saved yet, so the export would miss them. Try again once the board is saved.';

export type BoardExportSheetOptions = {
  /** Where the dialog mounts (the app root). */
  host: HTMLElement;
  compact: boolean;
  slug: string;
  /** The board and the selection as they are now. */
  context: () => BoardExportContext;
  /** Put what is being typed on the board and save it; false when it can't be saved, so the export waits. */
  beforeStart: () => Promise<boolean>;
  onStarted: (job: ExportJobView) => void;
};

export const openBoardExportSheet = (options: BoardExportSheetOptions): SheetHandle => {
  const scope = createScope();
  const context = options.context();
  let choices: BoardExportChoices = initialBoardChoices(context, BOARD_EXPORT_DEFAULTS);
  let starting = false;
  let startError: string | null = null;
  let touched = false;

  let closed = false;
  const onClose = (): void => {
    closed = true;
    scope.dispose();
  };
  const sheet = openSheet(options.host, { title: 'Export board', variant: 'dialog', onClose });
  sheet.el.classList.add('dc-export-sheet', 'dc-wb-export-sheet');
  sheet.el.dataset.compact = options.compact ? 'true' : 'false';

  const fields = h('div', { class: 'dc-export-fields' });
  const summary = h('p', { class: 'dc-export-summary', 'aria-live': 'polite' });
  const note = h('p', { class: 'dc-export-note', hidden: true });
  const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  sheet.body.append(fields, h('div', { class: 'dc-export-outcome' }, summary, note, failure));

  const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet.close() });
  const go = btn({ label: 'Export PNG', variant: 'default', emphasis: 'primary', onClick: () => void start() });
  sheet.foot.append(cancel.el, go.el);

  const field = (name: string, el: HTMLElement): HTMLElement => {
    el.dataset.field = name;
    return el;
  };

  const change = (next: Partial<BoardExportChoices>, from: string): void => {
    touched = true;
    startError = null;
    const before = `${choices.format}|${choices.what}`;
    choices = { ...choices, ...next };
    // The fields come and go with the format and with what is exported; the focus stays on the radio that was picked.
    if (`${choices.format}|${choices.what}` !== before) {
      paintFields();
      fields.querySelector<HTMLInputElement>(`[data-field="${from}"] input:checked`)?.focus({ preventScroll: true });
    } else {
      for (const label of fields.querySelectorAll<HTMLElement>('.dc-export-option')) label.dataset.on = label.querySelector('input')?.checked ? 'true' : 'false';
    }
    paintOutcome();
  };

  let fieldScope = createScope();
  scope.add(() => fieldScope.dispose());

  const paintFields = (): void => {
    fieldScope.dispose();
    fieldScope = createScope();
    fields.replaceChildren();
    const picture = choices.format === 'png' || choices.format === 'svg';
    fields.append(
      field(
        'format',
        radioGroup(
          'Format',
          FORMATS.map((one) => ({ value: one.id, label: one.label })),
          choices.format,
          (format) => change({ format }, 'format'),
          'segmented',
        ),
      ),
    );
    if (choices.format === 'zip') return;
    fields.append(
      field(
        'what',
        radioGroup(
          'What',
          boardWhatOptions(context).map((one) => ({ value: one.id, label: one.label, hint: one.hint })),
          choices.what,
          (what) => change({ what }, 'what'),
          'rows',
        ),
      ),
    );
    if (picture) {
      fields.append(
        field(
          'background',
          radioGroup(
            'Background',
            [
              { value: 'board' as const, label: 'Board colour' },
              { value: 'white' as const, label: 'White' },
              { value: 'none' as const, label: 'None' },
            ],
            choices.background,
            (background) => change({ background }, 'background'),
            'segmented',
          ),
        ),
      );
    }
    const pair = h('div', { class: 'dc-export-pair' });
    pair.append(
      field(
        'theme',
        radioGroup(
          'Theme',
          [
            { value: 'light' as const, label: 'Light' },
            { value: 'dark' as const, label: 'Dark' },
          ],
          choices.theme,
          (theme) => change({ theme }, 'theme'),
          'segmented',
        ),
      ),
    );
    if (choices.format === 'png') {
      pair.append(
        field(
          'scale',
          radioGroup(
            'Scale',
            [
              { value: '1', label: '1x' },
              { value: '2', label: '2x' },
              { value: '4', label: '4x' },
            ],
            String(choices.scale),
            (scale) => change({ scale: Number(scale) as BoardScale }, 'scale'),
            'segmented',
          ),
        ),
      );
    }
    fields.append(pair);
    if (choices.format === 'pdf') {
      const holder = h('div', { class: 'dc-export-check dc-export-comments' });
      const comments = mountCheckbox(holder, {
        label: 'Include comments',
        description: 'Numbers each pin on its page, then lists the comments after it.',
        checked: choices.includeComments,
        onChange: (on) => {
          comments.update({ checked: on });
          change({ includeComments: on }, 'format');
        },
      });
      fieldScope.own(comments);
      fields.append(holder);
    }
  };

  const paintOutcome = (): void => {
    const busy = isBusy(options.slug);
    const said = boardExportSummary(context, choices);
    summary.textContent = busy ? `${BUSY_LINE} It shows in the notice behind this sheet.` : said.line;
    summary.dataset.tone = busy ? 'muted' : 'default';
    note.textContent = said.note ?? '';
    note.hidden = busy || said.note === null;
    failure.textContent = startError ?? '';
    failure.hidden = startError === null;
    const action = FORMATS.find((one) => one.id === choices.format)?.action ?? 'Export';
    // Nothing to draw: the line above says so, and only the Board ZIP can still be made.
    go.set({ label: starting || busy ? 'Exporting…' : action, loading: starting, disabled: busy || boardExportIsEmpty(context, choices) });
  };

  const start = async (): Promise<void> => {
    if (starting || isBusy(options.slug) || boardExportIsEmpty(context, choices)) return;
    starting = true;
    startError = null;
    paintOutcome();
    try {
      const saved = await options.beforeStart();
      // Cancel or Escape while the board was being saved: nothing is started.
      if (closed) return;
      if (!saved) {
        startError = NOT_SAVED_SENTENCE;
      } else {
        const job = await startExport(boardExportBody(options.slug, context, choices));
        const { what: _what, ...keep } = choices;
        void host.storage.set(boardExportKey(options.slug), keep);
        starting = false;
        sheet.close();
        options.onStarted(job);
        return;
      }
    } catch (error) {
      startError = errorText(error);
    }
    starting = false;
    paintOutcome();
    go.el.focus();
  };

  scope.add(watchExports(options.slug, () => paintOutcome()));
  paintFields();
  paintOutcome();
  queueMicrotask(() => fields.querySelector<HTMLInputElement>('[data-field="format"] input:checked')?.focus({ preventScroll: true }));
  void host.storage.get(boardExportKey(options.slug)).then(
    (raw) => {
      if (!sheet.el.isConnected || touched) return;
      choices = initialBoardChoices(context, readRememberedBoardExport(raw));
      paintFields();
      paintOutcome();
      queueMicrotask(() => fields.querySelector<HTMLInputElement>('[data-field="format"] input:checked')?.focus({ preventScroll: true }));
    },
    () => undefined,
  );
  return sheet;
};
