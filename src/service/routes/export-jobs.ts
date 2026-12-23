// Export job routes (documentation/specs/phase-3-technical.md §4 rows 1 to 5, AD-1). The router has
// already checked the bearer token and refused encoded separators and NUL in `:slug` and `:jobId`
// before a handler runs. Bodies are closed: an unknown key, a wrong type or an id that does not match
// its pattern is a 400 before anything is read. The slug goes through `assertSlug` and the store; job
// ids through `EXPORT_JOB_ID_PATTERN`; every file the engine writes is staged under the export folder
// (`export/deliver.ts`) and moved into it with a name that never replaces a file.

import { BOARD_EXPORT_KINDS, DATA_EXPORT_KINDS, type BoardExportOptions, type BoardExportWhat, type DataCsvExportOptions, type ExportJobBody, type ExportJobResponse, type ExportJobsResponse, type ExportLength, type ExportPlanBody, type ExportPlanResponse, type ExportWhat, type OkResponse, type WallShowAt } from '../../shared/api.ts';
import { BOARD_CLIPBOARD_ITEMS_MAX, BOARD_ID_PATTERN, DATA_ID_PATTERN, FLOW_NAME_MAX, SCREEN_ID_PATTERN, SCREENS_MAX, VERSION_ID_PATTERN, VIEWPORT_ID_PATTERN, VIEWPORTS_MAX } from '../../shared/limits.ts';
import type { ServiceContext } from '../context.ts';
import { ensureExportJobs } from '../export/engine.ts';
import { ApiError, type Router } from '../http.ts';
import { assertSlug } from '../paths.ts';
import { filtersOf } from './data.ts';

const BAD_BODY = "That export request isn't one Design Chamber understands.";

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const refuse = (message: string = BAD_BODY): ApiError => new ApiError('bad-request', message);

const closed = (value: unknown, keys: readonly string[], required: readonly string[] = keys): Obj => {
  if (!isObject(value)) throw refuse();
  if (Object.keys(value).some((key) => !keys.includes(key))) throw refuse();
  if (required.some((key) => !Object.hasOwn(value, key))) throw refuse();
  return value;
};

const idList = (value: unknown, pattern: RegExp, max: number): string[] => {
  if (!Array.isArray(value) || value.length > max) throw refuse();
  if (!value.every((id): id is string => typeof id === 'string' && pattern.test(id))) throw refuse();
  if (new Set(value).size !== value.length) throw refuse();
  return [...value];
};

const parseWhat = (value: unknown): ExportWhat => {
  const what = closed(value, ['scope', 'screens', 'wall'], ['scope']);
  if (what.scope === 'all' && what.screens === undefined && what.wall === undefined) return { scope: 'all' };
  // Phase 4 AD-C4: the open wall, by id (the runner checks the canvas has it).
  if (what.scope === 'wall' && what.screens === undefined) {
    if (typeof what.wall !== 'string' || !SCREEN_ID_PATTERN.test(what.wall)) throw refuse();
    return { scope: 'wall', wall: what.wall };
  }
  if (what.scope === 'screens' && what.wall === undefined) {
    const screens = idList(what.screens, SCREEN_ID_PATTERN, SCREENS_MAX);
    if (screens.length === 0) throw refuse('Choose at least one screen.');
    return { scope: 'screens', screens };
  }
  throw refuse();
};

const parseLength = (value: unknown): ExportLength => {
  if (value === 'full' || value === 'visible') return value;
  throw refuse();
};

const parseViewports = (value: unknown): string[] => {
  const viewports = idList(value, VIEWPORT_ID_PATTERN, VIEWPORTS_MAX);
  if (viewports.length === 0) throw refuse('Choose at least one size.');
  return viewports;
};

const parseVersion = (value: unknown): { version?: string } => {
  if (value === undefined) return {};
  if (typeof value !== 'string' || !VERSION_ID_PATTERN.test(value)) throw refuse('That is not a saved version.');
  return { version: value };
};

/**
 * Longest key or value in a Show at choice: flow and row keys are lowercased names of up to
 * `FLOW_NAME_MAX` characters (lowercasing can lengthen a few letters), screen and viewport ids are shorter.
 */
export const SHOW_AT_ID_MAX = FLOW_NAME_MAX * 3;

/** One Show at map: a plain object of at most `SCREENS_MAX` string ids to string viewport ids. */
const choiceMap = (value: unknown): Record<string, string> => {
  if (!isObject(value)) throw refuse();
  const entries = Object.entries(value);
  if (entries.length > SCREENS_MAX) throw refuse();
  const checked: [string, string][] = [];
  for (const [key, id] of entries) {
    if (key.length > SHOW_AT_ID_MAX || typeof id !== 'string' || id.length > SHOW_AT_ID_MAX) throw refuse();
    checked.push([key, id]);
  }
  // `fromEntries` defines own properties, so a "__proto__" key stays a plain key; ids the design lacks are ignored later.
  return Object.fromEntries(checked);
};

