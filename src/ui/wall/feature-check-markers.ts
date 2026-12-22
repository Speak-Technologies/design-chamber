// Feature mount (seam S9): check findings as markers on the wall (documentation/specs/borrowed-features.md, item 5a). Errors
// and warnings sit at the corner of their element or screen; crowded ones merge and off-screen ones are pinned to the edge
// (`model/check-markers-model.ts`). A press selects the part and opens a small card with the sentences, **Use --token** when the
// check offers it (item 5b, op `use-token`) and **Ask the agent to fix**. Elements are asked of their frame once per check
// answer and per frame load; a camera move only places what is already known.
//
// The only write starts here from the user's own press on our button: nothing in it comes from a design frame.

import type { CheckFinding, Rect } from '../../shared/types.ts';
import { toast } from '../components/actions.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { currentDevice } from '../components/device.ts';
import { errorText, h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, iconBtn } from '../components/kit.ts';
import { askAgent, store } from '../guest.ts';
import { askRequestToast } from '../model/ask-bar-model.ts';
import { locatedKey, markersOf, MARKER_SIZE, placedName, placeMarkers, severityWords, type Marker, type MarkerBoard, type Placed } from '../model/check-markers-model.ts';
import type { ChecksResponse } from '../../shared/api.ts';
import { checksFor } from './feature-checks.ts';
import { undoSlotFor } from './feature-undo.ts';
import { rectOf } from './frame-probe.ts';
import { selectPart } from './select-part.ts';
import type { FeatureMount } from './view-context.ts';
import type { Board } from './wall-types.ts';

/** Floating chrome an edge pin or a marker must not sit under. */
const OBSTACLES = '.dc-minimap, .dc-arrange-bar, .dc-arrange-hint, .dc-notes-hint, .dc-seltoolbar, .dc-floor-hint, .dc-ask-launch, .dc-ask';
const CARD_GAP = 8;
/** A wall narrower than this (the rail) can't hold the card beside a marker without covering what it marks: it docks. */
const DOCK_UNDER = 420;

