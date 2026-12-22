// Asset groups of a design system (documentation/specs/phase-4-library-and-canvas-technical.md §L S1): the pure rules
// shared by the service (reading system.json, the user's save, an upload filed in a group) and the harness fake.
//
// `system.json` `assetGroups` is `{ id, name, tile, items }[]`, at most `SYSTEM_ASSET_GROUPS_MAX`, written by the agent
// or, for the user's changes, by the service through a stamp-checked system edit. When the key is absent the logos show
// as a virtual "Logos" group and nothing is written until the user changes a group; files under `assets/logos/` and
// `assets/media/` that no group lists show in a virtual "Other" group at the end. An item is a system-relative path, a
// picture, a video or a PDF; it is never trusted as a path here (the service resolves every file with `resolveInside`).

import { parseFlowName } from './design-json.ts';
import { HAND_EDIT_QUOTE_MAX, SYSTEM_ASSET_GROUP_NAME_MAX, SYSTEM_ASSET_GROUPS_MAX, SYSTEM_ENTRY_ID_PATTERN, SYSTEM_FILES_MAX } from './limits.ts';
import type { AssetTile, JsonObject, JsonValue, SystemAssetGroup, SystemAssetItem } from './types.ts';
import type { AssetGroupInput } from './api.ts';

/** Where a picture, video or PDF added to the asset groups lands. Logos keep `assets/logos/`. */
export const ASSET_MEDIA_FOLDER = 'assets/media';
export const ASSET_LOGOS_FOLDER = 'assets/logos';
/** The virtual group of the logos while `assetGroups` is absent; saving keeps this id. */
export const LOGOS_GROUP_ID = 'logos';
export const LOGOS_GROUP_NAME = 'Logos';
/** The virtual group of files no group lists. Never written: `_` is outside `SYSTEM_ENTRY_ID_PATTERN`. */
export const OTHER_GROUP_ID = '_other';
export const OTHER_GROUP_NAME = 'Other';
export const ASSET_TILES: readonly AssetTile[] = Object.freeze(['s', 'm', 'l']);
export const DEFAULT_ASSET_TILE: AssetTile = 'm';

// ---- sentences (the panel shows them as they are) ----

export const ASSET_GROUP_NAME_SENTENCE = `A group name is 1 to ${SYSTEM_ASSET_GROUP_NAME_MAX} characters on one line, with no invisible characters.`;
export const ASSET_GROUP_NAME_TAKEN = 'Another group already has that name.';
export const ASSET_GROUPS_FULL = `A design system holds up to ${SYSTEM_ASSET_GROUPS_MAX} asset groups.`;
export const ASSET_GROUP_GONE = 'That group is no longer in this design system. Reload and try again.';
export const ASSET_ITEM_GONE = 'A file in these groups is no longer in this design system. Reload and try again.';
export const ASSET_ITEM_TWICE = 'A file can be in one group only.';
export const ASSET_GROUP_BAD = "Design Chamber couldn't read those groups. Nothing was saved.";

/** A file name inside `assets/logos/` or `assets/media/` (the brand-file name rule). */
const ITEM_PATTERN = /^assets\/(logos|media)\/([A-Za-z0-9_][A-Za-z0-9._ -]{0,79})$/;

const KIND_OF_EXTENSION: Readonly<Record<string, SystemAssetItem['kind']>> = Object.freeze({
  svg: 'picture',
  png: 'picture',
  jpg: 'picture',
  jpeg: 'picture',
  webp: 'picture',
  gif: 'picture',
  mp4: 'video',
  webm: 'video',
  pdf: 'pdf',
});

/**
 * The kind of a file an asset group may hold, or null: a plain name (no `..`, no separator) directly in
 * `assets/logos/` (pictures only) or `assets/media/` (pictures, video, PDF), with an extension of that kind.
 */
export const assetItemKindOf = (rel: unknown): SystemAssetItem['kind'] | null => {
  if (typeof rel !== 'string') return null;
  const match = ITEM_PATTERN.exec(rel);
  const name = match?.[2];
  if (match === null || name === undefined || name.includes('..')) return null;
  const dot = name.lastIndexOf('.');
  const kind = dot > 0 ? KIND_OF_EXTENSION[name.slice(dot + 1).toLowerCase()] : undefined;
  if (kind === undefined) return null;
  return match[1] === 'logos' && kind !== 'picture' ? null : kind;
};

/** A group name as typed: the flow-name rules (one line, no invisible or bidi character), 1 to 40 characters; else null. */
export const parseAssetGroupName = (value: unknown): string | null => {
  const name = parseFlowName(value);
  return name !== null && name.length <= SYSTEM_ASSET_GROUP_NAME_MAX ? name : null;
};

