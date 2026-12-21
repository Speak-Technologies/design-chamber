// One look run with the render loop replaced (documentation/specs/phase-4-agent-playbook.md C.3, C.4): the caps
// and their sentences, the selector reaching the page only as a call argument, the run budget, a design.json
// caught mid-write, no browser, an interrupt, and no check.json ever.

import assert from 'node:assert/strict';
import { mkdir, readdir, utimes } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { encodePng } from '../../../src/service/check/png-stitch.ts';
import type { InspectPage, PlannedArtboard, RenderDeps, RenderOutcome, renderArtboards } from '../../../src/service/check/render.ts';
import { DOC_SIZE_FUNCTION, ELEMENT_BOX_FUNCTION, LookInterrupted, LookRefused, runDesignLook, SEEK_FUNCTION, type DesignLookInput } from '../../../src/service/look/run.ts';
import { LOOK_INVALID_SELECTOR, LOOK_MID_WRITE, LOOK_SCRIPT_MOTION, LOOK_TOO_MANY_PICTURES, NO_LOOK_OPTIONS, parseDesignWhat, type DesignWhat, type LookOptions } from '../../../src/service/look/targets.ts';
import { CHECK_RUN_KEEP_MS, LOOK_PICTURES_MAX, LOOK_RUN_BUDGET_MS, LOOK_RUNS_KEPT, LOOK_SIDE_MAX } from '../../../src/shared/limits.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

type Call = { kind: 'evaluate'; text: string } | { kind: 'call'; declaration: string; args: readonly (string | number)[] };

/** What the fake page answers: the document size and the element box. */
type PageScript = { docHeight: number; element?: { state: 'ok'; x: number; y: number; width: number; height: number } | { state: 'invalid' } | { state: 'none' } };

/**
 * A render loop that draws nothing: each planned artboard gets a fake page that records every script it is
 * asked to run and answers captures with a blank PNG of the size Chrome would make. `stopAfter` ends the run
 * there with the given reason, as the real loop does when the budget runs out or the run is stopped.
 */
const fakeRender = (script: PageScript, calls: Call[], options: { stopAfter?: number; stoppedBy?: RenderOutcome['stoppedBy']; onInspect?: () => void } = {}): typeof renderArtboards => {
  return (async (deps: RenderDeps): Promise<RenderOutcome> => {
    let index = 0;
    for (const art of deps.plan) {
      if (options.stopAfter !== undefined && index >= options.stopAfter) break;
      index += 1;
      options.onInspect?.();
      await deps.inspect?.(fakePage(art, script, calls), art);
    }
    const notRendered = deps.plan.length - index;
    return { artboards: [], findings: [], notRendered, stoppedBy: notRendered > 0 ? (options.stoppedBy ?? 'budget') : null, unavailable: false };
  }) as typeof renderArtboards;
};

const fakePage = (art: PlannedArtboard, script: PageScript, calls: Call[]): InspectPage => ({
  evaluate: async (text) => {
    calls.push({ kind: 'evaluate', text });
    return null;
  },
  callFunction: async (declaration, args) => {
    calls.push({ kind: 'call', declaration, args });
    if (declaration === DOC_SIZE_FUNCTION) return { width: art.viewport.width, height: script.docHeight };
    if (declaration === ELEMENT_BOX_FUNCTION) return script.element ?? { state: 'none' };
    if (declaration === SEEK_FUNCTION) return 1;
    return null;
  },
  scrollTo: async () => undefined,
  capture: async (clip) => {
    const scale = clip.scale ?? art.scale ?? 1;
    const width = Math.ceil((clip.width ?? art.viewport.width) * scale);
    const height = Math.ceil(clip.height * scale);
    assert.ok(width <= LOOK_SIDE_MAX && height <= LOOK_SIDE_MAX, `a picture of ${width}×${height} is over the side cap`);
    return encodePng({ width, height, channels: 3, rows: Array.from({ length: height }, () => Buffer.alloc(width * 3, 0xff)) });
  },
  save: async () => {
    throw new Error('a look never asks the loop to save');
  },
  forceState: async () => false,
  computedStyle: async () => null,
  animationFrames: async () => null,
});

const PAGE = { 'design.json': { kind: 'page', title: 'Doc', viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }, { id: 'tablet', label: 'Tablet', width: 820, height: 1180 }, { id: 'phone', label: 'Phone', width: 390, height: 844 }] }, 'index.html': '<p>x</p>' };

