// The check and the user's arrangement (library and canvas AD-C2, §K, LIB §Q row "wall-picture"): the
// arranged wall picture plans every board at its placed box within the caps, draws notes as glyph text
// with the KI-44 fallback, and the four layout findings tell the agent where it was overruled.
// Mutation named in LIB §Q: draw notes from raw text without the KI-44 fallback.

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { test } from 'node:test';

import { LAYOUT_SCHEMA, serializeLayout } from '../../../src/shared/layout-json.ts';
import { parseFindingData } from '../../../src/shared/checks.ts';
import type { DesignJson, Screen, Viewport } from '../../../src/shared/types.ts';
import { boardKeyOf } from '../../../src/shared/wall-place.ts';
import { layoutFindings } from '../../../src/service/check/layout-findings.ts';
import { runStaticChecks } from '../../../src/service/check/static.ts';
import { captionText, composeWallPicture, planArrangedWallPicture, WALL_PICTURE_PIXELS_MAX, WALL_PICTURE_SIDE_MAX, type BoardSource } from '../../../src/service/check/wall-picture.ts';
import { placeWall } from '../../../src/service/wall-geometry.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: `screens/${id}.html`, ...over });
const design = (over: Partial<DesignJson> = {}): DesignJson =>
  ({
    version: 1,
    kind: 'canvas',
    title: 'Demo',
    created: '2026-12-01T00:00:00.000Z',
    updated: '2026-12-01T00:00:00.000Z',
    screens: [screen('home'), screen('about'), screen('pricing')],
    viewports: [LAPTOP],
    tweaks: [],
    comments: [],
    ...over,
  }) as DesignJson;
const notChecked = (): BoardSource => ({ kind: 'not-checked' });

test('the arranged picture puts each board where the user placed it, within the caps', () => {
  const placed = placeWall(design(), { schema: LAYOUT_SCHEMA, boards: { [boardKeyOf('pricing', 'laptop')]: { wall: 'main', x: -6000, y: -3000 } } });
  assert.equal(placed.arranged, true);
  const plan = planArrangedWallPicture({ placed, viewports: [LAPTOP], sourceOf: notChecked });
  assert.ok(!('error' in plan));
  assert.ok(plan.width <= WALL_PICTURE_SIDE_MAX && plan.height <= WALL_PICTURE_SIDE_MAX && plan.width * plan.height <= WALL_PICTURE_PIXELS_MAX);
  const boards = plan.items.filter((item) => item.kind === 'board');
  assert.equal(boards.length, 3);
  // Pricing was moved up and left of everything: its board is the top-left one.
  const labels = plan.items.flatMap((item) => (item.kind === 'label' ? [item] : []));
  const pricing = labels.find((label) => label.fallback === 'pricing');
  assert.ok(pricing !== undefined);
  for (const other of labels) assert.ok(pricing.box.x <= other.box.x && pricing.box.y <= other.box.y, other.fallback);
});

test('notes are drawn as glyph text, a note the font cannot draw falls back to its kind', async () => {
  const placed = placeWall(
    design({ notes: [{ id: 'legal', kind: 'sticky', text: 'Check with legal\nsecond line', at: { above: 'home' } }, { id: 'jp', kind: 'note', text: '日本語のメモ' }] }),
    null,
  );
  assert.equal(placed.arranged, true, 'notes alone make an arranged picture');
  const plan = planArrangedWallPicture({ placed, viewports: [LAPTOP], sourceOf: notChecked });
  assert.ok(!('error' in plan));
  const notes = plan.items.flatMap((item) => (item.kind === 'note' ? [captionText(item)] : []));
  assert.deepEqual(notes, ['Check with legal', 'NOTE']);
  const png = await composeWallPicture(plan, { readPng: async () => null, deadlineAt: Date.now() + 60_000, clock: Date.now });
  assert.ok(Buffer.isBuffer(png));
});

