// Op `wall` end to end over the REAL store, versions and edits queue (library and canvas AD-C4, WP-C3):
// add, rename, reorder, move, duplicate and delete. Risk tests: duplicate is all or nothing at the
// 120-screen and 40-per-wall caps and with a stale base; a group never splits across walls (on a move
// and in the copies); delete trashes or moves, never hard-deletes; one version, one undo, one ledger
// line; a screen file or layout.json that is a link is never read through or written through.
// Mutations named in LIB §Q: a partial duplicate at the cap; a flow split across walls.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';

import type { EditResponse } from '../../../src/shared/api.ts';
import { parseDesignJsonText } from '../../../src/shared/design-json.ts';
import { LAYOUT_SCHEMA, parseLayoutText } from '../../../src/shared/layout-json.ts';
import { SCREENS_MAX, SCREENS_PER_WALL_MAX, WALLS_MAX } from '../../../src/shared/limits.ts';
import { SCREEN_LIST_STALE_MESSAGE, SCREENS_CAP_MESSAGE } from '../../../src/shared/screen-ops.ts';
import type { HandEdit, JsonObject, VersionEntry } from '../../../src/shared/types.ts';
import { resolveWalls } from '../../../src/shared/walls.ts';
import type { DesignStore } from '../../../src/service/context.ts';
import { parseHandEdit, UNDO_STEPS_MAX } from '../../../src/service/edits/file.ts';
import {
  BAD_WALL_REQUEST_MESSAGE,
  LAST_WALL_MESSAGE,
  WALL_LAYOUT_UNREADABLE_MESSAGE,
  WALL_NAME_MESSAGE,
  WALL_NOT_CANVAS_MESSAGE,
  WALL_STALE_MESSAGE,
  WALL_TOO_FULL_TO_COPY_MESSAGE,
  WALLS_CAP_MESSAGE,
  wallFullMessage,
  wallNameTakenMessage,
} from '../../../src/service/edits/ops-walls.ts';
import { createEditService, STALE_MESSAGES, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { DESIGN_JSON_BUSY_MESSAGE } from '../../../src/service/store.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createCore, type Core } from './harness.ts';

const START = Date.parse('2026-12-01T12:00:00.000Z');
const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

type Rig = { core: Core; clock: { now: number }; edits: EditService; at(rel: string): string; read(rel: string): Promise<string> };

const setup = async (t: TestContext, store?: (real: DesignStore) => DesignStore): Promise<Rig> => {
  const clock = { now: START };
  const core = await createCore(t, { now: () => new Date(clock.now) });
  t.after(() => core.stop());
  const used = store ? store(core.store) : core.store;
  const edits = createEditService({
    store: used,
    versions: createVersionsService({ store: used, hub: core.ctx.hub, log: core.ctx.log, onDispose: core.ctx.onDispose, quietMs: 600_000, now: () => clock.now }),
    hub: core.ctx.hub,
    selfWrites: core.ctx.selfWrites,
    settings: core.ctx.settings,
    log: core.ctx.log,
    now: () => new Date(clock.now),
    pause: async () => undefined,
  });
  const at = (rel: string): string => `${core.root}/${rel}`;
  return { core, clock, edits, at, read: (rel) => readFile(at(rel), 'utf8') };
};

const html = (name: string): string => `<!doctype html><html><body><h1>${name}</h1></body></html>`;

/** Two agent walls; a two-step flow led by `signup` on Admin (its second step names no wall, so it follows the lead). */
const WALLS_JSON: JsonObject = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-10-26T10:00:00.000Z',
  updated: '2026-10-26T10:00:00.000Z',
  walls: [
    { id: 'site', name: 'Site' },
    { id: 'admin', name: 'Admin' },
  ],
  screens: [
    { id: 'home', title: 'Home', file: 'screens/home.html', wall: 'site' },
    { id: 'signup', title: 'Sign up', flow: 'Signup', wall: 'admin' },
    { id: 'verify', title: 'Verify', flow: 'Signup' },
    { id: 'users', title: 'Users', wall: 'admin', note: 'agent key' },
  ],
};

const ONE_WALL_JSON: JsonObject = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-10-26T10:00:00.000Z',
  updated: '2026-10-26T10:00:00.000Z',
  screens: [
    { id: 'home', title: 'Home' },
    { id: 'pricing', title: 'Pricing' },
  ],
};

const writeCanvas = async (rig: Rig, json: JsonObject = WALLS_JSON, files: Record<string, string> = {}): Promise<void> => {
  const screens = (json.screens as JsonObject[]).map((screen) => String(screen.id));
  await rig.core.tmp.writeDesign('designs/shop', { 'design.json': json, ...Object.fromEntries(screens.map((id) => [`screens/${id}.html`, html(id)])), ...files });
};

