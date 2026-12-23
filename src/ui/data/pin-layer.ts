// Comment pins on a data page (documentation/specs/phase-5-data-plan.md T13, AD-D17). A pin is stored by data (the part
// and, for one number on a chart or table, its series, x value or row), so it finds its number again after the chart
// type changes or the page is redrawn; when that number is gone the pin sits on the part and says "moved". This file
// holds the pins, the card a comment is written and read in (the canvas's own cards), the list and Send.
//
// The cards sit on the view's root, not inside a part, so the page being read again never takes away what is typed.
// Comment text reaches the DOM through `textContent` only.

import type { DataPageResponse } from '../../shared/api.ts';
import { parseTypedComment, type TypedComment } from '../../shared/artifact-types.ts';
import { parseDataAnchor } from '../../shared/data/anchor.ts';
import type { DataCommentAnchor } from '../../shared/data/types.ts';
import type { SceneMark } from '../../shared/data/scene/types.ts';
import type { PlannedPart } from '../../shared/data/view-plan.ts';
import type { ItemLink } from '../../guest/flows.ts';
import { toast } from '../components/actions.ts';
import { createScope, errorText, h } from '../components/dom.ts';
import { btn, openSheet, type BtnHandle, type SheetHandle } from '../components/kit.ts';
import { leaveMotion } from '../components/motion.ts';
import { client, feed, flows } from '../guest.ts';
import { createDraftStore, threadDraftKey } from '../model/comment-drafts.ts';
import { sendResultCopy } from '../model/comments-model.ts';
import { anchorOf, pointWords, markIsPoint } from '../model/data-parts-model.ts';
import { partName, type DataLayout } from '../model/data-view-model.ts';
import { createComposer, createThread, type CardHandle } from '../wall/comment-ui.ts';
import { markOf } from './render/scene-dom.ts';

/** Unsaved card text for every data page, kept while the view is open or closed. */
const drafts = createDraftStore();

export type PinLayerOptions = {
  root: HTMLElement;
  scroll: HTMLElement;
  grid: HTMLElement;
  slug: string;
  layout: DataLayout;
  link: () => ItemLink | undefined;
  /** The card of a part as it is drawn now, or null. */
  partEl: (id: string) => HTMLElement | null;
  marks: (id: string) => HTMLButtonElement[];
  parts: () => readonly PlannedPart[];
  /** The filters are narrowing the page, so a number that is missing may only be filtered out. */
  narrowed: () => boolean;
  /** Something under the pins can't be used (a broken data.json, or the page is not ready). */
  blocked: () => boolean;
  /** The dashboard is not what is on screen (Story or Present), so an open card steps out of the way. */
  away: () => boolean;
  say: (text: string) => void;
};

export type PinLayer = {
  /** Sits in the page's scroll area, over the parts. */
  layer: HTMLElement;
  /** The header's Comments button, hidden while there are none. */
  button: HTMLElement;
  /** Comments as the page read them (`DataPageResponse.comments`); undefined leaves them as they are. */
  setComments: (comments: unknown) => void;
  place: () => void;
  /** Write a comment about a part, or about one number on it. */
  compose: (part: PlannedPart, mark: SceneMark | null) => void;
  openList: () => void;
  /** Open and sent comments (the ones with pins). */
  count: () => number;
  /** The parts with a pin, and the part the open card is about. */
  partIds: () => readonly string[];
  dispose: () => void;
};

type Pinned = { comment: TypedComment; anchor: DataCommentAnchor; number: number };
/** `corner`: the pin stands on its part, not on a number, so pins beside it go leftward, clear of the ⋯ button. */
type Spot = { x: number; y: number; moved: boolean; value: string | null; corner: boolean };
type Card = { handle: CardHandle; anchor: () => { x: number; y: number } | null; id: string | null; key: string; part: string };

const PIN = 24;
/** From the card's right edge to a pin that stands on the part. */
const CORNER_IN = 60;

