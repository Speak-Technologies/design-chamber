// The compute budget and the yields that keep the service's event loop moving (documentation/specs/
// phase-4-data-technical.md AD-D6 "Limits", AD-D7). Every loop over rows or groups calls `tick` every
// `TICK_EVERY` steps: it checks the page's deadline (`DATA_COMPUTE_BUDGET_MS`) and, once `sliceMs` has passed since
// the last yield, awaits `yieldNow` (the service passes `setImmediate`). Pure: the clock and the yield are injected.

import { DATA_COMPUTE_BUDGET_MS } from '../../limits.ts';

/** The budget sentence (AD-D6). */
export const BUDGET_SENTENCE = 'This page has too much to work out. Ask the agent to group the data first.';
/** Loops call `tick` once per this many steps (a power of two, used as a mask). */
export const TICK_EVERY = 4096;
export const TICK_MASK = TICK_EVERY - 1;
/** The longest stretch the engine runs before it yields, by default. */
export const SLICE_MS = 12;

/** Thrown inside a computation when the page's budget is spent; the engine turns it into the budget sentence. */
export class BudgetSpent extends Error {
  constructor() {
    super(BUDGET_SENTENCE);
  }
}

export type BudgetOptions = {
  now?: () => number;
  budgetMs?: number;
  sliceMs?: number;
  yieldNow?: () => Promise<void>;
};

const microtask = (): Promise<void> => Promise.resolve();

export class Budget {
  private readonly now: () => number;
  private readonly yieldNow: () => Promise<void>;
  private readonly sliceMs: number;
  readonly deadline: number;
  private lastYield: number;

  constructor(options: BudgetOptions = {}) {
    this.now = options.now ?? (() => performance.now());
    this.yieldNow = options.yieldNow ?? microtask;
    this.sliceMs = Math.max(1, options.sliceMs ?? SLICE_MS);
    const start = this.now();
    this.deadline = start + Math.max(0, options.budgetMs ?? DATA_COMPUTE_BUDGET_MS);
    this.lastYield = start;
  }

  /** Throws `BudgetSpent` when the deadline has passed. */
  check(): void {
    if (this.now() > this.deadline) throw new BudgetSpent();
  }

  get spent(): boolean {
    return this.now() > this.deadline;
  }

  /** Checks the deadline, and yields when the current stretch has run `sliceMs`. */
  async tick(): Promise<void> {
    const t = this.now();
    if (t > this.deadline) throw new BudgetSpent();
    if (t - this.lastYield >= this.sliceMs) {
      await this.yieldNow();
      this.lastYield = this.now();
      if (this.lastYield > this.deadline) throw new BudgetSpent();
    }
  }
}
