// One look of a whiteboard with the render loop replaced (documentation/specs/phase-4-agent-playbook.md C.3, C.4,
// PB-4a; whiteboard technical AD-26): the real adapter draws each part into trusted HTML, the loop is handed that
// HTML as a trusted document, and the pictures land under `.chamber/look/<run>/` with names made only of
// lower-case letters, digits and hyphens. A target that can't be resolved is refused before a folder is made; no
// check.json is ever written.
// Mutations that must turn it red: serve the board's HTML as an untrusted document; name a file from board text;
// make the folder before the targets are checked; let a view option through on a board.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { encodePng } from '../../../src/service/check/png-stitch.ts';
import type { InspectPage, PlannedArtboard, RenderDeps, RenderOutcome, renderArtboards } from '../../../src/service/check/render.ts';
import { runBoardLook, LOOK_BOARD_MID_WRITE, type BoardLookInput } from '../../../src/service/look/board-run.ts';
import { LookInterrupted, LookRefused } from '../../../src/service/look/run.ts';
import { LOOK_BOARD_OPTIONS, LOOK_TOO_MANY_PICTURES, NO_LOOK_OPTIONS, lookBoardNeedsBoardTarget, parseDesignWhat, type DesignWhat, type LookOptions } from '../../../src/service/look/targets.ts';
import { createBoardRender } from '../../../src/service/whiteboard/render.ts';
import { createWhiteboardCheck } from '../../../src/service/whiteboard/check.ts';
import { LOOK_PICTURES_MAX, LOOK_SIDE_MAX } from '../../../src/shared/limits.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { DARK_LOOK, LOOKS } from '../../shared/board/check-rules-fixtures.ts';
import { TEST_LOOK } from '../../shared/board/scene-fixtures.ts';

const FONTS_DIR = path.resolve(import.meta.dirname, '../../../src/shared/board/fonts/files');
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Q4 retro' };
const sticky = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, type: 'sticky', x, y, w: 200, h: 200, text: id, ...extra });

const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_main',
      title: 'Main',
      items: [
        { id: 'sec_a', type: 'section', title: '../../evil', x: 0, y: 0, w: 900, h: 600 },
        sticky('st_1', 40, 80, { in: 'sec_a', text: '../../etc/passwd' }),
        sticky('st_2', 300, 80, { in: 'sec_a' }),
        { id: 'sec_wide', type: 'section', title: 'Wide', x: 1200, y: 0, w: 9000, h: 700 },
        sticky('st_Mix', 5000, 2000),
        sticky('st_mix', 5300, 2000),
        sticky('constructor', 5600, 2000),
        { id: 'g_1', type: 'group' },
        sticky('st_g1', 6000, 1000, { in: 'g_1' }),
        sticky('st_g2', 6400, 1300, { in: 'g_1' }),
        { id: 'g_empty', type: 'group' },
      ],
    },
    { id: 'pg_two', title: 'Two', items: [sticky('st_x', 0, 0)] },
  ],
};

type Call = { kind: 'evaluate'; text: string };

