// The notices band (WB AD-9): what someone else's change did to the board, in a few lines that slide in over the
// board without moving it (the wall-shift rule: the band is an overlay, the board's box never changes), and the
// states that need the user (a save that failed, a file that can't be read). Each notice comes from `noticeView`;
// agent-written names reach the DOM through `textContent` only. A notice never takes focus.

import { plural } from '../../model/format.ts';
import { h } from '../../components/dom.ts';
import { icon, type IconName } from '../../components/icons.ts';
import { noticesMax, noticeView, visibleNotices, type BandNotice, type NoticeAction, type NoticeView } from './notice-model.ts';
import type { ChromeActions, ChromeNotice, ChromeState } from './port.ts';
import { watchScrollEdges } from './scroll-edges.ts';

export type NoticesBandHandle = {
  el: HTMLElement;
  update: (state: ChromeState) => void;
  dispose: () => void;
};

const TONE_ICON: Record<NoticeView['tone'], IconName> = { info: 'info', warning: 'alert', error: 'alert' };

/** A notice the user can wave away. The ones that describe a state of the board stay until it is fixed. */
// A removed-editing notice holds words the user typed: it has no ×, only Put it back and Discard what I typed.
const dismissible = (notice: BandNotice): boolean =>
  notice.kind !== 'broken-file' && notice.kind !== 'newer-schema' && notice.kind !== 'save-failed' && notice.kind !== 'removed-editing' && notice.kind !== 'removed-editing-all';

/** The save that failed is not in the list the editor sends: the band adds it, so the edit is never silently lost. */
export const withSaveNotice = (state: Pick<ChromeState, 'notices' | 'save'>): readonly ChromeNotice[] =>
  state.save.kind === 'failed' && !state.notices.some((notice) => notice.kind === 'save-failed') ? [...state.notices, { kind: 'save-failed', id: 'save-failed', reason: state.save.reason }] : state.notices;

