// Phase 2 feature mount (seam S9): edit text in place (feature 08). It listens to the wall's picks
// (a click or double-click on an element in Edit mode), floats the selection toolbar over the
// element, and opens the inline editor. It is the only place in the UI that starts a text write,
// and only from Enter or Save inside the editor (E1): no frame message reaches it. The rules (what is
// editable and why not, what Enter sends, the sentences, the placement) are in
// `model/edit-text-model.ts`; this file wires them to the wall, the store, the notices and the ask bar.

import { phaseOf } from '../../guest/build-activity.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { store } from '../guest.ts';
import {
  agentIsWorking,
  editorWidth,
  hasChange,
  placeEditor,
  placeToolbar,
  reasonSentence,
  refusalOf,
  reloadOutcome,
  saveDecision,
  toolbarLabels,
  toolbarName,
  type PickCheck,
} from '../model/edit-text-model.ts';
import { askBarFor } from './feature-ask-bar.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { undoSlotFor } from './feature-undo.ts';
import { LOCK_COPY } from '../model/element-locks-model.ts';
import { layersFor } from './feature-layers.ts';
import { linksFor } from './feature-links.ts';
import { propertiesFor } from './feature-properties.ts';
import { createSelectionToolbar, type SelectionToolbar, type ToolbarAction } from './selection-toolbar.ts';
import { createTextEditor, type TextEditor } from './text-editor.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallPick } from './wall-types.ts';

type Editable = Extract<PickCheck, { editable: true }>;

type Toolbar = { kind: 'toolbar'; pick: WallPick; toolbar: SelectionToolbar; check: PickCheck | null; locked: boolean };
type Editing = { kind: 'editor'; pick: WallPick; editor: TextEditor; check: Editable; saving: boolean; resize: ResizeObserver };
type Open = { kind: 'none' } | Toolbar | Editing;

