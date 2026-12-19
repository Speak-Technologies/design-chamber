// The References controller (src/ui/references/references-controller.ts) against a fake service: the add with its
// refusals and a service that stops half way, the note that keeps its words on failure, the remove with Undo and its
// 30 second window, and a read that fails after the list was shown.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AddReferenceResponse, ReferenceView, ReferencesResponse } from '../../src/shared/api.ts';
import { ServiceError } from '../../src/guest/service-client.ts';
import { createReferencesController, type RefsClient } from '../../src/ui/references/references-controller.ts';

const view = (name: string, bytes = 100, note = ''): ReferenceView => ({ name, path: `references/${name}`, bytes, type: 'png', note, source: null, added: new Date(Date.UTC(2026, 11, 19, 10, 0, name.length)).toISOString() });

type Fake = {
  client: RefsClient;
  folder: ReferenceView[];
  calls: string[];
  fail: Map<string, ServiceError>;
  /** Answers `refused` for names in this set. */
  refuse: Map<string, string>;
  uploadsBeforeFailure: number;
};

const fakeClient = (initial: ReferenceView[] = []): Fake => {
  const fake: Fake = { client: undefined as unknown as RefsClient, folder: [...initial], calls: [], fail: new Map(), refuse: new Map(), uploadsBeforeFailure: Number.POSITIVE_INFINITY };
  const list = (): ReferencesResponse => ({ references: fake.folder.slice(0, 50), more: Math.max(0, fake.folder.length - 50), totalBytes: fake.folder.reduce((sum, one) => sum + one.bytes, 0), folder: 'C:\\Designs\\x\\references' });
  let uploads = 0;
  const call = async (key: string, req?: { params?: Record<string, string>; body?: unknown; query?: Record<string, string> }): Promise<unknown> => {
    fake.calls.push(key);
    const failure = fake.fail.get(key);
    if (failure) throw failure;
    switch (key) {
      case 'GET /designs/:slug/references':
        return list();
      case 'POST /designs/:slug/references': {
        const body = req?.body as { name: string };
        const reason = fake.refuse.get(body.name);
        if (reason) return { reference: null, refused: { name: body.name, reason } } satisfies AddReferenceResponse;
        const reference = view(body.name);
        fake.folder.push(reference);
        return { reference, refused: null } satisfies AddReferenceResponse;
      }
      case 'PATCH /designs/:slug/references': {
        const body = req?.body as { name: string; note: string };
        fake.folder = fake.folder.map((one) => (one.name === body.name ? { ...one, note: body.note } : one));
        return list();
      }
      case 'POST /designs/:slug/references/remove': {
        const body = req?.body as { name: string };
        fake.folder = fake.folder.filter((one) => one.name !== body.name);
        return { undoId: 'undo-1' };
      }
      case 'POST /designs/:slug/references/undo':
        fake.folder.push(view('back.png'));
        return list();
      case 'GET /designs/:slug/references/preview':
        return { dataUrl: 'data:image/png;base64,AAAA', pages: null };
      default:
        throw new Error(`unexpected ${key}`);
    }
  };
  fake.client = {
    call: call as RefsClient['call'],
    uploadBinary: async () => {
      uploads += 1;
      if (uploads > fake.uploadsBeforeFailure) throw new ServiceError('REQUEST_FAILED', 'The Design Chamber service did not answer. Try again.');
      return `up-${uploads}`;
    },
  };
  return fake;
};

const file = (name: string, size = 100): File => new File([new Uint8Array(size)], name, { type: 'image/png' });

test('the folder loads, and a quiet read keeps the list while it reads', async () => {
  const fake = fakeClient([view('a.png')]);
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  assert.equal(refs.state().load.kind, 'loading');
  await refs.refresh();
  const load = refs.state().load;
  assert.equal(load.kind, 'ready');
  const seen: string[] = [];
  refs.subscribe(() => seen.push(refs.state().load.kind));
  await refs.refresh(true);
  assert.ok(!seen.includes('loading'), 'a quiet read never shows the skeleton');
  refs.dispose();
});

