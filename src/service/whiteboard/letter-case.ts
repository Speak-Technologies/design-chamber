// The letter case of the picture and video names a board uses, judged from the folder's own listing.
//
// A disk that ignores case (Windows, macOS) opens `assets/photo.png` when the file is `Photo.png`; Linux doesn't. The
// listing says what the file is really called, so every place that takes a media name (the media routes, the check, the
// check picture, `dc read`, a version restore) asks here and answers the same on every disk. This is not containment: the callers resolve
// the path with `resolvePlainTarget` first.
//
// The first step (`assets`, `embeds`) is never judged: it is a fixed name, and on such a disk an upload lands in
// whatever folder answers to it.

import { readdir } from 'node:fs/promises';
import path from 'node:path';

/** Entries of one folder looked at to find a name that differs only in letter case. */
const CASE_SCAN_ENTRIES_MAX = 2_000;

/** `case`: there, but only in another letter case. `unknown`: no claim (not there, unreadable, or past the bound). */
export type LetterCase = 'exact' | 'case' | 'unknown';

/** A folder's entry names. Injectable: a test stands in for a disk that ignores case. */
export type ReadNames = (folder: string) => Promise<readonly string[]>;

const nameIn = (listing: readonly string[] | null, name: string): string | null => {
  if (listing === null) return null;
  const shown = listing.slice(0, CASE_SCAN_ENTRIES_MAX);
  if (shown.includes(name)) return name;
  const wanted = name.toLowerCase();
  return shown.find((entry) => entry.toLowerCase() === wanted) ?? null;
};

/** One name against its folder's listing (the first `CASE_SCAN_ENTRIES_MAX` entries; null: it couldn't be read). */
export const caseVerdictOf = (listing: readonly string[] | null, name: string): LetterCase => {
  const found = nameIn(listing, name);
  return found === null ? 'unknown' : found === name ? 'exact' : 'case';
};

/**
 * What `rel`s under `dir` are really called on disk (each folder listed once per call of this), or null when a step is
 * not found. A sub-folder counts too (`assets/trip/a.png` is there as `assets/Trip/a.png`). `rel` is lexically safe.
 */
export const createDiskNames = (dir: string, readNames: ReadNames = readdir): ((rel: string) => Promise<string | null>) => {
  const listings = new Map<string, Promise<readonly string[] | null>>();
  const listingOf = (folder: string): Promise<readonly string[] | null> => {
    const known = listings.get(folder);
    if (known !== undefined) return known;
    const listing = readNames(folder).catch(() => null);
    listings.set(folder, listing);
    return listing;
  };
  return async (rel) => {
    const [first = '', ...steps] = rel.split('/');
    const named = [first];
    for (const step of steps) {
      const found = nameIn(await listingOf(path.join(dir, ...named)), step);
      if (found === null) return null;
      named.push(found);
    }
    return named.join('/');
  };
};

/** The letter case of `rel`s under `dir`, as `createDiskNames` finds them. */
export const createLetterCase = (dir: string, readNames?: ReadNames): ((rel: string) => Promise<LetterCase>) => {
  const diskName = createDiskNames(dir, readNames);
  return async (rel) => {
    const found = await diskName(rel);
    return found === null ? 'unknown' : found === rel ? 'exact' : 'case';
  };
};