/** Each planned artboard gets a fake page; the document the loop would serve is asked for first, as the loop does. */
const fakeRender = (seen: { docs: { file: string; trusted: boolean; html: string }[]; calls: Call[] }, options: { onArt?: (art: PlannedArtboard) => void } = {}): typeof renderArtboards =>
  (async (deps: RenderDeps): Promise<RenderOutcome> => {
    for (const art of deps.plan) {
      options.onArt?.(art);
      const doc = await deps.loadDocument(art.file);
      if (doc.ok) seen.docs.push({ file: art.file, trusted: doc.trusted === true, html: doc.html });
      const page: InspectPage = {
        evaluate: async (text) => {
          seen.calls.push({ kind: 'evaluate', text });
          return null;
        },
        scrollTo: async () => undefined,
        capture: async (clip) => {
          const width = Math.ceil(clip.width ?? art.viewport.width);
          const height = Math.ceil(clip.height);
          assert.ok(width <= LOOK_SIDE_MAX && height <= LOOK_SIDE_MAX, `a picture of ${width}x${height} is over the side cap`);
          return encodePng({ width, height, channels: 3, rows: Array.from({ length: height }, () => Buffer.alloc(width * 3, 0xff)) });
        },
        save: async () => {
          throw new Error('a look never asks the loop to save');
        },
        forceState: async () => false,
        computedStyle: async () => null,
        animationFrames: async () => null,
      };
      await deps.inspect?.(page, art);
    }
    return { artboards: [], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
  }) as typeof renderArtboards;

const setup = async (t: TestContext, board: unknown = BOARD) => {
  const tmp = await useTmpRoot(t);
  const dir = tmp.at('retro');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'artifact.json'), JSON.stringify(ARTIFACT));
  await writeFile(path.join(dir, 'board.json'), typeof board === 'string' ? board : JSON.stringify(board));
  const wb = createWhiteboardCheck({ looks: LOOKS, fontsDir: FONTS_DIR });
  const adapter = { renderTrusted: createBoardRender(wb), lookIndex: wb.lookIndex };
  const seen: { docs: { file: string; trusted: boolean; html: string }[]; calls: Call[] } = { docs: [], calls: [] };
  const look = ({ what, options, ...over }: Partial<Omit<BoardLookInput, 'options'>> & { what?: string[]; options?: Partial<LookOptions> } = {}): ReturnType<typeof runBoardLook> =>
    runBoardLook({
      dir,
      slug: 'retro',
      title: 'Q4 retro',
      adapter,
      targets: (what ?? []).map((text): DesignWhat => {
        const parsed = parseDesignWhat(text);
        if ('error' in parsed) throw new Error(parsed.error);
        return parsed;
      }),
      options: { ...NO_LOOK_OPTIONS, ...options },
      open: null,
      browserPath: '/usr/bin/fake-chrome',
      probeSource: '',
      platform: 'linux',
      isRoot: false,
      now: () => new Date(),
      render: fakeRender(seen),
      ...over,
    });
  return { tmp, dir, look, seen, adapter };
};

const entries = async (dir: string): Promise<string[]> => (await readdir(dir).catch(() => [])).sort();
const names = (paths: { path: string }[]): string[] => paths.map((picture) => path.basename(picture.path));

test('no target: the first board page (a wide one, so four tiles) in .chamber/look/<run>/, from trusted HTML, and no check.json', async (t) => {
  const { dir, look, seen } = await setup(t);
  await writeFile(path.join(dir, 'check.json'), '{"keep":"me"}');
  const result = await look();
  assert.equal(result.what, 'whiteboard');
  assert.equal(result.title, 'Q4 retro');
  assert.deepEqual(names(result.pictures), ['page-pg-main-t1.png', 'page-pg-main-t2.png', 'page-pg-main-t3.png', 'page-pg-main-t4.png']);
  const run = result.runDir ?? '';
  assert.equal(path.dirname(run), path.join(dir, '.chamber', 'look'));
  assert.equal(path.dirname(result.pictures[0]?.path ?? ''), run);
  assert.ok(result.pictures[0]?.shows.startsWith('Page 1, the whole page, part 1 of 4, at 50%'), result.pictures[0]?.shows);
  assert.deepEqual(await entries(path.join(dir, '.chamber')), ['look']);
  assert.equal(await readFile(path.join(dir, 'check.json'), 'utf8'), '{"keep":"me"}');
  // the loop got our own HTML, as a trusted document, with no script in it
  assert.equal(seen.docs.length, 4);
  assert.ok(seen.docs.every((doc) => doc.trusted));
  assert.ok(!/<script/i.test(seen.docs[0]?.html ?? ''));
  assert.ok((seen.docs[0]?.html ?? '').includes('<svg'));
});

test('page, section, item, items and region each give pictures with names from ids and a counter on a clash', async (t) => {
  const { look } = await setup(t);
  const result = await look({ what: ['section:sec_a', 'item:st_1', 'items:st_1,st_2', 'region:pg_main:0,0,400,300'] });
  assert.deepEqual(names(result.pictures), ['section-sec-a.png', 'item-st-1.png', 'items-st-1-2.png', 'region-pg-main.png']);
  assert.deepEqual(
    result.pictures.map((picture) => picture.target),
    ['section:sec_a', 'item:st_1', 'items:st_1,st_2', 'region:pg_main:0,0,400,300'],
  );
  assert.deepEqual(result.notes, []);
  for (const picture of result.pictures) assert.ok(picture.path.includes(`${path.sep}.chamber${path.sep}look${path.sep}`));
});

test('ids that differ only in letter case get different files (names are lower case)', async (t) => {
  const { look } = await setup(t);
  const result = await look({ what: ['item:st_Mix', 'item:st_mix'] });
  assert.deepEqual(names(result.pictures), ['item-st-mix.png', 'item-st-mix-2.png']);
});

