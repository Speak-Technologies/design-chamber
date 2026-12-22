// Phase 4 feature mount (seam S9): the Layers and Code panels, Replace, Crop, and group and lock on the canvas (WP-C5b UI;
// documentation/specs/phase-4-c5b-ui-contract.md, AD-H4 to AD-H6). One drawer holds two tabs. **Layers** lists the screen's elements
// from its SOURCE (`layersOf`), so a part a script made never has a row; hovering a row outlines it on the board, pressing it selects the
// part as a press on the board would, and a press on the board finds its row. **Code** shows the CSS behind the selected part (its own
// style and each rule that applies) as text; Save sends the whole text as ONE `css` edit. **Replace** and **Crop** are one `media` edit.
// Like Edit text and Properties, this is the only place these writes start, and only from the user's own key, press or drop: no frame
// message reaches a write (E1). The frame's own report of the selected part names the target every edit sends, never a row.

import type { EditResponse, LayoutEditRequest } from '../../shared/api.ts';
import { mountTabs } from '@openchamber/sdk/ui';

import { phaseOf } from '../../guest/build-activity.ts';
import { targetSelector } from '../../shared/element-target.ts';
import { layersOf, type LayerRow, type LayersTree } from '../../shared/layers.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import type { ElementTarget } from '../../shared/types.ts';
import { currentDevice } from '../components/device.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { h } from '../components/dom.ts';
import { btn } from '../components/kit.ts';
import { client, host, store } from '../guest.ts';
import {
  CODE_COPY,
  checkText,
  boxResets,
  leftoverOf,
  LEFTOVER_COPY,
  reconcileDrafts,
  codeRefusalOf,
  filesToRead,
  piecesOf,
  previewOfText,
  saveRequestOf,
  saveStateOf,
  type CodePiece,
  type FileRead,
  type Leftover,
} from '../model/code-model.ts';
import { agentIsWorking, STALE_TEXT } from '../model/edit-text-model.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { lockAnchorOf, lockOf, lockPlan, LOCK_COPY } from '../model/element-locks-model.ts';
import { ancestorsOf, collapsedIndexes, describeError, LAYERS_COPY, probePoints, sameBox, treeKey, visibleRows, type VisibleRow } from '../model/layers-model.ts';
import { cropPreview, MEDIA_COPY, mediaTargetOf, replaceLabelOf, startFocus, type Crop } from '../model/media-model.ts';
import { checkSource, HAND_STYLE_NOTICE_MS, PROPERTIES_COPY } from '../model/properties-model.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { undoSlotFor } from './feature-undo.ts';
import { mountCodePanel, type CodePanelHandle, type CodeView } from './code-panel.ts';
import { createCropTool, type CropTool } from './crop-tool.ts';
import { hitAt, outline, rectOf, scrolled } from './frame-probe.ts';
import { mountLayersPanel, type LayersPanelHandle, type LayersView } from './layers-panel.ts';
import { createMediaFlow, type MediaFlow } from './media-drop.ts';
import { readPart, type Part } from './part-source.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallPick } from './wall.ts';
import type { Board } from './wall-types.ts';

export type LayersTab = 'layers' | 'code';

/** What the selection toolbar and the Properties panel call. */
export type LayersSeam = {
  open: (tab: LayersTab, pick?: WallPick | null) => void;
  /** The part can be replaced from where the toolbar is: the label to show, or null when it isn't a picture or video. */
  replaceLabel: (pick: WallPick) => string | null;
  replace: (pick: WallPick) => void;
  crop: (pick: WallPick) => void;
  /** Hand edits are off here (a phone, an old version): the reason, or null. */
  off: () => string | null;
  /** The part is locked in Layers (read from the frame's own report of it, as every other edit does). False when it can't be told. */
  isLocked: (pick: WallPick) => Promise<boolean>;
};
const seams = new WeakMap<object, LayersSeam>();
export const layersFor = (wall: object): LayersSeam | undefined => seams.get(wall);

type CodeSession = {
  pick: WallPick;
  phase: 'loading' | 'ready' | 'failed';
  part: Part | null;
  failed: string | null;
  files: Map<string, FileRead>;
  pieces: CodePiece[];
  activeId: string;
  /** What was typed per piece, kept while the user looks at another piece of the same part. */
  typed: Map<string, string>;
  /** For each draft, the identity of the piece it was typed over (`identityOf`): the one rule, as it was, that it may be saved into. */
  typedFor: Map<string, string>;
  /** Drafts whose rule can't be proven unchanged since the file was read again: Save is refused until Reload and try again. */
  stale: Set<string>;
  resetKey: number;
  busy: boolean;
  /** From the moment Save is sent until the file has been read after its answer: the box takes no typing and no Revert. */
  saving: boolean;
  /** Reload and try again (or a Revert under the file-changed sentence) is reading: the read lets stale drafts go. */
  reloading: boolean;
  /** Bumped by each new read, so a retry of an older one stops. */
  readSeq: number;
  refusal: { text: string; stale: boolean; line: number | null } | null;
  saved: boolean;
};

/** A screen's tree as the panel has it. */
type Tree = { screen: string | null; sha: string; key: string; rows: LayerRow[]; message: string | null };

/** After a Save: how many times, and how far apart, the file is read again while the board's copy of the stylesheet catches up. */
const SAVE_REREADS = 6;
/** A read that keeps the panel (the file changed) when the board's frame doesn't answer yet: how many more tries, and how far apart. */
const CODE_REREADS = 6;
/** The same when the user pressed Reload and try again: one more try, then the panel says the design didn't answer. */
const RELOAD_REREADS = 1;
const CODE_REREAD_MS = 700;
const SAVE_REREAD_MS = 500;

const dirOf = (file: string): string => file.slice(0, Math.max(0, file.lastIndexOf('/')));

