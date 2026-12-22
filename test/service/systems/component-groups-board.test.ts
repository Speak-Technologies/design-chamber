// Phase 4 S4 on the board: without `componentGroups` the Components section is the one list it was (and the components
// fingerprint is unchanged); with groups, each group shows under its own escaped heading in the group order, Other last,
// and an empty group shows nothing.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sectionFingerprints } from '../../../src/shared/system-json.ts';
import { renderSpecimenSection } from '../../../src/service/systems/specimen-html.ts';
import { BOARD_FIXTURE_JSON, boardFixture } from './board-fixture.ts';

const COMPONENTS = [
  { id: 'a', name: 'A' },
  { id: 'b', name: 'B' },
  { id: 'c', name: 'C' },
];

test('no groups: one list, no group headings, and the same components fingerprint as before groups existed', () => {
  const plain = boardFixture({ ...BOARD_FIXTURE_JSON, components: COMPONENTS });
  const empty = boardFixture({ ...BOARD_FIXTURE_JSON, components: COMPONENTS, componentGroups: [] });
  assert.deepEqual(plain.componentGroups, []);
  const section = renderSpecimenSection(plain, 'components');
  assert.ok(!section.includes('<h3>'), section);
  assert.equal(renderSpecimenSection(empty, 'components'), section);
  assert.equal(sectionFingerprints(empty).components, sectionFingerprints(plain).components);
});

test('groups: each under its heading in group order, Other last, empty groups skipped, names escaped', () => {
  const detail = boardFixture({
    ...BOARD_FIXTURE_JSON,
    components: COMPONENTS,
    componentGroups: [
      { id: 'second', name: '<b>Forms</b>', components: ['c', 'a'] },
      { id: 'none', name: 'Nothing here', components: [] },
    ],
  });
  const section = renderSpecimenSection(detail, 'components');
  const headings = [...section.matchAll(/<h3>([^<]*)<\/h3>/g)].map((match) => match[1]);
  assert.deepEqual(headings, ['&lt;b&gt;Forms&lt;/b&gt;', 'Other']);
  const order = [...section.matchAll(/data-dc-entry="component:([a-c])"/g)].map((match) => match[1]);
  assert.deepEqual(order, ['c', 'a', 'b']);
  assert.ok(!section.includes('<b>Forms'), 'a group name is text, never markup');
  const plain = boardFixture({ ...BOARD_FIXTURE_JSON, components: COMPONENTS });
  assert.notEqual(sectionFingerprints(detail).components, sectionFingerprints(plain).components, 'written groups change the components fingerprint');
});
