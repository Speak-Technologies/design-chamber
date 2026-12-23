// Data page routes (documentation/specs/phase-4-data-technical.md §4, rows 1 to 23). The router has already checked
// the bearer token and refused encoded separators and NUL in every path parameter.
//
// Every handler checks its id parameters against their patterns (`:dataset` and `:part` by `DATA_ID_PATTERN`, `:runId`
// by `DATA_RUN_ID_PATTERN`) and runs the data guard (`assertDataPage`: the slug pattern and containment, the folder's
// classification, `assertKnownType`, then the type) before anything is read; a data page of a build that does not ship
// the type, or a newer one, is 409 with nothing read or written.
//
// WP-D1d builds routes 1 to 10 and 19 (read, query, trace, rows, picture, preview, add, replace, remove, undo,
// settings); WP-D3 builds routes 20 to 22 (hand edits, saved rows and their undo); Phase 5 T7 builds routes 11 to 13
// (approvals), T12 routes 15 to 18 (refresh), T16 the refresh chat behind them, T17 route 14 (held rows) and T19 route 23
// (duplicate).
//
// Three routes can make a request to the internet, each from a click or the user's own signed setting: 6 with `web`, 12
// with `refreshNow` and 15. Everything they fetch goes through `refresh.ts`. The last two can also ask the user's agent to
// run an approved query (`agent-refresh.ts`).

import type {
  DataApprovalsResponse,
  DataPageResponse,
  DataPictureResponse,
  DataPreviewResponse,
  DataResultsResponse,
  DataRowsResponse,
  DataTraceResponse,
  DuplicateDataResponse,
  OkResponse,
  RefreshResponse,
  RemoveDataSourceResponse,
  SavedRowsResponse,
} from '../../shared/api.ts';
import { asOfLine } from '../../shared/data/as-of.ts';
import { parseTraceRef } from '../../shared/data/trace-ref.ts';
import { DATA_SOURCE_KINDS_SHIPPED, type CacheAge, type DataId, type FilterValue, type LiveSource, type SourceKind, type TraceRef } from '../../shared/data/types.ts';
import {
  DATA_DATASETS_MAX,
  DATA_FILTER_OPTIONS_MAX,
  DATA_FILTERS_MAX,
  DATA_ID_PATTERN,
  DATA_LABEL_MAX,
  DATA_PARAM_TEXT_MAX,
  DATA_PARAMS_MAX,
  DATA_PARTS_MAX,
  DATA_ROWS_MAX,
  DATA_RUN_ID_PATTERN,
  DATA_SHOW_ROWS_MAX,
  DATA_TABLE_PAGE_ROWS,
  TITLE_MAX,
  UPLOAD_ID_PATTERN,
  VERSION_ID_PATTERN,
} from '../../shared/limits.ts';
import type { DataChangeReason } from '../../shared/types.ts';
import { ensureArtifactStore, readArtifactState, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import type { TurnEvents } from '../turn-events.ts';
import { ApiError, type Router } from '../http.ts';
import type { EngineQuery } from '../data/engine.ts';
import { dataCheckLocale } from '../data/check-adapter.ts';
import { readWindowLocale, viewFileBeside } from '../data/date-order.ts';
import { setDataExportSource } from '../data/export-kinds.ts';
import { approvalViews, decideApprovals, decisionsOf, onProjectPicked, removeApproval, shownProjectOf, signPickedProject } from '../data/approvals.ts';
import { CACHE_AGES, readPageLive, updateLive } from '../data/live.ts';
import { readCertified, type Certified } from '../data/certified.ts';
import { duplicatePage } from '../data/duplicate.ts';
import type { FetchSourceDeps } from '../data/fetch-source.ts';
import { kindLaterSentence, pageDatasets, pageKeyPrefix, pageResponse, readPage, shownSource, sourceFileName, versionOnShow, type LiveInput, type PageFiles } from '../data/page.ts';
import { createPartPictures, partPicture, pictureSizeOf } from '../data/part-picture.ts';
import { registerPartPictures } from '../bundle.ts';
import { createAgentRefresh } from '../data/agent-refresh.ts';
import { createIngest } from '../data/ingest.ts';
import { createRefresh, type RefreshStart } from '../data/refresh.ts';
import { addSource, addWebSource, approvedWebOf, columnHintsOf, previewDataset, previewUpload, previewWeb, previewWebAgain, readOptionsOf, PREVIEW_AGAIN, removeSource, replaceSource, sheetNameOf, SHEETS_ONLY, undoRemove, type SourceDeps } from '../data/sources.ts';
import { editData } from '../data/edits.ts';
import { patchSaved, undoSaved } from '../data/saved.ts';
import { versionFilesOf } from '../data/version-files.ts';
import { ensureDataService, type DataService } from '../data/service.ts';

/** A data route asked for a page, a canvas or another type's item. */
export const NOT_A_DATA_PAGE_MESSAGE = "That item isn't a data page.";

/**
 * Every `/data/:slug/...` route starts here (DATA §4): `assertKnownType` checks the slug pattern and keeps it inside
 * the designs root; a folder that is no item is 404, an unknown or unreadable item (a data page included, while the
 * type is not shipped in this build) 409 with its sentence, and a known item of another type, or a design, 409.
 */
export const assertDataPage = async (ctx: ServiceContext, slug: string): Promise<KnownItem> => {
  const item = await ensureArtifactStore(ctx).assertKnownType(slug);
  if (item.as !== 'artifact' || item.type !== 'data') throw new ApiError('conflict', NOT_A_DATA_PAGE_MESSAGE);
  return item;
};

/** A dataset or part id from the path, before anything is read. */
const assertDataId = (value: string): string => {
  if (!DATA_ID_PATTERN.test(value)) throw new ApiError('bad-request', "That isn't a dataset or part name.");
  return value;
};

/** A refresh run id from the path, before anything is read. */
const assertRunId = (value: string): string => {
  if (!DATA_RUN_ID_PATTERN.test(value)) throw new ApiError('bad-request', "That isn't a refresh run.");
  return value;
};

// ---- bodies (validated here, never trusted from the types) ----

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The body as an object with only `allowed` keys. */
const bodyOf = (body: unknown, allowed: readonly string[]): Rec => {
  if (body === undefined || body === null) return {};
  if (!isRec(body)) throw new ApiError('bad-request', 'The request body must be an object.');
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw new ApiError('bad-request', `This request has no "${key.slice(0, 40)}".`);
  }
  return body;
};

