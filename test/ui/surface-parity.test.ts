// The rail on a computer can do what the full-screen page does (documentation/specs/rail-parity-and-canvas-tools.md, Part R):
// layout depends on width, what you can do depends on the device. Each rule the wall asks is checked here per device, and the
// wall's own files are read so a capability can't go back to being decided by `compact` (the rail's layout flag).

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PAGE_LIVE_FRAMES_MAX } from '../../src/shared/limits.ts';
import { arrangeSurface } from '../../src/ui/model/arrange-model.ts';
import { dataViewerMenuEntries, viewerMenuEntries, type ViewerMenuInput } from '../../src/ui/model/viewer-menu.ts';
import { mapDefaults, mapShown } from '../../src/ui/model/board/minimap-model.ts';
import { barHides, fullscreenOffReason, presentMenuEntries, RAIL_FULLSCREEN_OFF } from '../../src/ui/model/present-model.ts';
import { boardTakesHandles, drawerHeight, hasFullTools, HANDLE_MIN_BOARD_PX, keepAsButton, minimapPlan, railDocksDrawers } from '../../src/ui/model/surface-model.ts';
import { liveBudget, PHONE_LIVE_FRAMES_MAX } from '../../src/ui/model/wall-model.ts';

const source = (file: string): string => readFileSync(new URL(`../../src/ui/${file}`, import.meta.url), 'utf8');

test('a computer and a tablet have every tool; a phone does not', () => {
  assert.equal(hasFullTools('desktop'), true);
  assert.equal(hasFullTools('tablet'), true);
  assert.equal(hasFullTools('phone'), false);
});

test('rows 1 and 2: 12 live screens wherever there is a full set of tools, 4 on a phone', () => {
  assert.equal(liveBudget('desktop'), PAGE_LIVE_FRAMES_MAX);
  assert.equal(liveBudget('tablet'), PAGE_LIVE_FRAMES_MAX);
  assert.equal(liveBudget('phone'), PHONE_LIVE_FRAMES_MAX);
  assert.equal(PHONE_LIVE_FRAMES_MAX, 4);
});

test('row 4: a canvas arranges on a computer or tablet whatever its width; a phone, a page design and Present only show', () => {
  assert.equal(arrangeSurface({ phone: false, kind: 'canvas', present: false }), 'edit');
  assert.equal(arrangeSurface({ phone: true, kind: 'canvas', present: false }), 'display');
  assert.equal(arrangeSurface({ phone: false, kind: 'page', present: false }), 'display');
  assert.equal(arrangeSurface({ phone: false, kind: 'canvas', present: true }), 'display');
});

test('row 6: width and resize handles hide on a board narrower than 60 px on screen', () => {
  assert.equal(HANDLE_MIN_BOARD_PX, 60);
  assert.equal(boardTakesHandles(59.9), false);
  assert.equal(boardTakesHandles(60), true);
});

test('row 9: the minimap is there at every width; under 400 px it starts as the Map button, 120 px wide', () => {
  for (const form of ['desktop', 'tablet'] as const) {
    assert.deepEqual(minimapPlan({ form, surface: 'page', width: 1400 }), { available: true, startsClosed: false, w: 200, h: 128 });
    assert.deepEqual(minimapPlan({ form, surface: 'panel', width: 480 }), { available: true, startsClosed: false, w: 160, h: 100 });
    assert.deepEqual(minimapPlan({ form, surface: 'panel', width: 400 }), { available: true, startsClosed: false, w: 160, h: 100 });
    assert.deepEqual(minimapPlan({ form, surface: 'panel', width: 320 }), { available: true, startsClosed: true, w: 120, h: 76 });
  }
});

test('row 9: a phone keeps its old rule, a map from 400 px and nothing below', () => {
  assert.deepEqual(minimapPlan({ form: 'phone', surface: 'panel', width: 390 }), { available: false, startsClosed: false, w: 160, h: 100 });
  assert.deepEqual(minimapPlan({ form: 'phone', surface: 'panel', width: 700 }), { available: true, startsClosed: false, w: 160, h: 100 });
});

test("the wall's files decide what you can do from the device, never from the rail's layout flag", () => {
  // Every `compact` left in these files is about size: padding, pin size, words and the page stage's gutter.
  const capability: [string, RegExp][] = [
    ['wall/wall-context.ts', /liveBudget\([^)]*compact/],
    ['wall/board-set.ts', /directionColumns\([^)]*compact|placement\.arrangedAny\b[^\n]*compact|compact[^\n]*draggable|draggable[^\n]*compact/],
    ['wall/reorder-controller.ts', /compact/],
    ['wall/wall.ts', /arrangeSurface\([^)]*compact|compact: options\.compact/],
  ];
  for (const [file, pattern] of capability) {
    const found = source(file)
      .split('\n')
      .filter((line) => pattern.test(line));
    assert.deepEqual(found, [], `${file} decides a capability from compact`);
  }
});