test('board text never becomes a path: a section titled ../../evil and a sticky saying ../../etc/passwd change no name', async (t) => {
  const { dir, look } = await setup(t);
  const result = await look({ what: ['section:sec_a', 'item:st_1'] });
  for (const picture of result.pictures) {
    assert.match(path.basename(picture.path), /^[a-z0-9][a-z0-9-]*\.png$/);
    assert.equal(path.relative(path.join(dir, '.chamber', 'look'), picture.path).split(path.sep).length, 2);
  }
  assert.deepEqual(await entries(dir), ['.chamber', 'artifact.json', 'board.json']);
});

test('a wide section is cut into tiles of at most 1,600 px at half size or more, named t1, t2, t3', async (t) => {
  const { look } = await setup(t);
  const result = await look({ what: ['section:sec_wide'] });
  assert.deepEqual(names(result.pictures), ['section-sec-wide-t1.png', 'section-sec-wide-t2.png', 'section-sec-wide-t3.png']);
  assert.ok(result.pictures[0]?.shows.includes('part 1 of 3'), result.pictures[0]?.shows);
  assert.deepEqual(result.notes, []);
});

test('past six tiles the first six are drawn and the note says how many parts there were', async (t) => {
  const { look } = await setup(t);
  const result = await look({ what: ['region:pg_main:0,0,20000,12000'] });
  assert.equal(result.pictures.length, 6);
  assert.deepEqual(result.notes, ['Showing 6 of 28 parts of region:pg_main:0,0,20000,12000. Look at a smaller region or a section inside it.']);
});

test('twelve pictures a call across all targets: the notes name what was cut, and a target with no picture gets no "Showing 6 of N" note', async (t) => {
  const { look, seen } = await setup(t);
  const first = 'region:pg_main:0,0,20000,12000';
  const second = 'region:pg_main:0,0,20000,13000';
  const third = 'region:pg_two:0,0,20000,14000';
  const fourth = 'item:st_1';
  const result = await look({ what: [first, second, third, fourth] });
  assert.equal(result.pictures.length, LOOK_PICTURES_MAX);
  assert.equal(seen.docs.length, LOOK_PICTURES_MAX);
  assert.ok(result.notes.includes(`Showing 6 of 28 parts of ${first}. Look at a smaller region or a section inside it.`), result.notes.join('\n'));
  assert.ok(result.notes.includes(`Showing 6 of 35 parts of ${second}. Look at a smaller region or a section inside it.`), result.notes.join('\n'));
  assert.ok(!result.notes.some((note) => note.includes(third) && note.startsWith('Showing 6 of')), 'the third target got no picture, so no note says it showed six');
  assert.ok(result.notes.includes(`Showing 12 pictures. Not pictured: ${third}, ${fourth}. Look at them in another call.`), result.notes.join('\n'));
  assert.ok(!result.notes.some((note) => note.includes('--from') || note.includes('ask for fewer targets')), 'a whiteboard has no --from');
});

test('a target that lost only some of its pictures to the cap is named in the cap sentence', async (t) => {
  const { look } = await setup(t);
  const result = await look({ what: ['region:pg_main:0,0,20000,12000', 'region:pg_main:0,0,9000,3000', 'region:pg_main:0,0,20000,13000'] });
  assert.equal(result.pictures.length, LOOK_PICTURES_MAX);
  assert.ok(result.notes.some((note) => note.startsWith('Showing 12 pictures. Not pictured: region:pg_main:0,0,20000,13000')), result.notes.join('\n'));
});

test('a group is an item: item:<group id> pictures the box around its members; an empty group is a plain sentence', async (t) => {
  const { look, adapter, dir } = await setup(t);
  const result = await look({ what: ['item:g_1'] });
  assert.deepEqual(names(result.pictures), ['item-g-1.png']);
  const index = await adapter.lookIndex(dir, new AbortController().signal);
  const g = index?.items.get('g_1');
  const a = index?.items.get('st_g1');
  const b = index?.items.get('st_g2');
  assert.ok(g !== undefined && a !== undefined && b !== undefined);
  assert.deepEqual(g?.box, { x: Math.min(a?.box.x ?? 0, b?.box.x ?? 0), y: Math.min(a?.box.y ?? 0, b?.box.y ?? 0), w: Math.max((a?.box.x ?? 0) + (a?.box.w ?? 0), (b?.box.x ?? 0) + (b?.box.w ?? 0)) - Math.min(a?.box.x ?? 0, b?.box.x ?? 0), h: Math.max((a?.box.y ?? 0) + (a?.box.h ?? 0), (b?.box.y ?? 0) + (b?.box.h ?? 0)) - Math.min(a?.box.y ?? 0, b?.box.y ?? 0) });
  await assert.rejects(look({ what: ['item:g_empty'] }), (error: unknown) => error instanceof LookRefused && error.message === 'Group "g_empty" has no items on the page, so there is nothing to picture.');
});

