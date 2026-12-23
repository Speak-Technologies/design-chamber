// Op `media` (Replace and Crop) through the real pipeline (documentation/specs/phase-4-library-and-canvas-technical.md
// AD-H6, §J.2 T2, T7, T8; §Q row `ops-media`). Risk tests: sniffing by content (never the name), the caps and the pixel
// bound, an asset name never replacing a file (`-2`, ignoring case), containment (`..`, NFD, device names, a linked
// assets folder), SVG only as an <img src>, the slot keeping alt, width and height, the base CAS, one version, one
// Undo that puts the tag back, and nothing written on any refusal. Mutations: accept by extension only; let a create
// replace a file; skip the stepAllowed media rule.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { elementTargetOf } from '../../../src/guest/bridge/edit-probe.ts';
import { SCRIPT_MADE_MESSAGE } from '../../../src/shared/element-target.ts';
import { DESIGN_MEDIA_BYTES_MAX } from '../../../src/shared/limits.ts';
import { PICTURE_SOURCES_MESSAGE, REPLACE_ONLY_MEDIA_MESSAGE, VIDEO_INTO_PICTURE_MESSAGE } from '../../../src/shared/media-edit.ts';
import { mediaPixelsMessage, mediaTypeMessage } from '../../../src/shared/media-sniff.ts';
import type { ElementTarget, HandEdit, VersionEntry } from '../../../src/shared/types.ts';
import { ROLLED_BACK_MESSAGE } from '../../../src/service/edits/execute.ts';
import type { OpModules } from '../../../src/service/edits/op-module.ts';
import { MEDIA_FULL_MESSAGE, UPLOAD_GONE_MESSAGE } from '../../../src/service/edits/ops-media.ts';
import { STYLE_STALE_MESSAGE } from '../../../src/service/edits/ops-style.ts';
import { createEditService, DEFAULT_OPS, parseEditRequest, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeDocument, h, type FakeElement } from '../../guest/fake-dom.ts';
import { canvasDesign } from '../render/harness.ts';
import { mp4, png } from '../../helpers/media-bytes.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-21T12:00:00.000Z');

type Rig = { tmp: TmpRoot; ctx: FakeContext; edits: EditService; uploads: Map<string, Buffer> };

const setup = async (t: TestContext, ops?: OpModules): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const uploads = new Map<string, Buffer>();
  const takeUpload = (id: string): Buffer => {
    const bytes = uploads.get(id);
    if (bytes === undefined) throw new ApiError('not-found', 'That upload is gone.');
    uploads.delete(id);
    return bytes;
  };
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => START });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined, takeUpload, ...(ops ? { ops } : {}) });
  return { tmp, ctx, edits, uploads };
};

const HOME = [
  '<!doctype html>',
  '<html>',
  '<head><title>Home</title></head>',
  '<body>',
  '  <img class="hero" data-dc-slot="hero" src="../assets/hero.png" alt="Fresh beans" width="640" height="480">',
  '  <video class="clip" src="../assets/old.mp4"></video>',
  '  <picture><source srcset="../assets/a.webp"><img src="../assets/a.png" alt="A"></picture>',
  '  <svg width="10" height="10"><rect width="10" height="10"/></svg>',
  '  <p>Every Friday</p>',
  '</body>',
  '</html>',
  '',
].join('\n');

const dom = () => {
  const hero = h('img', { class: 'hero', 'data-dc-slot': 'hero', src: '../assets/hero.png', alt: 'Fresh beans', width: '640', height: '480' });
  const clip = h('video', { class: 'clip', src: '../assets/old.mp4' });
  const inner = h('img', { src: '../assets/a.png', alt: 'A' });
  const picture = h('picture', {}, h('source', { srcset: '../assets/a.webp' }), inner);
  const svg = h('svg', { width: '10', height: '10' }, h('rect', { width: '10', height: '10' }));
  const p = h('p', {}, 'Every Friday');
  fakeDocument(h('body', {}, hero, clip, picture, svg, p));
  return { hero, clip, inner, svg, p };
};
const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target);
  return target;
};

const make = async (rig: Rig): Promise<void> => {
  await rig.tmp.writeDesign('wall', canvasDesign({ 'screens/home.html': HOME, 'assets/hero.png': 'old picture' }));
};

const homeSha = async (rig: Rig): Promise<string> => sha256(await readFile(rig.tmp.at('wall/screens/home.html')));

