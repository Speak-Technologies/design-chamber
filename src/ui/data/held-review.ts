// The held rows review (documentation/specs/phase-5-data-plan.md T18): rows that came from another query than the
// approved one wait until the user uses or discards them. A drawer from the side on the full-screen page, over the whole
// rail or phone elsewhere. Both queries are on show, the differing lines marked with a sign and a tone.
//
// As on the approval sheet, the queries are an agent's words: they go in as text, hidden characters marked. Using rows
// can approve the query on the page, so then its end has to be on screen first, and no press counts for a moment after
// the text appears. After a 409 the only ways on are Review again and Discard.

import type { ApprovalView } from '../../shared/api.ts';
import { toast } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { btn, loadingRow, openSheet } from '../components/kit.ts';
import { client, feed, isServiceError } from '../guest.ts';
import { readKey, UNREAD_HINT } from '../model/data-approval-model.ts';
import { DIFF_KEY, diffRows, HELD_AGAIN, HELD_APPROVAL_CHANGED, HELD_CHANGED_OPEN, HELD_DISCARD, HELD_NONE, HELD_TITLE, HELD_USE, heldView, PAGE_QUERY_LABEL, ROWS_QUERY_LABEL, type DiffRow } from '../model/data-held-model.ts';
import { ageText, sourceTitleOf } from '../model/data-sources-model.ts';
import { changeAction, type DataLayout } from '../model/data-view-model.ts';
import { approveNote, createReadGate, ignoreHeldEnter, pieceText } from './approval-sheet.ts';

export type HeldReviewOptions = {
  host: HTMLElement;
  slug: string;
  layout: DataLayout;
  dataset: string;
  /** The rows were used or discarded: read the page again. */
  onDecided?: () => void;
  onClosed?: () => void;
};

const diffText = (rows: readonly DiffRow[], label: string, sign: '−' | '+', said: string): HTMLElement =>
  h(
    'div',
    { class: 'dc-approve-block' },
    h('h3', { class: 'dc-approve-sub' }, label),
    h(
      'div',
      { class: 'dc-approve-text dc-held-text', role: 'region', 'aria-label': label, tabindex: '0', dir: 'ltr' },
      ...rows.map(({ row, differs }) =>
        h(
          'div',
          { class: 'dc-approve-line dc-held-line', 'data-differs': String(differs), 'data-sign': differs ? sign : null },
          h('span', { class: 'dc-approve-n', 'aria-hidden': 'true' }, String(row.n)),
          h('span', { class: 'dc-held-sign', 'aria-hidden': 'true' }, differs ? sign : ''),
          differs ? h('span', { class: 'dc-sr-only' }, said) : null,
          row.kind === 'blank'
            ? h('span', { class: 'dc-approve-blank' }, `${row.count} blank lines`)
            : h('code', { class: 'dc-approve-code' }, ...row.pieces.map((piece) => ('marker' in piece ? h('mark', { class: 'dc-approve-marker' }, piece.marker) : h('span', null, piece.text)))),
        ),
      ),
    ),
  );

