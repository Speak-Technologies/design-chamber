// View-model of notes, stickies, sections and arrows on the free canvas (documentation/specs/phase-4-library-and-canvas.md
// "Notes, stickies and sections", technical AD-C6): the patches that make, move, resize, edit and remove them, which
// boards belong to a section, where an arrow runs, and the sticky colours (host tokens only, text contrast proven here and
// in the harness). No DOM. The service checks every patch again (`src/shared/layout-json.ts`).
//
// Who owns what: a note the user made lives in layout.json `notes`. A note the agent wrote (design.json) is never changed
// there; the user's changes to it go to `noteEdits[id]` (text, box, deleted), and from then on the agent's text and place for it
// are ignored.

import type { LayoutPatchOp } from '../../shared/api.ts';
import { contrastRatio, parseCssColor, type Rgba } from '../../shared/color.ts';
import { LAYOUT_ID_PATTERN, type LayoutBox, type LayoutJson, type LayoutNote, type LayoutNoteEdit } from '../../shared/layout-json.ts';
import { ARROW_LABEL_MAX, NOTE_TEXT_MAX, SECTION_TITLE_MAX, STICKY_TEXT_MAX, WORLD_HALF } from '../../shared/limits.ts';
import type { PlaceBox, PlacedNote } from '../../shared/wall-place.ts';
import type { NoteSize, StickyColor } from '../../shared/types.ts';
import { type Rect } from './arrange-model.ts';

export type NoteKind = 'note' | 'sticky' | 'section';

// ---- copy ----

export const NOTE_LABEL: Record<NoteKind, string> = { note: 'note', sticky: 'sticky', section: 'section' };
export const ADD_LABEL: Record<NoteKind, string> = { note: 'Add note', sticky: 'Add sticky', section: 'Add section' };
export const ADD_HINT: Record<NoteKind, string> = { note: 'N', sticky: 'S', section: 'Shift+S' };
export const NOTE_PLACEHOLDER: Record<NoteKind, string> = { note: 'Write a note', sticky: 'Write on the sticky', section: 'Name this section' };
export const NOTE_LOCKED = 'This note is locked. Unlock it to move it.';
export const NOTE_FAILED_TITLE = 'Couldn’t save the note';
export const ARROW_PICK_FROM = 'Click the board or note the arrow starts from. Esc cancels.';
export const ARROW_PICK_TO = 'Now click the board or note it points to. Esc cancels.';
export const ARROW_SAME = 'An arrow needs two different things to connect.';
export const AGENT_BADGE = 'Agent';
export const AGENT_EDIT_ONLY = 'The agent wrote this note. You can change its text, move it, resize it or remove it.';
export const OWN_ONLY = 'Only notes you add can change this.';

/** Why a note cannot be changed on this surface right now, or null. The same words the board toolbar uses. */
export const NOTES_NEED_EDIT = 'Switch to Edit to change notes.';

export const countText = (length: number, max: number): string => `${length} of ${max}`;

// ---- sizes and colours ----

export const STICKY_COLORS: readonly StickyColor[] = ['yellow', 'orange', 'pink', 'green', 'blue', 'purple', 'gray'];
export const COLOR_LABEL: Record<StickyColor, string> = { yellow: 'Yellow', orange: 'Orange', pink: 'Pink', green: 'Green', blue: 'Blue', purple: 'Purple', gray: 'Gray' };
export const NOTE_SIZES: readonly NoteSize[] = ['h1', 'h2', 'h3', 'body'];
export const SIZE_LABEL: Record<NoteSize, string> = { h1: 'Title', h2: 'Heading', h3: 'Subheading', body: 'Body' };
/** A note's text size in wall px (a board is 1280 wide, so these read at the zoom Fit gives). */
export const SIZE_PX: Record<NoteSize, number> = { h1: 64, h2: 48, h3: 36, body: 28 };
export const DEFAULT_SIZE: NoteSize = 'body';
export const NEW_NOTE_SIZE: NoteSize = 'h2';
/** A sticky's text is a share of its width, so the square keeps its look when it is resized. */
export const STICKY_TEXT_SHARE = 0.09;
export const stickyTextPx = (width: number): number => Math.max(12, Math.round(width * STICKY_TEXT_SHARE));

