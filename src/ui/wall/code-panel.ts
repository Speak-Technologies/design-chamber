// The Code panel's body (WP-C5b UI, AD-H4): the selected part's own style and the rules that apply, as text. A piece the file lets
// the user change is a plain text box with line numbers; one it doesn't says why and is read only. It draws what `feature-layers.ts`
// hands it (built by `model/code-model.ts`) and starts nothing: typing, Save and Revert go back to the feature, which owns the preview
// and the one `css` write.
//
// The page's CSS and names reach the DOM as text only (`textContent`, `value`), never as markup. No library, no CDN: a `<textarea>`
// and a gutter. Tab puts spaces in; Esc then Tab leaves the box, so the keyboard is never trapped.

import { h, nextId } from '../components/dom.ts';
import { btn, loadingRow, type BtnHandle } from '../components/kit.ts';
import { CODE_COPY, LEFTOVER_COPY, lineCount, TAB_SPACES, tabAction, type CodePiece, type Leftover, type TabState } from '../model/code-model.ts';

export type CodeView =
  | { kind: 'empty' }
  | { kind: 'loading'; title: string | null }
  | { kind: 'failed'; text: string; retry: boolean }
  | {
      kind: 'ready';
      /** Changes when the box should take `text` (another piece, a revert, a fresh read): typing alone never changes it. */
      resetKey: string;
      title: string;
      where: string;
      pieces: { id: string; label: string; place: string }[];
      activeId: string;
      piece: CodePiece;
      text: string;
      /** The line a refusal names (1-based), or null. */
      errorLine: number | null;
      note: { text: string; tone: 'muted' | 'warning' | 'error' } | null;
      /** Read only because of where the user is (a phone, an old version), not because of the piece. */
      lockedWhy: string | null;
      save: { disabled: boolean; reason: string | null; busy: boolean };
      /** A Save is on its way or the file is being read after it: the box takes no typing, and keeps focus and caret. */
      saving: boolean;
      revert: boolean;
      stale: boolean;
      /** Reload and try again is reading. */
      reloading: boolean;
      /** The preview shows on the part (typed text that passes the checks differs from what the file has). */
      previewing: boolean;
    };

/** Typed text the panel let go of, to read and copy; `note` answers the last Copy. */
export type LeftoverView = Leftover & { note: string | null };

export type CodeHandlers = {
  onPiece: (id: string) => void;
  onText: (text: string) => void;
  onSave: () => void;
  onRevert: () => void;
  onRetry: () => void;
  onReload: () => void;
  onCopyLeftover: () => void;
  onDismissLeftover: () => void;
};

export type CodePanelHandle = { el: HTMLElement; paint: (view: CodeView, leftover: LeftoverView | null) => void; focus: () => void; dispose: () => void };

