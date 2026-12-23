// The words and rules of the Sources panel (documentation/specs/phase-4-data.md "The Sources panel", "States";
// technical §8): the order of the sources, each one's kind, size, age and status chip, which of its actions it offers
// on this device, the panel's head line and its empty state. Live sources (phase-5-data-plan.md T15) add the sentence and
// the one way forward of every status, how long rows stay fresh, Refresh all's answer and the page's own chip. Pure: no DOM.

import type { DataPageResponse, DatasetStatus, DatasetView, RefreshResponse, RefreshRunState, RefreshRunView } from '../../shared/api.ts';
import { NO_PROJECT_SENTENCE, PROJECT_CHANGED_SENTENCE, PROJECT_UNSIGNED_SENTENCE } from '../../shared/data/project-link.ts';
import type { CacheAge, SourceKind } from '../../shared/data/types.ts';
import { shownName } from '../../shared/data/read/bytes.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { curlyApostrophes, plural } from './format.ts';

export const SOURCES_TITLE = 'Sources';

/** A source's title as shown: data.json is the agent's, so its control and bidi marks go; never empty. */
export const sourceTitleOf = (dataset: Pick<DatasetView, 'title' | 'id'>): string => stripInvisible(dataset.title).replace(/\s+/g, ' ').trim() || dataset.id;
/** Words from the page's definition or the service, shown as text without invisible or bidi marks. */
export const shownWords = (text: string): string => curlyApostrophes(stripInvisible(text).trim());
/** A page a newer Design Chamber wrote: read here, never written. */
export const SOURCES_READ_ONLY = 'A newer Design Chamber wrote this page, so its sources can’t be changed here. Ask the agent in the chat instead.';
/** Why a page's sources can't be changed here: a newer build wrote it, or its data.json can't be read right now. */
export type SourcesLock = 'newer' | 'broken';
/** The panel's line for a locked page (the service would refuse a change too). */
export const sourcesLockLine = (lock: SourcesLock): string =>
  lock === 'newer' ? SOURCES_READ_ONLY : 'data.json can’t be read right now, so sources can’t be changed until it’s fixed. Ask the agent in the chat.';
export const SOURCES_EMPTY = 'No sources yet. Add a CSV, TSV or JSON file and the agent can build charts from it.';
export const SOURCES_EMPTY_ACTION = 'Add file…';

export const KIND_LABEL: Readonly<Record<SourceKind, string>> = Object.freeze({
  file: 'File',
  web: 'Web address',
  agent: 'Through the agent',
  saved: 'Saved rows',
  calc: 'Calculated',
});

export type ChipTone = 'success' | 'warning' | 'error' | 'info' | 'muted';

/** The status chip: words always, a tone beside them (never colour alone). Fresh says nothing more than its age. */
export const STATUS_CHIP: Readonly<Record<DatasetStatus, { label: string; tone: ChipTone }>> = Object.freeze({
  fresh: { label: 'Fresh', tone: 'success' },
  stale: { label: 'Stale', tone: 'warning' },
  refreshing: { label: 'Refreshing', tone: 'info' },
  failed: { label: 'Couldn’t refresh', tone: 'error' },
  'not-approved': { label: 'Not approved for refresh', tone: 'info' },
  'query-changed': { label: 'Query changed', tone: 'warning' },
  held: { label: 'Rows held back', tone: 'error' },
  declined: { label: 'Declined', tone: 'muted' },
  'never-loaded': { label: 'Not read yet', tone: 'muted' },
  'changed-outside': { label: 'Changed outside', tone: 'warning' },
  unreadable: { label: 'Couldn’t read', tone: 'error' },
});

const RANK: Readonly<Record<DatasetStatus, number>> = Object.freeze({
  failed: 0,
  unreadable: 0,
  held: 0,
  'changed-outside': 1,
  'query-changed': 1,
  stale: 1,
  'not-approved': 1,
  refreshing: 2,
  'never-loaded': 2,
  declined: 2,
  fresh: 2,
});

