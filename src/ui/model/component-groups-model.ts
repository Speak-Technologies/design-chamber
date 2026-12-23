// What the Components section does with component groups (Phase 4 S4, contract `documentation/specs/phase-4-s-f-ui-contract.md`).
// Pure: no DOM, no host. Every change is a whole new list of groups (the service replaces `componentGroups` in one save, so
// one save is one version and one Undo); a refused change answers the sentence the user reads and leaves the list as it was.
// The shared rules (`checkComponentGroups`, the name rules) are the service's own, so a name the panel lets through is a
// name the service takes. The virtual Other group is drawn but never saved.

import type { ComponentGroupInput } from '../../shared/api.ts';
import { OTHER_GROUP_ID, OTHER_GROUP_NAME, assetGroupNameKey, newAssetGroupId, parseAssetGroupName } from '../../shared/asset-groups.ts';
import {
  COMPONENT_GROUPS_FULL,
  COMPONENT_GROUP_NAME_SENTENCE,
  COMPONENT_GROUP_NAME_TAKEN,
  checkComponentGroups,
} from '../../shared/component-groups.ts';
import { SYSTEM_COMPONENT_GROUPS_MAX } from '../../shared/limits.ts';
import type { SystemComponentGroup } from '../../shared/types.ts';
import { plural } from './format.ts';
import { shownText } from './system-files-model.ts';

export { COMPONENT_GROUPS_FULL, OTHER_GROUP_ID };

// ---- words ----

export const NEW_COMPONENT_GROUP = 'New group';
export const GROUP_NAME_EMPTY = 'Give the group a name.';
export const OTHER_NAME_TAKEN = 'Other is where components without a group wait. Pick a different name.';
export const GROUP_GONE = 'That group is no longer in this design system. Reload and try again.';
export const GROUPS_INTRO = 'Group components under headings. The board shows them the same way, and the ones left out wait in Other.';
export const GROUPS_INTRO_LOCKED = 'Components are grouped under headings on the board.';
export const OTHER_EMPTY = 'Every component is in a group.';
export const GROUP_EMPTY = 'Nothing here yet. Move a component in from its menu.';
export const GROUP_EMPTY_LOCKED = 'Nothing here yet.';
export const GROUPS_NEED_FILES = 'Groups can be changed once this system has its files. Ask the agent to set them up.';
export const FIXED_OTHER = 'Other holds the components without a group, so it can’t be renamed, moved or deleted.';

export const groupCountText = (group: Pick<SystemComponentGroup, 'components'>): string => plural(group.components.length, 'component');

/** The Components row's count in the section list: "12 components, 3 groups" (groups that were written, not Other). */
export const componentsCountText = (components: number, groups: readonly SystemComponentGroup[] | undefined): string => {
  const written = (groups ?? []).filter((group) => !group.virtual).length;
  const base = plural(components, 'component');
  return written === 0 ? base : `${base}, ${plural(written, 'group')}`;
};

// ---- reading ----

/** The groups as the page shows them: the service's order, Other last. Empty when the system has none (one list, as before). */
export const groupsOf = (groups: readonly SystemComponentGroup[] | undefined): SystemComponentGroup[] => [...(groups ?? [])];

/** The groups the user may save: everything except Other. */
export const savedGroups = (groups: readonly SystemComponentGroup[]): SystemComponentGroup[] => groups.filter((group) => !group.virtual && group.id !== OTHER_GROUP_ID);

/** The save body: every written group in order. */
export const inputsOf = (groups: readonly SystemComponentGroup[]): ComponentGroupInput[] => savedGroups(groups).map((group) => ({ id: group.id, name: group.name, components: [...group.components] }));

/** The group a component sits in (Other included), or null when the system lists no groups. */
export const groupOfComponent = (groups: readonly SystemComponentGroup[], component: string): SystemComponentGroup | null => groups.find((group) => group.components.includes(component)) ?? null;

// ---- changes ----

export type Change = { ok: true; groups: ComponentGroupInput[] } | { ok: false; sentence: string; stale?: boolean };
const refuse = (sentence: string, stale = false): Change => (stale ? { ok: false, sentence, stale } : { ok: false, sentence });
const done = (groups: ComponentGroupInput[]): Change => ({ ok: true, groups });
const copy = (groups: readonly ComponentGroupInput[]): ComponentGroupInput[] => groups.map((group) => ({ ...group, components: [...group.components] }));

export const canAddGroup = (groups: readonly ComponentGroupInput[]): boolean => groups.length < SYSTEM_COMPONENT_GROUPS_MAX;

