// A notice that takes one line of the narrow rail: the sentence, cut with an ellipsis, on a button that
// opens the rest of it, and its actions beside it. The kit banner gives the tone, the colours and the
// role; this only lays it out as a row (styles/notice-line.css).

import type { BannerTone } from '@openchamber/sdk/ui';

import { h, type Child } from './dom.ts';
import { icon } from './icons.ts';
import { bannerWithActions } from './kit.ts';
import { foldBlock } from './motion.ts';

export type NoticeLine = {
  tone: BannerTone;
  title: string;
  /** What the line leaves out, shown under it when opened with the whole sentence. None: the sentence just wraps. */
  detail: Child[];
  actions: HTMLElement[];
  /** Whether it starts opened; the caller keeps this so a repaint does not close what the user opened. */
  open: boolean;
  onToggle: (open: boolean) => void;
};

let count = 0;

export const noticeLine = (input: NoticeLine): HTMLElement => {
  const [banner] = bannerWithActions(input.tone, input.title, input.detail, input.actions);
  // bannerWithActions always returns the kit's banner node.
  const el = banner!;
  el.classList.add('dc-notice-line');
  const title = el.querySelector<HTMLElement>('.oc-sdk-banner-title');
  const body = el.querySelector<HTMLElement>('.oc-sdk-banner-body');
  if (!title || !body || input.detail.length === 0) return el;
  count += 1;
  body.id = `dc-notice-detail-${count}`;
  let open = input.open;
  const toggle = h('button', { type: 'button', class: 'dc-notice-toggle', 'aria-controls': body.id }, h('span', { class: 'dc-notice-text' }, input.title), h('span', { class: 'dc-notice-chev', 'aria-hidden': 'true' }, icon('chevron', 14)));
  const paint = (): void => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.title = open ? 'Show less' : input.title;
  };
  toggle.addEventListener('click', () => {
    open = !open;
    paint();
    foldBlock(body, open);
    input.onToggle(open);
  });
  title.replaceChildren(toggle);
  body.hidden = !open;
  paint();
  return el;
};
