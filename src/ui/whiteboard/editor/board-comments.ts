// Comments on an open whiteboard (WB AD-20): the Comment tool (C), the Comments drawer with its card at the top, and
// Send. The pins are the chrome's pin layer (`chrome/pins-layer.ts`), fed from here through `onChange`; a pin press
// comes back as `open(id)`.
//
// The cards are the wall's own (`wall/comment-ui.ts`: composer and thread), docked at the top of the drawer, so a board
// comment is written, edited, resolved, deleted and sent the way a canvas comment is. The list rows and the Send button
// are the comments drawer's markup (`.dc-comments`). Words typed into a card and not saved are kept in memory (one store
// for every board) and shown again by the same card.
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
import { createDraftStore, threadDraftKey } from '../../model/comment-drafts.ts';
import { COMMENT_FILTERS, countByStatus, sendResultCopy, sendState, sendThisProblem, statusLabel, type CommentFilter } from '../../model/comments-model.ts';
import { createComposer, createThread, type CardHandle } from '../../wall/comment-ui.ts';
import { boardAnchorOf, boardPinNumbers } from '../chrome/pins-model.ts';
import type { BoardTool, BoardView } from '../render/board-view-types.ts';
import {
  anchorChip,
  anchorForItem,
  anchorKind,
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
  type BoardCommentRow,
} from './board-comments-model.ts';
import type { BoardCommentsClient } from './board-comments-port.ts';

/** Unsaved card text, for every board, for as long as Design Chamber stays open. */
const drafts = createDraftStore();
const composerKey = (slug: string, anchor: BoardAnchor): string => JSON.stringify(['board-new', slug, anchor.page, anchor.id ?? '']);