let uploadSeq = 0;
const media = async (rig: Rig, element: FakeElement, file: { name: string; bytes: Uint8Array } | null, crop?: { x: number; y: number; aspect: number | null }, base?: string) => {
  let upload: { uploadId: string; name: string } | null = null;
  if (file !== null) {
    uploadSeq += 1;
    const uploadId = `u${uploadSeq}`;
    rig.uploads.set(uploadId, Buffer.from(file.bytes));
    upload = { uploadId, name: file.name };
  }
  return rig.edits.apply('wall', { op: 'media', screen: 'home', base: base ?? (await homeSha(rig)), target: targetOf(element), upload, ...(crop ? { crop } : {}) });
};

const versionsOf = async (tmp: TmpRoot): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at('wall/.versions/index.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const ledgerOf = async (tmp: TmpRoot): Promise<HandEdit[]> => {
  const text = await readFile(tmp.at('wall/.chamber/edits.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { ledger: HandEdit[] }).ledger;
};
const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};
const untouched = async (rig: Rig): Promise<void> => {
  assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME, 'the screen is as it was');
  assert.deepEqual((await readdir(rig.tmp.at('wall/assets'))).sort(), ['hero.png'], 'assets/ is as it was');
  assert.equal(await rig.tmp.read('wall/assets/hero.png'), 'old picture');
  assert.deepEqual(await versionsOf(rig.tmp), [], 'no version');
};

