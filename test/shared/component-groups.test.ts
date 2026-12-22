// Phase 4 S4 component groups, the pure rules (src/shared/component-groups.ts): reading `componentGroups` with Other
// at the end, a bad group or member left out with a problem, the save's shape and rules, unknown keys on a kept group,
// and the words the agent's hand-edit list gets.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  checkComponentGroups,
  COMPONENT_GONE,
  COMPONENT_GROUPS_FULL,
  COMPONENT_GROUP_NAME_TAKEN,
  COMPONENT_TWICE,
  describeComponentGroupChanges,
  parseComponentGroupsInput,
  readComponentGroups,
  withComponentGroups,
} from '../../src/shared/component-groups.ts';
import { SYSTEM_COMPONENT_GROUPS_MAX } from '../../src/shared/limits.ts';
import type { JsonObject } from '../../src/shared/types.ts';

const COMPONENTS = ['button', 'input', 'card', 'modal'];
const shape = (groups: { id: string; name: string; components: string[] }[]): [string, string, boolean, string][] =>
  groups.map((group) => [group.id, group.name, 'virtual' in group ? Boolean((group as { virtual: boolean }).virtual) : false, group.components.join(',')]);

test('no componentGroups key (or null): no groups, so the components show as one list', () => {
  assert.deepEqual(readComponentGroups({}, COMPONENTS), { groups: [], problems: [] });
  assert.deepEqual(readComponentGroups({ componentGroups: null }, COMPONENTS), { groups: [], problems: [] });
  assert.deepEqual(readComponentGroups(null, COMPONENTS), { groups: [], problems: [] });
});

test('groups in their order, then Other with the rest in list order; a component listed twice shows in the first group', () => {
  const raw: JsonObject = {
    componentGroups: [
      { id: 'forms', name: 'Forms', components: ['input', 'button'] },
      { id: 'surfaces', name: 'Surfaces', components: ['button', 'card'] },
    ],
  };
  const read = readComponentGroups(raw, COMPONENTS);
  assert.deepEqual(shape(read.groups), [
    ['forms', 'Forms', false, 'input,button'],
    ['surfaces', 'Surfaces', false, 'card'],
    ['_other', 'Other', true, 'modal'],
  ]);
  assert.deepEqual(read.problems, [{ entry: 'componentGroups[1].components[0]', message: 'button is already in another group.' }]);
});

test('bad groups and members are left out with a problem each, never a throw', () => {
  const raw: JsonObject = {
    componentGroups: [
      'not an object',
      { id: 'Bad Id', name: 'X', components: [] },
      { id: 'ok', name: 'Ok', components: ['button', 'ghost', 7] },
      { id: 'ok', name: 'Again', components: [] },
      { id: 'other-name', name: 'OK', components: [] },
      { id: 'blank', name: '   ', components: [] },
      { id: 'list', name: 'List', components: 'button' },
    ],
  };
  const read = readComponentGroups(raw, COMPONENTS);
  assert.deepEqual(shape(read.groups), [
    ['ok', 'Ok', false, 'button'],
    ['_other', 'Other', true, 'input,card,modal'],
  ]);
  assert.equal(read.problems.length, 8);
  assert.deepEqual(readComponentGroups({ componentGroups: 'x' }, COMPONENTS).problems, [{ entry: 'componentGroups', message: 'componentGroups must be a list of groups.' }]);
});

test('past 24 groups, the rest are not read and one problem counts them', () => {
  const many = Array.from({ length: SYSTEM_COMPONENT_GROUPS_MAX + 3 }, (_, index) => ({ id: `g${index}`, name: `Group ${index}`, components: [] }));
  const read = readComponentGroups({ componentGroups: many }, COMPONENTS);
  assert.equal(read.groups.filter((group) => !group.virtual).length, SYSTEM_COMPONENT_GROUPS_MAX);
  assert.deepEqual(read.problems, [{ entry: 'componentGroups', message: `${COMPONENT_GROUPS_FULL} 3 more weren't read.` }]);
});

test('the save shape: strict keys and types, else null', () => {
  assert.deepEqual(parseComponentGroupsInput([{ id: 'a', name: 'A', components: ['button'] }]), [{ id: 'a', name: 'A', components: ['button'] }]);
  assert.deepEqual(parseComponentGroupsInput([]), []);
  for (const bad of [null, {}, 'x', [{ id: 'a', name: 'A' }], [{ id: 'a', name: 'A', components: [1] }], [{ id: 'a', name: 'A', components: [], tile: 'm' }], [{ id: 1, name: 'A', components: [] }]]) {
    assert.equal(parseComponentGroupsInput(bad), null, JSON.stringify(bad));
  }
});

