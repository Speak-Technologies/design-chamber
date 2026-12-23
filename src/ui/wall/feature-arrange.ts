// Phase 4 feature mount: the free canvas (documentation/features/free-canvas.md, technical AD-C1 to AD-C5). The wall moves
// the boards and says what the user asked for (`wall.arrange`); this file sends each change as one `layout` edit through
// `store.applyEdit`, shares the one undo slot (Ctrl or ⌘+Z), speaks the result through the notices region, and puts the
// selection toolbar, the wall's Tidy up and the minimap on screen, in the rail and on the page alike.
//
// Every write starts from the user's own drag, key or click (E1). A failed save puts the boards back and says why; an
// arrangement another window changed is shown as it is now; an unreadable layout.json is never written over until the user
// says "Start a new arrangement" (the old one stays in Versions). A phone shows the arrangement and the minimap (from 400 px)
// and sends nothing.

import type { EditResponse, LayoutEditRequest } from '../../shared/api.ts';
import { isServiceError } from '../../guest/service-client.ts';
import { toast } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { btn, bannerWithActions, openMenu } from '../components/kit.ts';
import { client, host, store } from '../guest.ts';
import { addSeen, newChipKeys, OTHER_WINDOW, readSeen, RESTART_BODY, RESTART_LABEL, SAVE_FAILED_TITLE, seenWhenArranging, tidySentence, UNREADABLE_TITLE } from '../model/arrange-model.ts';
import type { ArrangeRequest } from './arrange-controller.ts';
import { mountArrangeHint } from './arrange-hint.ts';
import { mountArrangeToolbar } from './arrange-toolbar.ts';
import { undoSlotFor } from './feature-undo.ts';
import { mountMinimap } from './minimap.ts';
import type { FeatureMount } from './view-context.ts';

/** What a request is called when it fails or is announced. */
const FAIL_TITLES: Record<LayoutEditRequest['reason'], string> = {
  move: SAVE_FAILED_TITLE,
  align: 'Couldn’t line the boards up',
  group: 'Couldn’t change the group',
  lock: 'Couldn’t change the lock',
  tidy: 'Couldn’t tidy up',
  resize: SAVE_FAILED_TITLE,
  note: SAVE_FAILED_TITLE,
  guides: SAVE_FAILED_TITLE,
  thumbnail: SAVE_FAILED_TITLE,
};

