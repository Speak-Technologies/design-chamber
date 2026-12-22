// Sizes in the visual harness (Phase 4 C4): the `size` edit op and its Undo, kept in memory per design and laid over the fake
// backend's detail answer (`design.viewports`, each screen's own `viewports`), so the harness can add, change, save, rename and
// remove sizes without a change to `fake-backend.ts`. The rules and sentences are the shared ones the service uses, through
// `src/guest/fakes/sizes.ts` (`planFakeSize`). A stale refusal is a hook: `failNext`. Scenarios reach the hooks through
// `window.__dcFake.sizes`.

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import type { FakeDesign } from '../../../src/guest/fake-services.ts';
import { planFakeSize } from '../../../src/guest/fakes/sizes.ts';
import { API_ERROR_STATUS, isApiErrorCode } from '../../../src/shared/api.ts';
import type { DesignJson, Screen, Viewport } from '../../../src/shared/types.ts';

export type FakeSizesHooks = {
  /** The next size edit fails with this code and sentence. */
  failNext: (code: string, message: string) => void;
  /** How many size edits were sent, and the last request body. */
  sent: () => number;
  last: () => unknown;
  /** The design's sizes now (id and label), as the overlay has them; empty before the first change. */
  state: (slug: string) => Array<{ id: string; label: string; kind: string }>;
};

type State = { viewports: Viewport[]; subsets: Map<string, string[] | undefined> };

class Refusal extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const json = (status: number, body: unknown): GuestRequestResult => ({ status, body: JSON.stringify(body) });
const fail = (code: string, message: string): GuestRequestResult => json(isApiErrorCode(code) ? API_ERROR_STATUS[code] : 500, { error: code, message });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const clone = (state: State): State => ({ viewports: state.viewports.map((one) => ({ ...one })), subsets: new Map(state.subsets) });

export const withFakeSizes = (inner: (request: GuestRequest) => Promise<GuestRequestResult>): { serviceRequest: (request: GuestRequest) => Promise<GuestRequestResult>; hooks: FakeSizesHooks } => {
  const states = new Map<string, State>();
  const undos = new Map<string, { slug: string; before: State | undefined }>();
  let seq = 0;
  let sentCount = 0;
  let lastBody: unknown = null;
  let failure: { code: string; message: string } | null = null;

  /** The design as the overlay makes it. */
  const overlay = (design: DesignJson, state: State): DesignJson => ({
    ...design,
    viewports: state.viewports,
    screens: design.screens.map((one): Screen => {
      const subset = state.subsets.get(one.id);
      if (subset === undefined) return one;
      const { viewports: _own, ...rest } = one;
      return { ...rest, viewports: subset };
    }),
  });

  const edit = (slug: string, design: DesignJson, stamp: string, body: Record<string, unknown>): GuestRequestResult => {
    sentCount += 1;
    lastBody = body;
    if (failure !== null) {
      const { code, message } = failure;
      failure = null;
      return fail(code, message);
    }
    const before = states.get(slug);
    const now = before === undefined ? design : overlay(design, before);
    try {
      // Safe: the planner reads only `design`; the harness has no files or versions of its own to give it.
      const entry = { design: now, files: {}, versions: [], edits: {} } as unknown as FakeDesign;
      const plan = planFakeSize(
        entry,
        { ...body, screens: stamp },
        (code, message) => {
          throw new Refusal(code, message);
        },
        stamp,
        (screens) => `${stamp}:${screens.length}`,
      );
      const next = before === undefined ? { viewports: [], subsets: new Map<string, string[] | undefined>() } : clone(before);
      next.viewports = plan.viewports;
      next.subsets = new Map(plan.screens.map((one) => [one.id, one.viewports]));
      seq += 1;
      const id = `e_size${String(seq).padStart(4, '0')}`;
      undos.set(id, { slug, before });
      states.set(slug, next);
      return json(200, { edit: { id, label: plan.label, ...(plan.detail !== undefined ? { detail: plan.detail } : {}), files: ['design.json'], undoable: true }, version: null, coalesced: false, stamps: {} });
    } catch (error) {
      if (error instanceof Refusal) return fail(error.code, error.message);
      throw error;
    }
  };

  const serviceRequest = async (request: GuestRequest): Promise<GuestRequestResult> => {
    const path = request.path.split('/').filter(Boolean).map(decodeURIComponent);
    if (request.method === 'GET' && path.length === 2 && path[0] === 'designs') {
      const answer = await inner(request);
      if (answer.status !== 200 || typeof answer.body !== 'string') return answer;
      const body: unknown = JSON.parse(answer.body);
      const state = states.get(path[1] ?? '');
      if (state === undefined || !isRecord(body) || !isRecord(body.design) || body.design.kind !== 'canvas') return answer;
      return json(200, { ...body, design: overlay(body.design as unknown as DesignJson, state) });
    }
    if (request.method === 'POST' && path.length === 3 && path[0] === 'designs' && path[2] === 'edits') {
      const body: unknown = request.body ? JSON.parse(request.body) : null;
      if (isRecord(body) && body.op === 'size') {
        const answer = await serviceRequest({ ...request, method: 'GET', path: `/designs/${path[1] ?? ''}`, body: undefined });
        if (answer.status !== 200 || typeof answer.body !== 'string') return answer;
        const detail: unknown = JSON.parse(answer.body);
        if (!isRecord(detail) || !isRecord(detail.design)) return fail('not-found', 'That design isn’t here.');
        // The design as the base layer has it, then the overlay applies the change on top of what the user sees now.
        return edit(path[1] ?? '', detail.design as unknown as DesignJson, typeof detail.screensStamp === 'string' ? detail.screensStamp : String(body.screens ?? ''), body);
      }
    }
    if (request.method === 'POST' && path.length === 5 && path[0] === 'designs' && path[2] === 'edits' && path[4] === 'undo') {
      const undo = undos.get(path[3] ?? '');
      if (undo !== undefined) {
        undos.delete(path[3] ?? '');
        if (undo.before === undefined) states.delete(undo.slug);
        else states.set(undo.slug, undo.before);
        return json(200, { files: ['design.json'], stamps: {}, version: null });
      }
    }
    return inner(request);
  };

  return {
    serviceRequest,
    hooks: {
      failNext: (code, message) => {
        failure = { code, message };
      },
      sent: () => sentCount,
      last: () => lastBody,
      state: (slug) => (states.get(slug)?.viewports ?? []).map((one) => ({ id: one.id, label: one.label, kind: one.kind ?? 'fixed' })),
    },
  };
};