test('--scheme dark: the dark look draws it and the file name says dark', async (t) => {
  const { look, seen } = await setup(t);
  const light = await look({ what: ['section:sec_a'] });
  const dark = await look({ what: ['section:sec_a'], options: { scheme: 'dark' } });
  assert.deepEqual(names(light.pictures), ['section-sec-a.png']);
  assert.deepEqual(names(dark.pictures), ['section-sec-a-dark.png']);
  assert.ok(dark.pictures[0]?.shows.includes('dark'));
  const [first, second] = seen.docs;
  assert.ok(first !== undefined && second !== undefined);
  assert.ok((first?.html ?? '').includes(`background:${TEST_LOOK.background}`), 'light uses the light background');
  assert.ok((second?.html ?? '').includes(`background:${DARK_LOOK.background}`), 'dark uses the dark background');
  assert.notEqual(first?.html, second?.html);
});

test('the page runs only our own constant before the picture: the fonts wait, nothing from the board', async (t) => {
  const { look, seen } = await setup(t);
  await look({ what: ['section:sec_a'] });
  assert.equal(seen.calls.length, 1);
  assert.ok(!seen.calls[0]?.text.includes('evil') && !seen.calls[0]?.text.includes('sec_a'));
});

test('open: the board page the user has open (view.json), else the first', async (t) => {
  const { look } = await setup(t);
  const two = await look({ what: ['open'], open: { slug: 'retro', screen: 'pg_two', viewport: null } });
  assert.deepEqual(names(two.pictures), ['page-pg-two.png']);
  const first = await look({ what: ['open'], open: { slug: 'retro', screen: 'hacked/..', viewport: null } });
  assert.deepEqual(names(first.pictures), ['page-pg-main-t1.png', 'page-pg-main-t2.png', 'page-pg-main-t3.png', 'page-pg-main-t4.png']);
  await assert.rejects(look({ what: ['open'], open: { slug: 'other', screen: null, viewport: null } }), (error: unknown) => error instanceof LookRefused && error.message.includes("doesn't have retro open"));
});

// ---- refusals: before any folder is made ----

const refused = async (t: TestContext, over: Parameters<Awaited<ReturnType<typeof setup>>['look']>[0], expected: RegExp | string, board?: unknown): Promise<void> => {
  const { dir, look, seen } = await setup(t, board);
  await assert.rejects(look(over), (error: unknown) => {
    assert.ok(error instanceof LookRefused, `${String(error)}`);
    assert.ok(typeof expected === 'string' ? error.message === expected : expected.test(error.message), error.message);
    assert.ok(!/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(error.message));
    return true;
  });
  assert.deepEqual(await entries(dir), ['artifact.json', 'board.json'], 'a refusal makes no .chamber folder');
  assert.equal(seen.docs.length, 0);
};

test('an unknown id is refused with the ids the board has, before anything is made or drawn', async (t) => {
  await refused(t, { what: ['section:sec_nope'] }, 'No section "sec_nope". Sections: sec_a, sec_wide.');
});

test('every hostile id is a plain "not on this board" (own keys only), never a throw and never a picture', async (t) => {
  for (const id of ['__proto__', 'toString', 'hasOwnProperty', 'prototype']) {
    await refused(t, { what: [`item:${id}`] }, new RegExp(`^No item "${id}"\\. Items: `));
    await refused(t, { what: [`section:${id}`] }, new RegExp(`^No section "${id}"\\. Sections: `));
    await refused(t, { what: [`region:${id}:0,0,10,10`] }, new RegExp(`^No board page "${id}"\\. Board pages: pg_main, pg_two\\.$`));
  }
});

test('a board id that happens to be called constructor is found as itself', async (t) => {
  const { look } = await setup(t);
  const result = await look({ what: ['item:constructor'] });
  assert.deepEqual(names(result.pictures), ['item-constructor.png']);
});

test('items on two board pages are refused', async (t) => {
  await refused(t, { what: ['items:st_1,st_x'] }, /^Those items are on different board pages \(Page 1, Page 2\)/);
});

test('a screen, a row, a flow, the wall or a bare page on a whiteboard: the whiteboard sentence', async (t) => {
  for (const what of ['home', 'screen:home', 'row:Plans', 'flow:Tour', 'wall', 'page']) await refused(t, { what: [what] }, lookBoardNeedsBoardTarget());
  assert.ok(lookBoardNeedsBoardTarget().includes('page:<id>, section:<id>, item:<id>'));
});

