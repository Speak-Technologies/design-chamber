// Arrange (WP-W5): align, distribute and Tidy up for the selection. The words and the arithmetic are in
// `model/board/align.ts`; this part is the Arrange button in the selected items' toolbar (it joins the F6 and arrow
// keys route with the rest of the row), its menu, the Alt+letter keys, and the short slide the items make to their
// new places. One arrange is one `host.commit`, so one Undo step; the slide is only a picture on top of it.

import type { BoardItem, BoardPage } from '../../shared/board/schema.ts';
import { hiddenIds } from '../../shared/board/visible.ts';
import { openMenu, type MenuEntry } from '../components/kit.ts';
import { ARRANGE_ENTRIES, arrangeForKey, arrangePlan, arrangeReason, arrangedSentence, type ArrangeKind } from '../model/board/align.ts';
import { frameAabb } from '../model/board/geometry.ts';
import { hiddenMoveOps } from '../model/board/layers.ts';
import { easeOut } from '../model/board/mindmap/tween.ts';
import { buildItemTable, type ItemTable, type ViewItem } from '../model/board/view-items.ts';
import type { ExtraControl } from './chrome/port.ts';
import { isTyping } from './input/pointer-input.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';

/** How long the items slide to their new places (the mind map's tidy-up uses the same). */
export const ARRANGE_SLIDE_MS = 180;
/** Past this many moving items, or this many on the page, the items cut to their places: a frame must stay cheap. */
export const SLIDE_MOVES_MAX = 160;
export const SLIDE_PAGE_ITEMS_MAX = 600;

type Snapshot = { page: BoardPage; table: ItemTable; raw: Map<string, BoardItem> };