/** A group name as the user typed it: cleaned, or the sentence that says what is wrong. `except` is the group being renamed. */
export const nameCheck = (raw: string, groups: readonly ComponentGroupInput[], except: string | null = null): { name: string } | { problem: string } => {
  if (raw.trim() === '') return { problem: GROUP_NAME_EMPTY };
  const name = parseAssetGroupName(raw);
  if (name === null) return { problem: COMPONENT_GROUP_NAME_SENTENCE };
  const key = assetGroupNameKey(name);
  if (key === assetGroupNameKey(OTHER_GROUP_NAME)) return { problem: OTHER_NAME_TAKEN };
  if (groups.some((group) => group.id !== except && assetGroupNameKey(parseAssetGroupName(group.name) ?? group.name) === key)) return { problem: COMPONENT_GROUP_NAME_TAKEN };
  return { name };
};

export const addGroup = (groups: readonly ComponentGroupInput[], raw: string): Change & { id?: string } => {
  if (!canAddGroup(groups)) return refuse(COMPONENT_GROUPS_FULL);
  const checked = nameCheck(raw, groups);
  if ('problem' in checked) return refuse(checked.problem);
  const id = newAssetGroupId(checked.name, new Set([...groups.map((group) => group.id), OTHER_GROUP_ID]));
  return { ...done([...copy(groups), { id, name: checked.name, components: [] }]), id };
};

export const renameGroup = (groups: readonly ComponentGroupInput[], id: string, raw: string): Change => {
  if (!groups.some((group) => group.id === id)) return refuse(GROUP_GONE, true);
  const checked = nameCheck(raw, groups, id);
  if ('problem' in checked) return refuse(checked.problem);
  return done(copy(groups).map((group) => (group.id === id ? { ...group, name: checked.name } : group)));
};

/** Deleting a group sends its components to Other: none is removed from the system. */
export const deleteGroup = (groups: readonly ComponentGroupInput[], id: string): Change => {
  if (!groups.some((group) => group.id === id)) return refuse(GROUP_GONE, true);
  return done(copy(groups).filter((group) => group.id !== id));
};

/** One step earlier (-1) or later (+1) in the list of groups; the ends stay where they are. */
export const moveGroup = (groups: readonly ComponentGroupInput[], id: string, delta: -1 | 1): Change => {
  const next = copy(groups);
  const from = next.findIndex((group) => group.id === id);
  if (from < 0) return refuse(GROUP_GONE, true);
  const to = from + delta;
  if (to < 0 || to >= next.length) return done(next);
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return done(next);
};

/** A component to another group, at its end; `OTHER_GROUP_ID` takes it out of every group (it then shows in Other). */
export const moveComponent = (groups: readonly ComponentGroupInput[], component: string, to: string): Change => {
  const next = copy(groups).map((group) => ({ ...group, components: group.components.filter((one) => one !== component) }));
  if (to !== OTHER_GROUP_ID) {
    const target = next.find((group) => group.id === to);
    if (target === undefined) return refuse(GROUP_GONE, true);
    target.components.push(component);
  }
  return done(next);
};

/** The same rules the service holds a save to, asked before the request goes: a refusal is the service's own sentence. */
export const preCheck = (groups: readonly ComponentGroupInput[], components: readonly string[]): Change => {
  const refusal = checkComponentGroups(groups, new Set(components));
  return refusal === null ? done(copy(groups)) : refuse(refusal.sentence, refusal.code === 'stale');
};

/** The sentence the Saved notice carries for a change, in words a person would say. */
export const savedSentence = (kind: 'add' | 'rename' | 'delete' | 'move-group' | 'move-component', name: string, extra = ''): string => {
  switch (kind) {
    case 'add':
      return `Added the group ${name}.`;
    case 'rename':
      return `Renamed the group to ${name}.`;
    case 'delete':
      return extra === '' ? `Deleted the group ${name}.` : `Deleted the group ${name}. ${extra}`;
    case 'move-group':
      return `Moved the group ${name}.`;
    case 'move-component':
      return `Moved ${name} to ${extra}.`;
  }
};

/** What deleting a group does to its components, said where the user decides. */
export const deleteConsequence = (count: number): string => (count === 0 ? '' : `Its ${plural(count, 'component')} ${count === 1 ? 'is' : 'are'} now in Other.`);

/** A group or component name as it is drawn. */
export const shownName = (name: string): string => shownText(name, 60);
