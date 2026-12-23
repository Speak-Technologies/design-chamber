// Op `size` end to end over the REAL store, versions and edits queue (library and canvas AD-C7, WP-C4):
// Add size, Change size and Save as a size. Risk tests: the sizes and the screens' subsets are one
// stamp-checked write (a stale screen list or sizes the agent changed meanwhile write nothing); one
// version, one undo, one ledger line; Undo puts design.json's sizes back byte for byte, and is refused
// once the agent changed them; the request is checked with strict keys and bounds (hostile table).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';

import type { EditResponse } from '../../../src/shared/api.ts';
import { parseDesignJsonText } from '../../../src/shared/design-json.ts';
import { VIEWPORTS_MAX } from '../../../src/shared/limits.ts';
import { SCREEN_LIST_STALE_MESSAGE } from '../../../src/shared/screen-ops.ts';
import type { HandEdit, JsonObject, VersionEntry } from '../../../src/shared/types.ts';
import type { DesignStore } from '../../../src/service/context.ts';
import { parseHandEdit, parseUndoStep } from '../../../src/service/edits/file.ts';
import {
  BAD_SIZE_REQUEST_MESSAGE,
  NO_RESPONSIVE_MESSAGE,
  PAPER_MESSAGE,
  parseSizeRequest,
  RESPONSIVE_BOUNDS_MESSAGE,
  SIZE_ALREADY_MESSAGE,
  SIZE_BOUNDS_MESSAGE,
  SIZE_LABEL_MESSAGE,
  SIZE_SAME_MESSAGE,
  SIZE_STALE_MESSAGE,
  SIZES_CAP_MESSAGE,
  SIZES_NOT_CANVAS_MESSAGE,
  SIZES_UNREADABLE_MESSAGE,
  SIZE_LAST_MESSAGE,
  SIZE_NAME_SAME_MESSAGE,
  SIZE_NAME_TAKEN_MESSAGE,
} from '../../../src/service/edits/ops-sizes.ts';
import { createEditService, STALE_MESSAGES, UNDO_STALE_MESSAGE, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createCore, type Core } from './harness.ts';

const START = Date.parse('2026-12-01T12:00:00.000Z');
const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

type Rig = { core: Core; edits: EditService; at(rel: string): string; read(rel: string): Promise<string> };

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
  return { core, edits, at, read: (rel) => readFile(at(rel), 'utf8') };
};

const html = (name: string): string => `<!doctype html><html><body><h1>${name}</h1></body></html>`;

/** No `viewports` key: the canvas shows the defaults (Laptop and Phone). A two-step flow, and a plain screen. */
const CANVAS: JsonObject = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-10-26T10:00:00.000Z',
  updated: '2026-10-26T10:00:00.000Z',
  screens: [
    { id: 'home', title: 'Home', note: 'agent key' },
    { id: 'pay', title: 'Pay', flow: 'Checkout' },
    { id: 'done', title: 'Done', flow: 'Checkout' },
  ],
};

const WITH_SIZES: JsonObject = {
  ...CANVAS,
  viewports: [
    { id: 'laptop', label: 'Laptop', width: 1280, height: 800, extra: 'kept' },
    { id: 'web', label: 'Web', width: 1104, height: 800, kind: 'responsive' },
    { id: 'letter', label: 'Letter', width: 816, height: 1056, kind: 'print', paper: 'letter', orientation: 'portrait' },
  ],
  screens: [
    { id: 'home', title: 'Home', viewports: ['laptop', 'web'] },
    { id: 'pay', title: 'Pay', flow: 'Checkout', viewports: ['laptop'] },
    { id: 'done', title: 'Done', flow: 'Checkout', viewports: ['laptop'] },
    { id: 'flyer', title: 'Flyer', viewports: ['letter'] },
  ],
};

const writeCanvas = async (rig: Rig, json: JsonObject = CANVAS): Promise<void> => {
  const screens = (json.screens as JsonObject[]).map((screen) => String(screen.id));
  await rig.core.tmp.writeDesign('designs/shop', { 'design.json': json, ...Object.fromEntries(screens.map((id) => [`screens/${id}.html`, html(id)])) });
};