/** A canvas with `count` screens; the ones from `wallFrom` on name the agent wall `big`. */
const manyScreens = (count: number, wallFrom: number): JsonObject => ({
  ...ONE_WALL_JSON,
  walls: [
    { id: 'main', name: 'Main' },
    { id: 'big', name: 'Big' },
  ],
  screens: Array.from({ length: count }, (_, index) => ({ id: `s${index + 1}`, title: `S${index + 1}`, ...(index >= wallFrom ? { wall: 'big' } : {}) })),
});

const rawOf = async (rig: Rig): Promise<JsonObject> => JSON.parse(await rig.read('shop/design.json')) as JsonObject;
const idsOf = async (rig: Rig): Promise<string[]> => ((await rawOf(rig)).screens as JsonObject[]).map((screen) => String(screen.id));
const layoutText = (rig: Rig): Promise<string | null> => rig.read('shop/layout.json').catch(() => null);
const layoutOf = async (rig: Rig): Promise<JsonObject | null> => {
  const text = await layoutText(rig);
  return text === null ? null : (JSON.parse(text) as JsonObject);
};
const baseOf = async (rig: Rig): Promise<string | null> => {
  const text = await layoutText(rig);
  return text === null ? null : sha256(text);
};
const stampNow = async (rig: Rig): Promise<string> => {
  const stamp = (await rig.core.store.get('shop')).screensStamp;
  assert.ok(stamp);
  return stamp;
};
const exists = (rel: string, rig: Rig): Promise<boolean> => stat(rig.at(rel)).then(() => true, () => false);
const screenFiles = async (rig: Rig): Promise<string[]> => (await readdir(rig.at('shop/screens'))).sort();
const trashNames = async (rig: Rig): Promise<string[]> => (await readdir(rig.at('.trash')).catch(() => [])).sort();
const versionsOf = async (rig: Rig): Promise<VersionEntry[]> => {
  const text = await rig.read('shop/.versions/index.json').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const ledgerOf = async (rig: Rig): Promise<HandEdit[]> => (await rig.edits.editsFile.read('shop', rig.at('shop'))).ledger;
const undoCount = async (rig: Rig): Promise<number> => (await rig.edits.editsFile.read('shop', rig.at('shop'))).undo.length;

/** How the wall sees the canvas now: each screen's wall, resolved from the files on disk. */
const wallsNow = async (rig: Rig): Promise<{ ids: string[]; names: string[]; wallOf: Record<string, string> }> => {
  const design = parseDesignJsonText(await rig.read('shop/design.json'), { kind: 'canvas', fallbackTitle: 'shop', fallbackTime: '2026-10-26T10:00:00.000Z' }).design;
  const text = await layoutText(rig);
  const parsed = text === null ? null : parseLayoutText(text);
  const resolution = resolveWalls(design, parsed?.state === 'ok' ? parsed.layout : null);
  return { ids: resolution.walls.map((wall) => wall.id), names: resolution.walls.map((wall) => wall.name), wallOf: Object.fromEntries(resolution.wallOf) };
};

const wall = async (rig: Rig, action: JsonObject, over: { base?: string | null; screens?: string } = {}): Promise<EditResponse> =>
  rig.edits.apply('shop', { op: 'wall', screens: over.screens ?? (await stampNow(rig)), base: over.base === undefined ? await baseOf(rig) : over.base, action });

const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};

/** Everything a refused op must leave as it was. */
const snapshot = async (rig: Rig): Promise<string> =>
  JSON.stringify({ design: await rig.read('shop/design.json'), layout: await layoutText(rig), files: await screenFiles(rig), trash: await trashNames(rig), versions: (await versionsOf(rig)).length });

// ---- add, rename, reorder ----