const setup = async (t: TestContext, files: Record<string, string | object> = PAGE) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('doc', files);
  const look = ({ what, options, ...over }: Partial<Omit<DesignLookInput, 'options'>> & { what?: string[]; options?: Partial<LookOptions> }): Promise<Awaited<ReturnType<typeof runDesignLook>>> =>
    runDesignLook({
      dir,
      slug: 'doc',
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
      ...over,
    });
  return { tmp, dir, look };
};

const chamberEntries = async (dir: string): Promise<string[]> => (await readdir(path.join(dir, '.chamber')).catch(() => [])).sort();

test('twelve pictures a call: a 9,000 px page at three viewports saves twelve and says the cap sentence', async (t) => {
  const { dir, look } = await setup(t);
  const result = await look({ render: fakeRender({ docHeight: 9000 }, []) });
  assert.equal(result.pictures.length, LOOK_PICTURES_MAX);
  assert.ok(result.notes.includes(LOOK_TOO_MANY_PICTURES), result.notes.join('\n'));
  assert.equal(LOOK_TOO_MANY_PICTURES, 'Showing 12 pictures; ask for fewer targets or use --from.');
  assert.ok(!(await chamberEntries(dir)).includes('check.json'), 'a look never writes check.json');
  assert.deepEqual(result.pictures.slice(0, 2).map((picture) => path.basename(picture.path)), ['page-laptop-t1.png', 'page-laptop-t2.png']);
  assert.equal(result.pictures[0]?.shows, 'page at Laptop 1280×800, 1 of 6, y 0 to 1,600');
});

test('six tiles a target: past them the text names the next --from', async (t) => {
  const { look } = await setup(t);
  const result = await look({ options: { size: 'laptop' }, render: fakeRender({ docHeight: 12_000 }, []) });
  assert.equal(result.pictures.length, 6);
  assert.ok(result.notes.includes('Showing 6 of 8 pictures of page at Laptop 1280×800; run again with --from 9600 to see further down.'), result.notes.join('\n'));
});

test('the run budget: a run stopped by time keeps what it saved, says so, and is still a success', async (t) => {
  const { look } = await setup(t);
  const result = await look({ render: fakeRender({ docHeight: 2000 }, [], { stopAfter: 1, stoppedBy: 'budget' }) });
  assert.equal(result.pictures.length, 2);
  assert.ok(result.notes.includes(`Stopped after ${LOOK_RUN_BUDGET_MS / 1000} s; 2 of 4 pictures saved.`), result.notes.join('\n'));
});

test('the selector reaches the page only as a call argument, never in any script text', async (t) => {
  const { look } = await setup(t);
  const selector = "'); alert(1); ('";
  const calls: Call[] = [];
  const result = await look({ options: { size: 'laptop', element: selector, frames: [0, 300] }, render: fakeRender({ docHeight: 2000, element: { state: 'invalid' } }, calls) });
  assert.deepEqual(result.pictures, []);
  assert.ok(result.notes.includes(LOOK_INVALID_SELECTOR));
  assert.equal(LOOK_INVALID_SELECTOR, "That isn't a CSS selector the browser accepts.");
  for (const call of calls) {
    const text = call.kind === 'evaluate' ? call.text : call.declaration;
    assert.ok(!text.includes('alert(1)'), `the selector was spliced into script: ${text}`);
    assert.ok([DOC_SIZE_FUNCTION, ELEMENT_BOX_FUNCTION, SEEK_FUNCTION].includes(text), 'only the look\'s own constant functions run');
  }
  const asked = calls.filter((call): call is Extract<Call, { kind: 'call' }> => call.kind === 'call' && call.declaration === ELEMENT_BOX_FUNCTION);
  assert.deepEqual(asked.map((call) => call.args), [[selector]]);
});

test('an element close up is drawn at twice size; frames are one picture per time with the script-motion note', async (t) => {
  const { look } = await setup(t);
  const close = await look({ options: { size: 'laptop', element: '.pay' }, render: fakeRender({ docHeight: 2000, element: { state: 'ok', x: 100, y: 300, width: 120, height: 40 } }, []) });
  assert.equal(close.pictures.length, 1);
  assert.deepEqual([close.pictures[0]?.from, close.pictures[0]?.to], [276, 364]);
  const frames = await look({ options: { size: 'phone', frames: [0, 250, 500] }, render: fakeRender({ docHeight: 2000 }, []) });
  assert.deepEqual(frames.pictures.map((picture) => [path.basename(picture.path), picture.frame]), [['page-phone-f0.png', 0], ['page-phone-f250.png', 250], ['page-phone-f500.png', 500]]);
  assert.ok(frames.notes.includes(LOOK_SCRIPT_MOTION));
});

