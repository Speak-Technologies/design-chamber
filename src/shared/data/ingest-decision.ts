// Which rows an agent wrote may be shown (documentation/specs/phase-4-data-technical.md AD-D10 step 4,
// phase-5-data-plan.md §4.3). Pure: the service reads the files, keeps the runs and does what is decided here.
//
// Everything in the envelope is the agent's word. It is only compared with what the service knows: the approval record,
// the page's own source and the runs it started. Nothing decided here approves a query.
//
// A held set of rows can be approved together with its query, so its `hash` is always the sha256 of the text the user
// reads, never a hash the agent wrote: a hash for a query nobody has seen could be matched later by writing that query
// into the page.

import { sha256Hex } from '../agent/ownership.ts';
import { canonicalSource, canonicalText, checkParams, readApproval, type ParamValue } from './approval.ts';
import { cleanName } from './read/text-clean.ts';
import type { ParsedRowsEnvelope } from './rows.ts';
import type { DataId, DataLive, Dataset } from './types.ts';

/** One run this service started and still waits for, by dataset: the approved hash it asked for and every parameter's value. */
export type OpenRun = ReadonlyMap<DataId, { hash: string; params: readonly (readonly [string, ParamValue])[] }>;

/** `run`: the open run these rows answer, or null. */
export type IngestDecision =
  /** `approved` false: shown as "Not approved for refresh". `hash`: the query they came from, null when they don't say. */
  | { do: 'accept'; run: string | null; approved: boolean; hash: string | null }
  /** `canonical` is empty when the rows name no query anyone can read. */
  | { do: 'hold'; run: string | null; reason: DataLive['held'][string]['reason']; canonical: string; hash: string }
  | { do: 'reject' | 'discard'; run: string | null; reason: string };

/** Compares names the way a rows answer is judged. */
const nameKey = (name: string): string => cleanName(name, 0).toLowerCase();

/** Why rows with these columns can't be the dataset's: the first of its columns they lack, in a sentence. Extra ones are fine. */
export const missingColumn = (have: readonly { name: string }[], wanted: Dataset['columns']): string | null => {
  const names = new Set(have.map((column) => nameKey(column.name)));
  const missing = wanted.findIndex((column) => !names.has(nameKey(column.name)));
  if (missing < 0) return null;
  const name = cleanName(wanted[missing]?.name ?? '', missing).replace(/"/g, "'");
  return `The rows have no "${name}" column.`;
};

/**
 * `dataset` is null when the page has none with that id. `live` holds only approvals that count: verified, and at the
 * page's current counter. `stopped`: the run ids stopped within the last hour.
 */
export const decideIngest = (envelope: ParsedRowsEnvelope, dataset: Dataset | null, live: Pick<DataLive, 'approvals'>, openRuns: ReadonlyMap<string, OpenRun>, stopped: ReadonlySet<string>): IngestDecision => {
  const runId = envelope.run ?? null;
  if (runId !== null && stopped.has(runId)) return { do: 'discard', run: null, reason: 'These rows arrived after Stop.' };
  if (dataset === null || dataset.id !== envelope.dataset) return { do: 'reject', run: null, reason: "The rows are for a dataset this page doesn't have." };
  const { source } = dataset;
  if (source.kind !== 'agent') return { do: 'reject', run: null, reason: "This dataset doesn't get its rows through the agent." };
  const asked = runId === null ? undefined : openRuns.get(runId)?.get(dataset.id);
  const run = asked === undefined ? null : runId;

  const missing = missingColumn(envelope.columns, dataset.columns);
  if (missing !== null) return { do: 'reject', run, reason: missing };

  const page = canonicalSource(source);
  const approval = Object.hasOwn(live.approvals, dataset.id) ? live.approvals[dataset.id] : undefined;
  const { query, queryHash } = envelope;

  /** The text of the query the rows name, when there is one to read. What they say they ran comes before the hash they copied. */
  const named = (): string => {
    if (query !== undefined) return canonicalSource({ ...source, tool: query.tool, query: query.text }).text;
    if (queryHash === page.hash) return page.text;
    return approval !== undefined && queryHash === approval.hash && readApproval(approval) !== null ? approval.canonical : '';
  };
  const hold = (reason: DataLive['held'][string]['reason']): IngestDecision => {
    const canonical = named();
    return { do: 'hold', run, reason, canonical, hash: sha256Hex(canonical) };
  };

  if (approval !== undefined && approval.decision !== 'approved') return hold('declined');
  const silent = query === undefined && queryHash === undefined;
  /** Everything the rows say about their query is the page's own. */
  const fromPage = (queryHash === undefined || queryHash === page.hash) && (query === undefined || (query.tool === source.tool && canonicalText(query.text) === canonicalText(source.query)));
  if (!fromPage) return hold('changed-query');
  // With an approval, the page must still use that query, the run must have asked for it, and the rows must name it.
  if (approval !== undefined && (silent || approval.hash !== page.hash || (asked !== undefined && asked.hash !== page.hash))) return hold('changed-query');

  // From here the page's parameters are the approved ones, when there is an approval: they are in the hash.
  const defaults = new Map((source.params ?? []).map((param) => [param.name, param.default]));
  const wanted = new Map(asked?.params ?? checkParams(source.params ?? [], {}));
  const carried = [envelope.params, query?.params].filter((params) => params !== undefined);
  const same = (params: Record<string, ParamValue>): boolean =>
    Object.keys(params).every((name) => wanted.has(name)) && [...wanted].every(([name, value]) => (Object.hasOwn(params, name) ? params[name] : defaults.get(name)) === value);
  if (!(carried.length === 0 ? [{}] : carried).every(same)) return hold('params');

  return { do: 'accept', run, approved: approval !== undefined, hash: silent ? null : page.hash };
};