export const mountArrange = (host: OrganiseHost): OrganisePart => {
  const { view } = host;
  let snapshot: Snapshot | null = null;
  let slide: { frame: number; page: BoardPage } | null = null;

  /** The page as the hit and move models see it. Made once per page object (the doc makes a new one for every change). */
  const snapshotOf = (): Snapshot | null => {
    const page = view.page();
    if (page === null) return null;
    if (snapshot !== null && snapshot.page === page) return snapshot;
    const ids = new Set<string>();
    for (const item of page.items) if (typeof item.id === 'string') ids.add(item.id);
    const off = hiddenIds(page);
    const items: ViewItem[] = [];
    const raw = new Map<string, BoardItem>();
    page.items.forEach((item, z) => {
      // A hidden item has no box to arrange: it goes with what holds it (`hiddenMoveOps`).
      if (typeof item.id !== 'string' || raw.has(item.id) || off.has(item.id)) return;
      raw.set(item.id, item);
      const frame = view.itemFrame(item.id) ?? { x: 0, y: 0, w: 0, h: 0, rotation: 0 };
      const line = item.type === 'connector' || item.type === 'stroke';
      const ends: string[] = [];
      if (item.type === 'connector') {
        for (const end of [item.from, item.to]) if (typeof end === 'object' && end !== null && !Array.isArray(end) && typeof (end as { item?: unknown }).item === 'string') ends.push((end as { item: string }).item);
      }
      items.push({
        id: item.id,
        type: String(item.type),
        frame,
        aabb: frameAabb(frame),
        z,
        locked: item.lock === true,
        parent: typeof item.in === 'string' && ids.has(item.in) ? item.in : null,
        hit: line ? { kind: 'line', points: [], width: 0 } : { kind: 'box' },
        ...(ends.length > 0 ? { ends } : {}),
      });
    });
    snapshot = { page, table: buildItemTable(items), raw };
    return snapshot;
  };

  const stopSlide = (): void => {
    if (slide !== null) cancelAnimationFrame(slide.frame);
    slide = null;
  };

  const reducedMotion = (): boolean => {
    const win = host.stage.ownerDocument.defaultView;
    return win === null || typeof win.matchMedia !== 'function' || win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  };

  /** Items slide from where they were to where the change put them; the doc already has the final page. */
  const startSlide = (before: BoardPage, final: BoardPage, moved: number): void => {
    if (reducedMotion() || moved > SLIDE_MOVES_MAX || final.items.length > SLIDE_PAGE_ITEMS_MAX) return;
    const was = new Map<string, BoardItem>();
    for (const item of before.items) was.set(item.id, item);
    const travelling = final.items.filter((item) => {
      const old = was.get(item.id);
      return old !== undefined && typeof old.x === 'number' && typeof old.y === 'number' && typeof item.x === 'number' && typeof item.y === 'number' && (old.x !== item.x || old.y !== item.y);
    });
    if (travelling.length === 0) return;
    const win = host.stage.ownerDocument.defaultView;
    if (win === null) return;
    const began = win.performance.now();
    const step = (now: number): void => {
      if (slide === null) return;
      // Anything else that set the page (the agent's change, an Undo) ends the slide where it is.
      if (view.page() !== slide.page && view.page() !== final) {
        slide = null;
        return;
      }
      const t = Math.min(1, (now - began) / ARRANGE_SLIDE_MS);
      if (t >= 1) {
        slide = null;
        if (view.page() !== final) view.setPage(final);
        return;
      }
      const k = easeOut(t);
      const moving = new Map<string, BoardItem>();
      for (const item of travelling) {
        const old = was.get(item.id) as BoardItem;
        moving.set(item.id, { ...item, x: (old.x as number) + ((item.x as number) - (old.x as number)) * k, y: (old.y as number) + ((item.y as number) - (old.y as number)) * k });
      }
      const frame: BoardPage = { ...final, items: final.items.map((item) => moving.get(item.id) ?? item) };
      slide = { frame: win.requestAnimationFrame(step), page: frame };
      view.setPage(frame);
    };
    // The first picture is the old places, drawn before the browser paints the new ones.
    const first: BoardPage = { ...final, items: final.items.map((item) => (travelling.includes(item) ? { ...item, x: was.get(item.id)?.x as number, y: was.get(item.id)?.y as number } : item)) };
    slide = { frame: win.requestAnimationFrame(step), page: first };
    view.setPage(first);
  };

  const run = (kind: ArrangeKind): void => {
    const seen = snapshotOf();
    if (seen === null) return;
    const ids = host.selection();
    const plan = arrangePlan(seen.table, seen.raw, ids, kind);
    if (!plan.ok) {
      host.say(plan.message, 'info', 'editor-organise');
      host.announce(plan.message);
      return;
    }
    const sentence = arrangedSentence(kind, plan.moved);
    if (plan.ops.length === 0) {
      host.say(sentence, 'info', 'editor-organise');
      host.announce(sentence);
      return;
    }
    stopSlide();
    const before = seen.page;
    if (!host.commit([...plan.ops, ...hiddenMoveOps(before, plan.ops)], plan.label)) return;
    const after = view.page();
    if (after !== null && after !== before) startSlide(before, after, plan.moved);
    host.announce(sentence);
  };

  const menuEntries = (): MenuEntry[] => {
    const seen = snapshotOf();
    const ids = host.selection();
    const entries: MenuEntry[] = [];
    let group: string | null = null;
    for (const entry of ARRANGE_ENTRIES) {
      if (group !== null && entry.group !== group) entries.push({ separator: true });
      group = entry.group;
      const reason = seen === null ? 'Nothing is selected.' : arrangeReason(seen.table, ids, entry.kind);
      entries.push({ id: entry.kind, label: entry.label, ...(entry.key === null ? {} : { hint: `Alt+${entry.key}` }), ...(reason === null ? {} : { disabled: true, reason }) });
    }
    return entries;
  };

  const controls = (items: readonly BoardItem[]): ExtraControl[] => {
    if (host.readOnly() || items.length === 0) return [];
    // Worth offering for two or more items, or for one section whose contents Tidy up arranges. One item of any other
    // kind answers before the page is read: this runs on every selection change, and on a 3,000 item board the item
    // table is the expensive part.
    if (items.length === 1 && items[0]?.type !== 'section') return [];
    const seen = snapshotOf();
    if (seen === null) return [];
    const ids = items.map((item) => item.id);
    const offer = ids.length >= 2 || arrangeReason(seen.table, ids, 'tidy') === null;
    if (!offer) return [];
    const locked = ids.length >= 2 ? arrangeReason(seen.table, ids, 'align-left') : arrangeReason(seen.table, ids, 'tidy');
    const lockedOnly = locked !== null && locked.startsWith('Some of these items are locked');
    return [
      {
        key: 'arrange',
        text: 'Arrange',
        aria: lockedOnly ? 'Arrange: unavailable, some items are locked' : 'Arrange: align, distribute or tidy up',
        title: lockedOnly ? (locked ?? undefined) : 'Align, distribute or tidy up (Alt+A, D, W, S, H, V)',
        icon: 'arrange',
        popup: 'menu',
        disabled: lockedOnly ? locked : null,
        run: (anchor) => {
          openMenu(anchor, menuEntries(), (id) => {
            run(id as ArrangeKind);
            host.focusBoard();
          });
        },
      },
    ];
  };

  /** Alt+A left, D right, W top, S bottom, H centres across, V centres down (the requirement spec's keys). */
  const key = (event: KeyboardEvent): boolean => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || host.readOnly()) return false;
    if (event.target !== view.element || isTyping(event.target)) return false;
    const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
    const kind = letter === undefined ? null : arrangeForKey(letter);
    if (kind === null || host.selection().length === 0) return false;
    run(kind);
    return true;
  };

  return {
    update: () => {
      // Another change landed while the items slid: the slide ends where it is (checked on the next frame).
      if (slide !== null && view.page() !== slide.page) stopSlide();
    },
    controls,
    key,
    dispose: stopSlide,
  };
};
