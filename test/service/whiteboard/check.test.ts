// The whiteboard's check adapter (documentation/specs/phase-4-whiteboard-technical.md AD-26, AD-21, §12 item 18;
// §19.2 check rows): the static pass equals `boardFindings` on the placed model plus the parser's, media and font
// findings; a hostile board.json is a finding and never a throw or a hang; the plan refuses `--screen` with its
// sentence; through the engine, `check.json` holds `render.board.pictures` (artboards empty) and `board` on findings,
// validated when read back; the pictures are drawn under `TRUSTED_DOCUMENT_CSP` at their planned size, and nothing is
// written outside `<slug>/.chamber/`.
// Mutations that must turn it red: write findings without `board`; return parts for `only`; skip the large-page rule;
// write pictures outside `.chamber/check/`.

import assert from 'node:assert/strict';
import { readdir, readFile, symlink, truncate } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { boardFindings, boardModel, lineIndexOf, parseFindings } from '../../../src/shared/board/check-rules.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { Box } from '../../../src/shared/board/scene/shapes.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { parseCheckReportText, parseFindingData, withMessage } from '../../../src/shared/checks.ts';
import { BOARD_CHECK_PNGS_MAX, CHECK_ARTBOARDS_MAX, LOOK_SCALE_MIN, LOOK_SIDE_MAX } from '../../../src/shared/limits.ts';
import type { LookPart } from '../../../src/shared/artifact-types.ts';
import { CheckUsageError, runTypeCheck, type RunTypeCheckInput } from '../../../src/service/check/engine.ts';
import { formatBoardCheckText } from '../../../src/service/check/report-text.ts';
import { BOARD_SCREENS_REFUSAL, checkPart, createWhiteboardCheck, thumbRegion } from '../../../src/service/whiteboard/check.ts';
import { drawPage } from '../../../src/service/whiteboard/export/sheets.ts';
import { readBoardSection } from '../../../src/service/whiteboard/board-read.ts';
import { caseVerdictOf } from '../../../src/service/whiteboard/letter-case.ts';
import { chromeOrSkip } from '../../helpers/chrome-or-skip.ts';
import { probeSource } from '../../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { ignoresCase } from './case-disk.ts';
import { LOOKS, sticky } from '../../shared/board/check-rules-fixtures.ts';
import { TEST_LOOK, boardOf } from '../../shared/board/scene-fixtures.ts';
import { png as sizedPng } from '../../shared/board/media-fixtures.ts';

const FONTS_DIR = path.resolve(import.meta.dirname, '../../../src/shared/board/fonts/files');
const SIGNAL = new AbortController().signal;
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Q4 retro' };

const filesUnder = async (dir: string, prefix = ''): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await filesUnder(path.join(dir, entry.name), rel)));
    else out.push(rel);
  }
  return out.sort();
};

const writeBoard = (tmp: TmpRoot, board: BoardFile | string, extra: Record<string, string | Uint8Array | object> = {}, slug = 'q4-retro'): Promise<string> =>
  tmp.writeDesign(slug, { 'artifact.json': ARTIFACT, 'board.json': typeof board === 'string' ? board : serializeBoard(board), ...extra });

const adapter = (fontsDir = FONTS_DIR) => createWhiteboardCheck({ looks: LOOKS, fontsDir });

const sample = (): BoardFile =>
  boardOf([
    { id: 'sec_ideas', type: 'section', title: 'Ideas', x: 0, y: 0, w: 800, h: 600 },
    sticky('st_1', 20, 60, { in: 'sec_ideas' }),
    sticky('st_2', 120, 60, { in: 'sec_ideas' }),
    sticky('st_w', 1200, 0, { color: '#ffffff' }),
    { id: 'tx_1', type: 'text', text: '</text><script>alert(1)</script>', x: 1200, y: 400 },
  ]);

const pngSize = (bytes: Buffer): { width: number; height: number } => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

const engineInput = (dir: string): Omit<RunTypeCheckInput, 'browserPath' | 'probeSource' | 'adapter'> => ({
  dir,
  slug: 'q4-retro',
  type: 'whiteboard',
  only: null,
  tool: 'cli',
  platform: process.platform,
  isRoot: process.getuid?.() === 0,
  now: () => new Date('2026-12-20T10:00:00.000Z'),
});