test('Tidy up is put in a slot the rail shows: its header has no status slot', () => {
  assert.match(source('wall/feature-arrange.ts'), /ctx\.surface === 'page' \? ctx\.slots\.statusSlot : ctx\.slots\.railRowSlot/);
});

// ---------------------------------------------------------------- R2: header, menus, walls, drawer, Add

test('row 8: Keep this one is a button where the label has room, whatever the surface, and never on a phone', () => {
  assert.equal(keepAsButton('desktop', 199), false);
  assert.equal(keepAsButton('desktop', 200), true);
  assert.equal(keepAsButton('tablet', 640), true);
  assert.equal(keepAsButton('phone', 640), false);
});

test('row 16: drawers dock under the wall in the rail of a computer or tablet only', () => {
  assert.equal(railDocksDrawers('desktop', 'panel'), true);
  assert.equal(railDocksDrawers('tablet', 'panel'), true);
  assert.equal(railDocksDrawers('phone', 'panel'), false);
  assert.equal(railDocksDrawers('desktop', 'page'), false);
});

test('row 16: a docked drawer is half height, full where a usable one does not fit, and dragging stays in bounds', () => {
  assert.equal(drawerHeight({ share: null, room: 800 }), 400);
  // Half too small for a list: what a list needs, or what is left, or all of it when too little is left.
  assert.equal(drawerHeight({ share: null, room: 600 }), 340);
  assert.equal(drawerHeight({ share: null, room: 420 }), 324);
  assert.equal(drawerHeight({ share: null, room: 390 }), 390);
  assert.equal(drawerHeight({ share: null, room: 300 }), 300);
  assert.equal(drawerHeight({ share: 'full', room: 600 }), 600);
  // A height the user chose is a share of the room.
  assert.equal(drawerHeight({ share: 0.7, room: 600 }), 420);
  assert.equal(drawerHeight({ share: 0.05, room: 600 }), 160);
  assert.equal(drawerHeight({ share: 0.99, room: 600 }), 504);
});

test('row 16: the drawer leaves what is above it its rows and floating buttons', () => {
  assert.equal(drawerHeight({ share: null, room: 500, need: 170 }), 330);
  assert.equal(drawerHeight({ share: null, room: 500, need: 230 }), 500);
  assert.equal(drawerHeight({ share: 0.9, room: 600, need: 250 }), 350);
  // Nothing as low as a drawer fits under them: it takes the whole height.
  assert.equal(drawerHeight({ share: 0.5, room: 300, need: 200 }), 300);
});

test('row 16: a drawer lowered in a short room grows back with it', () => {
  const share = drawerHeight({ share: 0.3, room: 600 }) / 600;
  assert.equal(drawerHeight({ share, room: 900 }), 270);
});

test('row 16: a resize never takes a docked drawer over a field being typed in', () => {
  // A tablet's keyboard leaves the rail short: with no field in use the drawer is full, with one it stays part.
  assert.equal(drawerHeight({ share: null, room: 270 }), 270);
  assert.equal(drawerHeight({ share: null, room: 270, held: true }), 174);
  assert.equal(drawerHeight({ share: null, room: 600, need: 320, held: true }), 280);
  // Beside an open message box a smaller drawer beats covering it, down to the lowest there is.
  assert.equal(drawerHeight({ share: null, room: 500, need: 320, beside: true }), 180);
  assert.equal(drawerHeight({ share: null, room: 500, need: 360, beside: true }), 500);
  // A very small room, and a drawer that had been at full height.
  assert.equal(drawerHeight({ share: 0.5, room: 150, held: true }), 54);
  assert.equal(drawerHeight({ share: 'full', room: 270, held: true }), 174);
  assert.equal(drawerHeight({ share: null, room: 60, held: true }), 0);
  // The dock asks for it on a resize only: the user's own press or drag still goes all the way.
  const dock = source('components/drawer-dock.ts');
  assert.match(dock, /const inUse = field !== null \|\|/);
  assert.match(dock, /const field = asked \? null : fieldInUse\(\);/);
});

