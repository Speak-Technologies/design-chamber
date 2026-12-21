// The Files view of a design system (documentation/specs/phase-4-library-and-canvas-technical.md §L S2, requirement
// spec S2): the pure rules shared by the service (`src/service/systems/files.ts`, the `files-trash` system edit), the
// panel and the harness fake. What a file is (its kind), what in the system still uses it, the sentence the panel asks
// with before a used file goes to the trash, and the shape a path in a request must have.

import type { SystemFileKind, SystemFileUse } from './api.ts';
import { LOGOS_GROUP_ID } from './asset-groups.ts';
import { SYSTEM_FILES_MAX } from './limits.ts';
import type { JsonObject, JsonValue, SystemDetail } from './types.ts';

/** Files one `files-trash` request may move (each is one undo step; the edit's undo record holds at most 128). */
export const SYSTEM_FILES_TRASH_MAX = 100;
/**
 * Bytes of a file the trash moves: every file a system takes is at most 32 MB, so this only stops a huge file put there
 * by hand (a move reads the file once to record what it was, for Undo).
 */
export const SYSTEM_FILE_TRASH_BYTES_MAX = 64 * 1024 * 1024;
/** Designs named per file in the Files view (`usedByCount` counts them all). */
export const SYSTEM_FILE_USED_BY_SHOWN = 20;
/** Folder levels the Files view goes down under `assets/` and `sources/` (`assets/media/x.png` is level 2). */
export const SYSTEM_FILES_DEPTH_MAX = 6;
/** The two folders the Files view lists. */
export const SYSTEM_FILES_FOLDERS: readonly string[] = Object.freeze(['assets', 'sources']);

// ---- sentences (the panel shows them as they are) ----

export const SYSTEM_FILES_CUT_SENTENCE = `This design system has more than ${SYSTEM_FILES_MAX.toLocaleString('en-US')} files in assets and sources. Only the first ${SYSTEM_FILES_MAX.toLocaleString('en-US')} are listed.`;
export const SYSTEM_FILES_TOO_MANY_SENTENCE = `Move up to ${SYSTEM_FILES_TRASH_MAX} files to the trash at a time.`;
export const SYSTEM_FILES_BAD_SENTENCE = "Design Chamber couldn't read that request. Nothing was moved.";
export const SYSTEM_FILE_NOT_MOVABLE_SENTENCE = "Design Chamber won't move a file with that name. Rename it in your file manager first.";
export const SYSTEM_FILES_STALE_SENTENCE = 'A file changed or moved while you were looking. Nothing was moved. Reload and try again.';
/**
 * `edit.detail` of a move in a system too large to keep a version (more than 1,000 tracked files or 100 MB, while the
 * system may hold 256 MB): the move goes ahead with no version, and Undo is the way back.
 */
export const SYSTEM_FILES_NO_VERSION_NOTICE =
  'This design system is too large to keep a version, so Undo covers the latest move for 30 minutes. After that, the files stay in the trash in your Designs folder.';
/** The same, when system.json is also too long to change with Undo, so it was left as it was. */
export const SYSTEM_FILES_NO_VERSION_JSON_KEPT_NOTICE = `${SYSTEM_FILES_NO_VERSION_NOTICE} system.json still lists them because it is too long to change with Undo. The agent will be asked to take them out.`;
/** The same, when the Undo record itself couldn't be saved: the trash is the only way back. */
export const SYSTEM_FILES_NO_VERSION_NO_UNDO_NOTICE =
  "This design system is too large to keep a version, and Undo couldn't be saved. The files are in the trash in your Designs folder.";
/** A file over `SYSTEM_FILE_TRASH_BYTES_MAX`, named. */
export const fileTooLargeToMoveSentence = (rel: string): string => `${rel.split('/').at(-1) ?? rel} is too large for Design Chamber to move. Remove it in your file manager.`;

// ---- kinds ----

const FONT = new Set(['woff2', 'woff', 'ttf', 'otf']);
const PICTURE = new Set(['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif']);
const VIDEO = new Set(['mp4', 'webm']);

