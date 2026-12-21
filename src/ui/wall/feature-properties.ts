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
import type { ElementTarget } from '../../shared/types.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { currentDevice } from '../components/device.ts';
import { store } from '../guest.ts';
import { agentIsWorking } from '../model/edit-text-model.ts';
import { curlyApostrophes } from '../model/format.ts';
import {
  applyView,
  askPromptOf,
  changeOf,
  checkSource,
  elementActionsOf,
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
import { askBarFor } from './feature-ask-bar.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { undoSlotFor } from './feature-undo.ts';
import { mountPropertiesPanel, type PanelView, type PropertiesPanelHandle } from './properties-panel.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallHandle, WallPick } from './wall.ts';

/** What the selection toolbar calls (the edit-text feature owns the toolbar). */
export type PropertiesSeam = { open: (pick: WallPick) => void };
const seams = new WeakMap<WallHandle, PropertiesSeam>();
/** The wall's Properties panel, or undefined where there is none (a phone). */
export const propertiesFor = (wall: WallHandle): PropertiesSeam | undefined => seams.get(wall);

type Phase = 'loading' | 'ready' | 'no-answer' | 'nothing' | 'read-failed' | 'changed';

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
};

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
  const views = (current: Session) => (current.report === null ? [] : fieldViews(current.report, current.initial, current.pending, ownKeys(current), baseDir, supports));
  /** Why nothing can be styled: the file, the part, or a refusal that will not change on a retry. */
  const styleBlock = (current: Session): { text: string; ask: boolean } | null => {
    if (current.check === null) return null;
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
    const fields = views(current);
    const changed = fields.filter((field) => field.changed).length;
    const errors = fields.filter((field) => field.error !== null).length;
    const block = styleBlock(current);
    const look = viewing();
    const apply = applyView({ changed, errors, busy: current.busy !== null, viewing: look, blocked: block?.text ?? null });
    const refusalNote = current.refusal !== null && !current.refusal.blocked ? { text: current.refusal.text, tone: 'error' as const } : null;
    // The banner above already says why nothing can be changed: the foot adds nothing to it.
    const note = look || block !== null
      ? null
      : (refusalNote ?? (agentWorking() ? { text: PROPERTIES_COPY.agentWorking, tone: 'warning' as const } : changed > 0 && apply.reason !== null ? { text: apply.reason, tone: 'muted' as const } : { text: PROPERTIES_COPY.keyHint, tone: 'muted' as const }));
    const check = current.check;
    return {
      kind: 'ready',
      key: JSON.stringify(current.target),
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

  const paint = (): void => panel?.paint(viewOf(session));

  /**
   * What the frame wears: the valid typed values on the selected part, or nothing. The selection ring is drawn from the
   * box the part had when it was clicked, so it is hidden while a preview may have changed that box, and back after.
   */
  const syncPreview = (current: Session | null): void => {
    if (current === null) return;
    const decls = viewing() || current.check?.ok !== true ? [] : previewOf(changeOf(current.pending, ownKeys(current)), baseDir, supports);
    wall.previewStyle(current.pick, decls.length === 0 ? null : decls);
    if (session === current) wall.ringPick(decls.length === 0 ? current.pick : null);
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
      // The part under the point is another one now (the agent or a move changed the page): nothing is guessed.
      current.phase = 'changed';
      current.pending = {};
      wall.previewStyle(current.pick, null);
      paint();
      return;
    }
    current.report = report;
    current.target = report.target;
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
    const current: Session = { pick, phase: 'loading', report: null, target: null, check: null, initial: {}, pending: {}, busy: null, reloading: false, refusal: null, actionError: null, readFailed: null, reloadAfter: false };
    session = current;
    lastPick = pick;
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

  /** One Apply: one `style` op. `focusWall`: Enter or the Apply button hands the keyboard back to the artboard. */
  const commit = async (focusWall: boolean): Promise<void> => {
    const current = session;
    if (!canCommit(current)) {
      takeQueued();
      return;
    }
    const change = changeOf(current.pending, ownKeys(current));
    current.busy = 'style';
    current.refusal = null;
    paint();
    try {
      const response = await store.applyEdit(slug, styleRequestOf({ screen: current.pick.screen, base: current.check.base, target: current.target, change }));
      if (disposed) return;
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      notice.saved(response.edit, HAND_STYLE_NOTICE_MS);
      if (session === current) {
        current.initial = { ...current.initial, ...current.pending };
        current.pending = {};
        current.busy = null;
        syncPreview(current);
        paint();
        if (current.reloadAfter && queued === null) {
          // The frame loaded again during the write: select the part in the new document (its previews go there) and read the file.
          current.reloadAfter = false;
          await read(current, true).catch(() => undefined);
        } else {
          // The file changed: read it again for the next Apply's base (the frame reloads on its own and is read again then).
          await readSource(current).catch(() => undefined);
        }
        paint();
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
      // The part moved, was wrapped or is gone: the point no longer names it. The panel waits for the next click.
      if (session === current) {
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
    const change = changeOf(current.pending, ownKeys(current));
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

  const flip = (axis: 'x' | 'y'): void => {
    const current = session;
    if (!current || current.phase !== 'ready') return;
    const next = flipScale(current.pending.scale ?? current.initial.scale ?? 'none', axis);
    if (next !== null) onField('scale', next);
  };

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
      onFlip: flip,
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
        // Closing the panel puts back what was not applied.
        if (session) {
          wall.previewStyle(session.pick, null);
          if (session.busy === null) session = null;
        }
        wall.ringPick(null);
      },
    };
  });

  const open = (pick: WallPick): void => {
    if (!isOpen()) ctx.drawers.toggle('properties');
    if (!isOpen()) return;
    const current = session;
    if (current && current.pick.selection.key === pick.selection.key && current.phase === 'ready') {
      current.pick = pick;
      wall.ringPick(pick);
      return;
    }
    moveTo(pick);
  };

  seams.set(wall, { open });

  // ---------------------------------------------------------------- wall and view events

  // A click on another part while the panel is open moves the panel to it.
  const offPick = wall.onPick((pick) => {
    lastPick = pick;
    if (!isOpen()) return;
    const current = session;
    if (current && current.pick.selection.key === pick.selection.key) return;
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

  const offViewing = ctx.onViewing(() => {
    syncPreview(session);
    paint();
  });
  const offDrawer = ctx.drawers.onChange(() => {
    // One filled primary on screen: while Apply is there, Send takes the outline look.
    askBarFor(wall)?.setQuiet(isOpen());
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
