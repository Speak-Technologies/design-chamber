// One data page as the routes see it (documentation/specs/phase-4-data-technical.md AD-D3, AD-D7, §4 route 1): its
// title, its data.json (bounded read, tolerant parse, the sha the compare-and-swap writes check), the datasets the
// engine can read (every file resolved inside the page and opened without following a link), and the dataset views
// the Sources panel shows. Reads only; nothing here writes or throws for a bad file.

import { createHash } from 'node:crypto';
import path from 'node:path';

import type { DataPageResponse, DatasetStatus, DatasetView } from '../../shared/api.ts';
import { parseArtifactJson } from '../../shared/artifact-types.ts';
import { parseDataJson, type ParseDataJsonResult } from '../../shared/data/data-json.ts';
import { ENCODING_LABEL } from '../../shared/data/read/encoding.ts';
import { shownName } from '../../shared/data/read/bytes.ts';
import { parseSaved } from '../../shared/data/rows.ts';
import { savedTable } from '../../shared/data/query/build.ts';
import { DATA_JSON_SCHEMA, DATA_SAVED_SCHEMA, DATA_SOURCE_KINDS_SHIPPED, type DataId, type DataJson, type Dataset, type Part, type SourceKind } from '../../shared/data/types.ts';
import { ARTIFACT_JSON_MAX_BYTES, DATA_FILE_BYTES_MAX, DATA_JSON_MAX_BYTES, DATA_SAVED_BYTES_MAX } from '../../shared/limits.ts';
import type { DesignWarning, IsoDate } from '../../shared/types.ts';
import type { EngineDataset } from './engine.ts';
import { plainFileBytes, readPlainBytes, statPlain, type PlainBytes } from './files.ts';
import { approvalState, type LiveRead, type LiveRecord } from './live.ts';
import type { DataStore } from './store.ts';
import { readSystemTokensCss } from './system-copy.ts';

export const DATA_JSON_FILE = 'data.json';
/** data.json is read up to here, past the parse cap, so a file that is too big says so instead of "can't be read". */
export const DATA_JSON_READ_MAX = 4 * 1024 * 1024;

export const PAGE_GONE = "This data page isn't there any more.";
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
  /** data.json as read. */
  data: PlainBytes;
  /** sha256 of data.json's bytes, or '' when there is no data.json (the CAS base of a page without one). */
  sha: string;
  parsed: ParseDataJsonResult;
  /** The parsed definition, or an empty one when data.json can't be read (routes answer it, never null). */
  definition: DataJson;
};

export const emptyDefinition = (): DataJson => ({ schema: DATA_JSON_SCHEMA, datasets: [], parts: [] });

const noDefinition = (code: string, message: string): ParseDataJsonResult => ({ definition: null, warnings: [{ code, message }], schemaVersion: null, readOnly: false });

/** data.json's text: UTF-8, a leading BOM dropped. */
export const dataJsonText = (bytes: Uint8Array): string => {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
};

/** Reads the page's title and data.json. */
export const readPage = async (slug: string, dir: string): Promise<PageFiles> => {
  const contract = await readPlainBytes(dir, ['artifact.json'], ARTIFACT_JSON_MAX_BYTES);
  let title = slug;
  if (contract.kind === 'ok') {
    const parsed = parseArtifactJson(contract.bytes.toString('utf8'), slug);
    if (parsed.ok) title = parsed.contract.title;
  }
  const data = await readPlainBytes(dir, [DATA_JSON_FILE], DATA_JSON_READ_MAX);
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
  return { slug, dir, title, data, sha: data.kind === 'ok' ? data.sha : '', parsed, definition: parsed.definition ?? emptyDefinition() };
};

/** Every store key of a page starts with this, so a change to the page forgets its tables (`store.drop`). */
export const pageKeyPrefix = (slug: string): string => `${slug}\u0000`;

/** A source file's name as the user knows it (`sources/sales.csv` → `sales.csv`). */
export const sourceFileName = (sourcePath: string): string => sourcePath.slice(sourcePath.lastIndexOf('/') + 1);

/** One dataset the engine can read, with what the Sources panel needs to know about its file. */
export type PageDataset = EngineDataset & { dataset: Dataset; bytes: number | null };

const iso = (ms: number): IsoDate => new Date(ms).toISOString();

/**
 * The page's datasets for the engine: a file through a bounded, no-link stream keyed by path, size, time and inode
 * (so the store re-reads it the moment its bytes may have changed); saved rows as a table keyed by their hash; a
 * source kind this build does not ship as a dataset with no rows and the sentence why. Calc datasets are the engine's.
 */
