// resolveWalls (library and canvas AD-C4): agent walls, user renames win, removed walls, groups never
// split, caps. Mutation named in LIB §Q: let a flow split across walls.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LAYOUT_SCHEMA, type LayoutJson } from '../../src/shared/layout-json.ts';
import { SCREENS_PER_WALL_MAX, WALLS_MAX } from '../../src/shared/limits.ts';
import type { AgentWall, Screen, Viewport } from '../../src/shared/types.ts';
import { DEFAULT_WALL, findWall, newWallId, resolveWalls } from '../../src/shared/walls.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id, file: `screens/${id}.html`, ...over });
const layout = (over: Omit<LayoutJson, 'schema'>): LayoutJson => ({ schema: LAYOUT_SCHEMA, ...over });
const design = (screens: Screen[], walls?: AgentWall[]) => ({ screens, viewports: [LAPTOP], ...(walls ? { walls } : {}) });

test('no walls anywhere: one wall "Main" holding every screen', () => {
  const resolved = resolveWalls(design([screen('home'), screen('about')]), null);
  assert.deepEqual(resolved.walls, [{ ...DEFAULT_WALL, source: 'default' }]);
  assert.deepEqual([...resolved.wallOf], [['home', 'main'], ['about', 'main']]);
  assert.deepEqual(resolved.problems, []);
});

test('agent walls and screens; a screen naming an unknown wall goes to the first with a problem', () => {
  const resolved = resolveWalls(design([screen('home', { wall: 'admin' }), screen('about'), screen('lost', { wall: 'nowhere' })], [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }]), null);
  assert.deepEqual(resolved.walls.map((wall) => wall.id), ['site', 'admin']);
  assert.equal(resolved.wallOf.get('home'), 'admin');
  assert.equal(resolved.wallOf.get('about'), 'site');
  assert.equal(resolved.wallOf.get('lost'), 'site');
  assert.deepEqual(resolved.problems, [{ code: 'unknown-wall', screen: 'lost', wall: 'nowhere' }]);
});

test("the user's names, order, added walls, removals and moves win over the agent's", () => {
  const agent = design([screen('home', { wall: 'admin' }), screen('about', { wall: 'site' })], [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }]);
  const resolved = resolveWalls(
    agent,
    layout({ walls: { added: [{ id: 'ideas', name: 'Ideas' }], names: { site: 'Website' }, order: ['ideas', 'site'], removed: ['admin'] }, screenWall: { about: 'ideas' } }),
  );
  assert.deepEqual(resolved.walls, [{ id: 'ideas', name: 'Ideas', source: 'user' }, { id: 'site', name: 'Website', source: 'agent' }]);
  assert.equal(resolved.wallOf.get('home'), 'site', 'a screen on a removed wall goes to the home wall (the first before the order)');
  assert.equal(resolved.home, 'site');
  assert.equal(resolved.wallOf.get('about'), 'ideas', "the user's move wins");
  assert.deepEqual(resolved.problems, [
    { code: 'renamed-wall', wall: 'site', agentName: 'Site', userName: 'Website' },
    { code: 'removed-wall', screen: 'home', wall: 'admin' },
    { code: 'moved-screen', screen: 'about', agentWall: 'site', userWall: 'ideas' },
  ]);
  assert.equal(findWall(resolved, 'WEBSITE').id, 'site');
  assert.equal(findWall(resolved, 'site').id, 'site');
  assert.equal(findWall(resolved, 'gone').id, 'ideas');
});

test('reordering walls never moves a screen: unmarked screens and notes stay on the home wall', () => {
  const screens = [screen('home'), screen('about'), screen('idea', { wall: 'ideas' })];
  const added = { added: [{ id: 'main', name: 'Main' }, { id: 'ideas', name: 'Ideas' }] };
  const before = resolveWalls(design(screens), layout({ walls: added }));
  const after = resolveWalls(design(screens), layout({ walls: { ...added, order: ['ideas', 'main'] } }));
  assert.deepEqual(after.walls.map((wall) => wall.id), ['ideas', 'main']);
  assert.deepEqual([...after.wallOf], [...before.wallOf]);
  assert.deepEqual([...after.wallOf], [['home', 'main'], ['about', 'main'], ['idea', 'ideas']]);
  assert.equal(after.home, 'main');
  // With agent walls, home is the agent's first, wherever the user puts it.
  const agent = resolveWalls(design([screen('home')], [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }]), layout({ walls: { order: ['admin', 'site'] } }));
  assert.deepEqual([agent.home, agent.wallOf.get('home')], ['site', 'site']);
});

