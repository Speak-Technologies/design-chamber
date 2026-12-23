// Table cell colours on the service side (shared/board/table/fill.ts): no new route or limit; the save route takes a
// cell's colour in the existing `cells` op, keeps a name off the palette as a warning, refuses a fill that isn't text,
// and the fake service the harness uses answers each step exactly as the real one does. `dc board show` prints a
// cell's fill in the item's line, invisible characters escaped.
// Mutations that must turn it red: the parser refuses a name off the palette (the save would be 422 instead of 200);
// the fake skips the re-parse of the result.

import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import { createFakeService } from '../../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError, type ServiceClient } from '../../../src/guest/service-client.ts';
import { formatBoardShow } from '../../../src/service/check/report-text.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerWhiteboardsRoutes } from '../../../src/service/routes/whiteboards.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardOp } from '../../../src/shared/board/schema.ts';
import { setupBoard, SLUG, WRITER } from './board-fixtures.ts';

const TOKEN = 'table-fill-token-0123456789abcdef';
const BOARD = `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items: [{ id: 'tb_1', type: 'table', x: 0, y: 0, w: 240, h: 80, rows: [['a', 'b'], [1, null]] }] }] })}\n`;

const realClient = async (t: TestContext): Promise<ServiceClient> => {
  const rig = await setupBoard(t, { board: BOARD });
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  registerWhiteboardsRoutes(router, rig.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  return createServiceClient({
    serviceRequest: async (request: GuestRequest): Promise<GuestRequestResult> => {
      const url = new URL(`http://127.0.0.1:${port}${request.path}`);
      for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, value);
      const answer = await fetch(url, { method: request.method, headers: { authorization: `Bearer ${TOKEN}` }, ...(request.body === undefined ? {} : { body: request.body }) });
      return { status: answer.status, body: await answer.text() };
    },
  });
};

const fakeClient = (): ServiceClient => {
  const service = createFakeService();
  service.whiteboards.boards.set(SLUG, BOARD);
  return createServiceClient({ serviceRequest: (request) => service.handle(request) });
};

/** One answer; the version the real service takes for Undo is left out (the fake keeps none). */
const outcome = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    const answer = (await run()) as Record<string, unknown>;
    if ('problems' in answer) return { state: answer.state, sha: answer.sha, text: answer.text, problems: answer.problems };
    return { sha: answer.sha };
  } catch (error) {
    return error instanceof ServiceError ? { error: error.code, message: error.message } : { thrown: String(error) };
  }
};

const script = async (client: ServiceClient): Promise<unknown[]> => {
  const out: unknown[] = [];
  const at = { params: { slug: SLUG } };
  let seq = 0;
  const read = async (): Promise<{ sha: string | null }> => (await client.call('GET /whiteboards/:slug/board', at)) as { sha: string | null };
  const save = async (ops: BoardOp[]): Promise<void> => {
    const { sha } = await read();
    seq += 1;
    out.push(await outcome(() => client.call('POST /whiteboards/:slug/board/patch', { ...at, body: { base: sha ?? '', writer: WRITER, seq, ops } })));
    out.push(await outcome(() => client.call('GET /whiteboards/:slug/board', at)));
  };
  // A colour set on two cells (a number keeps its digits), then cleared on one.
  await save([{ op: 'cells', id: 'tb_1', cells: [{ r: 0, c: 0, value: { text: 'a', fill: 'green' } }, { r: 1, c: 0, value: { text: '1', fill: 'blue' } }] }]);
  await save([{ op: 'cells', id: 'tb_1', cells: [{ r: 1, c: 0, value: '1' }] }]);
  // A name off the palette is kept with a warning; a fill that is not text is refused; a cell op with a stray key too.
  await save([{ op: 'cells', id: 'tb_1', cells: [{ r: 0, c: 1, value: { text: 'b', fill: 'red;background:url(x)' } }] }]);
  await save([{ op: 'cells', id: 'tb_1', cells: [{ r: 0, c: 1, value: { text: 'b', fill: { css: 'red' } } }] }]);
  await save([{ op: 'cells', id: 'tb_1', cells: [{ r: 0, c: 1, value: 'b', fill: 'green' } as never] }]);
  // Rows moved with their colours.
  await save([{ op: 'rows', id: 'tb_1', at: 0, insert: 0, remove: 1 }, { op: 'rows', id: 'tb_1', at: 1, insert: 1, remove: 0, data: [[{ text: 'a', fill: 'green' }, { text: 'b', fill: 'red;background:url(x)' }]] }]);
  return out;
};

test('the save takes a cell’s colour in the cells op, and the fake answers each step as the service does', async (t) => {
  assert.ok(parseBoard(BOARD).ok);
  const real = await script(await realClient(t));
  const fake = await script(fakeClient());
  assert.equal(real.length, fake.length);
  for (const [index, answer] of real.entries()) assert.deepEqual(fake[index], answer, `step ${index}`);
  // The script reached what it means to.
  const board = (n: number) => real[n] as { text: string; problems: { code: string; message: string }[] };
  assert.match(board(1).text, /\{"text":"a","fill":"green"\}.*\{"text":"1","fill":"blue"\}/);
  assert.ok(board(3).text.includes('[{"text":"a","fill":"green"},"b"],["1",null]'), 'cleared: the plain form, the digits as text');
  assert.ok(board(5).problems.some((problem) => problem.code === 'board-color' && /row 1, column 2/.test(problem.message)), 'the off-palette name is a warning naming the cell');
  assert.equal((real[6] as { error?: string }).error, 'invalid', 'a fill that is not text is refused');
  assert.equal((real[8] as { error?: string }).error, 'bad-request', 'a cell with a stray key is refused');
  assert.match(board(11).text, /\[\{"text":"a","fill":"green"\},\{"text":"b","fill":"red;background:url\(x\)"\}\]\]/);
});

test('dc board show prints a cell’s fill in its line; an invisible character in it is escaped', () => {
  const board = { schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items: [{ id: 'tb_1', type: 'table', rows: [[{ text: 'Done', fill: 'green' }, { text: 'x', fill: 'gre‮en' }]] }] }] };
  const text = JSON.stringify(board);
  const parsed = parseBoard(text);
  assert.ok(parsed.ok);
  const shown = formatBoardShow({ title: 'Ideas', slug: SLUG, board: parsed.board, text }, { page: 'pg_1', section: null, items: [] });
  assert.ok(shown.ok);
  assert.match(shown.text, /"fill":"green"/);
  assert.match(shown.text, /"fill":"gre\\u202een"/);
  assert.ok(!shown.text.includes('‮'));
});