test('the four layout findings, each one a valid stored finding', () => {
  const agent = design({
    walls: [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }],
    screens: [screen('home', { wall: 'site' }), screen('about', { wall: 'admin' })],
    notes: [{ id: 'legal', kind: 'note', text: 'Legal?' }],
  });
  const layout = { schema: LAYOUT_SCHEMA, screenWall: { about: 'site' }, noteEdits: { legal: { text: 'Legal ok' } }, boards: { 'a:gone@laptop': { wall: 'site', x: 0, y: 0 }, 'r:gone': { wall: 'site', x: 0, y: 0 } } };
  const ours = serializeLayout(layout);
  const findings = layoutFindings({ design: agent, file: { kind: 'text', text: ours } });
  assert.deepEqual(findings, [
    { code: 'wall-overruled', file: 'layout.json', viewport: null, screen: 'about', params: { wallFrom: 'Admin', wallTo: 'Site' } },
    { code: 'note-edited', file: 'layout.json', viewport: null, screen: null, params: { text: 'Legal?' } },
    { code: 'placed-screen-gone', file: 'layout.json', viewport: null, screen: 'gone' },
  ]);
  for (const finding of findings) assert.deepEqual(parseFindingData(finding), finding);
  // Not the bytes Design Chamber writes (hand-edited), or unreadable: the warning.
  assert.equal(layoutFindings({ design: agent, file: { kind: 'text', text: JSON.stringify(layout) } })[0]?.code, 'layout-file-edited');
  assert.deepEqual(layoutFindings({ design: agent, file: { kind: 'text', text: '{' } }).map((one) => one.code), ['layout-file-edited']);
  assert.deepEqual(layoutFindings({ design: agent, file: { kind: 'too-large' } }).map((one) => one.code), ['layout-file-edited']);
  assert.deepEqual(layoutFindings({ design: agent, file: { kind: 'absent' } }), []);
  assert.deepEqual(layoutFindings({ design: { ...agent, kind: 'page' }, file: { kind: 'text', text: '{' } }), []);
});

// QA PR 2 round 1: `constructor` is a valid note id; only an own `noteEdits` entry is an edit.
test('a note called constructor is not edited unless the user edited it', () => {
  const agent = design({ notes: [{ id: 'constructor', kind: 'note', text: 'Build?' }] });
  const untouched = serializeLayout({ schema: LAYOUT_SCHEMA, noteEdits: {} });
  assert.deepEqual(layoutFindings({ design: agent, file: { kind: 'text', text: untouched } }), []);
  const edited = serializeLayout({ schema: LAYOUT_SCHEMA, noteEdits: { constructor: { text: 'Built' } } });
  assert.deepEqual(layoutFindings({ design: agent, file: { kind: 'text', text: edited } }).map((one) => one.code), ['note-edited']);
});

test('the static check reads layout.json and hands the layout on', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = tmp.at('demo');
  await mkdir(`${dir}/screens`, { recursive: true });
  await writeFile(`${dir}/design.json`, JSON.stringify({ version: 1, kind: 'canvas', title: 'Demo', screens: [{ id: 'home', title: 'Home' }] }));
  await writeFile(`${dir}/screens/home.html`, '<!doctype html><title>Home</title><h1>Home</h1>');
  await writeFile(`${dir}/layout.json`, serializeLayout({ schema: LAYOUT_SCHEMA, boards: { 'a:home@laptop': { wall: 'main', x: 5, y: 5 }, 'a:old@laptop': { wall: 'main', x: 0, y: 0 } } }));
  const run = await runStaticChecks(dir, 10_000);
  assert.deepEqual(run.layout?.boards?.['a:home@laptop'], { wall: 'main', x: 5, y: 5 });
  assert.deepEqual(run.findings.filter((one) => one.file === 'layout.json').map((one) => `${one.code} ${one.screen}`), ['placed-screen-gone old']);
});

test('the check picture has a sticky over the screens and a section under them, as on the wall', () => {
  const placed = placeWall(design({ notes: [{ id: 's', kind: 'sticky', text: 'Over', at: { above: 'home' } }, { id: 'c', kind: 'section', text: 'Under', at: { above: 'home' } }] }), null);
  const plan = planArrangedWallPicture({ placed, viewports: [LAPTOP], sourceOf: () => ({ kind: 'not-checked' }) });
  assert.ok(!('error' in plan));
  const order = plan.items.map((item) => (item.kind === 'note' ? captionText(item) : item.kind));
  assert.ok(order.indexOf('Under') < order.indexOf('board') && order.indexOf('Over') > order.lastIndexOf('board'), order.join(', '));
});
