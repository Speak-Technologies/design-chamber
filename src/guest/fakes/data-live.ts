// Fake live sources (documentation/specs/phase-5-data-plan.md §4): every dataset status, refresh run state and approval
// state a data page can answer, and routes 11 to 18 over them in memory, so the approval sheet, the Sources panel and
// the run states can be built and tested without the service. Two ways in:
//   - `liveDataset`, `liveRun` and `liveApproval` make one view in the state asked for;
//   - `createDataLive` answers the routes. `data.ts` registers it for the fake service; the visual harness
//     (test/ui/visual/fake-data.ts) can call the same handlers.
// A page answers "Not built yet." until a test calls `seed(slug)`. Nothing is fetched and no chat
// is started: `answers` holds what an address answers, and `settle` plays the web answer or the agent.
// The sentences are the service's where it has them (test/service/data/refresh.test.ts and
// ingest.test.ts keep those equal).

import { sha256Hex } from '../../shared/agent/ownership.ts';
import type { ApiErrorCode, ApprovalView, DataApprovalsResponse, DataPageResponse, DatasetStatus, DatasetView, RefreshResponse, RefreshRunState, RefreshRunView, RefreshSkipReason } from '../../shared/api.ts';
import { PROJECT_MOVED } from '../../shared/data/project-link.ts';
import type { DataId, LiveSource } from '../../shared/data/types.ts';
import { DATA_AGENT_WAIT_MS } from '../../shared/limits.ts';
import type { DataChangeReason } from '../../shared/types.ts';

export const FAKE_LIVE_SENTENCES = {
  hashChanged: 'The query changed while you were reviewing it. Review it again.',
  gone: "That source isn't on this page any more.",
  heldGone: 'There are no held rows for this source any more.',
  heldNewer: 'Newer rows arrived while you were reviewing these. Review them again.',
  heldApprovalChanged: "This source's approval changed while you were reviewing the rows. Review them again.",
  runGone: 'Design Chamber restarted while refreshing. Refresh again.',
  busy: 'The refresh chat is busy. Try again when it finishes.',
  projectMoved: PROJECT_MOVED,
  previewAgain: 'That address changed since its preview. Preview it again.',
} as const;

export const DATASET_REASON: Readonly<Record<DatasetStatus, string | null>> = {
  fresh: null,
  stale: null,
  refreshing: null,
  failed: 'reports.example.com answered 503.',
  'not-approved': 'Not approved for refresh.',
  'query-changed': 'Query changed: approve to refresh.',
  held: 'New rows came from a different query. Review them.',
  declined: 'You declined this query.',
  'never-loaded': null,
  'changed-outside': 'This data changed outside Design Chamber. Refresh to load it again.',
  unreadable: "The loaded rows can't be read. Refresh to load them again.",
};
export const RUN_MESSAGE: Readonly<Record<RefreshRunState, string | null>> = {
  queued: null,
  asking: null,
  running: null,
  'waiting-user': 'The agent is waiting for you in chat.',
  long: "The agent hasn't finished.",
  done: null,
  failed: 'The agent finished without writing rows for Orders. Open the chat to see why.',
  cancelled: null,
  held: 'The rows came from a different query, so they are held for you to review.',
};
export const SKIP_MESSAGE: Readonly<Record<RefreshSkipReason, string>> = {
  'not-approved': 'Not approved for refresh.',
  changed: 'Query changed: approve to refresh.',
  declined: 'You declined this query.',
  'not-live': "This source doesn't refresh.",
  running: 'Already refreshing.',
  'not-stale': 'Still up to date.',
  offline: "You're offline.",
};

// Typed records above, so a status or state added to the contract fails the typecheck here until the fake shows it.
export const LIVE_STATUSES = Object.keys(DATASET_REASON) as DatasetStatus[];
export const LIVE_RUN_STATES = Object.keys(RUN_MESSAGE) as RefreshRunState[];
export const LIVE_APPROVAL_STATES: readonly ApprovalView['state'][] = ['pending', 'approved', 'declined', 'changed'];

