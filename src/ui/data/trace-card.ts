// The trace card (documentation/specs/phase-4-data.md "Number tracing", technical AD-D14): where a number came from.
// On the full-screen page it hangs from the number (the app's anchored popover); on the rail and the phone it is the
// rail's bottom card. It loads, then shows the value as shown and unrounded, the dataset and columns, the rows used
// and the filters, the formula, the source and its age, and Show rows. Escape closes it and gives focus back to the
// number. Every string is the service's answer cleaned by `traceView` and drawn with textContent.

import type { DataTraceResponse } from '../../shared/api.ts';
import { errorText, h } from '../components/dom.ts';
import { btn, loadingRow, openPopover, openSheet } from '../components/kit.ts';
import { TRACE_TITLE, traceDialogName, traceView, traceWhat, traceWorkingChanged, type TraceView } from '../model/data-trace-model.ts';
import type { DataLayout } from '../model/data-view-model.ts';

export { TRACE_TITLE };

export type TraceCardOptions = {
  host: HTMLElement;
  /** The number's button: the popover hangs from it and focus goes back to it. */
  anchor: HTMLButtonElement;
  layout: DataLayout;
  locale: string;
  /** The mark's own label ("March, EU"): which group the card is about until the service names it. */
  markLabel: string;
  load: () => Promise<DataTraceResponse>;
  /** A line under the working: what it does not take into account (clicks on bars). */
  note?: string;
  onShowRows: (view: TraceView) => void;
  onClosed?: () => void;
};

export type TraceCard = {
  close: () => void;
  /** The number was drawn again: hang the card from the new button (focus goes back to it on close). */
  reanchor: (next: HTMLButtonElement) => void;
  /** The button it hangs from now. */
  anchor: () => HTMLButtonElement;
  /**
   * Load the working again (the agent rewrote the number): quietly, the old working dimmed until the new one is in and
   * focus kept, any older load ignored. `done` hears whether the working changed, stayed the same or couldn't be read.
   */
  reload: (done: (outcome: 'changed' | 'same' | 'failed') => void) => void;
};

const line = (label: string, ...value: (Node | string | null)[]): HTMLElement => h('div', { class: 'dc-data-trace-line' }, h('dt', null, label), h('dd', null, ...value));

const viewOf = (view: TraceView, what: string | null, onShowRows: () => void, note: string | null): { body: HTMLElement[]; foot: HTMLElement[] } => {
  // First, which group this is (a slice, a bar, or Other and its members): plain words that wrap.
  const group = what === null ? null : h('p', { class: 'dc-data-trace-what' }, what);
  const value = h('p', { class: 'dc-data-trace-value' }, view.shown);
  const exact = view.exact === null ? null : h('p', { class: 'dc-data-trace-exact' }, `Exactly ${view.exact}`);
  const list = h('dl', { class: 'dc-data-trace-list' });
  list.append(line('Dataset', view.dataset));
  if (view.columns !== '') list.append(line('Columns', view.columns));
  list.append(line('Rows', view.rows));
  if (view.formula !== null) list.append(line('Formula', h('span', null, view.formula.explain), h('code', { class: 'dc-data-trace-code' }, view.formula.text)));
  const sourceCode = h('pre', { class: 'dc-data-trace-code dc-data-trace-source' }, view.source.head);
  const source: (Node | string | null)[] = [h('span', null, view.source.kind)];
  if (view.source.head !== '') source.push(sourceCode);
  if (view.source.more) {
    const all = btn({ label: 'Show all', variant: 'ghost', size: 'sm', onClick: () => {
      sourceCode.textContent = view.source.full;
      all.el.remove();
    } });
    source.push(all.el);
  }
  if (view.source.age !== null) source.push(h('span', { class: 'dc-data-trace-muted' }, view.source.age));
  if (view.source.mark !== null) source.push(h('span', { class: 'dc-data-chip', 'data-tone': 'info' }, view.source.mark));
  list.append(line('Source', ...source));
  const rows = btn({ label: 'Show rows', variant: 'outline', size: 'sm', icon: 'list', onClick: onShowRows });
  return { body: [...(group ? [group] : []), value, ...(exact ? [exact] : []), list, ...(note === null ? [] : [h('p', { class: 'dc-data-trace-muted dc-data-trace-note' }, note)])], foot: [rows.el] };
};

