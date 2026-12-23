// Refreshing through the user's own agent: the refresh chat (documentation/specs/phase-4-data-technical.md AD-D10 steps
// 1 to 9; phase-5-data-plan.md §5.3, T16).
//
// Nothing here starts by itself: `start` runs for a click on Refresh and for Approve with Refresh now (`refresh.ts`), never
// when a page opens. The timer only watches a run that a click started, and sends the rest of that same run.
//
// OpenChamber's permission covers every chat, so what is sent, and where, is kept narrow:
// - only the text `buildDataRefreshRequest` makes, from the approvals as they are right before it is sent;
// - only to the chat the page's signed live.json records, or a new one, which is then recorded;
// - only when that chat is idle, asked right before sending: a message to a waiting chat closes the question it asked;
// - a new chat only when there is none, or OpenChamber says it is gone. A call nobody answered may have worked, so it is
//   never repeated: the run says it can't tell, and rows that come for it still count.
//
// Runs live in memory; a restart forgets them. The steps of one page run one after another, so two clicks can't both start
// a chat. Rows are the drop box's work (T17): it reads `openRuns` and `stopped`, and calls `settle`. No query, value, chat
// id or title is logged.

import type { RefreshBody, RefreshRunState, RefreshRunView } from '../../shared/api.ts';
import { buildDataRefreshRequest } from '../../shared/agent/data-refresh-request.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import type { ParamValue } from '../../shared/data/approval.ts';
import type { OpenRun } from '../../shared/data/ingest-decision.ts';
import { NO_PROJECT_SENTENCE } from '../../shared/data/project-link.ts';
import { cleanName } from '../../shared/data/read/text-clean.ts';
import type { DataId } from '../../shared/data/types.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { DATA_AGENT_STATUS_POLL_MS, DATA_AGENT_WAIT_MS, DATA_LABEL_MAX } from '../../shared/limits.ts';
import type { DataChangeReason } from '../../shared/types.ts';
import type { HostCalls, HostSessionProblem } from '../context.ts';
import { ApiError } from '../http.ts';
import { samePath } from '../paths.ts';
import type { TurnEvent } from '../turn-events.ts';
import { approvalState, projectAsk, readPageLive, updateLive, type LiveDeps } from './live.ts';
import { DECISION_SENTENCE, PAGE_GONE, readPage, type PageFiles } from './page.ts';
import { newRunId } from './refresh.ts';

export const AGENT_SENTENCES = {
  busy: 'The refresh chat is busy. Try again when it finishes.',
  unsure: "Couldn't tell if the refresh started. Check the chat.",
  limited: 'Too many refreshes this hour. Try again later.',
  refused: "OpenChamber refused to ask the agent. Check that Design Chamber is approved in Settings, Extensions, and that this page's project folder still exists.",
  silent: "OpenChamber didn't answer, so the agent wasn't asked. Try again.",
  unavailable: "Design Chamber can't reach OpenChamber, so the agent wasn't asked. Restart OpenChamber and try again.",
  noProject: NO_PROJECT_SENTENCE,
  waiting: 'The agent is waiting for you in chat.',
  long: "The agent hasn't finished.",
  turnFailed: 'The agent stopped with an error before it wrote these rows. Open the chat to see why.',
  chatGone: 'The refresh chat was deleted before the rows came. Refresh again.',
  changed: 'The query changed before the agent was asked, so it was not run.',
  approvalGone: 'The approval was taken back before the agent was asked, so the query was not run.',
  wentWrong: 'Something went wrong while asking the agent, so the old rows stay. Refresh again.',
} as const;
export const noRowsSentence = (title: string): string => `The agent finished without writing rows for ${cleanName(title, 0)}. Open the chat to see why.`;

/** How long a stopped run's rows are thrown away, and an unsure run's still count. */
const REMEMBERED_MS = 60 * 60_000;
const FINISHED_KEPT = 5;
/** Events kept while a new chat is starting, because its first ones can come before its id does. */
const EARLY_EVENTS_MAX = 50;
/** Half a minute of looks. */
const IDLE_LOOKS_UNSEEN = 10;

/** One approved query to run: the hash the user approved, and the values they chose (the approved default for the rest). */
export type AgentAsk = { dataset: DataId; hash: string; values: Record<string, ParamValue> };

