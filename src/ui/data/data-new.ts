// Making a data page from a file (documentation/specs/phase-4-data.md "From a file"; technical AD-D22): the Data
// tile's New flow. Drop, paste or choose a CSV, TSV or JSON file (the tile itself takes a drop too), see how it reads
// in the import preview, say what you want to know, Start. Three steps: drop, type, Start.
//
// Start sends the file first (its progress and Stop in the sheet), so stopping leaves nothing behind; then it makes
// the data page (`POST /artifacts`), adds the file as its first source (`POST /data/:slug/sources`) and asks the agent,
// in a new linked chat, to build the first dashboard from it. Each step is kept when a later one fails: Try again goes
// on from where it stopped, and the file, the choices and the question are never lost.

import { shownName } from '../../shared/data/read/bytes.ts';
import { errorText, h } from '../components/dom.ts';
import { textField } from '../components/fields.ts';
import { toast } from '../components/actions.ts';
import { icon } from '../components/icons.ts';
import { btn, openSheet } from '../components/kit.ts';
import { client, flows, host } from '../guest.ts';
import {
  acceptDataFile,
  addFailedLine,
  madeClosedLine,
  madeNotAddedLine,
  notAddedLine,
  DATA_FILE_ACCEPT,
  FILE_TYPES_LINE,
  pageTitleOf,
  pastedFileName,
  pickOneFile,
  type ImportFormat,
} from '../model/data-import-model.ts';
import { dataLayoutOf } from '../model/data-view-model.ts';
import { currentDevice } from '../components/device.ts';
import { fileSize } from '../model/format.ts';
import { noteMadeType, type NewContext, type NewPrefill } from '../types/registry.ts';
import { freeUpload } from './data-upload.ts';
import { mountImportPreview, mountUploadLine, type ImportPreviewHandle } from './import-preview.ts';

export const DATA_QUESTION_LABEL = 'What do you want to know?';
export const DATA_QUESTION_PLACEHOLDER = 'Which regions grew fastest this quarter, and why?';
const QUESTION_MAX = 2_000;

/** The message the agent gets with the file: the person's question, or a plain first ask. */
export const firstAskText = (question: string, fileName: string): string => {
  const words = question.trim();
  const ask = words === '' ? 'Build a first dashboard from it: the headline numbers, a chart or two and a table.' : words;
  return `I added ${shownName(fileName)} to this data page as its first source. ${ask}`;
};

/** Files out of a drop or a paste; pasted text becomes a file named for what it looks like. */
export const filesOf = (transfer: DataTransfer | null): File[] => {
  if (transfer === null) return [];
  const files = [...transfer.files];
  if (files.length > 0) return files;
  const text = transfer.getData('text/plain');
  return text.trim() === '' ? [] : [new File([text], pastedFileName(text), { type: 'text/plain' })];
};

/** A drag that carries files (or text to paste in), so the drop target lights up only for something it takes. */
export const dragCarriesData = (event: DragEvent): boolean => [...(event.dataTransfer?.types ?? [])].some((type) => type === 'Files');

