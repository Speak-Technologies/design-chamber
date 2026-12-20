// Linear and band scales for the data scene (documentation/specs/phase-4-data-technical.md AD-D2). A time axis is a
// linear scale over civil day numbers with calendar ticks (ticks.ts). Pure; every output is finite.

import { clampValue } from './ticks.ts';

export type LinearScale = { (value: number): number; d0: number; d1: number; r0: number; r1: number };

/** Maps `[d0, d1]` onto `[r0, r1]`. Equal ends map everything to the middle; a non-finite value maps to `r0`. */
export const linearScale = (d0: number, d1: number, r0: number, r1: number): LinearScale => {
  const a = Number.isFinite(d0) ? clampValue(d0) : 0;
  const b = Number.isFinite(d1) ? clampValue(d1) : 1;
  const span = b - a;
  const fn = ((value: number): number => {
    if (!Number.isFinite(value)) return r0;
    if (span === 0 || !Number.isFinite(span)) return (r0 + r1) / 2;
    const t = (clampValue(value) - a) / span;
    const out = r0 + t * (r1 - r0);
    return Number.isFinite(out) ? out : r0;
  }) as LinearScale;
  fn.d0 = a;
  fn.d1 = b;
  fn.r0 = r0;
  fn.r1 = r1;
  return fn;
};

export type BandScale = { start: (index: number) => number; center: (index: number) => number; step: number; band: number; count: number };

/**
 * `count` equal bands over `[r0, r1]`, each band `inner` (0 to 0.9) of its step wide, centred in the step. A count of
 * 0 still answers finite numbers.
 */
export const bandScale = (count: number, r0: number, r1: number, inner: number): BandScale => {
  const n = Math.max(1, Math.floor(count));
  const step = (r1 - r0) / n;
  const pad = Math.min(0.9, Math.max(0, inner));
  const band = step * (1 - pad);
  const start = (index: number): number => r0 + index * step + (step - band) / 2;
  return { start, center: (index) => start(index) + band / 2, step, band, count: n };
};
