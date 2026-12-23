// One data page as the routes see it (documentation/specs/phase-4-data-technical.md AD-D3, AD-D7, §4 route 1): its
// title, its data.json (bounded read, tolerant parse, the sha the compare-and-swap writes check), the datasets the
// engine can read (every file resolved inside the page and opened without following a link), and the dataset views
// the Sources panel shows. Reads only; nothing here writes or throws for a bad file.

import { createHash } from 'node:crypto';
import path from 'node:path';

import type { DataPageResponse, DatasetStatus, DatasetView, DataVersionOnShow, RefreshRunView } from '../../shared/api.ts';
import { parseArtifactJson } from '../../shared/artifact-types.ts';
import { canonicalSource, readApproval } from '../../shared/data/approval.ts';
import { loadedValues } from '../../shared/data/loaded-with.ts';
import { parseDataJson, type ParseDataJsonResult } from '../../shared/data/data-json.ts';
import { ENCODING_LABEL } from '../../shared/data/read/encoding.ts';
import { shownName } from '../../shared/data/read/bytes.ts';
import { parseSaved } from '../../shared/data/rows.ts';
import { savedTable } from '../../shared/data/query/build.ts';
import { DATA_JSON_SCHEMA, DATA_SAVED_SCHEMA, DATA_SOURCE_KINDS_SHIPPED, type DataId, type DataJson, type Dataset, type LiveSource, type Part, type SourceKind } from '../../shared/data/types.ts';
import { ARTIFACT_JSON_MAX_BYTES, DATA_FILE_BYTES_MAX, DATA_JSON_MAX_BYTES, DATA_SAVED_BYTES_MAX } from '../../shared/limits.ts';
import type { DesignWarning, IsoDate } from '../../shared/types.ts';
import { readArtifactState } from '../artifacts/store.ts';
import { acceptedSource, isStale } from './accept-rows.ts';
import type { Certified } from './certified.ts';
import type { EngineDataset } from './engine.ts';
import { plainFileBytes, readPlainBytes, statPlain, type PlainBytes } from './files.ts';
import { approvalState, emptyLive, projectAsk, type LiveRead, type LiveRecord } from './live.ts';
import type { DataStore } from './store.ts';
import { readSystemTokensCss, SYSTEM_TOKENS_CSS_MAX, SYSTEM_TOKENS_SEGMENTS, systemCssText } from './system-copy.ts';
import type { VersionFiles } from './version-files.ts';

export const DATA_JSON_FILE = 'data.json';
/** data.json is read up to here, past the parse cap, so a file that is too big says so instead of "can't be read". */
export const DATA_JSON_READ_MAX = 4 * 1024 * 1024;

export const PAGE_GONE = "This data page isn't there any more.";
export const LIVE_TODAY = "Shows today's live data";
export const NOT_LAID_OUT = "The agent hasn't laid out this page yet.";
export const DATA_JSON_LINK = "data.json is a link, so Design Chamber won't open it here. Ask the agent to make it a plain file.";
export const DATA_JSON_UNREADABLE = "data.json can't be read right now. Try again in a moment.";

/** A source kind this build does not ship yet (AD-D1: web joins with WP-D4, agent with WP-D5, both Phase 5). */
export const kindLaterSentence = (kind: SourceKind): string =>
  kind === 'web' ? 'Sources from a web address come in a later version of Design Chamber.' : 'Sources through the agent come in a later version of Design Chamber.';

export const isShippedKind = (kind: SourceKind): boolean => DATA_SOURCE_KINDS_SHIPPED.includes(kind);

export type PageFiles = {
  slug: string;
  dir: string;
  title: string;
  /** The project the page is linked to, as its state file says: the agent can write that file, so a query runs there only when its approval names the same one. */
  project: string | null;
  /** data.json as read. */
  data: PlainBytes;
  /** sha256 of data.json's bytes, or '' when there is no data.json (the CAS base of a page without one). */
  sha: string;
  parsed: ParseDataJsonResult;
  /** The parsed definition, or an empty one when data.json can't be read (routes answer it, never null). */
  definition: DataJson;
  /** Set when these are a version's files; every other file of the page is then read out of it too. */
  version?: VersionFiles;
};

export const emptyDefinition = (): DataJson => ({ schema: DATA_JSON_SCHEMA, datasets: [], parts: [] });

const noDefinition = (code: string, message: string): ParseDataJsonResult => ({ definition: null, warnings: [{ code, message }], schemaVersion: null, readOnly: false });

/** data.json's text: UTF-8, a leading BOM dropped. */
export const dataJsonText = (bytes: Uint8Array): string => {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
};

