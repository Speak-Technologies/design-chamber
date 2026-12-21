// A trace reference as the window sends it (AD-D14), checked at the boundary: by the service's trace and rows routes
// and by the harness fake, so both refuse the same shapes with the same sentence. Pure.
//
// The ref is plain data from the window: own keys only (a `__proto__` key is an own key after JSON.parse and is
// refused as an unknown one), strings within the label cap, a group list of strings only, at most the donut's group
// count, with repeats removed.

import { DATA_DONUT_SLICES_MAX, DATA_ID_PATTERN, DATA_LABEL_MAX } from '../limits.ts';
import type { TraceRef } from './types.ts';

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const label = (value: unknown): value is string => typeof value === 'string' && value.length <= DATA_LABEL_MAX;
const SLOTS: ReadonlySet<string> = new Set(['value', 'compare', 'target', 'point', 'cell']);
const KEYS: ReadonlySet<string> = new Set(['series', 'x', 'row', 'column', 'members', 'rest']);

/** The ref, or the plain sentence saying what is wrong with it (the route answers it as a 400). */
export const parseTraceRef = (value: unknown): { ref: TraceRef } | { refused: string } => {
  if (!isRec(value) || Object.keys(value).some((k) => k !== 'part' && k !== 'slot' && k !== 'key')) return { refused: 'A number is named with { "part", "slot", "key" }.' };
  if (typeof value.part !== 'string' || !DATA_ID_PATTERN.test(value.part)) return { refused: "That isn't a part name." };
  const slot = value.slot;
  if (typeof slot !== 'string' || !SLOTS.has(slot)) return { refused: "That isn't a place a number can be." };
  const key = value.key === undefined ? {} : value.key;
  if (!isRec(key) || Object.keys(key).some((k) => !KEYS.has(k))) return { refused: "That number's key isn't one Design Chamber reads." };
  const out: TraceRef['key'] = {};
  if (key.series !== undefined) {
    if (!label(key.series)) return { refused: "That number's series is too long." };
    out.series = key.series;
  }
  if (key.x !== undefined) {
    if (!label(key.x) && !(typeof key.x === 'number' && Number.isFinite(key.x))) return { refused: "That number's place isn't one Design Chamber reads." };
    out.x = key.x as string | number;
  }
  if (key.row !== undefined) {
    if (!label(key.row)) return { refused: "That number's row is too long." };
    out.row = key.row;
  }
  if (key.column !== undefined) {
    if (!label(key.column)) return { refused: "That number's column is too long." };
    out.column = key.column;
  }
  if (key.members !== undefined) {
    const members = key.members;
    if (!Array.isArray(members) || members.length > DATA_DONUT_SLICES_MAX || !members.every(label)) {
      return { refused: `A grouped slice names at most ${DATA_DONUT_SLICES_MAX} groups, each as short text.` };
    }
    out.members = [...new Set(members as string[])];
  }
  if (key.rest !== undefined) {
    if (key.rest !== true) return { refused: "That number's key isn't one Design Chamber reads." };
    out.rest = true;
  }
  return { ref: { part: value.part, slot: slot as TraceRef['slot'], key: out } };
};
