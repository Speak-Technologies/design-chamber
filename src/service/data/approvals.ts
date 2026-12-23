// Approving, declining and taking back (routes 11 to 13; documentation/specs/phase-4-data-technical.md AD-D8,
// phase-5-data-plan.md §5.2). Only these routes record a decision, each behind the bearer check, and only through
// `updateLive`, which signs it and keeps the counter.
//
// What the sheet shows is read back out of the text that would be approved (`readApproval`), never out of data.json,
// so what the user reads is what runs. A decision names the hash they saw: one that no longer matches refuses the whole
// request with nothing recorded.

import type { ApprovalView, ApproveBody } from '../../shared/api.ts';
import { ADDRESS_KEY_REFUSED, addressCarriesKey, canonicalSource, fillAddress, looksLikeWrite, readApproval } from '../../shared/data/approval.ts';
import { PROJECT_MOVED } from '../../shared/data/project-link.ts';
import type { Dataset, LiveSource } from '../../shared/data/types.ts';
import { DATA_DATASETS_MAX, DATA_ID_PATTERN, PROJECT_DIRECTORY_MAX } from '../../shared/limits.ts';
import { checkCaptureUrl, PUBLIC_PORTS } from '../capture/address-policy.ts';
import { servicePortFromEnv } from '../capture/run.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { approvalState, DATA_NEWER_WRITE, LIVE_FILE_BYTES_MAX, liveBytes, loopbackOf, projectAsk, updateLive, type LiveDeps, type LiveRecord } from './live.ts';
import type { PageFiles } from './page.ts';

export const HASH_CHANGED = 'The query changed while you were reviewing it. Review it again.';
export const SOURCE_GONE = "That source isn't on this page any more.";
export const CONFIRM_LOCAL = 'This address is on this computer. Confirm it before Design Chamber fetches from it.';
const UNREADABLE = "Design Chamber can't show this source word for word, so it can't be approved. Ask the agent to write it again.";
const TOO_LONG = "This page's queries and choices are too long to keep together, so nothing was saved. Ask the agent to shorten them.";
/** Kept free of approvals, so a full file can still take a history line, a setting or a rows record. */
const ROOM = 64 * 1024;

type LiveDataset = Dataset & { source: LiveSource };
const isLive = (dataset: Dataset): dataset is LiveDataset => dataset.source.kind === 'web' || dataset.source.kind === 'agent';

/**
 * Why a source can't be approved, or null. An address is judged as written, with its parameters' defaults, and nothing is
 * looked up: a name that leads somewhere private is refused when it is fetched, by the same policy.
 */
export const refusalOf = (source: LiveSource, readable: boolean): string | null => {
  if (source.kind === 'web') {
    if (addressCarriesKey(source.url)) return ADDRESS_KEY_REFUSED;
    const filled = fillAddress(source.url, source.params ?? [], {});
    if (!filled.ok) return filled.message;
    const checked = checkCaptureUrl(filled.url);
    if (!checked.ok) return `That's a private network address (${checked.rule}), so Design Chamber won't fetch it.`;
    const { port } = checked.target;
    if (loopbackOf(source) !== null) return port === servicePortFromEnv() ? "That's an address OpenChamber uses itself, so it can't be a data source." : null;
    if (!PUBLIC_PORTS.has(port)) return 'Only the usual web ports can be used, unless the address is on this computer.';
  }
  return readable ? null : UNREADABLE;
};

/** The words a person reads: the query, or the address. */
const wordsOf = (source: LiveSource): string => (source.kind === 'web' ? source.url : source.query);

