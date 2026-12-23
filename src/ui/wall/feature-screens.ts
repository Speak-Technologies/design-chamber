// Phase 2 feature mount (seam S9): screen management (feature 10). It listens to what the wall reports
// (a press on a screen's ⋯ button, on the "+ Screen" board, a label dropped in a new place) and turns it
// into one request: Duplicate, Move up, Move down, Move to trash and a drag are hand edits through
// `store.applyEdit`; "+ Screen" and Try 3 directions are asks to the linked chat, not writes. The rules
// (what is on offer, why an entry is off, the orders, the counter) are in `model/screens-model.ts`; this
// file wires them to the wall, the store, the notices and the ask flow.
//
// Like Edit text it is the only place that starts a write, and only from the user's own click or drop (E1):
// no message from a design frame reaches it. Every answer is spoken through the notices region (a live
// region): the service's label ("Moved Checkout above Pricing") on success, a sentence on failure.

import { phaseOf } from '../../guest/build-activity.ts';
import { directionsAsk, newScreenAsk } from '../../shared/agent/screen-asks.ts';
import type { EditRequest, EditResponse } from '../../shared/api.ts';
import { SCREENS_MAX } from '../../shared/limits.ts';
import { NO_DESIGN_JSON_MESSAGE } from '../../shared/screen-ops.ts';
import { curlyApostrophes } from '../model/format.ts';
import type { FileStatus } from '../../shared/types.ts';
import { toast } from '../components/actions.ts';
import { openAskPopover } from '../components/ask-popover.ts';
import { errorText } from '../components/dom.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { currentDevice } from '../components/device.ts';
import { openMenu } from '../components/kit.ts';
import { pictureExportsFor } from '../export/picture-exports.ts';
import { flows, guestHost, store } from '../guest.ts';
import { askRequestToast, askTarget } from '../model/ask-bar-model.ts';
import { agentIsWorking } from '../model/edit-text-model.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf, wallRowPlans, type WallPlan } from '../../shared/wall-rows.ts';
import { directionsOffReason, moveRowToGap, rowIdOf } from '../model/directions-model.ts';
import { flowCapReason } from '../model/flow-rows-model.ts';
import { rowCapReason } from '../model/row-marks-model.ts';
import { ORDER_KEPT_ARRANGED } from '../model/arrange-model.ts';
import { directionsRoom, newScreenRoom, screenMenu, shiftOrder, type ScreenGate } from '../model/screens-model.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { SIZES_ENTRY, sizesFor } from './feature-sizes.ts';
import { screenMenuExtras } from './screen-menu-extras.ts';
import { MOVE_TO_WALL_ENTRY, wallMovesFor } from './feature-walls.ts';
import { undoSlotFor } from './feature-undo.ts';
import type { FeatureMount } from './view-context.ts';
import type { ScreenMove } from './wall-types.ts';

/** A screen file's size and mtime as the service wants them back (it refuses the copy or the move when the file changed). */
const stampOf = (status: FileStatus | undefined): { size: number; mtime: FileStatus['mtime'] } | null => (status !== undefined && status.exists ? { size: status.size, mtime: status.mtime } : null);

const NEW_SCREEN_TITLE = 'What should the new screen show?';
const DIRECTIONS_TITLE = 'What should the directions explore? (optional)';

