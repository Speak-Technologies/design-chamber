import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DesignDetailResponse } from '../../src/shared/api.ts';
import { SCREENS_MAX, SCREENS_PER_WALL_MAX, WALLS_MAX } from '../../src/shared/limits.ts';
import type { Screen } from '../../src/shared/types.ts';
import type { MenuEntry } from '../../src/ui/components/kit.ts';
import {
  addOffReason,
  cameraOf,
  cleanWallName,
  countText,
  deleteDestination,
  deleteMoveOffReason,
  deleteOffReason,
  deleteWords,
  droppedOrder,
  duplicateOffReason,
  hiddenLine,
  includeWallsEntry,
  moveOffReason,
  movingScreens,
  moveTargets,
  movedOrder,
  nameProblem,
  presentScope,
  presentTitle,
  readWallPrefs,
  rememberCamera,
  scopeDetail,
  screensOfKeys,
  stepWallName,
  suggestedWallName,
  wallMenuEntries,
  wallPrefsKey,
  wallRequest,
  wallsOffReason,
  wallsViewOf,
  WALLS_UNREADABLE,
  WALLS_VIEWING,
  wallGoneSentence,
} from '../../src/ui/model/walls-model.ts';

const screen = (id: string, wall?: string): Screen => ({ id, title: id.toUpperCase(), file: `screens/${id}.html`, ...(wall !== undefined ? { wall } : {}) });
const LAPTOP = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };

const detailOf = (screens: Screen[], walls?: { id: string; name: string }[], layout: DesignDetailResponse['layout'] = null): Pick<DesignDetailResponse, 'design' | 'layout'> =>
  ({ design: { kind: 'canvas', screens, viewports: [LAPTOP], ...(walls ? { walls } : {}) }, layout }) as unknown as Pick<DesignDetailResponse, 'design' | 'layout'>;

const two = detailOf([screen('home', 'site'), screen('pricing', 'site'), screen('admin', 'admin')], [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }]);

type Action = Extract<MenuEntry, { id: string }>;
const entry = (entries: MenuEntry[], id: string): Action => {
  const found = entries.find((item): item is Action => 'id' in item && item.id === id);
  assert.ok(found, `entry ${id}`);
  return found;
};

// ---- the view ----

test('a canvas with no walls has one, Main, open, and the strip has nothing to switch', () => {
  const view = wallsViewOf(detailOf([screen('home')]), null);
  assert.deepEqual(view.walls, [{ id: 'main', name: 'Main', shown: 1, total: 1 }]);
  assert.equal(view.open, 'main');
  assert.equal(view.several, false);
});

test('the walls come in order with their counts, and the open one is the one asked for when it is there', () => {
  const view = wallsViewOf(two, 'admin');
  assert.deepEqual(view.walls.map((wall) => [wall.id, wall.name, wall.shown]), [['site', 'Site', 2], ['admin', 'Admin', 1]]);
  assert.equal(view.open, 'admin');
  assert.equal(view.several, true);
});

test('a remembered wall that is gone opens the first', () => {
  assert.equal(wallsViewOf(two, 'deleted').open, 'site');
  assert.equal(wallsViewOf(two, null).open, 'site');
});

test('the user’s layout.json wins: a rename and an order show', () => {
  const layout = { sha: 'x', state: 'ok', warnings: [], layout: { schema: 'design-chamber/layout@1', walls: { names: { site: 'Marketing' }, order: ['admin', 'site'] } } } as unknown as DesignDetailResponse['layout'];
  const view = wallsViewOf(detailOf(two.design.screens, [...(two.design.walls ?? [])], layout), null);
  assert.deepEqual(view.walls.map((wall) => wall.name), ['Admin', 'Marketing']);
});

test('the wall is fed only the open wall’s screens, and the full detail when one wall holds them all', () => {
  const full = { ...two, files: {}, comments: [] } as unknown as DesignDetailResponse;
  const admin = scopeDetail(full, wallsViewOf(two, 'admin'));
  assert.deepEqual(admin.design.screens.map((one) => one.id), ['admin']);
  const site = scopeDetail(full, wallsViewOf(two, 'site'));
  assert.deepEqual(site.design.screens.map((one) => one.id), ['home', 'pricing']);
  const single = { design: { kind: 'canvas', screens: [screen('a')], viewports: [LAPTOP] }, layout: null } as unknown as DesignDetailResponse;
  assert.equal(scopeDetail(single, wallsViewOf(single, null)), single);
});

