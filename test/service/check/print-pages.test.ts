// The print half of a design check (library and canvas AD-C7, playbook C.2, WP-C4): a print size renders
// with print styles for that artboard only and is pictured one PNG per page (up to 20, then a note);
// text a page edge runs through is a finding; a responsive board the user dragged wider or narrower is
// pictured again at that width; the stored report keeps every page's PNG.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findingMessage, parseCheckReport } from '../../../src/shared/checks.ts';
import type { LayoutJson } from '../../../src/shared/layout-json.ts';
import { CHECK_SELECTOR_MAX, PRINT_WALL_PAGES_MAX } from '../../../src/shared/limits.ts';
import type { CheckFindingData, DesignJson, Viewport } from '../../../src/shared/types.ts';
import type { CdpEvent, CdpSession } from '../../../src/service/check/cdp.ts';
import { planArtboards } from '../../../src/service/check/engine.ts';
import { printPageFindings } from '../../../src/service/check/print-pages.ts';
import { renderArtboards, type PlannedArtboard } from '../../../src/service/check/render.ts';
import { pngOfSize } from '../systems/fake-cdp.ts';

const LETTER: Viewport = { id: 'letter', label: 'Letter', width: 816, height: 1056, kind: 'print', paper: 'letter', orientation: 'portrait' };
const WHERE = { file: 'screens/flyer.html', screen: 'flyer', viewport: 'letter' };

type Text = { selector: string; text: string; rect: { x: number; y: number; w: number; h: number }; lines?: { x: number; y: number; w: number; h: number }[]; hidden?: boolean; fixed: boolean };
const text = (y: number, h: number, over: Partial<Text> = {}): Text => ({ selector: 'p', text: 'Hello', rect: { x: 10, y, w: 200, h }, fixed: false, ...over });
const probeOf = (texts: Text[]) => ({ texts }) as unknown as Parameters<typeof printPageFindings>[0];

test('a text a page edge runs through is print-page-cut; touching an edge, hidden, fixed or on one page is not', () => {
  const rows: [string, Text[], number, string[]][] = [
    ['across the first break', [text(1040, 30)], 2, ['print-page-cut']],
    ['ends at the break', [text(1026, 30)], 2, []],
    ['starts at the break', [text(1056, 30)], 2, []],
    ['one page only has no break', [text(1040, 30)], 1, []],
    ['hidden text', [text(1040, 30, { hidden: true })], 2, []],
    ['fixed text repeats on each page', [text(1040, 30, { fixed: true })], 2, []],
    // A paragraph whose union crosses a break but whose lines each sit on one page is fine.
    ['lines either side of the break', [text(1030, 60, { lines: [{ x: 10, y: 1030, w: 200, h: 20 }, { x: 10, y: 1060, w: 200, h: 20 }] })], 2, []],
    ['one line across the break', [text(1030, 60, { lines: [{ x: 10, y: 1050, w: 200, h: 20 }] })], 2, ['print-page-cut']],
    ['a NaN box', [text(Number.NaN, 30)], 2, []],
  ];
  for (const [name, texts, pages, codes] of rows) {
    assert.deepEqual(printPageFindings(probeOf(texts), WHERE, LETTER.height, pages).map((finding) => finding.code), codes, name);
  }
  const [cut] = printPageFindings(probeOf([text(1040, 30, { text: 'x'.repeat(500), selector: 's'.repeat(500) })]), WHERE, LETTER.height, 2);
  assert.ok(cut !== undefined && (cut.detail ?? '').length <= 120 && (cut.selector ?? '').length <= CHECK_SELECTOR_MAX, 'text and selector are capped');
});

test(`past ${PRINT_WALL_PAGES_MAX} pages the check says how many it pictured and that the PDF has the rest`, () => {
  assert.deepEqual(printPageFindings(probeOf([]), WHERE, LETTER.height, PRINT_WALL_PAGES_MAX), []);
  const [over] = printPageFindings(probeOf([]), WHERE, LETTER.height, PRINT_WALL_PAGES_MAX + 5);
  assert.deepEqual(over, { code: 'print-pages-over', ...WHERE, params: { count: 25, max: 20 } });
  const viewports = [LETTER];
  assert.equal(findingMessage(over as CheckFindingData, viewports), 'screens/flyer.html @ Letter 816×1056: the first 20 pages are pictured, and 5 more pages. Export a PDF to see the rest.');
  assert.equal(
    findingMessage({ code: 'print-page-cut', ...WHERE }, viewports),
    'screens/flyer.html @ Letter 816×1056: a line of text runs across a page break, so it prints cut in half. Move it onto one page.',
  );
});