test('add on a one-wall canvas writes Main down first, then the new wall; undo takes both away', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, ONE_WALL_JSON);
  const answer = await wall(rig, { kind: 'add', name: 'Admin' });
  assert.equal(answer.edit.label, 'Added the wall Admin');
  assert.deepEqual(answer.created, { id: 'admin', title: 'Admin' });
  assert.deepEqual(answer.edit.files, ['layout.json']);
  assert.equal(answer.edit.undoable, true);
  assert.deepEqual(((await layoutOf(rig))?.walls as JsonObject).added, [
    { id: 'main', name: 'Main' },
    { id: 'admin', name: 'Admin' },
  ]);
  const now = await wallsNow(rig);
  assert.deepEqual(now.names, ['Main', 'Admin']);
  assert.deepEqual(now.wallOf, { home: 'main', pricing: 'main' }, 'the screens stay on Main');
  assert.deepEqual((await ledgerOf(rig)).map((entry) => [entry.kind, entry.kind === 'wall' ? entry.action : '']), [['wall', 'add']]);

  // Names are unique ignoring case: a retry of the same add changes nothing.
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'add', name: 'ADMIN' }), rejectsWith('invalid', wallNameTakenMessage('ADMIN')));
  assert.equal(await snapshot(rig), before);

  await rig.edits.undo('shop', answer.edit.id);
  assert.deepEqual(await wallsNow(rig), { ids: ['main'], names: ['Main'], wallOf: { home: 'main', pricing: 'main' } });
});

test('a new wall never takes an id an agent wall, a removed wall or a screen already uses', async (t) => {
  const rig = await setup(t);
  // A screen names the wall "admin" nobody lists (unknown-wall): a user wall "Admin" must not pick it up.
  await writeCanvas(rig, { ...ONE_WALL_JSON, screens: [{ id: 'home', title: 'Home', wall: 'admin' }, { id: 'pricing', title: 'Pricing' }] });
  const answer = await wall(rig, { kind: 'add', name: 'Admin' });
  assert.deepEqual(answer.created, { id: 'admin-2', title: 'Admin' });
  assert.equal((await wallsNow(rig)).wallOf.home, 'main');
});

test(`the ${WALLS_MAX + 1}st wall is refused and nothing is written`, async (t) => {
  const rig = await setup(t);
  const added = Array.from({ length: WALLS_MAX }, (_, index) => ({ id: `w${index + 1}`, name: `Wall ${index + 1}` }));
  await writeCanvas(rig, ONE_WALL_JSON, { 'layout.json': `${JSON.stringify({ schema: LAYOUT_SCHEMA, walls: { added } }, null, 2)}\n` });
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'add', name: 'One more' }), rejectsWith('invalid', WALLS_CAP_MESSAGE));
  assert.equal(await snapshot(rig), before);
});

test("rename wins over the agent's name, a taken name is refused, a repeat changes nothing", async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig);
  const answer = await wall(rig, { kind: 'rename', wall: 'site', name: 'Website' });
  assert.equal(answer.edit.label, 'Renamed Site to Website');
  assert.deepEqual((await wallsNow(rig)).names, ['Website', 'Admin']);
  assert.deepEqual(((await layoutOf(rig))?.walls as JsonObject).names, { site: 'Website' });
  const agent = await rawOf(rig);
  assert.deepEqual(agent.walls, WALLS_JSON.walls, "the agent's walls in design.json are never written");

  await assert.rejects(wall(rig, { kind: 'rename', wall: 'site', name: 'admin' }), rejectsWith('invalid', wallNameTakenMessage('admin')));
  const repeat = await wall(rig, { kind: 'rename', wall: 'site', name: 'Website' });
  assert.deepEqual(repeat.edit.files, [], 'a retry that already landed writes nothing');
  await assert.rejects(wall(rig, { kind: 'rename', wall: 'gone', name: 'X' }), rejectsWith('stale', WALL_STALE_MESSAGE));
});

test('reorder is stable: exactly the walls there are, each once; the same order writes nothing; no ledger line', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig);
  const answer = await wall(rig, { kind: 'reorder', order: ['admin', 'site'] });
  assert.equal(answer.edit.label, 'Walls reordered');
  assert.equal(answer.edit.undoable, true);
  assert.deepEqual((await wallsNow(rig)).ids, ['admin', 'site']);
  assert.deepEqual(await ledgerOf(rig), [], 'the order of walls tells the agent nothing');
  const again = await wall(rig, { kind: 'reorder', order: ['admin', 'site'] });
  assert.deepEqual(again.edit.files, []);
  await assert.rejects(wall(rig, { kind: 'reorder', order: ['admin'] }), rejectsWith('stale', WALL_STALE_MESSAGE));
  await assert.rejects(wall(rig, { kind: 'reorder', order: ['admin', 'site', 'extra'] }), rejectsWith('stale', WALL_STALE_MESSAGE));
  await rig.edits.undo('shop', answer.edit.id);
  assert.deepEqual((await wallsNow(rig)).ids, ['site', 'admin']);
});

test('putting a new wall first moves no screen: the unmarked screens stay on Main', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, ONE_WALL_JSON);
  await wall(rig, { kind: 'add', name: 'Ideas' });
  await wall(rig, { kind: 'reorder', order: ['ideas', 'main'] });
  const now = await wallsNow(rig);
  assert.deepEqual(now.ids, ['ideas', 'main']);
  assert.deepEqual(now.wallOf, { home: 'main', pricing: 'main' });
});