const extensionOf = (rel: string): string => {
  const name = rel.split('/').at(-1) ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** A file's kind: by its folder for fonts, logos, icons, references and sources, else by its extension. */
export const systemFileKindOf = (rel: string): SystemFileKind => {
  const extension = extensionOf(rel);
  if (rel.startsWith('sources/references/')) return 'reference';
  if (rel.startsWith('sources/')) return 'source';
  if (rel.startsWith('assets/fonts/') && FONT.has(extension)) return 'font';
  if (rel.startsWith('assets/logos/') && PICTURE.has(extension)) return 'logo';
  if (rel.startsWith('assets/icons/') && extension === 'svg') return 'icon';
  if (FONT.has(extension)) return 'font';
  if (PICTURE.has(extension)) return 'picture';
  if (VIDEO.has(extension)) return 'video';
  if (extension === 'pdf') return 'pdf';
  return 'other';
};

// ---- the shape of a path in a request ----

/** Windows device names, with or without an extension (`CON`, `com1.svg`, `LPT9`); superscript digits too. */
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
/** C0 and C1 controls, and the characters Windows reserves in a name. */
const UNSAFE_CHAR = /[\u0000-\u001f\u007f-\u009f<>:"\\|?*]/;
const PATH_MAX = 1024;
const NAME_MAX = 255;

/**
 * Whether `rel` has the shape of a file the Files view lists and the trash may move: `/`-separated, under `assets/` or
 * `sources/`, at most `SYSTEM_FILES_DEPTH_MAX` folders down, each name non-empty, not `.` or `..`, not starting with a
 * dot, without a control character or a character Windows reserves (`:` would name a stream), not ending in a dot or a
 * space (Windows drops those, so the name would reach another file), and not a Windows device name. Containment, links
 * and the file being there are the service's (`resolvePlainTarget`).
 */
export const isSystemFileRel = (rel: unknown): rel is string => {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > PATH_MAX) return false;
  const parts = rel.split('/');
  const top = parts[0] ?? '';
  if (!SYSTEM_FILES_FOLDERS.includes(top) || parts.length < 2 || parts.length > SYSTEM_FILES_DEPTH_MAX + 1) return false;
  return parts.every(
    (part) => part.length > 0 && part.length <= NAME_MAX && !part.startsWith('.') && !UNSAFE_CHAR.test(part) && !/[. ]$/.test(part) && !DEVICE_NAME.test(part),
  );
};

// ---- what uses a file ----

/** What the uses are read from: the detail, and the text of each live example by its file (`components/button.html`). */
export type SystemFileUseSource = {
  detail: Pick<SystemDetail, 'fonts' | 'logos' | 'icons' | 'assetGroups' | 'tokens' | 'components' | 'patterns' | 'brand'>;
  examples: ReadonlyMap<string, string>;
};

/**
 * Every use of each file under `assets/` and `sources/` (S2), by file: font, logo and icon entries, asset groups in
 * order (never the virtual Other group; a group's position from 0), tokens whose light or dark value names the file, and
 * live examples whose text names it. A name is matched as written, so `../assets/logos/mark.svg` in an example counts.
 */
export const systemFileUsesOf = (source: SystemFileUseSource): Map<string, SystemFileUse[]> => {
  const uses = new Map<string, SystemFileUse[]>();
  const add = (file: string, use: SystemFileUse): void => {
    const list = uses.get(file);
    if (list === undefined) uses.set(file, [use]);
    else list.push(use);
  };
  const { detail } = source;
  for (const group of detail.assetGroups ?? []) {
    if (group.virtual && group.id !== LOGOS_GROUP_ID) continue;
    group.items.forEach((item, position) => add(item.file, { kind: 'group', group: group.id, name: group.name, position }));
  }
  for (const font of detail.fonts) add(font.file, { kind: 'font', family: font.family });
  for (const logo of detail.logos) add(logo.file, { kind: 'logo', variant: logo.variant });
  for (const icon of detail.icons) add(icon.file, { kind: 'icon', name: icon.name });
  // Tokens and examples: only names under assets/ and sources/ can be listed, so only those are looked for.
  // Unquoted (`url(assets/x.png)`, stops at a space) and quoted or in brackets (`"../assets/Hero shot.png"`, may hold
  // spaces), each also read with its %-escapes decoded (`Caf%C3%A9.png`).
  const named = (text: string): string[] => {
    const found = new Set<string>();
    const take = (raw: string): void => {
      found.add(raw);
      try {
        found.add(decodeURIComponent(raw));
      } catch {
        // not valid %-escapes: the name as written only
      }
    };
    for (const match of text.matchAll(/(?:assets|sources)\/[^\s"'()<>,;`\\]+/g)) take(match[0]);
    for (const match of text.matchAll(/["'(]\s*(?:\.{1,2}\/)*((?:assets|sources)\/[^"'()<>\n\\]{1,1024}?)\s*["')]/g)) if (match[1] !== undefined) take(match[1]);
    return [...found];
  };
  for (const token of detail.tokens) {
    const files = new Set([...named(token.light?.text ?? ''), ...named(token.dark?.text ?? '')]);
    for (const file of files) add(file, { kind: 'token', name: token.name });
  }
  const entries: { entry: 'component' | 'pattern' | 'brand'; folder: string; id: string; name: string; example: unknown }[] = [
    ...detail.components.map((one) => ({ entry: 'component' as const, folder: 'components', id: one.id, name: one.name, example: one.example })),
    ...detail.patterns.map((one) => ({ entry: 'pattern' as const, folder: 'patterns', id: one.id, name: one.title, example: one.example })),
    ...detail.brand.map((one) => ({ entry: 'brand' as const, folder: 'brand', id: one.id, name: one.title, example: one.example })),
  ];
  for (const one of entries) {
    if (one.example === null) continue;
    const text = source.examples.get(`${one.folder}/${one.id}.html`);
    if (text === undefined) continue;
    for (const file of named(text)) add(file, { kind: 'example', entry: one.entry, id: one.id, name: one.name });
  }
  return uses;
};

// ---- the sentence a used file asks with ----

const nameOf = (rel: string): string => rel.split('/').at(-1) ?? rel;
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

const useClause = (use: SystemFileUse): string => {
  switch (use.kind) {
    case 'group': {
      const ordinal = ORDINALS[use.position];
      return ordinal === undefined ? `is in the ${use.name} group` : `is the ${use.name} group's ${ordinal} item`;
    }
    case 'font':
      return `is the ${use.family} font`;
    case 'logo':
      return `is the ${use.variant} logo`;
    case 'icon':
      return `is the ${use.name} icon`;
    case 'token':
      return `is used by the token ${use.name}`;
    case 'example':
      return `is used by the ${use.name} example`;
  }
};

/**
 * What the panel asks before moving used files (S2): for one file, "Mark.svg is the Logos group's first item. Remove it
 * anyway?" (one more clause counted: "It's used in 2 more places."); for several, how many are used.
 */
export const usedFilesQuestion = (files: readonly { path: string; uses: readonly SystemFileUse[] }[]): string => {
  const used = files.filter((file) => file.uses.length > 0);
  if (used.length === 0) return '';
  const [only] = used;
  if (used.length === 1 && only !== undefined) {
    const [first] = only.uses;
    const more = only.uses.length - 1;
    // The file's name as it is (never capitalised: that would name another file).
    const lead = first === undefined ? '' : `${nameOf(only.path)} ${useClause(first)}.`;
    const tail = more > 0 ? ` It's used in ${more} more ${more === 1 ? 'place' : 'places'}.` : '';
    return `${lead}${tail} Remove it anyway?`;
  }
  return `${used.length} of these files are still used in this design system. Remove them anyway?`;
};

/** The edit's label: "Moved mark.svg to the trash" or "Moved 3 files to the trash". */
export const trashedFilesLabel = (paths: readonly string[]): string =>
  paths.length === 1 ? `Moved ${nameOf(paths[0] ?? '')} to the trash` : `Moved ${paths.length} files to the trash`;

// ---- system.json entries that go with a trashed file ----

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `raw` (a fresh copy) without the entries that name one of `files`: font, logo and icon entries whose `file` it is, and
 * items of written asset groups. Every other key and entry stays as it was. True when anything was removed.
 */
export const withoutFileEntries = (raw: JsonObject, files: ReadonlySet<string>): boolean => {
  let changed = false;
  for (const key of ['fonts', 'logos', 'icons']) {
    const list = Object.hasOwn(raw, key) ? raw[key] : undefined;
    if (!Array.isArray(list)) continue;
    const kept = list.filter((entry) => !(isObject(entry) && typeof entry.file === 'string' && files.has(entry.file)));
    if (kept.length !== list.length) {
      raw[key] = kept;
      changed = true;
    }
  }
  const groups = Object.hasOwn(raw, 'assetGroups') ? raw.assetGroups : undefined;
  if (Array.isArray(groups)) {
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.items)) continue;
      const kept: JsonValue[] = group.items.filter((item) => !(typeof item === 'string' && files.has(item)));
      if (kept.length !== group.items.length) {
        group.items = kept;
        changed = true;
      }
    }
  }
  return changed;
};