const rawOf = async (rig: Rig): Promise<JsonObject> => JSON.parse(await rig.read('shop/design.json')) as JsonObject;
const designOf = async (rig: Rig) => parseDesignJsonText(await rig.read('shop/design.json'), { kind: 'canvas', fallbackTitle: 'shop', fallbackTime: '2026-10-26T10:00:00.000Z' }).design;
/** Each screen's sizes as the wall shows them. */
const shownNow = async (rig: Rig): Promise<Record<string, string[]>> => {
  const design = await designOf(rig);
  return Object.fromEntries(design.screens.map((screen) => [screen.id, design.viewports.filter((viewport) => screen.viewports === undefined || screen.viewports.includes(viewport.id)).map((viewport) => viewport.id)]));
};
const stampNow = async (rig: Rig): Promise<string> => {
  const stamp = (await rig.core.store.get('shop')).screensStamp;
  assert.ok(stamp);
  return stamp;
};
const versionsOf = async (rig: Rig): Promise<VersionEntry[]> => {
  const text = await rig.read('shop/.versions/index.json').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const ledgerOf = async (rig: Rig): Promise<HandEdit[]> => (await rig.edits.editsFile.read('shop', rig.at('shop'))).ledger;
const undoCount = async (rig: Rig): Promise<number> => (await rig.edits.editsFile.read('shop', rig.at('shop'))).undo.length;

/** design.json without `updated` (every user write bumps it) and the version count. */
const snapshot = async (rig: Rig): Promise<string> => {
  const raw = await rawOf(rig);
  delete raw.updated;
  return JSON.stringify({ raw, versions: (await versionsOf(rig)).length });
};

const size = async (rig: Rig, screen: string, action: JsonObject, over: { screens?: string } = {}): Promise<EditResponse> =>
  rig.edits.apply('shop', { op: 'size', screens: over.screens ?? (await stampNow(rig)), screen, action });

const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};

// ---- Add size ----

test('Add size: a new size joins the design for this screen only; one version, one undo, one ledger line; undo puts the file back', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig);
  const before = await snapshot(rig);
  const answer = await size(rig, 'home', { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } });
  assert.equal(answer.edit.label, 'Added the size Tablet to Home');
  assert.deepEqual(answer.edit.files, ['design.json']);
  assert.equal(answer.edit.undoable, true);
  assert.ok(answer.version !== null, 'a version first');

  const raw = await rawOf(rig);
  // The defaults are written out (they were not in the file), then the new size.
  assert.deepEqual(raw.viewports, [
    { id: 'laptop', label: 'Laptop', width: 1280, height: 800 },
    { id: 'phone', label: 'Phone', width: 390, height: 844 },
    { id: 'tablet', label: 'Tablet', width: 834, height: 1194 },
  ]);
  assert.deepEqual(await shownNow(rig), { home: ['laptop', 'phone', 'tablet'], pay: ['laptop', 'phone'], done: ['laptop', 'phone'] });
  assert.equal((raw.screens as JsonObject[])[0]?.note, 'agent key', "the agent's own keys travel");
  assert.equal((await versionsOf(rig)).length, 1);
  assert.equal(await undoCount(rig), 1);
  const ledger = await ledgerOf(rig);
  assert.equal(ledger.length, 1);
  assert.deepEqual([ledger[0]?.kind, ledger[0]?.kind === 'size' ? [ledger[0].action, ledger[0].screen, ledger[0].label] : null], ['size', ['add', 'Home', 'Tablet']]);

  await rig.edits.undo('shop', answer.edit.id);
  const undone = await rawOf(rig);
  assert.equal(Object.hasOwn(undone, 'viewports'), false, 'a design that never listed its sizes is back to the defaults');
  assert.deepEqual(undone.screens, (JSON.parse(before) as { raw: JsonObject }).raw.screens, 'the screens are back byte for byte');
});

test('Add size reuses an identical size the design has; a screen that already has it is refused and nothing changes', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const answer = await size(rig, 'pay', { kind: 'add', viewport: { label: 'Another web', width: 1104, height: 800, kind: 'responsive' } });
  assert.equal(answer.edit.label, 'Added the size Web to Pay');
  assert.equal(((await rawOf(rig)).viewports as JsonObject[]).length, 3, 'no new size');
  assert.deepEqual((await shownNow(rig)).pay, ['laptop', 'web']);
  assert.deepEqual((await shownNow(rig)).done, ['laptop'], 'the other step keeps its sizes');

  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'home', { kind: 'add', viewport: { label: 'Laptop', width: 1280, height: 800 } }), rejectsWith('invalid', SIZE_ALREADY_MESSAGE));
  assert.equal(await snapshot(rig), before);
});