const readerOf = (dir: string, version: VersionFiles | undefined) => (segments: readonly string[], maxBytes: number): Promise<PlainBytes> =>
  version === undefined ? readPlainBytes(dir, segments, maxBytes) : version.read(segments, maxBytes);

/** Reads the page's title and data.json, as they are now or as `version` holds them. */
export const readPage = async (slug: string, dir: string, version?: VersionFiles): Promise<PageFiles> => {
  const readFile = readerOf(dir, version);
  const contract = await readFile(['artifact.json'], ARTIFACT_JSON_MAX_BYTES);
  let title = slug;
  if (contract.kind === 'ok') {
    const parsed = parseArtifactJson(contract.bytes.toString('utf8'), slug);
    if (parsed.ok) title = parsed.contract.title;
  }
  const data = await readFile([DATA_JSON_FILE], DATA_JSON_READ_MAX);
  let parsed: ParseDataJsonResult;
  switch (data.kind) {
    case 'ok':
      parsed = parseDataJson(dataJsonText(data.bytes));
      break;
    case 'missing':
      parsed = noDefinition('data-missing', NOT_LAID_OUT);
      break;
    case 'link':
      parsed = noDefinition('data-link', DATA_JSON_LINK);
      break;
    case 'too-large':
      // Over the read cap: the parser's own sentence, without holding the bytes.
      parsed = noDefinition('data-too-big', `data.json is larger than ${DATA_JSON_MAX_BYTES / (1024 * 1024)} MB, so this page can't be shown. Ask the agent to make it smaller.`);
      break;
    default:
      parsed = noDefinition('data-unreadable', DATA_JSON_UNREADABLE);
  }
  const project = (await readArtifactState(dir).catch(() => null))?.projectDirectory ?? null;
  return { slug, dir, title, project, data, sha: data.kind === 'ok' ? data.sha : '', parsed, definition: parsed.definition ?? emptyDefinition(), ...(version === undefined ? {} : { version }) };
};

/** What a version on show is, for the answers: it says so when some of its rows are today's. */
export const versionOnShow = (page: PageFiles, kinds: readonly SourceKind[]): DataVersionOnShow | undefined =>
  page.version === undefined ? undefined : { id: page.version.id, note: page.definition.datasets.some(({ source }) => (source.kind === 'web' || source.kind === 'agent') && kinds.includes(source.kind)) ? LIVE_TODAY : null };

/** Every store key of a page starts with this, so a change to the page forgets its tables (`store.drop`). */
export const pageKeyPrefix = (slug: string): string => `${slug}\u0000`;

/** A source file's name as the user knows it (`sources/sales.csv` → `sales.csv`). */
export const sourceFileName = (sourcePath: string): string => sourcePath.slice(sourcePath.lastIndexOf('/') + 1);

/** One dataset the engine can read, with what the Sources panel needs to know about its file. */
export type PageDataset = EngineDataset & { dataset: Dataset; bytes: number | null };

export const NEVER_LOADED = "This data hasn't been loaded yet.";
/** Why a source isn't refreshed, by what the user decided. */
export const DECISION_SENTENCE = { 'not-approved': 'Not approved for refresh.', changed: 'Query changed: approve to refresh.', declined: 'You declined this query.' } as const;
const LAST_FAILED = 'The last refresh failed.';
export const OTHER_ROWS = 'These rows did not come from the approved text. Refresh to load them again.';
const HELD_QUERY = 'New rows came from a different query. Review them.';
const HELD_VALUES = 'New rows came from other values than the ones asked for. Review them.';

/** What the page's live sources are read with. Without it (a test of file sources) no live rows are found. */
export type LiveInput = {
  live: LiveRecord;
  /** live.json read once more, for a rows file that is newer than its record. */
  again?: () => Promise<LiveRecord>;
  now?: () => number;
  /** The source kinds this build offers. */
  kinds?: readonly SourceKind[];
};

const iso = (ms: number): IsoDate => new Date(ms).toISOString();

/**
 * The page's datasets for the engine: a file through a bounded, no-link stream keyed by path, size, time and inode
 * (so the store re-reads it the moment its bytes may have changed); saved rows as a table keyed by their hash; a
 * source kind this build does not ship as a dataset with no rows and the sentence why; a live source as its accepted
 * rows, only when they are the ones this service signed for. Calc datasets are the engine's.
 */
