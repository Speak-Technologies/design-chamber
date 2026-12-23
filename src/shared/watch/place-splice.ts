// Finding one value of a text file again in another copy of it (documentation/specs/phase-5-watch.md, part 5, "Text
// adapter"). A value is remembered by the characters on both sides of it. Its place in the other copy is where the
// longest stretch of both sides still stands, exactly once, with nothing but a value in between. Two places, or none:
// null, never a guess. Pure.

import { GUARD_ANCHOR_CHARS, GUARD_RUN_SLACK_CHARS } from '../limits.ts';

/** Longest first. The spec's three, and longer ones that tell repeated blocks apart. */
const SIZES: readonly number[] = Object.freeze([4096, 1024, 256, ...GUARD_ANCHOR_CHARS]);
/** What is kept of each side, unless it takes more to tell the value from its twins. */
const KEPT_CHARS = 256;
/** A short value (`0`, `red`, nothing at all) is found by at least this much on both sides, or by its property's name too. */
const SHORT_VALUE = 8;
const SHORT_ANCHOR = 32;

/** `min`: the shortest stretch that names one place in the file the sides were taken from. */
export type Sides = {
  l: string;
  r: string;
  min: number;
  /** The value is this custom property's (`--accent`), set once in the file: its name finds it where the sides can't. */
  name?: string;
};
/** The characters `[start, end)` of a text, found by `size` characters on each side. */
export type Place = { start: number; end: number; size: number };

/** `stop`: characters a value never holds. `known`: texts the value has had, which may hold them. */
type Shape = { stop: string; known: readonly string[] };

const longestRun = (known: readonly string[]): number => 2 * Math.max(0, ...known.map((one) => one.length)) + GUARD_RUN_SLACK_CHARS;

/** Every place where `size` characters of both sides stand around a value; at most two, which is one too many. */
const placesOf = (text: string, sides: Pick<Sides, 'l' | 'r'>, size: number, shape: Shape): Place[] => {
  const l = sides.l.slice(-size);
  const r = sides.r.slice(0, size);
  // A side shorter than asked for ends where its file does.
  const atStart = l.length < size;
  const atEnd = r.length < size;
  const max = longestRun(shape.known);
  const found: Place[] = [];
  const add = (start: number, end: number): void => {
    if ((!atEnd || end + r.length === text.length) && !found.some((one) => one.start === start && one.end === end)) found.push({ start, end, size });
  };
  for (let at = atStart ? (text.startsWith(l) ? 0 : -1) : text.indexOf(l); at !== -1 && found.length < 2; at = atStart ? -1 : text.indexOf(l, at + 1)) {
    const start = at + l.length;
    let limit = start;
    while (limit < text.length && limit - start < max && !shape.stop.includes(text.charAt(limit))) limit += 1;
    const window = text.slice(start, limit + r.length);
    for (let end = window.indexOf(r); end !== -1 && start + end <= limit && found.length < 2; end = window.indexOf(r, end + 1)) {
      add(start, start + end);
      if (start + end >= text.length) break;
    }
    for (const one of shape.known) if (text.startsWith(one, start) && text.startsWith(r, start + one.length)) add(start, start + one.length);
  }
  return found;
};

/** What follows `name:` each time the custom property is set. */
const byName = (text: string, name: string): Place[] => {
  const found: Place[] = [];
  for (let at = text.indexOf(name); at !== -1 && found.length < 2; at = text.indexOf(name, at + 1)) {
    const [head] = /^\s*:\s*/.exec(text.slice(at + name.length, at + name.length + 32)) ?? [];
    if (head === undefined || /[\w-]/.test(text.charAt(at - 1))) continue;
    const start = at + name.length + head.length;
    const [value = ''] = /^[^;{}]*/.exec(text.slice(start)) ?? [];
    found.push({ start, end: start + value.trimEnd().length, size: SHORT_ANCHOR });
  }
  return found;
};

/** The sides of `[start, end)` in its own file; null when nothing this module looks at tells it from its twins. */
export const sidesOf = (text: string, start: number, end: number, shape: Shape): Sides | null => {
  const longest = SIZES[0] ?? 0;
  const all = { l: text.slice(Math.max(0, start - longest), start), r: text.slice(end, end + longest) };
  const min = [...SIZES].reverse().find((size) => placesOf(text, all, size, shape).length === 1);
  const name = /(--[\w-]+)\s*:\s*$/.exec(all.l.slice(-KEPT_CHARS))?.[1];
  const named = name === undefined ? [] : byName(text, name);
  const own = name !== undefined && named.length === 1 && named[0]?.start === start && named[0].end === end ? { name } : {};
  if (min === undefined) return Object.hasOwn(own, 'name') ? { l: '', r: '', min: Infinity, ...own } : null;
  const keep = Math.max(KEPT_CHARS, min);
  return { l: all.l.slice(-keep), r: all.r.slice(0, keep), min, ...own };
};

/** The one place in `text`, by the longest stretch any of the sides still has there. */
export const placeOf = (text: string, all: readonly Sides[], shape: Shape): Place | null => {
  for (const size of SIZES) {
    const found: Place[] = [];
    for (const sides of all) {
      // Cut at `keep`, so a longer stretch can't be asked for, unless the side ends where its file did.
      if (size < sides.min || size > Math.max(KEPT_CHARS, sides.min)) continue;
      for (const place of placesOf(text, sides, size, shape)) if (!found.some((one) => one.start === place.start && one.end === place.end)) found.push(place);
    }
    if (found.length > 1) return null;
    const [place] = found;
    if (place === undefined) continue;
    if (place.end - place.start >= SHORT_VALUE || size >= SHORT_ANCHOR || /[\w-]\s*:\s*$/.test(text.slice(Math.max(0, place.start - size), place.start))) return place;
    break;
  }
  for (const name of new Set(all.flatMap((sides) => sides.name ?? []))) {
    const [place, second] = byName(text, name);
    if (place !== undefined && second === undefined) return place;
  }
  return null;
};
