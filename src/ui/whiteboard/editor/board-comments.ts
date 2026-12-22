// Comments on an open whiteboard (WB AD-20): the Comment tool (C), the Comments drawer with its card at the top, and
// Send. The pins are the chrome's pin layer (`chrome/pins-layer.ts`), fed from here through `onChange`; a pin press
// comes back as `open(id)`.
//
// The cards are the wall's own (`wall/comment-ui.ts`: composer and thread), docked at the top of the drawer, so a board
// comment is written, edited, resolved, deleted and sent the way a canvas comment is. The list rows and the Send button
// are the comments drawer's markup (`.dc-comments`). Words typed into a card and not saved are kept in memory (one store
// for every board), mirrored to storage per board, and shown again by the same card.
//
// Comment bodies and item text are data: they reach the DOM through `textContent` (`h` children) only.

import { mountTabs } from '@openchamber/sdk/ui';

import type { TypedComment } from '../../../shared/artifact-types.ts';
import type { BoardAnchor, BoardFile } from '../../../shared/board/schema.ts';
import type { ChangeBatch } from '../../../guest/changes.ts';
import type { ItemLink } from '../../../guest/flows.ts';
import { toast } from '../../components/actions.ts';
import { createScope, errorText, h } from '../../components/dom.ts';
import { banner, btn, iconBtn, loadingRow, type SheetHandle } from '../../components/kit.ts';
import { createDraftStore, storedDrafts, takeStoredDrafts, threadDraftKey } from '../../model/comment-drafts.ts';
import { COMMENT_FILTERS, countByStatus, sendResultCopy, sendState, sendThisProblem, statusLabel, type CommentFilter } from '../../model/comments-model.ts';
import { createComposer, createThread, type CardHandle } from '../../wall/comment-ui.ts';
import { textOf } from '../a11y-model.ts';
import { boardAnchorOf, boardPinNumbers } from '../chrome/pins-model.ts';
import type { BoardTool, BoardView } from '../render/board-view-types.ts';
import { readChromeTheme } from '../render/chrome-theme.ts';
import {
  anchorForArea,
  anchorForItem,
  anchorKind,
  commentChip,
  commentToolHint,
  DETACHED_LINE,
  EMPTY_TITLE,
  emptyBody,
  groupBoardComments,
  isDetached,
  itemIdsOf,
  NO_ITEM_SENTENCE,
  pageTitles,
  SELECT_FIRST_SENTENCE,
  type AreaItem,
  type BoardCommentRow,
  type ItemNow,
} from './board-comments-model.ts';
import type { BoardCommentsClient } from './board-comments-port.ts';

/** Unsaved card text, for every board. */
const drafts = createDraftStore();
const storageKeyOf = (slug: string): string => `board-comment-drafts:${slug}`;
const composerKey = (slug: string, anchor: BoardAnchor): string =>
  JSON.stringify(['board-new', slug, anchor.page, anchor.kind === 'area' ? [anchor.rect.x, anchor.rect.y, anchor.rect.w, anchor.rect.h] : (anchor.id ?? '')]);

/** A press and its letting go further apart than this (screen px) drew the area in one drag. */
const AREA_DRAG_PX = 8;

export type BoardCommentsDeps = {
  slug: string;
  client: BoardCommentsClient;
  view: BoardView;
  /** `view`: the rail looks only; its cards are read-only and there is no Comment tool. */
  mode: 'edit' | 'view';
  coarse: boolean;
  /** The drawer is a sheet over the whole board (the rail and the phone), not a dock beside it. */
  coversBoard: boolean;
  board: () => BoardFile | null;
  pageId: () => string | null;
  selectPage: (id: string) => void;
  /** Open the drawer's panel (the editor closes Versions first). `onClose` runs when it closes, whoever closes it. */
  openPanel: (onClose: () => void) => SheetHandle;
  link: () => ItemLink | undefined;
  /** Where unsaved words outlive the frame; null keeps them in memory only. */
  storage: { get: (key: string) => Promise<unknown>; set: (key: string, value: [string, string][]) => Promise<void>; delete: (key: string) => Promise<void> } | null;
  say: (text: string, tone: 'info' | 'warning') => void;
  /** The service's change events (a `comments` event of this board reloads the list). */
  changes: (listener: (batch: ChangeBatch) => void) => () => void;
  /** The list changed: the pins, the screen-reader notes and the open count follow. */
  onChange: (comments: readonly TypedComment[]) => void;
  /** The drawer opened or closed (the Comments button's pressed state). */
  onDrawer: (open: boolean) => void;
  /** Escape or a placed comment ended the tool: the toolbar goes back to Select. */
  onToolEnd: () => void;
};

