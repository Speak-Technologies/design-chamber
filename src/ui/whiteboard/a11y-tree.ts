// The accessibility tree of a board (WB AD-19). The canvases are drawn pictures, so they are hidden from assistive
// technology (`aria-hidden`); the board element itself is the one focusable thing (`role="application"`, "whiteboard"),
// and inside it a visually hidden mirror holds a real node per item near the view: a name a screen reader says, an id
// the element's `aria-activedescendant` points at. Tab and Shift+Tab walk the items in reading order and select them;
// at either end Tab leaves the board, so a keyboard user is never trapped.
//
// Built with `textContent` and attributes only. A mind map's tree (`role="tree"`) joins this file in WP-W4-B.

import type { BoardItem, BoardPage } from '../../shared/board/schema.ts';
import { h } from '../components/dom.ts';
import type { BoardView } from './render/board-view-types.ts';
import { A11Y_NODES_MAX, itemLabel, labelContext, mirrorIds, pageAnnouncement, readingOrder, selectionAnnouncement, stepOrder, type ItemBox } from './a11y-model.ts';

/** The part of the board view the tree reads and drives. */
export type A11yHost = Pick<BoardView, 'element' | 'page' | 'camera' | 'selection' | 'setSelection' | 'itemFrame'>;

export type A11yTree = {
  /** The page, the selection or the camera changed: rebuild the mirror (once per frame). */
  update: () => void;
  dispose: () => void;
};

let serial = 0;

export const mountA11yTree = (view: A11yHost): A11yTree => {
  serial += 1;
  const uid = `dc-wb-a11y-${serial}`;
  const element = view.element;
  const mirror = h('div', { class: 'dc-wb-a11y dc-sr-only', id: `${uid}-items`, role: 'group', 'aria-label': 'Board items' });
  const live = h('div', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  element.append(mirror, live);
  element.setAttribute('role', 'application');
  element.setAttribute('aria-roledescription', 'whiteboard');
  element.setAttribute('aria-label', 'Whiteboard');
  element.tabIndex = 0;
  for (const canvas of element.querySelectorAll('canvas')) canvas.setAttribute('aria-hidden', 'true');

  let frame = 0;
  let lastPage: string | null = null;
  let order: string[] = [];
  const nodes = new Map<string, HTMLElement>();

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
    const page = view.page();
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
      const label = itemLabel(item, ctx);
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
    wanted.sort((a, b) => order.indexOf(a.id.slice(uid.length + 1)) - order.indexOf(b.id.slice(uid.length + 1)));
    wanted.forEach((node, index) => {
      if (mirror.children[index] !== node) mirror.insertBefore(node, mirror.children[index] ?? null);
    });
    const current = focused === null ? null : nodes.get(focused);
    if (current) element.setAttribute('aria-activedescendant', current.id);
    else element.removeAttribute('aria-activedescendant');

    if (page.id !== lastPage) {
      lastPage = page.id;
      live.textContent = pageAnnouncement(page.title, page.items.length);
      element.setAttribute('aria-label', `Whiteboard, page ${page.title}`.slice(0, 120));
    } else {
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
  paint();

  return {
    update,
    dispose: () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      element.removeEventListener('keydown', onKeydown);
      mirror.remove();
      live.remove();
      element.removeAttribute('aria-activedescendant');
    },
  };
};