test('view options on a board are refused with the sentence that names --scheme', async (t) => {
  for (const options of [{ size: 'phone' }, { width: 400 }, { from: 10 }, { element: 'p' }, { frames: [0] }]) await refused(t, { options }, LOOK_BOARD_OPTIONS);
});

test('more than four targets are refused', async (t) => {
  await refused(t, { what: ['page:pg_main', 'page:pg_two', 'item:st_1', 'item:st_2', 'section:sec_a'] }, 'Look at up to 4 targets at a time.');
});

test('a board.json that does not parse (or is mid-write) is the try-again sentence', async (t) => {
  await refused(t, { what: ['page:pg_main'] }, LOOK_BOARD_MID_WRITE, '{"schema": "design-chamber/board@1", "pages": [');
  assert.ok(LOOK_BOARD_MID_WRITE.includes('dc check'));
});

test('no browser: the sentence names dc check --static, nothing is made', async (t) => {
  await refused(t, { browserPath: null }, 'No browser found, so nothing can be pictured. Run dc check retro --static for the file checks.');
});

test('an adapter that draws nothing is the "can\'t picture yet" sentence', async (t) => {
  await refused(t, { adapter: {} }, "This Design Chamber can't picture a whiteboard yet.");
});

test('an interrupted run keeps no folder', async (t) => {
  const { dir, look } = await setup(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(look({ what: ['page:pg_main'], signal: controller.signal }), (error: unknown) => error instanceof LookInterrupted);
  assert.deepEqual(await entries(path.join(dir, '.chamber', 'look')), []);
});

test('a render that throws after .chamber was swapped for a link removes nothing through it', { skip: process.platform === 'win32' ? 'symlinks need privileges on Windows' : false }, async (t) => {
  const { tmp, dir, look } = await setup(t);
  const victim = tmp.at('outside/.chamber');
  const failing = (async () => {
    // The run folder exists by now: copy its name into the target, then swap `.chamber` for a link to it.
    const [runId] = await readdir(path.join(dir, '.chamber', 'look'));
    assert.ok(runId !== undefined);
    await mkdir(path.join(victim, 'look', runId), { recursive: true });
    await writeFile(path.join(victim, 'look', runId, 'their.png'), 'their picture');
    await rename(path.join(dir, '.chamber'), path.join(dir, 'chamber-moved-aside'));
    await symlink(victim, path.join(dir, '.chamber'), 'dir');
    throw new Error('the browser went away');
  }) as unknown as typeof renderArtboards;
  await assert.rejects(look({ render: failing }), /the browser went away/);
  const [runId] = await readdir(path.join(victim, 'look'));
  assert.deepEqual(await readdir(path.join(victim, 'look', runId ?? '')), ['their.png']);
  assert.equal(await readFile(path.join(victim, 'look', runId ?? '', 'their.png'), 'utf8'), 'their picture');
});

test('a hidden item: in no picture, and asked for by name it is said to be hidden', async (t) => {
  const items = [
    { id: 'sec', type: 'section', title: 'Folded', x: 0, y: 0, w: 600, h: 400, hidden: true },
    { id: 'in', type: 'sticky', x: 20, y: 80, in: 'sec', text: 'unseen' },
    { id: 'gone', type: 'section', title: 'unseen', x: 700, y: 0, w: 600, h: 400, hidden: false, in: 'g' },
    { id: 'g', type: 'group', hidden: true },
    { id: 'map', type: 'mindmap', x: 0, y: 900, hidden: true, root: { id: 't', text: 'unseen' } },
    { id: 'seen', type: 'sticky', x: 0, y: 600, text: 'shown' },
  ];
  const { look, seen } = await setup(t, { schema: 'design-chamber/board@1', pages: [{ id: 'pg', title: 'Page', items }] });
  await look({ what: ['page:pg', 'section:sec', 'item:seen'] });
  assert.equal(seen.docs.length, 3);
  for (const doc of seen.docs) assert.doesNotMatch(doc.html, /unseen/);
  for (const what of ['item:in', 'item:g', 'item:t', 'items:seen,in', 'section:gone']) {
    const id = what === 'items:seen,in' ? 'in' : what.split(':')[1];
    await assert.rejects(look({ what: [what] }), (error: unknown) => error instanceof LookRefused && error.message === `"${id}" is hidden on the board, so there is nothing to picture.`, what);
  }
});
