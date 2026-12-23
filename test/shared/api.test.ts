import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GUEST_ATTACH_TEXT_MAX, GUEST_REQUEST_RESPONSE_MAX, SERVICE_PROMPT_MAX } from '@openchamber/sdk';

import { SKILL_REFERENCE_DOC_MAX } from '../../src/shared/agent/skill-doc.ts';
import { API_ERROR_STATUS, BOARD_EXPORT_KINDS, DATA_EXPORT_KINDS, isApiErrorCode, RAW_TEXT_ROUTES, ROUTE_KEYS, ROUTE_OWNERS, routePath, splitRouteKey } from '../../src/shared/api.ts';
import {
  BOARD_ID_PATTERN,
  BOARD_WRITER_ID_PATTERN,
  CHECK_ARTBOARDS_MAX,
  CHECK_RUN_BUDGET_MS,
  DATA_CHECK_COMPUTE_MS,
  DATA_CHECK_PNGS_MAX,
  DATA_CHECK_RENDER_BUDGET_MS,
  DATA_GUIDE_TEXT_MAX,
  DATA_ID_PATTERN,
  DATA_PART_REF_PATTERN,
  DATA_REQUEST_TEXT_MAX,
  DATA_RESULTS_BYTES_MAX,
  DATA_RUN_ID_PATTERN,
  EXPORT_JOB_ID_PATTERN,
  HANDOFF_PROMPT_MAX,
  MEDIA_READ_CHUNK_BYTES,
  MEDIA_UPLOAD_CHUNK_BYTES,
  MEDIA_UPLOAD_ID_PATTERN,
  SERVICE_RESPONSE_MAX_BYTES,
  UPLOAD_CHUNK_MAX_CHARS,
} from '../../src/shared/limits.ts';

test('the route table lists every §7 route once, each with an owner lane', () => {
  // 39 routes of Phase 1, minus POST /agent/skill, plus the six of Phase 1.5 and the seven of
  // Phase 2 (documentation/specs/phase-2-technical.md §10.2): 51. Phase 2.5 adds 38
  // (documentation/specs/phase-2-5-technical.md §3: 30 base, 3 for S8, 5 for rev 3): 89. The
  // Phase 2.5 review adds DELETE /uploads/:id to WP1 (KI-22): 90. Phase 2.6 adds POST /memberships
  // and POST /systems/register (documentation/specs/phase-2-6-technical.md §3.1): 92. Use the project
  // and the native agent adds PUT /view (documentation/specs/use-the-project-and-native-agent.md §2.4): 93.
  // System builder depth Phase 2 adds the two system screens routes (documentation/specs/system-builder-depth.md §13 T12a): 95.
  // System builder depth Phase 3 adds two token export and five board comments routes (§13 T19, T20): 102.
  // Native extras adds POST /pages/from-file to WP3 (documentation/specs/native-extras.md §3.3): 103.
  // Phase 3 ways out adds 15 (documentation/specs/phase-3-technical.md §4): 118.
  // Phase 4 library and canvas adds 7 (documentation/specs/phase-4-library-and-canvas-technical.md §E): 125.
  // Phase 4 whiteboard adds 24 (documentation/specs/phase-4-whiteboard-technical.md §5; build plan C14): 149.
  // Phase 4 Data adds 23 (documentation/specs/phase-4-data-technical.md §4; build plan C14): 172.
  // Drawing on the canvas adds 3 (documentation/specs/rail-parity-and-canvas-tools.md, Part T, Routes): 175.
  // Watch the agent build adds 2 (documentation/specs/phase-5-watch.md, part 5): 177.
  assert.equal(ROUTE_KEYS.length, 177);
  assert.equal(new Set(ROUTE_KEYS).size, ROUTE_KEYS.length);
  for (const key of ROUTE_KEYS) {
    const { method, pattern } = splitRouteKey(key);
    assert.match(method, /^(GET|POST|PUT|PATCH|DELETE)$/);
    assert.match(pattern, /^\/[a-z/:-]*$/i, key);
    assert.ok(ROUTE_OWNERS[key]);
  }
  for (const key of RAW_TEXT_ROUTES) assert.ok(ROUTE_KEYS.includes(key));
});

