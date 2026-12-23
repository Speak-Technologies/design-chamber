// "Kept 2 of your changes" (documentation/specs/phase-5-watch.md, task C4): a button in the watch bar's slot and the
// drawer it opens, from the right edge on a page and from the bottom in the rail and on a phone. It reads the list when
// it mounts and on every `kept` event, so the list is still there after the turn until the user dismisses it.

import type { KeptBody, KeptResponse } from '../../shared/api.ts';
import { client, feed, isServiceError } from '../guest.ts';
import { KEPT_SWAPPED_TEXT, keptView, type KeptLine, type KeptView } from '../model/kept-model.ts';
import { trackBottomSheet } from './bottom-sheet.ts';
import { currentDevice } from './device.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';
import { btn, openSheet, type SheetHandle } from './kit.ts';
import type { WatchBarSlot } from './watch-bar.ts';

const NOTHING: KeptResponse = { entries: [], more: 0, stopped: false, dropped: false };
const TITLE = 'Your changes';

const messageOf = (error: unknown): string => (isServiceError(error) ? error.message : 'Something went wrong. Try again.');

export const mountKeptList: WatchBarSlot = ({ el, slug, compact, show, focusView, openVersions }) => {
  let response = NOTHING;
  let view: KeptView = keptView(NOTHING);
  let sheet: SheetHandle | null = null;
  /** The request whose answer may be painted: an older one that lands late is dropped. */
  let asked = 0;
  let readFailed: string | null = null;
  /** The line (or 'all') whose request is out, and what went wrong with a line. */
  let busy: string | null = null;
  const failed = new Map<string, string>();
  let status = '';
  /** A "Use the agent’s" request is out. */
  let swapping = false;
  /** The last line was swapped: the drawer says so until the user closes it, and only then the button goes. */
  let emptied = false;
  let gone = false;

  const label = h('span', { class: 'dc-kept-label' });
  const button = h('button', { type: 'button', class: 'dc-kept-pill', 'aria-haspopup': 'dialog' }, h('span', { class: 'dc-kept-dot', 'aria-hidden': 'true' }), label, h('span', { class: 'dc-kept-chev', 'aria-hidden': 'true' }, icon('chevron', 14)));
  const live = h('span', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite' });
  el.append(button, live);

  // ---- the drawer ----

  const announce = (text: string): void => {
    if (live.textContent !== text) live.textContent = text;
  };

  /** While a request is out the buttons say so and `act` ignores presses; a disabled one would drop the focus. */
  const wait = (button: HTMLButtonElement, mine: boolean): void => {
    if (busy === null) return;
    button.setAttribute('aria-disabled', 'true');
    if (mine) button.setAttribute('aria-busy', 'true');
  };

  /** The second click of a double-click lands on whatever has moved under the pointer by then, so it does nothing. */
  const once = (run: () => void) => (event: MouseEvent): void => {
    if (event.detail <= 1) run();
  };

  const lineEl = (line: KeptLine): HTMLElement => {
    const actions: HTMLElement[] = [];
    const action = (key: string, text: string, variant: 'outline' | 'ghost', run: (event: MouseEvent) => void, mine = false): void => {
      const made = btn({ label: text, size: 'xs', variant, onClick: run });
      wait(made.el, mine);
      made.el.dataset.keptFocus = key;
      actions.push(made.el);
    };
    if (line.canUseAgents) action(`use:${line.id}`, "Use the agent’s", 'outline', once(() => void act({ id: line.id, action: 'use-agents' })), busy === line.id);
    if (line.state === 'lost' && openVersions !== undefined)
      action(`versions:${line.id}`, 'Open Versions', 'outline', () => {
        sheet?.close();
        openVersions();
      });
    action(`dismiss:${line.id}`, 'Dismiss', 'ghost', once(() => void act({ id: line.id, action: 'dismiss' })));
    const error = failed.get(line.id);
    return h(
      'li',
      // Focusable by the script only: where the keyboard goes when the line before it is gone.
      { class: 'dc-kept-line', 'data-state': line.state, 'data-line': line.id, tabindex: '-1' },
      h('p', { class: 'dc-kept-text' }, line.text),
      line.note === null ? null : h('p', { class: 'dc-kept-note' }, line.note),
      line.state === 'lost' && openVersions === undefined ? h('p', { class: 'dc-kept-note' }, 'Your earlier versions are in Versions.') : null,
      error === undefined ? null : h('p', { class: 'dc-form-error', role: 'alert' }, error),
      h('div', { class: 'dc-kept-actions' }, ...actions),
    );
  };

  const paintSheet = (): void => {
    if (sheet === null) return;
    const active = document.activeElement instanceof HTMLElement && sheet.el.contains(document.activeElement) ? document.activeElement : null;
    const held = active?.dataset.keptFocus ?? null;
    const at = active === null ? -1 : [...sheet.body.querySelectorAll('[data-line]')].findIndex((row) => row.contains(active));

    const retry = btn({ label: 'Try again', size: 'xs', variant: 'outline', onClick: () => void load() });
    retry.el.dataset.keptFocus = 'retry';
    sheet.body.replaceChildren(
      ...(readFailed === null ? [] : [h('div', { class: 'dc-kept-failed', role: 'alert' }, h('p', { class: 'dc-kept-text' }, `This list may be out of date. ${readFailed}`), retry.el)]),
      ...(status === '' ? [] : [h('p', { class: 'dc-kept-status' }, status)]),
      ...view.notes.map((note) => h('p', { class: 'dc-kept-note' }, note)),
      ...(view.lines.length === 0 ? [] : [h('ul', { class: 'dc-kept-lines' }, ...view.lines.map(lineEl))]),
      ...(view.more === null ? [] : [h('p', { class: 'dc-kept-note' }, view.more)]),
    );
    const all = btn({ label: 'Dismiss all', variant: 'ghost', onClick: once(() => void act({ action: 'dismiss-all' })) });
    wait(all.el, busy === 'all');
    all.el.dataset.keptFocus = 'all';
    sheet.foot.replaceChildren(...(view.button === null ? [] : [all.el]));

    // Focus stays on its control. When that has gone with its line, it goes to the line that took the place, never to one
    // of its buttons: a second press must have nothing to act on.
    if (active === null || active.isConnected) return;
    const onLine = active.dataset.line;
    const same =
      held !== null
        ? sheet.el.querySelector<HTMLElement>(`[data-kept-focus="${CSS.escape(held)}"]`)
        : onLine === undefined
          ? null
          : sheet.el.querySelector<HTMLElement>(`[data-line="${CSS.escape(onLine)}"]`);
    const rows = sheet.body.querySelectorAll<HTMLElement>('[data-line]');
    const near = at < 0 ? undefined : rows[Math.min(at, rows.length - 1)];
    (same ?? near ?? sheet.el.querySelector<HTMLElement>('.dc-sheet-panel'))?.focus({ preventScroll: true });
  };

  const open = (): void => {
    const app = el.closest<HTMLElement>('.dc-app') ?? document.body;
    const bottom = compact || currentDevice().form === 'phone';
    let untrack: (() => void) | null = null;
    const made = openSheet(app, {
      title: TITLE,
      variant: bottom ? 'bottom' : 'side',
      onClose: () => {
        untrack?.();
        sheet = null;
        status = '';
        failed.clear();
        button.setAttribute('aria-expanded', 'false');
        if (emptied) {
          emptied = false;
          show(false);
          if (!gone) focusView();
          return;
        }
        // A side sheet gives focus back by itself; a bottom one leaves that to its opener, and has left the page by now.
        if (bottom && (document.activeElement === null || document.activeElement === document.body) && !el.hidden) button.focus({ preventScroll: true });
      },
    });
    made.el.classList.add('dc-kept-sheet');
    // At most half of the view, so the bar and the wall stay in sight above it.
    if (bottom) untrack = trackBottomSheet(app, made, () => undefined);
    sheet = made;
    button.setAttribute('aria-expanded', 'true');
    paintSheet();
    void load();
  };
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => (sheet === null ? open() : sheet.close()));

  // ---- what the service says ----

  /** After a swap the count is said with the sentence: on its own it would replace it before it was read. */
  const withSwap = (count: string | null): string => [status === KEPT_SWAPPED_TEXT ? status : null, count].filter((part) => part !== null).join(' ');

  const take = (next: KeptResponse): void => {
    const before = view.button;
    response = next;
    view = keptView(response);
    for (const id of [...failed.keys()]) if (!view.lines.some((line) => line.id === id)) failed.delete(id);
    if (view.button === null) {
      if (sheet !== null && (swapping || status === KEPT_SWAPPED_TEXT)) {
        emptied = true;
        label.textContent = TITLE;
        button.dataset.tone = view.tone;
        paintSheet();
        return;
      }
      const hadFocus = el.contains(document.activeElement) || (sheet?.el.contains(document.activeElement) ?? false);
      sheet?.close();
      show(false);
      if (hadFocus) focusView();
      return;
    }
    emptied = false;
    label.textContent = view.button;
    button.dataset.tone = view.tone;
    show(true);
    if (view.button !== before) announce(withSwap(view.button));
    paintSheet();
  };

  const load = async (): Promise<void> => {
    const mine = (asked += 1);
    try {
      const next = await client.call('GET /designs/:slug/kept', { params: { slug } });
      if (gone || mine !== asked) return;
      readFailed = null;
      take(next);
    } catch (error) {
      if (gone || mine !== asked) return;
      // What was last read stays on show; the next batch of the feed asks again.
      readFailed = messageOf(error);
      paintSheet();
    }
  };

  const act = async (body: KeptBody): Promise<void> => {
    if (busy !== null) return;
    const key = 'id' in body ? body.id : 'all';
    busy = key;
    status = '';
    swapping = body.action === 'use-agents';
    failed.delete(key);
    const mine = (asked += 1);
    paintSheet();
    try {
      const next = await client.call('POST /designs/:slug/kept', { params: { slug }, body });
      if (gone) return;
      busy = null;
      if (swapping) {
        swapping = false;
        status = KEPT_SWAPPED_TEXT;
        announce(withSwap(keptView(next).button));
      }
      if (mine === asked) {
        readFailed = null;
        take(next);
      } else void load();
    } catch (error) {
      if (gone) return;
      busy = null;
      swapping = false;
      // "That part has changed since.", a line that is no longer there, or no answer: said on the line.
      if (key === 'all') status = messageOf(error);
      else failed.set(key, messageOf(error));
      announce(messageOf(error));
      paintSheet();
      if (isServiceError(error, 'conflict') || isServiceError(error, 'not-found')) void load();
    }
  };

  const unfeed = feed.subscribe((batch) => {
    if (batch.reset || readFailed !== null || batch.events.some((event) => event.slug === slug && event.kind === 'kept')) void load();
  });
  void load();

  return () => {
    gone = true;
    unfeed();
    sheet?.close();
  };
};
