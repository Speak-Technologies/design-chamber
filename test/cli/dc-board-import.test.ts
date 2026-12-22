// `dc board <whiteboard> import <file>` (W9): the one `dc` command that writes a board. Run as the agent runs it, on a
// scratch designs root. It adds and never moves or deletes; a refusal is one sentence and leaves board.json byte for
// byte; a board saved between the read and the write is never overwritten.
// Mutations that must turn it red: write without comparing the hash; skip saving where unplaced items already show.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { parseArgs } from '../../src/service/check/report-text.ts';
import { replaceFileIfHashUnchanged } from '../../src/service/paths.ts';
import { BOARD_BUSY_MESSAGE } from '../../src/service/whiteboard/board-store.ts';
import { BOARD_IMPORT_CHANGED_MESSAGE, BOARD_IMPORT_NEWER_MESSAGE, importIntoBoard } from '../../src/service/whiteboard/board-import.ts';
import { parseBoard } from '../../src/shared/board/parse.ts';
import { placeMissing } from '../../src/shared/board/placement.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../src/shared/board/schema.ts';
import { useTmpRoot, type TmpRoot } from '../helpers/tmp-root.ts';

const CLI = path.resolve(import.meta.dirname, '..', '..', 'src', 'cli', 'dc.ts');
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Orders' };
const FLOW = `flowchart TD
  order([Order received]) --> pay{Payment result}
  pay -->|approved| ship[Create shipment]
  pay -->|declined| mail[Email the customer]
  pay -->|gateway error| wait[Wait, then retry]
  wait --> left{Tries left?}
  left -->|yes| pay
  left -->|no| alert[Page the on-call engineer]
`;

const dc = (tmp: TmpRoot, args: string[]): { code: number | null; out: string; err: string } => {
  const result = spawnSync(process.execPath, [CLI, '--root', tmp.root, ...args], { encoding: 'utf8', timeout: 60_000, cwd: tmp.root, env: { ...process.env, DC_SETTINGS_PATH: tmp.at('.no-settings.json') } });
  return { code: result.status, out: result.stdout, err: result.stderr };
};

const boardOf = async (tmp: TmpRoot, slug = 'orders'): Promise<BoardFile> => {
  const parsed = parseBoard(await tmp.read(`${slug}/board.json`));
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.fatal.message);
  return parsed.board;
};

/** Where the board shows each item of a page: its own place, else the one placement gives it. */
const shown = (page: BoardPage): Map<string, string> => {
  const placed = placeMissing(page);
  return new Map(
    page.items.map((item) => {
      const box = placed.get(item.id);
      return [item.id, `${String(item.x ?? box?.x)},${String(item.y ?? box?.y)}`];
    }),
  );
};

/** A board the user never opened: a positioned note, an unplaced section with stickies, a key this build doesn't know. */
const EXISTING = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_main',
      title: 'Page 1',
      items: [
        { id: 'note', type: 'sticky', text: 'Keep me', x: 40, y: 40, w: 200, h: 200, later: { kept: true } },
        { id: 'ideas', type: 'section', title: 'Ideas' },
        { id: 'st_1', type: 'sticky', text: 'One', in: 'ideas' },
        { id: 'st_2', type: 'sticky', text: 'Two', in: 'ideas', lock: true },
        { id: 'loose', type: 'shape', shape: 'rect', text: 'Loose' },
      ],
    },
    { id: 'pg_two', title: 'Second page', items: [] },
  ],
};

describe('dc board import arguments', () => {
  test('both orders and --page; --section is refused; a board called import still reads', () => {
    const wanted = { kind: 'board', root: null, target: 'q4', action: 'import', page: null, section: null, items: [], file: 'a.mmd' };
    assert.equal(JSON.stringify(parseArgs(['board', 'q4', 'import', 'a.mmd'])), JSON.stringify(wanted));
    assert.equal(JSON.stringify(parseArgs(['board', 'import', 'q4', 'a.mmd'])), JSON.stringify(wanted));
    const paged = parseArgs(['board', 'q4', 'import', 'a.mmd', '--page', 'pg_two']);
    assert.ok(paged.kind === 'board' && paged.page === 'pg_two');
    assert.equal(parseArgs(['board', 'q4', 'import']).kind, 'error');
    assert.equal(parseArgs(['board', 'q4', 'import', 'a', 'b']).kind, 'error');
    assert.equal(parseArgs(['board', 'q4', 'import', 'a.mmd', '--item', 'x']).kind, 'error');
    const read = parseArgs(['board', 'import', 'outline']);
    assert.ok(read.kind === 'board' && read.action === 'outline' && read.target === 'import');
  });
});