test('the save rules: count, ids, names ignoring case, one group per component, components that are gone', () => {
  const listed = new Set(COMPONENTS);
  const g = (id: string, name: string, components: string[] = []) => ({ id, name, components });
  assert.equal(checkComponentGroups([g('a', 'Forms', ['button']), g('b', 'Cards', ['card'])], listed), null);
  assert.deepEqual(checkComponentGroups([g('a', 'Café'), g('b', 'CAFÉ')], listed), { code: 'invalid', sentence: COMPONENT_GROUP_NAME_TAKEN });
  assert.deepEqual(checkComponentGroups([g('a', 'A', ['button']), g('b', 'B', ['button'])], listed), { code: 'invalid', sentence: COMPONENT_TWICE });
  assert.deepEqual(checkComponentGroups([g('a', 'A', ['ghost'])], listed), { code: 'stale', sentence: COMPONENT_GONE });
  assert.equal(checkComponentGroups([g('_other', 'Other')], listed)?.code, 'invalid');
  assert.equal(checkComponentGroups([g('a', 'A'), g('a', 'B')], listed)?.code, 'invalid');
  const tooMany = Array.from({ length: SYSTEM_COMPONENT_GROUPS_MAX + 1 }, (_, index) => g(`g${index}`, `G${index}`));
  assert.deepEqual(checkComponentGroups(tooMany, listed), { code: 'invalid', sentence: COMPONENT_GROUPS_FULL });
});

test('a save replaces componentGroups in the user order; a key the agent kept on a kept group stays; other keys are untouched', () => {
  const raw: JsonObject = { name: 'Acme', futureKey: 1, componentGroups: [{ id: 'forms', name: 'Forms', components: ['input'], note: 'from the agent' }, { id: 'gone', name: 'Gone', components: [] }] };
  withComponentGroups(raw, [
    { id: 'cards', name: '  Cards  ', components: ['card'] },
    { id: 'forms', name: 'Form bits', components: ['input', 'button'] },
  ]);
  assert.deepEqual(raw, {
    name: 'Acme',
    futureKey: 1,
    componentGroups: [
      { id: 'cards', name: 'Cards', components: ['card'] },
      { id: 'forms', name: 'Form bits', components: ['input', 'button'], note: 'from the agent' },
    ],
  });
});

test('the hand-edit words: added, renamed, changed, removed, reordered, as many as fit in 80 characters then a count', () => {
  const before = readComponentGroups(
    {
      componentGroups: [
        { id: 'forms', name: 'Forms', components: ['input'] },
        { id: 'cards', name: 'Cards', components: ['card'] },
      ],
    },
    COMPONENTS,
  ).groups;
  assert.equal(describeComponentGroupChanges(before, [{ id: 'forms', name: 'Forms', components: ['input'] }, { id: 'cards', name: 'Cards', components: ['card'] }]), 'the component groups');
  assert.equal(
    describeComponentGroupChanges(before, [{ id: 'forms', name: 'Inputs', components: ['input'] }, { id: 'cards', name: 'Cards', components: ['card'] }]),
    'the component groups (renamed "Forms" to "Inputs")',
  );
  assert.equal(
    describeComponentGroupChanges(before, [
      { id: 'new', name: 'New', components: [] },
      { id: 'cards', name: 'Cards', components: ['card', 'modal'] },
    ]),
    'the component groups (added "New"; and 2 more)',
  );
  assert.equal(
    describeComponentGroupChanges(before, [
      { id: 'cards', name: 'Cards', components: ['card'] },
      { id: 'forms', name: 'Forms', components: ['input'] },
    ]),
    'the component groups (reordered the groups)',
  );
});

test('a group named Other (any case) is refused, so the board never shows two Other headings', { todo: 'KI-165 (QA S-F finding 8): accepted today' }, () => {
  const listed = new Set(COMPONENTS);
  assert.equal(checkComponentGroups([{ id: 'a', name: 'Other', components: [] }], listed)?.code, 'invalid');
  assert.equal(checkComponentGroups([{ id: 'a', name: 'other', components: [] }], listed)?.code, 'invalid');
});