export const pageDatasets = async (page: PageFiles, localeDateOrder?: 'dmy' | 'mdy', input: LiveInput = { live: emptyLive() }): Promise<PageDataset[]> => {
  const { live, again = async () => live, now = Date.now, kinds = DATA_SOURCE_KINDS_SHIPPED } = input;
  const out: PageDataset[] = [];
  for (const dataset of page.definition.datasets) {
    const source = dataset.source;
    if (source.kind === 'calc') continue;
    if (!kinds.includes(source.kind)) {
      out.push({ id: dataset.id, dataset, source: null, failed: kindLaterSentence(source.kind), asOf: null, stale: false, bytes: null });
      continue;
    }
    if (source.kind === 'web' || source.kind === 'agent') {
      const record = live.rows[dataset.id];
      if (record === undefined) out.push({ id: dataset.id, dataset, source: null, failed: NEVER_LOADED, asOf: null, stale: false, bytes: null });
      else out.push({ id: dataset.id, dataset, ...(await acceptedSource(pageKeyPrefix(page.slug), page.dir, dataset, record, again)), asOf: record.acceptedAt, stale: isStale(page.definition, live, dataset.id, now()), loadedWith: loadedValues(source, record.params) });
      continue;
    }
    if (source.kind === 'file') {
      const name = sourceFileName(source.path);
      const segments = source.path.split('/');
      const held = page.version === undefined ? null : await page.version.file(segments, DATA_FILE_BYTES_MAX);
      const found = held ?? (await statPlain(page.dir, segments));
      if (found.kind !== 'ok') {
        const failed =
          found.kind === 'missing'
            ? `${shownName(name)} isn't in this ${page.version === undefined ? "page's sources folder" : 'version'}.`
            : found.kind === 'link'
              ? `${shownName(name)} is a link or not a plain file, so Design Chamber won't read it.`
              : `${shownName(name)} can't be read right now.`;
        out.push({ id: dataset.id, dataset, source: null, failed, asOf: null, stale: false, bytes: null });
        continue;
      }
      const [key, open] =
        'open' in found
          ? [`version\u0000${found.sha}`, found.open]
          : [`${found.file}\u0000${found.size}\u0000${found.mtimeMs}\u0000${found.ctimeMs}\u0000${found.ino}`, () => plainFileBytes({ file: found.file, ino: found.ino }, DATA_FILE_BYTES_MAX)];
      out.push({
        id: dataset.id,
        dataset,
        source: {
          kind: 'file',
          key: `${pageKeyPrefix(page.slug)}${key}`,
          dataset,
          name,
          size: found.size,
          open,
          ...(source.read !== undefined ? { read: source.read } : {}),
          ...(source.jsonPath !== undefined ? { jsonPath: source.jsonPath } : {}),
          // The window's order, only for slash dates no value decides (the source's own read.dateOrder wins).
          ...(localeDateOrder !== undefined ? { localeDateOrder } : {}),
        },
        asOf: iso(found.mtimeMs),
        stale: false,
        bytes: found.size,
      });
      continue;
    }
    // saved: `saved/<id>.json` (the id is DATA_ID_PATTERN, so the name is plain); none yet is an empty table.
    const read = await readerOf(page.dir, page.version)(['saved', `${dataset.id}.json`], DATA_SAVED_BYTES_MAX);
    if (read.kind === 'ok' || read.kind === 'missing') {
      const text = read.kind === 'ok' ? dataJsonText(read.bytes) : null;
      const parsed = text === null ? null : parseSaved(text);
      if (parsed !== null && !parsed.ok) {
        out.push({ id: dataset.id, dataset, source: null, failed: parsed.reason, asOf: null, stale: false, bytes: null });
        continue;
      }
      const file = parsed?.file ?? { schema: DATA_SAVED_SCHEMA, dataset: dataset.id, rows: [] };
      // The rows are typed by the dataset's columns, so a type changed in data.json (the file untouched) is another
      // table: the columns are part of its key and its hash, which the engine and a calc dataset key their memos by.
      const shape = createHash('sha256').update(JSON.stringify(dataset.columns.map((column) => [column.name, column.type, column.currency ?? null]))).digest('hex').slice(0, 16);
      const sha = `${read.kind === 'ok' ? read.sha : 'none'}:${shape}`;
      out.push({
        id: dataset.id,
        dataset,
        source: { kind: 'table', key: `${pageKeyPrefix(page.slug)}${path.join(page.dir, 'saved', `${dataset.id}.json`)}\u0000${sha}`, dataset, load: async () => ({ ok: true, table: savedTable(dataset, file, sha) }) },
        asOf: read.kind === 'ok' ? iso(read.mtimeMs) : null,
        stale: false,
        bytes: read.kind === 'ok' ? read.size : null,
      });
      continue;
    }
    const failed = read.kind === 'too-large' ? 'The saved rows file is larger than 1 MB.' : read.kind === 'link' ? 'The saved rows file is a link, so Design Chamber won\'t read it.' : "The saved rows file can't be read right now.";
    out.push({ id: dataset.id, dataset, source: null, failed, asOf: null, stale: false, bytes: null });
  }
  return out;
};