const idOf = (value: unknown, what: string): DataId => {
  if (typeof value !== 'string' || !DATA_ID_PATTERN.test(value)) throw new ApiError('bad-request', `That isn't a ${what} name.`);
  return value;
};

const label = (value: unknown): value is string => typeof value === 'string' && value.length <= DATA_LABEL_MAX;
const isoDay = (value: unknown): boolean => value === undefined || (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));

/** Filter values by shape (the engine checks each against its filter's rule and answers `rejected`). */
export const filtersOf = (value: unknown): Record<DataId, FilterValue> => {
  if (value === undefined) return {};
  if (!isRec(value)) throw new ApiError('bad-request', 'The filters are an object of filter values.');
  const keys = Object.keys(value);
  if (keys.length > DATA_FILTERS_MAX) throw new ApiError('bad-request', `A page has at most ${DATA_FILTERS_MAX} filters.`);
  const out: Record<DataId, FilterValue> = Object.create(null) as Record<DataId, FilterValue>;
  for (const key of keys) {
    idOf(key, 'filter');
    const one = value[key];
    if (label(one)) out[key] = one;
    else if (Array.isArray(one) && one.length <= DATA_FILTER_OPTIONS_MAX && one.every(label)) out[key] = [...(one as string[])];
    else if (isRec(one) && Object.keys(one).every((k) => k === 'from' || k === 'to') && isoDay(one.from) && isoDay(one.to)) {
      out[key] = { ...(typeof one.from === 'string' ? { from: one.from } : {}), ...(typeof one.to === 'string' ? { to: one.to } : {}) };
    } else throw new ApiError('bad-request', "That filter value isn't one Design Chamber reads.");
  }
  return out;
};

const clicksOf = (value: unknown): { column: string; value: string }[] | undefined => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > DATA_FILTERS_MAX) throw new ApiError('bad-request', 'The clicks are a short list.');
  return value.map((one) => {
    if (!isRec(one) || Object.keys(one).some((k) => k !== 'column' && k !== 'value') || !label(one.column) || !label(one.value)) throw new ApiError('bad-request', 'A click is { "column", "value" }.');
    return { column: one.column as string, value: one.value as string };
  });
};

/** A trace reference: a part, a slot, and the key of the point, cell or grouped slice (`parseTraceRef`, shared with the fake). */
const traceRefOf = (value: unknown): TraceRef => {
  const parsed = parseTraceRef(value);
  if ('refused' in parsed) throw new ApiError('bad-request', parsed.refused);
  return parsed.ref;
};

/** The words that run, in full. */
const textOf = (source: LiveSource): string => (source.kind === 'web' ? source.url : source.query);

/** The version to look at, or undefined for the page as it is now. Whether there is one is the store's to say. */
const versionOf = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !VERSION_ID_PATTERN.test(value)) throw new ApiError('bad-request', "That isn't a version.");
  return value;
};

// ---- the data page, read under the guard ----

const optionsOf = (page: PageFiles, datasets: EngineQuery['datasets']): Omit<EngineQuery, 'body'> => ({ definition: page.definition, datasets });

/** The page's datasets as the engine reads them. */
const engineInput = async (page: PageFiles, localeDateOrder: 'dmy' | 'mdy' | undefined, live: LiveInput): Promise<Omit<EngineQuery, 'body'>> => optionsOf(page, await pageDatasets(page, localeDateOrder, live));

