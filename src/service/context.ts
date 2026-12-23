// The service's composition contract (docs/SPEC.md §9.7). Every lane's routes receive one
// `ServiceContext`; each interface below is implemented by the lane named on it and faked in
// tests by `test/helpers/fake-context.ts`. Modules throw `ApiError` for user-facing failures.

import type { ServiceMark, ServiceMarkTarget } from '@openchamber/sdk';

import type {
  ChangesResponse,
  CreateCommentBody,
  CreateDesignBody,
  PatchCommentBody,
  PatchDesignBody,
  PutOutboxBody,
  PutSettingsBody,
  PutUploadChunkResponse,
  RenderMeta,
  RenderQuery,
} from '../shared/api.ts';
import type {
  ChangeEvent,
  ChangeKind,
  Comment,
  DesignFiles,
  DesignJson,
  DataChangeReason,
  DesignKind,
  DesignSummary,
  DesignWarning,
  ImportedFrom,
  JsonObject,
  JsonValue,
  Outbox,
  ServiceState,
  SettingsFile,
  SystemChangeKind,
  ThumbState,
} from '../shared/types.ts';
import type { Guard } from './guard/guard.ts';
import { ApiError } from './http.ts';

// ---- Logging ----

export type LogFields = Readonly<Record<string, string | number | boolean | null | undefined>>;

/** Structured log lines (one JSON object per line, stderr). Never pass the token, file contents, or personal data. */
export type Logger = {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
};

