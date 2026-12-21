// `dc look` of a data page (documentation/specs/phase-4-agent-playbook.md C.3, PB-4b; data technical AD-D24): the
// targets `dashboard`, `story`, `step:<n>` and `part:<id>` at --width 1,400, 400 and 390 and --scheme, the data
// technical sentence for a view the page doesn't have, the C.3 sentence without a browser, the design_look tool's
// input checked with the same grammar, and pictures under `.chamber/look/` only (never check.json).
// Mutations that must turn it red: accept any --width; let part:<id> through for a part the page lacks; skip the
// story's steps; write check.json.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { parseLookInput } from '../../../src/plugin/look-tool.ts';
import { createDataCheckAdapter, dataViewsRefusal } from '../../../src/service/data/check-adapter.ts';
import { dataLookIndexOf, dataTargetsOf, runDataLook } from '../../../src/service/look/data-run.ts';
import { LookRefused } from '../../../src/service/look/run.ts';
import { LOOK_DATA_OPTIONS, LOOK_DATA_WIDTH, NO_LOOK_OPTIONS, parseDesignWhat, planDesignLook, type DesignWhat, type LookOptions } from '../../../src/service/look/targets.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { definitionWith, SALES_CSV } from '../data/data-fixtures.ts';

const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' };
const INDEX = { steps: 2, parts: ['revenue', 'by-region', 'rows'], scheme: 'light' as const };

const what = (...texts: string[]): DesignWhat[] =>
  texts.map((text) => {
    const parsed = parseDesignWhat(text);
    if ('error' in parsed) throw new Error(parsed.error);
    return parsed;
  });

const targets = (texts: string[], options: Partial<LookOptions> = {}) => dataTargetsOf({ slug: 'sales', targets: what(...texts), options: { ...NO_LOOK_OPTIONS, ...options }, open: null, index: INDEX });

const writePage = (tmp: TmpRoot): Promise<string> =>
  tmp.writeDesign('sales', {
    'artifact.json': ARTIFACT,
    'data.json': { ...definitionWith(), story: [{ id: 's1', text: 'First', parts: ['revenue'] }, { id: 's2', text: 'Second', parts: ['by-region', 'rows'] }] },
    'sources/sales.csv': SALES_CSV,
  });

describe('data look targets', () => {
  test('parsed: step:<n> and part:<id> are data targets; dashboard and story stay words the data look reads', () => {
    assert.deepEqual(parseDesignWhat('step:2'), { kind: 'data', what: { kind: 'step', step: 2 } });
    assert.deepEqual(parseDesignWhat('part:by-region'), { kind: 'data', what: { kind: 'part', id: 'by-region' } });
    assert.deepEqual(parseDesignWhat('dashboard'), { kind: 'screen', id: 'dashboard' });
    for (const bad of ['step:0', 'step:31', 'step:x', 'part:../x', 'part:By', 'part:']) assert.ok('error' in parseDesignWhat(bad), bad);
    assert.ok(!/[<>]/.test(JSON.stringify(parseDesignWhat('part:<script>'))));
  });

  test('resolved against the page: the default is the dashboard; story is each step; a step or part it lacks is refused', () => {
    assert.deepEqual(targets([]), { ok: true, what: [{ kind: 'dashboard' }], width: 1400 });
    assert.deepEqual(targets(['story', 'part:rows'], { width: 390 }), { ok: true, what: [{ kind: 'story' }, { kind: 'part', id: 'rows' }], width: 390 });
    assert.deepEqual(targets(['step:3']), { ok: false, message: dataViewsRefusal(2) });
    assert.deepEqual(targets(['home']), { ok: false, message: dataViewsRefusal(2) });
    assert.deepEqual(targets(['row:Plans']), { ok: false, message: dataViewsRefusal(2) });
    assert.match((targets(['part:ghost']) as { message: string }).message, /^This data page has no part ghost\. Its parts: part:revenue, part:by-region, part:rows\.$/);
    assert.equal(dataViewsRefusal(2), "Those aren't views of this data page. Use dashboard, story or step:1 to step:2.");
  });

  test('--width only 1400, 400 or 390; --size, --from, --element and --frames are refused', () => {
    for (const width of [1400, 400, 390]) assert.equal((targets(['dashboard'], { width }) as { width: number }).width, width);
    assert.deepEqual(targets(['dashboard'], { width: 1280 }), { ok: false, message: LOOK_DATA_WIDTH });
    assert.deepEqual(targets(['dashboard'], { from: 100 }), { ok: false, message: LOOK_DATA_OPTIONS });
    assert.deepEqual(targets(['dashboard'], { element: 'h1' }), { ok: false, message: LOOK_DATA_OPTIONS });
  });

  test('a data target on a page or a canvas is refused with its sentence', () => {
    const page = planDesignLook({ slug: 'p', design: { version: 1, kind: 'page', title: 'P', viewports: [], screens: [] } as never, targets: what('step:1'), options: NO_LOOK_OPTIONS, open: null });
    assert.deepEqual(page, { ok: false, message: '"step:1" is for a data page, and this is a page. Use page or open.' });
  });

  test('the design_look tool takes the data targets and widths', () => {
    assert.deepEqual(parseLookInput({ design: 'sales', what: ['story', 'part:by-region'], width: 390, scheme: 'dark' }), { ok: true, design: 'sales', what: ['story', 'part:by-region'], size: null, width: 390, from: null, element: null, frames: null, scheme: 'dark' });
    assert.equal(parseLookInput({ design: 'sales', what: ['part:../x'] }).ok, false);
  });

  test("the page's views, read from the adapter's parts", async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-look-');
    const dir = await writePage(tmp);
    const parts = await createDataCheckAdapter({ viewFile: null }).lookParts(dir, new AbortController().signal);
    assert.deepEqual(dataLookIndexOf(parts), INDEX);
  });
});

