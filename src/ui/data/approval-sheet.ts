// The approval sheet (documentation/specs/phase-5-data-plan.md T10, §5.2; phase-4-data-technical.md AD-D8): before a
// live source runs, the user reads the whole query or address, the tool that runs it and its parameters, and approves it
// word for word. A dialog on the full-screen page; on the rail and the phone it fills the screen, sliding up from the
// bottom edge.
//
// What the user reads here is the safety check, so:
//   - an agent's words go in as text (`h`, `textContent`) from the model's pieces: hidden characters are markers, letters
//     keep their written order, lines wrap and are numbered, nothing is cut;
//   - Approve is off until the end of the text was on screen (`createReadGate`, which Add a web address uses too), and
//     no answer counts for a moment after a new text appears or from a key held down, so a press meant for the last
//     query never lands on the next one;
//   - a decision carries the hash of the text and the project on screen. When either changes meanwhile the sheet stays, shows the new
//     text and says so.

import { mountCheckbox, type CheckboxHandle } from '@openchamber/sdk/ui';

import type { ApprovalView } from '../../shared/api.ts';
import { toast } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, loadingRow, openSheet, type BtnHandle } from '../components/kit.ts';
import { client, feed, isServiceError } from '../guest.ts';
import { approvalSheetView, approveAll, approveBlock, changeLine, nextToReview, readKey, reviewList, SOURCE_LEFT, undecided, UNREAD_HINT, type ParamRow, type Piece, type QueryRow } from '../model/data-approval-model.ts';
import { sourceTitleOf } from '../model/data-sources-model.ts';
import { changeAction, type DataLayout } from '../model/data-view-model.ts';

/** How long no answer counts after a new text appears. */
export const ARM_MS = 600;

// ---------------------------------------------------------------- the text, as pieces

const pieceNodes = (pieces: readonly Piece[]): HTMLElement[] =>
  pieces.map((piece) => ('marker' in piece ? h('mark', { class: 'dc-approve-marker' }, piece.marker) : h('span', null, piece.text)));

/** Agent text in its written order, wrapped, with its markers: a tool's name, a value, a host. */
export const pieceText = (pieces: readonly Piece[]): HTMLElement => h('code', { class: 'dc-approve-code', dir: 'ltr' }, ...pieceNodes(pieces));

/** The text to approve: every line numbered and wrapped. It takes focus, so the arrow keys scroll the sheet from it. */
export const approvedText = (rows: readonly QueryRow[], label: string): HTMLElement =>
  h(
    'div',
    { class: 'dc-approve-text', role: 'region', 'aria-label': label, tabindex: '0', dir: 'ltr' },
    ...rows.map((row) =>
      h(
        'div',
        { class: 'dc-approve-line' },
        h('span', { class: 'dc-approve-n', 'aria-hidden': 'true' }, String(row.n)),
        row.kind === 'blank' ? h('span', { class: 'dc-approve-blank' }, `${row.count} blank lines`) : h('code', { class: 'dc-approve-code' }, ...pieceNodes(row.pieces)),
      ),
    ),
  );

/** A warning or a note in words, with its icon: never colour alone. */
export const approveNote = (tone: 'warning' | 'error' | 'info', text: string, role?: 'alert' | 'status'): HTMLElement =>
  h('p', { class: 'dc-approve-note', 'data-tone': tone, role }, icon(tone === 'info' ? 'info' : 'alert', 14), h('span', null, text));

const paramList = (params: readonly ParamRow[]): HTMLElement =>
  h(
    'section',
    { class: 'dc-approve-params', 'aria-label': 'Values it can use' },
    h('h3', { class: 'dc-approve-sub' }, 'Values it can use'),
    ...params.map((param) =>
      h(
        'dl',
        { class: 'dc-approve-param' },
        h('div', { class: 'dc-approve-param-name' }, h('dt', null, pieceText(param.name)), h('dd', null, param.type)),
        h('div', null, h('dt', null, 'Allowed'), h('dd', null, pieceText(param.rule), param.choices.length === 0 ? null : h('ul', { class: 'dc-approve-choices' }, ...param.choices.map((choice) => h('li', { class: 'dc-approve-choice' }, pieceText(choice)))))),
        h('div', null, h('dt', null, 'Default'), h('dd', null, pieceText(param.default))),
      ),
    ),
  );

// ---------------------------------------------------------------- read first, then answer

