// Phase 4 feature mount: sizes (WP-C4, documentation/features/free-canvas.md Sizes, technical AD-C7). A board's ⋯ menu has one
// "Sizes…" entry that opens the sizes menu (Add size, Change size, Save as a size, Rename size, Remove size, Set as thumbnail),
// the selection toolbar has the same menu for one selected board, a responsive board has a width handle (drag, or the arrow
// keys) on the full-screen page, and a print board has a strip of its pages. Every change is one `size` or `layout` edit through
// `store.applyEdit`, shares the one undo slot (Ctrl or ⌘+Z) and is said in the notices region with Undo. The rules and sentences
// are `model/size-presets.ts` and `shared/sizes.ts`; the service checks every request again.
//
// Every write starts from the user's own click or key. A refusal changes nothing and is said where the user is looking (under
// the field of the dialog, which keeps what was typed, or in a notice); the service's own sentences are shown as they are.
// The width of a responsive board is saved through the free canvas's own request pipeline (`arrange.submit`), so it is announced,
// undone and put back on a failed save like a move.

import type { EditRequest, LayoutPatchOp, SizeAction } from '../../shared/api.ts';
import { ARTBOARD_LABEL_HEIGHT } from '../../shared/limits.ts';
import { arrangedWidthOf } from '../../shared/sizes.ts';
import type { Viewport } from '../../shared/types.ts';
import { artboardIdOf } from '../../shared/bridge-protocol.ts';
import { boardKeyOf } from '../../shared/wall-place.ts';
import { currentDevice } from '../components/device.ts';
import { createScope, errorText, h } from '../components/dom.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { btn, openMenu, type BtnHandle, type MenuEntry, type SheetHandle, type SheetVariant } from '../components/kit.ts';
import { store } from '../guest.ts';
import {
  cleanSizeName,
  heightPatch,
  pageStrip,
  printBoxHeight,
  removeNoticeText,
  resizePatch,
  responsiveKey,
  sizeMenuEntries,
  sizeNameProblem,
  sizeNamed,
  sizeRequest,
  sizesFull,
  sizesOffReason,
  saveWidthProblem,
  thumbnailOffReason,
  thumbnailPatch,
  widthFromDrag,
  widthReadout,
  widthValueText,
} from '../model/size-presets.ts';
import { boardTakesHandles } from '../model/surface-model.ts';
import { TRASH_UNDO_MS } from '../model/walls-model.ts';
import { addToolbarExtra } from './arrange-toolbar.ts';
import { undoSlotFor } from './feature-undo.ts';
import { openNameDialog, openSizePicker } from './size-dialogs.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallHandle } from './wall.ts';

/** What the screen ⋯ menu needs of this feature: one entry, and what it does. */
export type BoardSizes = {
  /** The "Sizes…" entry for the board at this size, with the size as its hint. */
  menuEntry: (viewport: string) => MenuEntry;
  /** Open the sizes menu of this board under `anchor`. */
  open: (screen: string, viewport: string, anchor: HTMLElement) => void;
};

const registry = new WeakMap<WallHandle, BoardSizes>();
export const sizesFor = (wall: WallHandle): BoardSizes | undefined => registry.get(wall);

/** The id of the entry in the screen ⋯ menu that opens the sizes menu. */
export const SIZES_ENTRY = 'sizes';

/** What a refused change is called in the notice. */
const FAIL = {
  add: 'Couldn’t add the size',
  change: 'Couldn’t change the size',
  'save-width': 'Couldn’t save the size',
  rename: 'Couldn’t rename the size',
  remove: 'Couldn’t remove the size',
  thumbnail: 'Couldn’t set the thumbnail',
  resize: 'Couldn’t change the width',
} as const;

/** How long a pause after the last arrow key sends the width. */
const KEY_SEND_MS = 600;
/** A width that was sent waits this long for the saved layout before the handle lets go of it. */
const PENDING_MS = 4000;

type Outcome = { ok: true } | { ok: false; sentence: string };