// ---- move ----

test('moving one step of a flow moves the whole flow, and its arranged boards keep their place on the new wall', async (t) => {
  const rig = await setup(t);
  const layout = { schema: LAYOUT_SCHEMA, boards: { 'a:signup@laptop': { wall: 'admin', x: 10, y: 20 }, 'r:signup': { wall: 'admin', x: 1, y: 2 }, 'a:users@laptop': { wall: 'admin', x: 3, y: 4 } } };
  await writeCanvas(rig, WALLS_JSON, { 'layout.json': `${JSON.stringify(layout, null, 2)}\n` });
  assert.deepEqual((await wallsNow(rig)).wallOf, { home: 'site', signup: 'admin', verify: 'admin', users: 'admin' });
  const answer = await wall(rig, { kind: 'move', screens: ['verify'], to: 'site' });
  assert.equal(answer.edit.label, 'Moved 2 screens to Site');
  const now = await layoutOf(rig);
  assert.deepEqual(now?.screenWall, { signup: 'site', verify: 'site' }, 'the flow moved whole');
  assert.deepEqual((await wallsNow(rig)).wallOf, { home: 'site', signup: 'site', verify: 'site', users: 'admin' });
  const boards = now?.boards as JsonObject;
  assert.deepEqual(boards['a:signup@laptop'], { wall: 'site', x: 10, y: 20 });
  assert.deepEqual(boards['r:signup'], { wall: 'site', x: 1, y: 2 });
  assert.deepEqual(boards['a:users@laptop'], { wall: 'admin', x: 3, y: 4 }, 'a board that did not move is untouched');
  const ledger = await ledgerOf(rig);
  assert.deepEqual(ledger.map((entry) => (entry.kind === 'wall' ? [entry.action, entry.name, entry.count] : null)), [['move', 'Site', 2]]);

  const again = await wall(rig, { kind: 'move', screens: ['signup'], to: 'site' });
  assert.deepEqual(again.edit.files, [], 'already there: nothing to change');
  await rig.edits.undo('shop', answer.edit.id);
  assert.deepEqual((await wallsNow(rig)).wallOf, { home: 'site', signup: 'admin', verify: 'admin', users: 'admin' });
});

test(`a move past ${SCREENS_PER_WALL_MAX} screens on the destination is refused whole`, async (t) => {
  const rig = await setup(t);
  // s1..s39 on Main, s40..s45 on Big; s40 and s41 are a flow.
  const json = manyScreens(45, 39);
  const screens = json.screens as JsonObject[];
  screens[39] = { ...screens[39], flow: 'Pair' };
  screens[40] = { ...screens[40], flow: 'Pair' };
  await writeCanvas(rig, json);
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'move', screens: ['s41'], to: 'main' }), rejectsWith('invalid', wallFullMessage('Main', 2)));
  assert.equal(await snapshot(rig), before);
  const answer = await wall(rig, { kind: 'move', screens: ['s42'], to: 'main' });
  assert.equal(answer.edit.label, 'Moved 1 screen to Main');
});

// ---- duplicate ----