/** A key held down presses a button again and again: only its first press counts, so it never answers the next question. */
export const ignoreHeldEnter = (...buttons: readonly BtnHandle[]): void => {
  for (const { el } of buttons) {
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
    });
  }
};

export type ReadGate = {
  /** The line for the foot that says why the button is off, with Go to the end beside it. */
  row: HTMLElement;
  /** The texts whose end was on screen, by key. */
  read: ReadonlySet<string>;
  /** A new text: the returned mark goes after its last line, and no answer counts for a moment. */
  watch: (key: string) => HTMLElement;
  /** Start the moment again. */
  arm: () => void;
  armed: () => boolean;
  /** Say why the button is off; '' for nothing to say. */
  say: (words: string) => void;
  /** Puts the keyboard on Go to the end while it shows. */
  focusToEnd: () => boolean;
  dispose: () => void;
};

/**
 * Nothing is approved before its end was inside the sheet's own window and `ARM_MS` have passed since it appeared.
 * `onChange`: draw the buttons again. `onLeft`: Go to the end had the keyboard and is gone, so put it somewhere.
 */
export const createReadGate = (options: { root: HTMLElement; phone: boolean; onChange: () => void; onLeft: () => void }): ReadGate => {
  const read = new Set<string>();
  let armed = false;
  let outOfView = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watcher: IntersectionObserver | null = null;
  let end: HTMLElement | null = null;
  const hint = h('span', { class: 'dc-approve-hint-text', role: 'status' });
  const toEnd = btn({
    label: 'Go to the end',
    variant: 'ghost',
    size: options.phone ? 'default' : 'xs',
    onClick: () => end?.scrollIntoView({ block: 'end', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }),
  });
  ignoreHeldEnter(toEnd);
  toEnd.el.hidden = true;
  const row = h('div', { class: 'dc-approve-hint', hidden: true }, hint, toEnd.el);
  const arm = (): void => {
    armed = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      armed = true;
      options.onChange();
    }, ARM_MS);
  };
  return {
    row,
    read,
    watch: (key) => {
      watcher?.disconnect();
      outOfView = false;
      const mark = h('div', { class: 'dc-approve-end', 'aria-hidden': 'true' });
      end = mark;
      watcher = new IntersectionObserver(
        (entries) => {
          outOfView = !entries.some((entry) => entry.isIntersecting);
          if (!outOfView) {
            read.add(key);
            watcher?.disconnect();
          }
          options.onChange();
        },
        { root: options.root },
      );
      watcher.observe(mark);
      arm();
      return mark;
    },
    arm,
    armed: () => armed,
    say: (words) => {
      // A short text is read as soon as it is drawn: its hint waits for the first look, so it never flashes.
      const shown = words === UNREAD_HINT && !outOfView ? '' : words;
      const held = document.activeElement === toEnd.el;
      if (hint.textContent !== shown) hint.textContent = shown;
      toEnd.el.hidden = shown !== UNREAD_HINT;
      row.hidden = shown === '';
      if (held && toEnd.el.hidden) options.onLeft();
    },
    focusToEnd: () => {
      if (toEnd.el.hidden) return false;
      toEnd.el.focus({ preventScroll: true });
      return true;
    },
    dispose: () => {
      clearTimeout(timer);
      watcher?.disconnect();
    },
  };
};

// ---------------------------------------------------------------- the sheet

export type ApprovalSheetOptions = {
  host: HTMLElement;
  slug: string;
  layout: DataLayout;
  /** Open on this source, whatever its state. Left out: every one that waits for an answer, the first on show. */
  dataset?: string;
  /** Something was approved or declined: read the page again. */
  onDecided?: () => void;
  onClosed?: () => void;
};

