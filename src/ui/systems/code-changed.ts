// The Code changed hint's one cache and the small marks built from it (Phase 4 A6). The list rows, the library tiles
// and the system page all read the same answers, so a system is asked about once per page load. A hint only: a system
// that isn't eligible, an answer of "no" and a service that can't answer all draw nothing at all. A row or tile that is
// still on screen when a Check again changes the answer follows it (the Design systems list stays mounted under the page).

import type { SystemSummary } from '../../shared/types.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { client } from '../guest.ts';
import { CODE_CHANGED_LABEL, CODE_CHANGED_TITLE, codeChangedAria, codeChangedEligible, createCodeChangedCache, createWatcherSet } from '../model/code-changed-model.ts';

type Watcher = { id: string; anchor: HTMLElement; isConnected: boolean; apply: (changed: boolean) => void };
const watchers = createWatcherSet<Watcher>();

export const codeChanged = createCodeChangedCache(
  (id) => client.call('GET /systems/:id/code-changed', { params: { id } }),
  // A row the list has drawn again is gone from the page and the set drops it; its replacement asked for itself.
  (id, answer) => {
    for (const watcher of watchers.of(id)) watcher.apply(answer.changed);
  },
);

/**
 * Follow the hint for one system on a row or tile. `apply(true)` shows the mark, `apply(false)` takes it away; it may be
 * called more than once, so it must be safe to repeat. Nothing is asked for a system that isn't eligible.
 */
export const watchCodeChanged = (summary: Pick<SystemSummary, 'id' | 'status' | 'unreadable' | 'sources'>, anchor: HTMLElement, apply: (changed: boolean) => void): void => {
  if (!codeChangedEligible(summary)) return;
  watchers.add({ id: summary.id, anchor, get isConnected() { return anchor.isConnected; }, apply });
  void codeChanged.ask(summary.id).then((answer) => {
    if (answer !== null) apply(answer.changed);
  });
};

/**
 * What a row or tile does with the answer: add the built mark to `host` or remove it, and say it in the accessible name of
 * `labelled` (its own label, restored when the mark goes). Safe to repeat.
 */
export const markToggle = (host: HTMLElement, labelled: HTMLElement | null, build: () => HTMLElement): ((changed: boolean) => void) => {
  let mark: HTMLElement | null = null;
  const base = labelled?.getAttribute('aria-label') ?? null;
  return (changed) => {
    if (changed && mark === null) {
      mark = build();
      host.append(mark);
      if (labelled !== null && base !== null) labelled.setAttribute('aria-label', codeChangedAria(base));
    } else if (!changed && mark !== null) {
      mark.remove();
      mark = null;
      if (labelled !== null && base !== null) labelled.setAttribute('aria-label', base);
    }
  };
};

/**
 * The mark a row carries beside its name: a small round glyph (a page with code brackets) in the info tone, so a row never
 * gets taller or its name narrower. The words are its tooltip and its spoken name; the library tile has the words in full.
 */
export const codeChangedMark = (): HTMLElement =>
  h('span', { class: 'dc-code-mark', role: 'img', 'aria-label': CODE_CHANGED_LABEL, title: CODE_CHANGED_TITLE, 'data-code-changed': 'true' }, icon('page', 12));

/** The chip a library tile lays over the corner of its plate, so the tile keeps its height. */
export const codeChangedOverlay = (): HTMLElement =>
  h('span', { class: 'dc-card-overlay dc-code-changed', 'data-code-changed': 'true', title: CODE_CHANGED_TITLE }, h('span', { class: 'dc-flag', 'data-tone': 'info' }, CODE_CHANGED_LABEL));
