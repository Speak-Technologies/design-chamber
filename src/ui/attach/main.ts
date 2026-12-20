// Attach dialog entry (documentation/specs/phase-3-technical.md AD-16): the + menu's "Design Chamber" window.
//
// OpenChamber opens this window for the + menu, for New Worktree, and for every click on one of our chips on
// the composer. So the first thing it does is decide which of those it is (`routeChipInDialog`, guest/flows.ts):
//   - the + menu (no item): the add flow, `add-flow.ts`
//   - a chip this dialog made (`role: 'references'`): that design's references, `references-view.ts`
//   - any other chip of ours: hand it to the rail and close, so the person lands where a chip click landed before
//     (a window with no rail says so instead)
// The dialog is our own bundle in the host's dialog frame: the same sandbox and grants as the panel, no token.

import { applyHostReady, mountSpinner } from '@openchamber/sdk/ui';

import { getGuestHost } from '../../guest/host.ts';
import { routeChipInDialog, type ChipRoute } from '../../guest/flows.ts';
import { createServiceClient, toServiceError } from '../../guest/service-client.ts';
import { applyDevice } from '../components/device.ts';
import { errorText, h } from '../components/dom.ts';
import { banner, btn } from '../components/kit.ts';
import { deviceOf } from '../model/device-model.ts';
import { ATTACH_COPY, designTitleOfChip, goneLine, noRailLine } from '../model/attach-model.ts';
import { mountAddFlow } from './add-flow.ts';
import { ATTACH_CSS } from './attach-styles.ts';
import { mountReferencesView } from './references-view.ts';

const guestHost = getGuestHost();
const client = createServiceClient(guestHost.client);

const mount = document.querySelector<HTMLElement>('#root');
if (!mount) throw new Error('Design Chamber: #root is missing from the attach dialog.');
const root: HTMLElement = mount;

const style = document.createElement('style');
style.textContent = ATTACH_CSS;
document.head.append(style);
// The kit's stylesheet comes with its first primitive; mount one now so our buttons look like the kit's.
mountSpinner(document.createElement('div')).dispose();

let locale = 'en-US';
let current: { dispose: () => void; focusStart: () => void } | null = null;
let started = false;

const close = (): void => {
  guestHost.client.close().catch((error: unknown) => {
    console.warn('Design Chamber: the attach dialog could not close itself', error);
  });
};

const show = (view: { dispose: () => void; focusStart: () => void } | null): void => {
  current?.dispose();
  current = view;
  view?.focusStart();
};

/** A screen with one message and its way out: the routes that end here have nothing to add to. */
const message = (title: string, text: string, extra: HTMLElement[] = []): void => {
  const heading = h('h1', { class: 'at-title', id: 'at-msg-title' }, title);
  const closeBtn = btn({ label: ATTACH_COPY.close, variant: 'outline', size: 'default', onClick: close });
  root.replaceChildren(
    h(
      'div',
      { class: 'dc-attach', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'at-msg-title' },
      h('header', { class: 'at-head' }, heading),
      h('div', { class: 'at-body' }, h('p', { class: 'at-lede' }, text)),
      h('div', { class: 'at-foot' }, h('p', { class: 'at-hint' }), h('div', { class: 'at-foot-actions' }, ...extra, closeBtn.el)),
    ),
  );
  show({ dispose: () => undefined, focusStart: () => closeBtn.el.focus() });
};

const failure = (error: unknown, retry: () => void): void => {
  const again = btn({ label: ATTACH_COPY.tryAgain, variant: 'default', emphasis: 'primary', size: 'default', onClick: retry });
  const closeBtn = btn({ label: ATTACH_COPY.close, variant: 'outline', size: 'default', onClick: close });
  root.replaceChildren(
    h(
      'div',
      { class: 'dc-attach', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'at-fail-title' },
      h('header', { class: 'at-head' }, h('h1', { class: 'at-title', id: 'at-fail-title' }, ATTACH_COPY.couldntOpenTitle)),
      h('div', { class: 'at-body' }, banner({ tone: 'error', title: 'What happened', body: errorText(toServiceError(error)) })),
      h('div', { class: 'at-foot' }, h('p', { class: 'at-hint' }), h('div', { class: 'at-foot-actions' }, closeBtn.el, again.el)),
    ),
  );
  show({ dispose: () => undefined, focusStart: () => again.el.focus() });
};

const showAdd = (startSlug: string | null): void => {
  show(null);
  const flow = mountAddFlow(root, { host: guestHost, client, locale, startSlug, close });
  show(flow);
};

const decide = async (item: Parameters<typeof routeChipInDialog>[1]): Promise<void> => {
  let route: ChipRoute;
  try {
    route = await routeChipInDialog({ client, host: guestHost.client }, item);
  } catch (error) {
    failure(error, () => void decide(item));
    return;
  }
  switch (route.kind) {
    case 'add':
      showAdd(null);
      return;
    case 'opened':
      close();
      return;
    case 'not-here':
      message(route.title === '' ? ATTACH_COPY.couldntOpenTitle : route.title, `${noRailLine(route.what)} ${ATTACH_COPY.noRailBody}`);
      return;
    case 'gone':
      message(ATTACH_COPY.couldntOpenTitle, goneLine(route.what));
      return;
    case 'references': {
      show(null);
      const view = mountReferencesView(root, { host: guestHost, client, locale, slug: route.slug, title: designTitleOfChip(route.title), names: route.names, close, addMore: (slug) => showAdd(slug) });
      show(view);
    }
  }
};

guestHost.ready.subscribe((context) => {
  if (!context) return;
  // Every ready snapshot, theme switches included: the host's tokens are the only palette.
  applyHostReady(context, document.documentElement);
  applyDevice(deviceOf(context), document.documentElement);
  document.documentElement.lang = context.locale;
  locale = context.locale;
  if (started) return;
  started = true;
  void decide(context.item);
});

window.addEventListener('pagehide', () => current?.dispose());