/** Names compare with case and Unicode composition ignored (no locale, so every machine agrees). */
export const assetGroupNameKey = (name: string): string => name.normalize('NFC').toLowerCase();

const isTile = (value: unknown): value is AssetTile => typeof value === 'string' && (ASSET_TILES as readonly string[]).includes(value);

/**
 * A new group's id from its name: lower-case ASCII letters (accents dropped, ß as ss), digits and single hyphens,
 * `group` when nothing is left, then `-2`, `-3`… until it is not in `taken` (ids compare exactly; `logos` stays the
 * Logos group's).
 */
export const newAssetGroupId = (name: string, taken: ReadonlySet<string>): string => {
  const reduced = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const stem = reduced === '' ? 'group' : reduced;
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? '' : `-${n}`;
    const base = stem.slice(0, 40 - suffix.length).replace(/-+$/, '') || 'group';
    const id = `${base}${suffix}`;
    if (SYSTEM_ENTRY_ID_PATTERN.test(id) && !taken.has(id)) return id;
  }
};

// ---- reading system.json ----

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (object: JsonObject, key: string): JsonValue | undefined => (Object.hasOwn(object, key) ? object[key] : undefined);

export type AssetGroupsSource = {
  /** The parsed system.json, null when absent or unreadable. */
  raw: JsonObject | null;
  /** Every file of the system folder that was listed, with its size. */
  files: ReadonlyMap<string, number>;
  /** The logos as read (`logos` entries without the reference role), in list order. */
  logos: readonly { file: string }[];
  /** PDF page counts the service could read, by file. */
  pdfPages?: Readonly<Record<string, number | null>>;
};

export type AssetGroupsRead = { groups: SystemAssetGroup[]; problems: { entry: string; message: string }[] };

const itemOf = (file: string, source: AssetGroupsSource): SystemAssetItem | null => {
  const kind = assetItemKindOf(file);
  const bytes = source.files.get(file);
  if (kind === null || bytes === undefined) return null;
  return { file, kind, bytes, pages: kind === 'pdf' ? (source.pdfPages?.[file] ?? null) : null };
};

/**
 * The groups to show (S1). A bad group or item is left out with a problem naming it, never a throw: the agent's file is
 * read as far as it can be. A file listed in two groups shows in the first.
 */
export const readAssetGroups = (source: AssetGroupsSource): AssetGroupsRead => {
  const problems: AssetGroupsRead['problems'] = [];
  const groups: SystemAssetGroup[] = [];
  const placed = new Set<string>();
  const value = source.raw === null ? undefined : own(source.raw, 'assetGroups');
  if (value === undefined || value === null) {
    // Nothing written yet: the logos are the Logos group (S1: nothing rewritten until the user changes a group).
    const items = source.logos.map((logo) => itemOf(logo.file, source)).filter((item): item is SystemAssetItem => item !== null);
    for (const item of items) placed.add(item.file);
    if (items.length > 0) groups.push({ id: LOGOS_GROUP_ID, name: LOGOS_GROUP_NAME, tile: DEFAULT_ASSET_TILE, virtual: true, items });
  } else if (!Array.isArray(value)) {
    problems.push({ entry: 'assetGroups', message: 'assetGroups must be a list of groups.' });
  } else {
    const ids = new Set<string>();
    const names = new Set<string>();
    value.forEach((one, index) => {
      const entry = `assetGroups[${index}]`;
      if (index >= SYSTEM_ASSET_GROUPS_MAX) {
        if (index === SYSTEM_ASSET_GROUPS_MAX) problems.push({ entry: 'assetGroups', message: `${ASSET_GROUPS_FULL} ${value.length - SYSTEM_ASSET_GROUPS_MAX} more weren't read.` });
        return;
      }
      if (!isObject(one)) return void problems.push({ entry, message: 'This group is not an object.' });
      const id = own(one, 'id');
      if (typeof id !== 'string' || !SYSTEM_ENTRY_ID_PATTERN.test(id)) return void problems.push({ entry, message: 'Its id must be lower-case letters, digits and -, up to 40 characters.' });
      if (ids.has(id)) return void problems.push({ entry, message: `The id ${id} is used twice.` });
      const name = parseAssetGroupName(own(one, 'name'));
      if (name === null) return void problems.push({ entry, message: ASSET_GROUP_NAME_SENTENCE });
      if (names.has(assetGroupNameKey(name))) return void problems.push({ entry, message: ASSET_GROUP_NAME_TAKEN });
      const tileValue = own(one, 'tile') ?? DEFAULT_ASSET_TILE;
      if (!isTile(tileValue)) return void problems.push({ entry, message: 'Its tile must be s, m or l.' });
      const list = own(one, 'items') ?? [];
      if (!Array.isArray(list)) return void problems.push({ entry, message: 'Its items must be a list of files.' });
      ids.add(id);
      names.add(assetGroupNameKey(name));
      const items: SystemAssetItem[] = [];
      list.slice(0, SYSTEM_FILES_MAX).forEach((file, at) => {
        if (assetItemKindOf(file) === null) return void problems.push({ entry: `${entry}.items[${at}]`, message: 'An asset must be a picture, video or PDF in assets/media/, or a picture in assets/logos/.' });
        const rel = file as string; // Safe: assetItemKindOf answered a kind only for a string.
        const item = itemOf(rel, source);
        if (item === null) return void problems.push({ entry: `${entry}.items[${at}]`, message: `${rel} is missing.` });
        if (placed.has(rel)) return void problems.push({ entry: `${entry}.items[${at}]`, message: `${rel} is already in another group.` });
        placed.add(rel);
        items.push(item);
      });
      groups.push({ id, name, tile: tileValue, virtual: false, items });
    });
  }
  // Files no group lists, in name order: a logo first in list order, then the media folder.
  const rest: SystemAssetItem[] = [];
  for (const logo of source.logos) {
    const item = placed.has(logo.file) ? null : itemOf(logo.file, source);
    if (item !== null) {
      placed.add(item.file);
      rest.push(item);
    }
  }
  const media = [...source.files.keys()].filter((file) => file.startsWith(`${ASSET_MEDIA_FOLDER}/`) && !placed.has(file)).sort();
  for (const file of media) {
    const item = itemOf(file, source);
    if (item !== null) rest.push(item);
  }
  if (rest.length > 0) groups.push({ id: OTHER_GROUP_ID, name: OTHER_GROUP_NAME, tile: DEFAULT_ASSET_TILE, virtual: true, items: rest });
  return { groups, problems };
};