const viewOf = (dataset: LiveDataset, live: LiveRecord, project: string | null): ApprovalView => {
  const { text: canonical, hash } = canonicalSource(dataset.source);
  const read = readApproval({ hash, canonical });
  const source = read ?? dataset.source;
  const held = live.held[dataset.id];
  const heldSource = held === undefined ? null : readApproval(held);
  return {
    dataset: dataset.id,
    title: dataset.title,
    kind: source.kind,
    tool: source.kind === 'agent' ? source.tool : null,
    language: source.kind === 'agent' ? source.language : null,
    text: wordsOf(source),
    format: source.kind === 'web' ? source.format : null,
    jsonPath: source.kind === 'web' ? (source.jsonPath ?? null) : null,
    hash,
    params: source.params ?? [],
    expectedColumns: dataset.columns.map((column) => column.name),
    state: approvalState(source, live.approvals[dataset.id], project),
    project,
    projectAsk: projectAsk(source, live.approvals[dataset.id], project),
    looksLikeWrite: looksLikeWrite(source),
    isToolOrScript: source.kind === 'agent' && source.language !== 'sql',
    loopback: loopbackOf(source),
    refused: refusalOf(source, read !== null),
    // Rows that named no query have no words to show.
    held: held === undefined ? null : { text: heldSource === null ? '' : wordsOf(heldSource), hash: held.hash, count: held.count, at: held.at },
  };
};

/** Every source that needs the user's approval, in the page's order. */
export const approvalViews = ({ definition, project }: Pick<PageFiles, 'definition' | 'project'>, live: LiveRecord): ApprovalView[] => definition.datasets.filter(isLive).map((dataset) => viewOf(dataset, live, project));

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const DECISION_KEYS: ReadonlySet<string> = new Set(['dataset', 'hash', 'decision', 'allowLoopback']);

/** Route 12's body, checked. */
export const decisionsOf = (body: Record<string, unknown>): ApproveBody['decisions'] => {
  const { decisions, refreshNow, agent } = body;
  if (!Array.isArray(decisions) || decisions.length === 0 || decisions.length > DATA_DATASETS_MAX) throw new ApiError('bad-request', 'Say what to approve or decline.');
  if (typeof refreshNow !== 'boolean') throw new ApiError('bad-request', '"refreshNow" is true or false.');
  if (agent !== null && !(typeof agent === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(agent))) throw new ApiError('bad-request', "That isn't an agent's name.");
  const out = decisions.map((one: unknown): ApproveBody['decisions'][number] => {
    if (!isRec(one) || Object.keys(one).some((key) => !DECISION_KEYS.has(key))) throw new ApiError('bad-request', 'Each decision is { "dataset", "hash", "decision" }.');
    const { dataset, hash, decision, allowLoopback } = one;
    if (typeof dataset !== 'string' || !DATA_ID_PATTERN.test(dataset)) throw new ApiError('bad-request', "That isn't a dataset name.");
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) throw new ApiError('bad-request', 'Name the text you read with "hash".');
    if (decision !== 'approve' && decision !== 'decline') throw new ApiError('bad-request', 'Approve or decline each source.');
    if (allowLoopback !== undefined && typeof allowLoopback !== 'boolean') throw new ApiError('bad-request', '"allowLoopback" is true or false.');
    return { dataset, hash, decision, allowLoopback: allowLoopback === true };
  });
  if (new Set(out.map((one) => one.dataset)).size !== out.length) throw new ApiError('bad-request', 'Decide each source once.');
  return out;
};

/** The project the review showed, sent back with an answer: null for a page that has none. */
export const shownProjectOf = (value: unknown): string | null => {
  if (value !== null && (typeof value !== 'string' || value === '' || value.length > PROJECT_DIRECTORY_MAX)) throw new ApiError('bad-request', 'Name the project you read with "project", or null for none.');
  return value;
};

const note = (draft: LiveRecord, deps: LiveDeps, what: LiveRecord['history'][number]['what'], dataset: string): void => void draft.history.unshift({ at: new Date(deps.now()).toISOString(), what, dataset, by: 'click' });

/**
 * Route 12, under the page's lock. Every decision is checked before the first is recorded. `project` is the one the sheet
 * showed: an approved query is signed with it, and with no other. Answers whether any decision was new.
 */