test('Phase 2.5 routes: 38, all owned by P25, each new param named as the spec names it', () => {
  const p25 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P25');
  const p26 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P26');
  assert.equal(p25.length, 38);
  const up = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'UP');
  const sbd = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'SBD');
  const sbd3 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'SBD3');
  const p3 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P3');
  const p4l = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4L');
  const p4w = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4W');
  const p4d = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4D');
  const watch = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'WATCH');
  const draw = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'DRAW');
  assert.equal(ROUTE_KEYS.length - p25.length - p26.length - up.length - sbd.length - sbd3.length - p3.length - p4l.length - p4w.length - p4d.length - draw.length - watch.length, 53, 'no earlier route changed owner (51, plus WP1 DELETE /uploads/:id, plus WP3 POST /pages/from-file)');
  const params = new Set(p25.flatMap((key) => splitRouteKey(key).pattern.split('/').filter((part) => part.startsWith(':'))));
  assert.deepEqual([...params].sort(), [':eid', ':folderId', ':id', ':proposalId', ':scanId', ':slug', ':ticket', ':undoId', ':vid']);
  for (const key of ['GET /systems/:id/board/chunk', 'GET /systems/:id/living-page/render/chunk'] as const) {
    assert.ok(RAW_TEXT_ROUTES.has(key), `${key} answers raw text like the design render chunk`);
  }
  // The S8 and rev 3 additions (§3.5).
  for (const key of [
    'POST /systems/chip',
    'GET /system-builds/:ticket',
    'GET /systems/:id/living-page',
    'GET /systems/:id/proposals/:proposalId',
    'GET /systems/:id/living-page/render',
    'GET /systems/:id/living-page/render/chunk',
    'POST /systems/:id/build/stop',
    'POST /system-stops/:undoId/undo',
  ] as const) {
    assert.equal(ROUTE_OWNERS[key], 'P25', key);
  }
});

test('Phase 2.6 routes: 2, owned by P26', () => {
  const p26 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P26');
  assert.deepEqual([...p26].sort(), ['POST /memberships', 'POST /systems/register']);
});

test('Use the project routes: 1, owned by UP', () => {
  const up = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'UP');
  assert.deepEqual(up, ['PUT /view']);
});

test('watch the agent build routes: 2, owned by WATCH, both JSON', () => {
  const watch = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'WATCH');
  assert.deepEqual([...watch].sort(), ['GET /designs/:slug/kept', 'POST /designs/:slug/kept']);
  for (const key of watch) assert.ok(!RAW_TEXT_ROUTES.has(key), key);
  assert.equal(routePath('GET /designs/:slug/kept', { slug: 'checkout' }), '/designs/checkout/kept');
});

test('canvas drawing routes: 3, owned by DRAW; the chunk answers raw text', () => {
  const draw = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'DRAW');
  assert.deepEqual([...draw].sort(), ['GET /designs/:slug/drawings', 'GET /designs/:slug/drawings/chunk', 'POST /designs/:slug/drawings/patch']);
  assert.ok(RAW_TEXT_ROUTES.has('GET /designs/:slug/drawings/chunk'));
  assert.ok(!RAW_TEXT_ROUTES.has('GET /designs/:slug/drawings'));
});

test('native extras: POST /pages/from-file is WP3, beside POST /pages/from-message', () => {
  assert.equal(ROUTE_OWNERS['POST /pages/from-file'], 'WP3');
  assert.equal(ROUTE_OWNERS['POST /pages/from-message'], 'WP3');
  assert.equal(RAW_TEXT_ROUTES.has('POST /pages/from-file'), false);
});

test('a read-only refusal is a 422 (Phase 2.5 AD-20)', () => {
  assert.equal(API_ERROR_STATUS['read-only'], 422);
  assert.equal(isApiErrorCode('read-only'), true);
});

test('routePath fills and percent-encodes params', () => {
  assert.equal(routePath('GET /designs/:slug', { slug: 'checkout' }), '/designs/checkout');
  assert.equal(routePath('PATCH /designs/:slug/comments/:id', { slug: 'a', id: 'c_1' }), '/designs/a/comments/c_1');
  assert.equal(routePath('GET /designs/:slug', { slug: '../x/y' }), '/designs/..%2Fx%2Fy');
  assert.equal(routePath('GET /health', {}), '/health');
  assert.throws(() => routePath('GET /designs/:slug', { slug: '' }), /Missing path parameter "slug"/);
});

test('error codes map to the §7 statuses', () => {
  assert.equal(API_ERROR_STATUS['bad-slug'], 400);
  assert.equal(API_ERROR_STATUS.stale, 409);
  assert.equal(API_ERROR_STATUS['too-large'], 413);
  assert.equal(API_ERROR_STATUS['no-html'], 422);
  assert.equal(isApiErrorCode('conflict'), true);
  assert.equal(isApiErrorCode('constructor'), false);
});