test('duplicate copies every screen, file, position and note onto a new wall: one version, one undo, one ledger line', async (t) => {
  const rig = await setup(t);
  const layout = {
    schema: LAYOUT_SCHEMA,
    boards: { 'a:users@laptop': { wall: 'admin', x: 5, y: 6 }, 'a:home@laptop': { wall: 'site', x: 7, y: 8 } },
    notes: [
      { id: 'todo', kind: 'sticky', wall: 'admin', x: 0, y: 0, w: 200, h: 120, text: 'check roles' },
      { id: 'hello', kind: 'note', wall: 'site', x: 0, y: 0, w: 200, h: 120, text: 'stays' },
      { id: 'link-it', kind: 'arrow', wall: 'admin', from: 'n:todo', to: 'a:users@laptop', shape: 'straight' },
    ],
  };
  await writeCanvas(rig, WALLS_JSON, { 'layout.json': `${JSON.stringify(layout, null, 2)}\n` });
  const answer = await wall(rig, { kind: 'duplicate', wall: 'admin', name: 'Admin v2' });
  assert.equal(answer.edit.label, 'Duplicated Admin as Admin v2');
  assert.deepEqual(answer.created, { id: 'admin-v2', title: 'Admin v2' });
  assert.equal(answer.edit.undoable, true);
  assert.notEqual(answer.version, null);
  assert.equal((await versionsOf(rig)).length, 1, 'one version');
  assert.equal(await undoCount(rig), 1, 'one undo record');
  assert.deepEqual((await ledgerOf(rig)).map((entry) => (entry.kind === 'wall' ? [entry.action, entry.name, entry.count] : null)), [['duplicate', 'Admin v2', 3]]);

  // Files: each copy holds the bytes of its screen.
  for (const id of ['signup', 'verify', 'users']) assert.equal(await rig.read(`shop/screens/${id}-copy.html`), html(id));
  // design.json: the copies right after the wall's last screen; no `wall` key; the flow renamed; unknown keys kept.
  assert.deepEqual(await idsOf(rig), ['home', 'signup', 'verify', 'users', 'signup-copy', 'verify-copy', 'users-copy']);
  const copies = ((await rawOf(rig)).screens as JsonObject[]).slice(4);
  assert.deepEqual(copies[0], { id: 'signup-copy', title: 'Sign up', flow: 'Signup copy', file: 'screens/signup-copy.html' });
  assert.deepEqual(copies[2], { id: 'users-copy', title: 'Users', note: 'agent key', file: 'screens/users-copy.html' });
  assert.deepEqual((await rawOf(rig)).walls, WALLS_JSON.walls);

  // Walls: the copy after its source; every copy on it, the originals where they were; the flow whole on each wall.
  const now = await wallsNow(rig);
  assert.deepEqual(now.ids, ['site', 'admin', 'admin-v2']);
  assert.deepEqual(now.wallOf, { home: 'site', signup: 'admin', verify: 'admin', users: 'admin', 'signup-copy': 'admin-v2', 'verify-copy': 'admin-v2', 'users-copy': 'admin-v2' });

  // Positions and notes of that wall copied with renamed keys; the other wall's untouched.
  const after = (await layoutOf(rig)) as JsonObject;
  assert.deepEqual((after.boards as JsonObject)['a:users-copy@laptop'], { wall: 'admin-v2', x: 5, y: 6 });
  assert.equal((after.boards as JsonObject)['a:home-copy@laptop'], undefined);
  const notes = after.notes as JsonObject[];
  assert.deepEqual(
    notes.map((note) => [note.id, note.wall]),
    [['todo', 'admin'], ['hello', 'site'], ['link-it', 'admin'], ['todo-copy', 'admin-v2'], ['link-it-copy', 'admin-v2']],
  );
  assert.deepEqual([notes[4]?.from, notes[4]?.to], ['n:todo-copy', 'a:users-copy@laptop']);

  // Undo: the copies' files go to the trash (never deleted), the list and the arrangement come back.
  await rig.edits.undo('shop', answer.edit.id);
  assert.deepEqual(await idsOf(rig), ['home', 'signup', 'verify', 'users']);
  assert.deepEqual(await screenFiles(rig), ['home.html', 'signup.html', 'users.html', 'verify.html']);
  assert.equal((await trashNames(rig)).length, 3);
  assert.deepEqual(await layoutOf(rig), { ...layout, walls: { added: [] }, screenWall: {} });
});

test('duplicate is all or nothing at the canvas cap, the wall cap and the walls cap', async (t) => {
  const rig = await setup(t);
  // 118 on Main and 3 on Big: copying Big would make 124.
  await writeCanvas(rig, manyScreens(121, 118));
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'duplicate', wall: 'big', name: 'Big copy' }), rejectsWith('invalid', SCREENS_CAP_MESSAGE));
  assert.equal(await snapshot(rig), before, 'nothing copied, nothing written, no version');
  assert.equal(await exists('shop/screens/s119-copy.html', rig), false);

  // Exactly at the cap fits: 117 + 3 copies = 120.
  const fits = await setup(t);
  await writeCanvas(fits, manyScreens(117, 114));
  const answer = await wall(fits, { kind: 'duplicate', wall: 'big', name: 'Big copy' });
  assert.equal((await idsOf(fits)).length, SCREENS_MAX);
  assert.equal(answer.edit.undoable, true);
});

test(`a wall over ${SCREENS_PER_WALL_MAX} screens can't be copied whole, and nothing is`, async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, manyScreens(SCREENS_PER_WALL_MAX + 2, 1));
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'duplicate', wall: 'big', name: 'Copy' }), rejectsWith('invalid', WALL_TOO_FULL_TO_COPY_MESSAGE));
  assert.equal(await snapshot(rig), before);
});

