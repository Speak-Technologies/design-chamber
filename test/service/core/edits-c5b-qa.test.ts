// QA round 1 of WP-C5b's service half (PR 6a): attacks on shared rule edits, the Code panel's Save and op `media`
// that the builder's files do not cover. Every input here is small; nothing builds a large page or object.
// Mutations watched go red: the stylesheet `where.base` check in ops-css.ts (the race), the `folded` name set in
// mediaFileName (the case clash). Tests marked `todo` fail today: each is a finding of this round with its fix owner.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, link, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { elementTargetOf } from '../../../src/guest/bridge/edit-probe.ts';
import { ruleIndexFor } from '../../../src/shared/css-edit.ts';
import { isMediaAssetRel, mediaFileName, sniffCanvasMedia } from '../../../src/shared/media-sniff.ts';
import type { ElementTarget, VersionEntry } from '../../../src/shared/types.ts';
import { bundleDocument, createLiveFileSource } from '../../../src/service/bundle.ts';
import { createEditService, parseEditRequest, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { bytes, png } from '../../helpers/media-bytes.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeDocument, h, type FakeElement } from '../../guest/fake-dom.ts';
import { canvasDesign } from '../render/harness.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-21T12:00:00.000Z');

type Rig = { tmp: TmpRoot; ctx: FakeContext; edits: EditService; uploads: Map<string, Buffer>; versions: ReturnType<typeof createVersionsService>; skip: (ms: number) => void };

const setup = async (t: TestContext): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const uploads = new Map<string, Buffer>();
  const takeUpload = (id: string): Buffer => {
    const found = uploads.get(id);
    if (found === undefined) throw new ApiError('not-found', 'That upload is gone.');
    uploads.delete(id);
    return found;
  };
  let clock = START;
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => (clock += 1_000) });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined, takeUpload });
  return { tmp, ctx, edits, uploads, versions, skip: (ms) => void (clock += ms) };
};

const HOME = [
  '<!doctype html>',
  '<html>',
  '<head><title>Home</title><link rel="stylesheet" href="../css/site.css"></head>',
  '<body>',
  '  <img class="hero" src="../assets/hero.png" alt="Fresh &amp; &quot;hot&quot; beans" width="640" height="480">',
  '  <video class="clip" src="../assets/old.mp4"></video>',
  '  <p class="lead">Every Friday</p>',
  '</body>',
  '</html>',
  '',
].join('\n');
const SITE = '/* site */\n.lead {\n  font-size: 16px;\n}\n';

const dom = (): { hero: FakeElement; clip: FakeElement; lead: FakeElement } => {
  const hero = h('img', { class: 'hero', src: '../assets/hero.png', alt: 'Fresh & "hot" beans', width: '640', height: '480' });
  const clip = h('video', { class: 'clip', src: '../assets/old.mp4' });
  const lead = h('p', { class: 'lead' }, 'Every Friday');
  fakeDocument(h('body', {}, hero, clip, lead));
  return { hero, clip, lead };
};
const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target);
  return target;
};
const make = (rig: Rig, extra: Record<string, string> = {}): Promise<unknown> =>
  rig.tmp.writeDesign('wall', canvasDesign({ 'screens/home.html': HOME, 'css/site.css': SITE, 'system/base.css': 'p { color: navy }\n', 'assets/hero.png': 'old picture', ...extra }));
const shaOf = async (rig: Rig, rel: string): Promise<string> => sha256(await readFile(rig.tmp.at(`wall/${rel}`)));
const versionsOf = async (tmp: TmpRoot): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at('wall/.versions/index.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const assetsOf = async (rig: Rig): Promise<string[]> => (await readdir(rig.tmp.at('wall/assets'))).sort();
const outcome = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'ok',
    (error: unknown) => (error instanceof ApiError ? error.code : `threw ${String(error)}`),
  );