/** The logos system.json lists (entries with a file and no reference role), in list order: the virtual Logos group. */
export const listedLogosOf = (raw: JsonObject): { file: string }[] => {
  const list = own(raw, 'logos');
  if (!Array.isArray(list)) return [];
  return list.filter((one): one is JsonObject => isObject(one) && typeof own(one, 'file') === 'string' && own(one, 'role') !== 'reference').map((one) => ({ file: own(one, 'file') as string }));
};

// ---- the user's save ----

/** The request's groups, shape only (strict keys, types, caps); null when they are not the shape. Files are checked by `checkAssetGroups`. */
export const parseAssetGroupsInput = (value: unknown): AssetGroupInput[] | null => {
  if (!Array.isArray(value) || value.length > SYSTEM_ASSET_GROUPS_MAX + 1) return null;
  const out: AssetGroupInput[] = [];
  for (const one of value) {
    if (!isObject(one)) return null;
    for (const key of Object.keys(one)) if (key !== 'id' && key !== 'name' && key !== 'tile' && key !== 'items') return null;
    const { id, name, tile, items } = one;
    if (typeof id !== 'string' || id.length > 64 || typeof name !== 'string' || name.length > SYSTEM_ASSET_GROUP_NAME_MAX * 4 || !isTile(tile)) return null;
    if (!Array.isArray(items) || items.length > SYSTEM_FILES_MAX || !items.every((item) => typeof item === 'string' && item.length <= 200)) return null;
    out.push({ id, name, tile, items: items as string[] });
  }
  return out;
};

export type AssetGroupsRefusal = { code: 'invalid' | 'stale'; sentence: string };

/**
 * The rules a save must pass against the system as it is (S1): at most 24 groups; each id a group id, once; each name
 * 1 to 40 characters, unique ignoring case; each item a groupable file that is in the system (`files`), in one group
 * only. Null when it passes. `withAssetGroups` writes each name in its cleaned form (whitespace collapsed).
 */
export const checkAssetGroups = (groups: readonly AssetGroupInput[], files: ReadonlySet<string>): AssetGroupsRefusal | null => {
  if (groups.length > SYSTEM_ASSET_GROUPS_MAX) return { code: 'invalid', sentence: ASSET_GROUPS_FULL };
  const ids = new Set<string>();
  const names = new Set<string>();
  const items = new Set<string>();
  for (const group of groups) {
    if (!SYSTEM_ENTRY_ID_PATTERN.test(group.id) || ids.has(group.id)) return { code: 'invalid', sentence: ASSET_GROUP_BAD };
    ids.add(group.id);
    const name = parseAssetGroupName(group.name);
    if (name === null) return { code: 'invalid', sentence: ASSET_GROUP_NAME_SENTENCE };
    const key = assetGroupNameKey(name);
    if (names.has(key)) return { code: 'invalid', sentence: ASSET_GROUP_NAME_TAKEN };
    names.add(key);
    for (const item of group.items) {
      if (assetItemKindOf(item) === null) return { code: 'invalid', sentence: ASSET_GROUP_BAD };
      if (items.has(item)) return { code: 'invalid', sentence: ASSET_ITEM_TWICE };
      if (!files.has(item)) return { code: 'stale', sentence: ASSET_ITEM_GONE };
      items.add(item);
    }
  }
  return null;
};