export const mount: FeatureMount = (ctx) => {
  const arrange = ctx.wall.arrange;
  if (ctx.isPage || arrange === null) return () => undefined;
  const { wall, slug } = ctx;
  let disposed = false;
  const cleanups: (() => void)[] = [];

  // ---------------------------------------------------------------- New chips

  const seenKey = `new-seen:${slug}`;
  let seen: string[] = [];
  let fresh = new Set<string>();
  let seenLoaded = false;
  const paintFresh = (): void => {
    const arrangement = arrange.arrangement();
    const next = arrangement === null || !seenLoaded ? new Set<string>() : newChipKeys(arrangement.placement.boards, seen);
    if (next.size === fresh.size && [...next].every((key) => fresh.has(key))) return;
    fresh = next;
    arrange.setFresh(fresh);
  };
  /** The boards behind these keys (a row's key means its members) were seen: their New chips go, for good. */
  const markSeen = (keys: readonly string[]): void => {
    const arrangement = arrange.arrangement();
    if (arrangement === null || fresh.size === 0) return;
    const wanted = new Set(keys);
    const hit = arrangement.placement.boards.filter((board) => fresh.has(board.key) && (wanted.has(board.key) || (board.unit !== null && wanted.has(`r:${board.unit}`)))).map((board) => board.key);
    if (hit.length === 0) return;
    seen = addSeen(seen, hit);
    void host.storage.set(seenKey, seen);
    paintFresh();
  };
  void host.storage.get(seenKey).then((value) => {
    if (disposed) return;
    seen = readSeen(value);
    seenLoaded = true;
    paintFresh();
  });
  cleanups.push(arrange.onChange(() => {
    paintFresh();
    markSeen(arrange.selection());
  }));

  if (!arrange.editable) {
    // A phone: the arrangement and the minimap, nothing that writes.
    const minimap = mountMinimap(ctx.slots.overlay, arrange, ctx.surface, () => wall.size().width);
    return () => {
      disposed = true;
      minimap.dispose();
      for (const cleanup of cleanups) cleanup();
    };
  }

  // ---------------------------------------------------------------- saving

  const undoSlot = undoSlotFor(wall);
  const notice = createEditNotice({
    notices: ctx.notices,
    undo: async (editId) => {
      await store.undoEdit(slug, editId);
    },
    onNoticeUndo: undoSlot.noticeUndo,
    focusWall: () => wall.focus(),
    viewing: () => ctx.viewing() !== null,
    onViewing: ctx.onViewing,
  });

  const refresh = async (): Promise<void> => {
    try {
      await store.refreshOpenDesign();
    } catch {
      // The service's change event refreshes it a moment later.
    }
  };

  /**
   * Requests go one at a time, each with the hash the wall saw after the one before it was saved. A request still waiting when
   * the user leaves the design is sent all the same (their move was made, so it is kept): it reads the hash from the service,
   * because the open design is gone from the store, and it touches no screen. Only a failed save is told, with a toast.
   */
  let chain: Promise<void> = Promise.resolve();
  const baseFor = async (): Promise<string | null> => {
    if (!disposed) return ctx.detail().layout?.sha ?? null;
    const fresh = await client.call('GET /designs/:slug', { params: { slug } });
    return fresh.layout?.sha ?? null;
  };
  const run = async (request: ArrangeRequest): Promise<void> => {
    if (!disposed && ctx.viewing() !== null) {
      arrange.revert();
      return;
    }
    let response: EditResponse;
    try {
      const body: LayoutEditRequest = { op: 'layout', base: await baseFor(), patch: request.patch, reason: request.reason };
      response = await store.applyEdit(slug, body);
    } catch (error) {
      if (disposed) {
        toast('error', `${FAIL_TITLES[request.reason]}. ${errorText(error)}`);
        return;
      }
      // The boards go back to where the saved arrangement has them, eased, and the notice says why.
      arrange.revert();
      if (isServiceError(error, 'conflict')) {
        // layout.json can't be read: the banner offers to start again; nothing was written.
        await refresh();
        paintUnreadable();
        return;
      }
      if (isServiceError(error, 'stale')) {
        await refresh();
        notice.failed(FAIL_TITLES[request.reason], OTHER_WINDOW);
        return;
      }
      notice.failed(FAIL_TITLES[request.reason], errorText(error));
      return;
    }
    if (disposed) return;
    // The save that failed before is old news now.
    notice.clearFailed();
    if (response.edit.undoable) undoSlot.edited(response.edit.id);
    // A drag or a nudge speaks for itself (the board is where it was put); the other actions get a notice with Undo.
    if (request.reason === 'tidy') notice.saved({ ...response.edit, label: tidySentence(request.locked ?? 0) });
    else if (request.reason !== 'move') notice.saved({ ...response.edit, label: request.label ?? response.edit.label });
    await refresh();
  };
  cleanups.push(
    arrange.onRequest((request) => {
      // Everything on the wall now is known to the user: a board this move pushes into the new lane (another was dropped on
      // its spot) is not something the agent added, so it never gets a New chip.
      const placed = arrange.arrangement()?.placement.boards;
      if (seenLoaded && placed !== undefined) {
        const known = seenWhenArranging(seen, placed, fresh);
        if (known !== null) {
          seen = known;
          void host.storage.set(seenKey, seen);
        }
      }
      // Moving a board, or putting it back, means the user has seen it: its New chip goes.
      const keys = request.patch.flatMap((op) => {
        const path = 'set' in op ? op.set : op.remove;
        return path[0] === 'boards' && typeof path[1] === 'string' ? [path[1]] : [];
      });
      markSeen(request.reason === 'tidy' ? [...fresh] : keys);
      chain = chain.then(() => run(request)).catch(() => undefined);
    }),
  );
  cleanups.push(arrange.onRefusal((sentence) => toast('info', sentence)));

  // ---------------------------------------------------------------- an unreadable layout.json

  let restarting = false;
  const restart = btn({
    label: RESTART_LABEL,
    variant: 'outline',
    size: 'xs',
    onClick: () => {
      const sha = ctx.detail().layout?.sha ?? null;
      if (restarting || sha === null) return;
      restarting = true;
      restart.set({ loading: true, disabled: true });
      const body: LayoutEditRequest = { op: 'layout', base: sha, patch: [{ remove: ['locks', 'boards'] }], reason: 'move', restart: true };
      void store
        .applyEdit(slug, body)
        .then(async (response) => {
          if (response.edit.undoable) undoSlot.edited(response.edit.id);
          await refresh();
        })
        .catch((error: unknown) => {
          if (!disposed) notice.failed('Couldn’t start a new arrangement', errorText(error));
        })
        .finally(() => {
          restarting = false;
          if (disposed) return;
          restart.set({ loading: false, disabled: false });
          paintUnreadable();
        });
    },
  });
  const unreadable = h('div', { class: 'dc-banner dc-arrange-unreadable', 'data-actions': 'stack' });
  unreadable.append(...bannerWithActions('warning', UNREADABLE_TITLE, [RESTART_BODY], [restart.el]));
  let unreadableShown = false;
  const paintUnreadable = (): void => {
    const show = ctx.detail().layout?.state === 'unreadable' && ctx.viewing() === null;
    if (show === unreadableShown) return;
    unreadableShown = show;
    ctx.notices.setTransient('arrange', show ? unreadable : null);
  };
  cleanups.push(ctx.onDetail(paintUnreadable), ctx.onViewing(paintUnreadable));
  paintUnreadable();

  // ---------------------------------------------------------------- the wall's Tidy up, the toolbar and the minimap

  // With boards selected the toolbar's Tidy up does only those; this one is the whole wall. In the rail it sits in the row
  // beside Layers and Find (the rail's header has no status slot).
  const tidy = btn({
    label: 'Tidy up',
    variant: ctx.surface === 'page' ? 'ghost' : 'outline',
    size: 'xs',
    title: 'Put every board back where the agent placed it',
    onClick: () => {
      arrange.act({ type: 'tidy', whole: true });
    },
  });
  tidy.el.classList.add('dc-arrange-tidy');
  (ctx.surface === 'page' ? ctx.slots.statusSlot : ctx.slots.railRowSlot).append(tidy.el);
  const paintTidy = (): void => {
    const off = arrange.offReason({ type: 'tidy', whole: true });
    tidy.set({ disabled: off !== null, title: off ?? 'Put every board back where the agent placed it' });
  };
  cleanups.push(arrange.onChange(paintTidy), ctx.onDetail(paintTidy), ctx.onViewing(paintTidy));
  paintTidy();

  // A right-click on empty wall: the wall's own actions at the pointer (the browser's menu stays everywhere else).
  const menuAnchor = h('span', { class: 'dc-arrange-menu-anchor', tabindex: '-1', 'aria-label': 'Wall actions' });
  // The menu gives focus back to its anchor when it closes: the wall takes it, so the keys still work.
  menuAnchor.addEventListener('focus', () => wall.focus());
  wall.el.append(menuAnchor);
  const EMPTY_WALL = ['dc-wall', 'dc-wall-world', 'dc-wall-labels', 'dc-wall-overlay', 'dc-arrange-layer'];
  const onContextMenu = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element) || !EMPTY_WALL.some((name) => target.classList.contains(name))) return;
    event.preventDefault();
    const box = wall.el.getBoundingClientRect();
    menuAnchor.style.transform = `translate(${event.clientX - box.left}px, ${event.clientY - box.top}px)`;
    const off = arrange.offReason({ type: 'tidy', whole: true });
    const none = arrange.offReason({ type: 'select-all' });
    // On the full-screen page the same menu also adds a note, a sticky, a section or an arrow where the pointer is.
    const notes = wall.notes !== null && wall.notes.editable ? wall.notes : null;
    const at = { x: event.clientX - box.left, y: event.clientY - box.top };
    openMenu(
      menuAnchor,
      [
        { id: 'tidy', label: 'Tidy up', disabled: off !== null, reason: off ?? undefined },
        { id: 'all', label: 'Select all boards', disabled: none !== null, reason: none ?? undefined },
        ...(notes === null ? [] : [{ separator: true } as const, ...notes.menu()]),
      ],
      (id) => {
        if (id === 'tidy') arrange.act({ type: 'tidy', whole: true });
        else if (id === 'all') arrange.act({ type: 'select-all' });
        else notes?.run(id, at);
      },
    );
  };
  wall.el.addEventListener('contextmenu', onContextMenu);
  cleanups.push(() => {
    wall.el.removeEventListener('contextmenu', onContextMenu);
    menuAnchor.remove();
  });

  const toolbar = mountArrangeToolbar(wall.overlay, arrange, () => wall.size());
  const minimap = mountMinimap(ctx.slots.overlay, arrange, ctx.surface, () => wall.size().width);
  // In the rail the tip has its own line under the wall: floating, it covered the top row's labels.
  const hint = mountArrangeHint(ctx.surface === 'panel' ? ctx.slots.bottomDock : ctx.slots.overlay, arrange, wall.el);

  return () => {
    hint.dispose();
    // A nudge still waiting for its pause goes out now, while this feature still listens (run sends it after `disposed`).
    arrange.flush();
    disposed = true;
    for (const cleanup of cleanups) cleanup();
    toolbar.dispose();
    minimap.dispose();
    tidy.el.remove();
    if (unreadableShown) ctx.notices.setTransient('arrange', null);
  };
};