test('a read that fails after the list was shown keeps the list and says why', async () => {
  const fake = fakeClient([view('a.png')]);
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.refresh();
  fake.fail.set('GET /designs/:slug/references', new ServiceError('REQUEST_FAILED', 'The Design Chamber service did not answer. Try again.'));
  await refs.refresh(true);
  const load = refs.state().load;
  assert.equal(load.kind, 'error');
  assert.ok(load.kind === 'error' && load.previous?.references[0]?.name === 'a.png');
  fake.fail.clear();
  await refs.refresh();
  assert.equal(refs.state().load.kind, 'ready');
  refs.dispose();
});

test('a design that is gone reads as gone', async () => {
  const fake = fakeClient();
  fake.fail.set('GET /designs/:slug/references', new ServiceError('not-found', 'This design isn’t there any more.'));
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.refresh();
  assert.equal(refs.state().load.kind, 'gone');
  refs.dispose();
});

test('an add sends the good files, names the refused ones, and refreshes the folder', async () => {
  const fake = fakeClient();
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.add([file('logo.png'), file('deck.pptx'), file('shot.png')]);
  assert.deepEqual(fake.folder.map((one) => one.name), ['logo.png', 'shot.png']);
  const result = refs.state().result;
  assert.equal(result?.notice.tone, 'warning');
  assert.equal(result?.notice.title, 'Added 2 references. 1 file wasn’t added:');
  assert.deepEqual(result?.notice.lines, ['deck.pptx: Save the deck as PDF first, then add it.']);
  assert.deepEqual([...refs.recent()].sort(), ['logo.png', 'shot.png']);
  assert.equal(refs.state().adding, null);
  const ready = refs.state().load;
  assert.ok(ready.kind === 'ready' && ready.references.length === 2);
  refs.dispose();
});

test('the service refusing a file by its content is shown as that file’s sentence', async () => {
  const fake = fakeClient();
  fake.refuse.set('fake.png', 'fake.png isn\'t a real PNG file, so it wasn\'t added.');
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.add([file('fake.png')]);
  assert.equal(refs.state().result?.notice.title, 'Nothing was added');
  assert.deepEqual(refs.state().result?.notice.lines, ['fake.png isn\'t a real PNG file, so it wasn\'t added.']);
  refs.dispose();
});

test('the 51st file is refused by name before it is sent', async () => {
  const fake = fakeClient(Array.from({ length: 50 }, (_, i) => view(`f${i}.png`)));
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.refresh();
  fake.calls.length = 0;
  await refs.add([file('one-more.png')]);
  assert.ok(!fake.calls.includes('POST /designs/:slug/references'), 'nothing is sent past the limit');
  assert.match(refs.state().result?.notice.lines[0] ?? '', /can hold 50 references/);
  refs.dispose();
});

test('a service that stops answering leaves the rest unsent and says so', async () => {
  const fake = fakeClient();
  fake.uploadsBeforeFailure = 1;
  const refs = createReferencesController({ slug: 'x', client: fake.client, concurrency: 1 });
  await refs.add([file('a.png'), file('b.png'), file('c.png')]);
  assert.deepEqual(fake.folder.map((one) => one.name), ['a.png']);
  const result = refs.state().result;
  assert.equal(result?.notice.title, 'Added 1 reference. 2 files weren’t added:');
  assert.equal(result?.notice.tone, 'warning');
  assert.ok(result?.notice.lines.some((line) => line.includes('Not tried, because Design Chamber stopped answering.')));
  refs.dispose();
});

test('Stop finishes the file on its way and leaves the rest', async () => {
  const fake = fakeClient();
  const refs = createReferencesController({ slug: 'x', client: fake.client, concurrency: 1 });
  let stopped = false;
  refs.subscribe(() => {
    const adding = refs.state().adding;
    if (!stopped && adding?.files.some((one) => one.state === 'added')) {
      stopped = true;
      refs.stop();
    }
  });
  await refs.add([file('a.png'), file('b.png'), file('c.png')]);
  assert.deepEqual(fake.folder.map((one) => one.name), ['a.png']);
  // Each line names its file (the refusal sentence itself does not).
  assert.ok(refs.state().result?.notice.lines.some((line) => line.includes('You stopped before this one.')));
  refs.dispose();
});

