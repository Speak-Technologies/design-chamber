// File classes inside a design folder (Phase 3 technical design AD-8). One pure rule says what a
// design-relative path is, so versions, exports, the watcher, checks and thumbnails agree:
//
//   design      the design's own content: versioned, exported, watched as agent writing
//   references  `references/**`: the user's and agent's input material, never versioned or exported;
//               the watcher reports it as a `references` change only
//   handoff     `handoff/**`: the bundle Design Chamber writes and replaces whole; ignored everywhere
//   service     what the version store never holds: `.versions/**`, `.chamber/**`, `.thumb.png` and
//               its temporaries, the service's `<name>.<12 hex>.tmp` files
//
// Only the FIRST segment names `references` or `handoff` (`assets/references/a.png` is design), and
// it folds case where the filesystem does (`References/` on Windows and macOS is the same folder).
// The service rules stay exact, as they always were. No `node:` imports: the guest can use it too.
//
//   incoming    (Phase 4 Data AD-D3) a data page's `incoming/**`, the agent's drop box for rows: never versioned,
//               exported, thumbnailed or checked. Only the data adapter's `fileClass` names it, so `designFileClass`
//               never answers it and a canvas with an `incoming/` folder keeps it as design files.

export type DesignFileClass = 'design' | 'references' | 'handoff' | 'service' | 'incoming';

export const REFERENCES_DIR = 'references';
export const HANDOFF_DIR = 'handoff';
/** A data page's drop box (the data adapter's `incoming` class). */
export const INCOMING_DIR = 'incoming';

/** `<name>.<12 hex>.tmp`, with or without the leading dot: the temp names of the service's atomic writers (older builds left no dot). */
const ATOMIC_TEMP_PATTERN = /\.[0-9a-f]{12}\.tmp$/;

/** True for a file name the service's atomic writers use for a half-written file: never a design file. */
export const isAtomicTempName = (name: string): boolean => ATOMIC_TEMP_PATTERN.test(name);

const SERVICE_TOP = new Set(['.versions', '.chamber']);

/**
 * The class of a design-relative `/` path (a folder's own rel, without a trailing slash, classifies as
 * its contents do, so a walk can skip it). `foldsCase`: the platform rule of `foldsCase()` in
 * `src/service/paths.ts`.
 */
export const designFileClass = (rel: string, foldsCase: boolean): DesignFileClass => {
  const segments = rel.split('/');
  const first = segments[0] ?? '';
  const base = segments[segments.length - 1] ?? '';
  if (SERVICE_TOP.has(first) || base === '.thumb.png' || base.startsWith('.thumb.') || isAtomicTempName(base)) return 'service';
  const top = foldsCase ? first.toLowerCase() : first;
  if (top === REFERENCES_DIR) return 'references';
  if (top === HANDOFF_DIR) return 'handoff';
  return 'design';
};

/** True when the path is the design's own content (`designFileClass` is `design`). */
export const isDesignFile = (rel: string, foldsCase: boolean): boolean => designFileClass(rel, foldsCase) === 'design';

/**
 * Whether a `files` change event touches the design's own content, the trigger rule for thumbnails
 * and check planning (AD-8). No list (a restore) touches everything; a list of only `references/`,
 * `handoff/` or service paths touches nothing.
 */
export const touchesDesign = (files: readonly string[] | undefined, foldsCase: boolean): boolean =>
  files === undefined || files.some((rel) => isDesignFile(rel, foldsCase));