export const openApprovalSheet = (options: ApprovalSheetOptions): { close: () => void } => {
  const { slug } = options;
  const compact = options.layout !== 'page';
  const size = options.layout === 'phone' ? 'default' : 'sm';
  let views: ApprovalView[] = [];
  /** The sources this sheet goes through; an answered one stays in its strip. */
  const listed = new Set<string>();
  let current: string | null = options.dataset ?? null;
  const localOk = new Set<string>();
  let refreshNow = true;
  let busy: 'approve' | 'all' | 'decline' | null = null;
  let closed = false;
  let seq = 0;
  let feedTimer: ReturnType<typeof setTimeout> | undefined;
  let localBox: CheckboxHandle | null = null;

  const sheet = openSheet(options.host, {
    title: 'Approve this query',
    variant: 'dialog',
    onClose: () => {
      closed = true;
      seq += 1;
      clearTimeout(feedTimer);
      gate.dispose();
      localBox?.dispose();
      refreshBox.dispose();
      unsubscribe();
      options.onClosed?.();
    },
  });
  sheet.el.classList.add('dc-approve-sheet');
  sheet.el.dataset.compact = String(compact);
  sheet.el.dataset.layout = options.layout;
  sheet.body.classList.add('dc-approve-body');
  sheet.foot.classList.add('dc-approve-foot');

  // ---------------------------------------------------------------- the foot: it stays while the text above it changes
  const gate = createReadGate({
    root: sheet.body,
    phone: options.layout === 'phone',
    onChange: () => {
      paintStrip();
      paintFoot();
    },
    onLeft: () => {
      const view = shown();
      if (view !== undefined) focusStart(view);
    },
  });
  const failure = h('p', { class: 'dc-form-error dc-approve-failure', role: 'alert', hidden: true });
  const refreshHost = h('div', { class: 'dc-approve-refresh' });
  const refreshBox = mountCheckbox(refreshHost, {
    label: 'Refresh now',
    checked: refreshNow,
    onChange: (next) => {
      refreshNow = next;
      refreshBox.update({ checked: next });
    },
  });
  const decline = btn({ label: 'Decline', variant: 'outline', size, onClick: () => decideOne('decline') });
  const all = btn({ label: 'Approve all', variant: 'outline', size, onClick: () => void decide(approveAll(inList(), review()).views, 'approve', 'all') });
  const approve = btn({ label: 'Approve', variant: 'default', size, onClick: () => decideOne('approve') });
  const done = btn({ label: 'Done', variant: 'default', emphasis: 'primary', size, onClick: () => goOn() });
  ignoreHeldEnter(decline, all, approve, done);

  const review = (): { read: ReadonlySet<string>; localOk: ReadonlySet<string> } => ({ read: gate.read, localOk });
  const inList = (): ApprovalView[] => views.filter((view) => listed.has(view.dataset));
  const shown = (): ApprovalView | undefined => views.find((view) => view.dataset === current);

  const setFilled = (button: BtnHandle, filled: boolean): void => {
    button.el.dataset.variant = filled ? 'default' : 'outline';
    if (filled) button.el.dataset.emphasis = 'primary';
    else delete button.el.dataset.emphasis;
  };

  /** The buttons in reading order for this source: Decline comes first and filled when the query looks like a write. */
  const arrangeFoot = (view: ApprovalView | undefined): void => {
    if (view === undefined) {
      sheet.foot.replaceChildren(done.el);
      return;
    }
    if (view.state === 'approved') {
      sheet.foot.replaceChildren(failure, done.el);
      return;
    }
    const declineFirst = view.looksLikeWrite || view.refused !== null;
    setFilled(decline, declineFirst);
    setFilled(approve, !declineFirst);
    const buttons = options.layout === 'phone' && !declineFirst ? [approve.el, all.el, decline.el] : [decline.el, all.el, approve.el];
    sheet.foot.replaceChildren(failure, gate.row, refreshHost, ...buttons);
  };

  const paintFoot = (): void => {
    const view = shown();
    const next = view === undefined ? null : nextToReview(inList(), view.dataset);
    done.set({ label: next === null ? 'Done' : 'Next' });
    if (view === undefined || view.state === 'approved') return;
    const block = approveBlock(view, review());
    approve.set({ disabled: block !== null || !gate.armed() || busy !== null, loading: busy === 'approve', title: block ?? '' });
    const batch = approveAll(inList(), review());
    all.el.hidden = !batch.shown;
    all.set({ label: `Approve all ${batch.views.length}`, disabled: batch.block !== null || !gate.armed() || busy !== null, loading: busy === 'all', title: batch.block ?? '' });
    // Declined already: there is nothing left to decline.
    decline.el.hidden = view.state === 'declined';
    decline.set({ disabled: busy !== null, loading: busy === 'decline' });
    refreshBox.update({ disabled: busy !== null || view.refused !== null });
    // A refusal is said above the text already.
    gate.say(view.refused !== null ? '' : (block ?? (batch.shown ? (batch.block ?? '') : '')));
  };

  // ---------------------------------------------------------------- the body
  const strip = h('div', { class: 'dc-approve-strip', role: 'group', 'aria-label': 'What to review' });
  const paintStrip = (): void => {
    const list = inList();
    strip.hidden = list.length < 2;
    const held = strip.contains(document.activeElement);
    strip.replaceChildren(
      ...list.map((view) => {
        const word = view.state === 'approved' ? 'Approved' : view.state === 'declined' ? 'Declined' : gate.read.has(readKey(view)) ? 'Read' : 'Not read yet';
        const title = sourceTitleOf({ title: view.title, id: view.dataset });
        const tab = h('button', { type: 'button', class: 'oc-sdk dc-approve-tab', 'aria-current': view.dataset === current ? 'true' : null, title }, h('span', { class: 'dc-approve-tab-title' }, title), h('span', { class: 'dc-approve-tab-state' }, word));
        tab.addEventListener('click', () => {
          if (busy === null && view.dataset !== current) show(view.dataset, null);
        });
        return tab;
      }),
    );
    if (held) strip.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true });
  };

  const paintSource = (view: ApprovalView, notice: string | null): void => {
    const words = approvalSheetView(view);
    sheet.setTitle(words.heading);
    localBox?.dispose();
    localBox = null;
    const localHost = words.loopback === null ? null : h('div', { class: 'dc-approve-local' });
    if (localHost !== null && words.loopback !== null) {
      const key = readKey(view);
      localBox = mountCheckbox(localHost, {
        label: words.loopback,
        description: 'It reaches a program running on this computer, not a public site.',
        checked: localOk.has(key),
        onChange: (next) => {
          if (next) localOk.add(key);
          else localOk.delete(key);
          localBox?.update({ checked: next });
          paintFoot();
        },
      });
    }
    sheet.body.replaceChildren(
      strip,
      h(
        'div',
        { class: 'dc-approve-meta' },
        h('h3', { class: 'dc-approve-title' }, words.title),
        h('p', { class: 'dc-approve-runs' }, h('span', { class: 'dc-approve-label' }, words.runsLabel), pieceText(words.runs)),
        words.project === null ? null : h('p', { class: 'dc-approve-runs', 'data-project': 'true' }, h('span', { class: 'dc-approve-label' }, 'Project'), pieceText(words.project)),
        ...words.reads.map((one) => h('p', { class: 'dc-approve-runs' }, h('span', { class: 'dc-approve-label' }, one.label), pieceText(one.value))),
        words.returns === null ? null : h('p', { class: 'dc-approve-returns' }, words.returns),
      ),
      ...[
        notice === null ? null : approveNote('info', notice, 'status'),
        words.history === null || notice !== null ? null : approveNote('info', words.history),
        words.refused === null ? null : approveNote('error', words.refused),
        words.write === null ? null : approveNote('warning', words.write),
        words.hidden === null ? null : approveNote('warning', words.hidden),
      ].filter((node) => node !== null),
      h('div', { class: 'dc-approve-block' }, approvedText(words.rows, `${words.heading}: the whole text`), h('p', { class: 'dc-approve-size' }, words.size)),
      ...(words.params.length === 0 ? [] : [paramList(words.params)]),
      h('p', { class: 'dc-approve-caution' }, words.caution),
      ...(localHost === null ? [] : [localHost]),
      gate.watch(readKey(view)),
    );
    sheet.body.scrollTop = 0;
  };

  const say = (text: string, button?: BtnHandle): void => {
    gate.dispose();
    sheet.body.replaceChildren(h('div', { class: 'dc-approve-state' }, h('p', null, text), button?.el));
    arrangeFoot(undefined);
    paintFoot();
  };

  /** Where the keyboard starts: Decline when that is the safe answer, else the text, so Enter never approves unread. */
  const focusStart = (view: ApprovalView): void => {
    const target = view.state === 'approved' ? done.el : view.looksLikeWrite || view.refused !== null ? decline.el : sheet.body.querySelector<HTMLElement>('.dc-approve-text');
    target?.focus({ preventScroll: true });
  };

  const show = (dataset: string, notice: string | null): void => {
    current = dataset;
    const view = shown();
    if (view === undefined) return;
    failure.hidden = true;
    paintSource(view, notice);
    paintStrip();
    arrangeFoot(view);
    paintFoot();
    focusStart(view);
  };

  const goOn = (): void => {
    const next = current === null ? null : nextToReview(inList(), current);
    if (next === null) sheet.close();
    else show(next, null);
  };

  // ---------------------------------------------------------------- reading and deciding
  /** Takes what the service says now. True when the source on show changed under the reader (and it was drawn again). */
  const take = (answer: readonly ApprovalView[]): boolean => {
    const before = shown();
    views = [...answer];
    for (const view of reviewList(views, options.dataset ?? null)) listed.add(view.dataset);
    if (before === undefined) return false;
    const line = changeLine(before, shown());
    if (line === null) {
      paintStrip();
      paintFoot();
      return false;
    }
    if (shown() !== undefined) show(before.dataset, line);
    else {
      const next = inList().find(undecided)?.dataset;
      if (next === undefined) say(SOURCE_LEFT);
      else show(next, line);
    }
    return true;
  };

  const load = async (): Promise<void> => {
    seq += 1;
    const mine = seq;
    if (views.length === 0) {
      sheet.body.replaceChildren(loadingRow('Reading what needs your approval…'));
      sheet.foot.replaceChildren();
    }
    try {
      const { approvals } = await client.call('GET /data/:slug/approvals', { params: { slug } });
      if (closed || mine !== seq) return;
      const first = views.length === 0;
      if (!first) {
        take(approvals);
        return;
      }
      take(approvals);
      const start = inList().find((view) => view.dataset === options.dataset) ?? inList()[0];
      if (start === undefined) say('Nothing needs your approval right now.');
      else show(start.dataset, null);
      if (start === undefined) done.el.focus({ preventScroll: true });
    } catch (error) {
      if (closed || mine !== seq) return;
      // Old text stays on show: a decision on it is checked by its hash anyway.
      if (views.length > 0) return;
      const retry = btn({ label: 'Try again', variant: 'outline', size, onClick: () => void load() });
      say(`Couldn’t read what needs your approval. ${errorText(error)}`, retry);
      retry.el.focus({ preventScroll: true });
    }
  };

  const decide = async (targets: readonly ApprovalView[], decision: 'approve' | 'decline', button: 'approve' | 'all' | 'decline'): Promise<void> => {
    if (busy !== null || targets.length === 0) return;
    busy = button;
    seq += 1;
    failure.hidden = true;
    paintFoot();
    const refresh = decision === 'approve' && refreshNow;
    try {
      const { approvals } = await client.call('POST /data/:slug/approvals', {
        params: { slug },
        body: { decisions: targets.map((view) => ({ dataset: view.dataset, hash: view.hash, decision, ...(decision === 'approve' && localOk.has(readKey(view)) ? { allowLoopback: true } : {}) })), refreshNow: refresh, agent: null, project: targets[0]?.project ?? null },
      });
      busy = null;
      options.onDecided?.();
      if (closed) return;
      views = [...approvals];
      const next = current === null ? null : nextToReview(inList(), current);
      if (next !== null) {
        show(next, null);
        return;
      }
      const name = targets.length === 1 && targets[0] !== undefined ? sourceTitleOf({ title: targets[0].title, id: targets[0].dataset }) : `${targets.length} sources`;
      sheet.close();
      toast('success', decision === 'decline' ? `Declined ${name}. The rows you already have stay on the page.` : refresh ? `Approved ${name}. Refreshing now.` : `Approved ${name}.`);
    } catch (error) {
      busy = null;
      if (closed) return;
      if (isServiceError(error, 'conflict') || isServiceError(error, 'not-found')) {
        const mine = seq;
        const answer = await client.call('GET /data/:slug/approvals', { params: { slug } }).catch(() => null);
        if (closed || mine !== seq) return;
        // The new text is on show and says why nothing was approved.
        if (answer !== null && take(answer.approvals)) return;
      }
      failure.textContent = `${decision === 'approve' ? 'Nothing was approved.' : 'Nothing was declined.'} ${errorText(error)}`;
      failure.hidden = false;
      paintFoot();
    }
  };

  const decideOne = (decision: 'approve' | 'decline'): void => {
    const view = shown();
    // Decline keeps its look and the keyboard while a press is too soon to be meant for this source.
    if (view === undefined || !gate.armed() || (decision === 'approve' && approveBlock(view, review()) !== null)) return;
    void decide([view], decision, decision);
  };

  const unsubscribe = feed.subscribe((batch) => {
    const action = changeAction(batch, slug);
    if (action === 'gone') sheet.close();
    else if (action === 'reload') {
      clearTimeout(feedTimer);
      feedTimer = setTimeout(() => {
        if (busy === null) void load();
      }, 150);
    }
  });

  void load();
  return { close: () => sheet.close() };
};
