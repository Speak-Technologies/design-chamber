// One part of a data page (documentation/specs/phase-4-data.md "The page", "States"; technical AD-D2, AD-D14): its card
// at the box the plan gave it, its title row (title, its own As of when it differs from the page's, Stale, the ⋯ menu),
// and its body in one of four shapes:
// - loading: a skeleton of the part's own shape, inside the final box, so nothing moves when the drawing arrives
//   (a headline number is a grey bar, never 0);
// - ok: the scene drawn by the DOM backend, faded in once, with a button on every number and a table a screen reader
//   can read;
// - a state with words (empty, no rows, too much, an error, a newer kind): one sentence and at most one action;
// - text parts: the agent's paragraphs.
// The card never decides a size: every number here is the plan's (`planDataView`).

import { SHAPE_UNREADABLE } from '../../shared/data/view-html.ts';
import { layoutPart } from '../../shared/data/scene/layout.ts';
import type { Scene, SceneInput } from '../../shared/data/scene/types.ts';
import type { PlannedPart, ViewPlan } from '../../shared/data/view-plan.ts';
import { btn } from '../components/kit.ts';
import { h, nextId } from '../components/dom.ts';
import { fallbackTable, resultNotes, sceneInputOf, textNodesOf } from '../model/data-result-model.ts';
import { formatValue } from '../../shared/data/scene/format.ts';
import type { TextNode } from '../../shared/data/types.ts';
import { drawnDataKey, fallbackCaption, markIndexAfterRedraw, markLabel, markRefKey, nextMarkIndex } from '../model/data-marks-model.ts';
import { PART_ACTION_LABEL, partAsOf, textPartLabel, partMenuEntries, partStateAction, type DataLayout, type PartAction } from '../model/data-view-model.ts';
import { bindMark, drawScene, markOf } from './render/scene-dom.ts';
import { whenIdle } from './idle.ts';
import { partMenuButton, type PartEditing, type PartMenuHandler } from './part-menu.ts';
import type { SceneMark } from '../../shared/data/scene/types.ts';

/** What a card asks of its view. */
export type PartCardDeps = {
  layout: DataLayout;
  coarse: boolean;
  locale: string;
  timeZone: string;
  /**
   * A number was pressed (click, tap, Enter or Space; `press`), or asked for its menu (right click, the menu key,
   * Shift+F10, Shift+click or Shift+Enter; `menu`). The view decides what a press means: a bar filters, a number traces.
   */
  onMark: (button: HTMLButtonElement, mark: SceneMark, part: PlannedPart, how: 'press' | 'menu') => void;
  /** Whether the part draws from a named formula (its menu then has Formula). */
  hasFormula?: (partId: string) => boolean;
  /** Why a headline number says "n/a", in one sentence, once known. */
  whyMissing?: (partId: string) => string | null;
  /** What a press on this number does when it doesn't open the trace ("Filter to EU"). */
  markHint?: (mark: SceneMark) => string | null;
  /** The state's one action. */
  onAction: (part: PlannedPart, action: PartAction) => void;
  /** The action a part in its state offers; without it, the plan's own (`partStateAction`). */
  partAction?: (part: PlannedPart) => PartAction | null;
  /** Words that stand in for the part's own message (its source is loading now); null keeps the message. */
  partWords?: (part: PlannedPart) => string | null;
  onMenu: PartMenuHandler;
  /** Hand edits to the part (the dashboard only): its menu rows, and a double-click on its title or words. */
  editing?: PartEditing;
  /** A number has the pointer or the focus (`null`: neither); the view shows the tooltip. */
  onHint: (hint: { mark: SceneMark; button: HTMLButtonElement; pointer: { x: number; y: number } | null } | null) => void;
  /** A link in a text part was pressed: the view asks before it opens the browser. */
  onLink: (href: string) => void;
};