export const mount: FeatureMount = (ctx) => {
  const { wall, slug } = ctx;
  const feed = checksFor(wall);
  if (feed === undefined) return () => undefined;

  const layer = h('div', { class: 'dc-checkmarks', role: 'group', 'aria-label': 'Check findings on the wall', hidden: true });
  // First in the overlay, so comment cards and toolbars paint over the markers.
  wall.overlay.prepend(layer);

  let disposed = false;
  let response: ChecksResponse | null = null;
  let frame = 0;
  /** Where each found element is (document px), by board and selector; null when the frame says it is not there. */
  const located = new Map<string, Rect | null>();
  /** The question out for each of those, so a late answer about the old files is dropped. */
  const asking = new Map<string, symbol>();
  const buttons = new Map<string, { el: HTMLButtonElement; signature: string; placed: Placed }>();
  let card: { el: HTMLElement; key: string; target: string; listed: string[] } | null = null;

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

  const boards = (): Board[] => wall.boardList();
  const markerBoards = (): MarkerBoard[] => boards().map((board) => ({ id: board.art.id, screen: board.art.screen?.id ?? null, viewport: board.art.viewport.id, rect: board.art.rect, scroll: board.scroll }));
  const markers = (): Marker[] => (response === null ? [] : markersOf(response, markerBoards(), located, ctx.isPage));

  /** A page has no Play of its own (its modes are View and Comment), so only a canvas hides them while playing. */
  const hiddenNow = (): boolean => !feed.shown() || ctx.viewing() !== null || (!ctx.isPage && wall.el.dataset.mode === 'play') || wall.el.dataset.arranging === 'true' || wall.el.dataset.reordering === 'true';

  // ---------------------------------------------------------------- finding the elements

  const locate = (): void => {
    const byId = new Map(boards().map((board) => [board.art.id, board]));
    for (const marker of markers()) {
      const board = byId.get(marker.board);
      const selector = marker.selector;
      const key = locatedKey(marker.board, selector ?? '');
      if (selector === null || board === undefined || !board.live || board.main.state() !== 'ready' || located.has(key) || asking.has(key)) continue;
      const mine = Symbol();
      asking.set(key, mine);
      void rectOf(board, selector, '').then((rect) => {
        if (disposed || asking.get(key) !== mine) return;
        asking.delete(key);
        located.set(key, rect);
        schedule();
      });
    }
  };

  /** Throw away what is known about one board (its frame loaded again), or about all of them (a new check answer). */
  const forget = (board: string | null): void => {
    for (const map of [located, asking]) for (const key of [...map.keys()]) if (board === null || key.startsWith(`${board}\n`)) map.delete(key);
  };

  // ---------------------------------------------------------------- painting

  const obstacles = (): Rect[] => {
    const origin = wall.el.getBoundingClientRect();
    return [...ctx.actions.host.querySelectorAll(OBSTACLES)].flatMap((el) => {
      const box = el.getBoundingClientRect();
      return box.width === 0 || box.height === 0 || (el instanceof HTMLElement && el.dataset.shown === 'false') ? [] : [{ x: box.left - origin.left, y: box.top - origin.top, w: box.width, h: box.height }];
    });
  };

  const fill = (el: HTMLButtonElement, placed: Placed): void => {
    // Always its symbol, and a number only when it stands for several: unlike a comment pin, which is a round number.
    const glyph = h('span', { class: 'dc-checkmark-glyph', 'aria-hidden': 'true' }, placed.severity === 'error' ? '!' : icon('warning', 12));
    const count = placed.count > 1 ? h('span', { class: 'dc-checkmark-count', 'aria-hidden': 'true' }, placed.count > 99 ? '99+' : String(placed.count)) : null;
    el.replaceChildren(glyph, ...(count === null ? [] : [count]), h('span', { class: 'dc-checkmark-arrow', 'aria-hidden': 'true' }));
  };

  const paint = (): void => {
    frame = 0;
    if (disposed) return;
    const off = hiddenNow();
    layer.hidden = off;
    if (off) {
      closeCard(false);
      return;
    }
    const size = wall.size();
    const placed = placeMarkers(markers(), wall.getCamera(), { w: size.width, h: size.height }, obstacles());
    const wanted: HTMLButtonElement[] = [];
    const keys = new Set<string>();
    for (const one of placed) {
      let entry = buttons.get(one.key);
      if (entry === undefined) {
        const el = h('button', { type: 'button', class: 'dc-checkmark', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
        const key = one.key;
        el.addEventListener('click', (event) => press(meant(event, key)));
        entry = { el, signature: '', placed: one };
        buttons.set(one.key, entry);
      }
      entry.placed = one;
      const signature = `${one.severity}|${one.count}|${one.edge}`;
      if (signature !== entry.signature) {
        fill(entry.el, one);
        entry.signature = signature;
        entry.el.dataset.severity = one.severity;
        entry.el.dataset.edge = one.edge ? 'true' : 'false';
      }
      const name = placedName(one);
      if (entry.el.getAttribute('aria-label') !== name) {
        entry.el.setAttribute('aria-label', name);
        entry.el.title = name;
      }
      entry.el.style.transform = `translate(${one.x - MARKER_SIZE / 2}px, ${one.y - MARKER_SIZE / 2}px)`;
      if (one.direction !== null) entry.el.style.setProperty('--dc-angle', `${Math.atan2(one.direction.y, one.direction.x)}rad`);
      wanted.push(entry.el);
      keys.add(one.key);
    }
    for (const [key, entry] of buttons) {
      if (keys.has(key)) continue;
      entry.el.remove();
      buttons.delete(key);
    }
    // Board order is the Tab order; a button is moved only when it is out of place, so focus stays on it.
    wanted.forEach((el, index) => {
      if (layer.children[index] !== el) layer.insertBefore(el, layer.children[index] ?? null);
    });
    paintCard();
  };

  const schedule = (): void => {
    if (frame === 0 && !disposed) frame = window.requestAnimationFrame(paint);
  };

  // ---------------------------------------------------------------- the card

  /** The marker that holds this target now: merging changes with the zoom, what was pressed does not. */
  const holding = (target: string): { el: HTMLButtonElement; placed: Placed } | undefined => [...buttons.values()].find((entry) => entry.placed.targets.some((one) => one.key === target));

  const closeCard = (restoreFocus: boolean): void => {
    const open = card;
    if (open === null) return;
    card = null;
    open.el.remove();
    const marker = buttons.get(open.key);
    marker?.el.setAttribute('aria-expanded', 'false');
    if (restoreFocus) {
      if (marker) marker.el.focus({ preventScroll: true });
      else wall.focus();
    }
  };

  const applyToken = async (finding: CheckFinding, button: ReturnType<typeof btn>): Promise<void> => {
    const colour = finding.params?.colour;
    const token = finding.params?.fix;
    if (colour === undefined || token === undefined) return;
    button.set({ loading: true });
    try {
      const source = await store.loadSource(slug, finding.screen);
      const answer = await store.applyEdit(slug, { op: 'use-token', screen: finding.screen, base: source.sha256, colour, token });
      if (disposed) return;
      if (answer.edit.undoable) undoSlot.edited(answer.edit.id);
      notice.saved(answer.edit);
      // Unless the person has opened another card while this was saving.
      if (card === null || card.el.contains(button.el)) {
        closeCard(false);
        wall.focus();
      }
    } catch (error) {
      if (disposed) return;
      button.set({ loading: false });
      notice.failed('Couldn’t use the token', errorText(error));
    }
  };

  let sending = false;
  const askToFix = async (): Promise<void> => {
    if (sending) return;
    sending = true;
    try {
      const said = askRequestToast(await askAgent(slug, 'checks'));
      if (said !== null) toast('success', said);
      closeCard(true);
    } catch (error) {
      toast('error', `Couldn’t ask the agent. ${errorText(error)}`);
    } finally {
      sending = false;
    }
  };

  /** Hand edits are off on a phone, and an old version is read only (the markers are hidden then anyway). */
  const canEdit = (): boolean => currentDevice().form !== 'phone' && ctx.viewing() === null;

  const idOf = (one: CheckFinding): string => JSON.stringify([one.severity, one.code, one.message, one.screen, one.viewport, one.selector ?? null, one.params?.fix ?? null, one.params?.fixDark ?? null]);

  const openCard = (target: string): void => {
    closeCard(false);
    const marker = holding(target);
    if (marker === undefined) return;
    const { placed } = marker;
    const titleId = nextId('dc-checkcard-title');
    const close = iconBtn({ icon: 'close', label: 'Close', size: 'sm', onClick: () => closeCard(true) });
    const list = h(
      'ul',
      { class: 'dc-checkcard-list' },
      ...placed.findings.map((finding) => {
        const token = finding.params?.fix;
        let action: HTMLElement | null = null;
        let dark: HTMLElement | null = null;
        if (token !== undefined && finding.params?.colour !== undefined && canEdit()) {
          const button = btn({ label: `Use ${token}`, variant: 'outline', size: 'xs', title: `Replace ${finding.params.colour} with var(${token}) in this screen`, onClick: () => void applyToken(finding, button) });
          action = button.el;
          // The design's own words (a colour or a formula): shown as text, never used as CSS.
          const inDark = finding.params.fixDark;
          if (inDark !== undefined) dark = h('p', { class: 'dc-checkcard-dark', title: inDark }, `Dark mode value: ${inDark}`);
        }
        return h(
          'li',
          { class: 'dc-checkcard-item', 'data-severity': finding.severity },
          h('span', { class: 'dc-checkcard-severity' }, finding.severity === 'error' ? 'Error' : 'Warning'),
          h('p', { class: 'dc-checkcard-message' }, finding.message),
          action,
          dark,
        );
      }),
    );
    const ask = btn({ label: 'Ask the agent to fix', variant: 'default', size: 'sm', icon: 'send', emphasis: 'primary', onClick: () => void askToFix() });
    const el = h(
      'div',
      { class: 'dc-checkcard', role: 'dialog', 'aria-labelledby': titleId, tabindex: '-1' },
      h('div', { class: 'dc-checkcard-head' }, h('h3', { class: 'dc-checkcard-title', id: titleId }, severityWords(placed.findings)), close),
      list,
      h('div', { class: 'dc-checkcard-foot' }, ask.el),
    );
    el.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeCard(true);
    });
    // A scroll in the card is the card's, never the wall's.
    for (const type of ['wheel', 'click'] as const) el.addEventListener(type, (event) => event.stopPropagation());
    wall.overlay.append(el);
    card = { el, key: placed.key, target, listed: placed.findings.map(idOf) };
    marker.el.setAttribute('aria-expanded', 'true');
    paintCard();
    el.focus({ preventScroll: true });
  };

  /** Keep the open card by its marker. Merging changes with the zoom and the card stays; it closes when what it lists is gone or changed. */
  const paintCard = (): void => {
    if (card === null) return;
    const marker = holding(card.target);
    const current = new Set([...buttons.values()].flatMap((entry) => entry.placed.findings.map(idOf)));
    if (marker === undefined || card.listed.some((id) => !current.has(id))) {
      closeCard(false);
      return;
    }
    card.key = marker.placed.key;
    marker.el.setAttribute('aria-expanded', 'true');
    const area = wall.size();
    const docked = area.width < DOCK_UNDER;
    card.el.dataset.docked = docked ? 'true' : 'false';
    const { offsetWidth: width, offsetHeight: height } = card.el;
    if (docked) {
      // In the half of the wall its marker is not in.
      card.el.style.left = `${CARD_GAP}px`;
      card.el.style.top = `${marker.placed.y < area.height / 2 ? Math.max(CARD_GAP, area.height - height - CARD_GAP) : CARD_GAP}px`;
      return;
    }
    const half = MARKER_SIZE / 2 + CARD_GAP;
    const right = marker.placed.x + half;
    const x = right + width <= area.width - CARD_GAP ? right : marker.placed.x - half - width;
    card.el.style.left = `${Math.max(CARD_GAP, Math.min(x, area.width - width - CARD_GAP))}px`;
    card.el.style.top = `${Math.max(CARD_GAP, Math.min(marker.placed.y - MARKER_SIZE / 2, area.height - height - CARD_GAP))}px`;
  };

  // ---------------------------------------------------------------- pressing a marker

  /** A press off the marker's own box landed in its wider touch target, which may lie over a nearer marker's: that one is meant. */
  const meant = (event: MouseEvent, own: string): string => {
    const at = (el: HTMLElement): { inside: boolean; away: number } => {
      const box = el.getBoundingClientRect();
      const dx = event.clientX - (box.x + box.width / 2);
      const dy = event.clientY - (box.y + box.height / 2);
      return { inside: Math.abs(dx) <= box.width / 2 && Math.abs(dy) <= box.height / 2, away: Math.hypot(dx, dy) };
    };
    const hit = buttons.get(own);
    // `detail` is 0 for a key press.
    if (event.detail === 0 || hit === undefined || at(hit.el).inside) return own;
    let best = own;
    let away = at(hit.el).away;
    for (const [key, entry] of buttons) {
      const next = at(entry.el).away;
      if (next < away) [best, away] = [key, next];
    }
    return best;
  };

  const press = (key: string): void => {
    const entry = buttons.get(key);
    if (entry === undefined) return;
    if (card?.key === key) {
      closeCard(true);
      return;
    }
    const { placed } = entry;
    const lead = placed.targets[0];
    if (lead === undefined) return;
    if (placed.edge) {
      // Go there first: the nearest finding of the pin's severity.
      const board = boards().find((one) => one.art.id === lead.board);
      if (board?.art.screen) wall.focusScreen(board.art.screen.id, board.art.viewport.id);
      paint();
    }
    openCard(lead.key);
    // One element: select it, as a press on the board would. A merged marker over several only lists them.
    const board = boards().find((one) => one.art.id === lead.board);
    if (placed.targets.length !== 1 || lead.selector === null || board === undefined || !board.live || board.main.state() !== 'ready') return;
    void selectPart(wall, board, { selector: lead.selector, tag: '' }).then((found) => {
      if (disposed || found === null || found === 'missing' || found === 'covered') return;
      // The empty comment box the press opened would only be in the way of the card.
      wall.closeCard();
      wall.ringPick(found);
      if (card !== null && !card.el.contains(document.activeElement)) card.el.focus({ preventScroll: true });
      schedule();
    });
  };

  // ---------------------------------------------------------------- what moves the markers

  const take = (): void => {
    const next = feed.latest();
    if (next !== response) {
      response = next;
      forget(null);
      locate();
    }
    schedule();
  };
  const offFeed = feed.subscribe(take);
  const offReady = wall.onFrameReady((board) => {
    forget(board.art.id);
    // After the slot has taken the frame's `ready`.
    window.setTimeout(() => {
      if (!disposed) locate();
    }, 0);
    schedule();
  });
  const offMoved = wall.onMoved(schedule);
  const offArrange = wall.arrange?.onChange(schedule);
  const offViewing = ctx.onViewing(schedule);
  const offDetail = ctx.onDetail(() => {
    locate();
    schedule();
  });
  // Every camera change writes the world's transform; mode and drags are flags on the wall.
  const watch = new MutationObserver(schedule);
  watch.observe(wall.world, { attributes: true, attributeFilter: ['style'] });
  watch.observe(wall.el, { attributes: true, attributeFilter: ['data-mode', 'data-arranging', 'data-reordering'] });
  const resize = new ResizeObserver(schedule);
  resize.observe(wall.el);
  const onOutside = (event: PointerEvent): void => {
    const target = event.target;
    if (card === null || !(target instanceof Node) || card.el.contains(target) || layer.contains(target)) return;
    closeCard(false);
  };
  document.addEventListener('pointerdown', onOutside, true);
  // A press on a marker or its card is theirs. The wall listens in the capture phase and would start a pan from it (and the
  // pointer capture then swallows the click), so it is stopped above the wall; the click still reaches the button.
  const keep = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest('.dc-checkmark, .dc-checkcard')) event.stopPropagation();
  };
  ctx.actions.host.addEventListener('pointerdown', keep, true);
  ctx.actions.host.addEventListener('dblclick', keep, true);
  take();

  return () => {
    disposed = true;
    window.cancelAnimationFrame(frame);
    offFeed();
    offReady();
    offMoved();
    offArrange?.();
    offViewing();
    offDetail();
    watch.disconnect();
    resize.disconnect();
    document.removeEventListener('pointerdown', onOutside, true);
    ctx.actions.host.removeEventListener('pointerdown', keep, true);
    ctx.actions.host.removeEventListener('dblclick', keep, true);
    closeCard(false);
    layer.remove();
    notice.dispose();
  };
};