/** Route 15's body, checked; each value is judged against its parameter's approved rule where it is used. */
/** The linked chat's agent, a hint for a refresh chat that has to be started. */
const agentOf = (agent: unknown): string | null => {
  if (agent === undefined || agent === null) return null;
  if (typeof agent !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(agent)) throw new ApiError('bad-request', "That isn't an agent's name.");
  return agent;
};
const refreshOf = (body: Rec): RefreshStart => {
  const { datasets, reason, agent, params } = body;
  if (datasets !== 'all' && !(Array.isArray(datasets) && datasets.length > 0 && datasets.length <= DATA_DATASETS_MAX)) throw new ApiError('bad-request', 'Say which sources to refresh.');
  if (reason !== 'click' && reason !== 'approve' && reason !== 'open') throw new ApiError('bad-request', 'Say what started the refresh.');
  const start: RefreshStart = { datasets: datasets === 'all' ? 'all' : datasets.map((one) => idOf(one, 'dataset')), reason, agent: agentOf(agent) };
  if (params === undefined) return start;
  // Opening a page, or approving, runs the values that were approved.
  if (reason !== 'click') throw new ApiError('bad-request', 'Values can only be chosen with a click on Refresh.');
  if (!isRec(params) || Object.keys(params).length > DATA_PARAMS_MAX) throw new ApiError('bad-request', 'The values are an object of parameter values.');
  const values: [string, string | number][] = Object.entries(params).map(([name, value]) => {
    if ((typeof value !== 'string' || value.length > DATA_PARAM_TEXT_MAX) && (typeof value !== 'number' || !Number.isFinite(value))) throw new ApiError('bad-request', 'Each value is text or a number.');
    return [name, value];
  });
  return { ...start, params: Object.fromEntries(values) };
};

/**
 * Registers:
 * - 'GET /data/:slug'
 * - 'POST /data/:slug/query'
 * - 'POST /data/:slug/trace'
 * - 'POST /data/:slug/rows'
 * - 'GET /data/:slug/parts/:part/picture'
 * - 'POST /data/:slug/sources/preview'
 * - 'POST /data/:slug/sources'
 * - 'POST /data/:slug/sources/:dataset/replace'
 * - 'POST /data/:slug/sources/:dataset/remove'
 * - 'POST /data/:slug/sources/undo'
 * - 'GET /data/:slug/approvals'
 * - 'POST /data/:slug/approvals'
 * - 'DELETE /data/:slug/approvals/:dataset'
 * - 'POST /data/:slug/held/:dataset'
 * - 'POST /data/:slug/refresh'
 * - 'GET /data/:slug/refresh'
 * - 'DELETE /data/:slug/refresh/:runId'
 * - 'POST /data/:slug/refresh/:runId/wait'
 * - 'PATCH /data/:slug/settings'
 * - 'POST /data/:slug/edits'
 * - 'PATCH /data/:slug/saved/:dataset'
 * - 'POST /data/:slug/saved/:dataset/undo'
 * - 'POST /data/:slug/duplicate'
 */
