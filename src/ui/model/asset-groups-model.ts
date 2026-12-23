// What the Assets section of the design system page does with asset groups (Phase 4 S1, S5; contract
// `documentation/specs/phase-4-s-e-ui-contract.md`). Pure: no DOM, no host. Every change is a whole new list of groups
// (the service replaces them in one save, so one save is one version and one Undo); a refused change answers the
// sentence the user reads and leaves the list as it was. The shared rules (`checkAssetGroups`, the name rules) are the
// service's own, so a name the panel lets through is a name the service takes.

import type { AssetGroupInput } from '../../shared/api.ts';
import {
  ASSET_GROUPS_FULL,
  ASSET_GROUP_NAME_SENTENCE,
  ASSET_GROUP_NAME_TAKEN,
  DEFAULT_ASSET_TILE,
  LOGOS_GROUP_ID,
  LOGOS_GROUP_NAME,
  OTHER_GROUP_ID,
  OTHER_GROUP_NAME,
  assetGroupNameKey,
  assetItemKindOf,
  newAssetGroupId,
  parseAssetGroupName,
} from '../../shared/asset-groups.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { SYSTEM_ASSET_GROUPS_MAX, SYSTEM_BOARD_VIDEO_BYTES_MAX, SYSTEM_BYTES_MAX, SYSTEM_DOCUMENT_MAX_BYTES, SYSTEM_FILES_MAX, SYSTEM_IMAGE_MAX_BYTES, SYSTEM_VIDEO_MAX_BYTES } from '../../shared/limits.ts';
import type { AssetTile, SystemAssetGroup, SystemAssetItem } from '../../shared/types.ts';
import { fileSize, plural } from './format.ts';

export { ASSET_GROUPS_FULL, LOGOS_GROUP_ID, OTHER_GROUP_ID };

// ---- words ----

export const ASSETS_EMPTY = 'No assets yet. Drop logos, pictures, video or PDFs here, or ask the agent.';
export const NEW_GROUP_LABEL = 'New group';
export const GROUP_NAME_EMPTY = 'Give the group a name.';
export const OTHER_NAME_TAKEN = 'Other is where files without a group wait. Pick a different name.';
export const FIXED_GROUP = (name: string): string => `${name} is a fixed group, so it can’t be renamed or deleted.`;
/** A change for a group the system no longer has (the same words the service answers with). */
export const GROUP_GONE = 'That group is no longer in this design system. Reload and try again.';
export const OTHER_EMPTY = 'Every file is in a group.';
export const GROUP_EMPTY = 'Nothing here yet. Drop files on this group, or move some in.';
/** The same two lines where groups can't be changed: nothing to drop on, so they point at the agent. */
export const GROUP_EMPTY_LOCKED = 'Nothing here yet.';
export const ASSETS_EMPTY_LOCKED = 'No assets yet. Ask the agent to add some.';
export const NO_SYSTEM_FILES = 'Groups can be changed once this system has its files. Ask the agent to set them up.';
export const COVER_NOTE = 'The cover shows the first picture in Logos.';
/** What the board says in place of a video it can't carry (the service's own sentence; see `VIDEO_OVER_BUDGET_SENTENCE`). */
export const VIDEO_NOT_PLAYED = `Not played here: the board plays up to ${SYSTEM_BOARD_VIDEO_BYTES_MAX / (1024 * 1024)} MB of video.`;
export const TILE_WORDS: Readonly<Record<AssetTile, string>> = { s: 'Small', m: 'Medium', l: 'Large' };
export const ACCEPT = '.svg,.png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.pdf';
export const TYPES_LINE = 'Pictures up to 10 MB, MP4 or WebM video and PDF up to 32 MB.';

/** A file or group name as it is drawn: the display controls and bidi marks never reach the screen. */
export const shownName = (name: string): string => stripDisplayControls(name);
/** The last part of a system-relative path. */
export const baseOf = (file: string): string => file.slice(file.lastIndexOf('/') + 1);
export const itemName = (file: string): string => shownName(baseOf(file));

export const kindWord = (kind: SystemAssetItem['kind']): string => (kind === 'picture' ? 'Picture' : kind === 'video' ? 'Video' : 'PDF');

/** "Picture, 2.4 kB", "Video, 8 MB", "PDF, 12 pages". */
export const itemMeta = (item: SystemAssetItem, locale: string): string =>
  item.kind === 'pdf' && item.pages !== null ? `PDF, ${plural(item.pages, 'page')}` : `${kindWord(item.kind)}, ${fileSize(item.bytes, locale)}`;