export type BoardComments = {
  comments: () => readonly TypedComment[];
  /** What is typed in the open card is kept, in storage too: the frame can be taken away with no word to it. */
  keepTyped: () => void;
  /** The Comment tool was picked: presses on items open a composer; on the empty board, two presses mark an area. */
  startTool: () => void;
  /** Comment on an area (the board's right-click menu): the tool, with the next two presses as the area's corners. */
  startArea: () => void;
  /** Another tool was picked. */
  stopTool: () => void;
  /** A pin was pressed: its thread opens in the drawer. */
  open: (id: string) => void;
  toggleDrawer: () => void;
  closeDrawer: () => void;
  /** The board changed: rows and cards say again which comments lost their item. */
  boardChanged: () => void;
  /** The hint shown while the tool is on (the editor puts it over the board). */
  hint: HTMLElement;
  dispose: () => void;
};

type Card = { kind: 'new'; key: string; anchor: BoardAnchor; handle: CardHandle } | { kind: 'thread'; id: string; handle: CardHandle };

export const mountBoardCommentsUi = (deps: BoardCommentsDeps): BoardComments => {
  const { slug, client, view } = deps;
  const scope = createScope();
  const readOnly = deps.mode === 'view';
  let disposed = false;
  let comments: TypedComment[] = [];
  let loaded = false;
  let loadError: string | null = null;
  let filter: CommentFilter = 'open';
  let filterTouched = false;
  let sending = false;
  let sendError: string | null = null;
  let toolOn = false;
  /** Comment on an area was picked: a press on an item is a corner too. */
  let areaOnly = false;
  /** The area being marked: its first corner, where the pointer is now (board units), and the press in screen px. */
  let area: { from: { x: number; y: number }; to: { x: number; y: number }; press: { x: number; y: number } | null } | null = null;
  let card: Card | null = null;
  let drawer: { sheet: SheetHandle; root: HTMLElement; cardHost: HTMLElement } | null = null;
  /** The drawer was opened by a new comment's card (not by Comments): it closes with the card, back to the board. */
  let drawerForNew = false;

  const hint = h('p', { class: 'dc-bc-hint dc-wb-comment-hint', role: 'status', hidden: true });

  // ---------------------------------------------------------------- the list
  const load = async (): Promise<void> => {
    try {
      const next = await client.list(slug);
      if (disposed) return;
      comments = next;
      loaded = true;
      loadError = null;
    } catch (error) {
      if (disposed) return;
      loadError = errorText(error);
    }
    changed();
  };

  const changed = (): void => {
    deps.onChange(comments);
    // A card whose comment is gone has nothing left to show; one whose status changed elsewhere says so.
    if (card?.kind === 'thread') {
      const id = card.id;
      const comment = comments.find((entry) => entry.id === id);
      if (comment === undefined && loaded) closeCard(false);
      else if (comment !== undefined) card.handle.setStatus?.(comment.status);
    }
    paint();
  };

  const byId = (id: string): TypedComment | undefined => comments.find((comment) => comment.id === id);
  const numberOf = (id: string): number => boardPinNumbers(comments).get(id) ?? 0;
  /** The item as the board has it now: its kind and its words (a comment's chip shows these, not the old ones). */
  const itemNow = (id: string): ItemNow | undefined => {
    const item = view.item(id) ?? deps.board()?.pages.flatMap((page) => page.items).find((entry) => entry.id === id);
    return item === undefined ? undefined : { kind: anchorKind(item), text: textOf(item) };
  };
  const detachedNow = (anchor: BoardAnchor | null): boolean => isDetached(anchor, deps.board(), itemIdsOf(deps.board()));

  // ---------------------------------------------------------------- the drawer
  const openDrawer = (): void => {
    if (drawer !== null) return;
    const cardHost = h('div', { class: 'dc-wb-comments-card' });
    const root = h('div', { class: 'dc-comments dc-wb-comments' });
    const sheet = deps.openPanel(() => {
      if (drawer?.sheet !== sheet) return;
      keepDraft();
      card = null;
      drawer = null;
      drawerForNew = false;
      deps.onDrawer(false);
    });
    sheet.body.append(cardHost, root);
    drawer = { sheet, root, cardHost };
    deps.onDrawer(true);
    paint();
  };

  const closeDrawer = (): void => {
    drawer?.sheet.close();
  };

  const row = (entry: BoardCommentRow): HTMLElement => {
    const { comment, number } = entry;
    const resolved = comment.status === 'resolved';
    const toggle = readOnly
      ? null
      : iconBtn({
          icon: resolved ? 'restore' : 'check',
          label: resolved ? `Reopen comment ${number}` : `Mark comment ${number} resolved`,
          size: 'sm',
          onClick: (event) => {
            event.stopPropagation();
            void setStatus(comment.id, resolved ? 'open' : 'resolved').catch((error: unknown) => toast('error', `Couldn’t update that comment. ${errorText(error)}`));
          },
        });
    const sendNow =
      comment.status !== 'open'
        ? null
        : iconBtn({
            icon: 'send',
            label: `Send comment ${number} to chat`,
            size: 'sm',
            disabled: sending,
            onClick: (event) => {
              event.stopPropagation();
              void send([comment.id]).catch((error: unknown) => toast('error', `Couldn’t send that comment. ${errorText(error)} It is still open.`));
            },
          });
    const main = h(
      'button',
      { type: 'button', class: 'dc-comment-main', 'aria-label': `Show comment ${number} on the board` },
      h('span', { class: 'dc-pin-badge', 'data-status': comment.status, 'aria-hidden': 'true' }, resolved ? '✓' : String(number)),
      h('span', { class: 'dc-comment-text' }, h('span', { class: 'dc-comment-where' }, entry.chip), h('span', { class: 'dc-comment-body' }, comment.body), entry.detached ? h('span', { class: 'dc-comment-note' }, DETACHED_LINE) : null),
    );
    main.addEventListener('click', () => locate(comment.id));
    return h('li', { class: 'dc-comment', 'data-detached': entry.detached ? 'true' : 'false', 'data-comment': comment.id }, main, sendNow, toggle);
  };

  const paint = (): void => {
    if (drawer === null) return;
    const { root } = drawer;
    const previousScroll = root.querySelector('.dc-comments-list')?.scrollTop ?? 0;
    root.replaceChildren();
    if (!loaded && loadError === null) {
      root.append(loadingRow('Loading comments…'));
      return;
    }
    if (!loaded) {
      root.append(banner({ tone: 'error', title: 'Comments didn’t load', body: loadError ?? 'The local service didn’t answer.', action: { label: 'Try again', onClick: () => void load() } }));
      return;
    }
    const counts = countByStatus(comments);
    // Nothing open: the tab that has something, until the user picks one. A new open comment brings Open back.
    const shown: CommentFilter = !filterTouched && counts.open === 0 && comments.length > 0 ? (counts.sent > 0 ? 'sent' : 'resolved') : filter;
    const tabsHost = h('div', { class: 'dc-comments-tabs' });
    mountTabs(tabsHost, {
      items: COMMENT_FILTERS.map(({ id, label }) => ({ id, label, count: counts[id] })),
      activeId: shown,
      trackBackground: true,
      onChange: (id) => {
        filter = COMMENT_FILTERS.find((entry) => entry.id === id)?.id ?? 'open';
        filterTouched = true;
        paint();
      },
    });

    const list = h('div', { class: 'dc-comments-list' });
    const groups = groupBoardComments(comments, shown, deps.board(), itemNow);
    if (comments.length === 0) {
      list.append(h('div', { class: 'dc-empty' }, h('p', { class: 'dc-empty-title' }, EMPTY_TITLE), h('p', { class: 'dc-empty-body' }, emptyBody(!readOnly, deps.coarse))));
    } else if (groups.length === 0) {
      list.append(h('div', { class: 'dc-empty' }, h('p', { class: 'dc-empty-title' }, `No ${statusLabel(shown).toLowerCase()} comments`), h('p', { class: 'dc-empty-body' }, shown === 'open' ? 'Everything has been sent or resolved.' : 'Nothing here yet.')));
    } else {
      for (const group of groups) {
        list.append(h('section', { class: 'dc-comment-group' }, h('h3', { class: 'dc-group-title' }, group.title, h('span', { class: 'dc-muted' }, String(group.rows.length))), h('ul', { class: 'dc-comment-items' }, ...group.rows.map(row))));
      }
    }

    const state = sendState(comments, deps.link()?.sessionId !== null);
    const submit = btn({
      label: state.label,
      variant: 'default',
      size: 'default',
      emphasis: 'primary',
      loading: sending,
      disabled: !state.enabled,
      onClick: () => {
        sendError = null;
        void send(null).catch((error: unknown) => {
          sendError = `Couldn’t send. ${errorText(error)} Your comments are still here.`;
          paint();
        });
      },
    });
    submit.el.classList.add('dc-block');
    const foot = h('div', { class: 'dc-comments-foot' }, sendError ? h('p', { class: 'dc-form-error', role: 'alert' }, sendError) : null, submit.el, state.reason ? h('p', { class: 'dc-foot-note' }, state.reason) : null);
    root.append(tabsHost, list, foot);
    list.scrollTop = previousScroll;
  };

  // ---------------------------------------------------------------- the cards
  /** What storage holds, as text; undefined until it was read, and nothing is written before that. */
  let stored: string | null | undefined;
  let storing: Promise<void> = Promise.resolve();
  const mirrorDrafts = (): void => {
    const { storage } = deps;
    if (storage === null || stored === undefined) return;
    const value = storedDrafts(drafts, slug);
    const text = value === null ? null : JSON.stringify(value);
    if (text === stored) return;
    stored = text;
    // One after the other, so an older one never lands last. One the store refuses stays in memory.
    storing = storing.then(() => (value === null ? storage.delete(storageKeyOf(slug)) : storage.set(storageKeyOf(slug), value))).catch(() => undefined);
  };
  deps.storage?.get(storageKeyOf(slug)).then(
    (value) => {
      stored = value === undefined || value === null ? null : JSON.stringify(value);
      takeStoredDrafts(drafts, slug, value);
      mirrorDrafts();
    },
    () => (stored = null),
  );

  const keepDraft = (): void => {
    if (card === null) return;
    drafts.keep(card.kind === 'new' ? card.key : threadDraftKey(slug, card.id), card.handle.draft());
    mirrorDrafts();
  };

  const dropWords = (key: string): void => {
    drafts.drop(key);
    mirrorDrafts();
  };

  const closeCard = (keep: boolean): void => {
    if (card === null) return;
    if (keep) keepDraft();
    // Not the open card any more before it leaves the page: that takes the focus away, which keeps an open card's words.
    const { el } = card.handle;
    card = null;
    el.remove();
  };

  const showCard = (next: Card): void => {
    closeCard(true);
    const opened = drawer === null;
    openDrawer();
    // Any other card (a thread) means the user is in the list now: it stays open.
    drawerForNew = next.kind === 'new' && (opened || drawerForNew);
    card = next;
    next.handle.el.dataset.docked = 'true';
    drawer?.cardHost.replaceChildren(next.handle.el);
    // After the drawer's own first focus (a microtask), so the card's text area gets it.
    queueMicrotask(() => {
      if (card === next) next.handle.focus();
    });
  };

  const backToBoard = (): void => view.element.focus({ preventScroll: true });

  /**
   * A new comment's card is done (added, cancelled or dismissed). On the rail and the phone the drawer covers the
   * board: when the card opened it, it closes too, so the board (and the new pin) is back in one step.
   */
  const doneWithNew = (): void => {
    if (deps.coversBoard && drawerForNew) closeDrawer();
    drawerForNew = false;
    backToBoard();
  };

  /** Open a new comment's card on an item. `at`: the press, in board units. */
  const commentOn = (id: string, at?: { x: number; y: number }): void => {
    const page = deps.pageId();
    const item = view.item(id);
    const frame = view.itemFrame(id);
    if (page === null || item === undefined || frame === undefined) {
      deps.say(NO_ITEM_SENTENCE, 'info');
      return;
    }
    view.setSelection([id]);
    compose(anchorForItem(page, item, frame, at), item.type, anchorKind(item));
  };

  /** Every item on the page on show, for an area comment. */
  const areaItems = (): AreaItem[] => {
    const out: AreaItem[] = [];
    for (const item of view.page()?.items ?? []) {
      const frame = view.itemFrame(item.id);
      if (frame !== undefined) out.push({ id: item.id, frame, text: textOf(item) });
    }
    return out;
  };

  /**
   * Open a new comment's card on an area of the page on show, from two corners in board units. `only`: the area is
   * around these items (a selection) and holds just them.
   */
  const commentOnArea = (a: { x: number; y: number }, b: { x: number; y: number }, only?: readonly string[]): void => {
    const page = deps.pageId();
    if (page === null) return;
    const items = only === undefined ? areaItems() : areaItems().filter((item) => only.includes(item.id));
    const made = anchorForArea(page, a, b, items);
    if (!made.ok) {
      deps.say(made.message, 'info');
      return;
    }
    const anchor = made.anchor;
    view.setSelection(anchor.ids ?? []);
    compose(anchor, 'area', commentChip(anchor, undefined));
  };

  /** The new comment's card, docked at the top of the drawer. */
  const compose = (anchor: BoardAnchor, tag: string, chip: string): void => {
    const key = composerKey(slug, anchor);
    const handle = createComposer({
      tag,
      chip,
      snippet: anchor.text,
      draft: drafts.get(key),
      enterSubmits: true,
      onSubmit: async (body) => {
        await client.add(slug, { anchor, body });
        dropWords(key);
        closeCard(false);
        await load();
        doneWithNew();
      },
      onCancel: () => {
        dropWords(key);
        closeCard(false);
        doneWithNew();
      },
      onDismiss: () => {
        closeCard(true);
        doneWithNew();
      },
    });
    showCard({ kind: 'new', key, anchor, handle });
  };

  const setStatus = async (id: string, status: 'open' | 'resolved'): Promise<void> => {
    await client.update(slug, id, { status });
    await load();
  };

  const send = async (ids: string[] | null): Promise<void> => {
    if (sending) return;
    sending = true;
    paint();
    try {
      const result = await client.send(slug, ids, deps.link());
      const copy = sendResultCopy(result, ids !== null && ids.length === 1 ? numberOf(ids[0] ?? '') : null);
      if (copy) toast(copy.kind, copy.message);
    } finally {
      sending = false;
      await load();
    }
  };

  /** A comment's thread card, in the drawer. */
  const open = (id: string): void => {
    const comment = byId(id);
    if (comment === undefined) return;
    const anchor = boardAnchorOf(comment);
    const number = numberOf(id);
    const detached = detachedNow(anchor);
    const where = anchor === null ? '' : (pageTitles(deps.board()).get(anchor.page) ?? 'A page that was removed');
    const draftKey = threadDraftKey(slug, id);
    const handle = createThread({
      // A board anchor has no selector: the chip names the item instead.
      comment: { body: comment.body, status: comment.status },
      number,
      where,
      chip: commentChip(anchor, anchor?.id === undefined ? undefined : itemNow(anchor.id)),
      anchorState: detached ? 'detached' : 'exact',
      note: detached ? DETACHED_LINE : null,
      readOnly,
      enterSubmits: true,
      draft: drafts.get(draftKey),
      onSave: async (body) => {
        await client.update(slug, id, { body });
        dropWords(draftKey);
        await load();
      },
      onSend: async (body) => {
        const current = byId(id);
        const problem = sendThisProblem(current);
        if (problem !== null) throw new Error(problem);
        if (current !== undefined && body !== current.body.trim()) await client.update(slug, id, { body });
        dropWords(draftKey);
        await send([id]);
      },
      onStatus: async (status) => {
        await setStatus(id, status);
      },
      onDelete: async () => {
        await client.remove(slug, id);
        dropWords(draftKey);
        closeCard(false);
        await load();
        backToBoard();
      },
      onClose: () => {
        closeCard(true);
        backToBoard();
      },
    });
    showCard({ kind: 'thread', id, handle });
  };

  /** A row was pressed: go to its page and item, then open its thread. */
  const locate = (id: string): void => {
    const anchor = boardAnchorOf(byId(id) ?? { anchor: {} });
    if (anchor !== null && anchor.page !== deps.pageId() && deps.board()?.pages.some((page) => page.id === anchor.page)) deps.selectPage(anchor.page);
    const ids = (anchor?.kind === 'area' ? (anchor.ids ?? []) : anchor?.id !== undefined ? [anchor.id] : []).filter((entry) => view.item(entry) !== undefined);
    if (ids.length > 0) {
      view.setSelection(ids);
      view.fit('selection');
    }
    open(id);
  };

  // ---------------------------------------------------------------- the tool
  const showHint = (): void => {
    hint.textContent = commentToolHint(deps.coarse, area !== null ? 'corner' : areaOnly ? 'area' : 'start');
    hint.hidden = !toolOn;
  };

  const dropArea = (): void => {
    if (area === null) return;
    area = null;
    view.requestOverlay();
  };

  /** The second corner is down: the area's card opens and the tool goes back to the way it started. */
  const finishArea = (to: { x: number; y: number }): void => {
    const from = area?.from;
    dropArea();
    areaOnly = false;
    showHint();
    if (from !== undefined) commentOnArea(from, to);
  };

  const tool: BoardTool = {
    id: 'comment',
    cursor: 'crosshair',
    down: (p, v) => {
      if (p.button !== 0) return false;
      if (area !== null) {
        finishArea(p.world);
        return true;
      }
      const hit = areaOnly ? null : v.hitTest(p.screen);
      if (hit !== null) {
        commentOn(hit.id, p.world);
        return true;
      }
      // The empty board (or any press after Comment on an area): the first corner of an area.
      area = { from: p.world, to: p.world, press: p.screen };
      showHint();
      v.requestOverlay();
      return true;
    },
    move: (p, v) => {
      if (area === null) return;
      area.to = p.world;
      v.requestOverlay();
    },
    up: (p) => {
      if (area === null || area.press === null) return;
      // A drag marks the area in one go; a click leaves the first corner down for the second.
      if (Math.hypot(p.screen.x - area.press.x, p.screen.y - area.press.y) > AREA_DRAG_PX) finishArea(p.world);
      else area.press = null;
    },
    hover: (p, v) => {
      if (area === null || p === null) return;
      area.to = p.world;
      v.requestOverlay();
    },
    cancel: () => dropArea(),
    drawOverlay: (ctx, v) => {
      if (area === null) return;
      const theme = readChromeTheme(v.element.ownerDocument.documentElement, v.element.ownerDocument.defaultView ?? window);
      const a = v.toScreen(area.from);
      const b = v.toScreen(area.to);
      ctx.save();
      ctx.strokeStyle = theme.accent;
      ctx.fillStyle = theme.selection;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    },
    key: (event) => {
      if (event.key === 'Escape') {
        // A corner that is down goes first; then the tool.
        if (area !== null || areaOnly) {
          dropArea();
          areaOnly = false;
          showHint();
          return true;
        }
        stopTool();
        deps.onToolEnd();
        return true;
      }
      if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      const selected = view.selection();
      if (selected.length === 0) {
        deps.say(SELECT_FIRST_SENTENCE, 'info');
        return true;
      }
      const only = selected.length === 1 ? selected[0] : undefined;
      if (only !== undefined) {
        commentOn(only);
        return true;
      }
      // Several items selected: a comment on the area around them, the keyboard way to an area comment.
      const frames = selected.map((id) => view.itemFrame(id)).filter((frame): frame is NonNullable<typeof frame> => frame !== undefined);
      if (frames.length === 0) return true;
      const x = Math.min(...frames.map((f) => f.x));
      const y = Math.min(...frames.map((f) => f.y));
      commentOnArea({ x, y }, { x: Math.max(...frames.map((f) => f.x + f.w)), y: Math.max(...frames.map((f) => f.y + f.h)) }, selected);
      return true;
    },
  };

  /** `corners`: Comment on an area was picked, so the next two presses are corners even on an item. */
  const startTool = (corners = false): void => {
    if (readOnly) return;
    toolOn = true;
    areaOnly = corners;
    dropArea();
    if (view.tool() !== 'comment') view.setTool(tool);
    showHint();
  };

  const stopTool = (): void => {
    if (!toolOn) return;
    toolOn = false;
    areaOnly = false;
    dropArea();
    hint.hidden = true;
    if (view.tool() === 'comment') view.setTool('select');
  };

  scope.add(
    deps.changes((batch) => {
      if (batch.reset || batch.events.some((event) => event.slug === slug && event.kind === 'comments')) void load();
    }),
  );
  void load();

  return {
    comments: () => comments,
    keepTyped: keepDraft,
    startTool: () => startTool(),
    startArea: () => startTool(true),
    stopTool,
    open,
    toggleDrawer: () => (drawer === null ? openDrawer() : closeDrawer()),
    closeDrawer,
    boardChanged: () => paint(),
    hint,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      keepDraft();
      scope.dispose();
      closeDrawer();
      hint.remove();
    },
  };
};
