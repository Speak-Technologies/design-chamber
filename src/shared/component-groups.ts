// Component groups of a design system (documentation/specs/phase-4-library-and-canvas-technical.md §L S4): the pure
// rules shared by the service (reading system.json, the user's save) and the harness fake.
//
// `system.json` `componentGroups` is `{ id, name, components }[]`, at most `SYSTEM_COMPONENT_GROUPS_MAX`, written by the
// agent or, for the user's changes, by the service through a stamp-checked system edit. Names follow the asset group
// rules (1 to 40 characters, one line, unique ignoring case). When the key is absent there are no groups and the
// components show as one list, as they did before groups existed. Components no group lists show in a virtual "Other"
// group at the end; a component listed twice shows in the first group that lists it.

import { assetGroupNameKey, ASSET_GROUP_NAME_SENTENCE, ASSET_GROUP_NAME_TAKEN, OTHER_GROUP_ID, OTHER_GROUP_NAME, parseAssetGroupName } from './asset-groups.ts';
import { HAND_EDIT_QUOTE_MAX, SYSTEM_COMPONENT_GROUPS_MAX, SYSTEM_COMPONENTS_MAX, SYSTEM_ENTRY_ID_PATTERN } from './limits.ts';
import type { ComponentGroupInput } from './api.ts';
import type { JsonObject, JsonValue, SystemComponentGroup } from './types.ts';

// ---- sentences (the panel shows them as they are) ----

export const COMPONENT_GROUPS_FULL = `A design system holds up to ${SYSTEM_COMPONENT_GROUPS_MAX} component groups.`;
export const COMPONENT_GONE = 'A component in these groups is no longer in this design system. Reload and try again.';
export const COMPONENT_TWICE = 'A component can be in one group only.';
export const COMPONENT_GROUP_BAD = "Design Chamber couldn't read those groups. Nothing was saved.";
export { ASSET_GROUP_NAME_SENTENCE as COMPONENT_GROUP_NAME_SENTENCE, ASSET_GROUP_NAME_TAKEN as COMPONENT_GROUP_NAME_TAKEN };

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (object: JsonObject, key: string): JsonValue | undefined => (Object.hasOwn(object, key) ? object[key] : undefined);

export type ComponentGroupsRead = { groups: SystemComponentGroup[]; problems: { entry: string; message: string }[] };

/**
 * The groups to show (S4), for the components the system lists (`components`, in list order). A bad group or member is
 * left out with a problem naming it, never a throw. Empty when `componentGroups` is absent or null.
 */
export const readComponentGroups = (raw: JsonObject | null, components: readonly string[]): ComponentGroupsRead => {
  const problems: ComponentGroupsRead['problems'] = [];
  const value = raw === null ? undefined : own(raw, 'componentGroups');
  if (value === undefined || value === null) return { groups: [], problems };
  if (!Array.isArray(value)) return { groups: [], problems: [{ entry: 'componentGroups', message: 'componentGroups must be a list of groups.' }] };
  const known = new Set(components);
  const placed = new Set<string>();
  const ids = new Set<string>();
  const names = new Set<string>();
  const groups: SystemComponentGroup[] = [];
  value.forEach((one, index) => {
    const entry = `componentGroups[${index}]`;
    if (index >= SYSTEM_COMPONENT_GROUPS_MAX) {
      if (index === SYSTEM_COMPONENT_GROUPS_MAX) problems.push({ entry: 'componentGroups', message: `${COMPONENT_GROUPS_FULL} ${value.length - SYSTEM_COMPONENT_GROUPS_MAX} more weren't read.` });
      return;
    }
    if (!isObject(one)) return void problems.push({ entry, message: 'This group is not an object.' });
    const id = own(one, 'id');
    if (typeof id !== 'string' || !SYSTEM_ENTRY_ID_PATTERN.test(id)) return void problems.push({ entry, message: 'Its id must be lower-case letters, digits and -, up to 40 characters.' });
    if (ids.has(id)) return void problems.push({ entry, message: `The id ${id} is used twice.` });
    const name = parseAssetGroupName(own(one, 'name'));
    if (name === null) return void problems.push({ entry, message: ASSET_GROUP_NAME_SENTENCE });
    if (names.has(assetGroupNameKey(name))) return void problems.push({ entry, message: ASSET_GROUP_NAME_TAKEN });
    const list = own(one, 'components') ?? [];
    if (!Array.isArray(list)) return void problems.push({ entry, message: 'Its components must be a list of component ids.' });
    ids.add(id);
    names.add(assetGroupNameKey(name));
    const members: string[] = [];
    list.slice(0, SYSTEM_COMPONENTS_MAX).forEach((member, at) => {
      const where = `${entry}.components[${at}]`;
      if (typeof member !== 'string' || !SYSTEM_ENTRY_ID_PATTERN.test(member)) return void problems.push({ entry: where, message: 'A member must be a component id.' });
      if (!known.has(member)) return void problems.push({ entry: where, message: `There is no component ${member}.` });
      if (placed.has(member)) return void problems.push({ entry: where, message: `${member} is already in another group.` });
      placed.add(member);
      members.push(member);
    });
    groups.push({ id, name, virtual: false, components: members });
  });
  const rest = components.filter((component) => !placed.has(component));
  // Other only beside real groups: with every group unreadable there is nothing to group against.
  if (groups.length > 0 && rest.length > 0) groups.push({ id: OTHER_GROUP_ID, name: OTHER_GROUP_NAME, virtual: true, components: rest });
  return { groups, problems };
};