/** The tile's accessible name: what it is, and that it opens a menu. */
export const itemLabel = (item: SystemAssetItem, locale: string, extra: string[] = []): string => [`${itemName(item.file)}`, itemMeta(item, locale), ...extra, 'Actions'].join('. ');

export const groupCountText = (group: Pick<SystemAssetGroup, 'items'>): string => plural(group.items.length, 'file');

// ---- reading ----

/** The groups as the page shows them: in the service's order (Logos first until the user moves it, Other last). */
export const groupsOf = (groups: readonly SystemAssetGroup[] | undefined): SystemAssetGroup[] => [...(groups ?? [])];

/** The groups the user may save: everything except Other (never sent back). */
export const savedGroups = (groups: readonly SystemAssetGroup[]): SystemAssetGroup[] => groups.filter((group) => group.id !== OTHER_GROUP_ID);

/** The save body: every kept group in order, the virtual Logos group with its id. */
export const inputsOf = (groups: readonly SystemAssetGroup[]): AssetGroupInput[] =>
  savedGroups(groups).map((group) => ({ id: group.id, name: group.name, tile: group.tile, items: group.items.map((item) => item.file) }));

export const totalFiles = (groups: readonly SystemAssetGroup[]): number => groups.reduce((sum, group) => sum + group.items.length, 0);
export const totalBytes = (groups: readonly SystemAssetGroup[]): number => groups.reduce((sum, group) => sum + group.items.reduce((inner, item) => inner + item.bytes, 0), 0);

/** The row's count in the section list ("2 groups"): groups that hold something. */
export const groupsCountText = (groups: readonly SystemAssetGroup[] | undefined): string => {
  const held = (groups ?? []).filter((group) => group.items.length > 0).length;
  return held === 0 ? '' : plural(held, 'group');
};

// ---- the board's video budget ----

/**
 * The videos the board plays: in group order, while their bytes together fit the board's budget. The service decides the
 * same way (`boardVideosOf`); a test holds the two together. A video outside the set shows `VIDEO_NOT_PLAYED` there.
 */
export const videosOnBoard = (groups: readonly SystemAssetGroup[]): Set<string> => {
  const chosen = new Set<string>();
  let total = 0;
  for (const group of groups) {
    for (const item of group.items) {
      if (item.kind !== 'video' || chosen.has(item.file) || total + item.bytes > SYSTEM_BOARD_VIDEO_BYTES_MAX) continue;
      total += item.bytes;
      chosen.add(item.file);
    }
  }
  return chosen;
};

// ---- changes ----

export type Change = { ok: true; groups: AssetGroupInput[] } | { ok: false; sentence: string };
const refuse = (sentence: string): Change => ({ ok: false, sentence });
const done = (groups: AssetGroupInput[]): Change => ({ ok: true, groups });
const copy = (groups: readonly AssetGroupInput[]): AssetGroupInput[] => groups.map((group) => ({ ...group, items: [...group.items] }));

const isFixed = (id: string): boolean => id === LOGOS_GROUP_ID || id === OTHER_GROUP_ID;

/** A group name as the user typed it: cleaned, or the sentence that says what is wrong. `except` is the group being renamed. */
export const nameCheck = (raw: string, groups: readonly AssetGroupInput[], except: string | null = null): { name: string } | { problem: string } => {
  if (raw.trim() === '') return { problem: GROUP_NAME_EMPTY };
  const name = parseAssetGroupName(raw);
  if (name === null) return { problem: ASSET_GROUP_NAME_SENTENCE };
  const key = assetGroupNameKey(name);
  if (key === assetGroupNameKey(OTHER_GROUP_NAME)) return { problem: OTHER_NAME_TAKEN };
  if (groups.some((group) => group.id !== except && assetGroupNameKey(parseAssetGroupName(group.name) ?? group.name) === key)) return { problem: ASSET_GROUP_NAME_TAKEN };
  return { name };
};

/** Whether one more group fits (the cap counts every group that is saved, the Logos group included). */
export const canAddGroup = (groups: readonly AssetGroupInput[]): boolean => groups.length < SYSTEM_ASSET_GROUPS_MAX;