export const mountCodePanel = (handlers: CodeHandlers): CodePanelHandle => {
  const titleEl = h('p', { class: 'dc-code-title' });
  const whereEl = h('p', { class: 'dc-code-where' });
  const pieceId = nextId('dc-code-piece');
  const pieceLabel = h('label', { class: 'dc-code-label', for: pieceId }, 'Style');
  const pieceSelect = h('select', { class: 'oc-sdk oc-sdk-input dc-code-piece', id: pieceId });
  const metaEl = h('p', { class: 'dc-code-meta' });
  const gutter = h('div', { class: 'dc-code-gutter', 'aria-hidden': 'true' });
  const areaId = nextId('dc-code-text');
  const hintId = nextId('dc-code-hint');
  const area = h('textarea', {
    class: 'oc-sdk oc-sdk-input dc-code-text',
    id: areaId,
    spellcheck: 'false',
    autocomplete: 'off',
    autocapitalize: 'off',
    wrap: 'off',
    'aria-label': 'CSS, one declaration a line',
    'aria-describedby': hintId,
  });
  const editor = h('div', { class: 'dc-code-editor' }, gutter, area);
  const hint = h('p', { class: 'dc-code-hint', id: hintId });
  const noteEl = h('p', { class: 'dc-code-note', role: 'status', hidden: true });
  const stateHost = h('div', { class: 'dc-code-state' });
  const body = h('div', { class: 'dc-code-body' }, titleEl, whereEl, h('div', { class: 'dc-code-pick' }, pieceLabel, pieceSelect), metaEl, editor);
  // The hint and the answer stay in view under the text, whatever its height: only the part above them scrolls.
  const notes = h('div', { class: 'dc-code-notes' }, hint, noteEl);
  const revert: BtnHandle = btn({ label: CODE_COPY.revert, variant: 'outline', size: 'sm', onClick: () => handlers.onRevert() });
  const reload: BtnHandle = btn({ label: 'Reload and try again', variant: 'outline', size: 'sm', onClick: () => handlers.onReload() });
  const save: BtnHandle = btn({ label: CODE_COPY.save, variant: 'default', size: 'sm', onClick: () => handlers.onSave() });
  const foot = h('div', { class: 'dc-code-foot' }, revert.el, reload.el, save.el);
  // "Your text": words the panel could not keep on their rule, never put anywhere else. Read only, to select or copy.
  const leftTitleId = nextId('dc-code-left');
  const leftWhy = h('p', { class: 'dc-code-left-why' });
  const leftText = h('textarea', { class: 'oc-sdk oc-sdk-input dc-code-left-text', readonly: true, spellcheck: 'false', wrap: 'off', 'aria-labelledby': leftTitleId });
  const leftNote = h('p', { class: 'dc-code-left-note', role: 'status' });
  const copy: BtnHandle = btn({ label: LEFTOVER_COPY.copy, variant: 'outline', size: 'xs', icon: 'copy', onClick: () => handlers.onCopyLeftover() });
  const dismiss: BtnHandle = btn({ label: LEFTOVER_COPY.dismiss, variant: 'ghost', size: 'xs', onClick: () => handlers.onDismissLeftover() });
  dismiss.el.setAttribute('aria-label', 'Dismiss your text');
  const left = h(
    'section',
    { class: 'dc-code-left', 'aria-labelledby': leftTitleId, hidden: true },
    h('p', { class: 'dc-code-left-title', id: leftTitleId }, LEFTOVER_COPY.title),
    leftWhy,
    leftText,
    h('div', { class: 'dc-code-left-foot' }, leftNote, dismiss.el, copy.el),
  );
  // Your text, the state line and the part's CSS scroll together; the notes and the buttons under them stay in view.
  const scroller = h('div', { class: 'dc-code-scroll' }, left, stateHost, body);
  const el = h('div', { class: 'dc-code', 'data-kind': 'empty' }, scroller, notes, foot);

  let tab: TabState = { leaveNext: false };
  let resetKey = '';
  let lines = 0;
  let errorLine: number | null = null;

  let drawnError: number | null = null;
  const drawGutter = (): void => {
    const count = lineCount(area.value);
    if (count !== lines || errorLine !== drawnError) {
      lines = count;
      drawnError = errorLine;
      gutter.replaceChildren(...Array.from({ length: count }, (_, at) => h('span', { class: 'dc-code-line', 'data-error': String(errorLine === at + 1) }, String(at + 1))));
    }
    gutter.scrollTop = area.scrollTop;
  };

  area.addEventListener('input', () => {
    drawGutter();
    handlers.onText(area.value);
  });
  area.addEventListener('scroll', () => {
    gutter.scrollTop = area.scrollTop;
  });
  area.addEventListener('keydown', (event) => {
    const next = tabAction(tab, event.key, event.shiftKey);
    tab = next.state;
    if (event.key === 'Escape') {
      // Esc in the box is the user leaving it for the keys that follow (Tab); it must not close the whole panel.
      event.stopPropagation();
      return;
    }
    if (event.key === 'Tab' && next.insert && !area.readOnly) {
      event.preventDefault();
      area.setRangeText(TAB_SPACES, area.selectionStart, area.selectionEnd, 'end');
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      handlers.onSave();
    }
  });
  area.addEventListener('blur', () => {
    tab = { leaveNext: false };
  });
  pieceSelect.addEventListener('change', () => handlers.onPiece(pieceSelect.value));

  const paintLeft = (leftover: LeftoverView | null): void => {
    left.hidden = leftover === null;
    if (leftover === null) return;
    leftWhy.textContent = leftover.sentence;
    if (leftText.value !== leftover.text) leftText.value = leftover.text;
    copy.el.hidden = !leftover.copy;
    leftNote.textContent = leftover.note ?? '';
    leftNote.hidden = leftover.note === null;
  };

  const paint = (view: CodeView, leftover: LeftoverView | null): void => {
    paintLeft(leftover);
    el.dataset.kind = view.kind;
    body.hidden = view.kind !== 'ready';
    foot.hidden = view.kind !== 'ready';
    notes.hidden = view.kind !== 'ready';
    if (view.kind === 'empty') {
      stateHost.replaceChildren(h('p', { class: 'dc-code-empty' }, CODE_COPY.pick));
      return;
    }
    if (view.kind === 'loading') {
      stateHost.replaceChildren(loadingRow(CODE_COPY.loading));
      return;
    }
    if (view.kind === 'failed') {
      const retry = view.retry ? btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => handlers.onRetry() }).el : null;
      stateHost.replaceChildren(h('p', { class: 'dc-code-empty', role: 'alert' }, view.text), ...(retry === null ? [] : [retry]));
      return;
    }
    stateHost.replaceChildren();
    titleEl.textContent = view.title;
    whereEl.textContent = view.where;
    const signature = view.pieces.map((piece) => `${piece.id}|${piece.label}|${piece.place}`).join('\n');
    if (pieceSelect.dataset.sig !== signature) {
      pieceSelect.dataset.sig = signature;
      pieceSelect.replaceChildren(...view.pieces.map((piece) => h('option', { value: piece.id }, `${piece.label} (${piece.place})`)));
    }
    pieceSelect.value = view.activeId;
    const { piece } = view;
    const meta: string[] = [];
    if (piece.context.length > 0) meta.push(`Inside ${piece.context.join(' ')}`);
    if (piece.shared !== null) meta.push(CODE_COPY.shared(piece.shared));
    else if (piece.selector !== '') meta.push(`In ${piece.place}`);
    else meta.push(CODE_COPY.ownHint);
    metaEl.textContent = meta.join('. ');
    const editable = piece.editable && view.lockedWhy === null;
    area.readOnly = !editable || view.saving;
    area.dataset.editable = String(editable);
    if (view.resetKey !== resetKey) {
      resetKey = view.resetKey;
      area.value = view.text;
      tab = { leaveNext: false };
    }
    errorLine = view.errorLine;
    drawGutter();
    editor.dataset.error = String(view.errorLine !== null);
    area.setAttribute('aria-invalid', String(view.errorLine !== null));
    hint.textContent = editable ? `${CODE_COPY.tabHint} ${view.previewing ? CODE_COPY.previewHint : ''}`.trim() : '';
    hint.hidden = !editable;
    const why = view.lockedWhy ?? piece.reason;
    const note = view.note ?? (!editable && why !== null ? { text: why, tone: 'muted' as const } : null);
    noteEl.hidden = note === null;
    noteEl.textContent = note?.text ?? '';
    noteEl.dataset.tone = note?.tone ?? 'muted';
    revert.el.hidden = !editable;
    revert.set({ disabled: !view.revert });
    reload.el.hidden = !view.stale;
    reload.set({ loading: view.reloading, disabled: view.reloading });
    save.el.hidden = !editable;
    save.set({ disabled: view.save.disabled, loading: view.save.busy, title: view.save.reason ?? 'Save this as one change you can undo' });
  };

  return {
    el,
    paint,
    focus: () => {
      if (!area.hidden && el.dataset.kind === 'ready') area.focus({ preventScroll: true });
    },
    dispose: () => undefined,
  };
};