export const mount: FeatureMount = (ctx) => {
  const { wall, slug } = ctx;
  const phone = currentDevice().form === 'phone';
  const canvas = !ctx.isPage;
  const touch = currentDevice().form !== 'desktop';
  const screenDir = canvas ? 'screens' : '';
  let disposed = false;
  let panel: { layers: LayersPanelHandle; code: CodePanelHandle; setTab: (tab: LayersTab) => void } | null = null;
  let tab: LayersTab = 'layers';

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
  const saved = (response: EditResponse): void => {
    if (response.edit.undoable) undoSlot.edited(response.edit.id);
    notice.saved(response.edit, HAND_STYLE_NOTICE_MS);
  };
  const off = (): string | null => (ctx.viewing() !== null ? PROPERTIES_COPY.viewing : phone ? CODE_COPY.phone : null);
  const isOpen = (): boolean => ctx.drawers.active() === 'layers';
  const agentWorking = (): boolean => {
    const watcher = buildActivityFor(wall);
    return watcher !== undefined && agentIsWorking(phaseOf(watcher.get(), Date.now()));
  };

  // ---------------------------------------------------------------- locks

  const locksNow = () => ctx.detail().layout?.layout?.locks?.elements;
  const lockedPart = (screen: string | null, part: Part): boolean => lockOf(locksNow(), screen, targetSelector(part.report.target));

  // ---------------------------------------------------------------- the media flow

  const media: MediaFlow = createMediaFlow({ wall, slug, off, isLocked: lockedPart, saved });

  // ---------------------------------------------------------------- Layers state

  let screenId: string | null = canvas ? (wall.selectedScreen() ?? ctx.detail().design.screens[0]?.id ?? null) : null;
  let tree: Tree | null = null;
  let treeState: 'loading' | 'ready' | 'error' = 'loading';
  let treeError = '';
  let filter = '';
  const collapsed = new Set<string>();
  let selected: string[] = [];
  let anchor: string | null = null;
  const hidden = new Set<string>();
  let hiddenPick: WallPick | null = null;
  let layersNote: LayersView['note'] = null;
  let busy = false;
  let loadSeq = 0;
  let reloadTimer = 0;
  let lastPick: WallPick | null = null;

  const screenTitle = (id: string | null): string => (id === null ? ctx.detail().design.title : (ctx.detail().design.screens.find((one) => one.id === id)?.title ?? id));
  const rowsOf = (): LayerRow[] => tree?.rows ?? [];
  const shownRows = (): VisibleRow[] => visibleRows(rowsOf(), collapsedIndexes(rowsOf(), collapsed), filter);
  const rowBySelector = (selector: string): LayerRow | undefined => rowsOf().find((row) => row.selector === selector);
  const lockedSet = (): ReadonlySet<string> => {
    const out = new Set<string>();
    for (const lock of locksNow() ?? []) if (lock.screen === screenId) out.add(lock.anchor.selector);
    return out;
  };

  const actionsOf = (): LayersView['actions'] => {
    const rows = selected.map(rowBySelector).filter((row): row is LayerRow => row !== undefined);
    const none = 'Select a layer first.';
    return {
      group: rows.length === 0 ? none : null,
      ungroup: rows.length === 1 && rows[0]?.group === true ? null : 'Select a group made in Design Chamber to take it apart.',
      delete: rows.length === 0 ? none : null,
    };
  };

  const layersView = (): LayersView => {
    const state: LayersView['state'] =
      treeState === 'loading' && tree === null
        ? { kind: 'loading' }
        : treeState === 'error' && tree === null
          ? { kind: 'error', text: treeError }
          : tree !== null && tree.message !== null
            ? { kind: 'message', text: tree.message }
            : { kind: 'ready', shown: shownRows(), total: rowsOf().length };
    return {
      state,
      filter,
      screens: canvas ? ctx.detail().design.screens.map((one) => ({ id: one.id, title: one.title })) : [],
      screenId,
      selected,
      hidden,
      locked: lockedSet(),
      canEdit: off() === null,
      canLock: canvas,
      note: layersNote ?? (off() !== null ? { text: phone ? LAYERS_COPY.phone : (off() ?? ''), tone: 'muted' } : null) ?? (agentWorking() ? { text: PROPERTIES_COPY.agentWorking, tone: 'warning' } : null),
      busy,
      actions: actionsOf(),
      touch,
    };
  };

  const paintLayers = (): void => panel?.layers.paint(layersView());

  const loadTree = async (quiet: boolean): Promise<void> => {
    loadSeq += 1;
    const mine = loadSeq;
    if (!quiet) {
      treeState = 'loading';
      paintLayers();
    }
    try {
      const source = await store.loadSource(slug, screenId);
      if (disposed || mine !== loadSeq) return;
      if (tree !== null && tree.screen === screenId && tree.sha === source.sha256) {
        treeState = 'ready';
        return;
      }
      const result: LayersTree = layersOf(scanHtml(source.text));
      const key = treeKey(result.rows);
      const changed = tree === null || tree.screen !== screenId || tree.key !== key;
      tree = { screen: screenId, sha: source.sha256, key, rows: changed ? result.rows : (tree?.rows ?? result.rows), message: result.message };
      treeState = 'ready';
      // A selection or a hidden part that is no longer in the file is let go.
      selected = selected.filter((selector) => rowBySelector(selector) !== undefined);
      for (const selector of [...hidden]) if (rowBySelector(selector) === undefined) hidden.delete(selector);
      paintLayers();
    } catch (error) {
      if (disposed || mine !== loadSeq) return;
      if (tree === null) {
        treeState = 'error';
        const failure = describeError(error);
        treeError = failure.status === null || failure.code === 'REQUEST_FAILED' ? LAYERS_COPY.serviceDown : failure.message || LAYERS_COPY.readFailed;
        paintLayers();
      }
    }
  };

  /** The file changed (the agent wrote, an edit landed): read it again, keeping selection, collapsed rows and the scroll. */
  const scheduleReload = (): void => {
    if (!isOpen()) return;
    window.clearTimeout(reloadTimer);
    reloadTimer = window.setTimeout(() => {
      void loadTree(true);
      const code = codeSession;
      if (code !== null && tab === 'code' && !code.busy && code.phase !== 'loading') void readCode(code, true);
    }, 300);
  };

  // ---------------------------------------------------------------- selecting a row on the board

  const boardOfScreen = (): Board | null => wall.boardOf(screenId);

  /** Select the row's element the way a press on the board would. Null (with the reason in the note) when it can't be found there. */
  const pickRow = async (row: LayerRow): Promise<WallPick | null> => {
    const board = boardOfScreen();
    if (board === null || row.selector === null) {
      layersNote = { text: LAYERS_COPY.notOnBoard, tone: 'warning' };
      paintLayers();
      return null;
    }
    let rect = await rectOf(board, row.selector, row.tag);
    if (rect === null) {
      layersNote = { text: LAYERS_COPY.notOnBoard, tone: 'warning' };
      paintLayers();
      return null;
    }
    // A page, and a screen taller than its artboard, scroll in their frame: bring the part into view before pointing at it.
    if ((rect.y < board.scroll.y || rect.y + Math.min(rect.h, 40) > board.scroll.y + board.art.rect.h)) {
      board.main.post({ type: 'scroll-to', x: 0, y: Math.max(0, rect.y - 80) });
      await scrolled(board);
      rect = (await rectOf(board, row.selector, row.tag)) ?? rect;
    }
    for (const point of probePoints(rect)) {
      const frame = { x: point.x - board.scroll.x, y: point.y - board.scroll.y };
      if (frame.x < 0 || frame.y < 0 || frame.x > board.art.rect.w || frame.y > board.art.rect.h) continue;
      const hit = await hitAt(board, frame);
      if (hit === null || !sameBox(hit.rect, rect)) continue;
      return await new Promise<WallPick | null>((resolve) => {
        const offPick = wall.onPick((pick) => {
          window.clearTimeout(timer);
          offPick();
          resolve(pick);
        });
        const timer = window.setTimeout(() => {
          offPick();
          resolve(null);
        }, 2500);
        wall.clickAt(board, frame);
      });
    }
    layersNote = { text: LAYERS_COPY.covered, tone: 'warning' };
    paintLayers();
    return null;
  };

  const selectRow = async (row: LayerRow, how: { shift: boolean; toggle: boolean }): Promise<void> => {
    const selector = row.selector;
    if (selector === null) return;
    layersNote = null;
    const shown = shownRows().map((entry) => entry.row.selector);
    if (how.shift && anchor !== null) {
      const from = shown.indexOf(anchor);
      const to = shown.indexOf(selector);
      if (from >= 0 && to >= 0) selected = shown.slice(Math.min(from, to), Math.max(from, to) + 1).filter((one): one is string => one !== null);
    } else if (how.toggle) {
      selected = selected.includes(selector) ? selected.filter((one) => one !== selector) : [...selected, selector];
      anchor = selector;
    } else {
      selected = [selector];
      anchor = selector;
    }
    paintLayers();
    if (how.shift || how.toggle) {
      outline(boardOfScreen(), selector);
      return;
    }
    const pick = await pickRow(row);
    if (pick === null || disposed) return;
    lastPick = pick;
    // The user is working in the list: an empty comment box over the board would only be in the way (the toolbar stays). On the rail the sheet and a card together would hide the wall.
    wall.closeCard();
    wall.ringPick(pick);
    if (hiddenPick !== null) clearHidden();
    if (tab === 'code') codeFor(pick);
  };

  const toggleCollapse = (row: LayerRow): void => {
    if (row.selector === null) return;
    if (collapsed.has(row.selector)) collapsed.delete(row.selector);
    else collapsed.add(row.selector);
    paintLayers();
  };

  // ---------------------------------------------------------------- hide (view state only)

  const clearHidden = (): void => {
    const pick = hiddenPick;
    hiddenPick = null;
    hidden.clear();
    if (pick !== null) wall.previewStyle(pick, null);
  };

  /** The frame previews one element at a time, so only the selected part can be hidden, until another part is picked. */
  const toggleHide = async (row: LayerRow): Promise<void> => {
    const selector = row.selector;
    if (selector === null) return;
    if (hidden.has(selector)) {
      clearHidden();
      paintLayers();
      return;
    }
    const pick = await pickRow(row);
    if (pick === null || disposed) return;
    const answer = await wall.inspectPick(pick);
    if (answer.kind !== 'report' || disposed) return;
    clearHidden();
    selected = [selector];
    anchor = selector;
    hiddenPick = pick;
    hidden.add(selector);
    wall.previewStyle(pick, [{ prop: 'display', value: 'none' }]);
    layersNote = { text: LAYERS_COPY.hiddenNote, tone: 'muted' };
    paintLayers();
  };

  // ---------------------------------------------------------------- lock

  const setLock = async (row: LayerRow): Promise<void> => {
    if (row.selector === null || busy) return;
    const lock = !lockedSet().has(row.selector);
    const plan = lockPlan(locksNow(), screenId, lockAnchorOf({ selector: row.selector, tag: row.tag, text: row.text }, null), lock);
    if (!plan.ok) {
      layersNote = { text: plan.sentence, tone: 'warning' };
      paintLayers();
      return;
    }
    if (plan.patch.length === 0) return;
    busy = true;
    layersNote = null;
    paintLayers();
    try {
      const body: LayoutEditRequest = { op: 'layout', base: ctx.detail().layout?.sha ?? null, patch: plan.patch, reason: 'lock' };
      const response = await store.applyEdit(slug, body);
      if (disposed) return;
      saved(response);
      // The lock list lives in layout.json: read the design again so the rows (and the next edit's base) have it now.
      await store.refreshOpenDesign().catch(() => undefined);
    } catch (error) {
      if (disposed) return;
      layersNote = { text: describeError(error).message, tone: 'error' };
    } finally {
      busy = false;
      if (!disposed) paintLayers();
    }
  };

  // ---------------------------------------------------------------- group, ungroup, delete

  /** The frame's own target for a row (never made from the file), with the file's hash for `base`. */
  const targetOfRow = async (row: LayerRow): Promise<{ target: ElementTarget; base: string } | { text: string }> => {
    const pick = await pickRow(row);
    if (pick === null) return { text: layersNote?.text ?? LAYERS_COPY.notOnBoard };
    const read = await readPart(wall, slug, pick);
    if (!read.ok) return { text: read.sentence };
    if (lockedPart(pick.screen, read.part)) return { text: LAYERS_COPY.lockedSentence };
    return { target: read.part.report.target, base: read.part.check.base };
  };

  const runAction = async (action: 'group' | 'ungroup' | 'delete'): Promise<void> => {
    const rows = selected.map(rowBySelector).filter((row): row is LayerRow => row !== undefined);
    if (rows.length === 0 || busy || off() !== null) return;
    busy = true;
    layersNote = null;
    paintLayers();
    try {
      const targets: ElementTarget[] = [];
      let base = '';
      for (const row of rows) {
        const found = await targetOfRow(row);
        if ('text' in found) {
          layersNote = { text: found.text, tone: 'warning' };
          return;
        }
        targets.push(found.target);
        base = found.base;
      }
      const response = await store.applyEdit(slug, { op: 'element', screen: screenId, base, targets, action });
      if (disposed) return;
      saved(response);
      selected = [];
      anchor = null;
      wall.ringPick(null);
    } catch (error) {
      if (disposed) return;
      layersNote = { text: describeError(error).message, tone: 'error' };
    } finally {
      busy = false;
      if (!disposed) paintLayers();
    }
  };

  // ---------------------------------------------------------------- Code

  let codeSession: CodeSession | null = null;
  /** Typed text the panel let go of (its rule changed, another part was picked): shown to read and copy until dismissed. */
  let leftover: Leftover | null = null;
  let leftoverNote: string | null = null;

  const activePiece = (current: CodeSession): CodePiece | undefined => current.pieces.find((piece) => piece.id === current.activeId) ?? current.pieces[0];
  const baseDirOf = (piece: CodePiece | undefined): string => (piece === undefined || piece.where === null || piece.where === 'own' ? screenDir : dirOf(piece.where.file));
  const textOf = (current: CodeSession, piece: CodePiece): string => current.typed.get(piece.id) ?? piece.text;

  const codeView = (): CodeView => {
    const current = codeSession;
    if (current === null) return { kind: 'empty' };
    if (current.phase === 'loading') return { kind: 'loading', title: null };
    if (current.phase === 'failed' || current.part === null) return { kind: 'failed', text: current.failed ?? PROPERTIES_COPY.noAnswer, retry: true };
    const piece = activePiece(current);
    if (piece === undefined) return { kind: 'failed', text: PROPERTIES_COPY.noAnswer, retry: true };
    const text = textOf(current, piece);
    const check = checkText(text, piece.text, baseDirOf(piece));
    const editable = piece.editable && off() === null;
    // A draft whose rule can't be proven unchanged is never sent: the panel shows the file as it was until Reload and try again.
    const stale = current.stale.size > 0;
    const save = stale ? { disabled: true, reason: STALE_TEXT } : saveStateOf({ check, busy: current.busy, editable });
    const refusalLine = current.refusal?.line ?? (check.ok ? null : check.line);
    const last = current.part.report.target.steps.at(-1)?.tag ?? 'element';
    const words = current.part.report.target.textHead.trim();
    const note =
      current.refusal !== null
        ? { text: current.refusal.text, tone: 'error' as const }
        : stale
          ? { text: STALE_TEXT, tone: 'error' as const }
          : !check.ok
            ? { text: check.sentence, tone: 'error' as const }
            : current.saved
              ? { text: CODE_COPY.saved, tone: 'muted' as const }
              : agentWorking()
                ? { text: PROPERTIES_COPY.agentWorking, tone: 'warning' as const }
                : save.reason !== null && editable
                  ? { text: save.reason, tone: 'muted' as const }
                  : null;
    return {
      kind: 'ready',
      resetKey: `${current.pick.selection.key}|${piece.id}|${current.resetKey}`,
      title: words === '' ? last : `${last} “${stripDisplayControls(words).slice(0, 40)}”`,
      where: canvas ? `On ${stripDisplayControls(screenTitle(current.pick.screen))}` : 'On this page',
      pieces: current.pieces.map((one) => ({ id: one.id, label: one.id === 'own' ? CODE_COPY.ownTitle : one.title, place: one.place })),
      activeId: piece.id,
      piece,
      text,
      errorLine: refusalLine,
      note,
      lockedWhy: off() ?? (lockedPart(current.pick.screen, current.part) ? CODE_COPY.lockedSentence : null),
      save: { disabled: save.disabled, reason: save.reason, busy: current.busy },
      saving: current.saving,
      revert: !current.saving && current.typed.has(piece.id) && current.typed.get(piece.id) !== piece.text,
      stale: stale || current.refusal?.stale === true,
      reloading: current.reloading,
      previewing: check.ok && !check.same && editable && !stale,
    };
  };

  const paintCode = (): void => panel?.code.paint(codeView(), leftover === null ? null : { ...leftover, note: leftoverNote });

  /** A read has finished, whatever it found: after a Save's answer (not while it is on its way) the box takes typing again. */
  const paintRead = (current: CodeSession): void => {
    if (!current.busy) current.saving = false;
    paintCode();
  };

  /** Let go of these drafts: the words go to the "Your text" box (never to another piece), the session forgets them. */
  const giveBack = (current: CodeSession, ids: readonly string[], why: 'changed' | 'otherPart'): void => {
    const drafts: { label: string; text: string }[] = [];
    for (const id of ids) {
      const text = current.typed.get(id);
      const piece = current.pieces.find((one) => one.id === id);
      current.typed.delete(id);
      current.typedFor.delete(id);
      current.stale.delete(id);
      if (text === undefined || text === piece?.text) continue;
      drafts.push({ label: piece === undefined ? CODE_COPY.title : `${piece.id === 'own' ? CODE_COPY.ownTitle : piece.title} (${piece.place})`, text });
    }
    const next = leftoverOf({ drafts, before: leftover, why });
    if (next !== leftover) leftoverNote = null;
    leftover = next;
  };

  const syncCodePreview = (current: CodeSession): void => {
    const piece = activePiece(current);
    if (piece === undefined || !piece.editable || off() !== null || current.stale.size > 0) {
      wall.previewStyle(current.pick, null);
      return;
    }
    const check = checkText(textOf(current, piece), piece.text, baseDirOf(piece));
    const decls = check.ok && !check.same ? previewOfText(textOf(current, piece), baseDirOf(piece)) : [];
    wall.previewStyle(current.pick, decls.length === 0 ? null : decls);
  };

  const readFile = async (file: string): Promise<FileRead> => {
    try {
      const source = await client.call('GET /designs/:slug/source', { params: { slug }, query: { file } });
      return { ok: true, text: source.text, sha256: source.sha256 };
    } catch (error) {
      const failure = describeError(error);
      return { ok: false, sentence: failure.status === null ? CODE_COPY.fileFailed : failure.message };
    }
  };

  /** The part as the frame last named it, checked against the screen file as it is now: null when the file no longer has it. */
  const partFromFile = async (current: CodeSession): Promise<Part | null> => {
    const report = current.part?.report;
    if (report === undefined) return null;
    try {
      const source = await store.loadSource(slug, current.pick.screen);
      const check = checkSource(source, report.target);
      return check.ok ? { report, source, check } : null;
    } catch {
      return null;
    }
  };

  /**
   * Read the part and its stylesheets afresh. `keep`: the typed text stays (a reload after the file changed): each draft stays on,
   * or follows to, the piece with its identity, and when one can't be proven the panel keeps the file as it was, says the file
   * changed and refuses Save. `adopt` (Reload and try again): drafts that can't be proven are given back in "Your text" and the
   * panel takes the new file. The panel never takes a new file while keeping a draft it can't prove.
   */
  const readCode = async (current: CodeSession, keep: boolean, adopt = false, attempt = 0, seq = 0): Promise<void> => {
    if (attempt === 0) current.readSeq += 1;
    const mine = attempt === 0 ? current.readSeq : seq;
    let answer = await readPart(wall, slug, current.pick);
    if (disposed || codeSession !== current || mine !== current.readSeq) return;
    if (!answer.ok && keep && current.phase === 'ready') {
      // The board is loading the changed file and its frame doesn't answer yet: what the panel shows (and any draft) stays, and it
      // asks again a moment later. Still no answer: it says so. The draft stays in the box, Reload and try again asks once more.
      if (attempt < (adopt ? RELOAD_REREADS : CODE_REREADS)) {
        window.setTimeout(() => {
          if (!disposed && codeSession === current && current.phase === 'ready' && !current.busy) void readCode(current, keep, adopt || current.reloading, attempt + 1, mine);
        }, CODE_REREAD_MS);
        return;
      }
      // Still no answer (the write moved the part from under the point that was pressed): the drafts are proven from the files
      // alone, with the part as the frame last named it, found in the screen file as it is now.
      const fromFile = await partFromFile(current);
      if (disposed || codeSession !== current || mine !== current.readSeq) return;
      if (fromFile !== null) answer = { ok: true, part: fromFile };
    }
    if (!answer.ok && keep && current.phase === 'ready') {
      // Not even the file has the part: nothing can be proven, so every draft is stale (Save off) and stays in the box. Pressing
      // the part again reads it at its new point (`codeFor`), which proves each draft or leaves it for Reload and try again.
      current.reloading = false;
      current.stale = new Set(current.typed.keys());
      current.refusal = { text: CODE_COPY.noAnswer, stale: true, line: null };
      paintRead(current);
      syncCodePreview(current);
      return;
    }
    if (!answer.ok) {
      current.reloading = false;
      current.phase = 'failed';
      current.failed = answer.sentence;
      paintRead(current);
      return;
    }
    const { part } = answer;
    const files = new Map<string, FileRead>();
    await Promise.all(
      filesToRead(part.report).map(async (file) => {
        files.set(file, await readFile(file));
      }),
    );
    if (disposed || codeSession !== current || mine !== current.readSeq) return;
    const was = activePiece(current)?.text ?? null;
    const fresh = piecesOf({
      report: part.report,
      screen: { rel: canvas ? `screens/${current.pick.screen ?? ''}.html` : 'index.html', title: screenTitle(current.pick.screen), read: { ok: true, text: part.source.text, sha256: part.source.sha256 } },
      own: { decls: part.check.own.map((decl) => ({ prop: decl.prop, value: decl.value })), blocked: part.check.styleBlocked },
      files,
      locked: lockedPart(current.pick.screen, part),
      readOnly: off(),
    });
    const take = adopt || current.reloading;
    let dropped = false;
    if (keep && current.typedFor.size > 0) {
      const plan = reconcileDrafts({ drafts: current.typedFor, after: fresh });
      if (plan.stale.length > 0 && !take) {
        // Not proven: keep the file as it was (Save is refused), say the file changed, wait for Reload and try again.
        current.stale = new Set(plan.stale);
        if (current.refusal?.stale === true) current.refusal = null;
        current.reloading = false;
        paintRead(current);
        syncCodePreview(current);
        return;
      }
      if (plan.stale.length > 0) {
        dropped = true;
        giveBack(current, plan.stale, 'changed');
      }
      const typed = new Map(current.typed);
      const typedFor = new Map(current.typedFor);
      for (const move of plan.moves) {
        current.typed.delete(move.from);
        current.typedFor.delete(move.from);
      }
      for (const move of plan.moves) {
        const text = typed.get(move.from);
        const identity = typedFor.get(move.from);
        if (text !== undefined) current.typed.set(move.to, text);
        if (identity !== undefined) current.typedFor.set(move.to, identity);
        if (current.activeId === move.from) current.activeId = move.to;
      }
    }
    // The file as read now is the panel's: a "file changed" or "didn't answer" from before no longer holds.
    current.stale.clear();
    if (current.refusal?.stale === true) current.refusal = null;
    current.reloading = false;
    current.part = part;
    current.files = files;
    current.pieces = fresh;
    if (!keep) {
      current.typed.clear();
      current.typedFor.clear();
    }
    if (!current.pieces.some((piece) => piece.id === current.activeId)) current.activeId = 'own';
    current.phase = 'ready';
    // The box takes the file's text when nothing is typed and the file changed under it (an Undo, the agent's rewrite): left alone,
    // it would show the old text, and the next keystroke and Save would write that over the new one. A draft let go always resets it.
    if (dropped || boxResets({ keep, hasDraft: current.typed.has(current.activeId), before: was, after: activePiece(current)?.text ?? null })) {
      current.resetKey += 1;
      current.saved = false;
    }
    paintRead(current);
    syncCodePreview(current);
  };

  const beginCode = (pick: WallPick): void => {
    const was = codeSession;
    if (was !== null) {
      wall.previewStyle(was.pick, null);
      // Words typed for the part that was open are not lost without a word: they go to the "Your text" box.
      giveBack(was, [...was.typed.keys()], 'otherPart');
    }
    const current: CodeSession = { pick, phase: 'loading', part: null, failed: null, files: new Map(), pieces: [], activeId: 'own', typed: new Map(), typedFor: new Map(), stale: new Set(), resetKey: 0, busy: false, saving: false, reloading: false, readSeq: 0, refusal: null, saved: false };
    codeSession = current;
    paintCode();
    void readCode(current, false);
  };

  /**
   * The Code panel for a pick. The same part pressed again keeps its session and its drafts: the panel takes the new point (the
   * part may have moved under the agent's write, which is why the design stopped answering) and reads the files again, which
   * proves each draft or makes it stale. Another part starts afresh, and words typed for the last one go to "Your text".
   */
  const codeFor = (pick: WallPick): void => {
    const current = codeSession;
    if (current === null || current.phase !== 'ready' || current.pick.selection.key !== pick.selection.key) {
      beginCode(pick);
      return;
    }
    if (current.pick === pick) {
      paintCode();
      syncCodePreview(current);
      return;
    }
    wall.previewStyle(current.pick, null);
    current.pick = pick;
    paintCode();
    if (!current.busy) void readCode(current, true, current.reloading);
  };

  const onCodeText = (text: string): void => {
    const current = codeSession;
    const piece = current === null ? undefined : activePiece(current);
    if (current === null || piece === undefined) return;
    if (!current.typedFor.has(piece.id)) current.typedFor.set(piece.id, piece.identity ?? '');
    current.typed.set(piece.id, text);
    if (current.refusal?.stale !== true) current.refusal = null;
    current.saved = false;
    syncCodePreview(current);
    paintCode();
  };

  const saveCode = async (): Promise<void> => {
    const current = codeSession;
    const piece = current === null ? undefined : activePiece(current);
    if (current === null || piece === undefined || current.part === null || current.busy || piece.where === null || current.stale.size > 0) return;
    const text = textOf(current, piece);
    const check = checkText(text, piece.text, baseDirOf(piece));
    if (!check.ok || check.same || !piece.editable || off() !== null) return;
    current.busy = true;
    current.saving = true;
    current.refusal = null;
    paintCode();
    try {
      const response = await store.applyEdit(slug, saveRequestOf({ screen: current.pick.screen, base: current.part.check.base, target: current.part.report.target, where: piece.where, text }));
      if (disposed) return;
      saved(response);
      current.typed.delete(piece.id);
      current.typedFor.delete(piece.id);
      current.saved = true;
      wall.previewStyle(current.pick, null);
      current.busy = false;
      // The box is set from the file only once it has been read again: a repaint in between would put the old text in it.
      await readCode(current, true);
      // The board's own copy of the stylesheet catches up a moment after the write; until it does the rule can't be matched
      // to the file (its declarations differ), so the file is read again a few times, quietly, until the rule is the one saved.
      for (let attempt = 0; attempt < SAVE_REREADS && !disposed && codeSession === current; attempt += 1) {
        const now = activePiece(current);
        if (now !== undefined && now.editable) break;
        await new Promise<void>((resolve) => window.setTimeout(resolve, SAVE_REREAD_MS));
        if (disposed || codeSession !== current || current.typed.size > 0) break;
        await readCode(current, true);
      }
      // Words typed while the file was read again are the user's: the box and the note leave them alone.
      if (current.typed.size === 0) current.saved = true;
      paintCode();
    } catch (error) {
      if (disposed || codeSession !== current) return;
      current.busy = false;
      current.saving = false;
      current.refusal = codeRefusalOf(describeError(error));
      paintCode();
    }
  };

  /** Reload and try again: read the file again; a draft that can't be proven is given back in "Your text", never re-attached. */
  const reloadCode = (): void => {
    const current = codeSession;
    if (current === null || current.reloading) return;
    current.reloading = true;
    paintCode();
    void readCode(current, true, true);
  };

  const revertCode = (): void => {
    const current = codeSession;
    const piece = current === null ? undefined : activePiece(current);
    if (current === null || piece === undefined) return;
    // Under "This file changed" the box shows the file as it was: Revert reads it again, so the box shows the rule as it is now.
    const outOfDate = current.stale.size > 0 || current.refusal?.stale === true;
    current.typed.delete(piece.id);
    current.typedFor.delete(piece.id);
    current.stale.delete(piece.id);
    current.refusal = null;
    current.resetKey += 1;
    syncCodePreview(current);
    if (outOfDate) reloadCode();
    else paintCode();
  };

  const copyLeftover = async (): Promise<void> => {
    const text = leftover?.text;
    if (text === undefined) return;
    leftoverNote = (await host.writeClipboard(text)) ? LEFTOVER_COPY.copied : LEFTOVER_COPY.copyFailed;
    if (!disposed) paintCode();
  };

  const dismissLeftover = (): void => {
    leftover = null;
    leftoverNote = null;
    paintCode();
    panel?.code.focus();
  };

  // ---------------------------------------------------------------- Crop

  let crop: CropTool | null = null;
  let cropOf: { pick: WallPick; part: Part; busy: boolean } | null = null;

  const placeCrop = (): void => {
    const open = cropOf;
    if (open === null || crop === null || !crop.isOpen()) return;
    const box = wall.pickBox(open.pick);
    const { rect } = open.pick.element;
    crop.follow({ x: rect.x - open.pick.board.scroll.x, y: rect.y - open.pick.board.scroll.y, w: rect.w, h: rect.h }, box);
  };

  const closeCrop = (apply: boolean): void => {
    const open = cropOf;
    cropOf = null;
    crop?.close();
    if (open !== null) wall.previewStyle(open.pick, null);
    if (apply) wall.focus();
  };

  const openCrop = async (pick: WallPick): Promise<void> => {
    const refusal = off();
    if (refusal !== null) {
      notice.failed('Couldn’t crop', refusal);
      return;
    }
    const read = await readPart(wall, slug, pick);
    if (disposed) return;
    if (!read.ok) {
      notice.failed('Couldn’t crop', read.sentence);
      return;
    }
    const tag = read.part.report.target.steps.at(-1)?.tag ?? '';
    if (mediaTargetOf(tag, null) === null) {
      notice.failed('Couldn’t crop', MEDIA_COPY.notMedia);
      return;
    }
    if (lockedPart(pick.screen, read.part)) {
      notice.failed('Couldn’t crop', MEDIA_COPY.locked);
      return;
    }
    crop ??= createCropTool({
      overlay: wall.overlay,
      onChange: (value) => {
        const open = cropOf;
        if (open === null) return;
        wall.previewStyle(open.pick, cropPreview(value));
        crop?.setNote(null);
      },
      onApply: () => void applyCrop(),
      onCancel: () => closeCrop(true),
    });
    const objectPosition = new Map(read.part.report.computed).get('object-position') ?? null;
    cropOf = { pick, part: read.part, busy: false };
    wall.closeEmptyCard();
    crop.open(pick.board, pick.element.rect, startFocus(objectPosition));
    crop.setApply({ disabled: false, busy: false, reason: null });
    placeCrop();
    crop.focus();
    wall.previewStyle(pick, cropPreview(crop.crop()));
  };

  const applyCrop = async (): Promise<void> => {
    const open = cropOf;
    if (open === null || crop === null || open.busy) return;
    open.busy = true;
    crop.setApply({ disabled: true, busy: true, reason: null });
    const refusal = await media.crop(open.pick, crop.crop());
    if (disposed || cropOf !== open) return;
    open.busy = false;
    if (refusal !== null) {
      crop.setApply({ disabled: false, busy: false, reason: null });
      crop.setNote(refusal.text);
      return;
    }
    closeCrop(true);
  };

  const offMovedCrop = wall.onMoved(placeCrop);

  // ---------------------------------------------------------------- the drawer

  const registerDrawer = ctx.drawers.register('layers', (sheet) => {
    const layers = mountLayersPanel({
      onFilter: (text) => {
        filter = text;
        paintLayers();
      },
      onScreen: (id) => {
        screenId = id;
        tree = null;
        selected = [];
        void loadTree(false);
      },
      onToggle: toggleCollapse,
      onSelect: (row, how) => void selectRow(row, how),
      onHover: (row) => outline(boardOfScreen(), row?.selector ?? null),
      onLock: (row) => void setLock(row),
      onHide: (row) => void toggleHide(row),
      onAction: (action) => void runAction(action),
      onRetry: () => void loadTree(false),
    });
    const code = mountCodePanel({
      onPiece: (id) => {
        const current = codeSession;
        if (current === null) return;
        current.activeId = id;
        if (current.refusal?.stale !== true) current.refusal = null;
        current.resetKey += 1;
        syncCodePreview(current);
        paintCode();
      },
      onText: onCodeText,
      onSave: () => void saveCode(),
      onRevert: revertCode,
      onRetry: () => {
        if (codeSession !== null) beginCode(codeSession.pick);
      },
      onReload: reloadCode,
      onCopyLeftover: () => void copyLeftover(),
      onDismissLeftover: dismissLeftover,
    });
    const tabsHost = h('div', { class: 'dc-layers-tabs' });
    const tabs = mountTabs(tabsHost, {
      items: [
        { id: 'layers', label: 'Layers' },
        { id: 'code', label: 'Code' },
      ],
      activeId: tab,
      onChange: (id) => setTab(id === 'code' ? 'code' : 'layers'),
    });
    const paneLayers = h('div', { class: 'dc-layers-pane', role: 'tabpanel', 'aria-label': 'Layers' }, layers.el);
    const paneCode = h('div', { class: 'dc-layers-pane', role: 'tabpanel', 'aria-label': 'Code' }, code.el);
    sheet.body.append(h('div', { class: 'dc-layers-sheet' }, tabsHost, paneLayers, paneCode));
    const setTab = (next: LayersTab): void => {
      tab = next;
      tabs.update({ activeId: next });
      paneLayers.hidden = next !== 'layers';
      paneCode.hidden = next !== 'code';
      sheet.setTitle(next === 'code' ? 'Code' : 'Layers');
      if (next === 'code') {
        if (lastPick !== null) codeFor(lastPick);
        else paintCode();
      } else if (codeSession !== null) wall.previewStyle(codeSession.pick, null);
    };
    panel = { layers, code, setTab };
    setTab(tab);
    paintLayers();
    paintCode();
    void loadTree(false);
    return {
      dispose: () => {
        tabs.dispose();
        layers.dispose();
        code.dispose();
        panel = null;
        window.clearTimeout(reloadTimer);
        clearHidden();
        if (codeSession !== null) {
          wall.previewStyle(codeSession.pick, null);
          // Closing the drawer with words typed: they wait in "Your text" for the next time it opens.
          giveBack(codeSession, [...codeSession.typed.keys()], 'otherPart');
        }
        codeSession = null;
        outline(boardOfScreen(), null);
        layersNote = null;
      },
    };
  });

  const open = (next: LayersTab, pick?: WallPick | null): void => {
    if (pick !== undefined && pick !== null) {
      lastPick = pick;
      if (canvas && pick.screen !== null && pick.screen !== screenId) {
        screenId = pick.screen;
        tree = null;
      }
    }
    tab = next;
    if (!isOpen()) ctx.drawers.toggle('layers');
    if (!isOpen()) return;
    panel?.setTab(next);
    if (next === 'code' && lastPick !== null) codeFor(lastPick);
    if (tree === null || tree.screen !== screenId) void loadTree(false);
    window.setTimeout(() => (next === 'layers' ? panel?.layers.focus() : panel?.code.focus()), 0);
  };

  /** On the rail the list is a sheet over the lower half of the board, where the upload tile and the crop bar would be hidden: it closes first. */
  const clearSheet = (): void => {
    if (ctx.drawers.isBottomSheet() && isOpen()) ctx.drawers.toggle('layers');
  };

  const replaceLabel = (pick: WallPick): string | null => {
    if (phone) return null;
    const target = mediaTargetOf(pick.element.tag, null);
    return target === null ? null : replaceLabelOf(target);
  };

  // The Layers button. The full-screen page: the toolbar. A canvas on the rail: the Wall row, which has room for the word. A single-page
  // design on the rail shares its row with the mode controls (there is no Wall row and no zoom there), and at 320 px that row has room
  // for the icon only: the word stays as aria-label and tooltip. A phone's rows have no room at all: Layers is in its ⋯ menu.
  const inWallRow = ctx.surface !== 'page' && !ctx.isPage && !phone;
  const layersButton = btn({ label: LAYERS_COPY.title, variant: 'outline', size: ctx.surface === 'page' ? 'sm' : 'xs', icon: 'layers', title: LAYERS_COPY.title, pressed: false, onClick: () => ctx.drawers.toggle('layers') });
  layersButton.el.classList.add('dc-layers-button');
  layersButton.el.setAttribute('aria-label', LAYERS_COPY.title);
  if (ctx.surface === 'page' && !phone) ctx.slots.referencesSlot.append(layersButton.el);
  else if (inWallRow) ctx.slots.railRowSlot.append(layersButton.el);
  else if (!phone) {
    layersButton.el.dataset.iconly = 'true';
    ctx.slots.railTools.append(layersButton.el);
  }
  const offDrawer = ctx.drawers.onChange(() => layersButton.set({ pressed: isOpen() }));

  seams.set(wall, {
    open,
    replaceLabel,
    replace: (pick) => {
      clearSheet();
      media.choose(pick);
    },
    crop: (pick) => {
      clearSheet();
      void openCrop(pick);
    },
    off,
    isLocked: async (pick) => {
      const read = await readPart(wall, slug, pick);
      return read.ok && lockedPart(pick.screen, read.part);
    },
  });

  // ---------------------------------------------------------------- wall and view events

  // A press on the board: the row of that part is selected in the tree (found by the frame's own report of the part's path).
  const offPick = wall.onPick((pick) => {
    lastPick = pick;
    if (hiddenPick !== null && hiddenPick.selection.key !== pick.selection.key) {
      clearHidden();
    }
    // A double-click on a picture or video opens Crop (Edit text can't take it).
    if (pick.purpose === 'edit' && mediaTargetOf(pick.element.tag, null) !== null && off() === null) {
      void openCrop(pick);
      return;
    }
    if (cropOf !== null && cropOf.pick.selection.key !== pick.selection.key) closeCrop(false);
    if (!isOpen()) return;
    if (canvas && pick.screen !== null && pick.screen !== screenId) {
      screenId = pick.screen;
      tree = null;
      void loadTree(false);
    }
    if (tab === 'code') codeFor(pick);
    void (async () => {
      const answer = await wall.inspectPick(pick);
      if (disposed || answer.kind !== 'report') return;
      const selector = targetSelector(answer.report.target);
      const row = selector === null ? undefined : rowBySelector(selector);
      if (selector === null || row === undefined) {
        // Nothing in the file is at that path: a script made it or moved it.
        selected = [];
        layersNote = { text: LAYERS_COPY.scriptMade, tone: 'warning' };
        paintLayers();
        return;
      }
      // Open the way to the row, drop a filter that hides it, and bring it into view.
      for (const index of ancestorsOf(rowsOf(), row.index)) {
        const parent = rowsOf().find((one) => one.index === index);
        if (parent?.selector != null) collapsed.delete(parent.selector);
      }
      if (filter !== '' && !shownRows().some((entry) => entry.row.selector === selector)) filter = '';
      selected = [selector];
      anchor = selector;
      layersNote = null;
      paintLayers();
      panel?.layers.reveal(selector);
    })();
  });
  const offReady = wall.onFrameReady(() => scheduleReload());
  const offDetail = ctx.onDetail(() => {
    if (isOpen()) {
      scheduleReload();
      paintLayers();
    }
  });
  const offViewing = ctx.onViewing(() => {
    paintLayers();
    paintCode();
  });
  const offSelection = wall.onSelection((event) => {
    if (event.type === 'cleared' && cropOf === null) outline(boardOfScreen(), null);
  });
  const watcher = buildActivityFor(wall);
  const offWatch = watcher?.subscribe(() => {
    paintLayers();
    paintCode();
  });

  return () => {
    disposed = true;
    if (seams.get(wall)?.open === open) seams.delete(wall);
    window.clearTimeout(reloadTimer);
    offPick();
    offReady();
    offDetail();
    offViewing();
    offSelection();
    offMovedCrop();
    offWatch?.();
    offDrawer();
    layersButton.el.remove();
    registerDrawer();
    clearHidden();
    if (codeSession !== null) wall.previewStyle(codeSession.pick, null);
    crop?.dispose();
    crop = null;
    media.dispose();
    notice.dispose();
  };
};