export const mount: FeatureMount = (ctx) => {
  const { wall, slug } = ctx;
  const rail = ctx.surface === 'panel';
  let open: Open = { kind: 'none' };
  // One slot for every hand edit of this view, the screen actions' included (feature-undo.ts).
  const undoSlot = undoSlotFor(wall);
  let disposed = false;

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

  // ---------------------------------------------------------------- toolbar

  const placeToolbarFor = (current: Toolbar): void => {
    const el = current.toolbar.el;
    // Labels when they fit on one row inside the wall's side margins, icons when not (a narrow rail, a finger's 44 px).
    current.toolbar.fit(wall.size().width - 16);
    // With the comment box open the wall places the two together, so the toolbar never covers its buttons.
    if (wall.cardEl()) {
      wall.setCardCompanion(el);
      return;
    }
    const stage = wall.size();
    const place = placeToolbar(wall.pickBox(current.pick), { w: el.offsetWidth, h: el.offsetHeight }, { w: stage.width, h: stage.height });
    el.style.visibility = '';
    el.style.left = `${Math.round(place.left)}px`;
    el.style.top = `${Math.round(place.top)}px`;
    el.dataset.below = String(place.below);
  };

  const closeToolbar = (): void => {
    if (open.kind !== 'toolbar') return;
    wall.setCardCompanion(null);
    open.toolbar.dispose();
    open = { kind: 'none' };
  };

  /** A locked part (Layers) takes no hand edit, Edit text included. Read from the frame's report of the part, the same as every lock check. */
  const isLocked = async (pick: WallPick): Promise<boolean> => (await layersFor(wall)?.isLocked(pick)) === true;

  const applyCheck = (current: Toolbar, check: PickCheck, locked: boolean): void => {
    current.check = check;
    current.locked = locked;
    current.toolbar.setEdit(locked ? { kind: 'disabled', reason: LOCK_COPY.sentence } : check.editable ? { kind: 'ready' } : { kind: 'disabled', reason: reasonSentence(check.reason, check.detail) });
    // The reason line makes the toolbar taller: place it again.
    placeToolbarFor(current);
  };

  const onAction = (action: ToolbarAction): void => {
    if (open.kind !== 'toolbar') return;
    const { pick, check } = open;
    if (action === 'edit') {
      if (check?.editable && !open.locked) openEditor(pick, check);
      return;
    }
    if (action === 'comment') {
      wall.openComment(pick);
      return;
    }
    if (action === 'link') {
      // Link to… (Phase 4 C6): the Links feature opens its screen picker under the toolbar's button; the toolbar stays.
      const button = open.toolbar.el.querySelector<HTMLElement>('[data-action="link"]');
      if (button !== null) linksFor(wall)?.pick(pick, button);
      return;
    }
    if (action === 'code' || action === 'replace' || action === 'crop') {
      // Layers, Code, Replace and Crop (Phase 4 C-5b): the Layers feature takes the part; the toolbar and an empty comment box step aside.
      const seam = layersFor(wall);
      closeToolbar();
      wall.closeEmptyCard();
      if (action === 'code') seam?.open('code', pick);
      else if (action === 'replace') seam?.replace(pick);
      else seam?.crop(pick);
      return;
    }
    if (action === 'properties') {
      // The Properties panel takes the element (Phase 4 C-5a); the toolbar and an empty comment box go out of its way.
      const seam = propertiesFor(wall);
      closeToolbar();
      wall.closeEmptyCard();
      seam?.open(pick);
      return;
    }
    // Ask agent: the element goes to the ask bar as its chip and the keyboard follows. An empty comment box goes away.
    const bar = askBarFor(wall);
    closeToolbar();
    wall.closeEmptyCard();
    if (bar) {
      bar.setSelection(pick.selection);
      bar.focus();
    }
  };

  const leave = (): void => {
    wall.closeCard();
    closeToolbar();
    wall.focus();
  };

  /** Replace and Crop go on the toolbar of a picture or video. */
  const mediaButton = (pick: WallPick): { replace: string } | null => {
    const label = propertiesFor(wall) === undefined ? null : (layersFor(wall)?.replaceLabel(pick) ?? null);
    return label === null ? null : { replace: label };
  };

  const showToolbar = (pick: WallPick): void => {
    if (open.kind === 'toolbar' && open.pick.selection.key === pick.selection.key) {
      // The double-click's pick for the element the first click picked: keep the toolbar, check again.
      open.pick = pick;
      open.toolbar.setEdit({ kind: 'checking' });
      placeToolbarFor(open);
      return;
    }
    closeToolbar();
    const toolbar = createSelectionToolbar({
      name: toolbarName(pick.element.tag, pick.element.text),
      labels: toolbarLabels(wall.size().width),
      properties: propertiesFor(wall) !== undefined,
      // The Code panel and Replace come with Properties: a phone has none of them (D-C5).
      code: propertiesFor(wall) !== undefined && layersFor(wall) !== undefined,
      media: mediaButton(pick),
      link: linksFor(wall) !== undefined,
      onAction,
      onEscape: leave,
    });
    // Before the comment box in tab order: Shift+Tab from the box reaches the toolbar.
    wall.overlay.prepend(toolbar.el);
    open = { kind: 'toolbar', pick, toolbar, check: null, locked: false };
    placeToolbarFor(open);
  };

  // ---------------------------------------------------------------- editor

  const placeEditorFor = (current: Editing): void => {
    const el = current.editor.el;
    const stage = wall.size();
    const box = wall.pickBox(current.pick);
    current.editor.setWidth(editorWidth({ surface: rail ? 'rail' : 'page', boxWidth: box.w, stageWidth: stage.width }));
    const place = placeEditor(box, { w: el.offsetWidth, h: el.offsetHeight }, { w: stage.width, h: stage.height }, rail ? 'rail' : 'page');
    el.style.left = `${Math.round(place.left)}px`;
    el.style.top = `${Math.round(place.top)}px`;
  };

  const closeEditor = (): void => {
    if (open.kind !== 'editor') return;
    const current = open;
    open = { kind: 'none' };
    current.resize.disconnect();
    current.editor.dispose();
    wall.setEditing(false);
    wall.ringPick(null);
  };

  const openEditor = (pick: WallPick, check: Editable): void => {
    closeToolbar();
    closeEditor();
    // The comment box the first click opened goes away when it is empty; a draft stays.
    wall.closeEmptyCard();
    const stage = wall.size();
    const box = wall.pickBox(pick);
    const editor = createTextEditor({
      initial: check.before,
      dir: check.dir,
      label: `Text of the ${pick.element.tag}`,
      width: editorWidth({ surface: rail ? 'rail' : 'page', boxWidth: box.w, stageWidth: stage.width }),
      agentWorking: agentWorking(),
      onSave: () => void save(),
      onCancel: () => {
        closeEditor();
        wall.focus();
      },
      onReload: () => void reload(),
      onAskAgent: () => askAgent(),
    });
    const resize = new ResizeObserver(() => {
      if (open.kind === 'editor' && open.editor === editor) placeEditorFor(open);
    });
    wall.overlay.append(editor.el);
    open = { kind: 'editor', pick, editor, check, saving: false, resize };
    resize.observe(editor.el);
    placeEditorFor(open);
    wall.setEditing(true);
    wall.ringPick(pick);
    if (ctx.viewing() !== null) editor.setViewing(true);
    editor.focus();
  };

  const save = async (): Promise<void> => {
    if (open.kind !== 'editor' || open.saving || ctx.viewing() !== null) return;
    const current = open;
    const decision = saveDecision(current.check.before, current.editor.value());
    // Nothing changed: no write, so no version and no ledger line for a no-op.
    if (decision.kind === 'unchanged') {
      closeEditor();
      wall.focus();
      return;
    }
    // Over the limit: the counter already says so and Save is off.
    if (decision.kind === 'too-long') return;
    current.saving = true;
    current.editor.setSaving(true);
    try {
      // Locked since the editor opened (Layers, or another window): nothing is written and the words stay in the box.
      if (await isLocked(current.pick)) {
        if (disposed || open !== current) return;
        current.saving = false;
        current.editor.setSaving(false);
        current.editor.setRefusal({ text: `${LOCK_COPY.sentence} Your text is still here.`, stale: false, askAgent: false });
        current.editor.focus();
        return;
      }
      const response = await store.applyEdit(slug, {
        op: 'text',
        screen: current.pick.screen,
        base: current.check.base,
        target: current.check.target,
        before: current.check.before,
        after: decision.after,
      });
      if (disposed) return;
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      closeEditor();
      notice.saved(response.edit);
      wall.focus();
    } catch (error) {
      if (disposed || open.kind !== 'editor' || open !== current) return;
      current.saving = false;
      current.editor.setSaving(false);
      current.editor.setRefusal(refusalOf(describe(error)));
      current.editor.focus();
    }
  };

  const reload = async (): Promise<void> => {
    if (open.kind !== 'editor' || open.saving) return;
    const current = open;
    current.editor.setReloading(true);
    const next = await wall.recheckPick(current.pick);
    if (disposed || open !== current) return;
    current.editor.setReloading(false);
    const outcome = reloadOutcome(current.check.before, next);
    if (outcome.kind === 'ready') {
      // The user's words stay; the editor now compares and writes against the file as it is.
      current.check = outcome.check;
      current.editor.setRefusal(null);
      current.editor.setFileNowSays(outcome.fileNowSays);
    } else {
      current.editor.setGone(outcome.sentence);
    }
  };

  /** The typed words go to the ask bar with the element's chip; the editor closes. */
  const askAgent = (): void => {
    if (open.kind !== 'editor') return;
    const { pick, editor } = open;
    const bar = askBarFor(wall);
    const typed = editor.value();
    closeEditor();
    if (!bar) {
      wall.focus();
      return;
    }
    bar.setSelection(pick.selection);
    bar.setText(typed);
    bar.focus();
  };

  // ---------------------------------------------------------------- wall and view events

  const offPick = wall.onPick((pick) => {
    if (open.kind === 'editor') return;
    showToolbar(pick);
    const shown = open;
    if (shown.kind !== 'toolbar') return;
    void pick.check.then(async (check) => {
      if (disposed || open !== shown || shown.pick !== pick) return;
      const locked = check.editable ? await isLocked(pick) : false;
      if (disposed || open !== shown || shown.pick !== pick) return;
      applyCheck(shown, check, locked);
      // A double-click opens the editor at once when the element allows it; otherwise the toolbar says why.
      if (pick.purpose === 'edit' && check.editable && !locked) openEditor(pick, check);
    });
  });

  // The comment box is the toolbar's neighbour: when it goes (cancelled, saved, moved away from), so does the toolbar.
  const offSelection = wall.onSelection((event) => {
    if (event.type === 'cleared') closeToolbar();
  });

  // The camera or a frame's scroll moved: a box that was anchored to the element follows it (the editor)
  // or goes with the comment box (the toolbar). A half-written comment box stays and follows, and the toolbar with it.
  const offMoved = wall.onMoved(() => {
    if (!wall.cardHasDraft()) closeToolbar();
    if (open.kind === 'editor') placeEditorFor(open);
  });

  // A press on the wall away from the toolbar and the comment box closes the toolbar (unless that box holds words:
  // the press may be the start of a pan, and the two stay together). A press away from the editor is
  // its click-away rule: unchanged text closes it (and the press goes on to the wall); changed text keeps it.
  const onPointerDown = (event: PointerEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    if (open.kind === 'toolbar' && !wall.cardHasDraft() && !target?.closest('.dc-seltoolbar, .dc-composer')) closeToolbar();
    if (open.kind !== 'editor' || open.saving || target?.closest('.dc-editor')) return;
    if (hasChange(open.check.before, open.editor.value())) open.editor.remindClickAway();
    else closeEditor();
  };
  document.addEventListener('pointerdown', onPointerDown, true);

  // The viewer changed size (a phone's keyboard, a rotation): the open editor is placed again.
  const stageResized = new ResizeObserver(() => {
    if (open.kind === 'editor') placeEditorFor(open);
  });
  stageResized.observe(wall.el);

  const offUndoKey = wall.onUndoEdit(() => {
    // E12: with an old version on show the slot refuses (and keeps the edit); the notice says why.
    const { undo, refusal } = undoSlot.key(ctx.viewing() !== null);
    if (refusal !== null) notice.refused(refusal);
    else if (undo !== null) void notice.undo(undo);
  });

  // An old version on show: nothing here may write. The toolbar goes; an editor with unsaved words stays, with Save off and the reason.
  const offViewing = ctx.onViewing(() => {
    const viewing = ctx.viewing() !== null;
    if (open.kind === 'toolbar' && viewing) closeToolbar();
    if (open.kind !== 'editor') return;
    if (viewing && !hasChange(open.check.before, open.editor.value())) {
      closeEditor();
      return;
    }
    open.editor.setViewing(viewing);
  });

  // The agent starts or stops working on the design: the editor's first line follows (E11).
  const watcher = buildActivityFor(wall);
  const offWatch = watcher?.subscribe(() => {
    if (open.kind === 'editor') open.editor.setAgentWorking(agentWorking());
  });

  return () => {
    disposed = true;
    offPick();
    offSelection();
    offMoved();
    stageResized.disconnect();
    offUndoKey();
    offViewing();
    offWatch?.();
    document.removeEventListener('pointerdown', onPointerDown, true);
    closeToolbar();
    closeEditor();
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