test('system builder depth Phase 2 routes: the two system screens routes, owned by SBD; the chunk answers raw text', () => {
  const sbd = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'SBD');
  assert.deepEqual([...sbd].sort(), ['GET /systems/:id/screens/render', 'GET /systems/:id/screens/render/chunk']);
  assert.ok(RAW_TEXT_ROUTES.has('GET /systems/:id/screens/render/chunk'));
  assert.ok(!RAW_TEXT_ROUTES.has('GET /systems/:id/screens/render'));
  assert.equal(routePath('GET /systems/:id/screens/render', { id: 'acme' }), '/systems/acme/screens/render');
});

// ---- system-builder-depth Phase 3, Wave 0 ----
test('system builder depth Phase 3 routes: token export and board comments, owned by SBD3, all JSON', () => {
  const sbd3 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'SBD3');
  assert.deepEqual([...sbd3].sort(), [
    'DELETE /systems/:id/comments/:commentId',
    'GET /systems/:id/comments',
    'GET /systems/:id/export',
    'PATCH /systems/:id/comments/:commentId',
    'POST /systems/:id/comments',
    'POST /systems/:id/comments/mark-sent',
    'POST /systems/:id/export',
  ]);
  for (const key of sbd3) assert.ok(!RAW_TEXT_ROUTES.has(key), key);
  assert.equal(routePath('PATCH /systems/:id/comments/:commentId', { id: 'acme', commentId: 'c_abcd1234' }), '/systems/acme/comments/c_abcd1234');
  assert.equal(routePath('POST /systems/:id/export', { id: 'acme' }), '/systems/acme/export');
});
// ---- end system-builder-depth Phase 3 ----

// ---- Phase 3: ways out (documentation/specs/phase-3-technical.md §4) ----
test('Phase 3 routes: 15, owned by P3, all JSON, params :slug and :jobId only', () => {
  const p3 = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P3');
  assert.deepEqual([...p3].sort(), [
    'DELETE /export-jobs/:jobId',
    'GET /designs/:slug/handoff',
    'GET /designs/:slug/references',
    'GET /designs/:slug/references/preview',
    'GET /export-jobs',
    'GET /export-jobs/:jobId',
    'PATCH /designs/:slug/references',
    'POST /capture-check',
    'POST /designs/:slug/export-plan',
    'POST /designs/:slug/handoff/started',
    'POST /designs/:slug/references',
    'POST /designs/:slug/references/remove',
    'POST /designs/:slug/references/told',
    'POST /designs/:slug/references/undo',
    'POST /export-jobs',
  ]);
  for (const key of p3) assert.ok(!RAW_TEXT_ROUTES.has(key), key);
  const params = new Set(p3.flatMap((key) => splitRouteKey(key).pattern.split('/').filter((part) => part.startsWith(':'))));
  assert.deepEqual([...params].sort(), [':jobId', ':slug']);
  assert.equal(routePath('GET /export-jobs/:jobId', { jobId: 'j_abcdefgh' }), '/export-jobs/j_abcdefgh');
  assert.equal(routePath('GET /designs/:slug/references/preview', { slug: 'checkout' }), '/designs/checkout/references/preview');
});

test('Phase 3 limits: the handoff prompt cap is the SDK attach text cap; job ids follow §11', () => {
  assert.equal(HANDOFF_PROMPT_MAX, GUEST_ATTACH_TEXT_MAX);
  assert.match('j_abcdefgh', EXPORT_JOB_ID_PATTERN);
  for (const bad of ['j_abc', 'x_abcdefgh', 'j_abcd/efgh', `j_${'a'.repeat(41)}`]) assert.doesNotMatch(bad, EXPORT_JOB_ID_PATTERN, bad);
});

test('Phase 4 library and canvas routes: 7, owned by P4L, all JSON, params :slug, :vid and :id only', () => {
  const p4l = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4L');
  assert.deepEqual([...p4l].sort(), [
    'GET /designs/:slug/versions/:vid/layout',
    'GET /systems/:id/code-changed',
    'GET /systems/:id/files',
    'GET /systems/:id/review-updates',
    'POST /artifacts',
    'POST /systems/:id/review-updates',
    'POST /systems/:id/review-updates/undo',
  ]);
  for (const key of p4l) assert.ok(!RAW_TEXT_ROUTES.has(key), key);
  const params = new Set(p4l.flatMap((key) => splitRouteKey(key).pattern.split('/').filter((part) => part.startsWith(':'))));
  assert.deepEqual([...params].sort(), [':id', ':slug', ':vid']);
  assert.equal(routePath('GET /designs/:slug/versions/:vid/layout', { slug: 'checkout', vid: 'v3' }), '/designs/checkout/versions/v3/layout');
});

