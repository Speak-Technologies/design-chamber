// Notes, stickies, sections and arrows on the free canvas (documentation/features/free-canvas.md "Notes", technical AD-C6).
// They are host chrome, never frames: each is an element of the wall's world (drawn at the camera's scale, behind or over the
// boards), built with `createElement` and `textContent` only from the block tree `parseNoteText` makes, so the agent's words
// are text. The layer shows what `placeBoards` placed (the user's notes at their boxes, the agent's from design.json, an
// edited agent note with the user's text and box) and, where boards can be arranged (the full-screen page, not the rail or
// a phone), lets the user add, write, move, resize, lock and remove them and draw arrows between boards.
//
// Nothing here writes. Every change is one layout patch handed to the arrange controller (`arrange.submit` or `moveKeys`),
// which the arrange feature sends through the `layout` edit, announces with its Undo and puts back when the save fails.
//
// Input order: a press on a note never reaches the arrange controller or the input controller (the note takes it), so the
// wall does not pan or comment under it. A press anywhere else clears the note selection and goes on as it always did.
//
// Link cards (documentation/features/free-canvas.md "Link cards") are notes here too: placed, selected, moved, resized,
// locked, removed and joined by arrows the same way. What one shows is `link-card.ts`'s.

import type { LayoutPatchOp } from '../../shared/api.ts';
import type { LayoutJson } from '../../shared/layout-json.ts';
import { BOARDS_MAX, LINK_CARDS_MAX } from '../../shared/limits.ts';
import type { PlacedArrow, PlacedNote, Placement } from '../../shared/wall-place.ts';
import type { DesignSummary, StickyColor, NoteSize } from '../../shared/types.ts';
import { toast } from '../components/actions.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { openMenu, type MenuEntry } from '../components/kit.ts';
import { lockPatch, lockWants, moveOffReason, type Rect } from '../model/arrange-model.ts';
import { addLinkOp, LINK_COPY, newLinkBox } from '../model/link-card-model.ts';
import { createListeners } from '../model/listeners.ts';
import {
  ADD_HINT,
  ADD_LABEL,
  addArrowOp,
  addNoteOp,
  AGENT_BADGE,
  AGENT_EDIT_ONLY,
  ARROW_LABEL_LIMIT,
  ARROW_PICK_FROM,
  ARROW_PICK_TO,
  ARROW_SAME,
  arrowShape,
  arrowsTouching,
  cascade,
  contains,
  countText,
  DEFAULT_SIZE,
  fromBox,
  keysInside,
  MARKS_MIN_SCALE,
  membershipOps,
  movedBox,
  newBox,
  nextNoteId,
  noteChangeOp,
  noteName,
  NOTE_LOCKED,
  NOTE_PLACEHOLDER,
  readingOrder,
  removeNoteOps,
  resizedBox,
  sectionAround,
  SIZE_PX,
  sizeForZoom,
  stickyBackgroundCss,
  stickyTextPx,
  takenIds,
  TEXT_MAX,
  toRect,
  userNoteOf,
  NOTES_NEED_EDIT,
  type Corner,
  type NoteKind,
  type Point as MPoint,
} from '../model/note-model.ts';
import { revealPan } from '../model/screens-model.ts';
import { panBy } from '../../guest/camera.ts';
import { snapMove, SNAP_SCREEN_PX } from '../model/snap-model.ts';
import { dragThreshold, isDrag } from '../model/wall-input.ts';
import type { Point } from '../model/wall-model.ts';
import type { ArrangeSeam } from './arrange-controller.ts';
import type { BoardSet } from './board-set.ts';
import type { CameraController } from './camera-controller.ts';
import type { HitController } from './hit-controller.ts';
import type { LinkCards } from './link-card.ts';
import { inlineContent, noteContent } from './note-content.ts';
import { mountNotesBar, type NotesBar } from './notes-bar.ts';
import type { PopoverLayer } from './popover-layer.ts';
import type { WallContext } from './wall-context.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** A drag of an arrow's head is this many screen px long (the arrowhead keeps one size at every zoom). */
const HEAD_PX = 11;
/** A new note stays this far from the edges of the wall, px. */
const REVEAL_MARGIN = 12;
/** Notes the layer draws are capped by the layout's own cap; this only guards the loop. */
const DRAW_MAX = BOARDS_MAX;

/** What the add menu, the right-click menu and the toolbar ask for. */
export type NotesSeam = {
  /** True where notes can be changed (the full-screen page of a canvas, not the rail or a phone). False: they only show. */
  editable: boolean;
  /** Why adding or changing notes is off right now, or null. */
  offReason: () => string | null;
  /** Start a note, sticky or section at a surface point (default: the middle of the view), open for typing. A section wraps the selected boards. */
  add: (kind: NoteKind, at?: Point) => void;
  /** Draw an arrow: from the selected note or board when one is, else pick both ends. */
  startArrow: (from?: string) => void;
  /** Draw the arrow between two boards or notes at once (a drag from one to the other). */
  joinArrow: (from: string, to: string) => void;
  /** The board or note under a surface point, as an arrow's end takes it. */
  keyAt: (point: Point) => string | null;
  /** Nothing selected (a drawing was picked instead). */
  clear: () => void;
  /** The entries of the Add menu (and the right-click menu on empty wall), and what picking one does. */
  menu: () => MenuEntry[];
  run: (id: string, at?: Point) => void;
  /** The selected note's or arrow's key, or null. */
  selected: () => string | null;
  /** How a link card's design opens is the view's to say. */
  links: Pick<LinkCards, 'setOpener'>;
  /** The link cards feature gives the Add menu its entry (and takes it back with null). */
  setLinkPicker: (pick: ((at?: Point) => void) | null) => void;
  /** Put a card of `design` on the wall at a surface point (default: the middle of the view). */
  addLink: (design: Pick<DesignSummary, 'slug' | 'viewports'>, at?: Point) => void;
  /** The selection toolbar of a note, a sticky, a section or an arrow changed (selection, geometry or the camera): for the rest of the chrome. */
  onChange: (listener: () => void) => () => void;
  /** Send a nudge burst still waiting for its pause now. The feature calls it first when it unmounts, while the arrange feature still listens. */
  flush: () => void;
  dispose: () => void;
};

export type NotesDeps = {
  camera: CameraController;
  boards: BoardSet;
  arrange: ArrangeSeam;
  hit: HitController;
  popovers: PopoverLayer;
  links: LinkCards;
  /** A link in a note was pressed: the view asks the user before anything opens. */
  onLink: (url: string) => void;
};

type Entry = { key: string; note: PlacedNote; el: HTMLElement; sig: string; boxSig: string; draft: boolean };

/** A note being written for the first time: nothing is saved until it has text. */
type Draft = { id: string; kind: NoteKind; box: { x: number; y: number; w: number; h: number }; color: StickyColor; size: NoteSize; members: string[]; text: string };

type Press = { id: number; key: string; start: Point; corner: Corner | null; el: HTMLElement };
type Drag = {
  id: number;
  mode: 'move' | 'resize';
  corner: Corner | null;
  /** The notes that move: the pressed one, and a section's members that are notes. */
  noteKeys: string[];
  /** The boards that move with a section (their keys). */
  boardKeys: string[];
  starts: Map<string, Rect>;
  others: Rect[];
  delta: Point;
  start: Point;
};

type Editor = { key: string; kind: NoteKind | 'arrow'; el: HTMLElement; area: HTMLTextAreaElement | HTMLInputElement; original: string; draft: Draft | null; done: boolean };

const sameBox = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
};

