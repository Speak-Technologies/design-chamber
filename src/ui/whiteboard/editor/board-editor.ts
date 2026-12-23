// The board editor (WP-W1-E glue): one open whiteboard, put together from the parts the other slices built. The doc
// (src/guest/whiteboard/doc.ts) holds the board, the save loop, undo and the notices; the board view draws the page;
// the tools and the mind map controller make the changes; the chrome shows the toolbar, pages, notices and pins; the
// a11y tree mirrors the page for screen readers. This file only connects them, adds the bar above (Back, title,
// Versions, Continue in chat), the ask bar below, the keys the view leaves to the editor (undo, redo, copy, cut,
// paste) and the screen shown when there is no board to draw.
//
// Every change goes through `doc.apply` as one undo step. Nothing here reads or writes a file. Titles, item text and
// reasons are agent-written data: they reach the DOM through `textContent` (`h` children) only.

import type { KnownArtifactSummary } from '../../../shared/api.ts';
import { BOARD_ITEMS_MAX } from '../../../shared/limits.ts';
import { BLANK_TEMPLATE_ID, countFragmentItems, type BoardTemplate } from '../../../shared/board/templates/index.ts';
import type { BoardFile, BoardGrid, BoardItem, BoardOp, BoardPage, BoardWidgetKind } from '../../../shared/board/schema.ts';
import { revealIds } from '../../../shared/board/visible.ts';
import { runsToPlain } from '../../../shared/board/rich-text.ts';
import type { JsonValue } from '../../../shared/types.ts';
import { freeEndOps } from '../../model/board/tools/item-ops.ts';
import { BOARD_DUPLICATE_OFFSET, boardRoomSentence, copyItems, createClipboardMemory, pasteItems, pasteText, readPaste, removeOps, writeCopy, type ClipboardPort, type PastePlace } from '../../../guest/whiteboard/clipboard.ts';
import { openBoardDoc, type BoardDoc, type BoardDocState, type DocDraftStore } from '../../../guest/whiteboard/doc.ts';
import type { TypedWords } from '../../../guest/whiteboard/draft.ts';
import { createBoardCommentsClient } from '../../../guest/whiteboard/board-comments-client.ts';
import { openInRail, type ItemLink } from '../../../guest/flows.ts';
import { createPartOpener, partOpenNotice } from '../../../guest/open-part.ts';
import { toast } from '../../components/actions.ts';
import { createAskBar } from '../../components/ask-bar.ts';
import { createScope, errorText, h } from '../../components/dom.ts';
import { mountDrawerDock, type DrawerSize } from '../../components/drawer-dock.ts';
import { attachMenu, btn, confirmDialog, iconBtn, openMenu, openSheet, type SheetHandle } from '../../components/kit.ts';
import { createNotices } from '../../components/notices.ts';
import { createRestoreFlow } from '../../components/restore-flow.ts';
import { mountVersions, type VersionsHandle } from '../../components/versions-drawer.ts';
import { client, feed, flows, guestHost, host as hostCalls, store } from '../../guest.ts';
import { mountOrganise, type Organise } from '../organise.ts';
import { askResultText } from '../../model/ask-bar-model.ts';
import { openHelp } from '../../model/device-model.ts';
import { drawSummary } from '../../model/board/draw-model.ts';
import { isMacPlatform } from '../../model/board/keys.ts';
import { isMenuShape } from '../../model/board/shapes-menu-model.ts';
import { mountA11yTree } from '../a11y-tree.ts';
import { initialChromeState, mountBoardChrome } from '../chrome/chrome.ts';
import { mountItemControls } from './item-controls.ts';
import { changeable } from '../chrome/format-model.ts';
import { palettesFor } from '../chrome/palettes.ts';
import type { ChromeActions, ChromeNotice, ChromeState } from '../chrome/port.ts';
import { viewActions, viewPinHost } from '../chrome/view-adapter.ts';
import { isTyping } from '../input/pointer-input.ts';
import { createBoardView } from '../render/board-surface.ts';
import { createBoardScene } from '../render/board-scene.ts';
import { createWidgets, type Widgets } from '../widgets/widgets.ts';
import type { BoardOpLabel, BoardView } from '../render/board-view-types.ts';
import { createBoardTools, type BoardTools } from '../tools/board-tools.ts';
import { createInsertTool, type InsertTool } from '../tools/insert.ts';
import { createDiagramPaste } from '../diagram-paste.ts';
import { TEXT_CUT } from '../../model/board/diagram-paste.ts';
import { createDataParts, type DataParts } from '../media/data-parts.ts';
import { createMediaLayer, type MediaLayer } from '../media-layer.ts';
import { openBoardExportSheet } from '../export-sheet.ts';
import { mountExportNotices } from '../../export/export-notices.ts';
import { mountBoardPresent, type BoardPresent } from '../present.ts';
import { createTemplatesStrip, openTemplatePicker } from '../templates-strip.ts';
import { mountBoardWatch, type BoardWatch } from '../watch.ts';
import { fitBoardBox } from '../../model/board/camera.ts';
import { leftUploadsSentence } from '../../model/board/media/insert-plan.ts';
import { createCropController, type CropController } from '../media/crop.ts';
import { notBroughtSentence, pasteChoice, retargetMedia } from '../../model/board/media/paste-plan.ts';
import type { KeptWords } from '../text-editor/text-editor.ts';
import type { ItemContext } from '../../types/registry.ts';
import { mountBoardCommentsUi, type BoardComments } from './board-comments.ts';
import { commentNotes, commentsButtonLabel, commentsIconLabel, openCount } from './board-comments-model.ts';
import { boardCommentsClient } from './board-comments-port.ts';
import { railDocksDrawers } from '../../model/surface-model.ts';
import {
  addPageOps,
  boardAskChip,
  boardCount,
  boardAskTarget,
  boardLayoutOf,
  boardTaken,
  chromeModeOf,
  deletePageOps,
  editorKeyAction,
  fixAskText,
  LEAVE_UNSAVED_SENTENCE,
  movePageOps,
  OPEN_IN_PAGE_SENTENCE,
  pageAfterDelete,
  pageById,
  pageEntries,
  pickPage,
  LEAVE_WORDS_SENTENCE,
  PUT_BACK_OVERFLOW_SENTENCE,
  capRefusal,
  putBackAllSentence,
  madeOnly,
  madeTopicOnly,
  namesNewTopic,
  putBackDroppedSentence,
  putBackFailedSentence,
  putBackOnLeaveSentence,
  putBackPlan,
  putBackSentence,
  putBackTopicPlan,
  withoutNotice,
  withRemoved,
  withSentence,
  type PutBackPlan,
  type TopicWas,
  removedItemLabel,
  renamePageOps,
  stateScreenOf,
  stylePatchOf,
  type ScreenAction,
} from './editor-model.ts';

/** `parts`: what the editor is made of, for the visual harness's scenario (never read by the app). */
export type BoardEditorHandle = { dispose: () => void; beforeLeave: () => Promise<boolean>; startPresent: () => void; parts: { view: BoardView; tools: BoardTools; doc: BoardDoc; media: MediaLayer; insert: InsertTool; crop: CropController } };

/** How long leaving waits for the last save before it goes anyway (the unsaved changes stay in the draft). */
const LEAVE_WAIT_MS = 4000;
/** How far behind the typing its copy in the draft may be: what a frame taken away can lose. */
const KEEP_TYPED_MS = 500;
/** A sentence of the editor's own (a refused paste, a cap) stays this long. */
const SAY_MS = 8000;
/** A double click on a template card: its second press must not open what the first one added. */
const DOUBLE_PRESS_MS = 500;

/** On the rail and the phone, typing starts at this zoom or closer (50%), so the words can be read. */
const TYPING_SCALE_MIN = 0.5;
/** How long the camera rests before the screen-reader mirror follows it. */
const CAMERA_REST_MS = 160;

const OP_WORDS: Readonly<Record<BoardOpLabel, string>> = { move: 'Move', resize: 'Resize', rotate: 'Rotate', nudge: 'Move' };

const gridOf = (board: BoardFile | null): BoardGrid => {
  const grid = board?.settings?.grid;
  return grid === 'dots' || grid === 'lines' || grid === 'none' ? grid : 'dots';
};

/** The host's extension storage for words not saved yet: the doc's drafts and the comment cards' (the host caps a value at 64 KiB). */
export const hostDrafts = (): DocDraftStore => {
  const storage = guestHost.client.storage;
  return {
    get: (key) => storage.get(key),
    // Safe: the doc stores plain JSON drafts (draft.ts encodes them); the host refuses anything else.
    set: (key, value) => storage.set(key, value as JsonValue),
    delete: (key) => storage.delete(key),
    keys: () => storage.keys(),
  };
};

const summaryOf = (slug: string): KnownArtifactSummary | null => {
  const found = store.getState().designs.data?.artifacts?.find((item) => item.slug === slug);
  return found === undefined || found.type === 'unknown' ? null : found;
};

/** The narrowest editor that takes the Comments panel (360 px), the Layers list (280 px) and a board between them. */
const BOTH_PANELS_MIN_PX = 1200;