export const openHeldReview = (options: HeldReviewOptions): { close: () => void } => {
  const { slug, dataset } = options;
  const size = options.layout === 'phone' ? 'default' : 'sm';
  let shown: ApprovalView | null = null;
  /** Set by a 409: these rows can't be used until they are read again. */
  let stuck: string | null = null;
  let busy: 'use' | 'discard' | null = null;
  let closed = false;
  let seq = 0;
  /** Counts the drawings: each one has to be read again, whatever was read before it. */
  let drawn = 0;
  const heldKey = (view: ApprovalView): string => `${readKey(view)} ${drawn}`;
  let feedTimer: ReturnType<typeof setTimeout> | undefined;

  const sheet = openSheet(options.host, {
    title: HELD_TITLE,
    variant: options.layout === 'page' ? 'side' : 'full',
    onClose: () => {
      closed = true;
      clearTimeout(feedTimer);
      gate.dispose();
      unsubscribe();
      options.onClosed?.();
    },
  });
  sheet.el.classList.add('dc-held-sheet');
  sheet.el.dataset.layout = options.layout;
  sheet.body.classList.add('dc-approve-body');
  sheet.foot.classList.add('dc-approve-foot', 'dc-held-foot');

  const gate = createReadGate({ root: sheet.body, phone: options.layout === 'phone', onChange: () => paintFoot(), onLeft: () => sheet.body.querySelector<HTMLElement>('.dc-held-text')?.focus() });
  const failure = h('p', { class: 'dc-form-error dc-approve-failure', role: 'alert', hidden: true });
  const discard = btn({ label: HELD_DISCARD, variant: 'outline', size, onClick: () => void decide('discard') });
  const again = btn({ label: HELD_AGAIN, variant: 'outline', size, onClick: () => void load(true) });
  const use = btn({ label: HELD_USE, variant: 'default', emphasis: 'primary', size, onClick: () => void decide('approve') });
  const done = btn({ label: 'Done', variant: 'default', emphasis: 'primary', size, onClick: () => sheet.close() });
  ignoreHeldEnter(discard, again, use, done);

  const approves = (): boolean => shown !== null && heldView(shown, '')?.approves === true;
  const unread = (): boolean => shown !== null && approves() && !gate.read.has(heldKey(shown));

  const paintFoot = (): void => {
    if (shown === null) return;
    const off = busy !== null || !gate.armed();
    again.el.hidden = stuck === null;
    use.el.hidden = stuck !== null;
    use.set({ disabled: off || unread(), loading: busy === 'use', title: unread() ? UNREAD_HINT : '' });
    discard.set({ disabled: off, loading: busy === 'discard' });
    again.set({ disabled: busy !== null });
    gate.say(stuck === null && unread() ? UNREAD_HINT : '');
  };

  const say = (text: string, button: ReturnType<typeof btn>): void => {
    shown = null;
    gate.dispose();
    sheet.body.replaceChildren(h('div', { class: 'dc-approve-state' }, h('p', null, text)));
    sheet.foot.replaceChildren(button.el);
    button.el.focus({ preventScroll: true });
  };

  const paint = (view: ApprovalView, notice: string | null): void => {
    const words = heldView(view, ageText(view.held?.at ?? null, Date.now()));
    if (words === null) {
      say(HELD_NONE, done);
      return;
    }
    shown = view;
    drawn += 1;
    const { compare } = words;
    sheet.body.replaceChildren(
      h('div', { class: 'dc-approve-meta' }, h('h3', { class: 'dc-approve-title' }, sourceTitleOf({ title: view.title, id: view.dataset })), h('p', { class: 'dc-held-summary' }, words.summary), words.project === null ? null : h('p', { class: 'dc-approve-runs' }, h('span', { class: 'dc-approve-label' }, 'Project'), pieceText(words.project))),
      ...[notice === null ? null : approveNote('info', notice, 'status'), words.note === null ? null : approveNote('info', words.note)].filter((node) => node !== null),
      ...(compare === null
        ? [diffText(diffRows(view.text, new Set()), PAGE_QUERY_LABEL, '−', '')]
        : [...(compare.differs ? [h('p', { class: 'dc-approve-size' }, DIFF_KEY)] : []), diffText(compare.page, PAGE_QUERY_LABEL, '−', 'Only on this page:'), diffText(compare.rows, ROWS_QUERY_LABEL, '+', 'Only in the rows’ query:')]),
      h('p', { class: 'dc-approve-caution' }, words.effect),
      gate.watch(heldKey(view)),
    );
    sheet.body.scrollTop = 0;
    sheet.foot.replaceChildren(failure, gate.row, discard.el, again.el, use.el);
    paintFoot();
    // Never on Use these rows, so Enter can't approve unread.
    sheet.body.querySelector<HTMLElement>('.dc-held-text')?.focus({ preventScroll: true });
  };

  /** `fresh`: the user asked to read them again, so a 409's hold on Use is lifted. */
  const load = async (fresh: boolean): Promise<void> => {
    seq += 1;
    const mine = seq;
    if (shown === null) {
      sheet.body.replaceChildren(loadingRow('Reading the held rows…'));
      sheet.foot.replaceChildren();
    }
    try {
      const { approvals } = await client.call('GET /data/:slug/approvals', { params: { slug } });
      if (closed || mine !== seq) return;
      const view = approvals.find((one) => one.dataset === dataset);
      if (view === undefined || view.held === null) {
        say(HELD_NONE, done);
        return;
      }
      const before = shown;
      const rows = before !== null && (before.hash !== view.hash || before.held?.hash !== view.held.hash || before.held?.at !== view.held.at);
      // What the sheet says using them does hangs on the approval too.
      const approval = before !== null && (before.state !== view.state || before.refused !== view.refused || before.project !== view.project);
      if (before !== null && !rows && !approval && !fresh) return;
      if (fresh) {
        stuck = null;
        failure.hidden = true;
      }
      paint(view, rows ? HELD_CHANGED_OPEN : approval ? HELD_APPROVAL_CHANGED : null);
    } catch (error) {
      if (closed || mine !== seq || shown !== null) return;
      const retry = btn({ label: 'Try again', variant: 'outline', size, onClick: () => void load(true) });
      say(`Couldn’t read the held rows. ${errorText(error)}`, retry);
    }
  };

  const decide = async (decision: 'approve' | 'discard'): Promise<void> => {
    const view = shown;
    const held = view?.held;
    if (view === null || held === undefined || held === null || busy !== null || !gate.armed() || (decision === 'approve' && (stuck !== null || unread()))) return;
    busy = decision === 'approve' ? 'use' : 'discard';
    failure.hidden = true;
    seq += 1;
    paintFoot();
    const name = sourceTitleOf({ title: view.title, id: view.dataset });
    try {
      await client.call('POST /data/:slug/held/:dataset', { params: { slug, dataset }, body: { hash: held.hash, at: held.at, pageHash: view.hash, approves: heldView(view, '')?.approves === true, decision, project: view.project } });
      busy = null;
      options.onDecided?.();
      if (closed) return;
      sheet.close();
      toast('success', decision === 'approve' ? `Using the new rows for ${name}.` : `Discarded the new rows for ${name}.`);
    } catch (error) {
      busy = null;
      if (closed) return;
      const message = `${decision === 'approve' ? 'The rows weren’t used.' : 'The rows weren’t discarded.'} ${errorText(error)}`;
      if (isServiceError(error, 'conflict')) stuck = message;
      failure.textContent = message;
      failure.hidden = false;
      paintFoot();
      if (isServiceError(error, 'not-found')) void load(false);
      else if (stuck !== null) again.el.focus({ preventScroll: true });
    }
  };

  const unsubscribe = feed.subscribe((batch) => {
    const action = changeAction(batch, slug);
    if (action === 'gone') sheet.close();
    else if (action === 'reload') {
      clearTimeout(feedTimer);
      feedTimer = setTimeout(() => {
        if (busy === null) void load(false);
      }, 150);
    }
  });

  void load(false);
  return { close: () => sheet.close() };
};