test('duplicate and delete refuse a stale base or screen list; a retry of a duplicate that landed copies nothing again', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig);
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'duplicate', wall: 'admin', name: 'Copy' }, { base: sha256('other') }), rejectsWith('stale', WALL_STALE_MESSAGE));
  await assert.rejects(wall(rig, { kind: 'delete', wall: 'admin', screens: 'trash' }, { screens: sha256('other') }), rejectsWith('stale', SCREEN_LIST_STALE_MESSAGE));
  assert.equal(await snapshot(rig), before);

  const stamp = await stampNow(rig);
  await wall(rig, { kind: 'duplicate', wall: 'admin', name: 'Copy' }, { screens: stamp, base: null });
  const landed = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'duplicate', wall: 'admin', name: 'Copy' }, { screens: stamp, base: null }));
  assert.equal(await snapshot(rig), landed);
});

test('a list write that fails rolls the copies back: no copy left among the screens, design.json and layout.json as they were', async (t) => {
  const rig = await setup(t, (real) =>
    new Proxy(real, {
      get: (target, property, receiver) =>
        property === 'writeScreens'
          ? async () => {
              throw new ApiError('conflict', DESIGN_JSON_BUSY_MESSAGE);
            }
          : Reflect.get(target, property, receiver),
    }),
  );
  await writeCanvas(rig);
  const design = await rig.read('shop/design.json');
  await assert.rejects(wall(rig, { kind: 'duplicate', wall: 'admin', name: 'Copy' }), rejectsWith('conflict', DESIGN_JSON_BUSY_MESSAGE));
  assert.deepEqual(await screenFiles(rig), ['home.html', 'signup.html', 'users.html', 'verify.html']);
  assert.equal(await rig.read('shop/design.json'), design);
  assert.equal(await layoutText(rig), null);
});

test("a screen file that is a link is never read through: the duplicate is refused before anything is written", { skip: process.platform === 'win32' }, async (t) => {
  const rig = await setup(t);
  // A link inside the design (the store still reads the design; the op must not read through it).
  await writeCanvas(rig, WALLS_JSON, { 'notes/secret.html': 'not a screen' });
  const stamp = await stampNow(rig);
  await rm(rig.at('shop/screens/users.html'));
  await symlink(rig.at('shop/notes/secret.html'), rig.at('shop/screens/users.html'));
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'duplicate', wall: 'admin', name: 'Copy' }, { screens: stamp }), rejectsWith('invalid', LINK_SENTENCE));
  assert.equal(await snapshot(rig), before);
  assert.equal(await readFile(rig.at('shop/notes/secret.html'), 'utf8'), 'not a screen');
});

test('a layout.json that is a link or unreadable is never written', { skip: process.platform === 'win32' }, async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WALLS_JSON, { 'layout.json': '{"schema": "design-chamber/layout@1", "walls": {' });
  await assert.rejects(wall(rig, { kind: 'add', name: 'More' }), rejectsWith('conflict', WALL_LAYOUT_UNREADABLE_MESSAGE));
  assert.equal(await layoutText(rig), '{"schema": "design-chamber/layout@1", "walls": {');

  const linked = await setup(t);
  await writeCanvas(linked);
  const stamp = await stampNow(linked);
  const outside = linked.at('outside.json');
  await writeFile(outside, JSON.stringify({ schema: LAYOUT_SCHEMA }));
  await symlink(outside, linked.at('shop/layout.json'));
  await assert.rejects(wall(linked, { kind: 'add', name: 'More' }, { base: null, screens: stamp }), rejectsWith('invalid', LINK_SENTENCE));
  assert.equal(await readFile(outside, 'utf8'), JSON.stringify({ schema: LAYOUT_SCHEMA }));
});

// ---- delete ----

test('delete with trash moves the files to the trash and takes them out of the list; undo brings everything back', async (t) => {
  const rig = await setup(t);
  const layout = { schema: LAYOUT_SCHEMA, notes: [{ id: 'todo', kind: 'sticky', wall: 'admin', x: 0, y: 0, w: 200, h: 120, text: 'check roles' }] };
  await writeCanvas(rig, WALLS_JSON, { 'layout.json': `${JSON.stringify(layout, null, 2)}\n` });
  const answer = await wall(rig, { kind: 'delete', wall: 'admin', screens: 'trash' });
  assert.equal(answer.edit.label, 'Deleted Admin and moved 3 screens to trash');
  assert.deepEqual(await idsOf(rig), ['home']);
  assert.deepEqual(await screenFiles(rig), ['home.html']);
  assert.equal((await trashNames(rig)).length, 3, 'never deleted: in the trash');
  const after = (await layoutOf(rig)) as JsonObject;
  assert.deepEqual((after.walls as JsonObject).removed, ['admin']);
  assert.deepEqual(after.notes, [], "the wall's notes go with it");
  assert.deepEqual((await wallsNow(rig)).ids, ['site']);
  assert.deepEqual((await ledgerOf(rig)).map((entry) => (entry.kind === 'wall' ? [entry.action, entry.name, entry.count] : null)), [['delete', 'Admin', 3]]);
  assert.equal((await versionsOf(rig)).length, 1);

  await rig.edits.undo('shop', answer.edit.id);
  assert.deepEqual(await idsOf(rig), ['home', 'signup', 'verify', 'users']);
  assert.deepEqual(await screenFiles(rig), ['home.html', 'signup.html', 'users.html', 'verify.html']);
  assert.deepEqual(await trashNames(rig), []);
  assert.deepEqual(await layoutOf(rig), { ...layout, walls: {} });
});

