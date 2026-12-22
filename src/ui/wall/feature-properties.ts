// Phase 4 feature mount (seam S9): the Properties panel, hand styling on the design canvas and a page design
// (WP-C5a-UI; documentation/specs/phase-4-library-and-canvas-technical.md AD-H1 to AD-H5, §J).
//
// Opened from the selection toolbar's Properties (or Ctrl/⌘+\ on the last picked part), it fills the view's drawer
// (a dock on the page, a sheet on the rail; not on a phone, D-C5). It asks the pick's frame what the part is (`inspect`),
// reads the file to find the same part there (the source decides, AD-H1), and shows the values. Typing previews live
// through `preview-style` only, and only values the service's own checks pass. Nothing is written until Enter, Apply,
// or focus leaving the panel: then ONE `style` op on the part's own style, one version, one Undo. Esc (or Put back)
// puts every value back. Arrange sends one `element` op. Like Edit text, this is the only place these writes start,
// and only from the user's own key or click: no frame message reaches a write (E1).

import { phaseOf } from '../../guest/build-activity.ts';
import { cleanInspectReport } from '../../shared/style-edit.ts';
import type { InspectReport } from '../../shared/bridge-protocol.ts';
import { targetSelector } from '../../shared/element-target.ts';
import type { ElementTarget, Rect } from '../../shared/types.ts';
import { panBy } from '../../guest/camera.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { currentDevice } from '../components/device.ts';
import { client, store } from '../guest.ts';
import { agentIsWorking } from '../model/edit-text-model.ts';
import { LOCK_COPY, lockOf } from '../model/element-locks-model.ts';
import { curlyApostrophes } from '../model/format.ts';
import {
  applyView,
  askPromptOf,
  changeOf,
  checkSource,
  computedOf,
  elementActionsOf,
  rgbaOf,
  elementRequestOf,
  FIELDS,
  fieldViews,
  flipScale,
  HAND_STYLE_NOTICE_MS,
  initialValues,
  previewOf,
  PROPERTIES_COPY,
  rulesOf,
  setPending,
  stepValue,
  styleRefusalOf,
  styleRequestOf,
  titleOf,
  type ElementActionId,
  type Pending,
  type SourceCheck,
  type StyleRefusal,
} from '../model/properties-model.ts';
import {
  boxFromRect,
  clearOfSheet,
  contrastLineOf,
  copyLook,
  LOOK_COPIED_TEXT,
  moveModeOf,
  NOT_PX_MOVE_TEXT,
  NOT_PX_RESIZE_TEXT,
  pasteLook,
  partKeyAction,
  pxOf,
  readableColour,
  RESIZE_INLINE_TEXT,
  RESIZE_MAX,
  RESIZE_MIN,
  resizeBy,
  sameTokenOf,
  STATIC_MOVE_TEXT,
  swappedTarget,
  tokenRef,
  tokensFor,
  tokensFromDesign,
  tokensFromSystem,
  turnedOrScaled,
  typedEffects,
  withoutErrors,
  type BoxPx,
  type Look,
  type PanelToken,
  type PartKeyAction,
} from '../model/properties-look-model.ts';
import { createResizeHandles, type ResizeHandles } from './resize-handles.ts';
import { askBarFor } from './feature-ask-bar.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { undoSlotFor } from './feature-undo.ts';
import { mountPropertiesPanel, normalisedColour, type PanelField, type PanelView, type PropertiesPanelHandle } from './properties-panel.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallHandle, WallPick } from './wall.ts';
import type { Board } from './wall-types.ts';

/** What the selection toolbar calls (the edit-text feature owns the toolbar). */
export type PropertiesSeam = { open: (pick: WallPick) => void };
const seams = new WeakMap<WallHandle, PropertiesSeam>();
/** The wall's Properties panel, or undefined where there is none (a phone). */
export const propertiesFor = (wall: WallHandle): PropertiesSeam | undefined => seams.get(wall);

type Phase = 'loading' | 'ready' | 'no-answer' | 'nothing' | 'read-failed' | 'changed';

type Note = { text: string; tone: 'muted' | 'warning' | 'error' };

/** The part's box as the frame computed it when it was read (px, null when not px): moves and resizes count from it. */
type Box0 = { left: number | null; top: number | null; width: number | null; height: number | null };

/** The look the user copied, kept while this page is open (session memory, never the system clipboard). */
let copiedLook: Look | null = null;

const TURNED_TEXT = 'The resize handles are off while this part, or one around it, is turned, flipped or scaled. Alt+Shift+arrows still resize it.';

/** Keyboard moves and resizes are written once the keys rest this long (or Alt is let go). */
const MOVE_PAUSE_MS = 400;

type Session = {
  pick: WallPick;
  phase: Phase;
  report: InspectReport | null;
  target: ElementTarget | null;
  check: SourceCheck | null;
  initial: Record<string, string>;
  pending: Pending;
  busy: 'style' | ElementActionId | null;
  reloading: boolean;
  refusal: StyleRefusal | null;
  actionError: string | null;
  readFailed: string | null;
  /** The frame loaded again while a write was on its way: read it again once the write settles. */
  reloadAfter: boolean;
  /** A sentence from a key or a look button (copied, nothing to paste, can't move this part). */
  note: Note | null;
  box0: Box0;
  /**
   * The pick's box still says where the part is. A write of anything but its place and size (a font, a paste, a flip, a
   * swap) may have changed it: the handles wait until the frame's next report (after it loads the written file) gives the box.
   */
  boxKnown: boolean;
  /** A re-read found another part at the point once and asked the frame where this one went: the next miss is "changed". */
  relocated: boolean;
};

/** How long the frame gets to say where a part is before the panel gives up on finding it. */
const LOCATE_MS = 1500;
let locateSeq = 0;

/**
 * Where `target` is in the board's document now (document px), asked with the frame's own anchor lookup (the pins' read):
 * only an exact match of its path and tag counts. Null when it isn't there or the frame does not answer.
 */
const locate = (board: Board, target: ElementTarget): Promise<Rect | null> =>
  new Promise((resolve) => {
    const selector = targetSelector(target);
    const tag = target.steps.at(-1)?.tag;
    if (selector === null || tag === undefined) {
      resolve(null);
      return;
    }
    locateSeq += 1;
    const id = `dc-props-${locateSeq}`;
    let done = false;
    const finish = (rect: Rect | null): void => {
      if (done) return;
      done = true;
      off();
      window.clearTimeout(timer);
      resolve(rect);
    };
    const off = board.main.channel.subscribe((message) => {
      if (message.type !== 'anchors' || message.results.length !== 1) return;
      const result = message.results[0];
      if (result?.id !== id) return;
      finish(result.found && result.exact ? boxFromRect(result.rect) : null);
    });
    const timer = window.setTimeout(() => finish(null), LOCATE_MS);
    board.main.post({ type: 'resolve-anchors', anchors: [{ id, selector, text: '', html: `<${tag}>` }] });
  });