const rule = async (rig: Rig, file: string, value: string, base?: string): Promise<unknown> =>
  rig.edits.apply('wall', {
    op: 'style',
    screen: 'home',
    base: await shaOf(rig, 'screens/home.html'),
    target: targetOf(dom().lead),
    where: { file, base: base ?? (await shaOf(rig, file)), selector: '.lead', index: 0 },
    set: [{ prop: 'font-size', value }],
    remove: [],
  });

let uploadSeq = 0;
const media = async (rig: Rig, pick: 'hero' | 'clip', file: { name: string; bytes: Uint8Array } | null, crop?: { x: number; y: number; aspect: number | null }) => {
  let upload: { uploadId: string; name: string } | null = null;
  if (file !== null) {
    uploadSeq += 1;
    upload = { uploadId: `q${uploadSeq}`, name: file.name };
    rig.uploads.set(upload.uploadId, Buffer.from(file.bytes));
  }
  return rig.edits.apply('wall', { op: 'media', screen: 'home', base: await shaOf(rig, 'screens/home.html'), target: targetOf(dom()[pick]), upload, ...(crop ? { crop } : {}) });
};

describe('QA C5b: a shared rule', () => {
  test('two saves racing on one stylesheet hash: one is written, the other is stale, one version', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const base = await shaOf(rig, 'css/site.css');
    const results = await Promise.all([outcome(rule(rig, 'css/site.css', '17px', base)), outcome(rule(rig, 'css/site.css', '18px', base))]);
    assert.deepEqual([...results].sort(), ['ok', 'stale']);
    const text = await rig.tmp.read('wall/css/site.css');
    assert.ok(text === SITE.replace('16px', '17px') || text === SITE.replace('16px', '18px'), text);
    assert.equal((await versionsOf(rig.tmp)).length, 1);
  });

  test('a hard link to a file outside the design is never written through', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const outside = rig.tmp.at('outside.css');
    await writeFile(outside, '.lead { font-size: 1px }');
    await link(outside, rig.tmp.at('wall/css/hard.css'));
    await outcome(rule(rig, 'css/hard.css', '9px'));
    assert.equal(await readFile(outside, 'utf8'), '.lead { font-size: 1px }');
  });

  test('a linked folder on the way, a folder named like a stylesheet, bytes that are not UTF-8, another screen: refused, nothing written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    await symlink(rig.tmp.at('wall/system'), rig.tmp.at('wall/linkdir'));
    assert.equal(await outcome(rule(rig, 'linkdir/base.css', '9px', sha256('p { color: navy }\n'))), 'invalid');
    await mkdir(rig.tmp.at('wall/css/dir.css'));
    assert.equal(await outcome(rule(rig, 'css/dir.css', '9px', 'a'.repeat(64))), 'invalid');
    await writeFile(rig.tmp.at('wall/css/bad.css'), Buffer.from([0x2e, 0x6c, 0x65, 0x61, 0x64, 0x7b, 0xff, 0xfe, 0x7d]));
    assert.equal(await outcome(rule(rig, 'css/bad.css', '9px')), 'invalid');
    for (const file of ['screens/checkout.html', 'design.json', 'layout.json', '.chamber/edits.json']) assert.equal(await outcome(rule(rig, file, '9px', 'a'.repeat(64))), 'invalid', file);
    assert.equal(await rig.tmp.read('wall/system/base.css'), 'p { color: navy }\n');
    assert.deepEqual(await versionsOf(rig.tmp), []);
  });

  test('the Code panel: one Save is one version and one Undo; a restore in between makes the Undo stale and writes nothing', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const where = { file: 'css/site.css', base: await shaOf(rig, 'css/site.css'), selector: '.lead', index: 0 };
    const request = parseEditRequest({ op: 'css', screen: 'home', base: await shaOf(rig, 'screens/home.html'), target: targetOf(dom().lead), where, text: 'font-size: 20px;\ncolor: blue;\ngap: 2px' });
    const saved = await rig.edits.apply('wall', request);
    assert.equal(await rig.tmp.read('wall/css/site.css'), '/* site */\n.lead {\n  font-size: 20px;\n  color: blue;\n  gap: 2px;\n}\n');
    const [before] = await versionsOf(rig.tmp);
    assert.ok(before);
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    await rig.versions.restore('wall', before.id);
    assert.equal(await rig.tmp.read('wall/css/site.css'), SITE);
    assert.equal(await outcome(rig.edits.undo('wall', saved.edit.id)), 'stale');
    assert.equal(await rig.tmp.read('wall/css/site.css'), SITE);
  });

  // FINDING 4 (🟣, backend-developer): render inlines an `@import` it finds inside a comment (bundle.ts IMPORT_RE runs on
  // the raw text), so the frame's sheet for css/a.css holds b.css's rule while the source reader sees no import.
  test('a commented-out @import: the preview and the source reader agree on the stylesheet\'s rules', { todo: 'render inlines an @import inside a comment; ruleIndexFor then names a rule the frame did not report' }, async (t) => {
    const tmp = await useTmpRoot(t);
    await tmp.writeDesign('wall', {
      'screens/home.html': '<html><head><link rel="stylesheet" href="../css/a.css"></head><body></body></html>',
      'css/a.css': '/* @import "b.css"; */\n.lead { color: blue }\n',
      'css/b.css': '/* b */ .lead { color: green }',
    });
    const rendered = await bundleDocument(createLiveFileSource(tmp.at('wall')), 'screens/home.html', { mode: 'render' });
    assert.equal(ruleIndexFor(await tmp.read('wall/css/a.css'), 'css', '.lead', ['color']), 0);
    assert.ok(!rendered.html.includes('color: green'), 'the commented-out import is not live in the preview');
  });
});