const LOADED_AT = '2026-12-22T09:14:00.000Z';
const QUERY = 'select region, sum(revenue) as revenue\nfrom orders\nwhere day >= :since\ngroup by region';
const ADDRESS = 'https://reports.example.com/orders.csv';

/** One live dataset's view in `status`. `kind` picks a web address or a query through the agent (the default). */
export const liveDataset = (status: DatasetStatus, over: Partial<DatasetView> & { kind?: LiveSource['kind'] } = {}): DatasetView => {
  const web = over.kind === 'web';
  const loaded = status !== 'never-loaded';
  return {
    id: 'orders',
    title: 'Orders',
    kind: web ? 'web' : 'agent',
    rows: loaded && status !== 'unreadable' && status !== 'changed-outside' ? 1_204 : null,
    columns: 2,
    bytes: loaded ? 48_200 : null,
    status,
    reason: DATASET_REASON[status],
    acceptedAt: loaded ? LOADED_AT : null,
    by: loaded ? (web ? 'web' : 'agent') : null,
    source: web ? { summary: 'reports.example.com', full: ADDRESS, tool: null, link: null, file: null } : { summary: 'warehouse_query', full: QUERY, tool: 'warehouse_query', link: null, file: null },
    approval: status === 'declined' ? 'declined' : status === 'not-approved' || status === 'query-changed' ? 'none' : 'approved',
    certifiedIn: null,
    verified: null,
    loadedWith: loaded ? (web ? [] : [{ name: 'since', value: '2026-10-01', changed: false }]) : null,
    badValues: 0,
    usedBy: [],
    ...over,
  };
};

/** One source on the approval sheet, in `state`. */
export const liveApproval = (state: ApprovalView['state'], over: Partial<ApprovalView> = {}): ApprovalView => {
  const web = over.kind === 'web';
  const text = over.text ?? (web ? ADDRESS : QUERY);
  return {
    dataset: 'orders',
    title: 'Orders',
    kind: 'agent',
    tool: web ? null : 'warehouse_query',
    language: web ? null : 'sql',
    text,
    format: web ? 'csv' : null,
    jsonPath: null,
    hash: sha256Hex(text),
    params: web ? [] : [{ name: 'since', type: 'date', min: '2026-01-01', default: '2026-10-01' }],
    expectedColumns: ['region', 'revenue'],
    state,
    project: '/home/you/shop',
    projectAsk: null,
    looksLikeWrite: false,
    isToolOrScript: false,
    loopback: null,
    refused: null,
    held: null,
    ...over,
  };
};

/** One run with its only dataset in `state`. */
export const liveRun = (state: RefreshRunState, over: Partial<RefreshRunView> = {}): RefreshRunView => ({
  id: 'r_0000000000000001',
  datasets: [{ id: 'orders', state, message: RUN_MESSAGE[state] }],
  kind: 'agent',
  sessionId: state === 'queued' ? null : 'ses_refresh',
  started: LOADED_AT,
  deadline: null,
  ...over,
});

export type FakeLivePage = {
  /** By id: each replaces that dataset's view in the page's answer, or joins it when data.json hasn't got it. */
  datasets: Map<DataId, DatasetView>;
  approvals: Map<DataId, ApprovalView>;
  /** Newest first; a finished run stays, as the service answers it. */
  runs: RefreshRunView[];
  notice: DataPageResponse['notice'];
};

export type DataLiveDeps = {
  /** Refuses a slug that is no data page, as every data route does first. */
  assertPage(slug: string): void;
  /** The user's "Refresh on open" setting for this page. */
  refreshOnOpen(slug: string): boolean;
  /** Record a `data` event. */
  changed(slug: string, reason: DataChangeReason): void;
  fail(code: ApiErrorCode, message: string): never;
  notBuilt(): never;
  now?(): number;
};

