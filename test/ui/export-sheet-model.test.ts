import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ExportJobView, ExportPlanResponse } from '../../src/shared/api.ts';
import type { Viewport } from '../../src/shared/types.ts';
import type { MenuEntry } from '../../src/ui/components/kit.ts';
import {
  boardExportEntries,
  choicesProblem,
  exportBodyOf,
  exportMenuEntries,
  finishedToast,
  initialChoices,
  initialSlideSize,
  JOB_LOST_SENTENCE,
  NO_BROWSER_REASON,
  NO_SCREENS_REASON,
  noticeOf,
  oneClickBody,
  pictureEntries,
  progressAnnouncement,
  readRememberedExport,
  rememberedOf,
  SCREEN_HINT_NONE,
  sheetLayout,
  skippedLines,
  summaryLine,
  wallShowAt,
  type ExportChoices,
  type TrackedState,
} from '../../src/ui/model/export-sheet-model.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const SIZES = [LAPTOP, PHONE];

const choices = (over: Partial<ExportChoices> = {}): ExportChoices => ({ what: 'all', screen: null, off: [], length: 'full', scale: 2, includeComments: false, slideSize: 'laptop', includeDirections: false, notes: true, ...over });
const plan = (over: Partial<ExportPlanResponse> = {}): ExportPlanResponse => ({ browser: 'ready', artboards: 12, files: 1, pages: 0, estimateBytes: 8_200_000, refusal: null, skipped: { unwritten: [], missingSize: [] }, ...over });
const ids = (entries: readonly MenuEntry[]): string[] => entries.map((entry) => ('id' in entry ? entry.id : '-'));
const action = (entries: readonly MenuEntry[], id: string) => entries.find((entry): entry is Extract<MenuEntry, { id: string }> => 'id' in entry && entry.id === id);

describe('remembered choices', () => {
  test('defaults: every screen, full length, 2x, comments off', () => {
    assert.deepEqual(readRememberedExport(undefined), { what: 'all', off: [], length: 'full', scale: 2, slideSize: null, includeDirections: false, notes: true });
    assert.deepEqual(readRememberedExport({ what: 'nonsense', scale: 3, length: 'tall', includeComments: 'yes', off: 'phone' }), { what: 'all', off: [], length: 'full', scale: 2, slideSize: null, includeDirections: false, notes: true });
  });

  test('a stored value comes back field by field', () => {
    assert.deepEqual(readRememberedExport({ what: 'wall', off: ['phone', 'phone', 4], length: 'visible', scale: 1 }), { what: 'wall', off: ['phone'], length: 'visible', scale: 1, slideSize: null, includeDirections: false, notes: true });
    assert.deepEqual(
      readRememberedExport({ slideSize: 'phone', includeDirections: true, notes: false }),
      { ...readRememberedExport(undefined), slideSize: 'phone', includeDirections: true, notes: false },
    );
  });

  test('Include comments is never remembered (B14-2): not saved, and a stored "on" is ignored', () => {
    const previous = readRememberedExport(undefined);
    assert.equal('includeComments' in rememberedOf(choices({ includeComments: true }), previous), false);
    const stored = readRememberedExport({ includeComments: true, scale: 1 });
    assert.equal('includeComments' in stored, false);
    const context = { kind: 'pdf' as const, isPage: false, viewports: SIZES, screen: null };
    assert.equal(initialChoices(context, stored).includeComments, false);
    assert.equal(initialChoices(context, stored).scale, 1);
  });

  test('"This screen" is never remembered: the last remembered What stays', () => {
    const previous = readRememberedExport({ what: 'wall' });
    assert.equal(rememberedOf(choices({ what: 'screen', screen: 'home' }), previous).what, 'wall');
    assert.equal(rememberedOf(choices({ what: 'all' }), previous).what, 'all');
  });
});

