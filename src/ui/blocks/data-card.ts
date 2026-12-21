// DataCard (documentation/specs/phase-4-data.md BD-4, phase-4-data-technical.md AD-D18): one part of a data page, shown
// in the agent's reply. The part's picture (the service draws it, the card only shows it), how old the numbers are and
// Open, which opens the data page in the rail. On mount it only reads; Open is the one side effect.
//
// Live: the card follows the page on the change feed. A burst of changes asks once (a short wait, then one read at a
// time), the old picture stays on screen until the new one is ready, and a read that fails keeps the last picture and
// says so. A theme switch or a change of width asks for a fresh picture the same way. There is no timer that asks on
// its own.

import { mountButton, mountSpinner, type ButtonHandle } from '@openchamber/sdk/ui';

import { createChangeFeed, type ChangeBatch } from '../../guest/changes.ts';
import { openInRail } from '../../guest/flows.ts';
import { errorText, h } from '../components/dom.ts';
import {
  dataCardView,
  dataChangeTouches,
  pictureSizeFor,
  REFRESH_FAILED_TEXT,
  type DataCardView,
  partNote,
  type PartRead,
  type PictureSize,
  type TimeOptions,
} from '../model/block-data-card-model.ts';
import { openHelp } from '../model/device-model.ts';
import { readPart } from './data-card-data.ts';
import { notice, type BlockContext, type BlockView } from './block-view.ts';

/** A burst of changes (an agent writing several files) is one read this long after the last one. */
export const FOLLOW_WAIT_MS = 200;
/** The card's padding and border, so the picture is asked at the room it has. */
const CHROME_PX = 26;

type Shown = {
  article: HTMLElement;
  frame: HTMLElement;
  img: HTMLImageElement | null;
  asOf: HTMLElement;
  note: HTMLElement;
  title: HTMLElement;
  open: ButtonHandle | null;
};

const timeZoneNow = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** The picture's box has the shape and the most width of the picture asked for, so it is never blown up past it. */
const shape = (frame: HTMLElement, size: PictureSize): void => {
  frame.style.setProperty('--dcb-ratio', `${size.width} / ${size.height}`);
  frame.style.setProperty('--dcb-w', `${size.width}px`);
};