/** The parts (and calc datasets) that read a dataset. */
export const usedByOf = (definition: DataJson, id: DataId): DataId[] => {
  const used: DataId[] = [];
  const reads = (part: Part): boolean => {
    if ('dataset' in part && part.dataset === id) return true;
    if (part.kind === 'number' && part.sparkline?.dataset === id) return true;
    return false;
  };
  for (const part of definition.parts) if (reads(part)) used.push(part.id);
  for (const dataset of definition.datasets) if (dataset.source.kind === 'calc' && dataset.source.from === id) used.push(dataset.id);
  return used;
};

/** A live source as its approval would show it: the text that runs, not data.json's spelling of it. */
export const shownSource = (source: LiveSource): LiveSource => {
  const { text: canonical, hash } = canonicalSource(source);
  return readApproval({ hash, canonical }) ?? source;
};

const summaryOf = (dataset: Dataset, definition: DataJson): string => {
  const source = dataset.source;
  switch (source.kind) {
    case 'file':
      return sourceFileName(source.path);
    case 'saved':
      return 'Rows saved in this page';
    case 'calc': {
      const from = definition.datasets.find((one) => one.id === source.from);
      return `Worked out from ${from?.title ?? source.from}`;
    }
    case 'web':
      return URL.canParse(source.url) ? new URL(source.url).host : 'A web address';
    default:
      return 'Through the agent';
  }
};

/** `failures`: why each source's last refresh failed, while the service remembers; live.json keeps only that it did. */
export type PageInput = LiveInput & { runs?: readonly RefreshRunView[]; failures?: ReadonlyMap<DataId, string>; certified?: Certified | null };
const RUN_ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'cancelled', 'held']);

/**
 * The Sources panel's view of every dataset. `load` reads a dataset's rows through the store (shared with the
 * query that follows, so a page's files are read once) to say how many rows it holds; a dataset whose rows can't be
 * read is `unreadable` with the sentence why. A live source's status says first what the user can act on: a refresh on
 * its way, rows that aren't ours, a decision to make, held rows, a failed refresh, then its age.
 */