const DESIGN: DesignJson = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-10-26T10:00:00.000Z',
  updated: '2026-10-26T10:00:00.000Z',
  viewports: [{ id: 'web', label: 'Web', width: 1104, height: 800, kind: 'responsive' }, LETTER],
  screens: [
    { id: 'home', title: 'Home', file: 'screens/home.html', viewports: ['web'] },
    { id: 'flyer', title: 'Flyer', file: 'screens/flyer.html', viewports: ['letter'] },
  ],
  comments: [],
} as unknown as DesignJson;
const ENTRIES = [
  { rel: 'screens/home.html', screen: 'home' },
  { rel: 'screens/flyer.html', screen: 'flyer' },
];

test('the plan: a print size asks for print media; a dragged responsive board is pictured again at its arranged width, right after', () => {
  const layout = { boards: { 'a:home@web': { wall: 'main', x: 0, y: 0, w: 1500 }, 'a:flyer@letter': { wall: 'main', x: 0, y: 0, w: 2000 } } };
  const plan = planArtboards({ design: DESIGN, entries: ENTRIES, layout: layout as unknown as LayoutJson });
  assert.deepEqual(
    plan.map((art) => [art.screen, art.viewport.id, art.viewport.width, art.media ?? null, art.arranged ?? null]),
    [
      ['home', 'web', 1104, null, null],
      ['home', 'web', 1500, null, 1500],
      ['flyer', 'letter', 816, 'print', null],
    ],
    'a print size is never resized by the layout',
  );
  assert.deepEqual(
    planArtboards({ design: DESIGN, entries: ENTRIES }).map((art) => `${art.screen}@${art.viewport.width}`),
    ['home@1104', 'flyer@816'],
    'no layout: nothing extra',
  );
});

// ---- the render, against a fake CDP session ----

type Sent = { method: string; params: Record<string, unknown> };

const fakeSession = (probeValue: unknown, sent: Sent[]): CdpSession => {
  const listeners = new Map<string, Set<(event: CdpEvent) => void>>();
  const emit = (event: CdpEvent): void => {
    for (const listener of [...(listeners.get(event.method) ?? [])]) listener(event);
  };
  let closed = false;
  return {
    get exited() {
      return closed;
    },
    on(method, listener) {
      let set = listeners.get(method);
      if (set === undefined) listeners.set(method, (set = new Set()));
      set.add(listener);
      return () => set.delete(listener);
    },
    onExit: () => () => undefined,
    close: async () => {
      closed = true;
    },
    async send<T>(method: string, params: object = {}, sendOptions: { sessionId?: string } = {}): Promise<T> {
      const p = params as Record<string, unknown>;
      sent.push({ method, params: p });
      const sessionId = sendOptions.sessionId ?? 's1';
      const reply = (value: object): T => value as T;
      switch (method) {
        case 'Target.createTarget':
          return reply({ targetId: 't1' });
        case 'Target.attachToTarget':
          return reply({ sessionId: 's1' });
        case 'Page.navigate':
          setImmediate(() => emit({ method: 'Fetch.requestPaused', sessionId, params: { requestId: 'r1', request: { url: p.url } } }));
          return reply({ frameId: 'f1' });
        case 'Fetch.fulfillRequest':
          setImmediate(() => emit({ method: 'Page.loadEventFired', sessionId, params: {} }));
          return reply({});
        case 'Page.createIsolatedWorld':
          return reply({ executionContextId: 7 });
        case 'Runtime.evaluate':
          return reply({ result: { value: String(p.expression ?? '').includes('__dcProbe.collect(') ? probeValue : true } });
        case 'Page.captureScreenshot': {
          const clip = p.clip as { width: number; height: number } | undefined;
          return reply({ data: pngOfSize(clip?.width ?? 816, clip?.height ?? 1056).toString('base64') });
        }
        default:
          return reply({});
      }
    },
  };
};

const probeValue = (pages: number, texts: unknown[] = []) => ({ scrollWidth: 816, scrollHeight: pages * 1056, innerWidth: 816, innerHeight: 1056, wide: [], texts, imgsNoAlt: [], unlabeled: [], nameless: [] });