export type BoardCommentsDeps = {
  slug: string;
  client: BoardCommentsClient;
  view: BoardView;
  /** `view`: the rail looks only; its cards are read-only and there is no Comment tool. */
  mode: 'edit' | 'view';
  coarse: boolean;
  board: () => BoardFile | null;
  pageId: () => string | null;
  selectPage: (id: string) => void;
  /** Open the drawer's panel (the editor closes Versions first). `onClose` runs when it closes, whoever closes it. */
  openPanel: (onClose: () => void) => SheetHandle;
  link: () => ItemLink;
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
  /** The Comment tool was picked: presses on items open a composer. */
  startTool: () => void;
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
  let card: Card | null = null;
  let drawer: { sheet: SheetHandle; root: HTMLElement; cardHost: HTMLElement } | null = null;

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
  const kindOf = (id: string): string | undefined => {
    const item = view.item(id) ?? deps.board()?.pages.flatMap((page) => page.items).find((entry) => entry.id === id);
    return item === undefined ? undefined : anchorKind(item);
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
    if (!filterTouched && counts.open === 0 && comments.length > 0) filter = counts.sent > 0 ? 'sent' : 'resolved';
    const tabsHost = h('div', { class: 'dc-comments-tabs' });
    mountTabs(tabsHost, {
      items: COMMENT_FILTERS.map(({ id, label }) => ({ id, label, count: counts[id] })),
      activeId: filter,
      trackBackground: true,
      onChange: (id) => {
        filter = COMMENT_FILTERS.find((entry) => entry.id === id)?.id ?? 'open';
        filterTouched = true;
        paint();
      },
    });

    const list = h('div', { class: 'dc-comments-list' });
    const groups = groupBoardComments(comments, filter, deps.board(), kindOf);
    if (comments.length === 0) {
      list.append(h('div', { class: 'dc-empty' }, h('p', { class: 'dc-empty-title' }, EMPTY_TITLE), h('p', { class: 'dc-empty-body' }, emptyBody(!readOnly))));
    } else if (groups.length === 0) {
      list.append(h('div', { class: 'dc-empty' }, h('p', { class: 'dc-empty-title' }, `No ${statusLabel(filter).toLowerCase()} comments`), h('p', { class: 'dc-empty-body' }, filter === 'open' ? 'Everything has been sent or resolved.' : 'Nothing here yet.')));
    } else {
      for (const group of groups) {
        list.append(h('section', { class: 'dc-comment-group' }, h('h3', { class: 'dc-group-title' }, group.title, h('span', { class: 'dc-muted' }, String(group.rows.length))), h('ul', { class: 'dc-comment-items' }, ...group.rows.map(row))));
      }
    }

    const state = sendState(comments, deps.link().sessionId !== null);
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
  const keepDraft = (): void => {
    if (card === null) return;
    drafts.keep(card.kind === 'new' ? card.key : threadDraftKey(slug, card.id), card.handle.draft());
  };

  const closeCard = (keep: boolean): void => {
    if (card === null) return;
    if (keep) keepDraft();
    card.handle.el.remove();
    card = null;
  };

  const showCard = (next: Card): void => {
    closeCard(true);
    openDrawer();
    card = next;
    next.handle.el.dataset.docked = 'true';
    drawer?.cardHost.replaceChildren(next.handle.el);
    // After the drawer's own first focus (a microtask), so the card's text area gets it.
    queueMicrotask(() => {
      if (card === next) next.handle.focus();
    });
  };

  const backToBoard = (): void => view.element.focus({ preventScroll: true });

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
    const anchor = anchorForItem(page, item, frame, at);
    const key = composerKey(slug, anchor);
    const handle = createComposer({
      tag: item.type,
      chip: anchorKind(item),
      snippet: anchor.text,
      draft: drafts.get(key),
      enterSubmits: true,
      onSubmit: async (body) => {
        await client.add(slug, { anchor, body });
        drafts.drop(key);
        closeCard(false);
        await load();
        backToBoard();
      },
      onCancel: () => {
        drafts.drop(key);
        closeCard(false);
        backToBoard();
      },
      onDismiss: () => {
        closeCard(true);
        backToBoard();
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
    const kind = anchor?.id === undefined ? 'Item' : (kindOf(anchor.id) ?? 'Item');
    const draftKey = threadDraftKey(slug, id);
    const handle = createThread({
      // A board anchor has no selector: the chip names the item instead.
      comment: { body: comment.body, status: comment.status },
      number,
      where,
      chip: anchorChip(kind, anchor?.text ?? ''),
      anchorState: detached ? 'detached' : 'exact',
      note: detached ? DETACHED_LINE : null,
      readOnly,
      enterSubmits: true,
      draft: drafts.get(draftKey),
      onSave: async (body) => {
        await client.update(slug, id, { body });
        drafts.drop(draftKey);
        await load();
      },
      onSend: async (body) => {
        const current = byId(id);
        const problem = sendThisProblem(current);
        if (problem !== null) throw new Error(problem);
        if (current !== undefined && body !== current.body.trim()) await client.update(slug, id, { body });
        drafts.drop(draftKey);
        await send([id]);
      },
      onStatus: async (status) => {
        await setStatus(id, status);
      },
      onDelete: async () => {
        await client.remove(slug, id);
        drafts.drop(draftKey);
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
    if (anchor?.id !== undefined && view.item(anchor.id) !== undefined) {
      view.setSelection([anchor.id]);
      view.fit('selection');
    }
    open(id);
  };

  // ---------------------------------------------------------------- the tool
  const tool: BoardTool = {
    id: 'comment',
    cursor: 'crosshair',
    down: (p, v) => {
      if (p.button !== 0) return false;
      const hit = v.hitTest(p.screen);
      if (hit === null) deps.say(NO_ITEM_SENTENCE, 'info');
      else commentOn(hit.id, p.world);
      return true;
    },
    key: (event) => {
      if (event.key === 'Escape') {
        stopTool();
        deps.onToolEnd();
        return true;
      }
      if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      const selected = view.selection();
      const id = selected.length === 1 ? selected[0] : undefined;
      if (id === undefined) deps.say(SELECT_FIRST_SENTENCE, 'info');
      else commentOn(id);
      return true;
    },
  };

  const startTool = (): void => {
    if (readOnly) return;
    toolOn = true;
    view.setTool(tool);
    hint.textContent = commentToolHint(deps.coarse);
    hint.hidden = false;
  };

  const stopTool = (): void => {
    if (!toolOn) return;
    toolOn = false;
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
    startTool,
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
