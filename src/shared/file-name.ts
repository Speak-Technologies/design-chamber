// File names a folder can hold, from what the user's browser called the file, and the first free one among names
// already taken (Phase 3 references AD-15 §13; Phase 4 whiteboard media). Pure, so the service and the guest's fake
// service name files the same way. `src/service/references/types.ts` re-exports these.

import { REFERENCE_NAME_MAX } from './limits.ts';
import { stripDisplayControls } from './display-text.ts';

/** Windows device names; COM and LPT also take a superscript 1, 2 or 3 (`COM\u00b9` is a port too). */
const DEVICE_STEM = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

/**
 * True when Windows would open `name` as a device: the part before the first dot, without the spaces before that
 * dot, is a device name. So `con`, `con.txt`, `CON .png` and `nul . x.png` all are; `console.png` and `com10.png` are not.
 * The one rule for every file name a user picks (references, whiteboard media), so they cannot drift.
 */
export const isWindowsDeviceName = (name: string): boolean => DEVICE_STEM.test((name.split('.')[0] ?? name).replace(/ +$/, ''));
/** Characters a file name can't hold on Windows, plus the separators everywhere. */
const RESERVED = /[<>:"/\\|?*]/g;

/** `text` cut to `max` code points (never half a surrogate pair). */
const cutPoints = (text: string, max: number): string => Array.from(text).slice(0, max).join('');
const pointLength = (text: string): number => Array.from(text).length;

/**
 * Pure (§13): a name the folder can hold, from what the user's browser called the file. Base name
 * only; NFC (macOS gives NFD); controls and bidi characters dropped; `<>:"/\|?*` become `-`; no
 * leading dot, dash or space (a dot file would be hidden from the list); no trailing dot or space
 * (Windows drops them); the extension lower-cased; a Windows device name (also with spaces or dots after it) gets `-file`; at most
 * `REFERENCE_NAME_MAX` characters, keeping the extension. Never empty.
 */
export const cleanReferenceName = (name: string): string => {
  const base = (name.split(/[\\/]/).at(-1) ?? '').normalize('NFC');
  const flat = stripDisplayControls(base.replace(/[\s\u0085]+/g, ' '))
    .replace(RESERVED, '-')
    .replace(/^[.\- ]+/, '')
    .replace(/[. ]+$/, '');
  const dot = flat.lastIndexOf('.');
  let stem = dot > 0 ? flat.slice(0, dot) : flat;
  let extension = dot > 0 ? flat.slice(dot + 1).toLowerCase() : '';
  if (extension.length > 10 || /[^a-z0-9]/.test(extension)) {
    stem = flat;
    extension = '';
  }
  stem = stem.replace(/[. ]+$/, '');
  if (stem === '') stem = 'file';
  // Windows reads the part before the first dot, minus the spaces before that dot (`con.tar.png` and `CON .png` are
  // the console too), so that part gets `-file`.
  if (isWindowsDeviceName(stem)) {
    const [first = stem, ...rest] = stem.split('.');
    stem = [`${first.replace(/ +$/, '')}-file`, ...rest].join('.');
  }
  const suffix = extension === '' ? '' : `.${extension}`;
  const room = REFERENCE_NAME_MAX - suffix.length;
  const cut = cutPoints(stem, room).replace(/[. ]+$/, '');
  return `${cut === '' ? 'file' : cut}${suffix}`;
};

/** `logo.png` → `logo-2.png` (the stem shortened so the name stays within the cap). */
export const nameWithSuffix = (clean: string, n: number): string => {
  if (n <= 1) return clean;
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const extension = dot > 0 ? clean.slice(dot) : '';
  const tail = `-${n}`;
  const room = REFERENCE_NAME_MAX - extension.length - tail.length;
  const cut = pointLength(stem) > room ? cutPoints(stem, room).replace(/[. ]+$/, '') : stem;
  return `${cut === '' ? 'file' : cut}${tail}${extension}`;
};

/** How a name compares for a clash: NFC, case folded (Windows and macOS fold; folding everywhere also keeps the list unambiguous). */
export const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();

/** The first free name for `clean` among `taken`: `clean`, then `-2`, `-3`, … up to `-999`; null when all are taken. */
export const uniqueReferenceName = (clean: string, taken: Iterable<string>): string | null => {
  const used = new Set<string>();
  for (const one of taken) used.add(nameKey(one));
  for (let n = 1; n <= 999; n += 1) {
    const candidate = nameWithSuffix(clean, n);
    if (!used.has(nameKey(candidate))) return candidate;
  }
  return null;
};