// ---- Phase 4: whiteboard (documentation/specs/phase-4-whiteboard-technical.md §5, §7; build plan W-T0) ----
test('Phase 4 whiteboard routes: 24, owned by P4W, the two chunks raw text, params :slug, :uploadId, :index and :templateId only', () => {
  const p4w = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4W');
  assert.deepEqual(p4w, [
    'GET /whiteboards/:slug/board',
    'GET /whiteboards/:slug/board/chunk',
    'POST /whiteboards/:slug/board/patch',
    'POST /whiteboards/:slug/media-uploads',
    'PUT /whiteboards/:slug/media-uploads/:uploadId/:index',
    'POST /whiteboards/:slug/media-uploads/:uploadId/finish',
    'DELETE /whiteboards/:slug/media-uploads/:uploadId',
    'GET /whiteboards/:slug/media',
    'GET /whiteboards/:slug/media/list',
    'GET /whiteboards/:slug/media/preview',
    'PUT /whiteboards/:slug/media/poster',
    'POST /whiteboards/:slug/media/clean',
    'POST /whiteboards/:slug/media/clean/undo',
    'POST /whiteboards/:slug/media/copy',
    'GET /board-templates',
    'POST /board-templates',
    'DELETE /board-templates/:templateId',
    'POST /whiteboard-imports',
    'PUT /whiteboard-imports/:uploadId/:index',
    'POST /whiteboard-imports/:uploadId/finish',
    'DELETE /whiteboard-imports/:uploadId',
    'GET /whiteboards/:slug/embed',
    'GET /whiteboards/:slug/embed/chunk',
    'POST /whiteboards/:slug/embed/snapshot',
  ], 'the WB §5 table, in its order');
  assert.deepEqual(p4w.filter((key) => RAW_TEXT_ROUTES.has(key)), ['GET /whiteboards/:slug/board/chunk', 'GET /whiteboards/:slug/embed/chunk']);
  const params = new Set(p4w.flatMap((key) => splitRouteKey(key).pattern.split('/').filter((part) => part.startsWith(':'))));
  assert.deepEqual([...params].sort(), [':index', ':slug', ':templateId', ':uploadId']);
  assert.equal(
    routePath('PUT /whiteboards/:slug/media-uploads/:uploadId/:index', { slug: 'ideas', uploadId: 'mu_abcdefghijklmnop', index: '3' }),
    '/whiteboards/ideas/media-uploads/mu_abcdefghijklmnop/3',
  );
  assert.deepEqual([...BOARD_EXPORT_KINDS], ['board-png', 'board-pdf', 'board-svg', 'board-zip', 'board-import']);
});

test('Phase 4 whiteboard limits: a media chunk fits one upload chunk as JSON, a media read fits one answer, ids follow their patterns', () => {
  // WB §7: the chunk must encode under UPLOAD_CHUNK_MAX_CHARS after JSON.stringify (45,000 would give 60,002).
  assert.equal(MEDIA_UPLOAD_CHUNK_BYTES % 3, 0, 'whole base64 with no padding inside a chunk');
  assert.ok(JSON.stringify(Buffer.alloc(MEDIA_UPLOAD_CHUNK_BYTES, 0xff).toString('base64')).length <= UPLOAD_CHUNK_MAX_CHARS);
  assert.ok(JSON.stringify(Buffer.alloc(MEDIA_UPLOAD_CHUNK_BYTES + 3, 0xff).toString('base64')).length > UPLOAD_CHUNK_MAX_CHARS, 'the largest that fits');
  const read = JSON.stringify({ data: Buffer.alloc(MEDIA_READ_CHUNK_BYTES, 0xff).toString('base64'), total: Number.MAX_SAFE_INTEGER, sha: 'f'.repeat(64) });
  assert.ok(Buffer.byteLength(read) <= SERVICE_RESPONSE_MAX_BYTES);
  for (const good of ['mu_abcdefghijklmnop', `mu_${'A-_9'.repeat(10)}`]) assert.match(good, MEDIA_UPLOAD_ID_PATTERN, good);
  for (const bad of ['mu_short', 'xx_abcdefghijklmnop', 'mu_abcdefgh/jklmnop', `mu_${'a'.repeat(41)}`, '../mu_abcdefghijklmnop']) assert.doesNotMatch(bad, MEDIA_UPLOAD_ID_PATTERN, bad);
  for (const good of ['st_8f2k', '__proto__', 'A', 'a'.repeat(64)]) assert.match(good, BOARD_ID_PATTERN, good);
  for (const bad of ['', 'a b', 'a/b', 'a.b', 'a'.repeat(65)]) assert.doesNotMatch(bad, BOARD_ID_PATTERN, bad);
  assert.match('w_abcd1234', BOARD_WRITER_ID_PATTERN);
  for (const bad of ['w_abc', 'w_abcd-1234', 'x_abcd1234', `w_${'a'.repeat(25)}`]) assert.doesNotMatch(bad, BOARD_WRITER_ID_PATTERN, bad);
});