export const decideApprovals = (deps: LiveDeps, page: PageFiles, decisions: ApproveBody['decisions'], project: string | null): Promise<boolean> =>
  updateLive(deps, page.slug, page.dir, 'approval', (draft) => {
    // A newer data.json may hold something that decides what runs and that this build would not show.
    if (page.parsed.readOnly) throw new ApiError('conflict', DATA_NEWER_WRITE);
    const checked = decisions.map((one) => {
      const dataset = page.definition.datasets.find((entry) => entry.id === one.dataset);
      if (dataset === undefined || !isLive(dataset)) throw new ApiError('not-found', SOURCE_GONE);
      const { text: canonical, hash } = canonicalSource(dataset.source);
      if (hash !== one.hash) throw new ApiError('conflict', HASH_CHANGED);
      const approve = one.decision === 'approve';
      const loopback = approve ? loopbackOf(dataset.source) : null;
      if (approve) {
        const refused = refusalOf(dataset.source, readApproval({ hash, canonical }) !== null);
        if (refused !== null) throw new ApiError('invalid', refused);
        if (loopback !== null && one.allowLoopback !== true) throw new ApiError('invalid', CONFIRM_LOCAL);
      }
      const runsThere = approve && dataset.source.kind === 'agent';
      if (runsThere && page.project !== project) throw new ApiError('conflict', PROJECT_MOVED);
      return { id: dataset.id, hash, canonical, loopback, decision: approve ? ('approved' as const) : ('declined' as const), ...(runsThere ? { project } : {}) };
    });
    const fresh = checked.filter(({ id, hash, decision, project: runsIn }) => draft.approvals[id]?.hash !== hash || draft.approvals[id]?.decision !== decision || draft.approvals[id]?.project !== runsIn);
    for (const { id, ...record } of fresh) {
      draft.approvals[id] = { ...record, at: new Date(deps.now()).toISOString() };
      note(draft, deps, record.decision, id);
    }
    if (fresh.length === 0) return false;
    if (liveBytes(draft) > LIVE_FILE_BYTES_MAX - ROOM) {
      // Records of sources the page no longer has go first; if the agent brings one back, it asks again.
      const here = new Set(page.definition.datasets.map((dataset) => dataset.id));
      for (const records of [draft.approvals, draft.held]) for (const id of Object.keys(records)) if (!here.has(id)) delete records[id];
      if (liveBytes(draft) > LIVE_FILE_BYTES_MAX - ROOM) throw new ApiError('invalid', TOO_LONG);
    }
    return true;
  });

/**
 * Route 13, under the page's lock: the loaded rows stay. Taking back what isn't there changes nothing. A source that isn't
 * on the page is only refused afterwards, when nothing was written: `updateLive` first makes a live.json that was moved
 * aside worthless, whatever the page lists now.
 */
export const removeApproval = async (deps: LiveDeps, page: PageFiles, dataset: string): Promise<boolean> => {
  const wrote = await updateLive(deps, page.slug, page.dir, 'approval', (draft) => {
    if (draft.approvals[dataset] === undefined) return false;
    delete draft.approvals[dataset];
    note(draft, deps, 'removed-approval', dataset);
    return true;
  });
  if (!wrote && !page.definition.datasets.some((one) => one.id === dataset)) throw new ApiError('not-found', SOURCE_GONE);
  return wrote;
};

/**
 * The user has just linked the page to `project` themselves (`PATCH /designs/:slug`), under the page's lock. A query they
 * approved while the page had no project runs there from now on: this pick is the only thing that names one without a new
 * approval. One approved for another project asks again. The refresh chat of another project is forgotten.
 */
export const signPickedProject = (deps: LiveDeps, slug: string, dir: string, project: string): Promise<boolean> =>
  updateLive(deps, slug, dir, 'project', (draft) => {
    const waiting = Object.entries(draft.approvals).filter(([, approval]) => approval.project === null);
    for (const [id, approval] of waiting) draft.approvals[id] = { ...approval, project };
    const elsewhere = draft.refreshChat !== null && draft.refreshChat.project !== project;
    if (elsewhere) draft.refreshChat = null;
    return waiting.length > 0 || elsewhere;
  });

const pickSigners = new WeakMap<object, (slug: string, project: string) => Promise<void>>();
/** Set by the data routes, which know the key; `PATCH /designs/:slug` calls it once the page is linked. */
export const onProjectPicked = (ctx: ServiceContext, sign: (slug: string, project: string) => Promise<void>): void => void pickSigners.set(ctx, sign);
export const projectPicked = async (ctx: ServiceContext, slug: string, project: string): Promise<void> => pickSigners.get(ctx)?.(slug, project);
