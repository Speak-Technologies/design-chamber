// The capture panel's pure decisions (src/ui/model/capture-model.ts, phase-3-technical.md AD-17).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ExportJobView } from '../../src/shared/api.ts';
import { CAPTURE_URL_MAX } from '../../src/shared/limits.ts';
import type { Viewport } from '../../src/shared/types.ts';
import { afterCheck, CAPTURE_COPY, captureLine, captureOffReason, hostOf, normalizeAddress, sizeOptions } from '../../src/ui/model/capture-model.ts';

const url = (text: string): string => {
  const out = normalizeAddress(text);
  assert.ok(out.ok, `expected ${text} to be an address`);
  return out.ok ? out.url : '';
};

test('a bare name gets https, a local address gets http, a full address stays', () => {
  assert.equal(url('example.com'), 'https://example.com');
  assert.equal(url('  example.com/pricing?x=1 '), 'https://example.com/pricing?x=1');
  assert.equal(url('localhost:3000'), 'http://localhost:3000');
  assert.equal(url('127.0.0.1:5173/app'), 'http://127.0.0.1:5173/app');
  assert.equal(url('[::1]:8080'), 'http://[::1]:8080');
  assert.equal(url('http://example.com'), 'http://example.com');
  assert.equal(url('HTTPS://Example.com/a'), 'HTTPS://Example.com/a');
});

test('what is not a web address says what to fix, before anything is asked of the service', () => {
  assert.deepEqual(normalizeAddress('   '), { ok: false, message: CAPTURE_COPY.empty });
  assert.deepEqual(normalizeAddress('my page.com'), { ok: false, message: CAPTURE_COPY.spaces });
  assert.deepEqual(normalizeAddress('x'.repeat(CAPTURE_URL_MAX + 1)), { ok: false, message: CAPTURE_COPY.tooLong });
  assert.deepEqual(normalizeAddress('ftp://example.com/file'), { ok: false, message: CAPTURE_COPY.scheme });
  assert.deepEqual(normalizeAddress('file:///etc/passwd'), { ok: false, message: CAPTURE_COPY.scheme });
  assert.deepEqual(normalizeAddress('javascript:alert(1)'), { ok: false, message: CAPTURE_COPY.scheme });
  assert.deepEqual(normalizeAddress('mailto:a@b.com'), { ok: false, message: CAPTURE_COPY.scheme });
  assert.deepEqual(normalizeAddress('intranet'), { ok: false, message: CAPTURE_COPY.notAnAddress });
  assert.deepEqual(normalizeAddress('http://'), { ok: false, message: CAPTURE_COPY.notAnAddress });
});

test('the host for a heading never carries the path or the query', () => {
  assert.equal(hostOf('https://example.com/pricing?token=secret'), 'example.com');
  assert.equal(hostOf('http://localhost:3000/app'), 'localhost:3000');
  assert.equal(hostOf('not a url'), 'not a url');
  assert.ok(!hostOf('https://exa‮mple.com/').includes('‮'));
});

const viewport = (id: string, width: number): Viewport => ({ id, label: id, width, height: 800 });

test('the size choice exists only for a design with more than one size', () => {
  assert.equal(sizeOptions([viewport('laptop', 1280)]), null);
  const options = sizeOptions([viewport('laptop', 1280), viewport('phone', 390)]);
  assert.ok(options !== null);
  assert.equal(options[0]?.label, 'One picture, 1280 px wide');
  assert.equal(options[1]?.hint, 'laptop 1280, phone 390');
  const many = sizeOptions(Array.from({ length: 10 }, (_, i) => viewport(`v${i}`, 300 + i)));
  assert.match(many?.[1]?.hint ?? '', /and 2 more$/);
});

test('the check decides: go, ask about localhost, or refuse with the service’s sentence', () => {
  assert.deepEqual(afterCheck({ verdict: 'ok', url: 'https://example.com', message: null }), { step: 'go' });
  assert.deepEqual(afterCheck({ verdict: 'confirm-local', url: 'http://localhost:3000', message: null }), { step: 'ask' });
  const refused = afterCheck({ verdict: 'refused', url: 'http://10.0.0.1', message: 'http://10.0.0.1 is a private network address (10.0.0.0/8), so it can’t be captured.' });
  assert.deepEqual(refused, { step: 'refuse', message: 'http://10.0.0.1 is a private network address (10.0.0.0/8), so it can’t be captured.' });
  assert.equal(afterCheck({ verdict: 'refused', url: 'x', message: null }).step, 'refuse');
});

test('the localhost question is the exact sentence the spec gives', () => {
  assert.equal(CAPTURE_COPY.confirmLocal, 'This is a page on this computer, like your running app. Capture it?');
});