/** The spec's order: failed and held back first, then stale, then the rest, each group by name. */
export const orderSources = (datasets: readonly DatasetView[]): DatasetView[] =>
  [...datasets].sort((a, b) => (RANK[a.status] ?? 2) - (RANK[b.status] ?? 2) || a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "12 min ago", "3 h ago", "2 days ago": short, the same on every computer. Empty for no time. */
export const ageText = (iso: string | null, nowMs: number): string => {
  const then = iso === null ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const diff = Math.max(0, nowMs - then);
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h ago`;
  const days = Math.floor(diff / DAY);
  return days === 1 ? 'yesterday' : `${days} days ago`;
};

const grouped = (n: number): string => {
  const whole = Math.trunc(Math.abs(n)).toString();
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

/** "50,000 rows × 6 columns"; "6 columns" when the rows are not known yet. */
export const shapeText = (rows: number | null, columns: number): string => {
  const cols = `${grouped(columns)} ${columns === 1 ? 'column' : 'columns'}`;
  return rows === null ? cols : `${grouped(rows)} ${rows === 1 ? 'row' : 'rows'} × ${cols}`;
};

/** "820 B", "14 KB", "1.4 MB", "48 MB": the size a file manager shows (1 KB = 1,000 bytes). */
export const sizeText = (bytes: number | null): string | null => {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1000) return `${Math.round(bytes)} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  const mb = bytes / 1_000_000;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
};

export type SourceActionId = 'replace' | 'reveal' | 'remove';
export type SourceAction = { id: SourceActionId; label: string; disabled: boolean; reason: string | null; destructive: boolean };

export const REVEAL_REASON_PHONE = 'Show in folder works on the computer that runs OpenChamber.';

export type SourceRowView = {
  id: string;
  title: string;
  kind: string;
  /** The file's name for a file source, else the source's own summary. */
  detail: string;
  meta: string;
  chip: { label: string; tone: ChipTone } | null;
  /** The reason a source couldn't be read or refreshed, as a sentence. */
  problem: string | null;
  badValues: string | null;
  usedBy: string | null;
  actions: SourceAction[];
};

/**
 * One source's row. `phone`: what acts on the computer (Show in folder) is left out, as the viewer menu does.
 * Replace file is for files only; every source can be removed (with Undo).
 */
export const sourceRow = (dataset: DatasetView, input: { nowMs: number; phone: boolean; readOnly?: boolean }): SourceRowView => {
  const file = dataset.kind === 'file' ? dataset.source.file : null;
  const age = ageText(dataset.acceptedAt, input.nowMs);
  // A calculated source has no columns of its own until the page works it out: never "0 columns".
  const shape =
    dataset.kind === 'calc' && dataset.columns === 0
      ? dataset.rows === null
        ? 'Worked out from another source'
        : `${grouped(dataset.rows)} ${dataset.rows === 1 ? 'row' : 'rows'}`
      : shapeText(dataset.rows, dataset.columns);
  const meta = [shape, sizeText(dataset.bytes), age === '' ? null : `Read ${age}`].filter((part): part is string => part !== null && part !== '').join(' · ');
  const chip = dataset.status === 'fresh' ? null : (STATUS_CHIP[dataset.status] ?? null);
  const actions: SourceAction[] = [];
  // Read only (a newer Design Chamber wrote the page): nothing that writes, only Show in folder.
  const writes = input.readOnly !== true;
  if (dataset.kind === 'file') {
    if (writes) actions.push({ id: 'replace', label: 'Replace file…', disabled: false, reason: null, destructive: false });
    if (!input.phone) actions.push({ id: 'reveal', label: 'Show in folder', disabled: false, reason: null, destructive: false });
  }
  if (writes) actions.push({ id: 'remove', label: 'Remove source', disabled: false, reason: null, destructive: true });
  const used = dataset.usedBy.length;
  return {
    id: dataset.id,
    title: sourceTitleOf(dataset),
    kind: KIND_LABEL[dataset.kind] ?? 'Source',
    detail: file !== null ? shownName(file.name) : shownWords(dataset.source.summary),
    meta,
    chip,
    problem: dataset.reason === null || dataset.reason === '' ? null : shownWords(dataset.reason),
    badValues: dataset.badValues > 0 ? `${plural(dataset.badValues, 'value')} couldn’t be read and ${dataset.badValues === 1 ? 'shows' : 'show'} as blank.` : null,
    usedBy: used === 0 ? null : `Used by ${plural(used, 'part')}`,
    actions,
  };
};

/** The panel's head line: how many sources, and how many need a look. */
export const sourcesHeadLine = (datasets: readonly DatasetView[]): string => {
  if (datasets.length === 0) return '';
  const trouble = datasets.filter((d) => RANK[d.status] === 0).length;
  const stale = datasets.filter((d) => d.status === 'stale').length;
  const waiting = datasets.filter((d) => d.status === 'not-approved' || d.status === 'query-changed').length;
  const running = datasets.filter((d) => d.status === 'refreshing').length;
  const parts = [plural(datasets.length, 'source')];
  if (running > 0) parts.push(`${running} refreshing`);
  if (trouble > 0) parts.push(`${trouble} need${trouble === 1 ? 's' : ''} a look`);
  if (stale > 0) parts.push(`${stale} stale`);
  if (waiting > 0) parts.push(`${waiting} to approve`);
  return parts.join(' · ');
};

/** The Undo notice after Remove source: what went, and what it leaves behind. */
export const removedLine = (dataset: Pick<DatasetView, 'id' | 'title' | 'kind' | 'usedBy'>): string => {
  const title = sourceTitleOf(dataset);
  const what = dataset.kind === 'file' ? `Removed ${title}. Its file went to the trash.` : `Removed ${title}.`;
  const used = dataset.usedBy.length;
  return used === 0 ? what : `${what} ${plural(used, 'part')} used it and now ${used === 1 ? 'says' : 'say'} its data is gone.`;
};

/** After a file is added to an open page: say so, and offer the agent. */
export const addedLine = (name: string): string => `Added ${shownName(name)}. Ask the agent to use it.`;

// ---------------------------------------------------------------- live sources (web addresses, queries through the agent)

export const isLiveSource = (dataset: Pick<DatasetView, 'kind'>): boolean => dataset.kind === 'web' || dataset.kind === 'agent';

/** The one-time line on a page's first live source, and the button that puts it away for good. */
export const FIRST_LIVE_LINE = 'Rows from this source are saved in this data page’s folder on this computer.';
export const FIRST_LIVE_DONE = 'Got it';

export const REFRESH_ALL = 'Refresh all';
export const REFRESH_ALL_OFFLINE = 'You’re offline. Refresh all needs a connection.';

const AGE_WORDS: Readonly<Record<CacheAge, string>> = Object.freeze({ '15m': '15 minutes', '1h': '1 hour', '6h': '6 hours', '1d': '1 day', '1w': '1 week', never: 'Never' });
const SAME_AS_PAGE = 'page';
/** "Data goes stale after": the page's choices. */
export const CACHE_AGE_OPTIONS: readonly { id: CacheAge; label: string }[] = Object.freeze((Object.keys(AGE_WORDS) as CacheAge[]).map((id) => ({ id, label: AGE_WORDS[id] })));
/** A source's choices: the page's age, named, or one of its own. */
export const sourceAgeOptions = (pageAge: CacheAge): { id: string; label: string }[] => [{ id: SAME_AS_PAGE, label: `Same as the page (${AGE_WORDS[pageAge]})` }, ...CACHE_AGE_OPTIONS];
/** What a select's pick means for the service: an age, null for "the page's", undefined for anything else. */
export const pickedAge = (id: string): CacheAge | null | undefined => (id === SAME_AS_PAGE ? null : CACHE_AGE_OPTIONS.find((one) => one.id === id)?.id);

type AgePage = Pick<DataPageResponse, 'settings' | 'definition'>;
/** How long this page's rows stay fresh: the user's setting, data.json's, then an hour (the service's order). */
export const pageAgeOf = (page: AgePage): CacheAge => page.settings.cacheAge ?? page.definition.cacheAge ?? '1h';
const ownAgeOf = (page: AgePage, id: string): CacheAge | null => (Object.hasOwn(page.settings.cacheAgeBySource, id) ? (page.settings.cacheAgeBySource[id] ?? null) : null);
export const sourceAgeValue = (page: AgePage, id: string): string => ownAgeOf(page, id) ?? SAME_AS_PAGE;

export const SOURCE_AGES_LABEL = 'Or for one source';
export const OPEN_RULE_LABEL = 'Refresh web addresses when I open this page';
export const OPEN_RULE_NOTE = 'Only approved ones that have gone stale. Queries through the agent never run by themselves.';
/** The closed settings block says what is set, so nobody has to open it to know. */
export const refreshSettingsLine = (page: AgePage, hasWeb: boolean): string => {
  const age = pageAgeOf(page);
  const first = age === 'never' ? 'Never goes stale' : `Stale after ${AGE_WORDS[age]}`;
  return hasWeb ? `${first} · Refresh on open is ${page.settings.refreshOnOpen ? 'on' : 'off'}` : first;
};

/** Statuses a refresh can move on from; the others need an answer from the user first, or are already running. */
const CAN_RUN: ReadonlySet<DatasetStatus> = new Set(['fresh', 'stale', 'failed', 'held', 'never-loaded', 'changed-outside', 'unreadable']);

/**
 * The open rule: opening the page asks for a refresh only when the user turned it on, the computer is online, and an
 * approved web address isn't fresh. The service judges each source again and runs only the stale ones.
 */
export const refreshesOnOpen = (page: Pick<DataPageResponse, 'settings' | 'datasets'>, online: boolean): boolean =>
  online && page.settings.refreshOnOpen && page.datasets.some((one) => one.kind === 'web' && one.status !== 'fresh' && CAN_RUN.has(one.status));

/** "09:14" today, "19 Dec" before, with the year when it is another one. Empty for no time. */
export const fromWhen = (iso: string | null, nowMs: number, timeZone?: string): string => {
  const at = iso === null ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const say = (options: Intl.DateTimeFormatOptions, ms = at): string => new Intl.DateTimeFormat('en-GB', { ...options, ...(timeZone === undefined ? {} : { timeZone }) }).format(ms);
  const day: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  if (say(day) === say(day, nowMs)) return say({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  // No-break spaces: a date is never cut in two at the end of a line.
  return (say({ year: 'numeric' }) === say({ year: 'numeric' }, nowMs) ? say({ day: 'numeric', month: 'short' }) : say(day)).replaceAll(' ', '\u00a0');
};

export const RUN_OVER: ReadonlySet<RefreshRunState> = new Set(['done', 'failed', 'cancelled', 'held']);
/** The run a source is in now, if any, and how many of its sources are still going: Stop ends them together. */
export const runOfSource = (runs: readonly RefreshRunView[], id: string): { run: RefreshRunView; state: RefreshRunState; going: number } | null => {
  for (const run of runs) {
    const entry = run.datasets.find((one) => one.id === id);
    if (entry !== undefined && !RUN_OVER.has(entry.state)) return { run, state: entry.state, going: run.datasets.filter((one) => !RUN_OVER.has(one.state)).length };
  }
  return null;
};

export type LiveMainId = 'refresh' | 'stop' | 'review' | 'chat' | 'rows' | 'wait' | 'open-chat' | 'link-project';
export type LiveMenuId = 'refresh' | 'show' | 'remove-approval' | 'remove';

export const OPEN_CHAT = 'Open chat';
export const LINK_PROJECT = 'Link to a project…';
export const KEEP_WAITING = 'Keep waiting';
export const RESTARTED_LINE = 'Design Chamber restarted while refreshing. Refresh again.';
export const MODEL_TURN_LINE = 'Refreshing asks your agent in a chat, so it uses a model turn.';

/** The newest run that had this source. */
const lastRunOf = (runs: readonly RefreshRunView[], id: string): RefreshRunView | null => runs.find((run) => run.datasets.some((one) => one.id === id)) ?? null;
/** The chat of the newest run that had this source, when it has one. */
export const chatOfSource = (runs: readonly RefreshRunView[], id: string): string | null => lastRunOf(runs, id)?.sessionId ?? null;

/** Whether the user has yet to see an agent refresh on this page: rows the agent wrote while building don't count. */
export const beforeFirstAgentRefresh = (page: Pick<DataPageResponse, 'history' | 'runs' | 'datasets'>): boolean => {
  if (page.runs.some((run) => run.kind === 'agent')) return false;
  const agent = new Set(page.datasets.filter((one) => one.kind === 'agent').map((one) => one.id));
  return !page.history.some((line) => agent.has(line.dataset) && (line.what === 'refreshed' || (line.what === 'failed' && line.by !== 'agent')));
};

/**
 * The sources whose run vanished between two reads: the service that held it restarted. One that has new rows since
 * is not lost.
 */
export const lostRuns = (before: Pick<DataPageResponse, 'runs' | 'datasets'>, after: Pick<DataPageResponse, 'runs' | 'datasets'>): string[] => {
  const known = new Set(after.runs.map((run) => run.id));
  const out: string[] = [];
  for (const run of before.runs) {
    if (known.has(run.id)) continue;
    for (const entry of run.datasets) {
      const was = before.datasets.find((one) => one.id === entry.id);
      const now = after.datasets.find((one) => one.id === entry.id);
      if (!RUN_OVER.has(entry.state) && now !== undefined && now.status !== 'refreshing' && now.acceptedAt === was?.acceptedAt) out.push(entry.id);
    }
  }
  return out;
};
export type LiveRowView = {
  id: string;
  title: string;
  /** "Web address · Refreshed 2 days ago". */
  kind: string;
  age: string;
  /** "reports.example.com · 1,204 rows × 2 columns · 48 KB". */
  facts: string;
  chip: { label: string; tone: ChipTone };
  /** What the status means here, in a sentence or two; `problem` when it is something that went wrong. */
  sentence: string;
  problem: boolean;
  usedBy: string | null;
  /** The one way forward. Null on a page that can't be changed here. */
  action: { id: LiveMainId; label: string; disabled: boolean; reason: string | null } | null;
  /** Beside the way forward, and before it: Open chat, Keep waiting. */
  extra: { id: LiveMainId; label: string }[];
  /** A certified query's project, and the model turn line before the first agent refresh. */
  notes: string[];
  menu: { id: LiveMenuId; label: string; destructive: boolean }[];
};
export type LiveRowInput = {
  page: AgePage & Pick<DataPageResponse, 'runs'> & Partial<Pick<DataPageResponse, 'history' | 'datasets'>>;
  /** Its run vanished: the service restarted. */
  lost?: boolean;
  nowMs: number;
  online: boolean;
  /** The project the user just linked this page to: the last try still says there is none. */
  linkedTo?: string | null;
  /** Whether this build runs sources of this kind. */
  runs: boolean;
  readOnly?: boolean;
  timeZone?: string;
};

const runSentence = (dataset: DatasetView, state: RefreshRunState | null): string => {
  if (state === 'queued') return 'Waiting for its turn.';
  if (state === 'waiting-user') return 'The agent is waiting for your OK in chat.';
  if (state === 'long') return 'The agent hasn’t finished.';
  if (dataset.kind === 'agent') return state === 'running' ? 'The agent is running the query.' : 'Asking the agent…';
  return `Asking ${shownWords(dataset.source.summary)}…`;
};
const OFFLINE_WORDS = 'You’re offline.';

/** One live source's row: its kind, age and state in words, and one way forward. */
/** Statuses that have no reason of their own to give, so a restart can be said there. */
const LOST_SAID: ReadonlySet<DatasetStatus> = new Set(['fresh', 'stale', 'failed', 'never-loaded']);

export const liveSourceRow = (dataset: DatasetView, input: LiveRowInput): LiveRowView => {
  const { page, nowMs, timeZone } = input;
  const thing = dataset.kind === 'web' ? 'address' : 'query';
  const from = fromWhen(dataset.acceptedAt, nowMs, timeZone);
  // Rows that can't be read aren't on show, whenever they were loaded.
  const shows = dataset.rows !== null && from !== '';
  const showing = shows ? ` Showing data from ${from}.` : '';
  const running = runOfSource(page.runs, dataset.id);
  const age = ownAgeOf(page, dataset.id) ?? pageAgeOf(page);
  const reason = dataset.reason === null || dataset.reason === '' ? null : shownWords(dataset.reason);
  const status = dataset.status;
  const offline = dataset.kind === 'web' && !input.online && input.runs && CAN_RUN.has(status);

  const noProject = status === 'failed' && dataset.reason === NO_PROJECT_SENTENCE;
  /** The words are the approved ones: only the project isn't. */
  const projectOnly = status === 'query-changed' && (dataset.reason === PROJECT_CHANGED_SENTENCE || dataset.reason === PROJECT_UNSIGNED_SENTENCE);
  const linkedNow = noProject && typeof input.linkedTo === 'string' ? shownWords(input.linkedTo) : null;
  const lost = input.lost === true && LOST_SAID.has(status);
  const say = (): string => {
    if (lost) return `${RESTARTED_LINE}${showing}`;
    if (!input.runs) return `${reason ?? 'This kind of source can’t be refreshed yet.'}${showing}`;
    if (offline) return shows ? `${OFFLINE_WORDS}${showing}` : `${OFFLINE_WORDS} Refresh when you’re back online.`;
    switch (status) {
      case 'fresh':
        return age === 'never' ? 'Never goes stale. Refresh when you want newer numbers.' : `Up to date. Goes stale after ${AGE_WORDS[age]}.`;
      case 'stale':
        return age === 'never' ? 'The numbers may be out of date.' : `Older than ${AGE_WORDS[age]}, so the numbers may be out of date.`;
      case 'refreshing':
        return `${runSentence(dataset, running?.state ?? null)}${shows ? ` The numbers from ${from} stay until it’s done.` : ''}`;
      case 'failed':
        if (linkedNow !== null) return `Linked to ${linkedNow}. Try again to refresh.${showing}`;
        return `${reason ?? 'The last refresh failed.'}${showing}`;
      case 'not-approved':
        return `Approve the ${thing} and Design Chamber can refresh it.${showing}`;
      case 'query-changed':
        if (projectOnly) return `${reason ?? ''}${showing}`;
        return `The ${thing} changed since you approved it. Review it to refresh.${showing}`;
      case 'declined':
        return `You declined this ${thing}, so it isn’t refreshed.${showing}`;
      case 'held':
        return `${reason ?? `New rows came from a different ${thing}. Review them.`}${showing}`;
      case 'never-loaded':
        return 'No data yet. Refresh to load it.';
      case 'changed-outside':
        return reason ?? 'This data changed outside Design Chamber. Refresh to load it again.';
      case 'unreadable':
        return reason ?? 'The loaded rows can’t be read. Refresh to load them again.';
    }
  };

  const actionOf = (): LiveRowView['action'] => {
    if (input.readOnly === true) return null;
    if (!input.runs) return { id: 'chat', label: 'Continue in chat', disabled: false, reason: null };
    if (status === 'refreshing') {
      const together = running !== null && running.going > 1;
      return { id: 'stop', label: together ? `Stop all ${running.going}` : 'Stop', disabled: running === null, reason: running === null ? 'It’s almost done' : together ? `Stops the ${running.going} sources refreshing together` : null };
    }
    if (status === 'not-approved' || status === 'query-changed') return { id: 'review', label: 'Review…', disabled: false, reason: null };
    if (status === 'declined') return { id: 'review', label: 'Review again…', disabled: false, reason: null };
    if (status === 'held') return { id: 'rows', label: 'Review rows…', disabled: false, reason: null };
    return { id: 'refresh', label: status === 'failed' ? 'Try again' : 'Refresh', disabled: offline, reason: offline ? OFFLINE_WORDS : null };
  };

  const extraOf = (): LiveRowView['extra'] => {
    if (input.readOnly === true || !input.runs) return [];
    const chat = chatOfSource(page.runs, dataset.id) === null ? [] : [{ id: 'open-chat' as const, label: OPEN_CHAT }];
    if (status === 'refreshing') {
      if (running?.state === 'waiting-user') return chat;
      return running?.state === 'long' ? [{ id: 'wait', label: KEEP_WAITING }, ...chat] : [];
    }
    if (noProject) return linkedNow === null ? [{ id: 'link-project', label: LINK_PROJECT }] : [];
    // A refusal or a turn without rows: the chat says why.
    return status === 'failed' && lastRunOf(page.runs, dataset.id)?.datasets.some((one) => one.id === dataset.id && one.state === 'failed') === true ? chat : [];
  };

  const notes: string[] = [];
  if (dataset.certifiedIn !== null) notes.push(`Certified in ${shownWords(dataset.certifiedIn.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? '')}`);
  if (dataset.kind === 'agent' && input.runs && input.readOnly !== true && status !== 'refreshing' && page.history !== undefined && beforeFirstAgentRefresh({ history: page.history, runs: page.runs, datasets: page.datasets ?? [dataset] })) notes.push(MODEL_TURN_LINE);

  const menu: LiveRowView['menu'] = [];
  // Held rows wait for an answer, and a fresh run may still be what the user wants.
  if (input.runs && input.readOnly !== true && status === 'held') menu.push({ id: 'refresh', label: 'Refresh', destructive: false });
  if (input.runs && status !== 'not-approved' && status !== 'query-changed' && status !== 'declined') menu.push({ id: 'show', label: dataset.kind === 'web' ? 'Show the address…' : 'Show the query…', destructive: false });
  if (input.readOnly !== true) {
    if (dataset.approval === 'approved') menu.push({ id: 'remove-approval', label: 'Remove approval', destructive: false });
    menu.push({ id: 'remove', label: 'Remove source', destructive: true });
  }
  const ago = ageText(dataset.acceptedAt, nowMs);
  const used = dataset.usedBy.length;
  const kindLabel = KIND_LABEL[dataset.kind] ?? 'Source';
  const summary = shownWords(dataset.source.summary);
  // An agent source's summary is its kind again: say it once, beside the age.
  const facts = [summary === '' || summary === kindLabel ? null : summary, dataset.rows === null ? null : shapeText(dataset.rows, dataset.columns), dataset.rows === null ? null : sizeText(dataset.bytes)].filter((part): part is string => part !== null && part !== '').join(' · ');
  const lastEntry = lastRunOf(page.runs, dataset.id)?.datasets.find((one) => one.id === dataset.id);
  const stopped = CAN_RUN.has(status) && lastEntry?.state === 'cancelled';
  return {
    id: dataset.id,
    title: sourceTitleOf(dataset),
    kind: kindLabel,
    age: ago === '' ? 'Not loaded yet' : `Refreshed ${ago}`,
    facts,
    chip: stopped ? { label: 'Stopped', tone: 'muted' } : projectOnly ? { ...STATUS_CHIP[status], label: 'Approve again' } : status === 'query-changed' && dataset.kind === 'web' ? { ...STATUS_CHIP[status], label: 'Address changed' } : (STATUS_CHIP[status] ?? STATUS_CHIP['never-loaded']),
    sentence: stopped ? `Stopped.${showing}` : say(),
    extra: extraOf(),
    notes,
    problem: lost || input.runs && ((status === 'failed' && linkedNow === null) || status === 'unreadable' || status === 'held' || status === 'changed-outside'),
    usedBy: used === 0 ? null : `Used by ${plural(used, 'part')}`,
    action: actionOf(),
    menu,
  };
};

export type RefreshAllPlan = { ask: string[] | 'all' | null; skipped: RefreshResponse['skipped'] };
/** What Refresh all asks for: everything, or offline only what goes through the agent, which may not need the internet. */
export const refreshAllPlan = (datasets: readonly DatasetView[], online: boolean): RefreshAllPlan => {
  const live = datasets.filter(isLiveSource);
  if (online) return { ask: live.length === 0 ? null : 'all', skipped: [] };
  const agent = live.filter((one) => one.kind === 'agent').map((one) => one.id);
  return { ask: agent.length === 0 ? null : agent, skipped: live.filter((one) => one.kind === 'web').map((one) => ({ dataset: one.id, reason: 'offline', message: OFFLINE_WORDS })) };
};

const SKIPPED_SHOWN = 5;
/** Refresh all's answer: how many started, and each one left out with why. */
export const refreshAllAnswer = (datasets: readonly DatasetView[], asked: RefreshAllPlan['ask'], skipped: RefreshResponse['skipped']): { line: string; skipped: string[] } => {
  const out = new Set(skipped.map((one) => one.dataset));
  const ids = asked === null ? [] : asked === 'all' ? datasets.filter(isLiveSource).map((one) => one.id) : asked;
  const started = ids.filter((id) => !out.has(id)).length;
  const lines = skipped.map((one) => {
    const dataset = datasets.find((d) => d.id === one.dataset);
    return `${dataset === undefined ? one.dataset : sourceTitleOf(dataset)}: ${shownWords(one.message)}`;
  });
  const left = lines.length - SKIPPED_SHOWN;
  return {
    line: `${started === 0 ? 'Nothing to refresh right now.' : `Refreshing ${plural(started, 'source')}.`}${lines.length === 0 ? '' : ' Left out:'}`,
    skipped: left > 0 ? [...lines.slice(0, SKIPPED_SHOWN), `and ${left} more`] : lines,
  };
};

/** The chip beside the page's As of: a refresh under way first (the old numbers stay), else Stale. Words, then a tone. */
export const pageChip = (datasets: readonly DatasetView[], stale: string | null): { label: string; tone: ChipTone; title: string } | null => {
  const running = datasets.filter((one) => one.status === 'refreshing').length;
  if (running > 0) return { label: 'Refreshing', tone: 'info', title: `Refreshing ${plural(running, 'source')}. These numbers stay until it’s done.` };
  return stale === null ? null : { label: stale, tone: 'warning', title: 'Some numbers may be out of date. Refresh them in Sources.' };
};