test('every agent wall removed and none added still leaves one wall', () => {
  const resolved = resolveWalls(design([screen('home', { wall: 'a' })], [{ id: 'a', name: 'A' }]), layout({ walls: { removed: ['a'] } }));
  assert.equal(resolved.walls.length, 1);
  assert.equal(resolved.wallOf.get('home'), resolved.walls[0]?.id);
});

test('a group never spans walls: a flow, a row group and a direction row follow their first screen', () => {
  const flow = { key: 'checkout', name: 'Checkout' };
  const row = { key: 'cards', name: 'Cards' };
  const screens = [
    screen('cart', { flow, wall: 'one' }),
    screen('pay', { flow, wall: 'two' }),
    screen('done', { flow }),
    screen('card-a', { row, wall: 'two' }),
    screen('card-b', { row, wall: 'one' }),
    screen('pricing', { wall: 'one' }),
    screen('pricing-b', { wall: 'two', direction: { of: 'pricing', letter: 'A', name: 'Bold' } }),
  ];
  const resolved = resolveWalls(design(screens, [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }]), layout({ screenWall: { done: 'two' } }));
  for (const id of ['cart', 'pay', 'done']) assert.equal(resolved.wallOf.get(id), 'one', id);
  for (const id of ['card-a', 'card-b']) assert.equal(resolved.wallOf.get(id), 'two', id);
  for (const id of ['pricing', 'pricing-b']) assert.equal(resolved.wallOf.get(id), 'one', id);
});

test(`caps: ${WALLS_MAX} walls, ${SCREENS_PER_WALL_MAX} screens on one wall`, () => {
  const walls = Array.from({ length: WALLS_MAX }, (_, index) => ({ id: `w${index}`, name: `W${index}` }));
  const resolved = resolveWalls(design([screen('home')], walls), layout({ walls: { added: [{ id: 'extra', name: 'Extra' }] } }));
  assert.equal(resolved.walls.length, WALLS_MAX);
  assert.ok(resolved.problems.some((problem) => problem.code === 'too-many-walls'));

  const many = Array.from({ length: SCREENS_PER_WALL_MAX + 2 }, (_, index) => screen(`s${index}`));
  const full = resolveWalls(design(many), null);
  assert.deepEqual([...full.hidden], [`s${SCREENS_PER_WALL_MAX}`, `s${SCREENS_PER_WALL_MAX + 1}`]);
  assert.deepEqual(full.problems, [{ code: 'wall-full', wall: 'main', hidden: [...full.hidden] }]);
});

// QA PR 2 round 1: `constructor` is a valid wall and screen id, and the layout's records are plain objects, so a
// lookup must read own keys only. Ids that cannot come out of a parsed file (`toString`, `__proto__`) are given
// straight to the function too.
test('a wall or screen named like an Object property is plain data', () => {
  const ids = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__'];
  const walls = ids.map((id, index) => ({ id, name: `Wall ${index}` }));
  const screens = ids.map((id) => screen(id, { wall: id }));
  for (const stored of [null, layout({}), layout({ walls: { names: {} }, screenWall: {} })]) {
    const resolved = resolveWalls(design(screens, walls), stored);
    assert.deepEqual(resolved.walls, walls.map((wall) => ({ ...wall, source: 'agent' })));
    assert.deepEqual([...resolved.wallOf], ids.map((id) => [id, id]));
    assert.deepEqual(resolved.problems, []);
    assert.equal(findWall(resolved, 'constructor').name, 'Wall 0');
    assert.equal(findWall(resolved, 'Wall 1').id, 'toString');
  }
  // The user's own entries under those ids still win.
  const renamed = resolveWalls(design(screens, walls), layout({ walls: { names: { constructor: 'Build' } }, screenWall: { constructor: 'toString' } }));
  assert.equal(findWall(renamed, 'constructor').name, 'Build');
  assert.equal(renamed.wallOf.get('constructor'), 'toString');
});

test('a new wall id spells letters out in ASCII: accents dropped, ß as ss, never a hyphen in the middle of a word', () => {
  assert.equal(newWallId('Straße', new Set()), 'strasse');
  assert.equal(newWallId('Café Ökonomie', new Set()), 'cafe-okonomie');
  assert.equal(newWallId('Cafe\u0301', new Set()), 'cafe');
  assert.equal(newWallId('Straße', new Set(['strasse'])), 'strasse-2');
  assert.equal(newWallId('日本', new Set()), 'wall');
});