test('a print size: Letter landscape is written with its paper and orientation', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  await size(rig, 'flyer', { kind: 'add', viewport: { label: 'Letter wide', width: 1056, height: 816, kind: 'print', paper: 'letter', orientation: 'landscape' } });
  const added = ((await rawOf(rig)).viewports as JsonObject[]).at(-1);
  assert.deepEqual(added, { id: 'letter-wide', label: 'Letter wide', width: 1056, height: 816, kind: 'print', paper: 'letter', orientation: 'landscape' });
  const design = await designOf(rig);
  assert.equal(design.viewports.at(-1)?.kind, 'print');
});

test(`the ${VIEWPORTS_MAX + 1}th size is refused and nothing is written`, async (t) => {
  const rig = await setup(t);
  const viewports = Array.from({ length: VIEWPORTS_MAX }, (_, index) => ({ id: `v${index + 1}`, label: `V${index + 1}`, width: 400 + index, height: 800 }));
  await writeCanvas(rig, { ...CANVAS, viewports });
  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'home', { kind: 'add', viewport: { label: 'One more', width: 999, height: 999 } }), rejectsWith('invalid', SIZES_CAP_MESSAGE));
  assert.equal(await snapshot(rig), before);
});

test('a size list the service could not add to safely is refused: not a list, or no usable size in it', async (t) => {
  for (const viewports of ['laptop', [{ id: 'bad id!', width: 1, height: 1 }]] as const) {
    const rig = await setup(t);
    await writeCanvas(rig, { ...CANVAS, viewports: viewports as JsonObject['viewports'] });
    const before = await snapshot(rig);
    await assert.rejects(size(rig, 'home', { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } }), rejectsWith('invalid', SIZES_UNREADABLE_MESSAGE));
    assert.equal(await snapshot(rig), before);
  }
});

test('a new id never takes over an entry the agent wrote that the wall does not show', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, { ...WITH_SIZES, viewports: [...(WITH_SIZES.viewports as JsonObject[]), { id: 'tablet', label: 'Broken', width: 'wide' }] });
  await size(rig, 'home', { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } });
  const ids = ((await rawOf(rig)).viewports as JsonObject[]).map((entry) => entry.id);
  assert.deepEqual(ids, ['laptop', 'web', 'letter', 'tablet', 'tablet-2'], 'the broken entry stays and the new one gets a free id');
});

// ---- Change size ----

test('Change size of a size only this screen uses changes it in place; its other keys stay', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const answer = await size(rig, 'flyer', { kind: 'change', viewport: 'letter', width: 1056, height: 816 });
  assert.equal(answer.edit.label, 'Changed Flyer at Letter to 1056×816');
  const letter = ((await rawOf(rig)).viewports as JsonObject[]).find((entry) => entry.id === 'letter');
  assert.deepEqual(letter, { id: 'letter', label: 'Letter', width: 1056, height: 816, kind: 'print', paper: 'letter', orientation: 'landscape' });
  const ledger = (await ledgerOf(rig)).at(-1);
  assert.deepEqual(ledger?.kind === 'size' ? [ledger.action, ledger.label] : null, ['change', '1056×816']);
});

test('Change size of a shared size moves this screen (and its whole flow) to a new size; the others keep theirs', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const answer = await size(rig, 'pay', { kind: 'change', viewport: 'laptop', width: 1440, height: 900 });
  assert.equal(answer.edit.label, 'Changed Pay and 1 more at Laptop to 1440×900');
  const raw = await rawOf(rig);
  const added = (raw.viewports as JsonObject[]).at(-1);
  assert.deepEqual(added, { id: 'laptop-1440-900', label: 'Laptop 1440×900', width: 1440, height: 900 });
  assert.equal((raw.viewports as JsonObject[])[0]?.extra, 'kept');
  assert.deepEqual(await shownNow(rig), { home: ['laptop', 'web'], pay: ['laptop-1440-900'], done: ['laptop-1440-900'], flyer: ['letter'] });
  // The flow keeps a shared size, so it is still one flow.
  const design = await designOf(rig);
  assert.equal(design.screens.find((screen) => screen.id === 'done')?.flow?.name, 'Checkout');

  await rig.edits.undo('shop', answer.edit.id);
  assert.deepEqual(await shownNow(rig), { home: ['laptop', 'web'], pay: ['laptop'], done: ['laptop'], flyer: ['letter'] });
});

test('Change size refusals: the same size, a print size off its paper, a size the screen does not show', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'flyer', { kind: 'change', viewport: 'letter', width: 816, height: 1056 }), rejectsWith('invalid', SIZE_SAME_MESSAGE));
  await assert.rejects(size(rig, 'flyer', { kind: 'change', viewport: 'letter', width: 800, height: 1000 }), rejectsWith('bad-request', PAPER_MESSAGE));
  await assert.rejects(size(rig, 'flyer', { kind: 'change', viewport: 'laptop', width: 1440, height: 900 }), rejectsWith('stale', SIZE_STALE_MESSAGE));
  await assert.rejects(size(rig, 'home', { kind: 'change', viewport: 'gone', width: 1440, height: 900 }), rejectsWith('stale', SIZE_STALE_MESSAGE));
  assert.equal(await snapshot(rig), before);
});