test('screens past the wall’s cap are not on it, and the line says how many', () => {
  const many = Array.from({ length: SCREENS_PER_WALL_MAX + 3 }, (_, n) => screen(`s${n + 1}`));
  const view = wallsViewOf(detailOf(many), null);
  const tab = view.walls[0];
  assert.ok(tab);
  assert.equal(tab.shown, SCREENS_PER_WALL_MAX);
  assert.equal(tab.total, SCREENS_PER_WALL_MAX + 3);
  assert.equal(countText(tab), `${SCREENS_PER_WALL_MAX} of ${SCREENS_PER_WALL_MAX + 3} screens`);
  assert.match(hiddenLine(tab) ?? '', /3 more screens aren’t shown until some move to another wall\./);
  assert.equal(hiddenLine({ name: 'Main', shown: 2, total: 2 }), null);
});

// ---- what is remembered ----

test('prefs are read field by field: an odd wall id, a camera with NaN or a scale out of range is dropped', () => {
  const prefs = readWallPrefs({
    wall: 'admin',
    includeOthers: true,
    cameras: { site: { x: 10, y: -4, scale: 0.5 }, 'Bad Id': { x: 0, y: 0, scale: 1 }, nan: { x: Number.NaN, y: 0, scale: 1 }, huge: { x: 0, y: 0, scale: 99 }, text: { x: '1', y: 0, scale: 1 } },
  });
  assert.equal(prefs.wall, 'admin');
  assert.equal(prefs.includeOthers, true);
  assert.deepEqual(Object.keys(prefs.cameras), ['site']);
  assert.deepEqual(readWallPrefs('nope'), { wall: null, cameras: {}, includeOthers: false });
  assert.deepEqual(readWallPrefs({ wall: 'Not An Id' }).wall, null);
});

test('a wall named constructor keeps its own camera, and a camera is read by own key only', () => {
  const prefs = readWallPrefs(JSON.parse('{"cameras":{"constructor":{"x":1,"y":2,"scale":1},"__proto__":{"x":3,"y":3,"scale":1}}}'));
  assert.deepEqual(cameraOf(prefs, 'constructor'), { x: 1, y: 2, scale: 1 });
  assert.equal(cameraOf(prefs, 'toString'), null);
  assert.equal(cameraOf(prefs, 'missing'), null);
});

test('remembering a camera keeps the other walls’ and drops a wall that is gone', () => {
  const start = readWallPrefs({ cameras: { site: { x: 1, y: 1, scale: 1 }, old: { x: 9, y: 9, scale: 1 } } });
  const next = rememberCamera(start, 'admin', { x: 5, y: 6, scale: 2 }, ['site', 'admin']);
  assert.deepEqual(Object.keys(next.cameras).sort(), ['admin', 'site']);
  assert.deepEqual(cameraOf(next, 'admin'), { x: 5, y: 6, scale: 2 });
  assert.equal(Object.keys(rememberCamera(next, 'admin', null, ['site', 'admin']).cameras).includes('admin'), false);
  assert.equal(wallPrefsKey('coffee'), 'walls:coffee');
});

// ---- requests and why an action is off ----

test('a request carries the screen list stamp and the layout.json hash the view last saw', () => {
  const detail = { screensStamp: 'stamp-1', layout: { sha: 'abc', state: 'ok', layout: null, warnings: [] } } as unknown as DesignDetailResponse;
  assert.deepEqual(wallRequest(detail, { kind: 'add', name: 'Admin' }), { op: 'wall', screens: 'stamp-1', base: 'abc', action: { kind: 'add', name: 'Admin' } });
  assert.equal(wallRequest({ ...detail, layout: null }, { kind: 'add', name: 'A' })?.base, null);
  assert.equal(wallRequest({ ...detail, screensStamp: null }, { kind: 'add', name: 'A' }), null);
});

test('walls cannot change while an old version is on show, with no design.json, or with an unreadable layout.json', () => {
  const ok = { designJson: 'ok', screensStamp: 's', layout: null } as unknown as Pick<DesignDetailResponse, 'designJson' | 'layout' | 'screensStamp'>;
  assert.equal(wallsOffReason({ viewing: false, detail: ok }), null);
  assert.equal(wallsOffReason({ viewing: true, detail: ok }), WALLS_VIEWING);
  assert.match(wallsOffReason({ viewing: false, detail: { ...ok, designJson: 'missing' } }) ?? '', /no design\.json yet, so its walls can’t be changed here/);
  assert.equal(wallsOffReason({ viewing: false, detail: { ...ok, layout: { sha: 'x', state: 'unreadable', layout: null, warnings: [] } } }), WALLS_UNREADABLE);
});