test("rows 1 and 2: a hidden rail loads no new screens, on a design's wall or a system's", () => {
  for (const file of ['wall/board-set.ts', 'systems/system-screens.ts']) {
    assert.match(source(file), /\(fullTools && document\.visibilityState === 'hidden'\)/, `${file} waits while hidden`);
    assert.match(source(file), /'visibilitychange'/, `${file} catches up when seen again`);
  }
});

const RAIL_MENU: ViewerMenuInput = { compact: true, isPage: false, copyHtmlTooLarge: false, askForTweaks: true, pageData: 'enabled' };
const ids = (input: ViewerMenuInput): string[] => viewerMenuEntries(input).flatMap((entry) => ('id' in entry ? [entry.id] : []));

test("row 20: the rail's menu holds every entry of the page's menus, each menu in the page's order", () => {
  const rail = ids(RAIL_MENU);
  const page = ids({ ...RAIL_MENU, compact: false });
  for (const id of page) assert.ok(rail.includes(id), `the rail's menu has no ${id}`);
  const inOrder = (wanted: string[]): void => assert.deepEqual(rail.filter((id) => wanted.includes(id)), wanted);
  inOrder(['zip', 'html']);
  inOrder(['path', 'add-to-folder', 'reveal', 'page-data', 'rename', 'delete']);
});

test('rows 11 and 12: Pins has its tick in the menu, and the Present choices sit under Present', () => {
  const entries = viewerMenuEntries({ ...RAIL_MENU, present: { reason: null }, presentChoices: [{ id: 'size:laptop', label: 'Present at Laptop' }], pins: { on: true } });
  const all = entries.flatMap((entry) => ('id' in entry ? [entry.id] : []));
  assert.equal(all[all.indexOf('present') + 1], 'size:laptop');
  const pins = entries.find((entry) => 'id' in entry && entry.id === 'pins');
  assert.ok(pins && 'id' in pins && pins.checked === true);
  assert.ok(!ids(RAIL_MENU).includes('pins'), 'no Pins while editing');
});

