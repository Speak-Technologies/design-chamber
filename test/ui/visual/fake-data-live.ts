// Visual harness only: live sources on the fake data pages (Phase 5). The routes and states are the shared fake's
// (src/guest/fakes/data-live.ts); this file lays them over fake-data.ts's pages and reads a web address's answer with
// the shared readers, as the service does. A page is live once a scenario calls `dataLive.seed(slug, …)`.

import type { AddDataSourceBody, ApprovalView, DataPageResponse, DataPreviewBody, DataPreviewResponse, DataSettingsBody, DatasetView, RefreshRunState } from '../../../src/shared/api.ts';
import { createDataLive, liveApproval, liveDataset, liveRun, type LiveRouteKey } from '../../../src/guest/fakes/data-live.ts';
import { canonicalSource } from '../../../src/shared/data/approval.ts';
import { parseSourceFile, typeSourceTable } from '../../../src/shared/data/read/source.ts';
import type { LiveSource, ReadOptions } from '../../../src/shared/data/types.ts';
import type { DataChangeReason } from '../../../src/shared/types.ts';
import { ServiceError } from './service-error.ts';

type Req = { params: Record<string, string>; query: Record<string, string>; body: unknown };
type Handlers = Record<string, ((req: Req) => unknown) | undefined>;

export type FakeDataLiveHooks = {
  /** Turn live sources on for a page, with these waiting for approval. */
  seed: (slug: string, approvals?: Partial<ApprovalView>[]) => void;
  /** Turn live sources on for a page, with these in these states (each with its approval; a refreshing one has a run). */
  sources: (slug: string, datasets: (Partial<DatasetView> & Pick<DatasetView, 'id' | 'status'> & { kind: LiveSource['kind'] })[], notice?: boolean) => void;
  /** The address answers, or the agent finishes: moves a source's refresh on. */
  settle: (slug: string, dataset: string, state: RefreshRunState, message?: string) => void;
  /** The agent rewrites a query while the sheet is open (an event follows unless `quiet`). */
  rewrite: (slug: string, dataset: string, text: string, quiet?: boolean) => void;
  /** Another window answered. */
  decide: (slug: string, dataset: string, state: ApprovalView['state']) => void;
  /** Rows from another query wait for review (T18). `quiet`: no event, so an open review is behind and gets a 409. */
  held: (slug: string, dataset: string, text: string, quiet?: boolean) => void;
  /** Make one of the page's filters ask the source for this parameter. */
  asks: (slug: string, filter: string, dataset: string, param: string) => void;
  /** Keep Duplicate waiting until `releaseDuplicate`, as a big page would. */
  holdDuplicate: () => void;
  releaseDuplicate: () => void;
  /** The service restarted: its runs are gone and the sources are as they were. */
  restart: (slug: string) => void;
  /** What an address answers. */
  answer: (url: string, text: string) => void;
  log: () => { refreshes: unknown[]; settings: unknown[]; fetched: unknown[]; reads: unknown[]; added: unknown[]; decided: unknown[]; freed: string[] };
};

/** The hash the service would give what the sheet shows. */
const hashOf = (view: ApprovalView): string => {
  const source: LiveSource =
    view.kind === 'web' ? { kind: 'web', url: view.text, format: view.format ?? 'csv', ...(view.jsonPath === null ? {} : { jsonPath: view.jsonPath }), params: view.params } : { kind: 'agent', tool: view.tool ?? '', language: (view.language ?? 'sql') as 'sql', query: view.text, params: view.params };
  return canonicalSource(source).hash;
};

