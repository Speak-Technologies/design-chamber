// Data domain types (documentation/specs/phase-4-data-technical.md §12.1, §18 T0-D): what this build ships.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DATA_SOURCE_KINDS_SHIPPED, type SourceKind } from '../../../src/shared/data/types.ts';

test('every source kind is shipped, web addresses and queries through the agent included', () => {
  assert.deepEqual([...DATA_SOURCE_KINDS_SHIPPED], ['file', 'saved', 'calc', 'web', 'agent'] satisfies SourceKind[]);
  assert.ok(Object.isFrozen(DATA_SOURCE_KINDS_SHIPPED));
});