export const mountDataCard = (root: HTMLElement, ctx: BlockContext, slug: string, part: string): BlockView => {
  let disposed = false;
  let busy = false;
  let again = false;
  let synced = false;
  /** The latest read did not get an answer from the service: nothing is on screen from it. */
  let failed = false;
  let firstRead = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let shown: Shown | null = null;
  let drawn: { size: PictureSize; scheme: 'light' | 'dark' } | null = null;
  /** The latest read whose numbers were fine: what stays on screen when the source fails on a later read. */
  let lastGood: Extract<PartRead, { state: 'ready' }> | null = null;
  const titleId = `dcb-title-${slug}-${part}`;
  const time = (): TimeOptions => ({ locale: ctx.locale(), timeZone: timeZoneNow() });

  const sizeNow = (): PictureSize => pictureSizeFor(root.clientWidth - CHROME_PX);

  const clear = (): void => {
    shown = null;
    root.replaceChildren();
  };

  // ---- loading: the shape of the ready card, so nothing jumps when it arrives

  const showLoading = (): void => {
    clear();
    const size = sizeNow();
    const frame = h('div', { class: 'dcb-data-pic', 'data-state': 'loading', 'aria-hidden': 'true' });
    shape(frame, size);
    const spot = h('span', { class: 'dcb-preview-spin' });
    frame.append(spot);
    root.append(
      h(
        'article',
        { class: 'dcb-block dcb-data', 'data-state': 'loading', 'aria-busy': 'true', 'aria-label': 'Loading data part' },
        frame,
        h('div', { class: 'dcb-data-foot', 'aria-hidden': 'true' }, h('span', { class: 'dcb-skel', 'data-size': 'line' }), h('span', { class: 'dcb-skel', 'data-size': 'button' })),
      ),
    );
    mountSpinner(spot, { size: 'sm' });
  };

  // ---- a sentence (gone, down, no picture)

  const showNotice = (view: Extract<DataCardView, { kind: 'notice' }>): void => {
    clear();
    const action =
      view.action === 'retry'
        ? { label: 'Try again', onClick: () => request(true) }
        : view.action === 'open'
          ? { label: 'Open', onClick: () => void open() }
          : undefined;
    root.append(notice({ icon: view.icon, text: view.text, ...(view.detail === undefined ? {} : { detail: view.detail }), ...(action === undefined ? {} : { action }) }));
  };

  // ---- ready: built once, then updated in place so focus on Open and the picture's place survive a refresh

  const buildReady = (view: Extract<DataCardView, { kind: 'ready' }>): Shown => {
    clear();
    const frame = h('div', { class: 'dcb-data-pic', 'data-state': 'ready' });
    const title = h('span', { class: 'dcb-sr', id: titleId }, view.title);
    const asOf = h('p', { class: 'dcb-data-asof' });
    const note = h('p', { class: 'dcb-data-note', role: 'status' });
    const openSlot = h('span', { class: 'dcb-action' });
    const article = h('article', { class: 'dcb-block dcb-data', 'data-state': 'ready', 'aria-labelledby': titleId }, title, frame, h('div', { class: 'dcb-data-foot' }, h('div', { class: 'dcb-data-meta' }, asOf, note), openSlot));
    root.append(article);
    const handle = mountButton(openSlot, { label: 'Open', variant: 'default', size: 'sm', onClick: () => void open() });
    const button = openSlot.querySelector('button');
    button?.setAttribute('data-emphasis', 'primary');
    button?.setAttribute('aria-describedby', titleId);
    return { article, frame, img: null, asOf, note, title, open: handle };
  };

  const showReady = (view: Extract<DataCardView, { kind: 'ready' }>): void => {
    const card = shown ?? buildReady(view);
    shown = card;
    card.title.textContent = view.title;
    shape(card.frame, view.ratio);
    if (view.src === null) {
      card.img?.remove();
      card.img = null;
      card.frame.dataset.state = 'empty';
    } else {
      if (card.img === null) {
        card.img = h('img', { alt: '', draggable: 'false', decoding: 'async' });
        card.frame.replaceChildren(card.img);
      }
      card.img.alt = view.alt;
      card.img.width = view.ratio.width;
      card.img.height = view.ratio.height;
      card.img.src = view.src;
      card.frame.dataset.state = 'ready';
    }
    card.asOf.textContent = view.asOf ?? '';
    card.asOf.hidden = view.asOf === null;
    card.note.textContent = view.note ?? '';
    card.note.hidden = view.note === null;
  };

  const apply = (read: PartRead): void => {
    const size = drawn?.size ?? sizeNow();
    const phone = ctx.device().form === 'phone';
    if (read.state === 'ready' && read.picture.state === 'ok') lastGood = read;
    // The source failed on this read: keep the last picture with good numbers and say what went wrong under it.
    if (read.state === 'ready' && read.picture.state === 'error' && lastGood !== null) {
      const kept = dataCardView(lastGood, size, time(), phone);
      if (kept.kind === 'ready') {
        showReady({ ...kept, note: partNote(read) });
        return;
      }
    }
    const view = dataCardView(read, size, time(), phone);
    if (view.kind === 'notice') showNotice(view);
    else showReady(view);
  };

  // ---- reading

  const run = async (): Promise<void> => {
    busy = true;
    const first = firstRead;
    firstRead = false;
    const size = sizeNow();
    const scheme = ctx.scheme();
    const read = await readPart(ctx.client, { slug, part, size, scheme });
    busy = false;
    if (disposed) return;
    failed = read.state === 'error';
    if (read.state === 'error' && shown !== null) {
      // Keep the last picture and say it did not update: a short outage is not the end of the card.
      shown.note.textContent = REFRESH_FAILED_TEXT;
      shown.note.hidden = false;
    } else {
      drawn = { size, scheme };
      apply(read);
    }
    // The feed answered while the first read was still out and the read got nothing: ask once more, since no other
    // answer is coming for it.
    if (first && failed && synced) again = true;
    if (again) {
      again = false;
      void run();
    }
  };

  /** Asks for a fresh read: at once (`now`) or after the burst settles. Never two at a time. */
  function request(now: boolean): void {
    if (disposed) return;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const go = (): void => {
      timer = null;
      if (busy) {
        again = true;
        return;
      }
      if (shown === null) showLoading();
      void run();
    };
    if (now) go();
    else timer = setTimeout(go, FOLLOW_WAIT_MS);
  }

  // ---- Open

  let opening = false;
  const open = async (): Promise<void> => {
    if (opening || disposed) return;
    opening = true;
    shown?.open?.update({ loading: true });
    try {
      const outcome = await openInRail({ client: ctx.client, host: ctx.host }, slug, 'view');
      if (outcome === 'gone') request(true);
      else if (outcome === 'not-here') ctx.toast('info', openHelp(ctx.device(), ctx.panelOnPhone).notHere);
    } catch (error) {
      ctx.toast('error', `Couldn’t open the data page. ${errorText(error)}`);
    } finally {
      opening = false;
      shown?.open?.update({ loading: false });
    }
  };

  // ---- following

  const feed = createChangeFeed(ctx.client);
  const unfollow = feed.subscribe((batch: ChangeBatch) => {
    // The first answer only says where the feed is (it always resets); what came before it is what the first read saw.
    // Unless that read got no answer (the service was still starting): then this reset is the service coming up, and
    // it asks for the one read the card is missing. Later resets (a restart) always ask.
    if (!synced) {
      synced = true;
      if (failed && batch.reset) request(false);
      return;
    }
    if (dataChangeTouches(batch, slug)) request(false);
  });
  const unTheme = ctx.onTheme(() => request(false));
  const watcher = new ResizeObserver(() => {
    if (drawn === null) return;
    const now = sizeNow();
    if (now.width !== drawn.size.width) request(false);
  });
  watcher.observe(root);

  request(true);
  feed.start();

  return {
    update: () => undefined,
    dispose: () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      unfollow();
      unTheme();
      feed.stop();
      watcher.disconnect();
      clear();
    },
  };
};