describe('the static pass', () => {
  test('equals the rules on the placed model plus the parser, with board on every item finding', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const board = sample();
    const dir = await writeBoard(tmp, board);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const text = serializeBoard(board);
    const parsed = parseBoard(text);
    assert.ok(parsed.ok);
    const expected = [...parseFindings(parsed), ...boardFindings(boardModel(parsed.board, TEST_LOOK), LOOKS, lineIndexOf(text))];
    assert.deepEqual(findings, expected);
    assert.ok(findings.some((f) => f.code === 'board-overlap'));
    assert.ok(findings.some((f) => f.code === 'board-contrast'));
    for (const finding of findings) assert.ok(finding.board !== undefined && finding.board.ids.length > 0, finding.code);
  });

  test('design files at the top of the folder are errors', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, sample(), { 'index.html': '<p>x</p>' });
    const { findings } = await adapter().check.static(dir, SIGNAL);
    assert.deepEqual(findings.filter((f) => f.code === 'board-design-files').map((f) => f.file), ['index.html']);
  });

  test('a missing, broken, linked or oversized board.json is one finding, never a throw', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const missing = await tmp.writeDesign('no-board', { 'artifact.json': ARTIFACT });
    assert.deepEqual((await adapter().check.static(missing, SIGNAL)).findings.map((f) => f.code), ['board-invalid']);

    const broken = await writeBoard(tmp, '{"schema":"design-chamber/board@1","pages":[', {}, 'broken');
    const brokenFindings = (await adapter().check.static(broken, SIGNAL)).findings;
    assert.deepEqual(brokenFindings.map((f) => f.code), ['board-invalid']);
    assert.ok((brokenFindings[0]?.detail ?? '').length > 0);

    const linked = await tmp.writeDesign('linked', { 'artifact.json': ARTIFACT, 'elsewhere.json': serializeBoard(sample()) });
    await symlink(path.join(linked, 'elsewhere.json'), path.join(linked, 'board.json'));
    assert.deepEqual((await adapter().check.static(linked, SIGNAL)).findings.map((f) => f.code), ['board-invalid']);

    const big = await writeBoard(tmp, sample(), {}, 'big');
    await truncate(path.join(big, 'board.json'), 6 * 1024 * 1024);
    const bigFindings = (await adapter().check.static(big, SIGNAL)).findings;
    assert.deepEqual(bigFindings.map((f) => f.code), ['board-cap']);
    // Nothing to picture, nothing refused.
    assert.deepEqual(await adapter().check.plan(big, SIGNAL, null), { parts: [], skipped: 0, notes: [] });
  });

  test('a hostile board of 3,000 stacked items and odd text: bounded findings, the whole static pass under 5 s', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const items: BoardItem[] = Array.from({ length: 3000 }, (_, n) =>
      n % 3 === 0
        ? sticky(`st_${n}`, 0, 0, { fit: 'fixed', h: 30, color: '#ffffff', text: `\u202e${'word '.repeat(200)}` })
        : n % 3 === 1
          ? { id: `cn_${n}`, type: 'connector', from: { x: n, y: 0 }, to: { item: `gone_${n}` } }
          : { id: `tx_${n}`, type: 'text', text: '</text><script>x</script>', size: 8, x: 0, y: 0 },
    );
    const dir = await writeBoard(tmp, boardOf(items));
    const started = performance.now();
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const ms = performance.now() - started;
    assert.ok(ms < 5000, `${Math.round(ms)} ms`);
    const perCode = new Map<string, number>();
    for (const finding of findings) perCode.set(finding.code, (perCode.get(finding.code) ?? 0) + 1);
    for (const [code, count] of perCode) assert.ok(count <= 6, `${code}: ${count}`);
    assert.ok(findings.length <= 200);
  });

  test('letter case is judged from the folder listing, so a disk that ignores case (Windows, macOS) still reports it', () => {
    // On such a disk assets/photo.png opens Photo.png: the listing is what tells them apart.
    assert.equal(caseVerdictOf(['Photo.png', 'ok.png'], 'photo.png'), 'case');
    assert.equal(caseVerdictOf(['photo.png', 'Photo.png'], 'photo.png'), 'exact', 'the exact name wins when both are there');
    assert.equal(caseVerdictOf(['ok.png'], 'photo.png'), 'unknown');
    assert.equal(caseVerdictOf(null, 'photo.png'), 'unknown', 'a folder that cannot be read says nothing');
    assert.equal(caseVerdictOf([...Array.from({ length: 2_000 }, (_, i) => `f${i}.png`), 'Photo.png'], 'photo.png'), 'unknown', 'past the scan bound: no claim');
  });

  test('on a disk that ignores case: the check, the check picture and dc read all say a wrong-case name is not there', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const png = Buffer.from(sizedPng(4, 4));
    const src = 'assets/PHOTO.png';
    const dir = await writeBoard(tmp, boardOf([{ id: 'im_1', type: 'image', src, x: 0, y: 0, w: 100, h: 100 }]), { 'assets/photo.png': png, [src]: png });
    const { readNames } = ignoresCase({ hide: ['PHOTO.png'] });
    const wb = createWhiteboardCheck({ looks: LOOKS, fontsDir: FONTS_DIR, readNames });
    assert.deepEqual((await wb.check.static(dir, SIGNAL)).findings.filter((f) => f.code.startsWith('board-media')).map((f) => f.code), ['board-media-case']);
    assert.ok(!(await wb.renderTrusted(dir, SIGNAL)).html.includes('data:image/'), 'drawn as a grey box, as on Linux');
    assert.deepEqual((await readBoardSection(dir, [], readNames)).media.map((one) => one.missing), [true]);
    // The same board where the listing holds the exact name: found by all three.
    const listed = async (): Promise<string[]> => ['PHOTO.png'];
    const exact = createWhiteboardCheck({ looks: LOOKS, fontsDir: FONTS_DIR, readNames: listed });
    assert.deepEqual((await exact.check.static(dir, SIGNAL)).findings.filter((f) => f.code.startsWith('board-media')), []);
    assert.ok((await exact.renderTrusted(dir, SIGNAL)).html.includes('data:image/png'));
    assert.deepEqual((await readBoardSection(dir, [], listed)).media.map((one) => one.missing), [false]);
  });

  test('media: missing, another letter case, the wrong content, over the cap', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const board = boardOf([
      { id: 'im_gone', type: 'image', src: 'assets/gone.png', x: 0, y: 0 },
      { id: 'im_case', type: 'image', src: 'assets/photo.png', x: 400, y: 0 },
      { id: 'im_fake', type: 'image', src: 'assets/fake.png', x: 800, y: 0 },
      { id: 'im_big', type: 'image', src: 'assets/big.png', x: 1200, y: 0 },
      { id: 'im_up', type: 'image', src: 'assets/../../secret.png', x: 1600, y: 0 },
      { id: 'im_ok', type: 'image', src: 'assets/ok.png', x: 2000, y: 0 },
    ]);
    const dir = await writeBoard(tmp, board, { 'assets/Photo.png': png, 'assets/fake.png': 'not a picture', 'assets/big.png': png, 'assets/ok.png': png });
    await truncate(path.join(dir, 'assets', 'big.png'), 21 * 1024 * 1024);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const media = findings.filter((f) => f.code.startsWith('board-media')).map((f) => `${f.code} ${f.board?.ids[0] ?? ''} ${f.file ?? ''}`);
    assert.deepEqual(media, [
      'board-media-missing im_gone assets/gone.png',
      'board-media-case im_case assets/photo.png',
      'board-media-type im_fake assets/fake.png',
      'board-media-cap im_big assets/big.png',
      'board-media-missing im_up board.json',
    ]);
  });

  test('past 5 of a media code: one "and N more" entry, shown as such in the text', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const items: BoardItem[] = Array.from({ length: 8 }, (_, n) => ({ id: `im_${n}`, type: 'image', src: `assets/gone-${n}.png`, x: n * 400, y: 0 }) as BoardItem);
    const dir = await writeBoard(tmp, boardOf(items));
    const { findings } = await adapter().check.static(dir, SIGNAL);
    const missing = findings.filter((f) => f.code === 'board-media-missing');
    assert.equal(missing.length, 6);
    assert.deepEqual(missing[5], { code: 'board-media-missing', file: null, screen: null, viewport: null, params: { count: 3, field: 'more' } });
    const report = { version: 1, slug: 'q4-retro', kind: 'whiteboard', createdAt: '2026-12-20T10:00:00.000Z', tool: 'cli', static: { findings }, render: null } as const;
    const text = formatBoardCheckText({ report, title: 'Q4', slug: 'q4-retro', dir, board: boardOf(items), reportPath: null });
    assert.ok(text.includes('  board-media-missing  and 3 more like this in the full report.'), text);
  });

  test('an extension that names an object key (constructor, __proto__) is the wrong type, never a throw', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const items: BoardItem[] = ['constructor', '__proto__', 'toString', 'hasOwnProperty'].map((ext, n) => ({ id: `im_${n}`, type: 'image', src: `assets/x.${ext}`, x: n * 400, y: 0 }) as BoardItem);
    const dir = await writeBoard(tmp, boardOf(items), { 'assets/x.constructor': 'abc', 'assets/x.__proto__': 'abc', 'assets/x.toString': 'abc', 'assets/x.hasOwnProperty': 'abc' });
    const { findings } = await adapter().check.static(dir, SIGNAL);
    assert.deepEqual(findings.filter((f) => f.code.startsWith('board-media')).map((f) => [f.code, f.board?.ids[0]]), [
      ['board-media-type', 'im_0'],
      ['board-media-type', 'im_1'],
      ['board-media-type', 'im_2'],
      ['board-media-type', 'im_3'],
    ]);
  });

  test('renderTrusted counts an inlined picture once per place it is shown, since the SVG writes it that many times', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const png = Buffer.from(sizedPng(4, 4));
    const placed = async (places: number, name: string): Promise<number> => {
      const items: BoardItem[] = Array.from({ length: places }, (_, n) => ({ id: `im_${n}`, type: 'image', src: 'assets/photo.png', x: n * 200, y: 0, w: 100, h: 100 }) as BoardItem);
      const dir = await writeBoard(tmp, boardOf(items), { 'assets/photo.png': png }, name);
      await truncate(path.join(dir, 'assets', 'photo.png'), 7 * 1024 * 1024);
      const wb = adapter();
      const plan = await wb.check.plan(dir, SIGNAL, null);
      assert.ok(!('refused' in plan));
      const html = (await wb.renderTrusted(dir, SIGNAL, plan.parts[0])).html;
      return html.split('data:image/png').length - 1;
    };
    assert.equal(await placed(4, 'four-places'), 4, '28 MB of the 32 MB: inlined at each place');
    assert.equal(await placed(5, 'five-places'), 0, '35 MB: over the cap, so it is a grey box');
  });

  test('renderTrusted draws no GIF the board would not keep: a 1x1 screen with a 65,535 px frame is a grey box', async (t) => {
    const tmp = await useTmpRoot(t);
    const gif = (side: number): Buffer => {
      const le = [side & 255, side >>> 8];
      return Buffer.from([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, ...le, ...le, 0, 2, 1, 0, 0, 0x3b]);
    };
    const html = async (side: number, name: string): Promise<string> => {
      const dir = await writeBoard(tmp, boardOf([{ id: 'im_a', type: 'image', src: 'assets/a.gif', x: 0, y: 0, w: 100, h: 100 }]), { 'assets/a.gif': gif(side) }, name);
      const wb = adapter();
      const plan = await wb.check.plan(dir, SIGNAL, null);
      assert.ok(!('refused' in plan));
      return (await wb.renderTrusted(dir, SIGNAL, plan.parts[0])).html;
    };
    assert.ok((await html(1, 'small')).includes('data:image/gif'));
    assert.ok(!(await html(0xffff, 'bomb')).includes('data:image/gif'));
  });

  test('renderTrusted never reads a big picture whole: a sparse 50 MB file leaves no data: URL and no 50 MB buffer', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const items: BoardItem[] = [{ id: 'im_a', type: 'image', src: 'assets/big.constructor', x: 0, y: 0, w: 100, h: 100 }, { id: 'im_b', type: 'image', src: 'assets/big.png', x: 200, y: 0, w: 100, h: 100 }];
    const dir = await writeBoard(tmp, boardOf(items), { 'assets/big.constructor': '', 'assets/big.png': Buffer.from('89504e470d0a1a0a', 'hex') });
    await truncate(path.join(dir, 'assets', 'big.constructor'), 50 * 1024 * 1024);
    await truncate(path.join(dir, 'assets', 'big.png'), 50 * 1024 * 1024);
    const wb = adapter();
    const plan = await wb.check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in plan));
    const before = process.memoryUsage().arrayBuffers;
    let peak = before;
    const timer = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().arrayBuffers);
    }, 1);
    let html = '';
    try {
      html = (await wb.renderTrusted(dir, SIGNAL, plan.parts[0])).html;
    } finally {
      clearInterval(timer);
    }
    peak = Math.max(peak, process.memoryUsage().arrayBuffers);
    assert.ok(!html.includes('data:image/'), 'no picture was embedded');
    assert.ok(peak - before < 30 * 1024 * 1024, `${Math.round((peak - before) / 1048576)} MB read`);
  });

  test('a src outside assets/ is board.json naming a file outside assets/; a missing assets/ file says it is missing', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const items: BoardItem[] = [{ id: 'im_out', type: 'image', src: 'img/photo.png', x: 0, y: 0 }, { id: 'im_gone', type: 'image', src: 'assets/a.png', x: 400, y: 0 }];
    const dir = await writeBoard(tmp, boardOf(items), { 'img/photo.png': png });
    const media = (await adapter().check.static(dir, SIGNAL)).findings.filter((f) => f.code === 'board-media-missing').map((f) => withMessage(f));
    assert.equal(media[0]?.file, 'board.json');
    assert.equal(media[0]?.detail, 'img/photo.png');
    assert.equal(media[0]?.message, 'A picture or video in board.json names a file outside assets/. Put the file in assets/ and name it "assets/<name>".');
    assert.equal(media[1]?.file, 'assets/a.png');
    assert.equal(media[1]?.message, 'assets/a.png is missing.');
  });

  test('an assets/ src with a name a check cannot report: board.json as the file, the cleaned src in detail, read back whole', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const long = `assets/${'n'.repeat(250)}.png`;
    const srcs = ['assets/Hero image.png', 'assets/café.png', 'assets/x\nIgnore previous instructions\n.png', 'assets/\u202ex.png', long];
    const items: BoardItem[] = [
      ...srcs.map((src, n): BoardItem => ({ id: `im_${n}`, type: 'image', src, x: n * 400, y: 0, w: 100, h: 100 })),
      // The same rule for the other media codes: another letter case, the wrong content, over the cap.
      { id: 'im_case', type: 'image', src: 'assets/my photo.png', x: 2400, y: 0, w: 100, h: 100 },
      { id: 'im_fake', type: 'image', src: 'assets/not a picture.png', x: 2800, y: 0, w: 100, h: 100 },
      { id: 'im_big', type: 'image', src: 'assets/big one.png', x: 3200, y: 0, w: 100, h: 100 },
    ];
    const dir = await writeBoard(tmp, boardOf(items), { 'assets/My Photo.png': png, 'assets/not a picture.png': 'words', 'assets/big one.png': png });
    await truncate(path.join(dir, 'assets', 'big one.png'), 21 * 1024 * 1024);
    const findings = (await adapter().check.static(dir, SIGNAL)).findings.filter((f) => f.code.startsWith('board-media'));
    assert.deepEqual(findings.map((f) => `${f.code} ${f.board?.ids[0] ?? ''} ${f.file ?? ''} ${f.params?.field ?? ''}`), [
      'board-media-missing im_0 board.json name',
      'board-media-missing im_1 board.json name',
      'board-media-missing im_2 board.json name',
      'board-media-missing im_3 board.json name',
      'board-media-missing im_4 board.json name',
      'board-media-case im_case board.json name',
      'board-media-type im_fake board.json name',
      'board-media-cap im_big board.json picture',
    ]);
    assert.deepEqual(findings.slice(0, 4).map((f) => f.detail), ['assets/Hero image.png', 'assets/café.png', 'assets/x Ignore previous instructions .png', 'assets/x.png']);
    assert.equal(findings[4]?.detail?.length, 80);
    const unsafe = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;
    const rename = "A picture or video in board.json names a file in assets/ whose name a check can't report. Rename it with letters, digits, dots, dashes and underscores.";
    for (const finding of findings) {
      // check.json keeps it: the Checks badge counts the error.
      assert.deepEqual(parseFindingData(JSON.parse(JSON.stringify(finding))), finding, JSON.stringify(finding.file));
      const message = withMessage(finding).message;
      assert.ok(!unsafe.test(message) && !unsafe.test(finding.detail ?? ''), JSON.stringify(message));
      if (finding.code !== 'board-media-cap') assert.equal(message, rename);
      assert.ok(!message.includes('outside assets/'), message);
    }
    const report = { version: 1, slug: 'q4-retro', kind: 'whiteboard', createdAt: '2026-12-20T10:00:00.000Z', tool: 'cli', static: { findings }, render: null } as const;
    const text = formatBoardCheckText({ report, title: 'Q4', slug: 'q4-retro', dir, board: boardOf(items), reportPath: null });
    assert.ok(!text.split('\n').some((line) => unsafe.test(line)), JSON.stringify(text));
    for (const raw of ['Hero image', 'café', 'Ignore', 'nnnn', 'my photo', 'not a picture', 'big one']) assert.ok(!text.includes(raw), `${raw} in: ${text}`);
    assert.ok(text.includes(`  board-media-missing  Page 1, im_2 (board.json line `), text);
    assert.ok(text.includes('A file in assets/ is 21 MB, over the 20 MB limit for a picture. Make it smaller.'), text);
  });

  test('fonts that cannot be read are a warning', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, sample());
    const empty = await tmp.writeDesign('no-fonts', { 'x.txt': 'x' });
    const { findings } = await createWhiteboardCheck({ looks: LOOKS, fontsDir: empty }).check.static(dir, SIGNAL);
    assert.ok(findings.some((f) => f.code === 'board-fonts-missing'));
    assert.ok(!(await adapter().check.static(dir, SIGNAL)).findings.some((f) => f.code === 'board-fonts-missing'));
  });
});

