// The mind map editor (requirement spec "Mind maps", WB AD-16, AD-18): picking a topic inside a selected map, its keys,
// typing in a topic, dragging a topic to rearrange or detach it, the collapse toggles and badges, the map's ⋯ menu,
// the phone's floating bar, pasting an outline and copying one, and the slide when the map tidies itself up.
//
// The board view knows a map as one item. This controller adds the topic inside it: when one map is selected, one of
// its topics may be "the selected topic" (`focus`). Presses are read before the board's own (capture): a press on a
// topic other than the central one is the map's (select, drag, double-click to type); a press on the central topic or
// between topics goes on to the board, which selects and moves the whole map. On a touch screen every press goes on to
// the board (two fingers still pinch), and a tap on a topic selects it once the board has selected the map.
//
// Every change is one transaction (one undo step) built by the shared gesture builders (`shared/board/mindmap/tree.ts`)
// or the map edits (`model/board/mindmap/edits.ts`); nothing here makes an operation by hand.

import { BOARD_TEXT_MAX } from '../../../shared/limits.ts';
import { LINE_HEIGHT } from '../../../shared/board/fonts/layout.ts';
import { measureTopic } from '../../../shared/board/mindmap/layout.ts';
import { toOutline } from '../../../shared/board/mindmap/outline.ts';
import { addChild, addSibling, deleteTopic, flattenTopics, isAncestor, newTopicId, outdentTopic, reorderTopic, setCollapsed, setTopicText, type MapRef, type TopicEdit } from '../../../shared/board/mindmap/tree.ts';
import { runsToPlain } from '../../../shared/board/rich-text.ts';
import type { SceneLook } from '../../../shared/board/scene/build.ts';
import { findTopic, freeId } from '../../../shared/board/ops.ts';
import type { BoardItem, BoardOp, BoardPage, RichText } from '../../../shared/board/schema.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import { openMenu, type MenuEntry } from '../../components/kit.ts';
import { visibleWorld } from '../../model/board/camera.ts';
import { centerOf, type Box, type Point } from '../../model/board/geometry.ts';
import { DRAG_START_PX } from '../../model/board/tools/create.ts';
import { keepBranchColours } from '../../model/board/mindmap/colours.ts';
import { dropEdit, dropTarget, landingOf, type DropTarget } from '../../model/board/mindmap/drop.ts';
import { convertToStickies, keptTopicOps, newMapOps, pageTopicIds, pasteOutline } from '../../model/board/mindmap/edits.ts';
import { badgeAt, mapGeometry, positionAt, togglePoint, topicAt, topicTextSize, typedBox, TOPIC_PADDING, type MapGeometry, type TopicGeo } from '../../model/board/mindmap/geometry.ts';
import { keyInputOf, mapKeyAction, typingKeyAction, type MapKeyAction } from '../../model/board/mindmap/keys.ts';
import { mapMenu, runMapMenu } from '../../model/board/mindmap/menu.ts';
import { topicToward } from '../../model/board/mindmap/nav.ts';
import { movedGeometry, topicPaint } from '../../model/board/mindmap/scene.ts';
import { TIDY_MS, tweenAt } from '../../model/board/mindmap/tween.ts';
import type { EditBox } from '../../model/board/text/edit-box.ts';
import { isTyping, onBoard } from '../input/pointer-input.ts';
import type { BoardPointer, BoardTool, BoardView } from '../render/board-view-types.ts';
import type { ChromeTheme } from '../render/chrome-theme.ts';
import type { TextEditor } from '../text-editor/text-editor.ts';
import { mountMapChrome } from './map-chrome.ts';
import { drawDrag, drawMapScene, drawToggle, ringTopic, TOGGLE_GAP, TOGGLE_PX, type DragDraw } from './map-overlay.ts';
import { plusSpots } from './plus-spots.ts';
import { mapDraw, sceneOfMap } from './map-scene.ts';

export type MapFocus = { map: string; topic: string };

export type MindMapDeps = {
  view: BoardView;
  readOnly: () => boolean;
  /** One transaction (one undo step) and its words. */
  commit: (ops: BoardOp[], label: string) => void;
  /** The board's id check (items and topics, every page). */
  taken: (id: string) => boolean;
  editor: TextEditor;
  look: () => SceneLook;
  theme: () => ChromeTheme;
  announce?: (text: string) => void;
  /** Fill the ask bar ("Ask the agent to expand this branch"). */
  ask?: (prompt: string) => void;
  /** Delete whole items (Delete on the central topic deletes the map). */
  deleteItems: (ids: readonly string[]) => void;
  /** The Mind map tool made its map: back to Select. */
  done: () => void;
  /**
   * The agent removed the topic being typed in (its map is still there): the words and where the topic was, for the
   * editor's Put it back. Without it the words are dropped with a sentence.
   */
  onTopicGone?: (was: { map: string; id: string; parent: string; index: number; text: RichText }) => void;
  /**
   * A topic just made with Tab or Enter closed with nothing typed (Escape or a click away): the editor takes it back if
   * making it was the last step, and says whether it did. Never asked for the central topic or one with topics under it.
   */
  onBlankTopic?: (map: string, topic: string) => boolean;
};

export type MindMapController = {
  /** The Mind map tool (M): a click makes a central topic, ready for typing. */
  tool: BoardTool;
  /** The selected topic, when one map is selected and one of its topics is. */
  focus: () => MapFocus | null;
  setFocus: (focus: MapFocus | null) => void;
  /** Called after the selected topic changes (the screen reader's tree follows it). */
  subscribe: (listener: () => void) => () => void;
  /** The view's activate on a map (a double-click, or a tap on the selected map): true when the map took it. */
  activate: (id: string, world?: Point) => boolean;
  /** Open the text field on a topic. */
  editTopic: (map: string, topic: string, caret?: 'end' | 'all') => void;
  /** Enter on a selected map: its central topic is selected (true when `id` is a map). */
  enterMap: (id: string) => boolean;
  dispose: () => void;
};