export type LiveRouteKey =
  | 'GET /data/:slug/approvals'
  | 'POST /data/:slug/approvals'
  | 'DELETE /data/:slug/approvals/:dataset'
  | 'POST /data/:slug/held/:dataset'
  | 'POST /data/:slug/refresh'
  | 'GET /data/:slug/refresh'
  | 'DELETE /data/:slug/refresh/:runId'
  | 'POST /data/:slug/refresh/:runId/wait';
/** `POST held` answers the page, which its caller builds: here it answers nothing and the caller reads the page. */
export type LiveHandler = (request: { params: Record<string, string>; body: Record<string, unknown> }) => DataApprovalsResponse | RefreshResponse | { ok: true } | undefined;

export type DataLiveFakes = {
  readonly pages: Map<string, FakeLivePage>;
  /** What each address answers when it is previewed; an address that isn't here can't be reached. */
  readonly answers: Map<string, string>;
  /** Turn live sources on for a page, and put these views on it. */
  seed(slug: string, state?: { datasets?: readonly DatasetView[]; approvals?: readonly ApprovalView[]; runs?: readonly RefreshRunView[]; notice?: FakeLivePage['notice'] }): FakeLivePage;
  /** Move one dataset of a run on, as the web answer or the agent would. */
  settle(slug: string, runId: string, dataset: DataId, state: RefreshRunState, message?: string): void;
  /** Lay the live views over a page's answer. An unseeded page is answered as it is. */
  overlay(page: DataPageResponse): DataPageResponse;
  /** Route 6 with `web`: the answer staged under the hash it was fetched for; `text` null when it can't be reached. */
  fetchWeb(web: unknown): { host: string; text: string | null; uploadId: string };
  /** Route 7 with `web`: the staged text, once, when it carries the same hash. */
  takeWeb(uploadId: unknown, web: unknown): { source: Extract<LiveSource, { kind: 'web' }>; host: string; hash: string; text: string };
  readonly handlers: Readonly<Record<LiveRouteKey, LiveHandler>>;
};

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const settled = (state: RefreshRunState): boolean => state === 'done' || state === 'failed' || state === 'cancelled' || state === 'held';
const SKIP_OF: Partial<Record<DatasetStatus, RefreshSkipReason>> = { 'not-approved': 'not-approved', 'query-changed': 'changed', declined: 'declined', refreshing: 'running' };

