// The free canvas in the visual harness (Phase 4 C-1): layout.json kept in memory per design, the `layout` edit op and its
// Undo, and the agent's notes, answered in front of the fake backend so the harness can arrange boards without a change to
// `fake-backend.ts`. The patch is checked and applied with the shared code the service uses (`layout-json.ts`), so the
// harness sees the real strict patch, the tolerant read, the unreadable file and the 3,000-board cap; there is no version
// tree and no compare-and-swap (`base` is checked only where the service refuses on it).
//
// Scenarios reach the hooks through `window.__dcFake.layout`.

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import { API_ERROR_STATUS, isApiErrorCode, type LayoutView } from '../../../src/shared/api.ts';
import { applyLayoutPatch, checkPatch, LAYOUT_UNREADABLE_MESSAGE, LayoutPatchError, parseLayoutText, serializeLayout } from '../../../src/shared/layout-json.ts';
import type { AgentNote, JsonObject } from '../../../src/shared/types.ts';

const RESTART = 'Your arrangement couldn’t be read, so nothing was saved. Start a new arrangement? The old one stays in Versions.';
const STALE = 'The arrangement changed while you were working. Nothing was changed.';

export type FakeLayoutHooks = {
  /** Put layout.json text for a design (null removes it); the next detail answer carries it. */
  set: (slug: string, text: string | null) => void;
  text: (slug: string) => string | null;
  /** The agent's notes on the design (added to `design.notes` in every detail answer). */
  notes: (slug: string, notes: AgentNote[]) => void;
  /** The design's detail answers with no screens (a canvas the agent has not drawn yet). */
  noScreens: (slug: string) => void;
  /** The next layout edit fails with this code and sentence. */
  failNext: (code: string, message: string) => void;
  /** How many layout edits were sent, and the last request body. */
  sent: () => number;
  last: () => unknown;
};

const hash = (text: string): string => {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 16777619) >>> 0;
  return `fake-${value.toString(16)}-${text.length}`;
};

const json = (status: number, body: unknown): GuestRequestResult => ({ status, body: JSON.stringify(body) });
const fail = (code: string, message: string): GuestRequestResult => json(isApiErrorCode(code) ? API_ERROR_STATUS[code] : 500, { error: code, message });

const viewOf = (text: string | undefined): LayoutView | null => {
  if (text === undefined) return null;
  const parsed = parseLayoutText(text);
  return parsed.state === 'ok'
    ? { sha: hash(text), state: 'ok', layout: parsed.layout, warnings: parsed.warnings }
    : { sha: hash(text), state: 'unreadable', layout: null, warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const withFakeLayout = (inner: (request: GuestRequest) => Promise<GuestRequestResult>): { serviceRequest: (request: GuestRequest) => Promise<GuestRequestResult>; hooks: FakeLayoutHooks } => {
  const texts = new Map<string, string>();
  const agentNotes = new Map<string, AgentNote[]>();
  const screenless = new Set<string>();
  const undos = new Map<string, { slug: string; before: string | undefined }>();
  let seq = 0;
  let sentCount = 0;
  let lastBody: unknown = null;
  let failure: { code: string; message: string } | null = null;

  const edit = (slug: string, body: Record<string, unknown>): GuestRequestResult => {
    sentCount += 1;
    lastBody = body;
    if (failure !== null) {
      const { code, message } = failure;
      failure = null;
      return fail(code, message);
    }
    let ops;
    try {
      ops = checkPatch(body.patch);
    } catch (error) {
      return fail('bad-request', error instanceof LayoutPatchError ? error.message : 'Design Chamber couldn’t read that edit. Nothing was saved.');
    }
    const text = texts.get(slug);
    let raw: JsonObject | null = null;
    if (text !== undefined) {
      const parsed = parseLayoutText(text);
      if (parsed.state === 'ok') raw = parsed.raw;
      else if (!(body.restart === true && body.base === hash(text))) return fail('conflict', RESTART);
    }
    if (text !== undefined && body.base !== hash(text) && ops.some((op) => op.target.at === 'notes' && op.value === undefined)) return fail('stale', STALE);
    let next: JsonObject;
    try {
      next = applyLayoutPatch(raw, ops).raw;
    } catch (error) {
      return fail('too-large', error instanceof Error ? error.message : 'A canvas holds up to 3,000 boards.');
    }
    const moved = ops.filter((op) => op.target.at === 'boards').length;
    const reason = typeof body.reason === 'string' ? body.reason : 'move';
    seq += 1;
    const id = `layout-${seq}`;
    undos.set(id, { slug, before: text });
    texts.set(slug, serializeLayout(next));
    // The service's own words for the reasons a user can reach from sizes (ops-layout.ts).
    const label =
      reason === 'tidy'
        ? 'Back to the agent’s layout'
        : reason === 'thumbnail'
          ? ops.some((op) => op.target.at === 'thumbnail' && op.value !== null && op.value !== undefined)
            ? 'Thumbnail set'
            : 'Thumbnail cleared'
          : reason === 'resize'
            ? `Resized ${Math.max(moved, 1)} board${moved > 1 ? 's' : ''}`
            : reason === 'guides'
              ? 'Layout guides changed'
              : moved > 0
                ? `Moved ${moved} board${moved === 1 ? '' : 's'}`
                : 'Layout changed';
    return json(200, { edit: { id, label, files: ['layout.json'], undoable: true }, version: null, coalesced: seq > 1, stamps: {} });
  };

  const serviceRequest = async (request: GuestRequest): Promise<GuestRequestResult> => {
    const path = request.path.split('/').filter(Boolean).map(decodeURIComponent);
    if (request.method === 'GET' && path.length === 2 && path[0] === 'designs') {
      const slug = path[1] ?? '';
      const answer = await inner(request);
      if (answer.status !== 200 || typeof answer.body !== 'string') return answer;
      const body: unknown = JSON.parse(answer.body);
      if (!isRecord(body) || !isRecord(body.design) || body.design.kind !== 'canvas') return answer;
      const notes = agentNotes.get(slug);
      return json(200, { ...body, design: { ...body.design, ...(notes ? { notes } : {}), ...(screenless.has(slug) ? { screens: [] } : {}) }, layout: viewOf(texts.get(slug)) });
    }
    if (request.method === 'POST' && path.length === 3 && path[0] === 'designs' && path[2] === 'edits') {
      const body: unknown = request.body ? JSON.parse(request.body) : null;
      if (isRecord(body) && body.op === 'layout') return edit(path[1] ?? '', body);
    }
    if (request.method === 'POST' && path.length === 5 && path[0] === 'designs' && path[2] === 'edits' && path[4] === 'undo') {
      const undo = undos.get(path[3] ?? '');
      if (undo !== undefined) {
        undos.delete(path[3] ?? '');
        if (undo.before === undefined) texts.delete(undo.slug);
        else texts.set(undo.slug, undo.before);
        return json(200, { files: ['layout.json'], stamps: {}, version: null });
      }
    }
    return inner(request);
  };

  return {
    serviceRequest,
    hooks: {
      set: (slug, text) => void (text === null ? texts.delete(slug) : texts.set(slug, text)),
      text: (slug) => texts.get(slug) ?? null,
      notes: (slug, notes) => void agentNotes.set(slug, notes),
      noScreens: (slug) => void screenless.add(slug),
      failNext: (code, message) => {
        failure = { code, message };
      },
      sent: () => sentCount,
      last: () => lastBody,
    },
  };
};