// ---- the user's save ----

/** The request's groups, shape only (strict keys, types, caps); null when they are not the shape. Members are checked by `checkComponentGroups`. */
export const parseComponentGroupsInput = (value: unknown): ComponentGroupInput[] | null => {
  if (!Array.isArray(value) || value.length > SYSTEM_COMPONENT_GROUPS_MAX + 1) return null;
  const out: ComponentGroupInput[] = [];
  for (const one of value) {
    if (!isObject(one)) return null;
    for (const key of Object.keys(one)) if (key !== 'id' && key !== 'name' && key !== 'components') return null;
    const { id, name, components } = one;
    if (typeof id !== 'string' || id.length > 64 || typeof name !== 'string' || name.length > 160) return null;
    if (!Array.isArray(components) || components.length > SYSTEM_COMPONENTS_MAX || !components.every((member) => typeof member === 'string' && member.length <= 64)) return null;
    out.push({ id, name, components: components as string[] });
  }
  return out;
};

export type ComponentGroupsRefusal = { code: 'invalid' | 'stale'; sentence: string };

/**
 * The rules a save must pass against the system as it is (S4): at most 24 groups; each id a group id, once; each name
 * 1 to 40 characters, unique ignoring case; each member a component the system lists (`components`), in one group only.
 * Null when it passes.
 */
export const checkComponentGroups = (groups: readonly ComponentGroupInput[], components: ReadonlySet<string>): ComponentGroupsRefusal | null => {
  if (groups.length > SYSTEM_COMPONENT_GROUPS_MAX) return { code: 'invalid', sentence: COMPONENT_GROUPS_FULL };
  const ids = new Set<string>();
  const names = new Set<string>();
  const members = new Set<string>();
  for (const group of groups) {
    if (!SYSTEM_ENTRY_ID_PATTERN.test(group.id) || ids.has(group.id)) return { code: 'invalid', sentence: COMPONENT_GROUP_BAD };
    ids.add(group.id);
    const name = parseAssetGroupName(group.name);
    if (name === null) return { code: 'invalid', sentence: ASSET_GROUP_NAME_SENTENCE };
    const key = assetGroupNameKey(name);
    if (names.has(key)) return { code: 'invalid', sentence: ASSET_GROUP_NAME_TAKEN };
    names.add(key);
    for (const member of group.components) {
      if (!SYSTEM_ENTRY_ID_PATTERN.test(member)) return { code: 'invalid', sentence: COMPONENT_GROUP_BAD };
      if (members.has(member)) return { code: 'invalid', sentence: COMPONENT_TWICE };
      if (!components.has(member)) return { code: 'stale', sentence: COMPONENT_GONE };
      members.add(member);
    }
  }
  return null;
};

/**
 * `raw` (a fresh copy, never the parsed original) with `componentGroups` replaced by the user's groups, in their order. A
 * key the agent kept on a group the user kept (a note) stays; the three known keys are the user's.
 */
export const withComponentGroups = (raw: JsonObject, groups: readonly ComponentGroupInput[]): JsonObject => {
  const before = new Map<string, JsonObject>();
  const current = own(raw, 'componentGroups');
  if (Array.isArray(current)) for (const one of current) if (isObject(one) && typeof own(one, 'id') === 'string') before.set(own(one, 'id') as string, one);
  raw.componentGroups = groups.map((group) => ({
    ...(before.get(group.id) ?? {}),
    id: group.id,
    name: parseAssetGroupName(group.name) ?? group.name,
    components: [...group.components],
  }));
  return raw;
};

/** What a save changed, in words for the agent's hand-edit list (names quoted, what fits of up to 3 changes, then a count). */
export const describeComponentGroupChanges = (before: readonly SystemComponentGroup[], after: readonly ComponentGroupInput[]): string => {
  const quote = (name: string): string => `"${name}"`;
  const was = new Map(before.filter((group) => !group.virtual).map((group) => [group.id, group]));
  const changes: string[] = [];
  for (const group of after) {
    const old = was.get(group.id);
    const name = parseAssetGroupName(group.name) ?? group.name;
    if (old === undefined) changes.push(`added ${quote(name)}`);
    else {
      if (old.name !== name) changes.push(`renamed ${quote(old.name)} to ${quote(name)}`);
      if (old.components.join('\n') !== group.components.join('\n')) changes.push(`changed the components in ${quote(name)}`);
    }
  }
  const kept = new Set(after.map((group) => group.id));
  for (const group of was.values()) if (!kept.has(group.id)) changes.push(`removed ${quote(group.name)}`);
  const order = (list: readonly { id: string }[]): string => list.map((group) => group.id).filter((id) => was.has(id) && kept.has(id)).join('\n');
  if (order([...was.values()]) !== order(after)) changes.push('reordered the groups');
  if (changes.length === 0) return 'the component groups';
  for (let shown = Math.min(changes.length, 3); ; shown -= 1) {
    const rest = changes.length - shown;
    const text = `the component groups (${changes.slice(0, shown).join('; ')}${rest > 0 ? `; and ${rest} more` : ''})`;
    if (text.length <= HAND_EDIT_QUOTE_MAX || shown === 1) return text;
  }
};