export const createFakeDataLive = (handlers: Handlers, emit: (slug: string, reason: DataChangeReason) => void): FakeDataLiveHooks => {
  const saved = new Map<string, DataPageResponse['settings']>();
  const settingsOf = (slug: string): DataPageResponse['settings'] => saved.get(slug) ?? { cacheAge: null, cacheAgeBySource: {}, refreshOnOpen: false };
  const live = createDataLive({
    assertPage: () => undefined,
    refreshOnOpen: (slug) => settingsOf(slug).refreshOnOpen,
    changed: emit,
    fail: (code, message) => {
      throw new ServiceError(code, message);
    },
    notBuilt: () => {
      throw new ServiceError('internal', 'Not built yet.');
    },
  });
  const log: ReturnType<FakeDataLiveHooks['log']> = { refreshes: [], settings: [], fetched: [], reads: [], added: [], decided: [], freed: [] };
  const texts = new Map<string, { text: string; format: string }>();

  const read = async (text: string, format: string, options: ReadOptions): Promise<DataPreviewResponse> => {
    const parsed = await parseSourceFile([new TextEncoder().encode(text)], { name: `answer.${format}`, read: options, localeDateOrder: 'mdy' });
    const result = typeSourceTable(parsed);
    if (!result.ok) return { refused: result.refusal.message, encoding: 'utf-8', delimiter: null, header: true, headerSure: true, decimal: '.', dateOrder: null, sheets: null, columns: [], rows: [], duplicateNames: [] };
    const { table } = result;
    return { refused: null, encoding: table.encoding, delimiter: table.delimiter, header: table.header, headerSure: table.headerSure, decimal: table.decimal, dateOrder: table.dateOrder, sheets: null, columns: table.columns.map(({ name, type, bad }) => ({ name, type, bad })), rows: table.preview.slice(0, 20), duplicateNames: table.duplicateNames };
  };

  const getPage = handlers['GET /data/:slug'];
  const addFile = handlers['POST /data/:slug/sources'];
  const freeUpload = handlers['DELETE /uploads/:id'];
  const previewFile = handlers['POST /data/:slug/sources/preview'];
  const asking = new Map<string, { filter: string; dataset: string; param: string }>();
  const pageOf = async (req: Req): Promise<DataPageResponse> => {
    const slug = req.params.slug ?? '';
    const page = { ...live.overlay((await getPage?.(req)) as DataPageResponse), settings: settingsOf(slug) };
    const ask = asking.get(slug);
    if (ask === undefined) return page;
    const definition = structuredClone(page.definition);
    for (const filter of definition.filters ?? []) if (filter.id === ask.filter) filter.asksSource = { dataset: ask.dataset, param: ask.param };
    for (const dataset of definition.datasets) if (dataset.id === ask.dataset) dataset.source = { kind: 'agent', tool: 'warehouse_query', language: 'sql', query: 'select 1', params: [{ name: ask.param, type: 'text', default: '' }] };
    return { ...page, definition };
  };
  let copying: Promise<void> | null = null;
  let copied: () => void = () => {};
  handlers['POST /data/:slug/duplicate'] = async (req) => {
    await copying;
    return { slug: `${req.params.slug ?? ''}-copy` };
  };
  handlers['GET /data/:slug'] = pageOf;
  handlers['PATCH /data/:slug/settings'] = (req) => {
    const slug = req.params.slug ?? '';
    const body = req.body as DataSettingsBody;
    log.settings.push(body);
    const next = structuredClone(settingsOf(slug));
    if (body.cacheAge !== undefined) next.cacheAge = body.cacheAge;
    for (const [id, age] of Object.entries(body.cacheAgeBySource ?? {})) {
      if (age === null) delete next.cacheAgeBySource[id];
      else next.cacheAgeBySource[id] = age;
    }
    if (body.refreshOnOpen !== undefined) next.refreshOnOpen = body.refreshOnOpen;
    saved.set(slug, next);
    const page = live.pages.get(slug);
    if (body.noticeShown === true && page !== undefined) page.notice = null;
    emit(slug, 'settings');
    return pageOf(req);
  };

  handlers['POST /data/:slug/sources/preview'] = async (req) => {
    const body = req.body as DataPreviewBody;
    if (body.web === undefined) {
      // A fetched answer is read again here; a file upload or a page's own source is the data fake's, as in the service.
      const kept = texts.get(body.uploadId ?? '');
      if (kept === undefined) return previewFile?.(req);
      log.reads.push(body.read);
      return read(kept.text, kept.format, body.read ?? {});
    }
    log.fetched.push(body.web);
    const web = live.fetchWeb(body.web);
    if (web.text === null) return { ...(await read('', 'csv', {})), refused: `Couldn't reach ${web.host}.` };
    texts.set(web.uploadId, { text: web.text, format: body.web.format });
    return { ...(await read(web.text, body.web.format, body.read ?? {})), uploadId: web.uploadId };
  };
  handlers['POST /data/:slug/sources'] = async (req) => {
    const body = req.body as AddDataSourceBody;
    if (body.web === undefined) return addFile?.(req);
    log.added.push(body);
    const { host } = live.takeWeb(body.uploadId, body.web);
    const seeded = live.pages.get(req.params.slug ?? '');
    const id = body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    seeded?.datasets.set(id, liveDataset('fresh', { id, title: body.name, kind: 'web', rows: 3, columns: body.columns.length, bytes: 96, acceptedAt: new Date().toISOString(), source: { summary: host, full: body.web.url, tool: null, link: null, file: null } }));
    return pageOf(req);
  };
  handlers['DELETE /uploads/:id'] = (req) => {
    const id = req.params.id ?? '';
    if (!texts.has(id)) return freeUpload?.(req);
    texts.delete(id);
    log.freed.push(id);
    return { ok: true };
  };
  // Safe: `handlers` of the shared fake is a record with exactly the live route keys.
  for (const key of Object.keys(live.handlers) as LiveRouteKey[]) {
    handlers[key] = (req) => {
      if (key === 'POST /data/:slug/approvals') log.decided.push(req.body);
      if (key === 'POST /data/:slug/refresh') log.refreshes.push(req.body);
      return live.handlers[key]({ params: req.params, body: (req.body ?? {}) as Record<string, unknown> }) ?? pageOf(req);
    };
  }

  const change = (slug: string, dataset: string, over: Partial<ApprovalView>): void => {
    const page = live.pages.get(slug);
    const view = page?.approvals.get(dataset);
    if (page === undefined || view === undefined) return;
    const next = { ...view, ...over };
    page.approvals.set(dataset, { ...next, hash: hashOf(next) });
  };
  return {
    seed: (slug, approvals = []) => {
      const views = approvals.map((over) => {
        const view = liveApproval(over.state ?? 'pending', over);
        return { ...view, hash: hashOf(view) };
      });
      const datasets: DatasetView[] = views.map((view) => liveDataset(view.state === 'declined' ? 'declined' : 'not-approved', { id: view.dataset, title: view.title, kind: view.kind }));
      live.seed(slug, { approvals: views, datasets });
    },
    sources: (slug, datasets, notice = false) => {
      const states: Partial<Record<DatasetView['status'], ApprovalView['state']>> = { 'not-approved': 'pending', 'query-changed': 'changed', declined: 'declined' };
      const approvals = datasets.map((one) => {
        const view = liveApproval(states[one.status] ?? 'approved', { dataset: one.id, title: one.title ?? one.id, kind: one.kind });
        return { ...view, hash: hashOf(view) };
      });
      const running = datasets.filter((one) => one.status === 'refreshing');
      live.seed(slug, {
        datasets: datasets.map((one) => liveDataset(one.status, one)),
        approvals,
        runs: running.map((one, at) => liveRun('running', { id: `r_seeded${at}`, kind: one.kind, ...(one.kind === 'web' ? { sessionId: null } : {}), datasets: [{ id: one.id, state: 'running', message: null }] })),
        notice: notice ? 'first-live-source' : null,
      });
      emit(slug, 'rows');
    },
    settle: (slug, dataset, state, message) => {
      const over = ['done', 'failed', 'cancelled', 'held'];
      const run = live.pages.get(slug)?.runs.find((one) => one.datasets.some((entry) => entry.id === dataset && !over.includes(entry.state)));
      if (run !== undefined) live.settle(slug, run.id, dataset, state, message);
    },
    rewrite: (slug, dataset, text, quiet = false) => {
      change(slug, dataset, { text });
      if (!quiet) emit(slug, 'approvals');
    },
    decide: (slug, dataset, state) => {
      change(slug, dataset, { state });
      emit(slug, 'approvals');
    },
    held: (slug, dataset, text, quiet = false) => {
      const page = live.pages.get(slug);
      const view = page?.approvals.get(dataset);
      if (page === undefined || view === undefined) return;
      // Hashed as the page's own query is, so rows that came from that very text count as the same.
      page.approvals.set(dataset, { ...view, held: { text, hash: hashOf({ ...view, text }), count: 42, at: new Date(Date.now() - 12 * 60_000).toISOString() } });
      if (!quiet) emit(slug, 'held');
    },
    asks: (slug, filter, dataset, param) => {
      asking.set(slug, { filter, dataset, param });
      emit(slug, 'rows');
    },
    holdDuplicate: () => {
      copying = new Promise((resolve) => {
        copied = resolve;
      });
    },
    releaseDuplicate: () => {
      copying = null;
      copied();
    },
    restart: (slug) => {
      const page = live.pages.get(slug);
      if (page === undefined) return;
      page.runs.length = 0;
      for (const [id, view] of page.datasets) if (view.status === 'refreshing') page.datasets.set(id, { ...view, status: 'stale' });
      emit(slug, 'runs');
    },
    answer: (url, text) => void live.answers.set(url, text),
    log: () => structuredClone(log),
  };
};