/** The wall's Show at choices: absent, or all three maps and nothing else. */
const parseShowAt = (value: unknown): { showAt?: WallShowAt } => {
  if (value === undefined) return {};
  const showAt = closed(value, ['direction', 'flow', 'row']);
  return { showAt: { direction: choiceMap(showAt.direction), flow: choiceMap(showAt.flow), row: choiceMap(showAt.row) } };
};

/** A data export body that names a filter (Phase 5's filters are not part of any export in this version). */
export const DATA_FILTERS_LATER_SENTENCE = 'Exports with filters come in a later version of Design Chamber. Export without them.';

/** `filters` of a part's CSV: absent or empty, nothing else (a CSV holds the whole table). */
const noFilters = (value: unknown): Record<string, never> => {
  if (value === undefined) return {};
  if (!isObject(value)) throw refuse();
  if (Object.keys(value).length > 0) throw refuse(DATA_FILTERS_LATER_SENTENCE);
  return {};
};

const dataView = (value: unknown): 'dashboard' | 'story' => {
  if (value === 'dashboard' || value === 'story') return value;
  throw refuse();
};

const dataId = (value: unknown): string => {
  if (typeof value !== 'string' || !DATA_ID_PATTERN.test(value)) throw refuse();
  return value;
};

/** `data-csv`'s options: `{ dataset }`, or `{ part }` with no filters. */
const parseCsvOptions = (value: unknown): DataCsvExportOptions => {
  if (isObject(value) && Object.hasOwn(value, 'dataset')) return { dataset: dataId(closed(value, ['dataset']).dataset) };
  const options = closed(value, ['part', 'filters'], ['part']);
  return { part: dataId(options.part), filters: noFilters(options.filters) };
};

const boardId = (value: unknown): string => {
  if (typeof value !== 'string' || !BOARD_ID_PATTERN.test(value)) throw refuse();
  return value;
};

/** What a board export draws: one shape per scope, ids by the board's own pattern. */
const parseBoardWhat = (value: unknown): BoardExportWhat => {
  const scope = isObject(value) ? value.scope : undefined;
  switch (scope) {
    case 'pages':
      closed(value, ['scope']);
      return { scope };
    case 'page':
      return { scope, page: boardId(closed(value, ['scope', 'page']).page) };
    case 'section': {
      const what = closed(value, ['scope', 'page', 'section']);
      return { scope, page: boardId(what.page), section: boardId(what.section) };
    }
    case 'selection': {
      const what = closed(value, ['scope', 'page', 'ids']);
      const ids = idList(what.ids, BOARD_ID_PATTERN, BOARD_CLIPBOARD_ITEMS_MAX);
      if (ids.length === 0) throw refuse('Choose at least one item.');
      return { scope, page: boardId(what.page), ids };
    }
    default:
      throw refuse();
  }
};

/** The options of `board-png`, `board-pdf` and `board-svg`; comments only go into a PDF. */
const parseBoardOptions = (value: unknown, comments: boolean): BoardExportOptions => {
  const options = closed(value, ['what', 'background', 'theme', 'scale', 'includeComments'], ['what', 'background', 'theme']);
  const { background, theme, scale, includeComments } = options;
  if (background !== 'board' && background !== 'white' && background !== 'none') throw refuse();
  if (theme !== 'light' && theme !== 'dark') throw refuse();
  if (scale !== undefined && scale !== 1 && scale !== 2 && scale !== 4) throw refuse();
  if (includeComments !== undefined && typeof includeComments !== 'boolean') throw refuse();
  if (includeComments === true && !comments) throw refuse('Comments can only go into a PDF.');
  return { what: parseBoardWhat(options.what), background, theme, ...(scale === undefined ? {} : { scale }), ...(includeComments === undefined ? {} : { includeComments }) };
};

/**
 * The picture kinds' bodies, checked to the last field (PNG, whole wall, PDF). PPTX, handoff and
 * capture keep their envelope checked here and their options checked by their own handler, which
 * WP-D, WP-I and WP-H register; until then those kinds answer 422 "isn't available".
 */