const renderPrint = async (probe: unknown, plan: PlannedArtboard[]) => {
  const sent: Sent[] = [];
  const saved: [string, number, number][] = [];
  const outcome = await renderArtboards({
    openBrowser: async () => fakeSession(probe, sent),
    plan,
    kind: 'canvas',
    loadDocument: async () => ({ ok: true, html: '<!doctype html><p>flyer</p>' }),
    probeSource: '/* probe */',
    knownExternal: new Set(),
    savePng: async (art, slice, slices) => {
      saved.push([art.viewport.id, slice, slices]);
      return `.chamber/check/r-20261201120000-abcdef/${art.screen}@${art.viewport.id}${slice > 1 ? `-${slice}` : ''}.png`;
    },
  });
  return { outcome, sent, saved };
};

const PRINT_ART: PlannedArtboard = { file: 'screens/flyer.html', screen: 'flyer', viewport: LETTER, media: 'print' };
/** The media type each setEmulatedMedia asked for; the scheme alone (no `media` key) is left out. */
const media = (sent: Sent[]): unknown[] => sent.filter((one) => one.method === 'Emulation.setEmulatedMedia' && 'media' in one.params).map((one) => one.params.media);

test('a print artboard: print media on, one PNG per page clipped at each page edge, media back off; no "too tall" finding', async () => {
  const cutText = { selector: 'p.cut', text: 'Across', rect: { x: 10, y: 2100, w: 200, h: 30 }, fixed: false, hidden: false, fontPx: 16, weight: 400, color: 'rgb(0, 0, 0)' };
  const { outcome, sent, saved } = await renderPrint(probeValue(3, [cutText]), [PRINT_ART]);
  assert.deepEqual(saved, [
    ['letter', 1, 3],
    ['letter', 2, 3],
    ['letter', 3, 3],
  ]);
  const clips = sent.filter((one) => one.method === 'Page.captureScreenshot').map((one) => (one.params.clip as { y: number; height: number }) ?? null);
  assert.deepEqual(clips.map((clip) => [clip?.y, clip?.height]), [
    [0, 1056],
    [1056, 1056],
    [2112, 1056],
  ]);
  assert.deepEqual(media(sent), ['print', ''], 'print styles for this artboard only, then back');
  assert.equal(outcome.artboards[0]?.pngs.length, 3);
  const codes = outcome.findings.map((finding) => finding.code);
  assert.ok(codes.includes('print-page-cut'), codes.join());
  assert.ok(!codes.includes('screen-tall'), 'a print size runs to the pages it needs');
});

test(`a print artboard of 25 pages is pictured ${PRINT_WALL_PAGES_MAX} times with a note; a screen artboard keeps its slices and no print media`, async () => {
  const { outcome, saved } = await renderPrint(probeValue(25), [PRINT_ART]);
  assert.equal(saved.length, PRINT_WALL_PAGES_MAX);
  assert.ok(saved.every(([, , slices]) => slices === PRINT_WALL_PAGES_MAX));
  assert.ok(outcome.findings.some((finding) => finding.code === 'print-pages-over' && finding.params?.count === 25));

  const screen = await renderPrint(probeValue(25), [{ file: 'screens/flyer.html', screen: 'flyer', viewport: { ...LETTER, kind: 'fixed' } }]);
  assert.equal(screen.saved.length, 4, 'a screen still stops at 4 slices');
  assert.deepEqual(media(screen.sent), [], 'no print media for a screen size');
  assert.ok(screen.outcome.findings.some((finding) => finding.code === 'screen-tall'));
});

test('the stored report keeps every print page PNG (up to 20) on its artboard', () => {
  const pngs = Array.from({ length: 22 }, (_, index) => `.chamber/check/r-20261201120000-abcdef/flyer@letter${index === 0 ? '' : `-${index + 1}`}.png`);
  const report = parseCheckReport({
    version: 1,
    slug: 'shop',
    kind: 'canvas',
    createdAt: '2026-12-01T12:00:00.000Z',
    tool: 'service',
    static: { findings: [] },
    render: { state: 'done', browser: 'chrome', keys: { design: 'a'.repeat(64), entries: {} }, artboards: [{ screen: 'flyer', viewport: 'letter', width: 816, height: 1056, docHeight: 22 * 1056, pngs, ok: true, ms: 5 }], findings: [], notRendered: 0 },
  });
  if (report === null) return assert.fail('the report did not parse');
  assert.equal(report.render?.artboards[0]?.pngs.length, PRINT_WALL_PAGES_MAX);
});