test('the caps say which one stops an action: 20 walls, the last wall, a copy past 40 or 120', () => {
  const view = wallsViewOf(two, null);
  assert.equal(addOffReason(view), null);
  const full = { ...view, walls: Array.from({ length: WALLS_MAX }, (_, n) => ({ id: `w${n}`, name: `W${n}`, shown: 0, total: 0 })) };
  assert.equal(addOffReason(full), 'A canvas holds up to 20 walls.');
  assert.equal(deleteOffReason(view), null);
  assert.equal(deleteOffReason(wallsViewOf(detailOf([screen('a')]), null)), 'A canvas keeps at least one wall, so this one can’t be deleted.');
  assert.equal(duplicateOffReason(view, 3, 'site'), null);
  assert.equal(duplicateOffReason(full, 3, 'w0'), 'A canvas holds up to 20 walls.');
  assert.match(duplicateOffReason({ ...view, walls: [{ id: 'big', name: 'Big', shown: 40, total: 44 }, { id: 'b', name: 'B', shown: 0, total: 0 }] }, 44, 'big') ?? '', /can’t be copied whole/);
  assert.equal(duplicateOffReason(view, SCREENS_MAX - 1, 'site'), `A canvas holds up to ${SCREENS_MAX} screens.`);
});

// ---- names ----

test('a new wall’s name is the first free "Wall n"', () => {
  assert.equal(suggestedWallName(wallsViewOf(two, null)), 'Wall 3');
  const named = detailOf(two.design.screens, [{ id: 'site', name: 'Wall 2' }, { id: 'admin', name: 'Admin' }]);
  assert.equal(suggestedWallName(wallsViewOf(named, null)), 'Wall 3');
  assert.equal(suggestedWallName(wallsViewOf(detailOf([screen('a')]), null)), 'Wall 2');
});

test('a name is checked where it is typed: empty, too long, two lines, and one already used (ignoring case)', () => {
  const view = wallsViewOf(two, null);
  assert.equal(nameProblem('Checkout', view, null), null);
  assert.match(nameProblem('   ', view, null) ?? '', /1 to 40 characters on one line/);
  assert.match(nameProblem('x'.repeat(41), view, null) ?? '', /1 to 40 characters/);
  assert.match(nameProblem('a\nb', view, null) ?? '', /on one line/);
  assert.equal(nameProblem('admin', view, null), 'There’s already a wall called "admin". Choose another name.');
  assert.equal(nameProblem('ADMIN', view, 'admin'), null, 'a wall may keep its own name in another case');
  assert.equal(cleanWallName('  Checkout  '), 'Checkout');
  assert.equal(cleanWallName(''), null);
});

// ---- order ----