export type AgentRefreshDeps = LiveDeps & {
  host: Pick<HostCalls, 'startSession' | 'sendToSession' | 'sessionStatus' | 'stopSession'>;
  /** The page behind a slug now, under the data guard. */
  locate: (slug: string) => Promise<{ slug: string; dir: string }>;
  locked: <T>(slug: string, fn: () => Promise<T>) => Promise<T>;
  emit: (slug: string, reason: DataChangeReason) => void;
  /** One last pass over the page's `incoming/` when a turn ends; resolves when every file there is settled (T17). */
  ingestNow: (slug: string) => Promise<void>;
};

export type AgentRefresh = {
  /** Starts one run for these queries at once; what happens to them is in `list`. The caller has judged the approvals. */
  start: (item: { slug: string; dir: string }, asks: readonly AgentAsk[], by: Exclude<RefreshBody['reason'], 'open'>, agent: string | null) => void;
  running: (slug: string, dataset: DataId) => boolean;
  /** Newest first. */
  list: (slug: string) => RefreshRunView[];
  /** Why each source's last refresh through the agent failed, for as long as this service remembers. */
  failures: (slug: string) => ReadonlyMap<DataId, string>;
  /** False: no such run here. */
  stop: (slug: string, runId: string) => boolean;
  /** Another five minutes. False: no such run here. */
  wait: (slug: string, runId: string) => boolean;
  /** The runs whose rows are still expected, for `decideIngest`. */
  openRuns: (slug: string) => ReadonlyMap<string, OpenRun>;
  /** The runs stopped within the last hour, for `decideIngest`. */
  stopped: () => ReadonlySet<string>;
  /**
   * Rows for an open run were kept, held or refused. The history line is the caller's. While the agent is still at work a
   * refused file ends nothing: it may write the CSV or a better file next, for the same values. The turn's end does.
   */
  settle: (slug: string, runId: string, dataset: DataId, state: 'done' | 'held' | 'failed', message?: string) => void;
  /** Every top-level chat's turn events (`TurnEvents.onSession`). Never throws, never waits. */
  onSession: (event: TurnEvent) => void;
  /** Forgets every run (another designs folder, or the end). Resolves when no write of ours is under way. */
  stopAll: () => Promise<void>;
};

type Entry = {
  id: DataId;
  hash: string;
  values: Record<string, ParamValue>;
  state: RefreshRunState;
  message: string | null;
  /** What the agent was asked with; null until it was. */
  params: readonly (readonly [string, ParamValue])[] | null;
  /** The call got no answer: rows that come still count. */
  unsure: boolean;
  /** Why the last file for it was refused, while the agent may still write another. */
  refused: string | null;
};
type Run = {
  id: string;
  slug: string;
  dir: string;
  by: Exclude<RefreshBody['reason'], 'open'>;
  agent: string | null;
  started: number;
  entries: Entry[];
  sessionId: string | null;
  /** The project `sessionId` runs in. */
  project: string | null;
  deadline: number | null;
  /** The message on its way or being worked on. `taken`: OpenChamber has it. `seen`: the agent was at work. `ended`: only the last look is left. */
  turn: { sent: number; taken: boolean; seen: boolean; idle: number; ended: boolean } | null;
  ticking: boolean;
  unwatch: () => void;
};

const settled = (entry: Entry): boolean => entry.state === 'done' || entry.state === 'failed' || entry.state === 'cancelled' || entry.state === 'held';
const every = (ms: number, tick: () => void): (() => void) => {
  const timer = setInterval(tick, ms);
  timer.unref();
  return () => clearInterval(timer);
};
/** Why a chat couldn't be asked, when nothing was sent. */
const notSent = (problem: Exclude<HostSessionProblem, 'gone'>): string => (problem === 'no-answer' ? AGENT_SENTENCES.silent : AGENT_SENTENCES[problem]);

