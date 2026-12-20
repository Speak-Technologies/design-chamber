// What a lane's fake routes get from the fake service (Phase 4 build plan C20). `fake-services.ts` stays the
// aggregator: it builds one `FakeLane` and hands it to each `src/guest/fakes/<lane>.ts` `register`, so a
// lane edits only its own fakes file. A lane route is asked before the aggregator's own switch.

import type { ApiErrorCode, RouteKey } from '../../shared/api.ts';
import type { ChangeKind, DataChangeReason } from '../../shared/types.ts';
import type { FakeDesign } from '../fake-services.ts';

/** One fake route: the matched path params, the query and the parsed JSON body; the answer is sent as JSON. */
export type FakeRouteHandler = (request: { params: Record<string, string>; query: Record<string, string>; body: Record<string, unknown> }) => unknown;

export type FakeLane = {
  /** Answer `key` with `handler`. A key registered twice is a programming error and throws. */
  on(key: RouteKey, handler: FakeRouteHandler): void;
  /** The fake's designs, by slug. */
  readonly designs: Map<string, FakeDesign>;
  /** The design, or the service's 404 sentence. */
  get(slug: string): FakeDesign;
  /** Record a change event, as the service's change hub does. */
  /** `board`: a board patch's event also names the view that wrote and the sha256 it wrote (whiteboard AD-7). */
  /** `dataChange`: a `data` event says what changed on a data page (Data AD-D7). */
  emit(slug: string | null, kind: ChangeKind, files?: string[], origin?: 'user', board?: { writer: string; sha: string }, dataChange?: DataChangeReason): void;
  /** The text of a finished upload, taken (a second take answers null), or null when there is none by that id. */
  takeUpload(id: string): string | null;
  /** The text of a finished upload, left in place (a data file preview reads it before the add takes it), or null. */
  peekUpload?(id: string): string | null;
  /** Answer with an error the way the service does: `ApiErrorBody` with the code's status. */
  fail(code: ApiErrorCode, message: string): never;
  /** The T0 stub answer, as the real service's stubs give it. */
  notBuilt(): never;
};