// ---- Save as a size ----

test('Save as a size keeps a responsive width as a fixed size of this screen, at the responsive size height', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const answer = await size(rig, 'home', { kind: 'save-width', width: 1000, label: 'Small laptop' });
  assert.equal(answer.edit.label, 'Saved Home at 1,000 wide as the size Small laptop');
  assert.deepEqual(((await rawOf(rig)).viewports as JsonObject[]).at(-1), { id: 'small-laptop', label: 'Small laptop', width: 1000, height: 800 });
  assert.deepEqual((await shownNow(rig)).home, ['laptop', 'web', 'small-laptop']);
  assert.deepEqual((await shownNow(rig)).pay, ['laptop'], 'screens with their own list keep it');
  const ledger = (await ledgerOf(rig)).at(-1);
  assert.deepEqual(ledger?.kind === 'size' ? [ledger.action, ledger.label] : null, ['save-width', '1000']);

  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'pay', { kind: 'save-width', width: 1000, label: 'X' }), rejectsWith('invalid', NO_RESPONSIVE_MESSAGE));
  assert.equal(await snapshot(rig), before);
});

// ---- Rename size ----

test('Rename size: only the name changes, the id and every other key stay; one version, one undo, one ledger line', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const answer = await size(rig, 'home', { kind: 'rename', viewport: 'laptop', label: '  Big   laptop ' });
  assert.equal(answer.edit.label, 'Renamed the size Laptop to Big laptop');
  const raw = await rawOf(rig);
  assert.deepEqual((raw.viewports as JsonObject[])[0], { id: 'laptop', label: 'Big laptop', width: 1280, height: 800, extra: 'kept' });
  assert.deepEqual(await shownNow(rig), { home: ['laptop', 'web'], pay: ['laptop'], done: ['laptop'], flyer: ['letter'] }, 'no screen changes');
  assert.equal((await versionsOf(rig)).length, 1);
  const ledger = await ledgerOf(rig);
  assert.equal(ledger.length, 1);
  assert.deepEqual(ledger[0]?.kind === 'size' ? [ledger[0].action, ledger[0].label, ledger[0].from] : null, ['rename', 'Big laptop', 'Laptop']);
  await rig.edits.undo('shop', answer.edit.id);
  assert.equal(((await rawOf(rig)).viewports as JsonObject[])[0]?.label, 'Laptop');
});

test('Rename size refusals: a name another size has (any case), the same name, a size gone or not on this screen', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'home', { kind: 'rename', viewport: 'laptop', label: 'WEB' }), rejectsWith('invalid', SIZE_NAME_TAKEN_MESSAGE));
  await assert.rejects(size(rig, 'home', { kind: 'rename', viewport: 'laptop', label: 'Laptop' }), rejectsWith('invalid', SIZE_NAME_SAME_MESSAGE));
  await assert.rejects(size(rig, 'home', { kind: 'rename', viewport: 'gone', label: 'X' }), rejectsWith('stale', SIZE_STALE_MESSAGE));
  await assert.rejects(size(rig, 'home', { kind: 'rename', viewport: 'letter', label: 'X' }), rejectsWith('stale', SIZE_STALE_MESSAGE));
  assert.equal(await snapshot(rig), before);
  // A new case of its own name is a rename.
  assert.equal((await size(rig, 'home', { kind: 'rename', viewport: 'laptop', label: 'LAPTOP' })).edit.label, 'Renamed the size Laptop to LAPTOP');
});

test('Rename size compares names in one Unicode form: "Café" with a combining accent is the same name as "Café"', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  await size(rig, 'home', { kind: 'rename', viewport: 'web', label: 'Caf\u00e9' });
  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'home', { kind: 'rename', viewport: 'laptop', label: 'CAFE\u0301' }), rejectsWith('invalid', SIZE_NAME_TAKEN_MESSAGE));
  await assert.rejects(size(rig, 'home', { kind: 'rename', viewport: 'web', label: 'Cafe\u0301' }), rejectsWith('invalid', SIZE_NAME_SAME_MESSAGE));
  assert.equal(await snapshot(rig), before);
});

// ---- Remove size ----