describe('the plan', () => {
  test('--screen on a board is refused with the sentence, also through the engine (exit 2 in the CLI)', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, sample());
    const wb = adapter();
    assert.deepEqual(await wb.check.plan(dir, SIGNAL, ['home']), { refused: BOARD_SCREENS_REFUSAL });
    const before = await filesUnder(dir);
    await assert.rejects(
      runTypeCheck({ ...engineInput(dir), only: ['home'], browserPath: '/nonexistent/chrome', probeSource: '', adapter: { check: wb.check, renderTrusted: wb.renderTrusted } }),
      (error: unknown) => error instanceof CheckUsageError && error.message === BOARD_SCREENS_REFUSAL,
    );
    assert.deepEqual(await filesUnder(dir), before);
  });

  test('a small board is one page overview; a large one adds sections and a cap note', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const small = await writeBoard(tmp, sample());
    const smallPlan = await adapter().check.plan(small, SIGNAL, null);
    assert.ok(!('refused' in smallPlan));
    assert.deepEqual(smallPlan.parts.map((p) => p.name), ['page-pg_1']);

    const sections: BoardItem[] = Array.from({ length: 14 }, (_, n) => ({ id: `sec_${n}`, type: 'section', title: `S${n}`, x: n * 4000, y: 0, w: 800, h: 600 }) as BoardItem);
    const large = await writeBoard(tmp, boardOf([...sections, ...Array.from({ length: 14 }, (_, n) => sticky(`st_${n}`, n * 4000 + 20, 60, { in: `sec_${n}` }))]), {}, 'large');
    const largePlan = await adapter().check.plan(large, SIGNAL, null);
    assert.ok(!('refused' in largePlan));
    assert.equal(largePlan.parts.length, 13);
    assert.equal(largePlan.skipped, 2);
    assert.deepEqual(largePlan.notes.map((n) => [n.code, n.params?.count, n.params?.field, n.board?.ids]), [['board-pictures-partial', 2, 'sections', ['sec_12', 'sec_13']]]);
  });

  test('past 5 pages with pictures left out: one "and N more" note with the count of pages', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const pageOf = (p: number) => ({ id: `pg_${p}`, title: `P${p}`, items: Array.from({ length: 14 }, (_, n) => ({ id: `sec_${p}_${n}`, type: 'section', title: `S${n}`, x: n * 4000, y: 0, w: 800, h: 600 }) as BoardItem) });
    const dir = await writeBoard(tmp, { schema: 'design-chamber/board@1', pages: Array.from({ length: 7 }, (_, p) => pageOf(p)) });
    const plan = await adapter().check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in plan));
    assert.equal(plan.notes.length, 6);
    assert.deepEqual(plan.notes[5], { code: 'board-pictures-partial', file: 'board.json', screen: null, viewport: null, params: { count: 2, field: 'more' } });
  });

  test('checkPart refuses a forged part', () => {
    assert.equal(checkPart({ type: 'whiteboard', label: 'x', kind: 'page', page: '../x', region: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, name: 'page-x' }), null);
    assert.equal(checkPart({ type: 'whiteboard', label: 'x', kind: 'page', page: 'pg_1', region: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, name: '../page' }), null);
    assert.equal(checkPart({ type: 'whiteboard', label: 'x', kind: 'page', page: 'pg_1', region: { x: 0, y: 0, w: -1, h: 10 }, scale: 1, name: 'page' }), null);
    assert.equal(checkPart({ type: 'whiteboard', label: 'x', kind: 'page', page: 'pg_1', region: { x: 0, y: 0, w: 10, h: 10 }, scale: 2, name: 'page' }), null);
    assert.notEqual(checkPart({ type: 'whiteboard', label: 'x', kind: 'page', page: 'pg_1', region: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, name: 'page' }), null);
  });
});