export const MIN_BOX: Record<NoteKind | 'link', { w: number; h: number }> = { note: { w: 160, h: 64 }, sticky: { w: 160, h: 160 }, section: { w: 320, h: 240 }, link: { w: 240, h: 160 } };
const NEW_BOX: Record<NoteKind, { w: number; h: number; screen: number }> = {
  note: { w: 640, h: 160, screen: 260 },
  sticky: { w: 360, h: 360, screen: 200 },
  section: { w: 1280, h: 800, screen: 480 },
};
/** The text limit of each kind (the layout reader's own numbers). */
export const TEXT_MAX: Record<NoteKind, number> = { note: NOTE_TEXT_MAX, sticky: STICKY_TEXT_MAX, section: SECTION_TITLE_MAX };
export const ARROW_LABEL_LIMIT = ARROW_LABEL_MAX;

/**
 * A sticky's colour as CSS: the page background mixed with a hue made of host tokens only (`--oc-warning`, `--oc-error`, ...).
 * One recipe for the stylesheet's custom property and for `stickyContrast`, so what the test proves is what is painted.
 */
const HUES: Record<StickyColor, readonly (readonly [token: string, share: number])[]> = {
  yellow: [['warning', 100]],
  orange: [['warning', 55], ['error', 45]],
  pink: [['error', 68], ['info', 32]],
  green: [['success', 100]],
  blue: [['info', 100]],
  purple: [['info', 58], ['error', 42]],
  gray: [['muted', 100]],
};
/** The share of the hue in a sticky's background (percent). */
export const STICKY_HUE_SHARE = 36;
/** Below this zoom the marks on a note (the Agent chip, the lock) are left off: they keep their screen size and would cover the note. */
export const MARKS_MIN_SCALE = 0.3;

const hueCss = (color: StickyColor): string => {
  const parts = HUES[color];
  const first = parts[0];
  if (first === undefined) return 'var(--oc-muted)';
  if (parts.length === 1) return `var(--oc-${first[0]})`;
  const second = parts[1];
  return second === undefined ? `var(--oc-${first[0]})` : `color-mix(in oklab, var(--oc-${first[0]}) ${first[1]}%, var(--oc-${second[0]}))`;
};

export const stickyBackgroundCss = (color: StickyColor): string => `color-mix(in oklab, var(--oc-bg) ${100 - STICKY_HUE_SHARE}%, ${hueCss(color)})`;

// ---- sticky contrast (the same recipe, computed in oklab like the browser) ----

type Lab = { l: number; a: number; b: number };
const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const fromLinear = (value: number): number => (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.max(0, value) ** (1 / 2.4) - 0.055);

const toLab = (color: Rgba): Lab => {
  const r = toLinear(color.r / 255);
  const g = toLinear(color.g / 255);
  const b = toLinear(color.b / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s };
};

const fromLab = (lab: Lab): Rgba => {
  const l = (lab.l + 0.3963377774 * lab.a + 0.2158037573 * lab.b) ** 3;
  const m = (lab.l - 0.1055613458 * lab.a - 0.0638541728 * lab.b) ** 3;
  const s = (lab.l - 0.0894841775 * lab.a - 1.291485548 * lab.b) ** 3;
  const clamp = (value: number): number => Math.min(255, Math.max(0, Math.round(fromLinear(value) * 255)));
  return {
    r: clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: 1,
  };
};

/** `first` at `share` percent mixed with `second` in oklab, the way `color-mix(in oklab, …)` does. */
export const mixOklab = (first: Rgba, share: number, second: Rgba): Rgba => {
  const a = toLab(first);
  const b = toLab(second);
  const t = share / 100;
  return fromLab({ l: a.l * t + b.l * (1 - t), a: a.a * t + b.a * (1 - t), b: a.b * t + b.b * (1 - t) });
};

/** The host's theme colours a sticky is made from, by the names the stylesheet uses (`bg`, `fg`, `warning`, ...), as CSS colours. */
export type ThemeColours = Readonly<Record<string, string>>;