test('moving a wall one place goes to a neighbour and stops at the ends; a drop to the same slot is nothing to save', () => {
  const three = detailOf([screen('a', 'a'), screen('b', 'b'), screen('c', 'c')], [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }]);
  const view = wallsViewOf(three, null);
  assert.deepEqual(movedOrder(view, 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(movedOrder(view, 'b', 1), ['a', 'c', 'b']);
  assert.equal(movedOrder(view, 'a', -1), null);
  assert.equal(movedOrder(view, 'c', 1), null);
  assert.equal(movedOrder(view, 'zzz', 1), null);
  assert.deepEqual(droppedOrder(view, 'a', 2), ['b', 'c', 'a']);
  assert.deepEqual(droppedOrder(view, 'c', 0), ['c', 'a', 'b']);
  assert.equal(droppedOrder(view, 'b', 1), null);
});

// ---- the menu ----

test('a wall’s menu: Rename, Duplicate…, Move left, Move right, Delete…; an end wall says it is already there', () => {
  const view = wallsViewOf(two, null);
  const entries = wallMenuEntries({ view, id: 'site', off: null, designScreens: 3, axis: 'horizontal' });
  assert.deepEqual(entries.filter((item): item is Action => 'id' in item).map((item) => item.label), ['Rename', 'Duplicate…', 'Move left', 'Move right', 'Delete…']);
  assert.equal(entry(entries, 'earlier').disabled, true);
  assert.equal(entry(entries, 'earlier').reason, 'It is already first.');
  assert.equal(entry(entries, 'later').disabled, undefined);
  assert.equal(entry(entries, 'delete').destructive, true);
  const last = wallMenuEntries({ view, id: 'admin', off: null, designScreens: 3, axis: 'vertical' });
  assert.deepEqual(last.filter((item): item is Action => 'id' in item).map((item) => item.label), ['Rename', 'Duplicate…', 'Move up', 'Move down', 'Delete…']);
  assert.equal(entry(last, 'later').reason, 'It is already last.');
});

test('with a whole-design reason every change entry is off and says why', () => {
  const entries = wallMenuEntries({ view: wallsViewOf(two, null), id: 'site', off: WALLS_VIEWING, designScreens: 3, axis: 'horizontal' });
  for (const item of entries) if ('id' in item) assert.deepEqual([item.disabled, item.reason], [true, WALLS_VIEWING]);
});

test('the last wall cannot be deleted from its menu', () => {
  const view = wallsViewOf(detailOf([screen('a')]), null);
  assert.equal(entry(wallMenuEntries({ view, id: 'main', off: null, designScreens: 1, axis: 'horizontal' }), 'delete').reason, 'A canvas keeps at least one wall, so this one can’t be deleted.');
});

// ---- move screens ----

test('selected board keys give their screens once: boards by id, a row by its first screen', () => {
  assert.deepEqual(screensOfKeys(['a:home@laptop', 'a:home@phone', 'r:pricing', 'a:checkout-2@laptop', 'x:odd', 'a:']), ['home', 'pricing', 'checkout-2']);
  assert.deepEqual(screensOfKeys([]), []);
});

const tabs = (open: string, list: Array<[string, string, number]>) => ({ ...wallsViewOf(two, open), open, walls: list.map(([id, name, total]) => ({ id, name, shown: Math.min(total, SCREENS_PER_WALL_MAX), total })) });

test('the places a selection can go are the other walls, each with its count; one with no room says so', () => {
  const view = tabs('site', [['site', 'Site', 2], ['admin', 'Admin', 1], ['full', 'Full', 40]]);
  const targets = moveTargets(view, ['home', 'pricing']);
  assert.deepEqual(targets.map((target) => [target.id, target.count, target.off]), [['admin', '1 screen', null], ['full', '40 screens', 'Full holds up to 40 screens, so these 2 screens can’t move there.']]);
  assert.equal(moveTargets(view, ['home'])[1]?.off, 'Full holds up to 40 screens, so this screen can’t move there.');
});

test('a wall takes screens up to 40 and not one more: 39 + 1 fits, 39 + 2 and 40 + 1 do not (exact boundary)', () => {
  const near = tabs('site', [['site', 'Site', 2], ['near', 'Near', SCREENS_PER_WALL_MAX - 1]]);
  assert.equal(moveTargets(near, ['home'])[0]?.off, null, '39 + 1 = 40 fits');
  assert.equal(moveTargets(near, ['home', 'pricing'])[0]?.off, 'Near holds up to 40 screens, so these 2 screens can’t move there.');
  const full = tabs('site', [['site', 'Site', 2], ['full', 'Full', SCREENS_PER_WALL_MAX]]);
  assert.match(moveTargets(full, ['home'])[0]?.off ?? '', /can’t move there/, '40 + 1 = 41 does not');
});

test('a screen already on the target wall does not count against it', () => {
  const view = { ...tabs('site', [['site', 'Site', 2], ['admin', 'Admin', SCREENS_PER_WALL_MAX]]) };
  assert.equal(moveTargets(view, ['admin'])[0]?.off, null, 'it is on Admin already, so 40 stays 40');
});

test('a flow moves whole: one selected step counts every step of its flow, so a wall with 38 is off for a 3-step flow', () => {
  const steps = ['one', 'two', 'three'].map((id) => ({ ...screen(id, 'site'), flow: { key: 'checkout', name: 'Checkout' } }) as Screen);
  const design = { screens: [...steps, screen('other', 'site')], viewports: [LAPTOP] } as unknown as DesignDetailResponse['design'];
  assert.deepEqual(movingScreens(design, ['two']), ['one', 'two', 'three']);
  assert.deepEqual(movingScreens(design, ['two', 'other', 'one']), ['one', 'two', 'three', 'other'], 'each screen once');
  assert.deepEqual(movingScreens(design, ['other']), ['other']);
  assert.deepEqual(movingScreens(design, ['nope']), ['nope']);
  const view = tabs('site', [['site', 'Site', 4], ['near', 'Near', 38], ['room', 'Room', 37]]);
  const moving = movingScreens(design, ['two']);
  assert.match(moveTargets(view, moving)[0]?.off ?? '', /these 3 screens can’t move there/, '38 + 3 = 41');
  assert.equal(moveTargets(view, moving)[1]?.off, null, '37 + 3 = 40');
});

test('Move to wall is off with one wall, with nothing selected, or when walls cannot change', () => {
  const several = wallsViewOf(two, null);
  assert.equal(moveOffReason(several, 1, null), null);
  assert.equal(moveOffReason(several, 0, null), 'Select a screen first.');
  assert.equal(moveOffReason(several, 1, WALLS_VIEWING), WALLS_VIEWING);
  assert.equal(moveOffReason(wallsViewOf(detailOf([screen('a')]), null), 1, null), 'Add another wall first, then move screens to it.');
});

// ---- delete ----

test('the delete sheet names the wall, the count and where the screens would go', () => {
  const words = deleteWords('Admin', 4, 'Site');
  assert.equal(words.title, 'Delete Admin?');
  assert.match(words.body, /Admin has 4 screens\. Choose what happens to them\./);
  assert.equal(words.move, 'Move them to Site');
  assert.equal(words.trash, 'Move to trash');
  assert.equal(deleteWords('Admin', 1, 'Site').move, 'Move it to Site');
  assert.equal(deleteDestination(wallsViewOf(two, null), 'site')?.id, 'admin');
  assert.equal(deleteDestination(wallsViewOf(detailOf([screen('a')]), null), 'main'), null);
});

test('Move them to the other wall is off, with the service sentence, when that wall has no room', () => {
  const full = detailOf(
    [...Array.from({ length: 40 }, (_, n) => screen(`s${n}`, 'site')), screen('a', 'admin'), screen('b', 'admin')],
    [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }],
  );
  const view = wallsViewOf(full, null);
  assert.equal(deleteMoveOffReason(view, 'admin'), 'Site holds up to 40 screens, so these 2 screens can’t move there.');
  assert.equal(deleteMoveOffReason(view, 'site'), 'Admin holds up to 40 screens, so these 40 screens can’t move there.');
  assert.equal(deleteMoveOffReason(wallsViewOf(two, null), 'admin'), null);
  assert.equal(deleteMoveOffReason(wallsViewOf(detailOf([screen('a')]), null), 'main'), null, 'one wall: nothing to move to');
});

