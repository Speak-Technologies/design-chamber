// A test bench for the open board (src/guest/whiteboard/doc.ts): the guest's fake service behind a transport the test
// can interrupt (drop a request, lose an answer, answer something else, do something between a request and its
// answer), a clock the test moves by hand, the change feed delivered when the test says so, and an in-memory draft
// store. Nothing here waits on real time.

import { createHash } from 'node:crypto';

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import { createFakeService, type FakeService } from '../../../src/guest/fake-services.ts';
import { createServiceClient, type ServiceClient } from '../../../src/guest/service-client.ts';
import { openBoardDoc, type BoardDoc, type BoardDocOptions, type BoardDocState, type DocDraftStore, type DocTimers } from '../../../src/guest/whiteboard/doc.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';

export const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

export const SLUG = 'ideas';
export const WRITER = 'w_thisview0001';

export const START: BoardFile = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_1',
      title: 'Ideas',
      items: [
        { id: 'st_1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Pricing' },
        { id: 'st_2', type: 'sticky', x: 300, y: 0, w: 200, h: 200, text: 'Launch' },
        { id: 'st_3', type: 'sticky', x: 600, y: 0, w: 200, h: 200, text: 'Risks' },
      ] as BoardItem[],
    },
  ],
};

/** What a test does to one request: nothing, never deliver it, deliver it and lose the answer, or answer something else. */
export type Intercept = (request: GuestRequest) => 'drop' | 'lose' | GuestRequestResult | undefined;

export type Clock = DocTimers & { advance(ms: number): Promise<void>; pending(): number };

/** Lets every promise chain that is ready run (the fake service answers on microtasks and immediates). */
export const settle = async (rounds = 12): Promise<void> => {
  for (let n = 0; n < rounds; n += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};

export const createClock = (): Clock => {
  let now = 1_000_000;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    set: (run, ms) => {
      next += 1;
      timers.set(next, { at: now + Math.max(0, ms), run });
      return next;
    },
    clear: (handle) => {
      timers.delete(handle as number);
    },
    pending: () => timers.size,
    advance: async (ms) => {
      const until = now + ms;
      for (;;) {
        let first: [number, { at: number; run: () => void }] | null = null;
        for (const entry of timers) if (entry[1].at <= until && (first === null || entry[1].at < first[1].at)) first = entry;
        if (first === null) break;
        timers.delete(first[0]);
        now = Math.max(now, first[1].at);
        first[1].run();
        await settle();
      }
      now = until;
      await settle();
    },
  };
};

export const createDraftStore = (): DocDraftStore & { values: Map<string, unknown> } => {
  const values = new Map<string, unknown>();
  return {
    values,
    get: async (key) => (values.has(key) ? structuredClone(values.get(key)) : undefined),
    set: async (key, value) => {
      values.set(key, structuredClone(value));
    },
    delete: async (key) => {
      values.delete(key);
    },
    keys: async () => [...values.keys()].sort(),
  };
};

export type Rig = {
  service: FakeService;
  client: ServiceClient;
  clock: Clock;
  draft: ReturnType<typeof createDraftStore>;
  /** Every request the doc made. */
  requests: GuestRequest[];
  /** The status the service gave each save (not the answers a test put in its place). */
  patchAnswers: { seq: number; status: number; message: string }[];
  intercept: Intercept | null;
  /** Runs after the service handled a request and before its answer goes back. */
  between: ((request: GuestRequest) => void) | null;
  /** The file now. */
  text(): string;
  file(): BoardFile;
  /** The agent rewrites the file with these ops applied (or with this text as it is). */
  agent(change: BoardOp[] | string): void;
  /** Hands the change events since the last call to every open doc. */
  deliver(): Promise<ChangeEvent[]>;
  open(options?: BoardDocOptions): Promise<BoardDoc>;
  /** Move time on until every unsaved change is saved or `limit` ms passed. */
  drain(doc: BoardDoc, limit?: number): Promise<void>;
  patches(): { base: string; writer: string; seq: number; ops?: BoardOp[]; uploadId?: string }[];
};