export const createNotesLayer = (ctx: WallContext, deps: NotesDeps): NotesSeam => {
  const { camera, boards, arrange, hit, popovers, links } = deps;
  const { surface, scope } = ctx;
  const editable = arrange.editable;
  const changed = createListeners();

  // ---------------------------------------------------------------- the layers

  /** Sections sit under the boards, everything else over them (z-index; the boards are added to the world after these). */
  const back = h('div', { class: 'dc-notes-back' });
  const front = h('div', { class: 'dc-notes-front' });
  const arrowLayer = svg('svg', { class: 'dc-arrows', width: '1', height: '1', 'aria-hidden': 'false' });
  const labelLayer = h('div', { class: 'dc-arrow-labels' });
  front.append(arrowLayer, labelLayer);
  ctx.world.prepend(back);
  ctx.world.append(front);
  if (editable) surface.dataset.notes = 'edit';

  const entries = new Map<string, Entry>();
  const arrowEls = new Map<string, { g: SVGGElement; hit: SVGPathElement; line: SVGPathElement; head: SVGPathElement; label: HTMLElement; arrow: PlacedArrow }>();
  /** Boxes shown while a note is dragged, resized, or saved and not yet laid out again (key → box, world px). */
  const live = new Map<string, Rect>();
  /** What was sent and has not come back: the boxes and texts stay as the user left them until a newer layout.json arrives. */
  let pending: { sha: string | null; boxes: Map<string, Rect>; texts: Map<string, string> } | null = null;
  /** The last write that carried text: if the save fails it opens again with what the user typed (their input is kept). */
  let lastWrite: { key: string; kind: NoteKind; text: string; draft: Draft | null } | null = null;
  let drafts = new Map<string, Entry>();

  let selected: string | null = null;
  /** A card just added: selected once the saved layout places it. */
  let selectNext: string | null = null;
  let linkPicker: ((at?: Point) => void) | null = null;
  let press: Press | null = null;
  let drag: Drag | null = null;
  let editor: Editor | null = null;
  let arrowPick: { from: string | null; candidates: string[]; at: number; layer: HTMLElement; target: HTMLElement; hint: HTMLElement } | null = null;
  let bar: NotesBar | null = null;
  let frame = 0;

  // ---------------------------------------------------------------- reading what is placed

  const stored = (): LayoutJson | null => ctx.detail.layout?.layout ?? null;
  const placement = (): Placement | null => boards.arrangement()?.placement ?? null;
  const wallId = (): string => boards.arrangement()?.wall ?? '';
  const view = () => camera.get();
  const worldOf = (point: Point): MPoint => ({ x: (point.x - view().x) / view().scale, y: (point.y - view().y) / view().scale });
  const surfaceOf = (rect: Rect): Rect => ({ x: view().x + rect.x * view().scale, y: view().y + rect.y * view().scale, w: rect.w * view().scale, h: rect.h * view().scale });
  const local = (event: { clientX: number; clientY: number }): Point => {
    camera.followSurface();
    return ctx.local(event);
  };

  const noteOf = (key: string): PlacedNote | undefined => placement()?.notes.find((note) => note.key === key);
  const arrowOf = (key: string): PlacedArrow | undefined => placement()?.arrows.find((arrow) => arrow.key === key);
  const agentIds = (): string[] => (ctx.detail.design.notes ?? []).map((note) => note.id);
  const lockedKeys = (): string[] => [...(stored()?.locks?.boards ?? [])];
  const isLocked = (key: string): boolean => lockedKeys().includes(key);

  const baseBox = (note: PlacedNote): Rect => toRect(note.box);
  /** A note's box as it shows now: a drag or resize first, then a save on its way, then the placement. */
  const boxOfNote = (key: string): Rect | null => {
    const own = live.get(key) ?? pending?.boxes.get(key);
    if (own !== undefined) return own;
    const note = noteOf(key);
    return note === undefined ? (drafts.get(key)?.note ? baseBox((drafts.get(key) as Entry).note) : null) : baseBox(note);
  };
  /** Any board key's box as it shows now: a board or a row from the arranging, a note from here. */
  const boxOfKey = (key: string): Rect | null => (key.startsWith('a:') || key.startsWith('r:') ? arrange.boxOf(key) : key.startsWith('n:') || key.startsWith('l:') ? boxOfNote(key) : null);

  const offNow = (): string | null => {
    if (!editable) return 'Not available here.';
    if (ctx.editing && editor === null) return 'Not available here.';
    return moveOffReason({ viewing: ctx.readOnly(), mode: ctx.mode }) === null ? null : ctx.readOnly() ? moveOffReason({ viewing: true, mode: ctx.mode }) : NOTES_NEED_EDIT;
  };
  const interactive = (): boolean => offNow() === null;

  // ---------------------------------------------------------------- drawing a note

  const textOf = (note: PlacedNote): string => {
    if (note.kind === 'link') return '';
    return pending?.texts.get(note.key) ?? note.text;
  };

  const place = (el: HTMLElement, box: Rect): void => {
    el.style.transform = `translate(${box.x}px, ${box.y}px)`;
    el.style.width = `${box.w}px`;
    el.style.height = `${box.h}px`;
    el.dataset.w = String(Math.round(box.w));
  };

  const fillNote = (entry: Entry): void => {
    const { note, el } = entry;
    const locked = isLocked(note.key);
    el.dataset.edited = note.edited ? 'true' : 'false';
    el.dataset.locked = locked ? 'true' : 'false';
    el.dataset.interactive = interactive() ? 'true' : 'false';
    if (note.kind === 'link') {
      el.setAttribute('aria-label', links.nameOf(note.key));
      return;
    }
    const text = textOf(note);
    el.setAttribute('aria-label', noteName(note.kind, text, note.source === 'agent' && !note.edited));
    const chips = el.querySelector<HTMLElement>('.dc-note-chips');
    const body = el.querySelector<HTMLElement>('.dc-note-body');
    if (chips === null || body === null) return;
    const kids: Node[] = [];
    if (note.source === 'agent' && !note.edited) kids.push(h('span', { class: 'dc-note-chip', 'data-kind': 'agent', title: AGENT_EDIT_ONLY }, AGENT_BADGE));
    if (locked) kids.push(h('span', { class: 'dc-note-chip', 'data-kind': 'lock', title: 'Locked' }, icon('lock', 12)));
    chips.replaceChildren(...kids);
    if (note.kind === 'section') {
      el.dataset.title = text;
      body.replaceChildren(h('div', { class: 'dc-note-title' }, inlineContent(text, { onLink: deps.onLink })));
      return;
    }
    if (note.kind === 'sticky') {
      el.dataset.color = note.color ?? 'yellow';
      el.style.setProperty('--dc-sticky', stickyBackgroundCss(note.color ?? 'yellow'));
    } else {
      el.dataset.size = note.size ?? DEFAULT_SIZE;
      el.style.fontSize = `${SIZE_PX[note.size ?? DEFAULT_SIZE]}px`;
    }
    body.replaceChildren(noteContent(text, { onLink: deps.onLink }));
  };

  const buildNote = (note: PlacedNote, draft: boolean): Entry => {
    const el = h('div', { class: 'dc-note', role: 'group', tabindex: '0', 'data-key': note.key, 'data-kind': note.kind, 'data-source': note.source, 'data-draft': draft ? 'true' : undefined });
    const entry: Entry = { key: note.key, note, el, sig: '', boxSig: '', draft };
    (note.kind === 'section' ? back : front).append(el);
    if (note.kind === 'link') {
      links.mount(note.key, el, note.target);
      return entry;
    }
    el.append(h('div', { class: 'dc-note-chips' }), h('div', { class: 'dc-note-body' }));
    const body = el.querySelector('.dc-note-body');
    if (body !== null && (note.kind === 'note' || note.kind === 'sticky')) {
      clipOf.set(body, entry);
      clipWatch.observe(body);
    }
    return entry;
  };

  const contentSig = (note: PlacedNote): string =>
    note.kind === 'link' ? ['link', note.target, isLocked(note.key), interactive()].join('|') : [note.kind, note.source, note.edited, textOf(note), note.kind === 'sticky' ? (note.color ?? '') : note.kind === 'note' ? (note.size ?? '') : '', isLocked(note.key), interactive()].join('|');

  /**
   * A note whose text runs past its card is cut off at the edge: say so with a fade and an ellipsis (CSS, `data-clipped`), and
   * give the card the full text as its tooltip. Measured only when the text or the box changed (zoom does not change it).
   */
  const markClipped = (entry: Entry): void => {
    const { el, note } = entry;
    if (note.kind !== 'note' && note.kind !== 'sticky') return;
    const body = el.querySelector<HTMLElement>('.dc-note-body');
    if (body === null) return;
    const clipped = editor?.key !== entry.key && body.scrollHeight > body.clientHeight + 1;
    el.dataset.clipped = clipped ? 'true' : 'false';
    if (clipped) el.title = textOf(note);
    else el.removeAttribute('title');
  };

  // A card can be built before the wall is on screen (no size to measure yet): its body is measured when it first has one.
  const clipOf = new WeakMap<Element, Entry>();
  const clipWatch = new ResizeObserver((changes) => {
    for (const change of changes) {
      // A card taken off the wall is not watched any more (the observer fires once more when it goes).
      if (!change.target.isConnected) {
        clipWatch.unobserve(change.target);
        continue;
      }
      const entry = clipOf.get(change.target);
      if (entry !== undefined) markClipped(entry);
    }
  });

  const paintNote = (entry: Entry): void => {
    const sig = contentSig(entry.note);
    let measure = false;
    // The card being written in keeps its editor: it is filled again when the editor closes (which clears `sig`).
    if (sig !== entry.sig && editor?.key !== entry.key) {
      entry.sig = sig;
      fillNote(entry);
      measure = true;
    }
    const box = boxOfNote(entry.key) ?? baseBox(entry.note);
    const boxSig = `${box.x},${box.y},${box.w},${box.h}`;
    if (boxSig !== entry.boxSig) {
      entry.boxSig = boxSig;
      place(entry.el, box);
      if (entry.note.kind === 'sticky') entry.el.style.fontSize = `${stickyTextPx(box.w)}px`;
      measure = true;
    }
    if (entry.note.kind === 'link') links.update(entry.key, { box, locked: isLocked(entry.key), remove: interactive() ? () => remove(entry.key) : null });
    else if (measure) markClipped(entry);
  };

  /** The marks on a note are left off when the wall is zoomed out (one flag on each layer). */
  const paintFar = (): void => {
    const far = view().scale < MARKS_MIN_SCALE ? 'true' : 'false';
    if (back.dataset.far !== far) {
      back.dataset.far = far;
      front.dataset.far = far;
    }
  };

  const paintAll = (): void => {
    paintFar();
    const placed = placement();
    const notes = placed === null ? [] : placed.notes.slice(0, DRAW_MAX);
    const keep = new Map(notes.map((note) => [note.key, note]));
    for (const [key, entry] of entries) {
      const next = keep.get(key);
      // A card pointed at another design is built again.
      const retargeted = next?.kind === 'link' && entry.note.kind === 'link' && next.target !== entry.note.target;
      if (next !== undefined && !retargeted) continue;
      if (editor?.key === key) closeEditor(false);
      if (entry.note.kind === 'link') links.drop(key);
      entry.el.remove();
      entries.delete(key);
      if (selected === key) selected = null;
    }
    for (const note of notes) {
      let entry = entries.get(note.key);
      if (entry === undefined) {
        // A draft that has just been saved is replaced by the real note.
        drafts.get(note.key)?.el.remove();
        drafts.delete(note.key);
        entry = buildNote(note, false);
        entries.set(note.key, entry);
      } else entry.note = note;
      paintNote(entry);
      entry.el.dataset.selected = selected === note.key ? 'true' : 'false';
      if (selected === note.key && interactive() && !isLocked(note.key)) addHandles(entry);
    }
    // A link card keeps a title bar above it at every zoom: a zoomed-out section holding one puts its title higher still.
    const cards = notes.flatMap((note) => (note.kind === 'link' ? [{ key: note.key, box: boxOfNote(note.key) ?? baseBox(note) }] : []));
    for (const note of notes) {
      const el = note.kind === 'section' ? entries.get(note.key)?.el : undefined;
      if (el !== undefined) el.dataset.cards = String(keysInside(boxOfNote(note.key) ?? baseBox(note), cards).length > 0);
    }
    paintArrows();
    paintBar();
    links.sync();
    const added = selectNext === null ? undefined : entries.get(selectNext);
    if (added !== undefined) {
      selectNext = null;
      select(added.key);
      added.el.focus({ preventScroll: true });
    }
  };

  // ---------------------------------------------------------------- arrows

  const arrowEnds = (arrow: PlacedArrow): { from: Rect; to: Rect } | null => {
    const from = boxOfKey(arrow.from);
    const to = boxOfKey(arrow.to);
    return from === null || to === null ? null : { from, to };
  };

  const labelText = (arrow: PlacedArrow): string => arrow.label ?? '';

  const paintArrows = (): void => {
    const arrows = placement()?.arrows ?? [];
    const keep = new Set(arrows.map((arrow) => arrow.key));
    for (const [key, one] of arrowEls) {
      if (keep.has(key)) continue;
      one.g.remove();
      one.label.remove();
      arrowEls.delete(key);
      if (selected === key) selected = null;
    }
    const head = HEAD_PX / view().scale;
    for (const arrow of arrows) {
      let one = arrowEls.get(arrow.key);
      if (one === undefined) {
        const g = svg('g', { class: 'dc-arrow', 'data-key': arrow.key, tabindex: '0', role: 'button' });
        const hitPath = svg('path', { class: 'dc-arrow-hit', fill: 'none' });
        const line = svg('path', { class: 'dc-arrow-line', fill: 'none' });
        const headPath = svg('path', { class: 'dc-arrow-head', fill: 'none' });
        g.append(hitPath, line, headPath);
        const label = h('div', { class: 'dc-arrow-label', 'data-key': arrow.key, hidden: true });
        arrowLayer.append(g);
        labelLayer.append(label);
        one = { g, hit: hitPath, line, head: headPath, label, arrow };
        arrowEls.set(arrow.key, one);
      } else one.arrow = arrow;
      const ends = arrowEnds(arrow);
      one.g.style.display = ends === null ? 'none' : '';
      if (ends === null) {
        one.label.hidden = true;
        continue;
      }
      const shape = arrowShape(ends.from, ends.to, arrow.shape, head);
      one.hit.setAttribute('d', shape.path);
      one.line.setAttribute('d', shape.path);
      one.head.setAttribute('d', shape.head);
      one.g.dataset.selected = selected === arrow.key ? 'true' : 'false';
      one.g.dataset.interactive = interactive() ? 'true' : 'false';
      const text = labelText(arrow);
      one.g.setAttribute('aria-label', `Arrow${text === '' ? '' : `: ${text}`}`);
      // While its label is being written the input stays: a repaint (the camera moved, a save came back) must not replace it.
      const writing = editor?.key === arrow.key;
      one.label.hidden = text === '' && !writing;
      if (!writing && text !== one.label.dataset.text) {
        one.label.dataset.text = text;
        one.label.replaceChildren(inlineContent(text, { onLink: deps.onLink }));
      }
      one.label.style.transform = `translate(${shape.mid.x}px, ${shape.mid.y}px) scale(${1 / view().scale}) translate(-50%, -50%)`;
    }
  };

  // ---------------------------------------------------------------- selection

  const select = (key: string | null): void => {
    if (key === selected) return;
    const before = selected;
    selected = key;
    if (before !== null) {
      const el = entries.get(before)?.el;
      if (el !== undefined) {
        el.dataset.selected = 'false';
        el.querySelectorAll('.dc-note-handle').forEach((node) => node.remove());
      }
      const arrow = arrowEls.get(before);
      if (arrow !== undefined) arrow.g.dataset.selected = 'false';
    }
    if (key !== null) {
      // Boards and notes are never selected together: the bar of one would sit over the other.
      arrange.act({ type: 'clear' });
      const entry = entries.get(key);
      if (entry !== undefined) {
        entry.el.dataset.selected = 'true';
        if (interactive() && !isLocked(key)) addHandles(entry);
      }
      const arrow = arrowEls.get(key);
      if (arrow !== undefined) arrow.g.dataset.selected = 'true';
    }
    paintBar();
    changed.emit();
  };

  const CORNERS: readonly Corner[] = ['nw', 'ne', 'sw', 'se'];
  const addHandles = (entry: Entry): void => {
    if (entry.el.querySelector('.dc-note-handle') !== null) return;
    for (const corner of CORNERS) entry.el.append(h('span', { class: 'dc-note-handle', 'data-corner': corner, 'aria-hidden': 'true' }));
  };

  scope.add(
    arrange.onChange(() => {
      // A board was picked: the note selection goes. A camera move or a drag repaints the arrows and the bar.
      if (selected !== null && arrange.selection().length > 0) select(null);
      queue();
    }),
  );

  // A press on empty wall (or a board) clears the note selection; a note, its toolbar, a menu and an arrow keep it.
  scope.listen<PointerEvent>(
    surface,
    'pointerdown',
    (event) => {
      if (selected === null || arrowPick !== null) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.dc-note, .dc-arrow, .dc-notes-bar, .dc-popup, .dc-pop, .dc-arrow-label')) return;
      select(null);
    },
    { capture: true },
  );

  // ---------------------------------------------------------------- the toolbar

  const paintBar = (): void => {
    if (bar === null) return;
    const key = selected;
    if (key === null || !interactive()) {
      bar.hide();
      return;
    }
    const arrow = arrowOf(key);
    if (arrow !== undefined) {
      const ends = arrowEnds(arrow);
      if (ends === null) {
        bar.hide();
        return;
      }
      const shape = arrowShape(ends.from, ends.to, arrow.shape, 0);
      bar.show({ type: 'arrow', arrow, locked: false }, surfaceOf({ x: shape.mid.x - 1, y: shape.mid.y - 1, w: 2, h: 2 }));
      return;
    }
    const note = noteOf(key);
    const box = boxOfNote(key);
    if (note === undefined || box === null) {
      bar.hide();
      return;
    }
    // A link card's title bar sits above its box: the toolbar goes above that.
    const head = note.kind === 'link' ? (entries.get(key)?.el.querySelector('.dc-linkcard-head')?.getBoundingClientRect().height ?? 0) : 0;
    const shown = surfaceOf(box);
    bar.show({ type: 'note', note, locked: isLocked(key), openable: note.kind === 'link' && links.canOpen(key) }, { ...shown, y: shown.y - head, h: shown.h + head });
  };
  const queue = (): void => {
    if (frame === 0)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (ctx.disposed) return;
        paintFar();
        paintArrows();
        paintBar();
        links.sync();
      });
  };

  // ---------------------------------------------------------------- saving (always through the arrange controller)

  const submit = (patch: LayoutPatchOp[], reason: 'note' | 'move' | 'resize' | 'lock', label?: string): void => {
    if (patch.length === 0) return;
    arrange.submit({ patch, reason, count: patch.length, ...(label !== undefined ? { label } : {}) });
  };

  const markPending = (boxes: Map<string, Rect>, texts: Map<string, string>): void => {
    pending = { sha: ctx.detail.layout?.sha ?? null, boxes: new Map([...(pending?.boxes ?? []), ...boxes]), texts: new Map([...(pending?.texts ?? []), ...texts]) };
  };

  const remove = (key: string): void => {
    const note = noteOf(key);
    if (note === undefined) return;
    const off = offNow();
    if (off !== null) {
      toast('info', off);
      return;
    }
    if (isLocked(key)) {
      toast('info', note.kind === 'link' ? LINK_COPY.locked : 'This note is locked. Unlock it to delete it.');
      return;
    }
    submit(removeNoteOps(stored(), note, arrowsTouching(stored(), key)), 'note', note.kind === 'link' ? LINK_COPY.removed : `Removed the ${note.kind}`);
    select(null);
    wallFocus();
  };

  const removeArrow = (key: string): void => {
    const arrow = arrowOf(key);
    if (arrow === undefined) return;
    submit([{ remove: ['notes', arrow.id] }], 'note', 'Removed the arrow');
    select(null);
    wallFocus();
  };

  const toggleLock = (key: string): void => {
    const locked = lockedKeys();
    const lock = lockWants(locked, [key]);
    const patch = lockPatch(locked, [key], lock);
    const card = noteOf(key)?.kind === 'link';
    if (patch !== null) submit(patch, 'lock', lock ? (card ? LINK_COPY.lockedDone : 'Locked the note') : card ? LINK_COPY.unlocked : 'Unlocked the note');
  };

  const setSize = (key: string, size: NoteSize): void => {
    const note = noteOf(key);
    if (note === undefined || note.kind !== 'note') return;
    const op = noteChangeOp(stored(), note, { size });
    if (op !== null) submit([op], 'note', 'Changed the text size');
  };
  const setColor = (key: string, color: StickyColor): void => {
    const note = noteOf(key);
    if (note === undefined || note.kind !== 'sticky') return;
    const op = noteChangeOp(stored(), note, { color });
    if (op !== null) submit([op], 'note', 'Changed the colour');
  };
  const setShape = (key: string, shape: 'straight' | 'elbow'): void => {
    const arrow = arrowOf(key);
    const one = userNoteOf(stored(), arrow?.id ?? '');
    if (arrow === undefined || one === undefined || one.kind !== 'arrow' || one.shape === shape) return;
    submit([{ set: ['notes', arrow.id], value: { ...one, shape } }], 'note', 'Changed the arrow');
  };

  const wallFocus = (): void => surface.focus({ preventScroll: true });

  // ---------------------------------------------------------------- creating

  const viewCentre = (): Point => ({ x: ctx.surfaceSize.w / 2, y: ctx.surfaceSize.h / 2 });

  const add = (kind: NoteKind, at?: Point): void => {
    const off = offNow();
    if (off !== null) {
      toast('info', off === 'Not available here.' ? 'Notes can be added on the full-screen page.' : off);
      return;
    }
    if (editor !== null) closeEditor(true);
    arrowStop();
    const where = worldOf(at ?? viewCentre());
    const id = nextNoteId(kind, takenIds(stored(), agentIds()));
    let box = newBox(kind, where, view().scale);
    if (kind !== 'section') box = cascade(box, noteBoxes().map((one) => one.box), 40 / Math.max(view().scale, 0.02));
    let members: string[] = [];
    if (kind === 'section') {
      const picked = arrange.selection();
      const around = sectionAround(picked.flatMap((key) => boxOfKey(key) ?? []), view().scale);
      if (around !== null) {
        box = around;
        members = [...picked];
      } else {
        arrange.reachHeld([], box);
        const inside = keysInside(box, [...arrange.tops().map((top) => ({ key: top.key, box: top.box })), ...noteBoxes()]);
        members = inside;
      }
    }
    const size = sizeForZoom(view().scale);
    const draft: Draft = { id, kind, box, color: 'yellow', size, members, text: '' };
    const key = `n:${id}`;
    const placed: PlacedNote = kind === 'section' ? { key, id, source: 'user', kind, box: fromBox(box), text: '', members, edited: false } : { key, id, source: 'user', kind, box: fromBox(box), text: '', ...(kind === 'sticky' ? { color: 'yellow' as const } : { size }), edited: false };
    const entry = buildNote(placed, true);
    drafts.set(key, entry);
    paintNote(entry);
    arrange.act({ type: 'clear' });
    select(null);
    openEditor(entry, draft);
    // Added near an edge, or in the rail: the wall moves just enough to show it whole.
    const covered = camera.coveredInsets();
    const pan = revealPan(surfaceOf(box), { w: ctx.surfaceSize.w - covered.right, h: ctx.surfaceSize.h - Math.max(covered.bottom, toolRowPx()) }, REVEAL_MARGIN);
    if (kind !== 'section' && (pan.dx !== 0 || pan.dy !== 0)) camera.set(panBy(view(), pan.dx, pan.dy), true);
  };
  /** What the row of tools covers at the wall's foot (feature-draw.ts keeps it on the design). */
  const toolRowPx = (): number => Number.parseFloat(getComputedStyle(surface).getPropertyValue('--dc-tool-row')) || 0;

  /** A new link card: at the point (or the middle of the view), clear of the other notes, in the section it lands in. */
  const addLink = (design: Pick<DesignSummary, 'slug' | 'viewports'>, at?: Point): void => {
    const off = offNow();
    if (off !== null) {
      toast('info', off === 'Not available here.' ? LINK_COPY.addOff : off);
      return;
    }
    if ((stored()?.notes ?? []).filter((note) => note.kind === 'link').length >= LINK_CARDS_MAX) {
      toast('info', LINK_COPY.full);
      return;
    }
    if (editor !== null) closeEditor(true);
    arrowStop();
    const id = nextNoteId('link', takenIds(stored(), agentIds()));
    const box = cascade(newLinkBox(design.viewports, worldOf(at ?? viewCentre()), view().scale), noteBoxes().map((one) => one.box), 40 / Math.max(view().scale, 0.02));
    selectNext = `l:${id}`;
    submit([addLinkOp(id, wallId(), box, design.slug), ...membershipOps(stored(), wallId(), new Map([[`l:${id}`, box]]))], 'note', LINK_COPY.added);
  };

  /** The notes and link cards (not sections, not arrows) as boxes, for sections to take in and for snapping. */
  const noteBoxes = (): { key: string; box: Rect }[] =>
    (placement()?.notes ?? []).flatMap((note) => {
      if (note.kind === 'section') return [];
      const box = boxOfNote(note.key);
      return box === null ? [] : [{ key: note.key, box }];
    });

  // ---------------------------------------------------------------- writing in place

  const openEditor = (entry: Entry, draft: Draft | null, text?: string): void => {
    if (editor !== null) closeEditor(true);
    const note = entry.note;
    if (note.kind === 'link') return;
    const kind = note.kind;
    const original = text ?? (draft !== null ? '' : textOf(note));
    const area: HTMLTextAreaElement | HTMLInputElement =
      kind === 'section'
        ? h('input', { class: 'dc-note-edit', type: 'text', value: original, maxlength: TEXT_MAX[kind], 'aria-label': 'Section title', placeholder: NOTE_PLACEHOLDER[kind], autocomplete: 'off', spellcheck: 'false' })
        : h('textarea', { class: 'dc-note-edit', 'aria-label': kind === 'sticky' ? 'Sticky text' : 'Note text', placeholder: NOTE_PLACEHOLDER[kind], maxlength: TEXT_MAX[kind] });
    if (area instanceof HTMLTextAreaElement) area.value = original;
    else area.value = original;
    const counter = h('span', { class: 'dc-note-count', 'aria-live': 'polite', hidden: true });
    const body = entry.el.querySelector<HTMLElement>('.dc-note-body');
    if (body === null) return;
    body.replaceChildren(area, counter);
    entry.el.dataset.editing = 'true';
    // The card is open for writing: no cut-off mark and no tooltip of its own text.
    entry.el.dataset.clipped = 'false';
    entry.el.removeAttribute('title');
    editor = { key: entry.key, kind, el: entry.el, area, original, draft, done: false };
    ctx.editing = true;
    hit.clearHover();
    popovers.closeForMove();
    const count = (): void => {
      const max = TEXT_MAX[kind];
      const left = area.value.length;
      counter.hidden = left < max * 0.8;
      counter.textContent = countText(left, max);
    };
    count();
    area.addEventListener('input', count);
    const field: HTMLElement = area;
    field.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        // The first words of a new one are kept, as on the whiteboard; a change to an old one is cancelled.
        closeEditor(draft !== null);
        if (draft !== null) wallFocus();
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || kind === 'section')) {
        event.preventDefault();
        closeEditor(true);
      }
    });
    area.addEventListener('blur', () => closeEditor(true));
    for (const type of ['pointerdown', 'dblclick', 'click', 'wheel'] as const) area.addEventListener(type, (event) => event.stopPropagation());
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  };

  const edit = (key: string): void => {
    if (!interactive()) return;
    const entry = entries.get(key) ?? drafts.get(key);
    if (entry !== undefined && entry.note.kind !== 'link') openEditor(entry, null);
  };

  /** Close the editor: `save` writes what was typed (blur, Ctrl+Enter); otherwise it is dropped (Escape on one that was there). */
  const closeEditor = (save: boolean): void => {
    const current = editor;
    if (current === null || current.done) return;
    current.done = true;
    editor = null;
    ctx.editing = false;
    delete current.el.dataset.editing;
    const text = current.area.value.replace(/\r\n?/g, '\n');
    const entry = entries.get(current.key) ?? drafts.get(current.key);
    if (entry !== undefined) {
      entry.sig = '';
      paintNote(entry);
    }
    const draft = current.draft;
    if (current.kind === 'arrow') {
      current.area.remove();
      writeArrowLabel(current.key, text, save);
      return;
    }
    const kind = current.kind;
    if (draft !== null) {
      if (!save || text.trim() === '') {
        entry?.el.remove();
        drafts.delete(current.key);
        wallFocus();
        return;
      }
      draft.text = text;
      const layout = stored();
      submit([addNoteOp(kind, draft.id, wallId(), draft.box, text, { color: draft.color, size: draft.size, members: draft.members }), ...membershipFor(layout, draft)], 'note', `Added ${kind === 'note' ? 'a note' : kind === 'sticky' ? 'a sticky' : 'a section'}`);
      lastWrite = { key: current.key, kind, text, draft };
      if (entry !== undefined) {
        entry.note = { ...entry.note, text } as PlacedNote;
        entry.sig = '';
        paintNote(entry);
        entry.el.dataset.saving = 'true';
      }
      markPending(new Map([[current.key, toRect(fromBox(draft.box))]]), new Map());
      return;
    }
    if (!save) {
      wallFocus();
      return;
    }
    const note = noteOf(current.key);
    if (note === undefined || note.kind === 'link') return;
    if (text.trim() === '') {
      remove(current.key);
      return;
    }
    if (text === current.original) {
      entry?.el.focus({ preventScroll: true });
      return;
    }
    const op = noteChangeOp(stored(), note, { text });
    if (op !== null) {
      submit([op], 'note', `Changed the ${note.kind}`);
      lastWrite = { key: current.key, kind, text, draft: null };
      markPending(new Map(), new Map([[current.key, text]]));
    }
    entries.get(current.key)?.el.focus({ preventScroll: true });
  };

  /** A new note dropped into a section's box joins it (a note made inside a section belongs to it). */
  const membershipFor = (layout: LayoutJson | null, draft: Draft): LayoutPatchOp[] =>
    draft.kind === 'section' ? [] : membershipOps(layout, wallId(), new Map([[`n:${draft.id}`, { x: draft.box.x, y: draft.box.y, w: draft.box.w, h: draft.box.h }]]));

  /** A save failed: what the user typed opens again, so nothing they wrote is lost. */
  scope.add(
    arrange.onRevert(() => {
      pending = null;
      live.clear();
      const again = lastWrite;
      lastWrite = null;
      paintAll();
      if (again === null) return;
      const entry = entries.get(again.key) ?? drafts.get(again.key);
      if (entry !== undefined) {
        delete entry.el.dataset.saving;
        openEditor(entry, again.draft, again.text);
      }
    }),
  );

  // ---------------------------------------------------------------- pointer: select, move, resize

  const targetEntry = (target: EventTarget | null): Entry | null => {
    const el = target instanceof Element ? target.closest<HTMLElement>('.dc-note') : null;
    const key = el?.dataset.key;
    return key === undefined ? null : (entries.get(key) ?? drafts.get(key) ?? null);
  };

  const onDown = (event: PointerEvent): void => {
    if (event.button !== 0 || arrowPick !== null) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.dc-note-edit, .dc-note-link')) return;
    const arrowEl = target?.closest<SVGElement>('.dc-arrow');
    if (arrowEl !== null && arrowEl !== undefined) {
      if (!interactive() && !editable) return;
      event.stopPropagation();
      const key = arrowEl.dataset.key;
      if (key !== undefined) select(key);
      (arrowEl as unknown as HTMLElement).focus?.({ preventScroll: true });
      return;
    }
    const entry = targetEntry(event.target);
    if (entry === null || entry.draft) return;
    if (!interactive()) return;
    event.stopPropagation();
    // The press is the note's: no pan, no comment under it.
    if (editor !== null && editor.key !== entry.key) closeEditor(true);
    select(entry.key);
    entry.el.focus({ preventScroll: true });
    const corner = target?.closest<HTMLElement>('.dc-note-handle')?.dataset.corner as Corner | undefined;
    press = { id: event.pointerId, key: entry.key, start: local(event), corner: corner ?? null, el: entry.el };
    try {
      entry.el.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already up: its pointerup ends the press.
    }
  };

  /** The note a section moves with it: members that are notes, and the boards. */
  const membersOf = (note: PlacedNote): { notes: string[]; boards: string[] } => {
    if (note.kind !== 'section') return { notes: [], boards: [] };
    const known = new Set(arrange.tops().map((top) => top.key));
    return {
      notes: note.members.filter((key) => (key.startsWith('n:') || key.startsWith('l:')) && key !== note.key && noteOf(key) !== undefined),
      boards: note.members.filter((key) => known.has(key)),
    };
  };

  const beginDrag = (current: Press): boolean => {
    const note = noteOf(current.key);
    if (note === undefined) return false;
    if (isLocked(current.key)) {
      toast('info', note.kind === 'link' ? LINK_COPY.lockedMove : NOTE_LOCKED);
      return false;
    }
    const resize = current.corner !== null;
    // A section takes its screens along, those the watch playback has not shown yet too.
    if (note.kind === 'section') arrange.reachHeld(note.members, boxOfNote(current.key));
    const members = resize ? { notes: [], boards: [] } : membersOf(note);
    const lockedMember = [...members.notes, ...members.boards].some((key) => isLocked(key) || arrange.tops().some((top) => top.key === key && top.locked));
    if (lockedMember) {
      toast('info', 'Something in this section is locked. Unlock it to move the section.');
      return false;
    }
    const noteKeys = [current.key, ...members.notes];
    const starts = new Map<string, Rect>();
    for (const key of noteKeys) {
      const box = boxOfNote(key);
      if (box !== null) starts.set(key, { ...box });
    }
    for (const key of members.boards) {
      const box = arrange.boxOf(key);
      if (box !== null) starts.set(key, { ...box });
    }
    const moving = new Set([...noteKeys, ...members.boards]);
    const others: Rect[] = [...arrange.tops().filter((top) => !moving.has(top.key)).map((top) => top.box), ...noteBoxes().filter((one) => !moving.has(one.key)).map((one) => one.box)];
    drag = { id: current.id, mode: resize ? 'resize' : 'move', corner: current.corner, noteKeys, boardKeys: members.boards, starts, others, delta: { x: 0, y: 0 }, start: current.start };
    surface.dataset.arranging = 'true';
    popovers.closeForMove();
    hit.clearHover();
    bar?.hide();
    return true;
  };

  const dragTo = (at: Point, free: boolean): void => {
    if (drag === null) return;
    const scale = view().scale;
    const raw = { x: (at.x - drag.start.x) / scale, y: (at.y - drag.start.y) / scale };
    const first = drag.noteKeys[0];
    if (first === undefined) return;
    if (drag.mode === 'resize' && drag.corner !== null) {
      const note = noteOf(first);
      const start = drag.starts.get(first);
      if (note === undefined || start === undefined) return;
      const box = resizedBox(note.kind, start, drag.corner, Math.round(raw.x), Math.round(raw.y), note.kind === 'sticky');
      live.set(first, box);
      drag.delta = { x: box.w - start.w, y: box.h - start.h };
      refresh(first);
      return;
    }
    const union = [...drag.starts.values()].reduce<Rect | null>((sum, box) => (sum === null ? { ...box } : { x: Math.min(sum.x, box.x), y: Math.min(sum.y, box.y), w: Math.max(sum.x + sum.w, box.x + box.w) - Math.min(sum.x, box.x), h: Math.max(sum.y + sum.h, box.y + box.h) - Math.min(sum.y, box.y) }), null);
    if (union === null) return;
    const snapped = snapMove({ x: union.x + raw.x, y: union.y + raw.y, w: union.w, h: union.h }, drag.others, SNAP_SCREEN_PX / scale, !free);
    const delta = { x: Math.round(raw.x + snapped.dx), y: Math.round(raw.y + snapped.dy) };
    arrange.guides(snapped.guides);
    if (delta.x === drag.delta.x && delta.y === drag.delta.y) return;
    drag.delta = delta;
    for (const key of drag.noteKeys) {
      const start = drag.starts.get(key);
      if (start !== undefined) live.set(key, { x: start.x + delta.x, y: start.y + delta.y, w: start.w, h: start.h });
      refresh(key);
    }
    if (drag.boardKeys.length > 0) arrange.preview(new Map(drag.boardKeys.map((key) => [key, { dx: delta.x, dy: delta.y }] as const)));
    queue();
  };

  const refresh = (key: string): void => {
    const entry = entries.get(key);
    if (entry !== undefined) paintNote(entry);
    queue();
  };

  const finishDrag = (cancel: boolean): void => {
    const current = drag;
    drag = null;
    delete surface.dataset.arranging;
    arrange.guides([]);
    if (current === null) return;
    const clear = (): void => {
      for (const key of current.noteKeys) live.delete(key);
      arrange.preview(null);
      for (const key of current.noteKeys) refresh(key);
    };
    if (cancel || (current.delta.x === 0 && current.delta.y === 0)) {
      clear();
      paintBar();
      return;
    }
    const layout = stored();
    const first = current.noteKeys[0];
    const placed = first === undefined ? undefined : noteOf(first);
    if (first === undefined || placed === undefined) {
      clear();
      return;
    }
    if (current.mode === 'resize') {
      const box = live.get(first);
      live.delete(first);
      if (box === undefined) return;
      const op = noteChangeOp(layout, placed, { box });
      if (op === null) {
        refresh(first);
        return;
      }
      const ops = [op];
      // A section that grew or shrank takes in the boards and notes whose centre is now inside it.
      const one = userNoteOf(layout, placed.id);
      if (placed.kind === 'section' && one?.kind === 'section') {
        arrange.reachHeld([], box);
        const members = keysInside(box, [...arrange.tops().map((top) => ({ key: top.key, box: top.box })), ...noteBoxes()]);
        ops[0] = { set: ['notes', placed.id], value: { ...one, ...box, members } };
      }
      markPending(new Map([[first, box]]), new Map());
      submit(ops, 'resize', placed.kind === 'link' ? LINK_COPY.resized : `Resized the ${placed.kind}`);
      refresh(first);
      return;
    }
    const ops: LayoutPatchOp[] = [];
    const boxes = new Map<string, Rect>();
    for (const key of current.noteKeys) {
      const note = noteOf(key);
      const start = current.starts.get(key);
      if (note === undefined || start === undefined) continue;
      const box = movedBox(start, current.delta.x, current.delta.y);
      boxes.set(key, box);
      const op = noteChangeOp(layout, note, { box });
      if (op !== null) ops.push(op);
    }
    // A note dropped into a section joins it, out of one leaves it; a section moving keeps its members as they are.
    if (placed.kind !== 'section') ops.push(...membershipOps(layout, wallId(), new Map([[first, boxes.get(first) ?? movedBox(current.starts.get(first) ?? { x: 0, y: 0, w: 0, h: 0 }, current.delta.x, current.delta.y)]]), undefined));
    markPending(boxes, new Map());
    if (current.boardKeys.length > 0) {
      const sent = arrange.moveKeys(current.boardKeys, current.delta.x, current.delta.y, ops, 'move', undefined, false);
      if (!sent) clear();
    } else submit(ops, 'move');
    for (const key of current.noteKeys) live.delete(key);
    for (const key of current.noteKeys) refresh(key);
  };

  const onMove = (event: PointerEvent): void => {
    const current = press;
    if (current === null || event.pointerId !== current.id) return;
    event.stopPropagation();
    const at = local(event);
    if (drag === null) {
      if (!isDrag(current.start, at, dragThreshold(event.pointerType))) return;
      if (!beginDrag(current)) {
        press = null;
        return;
      }
    }
    dragTo(at, event.ctrlKey || event.metaKey);
  };

  const onUp = (event: PointerEvent): void => {
    const current = press;
    if (current === null || event.pointerId !== current.id) return;
    event.stopPropagation();
    press = null;
    try {
      current.el.releasePointerCapture(event.pointerId);
    } catch {
      // Released already.
    }
    finishDrag(event.type === 'pointercancel');
  };

  for (const layer of [back, front]) {
    layer.addEventListener('pointerdown', onDown);
    layer.addEventListener('pointermove', onMove);
    layer.addEventListener('pointerup', onUp);
    layer.addEventListener('pointercancel', onUp);
    layer.addEventListener('dblclick', (event) => {
      if (!interactive()) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.dc-note-edit')) return;
      const arrowLabel = target?.closest<HTMLElement>('.dc-arrow-label');
      const arrowEl = target?.closest<SVGElement>('.dc-arrow');
      const arrowKey = arrowLabel?.dataset.key ?? arrowEl?.dataset.key;
      event.stopPropagation();
      if (arrowKey !== undefined) {
        editArrowLabel(arrowKey);
        return;
      }
      const entry = targetEntry(event.target);
      if (entry === null || entry.draft) return;
      if (entry.note.kind === 'link') links.open(entry.key);
      else openEditor(entry, null);
    });
    layer.addEventListener('contextmenu', (event) => {
      if (!interactive()) return;
      const target = event.target instanceof Element ? event.target : null;
      const arrowKey = target?.closest<HTMLElement | SVGElement>('.dc-arrow, .dc-arrow-label')?.getAttribute('data-key') ?? null;
      const entry = targetEntry(event.target);
      const key = arrowKey ?? entry?.key ?? null;
      if (key === null || entry?.draft === true) return;
      event.preventDefault();
      event.stopPropagation();
      select(key);
      openAt(event, noteMenu(key), (id) => runNoteMenu(id, key));
    });
  }
  // The wheel and the pinch belong to the wall: a note does not scroll.
  // Keys on a note (or an arrow) that has focus.
  const onKey = (event: KeyboardEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    if (target === null || target.closest('.dc-note-edit') !== null) return;
    const holder = target.closest<HTMLElement | SVGElement>('.dc-note, .dc-arrow');
    const key = holder?.getAttribute('data-key') ?? null;
    if (key === null) return;
    const mod = event.ctrlKey || event.metaKey;
    // A card opens from the keyboard everywhere, also where nothing can be changed.
    if (key.startsWith('l:') && event.key === 'Enter' && !mod) {
      if (!links.open(key)) return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!interactive()) return;
    const arrow = arrowOf(key);
    if (event.key === 'Enter' && !mod) {
      event.preventDefault();
      event.stopPropagation();
      if (arrow !== undefined) editArrowLabel(key);
      else edit(key);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      if (arrow !== undefined) removeArrow(key);
      else remove(key);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      select(null);
      wallFocus();
    } else if (mod && event.shiftKey && event.key.toLowerCase() === 'l' && arrow === undefined) {
      event.preventDefault();
      event.stopPropagation();
      toggleLock(key);
    } else if (arrow === undefined && event.key.startsWith('Arrow') && !mod) {
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      if (event.altKey) resizeBy(key, dx * 5, dy * 5);
      else nudge(key, dx, dy);
    }
  };
  for (const layer of [back, front]) {
    layer.addEventListener('keydown', onKey);
    layer.addEventListener('focusin', (event) => {
      const entry = targetEntry(event.target);
      const arrowKey = event.target instanceof Element ? event.target.closest<SVGElement>('.dc-arrow')?.dataset.key : undefined;
      if (entry !== null && !entry.draft && interactive() && event.target instanceof Element && event.target.matches(':focus-visible')) select(entry.key);
      else if (arrowKey !== undefined && interactive() && event.target instanceof Element && event.target.matches(':focus-visible')) select(arrowKey);
    });
  }

  // ---------------------------------------------------------------- keyboard moves and resizes (a click alternative to dragging)

  let nudging: { key: string; dx: number; dy: number; resize: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
  const NUDGE_MS = 400;
  const flushNudge = (): void => {
    const current = nudging;
    if (current === null) return;
    clearTimeout(current.timer);
    nudging = null;
    const note = noteOf(current.key);
    const start = (current.resize ? undefined : pending?.boxes.get(current.key)) ?? (note === undefined ? null : baseBox(note));
    if (note === undefined || start === null || start === undefined) {
      live.delete(current.key);
      return;
    }
    const from = baseBox(note);
    const box = current.resize ? resizedBox(note.kind, from, 'se', current.dx, current.dy, note.kind === 'sticky') : movedBox(from, current.dx, current.dy);
    const ops: LayoutPatchOp[] = [];
    const op = noteChangeOp(stored(), note, { box });
    if (op !== null) ops.push(op);
    if (!current.resize && note.kind !== 'section') ops.push(...membershipOps(stored(), wallId(), new Map([[current.key, box]])));
    live.delete(current.key);
    markPending(new Map([[current.key, box]]), new Map());
    submit(ops, current.resize ? 'resize' : 'move', current.resize ? (note.kind === 'link' ? LINK_COPY.resized : `Resized the ${note.kind}`) : undefined);
    refresh(current.key);
  };
  const nudgeOrResize = (key: string, dx: number, dy: number, resize: boolean): void => {
    const note = noteOf(key);
    if (note === undefined) return;
    if (isLocked(key)) {
      toast('info', note.kind === 'link' ? LINK_COPY.lockedMove : NOTE_LOCKED);
      return;
    }
    if (nudging !== null && (nudging.key !== key || nudging.resize !== resize)) flushNudge();
    const next = { key, dx: (nudging?.dx ?? 0) + dx, dy: (nudging?.dy ?? 0) + dy, resize };
    if (nudging !== null) clearTimeout(nudging.timer);
    nudging = { ...next, timer: setTimeout(flushNudge, NUDGE_MS) };
    const from = baseBox(note);
    live.set(key, resize ? resizedBox(note.kind, from, 'se', next.dx, next.dy, note.kind === 'sticky') : movedBox(from, next.dx, next.dy));
    refresh(key);
  };
  const nudge = (key: string, dx: number, dy: number): void => nudgeOrResize(key, dx, dy, false);
  const resizeBy = (key: string, dx: number, dy: number): void => nudgeOrResize(key, dx, dy, true);

  // ---------------------------------------------------------------- arrows: label, shape, picking the ends

  const editArrowLabel = (key: string): void => {
    const arrow = arrowEls.get(key);
    if (arrow === undefined || !interactive()) return;
    if (editor !== null) closeEditor(true);
    const input = h('input', { class: 'dc-arrow-edit', type: 'text', value: labelText(arrow.arrow), maxlength: ARROW_LABEL_LIMIT, 'aria-label': 'Arrow label', placeholder: 'Label', autocomplete: 'off', spellcheck: 'false' });
    arrow.label.hidden = false;
    arrow.label.replaceChildren(input);
    arrow.label.dataset.text = '\u0000';
    editor = { key, kind: 'arrow', el: arrow.label, area: input, original: labelText(arrow.arrow), draft: null, done: false };
    ctx.editing = true;
    hit.clearHover();
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        closeEditor(false);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        closeEditor(true);
      }
    });
    input.addEventListener('blur', () => closeEditor(true));
    for (const type of ['pointerdown', 'dblclick', 'click'] as const) input.addEventListener(type, (event) => event.stopPropagation());
    input.focus({ preventScroll: true });
    input.select();
  };

  const writeArrowLabel = (key: string, text: string, save: boolean): void => {
    const arrow = arrowOf(key);
    const one = userNoteOf(stored(), arrow?.id ?? '');
    const el = arrowEls.get(key);
    if (el !== undefined) el.label.dataset.text = '\u0000';
    if (arrow !== undefined && one !== undefined && one.kind === 'arrow' && save) {
      const label = text.trim();
      if (label !== (arrow.label ?? '')) {
        const { label: _old, ...rest } = one;
        submit([{ set: ['notes', arrow.id], value: label === '' ? rest : { ...rest, label } }], 'note', 'Changed the arrow');
      }
    }
    paintArrows();
    wallFocus();
  };

  const pickLayerFor = (): HTMLElement => h('div', { class: 'dc-arrow-pick', tabindex: '0', role: 'application', 'aria-label': 'Choose where the arrow goes' });

  const candidates = (): { key: string; box: Rect }[] => [...arrange.tops().map((top) => ({ key: top.key, box: top.box })), ...(placement()?.notes ?? []).map((note) => ({ key: note.key, box: boxOfNote(note.key) ?? baseBox(note) }))];

  const keyAtPoint = (at: Point): string | null => {
    const world = worldOf(at);
    // Notes sit over the boards, and a section only counts where nothing else is.
    const notes = candidates().filter((one) => one.key.startsWith('n:') || one.key.startsWith('l:'));
    const over = [...notes].reverse().find((one) => contains(one.box, world) && noteOf(one.key)?.kind !== 'section');
    if (over !== undefined) return over.key;
    const board = arrange.keyAt(at);
    if (board !== null) return board;
    return [...notes].reverse().find((one) => contains(one.box, world))?.key ?? null;
  };

  const arrowStop = (): void => {
    const current = arrowPick;
    if (current === null) return;
    arrowPick = null;
    current.layer.remove();
    current.target.remove();
    current.hint.remove();
    delete surface.dataset.arrowing;
    wallFocus();
  };

  const highlight = (key: string | null): void => {
    const current = arrowPick;
    if (current === null) return;
    const box = key === null ? null : boxOfKey(key);
    current.target.hidden = box === null;
    if (box === null) return;
    const shown = surfaceOf(box);
    current.target.style.transform = `translate(${shown.x}px, ${shown.y}px)`;
    current.target.style.width = `${shown.w}px`;
    current.target.style.height = `${shown.h}px`;
  };

  const finishArrow = (from: string, to: string): void => {
    if (from === to) {
      toast('info', ARROW_SAME);
      return;
    }
    const id = nextNoteId('arrow', takenIds(stored(), agentIds()));
    submit([addArrowOp(id, wallId(), from, to)], 'note', 'Added an arrow');
    arrowStop();
  };

  const pickKey = (key: string): void => {
    const current = arrowPick;
    if (current === null) return;
    if (current.from === null) {
      current.from = key;
      current.hint.textContent = ARROW_PICK_TO;
      current.candidates = readingOrder(candidates()).filter((one) => one !== key);
      current.at = -1;
      highlight(null);
      return;
    }
    finishArrow(current.from, key);
  };

  const startArrow = (start?: string): void => {
    const off = offNow();
    if (off !== null) {
      toast('info', off === 'Not available here.' ? 'Arrows can be drawn on the full-screen page.' : off);
      return;
    }
    if (editor !== null) closeEditor(true);
    arrowStop();
    const picked = start !== undefined ? start : selected !== null && noteOf(selected) !== undefined ? selected : arrange.selection().length === 1 ? (arrange.selection()[0] ?? null) : null;
    const layer = pickLayerFor();
    const target = h('div', { class: 'dc-arrow-target', hidden: true, 'aria-hidden': 'true' });
    const hint = h('p', { class: 'dc-notes-hint', role: 'status' }, picked === null ? ARROW_PICK_FROM : ARROW_PICK_TO);
    ctx.overlay.append(layer, target, hint);
    surface.dataset.arrowing = 'true';
    arrowPick = { from: picked, candidates: readingOrder(candidates()).filter((one) => one !== picked), at: -1, layer, target, hint };
    arrange.act({ type: 'clear' });
    select(null);
    layer.addEventListener('pointermove', (event) => highlight(keyAtPoint(local(event))));
    layer.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      event.preventDefault();
    });
    layer.addEventListener('pointerup', (event) => {
      event.stopPropagation();
      const key = keyAtPoint(local(event));
      if (key !== null) pickKey(key);
    });
    layer.addEventListener('keydown', (event) => {
      const current = arrowPick;
      if (current === null) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        arrowStop();
        return;
      }
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
      if (step !== 0 && current.candidates.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        current.at = (current.at + step + current.candidates.length) % current.candidates.length;
        highlight(current.candidates[current.at] ?? null);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        const key = current.candidates[current.at];
        if (key !== undefined) pickKey(key);
      }
    });
    layer.addEventListener('blur', () => {
      // Clicking away from the picker ends it, as Escape does.
      setTimeout(() => {
        if (arrowPick?.layer === layer && document.activeElement !== layer) arrowStop();
      }, 0);
    });
    layer.focus({ preventScroll: true });
  };

  // ---------------------------------------------------------------- menus

  const menuAnchor = h('span', { class: 'dc-notes-menu-anchor', tabindex: '-1', 'aria-label': 'Note actions' });
  menuAnchor.addEventListener('focus', () => (selected !== null && entries.get(selected) !== undefined ? entries.get(selected)?.el.focus({ preventScroll: true }) : wallFocus()));
  ctx.overlay.append(menuAnchor);

  const openAt = (event: MouseEvent, items: MenuEntry[], onSelect: (id: string) => void): void => {
    const box = surface.getBoundingClientRect();
    menuAnchor.style.transform = `translate(${event.clientX - box.left}px, ${event.clientY - box.top}px)`;
    openMenu(menuAnchor, items, onSelect);
  };

  const noteMenu = (key: string): MenuEntry[] => {
    const arrow = arrowOf(key);
    if (arrow !== undefined) return [{ id: 'edit', label: 'Edit label' }, { id: 'shape', label: arrow.shape === 'straight' ? 'Use right angles' : 'Use a straight line' }, { separator: true }, { id: 'remove', label: 'Remove arrow', destructive: true }];
    const locked = isLocked(key);
    const card = noteOf(key)?.kind === 'link';
    return [
      ...(!card ? [{ id: 'edit', label: 'Edit text', hint: 'Enter' }] : links.canOpen(key) ? [{ id: 'open', label: LINK_COPY.open, hint: 'Enter' }] : []),
      { id: 'arrow', label: 'Draw an arrow from here' },
      { id: 'lock', label: locked ? 'Unlock' : 'Lock' },
      { separator: true },
      { id: 'remove', label: card ? LINK_COPY.remove : 'Remove', destructive: true },
    ];
  };
  const runNoteMenu = (id: string, key: string): void => {
    const arrow = arrowOf(key);
    if (id === 'edit') {
      if (arrow !== undefined) editArrowLabel(key);
      else edit(key);
    } else if (id === 'open') links.open(key);
    else if (id === 'shape' && arrow !== undefined) setShape(key, arrow.shape === 'straight' ? 'elbow' : 'straight');
    else if (id === 'arrow') startArrow();
    else if (id === 'lock') toggleLock(key);
    else if (id === 'remove') {
      if (arrow !== undefined) removeArrow(key);
      else remove(key);
    }
  };

  const menu = (): MenuEntry[] => {
    const off = offNow();
    const reason = off === null ? undefined : off === 'Not available here.' ? 'Notes can be added on the full-screen page.' : off;
    const entry = (id: NoteKind | 'arrow' | 'link', label: string, hint?: string): MenuEntry => ({ id, label, ...(hint !== undefined ? { hint } : {}), ...(reason !== undefined ? { disabled: true, reason } : {}) });
    return [entry('note', ADD_LABEL.note, ADD_HINT.note), entry('sticky', ADD_LABEL.sticky, ADD_HINT.sticky), entry('section', ADD_LABEL.section, ADD_HINT.section), entry('arrow', 'Add arrow'), ...(linkPicker === null ? [] : [entry('link', LINK_COPY.add)])];
  };

  // ---------------------------------------------------------------- the toolbar, built once

  bar = editable
    ? mountNotesBar(ctx.overlay, () => ({ width: ctx.surfaceSize.w, height: ctx.surfaceSize.h }), {
        edit: () => {
          if (selected === null) return;
          if (selected.startsWith('l:')) links.open(selected);
          else if (arrowOf(selected) !== undefined) editArrowLabel(selected);
          else edit(selected);
        },
        size: (size) => selected !== null && setSize(selected, size),
        color: (color) => selected !== null && setColor(selected, color),
        shape: (shape) => selected !== null && setShape(selected, shape),
        arrow: () => startArrow(),
        lock: () => selected !== null && toggleLock(selected),
        remove: () => {
          if (selected === null) return;
          if (arrowOf(selected) !== undefined) removeArrow(selected);
          else remove(selected);
        },
      })
    : null;

  // ---------------------------------------------------------------- following the wall

  const laid = (): void => {
    // The saved layout has arrived (or another one): what was shown while it was on its way is no longer needed.
    if (pending !== null && (ctx.detail.layout?.sha ?? null) !== pending.sha) {
      pending = null;
      lastWrite = null;
    }
    // A section held in the hand keeps its boards in the hand when the wall is laid out again mid-drag (KI-72).
    if (drag !== null && drag.boardKeys.length > 0 && (drag.delta.x !== 0 || drag.delta.y !== 0)) {
      const { boardKeys, delta } = drag;
      arrange.preview(new Map(boardKeys.map((key) => [key, { dx: delta.x, dy: delta.y }] as const)));
    }
    for (const [key, entry] of drafts) {
      if (noteOf(key) !== undefined || pending === null) {
        if (editor?.key === key) continue;
        entry.el.remove();
        drafts.delete(key);
      }
    }
    paintAll();
  };
  scope.add(boards.onLayout(laid));
  // A card's title arrives with the designs list, after the card is on the wall.
  scope.add(
    links.onChange(() => {
      for (const entry of entries.values()) if (entry.note.kind === 'link') entry.el.setAttribute('aria-label', links.nameOf(entry.key));
      paintBar();
    }),
  );
  laid();

  const run = (id: string, at?: Point): void => {
    if (id === 'note' || id === 'sticky' || id === 'section') add(id, at);
    else if (id === 'arrow') startArrow();
    else if (id === 'link') linkPicker?.(at);
  };

  return {
    editable,
    offReason: offNow,
    add,
    startArrow,
    joinArrow: finishArrow,
    keyAt: keyAtPoint,
    clear: () => select(null),
    menu,
    run,
    selected: () => selected,
    links,
    setLinkPicker: (pick) => {
      linkPicker = pick;
    },
    addLink,
    onChange: changed.add,
    flush: () => {
      if (nudging !== null) flushNudge();
    },
    dispose: () => {
      if (nudging !== null) flushNudge();
      if (editor !== null) closeEditor(false);
      arrowStop();
      if (frame !== 0) cancelAnimationFrame(frame);
      clipWatch.disconnect();
      bar?.dispose();
      menuAnchor.remove();
      back.remove();
      front.remove();
      delete surface.dataset.notes;
      delete surface.dataset.arranging;
    },
  };
};