export const createPinLayer = (options: PinLayerOptions): PinLayer => {
  const { slug, root, scroll, grid } = options;
  const scope = createScope();
  let comments: TypedComment[] = [];
  let disposed = false;
  let card: Card | null = null;
  let list: SheetHandle | null = null;
  let listBody: HTMLElement | null = null;
  let listFoot: HTMLElement | null = null;
  let sending = false;
  let sendError: string | null = null;
  let loadSeq = 0;

  const layer = h('div', { class: 'dc-data-pins' });
  const count = h('span', { class: 'dc-data-pins-count' });
  const headButton: BtnHandle = btn({ label: 'Comments', variant: 'ghost', size: 'sm', icon: 'comment', onClick: () => openList() });
  headButton.el.classList.add('dc-data-comments-btn');
  headButton.el.append(count);
  headButton.el.hidden = true;

  const pinned = (): Pinned[] => {
    const out: Pinned[] = [];
    comments.forEach((comment, index) => {
      const anchor = parseDataAnchor(comment.anchor);
      // Safe: parseDataAnchor builds a DataCommentAnchor.
      if (anchor !== null) out.push({ comment, anchor: anchor as unknown as DataCommentAnchor, number: index + 1 });
    });
    return out;
  };
  const live = (): Pinned[] => pinned().filter((one) => one.comment.status !== 'resolved');

  const partOf = (id: string): PlannedPart | undefined => options.parts().find((part) => part.id === id);
  const nameOf = (anchor: DataCommentAnchor): string => {
    const part = partOf(anchor.part);
    return part === undefined ? anchor.part : partName(part);
  };

  /** Where a comment is on the page now, in the scroll area's own coordinates; null when its part isn't drawn. */
  const spotOf = (anchor: DataCommentAnchor): Spot | null => {
    const el = options.partEl(anchor.part);
    if (el === null || !el.isConnected) return null;
    const base = scroll.getBoundingClientRect();
    const rel = (rect: DOMRect, x: number, y: number): { x: number; y: number } => ({ x: x - base.left + scroll.scrollLeft, y: y - base.top + scroll.scrollTop });
    const corner = (): { x: number; y: number } => {
      const rect = el.getBoundingClientRect();
      return rel(rect, rect.right - CORNER_IN, rect.top + 2);
    };
    const point = anchor.point;
    if (point === null) return { ...corner(), moved: false, value: null, corner: true };
    const row = point.row === null ? null : el.querySelector<HTMLElement>(`tr[data-row-id="${CSS.escape(point.row)}"]`);
    const marks = options.marks(anchor.part);
    const found = marks.find((button) => {
      const mark = markOf(button);
      return mark !== undefined && markIsPoint(mark.ref, point);
    });
    const target = found ?? row;
    if (target !== undefined && target !== null) {
      const rect = target.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        const mark = found ? markOf(found) : undefined;
        return { ...rel(rect, rect.left + rect.width / 2, rect.top), moved: false, value: mark?.value ?? null, corner: false };
      }
    }
    // Not found: a part still drawing (or filtered) is no reason to say it moved.
    const drawing = el.getAttribute('aria-busy') === 'true';
    return { ...corner(), moved: !drawing && !options.narrowed() && el.dataset.state === 'ok', value: null, corner: true };
  };

  // ---------------------------------------------------------------- pins

  let frame = 0;
  const paintPins = (): void => {
    frame = 0;
    if (disposed) return;
    if (card !== null) card.handle.el.hidden = options.away();
    if (options.blocked()) {
      layer.replaceChildren();
      return;
    }
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.comment : undefined;
    const taken = new Map<string, number>();
    const nodes: HTMLElement[] = [];
    for (const one of live()) {
      const spot = spotOf(one.anchor);
      if (spot === null) continue;
      const slot = `${Math.round(spot.x / PIN)}:${Math.round(spot.y / PIN)}`;
      const offset = taken.get(slot) ?? 0;
      taken.set(slot, offset + 1);
      const where = [nameOf(one.anchor), pointWords(one.anchor.point)].filter((bit) => bit !== '').join(', ');
      const pin = h(
        'button',
        {
          type: 'button',
          class: 'dc-pin dc-data-pin',
          'data-status': one.comment.status,
          'data-detached': spot.moved ? 'true' : 'false',
          'data-comment': one.comment.id,
          'aria-label': `Comment ${one.number} on ${where}${spot.moved ? ', moved' : ''}: ${one.comment.body.slice(0, 80)}`,
          title: one.comment.body.slice(0, 200),
        },
        String(one.number),
      );
      // `.dc-pin` centres itself on these.
      const x = spot.x + offset * (PIN - 6) * (spot.corner ? -1 : 1);
      pin.style.left = `${Math.round(x)}px`;
      pin.style.top = `${Math.round(spot.y)}px`;
      pin.addEventListener('click', () => openThread(one.comment.id));
      nodes.push(pin);
      if (spot.moved) {
        const word = h('span', { class: 'dc-data-pin-moved', 'aria-hidden': 'true' }, 'moved');
        // Under its pin, centred by the stylesheet, so it is never cut at the page's edge.
        word.style.left = `${Math.round(x)}px`;
        word.style.top = `${Math.round(spot.y + PIN / 2 + 2)}px`;
        nodes.push(word);
      }
    }
    layer.replaceChildren(...nodes);
    if (focused !== undefined) layer.querySelector<HTMLElement>(`[data-comment="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    placeCard();
  };
  const place = (): void => {
    if (disposed || frame !== 0) return;
    frame = requestAnimationFrame(paintPins);
  };

  const paintButton = (): void => {
    const total = live().length;
    headButton.el.hidden = total === 0;
    count.textContent = String(total);
    headButton.el.setAttribute('aria-label', `Comments, ${total}`);
  };

  const changed = (): void => {
    paintButton();
    if (card?.id != null) {
      const comment = comments.find((one) => one.id === card?.id);
      if (comment === undefined) closeCard();
      else card.handle.setStatus?.(comment.status);
    }
    paintList();
    place();
  };

  const setComments = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    loadSeq += 1;
    comments = value.map((one) => parseTypedComment(one)).filter((one): one is TypedComment => one !== null);
    changed();
  };

  const reload = async (): Promise<void> => {
    loadSeq += 1;
    const seq = loadSeq;
    try {
      const page: DataPageResponse = await client.call('GET /data/:slug', { params: { slug } });
      if (disposed || seq !== loadSeq) return;
      setComments(page.comments);
    } catch {
      // The page reads itself again on its own; the pins stay as they were until then.
    }
  };

  // ---------------------------------------------------------------- the card

  const closeCard = (keep = true): void => {
    const open = card;
    if (open === null) return;
    card = null;
    const typed = keep ? open.handle.draft() : null;
    drafts.keep(open.key, typed);
    leaveMotion(open.handle.el, 'pop', {});
  };

  /** Under the anchor, inside the view; on a phone the stylesheet pins it to the bottom edge instead. */
  const placeCard = (): void => {
    const open = card;
    if (open === null || options.layout === 'phone') return;
    const spot = open.anchor();
    if (spot === null) return;
    const bounds = root.getBoundingClientRect();
    const base = scroll.getBoundingClientRect();
    const el = open.handle.el;
    const width = el.offsetWidth || 300;
    const height = el.offsetHeight;
    const x = spot.x - scroll.scrollLeft + base.left - bounds.left;
    const y = spot.y - scroll.scrollTop + base.top - bounds.top;
    const left = Math.max(8, Math.min(bounds.width - width - 8, x + PIN / 2 + 4));
    const top = Math.max(8, Math.min(bounds.height - height - 8, y));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  };

  const show = (next: Card): void => {
    closeCard();
    card = next;
    next.handle.el.classList.add('dc-data-pin-card');
    next.handle.el.dataset.layout = options.layout;
    root.append(next.handle.el);
    placeCard();
    next.handle.focus();
  };

  const compose = (part: PlannedPart, mark: SceneMark | null): void => {
    const anchor = anchorOf(part.id, mark?.ref ?? null, mark === null ? partName(part) : mark.label);
    const where = [partName(part), pointWords(anchor.point)].filter((bit) => bit !== '').join(', ');
    const key = JSON.stringify(['data', slug, anchor.part, anchor.point]);
    const handle = createComposer({
      tag: part.id,
      chip: where,
      snippet: mark === null ? '' : `${mark.label}: ${mark.value}`,
      draft: drafts.get(key),
      onSubmit: async (body) => {
        await client.call('POST /designs/:slug/comments', { params: { slug }, body: { anchor: { ...anchor }, body } });
        drafts.drop(key);
        closeCard(false);
        options.say('Comment added.');
        await reload();
      },
      onCancel: () => {
        drafts.drop(key);
        closeCard(false);
      },
      onDismiss: () => closeCard(),
    });
    show({ handle, id: null, key, part: anchor.part, anchor: () => spotOf(anchor) });
  };

  const send = async (ids: string[]): Promise<void> => {
    sending = true;
    sendError = null;
    paintList();
    try {
      const result = await flows.sendComments(slug, ids, undefined, options.link());
      const numbers = new Map(pinned().map((one) => [one.comment.id, one.number]));
      const copy = sendResultCopy(result, ids.length === 1 ? (numbers.get(ids[0] ?? '') ?? null) : null);
      if (copy !== null) toast(copy.kind, copy.message);
      await reload();
    } finally {
      sending = false;
      paintList();
    }
  };

  const openThread = (id: string): void => {
    const one = pinned().find((entry) => entry.comment.id === id);
    if (one === undefined) return;
    const spot = spotOf(one.anchor);
    const key = threadDraftKey(slug, id);
    const where = [nameOf(one.anchor), pointWords(one.anchor.point)].filter((bit) => bit !== '').join(', ');
    const handle = createThread({
      // Only the words and the status: a data anchor has no selector for the card to show.
      comment: { body: one.comment.body, status: one.comment.status },
      number: one.number,
      where: spot?.value == null ? 'Data page' : `Now ${spot.value}`,
      chip: where,
      note: spot?.moved ? 'That point is gone. The pin is on the part.' : null,
      anchorState: spot?.moved ? 'moved' : 'exact',
      readOnly: false,
      draft: drafts.get(key),
      onSave: async (body) => {
        await client.call('PATCH /designs/:slug/comments/:id', { params: { slug, id }, body: { body } });
        drafts.drop(key);
        closeCard(false);
        await reload();
      },
      onSend: async (body) => {
        if (body !== one.comment.body.trim()) await client.call('PATCH /designs/:slug/comments/:id', { params: { slug, id }, body: { body } });
        await send([id]);
        drafts.drop(key);
        closeCard(false);
      },
      onStatus: async (status) => {
        await client.call('PATCH /designs/:slug/comments/:id', { params: { slug, id }, body: { status } });
        if (status === 'resolved') closeCard(false);
        await reload();
      },
      onDelete: async () => {
        await client.call('DELETE /designs/:slug/comments/:id', { params: { slug, id } });
        drafts.drop(key);
        closeCard(false);
        await reload();
      },
      onClose: () => closeCard(),
    });
    show({ handle, id, key, part: one.anchor.part, anchor: () => spotOf(one.anchor) });
  };

  // ---------------------------------------------------------------- the list

  const paintList = (): void => {
    if (list === null || listBody === null || listFoot === null) return;
    const all = pinned().filter((one) => one.comment.status !== 'resolved');
    const open = all.filter((one) => one.comment.status === 'open');
    listBody.replaceChildren(
      all.length === 0
        ? h('p', { class: 'dc-data-comments-empty' }, 'No open comments. Right click a number on a chart, or use a part’s ⋯ menu, to add one.')
        : h(
            'ul',
            { class: 'dc-data-comments-list' },
            ...all.map((one) => {
              const spot = spotOf(one.anchor);
              const where = [nameOf(one.anchor), pointWords(one.anchor.point)].filter((bit) => bit !== '').join(', ');
              const main = h(
                'button',
                { type: 'button', class: 'dc-comment-main' },
                h('span', { class: 'dc-pin-badge', 'data-status': one.comment.status, 'aria-hidden': 'true' }, String(one.number)),
                h(
                  'span',
                  { class: 'dc-comment-text' },
                  h('span', { class: 'dc-comment-where' }, `${where}${spot?.value == null ? '' : ` · now ${spot.value}`}${spot === null ? ' · not on the page now' : spot.moved ? ' · moved' : ''}`),
                  h('span', { class: 'dc-comment-body' }, one.comment.body),
                  one.comment.status === 'sent' ? h('span', { class: 'dc-comment-note' }, 'Sent to chat') : null,
                ),
              );
              main.addEventListener('click', () => {
                list?.close();
                const target = options.partEl(one.anchor.part);
                target?.scrollIntoView({ block: 'nearest' });
                openThread(one.comment.id);
              });
              return h('li', { class: 'dc-comment' }, main);
            }),
          ),
    );
    if (sendError !== null) listBody.append(h('p', { class: 'dc-form-error', role: 'alert' }, sendError));
    const button = btn({
      label: open.length === 0 ? 'Nothing new to send' : `Send ${open.length} ${open.length === 1 ? 'comment' : 'comments'} to chat`,
      variant: 'default',
      emphasis: 'primary',
      size: options.layout === 'phone' ? 'default' : 'sm',
      icon: 'send',
      disabled: open.length === 0 || sending,
      loading: sending,
      onClick: () => {
        void send(open.map((one) => one.comment.id)).catch((error: unknown) => {
          sendError = `Couldn’t send. ${errorText(error)} Your comments are still here.`;
          paintList();
        });
      },
    });
    listFoot.replaceChildren(button.el);
  };

  const openList = (): void => {
    if (list !== null) return;
    closeCard();
    sendError = null;
    const sheet = openSheet(root, {
      title: 'Comments',
      variant: options.layout === 'phone' ? 'bottom' : 'side',
      onClose: () => {
        list = null;
        listBody = null;
        listFoot = null;
      },
    });
    sheet.el.classList.add('dc-data-comments-sheet');
    list = sheet;
    listBody = sheet.body;
    listFoot = sheet.foot;
    paintList();
  };

  // ---------------------------------------------------------------- following the page

  const observer = new MutationObserver(place);
  observer.observe(grid, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'aria-busy', 'hidden'] });
  grid.addEventListener('scroll', place, { capture: true, passive: true });
  scope.listen(scroll, 'scroll', () => placeCard(), { passive: true });
  scope.add(
    feed.subscribe((batch) => {
      if (batch.events.some((event) => event.slug === slug && event.kind === 'comments')) void reload();
    }),
  );
  scope.add(() => {
    observer.disconnect();
    grid.removeEventListener('scroll', place, { capture: true });
    cancelAnimationFrame(frame);
  });

  return {
    layer,
    button: headButton.el,
    setComments,
    place,
    compose,
    openList,
    count: () => live().length,
    partIds: () => [...live().map((one) => one.anchor.part), ...(card === null ? [] : [card.part])],
    dispose: () => {
      disposed = true;
      closeCard();
      list?.close();
      scope.dispose();
    },
  };
};