/** A sticky's background and text colours for one theme, or null when a token is missing or not a plain colour. */
export const stickyColours = (theme: ThemeColours, color: StickyColor): { background: Rgba; text: Rgba } | null => {
  const token = (name: string): Rgba | null => {
    const value = theme[name];
    return value === undefined ? null : parseCssColor(value);
  };
  const page = token('bg');
  const text = token('fg');
  if (page === null || text === null) return null;
  const parts = HUES[color];
  const first = parts[0];
  const firstColour = first === undefined ? null : token(first[0]);
  if (first === undefined || firstColour === null) return null;
  let hue = firstColour;
  const second = parts[1];
  if (second !== undefined) {
    const secondColour = token(second[0]);
    if (secondColour === null) return null;
    hue = mixOklab(firstColour, first[1], secondColour);
  }
  return { background: mixOklab(page, 100 - STICKY_HUE_SHARE, hue), text };
};

/** The WCAG ratio of a sticky's text over its background in `theme`, or null when the theme cannot be read. */
export const stickyContrast = (theme: ThemeColours, color: StickyColor): number | null => {
  const colours = stickyColours(theme, color);
  return colours === null ? null : contrastRatio(colours.text, [colours.background]);
};

/** The least ratio a sticky's text may have (WCAG AA for body text). */
export const STICKY_CONTRAST_MIN = 4.5;

// ---- ids and boxes ----

/** The next free id for a kind (`note-1`, `sticky-2`, …): not used by a user note, an agent note or an edit. */
export const nextNoteId = (kind: NoteKind | 'arrow' | 'link', taken: ReadonlySet<string>): string => {
  for (let n = 1; n <= taken.size + 1; n += 1) {
    const id = `${kind}-${n}`;
    if (!taken.has(id) && LAYOUT_ID_PATTERN.test(id)) return id;
  }
  return `${kind}-${taken.size + 1}`;
};

/** Every id in use on the design: the user's notes and arrows, the agent's notes, and the edits to them. */
export const takenIds = (layout: LayoutJson | null, agentIds: readonly string[]): Set<string> =>
  new Set([...(layout?.notes ?? []).map((note) => note.id), ...Object.keys(layout?.noteEdits ?? {}), ...agentIds]);

const snap8 = (value: number): number => Math.round(value / 8) * 8;
const clampWorld = (value: number, size: number): number => Math.min(Math.max(value, -WORLD_HALF), WORLD_HALF - size);

/** A new note's box, centred on a world point, whole px on the 8 px grid. The size grows when the wall is zoomed out so it still reads. */
export const newBox = (kind: NoteKind, centre: { x: number; y: number }, scale: number): LayoutBox => {
  const base = NEW_BOX[kind];
  const grow = Math.max(1, base.screen / Math.max(scale, 0.02) / base.w);
  const w = snap8(Math.min(base.w * grow, 6000));
  const h = snap8(Math.min(base.h * grow, 6000));
  return { x: clampWorld(snap8(centre.x - w / 2), w), y: clampWorld(snap8(centre.y - h / 2), h), w, h };
};

/** A new note's text size: the smallest that still reads (about 14 px on screen) at this zoom; Title at the most. */
export const sizeForZoom = (scale: number): NoteSize => NOTE_SIZES.slice().reverse().find((size) => SIZE_PX[size] * scale >= 14) ?? 'h1';

/** A new box moved down and right, a step at a time, until it no longer sits exactly on another one. */
export const cascade = (box: LayoutBox, others: readonly Rect[], step: number): LayoutBox => {
  let next = box;
  for (let tries = 0; tries < 24; tries += 1) {
    const at = next;
    if (!others.some((other) => Math.abs(other.x - at.x) < step / 2 && Math.abs(other.y - at.y) < step / 2)) break;
    next = { ...next, x: clampWorld(snap8(next.x + step), next.w), y: clampWorld(snap8(next.y + step), next.h) };
  }
  return next;
};

/** A section around some boxes, with room for its title above them. */
export const sectionAround = (boxes: readonly Rect[], scale = 1): LayoutBox | null => {
  // Room for the title above the boards: the title keeps its screen size, so it takes more of the wall when the view is zoomed out.
  const pad = Math.max(64, Math.round(16 / Math.max(scale, 0.02)));
  const head = Math.max(96, Math.round(44 / Math.max(scale, 0.02)));
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h));
  const w = snap8(right - left + pad * 2);
  const h = snap8(bottom - top + pad * 2 + head);
  return { x: clampWorld(snap8(left - pad), w), y: clampWorld(snap8(top - pad - head), h), w, h };
};