export const openDataNew = (ctx: NewContext, prefill: NewPrefill = {}): void => {
  const device = currentDevice();
  const layout = dataLayoutOf(ctx.surface ?? 'page', device);
  const phone = layout === 'phone';
  const compact = layout !== 'page';
  const locale = host.snapshot()?.locale || 'en-US';
  let file: File | null = null;
  let format: ImportFormat = 'delimited';
  let preview: ImportPreviewHandle | null = null;
  let question = prefill.brief ?? '';
  /** What Start already did, so Try again goes on from there. */
  let made: { uploadId: string | null; slug: string | null; title: string | null; added: boolean } = { uploadId: null, slug: null, title: null, added: false };
  let starting = false;
  /**
   * Closed (Cancel, Escape, the close button): Start stops where it is. During the upload nothing is made and the staged
   * file is freed. Once the file is in, the page is being made: it is finished with its file (a make that fails frees
   * the file), but no page opens and no chat starts, and a quiet line says where it went.
   */
  let closed = false;

  const sheet = openSheet(ctx.host, {
    title: 'New data page',
    variant: 'dialog',
    subtitle: 'Add a file, say what you want to know, and the agent builds the page from it.',
    onClose: () => {
      closed = true;
      line.cancel();
      preview?.dispose();
      // A file sent by an earlier Start that never became a source (Try again was showing): free it now.
      if (!starting && !made.added && made.uploadId !== null) {
        void freeUpload(made.uploadId);
        made.uploadId = null;
      }
    },
  });
  sheet.el.classList.add('dc-data-import-sheet', 'dc-data-new-sheet');
  sheet.el.dataset.compact = String(compact);
  sheet.el.dataset.layout = layout;

  // ---------------------------------------------------------------- the drop zone
  const picker = h('input', { type: 'file', accept: DATA_FILE_ACCEPT, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  const choose = btn({ label: 'Choose file…', variant: 'outline', size: phone ? 'default' : 'sm', icon: 'plus', onClick: () => picker.click() });
  const dropProblem = h('p', { class: 'dc-form-error dc-data-drop-problem', role: 'alert', hidden: true });
  const drop = h(
    'div',
    { class: 'dc-data-drop', 'data-over': 'false' },
    h('span', { class: 'dc-data-drop-mark', 'aria-hidden': 'true' }, icon('chart', 20)),
    h('p', { class: 'dc-data-drop-title' }, phone ? 'Choose a file' : 'Drop a file here, or paste rows'),
    h('p', { class: 'dc-data-drop-types' }, FILE_TYPES_LINE),
    choose.el,
  );
  const dropArea = h('div', { class: 'dc-data-drop-area' }, drop, dropProblem);

  // ---------------------------------------------------------------- the file and its preview
  const fileName = h('span', { class: 'dc-data-file-name' });
  const fileMeta = h('span', { class: 'dc-data-file-meta' });
  const change = btn({ label: 'Change file', variant: 'ghost', size: phone ? 'default' : 'xs', onClick: () => picker.click() });
  const fileRow = h('div', { class: 'dc-data-file', hidden: true }, h('span', { class: 'dc-data-file-mark', 'aria-hidden': 'true' }, icon('document', 16)), h('span', { class: 'dc-data-file-text' }, fileName, fileMeta), change.el);
  const previewSlot = h('div', { class: 'dc-data-preview-slot' });

  // ---------------------------------------------------------------- the question
  const questionHost = h('div', { class: 'dc-data-question' });
  const questionField = textField(questionHost, {
    label: DATA_QUESTION_LABEL,
    value: question,
    multiline: true,
    rows: 2,
    placeholder: DATA_QUESTION_PLACEHOLDER,
    helper: 'Optional. The agent reads this with your file.',
    onChange: (next) => {
      question = next;
      questionField.update({ error: next.length > QUESTION_MAX ? `Keep it under ${QUESTION_MAX.toLocaleString(locale)} characters.` : undefined });
    },
  });

  const line = mountUploadLine({ compact: phone });
  const cancel = btn({ label: 'Cancel', variant: 'ghost', size: phone ? 'default' : 'sm', onClick: () => sheet.close() });
  const start = btn({ label: 'Start', variant: 'default', emphasis: 'primary', size: phone ? 'default' : 'sm', disabled: true, title: 'Add a file first', onClick: () => void go() });

  const paintStart = (): void => {
    const state = preview?.state();
    const ready = state?.kind === 'ready';
    start.set({ disabled: !ready || starting, title: file === null ? 'Add a file first' : state?.kind === 'reading' ? 'Wait for the preview first' : state?.kind === 'refused' ? 'This file can’t be added as it is. Choose another.' : '' });
  };

  const takeFile = (next: File): void => {
    if (starting) return;
    const accepted = acceptDataFile(next.name, next.size);
    if (!accepted.ok) {
      dropProblem.textContent = accepted.message;
      dropProblem.hidden = false;
      // A refused file never replaces one that was fine.
      if (file === null) drop.focus();
      return;
    }
    dropProblem.hidden = true;
    sheet.markEdited();
    line.clear();
    preview?.dispose();
    file = next;
    format = accepted.format;
    // The old file's staged copy, if an earlier Start sent it and it never became a source, isn't needed now.
    if (!made.added && made.uploadId !== null) void freeUpload(made.uploadId);
    // A page already made (its add was refused) stays the one Start fills: a new file never makes a second page.
    made = { uploadId: null, slug: made.slug, title: made.title, added: false };
    start.set({ label: 'Start' });
    fileName.textContent = shownName(next.name);
    fileName.title = shownName(next.name);
    fileMeta.textContent = fileSize(next.size, locale);
    fileRow.hidden = false;
    drop.hidden = true;
    preview = mountImportPreview({ file: next, format, layout, onState: () => paintStart() });
    previewSlot.replaceChildren(preview.el);
    paintStart();
    change.el.focus({ preventScroll: true });
  };

  const takeFiles = (files: readonly File[]): void => {
    const one = pickOneFile(files);
    if (one.kind === 'many') {
      dropProblem.textContent = one.message;
      dropProblem.hidden = false;
    } else if (one.kind === 'one') takeFile(one.file);
  };

  picker.addEventListener('change', () => {
    takeFiles([...(picker.files ?? [])]);
    picker.value = '';
  });

  // Drag a file anywhere over the sheet: the drop zone (or the file row) lights up; drop takes it. Paste works too.
  const panel = sheet.el.querySelector<HTMLElement>('.dc-sheet-panel') ?? sheet.el;
  let depth = 0;
  const lit = (on: boolean): void => {
    drop.dataset.over = String(on);
    panel.dataset.dropOver = String(on);
  };
  panel.addEventListener('dragenter', (event) => {
    if (!dragCarriesData(event) || starting) return;
    event.preventDefault();
    depth += 1;
    lit(true);
  });
  panel.addEventListener('dragover', (event) => {
    if (!dragCarriesData(event) || starting) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  panel.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) lit(false);
  });
  panel.addEventListener('drop', (event) => {
    depth = 0;
    lit(false);
    if (!dragCarriesData(event)) return;
    event.preventDefault();
    takeFiles(filesOf(event.dataTransfer));
  });
  panel.addEventListener('paste', (event) => {
    // Typing in the question pastes words there, not a file.
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
    const files = filesOf(event.clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    takeFiles(files);
  });

  // ---------------------------------------------------------------- Start
  const go = async (): Promise<void> => {
    const chosen = file;
    const ready = preview?.toAdd();
    if (chosen === null || !ready || starting) return;
    if (question.length > QUESTION_MAX) {
      questionHost.querySelector<HTMLElement>('textarea')?.focus();
      return;
    }
    starting = true;
    start.set({ loading: true });
    change.set({ disabled: true });
    preview?.setDisabled(true);
    const directory = host.snapshot()?.directory ?? null;
    try {
      if (made.uploadId === null) {
        made.uploadId = await line.send(chosen);
        if (made.uploadId === null) return;
      }
      // No check for a close here: a close during the upload cancels it (send returns null above), and the next step
      // that can see a close is after the page is made (QA round 3: a probe closing across the upload's end never
      // reached one).
      if (made.slug === null) {
        const created = await client.call('POST /artifacts', { body: { type: 'data', title: pageTitleOf(chosen.name), brief: question.trim(), projectDirectory: directory } });
        made.slug = created.slug;
        made.title = created.summary.title ?? pageTitleOf(chosen.name);
      }
      const slug = made.slug;
      // From here the page exists: closing the sheet still adds the file, so the page isn't left without it.
      if (!made.added) {
        const page = await client.call('GET /data/:slug', { params: { slug } });
        await client.call('POST /data/:slug/sources', { params: { slug }, body: { uploadId: made.uploadId, name: chosen.name, read: ready.read, columns: ready.columns, baseSha: page.definitionSha } });
        made.added = true;
      }
      noteMadeType(slug, 'data');
      if (closed) {
        // The person closed the sheet: no page opens and no chat starts (a chat is a paid turn they didn't wait for).
        toast('success', madeClosedLine(made.title ?? pageTitleOf(chosen.name)));
        return;
      }
      line.clear();
      sheet.close();
      ctx.onCreated(slug);
      try {
        await flows.ask(slug, { text: firstAskText(question, chosen.name), link: { sessionId: null, projectDirectory: directory } });
        toast('success', 'Data page made. The agent is building the first dashboard.');
      } catch (error) {
        toast('error', `The data page was made, but the chat didn’t start. ${errorText(error)} Use Continue in chat on the page.`);
      }
    } catch (error) {
      if (closed) {
        // Nobody is looking at the sheet: a page that was made says so; a file that never became a source is freed.
        if (made.slug !== null) toast('error', madeNotAddedLine(made.title ?? pageTitleOf(chosen.name), chosen.name));
        if (!made.added && made.uploadId !== null) {
          void freeUpload(made.uploadId);
          made.uploadId = null;
        }
        return;
      }
      line.fail(made.slug === null ? addFailedLine(chosen.name, errorText(error)) : notAddedLine(chosen.name, errorText(error)));
      // A refused add may have used the staged file up: the next try sends it again. A failed make keeps it.
      if (made.slug !== null && !made.added) made.uploadId = null;
      start.set({ label: 'Try again' });
    } finally {
      starting = false;
      start.set({ loading: false });
      change.set({ disabled: false });
      preview?.setDisabled(false);
      paintStart();
    }
  };

  sheet.body.append(picker, dropArea, fileRow, previewSlot, questionHost, line.el);
  sheet.foot.append(cancel.el, start.el);
  if (prefill.file) takeFile(prefill.file);
  else queueMicrotask(() => choose.el.focus({ preventScroll: true }));
};