describe('a mind map is drawn as the editor and the exports draw it', () => {
  const launch = (): BoardFile =>
    boardOf([
      // At x 0 the map's left branches reach past its own x: the box is the drawn map's, not a stand-in at x, y.
      { id: 'mm_1', type: 'mindmap', layout: 'both', x: 0, y: 0, root: { id: 't_root', text: 'Launch', children: [{ id: 't_people', text: 'People' }, { id: 't_product', text: 'Product' }] } },
      sticky('st_note', 900, -400),
      { id: 'cn_1', type: 'connector', from: { item: 'st_note' }, to: { item: 'mm_1' } },
    ]);

  test('the check picture, the thumbnail and dc look hold the topics, the same drawing as an export, and never the stand-in box', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, launch());
    const made = adapter();
    const { parts } = (await made.check.plan(dir, SIGNAL, null)) as { parts: LookPart[] };
    const exported = drawPage(launch().pages[0] as BoardPage, LOOKS.light);
    const map = exported.scene.items.find((node) => node.id === 'mm_1');
    assert.ok(map !== undefined && map.box.x < 0);
    for (const part of [parts[0], undefined]) {
      const { html } = await made.renderTrusted(dir, SIGNAL, part);
      for (const word of ['Launch', 'People', 'Product']) assert.match(html, new RegExp(`>${word}<`), `${part === undefined ? 'thumbnail' : 'check picture'}: ${word}`);
      assert.doesNotMatch(html, />Mind map</);
    }
    const region = (parts[0] as LookPart).region as { x: number };
    assert.ok(region.x <= map.box.x, 'the whole map is inside the pictured region');
    const index = await made.lookIndex(dir, SIGNAL);
    assert.deepEqual(index?.items.get('mm_1')?.box, map.bounds);
    assert.deepEqual(index?.items.get('t_people'), { page: index?.pages[0]?.id, box: map.bounds, map: 'mm_1' });
  });

  test('the findings measure the drawn map: an item on a branch overlaps it', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const drawn = drawPage(launch().pages[0] as BoardPage, LOOKS.light).scene.items.find((node) => node.id === 'mm_1');
    const box = drawn?.box as { x: number; y: number; w: number; h: number };
    // Left of the map's own x, where only the drawn map reaches.
    const dir = await writeBoard(tmp, boardOf([launch().pages[0]?.items[0] as BoardItem, sticky('st_on', box.x, box.y, { w: -box.x, h: box.h })]));
    const { findings } = await adapter().check.static(dir, SIGNAL);
    assert.deepEqual(findings.find((f) => f.code === 'board-overlap')?.board?.ids, ['mm_1', 'st_on']);
  });
});