test('delete with move puts the screens and notes on the first other wall and trashes nothing', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig);
  const answer = await wall(rig, { kind: 'delete', wall: 'admin', screens: 'move' });
  assert.equal(answer.edit.label, 'Deleted Admin; its screens are on Site');
  assert.deepEqual(await idsOf(rig), ['home', 'signup', 'verify', 'users']);
  assert.deepEqual(await trashNames(rig), []);
  assert.deepEqual((await wallsNow(rig)).wallOf, { home: 'site', signup: 'site', verify: 'site', users: 'site' });
  assert.deepEqual((await ledgerOf(rig)).map((entry) => (entry.kind === 'wall' ? [entry.action, entry.count] : null)), [['delete', 0]]);
});

test('the last wall cannot be deleted; a user wall goes from walls.added', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, ONE_WALL_JSON);
  await assert.rejects(wall(rig, { kind: 'delete', wall: 'main', screens: 'trash' }), rejectsWith('invalid', LAST_WALL_MESSAGE));
  const added = await wall(rig, { kind: 'add', name: 'Ideas' });
  await wall(rig, { kind: 'move', screens: ['pricing'], to: 'ideas' });
  assert.deepEqual((await wallsNow(rig)).wallOf, { home: 'main', pricing: 'ideas' });
  await wall(rig, { kind: 'delete', wall: 'ideas', screens: 'move' });
  assert.deepEqual(((await layoutOf(rig))?.walls as JsonObject).added, [{ id: 'main', name: 'Main' }]);
  assert.deepEqual((await wallsNow(rig)).wallOf, { home: 'main', pricing: 'main' });
  assert.ok(added.created);
});

test(`deleting a full wall of ${SCREENS_PER_WALL_MAX} screens to the trash keeps its Undo, and Undo brings every screen back`, async (t) => {
  const rig = await setup(t);
  // 30 on Main, 40 on Big (each with a long title, so the undo record is a realistic size).
  const json = manyScreens(30 + SCREENS_PER_WALL_MAX, 30);
  for (const entry of json.screens as JsonObject[]) entry.title = `${String(entry.title)} ${'x'.repeat(70)}`;
  await writeCanvas(rig, json);
  const before = await idsOf(rig);
  const answer = await wall(rig, { kind: 'delete', wall: 'big', screens: 'trash' });
  assert.equal(answer.edit.undoable, true);
  assert.equal((await idsOf(rig)).length, 30);
  assert.equal((await trashNames(rig)).length, SCREENS_PER_WALL_MAX);
  assert.equal(await undoCount(rig), 1, 'the record was kept');
  await rig.edits.undo('shop', answer.edit.id);
  assert.deepEqual(await idsOf(rig), before);
  assert.equal((await screenFiles(rig)).length, 30 + SCREENS_PER_WALL_MAX);
});

test(`delete with move is refused when the screens would take the other wall past ${SCREENS_PER_WALL_MAX}; nothing is written`, async (t) => {
  const rig = await setup(t);
  // 40 on Main, 3 on Big: moving Big's 3 onto Main would make 43.
  await writeCanvas(rig, manyScreens(SCREENS_PER_WALL_MAX + 3, SCREENS_PER_WALL_MAX));
  const before = await snapshot(rig);
  await assert.rejects(wall(rig, { kind: 'delete', wall: 'big', screens: 'move' }), rejectsWith('invalid', wallFullMessage('Main', 3)));
  assert.equal(await snapshot(rig), before, 'byte for byte as it was');
  assert.equal(await undoCount(rig), 0);
  // Trash is still there for the user.
  const trashed = await wall(rig, { kind: 'delete', wall: 'big', screens: 'trash' });
  assert.equal(trashed.edit.undoable, true);
});