// Everything the page's header and wall offer, and where the rail has it. A new page action goes in this list.
const PAGE_ACTIONS: [action: string, file: string, inTheRail: RegExp][] = [
  ['Designs (back)', 'wall/design-view.ts', /label: 'Back to designs'/],
  ['Rename on the title', 'wall/design-view.ts', /dc-title-btn/],
  ['Edit and Play', 'wall/design-view.ts', /dc-toolbar-tools' \}, modeHost/],
  ['Device sizes', 'wall/design-view.ts', /label: 'Sizes'/],
  ['Zoom and Fit', 'wall/design-view.ts', /slots\.railTools, .*zoomGroup/],
  ['Present and its choices', 'wall/design-view.ts', /dc-rail-present/],
  ['Export', 'wall/design-view.ts', /dc-rail-export/],
  ['Drawers under the wall', 'wall/design-view.ts', /railDocksDrawers/],
  ['Comments and Versions', 'wall/feature-findability.ts', /compactActions\.append\(chip\.el, versions\)/],
  ['Tweaks', 'wall/feature-tweaks.ts', /compactActions\.insertBefore\(railButton/],
  ['Checks', 'wall/feature-checks.ts', /ctx\.slots\.compactActions/],
  ['Design system', 'wall/feature-system.ts', /ctx\.slots\.railTools/],
  ['The bottom row: note, sticky, section, arrow, drawings and link card', 'wall/feature-draw.ts', /surface: ctx\.surface[\s\S]*ctx\.slots\.overlay\.append\(bar\.el\)/],
  ['Layers', 'wall/feature-layers.ts', /ctx\.slots\.railRowSlot/],
  ['Find and replace', 'wall/feature-find.ts', /ctx\.slots\.railRowSlot/],
  ['Tidy up', 'wall/feature-arrange.ts', /ctx\.slots\.railRowSlot/],
  ['Wall: add and every wall action', 'wall/feature-walls.ts', /openManage/],
  ['Wall: rename and reorder by key', 'wall/feature-walls.ts', /'F2'/],
  ['Wall: reorder by drag', 'wall/feature-walls.ts', /dc-wall-row-main[\s\S]*pointermove|pointermove[\s\S]*reorderWalls/],
];

test('every action of the page has a place in the rail', () => {
  for (const [action, file, inTheRail] of PAGE_ACTIONS) assert.match(source(file), inTheRail, `${action}: not in the rail (${file})`);
});

test('row 8: the wall decides Keep by the label, not by the rail', () => {
  assert.doesNotMatch(source('wall/board-set.ts'), /onPage = !options\.compact/);
  assert.match(source('wall/board-set.ts'), /keepAsButton/);
});

// ---------------------------------------------------------------- R5: whiteboard, data page, Present

test('row 25: the whiteboard minimap starts open in the rail, and as the button under 400 px', () => {
  assert.deepEqual(mapDefaults('rail'), { available: true, on: true });
  assert.deepEqual(mapDefaults('phone'), { available: false, on: false });
  assert.equal(mapShown({ startsClosed: false, wanted: true, visit: null }), true);
  assert.equal(mapShown({ startsClosed: false, wanted: false, visit: null }), false, 'Hide is kept');
  assert.equal(mapShown({ startsClosed: true, wanted: true, visit: null }), false, 'narrow: the button');
  assert.equal(mapShown({ startsClosed: true, wanted: true, visit: true }), true, 'opened for this visit');
  assert.equal(mapShown({ startsClosed: false, wanted: true, visit: false }), false);
  assert.match(source('whiteboard/minimap.ts'), /minimapPlan/);
});

test('row 26: the whiteboard docks its drawers as the canvas does', () => {
  const editor = source('whiteboard/editor/board-editor.ts');
  assert.match(editor, /railDocksDrawers/);
  assert.match(editor, /mountDrawerDock/);
});

test("row 27: the data page's rail menu holds every action of the page", () => {
  const input = { phone: false, sourcesInMenu: true, present: { reason: null }, readAloud: { support: 'yes' as const, reading: false }, exports: [{ id: 'export:pdf', label: 'PDF' }] };
  const rail = dataViewerMenuEntries({ ...input, compact: true }).flatMap((entry) => ('id' in entry ? [entry.id] : []));
  for (const id of ['chat', 'sources', 'present', 'read-aloud', 'export:pdf', 'path', 'reveal']) assert.ok(rail.includes(id), `no ${id}`);
});

test('row 28: the Present bar hides in the rail as on the page, never on a phone, never while in use', () => {
  const idle = { idle: true, focusInside: false, menuOpen: false, cardOpen: false, armed: false, hovered: false };
  assert.equal(barHides({ ...idle, phone: false }), true);
  assert.equal(barHides({ ...idle, phone: true }), false);
  assert.equal(barHides({ ...idle, phone: false, focusInside: true }), false);
  assert.equal(barHides({ ...idle, phone: false, menuOpen: true }), false);
});

test('row 28: full screen is off with the way out when the host refuses, and only in the rail of a computer or tablet', () => {
  assert.equal(RAIL_FULLSCREEN_OFF, 'Full screen isn’t available in this panel.');
  assert.equal(fullscreenOffReason({ surface: 'rail', phone: false, allowed: false }), RAIL_FULLSCREEN_OFF);
  assert.equal(fullscreenOffReason({ surface: 'rail', phone: false, allowed: true }), null);
  assert.equal(fullscreenOffReason({ surface: 'rail', phone: true, allowed: false }), null);
  assert.equal(fullscreenOffReason({ surface: 'page', phone: false, allowed: false }), null);
  const menu = presentMenuEntries({ surface: 'rail', viewports: [], viewport: 'laptop', canvas: true, hasDirections: false, includeDirections: false, pinsFolded: false, pinsShown: true, comment: true, fullscreen: false, fullscreenOff: RAIL_FULLSCREEN_OFF, inFullscreen: false });
  const entry = menu.find((item) => 'id' in item && item.id === 'fullscreen');
  assert.ok(entry && 'id' in entry && entry.disabled === true && entry.reason === RAIL_FULLSCREEN_OFF);
});

// A design system's page, and where the rail of a computer or tablet has it (rows 22 to 24).
const SYSTEM_ACTIONS: [action: string, file: string, inTheRail: RegExp][] = [
  ['Edit values, with Save and Undo', 'systems/system-page.ts', /dirty\(\) && tools/],
  ['The section docked under the board', 'systems/system-page.ts', /mountDrawerDock/],
  ['Asset groups and files', 'systems/system-page.ts', /tools && section === 'assets'/],
  ['Re-sync', 'systems/system-page.ts', /canResync = \(\): boolean => tools/],
  ['Reveal', 'systems/system-page.ts', /id: 'reveal'/],
  ['Every screen on one wall, 12 live', 'systems/system-screens.ts', /oneAtATime \? RAIL_LIVE_FRAMES_MAX : PAGE_LIVE_FRAMES_MAX/],
];

test('every action of a design system page has a place in the rail', () => {
  for (const [action, file, inTheRail] of SYSTEM_ACTIONS) assert.match(source(file), inTheRail, `${action}: not in the rail (${file})`);
});