export const createDataLive = (deps: DataLiveDeps): DataLiveFakes => {
  const pages = new Map<string, FakeLivePage>();
  const answers = new Map<string, string>();
  const staged = new Map<string, { hash: string; text: string }>();
  /** A refreshing dataset's status before its run, by `<slug> <dataset>`: Stop puts it back. */
  const before = new Map<string, DatasetStatus>();
  const now = deps.now ?? Date.now;
  const iso = (at = now()): string => new Date(at).toISOString();
  let runCounter = 0;
  let stagedCounter = 0;
  /** The values a run was asked with, by run id: what its rows are then loaded with. */
  const askedWith = new Map<string, Record<string, string | number>>();

  const pageOf = (slug: string | undefined): { slug: string; page: FakeLivePage } => {
    const name = slug ?? '';
    deps.assertPage(name);
    return { slug: name, page: pages.get(name) ?? deps.notBuilt() };
  };
  const setStatus = (page: FakeLivePage, id: DataId, status: DatasetStatus, more: Partial<DatasetView> = {}): void => {
    const view = page.datasets.get(id);
    if (view !== undefined) page.datasets.set(id, { ...view, status, reason: DATASET_REASON[status], ...more });
  };
  const approvalsOf = (page: FakeLivePage): DataApprovalsResponse => ({ approvals: [...page.approvals.values()] });
  const runOf = (page: FakeLivePage, id: string | undefined): RefreshRunView => page.runs.find((one) => one.id === id) ?? deps.fail('not-found', FAKE_LIVE_SENTENCES.runGone);

  const settle: DataLiveFakes['settle'] = (slug, runId, dataset, state, message) => {
    const page = pages.get(slug);
    const entry = page?.runs.find((one) => one.id === runId)?.datasets.find((one) => one.id === dataset);
    // A finished run stays as it finished: rows that arrive after Stop change nothing.
    if (page === undefined || entry === undefined || settled(entry.state)) return;
    entry.state = state;
    entry.message = message ?? RUN_MESSAGE[state];
    const loadedWith = Object.entries(askedWith.get(runId) ?? {}).map(([name, value]) => ({ name, value, changed: true }));
    if (state === 'done') setStatus(page, dataset, 'fresh', { acceptedAt: iso(), loadedWith });
    else if (state === 'failed') setStatus(page, dataset, 'failed', { reason: entry.message });
    else if (state === 'held') setStatus(page, dataset, 'held');
    else if (state === 'cancelled') setStatus(page, dataset, before.get(`${slug} ${dataset}`) ?? 'stale');
    if (settled(state)) before.delete(`${slug} ${dataset}`);
    deps.changed(slug, state === 'done' ? 'rows' : state === 'held' ? 'held' : 'runs');
  };

  const startRuns = (slug: string, page: FakeLivePage, asked: readonly DataId[]): RefreshResponse['skipped'] => {
    const skipped: RefreshResponse['skipped'] = [];
    const start: Record<LiveSource['kind'], DataId[]> = { web: [], agent: [] };
    for (const id of new Set(asked)) {
      const view = page.datasets.get(id);
      const reason = view === undefined ? 'not-live' : SKIP_OF[view.status];
      if (reason !== undefined) skipped.push({ dataset: id, reason, message: SKIP_MESSAGE[reason] });
      else if (view !== undefined) start[view.kind === 'web' ? 'web' : 'agent'].push(id);
    }
    for (const kind of ['web', 'agent'] as const) {
      if (start[kind].length === 0) continue;
      // The page has one refresh chat, and it takes one message at a time.
      const busy = kind === 'agent' && page.runs.some((run) => run.kind === 'agent' && run.datasets.some((one) => !settled(one.state)));
      runCounter += 1;
      for (const id of start[kind]) {
        // Safe: `start` holds only ids found in `page.datasets` above.
        before.set(`${slug} ${id}`, (page.datasets.get(id) as DatasetView).status);
        setStatus(page, id, 'refreshing');
      }
      const id = `r_${String(runCounter).padStart(16, '0')}`;
      page.runs.unshift({
        id,
        datasets: start[kind].map((id) => ({ id, state: kind === 'web' ? 'running' : 'asking', message: null })),
        kind,
        sessionId: kind === 'web' ? null : 'ses_refresh',
        started: iso(),
        // A web fetch ends by itself; only the agent is waited for.
        deadline: kind === 'web' || busy ? null : iso(now() + DATA_AGENT_WAIT_MS),
      });
      if (busy) for (const one of start[kind]) settle(slug, id, one, 'failed', FAKE_LIVE_SENTENCES.busy);
    }
    return skipped;
  };

  const webOf = (value: unknown): { source: Extract<LiveSource, { kind: 'web' }>; host: string; hash: string } => {
    const web = isRec(value) ? value : {};
    const { url, format, jsonPath, hash } = web;
    if (typeof url !== 'string' || !URL.canParse(url) || typeof hash !== 'string' || (format !== 'csv' && format !== 'tsv' && format !== 'json')) return deps.fail('bad-request', 'Give the address, its format and the hash you approved.');
    return { source: { kind: 'web', url, format, ...(typeof jsonPath === 'string' ? { jsonPath } : {}) }, host: new URL(url).host, hash };
  };

  const handlers: DataLiveFakes['handlers'] = {
    'GET /data/:slug/approvals': ({ params }) => approvalsOf(pageOf(params.slug).page),

    'POST /data/:slug/approvals': ({ params, body }) => {
      const { slug, page } = pageOf(params.slug);
      const decisions = Array.isArray(body.decisions) ? body.decisions.filter(isRec) : [];
      if (decisions.length === 0) return deps.fail('bad-request', 'Say what to approve or decline.');
      // Every hash is checked before anything changes: one that no longer matches refuses the lot.
      const known = decisions.map((one) => {
        const view = page.approvals.get(String(one.dataset)) ?? deps.fail('not-found', FAKE_LIVE_SENTENCES.gone);
        if (view.hash !== one.hash) return deps.fail('conflict', FAKE_LIVE_SENTENCES.hashChanged);
        if (view.refused !== null && one.decision === 'approve') return deps.fail('invalid', view.refused);
        if (one.decision === 'approve' && view.kind === 'agent' && view.project !== body.project) return deps.fail('conflict', FAKE_LIVE_SENTENCES.projectMoved);
        return { view, approve: one.decision === 'approve' };
      });
      for (const { view, approve } of known) {
        page.approvals.set(view.dataset, { ...view, state: approve ? 'approved' : 'declined', projectAsk: null });
        const loaded = page.datasets.get(view.dataset)?.acceptedAt != null;
        setStatus(page, view.dataset, !approve ? 'declined' : loaded ? 'stale' : 'never-loaded', { approval: approve ? 'approved' : 'declined' });
      }
      deps.changed(slug, 'approvals');
      const approved = known.filter((one) => one.approve).map((one) => one.view.dataset);
      if (body.refreshNow === true && approved.length > 0) {
        startRuns(slug, page, approved);
        deps.changed(slug, 'runs');
      }
      return approvalsOf(page);
    },

    'DELETE /data/:slug/approvals/:dataset': ({ params }) => {
      const { slug, page } = pageOf(params.slug);
      const view = page.approvals.get(params.dataset ?? '') ?? deps.fail('not-found', FAKE_LIVE_SENTENCES.gone);
      page.approvals.set(view.dataset, { ...view, state: 'pending' });
      setStatus(page, view.dataset, 'not-approved', { approval: 'none' });
      deps.changed(slug, 'approvals');
      return approvalsOf(page);
    },

    'POST /data/:slug/held/:dataset': ({ params, body }) => {
      const { slug, page } = pageOf(params.slug);
      const view = page.approvals.get(params.dataset ?? '');
      if (view === undefined || view.held === null) return deps.fail('not-found', FAKE_LIVE_SENTENCES.heldGone);
      if (view.held.hash !== body.hash) return deps.fail('conflict', FAKE_LIVE_SENTENCES.hashChanged);
      if (body.decision !== 'approve' && body.decision !== 'discard') return deps.fail('bad-request', 'Use the held rows or discard them.');
      if (view.held.at !== body.at) return deps.fail('conflict', FAKE_LIVE_SENTENCES.heldNewer);
      // Using the rows approves their query too only when it is the one the page has now and the review said so.
      const approves = body.decision === 'approve' && view.held.hash === view.hash && view.state !== 'approved';
      if (body.decision === 'approve' && view.hash !== body.pageHash) return deps.fail('conflict', FAKE_LIVE_SENTENCES.hashChanged);
      if (body.decision === 'approve' && approves !== body.approves) return deps.fail('conflict', FAKE_LIVE_SENTENCES.heldApprovalChanged);
      if (approves && view.project !== body.project) return deps.fail('conflict', FAKE_LIVE_SENTENCES.projectMoved);
      const state = approves ? 'approved' : view.state;
      page.approvals.set(view.dataset, { ...view, state, held: null });
      const status: DatasetStatus = state === 'approved' ? (body.decision === 'approve' ? 'fresh' : 'stale') : state === 'declined' ? 'declined' : state === 'changed' ? 'query-changed' : 'not-approved';
      setStatus(page, view.dataset, status, { ...(approves ? { approval: 'approved' as const } : {}), ...(body.decision === 'approve' ? { rows: view.held.count, acceptedAt: iso() } : {}) });
      deps.changed(slug, body.decision === 'approve' ? 'rows' : 'held');
      return undefined;
    },

    'POST /data/:slug/refresh': ({ params, body }) => {
      const { slug, page } = pageOf(params.slug);
      const open = body.reason === 'open';
      let asked = body.datasets === 'all' ? [...page.datasets.keys()] : Array.isArray(body.datasets) ? body.datasets.map(String) : deps.fail('bad-request', 'Say which sources to refresh.');
      const skipped: RefreshResponse['skipped'] = [];
      if (open) {
        // Opening a page fetches web addresses only, only stale ones, and only when the user turned it on.
        asked = deps.refreshOnOpen(slug) ? asked.filter((id) => page.datasets.get(id)?.kind === 'web') : [];
        const current = asked.filter((id) => page.datasets.get(id)?.status === 'fresh');
        skipped.push(...current.map((id) => ({ dataset: id, reason: 'not-stale' as const, message: SKIP_MESSAGE['not-stale'] })));
        asked = asked.filter((id) => !current.includes(id));
      }
      const had = page.runs.length;
      skipped.push(...startRuns(slug, page, asked));
      // Safe: the window sends strings and numbers (`RefreshBody.params`).
      if (isRec(body.params)) for (const run of page.runs.slice(0, page.runs.length - had)) askedWith.set(run.id, body.params as Record<string, string | number>);
      if (page.runs.length > had) deps.changed(slug, 'runs');
      return { runs: page.runs, skipped };
    },

    'GET /data/:slug/refresh': ({ params }) => ({ runs: pageOf(params.slug).page.runs, skipped: [] }),

    'DELETE /data/:slug/refresh/:runId': ({ params }) => {
      const { slug, page } = pageOf(params.slug);
      const run = runOf(page, params.runId);
      for (const one of run.datasets) settle(slug, run.id, one.id, 'cancelled');
      return { ok: true };
    },

    'POST /data/:slug/refresh/:runId/wait': ({ params }) => {
      const { slug, page } = pageOf(params.slug);
      const run = runOf(page, params.runId);
      run.deadline = iso(now() + DATA_AGENT_WAIT_MS);
      for (const one of run.datasets) if (one.state === 'long') settle(slug, run.id, one.id, 'running');
      return { runs: page.runs, skipped: [] };
    },
  };

  return {
    pages,
    answers,
    seed: (slug, state = {}) => {
      const page: FakeLivePage = {
        datasets: new Map((state.datasets ?? []).map((one) => [one.id, one])),
        approvals: new Map((state.approvals ?? []).map((one) => [one.dataset, one])),
        runs: (state.runs ?? []).map((run) => ({ ...run, datasets: run.datasets.map((one) => ({ ...one })) })),
        notice: state.notice ?? null,
      };
      pages.set(slug, page);
      return page;
    },
    settle,
    overlay: (answer) => {
      const page = pages.get(answer.slug);
      if (page === undefined) return answer;
      const known = new Set(answer.datasets.map((one) => one.id));
      return {
        ...answer,
        datasets: [...answer.datasets.map((one) => ({ ...(page.datasets.get(one.id) ?? one), usedBy: one.usedBy })), ...[...page.datasets.values()].filter((one) => !known.has(one.id))],
        runs: page.runs,
        notice: page.notice,
      };
    },
    fetchWeb: (value) => {
      const web = webOf(value);
      const text = answers.get(web.source.url) ?? null;
      stagedCounter += 1;
      const uploadId = `web_${stagedCounter}`;
      if (text !== null) staged.set(uploadId, { hash: web.hash, text });
      return { host: web.host, text, uploadId };
    },
    takeWeb: (uploadId, value) => {
      const web = webOf(value);
      const file = staged.get(String(uploadId));
      if (file === undefined || file.hash !== web.hash) return deps.fail('conflict', FAKE_LIVE_SENTENCES.previewAgain);
      staged.delete(String(uploadId));
      return { ...web, text: file.text };
    },
    handlers,
  };
};