test('delete with move fits exactly: 37 on Main and 3 on Big end with 40 on Main', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, manyScreens(SCREENS_PER_WALL_MAX, SCREENS_PER_WALL_MAX - 3));
  const answer = await wall(rig, { kind: 'delete', wall: 'big', screens: 'move' });
  assert.equal(answer.edit.label, 'Deleted Big; its screens are on Main');
  const now = await wallsNow(rig);
  assert.deepEqual(now.ids, ['main']);
  assert.equal(Object.values(now.wallOf).filter((id) => id === 'main').length, SCREENS_PER_WALL_MAX);
});

// ---- requests and contract ----

test('refusals before anything is read: bad names, unknown keys, a page', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig);
  const stamp = await stampNow(rig);
  const send = (body: JsonObject): Promise<EditResponse> => rig.edits.apply('shop', { op: 'wall', screens: stamp, base: null, ...body });
  await assert.rejects(send({ action: { kind: 'add', name: 'Evil‮name' } }), rejectsWith('bad-request', WALL_NAME_MESSAGE));
  await assert.rejects(send({ action: { kind: 'add', name: 'x'.repeat(41) } }), rejectsWith('bad-request', WALL_NAME_MESSAGE));
  await assert.rejects(send({ action: { kind: 'add', name: '   ' } }), rejectsWith('bad-request', WALL_NAME_MESSAGE));
  await assert.rejects(send({ action: { kind: 'add', name: 'Ok', extra: 1 } }), rejectsWith('bad-request', BAD_WALL_REQUEST_MESSAGE));
  await assert.rejects(send({ action: { kind: 'delete', wall: 'admin', screens: 'burn' } }), rejectsWith('bad-request', BAD_WALL_REQUEST_MESSAGE));
  await assert.rejects(send({ action: { kind: 'move', screens: ['../x'], to: 'site' } }), rejectsWith('bad-request', BAD_WALL_REQUEST_MESSAGE));
  await assert.rejects(send({ action: { kind: 'reorder', order: ['site', 'site'] } }), rejectsWith('bad-request', BAD_WALL_REQUEST_MESSAGE));
  await assert.rejects(send({ action: { kind: 'add', name: 'Ok' }, more: true }), rejectsWith('bad-request', BAD_WALL_REQUEST_MESSAGE));
  assert.equal(STALE_MESSAGES.wall, WALL_STALE_MESSAGE);

  await rig.core.tmp.writeDesign('designs/flat', { 'design.json': { version: 1, kind: 'page', title: 'Flat', created: '2026-10-26T10:00:00.000Z', updated: '2026-10-26T10:00:00.000Z' }, 'index.html': html('flat') });
  await assert.rejects(rig.edits.apply('flat', { op: 'wall', screens: stamp, base: null, action: { kind: 'add', name: 'X' } }), rejectsWith('invalid', WALL_NOT_CANVAS_MESSAGE));
});

test('the ledger keeps a wall entry only with its fields, and an undo record fits a whole wall of trashed screens', () => {
  const base = { seq: 1, at: '2026-12-01T12:00:00.000Z', editId: 'e_0123456789abcdef0123' };
  assert.deepEqual(parseHandEdit({ ...base, kind: 'wall', action: 'delete', name: 'Admin', count: 3 }), { ...base, kind: 'wall', action: 'delete', name: 'Admin', count: 3 });
  assert.equal(parseHandEdit({ ...base, kind: 'wall', action: 'move', name: 'Admin', count: 0 }), null, 'a reorder adds no line');
  assert.equal(parseHandEdit({ ...base, kind: 'wall', action: 'burn', name: 'Admin', count: 1 }), null);
  assert.equal(parseHandEdit({ ...base, kind: 'wall', action: 'add', name: 7, count: 0 }), null);
  assert.ok(UNDO_STEPS_MAX >= SCREENS_MAX + 2, 'a delete of a wall holding every screen keeps its undo');
});

test('an older build reading the file after a duplicate still finds a valid canvas: kind kept, no unknown kind, copies listed', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig);
  await wall(rig, { kind: 'duplicate', wall: 'admin', name: 'Copy' });
  const raw = await rawOf(rig);
  assert.equal(raw.kind, 'canvas');
  // What a build without walls reads: the list (walls and screenWall are not its business).
  const parsed = parseDesignJsonText(JSON.stringify(raw), { kind: 'canvas', fallbackTitle: 'shop', fallbackTime: '2026-10-26T10:00:00.000Z' });
  assert.equal(parsed.design.screens.length, 7);
  assert.ok(parsed.design.screens.every((screen) => screen.file === `screens/${screen.id}.html`));
});