export const createLogger = (write: (line: string) => void = (line) => process.stderr.write(line)): Logger => {
  const emit = (level: 'info' | 'warn' | 'error', event: string, fields?: LogFields): void => {
    write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`);
  };
  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
};

// ---- WP1: settings and root (§6.5, §9.2) ----

export type SettingsStore = {
  /** Absolute current designs root (the default when unset). */
  root(): string;
  /** `os.homedir()/Documents/Designs`. */
  defaultRoot(): string;
  /** The settings file as last read or written (cached; corrupt files read as `{ version: 1 }`). */
  read(): SettingsFile;
  /** Validate and persist (atomic). A root change pushes the old root to `previousRoots`, never moves files, and notifies `onRootChange`. 400 `bad-path` on an unusable path. */
  update(patch: PutSettingsBody): Promise<SettingsFile>;
  onRootChange(listener: (root: string, previous: string) => void): () => void;
};

// ---- WP1: designs store (§6.3, §9.3) ----

/** One design as the store knows it: the merged view (state.json over design.json). */
export type DesignRecord = {
  slug: string;
  /** Absolute folder, already contained under the root. */
  path: string;
  design: DesignJson;
  state: ServiceState;
  /** Unknown top-level design.json keys. */
  extra: JsonObject;
  pending: boolean;
  files: DesignFiles;
  warnings: DesignWarning[];
  /** sha256 of the raw `screens` value in design.json; null when design.json is missing or unparseable (Phase 2 §5.1). */
  screensStamp: string | null;
  designJson: 'ok' | 'missing' | 'invalid';
};

export type DesignFilter = { q?: string; kind?: DesignKind };

/**
 * `POST /designs` input after validation; `html` already joined from an upload when one was used.
 * `importedFrom` is service-internal (native-extras §3.3 step 8, `POST /pages/from-file`), never on
 * `CreateDesignBody`; the store writes it to state.json only.
 */
export type CreateDesignInput = Omit<CreateDesignBody, 'uploadId'> & { importedFrom?: ImportedFrom };

/** `linked`: done · `has-chat`: it already had a chat (never moved) · `other-design`: the chip was made for an earlier design with this slug. */
export type LinkIfUnlinkedOutcome = 'linked' | 'has-chat' | 'other-design';

/**
 * A hook called with the exact bytes right before each rename attempt of a user write, so the
 * self-write registry knows the echo before the watcher can see the file (Phase 2 §5.1).
 */
export type WriteHooks = { beforeRename?: (bytes: Uint8Array) => void };

export type DesignStore = {
  /** Absolute folder of an existing design. Throws `bad-slug` (pattern or containment) or `not-found`. */
  dir(slug: string): Promise<string>;
  list(filter?: DesignFilter): Promise<DesignSummary[]>;
  get(slug: string): Promise<DesignRecord>;
  /** Unique slug from the title, folder, state.json, design.json, optional index.html; then runs `onCreate` hooks. */
  create(input: CreateDesignInput): Promise<DesignRecord>;
  patch(slug: string, patch: PatchDesignBody): Promise<DesignRecord>;
  /**
   * Link a design to a chat that carries its chip, under the design's lock: only when it has no chat
   * yet and its created time gives `marker` (`chipMarkerOf`), so a chip of an earlier design with the
   * same slug never claims it. Throws `bad-slug` or `not-found` like `get`.
   */
  linkIfUnlinked(slug: string, sessionId: string, marker: string): Promise<LinkIfUnlinkedOutcome>;
  /** Moves the folder to `.trash/`; answers the new absolute path. */
  trash(slug: string): Promise<string>;
  addComment(slug: string, input: CreateCommentBody): Promise<Comment>;
  updateComment(slug: string, id: string, patch: PatchCommentBody): Promise<Comment>;
  deleteComment(slug: string, id: string): Promise<void>;
  markSent(slug: string, ids: string[], version: number | null): Promise<Comment[]>;
  /**
   * The user's screen-list write (Phase 2 §5.1): under the per-slug lock, refuse a missing or
   * unparseable design.json and a stamp mismatch, apply `mutate` to the raw `screens` value and
   * merge it into design.json. Throws 409 `conflict` after the 5th lost attempt (never a false
   * success); answers the new stamp and the bytes written. `viewports` (Phase 4 sizes, AD-C7), when
   * given, is applied to the raw `viewports` value in the same write (a list replaces it, null removes
   * the key) and may throw to refuse; it re-runs on every attempt, like `mutate`.
   */
  writeScreens(
    slug: string,
    expectStamp: string,
    mutate: (raw: JsonValue | undefined) => JsonValue[],
    hooks?: WriteHooks,
    viewports?: (raw: JsonValue | undefined) => JsonValue[] | null,
  ): Promise<{ stamp: string; bytes: Uint8Array }>;
  /** Move comments between screens under the store lock (Phase 2 §6.2); `bytes` is the design.json mirror written, or null when it was skipped. */
  moveComments(slug: string, moves: { from: string; to: string; ids?: string[] }[], hooks?: WriteHooks): Promise<{ moved: { id: string; from: string; to: string }[]; bytes: Uint8Array | null }>;
  /** WP3 registers one hook that writes `.chamber/RULES.md`. A failing hook is logged, never undoes the create. */
  onCreate(hook: (record: DesignRecord) => Promise<void>): () => void;
  /**
   * Phase 2.5 §2.7: change the design's service-owned system fields (`systemDecision`,
   * `systemChoiceSeen`, `systemChoiceProblem`) under the design's lock. state.json only: these
   * fields are never mirrored into design.json. `mutate` answers null to write nothing. Throws
   * `bad-slug` or `not-found` like `get`.
   * Phase 2.6 AD-16: the same accessor carries `folderRequestSeen` and `folderRequestProblem`.
   */
  updateSystemState(slug: string, mutate: (state: ServiceState) => ServiceState | null): Promise<ServiceState>;
};

// ---- WP1: change hub (§9.4) ----

/**
 * What a module hands the hub; the hub adds `seq`. `writer` and `sha` travel on a board patch's `files` event
 * (whiteboard AD-7, AD-9): the surface that wrote board.json and the sha256 it wrote. The hub keeps them only when they
 * match `BOARD_WRITER_ID_PATTERN` and `SHA256_PATTERN`.
 */
export type ChangeEmit = { slug: string | null; kind: ChangeKind; files?: string[]; origin?: 'user'; writer?: string; sha?: string; system?: string; systemChange?: SystemChangeKind; dataChange?: DataChangeReason };

export type ChangeHub = {
  /** Same as `ServiceContext.epoch`. */
  readonly epoch: string;
  /** Highest seq emitted so far (0 before any event). */
  seq(): number;
  /** `system` and `systemChange` travel on `system` events only (Phase 2.5 §3.4). */
  emit(event: ChangeEmit): ChangeEvent;
  /** Events after `since`, or `reset` when `epoch` differs or `since` left the ring. Resolves early on the next event, at `waitMs` (≤ `CHANGES_WAIT_MAX_MS`), or when `signal` aborts. */
  waitFor(since: number, epoch: string, waitMs: number, signal?: AbortSignal): Promise<ChangesResponse>;
  /** In-process listeners (render cache, thumbnails, versions, design.json merge). */
  subscribe(listener: (event: ChangeEvent) => void): () => void;
};

// ---- WP1: uploads and outbox (§7) ----

export type UploadStore = {
  /**
   * `text` (default): throws `too-large` over `UPLOAD_TOTAL_MAX`, `conflict` with `UPLOADS_OPEN_MAX` open.
   * `base64` (Phase 2.5 §5.6, a binary file): `total` is base64 characters ≤ `BINARY_UPLOAD_TOTAL_MAX`;
   * `conflict` with `BINARY_UPLOADS_OPEN_MAX` binary uploads open.
   */
  create(total: number, encoding?: 'text' | 'base64'): string;
  /**
   * Chunks arrive in index order; throws `not-found` (unknown/expired), `conflict` (out of order), `too-large` (beyond total).
   * A base64 chunk is checked and decoded as it arrives (`bad-request` for anything that is not base64).
   */
  put(id: string, index: number, data: string): PutUploadChunkResponse;
  /** The complete text, once; the upload is gone afterwards. Throws `not-found` or `conflict` (incomplete, or a binary upload). */
  take(id: string): string;
  /** The complete decoded bytes of a base64 upload, once. Throws `not-found` or `conflict` (incomplete, or a text upload). */
  takeBytes(id: string): Buffer;
  /** Drop an upload the guest gave up on (a failed chunk, KI-22), freeing its slot; unknown ids are fine. */
  discard(id: string): void;
};

export type OutboxStore = {
  get(): Outbox | null;
  put(input: PutOutboxBody): Outbox;
  /** Answer the slot and clear it (exactly-once delivery). */
  take(): Outbox | null;
};

// ---- WP2: rendering and thumbnails (§9.5) ----

export type RenderService = {
  /** Bundle (or reuse the cached bundle of) a design document. 404 unknown screen/version, 413 over `RENDER_DOC_MAX_BYTES`. */
  render(slug: string, query: RenderQuery): Promise<RenderMeta>;
  /** Raw text chunk `n` of a cached render. Throws `stale` when the key was evicted. */
  chunk(key: string, n: number): string;
};

export type ThumbnailService = {
  /** Cheap, synchronous view for list summaries; never starts work. */
  peek(slug: string): { state: ThumbState; key: string | null };
};

// ---- Phase 1.5: design index, host calls, agent activity (documentation/specs/phase-1-5-sdk-2-7.md §3.1, §3.3, §3.4) ----

/** In-memory design summaries kept current from the change hub, so host-called routes answer without walking the root. */
export type DesignIndex = {
  /** The last good list, newest `updated` first (empty before the first load). */
  all(): readonly DesignSummary[];
  get(slug: string): DesignSummary | null;
  /** Slugs whose `sessionId` is this session. */
  bySession(sessionId: string): readonly string[];
  /** `true` once the first list has loaded; `false` when `timeoutMs` passes first. */
  ready(timeoutMs: number): Promise<boolean>;
  /** Stop listening; settles once a list in flight has finished. */
  dispose(): Promise<void>;
};

/** Calls from the service to OpenChamber (`createServiceHost`). Never throws; the token stays in this process. */
export type HostCalls = {
  /**
   * The agent instructions for every session (`directory` null or absent), or for the sessions under
   * one project folder (Phase 2.5 AD-12/AD-24; SDK `setInstructions(directory, text)`, additive per
   * directory, SP-2). Empty text removes that directory's text. `unavailable`: no host callback here
   * (tests, an old host, the host did not answer); `refused`: the host said no.
   */
  setInstructions(text: string, directory?: string | null): Promise<'saved' | 'unavailable' | 'refused'>;
  /**
   * The sidebar mark on one chat's row (native-extras §4.2; SDK `setMark`), `null` removes it.
   * Sessions only: we never mark a project or branch. `limited`: the host's `TOO_MANY_EVENTS` or
   * `TOO_MANY_MARKS`; `unavailable` and `refused` as for `setInstructions`. Never throws.
   */
  setMark(target: SessionMarkTarget, mark: ServiceMark | null): Promise<SetMarkResult>;
  // The refresh chat (phase-5-data-plan.md §4.4, §5.3). This is the only way to the host's `sessions.*` calls: never
  // throws, never logs the text, the session id or the token.
  /** Start a chat in `directory` with `prompt` as its first message; `agent` null leaves the host's default. */
  startSession(input: { prompt: string; directory: string; title: string; agent: string | null }): Promise<StartSessionResult>;
  /** Send to a chat. The caller has checked it is `idle`: sending to a waiting chat closes the question it asked. */
  sendToSession(sessionId: string, prompt: string): Promise<'sent' | HostSessionProblem>;
  sessionStatus(sessionId: string): Promise<'idle' | 'busy' | 'waiting' | HostSessionProblem>;
  /** Stop the running turn. `not-running`: there was none. A stopped turn sends no `turn-finished`. */
  stopSession(sessionId: string): Promise<'stopped' | 'not-running' | HostSessionProblem>;
};

/**
 * Why a session call didn't work. `gone`: OpenChamber says there is no such chat (the only answer that allows a new
 * one). `limited`: past the host's 60 messages an hour. `refused`: the host said no. `no-answer`: the call went out and
 * nothing came back in time, so it may have worked: never repeat it. `unavailable`: no call was made.
 */
export type HostSessionProblem = 'gone' | 'limited' | 'refused' | 'no-answer' | 'unavailable';
export type StartSessionResult = { code: 'started'; sessionId: string } | { code: Exclude<HostSessionProblem, 'gone'> };

/** The one `ServiceMarkTarget` shape Design Chamber uses: a chat's row. */
export type SessionMarkTarget = Extract<ServiceMarkTarget, { sessionId: string }>;
export type SetMarkResult = 'saved' | 'unavailable' | 'refused' | 'limited';

// ---- Native extras: quiet mode (documentation/specs/native-extras.md §4.3) ----

/** The resident service's pace: active while frames ask for changes, quiet after `QUIET_AFTER_MS` without. */
export type Pace = {
  /** A frame asked for `GET /changes`: stay (or become) active. */
  touch(): void;
};

/** The three session events Design Chamber subscribes to (manifest `contributes.sessionEvents`). */
export type TurnEventType = 'turn-started' | 'turn-finished' | 'turn-failed';

export type SessionActivity = { sessionId: string; state: 'working' | 'done' | 'failed'; at: number; directory: string | null };

/** What each linked agent is doing, from session events. */
export type ActivityTracker = {
  record(event: { sessionId: string; type: TurnEventType; at: number; directory: string | null }): void;
  /** `null` when unknown (never seen, or `working` past its expiry). */
  of(sessionId: string): SessionActivity | null;
  /** Sessions working right now. */
  working(): readonly SessionActivity[];
};

// ---- Phase 2: self-writes (§2.6) ----

/**
 * The last bytes the service itself left at each `(slug, rel)`, so the watcher can drop the
 * echo of the user's own writes without a time heuristic. Entries are never consumed and never
 * expire; a file over `SOURCE_TEXT_MAX` bytes is never recorded.
 */
export type SelfWrites = {
  /** Remember the last bytes the service left at `rel` (`null` = removed or moved away). */
  record(slug: string, rel: string, sha256: string | null, size: number | null): void;
  /** True when an entry exists and the file now matches it (absent for `null`, else size then sha256). */
  isEcho(slug: string, rel: string, dir: string): Promise<boolean>;
  /** The watcher calls this when `isEcho` answered false: the file moved past the service's write. */
  forget(slug: string, rel: string): void;
  /** Drop every entry of a design (on `removed`). */
  forgetDesign(slug: string): void;
  /** Drop everything (on a root change). */
  clear(): void;
};

// ---- The context ----

export type ServiceContext = {
  /** Folder holding package.json, dist/ and rules/ (two levels above dist/service/main.js). */
  packageRoot: string;
  /** package.json version. */
  version: string;
  /** Random per process; the change hub and /health use it. */
  epoch: string;
  log: Logger;
  settings: SettingsStore;
  store: DesignStore;
  hub: ChangeHub;
  uploads: UploadStore;
  outbox: OutboxStore;
  renders: RenderService;
  thumbnails: ThumbnailService;
  designIndex: DesignIndex;
  hostCalls: HostCalls;
  activity: ActivityTracker;
  /** Shared by the watcher (echo filter) and the edit service (records its writes); one registry per process. */
  selfWrites: SelfWrites;
  /** Keeps the user's edits while the agent's turn runs (guard/guard.ts). Set by `composeService`; without one nothing is held. */
  guard?: Guard;
  /** Quiet mode for the resident service; `routes/changes.ts` touches it. */
  pace: Pace;
  /** Register teardown (watchers, timers, child processes); run on shutdown in reverse order. */
  onDispose(fn: () => void | Promise<void>): void;
};

/**
 * Placeholder for a module a lane has not delivered yet: every method throws
 * `internal` with a sentence the UI can show. Used by main.ts until integration.
 */
export const unavailable = <T extends object>(name: string): T =>
  // Safe: callers only reach the methods of T; each one throws before returning anything.
  new Proxy({} as T, {
    get(_target, property) {
      if (property === 'then' || typeof property === 'symbol') return undefined;
      return () => {
        throw new ApiError('internal', `This part of Design Chamber (${name}) is not built yet.`);
      };
    },
  });