describe('initial choices', () => {
  const base = { kind: 'png' as const, isPage: false, viewports: SIZES, screen: null };

  test('a sheet opened for a screen preselects This screen', () => {
    assert.deepEqual(initialChoices({ ...base, screen: 'home' }, readRememberedExport(undefined)), choices({ what: 'screen', screen: 'home' }));
  });

  test('Whole wall is remembered for pictures only, never for a PDF or a page', () => {
    const wall = readRememberedExport({ what: 'wall' });
    assert.equal(initialChoices(base, wall).what, 'wall');
    assert.equal(initialChoices({ ...base, kind: 'pdf' }, wall).what, 'all');
    assert.equal(initialChoices({ ...base, isPage: true, viewports: [LAPTOP] }, wall).what, 'all');
  });

  test('sizes the design no longer has are dropped; a choice that would leave none ticks them all', () => {
    assert.deepEqual(initialChoices(base, readRememberedExport({ off: ['phone', 'tablet'] })).off, ['phone']);
    assert.deepEqual(initialChoices(base, readRememberedExport({ off: ['phone', 'laptop'] })).off, []);
  });
});

describe('the sheet layout', () => {
  const ctx = { kind: 'png' as const, isPage: false, viewports: SIZES, screen: null, screenTitle: null, version: null };

  test('pictures of a canvas: Whole wall, Every screen, This screen; sizes, length, scale; no comments', () => {
    const layout = sheetLayout(ctx, choices());
    assert.deepEqual(layout.what?.map((option) => option.id), ['wall', 'all', 'screen']);
    assert.equal(layout.what?.find((option) => option.id === 'screen')?.disabled, true);
    assert.equal(layout.what?.find((option) => option.id === 'screen')?.hint, SCREEN_HINT_NONE);
    assert.deepEqual(layout.sizes?.map((size) => [size.id, size.checked]), [['laptop', true], ['phone', true]]);
    assert.equal(layout.length && layout.scale && !layout.comments, true);
    assert.equal(layout.title, 'Export pictures');
    assert.equal(layout.action, 'Export pictures');
  });

  test('Whole wall hides sizes, length and scale (the wall picks its own scale)', () => {
    const layout = sheetLayout(ctx, choices({ what: 'wall' }));
    assert.equal(layout.sizes, null);
    assert.equal(layout.length, false);
    assert.equal(layout.scale, false);
  });

  test('a PDF: no Whole wall, no scale, Include comments offered', () => {
    const layout = sheetLayout({ ...ctx, kind: 'pdf', screen: 'home', screenTitle: 'Home' }, choices());
    assert.deepEqual(layout.what?.map((option) => option.id), ['all', 'screen']);
    assert.equal(layout.what?.find((option) => option.id === 'screen')?.hint, 'Home');
    assert.equal(layout.scale, false);
    assert.equal(layout.comments, true);
    assert.equal(layout.action, 'Export PDF');
  });

  test('a page: no What; with one size no Sizes either', () => {
    assert.equal(sheetLayout({ ...ctx, isPage: true }, choices()).what, null);
    assert.equal(sheetLayout({ ...ctx, isPage: true, viewports: [LAPTOP] }, choices()).sizes, null);
  });

  test('a version says which one (B14-3)', () => {
    assert.equal(sheetLayout({ ...ctx, version: 12 }, choices()).title, 'Export pictures of v12');
    assert.equal(sheetLayout({ ...ctx, kind: 'pdf', version: 3 }, choices()).title, 'Export PDF of v3');
  });

  test('unticked sizes show unticked', () => {
    assert.deepEqual(sheetLayout(ctx, choices({ off: ['laptop'] })).sizes?.map((size) => size.checked), [false, true]);
  });
});