describe('op media: Replace', () => {
  test('a picture slot: a new file under assets/ (never over the old one), src changes, alt, width and height stay; one version; Undo puts the tag back', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { hero } = dom();
    const bytes = png(1200, 800);
    const answer = await media(rig, hero, { name: 'Hero.PNG', bytes });
    // hero.png is taken (ignoring case), so the new file is hero-2.png; the old file is untouched.
    assert.equal(await rig.tmp.read('wall/assets/hero.png'), 'old picture');
    assert.deepEqual(await readFile(rig.tmp.at('wall/assets/Hero-2.png')), Buffer.from(bytes));
    const after = await rig.tmp.read('wall/screens/home.html');
    assert.equal(after, HOME.replace('src="../assets/hero.png" alt="Fresh beans"', 'src="../assets/Hero-2.png" alt="Fresh beans"'));
    assert.equal(answer.edit.label, 'Picture replaced in Home');
    assert.deepEqual([...answer.edit.files].sort(), ['assets/Hero-2.png', 'screens/home.html']);
    assert.equal(answer.stamps.file, sha256(after), 'the stamp is the screen file\'s, not the picture\'s');
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    const [line] = await ledgerOf(rig.tmp);
    assert.deepEqual(line && { kind: line.kind, file: 'file' in line ? line.file : null }, { kind: 'media', file: 'assets/Hero-2.png' });
    await rig.edits.undo('wall', answer.edit.id);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
    assert.ok((await readdir(rig.tmp.at('wall/assets'))).includes('Hero-2.png'), 'the new file stays after undo');
  });

  test('the name never decides: a PNG named .jpg is saved as .png; HTML named .png is refused and nothing is written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { hero } = dom();
    await assert.rejects(media(rig, hero, { name: 'hero.png', bytes: new TextEncoder().encode('<html><script>alert(1)</script></html>') }), rejectsWith('invalid', mediaTypeMessage('hero.png')));
    await assert.rejects(media(rig, hero, { name: 'hero.heic', bytes: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic')]) }), rejectsWith('invalid', mediaTypeMessage('hero.heic')));
    await assert.rejects(media(rig, hero, { name: 'big.png', bytes: png(20_000, 10) }), rejectsWith('invalid', mediaPixelsMessage('big.png')));
    await untouched(rig);
    await media(rig, hero, { name: 'photo.jpg', bytes: png(10, 10) });
    assert.ok((await readdir(rig.tmp.at('wall/assets'))).includes('photo.png'));
  });

  test('names from the person are cleaned: a path, NFD, a device name, dots', async (t) => {
    const rig = await setup(t);
    await make(rig);
    for (const [name, expected] of [['../../outside.png', 'outside.png'], ['..\\..\\evil.png', 'evil.png'], ['café.png', 'caf.png'], ['CON.png', 'CON-file.png'], ['.env.png', 'env.png']] as const) {
      const { hero } = dom();
      await media(rig, hero, { name, bytes: png(2, 2) });
      assert.ok((await readdir(rig.tmp.at('wall/assets'))).includes(expected), `${name} -> ${expected}`);
      // The next Replace targets the element as it is now.
      const html = await rig.tmp.read('wall/screens/home.html');
      await rig.tmp.writeDesign('wall', { 'screens/home.html': html.replace(/src="\.\.\/assets\/[^"]+" alt="Fresh beans"/, 'src="../assets/hero.png" alt="Fresh beans"') });
    }
    assert.deepEqual(await readdir(rig.tmp.root).then((names) => names.filter((name) => name.endsWith('.png'))), [], 'nothing outside the design');
  });

  test('a video goes into a <video> with muted and playsinline; a picture onto a video is its poster; a video never into an <img>', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { clip } = dom();
    const answer = await media(rig, clip, { name: 'clip.mp4', bytes: mp4() });
    assert.equal(answer.edit.label, 'Video replaced in Home');
    assert.match(await rig.tmp.read('wall/screens/home.html'), /<video class="clip" src="\.\.\/assets\/clip\.mp4" muted playsinline><\/video>/);
    const again = dom();
    await media(rig, again.clip, { name: 'still.png', bytes: png(4, 4) });
    assert.match(await rig.tmp.read('wall/screens/home.html'), /poster="\.\.\/assets\/still\.png"/);
    await assert.rejects(media(rig, again.hero, { name: 'clip.mp4', bytes: mp4() }), rejectsWith('invalid', VIDEO_INTO_PICTURE_MESSAGE));
  });

  test('an SVG is set only as an <img src>; an inline <svg>, a paragraph and a picture with sources are refused before the upload is taken', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { hero, svg, p, inner } = dom();
    const logo = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    for (const [element, message] of [[svg, REPLACE_ONLY_MEDIA_MESSAGE], [p, REPLACE_ONLY_MEDIA_MESSAGE], [inner, PICTURE_SOURCES_MESSAGE]] as const) {
      await assert.rejects(media(rig, element, { name: 'logo.svg', bytes: logo }), rejectsWith('invalid', message));
      assert.equal(rig.uploads.size, 1, 'the upload is still there for another try');
      rig.uploads.clear();
    }
    await untouched(rig);
    await media(rig, hero, { name: 'logo.svg', bytes: logo });
    assert.match(await rig.tmp.read('wall/screens/home.html'), /<img class="hero" data-dc-slot="hero" src="\.\.\/assets\/logo\.svg"/);
    assert.ok(!(await rig.tmp.read('wall/screens/home.html')).includes('<script>'), 'the SVG is never inlined');
  });

  test('stale base, a script-made element, an upload that is gone, the design total; nothing written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { hero } = dom();
    await assert.rejects(media(rig, hero, { name: 'a.png', bytes: png(1, 1) }, undefined, sha256('older')), rejectsWith('stale', STYLE_STALE_MESSAGE));
    // A picture a script added: the frame has one more child than the source, so the source can't find it.
    const made = h('img', { src: 'x' });
    fakeDocument(h('body', {}, h('img', {}), h('video', {}), h('picture', {}), h('svg', {}), h('p', {}, 'Every Friday'), made));
    await assert.rejects(media(rig, made, { name: 'a.png', bytes: png(1, 1) }), rejectsWith('invalid', SCRIPT_MADE_MESSAGE));
    await assert.rejects(rig.edits.apply('wall', { op: 'media', screen: 'home', base: await homeSha(rig), target: targetOf(hero), upload: { uploadId: 'gone', name: 'a.png' } }), rejectsWith('not-found', UPLOAD_GONE_MESSAGE));
    // Nearly full: the existing files count toward the design's total.
    await writeFile(rig.tmp.at('wall/assets/huge.bin'), Buffer.alloc(0));
    const { truncate } = await import('node:fs/promises');
    await truncate(rig.tmp.at('wall/assets/huge.bin'), DESIGN_MEDIA_BYTES_MAX - 10);
    await assert.rejects(media(rig, hero, { name: 'a.png', bytes: png(1, 1) }), rejectsWith('too-large', MEDIA_FULL_MESSAGE));
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
    assert.deepEqual(await versionsOf(rig.tmp), []);
  });

  test('a linked assets folder is refused, never followed', async (t) => {
    const rig = await setup(t);
    await rig.tmp.writeDesign('wall', canvasDesign({ 'screens/home.html': HOME }));
    const outside = rig.tmp.at('outside');
    await mkdir(outside);
    await symlink(outside, rig.tmp.at('wall/assets'));
    const { hero } = dom();
    await assert.rejects(media(rig, hero, { name: 'a.png', bytes: png(1, 1) }), (error: unknown) => error instanceof ApiError);
    assert.deepEqual(await readdir(outside), []);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
  });

  test('a file created at the chosen name meanwhile is never replaced: stale, and the tag is rolled back', async (t) => {
    const ops: OpModules = {
      ...DEFAULT_OPS,
      media: {
        async plan(input) {
          const plan = await DEFAULT_OPS.media.plan(input);
          const create = plan.steps.find((step) => step.kind === 'create');
          assert.ok(create && create.kind === 'create');
          await writeFile(`${input.dir}/${create.rel}`, 'the agent got there first');
          return plan;
        },
      },
    };
    const rig = await setup(t, ops);
    await make(rig);
    const { hero } = dom();
    await assert.rejects(media(rig, hero, { name: 'new.png', bytes: png(1, 1) }), (error: unknown) => error instanceof ApiError && error.code === 'stale');
    assert.equal(await rig.tmp.read('wall/assets/new.png'), 'the agent got there first');
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
  });

  test('a plan that creates anything but a cleaned assets/ media file is refused before the version (T7)', async (t) => {
    for (const rel of ['assets/x.html', 'screens/x.html', 'system/x.png', 'assets/../x.png', 'index.png']) {
      const ops: OpModules = {
        ...DEFAULT_OPS,
        media: {
          async plan(input) {
            const plan = await DEFAULT_OPS.media.plan(input);
            return { ...plan, steps: plan.steps.map((step) => (step.kind === 'create' ? { ...step, rel } : step)) };
          },
        },
      };
      const rig = await setup(t, ops);
      await make(rig);
      const { hero } = dom();
      await assert.rejects(media(rig, hero, { name: 'a.png', bytes: png(1, 1) }), rejectsWith('internal', ROLLED_BACK_MESSAGE), rel);
      await untouched(rig);
    }
  });
});