describe('dc board import', () => {
  test('a new board (artifact.json only) gets the flow, with every branch', async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.write('orders/artifact.json', ARTIFACT);
    await tmp.write('flow.mmd', FLOW);
    const run = dc(tmp, ['board', 'orders', 'import', 'flow.mmd']);
    assert.equal(run.code, 0, run.err);
    assert.equal(run.out, 'Added 7 shapes, 7 links to page "Page 1" of orders. Check it with: dc check orders\n');
    const items = (await boardOf(tmp)).pages[0]?.items ?? [];
    assert.equal(items.length, 14);
    const labels = items.flatMap((item) => (item.type === 'connector' && typeof item.label === 'string' ? [item.label] : []));
    assert.equal(labels.join('|'), 'approved|declined|gateway error|yes|no');
  });

  test('what is on the board stays where it shows, unchanged, and the flow lands below it', async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.write('orders/artifact.json', ARTIFACT);
    await tmp.write('orders/board.json', EXISTING);
    await tmp.write('flow.mmd', FLOW);
    const before = (await boardOf(tmp)).pages[0] as BoardPage;
    const run = dc(tmp, ['board', 'orders', 'import', tmp.at('flow.mmd')]);
    assert.equal(run.code, 0, run.err);
    const after = await boardOf(tmp);
    const page = after.pages[0] as BoardPage;
    const now = shown(page);
    for (const [id, at] of shown(before)) assert.equal(now.get(id), at, `${id} moved`);
    const kept = new Map(page.items.map((item) => [item.id, item as unknown as Record<string, unknown>]));
    for (const item of before.items as unknown as Record<string, unknown>[]) {
      for (const [key, value] of Object.entries(item)) assert.equal(JSON.stringify(kept.get(item.id as string)?.[key]), JSON.stringify(value), `${String(item.id)}.${key}`);
    }
    assert.equal(after.pages[1]?.items.length, 0);
    const old = new Set(before.items.map((item) => item.id));
    const bottom = Math.max(...page.items.filter((item) => old.has(item.id)).map((item) => (item.y as number) + ((item.h as number | undefined) ?? 0)));
    const fresh = page.items.filter((item: BoardItem) => !old.has(item.id) && item.type !== 'connector');
    assert.equal(fresh.length, 7);
    for (const item of fresh) assert.ok((item.y as number) > bottom, item.id);
  });

  test('a page title with a line break and an escape code prints as one clean line; what was left out is said once', async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.write('orders/artifact.json', ARTIFACT);
    await tmp.write('orders/board.json', { schema: 'design-chamber/board@1', pages: [{ id: 'pg_main', title: 'Q4\nplan \u001b[31mred\u202e', items: [] }] });
    await tmp.write('flow.mmd', 'flowchart TD\n a:::hot --> b\n click a "http://x"\n');
    const run = dc(tmp, ['board', 'orders', 'import', 'flow.mmd']);
    assert.equal(run.code, 0, run.err);
    assert.equal(run.out, 'Added 2 shapes, 1 link to page "Q4 plan [31mred" of orders. Check it with: dc check orders\nLeft out 1 ":::" class name and 1 "click" line: styles, classes and clicks aren\'t imported.\n');
  });

  test('--page by title; an outline becomes a mind map', async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.write('orders/artifact.json', ARTIFACT);
    await tmp.write('orders/board.json', EXISTING);
    await tmp.write('plan.md', '# Plan\n- one\n- two\n');
    const run = dc(tmp, ['board', 'orders', 'import', 'plan.md', '--page', 'Second page']);
    assert.equal(run.code, 0, run.err);
    assert.equal(run.out, 'Added a mind map with 3 topics to page "Second page" of orders. Check it with: dc check orders\n');
    assert.equal((await boardOf(tmp)).pages[1]?.items.length, 1);
  });

  test('a refusal is one sentence, exit 2, and board.json is left byte for byte', async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.write('orders/artifact.json', ARTIFACT);
    await tmp.write('flow.mmd', FLOW);
    await tmp.write('bad.mmd', 'sequenceDiagram\n A->>B: hi\n');
    await tmp.write('html.mmd', 'flowchart TD\n a --> b\n b --> c[<img src=x>]\n');
    await tmp.write('big.mmd', 'x'.repeat(400_001));
    const good = `${JSON.stringify(EXISTING)}\n`;
    const newer = good.replace('board@1', 'board@2');
    const cases: [string, string[], RegExp][] = [
      [good, ['bad.mmd'], /flowcharts and mind maps only/],
      [good, ['html.mmd'], /^Line 3: labels can't contain HTML/],
      [good, ['missing.mmd'], /There is no file/],
      [good, ['big.mmd'], /too big/],
      [good, ['orders'], /not a plain file/],
      [good, ['flow.mmd', '--page', 'nope'], /no page called "nope"/],
      ['{"schema": "design-chamber/board@1", "pages": [', ['flow.mmd'], /mistake to fix first/],
      [newer, ['flow.mmd'], /newer Design Chamber/],
    ];
    for (const [text, args, reason] of cases) {
      await tmp.write('orders/board.json', text);
      const run = dc(tmp, ['board', 'orders', 'import', ...args]);
      assert.equal(run.code, 2, `${args.join(' ')}: ${run.out}`);
      assert.match(run.err.trimEnd(), reason);
      assert.equal(run.err.trimEnd().split('\n').length, 1, run.err);
      assert.equal(run.out, '');
      assert.equal(await tmp.read('orders/board.json'), text, args.join(' '));
    }
    assert.ok(BOARD_IMPORT_NEWER_MESSAGE.includes('newer'));
  });

  test('only a whiteboard inside the designs folder, and never through a link', async (t) => {
    const tmp = await useTmpRoot(t);
    const outside = await useTmpRoot(t);
    await tmp.write('flow.mmd', FLOW);
    await tmp.writeDesign('site', { 'design.json': { schema: 'design-chamber@1', kind: 'page', title: 'Site' }, 'index.html': '<p>x</p>' });
    await outside.write('boards/artifact.json', ARTIFACT);
    for (const slug of ['site', 'nothing', '../boards', outside.at('boards')]) {
      const run = dc(tmp, ['board', slug, 'import', 'flow.mmd']);
      assert.equal(run.code, 2, `${slug}: ${run.out}`);
    }
    await assert.rejects(stat(outside.at('boards/board.json')));
    if (process.platform === 'win32') return;
    await tmp.write('orders/artifact.json', ARTIFACT);
    const elsewhere = await outside.write('keep.json', JSON.stringify(EXISTING));
    await symlink(elsewhere, tmp.at('orders/board.json'));
    const run = dc(tmp, ['board', 'orders', 'import', 'flow.mmd']);
    assert.equal(run.code, 2, run.out);
    assert.match(run.err, /is a link/);
    assert.equal(await readFile(elsewhere, 'utf8'), JSON.stringify(EXISTING));
  });

  test('a board saved after it was read is not overwritten; a held file is tried again, then refused', async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.write('orders/board.json', EXISTING);
    await tmp.write('flow.mmd', FLOW);
    const input = { dir: tmp.at('orders'), slug: 'orders', file: tmp.at('flow.mmd'), page: null };
    const edited = JSON.stringify(EXISTING).replace('Keep me', 'Edited by hand meanwhile');
    const changed = await importIntoBoard(input, {
      replaceFile: async (file, sha, data) => {
        await writeFile(file, edited);
        return replaceFileIfHashUnchanged(file, sha, data);
      },
    });
    assert.ok(!changed.ok && changed.message === BOARD_IMPORT_CHANGED_MESSAGE);
    assert.equal(await tmp.read('orders/board.json'), edited);

    let tries = 0;
    const busy = await importIntoBoard(input, { replaceFile: async () => ((tries += 1), 'busy') });
    assert.ok(!busy.ok && busy.message === BOARD_BUSY_MESSAGE);
    assert.equal(tries, 4);
    assert.equal(await tmp.read('orders/board.json'), edited);
  });
});