test('Capture is off with its reason when no browser is set, and when the folder is full; unknown keeps it on', () => {
  assert.equal(captureOffReason({ browser: true, atLimit: false }), null);
  assert.equal(captureOffReason({ browser: null, atLimit: false }), null);
  assert.equal(captureOffReason({ browser: false, atLimit: false }), CAPTURE_COPY.noBrowser);
  assert.match(captureOffReason({ browser: true, atLimit: true }) ?? '', /most references/);
});

const job = (patch: Partial<ExportJobView>): ExportJobView => ({
  id: 'job-1',
  kind: 'capture',
  slug: 'x',
  title: 'Capture',
  state: 'running',
  progress: { done: 0, total: 1, label: '' },
  result: null,
  error: null,
  started: '2026-12-19T10:00:00.000Z',
  finished: null,
  ...patch,
});
const tracked = (patch: Partial<ExportJobView> = {}, extra: Partial<{ lost: boolean; silent: boolean; cancelling: boolean }> = {}) => ({ job: job(patch), lost: false, silent: false, cancelling: false, ...extra });

test('a running capture names the host and offers Cancel; the path and query are not shown', () => {
  const line = captureLine(tracked(), 'https://example.com/pricing?token=abc');
  assert.equal(line.title, 'Capturing example.com…');
  assert.deepEqual(line.actions, ['cancel']);
  assert.ok(!JSON.stringify(line).includes('abc'));
  assert.equal(captureLine(tracked({}, { cancelling: true }), 'https://example.com').title, 'Cancelling…');
});

test('several sizes say which picture is on its way', () => {
  const line = captureLine(tracked({ progress: { done: 1, total: 3, label: '' } }), 'https://example.com');
  assert.equal(line.body, 'Picture 2 of 3');
  assert.equal(line.progress, 1 / 3);
});

test('until the first picture is done the bar is waiting, not a measure; then it measures', () => {
  assert.equal(captureLine(tracked({ state: 'queued' }), 'https://example.com').waiting, true);
  assert.equal(captureLine(tracked({ progress: { done: 0, total: 0, label: '' } }), 'https://example.com').waiting, true);
  assert.equal(captureLine(tracked({ progress: { done: 0, total: 3, label: '' } }), 'https://example.com').waiting, true);
  assert.equal(captureLine(tracked({ progress: { done: 1, total: 3, label: '' } }), 'https://example.com').waiting, false);
  // Cancelling is not waiting for a picture, and neither is a service that went quiet or a finished job.
  assert.equal(captureLine(tracked({}, { cancelling: true }), 'https://example.com').waiting, false);
  assert.equal(captureLine(tracked({}, { silent: true }), 'https://example.com').waiting, false);
  assert.equal(captureLine(tracked({ state: 'done', result: { path: 'a.png', bytes: 1, failed: [], notes: [] } }), 'https://example.com').waiting, false);
});

test('a failure is the service’s sentence, with a way to try again and the address kept by the panel', () => {
  const line = captureLine(tracked({ state: 'failed', error: 'Couldn’t find example.invalid.' }), 'https://example.invalid');
  assert.equal(line.tone, 'error');
  assert.equal(line.title, 'That page wasn’t captured');
  assert.equal(line.body, 'Couldn’t find example.invalid.');
  // Try again runs the same address; the way back to the form is its own button, never hidden behind "Try again".
  assert.deepEqual(line.actions, ['retry', 'again']);
});

test('a finished capture says where the picture went; a partial one says which size failed', () => {
  const done = captureLine(tracked({ state: 'done', result: { path: 'example.com.png', bytes: 10, failed: [], notes: [] } }), 'https://example.com');
  assert.equal(done.tone, 'success');
  assert.equal(done.title, 'Captured example.com');
  assert.equal(done.body, 'The picture is in References.');
  assert.deepEqual(done.actions, ['open', 'again']);
  const partial = captureLine(tracked({ state: 'done', progress: { done: 3, total: 3, label: '' }, result: { path: 'a.png', bytes: 10, failed: [{ screen: 'x', viewport: 'phone', reason: 'it took too long' }], notes: [] } }), 'https://example.com');
  assert.equal(partial.tone, 'warning');
  assert.equal(partial.title, 'Captured example.com in 2 sizes');
  assert.match(partial.body ?? '', /phone: it took too long/);
});

test('a lost job and a silent service are said, and cancelled reads as nothing added', () => {
  assert.equal(captureLine(tracked({}, { lost: true }), 'https://example.com').body, CAPTURE_COPY.lost);
  assert.deepEqual(captureLine(tracked({}, { lost: true }), 'https://example.com').actions, ['retry', 'again']);
  const silent = captureLine(tracked({}, { silent: true }), 'https://example.com');
  assert.equal(silent.body, CAPTURE_COPY.silent);
  assert.deepEqual(silent.actions, ['recheck']);
  assert.equal(captureLine(tracked({ state: 'cancelled' }), 'https://example.com').title, CAPTURE_COPY.cancelled);
});