export const mount: FeatureMount = (ctx) => {
  // A page has no screens (10-5).
  if (ctx.isPage) return () => undefined;
  const { wall, slug } = ctx;
  let disposed = false;
  let askBox: { close: () => void } | null = null;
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

  const agentWorking = (): boolean => {
    const watcher = buildActivityFor(wall);
    return watcher !== undefined && agentIsWorking(phaseOf(watcher.get(), Date.now()));
  };

  const gate = (): ScreenGate => {
    const detail = ctx.detail();
    return { viewing: ctx.viewing() !== null, designJson: detail.designJson, listInvalid: detail.warnings.some((warning) => warning.code === 'invalid-screens') };
  };

  /** Bring the wall up to date now rather than when the service's event arrives; a failure here is not the user's to handle. */
  const refresh = async (): Promise<void> => {
    try {
      await store.refreshOpenDesign();
    } catch {
      // The service's change event refreshes it a moment later.
    }
  };

  // ---------------------------------------------------------------- hand edits

  type Action = { request: EditRequest; failTitle: string; reveal: (response: EditResponse) => string | null };

  /** One request at a time; the row it is about shows progress and the wall refuses menus and drags until it is done. */
  const run = async (screenId: string, action: Action): Promise<void> => {
    if (ctx.viewing() !== null) return;
    wall.setScreensBusy({ id: screenId });
    // Reordering moves boards only where they are not arranged: say so when some were (free canvas, C-1).
    const keptArranged = action.request.op === 'reorder' && wall.arrange?.arrangement()?.placement.arrangedAny === true;
    try {
      const response = await store.applyEdit(slug, action.request);
      if (disposed) return;
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      notice.saved(keptArranged ? { ...response.edit, label: ORDER_KEPT_ARRANGED } : response.edit);
      await refresh();
      if (disposed) return;
      const reveal = action.reveal(response);
      if (reveal === null) wall.focus();
      else wall.revealScreen(reveal);
    } catch (error) {
      if (disposed) return;
      notice.failed(action.failTitle, errorText(error));
      // A refusal because the list changed means the wall is behind: show what is true now.
      void refresh();
    } finally {
      if (!disposed) wall.setScreensBusy(null);
    }
  };

  const stampOrNotice = (failTitle: string): string | null => {
    const stamp = ctx.detail().screensStamp;
    if (stamp === null) notice.failed(failTitle, curlyApostrophes(NO_DESIGN_JSON_MESSAGE));
    return stamp;
  };

  const titleOf = (id: string): string => ctx.detail().design.screens.find((screen) => screen.id === id)?.title ?? id;

  /**
   * The rows of the current list: a direction is not a row of its own (§6.3) and neither is a flow's later step, so a row's
   * neighbours skip them. The sizes rows are shown at do not matter here, so no saved choice is read.
   */
  const wallPlan = (): WallPlan => {
    const { design } = ctx.detail();
    return planWall(design.screens, design.viewports, NO_CHOICES);
  };

  /** The wall's row ids, top to bottom. */
  const rowIdsOf = (plan: WallPlan): string[] => wallRowPlans(ctx.detail().design.screens, plan).map(rowIdOf);

  /** What a move of this row is called when it fails: a flow or a row by its name, anything else by its screen. */
  const moveFailTitle = (id: string, plan: WallPlan = wallPlan()): string => {
    const flow = plan.flows.rows.get(id);
    if (flow !== undefined) return `Couldn’t move the ${flow.name} flow`;
    const group = plan.rowGroups.rows.get(id);
    return group === undefined ? `Couldn’t move ${titleOf(id)}` : `Couldn’t move the ${group.name} row`;
  };

  const reorder = (move: ScreenMove, failTitle: string): void => {
    const stamp = stampOrNotice(failTitle);
    if (stamp === null) return;
    void run(move.id, { request: { op: 'reorder', screens: stamp, order: move.order }, failTitle, reveal: () => move.id });
  };

  const shift = (id: string, direction: 'up' | 'down'): void => {
    const { screens } = ctx.detail().design;
    const ids = screens.map((screen) => screen.id);
    const plan = wallPlan();
    let order: string[] | null;
    if (plan.directions.rows.size === 0 && plan.flows.rows.size === 0 && plan.rowGroups.rows.size === 0) order = shiftOrder(ids, id, direction);
    else {
      // A row that has directions takes them along, a flow its steps and a row group its members (in their order, next to each
      // other), and a move passes over other rows' directions, steps and members.
      const rowIds = rowIdsOf(plan);
      const at = rowIds.indexOf(id);
      const moving = new Set(rowScreenIdsOf(plan, id));
      order = at < 0 ? null : moveRowToGap(ids, rowIds, id, moving, direction === 'up' ? at - 1 : at + 2);
    }
    if (order !== null) reorder({ id, order }, moveFailTitle(id, plan));
  };

  const duplicate = (id: string): void => {
    const failTitle = `Couldn’t duplicate ${titleOf(id)}`;
    const stamp = stampOrNotice(failTitle);
    const file = stampOf(ctx.detail().files.screens[id]);
    if (stamp === null) return;
    // The menu already says "Nothing to copy until the agent writes this screen." This is for a file that went since.
    if (file === null) {
      notice.failed(failTitle, 'Nothing to copy until the agent writes this screen.');
      return;
    }
    void run(id, { request: { op: 'duplicate', screens: stamp, id, file }, failTitle, reveal: (response) => response.created?.id ?? id });
  };

  const trash = (id: string): void => {
    const failTitle = `Couldn’t move ${titleOf(id)} to trash`;
    const stamp = stampOrNotice(failTitle);
    if (stamp === null) return;
    void run(id, { request: { op: 'trash-screen', screens: stamp, id, file: stampOf(ctx.detail().files.screens[id]) }, failTitle, reveal: () => null });
  };

  // ---------------------------------------------------------------- asks

  const target = (): string => {
    const session = guestHost.session.get();
    return askTarget({ sessionId: ctx.detail().design.sessionId, selectedId: session?.id ?? null, selectedTitle: session?.title ?? null });
  };

  const closeAskBox = (): void => {
    askBox?.close();
    askBox = null;
  };

  const sent = (outcome: Parameters<typeof askRequestToast>[0]): void => {
    const said = askRequestToast(outcome);
    if (said !== null) toast('success', said);
  };

  const askForScreen = (anchor: HTMLElement): void => {
    closeAskBox();
    const facts = () => {
      const { design } = ctx.detail();
      // The new screen goes after the wall's last row: a flow's last step, a row's last member, a direction row's original, or the screen.
      const rows = wallRowPlans(design.screens, wallPlan());
      const lastRow = rows[rows.length - 1];
      const last =
        lastRow === undefined
          ? undefined
          : lastRow.kind === 'screen'
            ? lastRow.screen
            : lastRow.kind === 'directions'
              ? lastRow.row.root
              : lastRow.kind === 'row'
                ? lastRow.row.members[lastRow.row.members.length - 1]
                : lastRow.row.steps[lastRow.row.steps.length - 1];
      return { title: design.title, after: last?.title ?? null, free: Math.max(0, SCREENS_MAX - design.screens.length) };
    };
    const box = openAskPopover({
      host: ctx.actions.host,
      anchor,
      title: NEW_SCREEN_TITLE,
      placeholder: 'For example, a thank-you page after checkout.',
      room: newScreenRoom(facts()),
      target: target(),
      send: async (note) => (await flows.ask(slug, { text: newScreenAsk({ ...facts(), note }) })).outcome,
      onSent: sent,
      onClose: () => void (askBox = null),
    });
    askBox = box;
  };

  const askForDirections = (id: string, anchor: HTMLElement): void => {
    closeAskBox();
    const facts = () => ({ title: titleOf(id), id, free: Math.max(0, SCREENS_MAX - ctx.detail().design.screens.length) });
    askBox = openAskPopover({
      host: ctx.actions.host,
      anchor,
      title: DIRECTIONS_TITLE,
      placeholder: 'For example, one denser, one with more imagery.',
      room: directionsRoom(facts()),
      target: target(),
      send: async (note) => (await flows.ask(slug, { text: directionsAsk({ ...facts(), note }) })).outcome,
      onSent: sent,
      onClose: () => void (askBox = null),
    });
  };

  // ---------------------------------------------------------------- wall events

  const offMenu = wall.onScreenMenu((press) => {
    const { screenId, anchor, part, viewport } = press;
    // A board's size, pressed in its label: the sizes menu itself (feature-sizes.ts), not the screen menu.
    if (part === 'size') {
      if (viewport !== undefined) sizesFor(wall)?.open(screenId, viewport, anchor);
      return;
    }
    const detail = ctx.detail();
    const screens = detail.design.screens;
    const index = screens.findIndex((screen) => screen.id === screenId);
    if (index < 0) return;
    const plan = wallPlan();
    const rowIds = rowIdsOf(plan);
    const menu = screenMenu({
      ...gate(),
      index,
      count: screens.length,
      rowIndex: rowIds.indexOf(screenId),
      rowCount: rowIds.length,
      hasFile: detail.files.screens[screenId]?.exists === true,
      agentWorking: agentWorking(),
      directionsOff: directionsOffReason(screenId, plan.directions, titleOf),
      part: part ?? 'whole',
      groupCap: flowCapReason(screens, screenId) ?? rowCapReason(screens, screenId),
    });
    // A board's ⋯ also saves that screen at that size as a picture or a PDF (Phase 3 §14), on the computer only, and
    // only for the current design: an old version on show exports from the Versions drawer instead (B14-3).
    const exports = pictureExportsFor(wall);
    const exportable = exports !== undefined && viewport !== undefined && currentDevice().form !== 'phone' && ctx.viewing() === null && part !== 'flow' && part !== 'row';
    const exportItems = exportable ? [{ separator: true } as const, ...exports.boardEntries(screenId)] : [];
    // Sizes (WP-C4): one entry that opens the sizes menu for this board's size; not on a flow or a row's own ⋯.
    const sizes = sizesFor(wall);
    const sizeItems = sizes !== undefined && viewport !== undefined && part !== 'flow' && part !== 'row' ? [{ separator: true } as const, sizes.menuEntry(viewport)] : [];
    // Move to wall (several walls): the screen goes to another wall, as the selection toolbar's Move to wall does.
    const moves = part !== 'flow' && part !== 'row' ? wallMovesFor(wall) : undefined;
    const moveEntry = moves?.menuEntry(screenId) ?? null;
    const moveItems = moveEntry !== null ? [moveEntry] : [];
    // Beside the other moves, before Move to trash (the destructive entry stays last of its group).
    const trashAt = menu.items.findIndex((item) => 'id' in item && item.id === 'trash');
    const own = trashAt < 0 ? [...menu.items, ...moveItems] : [...menu.items.slice(0, trashAt), ...moveItems, ...menu.items.slice(trashAt)];
    // Play from here, Layout guides (WP-C6): other features' entries, after the sizes.
    const extras = screenMenuExtras(wall);
    const extraEntries = extras.flatMap((extra) => extra.entries(press));
    const extraItems = extraEntries.length > 0 ? [{ separator: true } as const, ...extraEntries] : [];
    const items = [...own, ...sizeItems, ...extraItems, ...exportItems];
    // The one feature that added this entry. (A braced `if` inside a loop here once swallowed the Export `else` below: Export ran twice.)
    const extraOwner = (id: string): (typeof extras)[number] | undefined =>
      extras.find((extra) => extra.entries(press).some((entry) => 'id' in entry && entry.id === id));
    openMenu(
      anchor,
      items,
      (id) => {
        if (id === 'duplicate') duplicate(screenId);
        else if (id === 'up' || id === 'down') shift(screenId, id);
        else if (id === 'trash') trash(screenId);
        else if (id === 'directions') askForDirections(screenId, anchor);
        else if (id === SIZES_ENTRY && viewport !== undefined) setTimeout(() => sizesFor(wall)?.open(screenId, viewport, anchor), 0);
        else if (id === MOVE_TO_WALL_ENTRY) setTimeout(() => moves?.open(screenId, anchor), 0);
        else if (extraOwner(id) !== undefined) extraOwner(id)?.select(id, press);
        else if ((id === 'export-png' || id === 'export-pdf') && exportable && viewport !== undefined) exports.boardPick(id === 'export-pdf' ? 'pdf' : 'png', screenId, viewport);
      },
      menu.notes,
    );
  });

  const offGhost = wall.onGhost((anchor) => askForScreen(anchor));
  const offReorder = wall.onReorder((move) => reorder(move, moveFailTitle(move.id)));

  // An old version on show: asking the agent about the current screens is off, so the box goes.
  const offViewing = ctx.onViewing(() => {
    if (ctx.viewing() !== null) closeAskBox();
  });

  return () => {
    disposed = true;
    offMenu();
    offGhost();
    offReorder();
    offViewing();
    closeAskBox();
    notice.dispose();
  };
};