export const pageDatasets = async (page: PageFiles, localeDateOrder?: 'dmy' | 'mdy'): Promise<PageDataset[]> => {
  const out: PageDataset[] = [];
  for (const dataset of page.definition.datasets) {
    const source = dataset.source;
    if (source.kind === 'calc') continue;
    if (!isShippedKind(source.kind)) {
      out.push({ id: dataset.id, dataset, source: null, failed: kindLaterSentence(source.kind), asOf: null, stale: false, bytes: null });
      continue;
    }
    if (source.kind === 'file') {
      const name = sourceFileName(source.path);
      const found = await statPlain(page.dir, source.path.split('/'));
      if (found.kind !== 'ok') {
        const failed =
          found.kind === 'missing'
            ? `${shownName(name)} isn't in this page's sources folder.`
            : found.kind === 'link'
              ? `${shownName(name)} is a link or not a plain file, so Design Chamber won't read it.`
              : `${shownName(name)} can't be read right now.`;
        out.push({ id: dataset.id, dataset, source: null, failed, asOf: null, stale: false, bytes: null });
        continue;
      }
      const checked = { file: found.file, ino: found.ino };
      out.push({
        id: dataset.id,
        dataset,
        source: {
          kind: 'file',
          key: `${pageKeyPrefix(page.slug)}${found.file}\u0000${found.size}\u0000${found.mtimeMs}\u0000${found.ctimeMs}\u0000${found.ino}`,
          dataset,
          name,
          size: found.size,
          open: () => plainFileBytes(checked, DATA_FILE_BYTES_MAX),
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
    const read = await readPlainBytes(page.dir, ['saved', `${dataset.id}.json`], DATA_SAVED_BYTES_MAX);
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
      return 'A web address';
    default:
      return 'Through the agent';
  }
};

/**
 * The Sources panel's view of every dataset. `load` reads a dataset's rows through the store (shared with the
 * query that follows, so a page's files are read once) to say how many rows it holds; a dataset whose rows can't be
 * read is `unreadable` with the sentence why.
 */
export const datasetViews = async (page: PageFiles, datasets: readonly PageDataset[], store: DataStore, approvals: LiveRecord['approvals']): Promise<DatasetView[]> => {
  const views: DatasetView[] = [];
  for (const dataset of page.definition.datasets) {
    const found = datasets.find((one) => one.id === dataset.id);
    let status: DatasetStatus = 'fresh';
    let reason: string | null = null;
    let rows: number | null = null;
    if (found !== undefined) {
      if (found.source === null) {
        status = isShippedKind(dataset.source.kind) ? 'unreadable' : 'never-loaded';
        reason = found.failed ?? null;
      } else {
        const loaded = await store.load(found.source);
        if (loaded.ok) rows = loaded.table.store.rowCount;
        else {
          status = 'unreadable';
          reason = loaded.message;
        }
      }
    }
    const source = dataset.source;
    const fileName = source.kind === 'file' ? sourceFileName(source.path) : null;
    const approval = source.kind === 'web' || source.kind === 'agent' ? approvalState(source, approvals[dataset.id]) : 'pending';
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
      by: null,
      source: {
        summary: summaryOf(dataset, page.definition),
        full: source.kind === 'web' ? source.url : source.kind === 'agent' ? source.query : null,
        tool: source.kind === 'agent' ? source.tool : null,
        link: source.kind === 'agent' ? (source.link ?? null) : null,
        file:
          source.kind === 'file' && fileName !== null
            ? { name: fileName, encoding: source.read?.encoding !== undefined ? ENCODING_LABEL[source.read.encoding] : 'Found when read', delimiter: source.read?.delimiter ?? null, sheet: source.sheet ?? null }
            : null,
      },
      // A query that changed since is not approved: its status says so once its kind ships (T12, T17).
      approval: approval === 'approved' || approval === 'declined' ? approval : 'none',
      certifiedIn: null,
      verified: null,
      badValues: 0,
      usedBy: usedByOf(page.definition, dataset.id),
    });
  }
  return views;
};

/** Route 1's answer, and every route's that changes the page. */
export const pageResponse = async (page: PageFiles, live: LiveRead, store: DataStore, localeDateOrder?: 'dmy' | 'mdy'): Promise<DataPageResponse> => {
  const datasets = await pageDatasets(page, localeDateOrder);
  const warnings: DesignWarning[] = [...page.parsed.warnings];
  // AD-D16 rule 1: the design system copy's tokens for the chart palette, when the page holds one.
  const systemTokensCss = await readSystemTokensCss(page.dir);
  if (live.approvalsDropped) warnings.push({ code: 'data-approvals-unverified', message: "Approvals from another computer or an older setup don't count here. Review them again." });
  return {
    slug: page.slug,
    title: page.title,
    definition: page.definition,
    definitionSha: page.sha,
    datasets: await datasetViews(page, datasets, store, live.live.approvals),
    settings: live.live.settings,
    history: live.live.history,
    runs: [],
    warnings,
    notice: null,
    secretFiles: [],
    ...(systemTokensCss !== null ? { systemTokensCss } : {}),
  };
};