export const openTraceCard = (options: TraceCardOptions): TraceCard => {
  let closed = false;
  let anchor = options.anchor;
  let moveAnchor: (next: HTMLButtonElement) => void = () => undefined;
  const onClose = (): void => {
    closed = true;
    options.onClosed?.();
  };
  let body: HTMLElement;
  let foot: HTMLElement;
  let close: () => void;
  let reposition: () => void = () => undefined;
  if (options.layout === 'page') {
    const pop = openPopover(options.host, options.anchor, { title: TRACE_TITLE, onClose });
    pop.el.classList.add('dc-data-trace');
    body = pop.body;
    foot = pop.foot;
    close = () => pop.close();
    reposition = pop.reposition;
    moveAnchor = (next) => pop.reanchor(next);
  } else {
    // The rail's bottom card is not modal: it closes on Escape while focus is in it, and gives focus back here.
    const sheet = openSheet(options.host, {
      title: TRACE_TITLE,
      variant: 'bottom',
      onClose: () => {
        onClose();
        if (anchor.isConnected) anchor.focus();
      },
    });
    sheet.el.classList.add('dc-data-trace');
    body = sheet.body;
    foot = sheet.foot;
    close = () => sheet.close();
  }
  body.setAttribute('aria-live', 'polite');
  // The dialog's name says which group it is about, not just the title: the mark's label now, the service's once read.
  const dialog = body.closest<HTMLElement>('[aria-labelledby]');
  const name = (what: string | null): void => {
    if (dialog === null) return;
    dialog.removeAttribute('aria-labelledby');
    dialog.setAttribute('aria-label', traceDialogName(what));
  };
  name(traceWhat({}, options.markLabel));

  /** Each load's number: an answer to an older one (the number changed meanwhile) is dropped. */
  let seq = 0;
  /** The answer on show, to tell whether a reload changed the working. */
  let last: DataTraceResponse | null = null;
  const show = (answer: DataTraceResponse): void => {
    // Focus in the card stays in it: on the button with the same words in the new working, else the card itself.
    const doc = body.ownerDocument;
    const had = doc.activeElement instanceof HTMLElement && (body.contains(doc.activeElement) || foot.contains(doc.activeElement)) ? doc.activeElement.textContent : null;
    last = answer;
    const view = traceView(answer, options.locale);
    const what = traceWhat(answer, options.markLabel);
    name(what);
    const shown = viewOf(view, what, () => options.onShowRows(view), options.note ?? null);
    body.replaceChildren(...shown.body);
    foot.replaceChildren(...shown.foot);
    if (had !== null) ([...foot.querySelectorAll<HTMLElement>('button'), ...body.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === had) ?? dialog ?? body).focus({ preventScroll: true });
    reposition();
  };

  const load = (): void => {
    seq += 1;
    const mine = seq;
    body.setAttribute('aria-live', 'polite');
    body.removeAttribute('aria-busy');
    body.replaceChildren(loadingRow('Finding where it comes from…'));
    foot.replaceChildren();
    reposition();
    options.load().then(
      (answer) => {
        if (closed || mine !== seq) return;
        show(answer);
      },
      (error: unknown) => {
        if (closed || mine !== seq) return;
        const retry = btn({ label: 'Try again', variant: 'outline', size: 'sm', onClick: load });
        body.replaceChildren(h('p', { class: 'dc-form-error', role: 'alert' }, `Couldn’t find where this number comes from. ${errorText(error)}`));
        foot.replaceChildren(retry.el);
        retry.el.focus();
        reposition();
      },
    );
  };
  load();
  return {
    close,
    anchor: () => anchor,
    reanchor: (next) => {
      if (closed) return;
      anchor = next;
      moveAnchor(next);
    },
    reload: (done) => {
      if (closed) return;
      seq += 1;
      const mine = seq;
      // The view's live region says what changed: the card's own region stays quiet, so nothing is read twice.
      body.setAttribute('aria-live', 'off');
      body.setAttribute('aria-busy', 'true');
      options.load().then(
        (answer) => {
          if (closed || mine !== seq) return;
          body.removeAttribute('aria-busy');
          const changed = traceWorkingChanged(last, answer);
          if (changed) show(answer);
          done(changed ? 'changed' : 'same');
        },
        () => {
          if (closed || mine !== seq) return;
          body.removeAttribute('aria-busy');
          done('failed');
        },
      );
    },
  };
};
