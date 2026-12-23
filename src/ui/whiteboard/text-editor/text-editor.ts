// The board's text editor (WB AD-15): a host input field over the item being edited, in the board view's DOM layer,
// placed, turned and scaled with the camera so it stays on the item while the board pans and zooms. The field is a
// plain `<textarea>`: the browser does typing, the caret, selection, IME composition, spelling and the phone keyboard,
// and nothing the browser makes ever becomes markup. Its text is see-through; a mirror under it shows the same words
// with their marks and list markers, built from the run model with `textContent` only. Each change the field makes is
// read as one replaced range and applied to the run model (model/board/text/edit-text.ts), which cleans the text and
// holds it to the caps.
//
// Keys: Escape, Ctrl/Cmd+Enter and leaving the field all finish (one transaction, one undo step), Enter
// adds a line (or finishes a title or a label), Ctrl/Cmd+B, I, U, Shift+X, E and K set marks, Tab indents a list, and
// Ctrl/Cmd+Z undoes typing inside the field. None of them act while an IME is composing. On a phone the board moves
// so the field sits above the keyboard, and the formatting bar sits on top of the keyboard.

import { h } from '../../components/dom.ts';
import { icon } from '../../components/icons.ts';
import { BOARD_TEXT_MAX, BOARD_TITLE_MAX } from '../../../shared/limits.ts';
import { boardFontStack } from '../../../shared/board/fonts/faces.ts';
import { indentBlocks, markdownShortcut, runsToPlain, setLink, toggleBlock, toggleMark, type RichMark } from '../../../shared/board/rich-text.ts';
import type { SceneLook } from '../../../shared/board/scene/build.ts';
import type { TypedWords } from '../../../guest/whiteboard/draft.ts';
import type { BoardFile, BoardFont, BoardItem, BoardOp, BoardProps, BoardRichBlockType, BoardTextSize, RichText } from '../../../shared/board/schema.ts';
import type { JsonValue } from '../../../shared/types.ts';
import type { Box, Point } from '../../model/board/geometry.ts';
import { roundUnit } from '../../model/board/geometry.ts';
import { barPlace, editBoxFor, editorTransform, keyboardHeight, keyboardLift, labelBox, newTextBox, readableScale, revealCamera, revealTarget, type EditBox, type LayoutCache, type RevealArea } from '../../model/board/text/edit-box.ts';
import { frameAabb } from '../../model/board/geometry.ts';
import { ROTATE_OFFSET_PX } from '../../model/board/transform.ts';
import { applyChange, blockAt, capLine, capText, diffText, endListAt, isBlank, linkAt, marksOver, type Marks } from '../../model/board/text/edit-text.ts';
import { hasMarkers, mirrorBlocks } from '../../model/board/text/mirror.ts';
import type { BoardView } from '../render/board-view-types.ts';

/** Room kept beside a mind map topic's field when the view follows it (screen px). */
const TOPIC_REVEAL_SIDE_PX = 40;

export type EditTarget =
  /** A sticky, text, shape or section (its title). */
  | { kind: 'item'; id: string }
  /** A connector's label, edited where it sits on the line. */
  | { kind: 'label'; id: string; at: Point }
  /** A text item that exists only once something is typed (the Text tool). `width` is fixed when it was dragged. `ops`: what `create` would commit. */
  | { kind: 'new-text'; at: Point; width: number | null; style: { size: BoardTextSize | null; font: BoardFont | null; color: string | null }; create: (text: RichText, box: Box) => void; ops: (text: RichText, box: Box) => BoardOp[] }
  /**
   * A mind map's topic (`id` is the map's): the map says where the field goes for what is typed (`box`, null once the
   * topic is gone), what saving it is (`save`), and may take a key first (`key`, true when used: Enter adds a sibling).
   * The map leaves the topic's words out of its own drawing while the field is open, until `closed`.
   */
  | {
      kind: 'topic';
      id: string;
      field: string;
      value: RichText;
      box: (value: RichText) => EditBox | null;
      save: (value: RichText) => { ops: BoardOp[]; label: string };
      key?: (e: KeyboardEvent) => boolean;
      closed?: () => void;
      /** The map went away while the field was open: the ops that put `value` into the topic of `map` once it is back. */
      keep?: (value: RichText, map: BoardItem) => BoardOp[];
    };

export type OpenOptions = {
  /** Where the caret starts: at the end (default), the whole text selected, or a text offset. */
  caret?: 'end' | 'all' | number;
  /** Runs once the field has closed with no words in it (a sticky just made and left empty goes again). */
  whenBlank?: () => void;
};

export type CloseReason = 'commit' | 'cancel' | 'removed';

/**
 * What was typed in a field whose item went away (`removed`), as the ops that put it back into `item` (the item as it
 * was, added back first). Empty when nothing needs writing.
 */
export type KeptWords = (item: BoardItem) => BoardOp[];

export type TextEditorDeps = {
  view: BoardView;
  /** The board now, for `typed`. */
  board?: () => BoardFile | null;
  /** One transaction (one undo step). */
  commit: (ops: BoardOp[], label: string) => void;
  /** The board's look as the view draws it now (sizes, padding, ink). */
  look: () => SceneLook;
  /** A sentence for screen readers (the editor also shows it under the field when it is about a limit). */
  announce?: (text: string) => void;
  /**
   * The editor closed. `removed`: the item went away while it was open (the editor's notices say so); `kept` then
   * holds what was typed, to go back in with the item, and `words` it as plain text (for the notice).
   */
  onClose?: (id: string | null, reason: CloseReason, kept?: KeptWords, words?: string) => void;
  /**
   * What of the board can be seen past the bars floating over it (px in the view), and the least zoom to type at.
   * When typing starts the camera moves so the whole field shows there. Absent or null: the camera stays.
   */
  reveal?: () => { area: RevealArea; minScale: number; minTextPx?: number; edge?: number } | null;
  /** Typing started (true) or ended: the chrome can step back while the field is open. */
  onTyping?: (on: boolean) => void;
};

