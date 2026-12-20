// A stable merge sort of indexes that yields through the budget (AD-D7): ranking, ordering groups and sorting a
// table never hold the event loop for long, whatever the row count. Bottom-up, so no recursion; deterministic.

import { type Budget, TICK_MASK } from './budget.ts';

/** Sorts `order` (indexes) in place by `cmp`, stable, ticking the budget as it goes. */
export const sortIndexes = async (order: Int32Array, cmp: (a: number, b: number) => number, budget: Budget): Promise<Int32Array> => {
  const n = order.length;
  if (n < 2) return order;
  // Small runs first: insertion sort over blocks of 32.
  const RUN = 32;
  let steps = 0;
  for (let start = 0; start < n; start += RUN) {
    const end = Math.min(n, start + RUN);
    for (let i = start + 1; i < end; i += 1) {
      const value = order[i] as number;
      let j = i - 1;
      while (j >= start && cmp(order[j] as number, value) > 0) {
        order[j + 1] = order[j] as number;
        j -= 1;
      }
      order[j + 1] = value;
    }
    steps += RUN;
    if ((steps & TICK_MASK) < RUN) await budget.tick();
  }
  let from: Int32Array = order;
  let to: Int32Array = new Int32Array(n);
  for (let width = RUN; width < n; width *= 2) {
    for (let left = 0; left < n; left += 2 * width) {
      const mid = Math.min(n, left + width);
      const right = Math.min(n, left + 2 * width);
      let i = left;
      let j = mid;
      let k = left;
      while (i < mid && j < right) {
        if (cmp(from[j] as number, from[i] as number) < 0) to[k++] = from[j++] as number;
        else to[k++] = from[i++] as number;
        if ((k & TICK_MASK) === 0) await budget.tick();
      }
      while (i < mid) to[k++] = from[i++] as number;
      while (j < right) to[k++] = from[j++] as number;
    }
    const swap = from;
    from = to;
    to = swap;
    await budget.tick();
  }
  if (from !== order) order.set(from);
  return order;
};

/** Code-unit order: the same on every computer. */
export const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