/**
 * `raw` (a fresh copy, never the parsed original) with `assetGroups` replaced by the user's groups, in their order. A
 * key the agent kept on a group the user kept (a note) stays; the four known keys are the user's.
 */
export const withAssetGroups = (raw: JsonObject, groups: readonly AssetGroupInput[]): JsonObject => {
  const before = new Map<string, JsonObject>();
  const current = own(raw, 'assetGroups');
  if (Array.isArray(current)) for (const one of current) if (isObject(one) && typeof own(one, 'id') === 'string') before.set(own(one, 'id') as string, one);
  raw.assetGroups = groups.map((group) => ({
    ...(before.get(group.id) ?? {}),
    id: group.id,
    name: parseAssetGroupName(group.name) ?? group.name,
    tile: group.tile,
    items: [...group.items],
  }));
  return raw;
};

/**
 * `raw` with `rel` filed at the end of group `groupId` (an upload with a group, S1); `logos` are the logos as read,
 * so a first filing in the virtual Logos group writes that group with every logo in it. Null when the group is not
 * there. A file already in a group is left where it is.
 */
export const withGroupItem = (raw: JsonObject, groupId: string, rel: string, logos: readonly { file: string }[]): JsonObject | null => {
  const current = own(raw, 'assetGroups');
  if (current === undefined || current === null) {
    if (groupId !== LOGOS_GROUP_ID) return null;
    const items = logos.map((logo) => logo.file).filter((file) => assetItemKindOf(file) !== null);
    if (!items.includes(rel)) items.push(rel);
    raw.assetGroups = [{ id: LOGOS_GROUP_ID, name: LOGOS_GROUP_NAME, tile: DEFAULT_ASSET_TILE, items }];
    return raw;
  }
  if (!Array.isArray(current)) return null;
  const group = current.find((one): one is JsonObject => isObject(one) && own(one, 'id') === groupId);
  if (group === undefined) return null;
  const listed = current.some((one) => isObject(one) && Array.isArray(own(one, 'items')) && (own(one, 'items') as JsonValue[]).includes(rel));
  if (listed) return raw;
  const items = own(group, 'items');
  group.items = [...(Array.isArray(items) ? items : []), rel];
  return raw;
};

/** What a save changed, in words for the agent's hand-edit list (names quoted, what fits of up to 3 changes, then a count). */
export const describeAssetGroupChanges = (before: readonly SystemAssetGroup[], after: readonly AssetGroupInput[]): string => {
  const quote = (name: string): string => `"${name}"`;
  const was = new Map(before.filter((group) => group.id !== OTHER_GROUP_ID).map((group) => [group.id, group]));
  const changes: string[] = [];
  for (const group of after) {
    const old = was.get(group.id);
    const name = parseAssetGroupName(group.name) ?? group.name;
    if (old === undefined) changes.push(`added ${quote(name)}`);
    else {
      if (old.name !== name) changes.push(`renamed ${quote(old.name)} to ${quote(name)}`);
      if (old.tile !== group.tile) changes.push(`set ${quote(name)} tiles to ${group.tile === 's' ? 'small' : group.tile === 'l' ? 'large' : 'medium'}`);
      const oldItems = old.items.map((item) => item.file);
      if (oldItems.join('\n') !== group.items.join('\n')) changes.push(`changed the files in ${quote(name)}`);
    }
  }
  const kept = new Set(after.map((group) => group.id));
  for (const group of was.values()) if (!kept.has(group.id) && !group.virtual) changes.push(`removed ${quote(group.name)}`);
  const order = (list: readonly { id: string }[]): string => list.map((group) => group.id).filter((id) => was.has(id) && kept.has(id)).join('\n');
  if (order([...was.values()]) !== order(after)) changes.push('reordered the groups');
  if (changes.length === 0) return 'the asset groups';
  // As many changes as fit the ledger's quote length (at most 3), then a count, so the line is never cut mid-word.
  for (let shown = Math.min(changes.length, 3); ; shown -= 1) {
    const rest = changes.length - shown;
    const text = `the asset groups (${changes.slice(0, shown).join('; ')}${rest > 0 ? `; and ${rest} more` : ''})`;
    if (text.length <= HAND_EDIT_QUOTE_MAX || shown === 1) return text;
  }
};