export const addGroup = (groups: readonly AssetGroupInput[], raw: string): Change & { id?: string } => {
  if (!canAddGroup(groups)) return refuse(ASSET_GROUPS_FULL);
  const checked = nameCheck(raw, groups);
  if ('problem' in checked) return refuse(checked.problem);
  const id = newAssetGroupId(checked.name, new Set(groups.map((group) => group.id)));
  return { ...done([...copy(groups), { id, name: checked.name, tile: DEFAULT_ASSET_TILE, items: [] }]), id };
};

export const renameGroup = (groups: readonly AssetGroupInput[], id: string, raw: string): Change => {
  const found = groups.find((group) => group.id === id);
  if (found === undefined) return refuse(GROUP_GONE);
  if (isFixed(id)) return refuse(FIXED_GROUP(found.name));
  const checked = nameCheck(raw, groups, id);
  if ('problem' in checked) return refuse(checked.problem);
  return done(copy(groups).map((group) => (group.id === id ? { ...group, name: checked.name } : group)));
};

/** Deleting drops the group's files into Other: nothing is removed from the system. */
export const deleteGroup = (groups: readonly AssetGroupInput[], id: string): Change => {
  const found = groups.find((group) => group.id === id);
  if (found === undefined) return refuse(GROUP_GONE);
  if (isFixed(id)) return refuse(FIXED_GROUP(found.name));
  return done(copy(groups).filter((group) => group.id !== id));
};

export const setTile = (groups: readonly AssetGroupInput[], id: string, tile: AssetTile): Change =>
  done(copy(groups).map((group) => (group.id === id ? { ...group, tile } : group)));

/** One step earlier (-1) or later (+1) in the list of groups; the ends stay where they are. */
export const moveGroup = (groups: readonly AssetGroupInput[], id: string, delta: -1 | 1): Change => {
  const next = copy(groups);
  const from = next.findIndex((group) => group.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= next.length) return done(next);
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return done(next);
};

/** A file to another group, at its end; `OTHER_GROUP_ID` takes it out of every group (it then shows in Other). */
export const moveItem = (groups: readonly AssetGroupInput[], file: string, to: string): Change => {
  if (assetItemKindOf(file) === null) return refuse('That file can’t be put in a group.');
  const next = copy(groups).map((group) => ({ ...group, items: group.items.filter((item) => item !== file) }));
  if (to !== OTHER_GROUP_ID) {
    const target = next.find((group) => group.id === to);
    if (target === undefined) return refuse(GROUP_GONE);
    target.items.push(file);
  }
  return done(next);
};

/** One place earlier (-1) or later (+1) inside its group. */
export const moveItemWithin = (groups: readonly AssetGroupInput[], file: string, delta: -1 | 1): Change => {
  const next = copy(groups);
  const group = next.find((one) => one.items.includes(file));
  if (group === undefined) return done(next);
  const from = group.items.indexOf(file);
  const at = from + delta;
  if (at < 0 || at >= group.items.length) return done(next);
  group.items.splice(from, 1);
  group.items.splice(at, 0, file);
  return done(next);
};

/** Whether a picture can be the cover, and if not, why: the cover is the first picture of the group with the id `logos`. */
export const coverBlock = (groups: readonly AssetGroupInput[]): string | null => {
  if (groups.some((group) => group.id === LOGOS_GROUP_ID)) return null;
  if (groups.some((group) => assetGroupNameKey(group.name) === assetGroupNameKey(LOGOS_GROUP_NAME))) return 'A group called Logos is already there under another name. Ask the agent to rename it.';
  return canAddGroup(groups) ? null : ASSET_GROUPS_FULL;
};

/** The picture goes first in Logos (made when it isn't there), which is what the cover shows. */
export const useAsCover = (groups: readonly AssetGroupInput[], file: string): Change => {
  if (assetItemKindOf(file) === null) return refuse('That file can’t be put in a group.');
  const blocked = coverBlock(groups);
  if (blocked !== null) return refuse(blocked);
  const next = copy(groups).map((group) => ({ ...group, items: group.items.filter((item) => item !== file) }));
  const logos = next.find((group) => group.id === LOGOS_GROUP_ID);
  if (logos === undefined) next.unshift({ id: LOGOS_GROUP_ID, name: LOGOS_GROUP_NAME, tile: DEFAULT_ASSET_TILE, items: [file] });
  else logos.items.unshift(file);
  return done(next);
};