export const createAgentRefresh = (deps: AgentRefreshDeps): AgentRefresh => {
  const { host } = deps;
  const pages = new Map<string, Run[]>();
  const failed = new Map<string, Map<DataId, string>>();
  const tombstones = new Map<string, number>();
  /** Each page's steps, one after another. */
  const chains = new Map<string, Promise<void>>();
  const writes = new Set<Promise<unknown>>();
  let starting = 0;
  let early: TurnEvent[] = [];

  const isKnown = (run: Run): boolean => pages.get(run.slug)?.includes(run) === true;
  const open = (run: Run): Entry[] => run.entries.filter((entry) => !settled(entry));
  const isOver = (run: Run): boolean => !isKnown(run) || open(run).length === 0;
  const all = (): Run[] => [...pages.values()].flat();

  /** Runs `step` after the page's earlier ones. A step that throws ends its run with a sentence. */
  const inOrder = (run: Run, step: () => Promise<void>): Promise<void> => {
    const next = (chains.get(run.slug) ?? Promise.resolve()).then(step).catch(async (error: unknown) => {
      if (!(error instanceof ApiError)) deps.log.warn('data.agent-refresh-failed', { slug: run.slug, code: (error as NodeJS.ErrnoException).code ?? 'error' });
      run.turn = null;
      await fail(run, open(run), 'error', error instanceof ApiError ? error.message : AGENT_SENTENCES.wentWrong);
    });
    chains.set(run.slug, next);
    void next.then(() => {
      if (chains.get(run.slug) === next) chains.delete(run.slug);
    });
    return next;
  };

  const locked = <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const write = deps.locked(slug, fn);
    writes.add(write);
    void write.catch(() => undefined).then(() => writes.delete(write));
    return write;
  };

  const change = (run: Run, entry: Entry, state: RefreshRunState, message: string | null): boolean => {
    if (entry.state === state && entry.message === message) return false;
    entry.state = state;
    entry.message = message;
    if (isOver(run)) run.unwatch();
    return true;
  };

  const settle = (run: Run, entry: Entry, state: 'done' | 'held' | 'failed' | 'cancelled', message: string | null = null): void => {
    // An unsure run says it failed, and is done after all when its rows come.
    if (!isKnown(run) || (settled(entry) && !(entry.unsure && state !== 'cancelled'))) return;
    entry.unsure = false;
    change(run, entry, state, message);
    const why = failed.get(run.slug) ?? new Map<DataId, string>();
    if (state === 'failed' && message !== null) why.set(entry.id, message);
    else if (state !== 'cancelled') why.delete(entry.id);
    failed.set(run.slug, why);
    deps.emit(run.slug, state === 'done' ? 'rows' : state === 'held' ? 'held' : 'runs');
  };

  /** The page as it is now, still the one the click was on. */
  const pageNow = async (run: Run) => {
    const item = await deps.locate(run.slug);
    if (!samePath(item.dir, run.dir)) throw new ApiError('not-found', PAGE_GONE);
    return { page: await readPage(run.slug, item.dir), live: (await readPageLive(item.dir, run.slug, deps.keyFile)).live };
  };

  const fail = async (run: Run, entries: readonly Entry[], code: string, message: string | ((entry: Entry) => string)): Promise<void> => {
    if (entries.length === 0 || !isKnown(run)) return;
    await locked(run.slug, async () => {
      const { page } = await pageNow(run);
      // Stop, or rows, may have answered for some of them meanwhile.
      const still = entries.filter((entry) => !settled(entry));
      if (still.length === 0) return;
      await updateLive(deps, run.slug, page.dir, 'refresh history', (draft) => {
        for (const entry of still) draft.history.unshift({ at: new Date(deps.now()).toISOString(), what: 'failed', dataset: entry.id, by: run.by, result: code });
        return true;
      });
    })
      // The history line is the only thing lost; the window still gets the reason.
      .catch(() => undefined);
    for (const entry of entries) settle(run, entry, 'failed', typeof message === 'string' ? message : message(entry));
  };

  /** What the entries the agent is working on read as now. */
  const show = (run: Run, waiting = false): void => {
    const { turn } = run;
    if (turn === null) return;
    const late = run.deadline !== null && deps.now() >= run.deadline;
    const state: RefreshRunState = waiting ? 'waiting-user' : late ? 'long' : turn.taken ? 'running' : 'asking';
    const message = waiting ? AGENT_SENTENCES.waiting : late ? AGENT_SENTENCES.long : null;
    const changed = open(run).filter((entry) => entry.params !== null && change(run, entry, state, message));
    if (changed.length > 0 && isKnown(run)) deps.emit(run.slug, 'runs');
  };

  /** The page's refresh chat from now on, in the signed live.json. */
  const recordChat = async (run: Run, sessionId: string, project: string): Promise<void> => {
    await locked(run.slug, async () => {
      const { page } = await pageNow(run);
      await updateLive(deps, run.slug, page.dir, 'refresh chat', (draft) => {
        draft.refreshChat = { sessionId, startedAt: new Date(deps.now()).toISOString(), project };
        return true;
      });
    }).catch((error: unknown) => deps.log.warn('data.refresh-chat-not-saved', { slug: run.slug, code: error instanceof ApiError ? error.code : ((error as NodeJS.ErrnoException).code ?? 'error') }));
  };

  /** Asks the agent for the next of the run's queries, as many as one message holds. */
  const sendNext = async (run: Run): Promise<void> => {
    if (isOver(run) || run.turn !== null || !run.entries.some((entry) => entry.state === 'queued')) return;
    const before = await pageNow(run);
    const saved = run.sessionId !== null ? { sessionId: run.sessionId, project: run.project } : before.live.refreshChat;
    // A chat runs where it was started: another project's, or one that doesn't say, is left alone.
    let chat = saved !== null && saved.project === before.page.project ? saved.sessionId : null;
    if (chat !== null) {
      const status = await host.sessionStatus(chat);
      if (isOver(run)) return;
      if (status === 'gone') chat = null;
      else {
        const first = run.sessionId === null;
        run.sessionId = chat;
        run.project = before.page.project;
        // Between two messages of one run the chat may still be finishing: the next look tries again.
        if (status === 'busy' && !first) return;
        if (status === 'busy' || status === 'waiting') return fail(run, open(run), 'busy', AGENT_SENTENCES.busy);
        if (status !== 'idle') return fail(run, open(run), status, notSent(status));
      }
    }

    // Read after that answer, which can take half a minute: an approval taken back meanwhile sends nothing.
    const { page, live } = await pageNow(run);
    if (page.project !== before.page.project) chat = null;
    const approved = [];
    const values = new Map<DataId, Record<string, ParamValue>>();
    for (const entry of run.entries.filter((one) => one.state === 'queued')) {
      const dataset = page.definition.datasets.find((one) => one.id === entry.id);
      const approval = live.approvals[entry.id];
      const source = dataset?.source.kind === 'agent' ? dataset.source : null;
      const state = source === null ? 'changed' : approvalState(source, approval, page.project);
      if (dataset === undefined || approval === undefined || state !== 'approved' || approval.hash !== entry.hash) {
        const why = approval === undefined ? AGENT_SENTENCES.approvalGone : state === 'declined' ? DECISION_SENTENCE.declined : ((source === null ? null : projectAsk(source, approval, page.project)) ?? AGENT_SENTENCES.changed);
        await fail(run, [entry], 'approval', why);
        continue;
      }
      approved.push({ dataset: entry.id, approval, columns: dataset.columns.map((column) => column.name) });
      values.set(entry.id, entry.values);
    }
    const request = buildDataRefreshRequest({ runId: run.id, title: page.title, folder: page.dir, approved, values: Object.fromEntries(values) });
    for (const { dataset, message } of request.refused) await fail(run, run.entries.filter((entry) => entry.id === dataset), 'not-sent', message);
    const batch = request.batches[0];
    if (batch === undefined || isOver(run)) return;

    const asked = new Map(batch.datasets.map((one) => [one.dataset, one.params]));
    const now = deps.now();
    run.turn = { sent: now, taken: false, seen: false, idle: 0, ended: false };
    run.deadline = now + DATA_AGENT_WAIT_MS;
    for (const entry of open(run)) entry.params = asked.get(entry.id) ?? null;
    show(run);
    let answer: 'taken' | HostSessionProblem = 'gone';
    if (chat !== null) {
      const sent = await host.sendToSession(chat, batch.text);
      answer = sent === 'sent' ? 'taken' : sent;
    }
    if (answer === 'gone') {
      run.sessionId = null;
      if (isOver(run)) return void (run.turn = null);
      answer = await startChat(run, page, batch.text);
    }
    if (answer === 'taken') {
      run.turn.taken = true;
      // Stopped while the message was on its way.
      if (isOver(run)) return stopTurn(run);
      return show(run);
    }
    run.turn = null;
    if (answer === 'no-answer') {
      const waitedFor = open(run).filter((entry) => entry.params !== null);
      await fail(run, open(run), 'no-answer', AGENT_SENTENCES.unsure);
      for (const entry of waitedFor) entry.unsure = entry.state === 'failed';
      return;
    }
    await fail(run, open(run), answer, answer === 'gone' ? AGENT_SENTENCES.chatGone : notSent(answer));
  };

  /** `page`: as the approvals were judged, so the chat starts in the project they name and in no other. */
  const startChat = async (run: Run, page: Pick<PageFiles, 'title' | 'project'>, prompt: string): Promise<'taken' | HostSessionProblem> => {
    const directory = page.project;
    if (directory === null) throw new ApiError('invalid', AGENT_SENTENCES.noProject);
    if (isOver(run)) return 'gone';
    starting += 1;
    try {
      const name = clip(oneLine(stripInvisible(page.title)), DATA_LABEL_MAX);
      const started = await host.startSession({ prompt, directory, title: `Refresh: ${name}`, agent: run.agent });
      if (started.code !== 'started') return started.code;
      run.sessionId = started.sessionId;
      run.project = directory;
      const missed = early.filter((event) => event.session.id === started.sessionId);
      await recordChat(run, started.sessionId, directory);
      for (const event of missed) heard(run, event);
      return 'taken';
    } finally {
      starting -= 1;
      if (starting === 0) early = [];
    }
  };

  const stopTurn = async (run: Run): Promise<void> => {
    const { sessionId, turn } = run;
    run.turn = null;
    // Whatever it answers, the run is over: its rows are thrown away if they come.
    if (sessionId !== null && turn?.taken === true) await host.stopSession(sessionId);
  };

  /** The agent's turn is over: whatever it wrote is read once more before a source without rows is called failed. */
  const endTurn = async (run: Run, turn: Run['turn'], how: 'finished' | 'failed' | 'gone'): Promise<void> => {
    if (turn === null || run.turn !== turn || !isKnown(run)) return;
    turn.ended = true;
    await deps.ingestNow(run.slug).catch((error: unknown) => deps.log.warn('data.last-look-failed', { slug: run.slug, code: (error as NodeJS.ErrnoException).code ?? 'error' }));
    // Stop, pressed during that look, has ended it already.
    if (run.turn !== turn) return;
    run.turn = null;
    const asked = open(run).filter((entry) => entry.params !== null);
    if (how === 'finished') {
      const titles = new Map((await pageNow(run)).page.definition.datasets.map((dataset) => [dataset.id, dataset.title]));
      // Their history line was written when the file was refused.
      for (const entry of asked) if (entry.refused !== null) settle(run, entry, 'failed', entry.refused);
      await fail(run, asked.filter((entry) => !settled(entry)), 'no-rows', (entry) => noRowsSentence(titles.get(entry.id) ?? entry.id));
      return sendNext(run);
    }
    await fail(run, open(run), how === 'gone' ? 'chat-gone' : 'turn-failed', how === 'gone' ? AGENT_SENTENCES.chatGone : AGENT_SENTENCES.turnFailed);
  };

  /** An event of the run's own chat. One from before the message was sent belongs to an earlier turn. */
  const heard = (run: Run, event: TurnEvent): void => {
    const { turn } = run;
    if (turn === null || event.at < turn.sent) return;
    turn.seen = true;
    if (event.type !== 'turn-started') void inOrder(run, () => endTurn(run, turn, event.type === 'turn-failed' ? 'failed' : 'finished'));
  };

  /** Every few seconds while a run is open: is the agent waiting for the user, late, or done without us hearing it. */
  const look = async (run: Run): Promise<void> => {
    const { turn, sessionId } = run;
    if (isOver(run)) return;
    if (turn === null) return sendNext(run);
    if (sessionId === null || !turn.taken) return;
    const status = await host.sessionStatus(sessionId);
    if (run.turn !== turn || isOver(run)) return;
    if (status === 'gone') return endTurn(run, turn, 'gone');
    if (status === 'busy' || status === 'waiting') turn.seen = true;
    turn.idle = status === 'idle' ? turn.idle + 1 : 0;
    // OpenChamber drops events after a failed delivery, so a chat that was at work and is twice found idle is done. One
    // never seen at work gets longer, because it may not have begun.
    if (turn.idle >= (turn.seen ? 2 : IDLE_LOOKS_UNSEEN)) return endTurn(run, turn, 'finished');
    show(run, status === 'waiting');
  };

  const find = (slug: string, runId: string): Run | undefined => pages.get(slug)?.find((run) => run.id === runId);
  const forget = (): void => {
    const now = deps.now();
    for (const [id, at] of tombstones) if (now - at >= REMEMBERED_MS) tombstones.delete(id);
  };

  return {
    start: ({ slug, dir }, asks, by, agent) => {
      const run: Run = {
        id: newRunId(),
        slug,
        dir,
        by,
        agent,
        started: deps.now(),
        entries: asks.map(({ dataset, hash, values }) => ({ id: dataset, hash, values, state: 'queued', message: null, params: null, unsure: false, refused: null })),
        sessionId: null,
        project: null,
        deadline: null,
        turn: null,
        ticking: false,
        unwatch: () => undefined,
      };
      const kept = (pages.get(slug) ?? []).filter((one, at) => at < FINISHED_KEPT - 1 || !isOver(one));
      pages.set(slug, [run, ...kept]);
      run.unwatch = every(DATA_AGENT_STATUS_POLL_MS, () => {
        // One look at a time: a slow answer must not pile up the next ones.
        if (run.ticking || isOver(run)) return;
        run.ticking = true;
        void inOrder(run, () => look(run)).finally(() => (run.ticking = false));
      });
      deps.emit(slug, 'runs');
      void inOrder(run, () => sendNext(run));
    },

    running: (slug, dataset) => pages.get(slug)?.some((run) => open(run).some((entry) => entry.id === dataset)) === true,

    list: (slug) =>
      (pages.get(slug) ?? []).map((run) => ({
        id: run.id,
        datasets: run.entries.map(({ id, state, message }) => ({ id, state, message })),
        kind: 'agent',
        sessionId: run.sessionId,
        started: new Date(run.started).toISOString(),
        deadline: run.deadline === null || isOver(run) ? null : new Date(run.deadline).toISOString(),
      })),

    failures: (slug) => failed.get(slug) ?? new Map(),

    stop: (slug, runId) => {
      const run = find(slug, runId);
      if (run === undefined) return false;
      const left = open(run);
      if (left.length === 0) return true;
      tombstones.set(run.id, deps.now());
      const { turn } = run;
      for (const entry of left) settle(run, entry, 'cancelled');
      // A message still on its way is stopped when OpenChamber has taken it (`sendNext`).
      // One that has ended is left alone: what runs in the chat now is the user's own.
      if (turn?.taken === true && !turn.ended) void stopTurn(run);
      return true;
    },

    wait: (slug, runId) => {
      const run = find(slug, runId);
      if (run === undefined) return false;
      if (run.turn !== null && !isOver(run)) {
        run.deadline = deps.now() + DATA_AGENT_WAIT_MS;
        if (open(run).some((entry) => entry.state === 'long')) show(run);
        else deps.emit(slug, 'runs');
      }
      return true;
    },

    openRuns: (slug) => {
      const now = deps.now();
      const out = new Map<string, OpenRun>();
      for (const run of pages.get(slug) ?? []) {
        const expected = run.entries.flatMap(({ id, hash, params, state, unsure }): [DataId, { hash: string; params: NonNullable<Entry['params']> }][] =>
          params !== null && (state === 'failed' ? unsure && now - run.started < REMEMBERED_MS : state !== 'done' && state !== 'held' && state !== 'cancelled') ? [[id, { hash, params }]] : [],
        );
        if (expected.length > 0) out.set(run.id, new Map(expected));
      }
      return out;
    },

    stopped: () => {
      forget();
      return new Set(tombstones.keys());
    },

    settle: (slug, runId, dataset, state, message) => {
      const run = find(slug, runId);
      const entry = run?.entries.find((one) => one.id === dataset);
      if (run === undefined || entry === undefined) return;
      if (state === 'failed' && run.turn?.ended !== true) entry.refused = message ?? null;
      else settle(run, entry, state, message ?? null);
    },

    onSession: (event) => {
      if (starting > 0) early = [...early, event].slice(-EARLY_EVENTS_MAX);
      for (const run of all()) if (run.sessionId === event.session.id) heard(run, event);
    },

    stopAll: async () => {
      const runs = all();
      pages.clear();
      failed.clear();
      for (const run of runs) run.unwatch();
      await Promise.allSettled([...writes]);
    },
  };
};