describe('problems and bodies', () => {
  test('no size ticked, or This screen with nothing selected, is said next to it', () => {
    assert.equal(choicesProblem(choices({ off: ['laptop', 'phone'] }), SIZES), 'Tick at least one size.');
    assert.equal(choicesProblem(choices({ what: 'screen', screen: null }), SIZES), SCREEN_HINT_NONE);
    assert.equal(choicesProblem(choices({ what: 'wall', off: ['laptop', 'phone'] }), SIZES), null);
    assert.equal(choicesProblem(choices(), SIZES), null);
  });

  test('pictures: every screen, the ticked sizes, length and scale', () => {
    assert.deepEqual(exportBodyOf({ kind: 'png', slug: 'shop', viewports: SIZES, version: null }, choices({ off: ['phone'], scale: 1, length: 'visible' })), {
      kind: 'png',
      slug: 'shop',
      options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'visible', scale: 1 },
    });
  });

  test('the whole wall, and a version (B14-3)', () => {
    assert.deepEqual(exportBodyOf({ kind: 'png', slug: 'shop', viewports: SIZES, version: 'v12' }, choices({ what: 'wall' })), { kind: 'wall', slug: 'shop', version: 'v12' });
  });

  test('the whole wall carries the Show at sizes the wall shows; other kinds never do', () => {
    const showAt = { direction: { pricing: 'phone' }, flow: {}, row: {} };
    assert.deepEqual(exportBodyOf({ kind: 'png', slug: 'shop', viewports: SIZES, version: null, showAt }, choices({ what: 'wall' })), { kind: 'wall', slug: 'shop', showAt });
    assert.equal('showAt' in exportBodyOf({ kind: 'png', slug: 'shop', viewports: SIZES, version: null, showAt }, choices()), false);
    assert.equal('showAt' in exportBodyOf({ kind: 'png', slug: 'shop', viewports: SIZES, version: null, showAt: null }, choices({ what: 'wall' })), false);
  });

  test('a PDF of one screen carries Include comments as chosen, off by default (B14-2)', () => {
    assert.deepEqual(exportBodyOf({ kind: 'pdf', slug: 'shop', viewports: SIZES, version: null }, choices({ what: 'screen', screen: 'cart' })), {
      kind: 'pdf',
      slug: 'shop',
      options: { what: { scope: 'screens', screens: ['cart'] }, viewports: ['laptop', 'phone'], length: 'full', includeComments: false },
    });
    const on = exportBodyOf({ kind: 'pdf', slug: 'shop', viewports: SIZES, version: null }, choices({ includeComments: true }));
    assert.equal(on.kind === 'pdf' && on.options.includeComments, true);
  });

  test('one click: that screen at that size, full length, 2x, no comments', () => {
    assert.deepEqual(oneClickBody({ kind: 'png', slug: 'shop', screen: 'cart', viewport: 'phone' }), { kind: 'png', slug: 'shop', options: { what: { scope: 'screens', screens: ['cart'] }, viewports: ['phone'], length: 'full', scale: 2 } });
    assert.deepEqual(oneClickBody({ kind: 'pdf', slug: 'page', screen: null, viewport: 'laptop' }), { kind: 'pdf', slug: 'page', options: { what: { scope: 'all' }, viewports: ['laptop'], length: 'full', includeComments: false } });
  });
});

describe('wallShowAt: the saved Show at choices for the whole-wall picture', () => {
  test('copies the three kinds of row choice', () => {
    assert.deepEqual(wallShowAt({ directionViewport: { pricing: 'phone' }, flowViewport: { 'flow:checkout': 'laptop' }, rowViewport: { 'row:home': 'phone' } }), {
      direction: { pricing: 'phone' },
      flow: { 'flow:checkout': 'laptop' },
      row: { 'row:home': 'phone' },
    });
  });

  test('null when nothing is chosen, so the request leaves it out and the defaults apply', () => {
    assert.equal(wallShowAt({ directionViewport: {}, flowViewport: {}, rowViewport: {} }), null);
  });

  test('a flow named like a prototype key is copied as an own key, never onto the prototype', () => {
    const saved: Record<string, string> = {};
    Object.defineProperty(saved, '__proto__', { value: 'phone', enumerable: true });
    const showAt = wallShowAt({ directionViewport: {}, flowViewport: saved, rowViewport: {} });
    assert.equal(Object.hasOwn(showAt?.flow ?? {}, '__proto__'), true);
    assert.equal(Object.getPrototypeOf(showAt?.flow ?? {}), Object.prototype);
  });

  test('a copy: later changes to the saved choices do not reach a request already made', () => {
    const direction: Record<string, string> = { pricing: 'phone' };
    const showAt = wallShowAt({ directionViewport: direction, flowViewport: {}, rowViewport: {} });
    direction.pricing = 'laptop';
    assert.equal(showAt?.direction.pricing, 'phone');
  });
});