export const parseExportJobBody = (body: unknown, slugFromPath?: string): ExportJobBody => {
  if (!isObject(body)) throw refuse();
  // Phase 4 whiteboard: there is no Board ZIP import (owner, 2026-12-21). Refused before anything is read.
  if (body.kind === 'board-import') throw new ApiError('internal', 'Not built yet.');
  const slug = assertSlug(body.slug);
  if (slugFromPath !== undefined && slug !== slugFromPath) throw refuse('The design in the address and in the body must be the same.');
  switch (body.kind) {
    case 'png': {
      const top = closed(body, ['kind', 'slug', 'version', 'options'], ['kind', 'slug', 'options']);
      const options = closed(top.options, ['what', 'viewports', 'length', 'scale']);
      if (options.scale !== 1 && options.scale !== 2) throw refuse();
      return { kind: 'png', slug, ...parseVersion(top.version), options: { what: parseWhat(options.what), viewports: parseViewports(options.viewports), length: parseLength(options.length), scale: options.scale } };
    }
    case 'pdf': {
      const top = closed(body, ['kind', 'slug', 'version', 'options'], ['kind', 'slug', 'options']);
      const options = closed(top.options, ['what', 'viewports', 'length', 'includeComments']);
      if (typeof options.includeComments !== 'boolean') throw refuse();
      return { kind: 'pdf', slug, ...parseVersion(top.version), options: { what: parseWhat(options.what), viewports: parseViewports(options.viewports), length: parseLength(options.length), includeComments: options.includeComments } };
    }
    case 'wall': {
      const top = closed(body, ['kind', 'slug', 'version', 'showAt'], ['kind', 'slug']);
      return { kind: 'wall', slug, ...parseVersion(top.version), ...parseShowAt(top.showAt) };
    }
    // Phase 4 whiteboard (WP-W6, AD-22). The page, section and ids are checked against the board by the kind's handler.
    case 'board-png':
    case 'board-pdf':
    case 'board-svg': {
      const top = closed(body, ['kind', 'slug', 'version', 'options'], ['kind', 'slug', 'options']);
      return { kind: body.kind, slug, ...parseVersion(top.version), options: parseBoardOptions(top.options, body.kind === 'board-pdf') };
    }
    case 'board-zip': {
      closed(body, ['kind', 'slug']);
      return { kind: 'board-zip', slug };
    }
    // Phase 4 Data (WP-D8, AD-D19): every field checked here; filters must be absent or empty in this version.
    case 'data-png': {
      const top = closed(body, ['kind', 'slug', 'options']);
      const options = closed(top.options, ['view', 'width', 'scale', 'filters'], ['view', 'width', 'scale']);
      if (options.width !== 1280 && options.width !== 390) throw refuse();
      if (options.scale !== 1 && options.scale !== 2) throw refuse();
      return { kind: 'data-png', slug, options: { view: dataView(options.view), width: options.width, scale: options.scale, filters: filtersOf(options.filters) } };
    }
    case 'data-pdf': {
      const top = closed(body, ['kind', 'slug', 'options']);
      const options = closed(top.options, ['view', 'filters'], ['view']);
      return { kind: 'data-pdf', slug, options: { view: dataView(options.view), filters: filtersOf(options.filters) } };
    }
    case 'data-html': {
      const top = closed(body, ['kind', 'slug', 'filters'], ['kind', 'slug']);
      return { kind: 'data-html', slug, ...(top.filters !== undefined ? { filters: filtersOf(top.filters) } : {}) };
    }
    case 'data-csv': {
      const top = closed(body, ['kind', 'slug', 'options']);
      return { kind: 'data-csv', slug, options: parseCsvOptions(top.options) };
    }
    case 'pptx':
    case 'handoff':
    case 'capture': {
      const top = closed(body, ['kind', 'slug', 'options']);
      if (!isObject(top.options)) throw refuse();
      // Safe: the envelope is checked; the kind's handler checks every option before it reads one.
      return { kind: body.kind, slug, options: top.options } as ExportJobBody;
    }
    default:
      throw refuse();
  }
};

const parseJobId = (raw: string | undefined): string => {
  if (typeof raw !== 'string' || raw.length === 0) throw new ApiError('not-found', 'That export is not running any more.');
  return raw;
};

/**
 * Registers:
 * - 'POST /designs/:slug/export-plan'
 * - 'POST /export-jobs'
 * - 'GET /export-jobs'
 * - 'GET /export-jobs/:jobId'
 * - 'DELETE /export-jobs/:jobId'
 */
export function registerExportJobRoutes(router: Router, ctx: ServiceContext): void {
  // Built on first use, so registering reads nothing from the context.
  const engine = () => ensureExportJobs(ctx);

  router.on('POST /designs/:slug/export-plan', async ({ params, body }): Promise<ExportPlanResponse> => {
    const slug = assertSlug(params.slug);
    const parsed = parseExportJobBody(body, slug);
    if (parsed.kind === 'handoff' || parsed.kind === 'capture' || BOARD_EXPORT_KINDS.some((kind) => kind === parsed.kind) || DATA_EXPORT_KINDS.some((kind) => kind === parsed.kind)) throw refuse('This kind of export has no plan.');
    return engine().plan(slug, parsed as ExportPlanBody);
  });

  router.on('POST /export-jobs', async ({ body }): Promise<ExportJobResponse> => ({ job: await engine().start(parseExportJobBody(body)) }));

  router.on('GET /export-jobs', async (): Promise<ExportJobsResponse> => ({ jobs: engine().list() }));

  router.on('GET /export-jobs/:jobId', async ({ params }): Promise<ExportJobResponse> => ({ job: engine().get(parseJobId(params.jobId)) }));

  router.on('DELETE /export-jobs/:jobId', async ({ params }): Promise<OkResponse> => {
    engine().cancel(parseJobId(params.jobId));
    return { ok: true };
  });
}