test('nothing matched: no picture, a sentence that names the target', async (t) => {
  const { look } = await setup(t);
  const result = await look({ options: { size: 'laptop', element: '.nope' }, render: fakeRender({ docHeight: 2000, element: { state: 'none' } }, []) });
  assert.deepEqual(result.pictures, []);
  assert.deepEqual(result.notes, ['Nothing on page matches .nope.']);
  assert.equal(result.runDir, null, 'an empty run folder is removed');
});

test('design.json mid-write: refused with the try-again sentence, nothing drawn or written', async (t) => {
  const { dir, look } = await setup(t, { 'design.json': '{ "kind": "page", "title": ', 'index.html': '<p>x</p>' });
  let drew = false;
  await assert.rejects(look({ render: fakeRender({ docHeight: 100 }, [], { onInspect: () => (drew = true) }) }), (error: unknown) => error instanceof LookRefused && error.message === LOOK_MID_WRITE);
  assert.equal(LOOK_MID_WRITE, "design.json can't be read right now (it may be mid-write). Try again.");
  assert.equal(drew, false);
  assert.deepEqual(await chamberEntries(dir), []);
});

test('no browser: refused with the sentence naming the file checks, nothing written', async (t) => {
  const { dir, look } = await setup(t);
  await assert.rejects(look({ browserPath: null }), { name: 'LookRefused', message: 'No browser found, so nothing can be pictured. Run dc check doc --static for the file checks.' });
  assert.deepEqual(await chamberEntries(dir), []);
});

test('an interrupted run removes its folder and keeps nothing', async (t) => {
  const { dir, look } = await setup(t);
  const controller = new AbortController();
  await assert.rejects(look({ signal: controller.signal, render: fakeRender({ docHeight: 2000 }, [], { stopAfter: 1, stoppedBy: 'aborted', onInspect: () => controller.abort() }) }), LookInterrupted);
  assert.deepEqual(await readdir(path.join(dir, '.chamber', 'look')), []);
});

test('the render loop gets the 60 s run budget', async (t) => {
  const { look } = await setup(t);
  let seen: Pick<RenderDeps, 'runBudgetMs' | 'deadlineAt'> | null = null;
  const started = Date.now();
  await look({
    options: { size: 'laptop' },
    render: (async (deps: RenderDeps) => {
      seen = { runBudgetMs: deps.runBudgetMs, deadlineAt: deps.deadlineAt };
      return fakeRender({ docHeight: 100 }, [])(deps);
    }) as typeof renderArtboards,
  });
  const got = seen as Pick<RenderDeps, 'runBudgetMs' | 'deadlineAt'> | null;
  assert.equal(got?.runBudgetMs, LOOK_RUN_BUDGET_MS);
  assert.ok((got?.deadlineAt ?? 0) >= started + LOOK_RUN_BUDGET_MS - 1000 && (got?.deadlineAt ?? 0) <= Date.now() + LOOK_RUN_BUDGET_MS);
});

test(`after a run, the ${LOOK_RUNS_KEPT} newest look runs stay and older ones go`, async (t) => {
  const { dir, look } = await setup(t);
  const old = new Date(Date.now() - CHECK_RUN_KEEP_MS - 60_000);
  for (let day = 1; day <= 4; day += 1) {
    const id = `r-2026110${day}100000-bbbbb${day}`;
    await mkdir(path.join(dir, '.chamber', 'look', id), { recursive: true });
    await utimes(path.join(dir, '.chamber', 'look', id), old, old);
  }
  const result = await look({ options: { size: 'laptop' }, render: fakeRender({ docHeight: 100 }, []) });
  const kept = (await readdir(path.join(dir, '.chamber', 'look'))).sort();
  assert.equal(kept.length, LOOK_RUNS_KEPT);
  assert.ok(result.runDir !== null && kept.includes(path.basename(result.runDir)));
  assert.deepEqual(kept.slice(0, 2), ['r-20261103100000-bbbbb3', 'r-20261104100000-bbbbb4']);
});