export const mountBoardEditor = (ctx: ItemContext, root: HTMLElement): BoardEditorHandle => {
  const { slug } = ctx;
  const layout = boardLayoutOf(ctx.surface, ctx.device);
  const mode = chromeModeOf(layout, ctx.mode);
  const compact = layout !== 'page';
  /** The rail of a computer or tablet: its drawers dock under the board, as the canvas's do. */
  const fullRail = railDocksDrawers(ctx.device.form, ctx.surface);
  const scope = createScope();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let cameraRest: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  /** Present, while it is on (WP-W6). */
  let presenting: BoardPresent | null = null;
  /** The view and the tools can call back while they are made, before the parts they call exist. */
  let started = false;
  const live = (): boolean => started && !disposed;

  /** Undefined while the list doesn't hold the board: unknown, not "no chat", so a send reads the saved link. */
  const link = (): ItemLink | undefined => {
    const summary = summaryOf(slug);
    return summary === null ? undefined : { sessionId: summary.sessionId, projectDirectory: summary.projectDirectory };
  };
  const titleNow = (): string => summaryOf(slug)?.title ?? slug;

  // ---------------------------------------------------------------- DOM
  const stage = h('div', { class: 'dc-wb-stage' });
  const screen = h('div', { class: 'dc-wb-screen', role: 'status', hidden: true });
  const dock = h('aside', { class: 'dc-dock', hidden: true });
  const notices = createNotices();
  notices.el.classList.add('dc-wb-frame-notices');
  const main = h('div', { class: 'dc-wb-frame-main' }, stage, dock);

  // ---------------------------------------------------------------- doc and view
  const doc: BoardDoc = openBoardDoc(client, slug, { changes: (listener) => feed.subscribe(listener), draft: mode === 'edit' ? hostDrafts() : null, typed: () => typedWords(), onForeign: (change) => watch?.foreign(change), keepMine: () => watch?.inTurn() === true });
  /** Watch the agent build: made once the view and the bars exist. */
  let watch: BoardWatch | null = null;
  /** The words in the open field (one at a time holds the focus): the text field, a table's cell, a checklist, a page's name. */
  const typedWords = (): TypedWords | null => {
    const board = doc.state().board;
    if (!live() || board === null) return null;
    const words = tools.editor.typed() ?? tools.table.typed() ?? widgets?.typed() ?? null;
    const name = words === null ? (chrome.typedName() ?? organise?.typedName() ?? null) : null;
    if (name === null) return words;
    // The board now is the board the field opened on, as far as names go: a page renamed by someone else closes the field.
    const ops = renamePageOps(board, name.id, name.title);
    return ops.length === 0 ? null : { ops, on: board };
  };

  let pageId: string | null = null;
  let shown: { page: BoardPage; readOnly: boolean; grid: BoardGrid } | null = null;
  let focused = false;
  let said: ChromeNotice[] = [];
  let saidSerial = 0;
  /** Comments on the board's items: a registered client (the visual harness's), else the service's own. */
  const commentsClient = boardCommentsClient() ?? createBoardCommentsClient(client, flows);
  /** Made once the view and the tools exist (below); null only while they are made. */
  let comments: BoardComments | null = null;
  /** The item open in the text editor, as the board last had it (the agent may remove it while the user types). */
  let editingWas: { page: string; item: BoardItem; index: number } | null = null;
  /**
   * The notices of items (and mind map topics) the agent removed while they were typed in, and how to put each back.
   * An entry holds words the user typed: it leaves only when it is put back or the user discards it.
   */
  type Waiting = { kind: 'item'; page: string; item: BoardItem; index: number; kept: KeptWords | undefined; words: string } | { kind: 'topic'; was: TopicWas };
  const putBacks = new Map<string, Waiting>();
  /** The timers of the passing sentences, by notice id (a sentence said again starts its time again). */
  const sayTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Leaving was held once for words that could not be put back; the next leave goes. */
  let leaveHeld = false;

  const readOnlyIn = (state: BoardDocState): boolean => mode === 'view' || state.phase !== 'ready' || state.readOnlyReason !== null;

  /**
   * One sentence of the editor's own in the notices band, gone after a while or when dismissed. `key`: a sentence
   * said again under the same key takes the place of the last one (a failure that repeats is said once).
   */
  const say = (text: string, tone: 'info' | 'warning', key?: string): void => {
    saidSerial += 1;
    const notice: ChromeNotice = { kind: 'info', id: key ?? `editor-${saidSerial}`, text, tone };
    said = withSentence(said, notice);
    const before = sayTimers.get(notice.id);
    if (before !== undefined) {
      clearTimeout(before);
      timers.delete(before);
    }
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (sayTimers.get(notice.id) === timer) sayTimers.delete(notice.id);
      said = withoutNotice(said, notice.id);
      paintChrome();
    }, SAY_MS);
    timers.add(timer);
    sayTimers.set(notice.id, timer);
    paintChrome();
  };

  /** The sentences about files brought here before: the next files speak for themselves. */
  const forgetFileSentences = (): void => {
    const old = said.filter((each) => each.id.startsWith('drop-') || each.id.startsWith('diagram-paste'));
    if (old.length === 0) return;
    for (const each of old) said = withoutNotice(said, each.id);
    paintChrome();
  };

  const forgetSaid = (id: string): void => {
    said = withoutNotice(said, id);
    putBacks.delete(id);
    if (putBacks.size === 0) leaveHeld = false;
    paintChrome();
  };

  /**
   * The button pressed in a notice went with it: the keyboard goes back to the board, not to the page body (KI-100).
   * Never taken from somewhere else (the ask bar, an open field).
   */
  const settleFocus = (): void => {
    const active = view.element.ownerDocument.activeElement;
    if (active === null || active === view.element.ownerDocument.body || !active.isConnected) view.element.focus({ preventScroll: true });
  };

  const waitingLabel = (entry: Waiting): string => (entry.kind === 'topic' ? 'topic' : removedItemLabel(entry.item.type));

  /**
   * Put a waiting item or topic back with what was typed in it, as one undo step; never over what the agent has done
   * since. A failure carries its sentence, and the entry is left as it is.
   */
  const tryPutBack = (entry: Waiting): { ok: true; plan: Extract<PutBackPlan, { ok: true }>; board: BoardFile | null } | { ok: false; message: string } => {
    const label = waitingLabel(entry);
    if (readOnlyIn(doc.state())) return { ok: false, message: putBackFailedSentence(label) };
    const board = doc.state().board;
    const plan = entry.kind === 'topic' ? putBackTopicPlan(board, entry.was) : putBackPlan(board, pageId, entry, entry.kept);
    if (!plan.ok) return { ok: false, message: plan.message };
    const outcome = doc.apply(plan.ops, 'Put back');
    if (!outcome.ok) return { ok: false, message: outcome.message };
    // An op that cannot land is skipped, and the change is ok with nothing changed: that is a failure too.
    if (!outcome.changed) return { ok: false, message: putBackFailedSentence(label) };
    return { ok: true, plan, board };
  };

  /** A new "removed while you were editing" notice. Past the cap the oldest is put back for the user, or let go with a sentence. */
  const waitFor = (entry: Waiting): void => {
    saidSerial += 1;
    const noticeId = `editor-${saidSerial}`;
    putBacks.set(noticeId, entry);
    // New words: a leave is held once for them too, even if one was held before.
    leaveHeld = false;
    const words = entry.kind === 'topic' ? runsToPlain(entry.was.text) : entry.words;
    const next = withRemoved(said, { kind: 'removed-editing', id: noticeId, label: waitingLabel(entry), words });
    said = next.said;
    const oldest = next.over === null ? undefined : putBacks.get(next.over);
    if (next.over !== null && oldest !== undefined) {
      const back = tryPutBack(oldest);
      forgetSaid(next.over);
      say(back.ok ? PUT_BACK_OVERFLOW_SENTENCE : putBackDroppedSentence(waitingLabel(oldest)), back.ok ? 'info' : 'warning', 'editor-put-back-overflow');
    }
    paintChrome();
  };

  /**
   * What of the board shows past the bars floating over it, for a field that starts typing: the bars above the middle
   * cover the top, the ones below it the bottom. On the rail and the phone typing starts at 50% or closer.
   */
  const revealArea = (): { area: { w: number; h: number; top: number; right: number; bottom: number; left: number }; minScale: number } | null => {
    const host = view.element.getBoundingClientRect();
    if (host.width === 0 || host.height === 0) return null;
    const middle = host.top + host.height / 2;
    let top = 0;
    let bottom = 0;
    for (const el of stage.querySelectorAll<HTMLElement>('.dc-wb-top > *, .dc-wb-notices, .dc-wb-bottom > *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.right <= host.left || r.left >= host.right) continue;
      if (getComputedStyle(el).visibility === 'hidden') continue;
      if (r.bottom <= middle) top = Math.max(top, r.bottom - host.top);
      else if (r.top >= middle) bottom = Math.max(bottom, host.bottom - r.top);
    }
    return { area: { w: host.width, h: host.height, top, right: 0, bottom, left: 0 }, minScale: compact ? TYPING_SCALE_MIN : 0 };
  };

  /** Every edit of the user's goes here: an add past the board's cap is refused with the limit named, nothing changed. */
  const commit = (ops: BoardOp[], label: string): boolean => {
    if (ops.length === 0) return true;
    const full = capRefusal(doc.state().board, ops);
    if (full !== null) {
      say(full, 'warning', 'editor-board-full');
      return false;
    }
    const last = doc.lastStep();
    const outcome = doc.apply(ops, label, { join: last !== null && namesNewTopic(last.ops, ops) });
    if (!outcome.ok) say(outcome.message, 'warning');
    return outcome.ok;
  };

  let takenCache: { board: BoardFile | null; taken: (id: string) => boolean } | null = null;
  const taken = (id: string): boolean => {
    const board = doc.state().board;
    if (takenCache === null || takenCache.board !== board) takenCache = { board, taken: boardTaken(board) };
    return takenCache.taken(id);
  };

  // Pictures, video and uploads (W2): made before the view, which draws pictures from it.
  const media = createMediaLayer({ slug, client, doc: root.ownerDocument, coarse: ctx.device.coarse, phone: layout === 'phone', onTiles: () => paintChrome() });

  /** Counter, Checklist and Timer: made once the view exists, asked by its scene. */
  let widgets: Widgets | null = null;

  /** Parts of data pages: their pictures, how old the numbers are, and Open. Asked by the scene and the canvas. */
  const openPart = createPartOpener({ client, open: (target) => openInRail({ client, host: guestHost.client }, target, 'view') });
  const dataParts: DataParts = createDataParts({
    client,
    view: () => (started ? view : null),
    open: (ref) => {
      openPart(ref).then(
        (outcome) => {
          const notice = partOpenNotice(outcome, openHelp(ctx.device, false).notHere);
          if (notice !== null && live()) say(notice, 'info', 'data-part-open');
        },
        (error: unknown) => live() && say(`Couldn’t open that data page. ${errorText(error)}`, 'warning', 'data-part-open'),
      );
    },
    time: () => ({ locale: hostCalls.snapshot()?.locale ?? '', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });

  const view = createBoardView(stage, {
    media: { picture: (rel, px) => dataParts.picture(rel) ?? media.pictures.picture(rel, px), poster: (rel) => media.pictures.poster(rel) },
    scene: createBoardScene({ timer: (id) => widgets?.timer(id), part: (name) => dataParts.shown(name) }),
    onOps: (ops, label) => commit(ops, OP_WORDS[label]),
    onDelete: (ids) => tools.deleteItems(ids),
    onDuplicate: (ids, offset) => tools.duplicateItems(ids, offset),
    onActivate: (id, world) => {
      // Not the second press of a double click on a template card, which lands on what that card has just added.
      if (presenting !== null || performance.now() < activateFrom || dataParts.activate(view.item(id))) return;
      if (widgets?.activate(id, world) !== true) tools.activate(id, world);
    },
    onContextMenu: (at) => {
      if (live() && presenting === null) boardMenu(at);
    },
    onReach: (ids) => watch?.reach(ids),
    // Fit from the zoom control or the keys keeps what it shows clear of the floating bars.
    clearance: () => (presenting === null ? clearOfBars() : { top: 0, bottom: 0 }),
    onSelectionChange: () => {
      if (!live()) return;
      // Nothing is selected on a board being presented: a long press picks the item under the finger before it is asked.
      if (presenting !== null && view.selection().length > 0) {
        view.setSelection([]);
        return;
      }
      attachChip = true;
      tools.table.sync();
      paintSelection();
    },
    onSchemeChange: (scheme) => {
      if (!live()) return;
      chrome.update({ palettes: palettesFor(scheme) });
      templates.setScheme(scheme);
    },
    onCameraChange: (camera) => {
      if (!live()) return;
      chrome.update({ zoom: camera.scale });
      chrome.refreshPins();
      media.follow();
      tools.table.followCamera();
      crop.follow();
      organise?.follow();
      // The screen-reader mirror re-sorts every item by distance from the middle: once the view rests, not every frame.
      clearTimeout(cameraRest);
      cameraRest = setTimeout(() => live() && a11y.update(), CAMERA_REST_MS);
    },
  });

  const tools = createBoardTools({
    view,
    board: () => doc.state().board,
    commit,
    taken,
    gridOn: () => gridOf(doc.state().board) !== 'none',
    readOnly: () => readOnlyIn(doc.state()),
    popupHost: () => ctx.actions.host,
    // A table's cell and a colour change are said through the mirror's live region (made just below the tools).
    announce: (text) => {
      if (live()) a11y.announce(text);
    },
    onCrop: (id) => {
      if (live() && mode === 'edit') crop.open(id);
    },
    onToolChange: (tool, option) => {
      if (!live()) return;
      if (tool !== 'comment') comments?.stopTool();
      chrome.update({ tool, draw: tools.draw(), route: tools.route(), sticker: tools.sticker(), ...(tool === 'shape' && option !== 'connector' && option !== 'line' ? { shape: option } : {}), ...(tool === 'connector' && (option === 'connector' || option === 'line') ? { connector: option } : {}) });
    },
    onOtherTool: (tool) => {
      if (tool === 'comment' && live()) comments?.startTool();
    },
    onAsk: (prompt) => {
      if (!live()) return;
      if (prompt !== undefined) askBar.setText(prompt);
      askBar.focus();
    },
    reveal: () => revealArea(),
    onTyping: (on) => {
      if (live()) chrome.el.dataset.typing = String(on);
    },
    onEditorClose: (id, reason, kept, words) => {
      const was = editingWas;
      editingWas = null;
      if (reason !== 'removed' || id === null || !live()) return;
      if (was === null || was.item.id !== id) {
        say('The agent removed the item you were editing.', 'warning');
        return;
      }
      waitFor({ kind: 'item', ...was, kept, words: words ?? '' });
    },
    // A sticky just made and left with nothing typed goes again, as if it was never made (Redo brings it back).
    onBlankMade: (id) => {
      const last = doc.lastStep();
      if (last !== null && madeOnly(last.ops, id)) doc.undo();
    },
    onTopicGone: (was) => {
      if (live()) waitFor({ kind: 'topic', was });
    },
    // The same for a mind map topic just made with Tab or Enter (one undo step; Redo brings it back).
    onBlankTopic: (map, topic) => {
      const last = doc.lastStep();
      if (last === null || !madeTopicOnly(last.ops, map, topic)) return false;
      doc.undo();
      return true;
    },
    say,
    coarse: ctx.device.coarse,
    // The agent removed a table while a cell was typed in: the words wait in the same notice as an item's.
    onTableGone: (was, kept, words) => {
      if (live()) waitFor({ kind: 'item', ...was, kept, words });
    },
  });

  widgets = createWidgets({
    view,
    board: () => doc.state().board,
    slug,
    find: (id) => doc.state().board?.pages.flatMap((entry) => entry.items).find((item) => item.id === id),
    commit,
    readOnly: () => readOnlyIn(doc.state()),
    say,
    announce: (text) => {
      if (live()) a11y.announce(text);
    },
    popupHost: () => ctx.actions.host,
    // Safe: the timers are plain JSON numbers.
    storage: { get: (key) => hostCalls.storage.get(key), set: (key, value) => hostCalls.storage.set(key, value as unknown as JsonValue) },
    changed: () => {
      if (live()) paintSelection();
    },
  });
  media.bind({ view, commit, taken, readOnly: () => readOnlyIn(doc.state()), say });
  const crop = createCropController({ view, commit, readOnly: () => readOnlyIn(doc.state()), say, hold: (rel) => media.hold(rel), coarse: ctx.device.coarse });
  const insert = createInsertTool({ view, media, table: tools.table, diagrams: (files, at) => diagrams.files(files, at), readOnly: () => readOnlyIn(doc.state()), say, newFiles: forgetFileSentences, dropZone: stage });
  // Pasted, dropped and typed-in diagrams and outlines (W9).
  const diagrams = createDiagramPaste({
    view,
    stage,
    board: () => doc.state().board,
    pageId: () => pageId,
    readOnly: () => readOnlyIn(doc.state()),
    presenting: () => presenting !== null,
    commit,
    pointer: insert.pointer,
    bars: () => clearOfBars(),
    say,
    popupHost: () => ctx.actions.host,
    compact,
    coarse: ctx.device.coarse,
  });

  // ---------------------------------------------------------------- the board's own menu (right click, long press)
  /** Where the menu opens: a point on the board the menu hangs from; focus that lands on it goes back to the board. */
  const menuAnchor = h('span', { class: 'dc-wb-menu-anchor', tabindex: '-1', 'aria-label': 'Board menu' });
  menuAnchor.addEventListener('focus', () => view.element.focus({ preventScroll: true }));

  /** Right click (or a long press) on the empty board: Comment on an area. Items keep their own menus. */
  const boardMenu = (at: { screen: { x: number; y: number }; id: string | null }): void => {
    if (at.id !== null || readOnlyIn(doc.state())) return;
    menuAnchor.style.left = `${Math.round(at.screen.x)}px`;
    menuAnchor.style.top = `${Math.round(at.screen.y)}px`;
    openMenu(menuAnchor, [{ id: 'comment-area', label: 'Comment on an area…' }], (choice) => {
      if (choice !== 'comment-area') return;
      tools.setTool('comment');
      comments?.startArea();
    });
  };

  // ---------------------------------------------------------------- the chrome's actions
  const selectedItems = (): BoardItem[] => view.selection().map((id) => view.item(id)).filter((item): item is BoardItem => item !== undefined);

  const selectPage = (id: string): void => {
    if (id === pageId) return;
    pageId = id;
    sync(doc.state());
  };

  const noticeOf = (id: string): ChromeNotice | undefined => doc.state().notices.find((notice) => notice.id === id);

  /**
   * "The agent's changes are undone" is about the step its Undo made (the newest step when the notice came). When the
   * user's own Undo takes that step back, the agent's change is there again and the notice's Redo would mean nothing:
   * the notice goes with the step.
   */
  const undoneSteps = new Map<string, readonly BoardOp[]>();
  const noteUndone = (state: BoardDocState): void => {
    for (const id of [...undoneSteps.keys()]) if (!state.notices.some((notice) => notice.id === id)) undoneSteps.delete(id);
    const last = doc.lastStep();
    for (const notice of state.notices) if (notice.kind === 'agent-undone' && !undoneSteps.has(notice.id) && last !== null) undoneSteps.set(notice.id, last.ops);
  };
  const undoOnce = (): void => {
    const top = doc.lastStep();
    if (!doc.undo() || top === null) return;
    for (const [id, ops] of [...undoneSteps]) {
      if (ops !== top.ops) continue;
      undoneSteps.delete(id);
      doc.dismissNotice(id);
    }
  };

  const report = (outcome: { ok: true } | { ok: false; message: string }): void => {
    if (!outcome.ok) say(outcome.message, 'warning');
  };

  const parts = viewActions(view, (tool, option) => tools.setTool(tool, option === 'connector' || option === 'line' || isMenuShape(option) ? option : undefined));
  /** The organising parts (arrange, minimap, find, links, nested pages): made once the view and the chrome exist. */
  let organise: Organise | null = null;
  const actions: ChromeActions = {
    ...parts,
    extraControls: (items) => [...dataParts.controls(items), ...(widgets?.controls(items) ?? []), ...(organise?.controls(items) ?? []), ...tools.connect.controls(items)],
    say: (text) => say(text, 'info', 'editor-organise'),
    setTool: (tool, option) => tools.setTool(tool, option),
    setDraw: (patch) => {
      tools.setDraw(patch);
      chrome.update({ draw: tools.draw() });
      a11y.announce(drawSummary(tools.draw()));
    },
    setRoute: (route) => {
      tools.setRoute(route);
      chrome.update({ route: tools.route() });
    },
    pickSticker: (name) => {
      tools.pickSticker(name);
      chrome.update({ sticker: tools.sticker() });
    },
    swapShape: (choice) => {
      tools.swapShape(choice);
      chrome.update({ shape: tools.shape() });
    },
    undo: undoOnce,
    redo: () => void doc.redo(),
    selectPage,
    addPage: () => {
      const board = doc.state().board;
      const added = board === null ? null : addPageOps(board);
      if (added === null) {
        say('This board has as many pages as it can hold.', 'warning');
        return;
      }
      const outcome = doc.apply(added.ops, 'Add page');
      if (outcome.ok) selectPage(added.id);
      else say(outcome.message, 'warning');
    },
    renamePage: (id, title) => {
      const board = doc.state().board;
      if (board !== null) commit(renamePageOps(board, id, title), 'Rename page');
    },
    deletePage: (id) => {
      const board = doc.state().board;
      if (board === null) return;
      const next = pageAfterDelete(board, id);
      const ops = deletePageOps(board, id);
      if (ops.length === 0) return;
      const outcome = doc.apply(ops, 'Delete page');
      if (!outcome.ok) say(outcome.message, 'warning');
      else if (id === pageId && next !== null) selectPage(next);
    },
    movePage: (id, direction) => {
      const board = doc.state().board;
      if (board !== null) commit(movePageOps(board, id, direction), 'Move page');
    },
    applyOps: (ops, label) => {
      // A colour, size, font or alignment the tools can remember for the next item goes through them.
      const patch = stylePatchOf(ops);
      if (patch !== null) tools.applyStyle(patch);
      else commit(ops, label);
    },
    applyStyle: (patch) => tools.applyStyle(patch),
    editLabel: (id) => tools.edit(id),
    askAgent: () => askBar.focus(),
    toggleAsk: () => askBar.toggle(),
    openComment: (id) => {
      if (presenting === null) comments?.open(id);
    },
    retrySave: () => doc.retry(),
    showChange: (id) => {
      const change = doc.noticeChange(id);
      if (change === null) return;
      selectPage(change.pageId);
      view.setSelection(change.ids);
      if (change.ids.length > 0) view.fit('selection', clearOfBars());
    },
    undoAgentChange: (id) => report(doc.undoAgentChange(id)),
    useMine: (id, itemId) => report(doc.useMine(id, itemId)),
    putBack: (id) => {
      const entry = putBacks.get(id);
      if (entry === undefined) {
        report(doc.putBack(id));
        return;
      }
      const back = tryPutBack(entry);
      if (!back.ok) {
        // The notice and its words stay; the same failure again is said once.
        say(back.message, 'warning', `${id}-failed`);
        return;
      }
      forgetSaid(id);
      said = withoutNotice(said, `${id}-failed`);
      const where = putBackSentence(waitingLabel(entry), back.plan, pageById(back.board, back.plan.page)?.title ?? '');
      if (where !== null) say(where, 'info');
      else paintChrome();
      selectPage(back.plan.page);
      view.setSelection([back.plan.id]);
      settleFocus();
    },
    putBackAll: () => {
      let back = 0;
      let last: { page: string; id: string } | null = null;
      let failed: string | null = null;
      for (const [id, entry] of [...putBacks]) {
        const outcome = tryPutBack(entry);
        if (!outcome.ok) {
          failed ??= outcome.message;
          continue;
        }
        forgetSaid(id);
        said = withoutNotice(said, `${id}-failed`);
        back += 1;
        last = { page: outcome.plan.page, id: outcome.plan.id };
      }
      // One sentence for what went back, one for why the rest could not (said once, like a single Put it back).
      const done = putBackAllSentence(back, putBacks.size);
      if (done !== null) say(done, 'info');
      if (failed !== null) say(failed, 'warning', 'editor-put-back-all-failed');
      else said = withoutNotice(said, 'editor-put-back-all-failed');
      paintChrome();
      if (last !== null) {
        selectPage(last.page);
        view.setSelection([last.id]);
      }
      settleFocus();
    },
    discardAllTyped: () => {
      // The user's own choice to let every waiting word go, as Discard what I typed is for one.
      for (const id of [...putBacks.keys()]) {
        said = withoutNotice(said, `${id}-failed`);
        forgetSaid(id);
      }
      said = withoutNotice(said, 'editor-put-back-all-failed');
      paintChrome();
      settleFocus();
    },
    askToFix: (id) => {
      const notice = noticeOf(id);
      void askToFix(notice?.kind === 'broken-file' ? notice.reason : doc.state().message, notice?.kind === 'broken-file' ? notice.line : null);
    },
    restoreLastGood: () => restoreLastGood(),
    // Redo after Undo in an agent's notice: its changes come back as one step, and the keyboard is on the board.
    redoAgentChange: (id) => {
      report(doc.redoAgentChange(id));
      settleFocus();
    },
    // Touch: what Ctrl+D and the Delete key do, for the selection's items that can change.
    duplicateSelection: () => {
      const ids = changeable(selectedItems()).map((item) => item.id);
      if (ids.length > 0) tools.duplicateItems(ids, { dx: BOARD_DUPLICATE_OFFSET, dy: BOARD_DUPLICATE_OFFSET });
    },
    deleteSelection: () => {
      const ids = changeable(selectedItems()).map((item) => item.id);
      if (ids.length > 0) tools.deleteItems(ids);
    },
    focusBoard: () => view.element.focus({ preventScroll: true }),
    dismissNotice: (id) => {
      // For a removed-editing notice this is Discard what I typed: the user's own choice to let the words go.
      if (said.some((notice) => notice.id === id)) {
        said = withoutNotice(said, `${id}-failed`);
        forgetSaid(id);
        settleFocus();
      } else doc.dismissNotice(id);
    },
    ...(mode === 'view' ? { openInPage: () => toast('info', OPEN_IN_PAGE_SENTENCE) } : {}),
    ...(mode === 'edit' ? { placeEmoji: (char: string) => void tools.placeEmoji(char), insertMedia: () => insert.pick(), insertDiagram: () => diagrams.open(), insertWidget: (kind: BoardWidgetKind) => {
      const id = tools.placeWidget(kind);
      // A new checklist opens for its words.
      if (id !== null && kind === 'checklist') window.requestAnimationFrame(() => widgets?.editList(id));
    }, replaceMedia: (id: string) => insert.pickReplacement(id), cropMedia: (id: string) => crop.open(id), insertTemplate: () => pickTemplate() } : {}),
  };

  // ---------------------------------------------------------------- templates (WP-W6)
  /** A template goes on this board page at the middle of the view as one section, one undo step (Blank closes the strip). */
  const insertTemplate = (template: BoardTemplate): void => {
    if (template.id === BLANK_TEMPLATE_ID) {
      templates.close();
      view.element.focus({ preventScroll: true });
      return;
    }
    const board = doc.state().board;
    if (board === null || pageId === null || readOnlyIn(doc.state())) {
      say('This board can’t be changed right now, so the template wasn’t added.', 'warning');
      return;
    }
    const room = BOARD_ITEMS_MAX - boardCount(board);
    if (countFragmentItems(template.fragment.items) > room) {
      say(boardRoomSentence(room, 'added'), 'warning', 'editor-board-full');
      return;
    }
    const rect = view.element.getBoundingClientRect();
    const result = pasteItems(board, pageId, JSON.stringify(template.fragment), { at: view.toWorld({ x: rect.width / 2, y: rect.height / 2 }) });
    if (!result.ok) {
      say(result.message, 'warning');
      return;
    }
    const outcome = doc.apply(result.ops, 'Insert template');
    if (!outcome.ok) {
      say(outcome.message, 'warning');
      return;
    }
    const outer = result.ops.find((op) => op.op === 'add' && op.item.type === 'section' && op.item.in === undefined);
    if (outer?.op === 'add') showInserted(outer.item);
    activateFrom = performance.now() + DOUBLE_PRESS_MS;
    a11y.announce(`Added the ${template.title} template.`);
    view.element.focus({ preventScroll: true });
  };

  /** Items are not opened before this time (see `onActivate`). */
  let activateFrom = 0;

  /** Select the new section and bring the whole of it between the bars, when it does not fit there already. */
  const showInserted = (item: Readonly<Record<string, unknown>>): void => {
    const { id, x, y, w, h: height } = item;
    if (typeof id !== 'string') return;
    view.setSelection([id]);
    const shownIn = revealArea()?.area;
    if (shownIn === undefined || typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof height !== 'number') return;
    const from = view.toScreen({ x, y });
    const to = view.toScreen({ x: x + w, y: y + height });
    if (from.x >= 0 && from.y >= shownIn.top && to.x <= shownIn.w && to.y <= shownIn.h - shownIn.bottom) return;
    const camera = fitBoardBox({ x, y, w, h: height }, { width: shownIn.w, height: Math.max(80, shownIn.h - shownIn.top - shownIn.bottom) }, { padding: 16 });
    view.setCamera({ ...camera, y: camera.y + shownIn.top }, { animate: true });
  };

  /** The dialog this editor has open (the template picker or the export sheet): it goes when the board does. */
  let dialog: SheetHandle | null = null;
  const pickTemplate = (): void => {
    if (!readOnlyIn(doc.state())) dialog = openTemplatePicker({ host: ctx.actions.host, compact, scheme: view.scheme(), onPick: insertTemplate });
  };
  const templates = createTemplatesStrip({ scheme: view.scheme(), onPick: insertTemplate });

  /** The room the floating bars and notices take at the top and bottom of the board, so shown items are not under them. */
  const clearOfBars = (): { top: number; bottom: number } => {
    const board = view.element.getBoundingClientRect();
    const rects = (selector: string): DOMRect[] => [...chrome.el.querySelectorAll(selector)].map((node) => node.getBoundingClientRect()).filter((rect) => rect.height > 0);
    return {
      top: Math.max(0, ...rects('.dc-wb-top, .dc-wb-middle .dc-wb-notices').map((rect) => rect.bottom - board.top)),
      bottom: Math.max(0, ...rects('.dc-wb-bottom').map((rect) => board.bottom - rect.top)),
    };
  };

  const chrome = mountBoardChrome({
    actions,
    initial: { ...initialChromeState(layout, mode), palettes: palettesFor(view.scheme()) },
    pinLayer: view.domLayer,
    pinHost: viewPinHost(view),
    popupHost: ctx.actions.host,
    coarse: ctx.device.coarse,
    emptyExtra: templates,
  });
  stage.append(chrome.el, notices.el, screen, menuAnchor);
  const a11y = mountA11yTree(view, { mindmap: tools.mindmap, notes: () => commentNotes(comments?.comments() ?? [], pageId) });
  // F6 into the selected item's toolbar (its table buttons, then the format row), F2 Alt text, Enter on a picture Crop.
  const itemControls = mountItemControls({
    element: view.element,
    selected: selectedItems,
    // Not those of a bar that stepped aside (a mind map branch topic is picked): they cannot take focus.
    controls: () => [...tools.table.controls(), ...chrome.formatControls()].filter((button) => button.getClientRects().length > 0),
    tableMenu: () => tools.table.openMenu(),
    crop: () => (readOnlyIn(doc.state()) ? null : (id: string) => crop.open(id)),
    announce: (text) => a11y.announce(text),
    // While Connect to… waits for a pick, Enter and F6 belong to it.
    live: () => live() && !tools.connect.active(),
  });

  // Organising: arrange, minimap, find and replace, item links, nested pages (WP-W5). One port, see organise-host.ts.
  organise = mountOrganise({
    view,
    stage,
    layout,
    coarse: ctx.device.coarse,
    board: () => doc.state().board,
    pageId: () => pageId,
    selectPage,
    readOnly: () => readOnlyIn(doc.state()),
    commit,
    say,
    announce: (text) => a11y.announce(text),
    popupHost: () => ctx.actions.host,
    focusBoard: () => view.element.focus({ preventScroll: true }),
    historyKey: (event) => historyKey(event),
    makeRoom: () => {
      if (!roomForBoth()) commentsSheet?.close();
      if (fullRail) drawer?.sheet.close();
    },
    dockPanel: fullRail ? (title, onClose) => openDrawerSheet(title, onClose) : undefined,
    openExternal: (url) =>
      confirmDialog(ctx.actions.host, {
        title: 'Open this link in your browser?',
        body: h('p', null, h('code', { class: 'dc-path' }, url)),
        confirmLabel: 'Open in browser',
        onConfirm: async () => {
          await hostCalls.openUrl(url);
        },
      }),
    goTo: (target) => {
      if (target.page !== pageId) selectPage(target.page);
      // A hidden target: what hides it is shown first (one undo step), so the jump has something to land on.
      const onPage = pageById(doc.state().board, target.page);
      if (target.reveal !== null && target.item !== null && onPage !== null) {
        const ops: BoardOp[] = revealIds(onPage, target.item).map((id) => ({ op: 'set', id, props: { hidden: null } }));
        if (readOnlyIn(doc.state())) say('That item is hidden, so it is not on the board.', 'info', 'editor-link-hidden');
        else if (commit(ops, 'Show hidden item')) say('Showed it, so you can see it here.', 'info', 'editor-link-hidden');
      }
      if (target.item === null) view.fit('page');
      else {
        view.setSelection([target.item]);
        if (target.topic !== null) tools.mindmap.setFocus({ map: target.item, topic: target.topic });
        view.fit('selection');
      }
    },
    focusTopic: (map, topic) => tools.mindmap.setFocus({ map, topic }),
    selection: () => view.selection(),
  });
  chrome.setPagesEl(organise.pagesEl);

  // ---------------------------------------------------------------- doc to view and chrome
  const chromeOf = (state: BoardDocState): Partial<ChromeState> => {
    const page = pageById(state.board, pageId);
    return {
      pages: pageEntries(state.board),
      pageId,
      canUndo: state.canUndo && mode === 'edit',
      canRedo: state.canRedo && mode === 'edit',
      save: state.save,
      // What the agent changed is said once it has all been shown; a clash with the user's own edit does not wait.
      notices: [...(watch?.busy() === true ? state.notices.filter((notice) => notice.kind !== 'agent-change' || notice.clashes.length > 0) : state.notices), ...said],
      // An upload tile on an empty board is its first item on the way: the hint steps aside.
      empty: state.phase === 'ready' && page !== null && page.items.length === 0 && media.tileCount() === 0,
      loading: state.phase === 'loading',
      readOnlyReason: mode === 'edit' ? state.readOnlyReason : null,
      selection: { items: selectedItems() },
    };
  };

  const paintChrome = (): void => {
    if (live()) chrome.update(chromeOf(doc.state()));
  };

  const paintScreen = (state: BoardDocState): void => {
    const shownScreen = stateScreenOf(state);
    screen.hidden = shownScreen === null;
    chrome.el.hidden = shownScreen !== null;
    if (shownScreen === null) {
      screen.replaceChildren();
      return;
    }
    screen.dataset.tone = shownScreen.tone;
    const buttons = shownScreen.actions.map((action) => screenButton(action, state));
    screen.replaceChildren(
      h(
        'div',
        { class: 'dc-wb-screen-box' },
        h('p', { class: 'dc-wb-screen-text' }, shownScreen.text),
        shownScreen.detail === null ? null : h('p', { class: 'dc-wb-screen-detail' }, shownScreen.detail),
        h('div', { class: 'dc-wb-screen-actions' }, ...buttons),
      ),
    );
  };

  const screenButton = (action: ScreenAction, state: BoardDocState): HTMLElement => {
    switch (action) {
      case 'retry':
        return btn({ label: 'Try again', variant: 'default', size: 'sm', icon: 'reset', onClick: () => doc.retry() }).el;
      case 'ask-to-fix':
        return btn({ label: 'Ask the agent to fix it', variant: 'default', size: 'sm', icon: 'chat', emphasis: 'primary', onClick: () => void askToFix(state.message, null) }).el;
      case 'restore-last-good':
        return btn({ label: state.lastGood === null ? 'Open the last good version' : `Restore v${state.lastGood.n}`, variant: 'outline', size: 'sm', icon: 'restore', onClick: () => restoreLastGood() }).el;
      case 'back':
        return btn({ label: compact ? 'Back to the list' : 'Back to the library', variant: 'ghost', size: 'sm', icon: 'back', onClick: () => ctx.onBack() }).el;
    }
  };

  /**
   * Keep the item the text editor is open on as the board has it: on the new page while it is there, else as the page
   * on show had it, the last moment before the agent's change took it away.
   */
  const rememberEditing = (page: BoardPage | null): void => {
    const id = tools.editor.isOpen() ? tools.editor.editingId() : null;
    if (id === null) return;
    for (const from of [page, shown?.page ?? null]) {
      const index = from?.items.findIndex((item) => item.id === id) ?? -1;
      const item = index === -1 ? undefined : from?.items[index];
      if (from && item !== undefined) {
        editingWas = { page: from.id, item, index };
        return;
      }
    }
  };

  const sync = (state: BoardDocState): void => {
    if (!live()) return;
    pageId = pickPage(state.board, pageId);
    const page = pageById(state.board, pageId);
    const readOnly = readOnlyIn(state);
    const grid = gridOf(state.board);
    rememberEditing(page);
    noteUndone(state);
    if (page !== null && (shown === null || shown.page !== page || shown.readOnly !== readOnly || shown.grid !== grid)) {
      view.setPage(page, { grid, readOnly });
      shown = { page, readOnly, grid };
      media.sync();
      tools.table.sync();
      crop.sync();
      // An item came or went: the drawer says again which comments lost theirs.
      comments?.boardChanged();
    }
    paintScreen(state);
    chrome.update(chromeOf(state));
    view.refitOpen();
    a11y.update();
    paintSelection();
    organise?.update();
    tools.connect.refresh();
    presenting?.update();
    watch?.synced();
    askBar.setAvailable(state.board !== null);
    if (!focused && state.phase === 'ready' && layout === 'page') {
      focused = true;
      view.element.focus({ preventScroll: true });
    }
  };

  // ---------------------------------------------------------------- Ask the agent
  let attachChip = true;
  const askBar = createAskBar({
    surface: ctx.surface,
    onSend: async (text) => {
      const result = await flows.ask(slug, { text, board: attachChip ? askTargetNow() : null, link: link() });
      return result.outcome;
    },
    onChipRemoved: () => {
      attachChip = false;
    },
    onLeave: () => view.element.focus(),
    // The toolbar's own Ask the agent opens and closes it.
    button: () => shell.querySelector<HTMLElement>('.dc-wb-ask'),
    launcher: false,
    onState: (ask) => chrome.update({ ask }),
  });

  /** The selection on this page, or the part of the page on show when nothing is selected. */
  const askTargetNow = (): ReturnType<typeof boardAskTarget> | null => {
    if (pageId === null) return null;
    const ids = view.selection();
    if (ids.length > 0) return boardAskTarget(pageId, ids);
    const box = view.element.getBoundingClientRect();
    const a = view.toWorld({ x: 0, y: 0 });
    const b = view.toWorld({ x: box.width, y: box.height });
    return boardAskTarget(pageId, [], { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  };

  const paintSelection = (): void => {
    const items = selectedItems();
    chrome.update({ selection: { items } });
    a11y.update();
    organise?.update();
    tools.connect.refresh();
    const page = pageById(doc.state().board, pageId);
    askBar.setChipLabel(attachChip && page !== null ? { tag: '', text: boardAskChip(items, page.title), where: '' } : null);
  };

  const syncLink = (): void => {
    const session = guestHost.session.get();
    askBar.setLink({ sessionId: link()?.sessionId, selectedId: session?.id ?? null, selectedTitle: session?.title ?? null });
  };

  const askToFix = async (problem: string | null, line: number | null): Promise<void> => {
    try {
      const result = await flows.ask(slug, { text: fixAskText(problem, line), board: null, link: link() });
      toast('success', askResultText(result.outcome));
    } catch (error) {
      toast('error', `Couldn’t ask the agent. ${errorText(error)}`);
    }
  };

  const exportNotices = mountExportNotices({
    slug,
    notices,
    onRunCheck: () => {
      askBar.setText('Check this board and fix whatever stops it being exported.');
      askBar.focus();
    },
    focusWall: () => view.element.focus({ preventScroll: true }),
  });
  scope.add(() => exportNotices.dispose());

  // ---------------------------------------------------------------- versions
  let drawer: { sheet: SheetHandle; versions: VersionsHandle } | null = null;
  const restoreFlow = createRestoreFlow({
    slug,
    notices,
    onRestored: () => {
      if (covering()) drawer?.sheet.close();
    },
    onBusy: () => drawer?.versions.refresh(),
    focusWall: () => view.element.focus(),
    onFailed: (version) => drawer?.versions.focusRestore(version.id),
  });

  const restoreLastGood = (): void => {
    const lastGood = doc.state().lastGood;
    if (lastGood === null) {
      openVersions();
      return;
    }
    void restoreFlow.restore({ id: lastGood.versionId, n: lastGood.n });
  };

  const versionsButton = btn({ label: 'Versions', variant: 'ghost', size: 'sm', icon: 'history', pressed: false, onClick: () => toggleVersions() });
  const versionsIcon = iconBtn({ icon: 'history', label: 'Versions', pressed: false, onClick: () => toggleVersions() });

  const setVersionsPressed = (pressed: boolean): void => {
    versionsButton.set({ pressed });
    versionsIcon.setAttribute('aria-pressed', String(pressed));
  };

  const drawerSize: DrawerSize = { wanted: null };
  /** A drawer that covers the board (a phone's sheet, or a docked one dragged to full height). */
  const covering = (): boolean => compact && (!fullRail || main.dataset.drawer === 'full');
  /** Versions, Comments or the rail's Layers: beside the board on the page, docked under it in the rail, over it on a phone. */
  const openDrawerSheet = (title: string, onClose: () => void): SheetHandle => {
    let undock: (() => void) | null = null;
    const sheet = openSheet(compact && !fullRail ? ctx.actions.host : dock, {
      title,
      variant: !compact ? 'dock' : fullRail ? 'bottom' : 'full',
      docked: fullRail,
      onClose: () => {
        undock?.();
        dock.hidden = true;
        onClose();
        focusBackFromDock();
      },
    });
    dock.hidden = compact && !fullRail;
    // The board's tools float over it: what they need is their rows, not anything the stage lays out.
    const middle = chrome.el.querySelector('.dc-wb-middle');
    if (fullRail && middle) undock = mountDrawerDock({ sheet, main, wallCol: stage, dock, size: drawerSize, rows: { column: chrome.el, stretch: middle } });
    return sheet;
  };

  const openVersions = (): void => {
    if (drawer !== null) return;
    comments?.closeDrawer();
    if (fullRail) organise?.closePanels();
    const sheet = openDrawerSheet('Versions', () => {
      drawer?.versions.dispose();
      drawer = null;
      setVersionsPressed(false);
    });
    // A board can't show an old version yet: Restore it (Undo puts this one back), so View and Compare are left out.
    const versions = mountVersions({ slug, viewing: () => null, onBackToCurrent: () => undefined, restoring: restoreFlow.busyId, onRestore: (version) => restoreFlow.restore(version) });
    sheet.body.append(versions.el);
    drawer = { sheet, versions };
    setVersionsPressed(true);
    void store.loadVersions(slug);
  };

  const toggleVersions = (): void => {
    if (drawer !== null) drawer.sheet.close();
    else openVersions();
  };

  // ---------------------------------------------------------------- comments
  const commentsButton = btn({ label: commentsButtonLabel(0), variant: 'ghost', size: 'sm', icon: 'comment', pressed: false, onClick: () => comments?.toggleDrawer() });
  const commentsIcon = iconBtn({ icon: 'comment', label: commentsIconLabel(0), pressed: false, onClick: () => comments?.toggleDrawer() });
  let openShown = -1;
  const paintCommentCount = (list: Parameters<typeof openCount>[0]): void => {
    const open = openCount(list);
    if (open === openShown) return;
    openShown = open;
    commentsButton.set({ label: commentsButtonLabel(open) });
    commentsIcon.setAttribute('aria-label', commentsIconLabel(open));
    commentsIcon.title = commentsIconLabel(open);
  };

  /** A dock closed with the keyboard inside it (Escape, its Close): the keyboard goes back to the board. */
  const focusBackFromDock = (): void => {
    const active = root.ownerDocument.activeElement;
    if (!compact && (active === null || active === root.ownerDocument.body)) view.element.focus({ preventScroll: true });
  };

  /** Whether the Comments panel and the Layers list can both stand beside a board that is still worth looking at. */
  const roomForBoth = (): boolean => !compact && root.getBoundingClientRect().width >= BOTH_PANELS_MIN_PX;
  let commentsSheet: SheetHandle | null = null;

  const openCommentsPanel = (onClose: () => void): SheetHandle => {
    drawer?.sheet.close();
    if (!roomForBoth()) organise?.closePanels();
    const sheet = openDrawerSheet('Comments', () => {
      commentsSheet = null;
      onClose();
    });
    commentsSheet = sheet;
    return sheet;
  };

  const commentsUi = mountBoardCommentsUi({
    slug,
    client: commentsClient,
    view,
    mode,
    coarse: ctx.device.coarse,
    get coversBoard() {
      return covering();
    },
    board: () => doc.state().board,
    pageId: () => pageId,
    selectPage,
    openPanel: openCommentsPanel,
    link,
    storage: mode === 'edit' ? hostDrafts() : null,
    say,
    changes: (listener) => feed.subscribe(listener),
    onChange: (list) => {
      if (!live()) return;
      chrome.update({ comments: list });
      a11y.update();
      paintCommentCount(list);
    },
    onDrawer: (open) => {
      commentsButton.set({ pressed: open });
      commentsIcon.setAttribute('aria-pressed', String(open));
    },
    onToolEnd: () => tools.setTool('select'),
  });
  comments = commentsUi;
  stage.append(commentsUi.hint);

  // ---------------------------------------------------------------- export and Present (WP-W6)
  const openExport = (): void => {
    const board = doc.state().board;
    if (board === null || pageId === null) return;
    dialog = openBoardExportSheet({
      host: ctx.actions.host,
      compact,
      slug,
      context: () => ({ board: doc.state().board ?? board, pageId: pageId ?? '', selection: view.selection(), boxOf: (id) => view.itemFrame(id) }),
      // The export reads the file: what is being typed goes on the board and is saved first.
      beforeStart: async () => {
        if (tools.editor.isOpen()) tools.editor.close('commit');
        return mode !== 'edit' || doc.flush();
      },
      onStarted: () => view.element.focus({ preventScroll: true }),
    });
  };

  /** Opened from a chat card or Work Status to Present: it starts once the board is on screen. */
  let pendingPresent = ctx.startIn === 'present';
  const presentWhenReady = (): void => {
    const { phase } = doc.state();
    if (!pendingPresent || phase === 'loading') return;
    // A board that can't be shown says why itself, and does not start by surprise once it is fixed.
    pendingPresent = false;
    if (phase === 'ready') startPresent();
  };
  const startPresent = (): void => {
    if (presenting !== null || pageId === null || doc.state().board === null) return;
    watch?.stop();
    diagrams.settle();
    if (tools.editor.isOpen()) tools.editor.close('commit');
    drawer?.sheet.close();
    comments?.closeDrawer();
    tools.setTool('select');
    const camera = view.camera();
    const selected = [...view.selection()];
    const [only, more] = selected;
    const startAt = only !== undefined && more === undefined && view.item(only)?.type === 'section' ? only : null;
    view.setSelection([]);
    view.setReadOnly(true);
    const back = (): void => {
      presenting = null;
      view.setReadOnly(readOnlyIn(doc.state()));
      tools.setTool('select');
      view.setCamera(camera);
      view.setSelection(selected);
    };
    presenting = mountBoardPresent({
      surface: layout === 'page' ? 'page' : 'rail',
      coarse: ctx.device.coarse,
      frame: shell,
      stage,
      view,
      board: () => doc.state().board,
      pageId,
      openComments: () => (comments === null ? 0 : openCount(comments.comments())),
      title: titleNow,
      startAt,
      onExit: () => {
        back();
        (presentButton ?? view.element).focus({ preventScroll: true });
      },
      onMessage: (text) => say(text, 'info', 'editor-present'),
      controls: widgets?.present,
    });
    if (presenting === null) back();
  };

  // ---------------------------------------------------------------- the bar above
  const title = h('h1', { class: 'dc-title-text dc-wb-title' });
  const paintTitle = (): void => {
    const text = titleNow();
    if (title.textContent !== text) {
      title.textContent = text;
      title.title = text;
    }
  };
  const continueChat = async (): Promise<void> => {
    try {
      await flows.continueInChat(slug, link());
    } catch (error) {
      toast('error', `Couldn’t open the chat. ${errorText(error)}`);
    }
  };
  // Full-screen page: Export and Present have their own buttons. Rail and phone: a ⋯ menu carries them, so the title
  // keeps its room at 320 px; a phone has no file exports (Phase 3 rule D3).
  const exportable = layout !== 'phone';
  const exportButton = btn({ label: 'Export', variant: 'ghost', size: 'sm', icon: 'download', onClick: () => openExport() });
  const presentButtonEl = btn({ label: 'Present', variant: 'ghost', size: 'sm', icon: 'present', title: 'Present one section at a time (Ctrl or Cmd + Enter)', onClick: () => startPresent() });
  const moreIcon = iconBtn({ icon: 'more', label: 'More board actions', onClick: () => undefined });
  attachMenu(
    moreIcon,
    () => [{ id: 'present', label: 'Present' }, ...(exportable ? [{ id: 'export', label: 'Export…' }] : [])],
    (choice) => {
      if (choice === 'present') startPresent();
      else openExport();
    },
  );
  /** Where Present gives the focus back to. */
  const presentButton: HTMLElement = compact ? moreIcon : presentButtonEl.el;
  const header = compact
    ? h(
        'header',
        { class: 'dc-toolbar dc-toolbar-compact dc-wb-bar' },
        h(
          'div',
          { class: 'dc-toolbar-row' },
          iconBtn({ icon: 'back', label: 'Back to the list', onClick: () => ctx.onBack() }),
          title,
          versionsIcon,
          commentsIcon,
          iconBtn({ icon: 'chat', label: 'Continue in chat', onClick: () => void continueChat() }),
          moreIcon,
        ),
      )
    : h(
        'header',
        { class: 'dc-toolbar dc-wb-bar' },
        h('div', { class: 'dc-toolbar-group' }, btn({ label: 'Library', variant: 'ghost', size: 'sm', icon: 'back', onClick: () => ctx.onBack() }).el, title),
        h('div', { class: 'dc-toolbar-group' }, commentsButton.el, versionsButton.el, exportButton.el, presentButtonEl.el, btn({ label: 'Continue in chat', variant: 'ghost', size: 'sm', icon: 'chat', onClick: () => void continueChat() }).el),
      );

  const shell = h('div', { class: 'dc-wb-frame', 'data-layout': layout, 'data-mode': mode, 'data-docks': fullRail ? 'true' : null }, header, main, askBar.el);
  root.append(shell);

  // ---------------------------------------------------------------- keys the view leaves to the editor
  const nav = root.ownerDocument.defaultView?.navigator;
  const mac = isMacPlatform(nav?.platform ?? '', nav?.userAgent ?? '');
  let composing = false;
  let perLine = false;
  scope.listen(stage, 'compositionstart', () => void (composing = true));
  scope.listen(stage, 'compositionend', () => void (composing = false));
  /** Undo or Redo from a panel that is outside the board (the layers list). */
  const historyKey = (event: KeyboardEvent): boolean => {
    const action = editorKeyAction({ key: event.key, code: event.code, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, mac, typing: false, composing: event.isComposing });
    if ((action !== 'undo' && action !== 'redo') || mode !== 'edit') return false;
    if (action === 'undo') undoOnce();
    else doc.redo();
    return true;
  };
  // Keys the organising parts own (find, minimap): anywhere in the editor, so Ctrl/Cmd+F is never the browser's find.
  scope.listen(shell, 'keydown', (event: KeyboardEvent) => {
    if (!event.defaultPrevented && organise?.key(event) === true) event.preventDefault();
  });
  scope.listen(stage, 'keydown', (event: KeyboardEvent) => {
    perLine = event.shiftKey && (event.key === 'V' || event.key === 'v' || event.code === 'KeyV');
    if (event.defaultPrevented) return;
    const action = editorKeyAction({ key: event.key, code: event.code, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, mac, typing: isTyping(event.target) || tools.editor.isOpen(), composing: composing || event.isComposing });
    if (action === 'present') {
      if (view.selection().length > 0) return;
      event.preventDefault();
      startPresent();
      return;
    }
    if (action === null || mode !== 'edit') return;
    event.preventDefault();
    if (action === 'undo') undoOnce();
    else doc.redo();
  });

  // ---------------------------------------------------------------- copy, cut and paste
  const memory = createClipboardMemory();
  let pasteRun: { json: string; n: number } | null = null;

  const clipboardOf = (event: ClipboardEvent): ClipboardPort | null => {
    if (event.defaultPrevented || event.clipboardData === null || isTyping(event.target) || tools.editor.isOpen()) return null;
    return event.clipboardData;
  };

  const copyOut = (event: ClipboardEvent, cut: boolean): void => {
    const port = clipboardOf(event);
    const board = doc.state().board;
    const ids = view.selection();
    if (port === null || board === null || ids.length === 0) return;
    // In a table's cells: the cells as text a spreadsheet takes (no formula runs), not the table item.
    const cells = tools.table.copy();
    if (cells !== null) {
      event.preventDefault();
      port.setData('text/plain', cells);
      if (cut && !readOnlyIn(doc.state())) tools.table.clearRange();
      return;
    }
    const copied = copyItems(board, ids, slug, media.shaOf);
    if (!copied.ok) {
      say(copied.message, 'info');
      return;
    }
    event.preventDefault();
    writeCopy(port, copied.copy, memory);
    pasteRun = { json: copied.copy.json, n: 0 };
    if (cut && !readOnlyIn(doc.state())) {
      const removes = removeOps(board, ids);
      const gone = new Set(removes.flatMap((op) => (op.op === 'remove' ? [op.id] : [])));
      const shown = view.page();
      commit([...(shown === null ? [] : freeEndOps(shown, gone, tools.drawnEnd)), ...removes], 'Cut');
    }
  };

  const pasteIn = (event: ClipboardEvent): void => {
    const port = clipboardOf(event);
    const board = doc.state().board;
    if (port === null || board === null || pageId === null) return;
    if (readOnlyIn(doc.state())) {
      // Nothing goes on a board that can't change; a diagram or outline is told so.
      if (diagrams.paste(port.getData('text/plain'))) event.preventDefault();
      return;
    }
    // Files (a screenshot, pictures copied in a file manager, a CSV): uploaded or made into a table. A spreadsheet
    // puts its cells and a picture of them together: the cells win (paste-plan.ts).
    const files = [...(event.clipboardData?.files ?? [])];
    const choice = pasteChoice({ plain: port.getData('text/plain'), html: port.getData('text/html'), files: files.length });
    if (choice.kind === 'files') {
      event.preventDefault();
      insert.pasteFiles(files);
      return;
    }
    if (choice.kind === 'table') {
      event.preventDefault();
      insert.pasteGrid(choice.grid);
      return;
    }
    const read = readPaste(port, memory);
    // One spreadsheet cell: its words, even when only the HTML carried them.
    const data = choice.kind === 'text' ? { kind: 'text' as const, text: choice.text } : read;
    if (data === null) return;
    event.preventDefault();
    // A diagram or outline is offered as what it draws. Before the cells below: indented Mermaid can look like cells.
    // Not with Ctrl/Cmd+Shift+V (one sticky per line was asked for), nor into a table's cells.
    if (data.kind === 'text' && !perLine && tools.table.active() === null && diagrams.paste(data.text)) return;
    // Spreadsheet cells: into the table being edited, else a new table.
    if (data.kind === 'text' && insert.pasteCells(data.text)) return;
    const box = view.element.getBoundingClientRect();
    const middle = view.toWorld({ x: box.width / 2, y: box.height / 2 });
    let result;
    if (data.kind === 'board') {
      // The same copy pasted again steps down and right each time; anything else lands in the middle of the view.
      const again = pasteRun !== null && pasteRun.json === data.json;
      const n = again && pasteRun !== null ? pasteRun.n + 1 : 0;
      pasteRun = { json: data.json, n };
      const place = again ? { offset: { dx: BOARD_DUPLICATE_OFFSET * n, dy: BOARD_DUPLICATE_OFFSET * n } } : { at: middle };
      result = pasteItems(board, pageId, data.json, place, slug);
      // Pictures and videos of another board: their files are brought first, then the items land (one undo step).
      if (result.ok && result.assets.length > 0) {
        void pasteWithMedia(pageId, data.json, place, result.assets);
        return;
      }
    } else result = pasteText(board, pageId, data.text, middle, { perLine });
    if (!result.ok) {
      say(result.message, 'info');
      return;
    }
    const outcome = doc.apply(result.ops, 'Paste');
    if (!outcome.ok) say(outcome.message, 'warning');
    else view.setSelection(result.ids);
    if (outcome.ok && result.cut === true) say(TEXT_CUT, 'warning');
  };

  /** Every open field closes now and its words go on the board. A leave takes no focus away, so none closes by itself. */
  const settleTyping = (): void => {
    // A paste still waiting for its menu goes on the board too.
    diagrams.settle();
    // A checklist saves when its box closes.
    widgets?.settle();
    if (tools.editor.isOpen()) tools.editor.close('commit');
    // What is left is a cell or a page's name: they save when they lose the focus.
    const field = root.ownerDocument.activeElement;
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur();
  };

  // OpenChamber takes the frame away with no word to it (the tab closed, another project, a reload, quitting): nothing
  // sent from then on arrives, `pagehide` included. So what is being typed is kept in the draft while it is typed.
  let keepTimer: ReturnType<typeof setTimeout> | null = null;
  const keepTyped = (): void => {
    if (keepTimer !== null) {
      clearTimeout(keepTimer);
      timers.delete(keepTimer);
      keepTimer = null;
    }
    doc.keepTyped();
    comments?.keepTyped();
  };
  for (const kind of ['input', 'keydown', 'click'] as const) {
    scope.listen(root.ownerDocument, kind, () => {
      if (disposed || keepTimer !== null) return;
      keepTimer = setTimeout(keepTyped, KEEP_TYPED_MS);
      timers.add(keepTimer);
    }, { capture: true });
  }
  // The focus leaves the field (a press elsewhere in OpenChamber, which may take the frame away next): at once.
  scope.listen(root.ownerDocument, 'focusout', () => {
    if (!disposed) keepTyped();
  }, { capture: true });

  scope.listen(root.ownerDocument.defaultView ?? window, 'pagehide', () => {
    if (!disposed) settleTyping();
  });

  /** A paste from another board that shows its files: copy them in, point the items at the copies, then paste. */
  const pasteWithMedia = async (onPage: string, json: string, place: PastePlace, assets: readonly { source: string; rel: string }[]): Promise<void> => {
    const from = assets[0]?.source ?? '';
    const slow = setTimeout(() => live() && say(`Bringing ${assets.length === 1 ? 'a file' : `${assets.length} files`} from the other board…`, 'info', 'paste-media'), 600);
    const copied = await media.copyFrom(from, assets.map((asset) => asset.rel));
    clearTimeout(slow);
    if (!live()) return;
    // The board may have changed while the files came: the paste is made again on the board as it is now.
    const board = doc.state().board;
    const again = board === null ? null : pasteItems(board, onPage, json, place, slug);
    if (again === null || !again.ok) {
      if (again !== null && !again.ok) say(again.message, 'info');
      return;
    }
    const ops = retargetMedia(again.ops, copied.brought, new Set(copied.missing.map((one) => one.rel)), media.has);
    const outcome = doc.apply(ops, 'Paste');
    if (!outcome.ok) {
      say(outcome.message, 'warning');
      return;
    }
    view.setSelection(again.ids);
    const sentence = notBroughtSentence(copied.missing.map((one) => one.name));
    if (sentence !== null) say(sentence, 'warning', 'paste-media');
    else forgetSaid('paste-media');
  };

  scope.listen(stage, 'copy', (event: ClipboardEvent) => copyOut(event, false));
  scope.listen(stage, 'cut', (event: ClipboardEvent) => copyOut(event, mode === 'edit'));
  scope.listen(stage, 'paste', (event: ClipboardEvent) => pasteIn(event));

  // ---------------------------------------------------------------- start
  // The board's picture holds the place while the first read comes (the library already has it).
  const thumb = summaryOf(slug)?.thumb;
  if (thumb !== undefined && thumb.state === 'ready' && thumb.key !== null) {
    client.thumbnail(slug, thumb.key).then(
      (answer) => {
        if (!disposed && answer.state === 'ready' && answer.png && doc.state().phase === 'loading') chrome.update({ thumbnailUrl: `data:image/png;base64,${answer.png}` });
      },
      () => undefined,
    );
  }

  scope.add(
    doc.subscribe((state) => {
      sync(state);
      dataParts.itemsChanged();
      presentWhenReady();
    }),
  );
  // A picture or video changed on disk (the agent wrote it, a restore brought it back): read it again.
  scope.add(
    feed.subscribe((batch) => {
      if (!live()) return;
      dataParts.changed(batch);
      for (const event of batch.events) if (event.slug === slug && event.kind === 'files') media.filesChanged(event.files ?? null);
    }),
  );
  scope.add(
    store.subscribe(() => {
      paintTitle();
      syncLink();
    }),
  );
  scope.add(guestHost.session.subscribe(syncLink));
  started = true;
  watch = mountBoardWatch({
    slug,
    stage,
    view,
    compact,
    pageId: () => pageId,
    selectPage,
    lastOps: () => doc.lastStep()?.ops ?? null,
    editing: () => (tools.editor.isOpen() ? tools.editor.editingId() : null),
    source: () => {
      const summary = summaryOf(slug);
      return summary === null ? null : { sessionId: summary.sessionId, projectDirectory: summary.projectDirectory, pending: false, created: summary.created, screensWritten: 0, screensTotal: 0, isCanvas: false };
    },
    onSource: (listener) => store.subscribe(listener),
    coveredBelow: () => clearOfBars().bottom,
    presenting: () => presenting !== null,
    openChat: () => void continueChat(),
    openVersions,
    onBusy: paintChrome,
    onHeld: () => {
      media.heldChanged();
      organise?.update();
    },
  });
  paintTitle();
  syncLink();
  sync(doc.state());
  presentWhenReady();

  return {
    startPresent: () => {
      pendingPresent = true;
      presentWhenReady();
    },
    parts: { view, tools, doc, media, insert, crop },
    beforeLeave: async () => {
      // First, so the wait for the last save below includes these words.
      settleTyping();
      // Words typed into items the agent removed live only in this view: they go back on the board before it closes.
      if (mode === 'edit' && putBacks.size > 0) {
        let back = 0;
        for (const [id, entry] of [...putBacks]) {
          if (!tryPutBack(entry).ok) continue;
          forgetSaid(id);
          back += 1;
        }
        if (back > 0) toast('info', putBackOnLeaveSentence(back));
        // What still can't go back: the board stays open once, with a sentence, so the words are not lost unseen.
        if (putBacks.size > 0 && !leaveHeld) {
          leaveHeld = true;
          say(LEAVE_WORDS_SENTENCE, 'warning', 'editor-leave-words');
          return false;
        }
      }
      if (mode !== 'edit' || doc.state().pending === 0) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), LEAVE_WAIT_MS);
      });
      const saved = await Promise.race([doc.flush(), waited]);
      clearTimeout(timer);
      if (!saved) toast('info', LEAVE_UNSAVED_SENTENCE);
      return true;
    },
    dispose: () => {
      if (disposed) return;
      // First, while the board is still whole.
      settleTyping();
      diagrams.dispose();
      disposed = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      clearTimeout(cameraRest);
      watch?.dispose();
      drawer?.sheet.close();
      dialog?.close();
      presenting?.dispose();
      presenting = null;
      comments?.dispose();
      restoreFlow.dispose();
      insert.dispose();
      widgets?.dispose();
      dataParts.dispose();
      crop.dispose();
      // Uploads still going stop with the board, and the user is told which way to finish them.
      const stopped = media.dispose();
      if (stopped > 0) toast('info', leftUploadsSentence(stopped));
      scope.dispose();
      askBar.dispose();
      itemControls.dispose();
      organise?.dispose();
      a11y.dispose();
      chrome.dispose();
      tools.dispose();
      view.dispose();
      notices.dispose();
      // Words given up a moment ago are not left behind in the draft.
      doc.keepTyped();
      doc.dispose();
      shell.remove();
    },
  };
};

/** The editor as the whiteboard's type view starts it (`registerBoardEditor`). */
export const startBoardEditor = (ctx: ItemContext, host: HTMLElement): BoardEditorHandle | null => {
  if (ctx.mode === 'none') return null;
  return mountBoardEditor(ctx, host);
};