const centreOf = (box: Rect): { x: number; y: number } => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
export const contains = (outer: Rect, point: { x: number; y: number }): boolean => point.x >= outer.x && point.x <= outer.x + outer.w && point.y >= outer.y && point.y <= outer.y + outer.h;

/** The keys whose centre is inside the box: a board joins a section when its centre lands inside (AD-C6). */
export const keysInside = (box: Rect, items: readonly { key: string; box: Rect }[]): string[] => items.filter((item) => contains(box, centreOf(item.box))).map((item) => item.key);

export const toRect = (box: PlaceBox): Rect => ({ x: box.x, y: box.y, w: box.width, h: box.height });
export const fromBox = (box: LayoutBox): PlaceBox => ({ x: box.x, y: box.y, width: box.w, height: box.h });

/** A box moved by an offset and kept whole px, inside the world. */
export const movedBox = (box: Rect, dx: number, dy: number): LayoutBox => ({ x: clampWorld(Math.round(box.x + dx), box.w), y: clampWorld(Math.round(box.y + dy), box.h), w: Math.round(box.w), h: Math.round(box.h) });

/** A box resized by dragging a corner, never under the kind's minimum; the opposite corner stays put. */
export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export const resizedBox = (kind: NoteKind | 'link', from: Rect, corner: Corner, dx: number, dy: number, keepSquare = false): LayoutBox => {
  const min = MIN_BOX[kind];
  let { x, y, w, h } = from;
  if (corner === 'ne' || corner === 'se') w = Math.max(min.w, from.w + dx);
  else {
    w = Math.max(min.w, from.w - dx);
    x = from.x + from.w - w;
  }
  if (corner === 'sw' || corner === 'se') h = Math.max(min.h, from.h + dy);
  else {
    h = Math.max(min.h, from.h - dy);
    y = from.y + from.h - h;
  }
  if (keepSquare) {
    const side = Math.max(w, h);
    if (corner === 'nw' || corner === 'sw') x = from.x + from.w - side;
    if (corner === 'nw' || corner === 'ne') y = from.y + from.h - side;
    w = side;
    h = side;
  }
  return { x: clampWorld(Math.round(x), Math.round(w)), y: clampWorld(Math.round(y), Math.round(h)), w: Math.round(w), h: Math.round(h) };
};

// ---- the user's notes and the edits to the agent's ----

export const userNoteOf = (layout: LayoutJson | null, id: string): LayoutNote | undefined => (layout?.notes ?? []).find((note) => note.id === id);

/** The user's own note, or an edit to the agent's. */
const isAgents = (note: PlacedNote): boolean => note.source === 'agent';

/** The note as stored for a new text, box, size or colour: the user's note whole, with `change` applied. */
const withChange = (stored: LayoutNote, change: { text?: string; box?: LayoutBox; size?: NoteSize; color?: StickyColor }): LayoutNote => {
  if (stored.kind === 'section') return { ...stored, ...(change.box ?? {}), ...(change.text !== undefined ? { title: change.text } : {}) };
  if (stored.kind === 'note' || stored.kind === 'sticky') {
    const next: LayoutNote = { ...stored, ...(change.box ?? {}), ...(change.text !== undefined ? { text: change.text } : {}) };
    if (next.kind === 'note' || next.kind === 'sticky') {
      if (change.size !== undefined) next.size = change.size;
      if (change.color !== undefined) next.color = change.color;
    }
    return next;
  }
  return stored.kind === 'link' ? { ...stored, ...(change.box ?? {}) } : stored;
};

/**
 * The op that saves a change to a placed note: the user's note is set whole; the agent's goes to `noteEdits[id]` (text and box
 * only, merged with what an earlier edit kept). Null when nothing changes, or the change is not one an agent note can take.
 */
