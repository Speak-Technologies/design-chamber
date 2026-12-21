// Data domain types (documentation/specs/phase-4-data-technical.md §12.1, §18 T0-D): what this build ships.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DATA_SOURCE_KINDS_SHIPPED, type SourceKind } from '../../../src/shared/data/types.ts';

test('the shipped source kinds hold no web and no agent until WP-D4 and WP-D5', () => {
  assert.deepEqual([...DATA_SOURCE_KINDS_SHIPPED], ['file', 'saved', 'calc']);
  for (const later of ['web', 'agent'] satisfies SourceKind[]) assert.equal(DATA_SOURCE_KINDS_SHIPPED.includes(later), false, later);
  assert.ok(Object.isFrozen(DATA_SOURCE_KINDS_SHIPPED));
});
