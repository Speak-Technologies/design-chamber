// The component groups the design system page manages (Phase 4 S4) and Ask about this (S3): every change is a whole new
// list, names are held to the service's rules (Other is taken), the cap shows its sentence, and the ask line is built from
// names with display controls out and a length cap.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ComponentGroupInput } from '../../src/shared/api.ts';
import { checkComponentGroups } from '../../src/shared/component-groups.ts';
import { SYSTEM_COMPONENT_GROUPS_MAX } from '../../src/shared/limits.ts';
import {
  COMPONENT_GROUPS_FULL,
  OTHER_GROUP_ID,
  OTHER_NAME_TAKEN,
  addGroup,
  canAddGroup,
  componentsCountText,
  deleteGroup,
  inputsOf,
  moveComponent,
  moveGroup,
  nameCheck,
  preCheck,
  renameGroup,
} from '../../src/ui/model/component-groups-model.ts';
import { ASK_CHIPS_FULL, attachedGone, ASK_SUBJECT_MAX, askAboutText, mergedAsk, moreEntriesLine } from '../../src/ui/model/ask-about-model.ts';

const ids = ['button', 'card', 'input', 'modal'];
const groups = (): ComponentGroupInput[] => [
  { id: 'actions', name: 'Actions', components: ['button'] },
  { id: 'surfaces', name: 'Surfaces', components: ['card', 'modal'] },
];
const ok = (change: { ok: boolean }): change is { ok: true; groups: ComponentGroupInput[] } => change.ok;

test('a new group is added at the end with an id made from its name, and passes the service rules', () => {
  const change = addGroup(groups(), '  Forms  ');
  assert.ok(ok(change));
  assert.equal(change.groups.at(-1)?.name, 'Forms');
  assert.deepEqual(change.groups.at(-1)?.components, []);
  assert.equal(checkComponentGroups(change.groups, new Set(ids)), null);
});

test('a name that is empty, taken or Other is refused with a sentence and nothing changes', () => {
  assert.equal(addGroup(groups(), '   ').ok, false);
  const taken = addGroup(groups(), 'actions');
  assert.equal(taken.ok, false);
  const other = addGroup(groups(), 'other');
  assert.ok(!ok(other));
  assert.equal(!other.ok && other.sentence, OTHER_NAME_TAKEN);
  assert.deepEqual(nameCheck('Other', groups()), { problem: OTHER_NAME_TAKEN });
});

test('a rename may keep the group’s own name in another case, but not take another group’s', () => {
  assert.ok(ok(renameGroup(groups(), 'actions', 'ACTIONS')));
  assert.equal(renameGroup(groups(), 'actions', 'surfaces').ok, false);
});

test('the 24 group cap says its sentence and a group is never added past it', () => {
  const full = Array.from({ length: SYSTEM_COMPONENT_GROUPS_MAX }, (_, i) => ({ id: `g${i}`, name: `Group ${i}`, components: [] }));
  assert.equal(canAddGroup(full), false);
  const change = addGroup(full, 'One more');
  assert.ok(!ok(change));
  assert.equal(!change.ok && change.sentence, COMPONENT_GROUPS_FULL);
});

test('deleting a group sends its components to Other: none is removed from the system', () => {
  const change = deleteGroup(groups(), 'surfaces');
  assert.ok(ok(change));
  assert.deepEqual(change.groups.map((group) => group.id), ['actions']);
  assert.equal(change.groups.flatMap((group) => group.components).includes('card'), false);
});

test('a group that went away meanwhile is a stale refusal, not a silent no-op', () => {
  const change = deleteGroup(groups(), 'gone');
  assert.ok(!ok(change));
  assert.equal(!change.ok && change.stale, true);
});

test('moving a group goes one step and stops at the ends', () => {
  const down = moveGroup(groups(), 'actions', 1);
  assert.ok(ok(down));
  assert.deepEqual(down.groups.map((group) => group.id), ['surfaces', 'actions']);
  const top = moveGroup(groups(), 'actions', -1);
  assert.ok(ok(top));
  assert.deepEqual(top.groups.map((group) => group.id), ['actions', 'surfaces']);
});

test('a component moves to one group only, or out of every group to Other', () => {
  const into = moveComponent(groups(), 'card', 'actions');
  assert.ok(ok(into));
  assert.deepEqual(into.groups.find((group) => group.id === 'actions')?.components, ['button', 'card']);
  assert.deepEqual(into.groups.find((group) => group.id === 'surfaces')?.components, ['modal']);
  assert.equal(checkComponentGroups(into.groups, new Set(ids)), null);
  const out = moveComponent(groups(), 'card', OTHER_GROUP_ID);
  assert.ok(ok(out));
  assert.equal(out.groups.some((group) => group.components.includes('card')), false);
});

test('a change never edits the list it was given', () => {
  const start = groups();
  moveComponent(start, 'card', 'actions');
  renameGroup(start, 'actions', 'Buttons');
  assert.deepEqual(start, groups());
});

test('the pre-check is the service’s own: a component the system lost is stale', () => {
  const stale = preCheck([{ id: 'actions', name: 'Actions', components: ['ghost'] }], ids);
  assert.ok(!ok(stale));
  assert.equal(!stale.ok && stale.stale, true);
});

test('Other is drawn but never sent', () => {
  const shown = [...groups().map((group) => ({ ...group, virtual: false })), { id: OTHER_GROUP_ID, name: 'Other', virtual: true, components: ['input'] }];
  assert.deepEqual(inputsOf(shown).map((group) => group.id), ['actions', 'surfaces']);
});

test('the Components row says how many components and groups', () => {
  assert.equal(componentsCountText(12, undefined), '12 components');
  assert.equal(componentsCountText(12, [{ id: 'a', name: 'A', virtual: false, components: [] }, { id: '_other', name: 'Other', virtual: true, components: [] }]), '12 components, 1 group');
});

test('the ask line is About a name in the system, with display controls out and a cap', () => {
  assert.equal(askAboutText('mark.svg', 'Acme'), 'About mark.svg in Acme: ');
  assert.equal(askAboutText('a\u202Eb', 'Ac\u200Bme'), 'About ab in Acme: ');
  const long = askAboutText('x'.repeat(100_000), 'y'.repeat(100_000));
  assert.ok(long.length < 140);
  assert.equal(askAboutText('\u200B', 'Acme'), 'About this in Acme: ');
});

test('the ask line keeps what the user already typed', () => {
  const line = 'About mark.svg in Acme: ';
  assert.equal(mergedAsk('', line), line);
  assert.equal(mergedAsk('   ', line), line);
  assert.equal(mergedAsk('Make it bolder', line), `Make it bolder\n${line}`);
  assert.equal(mergedAsk(`${line}why is it blue`, line), `${line}why is it blue`);
  assert.ok(ASK_SUBJECT_MAX > 0);
});

test('a message about several entries names every one after the first by its key', () => {
  assert.equal(moreEntriesLine(['token:--brand', 'type:body']), 'Also about these entries: token:--brand, type:body');
});

test('the full sentence says what to do next, in plain words', () => {
  assert.match(ASK_CHIPS_FULL, /up to 10 entries/);
  assert.doesNotMatch(ASK_CHIPS_FULL, /\u2014/);
});

test('the sentence for entries the agent removed says how many, in plain words', () => {
  assert.match(attachedGone(1), /^An entry you attached is no longer/);
  assert.match(attachedGone(3), /^3 entries you attached are no longer/);
});