export const createRig = (start: BoardFile | string | null = START): Rig => {
  const service = createFakeService({ empty: true });
  service.whiteboards.boards.set(SLUG, start === null || typeof start === 'string' ? start : serializeBoard(start));
  const requests: GuestRequest[] = [];
  const listeners = new Set<(batch: { reset: boolean; events: readonly ChangeEvent[] }) => void>();
  let since = 0;
  let epoch = '';

  const rig: Rig = {
    service,
    client: createServiceClient({
      serviceRequest: async (request) => {
        requests.push(request);
        const verdict = rig.intercept?.(request);
        if (verdict === 'drop') throw new Error('The request never arrived.');
        // Another answer stands in for the service: the request does not reach it.
        if (typeof verdict === 'object') return verdict;
        const answer = await service.handle(request);
        if (request.method === 'POST' && request.path.endsWith('/board/patch')) {
          const seq = (JSON.parse(request.body ?? '{}') as { seq: number }).seq;
          rig.patchAnswers.push({ seq, status: answer.status, message: answer.status === 200 ? '' : (JSON.parse(answer.body) as { message: string }).message });
        }
        rig.between?.(request);
        if (verdict === 'lose') throw new Error('The answer was lost.');
        return answer;
      },
    }),
    clock: createClock(),
    draft: createDraftStore(),
    requests,
    patchAnswers: [],
    intercept: null,
    between: null,
    text: () => service.whiteboards.boards.get(SLUG) ?? '',
    file: () => {
      const parsed = parseBoard(rig.text());
      if (!parsed.ok) throw new Error(`the file does not parse: ${parsed.fatal.message}`);
      return parsed.board;
    },
    agent: (change) => {
      service.whiteboards.agentWrite(SLUG, typeof change === 'string' ? change : serializeBoard(applyOps(rig.file(), change).board));
    },
    deliver: async () => {
      const answer = await service.handle({ method: 'GET', path: '/changes', query: { since: String(since), epoch } });
      const body = JSON.parse(answer.body) as { epoch: string; seq: number; reset: boolean; events: ChangeEvent[] };
      const reset = body.reset && epoch !== '';
      epoch = body.epoch;
      since = body.seq;
      if (body.events.length > 0 || reset) for (const listener of [...listeners]) listener({ reset, events: body.events });
      await settle();
      return body.events;
    },
    open: async (options = {}) => {
      // The feed starts where the service is now, as a frame that just loaded does.
      if (epoch === '') {
        const start = JSON.parse((await service.handle({ method: 'GET', path: '/changes', query: { since: '0', epoch: '' } })).body) as { epoch: string; seq: number };
        epoch = start.epoch;
        since = start.seq;
      }
      const doc = openBoardDoc(rig.client, SLUG, {
        writer: WRITER,
        timers: rig.clock,
        draft: rig.draft,
        changes: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        ...options,
      });
      await settle();
      return doc;
    },
    drain: async (doc, limit = 120_000) => {
      for (let waited = 0; waited < limit && doc.state().pending > 0; waited += 1_000) {
        await rig.deliver();
        await rig.clock.advance(1_000);
      }
      await rig.deliver();
    },
    patches: () => requests.filter((request) => request.method === 'POST' && request.path.endsWith('/board/patch')).map((request) => JSON.parse(request.body ?? '{}') as { base: string; writer: string; seq: number; ops?: BoardOp[] }),
  };
  return rig;
};

export const setText = (id: string, text: string): BoardOp => ({ op: 'set', id, props: { text } });
export const moveTo = (id: string, x: number, y: number): BoardOp => ({ op: 'set', id, props: { x, y } });

export const itemOf = (board: BoardFile | null, id: string): Record<string, unknown> | null => {
  for (const page of board?.pages ?? []) for (const item of page.items) if (item.id === id) return item as unknown as Record<string, unknown>;
  return null;
};

/** The view shows exactly the file. */
export const viewIsFile = (state: BoardDocState, rig: Rig): boolean => state.board !== null && serializeBoard(state.board) === rig.text();