export type TextEditor = {
  open: (target: EditTarget, options?: OpenOptions) => void;
  close: (reason?: 'commit' | 'cancel') => void;
  isOpen: () => boolean;
  /** The words typed so far, as closing the field would save them; null when there are none, or the field was emptied. */
  typed: () => TypedWords | null;
  /** The item being edited (null for a new text not made yet, or when closed). */
  editingId: () => string | null;
  /** The field, while open (tests and the a11y tree). */
  input: () => HTMLTextAreaElement | null;
  dispose: () => void;
};

/** Typing pauses longer than this start a new step of the field's own undo. */
const HISTORY_PAUSE_MS = 600;
const HISTORY_MAX = 200;

const CAP_NOTE = `Text is limited to ${BOARD_TEXT_MAX.toLocaleString('en')} characters, so the rest was left out.`;
const TITLE_NOTE = `Titles and labels are limited to ${BOARD_TITLE_MAX} characters, so the rest was left out.`;
const LINK_NOTE = 'Use a web address that starts with https:// or http://.';

const MARK_KEYS: Readonly<Record<string, RichMark>> = { b: 'b', i: 'i', u: 'u', e: 'code' };

const FIELD_NAMES: Readonly<Record<string, string>> = {
  sticky: 'Sticky note text',
  text: 'Text',
  shape: 'Shape text',
  section: 'Section title',
  label: 'Connector label',
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const richOf = (value: unknown): RichText => (typeof value === 'string' || isRecord(value) ? (value as RichText) : '');

/** The pixel value of a custom property on the root, or 0. */
const rootPx = (doc: Document, name: string): number => {
  const raw = doc.defaultView?.getComputedStyle(doc.documentElement).getPropertyValue(name).trim() ?? '';
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
};

export const createTextEditor = (deps: TextEditorDeps): TextEditor => {
  const view = deps.view;
  const doc = view.element.ownerDocument;
  const win = doc.defaultView ?? window;

  type Session = {
    target: EditTarget;
    id: string | null;
    edit: EditBox;
    rich: boolean;
    /** The value being typed: rich text, or a plain line (title, label). */
    value: RichText;
    /** The value the field opened with. */
    original: RichText;
    /** The board and the item as the field opened on them: what was typed is told apart from what the agent did since. */
    on: BoardFile | null;
    was: BoardItem | undefined;
    root: HTMLElement;
    mirror: HTMLElement;
    input: HTMLTextAreaElement;
    bar: HTMLElement | null;
    note: HTMLElement;
    composing: boolean;
    /** Marks switched on or off at a collapsed caret, for what is typed next. */
    pending: Marks | null;
    pendingAt: number;
    history: Array<{ value: RichText; caret: number }>;
    future: Array<{ value: RichText; caret: number }>;
    lastPush: number;
    /** One update asked for the next frame (the mirror changed), or 0. */
    raf: number;
    lastPlace: string;
    /** The camera moved up for the phone keyboard: put back on close. */
    lifted: number;
    /** The field's size when it was last brought into the clear (`revealField`). */
    revealed: string;
    cleanup: Array<() => void>;
    whenBlank: (() => void) | undefined;
    measured: { w: number; h: number };
    linkField: HTMLElement | null;
    /** Text layouts kept between keystrokes. */
    cache: LayoutCache;
  };

  let session: Session | null = null;
  let disposed = false;

  const plainOf = (value: RichText): string => runsToPlain(value);

  // ---- mirror ----
  const renderMirror = (s: Session): void => {
    const composing = s.composing ? { start: s.input.selectionStart, end: s.input.selectionEnd } : null;
    const blocks = s.rich ? mirrorBlocks(s.value, composing) : mirrorBlocks(String(s.value), composing);
    const gutter = s.rich && hasMarkers(blocks);
    s.root.dataset.gutter = gutter ? 'true' : 'false';
    const nodes: HTMLElement[] = [];
    for (const block of blocks) {
      const line = h('div', { class: 'dc-wb-editor-block' });
      if (block.marker !== null) line.append(h('span', { class: 'dc-wb-editor-marker', 'data-checked': block.checked ? 'true' : 'false' }, block.marker));
      for (const piece of block.pieces) {
        const span = h('span', null, piece.t);
        const classes: string[] = [];
        if (piece.marks.b) classes.push('dc-m-b');
        if (piece.marks.i) classes.push('dc-m-i');
        if (piece.marks.u) classes.push('dc-m-u');
        if (piece.marks.s) classes.push('dc-m-s');
        if (piece.marks.code) classes.push('dc-m-code');
        if (piece.link) classes.push('dc-m-link');
        if (piece.composing) classes.push('dc-m-ime');
        if (classes.length > 0) span.className = classes.join(' ');
        line.append(span);
      }
      nodes.push(line);
    }
    s.mirror.replaceChildren(...nodes);
    // A mark or a list marker can change the field's size: it is measured again on the next frame.
    soon(s);
  };

  // ---- size and place ----
  /** Size the field to its text the way the item grows (down, right or not at all), in board units. */
  const fit = (s: Session): void => {
    const e = s.edit;
    const style = s.root.style;
    if (e.grow === 'right') {
      // Auto width: as wide as the longest line, at least one letter.
      s.root.dataset.grow = 'right';
      style.width = 'max-content';
      const w = Math.max(e.size, Math.ceil(s.mirror.offsetWidth) + 2);
      style.width = `${w}px`;
      const hgt = Math.max(e.size * e.lineHeight, s.mirror.offsetHeight);
      style.height = `${hgt}px`;
      s.measured = { w, h: hgt };
      return;
    }
    // A box that does not grow (a shape, a fixed sticky, a title) clips what is typed past it; the field scrolls.
    s.root.dataset.grow = e.grow;
    style.width = `${e.box.w}px`;
    const content = s.mirror.offsetHeight;
    const hgt = e.grow === 'down' ? Math.max(e.box.h, content) : e.box.h;
    style.height = `${hgt}px`;
    // Middle and bottom alignment: the field cannot centre its text, so both layers are padded down by the room left.
    const room = Math.max(0, hgt - content);
    const top = e.valign === 'middle' ? room / 2 : e.valign === 'bottom' ? room : 0;
    s.root.style.setProperty('--dc-wb-editor-top', `${top}px`);
    s.measured = { w: e.box.w, h: hgt };
  };

  /** The sticky's fit for what is typed now (its size steps down while typing, never back up). */
  const refreshBox = (s: Session): boolean => {
    const next = boxFor(s);
    if (next === null) return false;
    // A theme switch (or forced colours) changes the ink and a sticky's fill: the field repaints with the board.
    const changed = next.size !== s.edit.size || next.box.h !== s.edit.box.h || next.box.w !== s.edit.box.w || next.ink !== s.edit.ink || next.backing?.fill !== s.edit.backing?.fill;
    s.edit = next;
    if (changed) applyFont(s);
    return true;
  };

  const boxFor = (s: Session): EditBox | null => {
    const t = s.target;
    if (t.kind === 'new-text') {
      const at = s.edit.box;
      return { ...s.edit, box: { ...at } };
    }
    if (t.kind === 'topic') return t.box(s.value);
    const item = view.item(t.id);
    if (t.kind === 'label') {
      return item === undefined ? null : labelBox(item, t.at, deps.look());
    }
    const frame = view.itemFrame(t.id);
    if (item === undefined || frame === undefined) return null;
    return editBoxFor(item, frame, deps.look(), s.rich ? s.value : undefined, s.cache);
  };

  const applyFont = (s: Session): void => {
    const e = s.edit;
    const style = s.root.style;
    style.fontFamily = boardFontStack(e.font);
    style.fontSize = `${e.size}px`;
    style.lineHeight = String(e.lineHeight);
    style.fontWeight = e.bold ? '700' : '400';
    style.textAlign = e.align;
    // The scene's ink for this text (a board colour), so the words keep their colour while they are edited.
    style.color = e.ink;
    s.input.style.caretColor = e.ink;
    // Over a screen the words keep the edge they are drawn with.
    style.textShadow = e.halo === undefined ? '' : ['1px 1px', '-1px 1px', '1px -1px', '-1px -1px', '0 0'].map((at) => `${at} 2px ${e.halo}`).join(', ');
    // A sticky's own fill out to its edges (the shadow is the padding), the same colour as the sticky under it.
    style.background = e.backing?.fill ?? '';
    style.boxShadow = e.backing ? `0 0 0 ${e.backing.pad}px ${e.backing.fill}` : '';
    s.root.dataset.kind = e.kind;
    s.root.dataset.valign = e.valign;
  };

  /** Put the editor, its bar and its note over the item as the camera shows it now. */
  const place = (s: Session, force = false): void => {
    const camera = view.camera();
    const key = `${camera.x},${camera.y},${camera.scale},${s.edit.box.x},${s.edit.box.y},${s.edit.box.w},${s.edit.box.h},${s.edit.rotation},${s.measured.w},${s.measured.h}`;
    if (!force && key === s.lastPlace) return;
    s.lastPlace = key;
    s.root.style.transform = editorTransform(s.edit, view.toScreen, camera.scale);
    const r = s.root.getBoundingClientRect();
    const layer = view.domLayer.getBoundingClientRect();
    const top = r.top - layer.top;
    const bottom = r.bottom - layer.top;
    const left = r.left - layer.left;
    const keyboard = keyboardNow();
    const phone = keyboard > 0;
    if (s.bar) {
      s.bar.dataset.dock = phone ? 'keyboard' : 'float';
      // A narrow board (the rail at 320 px): tighter buttons, so the bar stays on one row.
      s.bar.dataset.compact = layer.width < 380 ? 'true' : 'false';
      if (phone) {
        s.bar.style.transform = '';
        s.bar.style.bottom = `${Math.max(0, layer.bottom - (win.innerHeight - keyboard))}px`;
      } else {
        s.bar.style.bottom = '';
        // Above the whole item (not only its text box), clear of the selection's rotate handle.
        const around = itemOnScreen(s, layer) ?? { top, bottom, left };
        const spot = barPlace(around, { w: s.bar.offsetWidth || 300, h: s.bar.offsetHeight || 40 }, { w: layer.width, h: layer.height }, ROTATE_OFFSET_PX + 14);
        s.bar.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
      }
    }
    const noteY = Math.min(layer.height - 32, bottom + 8);
    s.note.style.transform = `translate(${Math.round(Math.max(4, Math.min(layer.width - 260, left)))}px, ${Math.round(noteY)}px)`;
  };

  /** The edited item's box on screen, px in the layer (turned items: the box around their corners). */
  const itemOnScreen = (s: Session, layer: DOMRect): { top: number; bottom: number; left: number } | null => {
    if (s.target.kind !== 'item') return null;
    const f = view.itemFrame(s.target.id);
    if (f === undefined) return null;
    const c = { x: f.x + f.w / 2, y: f.y + f.h / 2 };
    const rad = (f.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const corners = [
      [f.x, f.y],
      [f.x + f.w, f.y],
      [f.x, f.y + f.h],
      [f.x + f.w, f.y + f.h],
    ].map(([x = 0, y = 0]) => view.toScreen({ x: c.x + (x - c.x) * cos - (y - c.y) * sin, y: c.y + (x - c.x) * sin + (y - c.y) * cos }));
    const host = view.element.getBoundingClientRect();
    const dx = host.left - layer.left;
    const dy = host.top - layer.top;
    return { top: Math.min(...corners.map((p) => p.y)) + dy, bottom: Math.max(...corners.map((p) => p.y)) + dy, left: Math.min(...corners.map((p) => p.x)) + dx };
  };

  const keyboardNow = (): number => {
    const vv = win.visualViewport;
    return keyboardHeight(rootPx(doc, '--dc-keyboard'), win.innerHeight, vv ? { height: vv.height, offsetTop: vv.offsetTop } : null);
  };

  /**
   * Typing starts: move the camera so the whole field shows clear of the bars over the board (and the keyboard with
   * the formatting bar on it), zoomed in to a readable size on the rail and the phone. Eased, cut under reduced
   * motion. True when the camera moved.
   */
  const revealField = (s: Session): boolean => {
    const ask = deps.reveal?.() ?? null;
    if (ask === null) return false;
    const keyboard = keyboardNow();
    const barH = s.bar ? s.bar.offsetHeight : 0;
    const host = view.element.getBoundingClientRect();
    // Docked, the bar sits on the keyboard's top edge or on the board's foot, whichever is higher (as `place` puts it),
    // so it covers its own height above that, plus any of the board the keyboard is over. Floating, the bar needs room
    // above the field.
    const covered = keyboard > 0 ? Math.max(0, keyboard - (win.innerHeight - host.bottom)) + barH : 0;
    const area = { ...ask.area, bottom: Math.max(ask.area.bottom, covered) };
    const room = keyboard > 0 || s.bar === null ? 0 : barH + ROTATE_OFFSET_PX + 14;
    // What is typed can make the field wider or taller than its box (auto width, a topic): the field as it is now.
    const box = { ...s.edit.box, w: Math.max(s.edit.box.w, s.measured.w), h: Math.max(s.edit.box.h, s.measured.h) };
    s.revealed = `${box.w},${box.h}`;
    // A topic's own edge and its + buttons reach past its field: they are kept off the board's sides too.
    const side = s.edit.kind === 'topic' ? TOPIC_REVEAL_SIDE_PX / view.camera().scale : 0;
    const least = readableScale(ask, s.edit.size);
    const frame = s.id === null ? undefined : view.itemFrame(s.id);
    const target = revealTarget({ ...box, x: box.x - side, w: box.w + side * 2 }, frame === undefined ? null : frameAabb(frame), area, Math.max(view.camera().scale, least), room, ask.edge ?? 0);
    const next = revealCamera(view.camera(), target, area, least, room);
    if (next === null) return false;
    view.setCamera(next, { animate: keyboard <= 0 });
    place(s, true);
    return true;
  };

  /** On a phone, move the board up so the field clears the keyboard (and the bar on it). */
  const clearKeyboard = (s: Session): void => {
    const keyboard = keyboardNow();
    if (keyboard <= 0) return;
    const layer = view.domLayer.getBoundingClientRect();
    const r = s.root.getBoundingClientRect();
    const barH = s.bar ? s.bar.offsetHeight : 0;
    // The docked bar's top: on the keyboard, or on the board's foot when the board ends above the keyboard.
    const lift = keyboardLift(r.bottom - layer.top, Math.min(win.innerHeight, layer.bottom + keyboard) - layer.top, keyboard + barH);
    if (lift <= 0) return;
    const camera = view.camera();
    view.setCamera({ ...camera, y: camera.y - lift });
    s.lifted += lift;
    place(s, true);
  };

  /**
   * Follow the board: run after each frame the view draws (the camera, the page, the size or the theme changed) and
   * once after the mirror changed. Nothing runs while the board and the field are still.
   */
  const follow = (s: Session): void => {
    if (session !== s || disposed) return;
    // The item went away (the agent removed it, or a page switch): close without saving.
    if (s.target.kind !== 'new-text' && view.item(s.target.id) === undefined) {
      finish('removed');
      return;
    }
    if (!s.composing && refreshBox(s)) fit(s);
    place(s);
  };

  const soon = (s: Session): void => {
    if (s.raf !== 0) return;
    s.raf = win.requestAnimationFrame(() => {
      s.raf = 0;
      follow(s);
    });
  };

  // ---- the value ----
  const setValue = (s: Session, value: RichText, caret: number | null): void => {
    s.value = value;
    const plain = s.rich ? plainOf(value) : String(value);
    if (!s.composing && s.input.value !== plain) {
      s.input.value = plain;
      if (caret !== null) {
        const at = Math.max(0, Math.min(plain.length, caret));
        s.input.setSelectionRange(at, at);
      }
    }
    renderMirror(s);
    refreshBox(s);
    fit(s);
    updateBar(s);
    place(s);
    // The field grew with what was typed (a topic grows to the right): keep all of it in the clear.
    if (s.revealed !== `${Math.max(s.edit.box.w, s.measured.w)},${Math.max(s.edit.box.h, s.measured.h)}`) revealField(s);
  };

  const showNote = (s: Session, text: string, tone: 'info' | 'warning'): void => {
    s.note.textContent = text;
    s.note.dataset.tone = tone;
    s.note.hidden = text === '';
    if (text !== '') deps.announce?.(text);
  };

  const pushHistory = (s: Session, force: boolean): void => {
    const now = win.performance.now();
    if (!force && now - s.lastPush < HISTORY_PAUSE_MS && s.history.length > 0) return;
    s.history.push({ value: s.value, caret: s.input.selectionEnd });
    if (s.history.length > HISTORY_MAX) s.history.shift();
    s.future = [];
    s.lastPush = now;
  };

  /** Read what the field holds now into the value (one replaced range), clean it and hold it to the caps. */
  const readInput = (s: Session, inputType: string): void => {
    const before = s.rich ? plainOf(s.value) : String(s.value);
    const after = s.input.value;
    const caret = s.input.selectionEnd;
    const change = diffText(before, after, caret);
    if (change === null) {
      renderMirror(s);
      return;
    }
    pushHistory(s, change.inserted.includes('\n') || change.inserted.includes(' '));
    if (!s.rich) {
      const line = capLine(after, s.edit.max);
      if (line.clipped) showNote(s, TITLE_NOTE, 'warning');
      setValue(s, line.text, s.composing ? null : Math.min(caret, line.text.length));
      return;
    }
    let next = applyChange(s.value, change, s.pending);
    let at = change.start + change.inserted.length;
    // Cleaning may have dropped characters: put the caret after what was kept.
    const cleanedLength = plainOf(next).length - (before.length - change.removed);
    at = change.start + Math.max(0, cleanedLength);
    if (!s.composing && /^insert(Text|ReplacementText)?$/.test(inputType) && /[ `*]$/.test(change.inserted)) {
      const shortcut = markdownShortcut(next, at);
      if (shortcut !== null) {
        next = shortcut.text;
        at = shortcut.caret;
      }
    }
    const capped = capText(next, s.edit.max);
    if (capped.clipped) showNote(s, CAP_NOTE, 'warning');
    setValue(s, capped.text, s.composing ? null : Math.min(at, plainOf(capped.text).length));
    updateBar(s);
  };

  // ---- marks and blocks ----
  const range = (s: Session): { start: number; end: number } => ({ start: Math.min(s.input.selectionStart, s.input.selectionEnd), end: Math.max(s.input.selectionStart, s.input.selectionEnd) });

  const toggle = (s: Session, mark: RichMark): void => {
    const r = range(s);
    if (r.start === r.end) {
      // A collapsed caret: the mark applies to what is typed next.
      const now = s.pending ?? marksOver(s.value, r);
      const next: Marks = { ...now };
      if (next[mark]) delete next[mark];
      else next[mark] = true;
      s.pending = next;
      s.pendingAt = r.start;
    } else {
      pushHistory(s, true);
      s.value = toggleMark(s.value, r, mark);
      renderMirror(s);
    }
    updateBar(s);
  };

  const block = (s: Session, type: BoardRichBlockType): void => {
    pushHistory(s, true);
    setValue(s, toggleBlock(s.value, range(s), type), null);
    updateBar(s);
  };

  // ---- the bar ----
  type BarButton = { el: HTMLButtonElement; pressed: (s: Session) => boolean };
  const barButtons: BarButton[] = [];

  const makeBar = (s: Session): HTMLElement => {
    barButtons.length = 0;
    const bar = h('div', { class: 'dc-wb-editor-bar', role: 'toolbar', 'aria-label': 'Text formatting' });
    const button = (label: string, key: string, content: Node | string, action: () => void, pressed: (s2: Session) => boolean, extra = ''): HTMLButtonElement => {
      const el = h('button', { type: 'button', class: `dc-wb-editor-btn ${extra}`.trim(), 'aria-label': label, title: key === '' ? label : `${label} (${key})`, 'aria-pressed': 'false', tabindex: '-1' }, content);
      // Keep the caret in the field: a press must not take focus from it.
      el.addEventListener('pointerdown', (e) => e.preventDefault());
      el.addEventListener('click', () => {
        const cur = session;
        if (cur === null) return;
        action();
        cur.input.focus({ preventScroll: true });
      });
      barButtons.push({ el, pressed });
      return el;
    };
    const mod = /Mac|iPhone|iPad/i.test(win.navigator.platform) ? 'Cmd' : 'Ctrl';
    const markPressed = (mark: RichMark) => (s2: Session): boolean => (s2.pending ?? marksOver(s2.value, range(s2)))[mark] === true;
    const blockPressed = (type: BoardRichBlockType) => (s2: Session): boolean => blockAt(s2.value, s2.input.selectionStart).block?.type === type;
    bar.append(
      button('Bold', `${mod}+B`, h('b', null, 'B'), () => toggle(s, 'b'), markPressed('b')),
      button('Italic', `${mod}+I`, h('i', null, 'I'), () => toggle(s, 'i'), markPressed('i')),
      button('Underline', `${mod}+U`, h('u', null, 'U'), () => toggle(s, 'u'), markPressed('u')),
      button('Strikethrough', `${mod}+Shift+X`, h('s', null, 'S'), () => toggle(s, 's'), markPressed('s')),
      button('Code', `${mod}+E`, h('code', null, '{ }'), () => toggle(s, 'code'), markPressed('code')),
      button('Link', `${mod}+K`, icon('link', 16), () => openLink(s), (s2) => linkAt(s2.value, s2.input.selectionEnd) !== null),
      h('span', { class: 'dc-wb-editor-sep', 'aria-hidden': 'true' }),
      button('Bulleted list', '', icon('list', 16), () => block(s, 'li'), blockPressed('li')),
      button('Numbered list', '', h('span', null, '1.'), () => block(s, 'oli'), blockPressed('oli')),
      button('Checklist', '', icon('check', 16), () => block(s, 'check'), blockPressed('check')),
    );
    return bar;
  };

  const updateBar = (s: Session): void => {
    if (s.bar === null) return;
    for (const b of barButtons) b.el.setAttribute('aria-pressed', String(b.pressed(s)));
    // On a mind map topic the bar would sit over the topics around it: with a mouse it shows only while words are
    // selected or the link field is open. On a touch screen it is docked on the keyboard and covers none.
    if (s.edit.kind !== 'topic' || win.matchMedia('(pointer: coarse)').matches) return;
    const idle = s.input.selectionStart === s.input.selectionEnd && s.linkField === null;
    if (s.bar.hidden === idle) return;
    s.bar.hidden = idle;
    if (!idle) place(s, true);
  };

  /** The link field: a web address for the selected text (or the link under the caret), Apply or Remove. */
  const openLink = (s: Session): void => {
    if (s.bar === null) return;
    closeLink(s);
    const r = range(s);
    const current = linkAt(s.value, r.end) ?? '';
    const field = h('input', { type: 'url', class: 'dc-wb-editor-link-input', 'aria-label': 'Link address', placeholder: 'https://', spellcheck: 'false', autocomplete: 'off' });
    field.value = current;
    const error = h('p', { class: 'dc-wb-editor-link-error', role: 'alert', hidden: true });
    const apply = (): void => {
      const href = field.value.trim();
      const target = r.start === r.end ? null : r;
      if (target === null) {
        error.textContent = 'Select the words to link first.';
        error.hidden = false;
        return;
      }
      const next = href === '' ? setLink(s.value, target, null) : setLink(s.value, target, href);
      if (next === null) {
        error.textContent = LINK_NOTE;
        error.hidden = false;
        field.setAttribute('aria-invalid', 'true');
        return;
      }
      pushHistory(s, true);
      s.value = next;
      renderMirror(s);
      closeLink(s);
      s.input.focus({ preventScroll: true });
      s.input.setSelectionRange(target.start, target.end);
      updateBar(s);
    };
    const remove = h('button', { type: 'button', class: 'dc-wb-editor-btn dc-wb-editor-text-btn' }, 'Remove link');
    remove.addEventListener('click', () => {
      field.value = '';
      apply();
    });
    const ok = h('button', { type: 'button', class: 'dc-wb-editor-btn dc-wb-editor-text-btn', 'data-primary': 'true' }, 'Apply');
    ok.addEventListener('click', apply);
    field.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        apply();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeLink(s);
        s.input.focus({ preventScroll: true });
      }
    });
    const wrap = h('div', { class: 'dc-wb-editor-link' }, field, ok, current !== '' ? remove : null, error);
    s.linkField = wrap;
    s.bar.append(wrap);
    s.bar.dataset.link = 'open';
    field.focus({ preventScroll: true });
  };

  const closeLink = (s: Session): void => {
    s.linkField?.remove();
    s.linkField = null;
    if (s.bar) delete s.bar.dataset.link;
  };

  // ---- keys ----
  const onKey = (s: Session, e: KeyboardEvent): void => {
    // Nothing acts while an IME composes: its own Enter and Escape choose and cancel candidates.
    if (e.isComposing || s.composing || e.keyCode === 229) return;
    if (s.target.kind === 'topic' && s.target.key?.(e) === true) return;
    const mac = /Mac|iPhone|iPad/i.test(win.navigator.platform);
    const command = mac ? e.metaKey : e.ctrlKey;
    // Escape keeps what was typed, as clicking away does: nothing typed is lost to a key pressed to get out.
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish('commit');
      return;
    }
    if (e.key === 'Enter') {
      if (command || !s.edit.multiline) {
        e.preventDefault();
        e.stopPropagation();
        finish('commit');
        return;
      }
      if (s.rich && !e.shiftKey) {
        const here = blockAt(s.value, s.input.selectionStart);
        if (here.empty && here.block !== null && here.block.type !== 'p' && s.input.selectionStart === s.input.selectionEnd) {
          // Enter on an empty list item ends the list.
          e.preventDefault();
          pushHistory(s, true);
          setValue(s, endListAt(s.value, here.index), s.input.selectionStart);
          updateBar(s);
        }
      }
      return;
    }
    if (e.key === 'Backspace' && s.rich && s.input.selectionStart === s.input.selectionEnd) {
      const here = blockAt(s.value, s.input.selectionStart);
      if (here.block !== null && here.block.type !== 'p' && here.empty) {
        e.preventDefault();
        pushHistory(s, true);
        setValue(s, endListAt(s.value, here.index), s.input.selectionStart);
        updateBar(s);
        return;
      }
    }
    if (e.key === 'Tab' && s.rich) {
      const here = blockAt(s.value, s.input.selectionStart);
      if (here.block !== null && here.block.type !== 'p') {
        e.preventDefault();
        pushHistory(s, true);
        setValue(s, indentBlocks(s.value, range(s), e.shiftKey ? -1 : 1), null);
        return;
      }
      return;
    }
    if (!command || e.altKey) return;
    const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : '';
    if (letter === 'z' || (letter === 'y' && !mac)) {
      e.preventDefault();
      const redo = letter === 'y' || e.shiftKey;
      undoTyping(s, redo);
      return;
    }
    if (!s.rich) return;
    const mark = e.shiftKey ? (letter === 'x' ? 's' : undefined) : MARK_KEYS[letter];
    if (mark !== undefined) {
      e.preventDefault();
      toggle(s, mark);
      return;
    }
    if (letter === 'k' && !e.shiftKey) {
      e.preventDefault();
      openLink(s);
    }
  };

  const undoTyping = (s: Session, redo: boolean): void => {
    const from = redo ? s.future : s.history;
    const to = redo ? s.history : s.future;
    const step = from.pop();
    if (step === undefined) return;
    to.push({ value: s.value, caret: s.input.selectionEnd });
    s.pending = null;
    setValue(s, step.value, step.caret);
    s.lastPush = 0;
    updateBar(s);
  };

  // ---- open and close ----
  const open = (target: EditTarget, options: OpenOptions = {}): void => {
    if (disposed) return;
    if (session !== null) finish('commit');
    const cache: LayoutCache = new Map();
    let edit: EditBox | null;
    let value: RichText;
    let rich = true;
    let id: string | null = null;
    if (target.kind === 'new-text') {
      edit = newTextBox(target.at, deps.look(), target.style, target.width);
      value = '';
    } else if (target.kind === 'topic') {
      if (view.item(target.id) === undefined) return;
      id = target.id;
      value = capText(target.value).text;
      edit = target.box(value);
    } else {
      const item = view.item(target.id);
      if (item === undefined) return;
      id = target.id;
      if (target.kind === 'label') {
        edit = labelBox(item, target.at, deps.look());
        value = typeof item.label === 'string' ? item.label : '';
        rich = false;
      } else {
        const frame = view.itemFrame(target.id);
        if (frame === undefined) return;
        if (item.type === 'section') {
          value = typeof item.title === 'string' ? item.title : '';
          rich = false;
        } else value = capText(richOf(item.text)).text;
        edit = editBoxFor(item, frame, deps.look(), rich ? value : undefined, cache);
      }
    }
    if (edit === null) return;
    const kind = edit.kind;
    const input = h('textarea', {
      class: 'dc-wb-editor-input',
      'aria-label': target.kind === 'topic' ? target.field : (FIELD_NAMES[kind] ?? 'Text'),
      spellcheck: 'true',
      autocapitalize: kind === 'label' ? 'off' : 'sentences',
      autocomplete: 'off',
      rows: '1',
      'aria-multiline': edit.multiline ? 'true' : 'false',
      enterkeyhint: edit.multiline ? 'enter' : 'done',
    });
    const mirror = h('div', { class: 'dc-wb-editor-mirror', 'aria-hidden': 'true' });
    const root = h('div', { class: 'dc-wb-editor', 'data-kind': kind }, mirror, input);
    const note = h('div', { class: 'dc-wb-editor-note', role: 'status', 'aria-live': 'polite', hidden: true });
    const s: Session = {
      target,
      id,
      edit,
      rich,
      value,
      original: value,
      on: deps.board?.() ?? null,
      was: id === null ? undefined : view.item(id),
      root,
      mirror,
      input,
      bar: null,
      note,
      composing: false,
      pending: null,
      pendingAt: -1,
      history: [],
      future: [],
      lastPush: 0,
      raf: 0,
      lastPlace: '',
      lifted: 0,
      revealed: '',
      cleanup: [],
      whenBlank: options.whenBlank,
      measured: { w: edit.box.w, h: edit.box.h },
      linkField: null,
      cache,
    };
    session = s;
    if (rich) s.bar = makeBar(s);
    applyFont(s);
    view.domLayer.append(root, note);
    if (s.bar) view.domLayer.append(s.bar);
    if (id !== null && target.kind !== 'topic') view.setEditing(id);
    const plain = rich ? plainOf(value) : String(value);
    input.value = plain;
    renderMirror(s);
    fit(s);
    place(s, true);

    const listen = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      el.addEventListener(type, fn);
      s.cleanup.push(() => el.removeEventListener(type, fn));
    };
    listen(input, 'keydown', (e) => onKey(s, e));
    listen(input, 'input', (e) => readInput(s, (e as InputEvent).inputType ?? ''));
    listen(input, 'compositionstart', () => {
      s.composing = true;
      root.dataset.composing = 'true';
    });
    listen(input, 'compositionupdate', () => renderMirror(s));
    listen(input, 'compositionend', () => {
      s.composing = false;
      delete root.dataset.composing;
      // Read the settled text, then let the field show the cleaned, capped value.
      readInput(s, 'insertCompositionText');
      setValue(s, s.value, s.input.selectionEnd);
    });
    // The mirror is not a scroll box of its own: it moves with the field's scroll (the caret, the wheel, a finger).
    listen(input, 'scroll', () => {
      mirror.style.transform = input.scrollTop === 0 && input.scrollLeft === 0 ? '' : `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`;
    });
    listen(input, 'blur', (e) => {
      const next = e.relatedTarget;
      if (next instanceof Node && (s.bar?.contains(next) || note.contains(next))) return;
      finish('commit', false);
    });
    const caretMoved = (): void => {
      // A caret moved away from where marks were switched on drops them.
      if (s.pending !== null && s.input.selectionStart !== s.pendingAt) s.pending = null;
      updateBar(s);
    };
    listen(input, 'keyup', caretMoved);
    listen(input, 'pointerup', caretMoved);
    if (s.bar) {
      const bar = s.bar;
      listen(bar, 'focusout', (e) => {
        const next = e.relatedTarget;
        if (next instanceof Node && (bar.contains(next) || next === input)) return;
        if (session === s) finish('commit', false);
      });
    }
    // A press on the board outside the editor finishes it. The board keeps the focus where it is on a press (it calls
    // preventDefault), so the field would not lose focus by itself.
    const surface = view.element;
    const outside = (e: PointerEvent): void => {
      const at = e.target;
      if (at instanceof Node && (root.contains(at) || s.bar?.contains(at) === true || note.contains(at))) return;
      // The board keeps the keyboard, so Delete and the tool letters work on what the press selects.
      if (session === s) finish('commit');
    };
    surface.addEventListener('pointerdown', outside, true);
    s.cleanup.push(() => surface.removeEventListener('pointerdown', outside, true));
    // The DOM layer clips: the browser must never scroll it to show the caret (the camera moves the board instead).
    const layer = view.domLayer;
    const unscroll = (): void => {
      if (layer.scrollTop !== 0) layer.scrollTop = 0;
      if (layer.scrollLeft !== 0) layer.scrollLeft = 0;
    };
    layer.addEventListener('scroll', unscroll);
    s.cleanup.push(() => layer.removeEventListener('scroll', unscroll));
    const vv = win.visualViewport;
    if (vv) {
      const onViewport = (): void => {
        place(s, true);
        clearKeyboard(s);
      };
      vv.addEventListener('resize', onViewport);
      s.cleanup.push(() => vv.removeEventListener('resize', onViewport));
    }

    input.focus({ preventScroll: true });
    const caret = options.caret ?? 'end';
    if (caret === 'all') input.select();
    else {
      const at = caret === 'end' ? plain.length : Math.max(0, Math.min(plain.length, caret));
      input.setSelectionRange(at, at);
    }
    updateBar(s);
    s.cleanup.push(view.onFrame(() => follow(s)));
    soon(s);
    deps.onTyping?.(true);
    if (!revealField(s)) clearKeyboard(s);
  };

  /** The operations that save what was typed into `item`, or none when nothing was: the agent may have changed the item since. */
  const opsFor = (s: Session, item = s.id === null ? undefined : view.item(s.id)): { ops: BoardOp[]; label: string } => {
    const t = s.target;
    if (t.kind === 'new-text') return { ops: [], label: '' };
    if (t.kind === 'topic') {
      const typed = capText(s.value).text;
      return JSON.stringify(typed) === JSON.stringify(s.original) ? { ops: [], label: '' } : t.save(typed);
    }
    if (item === undefined || JSON.stringify(s.value) === JSON.stringify(s.original)) return { ops: [], label: '' };
    if (t.kind === 'label' || !s.rich) {
      const next = capLine(String(s.value), BOARD_TITLE_MAX).text.trim();
      const key = t.kind === 'label' ? 'label' : 'title';
      const before = typeof item[key] === 'string' ? (item[key] as string) : '';
      if (next === before) return { ops: [], label: '' };
      return { ops: [{ op: 'set', id: t.id, props: { [key]: next === '' ? null : next } }], label: t.kind === 'label' ? 'Edit label' : 'Rename section' };
    }
    const value = capText(s.value).text;
    if (isBlank(value) && item.type === 'text') return { ops: [{ op: 'remove', id: t.id }], label: 'Delete text' };
    const props: BoardProps = { text: isBlank(value) ? null : (value as JsonValue), by: 'user' };
    if (item.type === 'text') {
      // The size the words take, so every renderer gives the text its room.
      props.h = roundUnit(s.measured.h);
      if (s.edit.grow === 'right') props.w = roundUnit(s.measured.w);
    }
    return { ops: [{ op: 'set', id: t.id, props }], label: 'Edit text' };
  };

  const madeBox = (s: Session): Box => ({ x: roundUnit(s.edit.box.x), y: roundUnit(s.edit.box.y), w: roundUnit(s.measured.w), h: roundUnit(s.measured.h) });

  const typed = (): TypedWords | null => {
    const s = session;
    if (s === null || s.on === null) return null;
    const ops = typedOps(s);
    return ops.length === 0 ? null : { ops, on: s.on };
  };

  const typedOps = (s: Session): BoardOp[] => {
    const t = s.target;
    // Emptied to type it again, most likely: a frame taken away now must not cost the words that were there.
    if (s.input.value.trim() === '') return [];
    if (t.kind === 'new-text') return t.ops(capText(s.value).text, madeBox(s));
    if (t.kind !== 'topic') return opsFor(s, s.was).ops;
    // Not `save`, which speaks up when the topic is gone.
    const value = capText(s.value).text;
    return s.was === undefined || JSON.stringify(value) === JSON.stringify(s.original) ? [] : (t.keep?.(value, s.was) ?? []);
  };

  const finish = (reason: CloseReason, refocus = true): void => {
    const s = session;
    if (s === null) return;
    // Settle an IME composition the field still holds before reading it.
    if (reason === 'commit' && s.composing) {
      s.composing = false;
      readInput(s, 'insertCompositionText');
    }
    session = null;
    win.cancelAnimationFrame(s.raf);
    for (const undo of s.cleanup) undo();
    if (reason === 'commit') {
      if (s.target.kind === 'new-text') {
        const value = capText(s.value).text;
        if (!isBlank(value)) {
          s.target.create(value, madeBox(s));
        }
      } else {
        const { ops, label } = opsFor(s);
        if (ops.length > 0) deps.commit(ops, label);
      }
    }
    s.root.remove();
    s.note.remove();
    s.bar?.remove();
    if (s.id !== null && s.target.kind !== 'topic') view.setEditing(null);
    if (s.target.kind === 'topic') s.target.closed?.();
    deps.onTyping?.(false);
    if (refocus && view.element.isConnected) view.element.focus({ preventScroll: true });
    deps.onClose?.(s.id, reason, reason === 'removed' ? keptOf(s) : undefined, reason === 'removed' ? plainOf(s.value as RichText) : undefined);
    if (reason === 'commit' && s.whenBlank !== undefined && isBlank(capText(s.value).text)) s.whenBlank();
  };

  /** What was typed, as ops that write it into the item once it is back (`removed`). Read now: the session ends. */
  const keptOf = (s: Session): KeptWords | undefined => {
    const t = s.target;
    if (t.kind === 'new-text') return undefined;
    if (t.kind === 'topic') {
      const typed = capText(s.value).text;
      const keep = t.keep;
      return keep === undefined ? undefined : (map) => keep(typed, map);
    }
    if (t.kind === 'label' || !s.rich) {
      const next = capLine(String(s.value), BOARD_TITLE_MAX).text.trim();
      const key = t.kind === 'label' ? 'label' : 'title';
      return (item) => [{ op: 'set', id: item.id, props: { [key]: next === '' ? null : next } }];
    }
    const value = capText(s.value).text;
    const height = roundUnit(s.measured.h);
    const width = s.edit.grow === 'right' ? roundUnit(s.measured.w) : null;
    return (item) => {
      if (isBlank(value)) return [];
      const props: BoardProps = { text: value as JsonValue, by: 'user' };
      if (item.type === 'text') {
        props.h = height;
        if (width !== null) props.w = width;
      }
      return [{ op: 'set', id: item.id, props }];
    };
  };

  return {
    open,
    close: (reason = 'commit') => finish(reason),
    isOpen: () => session !== null,
    typed,
    editingId: () => session?.id ?? null,
    input: () => session?.input ?? null,
    dispose: () => {
      if (disposed) return;
      finish('commit', false);
      disposed = true;
    },
  };
};