/** How long a new topic or map may take to come back from the doc before the controller stops waiting for it. */
const MADE_WAIT_MS = 3000;
const DOUBLE_MS = 400;
/** A press this soon and this near after one on a + is the rest of a double-click (ms, screen px). */
const PLUS_DOUBLE_MS = 500;
const PLUS_DOUBLE_PX = 8;
/** How far below the pointer a dragged branch rides (screen px). */
const CARRY_GAP_PX = 18;
/** Words of the central topic a new map starts with (selected, so typing replaces them). */
export const NEW_MAP_TEXT = 'Main idea';
export const DETACH_HINT = 'Let go to make it a new mind map';

const plainWords = (text: unknown, max = 60): string => {
  const flat = stripDisplayControls(runsToPlain((typeof text === 'string' || (typeof text === 'object' && text !== null) ? text : '') as RichText).replace(/\s+/g, ' ')).trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

type Press = {
  pointer: number;
  map: string;
  topic: string;
  start: Point;
  /** The topic's corner minus the press point (board units): the ghost keeps the grab. */
  grab: Point;
  dragging: boolean;
  target: DropTarget;
  world: Point;
};

export const createMindMap = (deps: MindMapDeps): MindMapController => {
  const view = deps.view;
  const element = view.element;
  const doc = element.ownerDocument;
  const win = doc.defaultView ?? window;
  const mac = /Mac|iPhone|iPad/i.test(win.navigator.platform);
  const readOnly = (): boolean => deps.readOnly();
  const reducedMotion = (): boolean => typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarseMedia = typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches && !win.matchMedia('(any-pointer: fine)').matches;

  let focus: MapFocus | null = null;
  let hover: { map: string; topic: string; toggle: boolean } | null = null;
  let press: Press | null = null;
  let touch: { pointer: number; map: string; topic: string; at: Point; time: number } | null = null;
  /** A tap that just selected a topic: the board's activate for the same tap must not open its text. */
  let tapFocused: string | null = null;
  let lastClick: { topic: string; time: number; at: Point } | null = null;
  let coarse = coarseMedia;
  let disposed = false;
  const listeners = new Set<() => void>();
  const waits = new Set<number>();
  const sliding = new Set<string>();
  let slideFrame = 0;
  let chromeFrame = 0;

  // ---- reading the board ----
  /** Maps the agent left without a position, as they are drawn (kept, so a map's geometry is not laid out again). */
  const placedMaps = new WeakMap<BoardItem, BoardItem>();
  /** The map where it is drawn: the file's own position, or the one placement gave it. */
  const mapItem = (id: string): BoardItem | undefined => {
    const item = view.item(id);
    if (item?.type !== 'mindmap') return undefined;
    if (Number.isFinite(item.x) && Number.isFinite(item.y)) return item;
    const frame = view.itemFrame(id);
    if (frame === undefined) return item;
    const at = positionAt(item, frame);
    const known = placedMaps.get(item);
    if (known !== undefined && known.x === at.x && known.y === at.y) return known;
    const placed: BoardItem = { ...item, ...at };
    placedMaps.set(item, placed);
    return placed;
  };
  const geometryOf = (id: string): MapGeometry | null => {
    const item = mapItem(id);
    return item === undefined ? null : mapGeometry(item);
  };
  const refOf = (item: BoardItem): MapRef => ({ id: item.id, root: item.root });

  let topicIds: { page: BoardPage; ids: Set<string> } | null = null;
  const topicTaken = (id: string): boolean => {
    if (deps.taken(id)) return true;
    const page = view.page();
    if (page === null) return false;
    if (topicIds === null || topicIds.page !== page) topicIds = { page, ids: pageTopicIds(page.items) };
    return topicIds.ids.has(id);
  };

  /** The focus, if it still holds: its map is the one item selected and its topic is drawn. */
  const currentFocus = (): MapFocus | null => {
    if (focus === null) return null;
    const selection = view.selection();
    if (selection.length !== 1 || selection[0] !== focus.map) return null;
    const geo = geometryOf(focus.map);
    if (geo === null) return null;
    if (geo.byId.has(focus.topic)) return focus;
    return null;
  };

  /**
   * Marks the board while a branch topic is picked: the view then draws no box round the whole map and the bar for the
   * map steps aside (styles/whiteboard-mindmap.css), so nothing covers the topics.
   */
  const syncBranch = (): void => {
    const f = currentFocus();
    const topic = f === null ? undefined : geometryOf(f.map)?.byId.get(f.topic);
    const next = f !== null && topic !== undefined && topic.parent !== null ? f.map : undefined;
    if (element.dataset.mapBranch === next) return;
    if (next === undefined) delete element.dataset.mapBranch;
    else element.dataset.mapBranch = next;
    view.requestOverlay();
  };

  const notify = (): void => {
    syncBranch();
    for (const listener of listeners) listener();
  };

  const setFocus = (next: MapFocus | null): void => {
    const same = (focus === null && next === null) || (focus !== null && next !== null && focus.map === next.map && focus.topic === next.topic);
    focus = next;
    if (next !== null) view.reach?.([next.topic]);
    view.requestOverlay();
    scheduleChrome();
    if (!same) notify();
  };

  const toScreenBox = (b: Box): Box => {
    const a = view.toScreen({ x: b.x, y: b.y });
    const c = view.toScreen({ x: b.x + b.w, y: b.y + b.h });
    return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
  };

  // ---- changes ----
  const chrome = mountMapChrome(view.domLayer, {
    addChild: () => addFromButton('child'),
    addSibling: () => addFromButton('sibling'),
    toggle: () => runKey({ kind: 'toggle' }),
    remove: () => runKey({ kind: 'delete' }),
    menu: (anchor) => openMapMenu(anchor),
  });

  const say = (text: string): void => {
    const f = currentFocus();
    const geo = f === null ? null : geometryOf(f.map);
    const topic = f === null || geo === null ? undefined : geo.byId.get(f.topic);
    chrome.notice(text, topic === undefined ? null : toScreenBox(topic.box));
    deps.announce?.(text);
  };

  /** Wait until the view shows `topic` in `map`, then select it (and maybe open its text). */
  const whenShown = (map: string, topic: string, then: 'select' | 'edit' | 'edit-all', made = false): void => {
    const until = win.performance.now() + MADE_WAIT_MS;
    const step = (): void => {
      if (disposed) return;
      const geo = geometryOf(map);
      if (geo !== null && geo.byId.has(topic)) {
        if (view.selection().length !== 1 || view.selection()[0] !== map) view.setSelection([map]);
        setFocus({ map, topic });
        if (then !== 'select') editTopic(map, topic, then === 'edit-all' ? 'all' : 'end', made);
        return;
      }
      if (win.performance.now() < until) {
        const handle = win.requestAnimationFrame(() => {
          waits.delete(handle);
          step();
        });
        waits.add(handle);
      }
    };
    step();
  };

  /** One step on `map`, with the branch colours it would repaint written down in it. */
  const commitMap = (map: string, ops: BoardOp[], label: string): void => {
    const item = mapItem(map);
    deps.commit(item === undefined ? ops : [...ops, ...keepBranchColours(item, ops)], label);
  };

  /** Commit a gesture's edit, or say why it can't be done. */
  const apply = (map: string, edit: TopicEdit, label: string, then: 'select' | 'edit' = 'select'): boolean => {
    if (!edit.ok) {
      say(edit.message);
      return false;
    }
    if (edit.ops.length > 0) commitMap(map, edit.ops, label);
    // Only the adds open the new topic for typing (`then` 'edit'): it is one just made.
    if (edit.select !== null) whenShown(map, edit.select, then, then === 'edit');
    return true;
  };

  const ensureVisible = (geo: MapGeometry, id: string): void => {
    const topic = geo.byId.get(id);
    if (topic === undefined) return;
    const camera = view.camera();
    const rect = element.getBoundingClientRect();
    const world = visibleWorld(camera, { width: rect.width, height: rect.height });
    const b = topic.box;
    const margin = 24 / camera.scale;
    if (b.x >= world.x + margin && b.y >= world.y + margin && b.x + b.w <= world.x + world.w - margin && b.y + b.h <= world.y + world.h - margin) return;
    const c = centerOf(b);
    view.setCamera({ x: rect.width / 2 - c.x * camera.scale, y: rect.height / 2 - c.y * camera.scale, scale: camera.scale }, { animate: true });
  };

  const runKey = (action: MapKeyAction): boolean => {
    const f = currentFocus();
    if (f === null) return false;
    const item = mapItem(f.map);
    const geo = geometryOf(f.map);
    if (item === undefined || geo === null) return false;
    const topic = geo.byId.get(f.topic);
    if (topic === undefined) return false;
    const ref = refOf(item);
    const writes = action.kind !== 'go' && action.kind !== 'leave';
    if (writes && (readOnly() || item.lock === true)) {
      if (item.lock === true && !readOnly()) say('This mind map is locked. Unlock it to change it.');
      return true;
    }
    switch (action.kind) {
      case 'add-child':
        return apply(f.map, addChild(ref, f.topic, newTopicId(topicTaken)), 'Add topic', 'edit');
      case 'add-sibling':
        return apply(f.map, addSibling(ref, f.topic, newTopicId(topicTaken), action.where), 'Add topic', 'edit');
      case 'outdent':
        return apply(f.map, outdentTopic(ref, f.topic), 'Move topic');
      case 'reorder':
        return apply(f.map, reorderTopic(ref, f.topic, action.to), 'Move topic');
      case 'toggle':
        if (topic.children === 0) return true;
        return apply(f.map, setCollapsed(ref, f.topic, !topic.collapsed), topic.collapsed ? 'Expand branch' : 'Collapse branch');
      case 'delete':
        if (topic.parent === null) {
          deps.deleteItems([f.map]);
          setFocus(null);
          return true;
        }
        return apply(f.map, deleteTopic(ref, f.topic), 'Delete topic');
      case 'edit':
        editTopic(f.map, f.topic, action.caret);
        return true;
      case 'go': {
        const next = topicToward(geo, f.topic, action.direction);
        if (next !== null) {
          setFocus({ map: f.map, topic: next });
          ensureVisible(geo, next);
        }
        return true;
      }
      case 'leave':
        setFocus(null);
        deps.announce?.('Mind map selected');
        return true;
    }
  };

  // ---- typing in a topic ----
  const topicEditBox = (map: string, id: string, value: RichText): EditBox | null => {
    const geo = geometryOf(map);
    const topic = geo?.byId.get(id);
    if (topic === undefined) return null;
    const typed = typedBox(topic, value);
    const paint = topicPaint(topic, deps.look());
    const pad = TOPIC_PADDING[topic.shape];
    // Two units more than the layout's width, so the field's own line breaks never come sooner than the board's.
    const box = { ...typed.inner, x: typed.inner.x - 1, w: typed.inner.w + 2 };
    return {
      kind: 'topic',
      box,
      rotation: 0,
      center: centerOf(box),
      font: 'sans',
      size: topicTextSize(topic.depth),
      bold: topic.depth <= 1,
      lineHeight: LINE_HEIGHT,
      align: 'center',
      valign: 'middle',
      ink: paint.ink,
      backing: paint.fill === null ? null : { fill: paint.fill, pad: Math.min(pad.x, pad.y) },
      grow: 'down',
      multiline: true,
      rich: true,
      max: BOARD_TEXT_MAX,
    };
  };

  const typingKey = (map: string, id: string, e: KeyboardEvent): boolean => {
    const action = typingKeyAction(keyInputOf(e, mac));
    if (action === null) return false;
    e.preventDefault();
    e.stopPropagation();
    // Enter and Tab go on to the next topic, but never from an empty one: that finishes (and takes back one just
    // made), so no blank bubbles are left behind.
    const blank = e.target instanceof win.HTMLTextAreaElement && isBlankLeaf(map, id, e.target.value);
    finishTyping(map, id, action.kind === 'finish-and-add' && !blank ? action.add : null);
    return true;
  };

  /** An empty topic with nothing under it, other than the central one: nothing is added from it. */
  const isBlankLeaf = (map: string, id: string, words: string): boolean => {
    const topic = geometryOf(map)?.byId.get(id);
    return words.trim() === '' && topic !== undefined && topic.parent !== null && topic.children === 0;
  };

  const addAction = (add: 'child' | 'sibling'): MapKeyAction => (add === 'child' ? { kind: 'add-child' } : { kind: 'add-sibling', where: 'after' });

  /** Close the field of `id`, saving its words (their own undo step), and add one more topic from it when asked to. */
  const finishTyping = (map: string, id: string, add: 'child' | 'sibling' | null): void => {
    chaining = add !== null;
    blankTakenBack = false;
    try {
      deps.editor.close('commit');
    } finally {
      chaining = false;
    }
    if (add === null) {
      // An empty topic just made went again: its parent is selected instead (whenBlank did that).
      if (!blankTakenBack) whenShown(map, id, 'select');
      return;
    }
    setFocus({ map, topic: id });
    if (view.selection().length !== 1 || view.selection()[0] !== map) view.setSelection([map]);
    runKey(addAction(add));
  };

  /** A + was pressed. From an empty topic being typed in it adds nothing: that one stays open. */
  const addFromButton = (add: 'child' | 'sibling'): void => {
    const f = currentFocus();
    if (f === null) return;
    const field = mapDraw.editing(f.map) === f.topic ? view.domLayer.querySelector<HTMLTextAreaElement>('.dc-wb-editor[data-kind="topic"] .dc-wb-editor-input') : null;
    if (field === null) {
      if (deps.editor.isOpen()) deps.editor.close('commit');
      runKey(addAction(add));
      return;
    }
    if (isBlankLeaf(f.map, f.topic, field.value)) field.focus({ preventScroll: true });
    else finishTyping(f.map, f.topic, add);
  };

  /** Enter or Tab is closing the field to add the next topic. */
  let chaining = false;
  /** The last close took back an empty topic just made. */
  let blankTakenBack = false;

  /** `made`: the topic was just made with Tab or Enter, so closing it with nothing typed takes it back. */
  const editTopic = (map: string, id: string, caret: 'end' | 'all' = 'end', made = false): void => {
    if (readOnly() || disposed) return;
    const item = mapItem(map);
    const geo = geometryOf(map);
    const topic = geo?.byId.get(id);
    if (item === undefined || topic === undefined || item.lock === true) return;
    mapDraw.setEditing(map, id);
    view.refresh?.([map]);
    // Where the topic is now, in case the agent removes it while it is typed in.
    const place = findTopic(item.root, id);
    const parent = place?.parent?.id ?? null;
    // Never the central topic, nor one that has topics under it by the time it closes.
    const whenBlank =
      made && parent !== null && deps.onBlankTopic !== undefined
        ? (): void => {
            if (chaining || (geometryOf(map)?.byId.get(id)?.children ?? 1) > 0) return;
            if (deps.onBlankTopic?.(map, id) !== true) return;
            blankTakenBack = true;
            whenShown(map, parent, 'select');
          }
        : undefined;
    deps.editor.open(
      {
        kind: 'topic',
        id: map,
        field: topic.depth <= 1 ? 'Central topic text' : 'Topic text',
        value: (topic.topic.text ?? '') as RichText,
        box: (value) => topicEditBox(map, id, value),
        save: (value) => {
          const now = mapItem(map);
          if (now === undefined) return { ops: [], label: '' };
          const edit = setTopicText(refOf(now), id, value);
          if (!edit.ok) {
            // The agent removed this topic while it was typed in: the words wait in a notice with Put it back.
            const words = runsToPlain(value).trim();
            if (deps.onTopicGone !== undefined && findTopic(now.root, id) === null && words !== '') deps.onTopicGone({ map, id, parent: place?.parent?.id ?? '', index: place?.index ?? 0, text: value });
            else say(edit.message);
            return { ops: [], label: '' };
          }
          return { ops: edit.ops, label: 'Edit topic' };
        },
        key: (e) => typingKey(map, id, e),
        // The agent removed the map while this topic was open: Put it back writes the words into the map as it was, the
        // topic too if an earlier write had removed it (under its old parent, else the main topic).
        keep: (value, was) => keptTopicOps(was, id, value, place?.parent?.id ?? ''),
        closed: () => {
          if (mapDraw.editing(map) === id) mapDraw.setEditing(map, null);
          view.refresh?.([map]);
          scheduleChrome();
        },
      },
      { caret, ...(whenBlank ? { whenBlank } : {}) },
    );
    scheduleChrome();
  };

  // ---- the ⋯ menu ----
  const writeClipboard = (text: string): boolean => {
    let wrote = false;
    const onCopy = (e: ClipboardEvent): void => {
      if (e.clipboardData === null) return;
      e.clipboardData.setData('text/plain', text);
      e.preventDefault();
      wrote = true;
    };
    doc.addEventListener('copy', onCopy, true);
    try {
      // The click that chose the entry is a user gesture, so the frame's own copy event is allowed (AD-18).
      doc.execCommand('copy');
    } catch {
      wrote = false;
    } finally {
      doc.removeEventListener('copy', onCopy, true);
    }
    return wrote;
  };

  const openMapMenu = (anchor: HTMLElement): void => {
    const selection = view.selection();
    const id = focus?.map ?? (selection.length === 1 ? selection[0] : undefined);
    const item = id === undefined ? undefined : mapItem(id);
    if (item === undefined) return;
    const f = currentFocus();
    const geo = mapGeometry(item);
    const branch = f !== null && f.map === item.id ? (geo.byId.get(f.topic)?.topic ?? null) : null;
    const entries: MenuEntry[] = mapMenu(item, { readOnly: readOnly() || item.lock === true, branch: branch === null ? null : plainWords(branch.text) });
    openMenu(anchor, entries, (choice) => {
      const now = mapItem(item.id);
      if (now === undefined) return;
      const result = runMapMenu(now, choice);
      switch (result.kind) {
        case 'ops':
          if (result.ops.length > 0) deps.commit(result.ops, result.label);
          return;
        case 'refused':
          say(result.message);
          return;
        case 'copy-outline': {
          const text = toOutline(now.root);
          say(writeClipboard(text) ? 'Copied the mind map as an outline.' : "The outline couldn’t be copied here. Select the map and press Ctrl+C instead.");
          return;
        }
        case 'convert': {
          const page = view.page();
          if (page === null) return;
          const made = convertToStickies(now, page.id, topicTaken);
          setFocus(null);
          deps.commit(made.ops, 'Convert to stickies');
          return;
        }
        case 'ask': {
          const root = plainWords(now.root && typeof now.root === 'object' && 'text' in now.root ? (now.root as { text?: unknown }).text : '');
          const words = branch === null ? null : plainWords(branch.text);
          const prompt = words !== null && f !== null && geo.byId.get(f.topic)?.parent !== null ? `Expand the branch "${words}" of the mind map "${root}" with more topics.` : `Expand the mind map "${root}" with more topics.`;
          deps.ask?.(prompt);
          return;
        }
        case 'none':
          return;
      }
    });
  };

  // ---- presses ----
  const localPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = element.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** The map and topic under a screen point (only when the map is the top item there). */
  const topicUnder = (screen: Point): { item: BoardItem; geo: MapGeometry; topic: TopicGeo | null; badge: TopicGeo | null; toggle: TopicGeo | null } | null => {
    const hit = view.hitTest(screen);
    if (hit === null) return null;
    const item = mapItem(hit.id);
    if (item === undefined) return null;
    const geo = mapGeometry(item);
    const world = view.toWorld(screen);
    const scale = view.camera().scale;
    const slop = 2 / scale;
    // The toggles of the selected and the hovered topic.
    let toggle: TopicGeo | null = null;
    for (const id of [focus?.map === item.id ? focus.topic : null, hover?.map === item.id ? hover.topic : null]) {
      const topic = id === null ? undefined : geo.byId.get(id);
      if (topic === undefined) continue;
      const at = togglePoint(geo, topic, TOGGLE_GAP);
      if (at === null) continue;
      const s = view.toScreen(at);
      if (Math.hypot(s.x - screen.x, s.y - screen.y) <= TOGGLE_PX + 3) toggle = topic;
    }
    const topic = topicAt(geo, world, slop);
    // One the agent has added and the playback has not reached is not there to be pressed.
    if (topic !== null && view.isHeld?.(topic.id) === true) return { item, geo, topic: null, badge: null, toggle };
    return { item, geo, topic, badge: badgeAt(geo, world, slop), toggle };
  };

  const toggleBranch = (item: BoardItem, topic: TopicGeo): void => {
    if (readOnly() || item.lock === true) return;
    view.setSelection([item.id]);
    setFocus({ map: item.id, topic: topic.id });
    apply(item.id, setCollapsed(refOf(item), topic.id, !topic.collapsed), topic.collapsed ? 'Expand branch' : 'Collapse branch');
  };

  /** The last press on a +, and whether the rest of its double-click is being swallowed. */
  let plusPress: { time: number; x: number; y: number } | null = null;
  let swallowDouble = false;

  const swallow = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  /**
   * A + is taken here, on the board and ahead of the text field's own listener, which would close the field first. The
   * second press of a double-click is dropped: by then the + has slid away and it would land on the board.
   */
  const plusTook = (e: PointerEvent): boolean => {
    swallowDouble = plusPress !== null && e.timeStamp - plusPress.time <= PLUS_DOUBLE_MS && Math.hypot(e.clientX - plusPress.x, e.clientY - plusPress.y) <= PLUS_DOUBLE_PX;
    if (swallowDouble) {
      swallow(e);
      return true;
    }
    plusPress = null;
    const button = e.target instanceof win.Element ? e.target.closest<HTMLElement>('.dc-wb-map-plus') : null;
    if (button === null) return false;
    swallow(e);
    if (e.button === 0) {
      plusPress = { time: e.timeStamp, x: e.clientX, y: e.clientY };
      addFromButton(button.dataset.add === 'child' ? 'child' : 'sibling');
    }
    return true;
  };

  const onDoubleClick = (e: MouseEvent): void => {
    if (swallowDouble) swallow(e);
    swallowDouble = false;
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (disposed || plusTook(e) || e.button !== 0 || view.tool() !== 'select') return;
    coarse = e.pointerType === 'touch' || (e.pointerType === '' && coarseMedia);
    // Controls in the DOM layer (the editor, the bars) are their own.
    if (!onBoard(e, element)) return;
    const screen = localPoint(e);
    const under = topicUnder(screen);
    if (under === null) {
      tapFocused = null;
      return;
    }
    const item = under.item;
    if (e.pointerType === 'touch') {
      // Touch: the board selects the map (a second finger still pinches); the tap picks the topic on release.
      const topic = under.badge ?? under.topic;
      touch = topic === null ? null : { pointer: e.pointerId, map: item.id, topic: topic.id, at: screen, time: e.timeStamp };
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    const control = under.toggle ?? under.badge;
    if (control !== null) {
      e.preventDefault();
      e.stopImmediatePropagation();
      element.focus({ preventScroll: true });
      if (deps.editor.isOpen()) deps.editor.close('commit');
      toggleBranch(item, control);
      return;
    }
    const topic = under.topic;
    if (topic === null) {
      // Between topics: the board selects (and moves) the whole map.
      setFocus(null);
      return;
    }
    if (topic.parent === null) {
      // The central topic: the board selects and moves the map; the topic is selected with it.
      if (deps.editor.isOpen()) deps.editor.close('commit');
      focus = { map: item.id, topic: topic.id };
      scheduleChrome();
      notify();
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    element.focus({ preventScroll: true });
    if (deps.editor.isOpen()) deps.editor.close('commit');
    view.setSelection([item.id]);
    setFocus({ map: item.id, topic: topic.id });
    const world = view.toWorld(screen);
    const twice = lastClick !== null && lastClick.topic === topic.id && e.timeStamp - lastClick.time < DOUBLE_MS && Math.hypot(lastClick.at.x - screen.x, lastClick.at.y - screen.y) < 6;
    if (twice) {
      lastClick = null;
      editTopic(item.id, topic.id, 'end');
      return;
    }
    lastClick = { topic: topic.id, time: e.timeStamp, at: screen };
    press = { pointer: e.pointerId, map: item.id, topic: topic.id, start: screen, grab: { x: topic.box.x - world.x, y: topic.box.y - world.y }, dragging: false, target: { kind: 'none' }, world };
    try {
      element.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone.
    }
  };

  const dragState = (): DragDraw | null => {
    if (press === null || !press.dragging) return null;
    const geo = geometryOf(press.map);
    const topic = geo?.byId.get(press.topic);
    const item = mapItem(press.map);
    if (geo === null || topic === undefined || item === undefined) return null;
    const sources = geo.topics.filter((other) => isAncestor(geo.tree, topic.id, other.id));
    // Where a drop keeps the place let go (a new map, free layout) the branch is shown exactly there. Else it rides
    // just below the pointer, so the topic under the pointer and the slot it names stay in sight.
    const exact = press.target.kind === 'detach' || press.target.kind === 'place';
    const gap = CARRY_GAP_PX / view.camera().scale;
    const top = sources.reduce((least, other) => Math.min(least, other.box.y), topic.box.y);
    const ghost = exact
      ? { x: press.world.x + press.grab.x, y: press.world.y + press.grab.y, w: topic.box.w, h: topic.box.h }
      : { x: press.world.x + gap, y: press.world.y + gap + topic.box.y - top, w: topic.box.w, h: topic.box.h };
    // The branch on its own, moved to the pointer: no line comes in, as its parent is not among them.
    const only = { ...geo, topics: sources, byId: new Map(sources.map((other) => [other.id, other])) };
    const at = new Map(sources.map((other) => [other.id, { x: other.box.x + ghost.x - topic.box.x, y: other.box.y + ghost.y - topic.box.y }]));
    const carried = sceneOfMap(item, movedGeometry(only, at), { look: deps.look(), has: (other) => view.item(other) !== undefined });
    return { topic, geo, target: press.target, ghost, carried, sources, landing: landingOf(geo, press.topic, press.target) };
  };

  /** Where the drop would go now, said by the pointer: the map may have changed under it since it last moved. */
  const aim = (): void => {
    if (press === null || !press.dragging) return;
    const geo = geometryOf(press.map);
    if (geo === null || !geo.byId.has(press.topic)) {
      chrome.hint(null);
      return;
    }
    press.target = dropTarget(geo, press.topic, press.world, { x: press.world.x + press.grab.x, y: press.world.y + press.grab.y });
    // Above the pointer: the carried branch is below it.
    chrome.hint(press.target.kind === 'detach' ? DETACH_HINT : (landingOf(geo, press.topic, press.target)?.words ?? null), view.toScreen(press.world));
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (disposed) return;
    if (press !== null && e.pointerId === press.pointer) {
      e.stopImmediatePropagation();
      const screen = localPoint(e);
      const world = view.toWorld(screen);
      press.world = world;
      if (!press.dragging) {
        if (Math.hypot(screen.x - press.start.x, screen.y - press.start.y) < DRAG_START_PX) return;
        const item = mapItem(press.map);
        if (readOnly() || item === undefined || item.lock === true) return;
        press.dragging = true;
        lastClick = null;
      }
      aim();
      view.requestOverlay();
      return;
    }
    if (touch !== null || e.pointerType === 'touch' || view.tool() !== 'select' || e.buttons !== 0) return;
    // Hover: the topic under the pointer shows its outline and its toggle.
    const under = topicUnder(localPoint(e));
    const topic = under?.topic ?? null;
    const next = under === null || topic === null ? null : { map: under.item.id, topic: topic.id, toggle: under.toggle !== null };
    if (next?.map !== hover?.map || next?.topic !== hover?.topic || next?.toggle !== hover?.toggle) {
      hover = next;
      view.requestOverlay();
    }
  };

  const endPress = (): void => {
    if (press !== null) {
      try {
        if (element.hasPointerCapture(press.pointer)) element.releasePointerCapture(press.pointer);
      } catch {
        // The pointer is already gone.
      }
    }
    press = null;
    chrome.hint(null);
    view.requestOverlay();
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (disposed) return;
    if (touch !== null && e.pointerId === touch.pointer) {
      const tap = touch;
      touch = null;
      const screen = localPoint(e);
      if (Math.hypot(screen.x - tap.at.x, screen.y - tap.at.y) > 10 || e.timeStamp - tap.time > 500) return;
      const already = focus !== null && focus.map === tap.map && focus.topic === tap.topic && currentFocus() !== null;
      tapFocused = already ? null : tap.topic;
      // The board selects the map on this release; the topic follows it.
      const geo = geometryOf(tap.map);
      const topic = geo?.byId.get(tap.topic);
      const item = mapItem(tap.map);
      if (topic !== undefined && item !== undefined && topic.badge !== null && badgeAt(geo as MapGeometry, view.toWorld(screen), 4 / view.camera().scale) !== null) {
        win.requestAnimationFrame(() => toggleBranch(item, topic));
        return;
      }
      win.requestAnimationFrame(() => {
        if (view.selection().length === 1 && view.selection()[0] === tap.map) setFocus({ map: tap.map, topic: tap.topic });
      });
      return;
    }
    if (press === null || e.pointerId !== press.pointer) return;
    e.stopImmediatePropagation();
    const done = press;
    aim();
    const drag = dragState();
    endPress();
    if (drag === null || !done.dragging) return;
    const item = mapItem(done.map);
    const page = view.page();
    if (item === undefined || page === null) return;
    const edit = dropEdit(drag.geo, done.topic, done.target, {
      map: { ...refOf(item), ...(typeof item.layout === 'string' ? { layout: item.layout } : {}) },
      page: page.id,
      newMapId: () => freeId('map', topicTaken),
    });
    if (!edit.ok) {
      say(edit.message);
      return;
    }
    if (done.target.kind === 'detach') {
      const added = edit.ops.find((op) => op.op === 'add');
      if (edit.ops.length > 0) commitMap(done.map, edit.ops, 'Detach topic');
      const id = added !== undefined && added.op === 'add' && typeof added.item.id === 'string' ? added.item.id : null;
      if (id !== null) whenShown(id, done.topic, 'select');
      return;
    }
    apply(done.map, edit, 'Move topic');
  };

  const onPointerCancel = (e: PointerEvent): void => {
    if (touch !== null && e.pointerId === touch.pointer) touch = null;
    if (press !== null && e.pointerId === press.pointer) endPress();
  };

  const onLeave = (): void => {
    if (hover === null) return;
    hover = null;
    view.requestOverlay();
  };

  // ---- keys ----
  const onKeyDown = (e: KeyboardEvent): void => {
    // Only keys on the board itself: Enter or Space on a comment pin presses the pin.
    if (disposed || e.defaultPrevented || deps.editor.isOpen() || !onBoard(e, element)) return;
    if (press !== null && e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      endPress();
      return;
    }
    if (currentFocus() === null) return;
    const action = mapKeyAction(keyInputOf(e, mac));
    if (action === null) return;
    // A printable key opens the field with everything selected and goes on into it, so it replaces the words.
    if (!(action.kind === 'edit' && action.caret === 'all')) e.preventDefault();
    e.stopImmediatePropagation();
    runKey(action);
  };

  // ---- clipboard ----
  const onCopy = (e: ClipboardEvent): void => {
    const f = currentFocus();
    if (f === null || deps.editor.isOpen() || isTyping(e.target) || e.clipboardData === null) return;
    const item = mapItem(f.map);
    if (item === undefined) return;
    const topic = flattenTopics(item.root).byId.get(f.topic)?.topic;
    if (topic === undefined) return;
    e.clipboardData.setData('text/plain', toOutline(topic));
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const onPaste = (e: ClipboardEvent): void => {
    const f = currentFocus();
    if (f === null || deps.editor.isOpen() || isTyping(e.target) || e.clipboardData === null || readOnly()) return;
    const text = e.clipboardData.getData('text/plain');
    if (text.trim() === '') return;
    const item = mapItem(f.map);
    if (item === undefined || item.lock === true) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const result = pasteOutline(refOf(item), f.topic, text, topicTaken);
    if (apply(f.map, result.edit, result.added === 1 ? 'Paste topic' : 'Paste outline') && result.problems.length > 0) say(result.problems.join(' '));
  };

  // ---- the Mind map tool ----
  const tool: BoardTool = {
    id: 'mindmap',
    cursor: 'crosshair',
    down: (p: BoardPointer) => {
      if (readOnly() || p.button !== 0) return false;
      const page = view.page();
      if (page === null) return false;
      const fresh = new Set<string>();
      const used = (id: string): boolean => topicTaken(id) || fresh.has(id);
      const id = freeId('map', used);
      fresh.add(id);
      const rootId = newTopicId(used);
      const size = measureTopic({ id: rootId, text: NEW_MAP_TEXT }, 1, 'rounded');
      const at = { x: Math.round(p.world.x - size.w / 2), y: Math.round(p.world.y - size.h / 2) };
      deps.commit(newMapOps({ page: page.id, id, rootId, at, text: NEW_MAP_TEXT }), 'Add mind map');
      deps.done();
      whenShown(id, rootId, 'edit-all');
      return false;
    },
  };

  // ---- drawing ----
  /** The board itself is moving the map (a drag by its central topic): the rings and buttons wait until it lands. */
  const carried = (map: string): boolean => view.moving?.(map) === true;

  const drawOverlay = (ctx: CanvasRenderingContext2D): void => {
    const theme = deps.theme();
    const camera = view.camera();
    // Slides first: the map in motion, under the rings.
    for (const id of sliding) {
      const slide = mapDraw.slide(id);
      const item = mapItem(id);
      if (slide === null || item === undefined) continue;
      const t = (win.performance.now() - slide.began) / TIDY_MS;
      const moved = movedGeometry(slide.geo, tweenAt(slide.starts, slide.geo, t));
      const scene = sceneOfMap(item, moved, { look: deps.look(), has: (other) => view.item(other) !== undefined }, { editing: mapDraw.editing(id) });
      drawMapScene(ctx, camera, scene, deps.look());
    }
    const f = currentFocus();
    const scale = camera.scale;
    const toScreen = (p: Point): Point => view.toScreen(p);
    if (hover !== null && (f === null || hover.map !== f.map || hover.topic !== f.topic) && press === null && !carried(hover.map)) {
      const geo = geometryOf(hover.map);
      const topic = geo?.byId.get(hover.topic);
      if (geo !== null && topic !== undefined && mapDraw.slide(hover.map) === null) {
        ringTopic(ctx, toScreen, scale, topic, theme, false);
        const at = togglePoint(geo, topic, TOGGLE_GAP);
        if (at !== null && !readOnly()) drawToggle(ctx, toScreen(at), theme, hover.toggle);
      }
    }
    // The topic being typed in has the text field round it instead of a ring.
    if (f !== null && press?.dragging !== true && !carried(f.map) && mapDraw.slide(f.map) === null && mapDraw.editing(f.map) !== f.topic) {
      const geo = geometryOf(f.map);
      const topic = geo?.byId.get(f.topic);
      if (geo !== null && topic !== undefined) {
        ringTopic(ctx, toScreen, scale, topic, theme, true);
        const at = togglePoint(geo, topic, TOGGLE_GAP);
        if (at !== null && !readOnly()) drawToggle(ctx, toScreen(at), theme, hover?.toggle === true && hover.topic === topic.id);
      }
    }
    aim();
    const drag = dragState();
    if (drag !== null) drawDrag(ctx, camera, toScreen, drag, theme, deps.look());
    scheduleChrome();
  };
  const stopOverlay = view.addOverlay?.(drawOverlay) ?? null;

  // ---- the chrome (positions follow the camera) ----
  function scheduleChrome(): void {
    if (chromeFrame !== 0 || disposed) return;
    chromeFrame = win.requestAnimationFrame(() => {
      chromeFrame = 0;
      updateChrome();
    });
  }

  const updateChrome = (): void => {
    if (disposed) return;
    const selection = view.selection();
    const one = selection.length === 1 ? selection[0] : undefined;
    const item = one === undefined ? undefined : mapItem(one);
    if (focus !== null && (item === undefined || item.id !== focus.map)) {
      // The map is no longer the selection: its topic is not selected either.
      focus = null;
      notify();
    }
    syncBranch();
    const off = { map: null, topic: null, plus: null, phone: coarse, collapsed: null, central: false, readOnly: readOnly() };
    if (item === undefined || press?.dragging === true || carried(item.id)) {
      chrome.update(off);
      return;
    }
    const geo = mapGeometry(item);
    const f = currentFocus();
    const topic = f === null ? undefined : geo.byId.get(f.topic);
    const locked = readOnly() || item.lock === true;
    const editing = deps.editor.isOpen();
    let box = topic === undefined ? null : toScreenBox(topic.box);
    if (editing) {
      // Only the + stays while a topic of this map is typed in, round the field as it grows.
      const field = f !== null && mapDraw.editing(f.map) === f.topic ? view.domLayer.querySelector('.dc-wb-editor[data-kind="topic"]') : null;
      if (field === null || box === null || topic === undefined) {
        chrome.update(off);
        return;
      }
      const r = field.getBoundingClientRect();
      const host = element.getBoundingClientRect();
      const pad = TOPIC_PADDING[topic.shape];
      const scale = view.camera().scale;
      const x = Math.min(box.x, r.left - host.left - pad.x * scale);
      const y = Math.min(box.y, r.top - host.top - pad.y * scale);
      box = { x, y, w: Math.max(box.x + box.w, r.right - host.left + pad.x * scale) - x, h: Math.max(box.y + box.h, r.bottom - host.top + pad.y * scale) - y };
    }
    const plus = topic === undefined || box === null || locked || coarse || mapDraw.slide(item.id) !== null ? null : plusSpots(item, geo, topic, box, view.camera().scale);
    if (editing) {
      chrome.update({ ...off, plus });
      return;
    }
    chrome.update({
      map: toScreenBox(geo.bounds),
      topic: box,
      plus,
      phone: coarse,
      collapsed: topic === undefined || topic.children === 0 ? null : topic.collapsed,
      central: topic?.parent === null,
      readOnly: locked,
    });
  };

  // ---- slides ----
  const slideLoop = (): void => {
    slideFrame = 0;
    if (disposed) return;
    for (const id of [...sliding]) {
      if (mapDraw.slide(id) !== null) continue;
      sliding.delete(id);
      mapDraw.endSlide(id);
      view.refresh?.([id]);
    }
    view.requestOverlay();
    if (sliding.size > 0) slideFrame = win.requestAnimationFrame(slideLoop);
  };
  mapDraw.setAnimator({
    canSlide: () => !reducedMotion() && view.addOverlay !== undefined && view.refresh !== undefined && !disposed,
    now: () => win.performance.now(),
    started: (id) => {
      sliding.add(id);
      if (slideFrame === 0) slideFrame = win.requestAnimationFrame(slideLoop);
    },
  });

  // ---- activate (double-click or a tap on the selected map) ----
  const activate = (id: string, world?: Point): boolean => {
    const item = mapItem(id);
    if (item === undefined) return false;
    if (readOnly()) return true;
    const geo = mapGeometry(item);
    const topic = world === undefined ? null : topicAt(geo, world, 4 / view.camera().scale);
    const target = topic ?? (focus !== null && focus.map === id ? (geo.byId.get(focus.topic) ?? null) : null) ?? geo.topics[0] ?? null;
    if (target === null) return true;
    if (tapFocused === target.id) {
      // The tap that selected this topic: a second tap types in it.
      tapFocused = null;
      return true;
    }
    setFocus({ map: id, topic: target.id });
    editTopic(id, target.id, 'end');
    return true;
  };

  element.addEventListener('pointerdown', onPointerDown, true);
  element.addEventListener('dblclick', onDoubleClick, true);
  element.addEventListener('pointermove', onPointerMove, true);
  element.addEventListener('pointerup', onPointerUp, true);
  element.addEventListener('pointercancel', onPointerCancel, true);
  element.addEventListener('pointerleave', onLeave);
  element.addEventListener('keydown', onKeyDown, true);
  element.addEventListener('copy', onCopy, true);
  element.addEventListener('paste', onPaste, true);
  // The + stays beside the field as what is typed widens it.
  element.addEventListener('input', scheduleChrome, true);

  return {
    tool,
    focus: () => currentFocus(),
    setFocus,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    activate,
    editTopic,
    enterMap: (id) => {
      const geo = geometryOf(id);
      if (geo === null) return false;
      const root = geo.topics[0];
      if (root !== undefined) setFocus({ map: id, topic: root.id });
      return true;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const handle of waits) win.cancelAnimationFrame(handle);
      waits.clear();
      if (slideFrame !== 0) win.cancelAnimationFrame(slideFrame);
      if (chromeFrame !== 0) win.cancelAnimationFrame(chromeFrame);
      element.removeEventListener('pointerdown', onPointerDown, true);
      element.removeEventListener('dblclick', onDoubleClick, true);
      element.removeEventListener('pointermove', onPointerMove, true);
      element.removeEventListener('pointerup', onPointerUp, true);
      element.removeEventListener('pointercancel', onPointerCancel, true);
      element.removeEventListener('pointerleave', onLeave);
      element.removeEventListener('keydown', onKeyDown, true);
      element.removeEventListener('copy', onCopy, true);
      element.removeEventListener('paste', onPaste, true);
      element.removeEventListener('input', scheduleChrome, true);
      delete element.dataset.mapBranch;
      stopOverlay?.();
      chrome.dispose();
      mapDraw.setAnimator(null);
      mapDraw.clear();
      // Maps that were sliding are drawn whole again.
      if (sliding.size > 0) view.refresh?.([...sliding]);
      sliding.clear();
      listeners.clear();
    },
  };
};