export const datasetViews = async (page: PageFiles, datasets: readonly PageDataset[], store: DataStore, input: PageInput): Promise<DatasetView[]> => {
  const { live, runs = [], failures = new Map<DataId, string>(), kinds = DATA_SOURCE_KINDS_SHIPPED, certified = null } = input;
  const refreshing = new Set(runs.flatMap((run) => run.datasets.filter((one) => !RUN_ENDED.has(one.state)).map((one) => one.id)));
  const views: DatasetView[] = [];
  for (const dataset of page.definition.datasets) {
    const found = datasets.find((one) => one.id === dataset.id);
    let status: DatasetStatus = 'fresh';
    let reason: string | null = null;
    let rows: number | null = null;
    let loadedOutside = false;
    if (found !== undefined) {
      if (found.source === null) {
        status = kinds.includes(dataset.source.kind) ? 'unreadable' : 'never-loaded';
        reason = found.failed ?? null;
      } else {
        const loaded = await store.load(found.source);
        if (loaded.ok) rows = loaded.table.store.rowCount;
        else {
          loadedOutside = loaded.outside === true;
          status = 'unreadable';
          reason = loaded.message;
        }
      }
    }
    const source = dataset.source.kind === 'web' || dataset.source.kind === 'agent' ? shownSource(dataset.source) : dataset.source;
    const fileName = source.kind === 'file' ? sourceFileName(source.path) : null;
    const approval = source.kind === 'web' || source.kind === 'agent' ? approvalState(source, live.approvals[dataset.id], page.project) : 'pending';
    const record = live.rows[dataset.id];
    const isLive = (source.kind === 'web' || source.kind === 'agent') && kinds.includes(source.kind);
    if (isLive) {
      // Rows an agent dropped for a web address were refused: that says nothing about the address.
      const last = live.history.find((one) => one.dataset === dataset.id && (one.what === 'refreshed' || (one.what === 'failed' && (source.kind === 'agent' || one.by !== 'agent'))));
      const set = (next: DatasetStatus, why: string | null = null): void => {
        status = next;
        reason = why;
      };
      if (refreshing.has(dataset.id)) set('refreshing');
      else if (loadedOutside) set('changed-outside', reason);
      else if (approval === 'declined') set('declined', DECISION_SENTENCE.declined);
      else if (approval === 'changed') set('query-changed', projectAsk(source, live.approvals[dataset.id], page.project) ?? DECISION_SENTENCE.changed);
      else if (approval === 'pending') set('not-approved', DECISION_SENTENCE['not-approved']);
      else if (live.held[dataset.id] !== undefined) set('held', live.held[dataset.id]?.reason === 'params' ? HELD_VALUES : HELD_QUERY);
      // The line of a refused rows file holds the sentence itself (`ingest.ts`); any other holds a code.
      else if (last?.what === 'failed') set('failed', (last.by === 'agent' ? last.result : failures.get(dataset.id)) ?? LAST_FAILED);
      else if (record === undefined) set('never-loaded');
      // Rows of another text, or that name none: approving a source doesn't vouch for the rows it already had.
      else if (status === 'fresh' && record.hash !== live.approvals[dataset.id]?.hash) set('stale', OTHER_ROWS);
      else if (status === 'fresh' && found?.stale === true) set('stale');
    }
    views.push({
      id: dataset.id,
      title: dataset.title,
      kind: source.kind,
      rows,
      columns: dataset.columns.length,
      bytes: found?.bytes ?? null,
      status,
      reason,
      acceptedAt: found?.asOf ?? null,
      by: isLive ? (record?.by ?? null) : null,
      source: {
        summary: summaryOf({ ...dataset, source }, page.definition),
        full: source.kind === 'web' ? source.url : source.kind === 'agent' ? source.query : null,
        tool: source.kind === 'agent' ? source.tool : null,
        link: source.kind === 'agent' ? (source.link ?? null) : null,
        file:
          source.kind === 'file' && fileName !== null
            ? { name: fileName, encoding: source.read?.encoding !== undefined ? ENCODING_LABEL[source.read.encoding] : 'Found when read', delimiter: source.read?.delimiter ?? null, sheet: source.sheet ?? null }
            : null,
      },
      // A query that changed since is not approved: its status says so.
      approval: approval === 'approved' || approval === 'declined' ? approval : 'none',
      // A label only: it never changes `approval` or the status above.
      certifiedIn: isLive && dataset.source.kind === 'agent' && certified?.hashes.has(canonicalSource(dataset.source).hash) === true ? certified.project : null,
      verified: isLive ? (record?.verified ?? null) : null,
      loadedWith: rows === null ? null : (found?.loadedWith ?? null),
      badValues: 0,
      usedBy: usedByOf(page.definition, dataset.id),
    });
  }
  return views;
};

/** Route 1's answer, and every route's that changes the page. */
export const pageResponse = async (page: PageFiles, live: LiveRead, store: DataStore, localeDateOrder?: 'dmy' | 'mdy', input: Omit<PageInput, 'live'> = {}): Promise<DataPageResponse> => {
  const liveInput: PageInput = { ...input, live: live.live };
  const datasets = await pageDatasets(page, localeDateOrder, liveInput);
  const warnings: DesignWarning[] = [...page.parsed.warnings];
  // AD-D16 rule 1: the design system copy's tokens for the chart palette, when the page holds one.
  const css = page.version === undefined ? null : await page.version.read(SYSTEM_TOKENS_SEGMENTS, SYSTEM_TOKENS_CSS_MAX);
  const systemTokensCss = css === null ? await readSystemTokensCss(page.dir) : css.kind === 'ok' ? systemCssText(css.bytes) : null;
  const version = versionOnShow(page, input.kinds ?? DATA_SOURCE_KINDS_SHIPPED);
  if (live.approvalsDropped) warnings.push({ code: 'data-approvals-unverified', message: "Approvals from another computer or an older setup don't count here. Review them again." });
  return {
    ...(version === undefined ? {} : { version }),
    slug: page.slug,
    title: page.title,
    definition: page.definition,
    definitionSha: page.sha,
    datasets: await datasetViews(page, datasets, store, liveInput),
    settings: live.live.settings,
    history: live.live.history,
    runs: [...(input.runs ?? [])],
    warnings,
    // Once per page, until the user puts it away: live rows are kept in the page's folder. Never on a version.
    notice: page.version === undefined && !live.live.noticeShown && page.definition.datasets.some(({ source }) => (source.kind === 'web' || source.kind === 'agent') && (input.kinds ?? DATA_SOURCE_KINDS_SHIPPED).includes(source.kind)) ? 'first-live-source' : null,
    secretFiles: [],
    ...(systemTokensCss !== null ? { systemTokensCss } : {}),
  };
};