describe('the summary line', () => {
  test('pictures in one ZIP, one picture, a PDF with its pages', () => {
    assert.equal(summaryLine('png', choices(), plan(), 'en'), '12 pictures in one ZIP, about 8.2 MB');
    assert.equal(summaryLine('png', choices(), plan({ artboards: 1, estimateBytes: 640_000 }), 'en'), '1 picture, about 640 kB');
    assert.equal(summaryLine('pdf', choices(), plan({ pages: 12 }), 'en'), '1 PDF, 12 pages, about 8.2 MB');
    assert.equal(summaryLine('pdf', choices(), plan({ pages: 1 }), 'en'), '1 PDF, 1 page, about 8.2 MB');
  });

  test('the whole wall says the scale it will be saved at', () => {
    assert.equal(summaryLine('png', choices({ what: 'wall' }), plan({ wallScale: 0.32, estimateBytes: 3_000_000 }), 'en'), '1 picture of the whole wall, about 3 MB, at 32% so it fits');
    assert.equal(summaryLine('png', choices({ what: 'wall' }), plan({ wallScale: 1, estimateBytes: 3_000_000 }), 'en'), '1 picture of the whole wall, about 3 MB');
  });

  test('a refusal is its own sentence', () => {
    const refused = plan({ refusal: { reason: 'too-large', message: 'This export would be over 500 MB. Export fewer screens or use 1x.' } });
    assert.equal(summaryLine('png', choices(), refused, 'en'), 'This export would be over 500 MB. Export fewer screens or use 1x.');
  });

  test('what is left out is named, long lists shortened', () => {
    assert.deepEqual(skippedLines(plan()), []);
    assert.deepEqual(skippedLines(plan({ skipped: { unwritten: ['Payment'], missingSize: [] } })), ['Not written yet, so left out: Payment.']);
    assert.deepEqual(skippedLines(plan({ skipped: { unwritten: ['A', 'B', 'C', 'D', 'E', 'F'], missingSize: [] } })), ['Not written yet, so left out: A, B, C, D and 2 more.']);
  });
});

describe('menus', () => {
  const input = { isPage: false, screenCount: 3, viewportCount: 2, browser: true, viewing: false };

  test('the Export menu: downloads, a divider, then pictures and PDF with "…"', () => {
    const entries = exportMenuEntries(input);
    assert.deepEqual(ids(entries), ['zip', 'html', '-', 'png', 'pdf', 'pptx']);
    assert.equal(action(entries, 'pptx')?.label, 'Slides (PPTX)…');
    assert.equal(action(entries, 'png')?.label, 'Pictures (PNG)…');
    assert.equal(action(entries, 'pdf')?.label, 'PDF…');
    assert.equal(action(entries, 'html')?.label, 'Export screen as HTML…');
    // One term per concept: the rail's More actions says Export ZIP too (viewer-menu.ts).
    assert.equal(action(entries, 'zip')?.label, 'Export ZIP');
  });

  test('a page with one size exports in one click: no "…"; with several sizes the sheet opens', () => {
    const one = exportMenuEntries({ ...input, isPage: true, viewportCount: 1 });
    assert.equal(action(one, 'png')?.label, 'Picture (PNG)');
    assert.equal(action(one, 'pdf')?.label, 'PDF');
    assert.equal(action(one, 'html')?.label, 'Export single-file HTML');
    assert.equal(action(exportMenuEntries({ ...input, isPage: true }), 'png')?.label, 'Picture (PNG)…');
  });

  test('the rail words start with Export', () => {
    assert.deepEqual(pictureEntries(input, 'rail').map((entry) => ('label' in entry ? entry.label : '-')), ['Export pictures…', 'Export PDF…', 'Export slides…']);
    assert.deepEqual(pictureEntries({ ...input, isPage: true, viewportCount: 1 }, 'rail').map((entry) => ('label' in entry ? entry.label : '-')), ['Export picture', 'Export PDF']);
  });

  test('off with the reason: no browser, no screens', () => {
    for (const entry of pictureEntries({ ...input, browser: false }, 'menu')) assert.deepEqual('id' in entry && [entry.disabled, entry.reason], [true, NO_BROWSER_REASON]);
    for (const entry of pictureEntries({ ...input, screenCount: 0 }, 'menu')) assert.deepEqual('id' in entry && [entry.disabled, entry.reason], [true, NO_SCREENS_REASON]);
    // Not known yet: on, the plan says it.
    for (const entry of pictureEntries({ ...input, browser: null }, 'menu')) assert.equal('id' in entry && entry.disabled, undefined);
  });

  test('an old version on show: the entries say they use the current design', () => {
    for (const entry of pictureEntries({ ...input, viewing: true }, 'menu')) assert.equal('id' in entry && entry.hint, 'uses the current design');
  });

  test("a board’s ⋯: two one-click entries, off until the screen is written", () => {
    assert.deepEqual(boardExportEntries({ browser: true, written: true }), [
      { id: 'export-png', label: 'Export picture' },
      { id: 'export-pdf', label: 'Export PDF' },
    ]);
    assert.equal(action(boardExportEntries({ browser: true, written: false }), 'export-png')?.reason, 'Nothing to export until the agent writes this screen.');
    assert.equal(action(boardExportEntries({ browser: false, written: true }), 'export-pdf')?.reason, NO_BROWSER_REASON);
  });
});