export type PartCard = {
  el: HTMLElement;
  update: (part: PlannedPart, header: ViewPlan['header'], data: unknown) => void;
  /** The mark buttons now drawn (the view finds the one a trace came from). */
  marks: () => HTMLButtonElement[];
  /**
   * Whether the card is in or near the view. A drawing waits for that (or for `drawNow`): the parts in view draw
   * first, so the page opens fast, and each other part keeps its skeleton in its final box until its turn.
   */
  setNear: (near: boolean) => void;
  /** Draw now what is waiting; true when there was something. The view calls it in idle time. */
  drawNow: () => boolean;
  /** Something is waiting to be drawn. */
  waiting: () => boolean;
  dispose: () => void;
};

/** A body shorter than this has room for one line of a state's sentence and its button, not more (a number's card). */
const MESSAGE_ROOM = 100;

/** The room two lines of "why" take under an "n/a", and the least its value keeps. */
const WHY_ROOM = 40;
const WHY_VALUE_MIN = 32;

const SKELETON_BARS = [40, 65, 50, 80, 60, 90, 70, 55, 75, 45];

const skeletonOf = (part: PlannedPart): HTMLElement => {
  const el = h('div', { class: 'dc-data-skel', 'data-kind': part.kind, 'aria-hidden': 'true' });
  switch (part.kind) {
    case 'number':
      el.append(h('span', { class: 'dc-skel dc-data-skel-value' }), h('span', { class: 'dc-skel dc-data-skel-line' }));
      if (part.sparkline) el.append(h('span', { class: 'dc-skel dc-data-skel-spark' }));
      break;
    case 'donut':
      el.append(h('span', { class: 'dc-data-skel-ring' }));
      break;
    case 'table':
    case 'text': {
      const lines = Math.max(1, Math.min(8, Math.floor(part.scene.height / 32)));
      for (let i = 0; i < lines; i += 1) el.append(h('span', { class: 'dc-skel dc-data-skel-row', style: `width: ${i % 3 === 2 ? 60 : 100}%` }));
      break;
    }
    default:
      for (const height of SKELETON_BARS) el.append(h('span', { class: 'dc-skel dc-data-skel-bar', style: `height: ${height}%` }));
  }
  return el;
};

/**
 * The screen reader's table of the part's numbers (the drawing is an image to it). It sits in a 1 px clipped box: a
 * table can't be narrower than its words, so on its own it would widen a wide table's scroll area past the drawing.
 */
const fallbackOf = (input: SceneInput, title: string, locale: string, timeZone: string): HTMLElement | null => {
  const table = fallbackTable(input, { locale, timeZone });
  if (table === null) return null;
  const caption = fallbackCaption(title, table.more, locale);
  return h(
    'div',
    { class: 'dc-sr-only dc-data-sr-table' },
    h(
      'table',
      null,
      h('caption', null, caption),
      h('thead', null, h('tr', null, ...table.head.map((cell) => h('th', { scope: 'col' }, cell)))),
      h('tbody', null, ...table.rows.map((row) => h('tr', null, ...row.map((cell, i) => (i === 0 ? h('th', { scope: 'row' }, cell) : h('td', null, cell)))))),
    ),
  );
};

/** `data` is the answer drawn; `same` its text, so the same numbers read again leave the drawing (and focus) alone. */
type Drawn = { key: string; data: unknown; same: string; marks: HTMLButtonElement[]; scene: Scene | null };

