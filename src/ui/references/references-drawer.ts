// The References drawer (documentation/specs/phase-3-technical.md AD-15): what the design's references folder holds, a
// way to add to it (files, or a web page picture), a note per file, Remove with Undo, and one button that writes a
// sentence in the ask bar for the agent. It fills the view's sheet; the controller (`references-controller.ts`) holds
// the state and the requests, the model (`model/references-model.ts`) the words.
//
// Four states: the skeleton while it reads, the list, an empty folder that says how to fill it, and an error that
// keeps the last list and offers Try again. "Tell the agent" never sends: it only fills the ask bar.

import { createScope, h, replace } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { banner, bannerWithActions, btn, iconBtn } from '../components/kit.ts';
import type { ReferenceView } from '../../shared/api.ts';
import { REFERENCE_NOTE_MAX } from '../../shared/limits.ts';
import { shownName } from '../model/attach-model.ts';
import { addOffReason, addingLine, isPictureType, newestFirst, noteChanged, noteCounter, REFS_COPY, referencesLabel, rowMeta, rowName, tellAgentText, usedLine } from '../model/references-model.ts';
import type { CaptureHandle } from '../capture/capture-sheet.ts';
import type { ReferencesController, RefsState } from './references-controller.ts';

export type DrawerOptions = {
  controller: ReferencesController;
  locale: string;
  /** The web page capture panel (WP-H, src/ui/capture) that opens inside this drawer; null leaves the entry out. */
  capture: CaptureHandle | null;
  /** Why Capture is off right now (Chrome missing), or null. */
  captureOff: () => string | null;
  /** Writes the sentence in the ask bar and puts focus there; returns false when there is no bar. */
  onTell: (text: string) => boolean;
  /** The folder is a link or the design is on show as an old version: adding is off with this reason. */
  addOff: () => string | null;
};

export type DrawerHandle = { el: HTMLElement; foot: HTMLElement; paint: () => void; dispose: () => void };

const ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.svg,.pdf,.md,.markdown,.txt,image/*,application/pdf,text/plain,text/markdown';

export const mountReferencesDrawer = (options: DrawerOptions): DrawerHandle => {
  const { controller, locale } = options;
  const scope = createScope();
  const picker = h('input', { type: 'file', multiple: true, accept: ACCEPT, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  const lede = h('p', { class: 'dc-refs-lede' }, REFS_COPY.lede);
  const used = h('p', { class: 'dc-refs-used', role: 'status' });
  const addButton = btn({ label: REFS_COPY.addFiles, variant: 'default', size: 'sm', icon: 'plus', emphasis: 'primary', onClick: () => picker.click() });
  const captureButton = btn({ label: REFS_COPY.capture, variant: 'outline', size: 'sm', icon: 'link', onClick: () => {
      if (options.capture?.isOpen()) options.capture.close();
      else options.capture?.open();
    },
  });
  const reason = h('p', { class: 'dc-refs-reason', role: 'status' });
  const actions = h('div', { class: 'dc-refs-actions' }, addButton.el, options.capture ? captureButton.el : null);
  const status = h('div', { class: 'dc-refs-status', 'aria-live': 'polite' });
  const list = h('div', { class: 'dc-refs-list' });
  const el = h('div', { class: 'dc-refs' }, picker, h('div', { class: 'dc-refs-head' }, lede, used, actions, reason), options.capture?.el ?? null, status, list);

  const tellButton = btn({ label: REFS_COPY.tell, variant: 'outline', size: 'sm', icon: 'chat', onClick: () => tell() });
  const tellHint = h('span', { class: 'dc-refs-tell-hint', role: 'status' });
  const foot = h('div', { class: 'dc-refs-foot' }, tellHint, tellButton.el);

  /** The notes the person has typed but the service does not have yet, by file name: kept across repaints. */
  const drafts = new Map<string, string>();
  /** What each note's line under the box says: it survives the repaint a save causes. */
  const hints = new Map<string, { text: string; tone: 'info' | 'success' | 'error' }>();

  const tell = (): void => {
    const load = controller.state().load;
    const references = load.kind === 'ready' ? load.references : load.kind === 'error' ? (load.previous?.references ?? []) : [];
    const text = tellAgentText(references, controller.recent());
    if (text === null) {
      tellHint.textContent = REFS_COPY.tellNone;
      tellHint.dataset.tone = 'warning';
      return;
    }
    const ok = options.onTell(text);
    tellHint.textContent = ok ? REFS_COPY.tellHint : 'There is no message box to write in. Open the design on its own first.';
    tellHint.dataset.tone = ok ? 'info' : 'warning';
  };

  const onPicked = (): void => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    if (files.length > 0) void controller.add(files);
  };
  picker.addEventListener('change', onPicked);

  // ---------------------------------------------------------------- rows

  const thumb = (reference: ReferenceView): HTMLElement => {
    const box = h('span', { class: 'dc-ref-thumb', 'aria-hidden': 'true' }, icon(isPictureType(reference.type) ? 'image' : 'page', 18));
    if (isPictureType(reference.type) || reference.type === 'pdf') {
      void controller.preview(reference).then((answer) => {
        if (answer.dataUrl === null) return;
        const img = h('img', { src: answer.dataUrl, alt: '', draggable: false, loading: 'lazy' });
        box.replaceChildren(img);
        box.dataset.loaded = 'true';
      });
    }
    return box;
  };

  const showHint = (name: string, text: string, tone: 'info' | 'success' | 'error'): void => {
    hints.set(name, { text, tone });
    const live = list.querySelector<HTMLElement>(`.dc-ref[data-name="${CSS.escape(name)}"] .dc-ref-note-hint`);
    if (live) {
      live.textContent = text;
      live.dataset.tone = tone;
    }
  };

  const saveNote = async (reference: ReferenceView, area: HTMLTextAreaElement): Promise<void> => {
    if (!noteChanged(area.value, reference.note)) {
      drafts.delete(reference.name);
      return;
    }
    showHint(reference.name, REFS_COPY.noteSaving, 'info');
    const sent = area.value;
    const outcome = await controller.saveNote(reference.name, sent);
    if (outcome.ok) {
      // Words typed while the save was on its way are a newer draft: they stay.
      if (drafts.get(reference.name) === sent) drafts.delete(reference.name);
      showHint(reference.name, REFS_COPY.noteSaved, 'success');
    } else {
      showHint(reference.name, `${REFS_COPY.noteFailed} ${outcome.message}`, 'error');
    }
  };

  const row = (reference: ReferenceView): HTMLElement => {
    const nameId = `dc-ref-${Math.abs(hash(reference.name))}`;
    const noteId = `${nameId}-note`;
    const hint = h('span', { class: 'dc-ref-note-hint', role: 'status', 'aria-live': 'polite' });
    const counter = h('span', { class: 'dc-ref-counter', 'aria-hidden': 'true' });
    const area = h('textarea', {
      class: 'oc-sdk oc-sdk-input dc-ref-note',
      id: noteId,
      rows: 1,
      maxlength: REFERENCE_NOTE_MAX,
      placeholder: REFS_COPY.notePlaceholder,
      'aria-label': `Note for ${rowName(reference)}`,
      spellcheck: true,
    });
    area.value = drafts.get(reference.name) ?? reference.note;
    const fit = (): void => {
      area.style.height = 'auto';
      area.style.height = `${Math.min(area.scrollHeight, 140)}px`;
    };
    const paintCounter = (): void => {
      const c = noteCounter(area.value);
      counter.textContent = c.text;
      counter.dataset.near = c.near ? 'true' : 'false';
    };
    area.addEventListener('input', () => {
      drafts.set(reference.name, area.value);
      hints.delete(reference.name);
      hint.textContent = '';
      fit();
      paintCounter();
    });
    area.addEventListener('blur', () => void saveNote(reference, area));
    area.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && drafts.has(reference.name)) {
        event.preventDefault();
        event.stopPropagation();
        drafts.delete(reference.name);
        area.value = reference.note;
        fit();
        paintCounter();
      }
    });
    const said = hints.get(reference.name);
    if (said !== undefined) {
      hint.textContent = said.text;
      hint.dataset.tone = said.tone;
    }
    queueMicrotask(() => {
      fit();
      paintCounter();
    });
    const remove = iconBtn({ icon: 'trash', label: `Remove ${rowName(reference)}`, size: 'sm', onClick: () => void controller.remove(reference.name) });
    remove.classList.add('dc-ref-remove');
    const sourceTitle = reference.source?.url;
    return h(
      'li',
      { class: 'dc-ref', 'data-name': reference.name },
      thumb(reference),
      h(
        'div',
        { class: 'dc-ref-main' },
        h('div', { class: 'dc-ref-line' }, h('span', { class: 'dc-ref-name', id: nameId, title: reference.path }, rowName(reference)), remove),
        h('span', { class: 'dc-ref-meta', title: sourceTitle }, rowMeta(reference, locale)),
        area,
        h('div', { class: 'dc-ref-foot' }, hint, counter),
      ),
    );
  };

  // ---------------------------------------------------------------- the drawer

  const skeleton = (): HTMLElement =>
    h('div', { class: 'dc-refs-skel', role: 'status', 'aria-label': REFS_COPY.loading }, ...[0, 1, 2].map(() => h('div', { class: 'dc-refs-skel-row' }, h('span', { class: 'dc-refs-skel-thumb' }), h('span', { class: 'dc-refs-skel-lines' }, h('span'), h('span')))));

  const adding = (state: RefsState): HTMLElement | null => {
    const run = state.adding;
    if (run === null) return null;
    const done = run.files.filter((file) => file.state === 'added').length;
    const stop = btn({ label: run.stopping ? 'Stopping…' : 'Stop', variant: 'outline', size: 'xs', disabled: run.stopping, onClick: () => controller.stop() });
    return h(
      'div',
      { class: 'dc-refs-adding', role: 'group', 'aria-label': 'Adding files' },
      h('div', { class: 'dc-refs-adding-head' }, h('span', { class: 'dc-refs-adding-line' }, addingLine(done, run.of)), stop.el),
      h('div', { class: 'dc-refs-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': run.of, 'aria-valuenow': done, 'aria-label': 'Files added' }, h('span', { style: `width:${run.of === 0 ? 0 : Math.round((done / run.of) * 100)}%` })),
    );
  };

  const paintStatus = (state: RefsState): void => {
    const nodes: Array<HTMLElement | null> = [adding(state)];
    if (state.result !== null && state.adding === null) {
      const result = state.result;
      const dismiss = btn({ label: 'Dismiss', variant: 'ghost', size: 'xs', onClick: () => controller.dismissResult() });
      nodes.push(
        h(
          'div',
          { class: 'dc-banner' },
          ...bannerWithActions(result.notice.tone, result.notice.title, result.notice.lines.length > 0 ? [h('ul', { class: 'dc-refs-lines' }, ...result.notice.lines.map((line) => h('li', null, line)))] : [], [dismiss.el]),
        ),
      );
    }
    if (state.undo !== null) {
      const undo = btn({ label: REFS_COPY.undo, variant: 'outline', size: 'xs', onClick: () => void controller.undo() });
      nodes.push(h('div', { class: 'dc-banner' }, ...bannerWithActions('info', `Removed ${shownName(state.undo.name)}.`, [], [undo.el])));
    }
    if (state.problem !== null) {
      const dismiss = btn({ label: 'Dismiss', variant: 'ghost', size: 'xs', onClick: () => controller.dismissProblem() });
      nodes.push(h('div', { class: 'dc-banner' }, ...bannerWithActions('error', state.problem, [], [dismiss.el])));
    }
    replace(status, ...nodes);
  };

  const paintList = (state: RefsState): void => {
    const load = state.load;
    if (load.kind === 'loading') {
      replace(list, skeleton());
      return;
    }
    if (load.kind === 'gone') {
      replace(list, banner({ tone: 'warning', title: REFS_COPY.gone, body: REFS_COPY.goneBody }));
      return;
    }
    const ready = load.kind === 'ready' ? load : load.previous;
    const blocks: Array<HTMLElement | null> = [];
    if (load.kind === 'error') {
      const retry = btn({ label: REFS_COPY.tryAgain, variant: 'outline', size: 'sm', onClick: () => void controller.refresh() });
      blocks.push(h('div', { class: 'dc-banner' }, ...bannerWithActions('error', REFS_COPY.couldntRead, [load.message, ready ? ' The list below is what was here a moment ago.' : ''], [retry.el])));
    }
    if (ready === null) {
      replace(list, ...blocks);
      return;
    }
    if (ready.references.length === 0) {
      blocks.push(
        h(
          'div',
          { class: 'dc-refs-empty' },
          h('span', { class: 'dc-refs-empty-icon', 'aria-hidden': 'true' }, icon('image', 22)),
          h('p', { class: 'dc-refs-empty-title' }, REFS_COPY.emptyTitle),
          h('p', { class: 'dc-refs-empty-body' }, REFS_COPY.emptyBody),
        ),
      );
    } else {
      const items = newestFirst(ready.references).map(row);
      blocks.push(h('ul', { class: 'dc-refs-ul', 'aria-label': referencesLabel(ready.references.length + ready.more) }, ...items));
      if (ready.more > 0) blocks.push(h('p', { class: 'dc-refs-more' }, REFS_COPY.more(ready.more)));
    }
    replace(list, ...blocks);
  };

  const paintHead = (state: RefsState): void => {
    const ready = state.load.kind === 'ready' ? state.load : state.load.kind === 'error' ? state.load.previous : null;
    used.textContent = ready ? usedLine(ready.references.length, ready.more, ready.bytes, locale) : '';
    const busy = state.adding !== null;
    const limit = ready ? addOffReason(ready.references.length, ready.more) : null;
    const off = state.load.kind === 'gone' ? REFS_COPY.gone : (options.addOff() ?? limit);
    addButton.set({ disabled: busy || off !== null });
    const captureWhy = off ?? options.captureOff();
    captureButton.set({ disabled: captureWhy !== null, pressed: options.capture?.isOpen() ?? false });
    const why = off ?? (options.capture ? options.captureOff() : null);
    reason.textContent = why ?? '';
    reason.hidden = why === null;
    const nothing = ready === null || ready.references.length === 0;
    tellButton.set({ disabled: nothing });
    // A button that is off says why; the line goes again once there is something to tell about.
    if (nothing && tellHint.textContent === '') {
      tellHint.textContent = REFS_COPY.tellNone;
      tellHint.dataset.tone = 'info';
    } else if (!nothing && tellHint.textContent === REFS_COPY.tellNone) tellHint.textContent = '';
  };

  /** Focus and half typed notes survive a repaint: the note a person is writing is never torn out from under them. */
  const paint = (): void => {
    const active = document.activeElement;
    const typing = active instanceof HTMLTextAreaElement && el.contains(active) ? { name: active.closest<HTMLElement>('.dc-ref')?.dataset.name ?? null, start: active.selectionStart, end: active.selectionEnd } : null;
    const state = controller.state();
    paintHead(state);
    paintStatus(state);
    paintList(state);
    if (typing?.name) {
      const area = list.querySelector<HTMLElement>(`.dc-ref[data-name="${CSS.escape(typing.name)}"] textarea`);
      if (area instanceof HTMLTextAreaElement) {
        area.focus();
        area.setSelectionRange(typing.start, typing.end);
      }
    }
  };

  scope.add(controller.subscribe(paint));
  paint();
  void controller.refresh(true);
  return {
    el,
    foot,
    paint,
    dispose: () => {
      picker.removeEventListener('change', onPicked);
      scope.dispose();
    },
  };
};

/** A small stable number for an element id; the name itself may hold anything. */
const hash = (text: string): number => {
  let value = 0;
  for (let i = 0; i < text.length; i += 1) value = (value * 31 + text.charCodeAt(i)) | 0;
  return value;
};