describe('slides (PPTX)', () => {
  const ctx = { kind: 'pptx' as const, isPage: false, viewports: SIZES, screen: null };

  test('a page has no slides entry; a canvas has it in the menu and the rail, off for the same reasons', () => {
    const page = { browser: true, isPage: true, screenCount: 1, viewportCount: 1, viewing: false } as const;
    assert.deepEqual(ids(pictureEntries(page, 'menu')), ['png', 'pdf']);
    const canvas = { ...page, isPage: false, screenCount: 3, viewportCount: 2 };
    assert.equal(action(pictureEntries(canvas, 'menu'), 'pptx')?.label, 'Slides (PPTX)…');
    assert.equal(action(pictureEntries({ ...canvas, browser: false }, 'rail'), 'pptx')?.reason, NO_BROWSER_REASON);
  });

  test('the first size: the one chosen last time, else the Present size, else the first; an unknown id is ignored', () => {
    assert.equal(initialSlideSize(SIZES, 'phone', 'laptop'), 'phone');
    assert.equal(initialSlideSize(SIZES, null, 'phone'), 'phone');
    assert.equal(initialSlideSize(SIZES, 'gone', 'also-gone'), 'laptop');
    assert.equal(initialSlideSize([], null, null), null);
    assert.equal(initialChoices({ ...ctx, presentViewport: 'phone' }, readRememberedExport(undefined)).slideSize, 'phone');
  });

  test('the layout is a Size, two switches and the pictures note, with none of the picture fields', () => {
    const layout = sheetLayout({ ...ctx, screenTitle: null, version: null }, choices());
    assert.equal(layout.title, 'Export slides');
    assert.equal(layout.action, 'Export slides');
    assert.deepEqual(layout.slides?.sizes.map((size) => [size.id, size.detail]), [['laptop', '1280 × 800'], ['phone', '390 × 844']]);
    assert.equal(layout.slides?.note, 'Slides are pictures of each screen. Text isn’t editable in PowerPoint.');
    assert.deepEqual([layout.what, layout.sizes, layout.length, layout.scale, layout.comments], [null, null, false, false, false]);
    assert.equal(sheetLayout({ ...ctx, kind: 'png', screenTitle: null, version: null }, choices()).slides, null);
  });

  test('the request carries the size, directions and notes, and no version', () => {
    assert.deepEqual(exportBodyOf({ kind: 'pptx', slug: 'deck', viewports: SIZES, version: null }, choices({ slideSize: 'phone', includeDirections: true, notes: false })), { kind: 'pptx', slug: 'deck', options: { viewport: 'phone', includeDirections: true, notes: false } });
    assert.deepEqual(exportBodyOf({ kind: 'pptx', slug: 'deck', viewports: SIZES, version: 'v3' }, choices()), { kind: 'pptx', slug: 'deck', options: { viewport: 'laptop', includeDirections: false, notes: true } });
  });

  test('a size that is not in the design is a problem to fix, and the picture rules do not apply', () => {
    assert.equal(choicesProblem(choices({ slideSize: 'tablet' }), SIZES, 'pptx'), 'Pick the size for the slides.');
    assert.equal(choicesProblem(choices({ slideSize: null }), SIZES, 'pptx'), 'Pick the size for the slides.');
    assert.equal(choicesProblem(choices({ slideSize: 'phone', off: ['laptop', 'phone'] }), SIZES, 'pptx'), null);
  });

  test('the summary names the count and the size; a phone size says the slides are tall', () => {
    assert.equal(summaryLine('pptx', choices(), plan({ pages: 8 }), 'en', SIZES), '8 slides at Laptop (1280 × 800)');
    assert.equal(summaryLine('pptx', choices(), plan({ pages: 1 }), 'en', SIZES), '1 slide at Laptop (1280 × 800)');
    assert.equal(summaryLine('pptx', choices({ slideSize: 'phone' }), plan({ pages: 5 }), 'en', SIZES), '5 slides at Phone (390 × 844). The slides are tall.');
    assert.equal(summaryLine('pptx', choices(), plan({ refusal: { reason: 'too-many', message: 'A deck can hold at most 160 slides. Export fewer screens.' } }), 'en', SIZES), 'A deck can hold at most 160 slides. Export fewer screens.');
  });

  test('screens not made at the size are listed by title, not as "Title, Size"', () => {
    const skipped = plan({ skipped: { unwritten: ['Cart'], missingSize: ['Home, Laptop', 'Pricing, Laptop'] } });
    assert.deepEqual(skippedLines(skipped, 'pptx', 'Laptop'), ['Not written yet, so left out: Cart.', 'Not made at Laptop, so left out: Home, Pricing.']);
    assert.deepEqual(skippedLines(skipped), ['Not written yet, so left out: Cart.', 'Not made at every size you ticked, so left out there: Home, Laptop, Pricing, Laptop.']);
  });
});

