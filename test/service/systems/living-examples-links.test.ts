// The living page's example pictures start their browser with its throwaway profile in the system's `.chamber`
// (on Linux). When that `.chamber` is a link (outside the designs root, another system), no old profile there is
// removed and no new one made in it: the pictures fail as `render-failed` instead.

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { mkdir, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { createLiveFileSource } from '../../../src/service/bundle.ts';
import { configureLivingExamples, renderExamplePngs } from '../../../src/service/systems/living-examples.ts';
import type { SystemDetail } from '../../../src/shared/types.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { boardFixture, BOARD_FIXTURE_JSON } from './board-fixture.ts';

const LINUX_ONLY = process.platform === 'linux' ? {} : { skip: 'the profile goes in .chamber on Linux only' };
const OLD = new Date('2020-01-01T00:00:00.000Z');

const listing = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort();

describe('living examples and a linked .chamber', LINUX_ONLY, () => {
  for (const to of ['another system', 'outside the root'] as const) {
    test(`link to ${to}: no profile removed or made there, the pictures fail as render-failed`, async (t) => {
      const tmp = await useTmpRoot(t);
      const root = tmp.at('designs');
      await mkdir(root);
      const target = to === 'another system' ? tmp.at('designs/_systems/other/.chamber') : tmp.at('outside/.chamber');
      await mkdir(path.join(target, 'dc-living-old'), { recursive: true });
      await writeFile(path.join(target, 'dc-living-old', 'their.txt'), 'theirs');
      await utimes(path.join(target, 'dc-living-old'), OLD, OLD);
      const systemDir = tmp.at('designs/_systems/acme');
      await tmp.write('designs/_systems/acme/tokens.css', ':root { --brand: #1a73e8; }\n');
      await tmp.write('designs/_systems/acme/components/card.html', '<!doctype html><body><p>Card</p></body>');
      await symlink(target, path.join(systemDir, '.chamber'), 'dir');

      // A browser path that exists (so the default launcher runs) but is not a browser.
      const ctx = createFakeContext({ root, settings: { chromePath: '/bin/true' } });
      t.after(() => ctx.dispose());
      configureLivingExamples(ctx, { budgetMs: 2_000, shotTimeoutMs: 1_000, settleMs: 0 });
      const fixture = boardFixture({ ...BOARD_FIXTURE_JSON, components: [{ id: 'card', name: 'Card', example: 'components/card.html' }] });
      const detail: SystemDetail = { ...fixture, components: fixture.components.map((entry) => ({ ...entry, example: { remote: [] } })) };
      const before = listing(target);

      const shots = await renderExamplePngs(ctx, detail, { schemes: ['light'], signal: new AbortController().signal, source: createLiveFileSource(systemDir), id: 'acme', systemDir });
      assert.ok(shots.length > 0);
      assert.ok(shots.every((shot) => shot.png === null && shot.reason === 'render-failed'), JSON.stringify(shots.map((shot) => shot.reason)));
      assert.deepEqual(listing(target), before, 'the old profile is kept and no new one is made in the link target');
    });
  }
});