test('Remove size: screens that only had it keep their file and fall back to a size their group shows; Undo puts it all back', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, {
    ...WITH_SIZES,
    screens: [
      { id: 'home', title: 'Home', viewports: ['laptop', 'web'] },
      { id: 'pay', title: 'Pay', flow: 'Checkout', viewports: ['web', 'laptop'] },
      { id: 'done', title: 'Done', flow: 'Checkout', viewports: ['web'] },
      { id: 'flyer', title: 'Flyer', viewports: ['letter'] },
    ],
  });
  const before = await rig.read('shop/design.json');
  const answer = await size(rig, 'done', { kind: 'remove', viewport: 'web' });
  assert.equal(answer.edit.label, 'Removed the size Web');
  assert.equal(answer.edit.detail, 'Done now shows Laptop.');
  const raw = await rawOf(rig);
  assert.deepEqual((raw.viewports as JsonObject[]).map((entry) => entry.id), ['laptop', 'letter']);
  assert.deepEqual(await shownNow(rig), { home: ['laptop'], pay: ['laptop'], done: ['laptop'], flyer: ['letter'] }, 'the flow keeps a shared size');
  assert.equal(await rig.read('shop/screens/done.html'), html('done'), 'the file stays');
  assert.ok((raw.screens as JsonObject[]).every((entry) => !JSON.stringify(entry.viewports ?? []).includes('"web"')), 'no screen still names the removed size');
  const ledger = (await ledgerOf(rig)).at(-1);
  assert.deepEqual(ledger?.kind === 'size' ? [ledger.action, ledger.label] : null, ['remove', 'Web']);
  await rig.edits.undo('shop', answer.edit.id);
  const undone = await rawOf(rig);
  const original = JSON.parse(before) as JsonObject;
  assert.deepEqual([undone.viewports, undone.screens], [original.viewports, original.screens], 'the size and every screen assignment are back');
});

test('Remove size: a screen that showed every size keeps showing the rest; several fall-backs are counted', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, {
    ...WITH_SIZES,
    screens: [
      { id: 'home', title: 'Home' },
      { id: 'pay', title: 'Pay', viewports: ['web'] },
      { id: 'done', title: 'Done', viewports: ['web'] },
      { id: 'flyer', title: 'Flyer', viewports: ['letter'] },
    ],
  });
  const answer = await size(rig, 'pay', { kind: 'remove', viewport: 'web' });
  assert.equal(answer.edit.detail, '2 screens now show Laptop.');
  assert.deepEqual(await shownNow(rig), { home: ['laptop', 'letter'], pay: ['laptop'], done: ['laptop'], flyer: ['letter'] });
});

test("Remove size: a step falls back to the size its flow still shows, not the design's first size", async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, {
    ...WITH_SIZES,
    screens: [
      { id: 'home', title: 'Home', viewports: ['laptop'] },
      { id: 'pay', title: 'Pay', flow: 'Checkout', viewports: ['web', 'letter'] },
      { id: 'done', title: 'Done', flow: 'Checkout', viewports: ['web'] },
      { id: 'flyer', title: 'Flyer', viewports: ['letter'] },
    ],
  });
  const answer = await size(rig, 'done', { kind: 'remove', viewport: 'web' });
  assert.equal(answer.edit.detail, 'Done now shows Letter.');
  assert.deepEqual((await shownNow(rig)).done, ['letter']);
});

test('the last size of a design cannot be removed; a design with no sizes listed writes the defaults out first', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, { ...CANVAS, viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }] });
  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'home', { kind: 'remove', viewport: 'laptop' }), rejectsWith('invalid', SIZE_LAST_MESSAGE));
  assert.equal(await snapshot(rig), before);

  const defaults = await setup(t);
  await writeCanvas(defaults);
  await size(defaults, 'home', { kind: 'remove', viewport: 'phone' });
  assert.deepEqual((await rawOf(defaults)).viewports, [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }]);
});

// ---- stale and the agent's later write ----

test('a stale screen list writes nothing', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const before = await snapshot(rig);
  await assert.rejects(size(rig, 'home', { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } }, { screens: sha256('other') }), rejectsWith('stale', SCREEN_LIST_STALE_MESSAGE));
  assert.equal(await snapshot(rig), before);
  assert.equal(STALE_MESSAGES.size, SIZE_STALE_MESSAGE);
});