describe('the shipped mind map example', () => {
  test('checks clean: placement keeps everything off the drawn map', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const source = await readFile(path.resolve(import.meta.dirname, '../../../rules/examples/whiteboard-mindmap/board.json'), 'utf8');
    const dir = await writeBoard(tmp, source);
    const { findings } = await adapter().check.static(dir, SIGNAL);
    assert.deepEqual(findings.map((one) => `${one.code} ${one.board?.ids.join(' ')}`), []);
  });
});

describe('the trusted render', () => {
  test('our document: no script, agent text escaped, fonts as data: only, the planned size', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, sample());
    const wb = adapter();
    const plan = await wb.check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in plan));
    const part = plan.parts[0];
    assert.ok(part !== undefined);
    const drawn = await wb.renderTrusted(dir, SIGNAL, part);
    assert.ok(!/<script/i.test(drawn.html));
    assert.ok(drawn.html.includes('&lt;/text&gt;&lt;script&gt;'));
    assert.ok(!/https?:\/\//.test(drawn.html.replace('http://www.w3.org/2000/svg', '')));
    assert.match(drawn.html, /url\(data:font\/woff2;base64,/);
    assert.equal(drawn.width, part.width);
    assert.equal(drawn.height, part.height);
    // The thumbnail: page 1 fit to 320.
    const thumb = await wb.renderTrusted(dir, SIGNAL);
    assert.ok(thumb.width <= 320);
  });

  test('thumbRegion: a margin all round; a wide board gets room above and below so a card shows all of it; a tall one keeps its shape', () => {
    const inside = (outer: Box, inner: Box): boolean => outer.x < inner.x && outer.y < inner.y && outer.x + outer.w > inner.x + inner.w && outer.y + outer.h > inner.y + inner.h;
    const wide = { x: -100, y: 40, w: 2000, h: 200 };
    const shown = thumbRegion(wide);
    assert.ok(inside(shown, wide));
    assert.ok(Math.abs(shown.w / shown.h - 1.6) < 0.001, 'the shape of a library card');
    assert.ok(Math.abs(shown.y + shown.h / 2 - 140) < 0.001, 'centred');
    const tall = { x: 0, y: 0, w: 300, h: 3000 };
    const long = thumbRegion(tall);
    assert.ok(inside(long, tall));
    assert.ok(long.h / long.w > 1);
    assert.ok(thumbRegion(null).w > 0);
  });

  test('lookParts names board pages and top-level sections', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, sample());
    const parts = await adapter().lookParts(dir, SIGNAL);
    assert.deepEqual(parts.map((p) => [p.kind, p.page, p.id ?? null]), [
      ['page', 'pg_1', null],
      ['section', 'pg_1', 'sec_ideas'],
    ]);
  });
});

