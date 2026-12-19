// What the dialog shows when a references chip is clicked on the composer (phase-3-technical.md AD-16): the
// design's references as they are now, with a way to add more or to open the design in the rail. The chip's own
// list of names is only the fallback when the folder can't be read, and says so.

import type { ReferenceView } from '../../shared/api.ts';
import { openInRail } from '../../guest/flows.ts';
import type { GuestHost } from '../../guest/host.ts';
import { isServiceError, toServiceError, type ServiceClient } from '../../guest/service-client.ts';
import { errorText, h, replace } from '../components/dom.ts';
import { icon, type IconName } from '../components/icons.ts';
import { banner, bannerWithActions, btn } from '../components/kit.ts';
import { ATTACH_COPY, formatBytes, goneLine, noRailLine, shownName } from '../model/attach-model.ts';

export type ReferencesViewOptions = {
  host: GuestHost;
  client: ServiceClient;
  locale: string;
  slug: string;
  title: string;
  /** The names the chip carried (already flattened and capped by `routeChipInDialog`). */
  names: readonly string[];
  close: () => void;
  addMore: (slug: string) => void;
};

type Load = { kind: 'loading' } | { kind: 'ready'; references: ReferenceView[]; more: number } | { kind: 'error'; message: string } | { kind: 'gone' };

const iconOf = (type: string): IconName => (type === 'pdf' || type === 'md' || type === 'txt' ? 'page' : 'image');