describe('QA C5b: op media', () => {
  test('a version restored either way keeps the screen and assets/ in step, and Undo still works after', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const replaced = await media(rig, 'hero', { name: 'new.jpg', bytes: png(3, 3) });
    assert.match(await rig.tmp.read('wall/screens/home.html'), /<img class="hero" src="\.\.\/assets\/new\.png" alt="Fresh &amp; &quot;hot&quot; beans" width="640" height="480">/);
    const [before] = await versionsOf(rig.tmp);
    assert.ok(before);
    await rig.versions.restore('wall', before.id);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
    assert.equal(await rig.tmp.read('wall/assets/hero.png'), 'old picture');
    const point = (await versionsOf(rig.tmp)).find((version) => version.reason === 'restore-point');
    assert.ok(point);
    await rig.versions.restore('wall', point.id);
    assert.ok((await rig.tmp.read('wall/screens/home.html')).includes('../assets/new.png'));
    assert.deepEqual(await assetsOf(rig), ['hero.png', 'new.png'], 'the file the restored screen names is back');
    await rig.edits.undo('wall', replaced.edit.id);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
  });

  test('two uploads of one name at once, beside a file of that name in another case: nothing is replaced', async (t) => {
    const rig = await setup(t);
    await make(rig);
    await writeFile(rig.tmp.at('wall/assets/NEW.PNG'), 'agent file');
    const results = await Promise.all([outcome(media(rig, 'hero', { name: 'new.png', bytes: png(1, 1) })), outcome(media(rig, 'clip', { name: 'new.png', bytes: png(2, 2) }))]);
    assert.deepEqual([...results].sort(), ['ok', 'stale']);
    assert.deepEqual(await assetsOf(rig), ['NEW.PNG', 'hero.png', 'new-2.png']);
    assert.equal(await rig.tmp.read('wall/assets/NEW.PNG'), 'agent file');
  });

  test('an assets folder that can\'t be written: no part file is left and the tag is put back', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
    const rig = await setup(t);
    await make(rig);
    await chmod(rig.tmp.at('wall/assets'), 0o555);
    const result = await outcome(media(rig, 'hero', { name: 'new.png', bytes: png(1, 1) }));
    await chmod(rig.tmp.at('wall/assets'), 0o755);
    assert.notEqual(result, 'ok');
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
    assert.deepEqual(await assetsOf(rig), ['hero.png']);
    assert.deepEqual((await readdir(rig.tmp.at('wall/screens'))).sort(), ['checkout.html', 'home.html']);
  });

  test('assets as a file, or as a link to a folder inside the design: refused, nothing lands behind the link', async (t) => {
    const rig = await setup(t);
    await rig.tmp.writeDesign('wall', canvasDesign({ 'screens/home.html': HOME, assets: 'a file' }));
    assert.equal(await outcome(media(rig, 'hero', { name: 'a.png', bytes: png(1, 1) })), 'invalid');
    await rm(rig.tmp.at('wall/assets'));
    await mkdir(rig.tmp.at('wall/screens/inner'));
    await symlink(rig.tmp.at('wall/screens/inner'), rig.tmp.at('wall/assets'));
    assert.equal(await outcome(media(rig, 'hero', { name: 'a.png', bytes: png(1, 1) })), 'invalid');
    assert.deepEqual(await readdir(rig.tmp.at('wall/screens/inner')), []);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
  });

  // FINDING 3 (🟣, backend-developer): mediaFileName adds `-file` after the whole stem, so `CON.tar.png` becomes
  // `CON.tar-file.png`, which isMediaAssetRel refuses; the op answers 500 and the upload is spent.
  test('every name mediaFileName makes for a device-name stem is one a media create may take', { todo: 'CON.tar.png and com1.x.png become names isMediaAssetRel refuses (500, upload spent)' }, () => {
    for (const name of ['CON.tar.png', 'com1.x.png', 'nul.a.b.gif', 'con.png', 'aux']) {
      const made = mediaFileName(name, 'png', []);
      assert.ok(made !== null && isMediaAssetRel(`assets/${made}`), `${name} -> ${made}`);
    }
  });

  // FINDING 1 (🟠, backend-developer): a GIF's size is read from its logical screen only. Chrome draws the first
  // frame at the frame's own size when it is larger (checked in headless Chrome: screen 1x1, frame 300x200 reports
  // naturalWidth 300), so the 64 megapixel and 16,384 px bounds do not hold for a GIF.
  test('a GIF whose first frame is larger than its logical screen is bounded by the frame', { todo: 'gifSize reads the logical screen only; a 1x1 screen with a 65,535 px frame passes the pixel bound' }, () => {
    const frame = [0x2c, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0];
    const hostile = bytes('GIF89a', [1, 0, 1, 0, 0, 0, 0], frame, [2, 1, 0, 0], [0x3b]);
    assert.ok(hostile.length < 64, 'a tiny file');
    assert.equal(sniffCanvasMedia(hostile, 'x.gif').ok, false);
  });

  // FINDING 2 (🟠, backend-developer): Replace allows 200 MB of media, but "a version first" refuses a design past
  // SNAPSHOT_BYTES_MAX (100 MB). The Replace that crosses 100 MB succeeds; a minute later every hand edit on the
  // design, its own Undo included, is refused. Sparse files keep this test at a few MB of real disk and memory.
  test('a Replace that takes a design past 100 MB of media can still be undone later', { todo: 'past 100 MB every hand edit, the Undo too, answers "Couldn\'t save a version first"' }, async (t) => {
    const { truncate } = await import('node:fs/promises');
    const rig = await setup(t);
    await make(rig);
    for (const n of [1, 2, 3, 4]) {
      await writeFile(rig.tmp.at(`wall/assets/clip${n}.mp4`), '');
      await truncate(rig.tmp.at(`wall/assets/clip${n}.mp4`), 24 * 1024 * 1024 - n);
    }
    const nine = Buffer.alloc(9 * 1024 * 1024);
    nine.set(png(10, 10));
    const replaced = await media(rig, 'hero', { name: 'big.png', bytes: nine });
    rig.skip(3_600_000);
    assert.equal(await outcome(rig.edits.undo('wall', replaced.edit.id)), 'ok');
  });
});