/** The sentence the Saved notice carries for a change, in words a person would say. */
export const savedSentence = (kind: 'add' | 'rename' | 'delete' | 'tile' | 'move-group' | 'move-item' | 'cover' | 'order', name: string, extra = ''): string => {
  switch (kind) {
    case 'add':
      return `Added the group ${name}.`;
    case 'rename':
      return `Renamed the group to ${name}.`;
    case 'delete':
      return extra === '' ? `Deleted the group ${name}.` : `Deleted the group ${name}. ${extra}`;
    case 'tile':
      return `${name} now uses ${extra.toLowerCase()} tiles.`;
    case 'move-group':
      return `Moved the group ${name}.`;
    case 'move-item':
      return `Moved ${name} to ${extra}.`;
    case 'cover':
      return `Moved ${name} to the front of Logos. It’s the cover now.`;
    case 'order':
      return `Moved ${name}.`;
  }
};

/** What deleting a group does to its files, said where the user decides. */
export const deleteConsequence = (count: number): string => (count === 0 ? '' : `Its ${plural(count, 'file')} ${count === 1 ? 'is' : 'are'} now in Other.`);

// ---- adding files ----

const EXTENSION_KIND: Readonly<Record<string, 'picture' | 'video' | 'pdf'>> = Object.freeze({ svg: 'picture', png: 'picture', jpg: 'picture', jpeg: 'picture', webp: 'picture', gif: 'picture', mp4: 'video', webm: 'video', pdf: 'pdf' });

/** Types a design system takes elsewhere (fonts, notes) but an asset group does not: the service says "can't go in" for these. */
const OTHER_SYSTEM_TYPES: ReadonlySet<string> = new Set(['woff2', 'woff', 'ttf', 'otf', 'md', 'txt']);

export const kindOfName = (name: string): 'picture' | 'video' | 'pdf' | null => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? (EXTENSION_KIND[name.slice(dot + 1).toLowerCase()] ?? null) : null;
};

/** A name as the service words it in a refusal: control characters out, 80 characters at most. */
const spoken = (name: string): string => {
  const shown = stripDisplayControls(name).replace(/\s+/g, ' ').trim();
  return shown.length > 80 ? `${shown.slice(0, 79)}…` : shown;
};

/**
 * Why a picked file can't be added, before a byte is sent (the service says the same thing after the fact, in the same
 * words, `checkAssetMeta`); null when it can. Only what the panel knows: the type, the file's size, and the files and
 * bytes the groups already hold (the service counts the rest).
 */
export const pickProblem = (file: { name: string; size: number }, held: { files: number; bytes: number }): string | null => {
  const kind = kindOfName(file.name);
  if (kind === null) {
    const extension = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
    return file.name.lastIndexOf('.') > 0 && OTHER_SYSTEM_TYPES.has(extension)
      ? `${spoken(file.name)} can’t go in an asset group. Use a picture, an MP4 or WebM video, or a PDF.`
      : `${spoken(file.name)} isn’t a file type design systems use.`;
  }
  const limit = kind === 'picture' ? SYSTEM_IMAGE_MAX_BYTES : kind === 'video' ? SYSTEM_VIDEO_MAX_BYTES : SYSTEM_DOCUMENT_MAX_BYTES;
  if (file.size > limit) return `${spoken(file.name)} is too large. ${kind === 'picture' ? 'Pictures can be up to 10 MB.' : kind === 'video' ? 'Videos can be up to 32 MB.' : 'Documents can be up to 32 MB.'}`;
  if (held.files >= SYSTEM_FILES_MAX) return `This design system already holds ${SYSTEM_FILES_MAX} files.`;
  if (held.bytes + file.size > SYSTEM_BYTES_MAX) return `${spoken(file.name)} would take this design system over 256 MB of files.`;
  return null;
};

/** A video or a PDF goes through the disk-staged upload (`purpose: 'media'`); a picture through the in-memory one. */
export const needsStaging = (name: string): boolean => {
  const kind = kindOfName(name);
  return kind === 'video' || kind === 'pdf';
};

/** The base64 characters a file of `size` bytes makes: the `total` a staged upload is opened with. */
export const stagedTotal = (size: number): number => 4 * Math.ceil(size / 3);

/** "Uploading 40%": the bar's words. */
export const progressText = (fraction: number): string => `${Math.min(100, Math.max(0, Math.round(fraction * 100)))}%`;