test('a second add while one runs is turned away, not mixed in', async () => {
  const fake = fakeClient();
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  const first = refs.add([file('a.png')]);
  assert.equal(await refs.add([file('b.png')]), false);
  await first;
  assert.deepEqual(fake.folder.map((one) => one.name), ['a.png']);
  refs.dispose();
});

test('an add that cannot read the folder first says so and sends nothing', async () => {
  const fake = fakeClient();
  fake.fail.set('GET /designs/:slug/references', new ServiceError('REQUEST_FAILED', 'The Design Chamber service did not answer. Try again.'));
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.add([file('a.png')]);
  assert.ok(!fake.calls.includes('POST /designs/:slug/references'));
  assert.equal(refs.state().result?.notice.title, 'Nothing was added');
  assert.deepEqual(refs.state().result?.notice.lines, ['The Design Chamber service did not answer. Try again.']);
  refs.dispose();
});

test('a note saves through the service and a failed save reports and keeps the old note', async () => {
  const fake = fakeClient([view('a.png')]);
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.refresh();
  assert.deepEqual(await refs.saveNote('a.png', '  match the header '), { ok: true });
  const ready = refs.state().load;
  assert.ok(ready.kind === 'ready' && ready.references[0]?.note === 'match the header');
  fake.fail.set('PATCH /designs/:slug/references', new ServiceError('REQUEST_FAILED', 'The Design Chamber service did not answer. Try again.'));
  const failed = await refs.saveNote('a.png', 'another');
  assert.equal(failed.ok, false);
  const after = refs.state().load;
  assert.ok(after.kind === 'ready' && after.references[0]?.note === 'match the header');
  refs.dispose();
});

test('remove offers Undo, Undo puts it back, and the offer ends on its own', async () => {
  const fake = fakeClient([view('a.png')]);
  const refs = createReferencesController({ slug: 'x', client: fake.client, undoMs: 25 });
  await refs.refresh();
  await refs.remove('a.png');
  assert.equal(refs.state().undo?.name, 'a.png');
  const load = refs.state().load;
  assert.ok(load.kind === 'ready' && load.references.length === 0);
  await refs.undo();
  assert.equal(refs.state().undo, null);
  const back = refs.state().load;
  assert.ok(back.kind === 'ready' && back.references.some((one) => one.name === 'back.png'));
  await refs.remove('back.png');
  assert.ok(refs.state().undo !== null);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(refs.state().undo, null, 'the offer is gone after its window');
  refs.dispose();
});

test('Undo after the service forgot it says so and clears the offer', async () => {
  const fake = fakeClient([view('a.png')]);
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.refresh();
  await refs.remove('a.png');
  fake.fail.set('POST /designs/:slug/references/undo', new ServiceError('not-found', 'That can’t be undone any more.'));
  await refs.undo();
  assert.equal(refs.state().undo, null);
  assert.equal(refs.state().problem, 'That can’t be undone any more.');
  refs.dispose();
});

test('a remove that fails keeps the file and says so', async () => {
  const fake = fakeClient([view('a.png')]);
  fake.fail.set('POST /designs/:slug/references/remove', new ServiceError('REQUEST_FAILED', 'The Design Chamber service did not answer. Try again.'));
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.refresh();
  await refs.remove('a.png');
  assert.equal(refs.state().undo, null);
  assert.match(refs.state().problem ?? '', /Couldn’t remove a\.png\. The Design Chamber service did not answer\. Try again\. The file is still there\./);
  assert.equal(fake.folder.length, 1);
  refs.dispose();
});

test('a preview is asked for once per file and a failed one reads as no preview', async () => {
  const fake = fakeClient([view('a.png')]);
  const refs = createReferencesController({ slug: 'x', client: fake.client });
  await refs.refresh();
  const one = view('a.png');
  assert.equal((await refs.preview(one)).dataUrl, 'data:image/png;base64,AAAA');
  await refs.preview(one);
  assert.equal(fake.calls.filter((call) => call.endsWith('/preview')).length, 1);
  fake.fail.set('GET /designs/:slug/references/preview', new ServiceError('REQUEST_FAILED', 'x'));
  assert.deepEqual(await refs.preview(view('b.png')), { dataUrl: null, pages: null });
  refs.dispose();
});