test('sizes the agent changes between the plan and the write are not written over: refused, nothing written', async (t) => {
  let agentWrites = true;
  const rig = await setup(t, (real) =>
    new Proxy(real, {
      get: (target, property, receiver) =>
        property === 'writeScreens'
          ? async (...args: Parameters<DesignStore['writeScreens']>) => {
              if (agentWrites) {
                agentWrites = false;
                const raw = JSON.parse(await readFile(`${rig.core.root}/shop/design.json`, 'utf8')) as JsonObject;
                (raw.viewports as JsonObject[]).push({ id: 'agent', label: 'Agent', width: 500, height: 500 });
                await writeFile(`${rig.core.root}/shop/design.json`, JSON.stringify(raw, null, 2));
              }
              return target.writeScreens(...args);
            }
          : Reflect.get(target, property, receiver),
    }),
  );
  await writeCanvas(rig, WITH_SIZES);
  await assert.rejects(size(rig, 'home', { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } }), rejectsWith('stale', SIZE_STALE_MESSAGE));
  const ids = ((await rawOf(rig)).viewports as JsonObject[]).map((entry) => entry.id);
  assert.deepEqual(ids, ['laptop', 'web', 'letter', 'agent'], "the agent's write stands and the user's add is not in it");
  assert.deepEqual((await shownNow(rig)).home, ['laptop', 'web']);
});

test("Undo after the agent changed the sizes is refused and the agent's sizes stay", async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const answer = await size(rig, 'home', { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } });
  const raw = await rawOf(rig);
  (raw.viewports as JsonObject[])[0] = { id: 'laptop', label: 'Laptop', width: 1366, height: 768 };
  await writeFile(rig.at('shop/design.json'), JSON.stringify(raw, null, 2));
  const agent = await rig.read('shop/design.json');
  await assert.rejects(rig.edits.undo('shop', answer.edit.id), rejectsWith('stale', UNDO_STALE_MESSAGE));
  assert.equal(await rig.read('shop/design.json'), agent);
});

test('a page design has no sizes to change here', async (t) => {
  const rig = await setup(t);
  await rig.core.tmp.writeDesign('designs/shop', { 'design.json': { version: 1, kind: 'page', title: 'Shop' }, 'index.html': html('page') });
  await assert.rejects(rig.edits.apply('shop', { op: 'size', screens: sha256('x'), screen: 'home', action: { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } } }), rejectsWith('invalid', SIZES_NOT_CANVAS_MESSAGE));
});

// ---- the request (hostile table) ----