describe('the notice', () => {
  const job = (over: Partial<ExportJobView> = {}): ExportJobView => ({
    id: 'j_1',
    kind: 'png',
    slug: 'shop',
    title: 'Shop',
    state: 'running',
    progress: { done: 2, total: 12, label: 'Exporting 3 of 12 pictures' },
    result: null,
    error: null,
    started: '2026-12-19T10:00:00Z',
    finished: null,
    ...over,
  });
  const tracked = (over: Partial<ExportJobView> = {}, extra: Partial<TrackedState> = {}): TrackedState => ({ job: job(over), lost: false, silent: false, cancelling: false, ...extra });

  test('running: the title says what is made, the bar line says how far (never the same words twice), Cancel', () => {
    const notice = noticeOf(tracked());
    assert.equal(notice.title, 'Exporting pictures…');
    assert.equal(notice.step, 'Picture 3 of 12');
    assert.equal(notice.progress, 2 / 12);
    assert.deepEqual(notice.actions, ['cancel']);
    assert.equal(noticeOf(tracked({}, { cancelling: true })).title, 'Cancelling the export');
    assert.equal(noticeOf(tracked({}, { cancelling: true })).step, null);
    // Each kind counts its own thing, and a count past the total never overruns it.
    assert.equal(noticeOf(tracked({ kind: 'wall', progress: { done: 1, total: 6, label: '' } })).step, 'Screen 2 of 6');
    // A whiteboard's job counts its own steps too, so its title is not said twice.
    assert.equal(noticeOf(tracked({ kind: 'board-pdf', progress: { done: 1, total: 3, label: '' } })).step, 'Page 2 of 3');
    assert.equal(noticeOf(tracked({ kind: 'pdf', progress: { done: 3, total: 3, label: '' } })).step, 'Page 3 of 3');
    assert.equal(noticeOf(tracked({ kind: 'pptx', progress: { done: 0, total: 4, label: '' } })).title, 'Exporting slides…');
    assert.equal(noticeOf(tracked({ progress: { done: 0, total: 0, label: '' } })).step, null);
    assert.ok(!noticeOf(tracked()).title.includes('3 of 12'));
  });

  test('queued: waiting for another export, still cancellable', () => {
    const notice = noticeOf(tracked({ state: 'queued' }));
    assert.equal(notice.title, 'Export waiting');
    assert.deepEqual(notice.actions, ['cancel']);
  });

  test('done: Export saved with the path and Show in folder, and it fades', () => {
    const notice = noticeOf(tracked({ state: 'done', result: { path: 'C:\\Downloads\\shop-pictures (2).zip', bytes: 1, failed: [], notes: [] } }));
    assert.equal(notice.title, 'Export saved');
    assert.equal(notice.path, 'C:\\Downloads\\shop-pictures (2).zip');
    assert.deepEqual(notice.actions, ['show', 'dismiss']);
    assert.equal(notice.fades, true);
  });

  test('done with failures or notes: the count in the title, details listed, it stays', () => {
    const notice = noticeOf(tracked({ state: 'done', result: { path: 'x.zip', bytes: 1, failed: [{ screen: 'Payment', viewport: 'Phone', reason: 'It took too long.' }, { screen: 'Cart', viewport: 'Laptop', reason: 'It threw.' }], notes: ['Saved at 32% so the whole wall fits.'] } }));
    assert.equal(notice.title, 'Saved, 2 pictures couldn’t be made');
    assert.equal(notice.tone, 'warning');
    assert.deepEqual(notice.details, ['Payment at Phone: It took too long.', 'Cart at Laptop: It threw.']);
    assert.deepEqual(notice.lines, ['Saved at 32% so the whole wall fits.']);
    assert.equal(notice.fades, false);
    assert.equal(noticeOf(tracked({ kind: 'pdf', state: 'done', result: { path: 'x.pdf', bytes: 1, failed: [{ screen: 'A', viewport: 'B', reason: 'C' }], notes: [] } })).title, 'Saved, 1 page couldn’t be made');
  });

  test('nothing rendered offers Run check; another failure offers Export again', () => {
    const nothing = noticeOf(tracked({ state: 'failed', error: 'Nothing could be rendered. Run Check to see why.' }));
    assert.deepEqual(nothing.actions, ['run-check', 'dismiss']);
    assert.equal(nothing.title, 'Nothing was saved');
    const disk = noticeOf(tracked({ state: 'failed', error: 'Couldn’t save to C:\\Downloads: the disk is full.' }));
    assert.deepEqual(disk.actions, ['again', 'dismiss']);
    assert.deepEqual(disk.lines, ['Couldn’t save to C:\\Downloads: the disk is full.']);
  });

  test('cancelled fades; a lost job and a silent service say so', () => {
    assert.equal(noticeOf(tracked({ state: 'cancelled' })).title, 'Export cancelled.');
    assert.deepEqual(noticeOf(tracked({ state: 'cancelled' })).actions, ['dismiss']);
    assert.equal(noticeOf(tracked({ state: 'cancelled' })).fades, true);
    assert.deepEqual(noticeOf(tracked({}, { lost: true })).lines, [JOB_LOST_SENTENCE]);
    assert.deepEqual(noticeOf(tracked({}, { silent: true })).actions, ['recheck', 'dismiss']);
  });

  test('the count is read at the start, each quarter and the end only', () => {
    assert.equal(progressAnnouncement(null, 0), true);
    assert.equal(progressAnnouncement(0, 0.1), false);
    assert.equal(progressAnnouncement(0.1, 0.26), true);
    assert.equal(progressAnnouncement(0.26, 0.3), false);
    assert.equal(progressAnnouncement(0.9, 1), true);
  });

  test('a job that ends with no viewer open becomes a toast with the path to copy', () => {
    assert.deepEqual(finishedToast(job({ state: 'done', result: { path: 'C:\\x.png', bytes: 1, failed: [], notes: [] } })), { kind: 'success', message: 'Saved “Shop”. C:\\x.png', copy: 'C:\\x.png' });
    assert.equal(finishedToast(job({ state: 'failed', error: 'This design was deleted while exporting.' }))?.message, 'Couldn’t export “Shop”. This design was deleted while exporting.');
    assert.equal(finishedToast(job({ state: 'cancelled' })), null);
  });
});