export const mount: FeatureMount = (ctx) => {
  // A page has no sizes to change.
  if (ctx.isPage) return () => undefined;
  const { wall, slug } = ctx;
  const arrange = wall.arrange;
  const phone = currentDevice().form === 'phone';
  const rail = ctx.surface === 'panel';
  // The kit makes a dialog a full sheet on a phone; the 'bottom' variant is the rail's non-modal Tweaks dock, not a general sheet.
  const variant: SheetVariant = rail ? 'full' : 'dialog';
  let disposed = false;
  let busy = false;
  const scope = createScope();
  const undoSlot = undoSlotFor(wall);
  const sheets = new Set<SheetHandle>();

  const refresh = async (): Promise<void> => {
    try {
      await store.refreshOpenDesign();
    } catch {
      // The service's change event refreshes it a moment later.
    }
  };

  const notice = createEditNotice({
    notices: ctx.notices,
    undo: async (editId) => {
      await store.undoEdit(slug, editId);
      await refresh();
    },
    onNoticeUndo: undoSlot.noticeUndo,
    focusWall: () => wall.focus(),
    viewing: () => ctx.viewing() !== null,
    onViewing: ctx.onViewing,
  });
  scope.add(notice.dispose);

  // ---------------------------------------------------------------- what the design says

  const designOf = () => ctx.detail().design;
  const sizesOf = (): readonly Viewport[] => designOf().viewports;
  const sizeById = (id: string): Viewport | undefined => sizesOf().find((one) => one.id === id);
  const titleOf = (id: string): string => designOf().screens.find((one) => one.id === id)?.title ?? id;
  const shownBy = (id: string): Viewport[] => {
    const screen = designOf().screens.find((one) => one.id === id);
    return sizesOf().filter((one) => screen?.viewports === undefined || screen.viewports.includes(one.id));
  };
  const off = (): string | null => sizesOffReason({ viewing: ctx.viewing() !== null, detail: ctx.detail() });
  const layoutOf = () => ctx.detail().layout ?? null;

  // ---------------------------------------------------------------- the one request

  /**
   * One size or layout edit, one at a time. A refusal comes back as its sentence and nothing is announced: the caller says it where
   * the user is looking. A success is announced with Undo and the wall is read again.
   */
  const send = async (request: EditRequest | null, screen: string, options: { ttlMs?: number } = {}): Promise<Outcome> => {
    const blocked = off();
    if (blocked !== null) return { ok: false, sentence: blocked };
    if (busy) return { ok: false, sentence: 'Wait for the last change to finish.' };
    if (request === null) return { ok: false, sentence: sizesOffReason({ viewing: false, detail: { designJson: 'missing', screensStamp: null } }) ?? 'The sizes can’t be changed right now.' };
    busy = true;
    wall.setScreensBusy({ id: screen });
    try {
      const response = await store.applyEdit(slug, request);
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      if (!disposed) notice.saved({ ...response.edit, label: removeNoticeText(response.edit) }, options.ttlMs);
      await refresh();
      if (!disposed) wall.revealScreen(screen);
      return { ok: true };
    } catch (error) {
      // A refusal because the sizes changed means the view is behind: show what is true now.
      void refresh();
      return { ok: false, sentence: errorText(error) };
    } finally {
      busy = false;
      if (!disposed) wall.setScreensBusy(null);
    }
  };

  const sizeEdit = (screen: string, action: SizeAction, options: { ttlMs?: number } = {}): Promise<Outcome> => send(sizeRequest(ctx.detail(), screen, action), screen, options);

  const failNotice = (title: string, sentence: string): void => {
    if (!disposed) notice.failed(title, sentence);
  };

  // ---------------------------------------------------------------- the dialogs

  const track = (sheet: SheetHandle): SheetHandle => {
    sheets.add(sheet);
    return sheet;
  };

  const openPicker = (mode: 'add' | 'change', screen: string, viewport: Viewport): void => {
    const sheet = openSizePicker({
      host: ctx.actions.host,
      variant,
      mode,
      screenTitle: titleOf(screen),
      current: mode === 'change' ? viewport : null,
      shown: shownBy(screen),
      designSizes: sizesOf(),
      capped: sizesFull(sizesOf().length),
      submit: async (action) => {
        const outcome = await sizeEdit(screen, action);
        return outcome.ok ? null : outcome.sentence;
      },
      onClose: () => void sheets.delete(sheet),
    });
    track(sheet);
  };

  const openSaveWidth = (screen: string, viewport: Viewport, width: number): void => {
    const sheet = openNameDialog({
      host: ctx.actions.host,
      variant,
      title: `Save ${titleOf(screen)} at ${width.toLocaleString('en-US')} wide as a size`,
      label: 'Name of the size',
      initial: `${width} wide`,
      note: `The size is ${width} wide and ${viewport.height} tall, and only this screen shows it.`,
      confirm: 'Save size',
      validate: (typed) => saveWidthProblem(typed, sizesOf()),
      submit: async (typed) => {
        const label = cleanSizeName(typed);
        if (label === null) return saveWidthProblem(typed, sizesOf());
        const outcome = await sizeEdit(screen, { kind: 'save-width', width, label });
        return outcome.ok ? null : outcome.sentence;
      },
      onClose: () => void sheets.delete(sheet),
    });
    track(sheet);
  };

  const openRename = (screen: string, viewport: Viewport): void => {
    const sheet = openNameDialog({
      host: ctx.actions.host,
      variant,
      title: `Rename ${viewport.label}`,
      label: 'Name of the size',
      initial: viewport.label,
      note: 'Every screen that shows this size uses the new name.',
      confirm: 'Rename',
      validate: (typed) => sizeNameProblem(typed, sizesOf(), viewport.id),
      submit: async (typed) => {
        const label = cleanSizeName(typed);
        if (label === null) return sizeNameProblem(typed, sizesOf(), viewport.id);
        const outcome = await sizeEdit(screen, { kind: 'rename', viewport: viewport.id, label });
        return outcome.ok ? null : outcome.sentence;
      },
      onClose: () => void sheets.delete(sheet),
    });
    track(sheet);
  };

  // ---------------------------------------------------------------- the sizes menu

  const arrangedOf = (screen: string, viewport: Viewport): number | null => arrangedWidthOf(layoutOf()?.layout ?? null, screen, viewport);

  const setThumbnail = async (screen: string, viewport: Viewport, clear: boolean): Promise<void> => {
    const patch: LayoutPatchOp[] = thumbnailPatch(clear ? null : artboardIdOf(screen, viewport.id));
    const request: EditRequest = { op: 'layout', base: layoutOf()?.sha ?? null, patch, reason: 'thumbnail' };
    const outcome = await send(request, screen);
    if (!outcome.ok) failNotice(FAIL.thumbnail, outcome.sentence);
  };

  const run = async (entry: string, screen: string, viewport: Viewport): Promise<void> => {
    switch (entry) {
      case 'size-add':
        return openPicker('add', screen, viewport);
      case 'size-change':
        return openPicker('change', screen, viewport);
      case 'size-save': {
        const width = arrangedOf(screen, viewport);
        if (width !== null) openSaveWidth(screen, viewport, width);
        return;
      }
      case 'size-rename':
        return openRename(screen, viewport);
      case 'size-remove': {
        // Reversible, so no question first: Undo stays for 30 seconds and the notice says which screens fell back.
        const outcome = await sizeEdit(screen, { kind: 'remove', viewport: viewport.id }, { ttlMs: TRASH_UNDO_MS });
        if (!outcome.ok) failNotice(FAIL.remove, outcome.sentence);
        return;
      }
      case 'size-thumbnail':
        return setThumbnail(screen, viewport, layoutOf()?.layout?.thumbnail === artboardIdOf(screen, viewport.id));
    }
  };

  const openSizes = (screen: string, viewportId: string, anchor: HTMLElement): void => {
    const viewport = sizeById(viewportId);
    if (viewport === undefined) return;
    const entries = sizeMenuEntries({
      off: off(),
      viewport,
      sizes: sizesOf().length,
      arranged: arrangedOf(screen, viewport),
      thumbnail: layoutOf()?.layout?.thumbnail === artboardIdOf(screen, viewportId),
      layoutOff: thumbnailOffReason(layoutOf()?.state ?? null),
    });
    openMenu(anchor, entries, (entry) => void run(entry, screen, viewport));
  };

  registry.set(wall, {
    menuEntry: (viewportId) => {
      const reason = off();
      return { id: SIZES_ENTRY, label: 'Sizes…', ...(sizeById(viewportId) ? { hint: sizeById(viewportId)?.label } : {}), ...(reason !== null ? { disabled: true, reason } : {}) };
    },
    open: openSizes,
  });
  scope.add(() => registry.delete(wall));

  // ---------------------------------------------------------------- the selection toolbar

  /** The one artboard the selection is, as its screen and size; null with nothing selected or more than one board. */
  const soleBoard = (): { screen: string; viewport: string } | null => {
    const keys = arrange?.selection() ?? [];
    const [only] = keys;
    if (keys.length !== 1 || only === undefined || !only.startsWith('a:')) return null;
    const body = only.slice(2);
    const at = body.lastIndexOf('@');
    return at <= 0 ? null : { screen: body.slice(0, at), viewport: body.slice(at + 1) };
  };

  if (arrange !== null && arrange.editable) {
    scope.add(
      addToolbarExtra(wall.overlay, {
        id: 'sizes',
        label: 'Size',
        title: () => 'Add, change, rename or remove this board’s size, or make it the thumbnail',
        offReason: () => {
          const blocked = off();
          if (blocked !== null) return blocked;
          return soleBoard() === null ? ((arrange.selection().length) === 0 ? 'Select a screen first.' : 'Select one screen’s board to change its size.') : null;
        },
        press: (anchor) => {
          const board = soleBoard();
          if (board !== null) openSizes(board.screen, board.viewport, anchor);
        },
      }),
    );
  }

  // ---------------------------------------------------------------- the layer over the wall: width handles and page strips

  /** The document heights frames reported, by board id (`<screen>@<size>`). */
  const docHeights = new Map<string, number>();
  scope.add(wall.onDocHeight((id, height) => {
    if (docHeights.get(id) === height) return;
    docHeights.set(id, height);
    queuePaint();
  }));

  const layer = h('div', { class: 'dc-sizes-layer' });
  const ghost = h('div', { class: 'dc-width-ghost', hidden: true });
  const readout = h('div', { class: 'dc-width-readout', hidden: true, 'aria-hidden': 'true' });
  layer.append(ghost, readout);
  wall.overlay.append(layer);
  scope.add(() => layer.remove());

  const handles = new Map<string, HTMLElement>();
  const strips = new Map<string, { el: HTMLElement; summary: HTMLElement; chips: HTMLElement; more: HTMLElement; toggle: BtnHandle; lines: HTMLElement }>();
  /** A width that was sent and has not come back in the saved layout yet, by board key. */
  const pending = new Map<string, { width: number; timer: ReturnType<typeof setTimeout> }>();
  /** The drag or the key run in progress. */
  let live: { key: string; width: number; snapped: number | null; start: number; from: 'pointer' | 'key'; originX: number; timer: ReturnType<typeof setTimeout> | null } | null = null;

  const parseKey = (key: string): { screen: string; viewport: string } | null => {
    if (!key.startsWith('a:')) return null;
    const body = key.slice(2);
    const at = body.lastIndexOf('@');
    return at <= 0 ? null : { screen: body.slice(0, at), viewport: body.slice(at + 1) };
  };

  const dropPending = (key: string): void => {
    const held = pending.get(key);
    if (held === undefined) return;
    clearTimeout(held.timer);
    pending.delete(key);
  };

  /** Send a width through the free canvas's own pipeline. */
  const commitWidth = (key: string, width: number): void => {
    if (arrange === null || !arrange.editable) return;
    const box = arrange.boxOf(key);
    if (box === null) return;
    const stored = layoutOf()?.layout?.boards?.[key];
    const patch = resizePatch({ key, wall: stored?.wall ?? ctx.walls.open() ?? 'main', box, stored, width });
    if (patch.length === 0) return;
    dropPending(key);
    pending.set(key, { width, timer: setTimeout(() => { pending.delete(key); queuePaint(); }, PENDING_MS) });
    arrange.submit({ patch: patch as unknown as LayoutPatchOp[], reason: 'resize', count: 1 });
  };

  /** The height of a print board: all its pages, or back to one page. */
  const commitHeight = (key: string, height: number | null): void => {
    if (arrange === null || !arrange.editable) return;
    const box = arrange.boxOf(key);
    if (box === null) return;
    const stored = layoutOf()?.layout?.boards?.[key];
    const patch = heightPatch({ key, wall: stored?.wall ?? ctx.walls.open() ?? 'main', box, stored, height });
    if (patch.length === 0) return;
    arrange.submit({ patch: patch as unknown as LayoutPatchOp[], reason: 'resize', count: 1 });
  };

  const designWidths = (): number[] => sizesOf().map((one) => one.width);

  const endLive = (): void => {
    if (live?.timer) clearTimeout(live.timer);
    live = null;
    ghost.hidden = true;
    readout.hidden = true;
  };

  /** The ghost outline and the readout for the width being set, at the board's place on screen. */
  const showLive = (rect: { x: number; y: number; w: number; h: number }, scale: number, width: number, snapped: number | null, withReadout: boolean): void => {
    ghost.hidden = false;
    ghost.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    ghost.style.width = `${Math.max(2, width * scale)}px`;
    ghost.style.height = `${rect.h}px`;
    ghost.dataset.snapped = snapped === null ? 'false' : 'true';
    readout.hidden = !withReadout;
    if (withReadout) {
      readout.textContent = widthReadout(width, sizeNamed(sizesOf(), snapped));
      readout.style.transform = `translate(${rect.x + width * scale}px, ${rect.y}px)`;
    }
  };

  const surfaceRect = (key: string): { x: number; y: number; w: number; h: number; scale: number } | null => {
    const box = arrange?.boxOf(key) ?? null;
    if (box === null) return null;
    const camera = wall.getCamera();
    return { x: camera.x + box.x * camera.scale, y: camera.y + box.y * camera.scale, w: box.w * camera.scale, h: box.h * camera.scale, scale: camera.scale };
  };

  const makeHandle = (key: string): HTMLElement => {
    const el = h('div', { class: 'dc-width-handle', role: 'slider', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-valuemin': '320', 'aria-valuemax': '1920', 'data-key': key }, h('span', { class: 'dc-width-grip', 'aria-hidden': 'true' }));
    // The handle is the board's, never a pan, a comment or a double-click of the wall's.
    for (const type of ['dblclick', 'wheel', 'contextmenu'] as const) el.addEventListener(type, (event) => event.stopPropagation());
    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || arrange === null || busy) return;
      const box = arrange.boxOf(key);
      if (box === null) return;
      event.preventDefault();
      event.stopPropagation();
      dropPending(key);
      endLive();
      el.setPointerCapture(event.pointerId);
      live = { key, width: Math.round(box.w), snapped: null, start: Math.round(box.w), from: 'pointer', originX: event.clientX, timer: null };
      el.dataset.live = 'true';
    });
    el.addEventListener('pointermove', (event) => {
      if (live === null || live.key !== key || live.from !== 'pointer') return;
      const rect = surfaceRect(key);
      if (rect === null) return;
      const next = widthFromDrag(live.start, event.clientX - live.originX, rect.scale, designWidths());
      live.width = next.width;
      live.snapped = next.snapped;
      showLive(rect, rect.scale, next.width, next.snapped, true);
      el.setAttribute('aria-valuenow', String(next.width));
      el.setAttribute('aria-valuetext', widthValueText(next.width));
    });
    const finish = (commit: boolean): void => {
      if (live === null || live.key !== key || live.from !== 'pointer') return;
      const width = live.width;
      const rect = surfaceRect(key);
      endLive();
      delete el.dataset.live;
      if (commit && rect !== null) {
        commitWidth(key, width);
        // The outline stays until the saved width is drawn.
        queuePaint();
      }
    };
    el.addEventListener('pointerup', () => finish(true));
    el.addEventListener('pointercancel', () => finish(false));
    el.addEventListener('lostpointercapture', () => finish(false));
    el.addEventListener('keydown', (event) => {
      if (arrange === null) return;
      if (event.key === 'Escape' && live?.key === key) {
        event.preventDefault();
        event.stopPropagation();
        endLive();
        queuePaint();
        return;
      }
      if (event.key === 'Enter' && live?.key === key && live.from === 'key') {
        event.preventDefault();
        event.stopPropagation();
        const width = live.width;
        endLive();
        commitWidth(key, width);
        return;
      }
      const box = arrange.boxOf(key);
      if (box === null || busy) return;
      const base = live !== null && live.key === key ? live.width : (pending.get(key)?.width ?? Math.round(box.w));
      const next = responsiveKey(base, event.key, event.shiftKey);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      dropPending(key);
      if (live !== null && live.timer !== null) clearTimeout(live.timer);
      const rect = surfaceRect(key);
      if (rect === null) return;
      live = { key, width: next, snapped: null, start: Math.round(box.w), from: 'key', originX: 0, timer: setTimeout(() => {
        const sending = live;
        if (sending === null || sending.key !== key) return;
        endLive();
        commitWidth(key, sending.width);
      }, KEY_SEND_MS) };
      showLive(rect, rect.scale, next, null, true);
      el.setAttribute('aria-valuenow', String(next));
      el.setAttribute('aria-valuetext', widthValueText(next));
    });
    layer.append(el);
    return el;
  };

  const makeStrip = (key: string) => {
    const summary = h('span', { class: 'dc-page-strip-summary' });
    const chips = h('ol', { class: 'dc-page-strip-chips' });
    const more = h('span', { class: 'dc-page-strip-more' });
    const toggle = btn({ label: 'Show all pages', variant: 'ghost', size: 'xs', onClick: () => undefined });
    toggle.el.classList.add('dc-page-strip-toggle');
    const el = h('div', { class: 'dc-page-strip', role: 'group', 'data-key': key }, summary, chips, more, toggle.el);
    const lines = h('div', { class: 'dc-page-lines', 'aria-hidden': 'true' });
    for (const type of ['pointerdown', 'dblclick', 'wheel'] as const) el.addEventListener(type, (event) => event.stopPropagation());
    layer.append(lines, el);
    return { el, summary, chips, more, toggle, lines };
  };

  let frame = 0;
  function queuePaint(): void {
    if (frame === 0 && !disposed) frame = requestAnimationFrame(paintLayer);
  }

  const paintLayer = (): void => {
    frame = 0;
    if (disposed || arrange === null) return;
    const viewing = ctx.viewing() !== null || off() !== null;
    const tops = arrange.tops();
    const camera = wall.getCamera();
    const seenHandles = new Set<string>();
    const seenStrips = new Set<string>();
    for (const top of tops) {
      const parsed = parseKey(top.key);
      if (parsed === null) continue;
      const viewport = sizeById(parsed.viewport);
      if (viewport === undefined) continue;
      const rect = { x: camera.x + top.box.x * camera.scale, y: camera.y + top.box.y * camera.scale, w: top.box.w * camera.scale, h: top.box.h * camera.scale };
      const onScreen = rect.x + rect.w > 0 && rect.y + rect.h > 0 && rect.x < wall.size().width && rect.y < wall.size().height;
      if (!onScreen) continue;

      // ---- a responsive board's width handle (not on a phone, a locked board, an old version or a board too small to hold it)
      if (viewport.kind === 'responsive' && arrange.editable && !viewing && !top.locked && boardTakesHandles(rect.w)) {
        seenHandles.add(top.key);
        let el = handles.get(top.key);
        if (el === undefined) {
          el = makeHandle(top.key);
          handles.set(top.key, el);
        }
        const width = live?.key === top.key ? live.width : (pending.get(top.key)?.width ?? Math.round(top.box.w));
        el.setAttribute('aria-label', `Width of ${titleOf(parsed.screen)}, ${viewport.label}`);
        el.setAttribute('aria-valuenow', String(width));
        el.setAttribute('aria-valuetext', widthValueText(width));
        el.title = 'Drag to change the width. Arrow keys move it 12 px, Shift and arrows 120 px.';
        el.style.transform = `translate(${rect.x + rect.w}px, ${rect.y + rect.h / 2}px)`;
        // Saved: the board is drawn at the width that was sent.
        const held = pending.get(top.key);
        if (held !== undefined && Math.round(top.box.w) === held.width) dropPending(top.key);
      }

      // ---- a print board's page strip
      if (viewport.kind === 'print' && rect.w >= 72) {
        const height = docHeights.get(artboardIdOf(parsed.screen, viewport.id));
        if (height === undefined) continue;
        seenStrips.add(top.key);
        let parts = strips.get(top.key);
        if (parts === undefined) {
          parts = makeStrip(top.key);
          strips.set(top.key, parts);
          parts.toggle.el.addEventListener('click', () => {
            const current = arrange.boxOf(top.key);
            const stripNow = pageStrip(docHeights.get(artboardIdOf(parsed.screen, viewport.id)) ?? 0, viewport.height);
            if (current === null) return;
            const all = printBoxHeight(stripNow.shown, viewport.height);
            commitHeight(top.key, Math.round(current.h) >= all ? null : all);
          });
        }
        const strip = pageStrip(height, viewport.height);
        const all = printBoxHeight(strip.shown, viewport.height);
        const showing = Math.round(top.box.h) >= all - 1;
        parts.el.setAttribute('aria-label', `Pages of ${titleOf(parsed.screen)} at ${viewport.label}: ${strip.summary}${strip.moreLine === '' ? '' : `, ${strip.moreLine}`}`);
        parts.summary.textContent = strip.summary;
        parts.chips.replaceChildren(...Array.from({ length: strip.shown }, (_, index) => h('li', { class: 'dc-page-chip' }, String(index + 1))));
        parts.more.textContent = strip.moreLine;
        parts.more.hidden = strip.moreLine === '';
        const canToggle = strip.total > 1 && arrange.editable && !viewing && !top.locked;
        parts.toggle.el.hidden = !canToggle;
        parts.toggle.set({ label: showing ? 'Show first page' : 'Show all pages', title: showing ? 'Make the board one page tall again' : 'Make the board tall enough to show every page' });
        parts.el.style.transform = `translate(${rect.x}px, ${rect.y + rect.h + 6}px)`;
        parts.el.style.maxWidth = `${Math.max(160, rect.w)}px`;
        // Page-break lines where the board is tall enough to hold more than one page.
        const lines: HTMLElement[] = [];
        const frameTop = rect.y + ARTBOARD_LABEL_HEIGHT * camera.scale;
        for (let page = 1; page < strip.shown; page += 1) {
          const y = frameTop + page * viewport.height * camera.scale;
          if (y >= rect.y + rect.h - 1) break;
          lines.push(h('div', { class: 'dc-page-line', style: `transform: translate(${rect.x}px, ${y}px); width: ${rect.w}px` }, h('span', { class: 'dc-page-line-label' }, `Page ${page + 1}`)));
        }
        parts.lines.replaceChildren(...lines);
      }
    }
    for (const [key, el] of handles) {
      if (seenHandles.has(key)) continue;
      el.remove();
      handles.delete(key);
    }
    for (const [key, parts] of strips) {
      if (seenStrips.has(key)) continue;
      parts.el.remove();
      parts.lines.remove();
      strips.delete(key);
    }
    // The outline of a width that was sent stays until the board is drawn at it.
    if (live === null) {
      const waiting = [...pending.entries()][0];
      const rect = waiting === undefined ? null : surfaceRect(waiting[0]);
      if (waiting !== undefined && rect !== null) showLive(rect, rect.scale, waiting[1].width, null, false);
      else {
        ghost.hidden = true;
        readout.hidden = true;
      }
    }
  };

  if (arrange !== null) {
    scope.add(arrange.onChange(queuePaint));
    scope.add(arrange.onRevert(() => {
      for (const key of [...pending.keys()]) dropPending(key);
      queuePaint();
    }));
    scope.add(wall.onMoved(queuePaint));
    scope.add(ctx.onDetail(queuePaint));
    scope.add(ctx.onViewing(queuePaint));
    queuePaint();
  }

  return () => {
    disposed = true;
    if (frame !== 0) cancelAnimationFrame(frame);
    for (const key of [...pending.keys()]) dropPending(key);
    endLive();
    for (const sheet of [...sheets]) sheet.close();
    scope.dispose();
  };
};

/** Used by `feature-screens.ts`: the board key the sizes menu is about. */
export const sizesBoardKey = boardKeyOf;