// ---- Phase 4: Data (documentation/specs/phase-4-data-technical.md §4, §6; build plan T0-D) ----
test('Phase 4 Data routes: 23, owned by P4D, all JSON, params :slug, :dataset, :part and :runId only', () => {
  const p4d = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4D');
  assert.deepEqual(p4d, [
    'GET /data/:slug',
    'POST /data/:slug/query',
    'POST /data/:slug/trace',
    'POST /data/:slug/rows',
    'GET /data/:slug/parts/:part/picture',
    'POST /data/:slug/sources/preview',
    'POST /data/:slug/sources',
    'POST /data/:slug/sources/:dataset/replace',
    'POST /data/:slug/sources/:dataset/remove',
    'POST /data/:slug/sources/undo',
    'GET /data/:slug/approvals',
    'POST /data/:slug/approvals',
    'DELETE /data/:slug/approvals/:dataset',
    'POST /data/:slug/held/:dataset',
    'POST /data/:slug/refresh',
    'GET /data/:slug/refresh',
    'DELETE /data/:slug/refresh/:runId',
    'POST /data/:slug/refresh/:runId/wait',
    'PATCH /data/:slug/settings',
    'POST /data/:slug/edits',
    'PATCH /data/:slug/saved/:dataset',
    'POST /data/:slug/saved/:dataset/undo',
    'POST /data/:slug/duplicate',
  ], 'the DATA §4 table, in its order');
  assert.deepEqual(p4d.filter((key) => RAW_TEXT_ROUTES.has(key)), []);
  const params = new Set(p4d.flatMap((key) => splitRouteKey(key).pattern.split('/').filter((part) => part.startsWith(':'))));
  assert.deepEqual([...params].sort(), [':dataset', ':part', ':runId', ':slug']);
  assert.equal(routePath('DELETE /data/:slug/refresh/:runId', { slug: 'sales', runId: 'r_abcdefghijklmnop' }), '/data/sales/refresh/r_abcdefghijklmnop');
  assert.deepEqual([...DATA_EXPORT_KINDS], ['data-png', 'data-pdf', 'data-html', 'data-csv']);
});

test('Phase 4 Data limits: the caps fit the check, the skill, the host prompt and one host answer; ids follow their patterns', () => {
  // DATA §6: the relations the spec asserts against the check engine, the skill doc cap and the SDK.
  assert.ok(DATA_CHECK_PNGS_MAX <= CHECK_ARTBOARDS_MAX);
  assert.ok(DATA_CHECK_COMPUTE_MS + DATA_CHECK_RENDER_BUDGET_MS < CHECK_RUN_BUDGET_MS);
  assert.ok(DATA_GUIDE_TEXT_MAX <= SKILL_REFERENCE_DOC_MAX);
  assert.ok(DATA_REQUEST_TEXT_MAX < SERVICE_PROMPT_MAX);
  assert.ok(DATA_RESULTS_BYTES_MAX < GUEST_REQUEST_RESPONSE_MAX);
  for (const good of ['a', 'revenue', 'eu-sales-2026', `a${'b'.repeat(47)}`]) assert.match(good, DATA_ID_PATTERN, good);
  for (const bad of ['', '1st', 'Revenue', 'a_b', 'a.b', 'a/b', '-a', `a${'b'.repeat(48)}`, '__proto__']) assert.doesNotMatch(bad, DATA_ID_PATTERN, bad);
  assert.match('r_abcdefghijklmnop', DATA_RUN_ID_PATTERN);
  for (const bad of ['r_short', 'x_abcdefghijklmnop', 'r_abcdefgh-jklmnop', 'r_abcdefghijklmnopq']) assert.doesNotMatch(bad, DATA_RUN_ID_PATTERN, bad);
  for (const good of ['sales#revenue', '2026-q1#eu-total']) assert.match(good, DATA_PART_REF_PATTERN, good);
  for (const bad of ['sales', '#revenue', 'sales#', 'Sales#revenue', 'sales#1st', '../x#revenue', 'sales#revenue#x', 'sales/x#revenue']) assert.doesNotMatch(bad, DATA_PART_REF_PATTERN, bad);
});
