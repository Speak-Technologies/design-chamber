// DesignCard (documentation/specs/phase-1-5-sdk-2-7.md §U7): what the agent finished, in its reply: a page or
// canvas, or any other item (a whiteboard, a data page, a design system). Preview, title and type, what it holds,
// the viewer's Checks badge, and the buttons that open it in the rail. An item this build can't open shows its name
// and why, with no buttons. On mount it only reads; the buttons are the first side effect.

import { mountBadge, mountButton, mountSpinner, type ButtonHandle, type Tone } from '@openchamber/sdk/ui';

import { openInRail, openSystemInRail, type OpenInRailOutcome } from '../../guest/flows.ts';
import type { OpenIntent } from '../../shared/api.ts';
import { errorText, h } from '../components/dom.ts';
import { cardErrorView, cardView, commentOffered, itemCardView, systemCardView, unknownCardView, type CardError, type CardView } from '../model/block-view-model.ts';
import type { BadgeTone } from '../model/checks-model.ts';
import { openHelp } from '../model/device-model.ts';
import { readCard, type CardRead } from './block-data.ts';
import { notice, type BlockContext, type BlockView } from './block-view.ts';
import { markPreview, mountPreview, type PreviewHandle } from './preview.ts';

const TONES: Record<BadgeTone, Tone> = { success: 'success', warning: 'warning', error: 'error', neutral: 'neutral' };

const BUTTON_LABELS: Readonly<Record<OpenIntent, string>> = { view: 'Open', comment: 'Comment', present: 'Present' };

export const GONE_TEXT = 'This design is no longer in your Designs folder.';

export const mountDesignCard = (root: HTMLElement, ctx: BlockContext, slug: string): BlockView => {
  let disposed = false;
  let preview: PreviewHandle | null = null;
  let generation = 0;

  const clear = (): void => {
    preview?.dispose();
    preview = null;
    root.replaceChildren();
  };

  const showGone = (): void => {
    clear();
    root.append(notice({ icon: 'folder', text: GONE_TEXT, detail: 'It may have been renamed or moved to the trash.' }));
  };

  const showError = (error: CardError): void => {
    clear();
    root.append(notice({ icon: 'alert', ...cardErrorView(error, ctx.device(), ctx.panelOnPhone), action: { label: 'Try again', onClick: load } }));
  };

  /** Matches the ready card's layout, so nothing jumps when it arrives. */
  const showLoading = (): void => {
    clear();
    const spot = h('span', { class: 'dcb-preview-spin' });
    root.append(
      h(
        'article',
        { class: 'dcb-block dcb-card', 'data-state': 'loading', 'aria-busy': 'true', 'aria-label': 'Loading design' },
        h('div', { class: 'dcb-preview', 'data-state': 'loading', 'aria-hidden': 'true' }, spot),
        h(
          'div',
          { class: 'dcb-card-body', 'aria-hidden': 'true' },
          h('span', { class: 'dcb-skel', 'data-size': 'title' }),
          h('span', { class: 'dcb-skel', 'data-size': 'line' }),
          h('span', { class: 'dcb-skel', 'data-size': 'badge' }),
          h('span', { class: 'dcb-skel-actions' }, h('span', { class: 'dcb-skel', 'data-size': 'button' }), h('span', { class: 'dcb-skel', 'data-size': 'button' })),
        ),
      ),
    );
    mountSpinner(spot, { size: 'sm' });
  };

  /** `picture`: the item has a thumbnail to ask for; otherwise its type's mark holds the place. */
  const showReady = (view: CardView, picture: boolean, openItem: (intent: OpenIntent) => Promise<OpenInRailOutcome>): void => {
    clear();
    if (picture) preview = mountPreview({ client: ctx.client, slug, mark: view.mark });

    const titleId = `dcb-title-${slug}`;
    const badgeSlot = h('span', { class: 'dcb-checks' });
    if (view.badge) {
      const visible = h('span', { 'aria-hidden': 'true', title: view.badge.ariaLabel });
      badgeSlot.append(visible, h('span', { class: 'dcb-sr' }, view.badge.ariaLabel));
      mountBadge(visible, { label: view.badge.label, tone: TONES[view.badge.tone] });
    }

    // B15-1: Present opens the rail with Present already running (a page design presents as one stage).
    const intents = view.intents.filter((intent) => intent !== 'comment' || commentOffered(ctx.device(), ctx.panelOnPhone));
    const actions = h('div', { class: 'dcb-actions' });
    const article = h(
      'article',
      { class: 'dcb-block dcb-card', 'data-state': 'ready', 'aria-labelledby': titleId },
      preview?.el ?? markPreview(view.mark),
      h(
        'div',
        { class: 'dcb-card-body' },
        h('div', { class: 'dcb-card-head' }, h('h2', { class: 'dcb-card-title', id: titleId, title: view.fullTitle }, view.title), h('span', { class: 'dcb-kind' }, view.kindLabel)),
        view.detailLine === '' ? null : h('p', { class: 'dcb-card-line' }, view.detailLine),
        view.badge ? badgeSlot : null,
        intents.length === 0 ? null : actions,
      ),
    );
    root.append(article);

    let busy = false;
    const buttons: Record<OpenIntent, ButtonHandle | null> = { view: null, comment: null, present: null };
    const open = async (intent: OpenIntent): Promise<void> => {
      if (busy || disposed) return;
      busy = true;
      const mine = buttons[intent];
      const others = (Object.keys(buttons) as OpenIntent[]).filter((key) => key !== intent).map((key) => buttons[key]);
      mine?.update({ loading: true });
      for (const other of others) other?.update({ disabled: true });
      try {
        const outcome = await openItem(intent);
        if (outcome === 'gone') {
          showGone();
          return;
        }
        if (outcome === 'not-here') ctx.toast('info', openHelp(ctx.device(), ctx.panelOnPhone).notHere);
      } catch (error) {
        ctx.toast('error', `Couldn’t open ${view.title}. ${errorText(error)}`);
      } finally {
        busy = false;
        mine?.update({ loading: false });
        for (const other of others) other?.update({ disabled: false });
      }
    };
    for (const intent of intents) {
      const slot = h('span', { class: 'dcb-action' });
      actions.append(slot);
      buttons[intent] = mountButton(slot, { label: BUTTON_LABELS[intent], variant: intent === 'view' ? 'default' : 'outline', size: 'sm', onClick: () => void open(intent) });
      const button = slot.querySelector('button');
      if (intent === 'view') button?.setAttribute('data-emphasis', 'primary');
      button?.setAttribute('aria-describedby', titleId);
    }
  };

  const show = (read: CardRead): void => {
    const deps = { client: ctx.client, host: ctx.host };
    const openHere = (intent: OpenIntent): Promise<OpenInRailOutcome> => openInRail(deps, slug, intent);
    switch (read.state) {
      case 'ready':
        return showReady(cardView(read.detail, read.checks), true, openHere);
      case 'item':
        return showReady(itemCardView(read.item, read.checks), true, openHere);
      case 'system':
        return showReady(systemCardView(read.system), false, () => openSystemInRail(deps, read.system.id, 'page'));
      case 'unknown':
        return showReady(unknownCardView(read.item), false, openHere);
      case 'gone':
        return showGone();
      case 'error':
        return showError(read);
    }
  };

  function load(): void {
    const mine = ++generation;
    showLoading();
    void readCard(ctx.client, slug).then((read) => {
      if (disposed || mine !== generation) return;
      show(read);
    });
  }

  load();

  return {
    update: () => undefined,
    dispose: () => {
      disposed = true;
      clear();
    },
  };
};