describe('runDataLook', () => {
  const look = async (dir: string, texts: string[], options: Partial<LookOptions>, browserPath: string | null) => {
    const data = createDataCheckAdapter({ viewFile: null });
    return runDataLook({
      dir,
      slug: 'sales',
      title: 'Sales',
      adapter: { renderTrusted: data.renderTrusted, lookParts: data.lookParts },
      targets: what(...texts),
      options: { ...NO_LOOK_OPTIONS, ...options },
      open: null,
      browserPath,
      probeSource: browserPath === null ? '' : await probeSource(),
      platform: process.platform,
      isRoot: process.getuid?.() === 0,
      now: () => new Date(),
    });
  };

  test('no browser: the C.3 sentence, and nothing written', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-look-');
    const dir = await writePage(tmp);
    await assert.rejects(look(dir, ['dashboard'], {}, null), (error: unknown) => error instanceof LookRefused && /^No browser found, so nothing can be pictured\. Run dc check sales --static/.test(error.message));
    assert.deepEqual((await readdir(dir)).sort(), ['artifact.json', 'data.json', 'sources']);
  });

  test('the dashboard on a phone, the story and a part beside the chat in dark: pictures at their device size, no check.json', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-data-look-');
    const dir = await writePage(tmp);
    const phone = await look(dir, [], { width: 390 }, browserPath);
    assert.equal(phone.what, 'data');
    assert.ok(phone.pictures.length >= 1);
    for (const picture of phone.pictures) {
      assert.equal((await readFile(picture.path)).readUInt32BE(16), 780, 'phone width at 2 device px');
      assert.match(picture.shows, /^dashboard, phone, 390 px/);
    }
    const dark = await look(dir, ['story', 'part:by-region'], { width: 400, scheme: 'dark' }, browserPath);
    assert.deepEqual([...new Set(dark.pictures.map((one) => one.target))], ['story', 'part:by-region']);
    assert.ok(dark.pictures.some((one) => one.shows.startsWith('story step 1, beside the chat, 400 px, dark')));
    assert.ok(dark.pictures.some((one) => one.shows.startsWith('story step 2, beside the chat, 400 px, dark')));
    for (const picture of dark.pictures) {
      assert.ok(picture.path.split(path.sep).includes('look'), picture.path);
      const bytes = await readFile(picture.path);
      assert.equal(bytes.readUInt32BE(16), 800);
      assert.ok(bytes.readUInt32BE(20) <= 1600);
    }
    const chamber = await readdir(path.join(dir, '.chamber'));
    assert.ok(!chamber.includes('check.json') && !chamber.includes('check'), chamber.join(','));
  });
});
