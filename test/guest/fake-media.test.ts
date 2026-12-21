// The guest fake answers op `media` (library and canvas AD-H6, WP-C5b) with the service's own pure halves (the
// sniffer, the name cleaner and the tag planner), through the fake upload routes, so the drop and crop UI can be
// built against it in the harness: the service's labels, the refusals the user can reach, and Undo.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { elementTargetOf } from '../../src/guest/bridge/edit-probe.ts';
import { createFakeService, fakeHash } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import type { EditRequest } from '../../src/shared/api.ts';
import { screenFileOf } from '../../src/shared/design-json.ts';
import { REPLACE_ONLY_MEDIA_MESSAGE, VIDEO_INTO_PICTURE_MESSAGE } from '../../src/shared/media-edit.ts';
import { mediaTypeMessage } from '../../src/shared/media-sniff.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { mp4, png } from '../helpers/media-bytes.ts';
import { fakeDocument, h, type FakeElement } from './fake-dom.ts';

const slug = 'coffee-subscription';
const HTML = '<!doctype html><html><body><img src="../assets/hero.png" alt="Beans" width="64"><p>Hi</p></body></html>';

const dom = () => {
  const img = h('img', { src: '../assets/hero.png', alt: 'Beans', width: '64' });
  const p = h('p', {}, 'Hi');
  fakeDocument(h('body', {}, img, p));
  return { img, p };
};
const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target);
  return target;
};

const rig = () => {
  const service = createFakeService();
  const entry = service.designs.get(slug);
  assert.ok(entry);
  const screen = entry.design.screens[0];
  assert.ok(screen);
  const rel = screenFileOf(screen.id);
  entry.files[rel] = HTML;
  entry.files['assets/hero.png'] = 'old';
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  const upload = async (bytes: Uint8Array): Promise<string> => {
    const data = Buffer.from(bytes).toString('base64');
    const { uploadId } = await client.call('POST /uploads', { body: { total: data.length, encoding: 'base64' } });
    await client.call('PUT /uploads/:id/:index', { params: { id: uploadId, index: '0' }, body: { data } });
    return uploadId;
  };
  const media = async (element: FakeElement, file: { name: string; bytes: Uint8Array } | null, crop?: { x: number; y: number; aspect: number | null }) =>
    client.call('POST /designs/:slug/edits', {
      params: { slug },
      body: { op: 'media', screen: screen.id, base: fakeHash(entry.files[rel] ?? ''), target: targetOf(element), upload: file === null ? null : { uploadId: await upload(file.bytes), name: file.name }, ...(crop ? { crop } : {}) } as EditRequest,
    });
  const undo = (id: string) => client.call('POST /designs/:slug/edits/:id/undo', { params: { slug, id }, body: {} });
  return { text: () => entry.files[rel] ?? '', files: entry.files, media, undo, where: screen.title };
};

const rejectsWith = (message: string) => (error: unknown): boolean => error instanceof ServiceError && error.message === message;

test('fake Replace: a new name beside the old file, the src changes, alt and width stay; Undo puts the tag back', async () => {
  const { text, files, media, undo, where } = rig();
  const { img } = dom();
  const answer = await media(img, { name: 'hero.png', bytes: png(2, 2) });
  assert.equal(answer.edit.label, `Picture replaced in ${where}`);
  assert.equal(text(), HTML.replace('src="../assets/hero.png"', 'src="../assets/hero-2.png"'));
  assert.equal(files['assets/hero.png'], 'old');
  assert.match(files['assets/hero-2.png'] ?? '', /^data:image\/png;base64,/);
  await undo(answer.edit.id);
  assert.equal(text(), HTML);
});

test('fake Replace: the service refusals', async () => {
  const { text, media } = rig();
  const { img, p } = dom();
  await assert.rejects(media(img, { name: 'hero.png', bytes: new TextEncoder().encode('<script>x</script>') }), rejectsWith(mediaTypeMessage('hero.png')));
  await assert.rejects(media(img, { name: 'clip.mp4', bytes: mp4() }), rejectsWith(VIDEO_INTO_PICTURE_MESSAGE));
  await assert.rejects(media(p, { name: 'a.png', bytes: png(1, 1) }), rejectsWith(REPLACE_ONLY_MEDIA_MESSAGE));
  assert.equal(text(), HTML);
});

test('fake Crop: the own style, a style ledger line', async () => {
  const { text, media, where } = rig();
  const { img } = dom();
  const answer = await media(img, null, { x: 10, y: 90, aspect: null });
  assert.equal(answer.edit.label, `Picture cropped in ${where}`);
  assert.equal(text(), HTML.replace('width="64">', 'width="64" style="object-fit: cover; object-position: 10% 90%">'));
});