export function registerDataRoutes(
  router: Router,
  ctx: ServiceContext,
  /** `kinds` and `net` are test seams: the source kinds on offer, and how an address is looked up and connected to. */
  options: {
    keyFile: string;
    now?: () => number;
    kinds?: readonly SourceKind[];
    net?: Partial<FetchSourceDeps>;
    /** Every chat's turn events, for the refresh chat; without them only its status is watched. */
    turns?: Pick<TurnEvents, 'onSession'>;
    /** Test seam: the last look at `incoming/` when a refresh turn ends, instead of `ingest.ts`. */
    ingestNow?: (slug: string) => Promise<void>;
    /** Where agents leave rows: who says that a page's `incoming/` changed, and when the designs folder can be read. */
    drops?: { onIncoming: (listener: (slug: string) => void) => () => void; ready: () => Promise<void> };
  },
): void {
  /** Made on first use, so a build that never opens a data page makes no engine. */
  const service = (): DataService => ensureDataService(ctx, { keyFile: options.keyFile, ...(options.now === undefined ? {} : { now: options.now }), ...(options.kinds === undefined ? {} : { kinds: options.kinds }) });
  const sourceDeps = (): SourceDeps => {
    const data = service();
    return { ctx, staged: data.staged, versions: data.versions, forget: (slug) => data.engine.store.drop(pageKeyPrefix(slug)), now: data.now };
  };
  /** The page's datasets as the engine reads them, slash dates no value decides read in the window's order. */
  const inputOf = async (page: PageFiles): Promise<Omit<EngineQuery, 'body'>> => engineInput(page, await service().dateOrder(), await service().live(page));
  /** The page as it is now, or as a version holds it (AD-D17): to read only, and with today's live rows. */
  const pageAt = async (item: KnownItem, version: string | undefined): Promise<PageFiles> =>
    readPage(item.slug, item.dir, version === undefined ? undefined : versionFilesOf(await service().versions.readTree(item.slug, version)));
  /** What the page's project certifies, read only when there is a query to label. */
  const certifiedOf = async (page: PageFiles): Promise<Certified | null> =>
    service().kinds.includes('agent') && page.definition.datasets.some((one) => one.source.kind === 'agent') ? readCertified((await readArtifactState(page.dir))?.projectDirectory ?? null, ctx.settings.root()) : null;
  const pageNow = async (item: KnownItem, version?: string): Promise<DataPageResponse> => {
    const page = await pageAt(item, version);
    return pageResponse(page, await readPageLive(item.dir, item.slug, service().keyFile), service().engine.store, await service().dateOrder(), {
      ...(await service().live(item)),
      // A refresh belongs to the page, not to a version of it.
      runs: version === undefined ? refresh.list(item.slug) : [],
      failures: refresh.failures(item.slug),
      certified: await certifiedOf(page),
    });
  };
  const liveDeps = () => ({ keyFile: service().keyFile, now: service().now, log: ctx.log });

  const refreshDeps = {
    keyFile: options.keyFile,
    now: options.now ?? Date.now,
    log: ctx.log,
    locate: async (slug: string) => assertDataPage(ctx, slug),
    locked: <T>(slug: string, fn: () => Promise<T>) => service().locked(slug, fn),
    // Never a `files` change: rows arriving are not the agent writing.
    emit: (slug: string, dataChange: DataChangeReason) => void ctx.hub.emit({ slug, kind: 'data', dataChange }),
  };
  const agentRefresh = createAgentRefresh({
    ...refreshDeps,
    // Read when it is used: a test's context may have no host.
    host: {
      startSession: (input) => ctx.hostCalls.startSession(input),
      sendToSession: (sessionId, prompt) => ctx.hostCalls.sendToSession(sessionId, prompt),
      sessionStatus: (sessionId) => ctx.hostCalls.sessionStatus(sessionId),
      stopSession: (sessionId) => ctx.hostCalls.stopSession(sessionId),
    },
    ingestNow: options.ingestNow ?? ((slug) => ingest.ingestNow(slug)),
  });
  const ingest = createIngest({
    ...refreshDeps,
    kinds: options.kinds ?? DATA_SOURCE_KINDS_SHIPPED,
    runs: agentRefresh,
    pages: async () => (await ensureArtifactStore(ctx).list()).flatMap((one) => (one.type === 'data' ? [one.slug] : [])),
    dateOrder: () => service().dateOrder(),
    forget: (slug) => service().engine.store.drop(pageKeyPrefix(slug)),
  });
  const { drops } = options;
  /** Rows left while the service was off, or in a designs folder just chosen. */
  const readLeftovers = (): void => {
    if (drops !== undefined) void drops.ready().then(ingest.lookAll).catch((error: unknown) => ctx.log.warn('data.leftovers-not-read', { code: error instanceof ApiError ? error.code : 'error' }));
  };
  readLeftovers();
  const offDrops = drops?.onIncoming(ingest.look);
  const offChanges = ctx.hub.subscribe(({ slug, kind, files, dataChange }) => {
    if (slug === null) return;
    // Rows can be there before the page is, and a changed data.json may fit rows it didn't fit before.
    if (kind === 'added' || (kind === 'files' && files?.includes('data.json') === true)) ingest.look(slug);
    else if (kind === 'data' && dataChange === 'runs') ingest.followRuns(slug);
  });
  const offTurns = options.turns?.onSession(agentRefresh.onSession);
  const refresh = createRefresh({
    ...refreshDeps,
    agent: agentRefresh,
    kinds: options.kinds ?? DATA_SOURCE_KINDS_SHIPPED,
    dateOrder: () => service().dateOrder(),
    forget: (slug) => service().engine.store.drop(pageKeyPrefix(slug)),
    ...(options.net === undefined ? {} : { net: options.net }),
  });
  const offRoot = ctx.settings.onRootChange(() => {
    void refresh.stopAll();
    void ingest.stop();
    readLeftovers();
  });
  ctx.onDispose(() => {
    offRoot();
    offTurns?.();
    offDrops?.();
    offChanges();
    return Promise.all([refresh.stopAll(), ingest.stop()]).then(() => undefined);
  });
  const webShipped = (): void => {
    if (!service().kinds.includes('web')) throw new ApiError('invalid', kindLaterSentence('web'));
  };

  // Embedded parts (AD-D18): the bundler draws a design's `<img data-dc-part>` with this page reading, under the same
  // data guard as every route here. Nothing is made until a design embeds a part.
  const offParts = registerPartPictures(
    createPartPictures({
      root: () => ctx.settings.root(),
      locate: async (slug) => {
        try {
          const item = await assertDataPage(ctx, slug);
          return { slug: item.slug, dir: item.dir };
        } catch (error) {
          if (error instanceof ApiError) return null;
          throw error;
        }
      },
      read: readPage,
      input: inputOf,
      engine: () => service().engine,
      asOfLine: async (iso) => asOfLine(iso, { locale: dataCheckLocale(await readWindowLocale(viewFileBeside(options.keyFile))).locale, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    }),
  );
  ctx.onDispose(offParts);

  // The ways out (AD-D19, WP-D8): the export job engine's data kinds read a page through this same guard and readers.
  setDataExportSource(ctx, {
    locate: async (slug) => {
      const item = await assertDataPage(ctx, slug);
      return { slug: item.slug, dir: item.dir };
    },
    read: readPage,
    input: inputOf,
    engine: () => service().engine,
    viewFile: () => viewFileBeside(options.keyFile),
  });

  router.on('GET /data/:slug', async ({ params, query }): Promise<DataPageResponse> => {
    if (query.getAll('version').length > 1) throw new ApiError('bad-request', 'Give "version" once.');
    const version = versionOf(query.get('version') ?? undefined);
    const item = await assertDataPage(ctx, params.slug);
    const page = await pageNow(item, version);
    // Comments that can't be read never stop the page: it just draws without pins.
    const comments = await ensureArtifactStore(ctx).detail(item.slug).then((detail) => detail.comments, () => undefined);
    return comments === undefined ? page : { ...page, comments };
  });

  router.on('POST /data/:slug/query', async ({ params, body }): Promise<DataResultsResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['filters', 'clicks', 'version', 'parts', 'view', 'step']);
    const filters = filtersOf(input.filters);
    const clicks = clicksOf(input.clicks);
    const version = versionOf(input.version);
    const view = input.view ?? 'dashboard';
    if (view !== 'dashboard' && view !== 'story') throw new ApiError('bad-request', 'Ask for the "dashboard" or the "story".');
    let parts: DataId[] | undefined;
    if (input.parts !== undefined) {
      if (!Array.isArray(input.parts) || input.parts.length > DATA_PARTS_MAX) throw new ApiError('bad-request', `Ask for at most ${DATA_PARTS_MAX} parts.`);
      parts = input.parts.map((one) => idOf(one, 'part'));
    }
    const step = input.step === undefined ? undefined : idOf(input.step, 'story step');
    const page = await pageAt(item, version);
    const answer = await service().engine.query({
      ...(await inputOf(page)),
      body: { filters, view, ...(clicks !== undefined ? { clicks } : {}), ...(parts !== undefined ? { parts } : {}), ...(step !== undefined ? { step } : {}) },
    });
    const onShow = versionOnShow(page, service().kinds);
    return onShow === undefined ? answer : { ...answer, version: onShow };
  });

  router.on('POST /data/:slug/trace', async ({ params, body }): Promise<DataTraceResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['ref', 'filters', 'version']);
    const ref = traceRefOf(input.ref);
    const filters = filtersOf(input.filters);
    const page = await pageAt(item, versionOf(input.version));
    const traced = await service().engine.trace({ ...(await inputOf(page)), body: { filters, view: 'dashboard' } }, ref);
    if (!traced.ok) throw new ApiError('not-found', traced.message);
    const trace = traced.trace;
    const dataset = page.definition.datasets.find((one) => one.id === trace.dataset.id);
    const source = dataset?.source;
    const text =
      source === undefined
        ? trace.dataset.title
        : source.kind === 'file'
          ? sourceFileName(source.path)
          : source.kind === 'saved'
            ? 'Rows saved in this page'
            : source.kind === 'calc'
              ? `Worked out from ${page.definition.datasets.find((one) => one.id === source.from)?.title ?? source.from}`
              : textOf(shownSource(source));
    return {
      // A value that can't be worked out shows why beside it; otherwise the reason is the engine's alone.
      shown: trace.raw === null && trace.reason !== null ? `${trace.shown} (${trace.reason})` : trace.shown,
      raw: trace.raw,
      dataset: trace.dataset,
      columns: trace.columns,
      rowsUsed: trace.rowsUsed,
      rowsTotal: trace.rowsTotal,
      filters: trace.filters,
      formula: trace.formula,
      source: { kind: source?.kind ?? 'file', text, lines: text.split('\n').length, age: null, mark: null },
      ...(trace.group === undefined ? {} : { group: trace.group }),
    };
  });

  router.on('POST /data/:slug/rows', async ({ params, body }): Promise<DataRowsResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['dataset', 'ref', 'filters', 'offset', 'limit', 'version']);
    const version = versionOf(input.version);
    const dataset = input.dataset === undefined ? undefined : idOf(input.dataset, 'dataset');
    const ref = input.ref === undefined ? undefined : traceRefOf(input.ref);
    if (dataset === undefined && ref === undefined) throw new ApiError('bad-request', 'Ask for the rows of a dataset or of a number.');
    const filters = filtersOf(input.filters);
    const offset = input.offset;
    const limit = input.limit;
    if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > DATA_ROWS_MAX) throw new ApiError('bad-request', 'The offset is a whole number from 0.');
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > DATA_TABLE_PAGE_ROWS) throw new ApiError('bad-request', `Ask for 1 to ${DATA_TABLE_PAGE_ROWS} rows at a time.`);
    if (ref !== undefined && offset >= DATA_SHOW_ROWS_MAX) throw new ApiError('bad-request', `A number shows its first ${DATA_SHOW_ROWS_MAX} rows.`);
    const page = await pageAt(item, version);
    if (dataset !== undefined && !page.definition.datasets.some((one) => one.id === dataset)) throw new ApiError('not-found', "That dataset isn't on this page.");
    const rows = await service().engine.rows({ ...(await inputOf(page)), body: { filters, view: 'dashboard' } }, { ...(dataset !== undefined ? { dataset } : {}), ...(ref !== undefined ? { ref } : {}), offset, limit });
    if (!rows.ok) throw new ApiError('invalid', rows.message);
    return { columns: rows.columns, rows: rows.rows, total: rows.total, ...(rows.text === undefined ? {} : { text: rows.text }) };
  });

  router.on('GET /data/:slug/parts/:part/picture', async ({ params, query }): Promise<DataPictureResponse> => {
    assertDataId(params.part);
    const item = await assertDataPage(ctx, params.slug);
    const asked: Record<string, string | undefined> = {};
    for (const key of new Set(query.keys())) {
      if (query.getAll(key).length > 1) throw new ApiError('bad-request', `Give "${key.slice(0, 40)}" once.`);
      asked[key] = query.get(key) ?? undefined;
    }
    const size = pictureSizeOf(asked);
    const page = await readPage(item.slug, item.dir);
    return partPicture(service().engine, await inputOf(page), params.part, size);
  });

  router.on('POST /data/:slug/sources/preview', async ({ params, body }): Promise<DataPreviewResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['uploadId', 'dataset', 'web', 'read', 'sheet', 'name', 'columns']);
    if ([input.uploadId, input.dataset, input.web].filter((one) => one !== undefined).length !== 1) throw new ApiError('bad-request', "Preview an upload, one of the page's sources or a web address, one of the three.");
    const sheet = sheetNameOf(input.sheet);
    const read = readOptionsOf(input.read);
    const columns = columnHintsOf(input.columns);
    const uploadId = input.uploadId;
    if (uploadId !== undefined && (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId))) throw new ApiError('not-found', 'That upload is gone or has expired. Add the file again.');
    const dataset = input.dataset === undefined ? undefined : idOf(input.dataset, 'dataset');
    const name = typeof input.name === 'string' && input.name.length <= 255 ? input.name : 'data.csv';
    const order = await service().dateOrder();
    const web = { staged: service().staged, previews: service().webPreviews, refresh };
    if (input.web !== undefined) {
      webShipped();
      if (sheet !== undefined) throw new ApiError('invalid', SHEETS_ONLY);
      return previewWeb(web, item.slug, approvedWebOf(input.web), read, order);
    }
    if (typeof uploadId === 'string') return (await previewWebAgain(web, item.slug, uploadId, read, order)) ?? previewUpload(service().staged, uploadId, read, name, order, sheet, columns);
    // Safe: exactly one of the three is set (checked above), and it is this one.
    return previewDataset(await readPage(item.slug, item.dir), dataset as DataId, read, order, sheet, columns);
  });

  router.on('POST /data/:slug/sources', async ({ params, body }): Promise<DataPageResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['uploadId', 'name', 'read', 'sheet', 'columns', 'baseSha', 'web']);
    if (input.web !== undefined) {
      webShipped();
      if (input.sheet !== undefined) throw new ApiError('invalid', SHEETS_ONLY);
      const data = service();
      await addWebSource({ ...sourceDeps(), previews: data.webPreviews, live: liveDeps(), locked: data.locked }, item.slug, item.dir, { uploadId: input.uploadId, name: input.name, read: input.read, columns: input.columns, baseSha: input.baseSha, web: approvedWebOf(input.web) });
      return pageNow(item);
    }
    // An answer fetched from an address is only ever added as that address.
    if (typeof input.uploadId === 'string' && service().webPreviews.has(input.uploadId)) throw new ApiError('conflict', PREVIEW_AGAIN);
    await addSource(sourceDeps(), item.slug, item.dir, { uploadId: input.uploadId, name: input.name, read: input.read, columns: input.columns, baseSha: input.baseSha, ...(input.sheet !== undefined ? { sheet: input.sheet } : {}) });
    return pageNow(item);
  });

  router.on('POST /data/:slug/sources/:dataset/replace', async ({ params, body }): Promise<DataPageResponse> => {
    assertDataId(params.dataset);
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['uploadId', 'sheet']);
    await replaceSource(sourceDeps(), item.slug, item.dir, params.dataset, { uploadId: input.uploadId, sheet: input.sheet });
    return pageNow(item);
  });

  router.on('POST /data/:slug/sources/:dataset/remove', async ({ params, body }): Promise<RemoveDataSourceResponse> => {
    assertDataId(params.dataset);
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['baseSha']);
    return removeSource(sourceDeps(), service().undos, item.slug, item.dir, params.dataset, { baseSha: input.baseSha });
  });

  router.on('POST /data/:slug/sources/undo', async ({ params, body }): Promise<DataPageResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['undoId']);
    await undoRemove(sourceDeps(), service().undos, item.slug, item.dir, { undoId: input.undoId });
    return pageNow(item);
  });

  const approvalsNow = async (item: KnownItem): Promise<DataApprovalsResponse> => ({ approvals: approvalViews(await readPage(item.slug, item.dir), (await readPageLive(item.dir, item.slug, service().keyFile)).live) });
  /** Runs an approval change alone on its page, tells the windows when it changed something, and answers the list. */
  const changeApprovals = async (item: KnownItem, change: () => Promise<boolean>): Promise<DataApprovalsResponse> => {
    if (await service().locked(item.slug, change)) ctx.hub.emit({ slug: item.slug, kind: 'data', dataChange: 'approvals' });
    return approvalsNow(item);
  };
  onProjectPicked(ctx, async (slug, project) => {
    const item = await assertDataPage(ctx, slug);
    // Not saved: the approval names no project or another one, so the next refresh asks again and nothing runs there.
    await changeApprovals(item, () => signPickedProject(liveDeps(), item.slug, item.dir, project)).catch((error: unknown) => ctx.log.warn('data.project-not-signed', { slug, code: error instanceof ApiError ? error.code : 'error' }));
  });
  router.on('GET /data/:slug/approvals', async ({ params }): Promise<DataApprovalsResponse> => approvalsNow(await assertDataPage(ctx, params.slug)));

  router.on('POST /data/:slug/approvals', async ({ params, body }): Promise<DataApprovalsResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['decisions', 'refreshNow', 'agent', 'project']);
    const decisions = decisionsOf(input);
    const project = shownProjectOf(input.project);
    const agent = agentOf(input.agent);
    const answer = await changeApprovals(item, async () => decideApprovals(liveDeps(), await readPage(item.slug, item.dir), decisions, project));
    const approved = decisions.filter((one) => one.decision === 'approve').map((one) => one.dataset);
    // The decision is saved: a source that can't start says why in its own status, and never undoes the answer.
    if (input.refreshNow === true && approved.length > 0) await refresh.start(item, { datasets: approved, reason: 'approve', agent }).catch((error: unknown) => ctx.log.warn('data.refresh-not-started', { slug: item.slug, code: error instanceof ApiError ? error.code : 'error' }));
    return answer;
  });

  router.on('DELETE /data/:slug/approvals/:dataset', async ({ params }): Promise<DataApprovalsResponse> => {
    const dataset = assertDataId(params.dataset);
    const item = await assertDataPage(ctx, params.slug);
    return changeApprovals(item, async () => removeApproval(liveDeps(), await readPage(item.slug, item.dir), dataset));
  });

  router.on('POST /data/:slug/held/:dataset', async ({ params, body }): Promise<DataPageResponse> => {
    const dataset = assertDataId(params.dataset);
    const item = await assertDataPage(ctx, params.slug);
    const { hash, at, pageHash, approves, decision, project } = bodyOf(body, ['hash', 'at', 'pageHash', 'approves', 'decision', 'project']);
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) throw new ApiError('bad-request', 'Name the text you read with "hash".');
    if (typeof pageHash !== 'string' || !/^[0-9a-f]{64}$/.test(pageHash)) throw new ApiError('bad-request', 'Name the query the page showed with "pageHash".');
    if (typeof at !== 'string' || at.length > 40 || Number.isNaN(Date.parse(at))) throw new ApiError('bad-request', 'Say which rows you read with "at".');
    if (typeof approves !== 'boolean') throw new ApiError('bad-request', '"approves" is true or false.');
    if (decision !== 'approve' && decision !== 'discard') throw new ApiError('bad-request', 'Use the held rows or discard them.');
    await ingest.decideHeld(item, dataset, { hash, at, pageHash, approves, decision, project: shownProjectOf(project) });
    return pageNow(item);
  });

  router.on('POST /data/:slug/refresh', async ({ params, body }): Promise<RefreshResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    return refresh.start(item, refreshOf(bodyOf(body, ['datasets', 'reason', 'agent', 'params'])));
  });

  router.on('GET /data/:slug/refresh', async ({ params }): Promise<RefreshResponse> => ({ runs: refresh.list((await assertDataPage(ctx, params.slug)).slug), skipped: [] }));

  router.on('DELETE /data/:slug/refresh/:runId', async ({ params }): Promise<OkResponse> => {
    const runId = assertRunId(params.runId);
    refresh.stop((await assertDataPage(ctx, params.slug)).slug, runId);
    return { ok: true };
  });

  router.on('POST /data/:slug/refresh/:runId/wait', async ({ params }): Promise<RefreshResponse> => {
    const runId = assertRunId(params.runId);
    return { runs: refresh.wait((await assertDataPage(ctx, params.slug)).slug, runId), skipped: [] };
  });

  router.on('PATCH /data/:slug/settings', async ({ params, body }): Promise<DataPageResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['cacheAge', 'cacheAgeBySource', 'refreshOnOpen', 'noticeShown']);
    if (Object.keys(input).length === 0) throw new ApiError('bad-request', 'Say which setting to change.');
    const age = (value: unknown): CacheAge | null => {
      if (value === null) return null;
      if (typeof value !== 'string' || !CACHE_AGES.has(value)) throw new ApiError('bad-request', "That isn't a cache age Design Chamber knows.");
      // Safe: CACHE_AGES holds exactly the CacheAge values.
      return value as CacheAge;
    };
    const cacheAge = input.cacheAge === undefined ? undefined : age(input.cacheAge);
    let bySource: Record<DataId, CacheAge | null> | undefined;
    if (input.cacheAgeBySource !== undefined) {
      if (!isRec(input.cacheAgeBySource) || Object.keys(input.cacheAgeBySource).length > DATA_DATASETS_MAX) throw new ApiError('bad-request', 'The cache ages are an object of source names.');
      bySource = Object.create(null) as Record<DataId, CacheAge | null>;
      for (const [id, value] of Object.entries(input.cacheAgeBySource)) bySource[idOf(id, 'dataset')] = age(value);
    }
    if (input.refreshOnOpen !== undefined && typeof input.refreshOnOpen !== 'boolean') throw new ApiError('bad-request', '"refreshOnOpen" is true or false.');
    if (input.noticeShown !== undefined && input.noticeShown !== true) throw new ApiError('bad-request', '"noticeShown" can only be set to true.');
    const data = service();
    await data.locked(item.slug, async () => {
      const page = await readPage(item.slug, item.dir);
      if (bySource !== undefined) {
        for (const id of Object.keys(bySource)) {
          if (!page.definition.datasets.some((one) => one.id === id)) throw new ApiError('not-found', "That source isn't on this page any more.");
        }
      }
      await updateLive(liveDeps(), item.slug, item.dir, 'settings', (next) => {
        if (cacheAge !== undefined) next.settings.cacheAge = cacheAge;
        if (bySource !== undefined) {
          for (const [id, value] of Object.entries(bySource)) {
            if (value === null) delete next.settings.cacheAgeBySource[id];
            else next.settings.cacheAgeBySource[id] = value;
          }
        }
        if (input.refreshOnOpen !== undefined) next.settings.refreshOnOpen = input.refreshOnOpen === true;
        if (input.noticeShown === true) next.noticeShown = true;
        return true;
      });
    });
    ctx.hub.emit({ slug: item.slug, kind: 'data', dataChange: 'settings' });
    return pageNow(item);
  });

  router.on('POST /data/:slug/edits', async ({ params, body }): Promise<DataPageResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['baseSha', 'ops']);
    await editData(sourceDeps(), item.slug, item.dir, { baseSha: input.baseSha, ops: input.ops });
    return pageNow(item);
  });

  router.on('PATCH /data/:slug/saved/:dataset', async ({ params, body }): Promise<SavedRowsResponse> => {
    assertDataId(params.dataset);
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['baseSha', 'ops']);
    return patchSaved(sourceDeps(), service().savedUndos, item.slug, item.dir, params.dataset, { baseSha: input.baseSha, ops: input.ops });
  });

  router.on('POST /data/:slug/saved/:dataset/undo', async ({ params, body }): Promise<SavedRowsResponse> => {
    assertDataId(params.dataset);
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['undoId']);
    return undoSaved(sourceDeps(), service().savedUndos, item.slug, item.dir, params.dataset, { undoId: input.undoId });
  });

  router.on('POST /data/:slug/duplicate', async ({ params, body }): Promise<DuplicateDataResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const { title, keepApprovals } = bodyOf(body, ['title', 'keepApprovals']);
    if (typeof title !== 'string' || title.trim() === '' || title.length > TITLE_MAX) throw new ApiError('bad-request', 'Give the copy a title.');
    if (typeof keepApprovals !== 'boolean') throw new ApiError('bad-request', '"keepApprovals" is true or false.');
    const deps = { ...liveDeps(), root: ctx.settings.root(), store: ensureArtifactStore(ctx) };
    // Under the source's lock, so nothing this service writes there changes while it is copied.
    const slug = await service().locked(item.slug, () => duplicatePage(deps, item, { title, keepApprovals }));
    ctx.hub.emit({ slug, kind: 'added', origin: 'user' });
    return { slug };
  });
}
