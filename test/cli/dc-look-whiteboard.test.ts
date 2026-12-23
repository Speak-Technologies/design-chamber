// `dc look <whiteboard> <target>` in a real browser (documentation/specs/phase-4-whiteboard-technical.md AD-26,
// playbook PB-4a): page, section, item, items and region targets and --scheme dark write pictures under
// `.chamber/look/<run>/` at scale 0.5 or more and at most 1,600 px a side; check.json is never written and the
// folder holds nothing else new. The CLI can only dispatch a whiteboard once the type ships (the adapter is
// registered with the release), so the run goes through `runBoardLook` and the CLI's text functions directly, the
// same calls `lookDesign` makes. Skipped when no Chrome is found.
// Mutations that must turn it red: draw below half size; save outside `.chamber/look/`; ignore --scheme dark.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { formatLookText, lookExitCode, lookJsonOutput } from '../../src/service/check/report-text.ts';
import { runBoardLook } from '../../src/service/look/board-run.ts';
import { NO_LOOK_OPTIONS, parseDesignWhat, type DesignWhat, type LookOptions } from '../../src/service/look/targets.ts';
import { createBoardRender } from '../../src/service/whiteboard/render.ts';
import { createWhiteboardCheck } from '../../src/service/whiteboard/check.ts';
import { LOOK_SCALE_MIN, LOOK_SIDE_MAX } from '../../src/shared/limits.ts';
import { chromeOrSkip } from '../helpers/chrome-or-skip.ts';
import { probeSource } from '../helpers/probe-source.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';
import { LOOKS, sticky } from '../shared/board/check-rules-fixtures.ts';

const FONTS_DIR = path.resolve(import.meta.dirname, '../../src/shared/board/fonts/files');
const pngSize = (bytes: Buffer): { width: number; height: number } => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_main',
      title: 'Main',
      items: [
        { id: 'sec_a', type: 'section', title: 'Went well', x: 0, y: 0, w: 1000, h: 700 },
        sticky('st_1', 40, 80, { in: 'sec_a' }),
        sticky('st_2', 300, 80, { in: 'sec_a' }),
        { id: 'sec_wide', type: 'section', title: 'Wide', x: 1400, y: 0, w: 7000, h: 700 },
        sticky('st_w', 1500, 80, { in: 'sec_wide' }),
      ],
    },
  ],
};

const setup = async (t: TestContext) => {
  const browserPath = chromeOrSkip(t);
  if (browserPath === null) return null;
  const tmp = await useTmpRoot(t);
  const dir = tmp.at('retro');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Q4 retro' }));
  await writeFile(path.join(dir, 'board.json'), JSON.stringify(BOARD));
  const wb = createWhiteboardCheck({ looks: LOOKS, fontsDir: FONTS_DIR });
  const source = await probeSource();
  const look = (what: string[], options: Partial<LookOptions> = {}) =>
    runBoardLook({
      dir,
      slug: 'retro',
      title: 'Q4 retro',
      adapter: { renderTrusted: createBoardRender(wb), lookIndex: wb.lookIndex },
      targets: what.map((text): DesignWhat => {
        const parsed = parseDesignWhat(text);
        if ('error' in parsed) throw new Error(parsed.error);
        return parsed;
      }),
      options: { ...NO_LOOK_OPTIONS, ...options },
      open: null,
      browserPath,
      probeSource: source,
      platform: process.platform,
      isRoot: process.getuid?.() === 0,
      now: () => new Date(),
    });
  return { dir, look };
};

test('section, item, items and region pictures: the size of the region at the scale the plan chose, within 1,600 px', { timeout: 120_000 }, async (t) => {
  const rig = await setup(t);
  if (rig === null) return;
  const result = await rig.look(['section:sec_a', 'item:st_1', 'items:st_1,st_2', 'region:pg_main:0,0,640,480']);
  assert.equal(result.pictures.length, 4);
  const sizes = await Promise.all(result.pictures.map(async (picture) => pngSize(await readFile(picture.path))));
  // the section's box plus 40 a side and the region as asked are exact; an item is its drawn bounds (its shadow included,
  // a few units past the 200 box) plus 200 a side, and two stickies are the box around both plus 200
  assert.deepEqual(sizes[0], { width: 1080, height: 780 });
  assert.deepEqual(sizes[3], { width: 640, height: 480 });
  const near = (actual: number, expected: number): boolean => Math.abs(actual - expected) <= 12;
  assert.ok(near(sizes[1]?.width ?? 0, 600) && near(sizes[1]?.height ?? 0, 600), JSON.stringify(sizes[1]));
  assert.ok(near(sizes[2]?.width ?? 0, 860) && near(sizes[2]?.height ?? 0, 600), JSON.stringify(sizes[2]));
  const text = formatLookText(result);
  assert.ok(text.includes('(whiteboard)') && text.includes('Open each picture:'));
  assert.equal(lookExitCode(result), 0);
  assert.equal(JSON.parse(lookJsonOutput(result)).pictures.length, 4);
  assert.ok(!(await readdir(rig.dir)).includes('check.json'));
  assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).sort(), ['look']);
});

test('a wide section is tiles at half size or more, none past 1,600 px, and the note says nothing when all are drawn', { timeout: 120_000 }, async (t) => {
  const rig = await setup(t);
  if (rig === null) return;
  const result = await rig.look(['section:sec_wide']);
  assert.ok(result.pictures.length >= 2 && result.pictures.length <= 6, `${result.pictures.length}`);
  for (const picture of result.pictures) {
    const { width, height } = pngSize(await readFile(picture.path));
    assert.ok(width <= LOOK_SIDE_MAX && height <= LOOK_SIDE_MAX, `${width}x${height}`);
    assert.ok(width >= 1 && height >= 1);
  }
  // 7,080 units across at half size is 3,540 px: three tiles of the same size, 1,180 px each
  assert.equal(result.pictures.length, 3);
  const widths = await Promise.all(result.pictures.map(async (picture) => pngSize(await readFile(picture.path)).width));
  assert.deepEqual(widths, [1180, 1180, 1180]);
  assert.ok(LOOK_SCALE_MIN === 0.5);
  assert.deepEqual(result.notes, []);
});

test('--scheme dark draws the same region with the dark palette: a different picture of the same size', { timeout: 120_000 }, async (t) => {
  const rig = await setup(t);
  if (rig === null) return;
  const light = await rig.look(['section:sec_a']);
  const dark = await rig.look(['section:sec_a'], { scheme: 'dark' });
  const lightBytes = await readFile(light.pictures[0]?.path ?? '');
  const darkBytes = await readFile(dark.pictures[0]?.path ?? '');
  assert.deepEqual(pngSize(lightBytes), pngSize(darkBytes));
  assert.ok(!lightBytes.equals(darkBytes), 'dark is not the light picture');
  assert.ok(path.basename(dark.pictures[0]?.path ?? '').includes('dark'));
});
