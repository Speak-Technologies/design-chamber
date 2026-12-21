// The test helper that stands in for the host (test/helpers/host-accepts-chip.ts) must refuse what OpenChamber 2.10 and
// newer refuse (issue #54): a chip with an empty or `file:` url. And every chip builder we have must pass it: design,
// system, build, Something else, references, hand off and an `@` mention row.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildAnyTypeChip, buildChip } from '../../src/shared/agent/chip.ts';
import { mentionUrlOf } from '../../src/shared/agent/mention.ts';
import { buildSystemBuildChip, buildSystemChip } from '../../src/shared/agent/system-prompts.ts';
import { HANDOFF_CHIP_PREFIX } from '../../src/guest/handoff-chat.ts';
import { referenceChip } from '../../src/ui/model/attach-model.ts';
import { CHIP_PROVIDER_ID } from '../../src/shared/types.ts';
import { assertHostAcceptsChip } from '../helpers/host-accepts-chip.ts';
import { baseContext } from './helpers.ts';

const CREATED = '2026-11-20T10:00:00.000Z';
const SYSTEM: Parameters<typeof buildSystemChip>[0] = { id: 'acme', name: 'Acme', folder: '/d/_systems/acme', repo: null };

test('the helper refuses an empty url and a file: url, like OpenChamber 2.10 and newer', () => {
  const good = buildChip(baseContext(), { slug: 'pricing-page', mode: 'new', created: CREATED });
  for (const url of ['', '   ', 'file:///', 'file:///home/you/Documents/Designs/pricing-page#dc-created=mhs1x2y3', 'not a url', 'javascript:alert(1)']) {
    assert.throws(() => assertHostAcceptsChip({ ...good, url }, `url ${JSON.stringify(url)}`), assert.AssertionError, url);
  }
  assertHostAcceptsChip(good, 'a design chip');
});

test('every chip builder makes a chip the host takes', () => {
  assertHostAcceptsChip(buildChip(baseContext(), { slug: 'pricing-page', mode: 'continue', created: CREATED }), 'design');
  assertHostAcceptsChip(buildSystemChip(SYSTEM, { created: CREATED }), 'system');
  assertHostAcceptsChip(buildSystemBuildChip({ ticket: 'sb_abcdefghijkl', brief: '', projectDirectory: null, rulesFile: '/d/x.md', created: CREATED }), 'build');
  assertHostAcceptsChip(buildAnyTypeChip({ brief: 'A board', designsRoot: '/d', sessionId: null, checkCommand: null, nonce: 'a1b2c3d4e5f6' }), 'Something else');
  assertHostAcceptsChip(referenceChip({ slug: 'pricing-page', title: 'Pricing', folder: '/d/pricing-page/references', added: [], stamp: 1 }), 'references');
  assertHostAcceptsChip({ providerId: CHIP_PROVIDER_ID, id: `${HANDOFF_CHIP_PREFIX}pricing-page`, title: 'Build Pricing', url: mentionUrlOf('pricing-page'), data: { slug: 'pricing-page', role: 'handoff' } }, 'hand off');
});