export const mountReferencesView = (root: HTMLElement, options: ReferencesViewOptions): { dispose: () => void; focusStart: () => void } => {
  const { client, host, slug, locale } = options;
  let load: Load = { kind: 'loading' };
  let disposed = false;
  let token = 0;
  let notice: string | null = null;

  const titleId = 'at-refs-title';
  const heading = h('h1', { class: 'at-title', id: titleId }, ATTACH_COPY.referencesTitle(options.title));
  const lede = h('p', { class: 'at-lede' }, ATTACH_COPY.referencesLede);
  const body = h('div', { class: 'at-body', 'aria-live': 'polite' });
  const closeBtn = btn({ label: ATTACH_COPY.close, variant: 'outline', size: 'default', onClick: () => options.close() });
  const moreBtn = btn({ label: ATTACH_COPY.addMore, variant: 'outline', size: 'default', icon: 'plus', onClick: () => options.addMore(slug) });
  const openBtn = btn({
    label: ATTACH_COPY.openDesign,
    variant: 'default',
    emphasis: 'primary',
    size: 'default',
    onClick: () => void openDesign(),
  });
  const hint = h('p', { class: 'at-hint', role: 'status' });
  const frame = h('div', { class: 'dc-attach', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, h('header', { class: 'at-head' }, heading, lede), body, h('div', { class: 'at-foot' }, hint, h('div', { class: 'at-foot-actions' }, closeBtn.el, moreBtn.el, openBtn.el)));
  root.replaceChildren(frame);

  const openDesign = async (): Promise<void> => {
    openBtn.set({ loading: true });
    try {
      const outcome = await openInRail({ client, host: host.client }, slug, 'view');
      if (disposed) return;
      if (outcome === 'opened') {
        options.close();
        return;
      }
      notice = outcome === 'gone' ? goneLine('design') : noRailLine('design');
      if (outcome === 'gone') load = { kind: 'gone' };
    } catch (error) {
      notice = errorText(toServiceError(error));
    }
    openBtn.set({ loading: false });
    paint();
  };

  const list = (items: readonly { name: string; note: string; meta: string; icon: IconName }[]): HTMLElement =>
    h(
      'ul',
      { class: 'at-reflist', 'aria-label': 'References' },
      ...items.map((item) =>
        h(
          'li',
          { class: 'at-ref' },
          h('span', { class: 'at-kind' }, icon(item.icon, 18)),
          h('span', { class: 'at-who' }, h('span', { class: 'at-name' }, item.name), h('span', { class: 'at-sub' }, item.meta), item.note === '' ? null : h('span', { class: 'at-ref-note' }, item.note)),
        ),
      ),
    );

  const paint = (): void => {
    hint.textContent = notice ?? '';
    if (notice === null) hint.removeAttribute('data-tone');
    else hint.dataset.tone = 'error';
    const gone = load.kind === 'gone';
    moreBtn.set({ disabled: gone });
    openBtn.set({ disabled: gone });
    if (load.kind === 'loading') {
      replace(body, h('div', { class: 'at-skel', role: 'status', 'aria-label': 'Reading the references' }, h('div', { class: 'at-skel-row' }), h('div', { class: 'at-skel-row' })));
      return;
    }
    if (load.kind === 'gone') {
      replace(body, banner({ tone: 'warning', title: goneLine('design'), body: 'The files may still be in your Designs folder, but the design is not listed.' }));
      return;
    }
    if (load.kind === 'error') {
      const retry = btn({ label: ATTACH_COPY.tryAgain, variant: 'outline', size: 'sm', onClick: () => void read() });
      replace(
        body,
        h('div', { class: 'at-banner' }, ...bannerWithActions('error', 'Couldn’t read the references', [load.message], [retry.el])),
        options.names.length === 0 ? null : h('p', { class: 'at-help' }, ATTACH_COPY.noteHeard),
        options.names.length === 0 ? null : list(options.names.map((name) => ({ name: shownName(name), note: '', meta: '', icon: /\.(png|jpe?g|webp|gif|svg)$/i.test(name) ? 'image' : 'page' }))),
      );
      return;
    }
    if (load.references.length === 0) {
      replace(body, h('div', { class: 'at-empty' }, h('p', { class: 'at-empty-title' }, 'No references'), h('p', { class: 'at-muted' }, ATTACH_COPY.noReferencesNow)));
      return;
    }
    const chipNames = new Set(options.names);
    const mine = load.references.filter((one) => chipNames.has(one.name));
    const rest = load.references.filter((one) => !chipNames.has(one.name));
    const rows = (items: readonly ReferenceView[]): HTMLElement =>
      list(items.map((one) => ({ name: shownName(one.name), note: one.note, meta: `${formatBytes(one.bytes, locale)}${one.source ? ` · captured from ${one.source.url}` : ''}`, icon: iconOf(one.type) })));
    replace(
      body,
      mine.length > 0 ? h('span', { class: 'at-label' }, 'From this chip') : null,
      mine.length > 0 ? rows(mine) : null,
      rest.length > 0 ? h('span', { class: 'at-label' }, mine.length > 0 ? 'Also in this design' : 'In this design') : null,
      rest.length > 0 ? rows(rest) : null,
      load.more > 0 ? h('p', { class: 'at-help' }, `and ${load.more} more in the folder`) : null,
    );
  };

  const read = async (): Promise<void> => {
    token += 1;
    const mine = token;
    load = { kind: 'loading' };
    paint();
    try {
      const answer = await client.call('GET /designs/:slug/references', { params: { slug } });
      if (disposed || mine !== token) return;
      load = { kind: 'ready', references: answer.references, more: answer.more };
    } catch (error) {
      if (disposed || mine !== token) return;
      load = isServiceError(error, 'not-found') ? { kind: 'gone' } : { kind: 'error', message: errorText(toServiceError(error)) };
    }
    paint();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      options.close();
      return;
    }
    if (event.key !== 'Tab') return;
    const stops = [...frame.querySelectorAll<HTMLButtonElement>('button')].filter((el) => !el.disabled && el.getClientRects().length > 0);
    const first = stops[0];
    const last = stops.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  document.addEventListener('keydown', onKey);

  void read();
  return {
    dispose: () => {
      disposed = true;
      document.removeEventListener('keydown', onKey);
    },
    focusStart: () => openBtn.el.focus(),
  };
};