const STAMP = sha256('stamp');
const ok = { op: 'size', screens: STAMP, screen: 'home' };
const HOSTILE: [string, Record<string, unknown>, string][] = [
  ['no action', { ...ok }, BAD_SIZE_REQUEST_MESSAGE],
  ['an extra top key', { ...ok, action: { kind: 'save-width', width: 1000, label: 'X' }, extra: 1 }, BAD_SIZE_REQUEST_MESSAGE],
  ['a stamp that is not a hash', { ...ok, screens: 'abc', action: { kind: 'save-width', width: 1000, label: 'X' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['a screen id with a path', { ...ok, screen: '../home', action: { kind: 'save-width', width: 1000, label: 'X' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['an unknown action', { ...ok, action: { kind: 'delete', viewport: 'laptop' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['an action that is a list', { ...ok, action: ['add'] }, BAD_SIZE_REQUEST_MESSAGE],
  ['add with an extra key', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 834, height: 1194 }, x: 1 } }, BAD_SIZE_REQUEST_MESSAGE],
  ['add with an unknown viewport key', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 834, height: 1194, id: 'mine' } } }, BAD_SIZE_REQUEST_MESSAGE],
  ['add with no label', { ...ok, action: { kind: 'add', viewport: { width: 834, height: 1194 } } }, BAD_SIZE_REQUEST_MESSAGE],
  ['an empty label', { ...ok, action: { kind: 'add', viewport: { label: '   ', width: 834, height: 1194 } } }, SIZE_LABEL_MESSAGE],
  ['a 41-character label', { ...ok, action: { kind: 'add', viewport: { label: 'x'.repeat(41), width: 834, height: 1194 } } }, SIZE_LABEL_MESSAGE],
  ['a label with a bidi override', { ...ok, action: { kind: 'add', viewport: { label: 'Tab‮let', width: 834, height: 1194 } } }, SIZE_LABEL_MESSAGE],
  ['a label with a new line', { ...ok, action: { kind: 'add', viewport: { label: 'Tab\nlet', width: 834, height: 1194 } } }, SIZE_LABEL_MESSAGE],
  ['a label that is a number', { ...ok, action: { kind: 'add', viewport: { label: 5, width: 834, height: 1194 } } }, SIZE_LABEL_MESSAGE],
  ['a width under the minimum', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 199, height: 1194 } } }, SIZE_BOUNDS_MESSAGE],
  ['a width over the maximum', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 3841, height: 1194 } } }, SIZE_BOUNDS_MESSAGE],
  ['a height over the maximum', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 800, height: 4321 } } }, SIZE_BOUNDS_MESSAGE],
  ['a fractional width', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 834.5, height: 1194 } } }, SIZE_BOUNDS_MESSAGE],
  ['a width as text', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: '834', height: 1194 } } }, SIZE_BOUNDS_MESSAGE],
  ['an infinite height', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 834, height: Number.POSITIVE_INFINITY } } }, SIZE_BOUNDS_MESSAGE],
  ['an unknown kind', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 834, height: 1194, kind: 'poster' } } }, BAD_SIZE_REQUEST_MESSAGE],
  ['a responsive width past 1,920', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 2000, height: 1000, kind: 'responsive' } } }, RESPONSIVE_BOUNDS_MESSAGE],
  ['a responsive width under 320', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 300, height: 1000, kind: 'responsive' } } }, RESPONSIVE_BOUNDS_MESSAGE],
  ['a paper on a fixed size', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 816, height: 1056, paper: 'letter' } } }, PAPER_MESSAGE],
  ['an unknown paper', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 816, height: 1056, kind: 'print', paper: 'legal' } } }, PAPER_MESSAGE],
  ['a paper off its box', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 800, height: 1056, kind: 'print', paper: 'letter' } } }, PAPER_MESSAGE],
  ['an orientation with no paper', { ...ok, action: { kind: 'add', viewport: { label: 'T', width: 800, height: 1000, kind: 'print', orientation: 'landscape' } } }, PAPER_MESSAGE],
  ['change with a bad viewport id', { ...ok, action: { kind: 'change', viewport: '../x', width: 800, height: 800 } }, BAD_SIZE_REQUEST_MESSAGE],
  ['change with a missing height', { ...ok, action: { kind: 'change', viewport: 'laptop', width: 800 } }, BAD_SIZE_REQUEST_MESSAGE],
  ['change to a negative width', { ...ok, action: { kind: 'change', viewport: 'laptop', width: -800, height: 800 } }, SIZE_BOUNDS_MESSAGE],
  ['save-width over 1,920', { ...ok, action: { kind: 'save-width', width: 1921, label: 'X' } }, RESPONSIVE_BOUNDS_MESSAGE],
  ['save-width under 320', { ...ok, action: { kind: 'save-width', width: 319, label: 'X' } }, RESPONSIVE_BOUNDS_MESSAGE],
  ['save-width with a height', { ...ok, action: { kind: 'save-width', width: 1000, height: 800, label: 'X' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['rename with no label', { ...ok, action: { kind: 'rename', viewport: 'laptop' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['rename with an extra key', { ...ok, action: { kind: 'rename', viewport: 'laptop', label: 'X', width: 5 } }, BAD_SIZE_REQUEST_MESSAGE],
  ['rename with a bad viewport id', { ...ok, action: { kind: 'rename', viewport: '../laptop', label: 'X' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['remove with a bad viewport id', { ...ok, action: { kind: 'remove', viewport: 'a b' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['remove with an extra key', { ...ok, action: { kind: 'remove', viewport: 'laptop', label: 'X' } }, BAD_SIZE_REQUEST_MESSAGE],
  ['remove with a viewport list', { ...ok, action: { kind: 'remove', viewport: ['laptop'] } }, BAD_SIZE_REQUEST_MESSAGE],
  ['a __proto__ key', JSON.parse(`{"op":"size","screens":"${STAMP}","screen":"home","action":{"kind":"add","viewport":{"label":"T","width":834,"height":1194,"__proto__":{"x":1}}}}`) as Record<string, unknown>, BAD_SIZE_REQUEST_MESSAGE],
];

test('the request is checked with strict keys and bounds: every hostile body is a 400 with its sentence', () => {
  for (const [name, body, message] of HOSTILE) {
    assert.throws(() => parseSizeRequest(body), rejectsWith('bad-request', message), name);
  }
  // And the good shapes come back fresh, with only the keys that say something.
  assert.deepEqual(parseSizeRequest({ ...ok, action: { kind: 'add', viewport: { label: ' Tab  let ', width: 834, height: 1194, kind: 'fixed' } } }).action, { kind: 'add', viewport: { label: 'Tab let', width: 834, height: 1194 } });
  assert.deepEqual(parseSizeRequest({ ...ok, action: { kind: 'add', viewport: { label: 'A4', width: 794, height: 1123, kind: 'print', paper: 'a4' } } }).action, {
    kind: 'add',
    viewport: { label: 'A4', width: 794, height: 1123, kind: 'print', paper: 'a4', orientation: 'portrait' },
  });
});

/** The same hostile names as Add size, sent as a rename: each refused with the name sentence. */
const HOSTILE_NAMES: [string, unknown][] = [
  ['an empty name', '   '],
  ['a 41-character name', 'x'.repeat(41)],
  ['a bidi override', 'Tab\u202elet'],
  ['a zero-width space', 'Tab\u200blet'],
  ['a new line', 'Tab\nlet'],
  ['a NUL', 'Tab\u0000let'],
  ['a number', 5],
  ['null', null],
  ['a list', ['Tablet']],
];

test('Rename size checks the new name like Add size: every hostile name is a 400 with the name sentence', () => {
  for (const [name, label] of HOSTILE_NAMES) {
    assert.throws(() => parseSizeRequest({ ...ok, action: { kind: 'rename', viewport: 'laptop', label } }), rejectsWith('bad-request', SIZE_LABEL_MESSAGE), name);
    assert.throws(() => parseSizeRequest({ ...ok, action: { kind: 'add', viewport: { label, width: 834, height: 1194 } } }), rejectsWith('bad-request', SIZE_LABEL_MESSAGE), `add: ${name}`);
  }
  assert.deepEqual(parseSizeRequest({ ...ok, action: { kind: 'rename', viewport: 'laptop', label: ' Big  laptop ' } }).action, { kind: 'rename', viewport: 'laptop', label: 'Big laptop' });
  assert.deepEqual(parseSizeRequest({ ...ok, action: { kind: 'remove', viewport: 'laptop' } }).action, { kind: 'remove', viewport: 'laptop' });
});

test('a hostile body through the pipeline is refused before anything is read or written', async (t) => {
  const rig = await setup(t);
  await writeCanvas(rig, WITH_SIZES);
  const before = await snapshot(rig);
  for (const [name, body, message] of HOSTILE) {
    await assert.rejects(rig.edits.apply('shop', body), rejectsWith('bad-request', message), name);
  }
  assert.equal(await snapshot(rig), before);
});

test('the ledger entry and the undo step survive a reload; a broken stored step is dropped', () => {
  const entry = parseHandEdit({ seq: 1, at: '2026-12-01T12:00:00.000Z', editId: 'e_abcdefgh', kind: 'size', screen: 'Home', action: 'change', label: '1440×900' });
  assert.deepEqual(entry && entry.kind === 'size' ? [entry.action, entry.label] : null, ['change', '1440×900']);
  const renamed = parseHandEdit({ seq: 1, at: '2026-12-01T12:00:00.000Z', editId: 'e_abcdefgh', kind: 'size', screen: 'Home', action: 'rename', label: 'Big', from: 'Laptop' });
  assert.deepEqual(renamed && renamed.kind === 'size' ? [renamed.action, renamed.label, renamed.from] : null, ['rename', 'Big', 'Laptop']);
  const removed = parseHandEdit({ seq: 1, at: '2026-12-01T12:00:00.000Z', editId: 'e_abcdefgh', kind: 'size', screen: 'Home', action: 'remove', label: 'Web' });
  assert.deepEqual(removed && removed.kind === 'size' ? [removed.action, removed.label, 'from' in removed] : null, ['remove', 'Web', false]);
  assert.equal(parseHandEdit({ seq: 1, at: '2026-12-01T12:00:00.000Z', editId: 'e_abcdefgh', kind: 'size', screen: 'Home', action: 'delete', label: 'x' }), null);
  assert.equal(parseHandEdit({ seq: 1, at: '2026-12-01T12:00:00.000Z', editId: 'e_abcdefgh', kind: 'size', screen: 'Home', action: 'rename', label: 'x', from: 7 }), null);
  const sha = sha256('x');
  assert.deepEqual(parseUndoStep({ kind: 'screens', before: [], afterStamp: sha, viewports: { before: null, afterSha: sha } }, 'shop'), { kind: 'screens', before: [], afterStamp: sha, viewports: { before: null, afterSha: sha } });
  assert.equal(parseUndoStep({ kind: 'screens', before: [], afterStamp: sha, viewports: { before: 'x', afterSha: sha } }, 'shop'), null);
  assert.equal(parseUndoStep({ kind: 'screens', before: [], afterStamp: sha, viewports: { before: [], afterSha: 'nope' } }, 'shop'), null);
});