export const createPartCard = (first: PlannedPart, deps: PartCardDeps): PartCard => {
  const titleId = nextId('dc-data-part-title');
  const title = h('h2', { class: 'dc-data-part-title', id: titleId });
  const asOf = h('span', { class: 'dc-data-part-asof', hidden: true });
  // In a narrow card (a phone's two numbers a row) the chip is a "!" and the title keeps its room; the word stays for
  // a screen reader and on hover.
  const stale = h('span', { class: 'dc-data-chip', 'data-tone': 'warning', title: 'Stale: the numbers may be out of date', hidden: true }, 'Stale');
  // The engine left something out before drawing (more series than fit): said in words, the sentences on hover.
  const cut = h('span', { class: 'dc-data-chip', 'data-tone': 'info', hidden: true }, 'Not all shown');
  const menuSlot = h('span', { class: 'dc-data-part-menu' });
  const head = h('header', { class: 'dc-data-part-head' }, title, asOf, stale, cut, menuSlot);
  const body = h('div', { class: 'dc-data-part-body' });
  const el = h('section', { class: 'dc-data-part', role: 'group', 'data-part': first.id }, head, body);

  let part = first;
  let drawn: Drawn | null = null;
  /** The body's shape now, so an update that changes nothing touches nothing. */
  let shape = '';
  let active = 0;
  let menuKey = '';
  let near = false;
  let cancelTable: () => void = () => undefined;
  let cancelNames: () => void = () => undefined;
  /** The data of a drawing that waits for the card to come near the view (undefined: none waits). */
  let pending: unknown = undefined;

  const marks = (): HTMLButtonElement[] => drawn?.marks ?? [];

  const setActive = (index: number, focus: boolean): void => {
    const list = marks();
    if (list.length === 0) return;
    const next = Math.max(0, Math.min(list.length - 1, index));
    list[active]?.setAttribute('tabindex', '-1');
    active = next;
    const button = list[active];
    if (button === undefined) return;
    button.tabIndex = 0;
    if (focus) button.focus();
  };

  // A redraw replaces every mark: the one with the focus or the Tab stop is remembered by its ref and given them back
  // in the new drawing (else the one in its place), so a re-read of the page never drops the keyboard (KI-125).
  type FocusMemo = { focused: boolean; ref: string | null; previous: number };
  const rememberFocus = (): FocusMemo => {
    const before = marks();
    const focused = before.find((button) => button === button.ownerDocument.activeElement) ?? null;
    const wanted = focused ?? before[active] ?? null;
    const mark = wanted === null ? undefined : markOf(wanted);
    return { focused: focused !== null, ref: mark === undefined ? null : markRefKey(mark.ref), previous: wanted === null ? 0 : before.indexOf(wanted) };
  };
  const giveFocusBack = (memo: FocusMemo): void => {
    const list = marks();
    active = 0;
    const index = markIndexAfterRedraw(list.map((button) => { const mark = markOf(button); return mark === undefined ? '' : markRefKey(mark.ref); }), memo.ref, memo.previous);
    setActive(index, false);
    if (memo.focused) list[index]?.focus({ preventScroll: true });
  };

  // Marks: one Tab stop per part (the last one used), arrows between them, Enter or a click opens the trace.
  body.addEventListener('keydown', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement) || !target.classList.contains('dc-data-mark')) return;
    const index = marks().indexOf(target);
    const next = nextMarkIndex(event.key, index, marks().length);
    if (next === null) return;
    event.preventDefault();
    setActive(next, true);
  });
  body.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.dc-data-mark') : null;
    const mark = button ? markOf(button) : undefined;
    if (!button || !mark) return;
    setActive(marks().indexOf(button), false);
    deps.onHint(null);
    deps.onMark(button, mark, part, event.shiftKey ? 'menu' : 'press');
  });
  // The menu without a click: right click, the menu key, Shift+F10.
  body.addEventListener('contextmenu', (event) => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.dc-data-mark') : null;
    const mark = button ? markOf(button) : undefined;
    if (!button || !mark) return;
    event.preventDefault();
    setActive(marks().indexOf(button), false);
    deps.onHint(null);
    deps.onMark(button, mark, part, 'menu');
  });
  body.addEventListener('focusin', (event) => {
    const button = event.target instanceof HTMLButtonElement ? event.target : null;
    const mark = button ? markOf(button) : undefined;
    if (button && mark) deps.onHint({ mark, button, pointer: null });
  });
  body.addEventListener('focusout', () => deps.onHint(null));
  if (deps.editing) {
    const editing = deps.editing;
    title.addEventListener('dblclick', () => editing.rename(part, el));
    body.addEventListener('dblclick', (event) => {
      if (part.kind !== 'text' || (event.target instanceof Element && event.target.closest('button, a') !== null)) return;
      editing.rename(part, el);
    });
  }
  if (!deps.coarse) {
    body.addEventListener('pointermove', (event) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('.dc-data-mark') : null;
      const mark = button ? markOf(button) : undefined;
      deps.onHint(button && mark ? { mark, button, pointer: { x: event.clientX, y: event.clientY } } : null);
    });
    body.addEventListener('pointerleave', () => deps.onHint(null));
  }

  const skeleton = (): void => {
    const key = `loading:${part.kind}:${part.scene.width}x${part.scene.height}`;
    if (shape === key) return;
    shape = key;
    drawn = null;
    body.replaceChildren(skeletonOf(part));
  };

  const message = (text: string, action: PartAction | null): void => {
    const tight = part.scene.height < MESSAGE_ROOM;
    const key = `message:${text}:${action ?? ''}:${tight}`;
    if (shape === key) return;
    shape = key;
    drawn = null;
    const box = h('div', { class: 'dc-data-part-message', 'data-tight': String(tight) }, h('p', { class: 'dc-data-part-text', title: tight ? text : null }, text));
    if (action !== null) box.append(btn({ label: PART_ACTION_LABEL[action], variant: 'outline', size: 'sm', onClick: () => deps.onAction(part, action) }).el);
    body.replaceChildren(box);
  };

  /** One text node as words, a link or a traceable value (each with textContent). */
  const nodeOf = (node: TextNode, values: HTMLButtonElement[]): Node => {
    const styled = (inner: Node): Node => {
      let out = inner;
      if (node.t !== 'break' && node.italic) out = h('em', null, out);
      if (node.t !== 'break' && node.bold) out = h('strong', null, out);
      return out;
    };
    switch (node.t) {
      case 'break':
        return h('br');
      case 'text':
        return styled(document.createTextNode(node.text));
      case 'link': {
        const link = h('a', { class: 'dc-data-link', href: node.href, rel: 'noreferrer noopener' }, node.text);
        link.addEventListener('click', (event) => {
          event.preventDefault();
          deps.onLink(node.href);
        });
        return styled(link);
      }
      case 'value': {
        const shown = formatValue(node.value, node.format, { locale: deps.locale, timeZone: deps.timeZone });
        const button = h('button', { type: 'button', class: 'dc-data-mark dc-data-text-value', tabindex: '-1', 'aria-label': `${node.formula}: ${shown}. Show where it comes from` }, shown);
        if (node.value === null && node.reason) button.title = node.reason;
        bindMark(button, { ref: node.ref, x: 0, y: 0, w: 0, h: 0, label: node.formula, value: shown });
        values.push(button);
        return styled(button);
      }
    }
  };

  const drawText = (data: unknown): void => {
    const nodes = textNodesOf(data);
    const key = `text:${part.textStyle ?? 'body'}:${nodes === null ? part.text.join('\n') : JSON.stringify(nodes)}:${deps.locale}`;
    if (shape === key) return;
    const fade = shape.startsWith('loading');
    shape = key;
    const style = part.textStyle ?? 'body';
    const tag = style === 'heading' ? 'h3' : 'p';
    const values: HTMLButtonElement[] = [];
    // The engine's nodes when it sent them (values and links); the plan's paragraphs otherwise.
    const lines = nodes === null ? part.text.map((line) => h(tag, null, line)) : [h(tag, null, ...nodes.map((node) => nodeOf(node, values)))];
    const memo = rememberFocus();
    body.replaceChildren(h('div', { class: `dc-data-text${fade ? ' dc-data-fade' : ''}`, 'data-style': style }, ...lines));
    drawn = values.length > 0 ? { key, data, same: key, marks: values, scene: null } : null;
    giveFocusBack(memo);
  };

  // A table wider than its card scrolls sideways in the body: the edge with more past it fades, and the first column
  // stays put as a picture of itself (the marks under it scroll as before), so a row keeps its name.
  const tableEdges = (): void => {
    const more = body.scrollWidth - body.clientWidth;
    body.dataset.moreLeft = String(more > 1 && body.scrollLeft > 1);
    body.dataset.moreRight = String(more > 1 && body.scrollLeft < more - 1);
  };
  body.addEventListener('scroll', tableEdges, { passive: true });
  const pinFirstColumn = (picture: HTMLElement, scene: Scene): HTMLElement[] => {
    const first = scene.measures.columns?.firstWidth;
    const svg = picture.querySelector('svg');
    if (first === undefined || !(first > 0) || svg === null || scene.width <= part.scene.width + 1) return [];
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('aria-hidden', 'true');
    copy.setAttribute('focusable', 'false');
    const clip = h('div', { class: 'dc-data-table-pin-clip', style: `width: ${Math.ceil(first)}px; height: ${Math.ceil(scene.height)}px` });
    clip.append(copy);
    return [h('div', { class: 'dc-data-table-pin', 'aria-hidden': 'true', style: `width: ${Math.ceil(first)}px` }, clip)];
  };

  const drawOk = (data: unknown): void => {
    const input = sceneInputOf(part, data);
    if (input === null) {
      message(SHAPE_UNREADABLE, 'retry');
      return;
    }
    const why = input.kind === 'number' && input.value === null ? (deps.whyMissing?.(part.id) ?? null) : null;
    const key = `scene:${part.scene.width}x${part.scene.height}:${deps.locale}:${part.title}:${part.summary}:${why ?? ''}`;
    if (drawn !== null && drawn.key === key && drawn.data === data) return;
    // The page was read again (the agent wrote it, a feed event) and the numbers are the same: nothing to draw (KI-125).
    const same = drawnDataKey(data);
    if (drawn !== null && drawn.key === key && drawn.same === same) {
      drawn.data = data;
      return;
    }
    const memo = rememberFocus();
    const fade = shape.startsWith('loading');
    // A number that can't be worked out: "n/a" and why under it, in the room its comparison and trend would have had.
    const drawnInput = why !== null && input.kind === 'number' ? { ...input, compare: null, target: null, sparkline: null } : input;
    const scene = layoutPart(drawnInput, { width: part.scene.width, height: why === null ? part.scene.height : Math.max(WHY_VALUE_MIN, part.scene.height - WHY_ROOM), locale: deps.locale, timeZone: deps.timeZone });
    const picture = drawScene(scene, { partTitle: part.title, coarse: deps.coarse });
    if (fade) picture.el.classList.add('dc-data-fade');
    const reason = why === null ? null : h('p', { class: 'dc-data-na-why', title: why }, why);
    const notes = scene.notes.length > 0 ? h('p', { class: 'dc-sr-only' }, scene.notes.join(' ')) : null;
    const cutNotes = resultNotes(data);
    const said = cutNotes.length > 0 ? h('p', { class: 'dc-sr-only' }, cutNotes.join(' ')) : null;
    cut.hidden = cutNotes.length === 0;
    cut.title = cutNotes.join(' ');
    body.replaceChildren(...(part.kind === 'table' ? pinFirstColumn(picture.el, scene) : []), picture.el, ...(reason ? [reason] : []), ...(notes ? [notes] : []), ...(said ? [said] : []));
    if (part.kind === 'table') requestAnimationFrame(tableEdges);
    // The screen reader's table (up to 50 rows) follows in an idle moment, so it never holds up the drawing.
    cancelTable();
    cancelTable = whenIdle(() => {
      cancelTable = () => undefined;
      const table = fallbackOf(input, part.title, deps.locale, deps.timeZone);
      if (table !== null && picture.el.isConnected) picture.el.after(table);
    });
    shape = key;
    drawn = { key, data, same, marks: picture.marks, scene };
    giveFocusBack(memo);
  };

  /**
   * Each number's name ends with what a press does, when that isn't its trace; the filters change it without a new
   * drawing. In an idle moment, so it never holds up the drawing.
   */
  const hinted = new WeakMap<HTMLButtonElement, string | null>();
  const nameMarks = (): void => {
    cancelNames();
    cancelNames = whenIdle(paintNames);
  };
  const paintNames = (): void => {
    cancelNames = () => undefined;
    if (deps.markHint === undefined || drawn === null || drawn.scene === null) return;
    for (const button of drawn.marks) {
      const mark = markOf(button);
      if (mark === undefined) continue;
      // The drawing named it already; only a hint that changed is written.
      const does = deps.markHint(mark);
      if (does === (hinted.get(button) ?? null)) continue;
      hinted.set(button, does);
      button.setAttribute('aria-label', `${markLabel(mark, part.title)}${does === null ? '' : `. ${does}`}`);
    }
  };

  const paintMenu = (): void => {
    const entries = partMenuEntries(part, { hasValueMark: drawn?.scene?.marks.some((m) => m.ref.slot === 'value') ?? false, hasFormula: deps.hasFormula?.(part.id) ?? false });
    const editable = deps.editing !== undefined && part.kind !== 'unknown' && part.state !== 'gone';
    const key = `${part.id}:${part.kind}:${part.title}:${editable}:${entries.map((e) => e.id).join(',')}`;
    if (key === menuKey) return;
    menuKey = key;
    menuSlot.replaceChildren(...(entries.length > 0 || editable ? [partMenuButton(part, entries, deps.onMenu, deps.editing)] : []));
    // A text part has no title row, so its menu sits on the card itself.
    if (part.kind === 'text') {
      menuSlot.classList.add('dc-data-part-tool');
      if (menuSlot.parentElement !== el) el.append(menuSlot);
    }
  };

  const update = (next: PlannedPart, header: ViewPlan['header'], data: unknown): void => {
    part = next;
    el.dataset.kind = part.kind;
    el.dataset.state = part.state;
    el.style.left = `${part.box.x}px`;
    el.style.top = `${part.box.y}px`;
    el.style.width = `${part.box.width}px`;
    el.style.height = `${part.box.height}px`;
    el.setAttribute('aria-label', textPartLabel(part, part.kind === 'text' && part.state === 'ok' ? textNodesOf(data) : null, { locale: deps.locale, timeZone: deps.timeZone }));
    const titled = part.kind !== 'text';
    head.hidden = !titled;
    if (title.textContent !== part.title) {
      title.textContent = part.title;
      title.title = part.title;
    }
    const own = partAsOf(part, header);
    asOf.hidden = own === null;
    asOf.textContent = own ?? '';
    stale.hidden = !part.stale;
    if (part.state !== 'ok' || part.kind === 'text') cut.hidden = true;
    body.style.height = `${part.scene.height}px`;

    pending = undefined;
    if (part.state === 'loading') skeleton();
    else if (part.kind === 'text' && part.state === 'ok') drawText(data);
    else if (part.state === 'ok') {
      if (near) drawOk(data);
      else {
        // Out of view: the drawing waits. A part not drawn yet keeps its skeleton; a drawn one keeps its old picture.
        pending = data;
        if (drawn === null || !shape.startsWith('scene:')) skeleton();
      }
    } else message(deps.partWords?.(part) ?? part.message ?? 'Couldn’t draw this part.', deps.partAction === undefined ? partStateAction(part) : deps.partAction(part));
    el.setAttribute('aria-busy', part.state === 'loading' || pending !== undefined ? 'true' : 'false');
    nameMarks();
    paintMenu();
  };

  const drawNow = (): boolean => {
    if (pending === undefined) return false;
    const data = pending;
    pending = undefined;
    if (part.state === 'ok') drawOk(data);
    el.setAttribute('aria-busy', 'false');
    nameMarks();
    paintMenu();
    return true;
  };

  update(first, { title: '', viewName: '', filters: [], asOf: null, staleChip: null, story: null }, null);
  return {
    el,
    update,
    marks,
    setNear: (next) => {
      near = next;
      if (near) drawNow();
    },
    drawNow,
    waiting: () => pending !== undefined,
    dispose: () => {
      cancelTable();
      cancelNames();
      el.remove();
    },
  };
};