// ---- Present and the other surfaces ----

test('Present has a scope only when there are several walls; the menu switch says which it is', () => {
  const view = wallsViewOf(two, 'admin');
  assert.equal(presentScope(view, false)?.open, 'admin');
  assert.equal(presentScope(wallsViewOf(detailOf([screen('a')]), null), true), null);
  const off = includeWallsEntry(view, false);
  assert.deepEqual(off.map((item) => ('id' in item ? [item.id, item.label, item.hint] : '-')), ['-', ['walls', 'Include other walls: off', 'Admin']]);
  assert.equal((includeWallsEntry(view, true)[1] as Action).label, 'Include other walls: on');
  assert.deepEqual(includeWallsEntry(wallsViewOf(detailOf([screen('a')]), null), false), []);
});

test('the Present button names the wall it shows', () => {
  assert.equal(presentTitle(null, false), 'Present one screen at a time (P)');
  assert.equal(presentTitle(wallsViewOf(two, 'admin'), false), 'Present Admin, one screen at a time (P)');
  assert.equal(presentTitle(wallsViewOf(two, 'admin'), true), 'Present every wall, one screen at a time (P)');
});

test('a step’s wall is named from where its screen is', () => {
  const view = wallsViewOf(two, null);
  assert.equal(stepWallName(view.resolution, 'admin'), 'Admin');
  assert.equal(stepWallName(view.resolution, 'home'), 'Site');
  assert.equal(stepWallName(view.resolution, null), null);
  assert.equal(stepWallName(view.resolution, 'nope'), null);
});

test('the open wall removed by someone else: what shows now, in a quiet sentence', () => {
  assert.equal(wallGoneSentence('Admin', 'Site'), 'The Admin wall was removed. Showing Site.');
  assert.equal(wallGoneSentence('Back wall', 'Main'), 'The Back wall was removed. Showing Main.');
});