/** The browser's own word on a declaration: a value it would drop is refused by its field (a value the service allows can still mean nothing). */
const supports = (prop: string, value: string): boolean => typeof CSS === 'undefined' || CSS.supports(prop, value);

const sameTarget = (a: ElementTarget | null, b: ElementTarget | null): boolean => a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b);

export const mount: FeatureMount = (ctx) => {
  const { wall, slug } = ctx;
  // D-C5: a phone views, comments and presents; no hand styling there.
  if (currentDevice().form === 'phone') return () => undefined;
  const canvas = !ctx.isPage;
  const baseDir = canvas ? 'screens' : '';
  const undoSlot = undoSlotFor(wall);
  let disposed = false;
  let session: Session | null = null;
  let panel: PropertiesPanelHandle | null = null;
  /** A pick that arrived while a write was on its way: the panel moves to it once the write settles. */
  let queued: WallPick | null = null;
  let lastPick: WallPick | null = null;
  /** The part selected on the wall (the toolbar's part) until the selection is cleared: the keys act on it. */
  let selected: WallPick | null = null;
  /** A key that waits for the panel to read its part, then runs once. */
  let afterReady: { key: string; run: (current: Session) => void } | null = null;
  let tokens: PanelToken[] = [];
  /** The token list's heading: the linked system's name, or this design's own tokens.css. */
  let tokensFrom = '';
  let tokensAsked = false;
  /** The drawer's sheet: on the rail the part is kept clear of it. */
  let sheetEl: HTMLElement | null = null;
  /** What was not saved when the panel moved on (a refused value), said once on the next part. */
  let carryNote: Note | null = null;
  let flushTimer = 0;
  let handles: ResizeHandles | null = null;
  /** The values before a handle drag, put back when it is cancelled. */
  let dragStart: { pending: Pending; box: BoxPx; placed: boolean } | null = null;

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

  const viewing = (): boolean => ctx.viewing() !== null;
  const isOpen = (): boolean => ctx.drawers.active() === 'properties';
  const agentWorking = (): boolean => {
    const watcher = buildActivityFor(wall);
    return watcher !== undefined && agentIsWorking(phaseOf(watcher.get(), Date.now()));
  };

  // ---------------------------------------------------------------- derived state

  const ownKeys = (current: Session): ReadonlySet<string> => new Set(current.check?.ok ? current.check.own.map((decl) => decl.key) : []);
  const ownDecls = (current: Session) => (current.check?.ok ? current.check.own : []);
  const views = (current: Session) => (current.report === null ? [] : fieldViews(current.report, current.initial, current.pending, ownKeys(current), baseDir, supports));
  /** Why nothing can be styled: the file, the part, or a refusal that will not change on a retry. */
  const styleBlock = (current: Session): { text: string; ask: boolean } | null => {
    if (current.check === null) return null;
    // A part locked on the canvas is the user's own guard against a slip: nothing is changed until it is unlocked.
    if (current.target !== null && lockOf(ctx.detail().layout?.layout?.locks?.elements, current.pick.screen, targetSelector(current.target))) return { text: LOCK_COPY.sentence, ask: false };
    if (!current.check.ok) return { text: current.check.sentence, ask: current.check.ask };
    if (current.refusal?.blocked) return { text: current.refusal.text, ask: current.refusal.ask };
    if (current.check.styleBlocked !== null) return { text: current.check.styleBlocked, ask: true };
    return null;
  };
  const whereOf = (current: Session): string => {
    if (!canvas) return 'On this page';
    const screen = ctx.detail().design.screens.find((one) => one.id === current.pick.screen);
    return screen ? `On ${screen.title}` : '';
  };

  const viewOf = (current: Session | null): PanelView => {
    if (current === null) return { kind: 'empty' };
    if (current.phase === 'loading') return { kind: 'loading', title: current.target ? titleOf(current.target) : null };
    if (current.phase === 'no-answer' || current.phase === 'nothing') return { kind: 'failed', text: PROPERTIES_COPY.noAnswer, retry: current.phase === 'no-answer' };
    if (current.phase === 'changed') return { kind: 'failed', text: PROPERTIES_COPY.changed, retry: false };
    if (current.phase === 'read-failed') return { kind: 'failed', text: curlyApostrophes(`${PROPERTIES_COPY.readFailed} ${current.readFailed ?? ''}`.trim()), retry: true };
    const fields = panelFields(current);
    const changed = fields.filter((field) => field.changed).length;
    const errors = fields.filter((field) => field.error !== null).length;
    const block = styleBlock(current);
    const look = viewing();
    const apply = applyView({ changed, errors, busy: current.busy !== null, viewing: look, blocked: block?.text ?? null });
    const refusalNote = current.refusal !== null && !current.refusal.blocked ? { text: current.refusal.text, tone: 'error' as const } : null;
    // The banner above already says why nothing can be changed: the foot adds nothing to it.
    const note = look || block !== null
      ? null
      : (refusalNote ??
        current.note ??
        (agentWorking()
          ? { text: PROPERTIES_COPY.agentWorking, tone: 'warning' as const }
          : changed > 0 && apply.reason !== null
            ? { text: apply.reason, tone: 'muted' as const }
            : current.phase === 'ready' && turnedOf(current)
              ? { text: TURNED_TEXT, tone: 'muted' as const }
              : { text: PROPERTIES_COPY.keyHint, tone: 'muted' as const }));
    const check = current.check;
    return {
      kind: 'ready',
      // Tokens that arrive after the part was read draw their buttons too.
      key: JSON.stringify([current.target, tokens.length, tokensFrom]),
      title: current.target ? titleOf(current.target) : '',
      where: whereOf(current),
      block: block ?? (look ? { text: PROPERTIES_COPY.viewing, ask: false } : null),
      fields,
      fieldsDisabled: block !== null || look || current.busy !== null,
      actions: check?.ok ? elementActionsOf(check, look) : null,
      actionsBusy: current.busy === null || current.busy === 'style' ? null : current.busy,
      actionError: current.actionError,
      rules: current.report ? rulesOf(current.report, canvas) : { rows: [], notes: [] },
      foot: {
        note,
        apply: { disabled: apply.disabled, reason: apply.reason, busy: current.busy === 'style' },
        putBack: changed > 0,
        reload: current.refusal?.stale === true,
        reloading: current.reloading,
        ask: block?.ask === true,
      },
    };
  };

  const paint = (): void => {
    panel?.paint(viewOf(session));
    placeHandles();
  };

  // ---------------------------------------------------------------- tokens, contrast and the part's box

  /** A colour as the browser reads it (named, hsl and the rest), as numbers; null when it isn't one. */
  const colourOf = (text: string) => {
    const normal = normalisedColour(text);
    return normal === null ? null : rgbaOf(normal);
  };

  /**
   * The tokens the pickers list, read once when the panel first opens: the linked system's (its copy's overrides win), else
   * (or when the system can't be read) the design's own tokens.css. None: every field still takes a typed value.
   */
  const loadTokens = async (): Promise<void> => {
    if (tokensAsked) return;
    tokensAsked = true;
    let view: Awaited<ReturnType<typeof client.call<'GET /designs/:slug/system'>>>;
    try {
      view = await client.call('GET /designs/:slug/system', { params: { slug } });
    } catch {
      return;
    }
    if (disposed) return;
    if (view.status.state === 'linked') {
      try {
        const detail = await client.call('GET /systems/:id', { params: { id: view.status.id } });
        if (disposed) return;
        tokens = tokensFromSystem(detail.tokens, view.overrides);
        tokensFrom = curlyApostrophes(`From ${view.status.name}`);
        paint();
        return;
      } catch {
        // The system can't be read: the design's own tokens below.
      }
    }
    tokens = tokensFromDesign(view.tokens ?? [], colourOf);
    tokensFrom = 'From this design';
    if (tokens.length > 0) paint();
  };

  const nowOf = (current: Session, write: string): string => current.pending[write] ?? current.initial[write] ?? '';

  /** The fields as the panel draws them: tokens of each field's kind, a token a raw value the part sets equals, and the text colour's contrast. */
  const panelFields = (current: Session): PanelField[] => {
    const fields = views(current);
    const computed = current.report === null ? new Map<string, string>() : computedOf(current.report);
    const image = nowOf(current, 'background-image').trim();
    // A token, currentcolor or a value the file already has reads as the colour it is (else "isn't a plain colour").
    const readable = (write: 'color' | 'background-color', current2: string | null): string | null =>
      readableColour(nowOf(current, write), { unchanged: current.pending[write] === undefined, computed: computed.get(write) ?? null, current: current2, tokens }, colourOf);
    const text = readable('color', null);
    const fill = nowOf(current, 'background-color').trim();
    const contrast = contrastLineOf(
      {
        colour: text === null ? null : colourOf(text),
        // A fill set but not readable as a plain colour is said so, never measured as something else.
        ownFill: fill === '' ? '' : readable('background-color', text),
        backdrop: current.report?.backdrop ?? null,
        // What the frame saw (inspect.ts `notPlainOf`), or an effect typed here.
        backdropImage:
          current.report?.backdropImage === true ||
          typedEffects({ opacity: nowOf(current, 'opacity'), filter: nowOf(current, 'filter'), shadow: nowOf(current, 'box-shadow') }),
        fillImage: image !== '' && image !== 'none',
        fontPx: pxOf(nowOf(current, 'font-size')) ?? pxOf(computed.get('font-size') ?? ''),
        weight: Number.parseInt(nowOf(current, 'font-weight'), 10) || null,
      },
      colourOf,
    );
    return fields.map((field) => {
      const raw = field.spec.kind === 'colour' ? (normalisedColour(field.value) ?? field.value) : field.value;
      // Only a value the part sets itself (or the user typed) is offered the token: an inherited one may already be it.
      const same = field.error === null && (field.origin === 'own' || field.changed) ? sameTokenOf(field.spec, raw, tokens) : null;
      return { ...field, tokens: tokensFor(field.spec, tokens), tokensFrom, same, contrast: field.spec.write === 'color' ? contrast : null };
    });
  };

  const box0Of = (report: InspectReport): Box0 => {
    const computed = computedOf(report);
    const px = (prop: string): number | null => pxOf(computed.get(prop) ?? '');
    return { left: px('left'), top: px('top'), width: px('width'), height: px('height') };
  };

  /** A px value now: typed, else written, else what the frame computed (a written `50%` counts from the computed px). */
  const pxNow = (current: Session, write: 'left' | 'top' | 'width' | 'height'): number | null => {
    const typed = current.pending[write];
    if (typed !== undefined) return pxOf(typed);
    return pxOf(current.initial[write] ?? '') ?? current.box0[write];
  };

  /** Where the part's box is now (frame px, document coordinates): the clicked box moved and sized by the typed px. */
  const boxNow = (current: Session): WallPick['element']['rect'] => {
    const { rect } = current.pick.element;
    const delta = (write: 'left' | 'top' | 'width' | 'height'): number => {
      const start = current.box0[write];
      const now = pxNow(current, write);
      return start === null || now === null ? 0 : now - start;
    };
    return { x: rect.x + delta('left'), y: rect.y + delta('top'), w: Math.max(1, rect.w + delta('width')), h: Math.max(1, rect.h + delta('height')) };
  };

  /** The pick moved with its part: the ring is drawn there and the next reading asks inside the new box. */
  const movedPick = (pick: WallPick, rect: WallPick['element']['rect']): WallPick => {
    const old = pick.element.rect;
    if (rect.x === old.x && rect.y === old.y && rect.w === old.w && rect.h === old.h) return pick;
    const { scroll } = pick.board;
    const inside = (offset: number, size: number): number => Math.min(Math.max(offset, 1), Math.max(1, size - 1));
    const framePoint = {
      x: Math.round(rect.x - scroll.x + inside(pick.framePoint.x - (old.x - scroll.x), rect.w)),
      y: Math.round(rect.y - scroll.y + inside(pick.framePoint.y - (old.y - scroll.y), rect.h)),
    };
    return { ...pick, element: { ...pick.element, rect }, framePoint };
  };

  /** The keys and Ctrl/⌘+\\ follow the part to its new box. */
  const followPick = (current: Session): void => {
    if (selected?.selection.key === current.pick.selection.key) selected = current.pick;
    if (lastPick?.selection.key === current.pick.selection.key) lastPick = current.pick;
    // The comment card open on this part keeps its own copy of the box for its ring: it moves with the part too.
    wall.moveCardAnchor(current.pick);
  };

  /**
   * On the rail the comment card and the sheet together would hide the whole wall: while the sheet is open the card
   * closes (any text in it is kept for the next time it opens). True when it closed one.
   */
  const closeCardUnderSheet = (): boolean => {
    if (!ctx.drawers.isBottomSheet() || !isOpen() || wall.cardEl() === null) return false;
    wall.closeCard();
    return true;
  };

  /**
   * On the rail the panel is a sheet over the lower wall: when it opens on a part, an open comment card closes, and a part
   * under the sheet is moved up so it (and its handles) sit above it. Once per part, so the user's own panning is never fought.
   */
  const keepClear = (current: Session): void => {
    if (!ctx.drawers.isBottomSheet() || sheetEl === null || !isOpen()) return;
    // The ring goes back on the part once the card is gone.
    if (closeCardUnderSheet()) syncPreview(current);
    const surface = wall.el.getBoundingClientRect();
    const box = wall.pickBox(current.pick);
    const dy = clearOfSheet({ top: surface.top + box.y, bottom: surface.top + box.y + box.h }, { sheetTop: sheetEl.getBoundingClientRect().top, viewTop: surface.top });
    if (dy <= 0) return;
    // A page scrolls in its frame (its camera does not pan); a canvas pans the wall.
    if (ctx.isPage) current.pick.board.main.post({ type: 'scroll-by', dx: 0, dy: dy / Math.max(0.01, wall.getCamera().scale) });
    else wall.setCamera(panBy(wall.getCamera(), 0, -dy));
  };

  const GEOMETRY = new Set(['left', 'top', 'width', 'height']);

  /** Turned, flipped or scaled (as typed, or as the frame drew it, here or around it): handles on its box would drag the wrong way. */
  const turnedOf = (current: Session): boolean =>
    current.report !== null &&
    turnedOrScaled({
      rotate: nowOf(current, 'rotate'),
      scale: nowOf(current, 'scale'),
      transformed: current.report.transformed,
      rect: current.report.rect ?? null,
      layoutSize: current.report.layoutSize ?? null,
    });
  const placedOf = (current: Session): boolean => current.report !== null && moveModeOf(current.report.layout) === 'nudge' && current.box0.left !== null && current.box0.top !== null;

  /** The handles show on a part the panel can style, sized in px and not inline, while nothing else typed may have changed its box. */
  const placeHandles = (): void => {
    const current = session;
    const show =
      current !== null &&
      isOpen() &&
      current.phase === 'ready' &&
      current.boxKnown &&
      (current.busy === null || handles?.dragging() === true) &&
      !viewing() &&
      styleBlock(current) === null &&
      current.check?.ok === true &&
      nowOf(current, 'display') !== 'inline' &&
      current.box0.width !== null &&
      current.box0.height !== null &&
      !turnedOf(current) &&
      Object.keys(current.pending).every((write) => GEOMETRY.has(write));
    if (!show || current === null) {
      if (handles?.dragging() !== true) handles?.hide();
      return;
    }
    handles ??= createResizeHandles({
      frameScale: () => 1 / Math.max(0.01, wall.getCamera().scale),
      onStart: () => {
        const now = session;
        if (!now || now.phase !== 'ready' || now.busy !== null || styleBlock(now) !== null) return false;
        const width = pxNow(now, 'width');
        const height = pxNow(now, 'height');
        if (width === null || height === null) return false;
        clearFlush();
        dragStart = { pending: { ...now.pending }, box: { width, height, left: pxNow(now, 'left') ?? 0, top: pxNow(now, 'top') ?? 0 }, placed: placedOf(now) };
        return true;
      },
      onDrag: (drag) => {
        const now = session;
        const start = dragStart;
        if (!now || start === null) return;
        const next = resizeBy(drag.handle, start.box, { dx: drag.dx, dy: drag.dy }, drag.keepRatio);
        let pending = start.pending;
        pending = setPending(pending, now.initial, 'width', `${next.width}px`);
        pending = setPending(pending, now.initial, 'height', `${next.height}px`);
        if (start.placed && next.left !== start.box.left) pending = setPending(pending, now.initial, 'left', `${next.left}px`);
        if (start.placed && next.top !== start.box.top) pending = setPending(pending, now.initial, 'top', `${next.top}px`);
        now.pending = pending;
        now.note = null;
        syncPreview(now);
        paint();
      },
      onEnd: () => {
        dragStart = null;
        void commit(false);
      },
      onCancel: () => {
        const now = session;
        const start = dragStart;
        dragStart = null;
        if (!now || start === null) return;
        now.pending = start.pending;
        syncPreview(now);
        paint();
      },
    });
    handles.place(current.pick.board, boxNow(current), placedOf(current) ? 'all' : 'end');
  };

  /**
   * What the frame wears: the valid typed values on the selected part, or nothing. The selection ring is drawn from the
   * box the part had when it was clicked, so it is hidden while a preview may have changed that box, and back after.
   */
  const syncPreview = (current: Session | null): void => {
    if (current === null) return;
    const decls = viewing() || current.check?.ok !== true ? [] : previewOf(changeOf(current.pending, ownKeys(current), ownDecls(current)), baseDir, supports);
    wall.previewStyle(current.pick, decls.length === 0 ? null : decls);
    if (session === current) wall.ringPick(decls.length === 0 ? current.pick : null);
    placeHandles();
  };

  // ---------------------------------------------------------------- reading the part

  /** Ask the frame, then read the file; `keep` holds typed values across a reload of the same part. */
  const read = async (current: Session, keep: boolean): Promise<void> => {
    const answer = await wall.inspectPick(current.pick);
    if (disposed || session !== current) return;
    if (answer.kind !== 'report') {
      current.phase = answer.kind === 'nothing' ? 'nothing' : 'no-answer';
      paint();
      return;
    }
    const report = cleanInspectReport(answer.report);
    if (keep && current.target !== null && !sameTarget(current.target, report.target)) {
      // Another part is under the point now (the part grew, shrank or moved: a font, a swap, the agent). Ask the frame
      // where this part is by its path, once, and read it there.
      if (!current.relocated) {
        current.relocated = true;
        const rect = await locate(current.pick.board, current.target);
        if (disposed || session !== current) return;
        if (rect !== null) {
          current.pick = movedPick(current.pick, rect);
          followPick(current);
          await read(current, true);
          return;
        }
      }
      // It isn't where its path says (the agent changed the page): nothing is guessed.
      current.phase = 'changed';
      current.pending = {};
      wall.previewStyle(current.pick, null);
      paint();
      return;
    }
    current.relocated = false;
    current.report = report;
    current.target = report.target;
    current.box0 = box0Of(report);
    // The frame's own box for the part (as it stands in the file, any preview taken off): the ring and the handles follow it.
    const box = boxFromRect(report.rect);
    if (box !== null) {
      current.pick = movedPick(current.pick, box);
      current.boxKnown = true;
      followPick(current);
      // The ring goes to the new box with the handles now, not once the file has been read.
      syncPreview(current);
    }
    paint();
    await readSource(current);
    if (disposed || session !== current) return;
    const own = current.check?.ok ? current.check.own : [];
    current.initial = initialValues(report, own);
    // A typed value the file now has is no longer a change.
    let pending: Pending = {};
    if (keep) for (const [write, value] of Object.entries(current.pending)) pending = setPending(pending, current.initial, write, value);
    current.pending = pending;
    current.phase = 'ready';
    paint();
    syncPreview(current);
    if (!keep) keepClear(current);
    // A key pressed on this part before the panel had read it (a flip, a paste, a move) runs now, once.
    const after = afterReady;
    if (after !== null && after.key === current.pick.selection.key && current.busy === null) {
      afterReady = null;
      after.run(current);
    }
  };

  const readSource = async (current: Session): Promise<void> => {
    if (current.target === null) return;
    try {
      const source = await store.loadSource(slug, current.pick.screen);
      if (disposed || session !== current || current.target === null) return;
      current.check = checkSource(source, current.target);
      current.readFailed = null;
    } catch (error) {
      if (disposed || session !== current) return;
      current.phase = 'read-failed';
      current.readFailed = describe(error).message;
      paint();
      throw error;
    }
  };

  const begin = (pick: WallPick): void => {
    const previous = session;
    if (previous) wall.previewStyle(previous.pick, null);
    const current: Session = {
      pick,
      phase: 'loading',
      report: null,
      target: null,
      check: null,
      initial: {},
      pending: {},
      busy: null,
      reloading: false,
      refusal: null,
      actionError: null,
      readFailed: null,
      reloadAfter: false,
      note: carryNote,
      box0: { left: null, top: null, width: null, height: null },
      boxKnown: true,
      relocated: false,
    };
    if (afterReady !== null && afterReady.key !== pick.selection.key) afterReady = null;
    carryNote = null;
    clearFlush();
    session = current;
    lastPick = pick;
    void loadTokens();
    wall.ringPick(pick);
    paint();
    void read(current, false).catch(() => undefined);
  };

  // ---------------------------------------------------------------- writes

  /** The session holds typed values that one Apply would write now (the same test Apply's own state uses). */
  const canCommit = (current: Session | null): current is Session & { target: ElementTarget; check: Extract<SourceCheck, { ok: true }> } => {
    if (!current || current.phase !== 'ready' || current.busy !== null || viewing() || current.target === null || current.check?.ok !== true) return false;
    const fields = views(current);
    return styleBlock(current) === null && fields.some((field) => field.changed) && !fields.some((field) => field.error !== null);
  };

  /**
   * After a write: read the file again for the next write's base (the frame too when it loaded meanwhile). `busy` holds
   * until then, so a held key or a quick second Apply never sends the old base and gets a stale refusal.
   */
  const settleAfterWrite = async (current: Session): Promise<void> => {
    if (current.reloadAfter && queued === null) {
      current.reloadAfter = false;
      await read(current, true).catch(() => undefined);
    } else await readSource(current).catch(() => undefined);
    current.busy = null;
    if (session !== current) return;
    if (current.reloadAfter && queued === null) {
      // The frame loaded again while the file was being read: read it now that nothing is on its way (a key pressed
      // meanwhile runs once that read is done).
      current.reloadAfter = false;
      void read(current, true).catch(() => undefined);
    } else {
      // A key pressed on this part while the file was read again runs now, once, on the new base.
      const after = afterReady;
      if (after !== null && after.key === current.pick.selection.key && current.phase === 'ready') {
        afterReady = null;
        after.run(current);
      }
    }
    syncPreview(current);
    paint();
  };

  /** One Apply: one `style` op. `focusWall`: Enter or the Apply button hands the keyboard back to the artboard. */
  const commit = async (focusWall: boolean): Promise<void> => {
    const current = session;
    if (!canCommit(current)) {
      takeQueued();
      return;
    }
    clearFlush();
    const change = changeOf(current.pending, ownKeys(current), ownDecls(current));
    // A move or a resize takes the part out from under the point it was clicked at: the pick follows it after the write.
    const moved = boxNow(current);
    current.busy = 'style';
    current.refusal = null;
    current.note = null;
    paint();
    try {
      const response = await store.applyEdit(slug, styleRequestOf({ screen: current.pick.screen, base: current.check.base, target: current.target, change }));
      if (disposed) return;
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      notice.saved(response.edit, HAND_STYLE_NOTICE_MS);
      if (session === current) {
        current.initial = { ...current.initial, ...current.pending };
        current.pending = {};
        current.pick = movedPick(current.pick, moved);
        if (!change.set.every((decl) => GEOMETRY.has(decl.prop)) || change.remove.length > 0) current.boxKnown = false;
        followPick(current);
        lastPick = current.pick;
        current.box0 = { left: pxNow(current, 'left'), top: pxNow(current, 'top'), width: pxNow(current, 'width'), height: pxNow(current, 'height') };
        syncPreview(current);
        paint();
        // The file changed: read it again for the next Apply's base (the frame reloads on its own and is read again then).
        await settleAfterWrite(current);
      }
      if (focusWall) wall.focus();
    } catch (error) {
      if (disposed || session !== current) return;
      current.busy = null;
      current.refusal = styleRefusalOf(describe(error));
      paint();
      if (current.reloadAfter && queued === null) {
        current.reloadAfter = false;
        void read(current, true).catch(() => undefined);
      }
    } finally {
      takeQueued();
    }
  };

  const runAction = async (id: ElementActionId): Promise<void> => {
    const current = session;
    if (!current || current.busy !== null || viewing() || current.target === null || current.check?.ok !== true) return;
    if (lockOf(ctx.detail().layout?.layout?.locks?.elements, current.pick.screen, targetSelector(current.target))) {
      current.actionError = LOCK_COPY.sentence;
      paint();
      return;
    }
    const request = elementRequestOf(id, current.check, current.pick.screen, current.target);
    if (request === null) return;
    current.busy = id;
    current.actionError = null;
    wall.previewStyle(current.pick, null);
    paint();
    try {
      const response = await store.applyEdit(slug, request);
      if (disposed) return;
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      notice.saved(response.edit, HAND_STYLE_NOTICE_MS);
      // Move up or Move down: the panel follows the part to its new place (the frame is read again once it loads the file).
      // Wrapped, unwrapped or gone: the point no longer names it, and the panel waits for the next click.
      const neighbour = id === 'up' ? current.check.up : id === 'down' ? current.check.down : null;
      const moved = neighbour === null ? null : swappedTarget(current.target, neighbour);
      if (session === current && moved !== null) {
        current.target = moved;
        current.boxKnown = false;
        current.relocated = false;
        paint();
        await settleAfterWrite(current);
      } else if (session === current) {
        session = null;
        wall.ringPick(null);
        paint();
      }
      wall.focus();
    } catch (error) {
      if (disposed || session !== current) return;
      current.busy = null;
      const refusal = styleRefusalOf(describe(error));
      current.actionError = refusal.text;
      syncPreview(current);
      paint();
    } finally {
      takeQueued();
    }
  };

  const putBack = (): void => {
    const current = session;
    if (!current || current.busy !== null) return;
    clearFlush();
    current.pending = {};
    current.refusal = current.refusal?.blocked ? current.refusal : null;
    wall.previewStyle(current.pick, null);
    paint();
  };

  /** Reload and try again: read the file afresh (the new base), then apply the typed values once more. */
  const reload = async (): Promise<void> => {
    const current = session;
    if (!current || current.busy !== null) return;
    current.reloading = true;
    paint();
    let again = false;
    try {
      await readSource(current);
      if (session !== current) return;
      current.refusal = null;
      again = current.check?.ok === true;
    } catch {
      // read-failed is on show with Try again.
    } finally {
      current.reloading = false;
      paint();
    }
    // The values still pass (the part is still there, nothing refused): one more try, as the button says.
    if (again && session === current) await commit(false);
  };

  const askAgent = (): void => {
    const current = session;
    if (!current || current.target === null) return;
    const bar = askBarFor(wall);
    const change = changeOf(current.pending, ownKeys(current), ownDecls(current));
    const text = askPromptOf(current.target, change.set.length + change.remove.length > 0 ? change : null);
    ctx.drawers.close();
    if (!bar) {
      wall.focus();
      return;
    }
    bar.setSelection(current.pick.selection);
    bar.setText(text);
    bar.focus();
  };

  /**
   * The panel moves to another part. Typed values that one Apply would write now are written first, as when focus leaves
   * the panel (the click on the new part usually takes focus from it too; whichever comes first writes, once), and the
   * panel follows the pick when the write settles. Values the checks refuse can't be written: they are put back.
   */
  const moveTo = (pick: WallPick): void => {
    const current = session;
    if (current && current.busy !== null) {
      queued = pick;
      return;
    }
    // A value the checks refuse can't be written: it goes back, the rest is written, and the next part says what wasn't saved.
    if (current && current.phase === 'ready' && !viewing() && styleBlock(current) === null) {
      const kept = withoutErrors(views(current), current.pending);
      if (kept.text !== null) {
        current.pending = kept.pending;
        carryNote = { text: kept.text, tone: 'warning' };
        syncPreview(current);
      }
    }
    if (canCommit(current)) {
      queued = pick;
      void commit(false);
      return;
    }
    begin(pick);
  };

  /** A pick that waited for a write: the panel follows it now. */
  const takeQueued = (): void => {
    const next = queued;
    queued = null;
    if (next && !disposed && isOpen()) begin(next);
  };

  // ---------------------------------------------------------------- typing

  const onField = (write: string, value: string): void => {
    const current = session;
    if (!current || current.phase !== 'ready' || current.busy !== null) return;
    current.pending = setPending(current.pending, current.initial, write, value);
    current.note = null;
    // A new value is a new try: a refusal about the last one goes.
    if (current.refusal !== null && !current.refusal.blocked && !current.refusal.stale) current.refusal = null;
    syncPreview(current);
    paint();
  };

  const onFieldKey: Parameters<typeof mountPropertiesPanel>[0]['onFieldKey'] = (write, action) => {
    const current = session;
    if (!current) return false;
    if (action.kind === 'revert') {
      // Esc with nothing typed is left to the sheet (it closes the panel).
      if (Object.keys(current.pending).length === 0) return false;
      putBack();
      return true;
    }
    if (action.kind === 'apply') {
      const fields = views(current);
      const bad = fields.find((field) => field.error !== null);
      if (bad) {
        panel?.focusField(bad.spec.write);
        return true;
      }
      void commit(true);
      return true;
    }
    const spec = FIELDS.find((field) => field.write === write);
    if (!spec) return false;
    const now = current.pending[write] ?? current.initial[write] ?? '';
    const next = stepValue(now, action.by, spec);
    if (next === null) return false;
    onField(write, next);
    return true;
  };

  const flip = (axis: 'x' | 'y'): boolean => {
    const current = session;
    if (!current || current.phase !== 'ready') return false;
    const next = flipScale(current.pending.scale ?? current.initial.scale ?? 'none', axis);
    if (next === null) {
      say(current, { text: 'This part’s scale isn’t plain numbers, so it can’t be flipped here.', tone: 'warning' });
      return false;
    }
    onField('scale', next);
    return true;
  };

  const say = (current: Session, note: Note): void => {
    current.note = note;
    paint();
  };

  // ---------------------------------------------------------------- copy and paste the look

  const valuesNow = (current: Session): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const spec of FIELDS) out[spec.write] = nowOf(current, spec.write);
    return out;
  };

  const copyLookOf = (current: Session): void => {
    if (current.phase !== 'ready') return;
    copiedLook = copyLook(valuesNow(current));
    say(current, { text: LOOK_COPIED_TEXT, tone: 'muted' });
  };

  /** Paste: the copied values typed into the panel, then ONE Apply (one edit, one Undo). */
  const pasteLookOn = (current: Session): void => {
    if (current.phase !== 'ready' || current.busy !== null) return;
    const block = styleBlock(current);
    if (block !== null) {
      say(current, { text: block.text, tone: 'warning' });
      return;
    }
    const pasted = pasteLook(copiedLook, current.initial, current.pending, baseDir);
    if (!pasted.ok) {
      say(current, { text: pasted.text, tone: 'muted' });
      return;
    }
    current.pending = pasted.pending;
    current.note = null;
    syncPreview(current);
    paint();
    void commit(false);
  };

  // ---------------------------------------------------------------- keys on the selected part

  const clearFlush = (): void => {
    if (flushTimer !== 0) window.clearTimeout(flushTimer);
    flushTimer = 0;
  };
  /** One write for a run of keyboard moves or resizes: after a pause, or when Alt is let go. */
  const scheduleFlush = (): void => {
    clearFlush();
    flushTimer = window.setTimeout(() => {
      flushTimer = 0;
      void commit(false);
    }, MOVE_PAUSE_MS);
  };
  const flushNow = (): void => {
    if (flushTimer === 0) return;
    clearFlush();
    void commit(false);
  };

  /** Type px values from a key, preview them, and write them once the keys rest. */
  const typeGeometry = (current: Session, values: Partial<Record<'left' | 'top' | 'width' | 'height', string>>): void => {
    let pending = current.pending;
    for (const [write, value] of Object.entries(values)) pending = setPending(pending, current.initial, write, value);
    current.pending = pending;
    current.note = null;
    syncPreview(current);
    paint();
    scheduleFlush();
  };

  const runPartKey = (current: Session, action: PartKeyAction): void => {
    if (current.phase !== 'ready' || viewing()) return;
    if (action.kind === 'copy') {
      copyLookOf(current);
      return;
    }
    if (current.busy !== null) return;
    if (action.kind === 'paste') {
      pasteLookOn(current);
      return;
    }
    if (current.check?.ok !== true) {
      say(current, { text: current.check?.sentence ?? PROPERTIES_COPY.noAnswer, tone: 'warning' });
      return;
    }
    const report = current.report;
    if (report === null) return;
    if (action.kind === 'move' && moveModeOf(report.layout) === 'swap') {
      // Inside flex or grid: swap places with the neighbour (one `element` op), as Move up and Move down do.
      const id = action.dx < 0 || action.dy < 0 ? 'up' : 'down';
      const view = elementActionsOf(current.check, false).find((one) => one.id === id);
      if (view && !view.available) say(current, { text: view.reason ?? '', tone: 'muted' });
      else void runAction(id);
      return;
    }
    const block = styleBlock(current);
    if (block !== null) {
      say(current, { text: block.text, tone: 'warning' });
      return;
    }
    if (action.kind === 'flip') {
      if (flip(action.axis)) void commit(false);
      return;
    }
    if (action.kind === 'move') {
      if (moveModeOf(report.layout) === 'flow') {
        say(current, { text: STATIC_MOVE_TEXT, tone: 'muted' });
        return;
      }
      const left = pxNow(current, 'left');
      const top = pxNow(current, 'top');
      if ((action.dx !== 0 && left === null) || (action.dy !== 0 && top === null)) {
        say(current, { text: NOT_PX_MOVE_TEXT, tone: 'warning' });
        return;
      }
      typeGeometry(current, {
        ...(action.dx !== 0 && left !== null ? { left: `${left + action.dx}px` } : {}),
        ...(action.dy !== 0 && top !== null ? { top: `${top + action.dy}px` } : {}),
      });
      return;
    }
    // Resize: 1 px a press, within 1 to 10,000 px.
    if (nowOf(current, 'display') === 'inline') {
      say(current, { text: RESIZE_INLINE_TEXT, tone: 'muted' });
      return;
    }
    const width = pxNow(current, 'width');
    const height = pxNow(current, 'height');
    if (width === null || height === null) {
      say(current, { text: NOT_PX_RESIZE_TEXT, tone: 'warning' });
      return;
    }
    const clamp = (value: number): number => Math.min(RESIZE_MAX, Math.max(RESIZE_MIN, value));
    typeGeometry(current, {
      ...(action.dw !== 0 ? { width: `${clamp(width + action.dw)}px` } : {}),
      ...(action.dh !== 0 ? { height: `${clamp(height + action.dh)}px` } : {}),
    });
  };

  /** The part the keys act on: the panel's part while it is open, else the part selected on the wall. */
  const keyTarget = (): WallPick | null => (isOpen() && session !== null ? session.pick : selected);

  /** Run `run` on the part once the panel has read it: now when it has, else when it does (opening the panel if needed). */
  const withReady = (pick: WallPick, run: (current: Session) => void): void => {
    const key = pick.selection.key;
    const current = session;
    if (isOpen() && current && current.pick.selection.key === key) {
      if (current.phase === 'ready') run(current);
      else if (current.phase === 'loading') afterReady = { key, run };
      return;
    }
    afterReady = { key, run };
    open(pick);
    const now = session;
    if (afterReady?.key === key && now && now.pick.selection.key === key && now.phase === 'ready' && now.busy === null) {
      afterReady = null;
      run(now);
    }
  };

  const inTextField = (target: EventTarget | null): boolean =>
    target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);

  // Shift+H and Shift+V flip, Ctrl/⌘+Alt+C and V copy and paste the look, Alt+arrows move, Alt+Shift+arrows resize: on the
  // selected part in Edit mode, never in a text field. Caught before the wall hears them, so H does not turn the pan tool on.
  const onPartKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing || disposed) return;
    if (event.key === 'Escape' && flushTimer !== 0 && session !== null) {
      // Esc during a run of keyboard moves puts the part back before anything is written.
      event.preventDefault();
      event.stopPropagation();
      putBack();
      return;
    }
    if (inTextField(event.target)) return;
    const action = partKeyAction({ key: event.key, code: event.code, shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey });
    if (action === null) return;
    const pick = keyTarget();
    // The wall's surface carries its mode (`data-mode`): the part keys are Edit mode's.
    if (pick === null || viewing() || wall.el.dataset.mode !== 'edit') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && (action.kind === 'copy' || action.kind === 'paste' || action.kind === 'flip')) return;
    withReady(pick, (current) => runPartKey(current, action));
  };
  const onPartKeyUp = (event: KeyboardEvent): void => {
    if (event.key === 'Alt') flushNow();
  };
  document.addEventListener('keydown', onPartKey, true);
  document.addEventListener('keyup', onPartKeyUp, true);

  // ---------------------------------------------------------------- the drawer

  const onFocusOut = (event: FocusEvent): void => {
    const sheetEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (!sheetEl || (next !== null && sheetEl.contains(next))) return;
    // Focus left the panel (not the window): the typed values are written, as Enter would (the spec's "when focus leaves").
    setTimeout(() => {
      if (disposed || !document.hasFocus() || sheetEl.contains(document.activeElement)) return;
      // A select's list opens outside the sheet: choosing in it is still typing in the panel.
      if (document.activeElement instanceof Element && document.activeElement.closest('.oc-sdk-popup, [role="listbox"]')) return;
      void commit(false);
    }, 0);
  };

  const unregister = ctx.drawers.register('properties', (sheet) => {
    const opened = mountPropertiesPanel({
      sheet,
      onField,
      onFieldKey,
      onFlip: (axis) => void flip(axis),
      onToken: (write, name) => {
        const value = tokenRef(name);
        if (value !== null) onField(write, value);
      },
      onCopyLook: () => {
        if (session) copyLookOf(session);
      },
      onPasteLook: () => {
        if (session) pasteLookOn(session);
      },
      onApply: () => void commit(true),
      onPutBack: putBack,
      onReload: () => void reload(),
      onAsk: askAgent,
      onRetry: () => {
        if (session) begin(session.pick);
      },
      onAction: (id) => void runAction(id),
    });
    panel = opened;
    sheetEl = sheet.el;
    sheet.el.addEventListener('focusout', onFocusOut);
    // Esc with typed values puts them back and keeps the panel; the sheet's own Esc (close) runs only when nothing was typed.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || !session || Object.keys(session.pending).length === 0) return;
      event.preventDefault();
      putBack();
    };
    sheet.el.addEventListener('keydown', onKey, true);
    paint();
    return {
      dispose: () => {
        sheet.el.removeEventListener('focusout', onFocusOut);
        sheet.el.removeEventListener('keydown', onKey, true);
        opened.dispose();
        if (panel === opened) panel = null;
        if (sheetEl === sheet.el) sheetEl = null;
        // Closing the panel puts back what was not applied.
        if (session) {
          wall.previewStyle(session.pick, null);
          if (session.busy === null) session = null;
        }
        clearFlush();
        afterReady = null;
        // A "wasn't saved" sentence belongs to the panel that moved on: it is not said on a later opening.
        carryNote = null;
        handles?.hide();
        wall.ringPick(null);
      },
    };
  });

  const open = (pick: WallPick): void => {
    if (!isOpen()) ctx.drawers.toggle('properties');
    if (!isOpen()) return;
    const current = session;
    if (current && current.pick.selection.key === pick.selection.key && current.phase === 'ready') {
      // The panel shows this part already: keep its box (the frame's newest), and keep it clear of the rail's sheet.
      wall.ringPick(current.pick);
      keepClear(current);
      return;
    }
    moveTo(pick);
  };

  seams.set(wall, { open });

  // ---------------------------------------------------------------- wall and view events

  // A click on another part while the panel is open moves the panel to it.
  const offPick = wall.onPick((pick) => {
    lastPick = pick;
    selected = pick;
    if (!isOpen()) return;
    // The click opened the comment card: on the rail it closes again while the sheet is open (see keepClear).
    const closed = closeCardUnderSheet();
    const current = session;
    if (current && current.pick.selection.key === pick.selection.key) {
      // The same part again: its box is as the frame draws it now (nothing previewed on it), so the handles can trust it.
      if (current.busy === null && Object.keys(current.pending).length === 0) {
        current.pick = pick;
        current.boxKnown = true;
        syncPreview(current);
      } else if (closed) syncPreview(current);
      return;
    }
    moveTo(pick);
  });

  // The part's frame loaded again (after an Apply, an Undo, the agent's write, or the rail's live budget): read it again,
  // keeping what was typed, and show the preview on the new document.
  const offReady = wall.onFrameReady((board) => {
    const current = session;
    if (!current || current.pick.board !== board || current.phase !== 'ready') return;
    // Mid-write: the new document has no selection for the previews to land on. Read it again once the write settles.
    if (current.busy !== null) {
      current.reloadAfter = true;
      return;
    }
    void read(current, true).catch(() => undefined);
  });

  const offSelection = wall.onSelection((event) => {
    if (event.type !== 'cleared') return;
    selected = null;
    // The comment card closed (a pan, Esc) and took the shared ring with it: the panel's part keeps its ring.
    const current = session;
    if (isOpen() && current !== null && current.phase === 'ready') syncPreview(current);
  });
  // The camera or the frame's scroll moved: the handles follow the part.
  const offMoved = wall.onMoved(() => placeHandles());

  const offViewing = ctx.onViewing(() => {
    syncPreview(session);
    paint();
  });
  const offDrawer = ctx.drawers.onChange(() => {
    // One filled primary on screen: while Apply is there, or Tweaks' Save, Send takes the outline look. This runs after
    // Tweaks on every drawer change and has the last word, so it answers for both.
    askBarFor(wall)?.setQuiet(isOpen() || ctx.drawers.active() === 'tweaks');
  });
  const watcher = buildActivityFor(wall);
  const offWatch = watcher?.subscribe(() => paint());

  // Ctrl/⌘+\ (AD-H4): the panel for the last picked part, or closes it.
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== '\\' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (isOpen()) {
      ctx.drawers.close();
      wall.focus();
    } else if (lastPick) open(lastPick);
    else ctx.drawers.toggle('properties');
  };
  wall.el.addEventListener('keydown', onKey);
  const onPanelKey = (event: KeyboardEvent): void => {
    if (event.target instanceof Node && wall.el.contains(event.target)) return;
    if (isOpen() && event.target instanceof Element && event.target.closest('.dc-props-body, .dc-props-foot')) onKey(event);
  };
  document.addEventListener('keydown', onPanelKey);

  return () => {
    disposed = true;
    if (seams.get(wall)?.open === open) seams.delete(wall);
    wall.el.removeEventListener('keydown', onKey);
    document.removeEventListener('keydown', onPanelKey);
    document.removeEventListener('keydown', onPartKey, true);
    document.removeEventListener('keyup', onPartKeyUp, true);
    clearFlush();
    handles?.dispose();
    handles = null;
    offSelection();
    offMoved();
    offPick();
    offReady();
    offViewing();
    offDrawer();
    offWatch?.();
    unregister();
    if (session) wall.previewStyle(session.pick, null);
    session = null;
    panel = null;
    notice.dispose();
  };
};

/** The store rejects with a `ServiceError`; anything else still gets a sentence. */
const describe = (error: unknown): { code: string; message: string; status: number | null } => {
  if (typeof error === 'object' && error !== null && 'code' in error && 'message' in error) {
    const status = 'status' in error && typeof error.status === 'number' ? error.status : null;
    return { code: String(error.code), message: String(error.message), status };
  }
  return { code: 'REQUEST_FAILED', message: error instanceof Error ? error.message : 'Try again.', status: null };
};
