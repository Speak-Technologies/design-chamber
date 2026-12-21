// The selection model (WB AD-14, requirement spec "Selection model"): click, Shift toggle, marquee, select all,
// Escape order, groups. A selection is an ordered list of ids (bottom first, the page's z-order), so the same set
// always reads the same way. Pure; nothing here touches the DOM.

import { ancestorsOf, type ItemTable } from './view-items.ts';

export type Selection = {
  ids: readonly string[];
  /** The group the user entered with a double-click (clicks then pick its members), or null. */
  scope: string | null;
};

export const EMPTY_SELECTION: Selection = Object.freeze({ ids: Object.freeze([]) as readonly string[], scope: null });

/** Ids in z-order, unknown ids dropped, each once. */
export const normalizeIds = (table: ItemTable, ids: Iterable<string>): string[] => {
  const want = new Set(ids);
  return table.order.filter((id) => want.has(id));
};

export const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * What a click on `id` picks: the top-most group above it that the user has not entered (a click on a grouped item
 * selects the group), else the item. Sections are not groups: a click inside a section picks the item under it.
 */
export const clickTarget = (table: ItemTable, id: string, scope: string | null): string => {
  let target = id;
  for (const above of ancestorsOf(table, id)) {
    if (above === scope) break;
    if (table.byId.get(above)?.type === 'group') target = above;
  }
  return target;
};

/** A click on an item: replace the selection, or with Shift add or remove it. */
export const clickSelect = (table: ItemTable, sel: Selection, id: string, shift: boolean): Selection => {
  const target = clickTarget(table, id, sel.scope);
  if (!shift) return { ids: normalizeIds(table, [target]), scope: sel.scope };
  const has = sel.ids.includes(target);
  return { ids: normalizeIds(table, has ? sel.ids.filter((x) => x !== target) : [...sel.ids, target]), scope: sel.scope };
};

/** A marquee: replace the selection, or with Shift add to it. Grouped items select their group. */
export const marqueeSelect = (table: ItemTable, sel: Selection, taken: readonly string[], shift: boolean): Selection => {
  const targets = taken.map((id) => clickTarget(table, id, sel.scope));
  return { ids: normalizeIds(table, shift ? [...sel.ids, ...targets] : targets), scope: sel.scope };
};

/** Ctrl/Cmd+A: every unlocked item on the page that is not inside a group (the group stands for it). */
export const selectAll = (table: ItemTable, sel: Selection): Selection => ({
  ids: table.order.filter((id) => {
    const item = table.byId.get(id);
    if (!item || item.locked) return false;
    return clickTarget(table, id, sel.scope) === id;
  }),
  scope: sel.scope,
});

/** A double-click on a grouped item enters its group and selects the item. */
export const enterGroup = (table: ItemTable, sel: Selection, id: string): Selection => {
  const groups = ancestorsOf(table, id).filter((above) => table.byId.get(above)?.type === 'group');
  // Enter one level: the outermost group that is not entered yet.
  const at = sel.scope === null ? -1 : groups.indexOf(sel.scope);
  const inside = at < 0 ? groups : groups.slice(0, at);
  const scope = inside.length > 0 ? (inside[inside.length - 1] ?? null) : at < 0 ? null : sel.scope;
  return { ids: normalizeIds(table, [clickTarget(table, id, scope)]), scope };
};

/** Escape: first clear the selection, then leave the entered group (selecting it). Null when there is nothing to do. */
export const escapeSelection = (table: ItemTable, sel: Selection): Selection | null => {
  if (sel.ids.length > 0) return { ids: [], scope: sel.scope };
  if (sel.scope !== null) {
    const outer = ancestorsOf(table, sel.scope).find((above) => table.byId.get(above)?.type === 'group') ?? null;
    return { ids: normalizeIds(table, [sel.scope]), scope: outer };
  }
  return null;
};

/** The selection after the page changed: ids that are gone drop out, an entered group that is gone is left. */
export const reconcileSelection = (table: ItemTable, sel: Selection): Selection => {
  const ids = normalizeIds(table, sel.ids);
  const scope = sel.scope !== null && table.byId.has(sel.scope) ? sel.scope : null;
  return sameIds(ids, sel.ids) && scope === sel.scope ? sel : { ids, scope };
};

/** The selected items that can move: unlocked ones. */
export const movableIds = (table: ItemTable, ids: readonly string[]): string[] => ids.filter((id) => table.byId.get(id)?.locked === false);