describe('op media: Crop', () => {
  test('crop only: object-fit, object-position and the shape on the element itself; a style ledger line; Undo', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { hero } = dom();
    const answer = await media(rig, hero, null, { x: 30, y: 60, aspect: 1 });
    assert.equal(answer.edit.label, 'Picture cropped in Home');
    assert.match(await rig.tmp.read('wall/screens/home.html'), /height="480" style="object-fit: cover; object-position: 30% 60%; aspect-ratio: 1">/);
    const [line] = await ledgerOf(rig.tmp);
    assert.ok(line && line.kind === 'style');
    assert.equal(line.property, 'object-position, aspect-ratio');
    assert.equal(line.after, '30% 60%; 1');
    await rig.edits.undo('wall', answer.edit.id);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
  });
});

describe('parseEditRequest media', () => {
  test('strict keys and bounded fields; an upload, a crop or both', () => {
    const target = { steps: [{ tag: 'img', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' };
    const good = { op: 'media', screen: 'home', base: 'a'.repeat(64), target, upload: { uploadId: 'u_1', name: 'a.png' } };
    assert.deepEqual(parseEditRequest(good), good);
    assert.deepEqual(parseEditRequest({ ...good, upload: null, crop: { x: 1, y: 2, aspect: null } }), { ...good, upload: null, crop: { x: 1, y: 2, aspect: null } });
    for (const body of [
      { ...good, upload: null },
      { ...good, extra: 1 },
      { ...good, upload: { uploadId: '../x', name: 'a.png' } },
      { ...good, upload: { uploadId: 'u', name: '' } },
      { ...good, upload: { uploadId: 'u', name: 'x'.repeat(256) } },
      { ...good, upload: { uploadId: 'u', name: 'a.png', path: '/etc' } },
      { ...good, crop: { x: 200, y: 0, aspect: null } },
      { ...good, base: 'nope' },
    ]) {
      assert.throws(() => parseEditRequest(body), (error: unknown) => error instanceof ApiError && error.code === 'bad-request', JSON.stringify(body).slice(0, 120));
    }
  });
});