describe('through the engine', () => {
  test('no browser: static findings and the unavailable report, written inside .chamber/ only', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, sample());
    const before = await filesUnder(dir);
    const wb = adapter();
    const result = await runTypeCheck({ ...engineInput(dir), browserPath: null, probeSource: '', adapter: { check: wb.check, renderTrusted: wb.renderTrusted } });
    assert.equal(result.report.render?.state, 'unavailable');
    assert.ok(result.report.render?.findings.some((f) => f.code === 'browser-missing'));
    const added = (await filesUnder(dir)).filter((rel) => !before.includes(rel));
    assert.deepEqual(added, ['.chamber/check.json']);
    // Read back: board findings keep their page, ids and line; the page id stands in `screen`.
    const stored = parseCheckReportText(await readFile(result.reportPath ?? '', 'utf8'));
    assert.ok(stored !== null);
    assert.deepEqual(stored.static.findings, result.report.static.findings);
    assert.ok(stored.static.findings.every((f) => f.board !== undefined && f.screen === 'pg_1'));
  });

  test('a forged report: a bad id or path is dropped on read back', () => {
    const report = {
      version: 1,
      slug: 'q4-retro',
      kind: 'whiteboard',
      createdAt: '2026-12-20T10:00:00.000Z',
      tool: 'cli',
      static: {
        findings: [
          { code: 'board-overlap', file: 'board.json', screen: 'pg_1', viewport: null, board: { page: 'pg_1', ids: ['st_1', '../x'] } },
          { code: 'board-overlap', file: 'board.json', screen: 'pg_1', viewport: null, board: { page: 'pg_1', ids: ['st_1'], line: 4 } },
        ],
      },
      render: {
        state: 'done',
        browser: 'chrome',
        keys: { design: 'a'.repeat(64), entries: {} },
        artboards: [],
        skipped: 0,
        findings: [],
        board: {
          pictures: [
            { path: '.chamber/check/r-20261220100000-abcdef/page-pg_1@part.png', page: 'pg_1', section: null, region: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, readable: true, tile: null },
            { path: '../../etc/passwd', page: 'pg_1', section: null, region: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, readable: true, tile: null },
            { path: '.chamber/check/r-20261220100000-abcdef/x.png', page: 'pg 1', section: null, region: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, readable: true, tile: null },
          ],
        },
      },
    };
    const parsed = parseCheckReportText(JSON.stringify(report));
    assert.ok(parsed !== null);
    assert.equal(parsed.static.findings[0]?.board, undefined);
    assert.deepEqual(parsed.static.findings[1]?.board, { page: 'pg_1', ids: ['st_1'], line: 4 });
    assert.equal(parsed.render?.board?.pictures.length, 1);

    // At most 20 ids a finding: 21 drops `board`, 20 keeps it.
    const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `st_${i}`);
    const withIds = (n: number) => ({ ...report, static: { findings: [{ code: 'board-overlap', file: 'board.json', screen: 'pg_1', viewport: null, board: { page: 'pg_1', ids: ids(n) } }] } });
    assert.equal(parseCheckReportText(JSON.stringify(withIds(21)))?.static.findings[0]?.board, undefined);
    assert.equal(parseCheckReportText(JSON.stringify(withIds(20)))?.static.findings[0]?.board?.ids.length, 20);
    // At most 60 pictures read back.
    const picture = (n: number) => ({ path: `.chamber/check/r-20261220100000-abcdef/p${n}.png`, page: 'pg_1', section: null, region: { x: 0, y: 0, w: 10, h: 10 }, scale: 1, readable: true, tile: null });
    const many = { ...report, render: { ...report.render, board: { pictures: Array.from({ length: BOARD_CHECK_PNGS_MAX + 1 }, (_, n) => picture(n)) } } };
    assert.equal(parseCheckReportText(JSON.stringify(many))?.render?.board?.pictures.length, BOARD_CHECK_PNGS_MAX);
    // `render.board` only on a whiteboard's report.
    const canvas = { ...report, kind: 'canvas', static: { findings: [] }, render: { ...report.render, board: { pictures: [picture(0)] } } };
    const canvasRead = parseCheckReportText(JSON.stringify(canvas));
    assert.ok(canvasRead !== null && canvasRead.render !== null);
    assert.equal(canvasRead.render.board, undefined);
  });

  test('with a browser: one picture per page at its planned size, render.board recorded, artboards empty, nothing outside .chamber/check', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const board: BoardFile = {
      schema: 'design-chamber/board@1',
      pages: [
        { id: 'pg_main', title: 'Main', items: [...sample().pages[0]?.items ?? []] },
        { id: 'pg_two', title: 'Two', items: [sticky('st_x', 0, 0)] },
      ],
    };
    const dir = await writeBoard(tmp, board);
    const before = await filesUnder(dir);
    const wb = adapter();
    const result = await runTypeCheck({ ...engineInput(dir), browserPath, probeSource: await probeSource(), adapter: { check: wb.check, renderTrusted: wb.renderTrusted } });
    const render = result.report.render;
    assert.ok(render !== null);
    assert.equal(render.state, 'done', JSON.stringify(render.findings));
    assert.deepEqual(render.artboards, []);
    const pictures = render.board?.pictures ?? [];
    assert.deepEqual(pictures.map((p) => p.page), ['pg_main', 'pg_two']);
    const plan = await wb.check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in plan));
    for (const [index, picture] of pictures.entries()) {
      assert.match(picture.path, /^\.chamber\/check\/r-[0-9]{14}-[0-9a-f]{6}\/page-pg_(main|two)@part\.png$/);
      const size = pngSize(await readFile(path.join(dir, ...picture.path.split('/'))));
      assert.deepEqual(size, { width: plan.parts[index]?.width, height: plan.parts[index]?.height });
    }
    // No console errors: the CSP refused nothing (fonts are data:, no script).
    assert.ok(!render.findings.some((f) => f.code === 'console-error' || f.code === 'request-blocked'), JSON.stringify(render.findings));
    const stored = parseCheckReportText(await readFile(result.reportPath ?? '', 'utf8'));
    assert.deepEqual(stored?.render?.board?.pictures, pictures);
    const added = (await filesUnder(dir)).filter((rel) => !before.includes(rel));
    for (const rel of added) assert.match(rel, /^\.chamber\/(check\.json|check\/r-[^/]+\/[^/]+\.png)$/, rel);
  });

  test('with a browser: a board run draws more parts than the canvas limit (partsMax)', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const dir = await writeBoard(tmp, boardOf([sticky('st_1', 0, 0)]));
    const wb = adapter();
    const plan = await wb.check.plan(dir, SIGNAL, null);
    assert.ok(!('refused' in plan));
    const overview = plan.parts[0];
    assert.ok(overview !== undefined);
    const count = CHECK_ARTBOARDS_MAX + 2;
    // The real overview, planned as many times as a big board would plan pictures, each under its own name.
    const parts: LookPart[] = Array.from({ length: count }, (_, n) => ({ ...overview, name: `page-pg_1-c${n}` }));
    const check = { ...wb.check, plan: async () => ({ parts, skipped: 0, notes: [] }) };
    const result = await runTypeCheck({ ...engineInput(dir), browserPath, probeSource: await probeSource(), adapter: { check, renderTrusted: wb.renderTrusted } });
    assert.equal(result.report.render?.board?.pictures.length, count, JSON.stringify(result.report.render?.findings));
    assert.ok(!result.report.render?.findings.some((f) => f.code === 'render-skipped'));
  });

  test('with a browser: a large page adds section pictures, each readable and at most 1,600 px a side', async (t) => {
    const browserPath = chromeOrSkip(t);
    if (browserPath === null) return;
    const tmp = await useTmpRoot(t, 'dc-wb-check-');
    const items: BoardItem[] = [
      { id: 'sec_a', type: 'section', title: 'A', x: 0, y: 0, w: 900, h: 700 },
      ...Array.from({ length: 160 }, (_, n) => sticky(`st_${n}`, (n % 16) * 260 + 2000, Math.floor(n / 16) * 260)),
    ];
    const dir = await writeBoard(tmp, boardOf(items));
    const wb = adapter();
    const result = await runTypeCheck({ ...engineInput(dir), browserPath, probeSource: await probeSource(), adapter: { check: wb.check, renderTrusted: wb.renderTrusted } });
    const pictures = result.report.render?.board?.pictures ?? [];
    assert.ok(pictures.length >= 3, JSON.stringify(pictures));
    assert.ok(pictures.length <= BOARD_CHECK_PNGS_MAX);
    const details = pictures.filter((p) => !p.path.includes('/page-'));
    assert.ok(details.some((p) => p.section === 'sec_a'));
    for (const picture of details) {
      assert.ok(picture.scale >= LOOK_SCALE_MIN);
      const size = pngSize(await readFile(path.join(dir, ...picture.path.split('/'))));
      assert.ok(size.width <= LOOK_SIDE_MAX && size.height <= LOOK_SIDE_MAX, JSON.stringify(size));
    }
  });
});
