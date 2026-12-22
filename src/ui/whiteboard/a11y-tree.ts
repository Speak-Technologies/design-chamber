// The accessibility tree of a board (WB AD-19). The canvases are drawn pictures, so they are hidden from assistive
// technology (`aria-hidden`); the board element itself is the one focusable thing (`role="application"`, "whiteboard"),
// and inside it a visually hidden mirror holds a real node per item near the view: a name a screen reader says, an id
// the element's `aria-activedescendant` points at. Tab and Shift+Tab walk the items in reading order and select them;
// at either end Tab leaves the board, so a keyboard user is never trapped.
//
// A mind map (WP-W4-B): while one of its topics is selected, a `role="tree"` of `role="treeitem"` nodes (level, place
// among siblings, expanded, a name like "Pricing, level 2, 3 of 5, collapsed, 4 children") stands for it, and the
// selected topic is the active descendant. The first time a map gets focus in a session, the live region says how to
// grow it.
//
// Built with `textContent` and attributes only.

import type { BoardItem, BoardPage } from '../../shared/board/schema.ts';
import { h } from '../components/dom.ts';
import type { BoardView } from './render/board-view-types.ts';
import { MAP_HINT, treeItems, treeLabel } from '../model/board/mindmap/a11y.ts';
import { flattenTopics } from '../../shared/board/mindmap/tree.ts';
import { visibleItems } from '../../shared/board/visible.ts';
import { runsToPlain } from '../../shared/board/rich-text.ts';
import type { RichText } from '../../shared/board/schema.ts';
import { A11Y_NODES_MAX, itemLabel, labelContext, mirrorIds, pageAnnouncement, readingOrder, selectionAnnouncement, stepOrder, type ItemBox } from './a11y-model.ts';

/** The part of the board view the tree reads and drives. */
export type A11yHost = Pick<BoardView, 'element' | 'page' | 'camera' | 'selection' | 'setSelection' | 'itemFrame'>;

/** The selected topic of a mind map, and a way to hear when it changes (the mind map controller). */
export type MapFocusSource = {
  focus: () => { map: string; topic: string } | null;
  subscribe: (listener: () => void) => () => void;
};

/** "Tab adds a branch" is said once per session, the first time any map gets focus. */
let mapHintSaid = false;

export type A11yTree = {
  /** The page, the selection or the camera changed: rebuild the mirror (once per frame). */
  update: () => void;
  /** Say a short sentence now (a table's cell, a change the keyboard made). */
  announce: (text: string) => void;
  dispose: () => void;
};

let serial = 0;

