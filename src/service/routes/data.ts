// Data page routes (documentation/specs/phase-4-data-technical.md §4, rows 1 to 23). The router has already checked
// the bearer token and refused encoded separators and NUL in every path parameter.
//
// Every handler checks its id parameters against their patterns (`:dataset` and `:part` by `DATA_ID_PATTERN`, `:runId`
// by `DATA_RUN_ID_PATTERN`) and runs the data guard (`assertDataPage`: the slug pattern and containment, the folder's
// classification, `assertKnownType`, then the type) before anything is read; a data page of a build that does not ship
// the type, or a newer one, is 409 with nothing read or written.
//
// WP-D1d builds routes 1 to 10 and 19 (read, query, trace, rows, picture, preview, add, replace, remove, undo,
// settings); WP-D3 builds routes 20 to 22 (hand edits, saved rows and their undo). The rest answer "Not built yet."
// until their work package: approvals, held rows and refresh runs are Phase 5's (live sources), duplicate is later.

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
import type { CacheAge, DataId, FilterValue, TraceRef } from '../../shared/data/types.ts';
import {
  DATA_DATASETS_MAX,
  DATA_FILTER_OPTIONS_MAX,
  DATA_FILTERS_MAX,
  DATA_ID_PATTERN,
  DATA_LABEL_MAX,
  DATA_PARTS_MAX,
  DATA_ROWS_MAX,
  DATA_RUN_ID_PATTERN,
  DATA_SHOW_ROWS_MAX,
  DATA_TABLE_PAGE_ROWS,
  UPLOAD_ID_PATTERN,
} from '../../shared/limits.ts';
import { ensureArtifactStore, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import type { EngineQuery } from '../data/engine.ts';
import { dataCheckLocale } from '../data/check-adapter.ts';
import { readWindowLocale, viewFileBeside } from '../data/date-order.ts';
import { setDataExportSource } from '../data/export-kinds.ts';
import { DataKeyError, ensureDataKey, readDataKey } from '../data/key.ts';
import { CACHE_AGES, readLive, writeLive } from '../data/live.ts';
import { pageDatasets, pageKeyPrefix, pageResponse, readPage, sourceFileName, type PageFiles } from '../data/page.ts';
import { createPartPictures, partPicture, pictureSizeOf } from '../data/part-picture.ts';
import { registerPartPictures } from '../bundle.ts';
import { addSource, previewDataset, previewUpload, readOptionsOf, removeSource, replaceSource, undoRemove, type SourceDeps } from '../data/sources.ts';
import { editData } from '../data/edits.ts';
import { patchSaved, undoSaved } from '../data/saved.ts';
import { ensureDataService, type DataService } from '../data/service.ts';
import { notBuilt } from './whiteboards.ts';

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
const filtersOf = (value: unknown): Record<DataId, FilterValue> => {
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

/** A query for an older version's numbers is WP-D3's (AD-D17). */
const refuseVersion = (value: unknown): void => {
  if (value !== undefined) throw new ApiError('invalid', "Numbers for an older version can't be shown in this version of Design Chamber.");
};

// ---- the data page, read under the guard ----

const optionsOf = (page: PageFiles, datasets: EngineQuery['datasets']): Omit<EngineQuery, 'body'> => ({ definition: page.definition, datasets });

/** The page's datasets as the engine reads them. */
const engineInput = async (page: PageFiles, localeDateOrder: 'dmy' | 'mdy' | undefined): Promise<Omit<EngineQuery, 'body'>> => optionsOf(page, await pageDatasets(page, localeDateOrder));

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
export function registerDataRoutes(router: Router, ctx: ServiceContext, options: { keyFile: string; now?: () => number }): void {
  /** Made on first use, so a build that never opens a data page makes no engine. */
  const service = (): DataService => ensureDataService(ctx, options);
  const sourceDeps = (): SourceDeps => {
    const data = service();
    return { ctx, staged: data.staged, versions: data.versions, forget: (slug) => data.engine.store.drop(pageKeyPrefix(slug)), now: data.now };
  };
  /** The page's datasets as the engine reads them, slash dates no value decides read in the window's order. */
  const inputOf = async (page: PageFiles): Promise<Omit<EngineQuery, 'body'>> => engineInput(page, await service().dateOrder());
  /** The key, when there is one (a read never makes it). */
  const keyNow = async (): Promise<Buffer | null> => readDataKey(service().keyFile).catch(() => null);
  const pageNow = async (item: KnownItem): Promise<DataPageResponse> => {
    const page = await readPage(item.slug, item.dir);
    return pageResponse(page, await readLive(item.dir, item.slug, await keyNow()), service().engine.store, await service().dateOrder());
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

  router.on('GET /data/:slug', async ({ params }): Promise<DataPageResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const page = await pageNow(item);
    // Comments that can't be read never stop the page: it just draws without pins.
    const comments = await ensureArtifactStore(ctx).detail(item.slug).then((detail) => detail.comments, () => undefined);
    return comments === undefined ? page : { ...page, comments };
  });

  router.on('POST /data/:slug/query', async ({ params, body }): Promise<DataResultsResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['filters', 'clicks', 'version', 'parts', 'view', 'step']);
    const filters = filtersOf(input.filters);
    const clicks = clicksOf(input.clicks);
    refuseVersion(input.version);
    const view = input.view ?? 'dashboard';
    if (view !== 'dashboard' && view !== 'story') throw new ApiError('bad-request', 'Ask for the "dashboard" or the "story".');
    let parts: DataId[] | undefined;
    if (input.parts !== undefined) {
      if (!Array.isArray(input.parts) || input.parts.length > DATA_PARTS_MAX) throw new ApiError('bad-request', `Ask for at most ${DATA_PARTS_MAX} parts.`);
      parts = input.parts.map((one) => idOf(one, 'part'));
    }
    const step = input.step === undefined ? undefined : idOf(input.step, 'story step');
    const page = await readPage(item.slug, item.dir);
    return service().engine.query({
      ...(await inputOf(page)),
      body: { filters, view, ...(clicks !== undefined ? { clicks } : {}), ...(parts !== undefined ? { parts } : {}), ...(step !== undefined ? { step } : {}) },
    });
  });

  router.on('POST /data/:slug/trace', async ({ params, body }): Promise<DataTraceResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['ref', 'filters', 'version']);
    const ref = traceRefOf(input.ref);
    const filters = filtersOf(input.filters);
    refuseVersion(input.version);
    const page = await readPage(item.slug, item.dir);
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
              : trace.dataset.title;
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
    const input = bodyOf(body, ['dataset', 'ref', 'filters', 'offset', 'limit']);
    const dataset = input.dataset === undefined ? undefined : idOf(input.dataset, 'dataset');
    const ref = input.ref === undefined ? undefined : traceRefOf(input.ref);
    if (dataset === undefined && ref === undefined) throw new ApiError('bad-request', 'Ask for the rows of a dataset or of a number.');
    const filters = filtersOf(input.filters);
    const offset = input.offset;
    const limit = input.limit;
    if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > DATA_ROWS_MAX) throw new ApiError('bad-request', 'The offset is a whole number from 0.');
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > DATA_TABLE_PAGE_ROWS) throw new ApiError('bad-request', `Ask for 1 to ${DATA_TABLE_PAGE_ROWS} rows at a time.`);
    if (ref !== undefined && offset >= DATA_SHOW_ROWS_MAX) throw new ApiError('bad-request', `A number shows its first ${DATA_SHOW_ROWS_MAX} rows.`);
    const page = await readPage(item.slug, item.dir);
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
    const input = bodyOf(body, ['uploadId', 'dataset', 'read', 'sheet', 'name']);
    if ((input.uploadId === undefined) === (input.dataset === undefined)) throw new ApiError('bad-request', 'Preview an upload or one of the page\'s sources, one of the two.');
    if (input.sheet !== undefined) throw new ApiError('invalid', 'Design Chamber reads XLSX in a later version, so save it as CSV first, then add it.');
    const read = readOptionsOf(input.read);
    const uploadId = input.uploadId;
    if (uploadId !== undefined && (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId))) throw new ApiError('not-found', 'That upload is gone or has expired. Add the file again.');
    const dataset = input.dataset === undefined ? undefined : idOf(input.dataset, 'dataset');
    const name = typeof input.name === 'string' && input.name.length <= 255 ? input.name : 'data.csv';
    const order = await service().dateOrder();
    if (typeof uploadId === 'string') return previewUpload(service().staged, uploadId, read, name, order);
    // Safe: exactly one of the two is set (checked above), and it is not the upload.
    return previewDataset(await readPage(item.slug, item.dir), dataset as DataId, read, order);
  });

  router.on('POST /data/:slug/sources', async ({ params, body }): Promise<DataPageResponse> => {
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['uploadId', 'name', 'read', 'sheet', 'columns', 'baseSha']);
    await addSource(sourceDeps(), item.slug, item.dir, { uploadId: input.uploadId, name: input.name, read: input.read, columns: input.columns, baseSha: input.baseSha, ...(input.sheet !== undefined ? { sheet: input.sheet } : {}) });
    return pageNow(item);
  });

  router.on('POST /data/:slug/sources/:dataset/replace', async ({ params, body }): Promise<DataPageResponse> => {
    assertDataId(params.dataset);
    const item = await assertDataPage(ctx, params.slug);
    const input = bodyOf(body, ['uploadId']);
    await replaceSource(sourceDeps(), item.slug, item.dir, params.dataset, { uploadId: input.uploadId });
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

  router.on('GET /data/:slug/approvals', async ({ params }): Promise<DataApprovalsResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/approvals', async ({ params }): Promise<DataApprovalsResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('DELETE /data/:slug/approvals/:dataset', async ({ params }): Promise<DataApprovalsResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/held/:dataset', async ({ params }): Promise<DataPageResponse> => {
    assertDataId(params.dataset);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/refresh', async ({ params }): Promise<RefreshResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('GET /data/:slug/refresh', async ({ params }): Promise<RefreshResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('DELETE /data/:slug/refresh/:runId', async ({ params }): Promise<OkResponse> => {
    assertRunId(params.runId);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });

  router.on('POST /data/:slug/refresh/:runId/wait', async ({ params }): Promise<RefreshResponse> => {
    assertRunId(params.runId);
    await assertDataPage(ctx, params.slug);
    return notBuilt();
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
      let key: Buffer;
      try {
        key = await ensureDataKey(data.keyFile);
      } catch (error) {
        const reason = error instanceof DataKeyError ? error.message : 'its settings folder could not be written';
        ctx.log.warn('data.key-unavailable', { slug: item.slug, code: error instanceof DataKeyError ? 'key' : ((error as NodeJS.ErrnoException).code ?? 'error') });
        // A key file Design Chamber didn't make (or one in use) is the user's to fix: a refusal, not a fault.
        throw new ApiError(error instanceof DataKeyError ? 'invalid' : 'internal', `Design Chamber couldn't save your settings: ${reason}.`);
      }
      const before = await readLive(item.dir, item.slug, key);
      const next = { ...before.live, settings: { ...before.live.settings, cacheAgeBySource: { ...before.live.settings.cacheAgeBySource } } };
      if (cacheAge !== undefined) next.settings.cacheAge = cacheAge;
      if (bySource !== undefined) {
        for (const [id, value] of Object.entries(bySource)) {
          if (value === null) delete next.settings.cacheAgeBySource[id];
          else next.settings.cacheAgeBySource[id] = value;
        }
      }
      if (input.refreshOnOpen !== undefined) next.settings.refreshOnOpen = input.refreshOnOpen === true;
      if (input.noticeShown === true) next.noticeShown = true;
      await writeLive(item.dir, item.slug, key, before, next);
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

  router.on('POST /data/:slug/duplicate', async ({ params }): Promise<DuplicateDataResponse> => {
    await assertDataPage(ctx, params.slug);
    return notBuilt();
  });
}