export const noteChangeOp = (layout: LayoutJson | null, placed: PlacedNote, change: { text?: string; box?: LayoutBox; size?: NoteSize; color?: StickyColor }): LayoutPatchOp | null => {
  if (isAgents(placed)) {
    if (placed.kind === 'link') return null;
    const edit: LayoutNoteEdit = { ...(layout?.noteEdits?.[placed.id] ?? {}) };
    if (change.text !== undefined) edit.text = change.text;
    if (change.box !== undefined) edit.box = change.box;
    if (change.text === undefined && change.box === undefined) return null;
    return { set: ['noteEdits', placed.id], value: edit };
  }
  const stored = userNoteOf(layout, placed.id);
  if (stored === undefined) return null;
  const next = withChange(stored, change);
  return JSON.stringify(next) === JSON.stringify(stored) ? null : { set: ['notes', placed.id], value: next };
};

/** The ops that take a note off the wall: the user's note is removed, the agent's is marked deleted; arrows that touch it go too. */
export const removeNoteOps = (layout: LayoutJson | null, placed: PlacedNote, arrowIds: readonly string[]): LayoutPatchOp[] => {
  const ops: LayoutPatchOp[] = arrowIds.map((id) => ({ remove: ['notes', id] }));
  if (isAgents(placed)) ops.push({ set: ['noteEdits', placed.id], value: { ...(layout?.noteEdits?.[placed.id] ?? {}), deleted: true } });
  else ops.push({ remove: ['notes', placed.id] });
  // A section that held it forgets it.
  for (const section of layout?.notes ?? []) {
    if (section.kind === 'section' && section.members.includes(placed.key)) ops.push({ set: ['notes', section.id], value: { ...section, members: section.members.filter((key) => key !== placed.key) } });
  }
  return ops;
};

/** A new note, sticky or section as the op that adds it. */
export const addNoteOp = (kind: NoteKind, id: string, wall: string, box: LayoutBox, text: string, extra: { color?: StickyColor; size?: NoteSize; members?: string[] } = {}): LayoutPatchOp => {
  if (kind === 'section') return { set: ['notes', id], value: { id, kind, wall, ...box, title: text, members: extra.members ?? [] } };
  const note: LayoutNote = { id, kind, wall, ...box, text };
  if (kind === 'sticky') note.color = extra.color ?? 'yellow';
  else note.size = extra.size ?? NEW_NOTE_SIZE;
  return { set: ['notes', id], value: note };
};

/** A new arrow between two board keys. */
export const addArrowOp = (id: string, wall: string, from: string, to: string): LayoutPatchOp => ({ set: ['notes', id], value: { id, kind: 'arrow', wall, from, to, shape: 'straight' } });

/** The section ops for a drop: every user section on the wall takes or lets go of each moved key by where its centre landed. */
export const membershipOps = (layout: LayoutJson | null, wall: string, finals: ReadonlyMap<string, Rect>, skipSection?: string): LayoutPatchOp[] => {
  const ops: LayoutPatchOp[] = [];
  for (const section of layout?.notes ?? []) {
    if (section.kind !== 'section' || section.wall !== wall || section.id === skipSection) continue;
    const box: Rect = { x: section.x, y: section.y, w: section.w, h: section.h };
    let members = section.members;
    for (const [key, rect] of finals) {
      if (key === `n:${section.id}`) continue;
      const inside = contains(box, centreOf(rect));
      if (inside && !members.includes(key)) members = [...members, key];
      else if (!inside && members.includes(key)) members = members.filter((one) => one !== key);
    }
    if (members !== section.members) ops.push({ set: ['notes', section.id], value: { ...section, members } });
  }
  return ops;
};

// ---- arrows ----

export type Point = { x: number; y: number };
/** An arrow as drawn: the line, its head and where its label sits (wall px). */
export type ArrowShape = { path: string; head: string; mid: Point; points: Point[] };

const GAP = 6;

/** Where the ray from a box's centre toward `toward` leaves the box. */
const edgePoint = (box: Rect, toward: Point): Point => {
  const c = centreOf(box);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = dx === 0 ? Infinity : box.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : box.h / 2 / Math.abs(dy);
  const t = Math.min(sx, sy);
  return { x: c.x + dx * t, y: c.y + dy * t };
};

const move = (from: Point, to: Point, by: number): Point => {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: from.x + ((to.x - from.x) / length) * by, y: from.y + ((to.y - from.y) / length) * by };
};

const round = (value: number): number => Math.round(value * 10) / 10;
const pointText = (point: Point): string => `${round(point.x)} ${round(point.y)}`;