export const mountNoticesBand = (actions: ChromeActions, initial: ChromeState): NoticesBandHandle => {
  const el = h('div', { class: 'dc-wb-notices', 'aria-live': 'polite', 'aria-relevant': 'additions text' });
  const nodes = new Map<string, { node: HTMLElement; key: string }>();
  const openLists = new Set<string>();
  let layout = initial.layout;

  const run = (action: NoticeAction, notice: NoticeView, itemId: string | null = null): void => {
    switch (action.id) {
      case 'show':
        actions.showChange(notice.id);
        break;
      case 'undo':
        actions.undoAgentChange(notice.id);
        break;
      case 'use-mine':
        actions.useMine(notice.id, itemId);
        break;
      case 'try-again':
        actions.retrySave();
        break;
      case 'ask-to-fix':
        actions.askToFix(notice.id);
        break;
      case 'restore-last-good':
        actions.restoreLastGood(notice.id);
        break;
      // A row of the folded notice acts on its own waiting item (`itemId`).
      case 'put-back':
        actions.putBack(itemId ?? notice.id);
        break;
      case 'discard-typed':
        actions.dismissNotice(itemId ?? notice.id);
        break;
      case 'put-all-back':
        actions.putBackAll();
        break;
      case 'discard-all':
        actions.discardAllTyped();
        break;
      case 'restore-before-agent':
        actions.restoreBeforeAgent(notice.id);
        break;
    }
  };

  const button = (action: NoticeAction, notice: NoticeView, itemId: string | null, className: string): HTMLButtonElement => {
    const b = h('button', { type: 'button', class: `oc-sdk dc-wb-notice-btn ${className}`.trim(), 'data-action': action.id, ...(action.describe ? { 'aria-label': action.describe } : {}) }, action.label);
    b.addEventListener('click', () => run(action, notice, itemId));
    return b;
  };

  const build = (notice: BandNotice, view: NoticeView): HTMLElement => {
    const urgent = notice.kind === 'broken-file' || notice.kind === 'save-failed';
    const node = h('div', { class: 'dc-wb-notice', 'data-tone': view.tone, 'data-kind': notice.kind, 'data-notice': view.id, role: urgent ? 'alert' : 'status' });
    const body = h('div', { class: 'dc-wb-notice-body' }, h('p', { class: 'dc-wb-notice-text' }, view.text));
    if (view.detail !== null) body.append(h('p', { class: 'dc-wb-notice-detail' }, view.detail));
    const actionsRow = h('div', { class: 'dc-wb-notice-actions' });
    for (const action of view.actions) actionsRow.append(button(action, view, null, action.id === 'use-mine' || action.id === 'try-again' || action.id === 'ask-to-fix' || action.id === 'put-all-back' ? 'dc-wb-notice-btn-main' : ''));
    let list: HTMLElement | null = null;
    if (view.clashes.length > 0) {
      const listId = `dc-wb-clash-${view.id.replace(/[^A-Za-z0-9_-]/g, '')}`;
      const open = openLists.has(view.id) || layout === 'page';
      list = h('ul', { class: 'dc-wb-clashes', id: listId, hidden: !open, 'aria-label': notice.kind === 'removed-editing-all' ? 'Items you were editing' : 'Items that changed' });
      for (const clash of view.clashes) {
        const row = h('li', { class: 'dc-wb-clash' }, h('span', { class: 'dc-wb-clash-label' }, clash.label));
        if (clash.what !== '') row.append(h('span', { class: 'dc-wb-clash-what' }, clash.what));
        row.append(button(clash.action, view, clash.id, 'dc-wb-clash-btn'));
        if (clash.extra !== undefined) row.append(button(clash.extra, view, clash.id, 'dc-wb-clash-btn'));
        list.append(row);
      }
      // The list scrolls on its own past a few rows (the rail and phone): the edge with more rows past it fades.
      const markList = watchScrollEdges(list, 'y');
      const toggle = h('button', { type: 'button', class: 'oc-sdk dc-wb-notice-btn dc-wb-clash-toggle', 'aria-controls': listId });
      /** Open, the button says just Hide, so it fits on the row with the notice's other buttons; its name says what. */
      const paintToggle = (shown: boolean): void => {
        const what = plural(view.clashes.length, 'item');
        toggle.setAttribute('aria-expanded', String(shown));
        toggle.setAttribute('aria-label', `${shown ? 'Hide' : 'Show'} ${what}`);
        toggle.textContent = shown ? 'Hide' : `Show ${what}`;
      };
      paintToggle(open);
      toggle.addEventListener('click', () => {
        const next = list?.hidden ?? false;
        if (next) openLists.add(view.id);
        else openLists.delete(view.id);
        if (list) list.hidden = !next;
        paintToggle(next);
        if (next) requestAnimationFrame(markList);
      });
      if (open) requestAnimationFrame(markList);
      actionsRow.append(toggle);
    }
    node.append(h('span', { class: 'dc-wb-notice-icon', 'aria-hidden': 'true' }, icon(TONE_ICON[view.tone], 16)), body, actionsRow);
    if (list) node.append(list);
    if (dismissible(notice)) {
      const close = h('button', { type: 'button', class: 'oc-sdk dc-wb-notice-close', 'aria-label': `Dismiss: ${view.text}`, title: 'Dismiss' }, icon('close', 14));
      close.addEventListener('click', () => actions.dismissNotice(view.id));
      node.append(close);
    }
    return node;
  };

  const update = (state: ChromeState): void => {
    layout = state.layout;
    const { shown, waiting } = visibleNotices(withSaveNotice(state), noticesMax(layout));
    const keep = new Set<string>();
    const ordered: HTMLElement[] = [];
    for (const notice of shown) {
      const view = noticeView(notice, state.pages);
      keep.add(view.id);
      const key = JSON.stringify([notice, layout, view.text]);
      const known = nodes.get(view.id);
      if (known && known.key === key) {
        ordered.push(known.node);
        continue;
      }
      const node = build(notice, view);
      // A notice that changed in place does not slide in again; only a new one does.
      if (known) node.dataset.seen = 'true';
      known?.node.remove();
      nodes.set(view.id, { node, key });
      ordered.push(node);
    }
    for (const [id, entry] of [...nodes]) {
      if (keep.has(id)) continue;
      entry.node.remove();
      nodes.delete(id);
      openLists.delete(id);
    }
    const more = el.querySelector('.dc-wb-notice-more');
    if (waiting > 0) {
      const text = `${plural(waiting, 'earlier notice')}`;
      if (more) more.textContent = text;
      else el.prepend(h('p', { class: 'dc-wb-notice-more' }, text));
    } else more?.remove();
    for (const node of ordered) if (node.parentElement !== el) el.append(node);
    // Keep the order of `shown` (oldest first).
    ordered.forEach((node, index) => {
      if (el.children[index + (waiting > 0 ? 1 : 0)] !== node) el.insertBefore(node, el.children[index + (waiting > 0 ? 1 : 0)] ?? null);
    });
  };
  update(initial);

  return { el, update, dispose: () => nodes.clear() };
};