/** `notes`: words added to an item's name, by item id (its comments: "2 comments, 1 open"). */
export const mountA11yTree = (view: A11yHost, options: { mindmap?: MapFocusSource; notes?: () => ReadonlyMap<string, string> } = {}): A11yTree => {
  serial += 1;
  const uid = `dc-wb-a11y-${serial}`;
  const element = view.element;
  const mirror = h('div', { class: 'dc-wb-a11y dc-sr-only', id: `${uid}-items`, role: 'group', 'aria-label': 'Board items' });
  const live = h('div', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const tree = h('div', { class: 'dc-wb-a11y dc-sr-only', id: `${uid}-tree`, role: 'tree', hidden: true });
  element.append(mirror, tree, live);
  element.setAttribute('role', 'application');
  element.setAttribute('aria-roledescription', 'whiteboard');
  element.setAttribute('aria-label', 'Whiteboard');
  element.tabIndex = 0;
  for (const canvas of element.querySelectorAll('canvas')) canvas.setAttribute('aria-hidden', 'true');

  let frame = 0;
  let lastPage: string | null = null;
  let order: string[] = [];
  const nodes = new Map<string, HTMLElement>();
  const topicNodes = new Map<string, HTMLElement>();
  let topicSerial = 0;

  /** The tree of the focused map; answers the node of the selected topic, or null when no topic is selected. */
  const paintMap = (page: BoardPage): HTMLElement | null => {
    const at = options.mindmap?.focus() ?? null;
    const item = at === null ? undefined : page.items.find((entry) => entry.id === at.map && entry.type === 'mindmap');
    if (at === null || item === undefined) {
      if (!tree.hidden) {
        tree.hidden = true;
        tree.replaceChildren();
        topicNodes.clear();
      }
      return null;
    }
    const items = treeItems(item.root, at.topic);
    const rootText = item.root !== null && typeof item.root === 'object' && 'text' in item.root ? runsToPlain((item.root as { text?: RichText }).text ?? '') : '';
    const label = treeLabel(rootText, flattenTopics(item.root).list.length);
    if (tree.getAttribute('aria-label') !== label) tree.setAttribute('aria-label', label);
    const keep = new Set<string>();
    const wanted: HTMLElement[] = [];
    for (const entry of items) {
      keep.add(entry.id);
      let node = topicNodes.get(entry.id);
      if (!node) {
        topicSerial += 1;
        // Topic ids are agent-written: the node's own id is a serial, never the topic id.
        node = h('div', { role: 'treeitem', id: `${uid}-t${topicSerial}` });
        topicNodes.set(entry.id, node);
      }
      node.setAttribute('aria-level', String(entry.level));
      node.setAttribute('aria-posinset', String(entry.position));
      node.setAttribute('aria-setsize', String(entry.siblings));
      if (entry.expanded === null) node.removeAttribute('aria-expanded');
      else node.setAttribute('aria-expanded', String(entry.expanded));
      node.setAttribute('aria-selected', String(entry.id === at.topic));
      if (node.getAttribute('aria-label') !== entry.label) node.setAttribute('aria-label', entry.label);
      wanted.push(node);
    }
    for (const [id, node] of topicNodes) {
      if (keep.has(id)) continue;
      node.remove();
      topicNodes.delete(id);
    }
    wanted.forEach((node, index) => {
      if (tree.children[index] !== node) tree.insertBefore(node, tree.children[index] ?? null);
    });
    tree.hidden = false;
    if (!mapHintSaid) {
      mapHintSaid = true;
      live.textContent = MAP_HINT;
    }
    return topicNodes.get(at.topic) ?? null;
  };

  const boxes = (page: BoardPage): Map<string, ItemBox> => {
    const out = new Map<string, ItemBox>();
    for (const item of page.items) {
      const box = view.itemFrame(item.id);
      if (box) out.set(item.id, { x: box.x, y: box.y, w: box.w, h: box.h });
    }
    return out;
  };

  /** Items nearest the centre of the view first. */
  const nearView = (page: BoardPage, boxMap: ReadonlyMap<string, ItemBox>): string[] => {
    const camera = view.camera();
    const rect = element.getBoundingClientRect();
    const cx = (rect.width / 2 - camera.x) / camera.scale;
    const cy = (rect.height / 2 - camera.y) / camera.scale;
    return page.items
      .filter((item) => boxMap.has(item.id))
      .map((item) => {
        const box = boxMap.get(item.id) as ItemBox;
        return { id: item.id, d: Math.hypot(box.x + box.w / 2 - cx, box.y + box.h / 2 - cy) };
      })
      .sort((a, b) => a.d - b.d)
      .slice(0, A11Y_NODES_MAX)
      .map((entry) => entry.id);
  };

  const paint = (): void => {
    frame = 0;
    const whole = view.page();
    // A hidden item is not on the board, so it is not read out or tabbed to.
    const page = whole === null ? null : { ...whole, items: [...visibleItems(whole)] };
    if (!page) {
      mirror.replaceChildren();
      nodes.clear();
      order = [];
      element.removeAttribute('aria-activedescendant');
      return;
    }
    const boxMap = boxes(page);
    order = readingOrder(page.items, boxMap);
    const ctx = labelContext(page);
    const selection = view.selection();
    const focused = selection[0] ?? null;
    const ids = mirrorIds(focused, selection, nearView(page, boxMap));
    const byId = ctx.byId;
    const notes = options.notes?.();
    const wanted: HTMLElement[] = [];
    const keep = new Set<string>();
    for (const id of ids) {
      const item: BoardItem | undefined = byId.get(id);
      if (!item) continue;
      keep.add(id);
      let node = nodes.get(id);
      if (!node) {
        node = h('div', { role: 'group', id: `${uid}-${id}` });
        nodes.set(id, node);
      }
      const note = notes?.get(id);
      const label = note === undefined ? itemLabel(item, ctx) : `${itemLabel(item, ctx)}, ${note}`;
      if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label);
      node.setAttribute('aria-selected', String(selection.includes(id)));
      wanted.push(node);
    }
    for (const [id, node] of nodes) {
      if (keep.has(id)) continue;
      node.remove();
      nodes.delete(id);
    }
    // Reading order inside the mirror, so a screen reader's browse order matches Tab.
    // (a rank table: `indexOf` inside a sort is a scan of every item for every comparison)
    const rank = new Map<string, number>();
    order.forEach((id, at) => rank.set(id, at));
    const rankOf = (node: HTMLElement): number => rank.get(node.id.slice(uid.length + 1)) ?? -1;
    wanted.sort((a, b) => rankOf(a) - rankOf(b));
    wanted.forEach((node, index) => {
      if (mirror.children[index] !== node) mirror.insertBefore(node, mirror.children[index] ?? null);
    });
    const topicNode = paintMap(page);
    const current = topicNode ?? (focused === null ? null : nodes.get(focused));
    if (current) element.setAttribute('aria-activedescendant', current.id);
    else element.removeAttribute('aria-activedescendant');

    if (page.id !== lastPage) {
      lastPage = page.id;
      live.textContent = pageAnnouncement(page.title, page.items.length);
      element.setAttribute('aria-label', `Whiteboard, page ${page.title}`.slice(0, 120));
    } else if (topicNode === null) {
      const spoken = selectionAnnouncement(selection);
      if (spoken !== '' && live.textContent !== spoken) live.textContent = spoken;
    }
  };

  const update = (): void => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(paint);
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
    // Only when the board itself has focus: a text editor or a pin inside it keeps its own Tab.
    if (event.target !== element) return;
    const selection = view.selection();
    const next = stepOrder(order, selection[0] ?? null, event.shiftKey ? -1 : 1);
    if (next === null) return;
    event.preventDefault();
    view.setSelection([next]);
    paint();
  };
  element.addEventListener('keydown', onKeydown);
  const unsubscribe = options.mindmap?.subscribe(update) ?? null;
  paint();

  return {
    update,
    announce: (text) => {
      live.textContent = text;
    },
    dispose: () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      element.removeEventListener('keydown', onKeydown);
      unsubscribe?.();
      mirror.remove();
      tree.remove();
      live.remove();
      element.removeAttribute('aria-activedescendant');
    },
  };
};