/**
 * The line between two boxes, straight or with right angles, and an arrowhead of `head` px at the end. `head` is world px
 * (the controller passes a fixed screen size divided by the zoom, so the head always looks the same).
 */
export const arrowShape = (from: Rect, to: Rect, shape: 'straight' | 'elbow', head: number, gap = GAP): ArrowShape => {
  const a = centreOf(from);
  const b = centreOf(to);
  let points: Point[];
  if (shape === 'elbow') {
    const gapX = Math.max(to.x - (from.x + from.w), from.x - (to.x + to.w));
    const gapY = Math.max(to.y - (from.y + from.h), from.y - (to.y + to.h));
    if (gapX >= gapY) {
      const right = b.x >= a.x;
      const start = { x: right ? from.x + from.w : from.x, y: a.y };
      const end = { x: right ? to.x : to.x + to.w, y: b.y };
      const mid = (start.x + end.x) / 2;
      points = [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end];
    } else {
      const down = b.y >= a.y;
      const start = { x: a.x, y: down ? from.y + from.h : from.y };
      const end = { x: b.x, y: down ? to.y : to.y + to.h };
      const mid = (start.y + end.y) / 2;
      points = [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
    }
  } else points = [edgePoint(from, b), edgePoint(to, a)];
  // Back off the ends so the line does not touch the board.
  const first = points[0] ?? a;
  const second = points[1] ?? b;
  const last = points[points.length - 1] ?? b;
  const before = points[points.length - 2] ?? a;
  points = [move(first, second, gap), ...points.slice(1, -1), move(last, before, gap)];
  const tip = points[points.length - 1] ?? b;
  const prev = points[points.length - 2] ?? a;
  const dir = move(prev, tip, 1);
  const length = Math.hypot(tip.x - prev.x, tip.y - prev.y);
  const back = { x: tip.x - (dir.x - prev.x) * head, y: tip.y - (dir.y - prev.y) * head };
  const side = { x: -(dir.y - prev.y) * head * 0.5, y: (dir.x - prev.x) * head * 0.5 };
  const headPath = length < 1 ? '' : `M ${pointText({ x: back.x + side.x, y: back.y + side.y })} L ${pointText(tip)} L ${pointText({ x: back.x - side.x, y: back.y - side.y })}`;
  const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${pointText(point)}`).join(' ');
  const middle = points.length === 2 ? { x: ((points[0]?.x ?? 0) + (points[1]?.x ?? 0)) / 2, y: ((points[0]?.y ?? 0) + (points[1]?.y ?? 0)) / 2 } : { x: ((points[1]?.x ?? 0) + (points[2]?.x ?? 0)) / 2, y: ((points[1]?.y ?? 0) + (points[2]?.y ?? 0)) / 2 };
  return { path, head: headPath, mid: middle, points };
};

/** The arrow ids that touch a key (they go when the key's note is removed). */
export const arrowsTouching = (layout: LayoutJson | null, key: string): string[] => (layout?.notes ?? []).filter((note) => note.kind === 'arrow' && (note.from === key || note.to === key)).map((note) => note.id);

// ---- reading order, for choosing an arrow's end with the keyboard ----

/** Keys in reading order (top to bottom in bands, then left to right). */
export const readingOrder = (items: readonly { key: string; box: Rect }[]): string[] => {
  const sorted = [...items].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const out: string[] = [];
  let at = 0;
  while (at < sorted.length) {
    const first = sorted[at];
    if (first === undefined) break;
    const limit = first.box.y + first.box.h / 2;
    const band: { key: string; box: Rect }[] = [];
    while (at < sorted.length && (sorted[at]?.box.y ?? Infinity) <= limit) {
      const item = sorted[at];
      if (item !== undefined) band.push(item);
      at += 1;
    }
    out.push(...band.sort((a, b) => a.box.x - b.box.x).map((item) => item.key));
  }
  return out;
};

/** The note's name for a screen reader: its kind and the start of its text. */
export const noteName = (kind: NoteKind, text: string, agent: boolean): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  const head = flat.length > 60 ? `${flat.slice(0, 57)}…` : flat;
  return `${agent ? 'Agent ' : ''}${NOTE_LABEL[kind]}${head === '' ? '' : `: ${head}`}`;
};
