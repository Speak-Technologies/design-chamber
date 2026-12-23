// The service HTTP API contract (docs/SPEC.md §7): every route's path params, query,
// request body and response. The service router (`src/service/http.ts`) and the guest
// client (`src/guest/service-client.ts`) are both typed from `ApiRoutes`.
//
// Wire rules: JSON in and out unless a route is in `RAW_TEXT_ROUTES`; query values are
// strings (F7); every request carries the bearer token (the host adds it); errors are
// `ApiErrorBody` with the status from `API_ERROR_STATUS`.

import type { GuestSessionEventRequest, GuestSessionEventResult, MentionsResolveRequest, MentionsResolveResult, MentionsSearchRequest, MentionsSearchResult } from '@openchamber/sdk';

import type { ArtifactFacts, ArtifactJson, ArtifactTypeId, TypedComment } from './artifact-types.ts';
import type { BoardOp } from './board/schema.ts';
import type { LoadedValue } from './data/loaded-with.ts';
import type { CacheAge, ColumnType, DataId, DataJson, DataLive, FilterValue, Param, Part, PartResultData, ReadOptions, RowValue, SourceKind, TraceRef, WebSource } from './data/types.ts';
import type { LayoutJson } from './layout-json.ts';
import type {
  AgentGuideStatus,
  AgentSkillStatus,
  AnchorState,
  AssetTile,
  CandidateMark,
  BrowserSource,
  CheckFinding,
  Comment,
  CommentAnchor,
  CommentStatus,
  BuildChipData,
  Chip,
  CopyRecord,
  DesignChip,
  DesignFiles,
  DesignJson,
  DesignKind,
  DesignSummary,
  DesignSystemSummary,
  DesignWarning,
  ChangeEvent,
  ElementTarget,
  ExportFormat,
  IsoDate,
  JsonObject,
  JsonValue,
  KeptEntry,
  LivingPageView,
  LooseHtmlFile,
  Outbox,
  Preset,
  ProposalView,
  Rect,
  RepoResyncReview,
  ReviewState,
  SystemChoiceProblem,
  SystemChoiceView,
  SystemChipData,
  SystemDefaultSetting,
  SystemDetail,
  SystemPinSetting,
  SystemPinView,
  SystemSection,
  SystemSummary,
  ThumbState,
  TokenSection,
  // system-builder-depth Phase 3
  SystemComment,
  TokenExportFormat,
  VersionFileChange,
  VersionSummary,
} from './types.ts';

// ---- Errors ----

export type ApiErrorCode =
  | 'unauthorized'
  | 'bad-request'
  | 'bad-path'
  | 'bad-slug'
  | 'not-found'
  | 'conflict'
  | 'stale'
  | 'too-large'
  | 'no-html'
  | 'invalid'
  | 'read-only'
  | 'internal';

export const API_ERROR_STATUS: Readonly<Record<ApiErrorCode, number>> = {
  unauthorized: 401,
  'bad-request': 400,
  'bad-path': 400,
  'bad-slug': 400,
  'not-found': 404,
  conflict: 409,
  stale: 409,
  'too-large': 413,
  'no-html': 422,
  invalid: 422,
  'read-only': 422,
  internal: 500,
};

/** Every non-2xx answer. `message` is a user-facing sentence the UI may show as is. */
export type ApiErrorBody = { error: ApiErrorCode; message: string };

export const isApiErrorCode = (value: unknown): value is ApiErrorCode =>
  typeof value === 'string' && Object.hasOwn(API_ERROR_STATUS, value);

// ---- Bodies and answers, in §7 table order ----

export type HealthResponse = { ok: true; version: string; epoch: string };

/** A root the user switched away from; designs there are never moved [§9.2]. */
export type PreviousRoot = { path: string; exists: boolean; designCount: number };

/**
 * The Design Chamber note in every chat, this service run (use-the-project spec §2.6): `saved` the host
 * stored the current text; `pending` not sent yet (the service is still starting, or a send is under way);
 * `not-saved` the host did not store it (no host callback, a refusal, or a designs folder no note can carry).
 */
export type AgentInstructionsState = 'saved' | 'pending' | 'not-saved';

export type SettingsResponse = {
  /** Absolute current designs root. */
  root: string;
  /** `~/Documents/Designs` on this machine. */
  defaultRoot: string;
  /** Newest first, ≤ `PREVIOUS_ROOTS_MAX`. */
  previousRoots: PreviousRoot[];
  rootExists: boolean;
  chrome: { path: string | null; source: BrowserSource };
  /** Where exports are written (`~/Downloads`, or `<root>/.exports` when missing). */
  downloadsDir: string;
  /**
   * Agent discovery: the `<root>/AGENTS.md` guide and the OpenCode skill, derived from disk on every read;
   * `instructions` is the last answer the host gave for the note in every chat (use-the-project spec §2.6).
   */
  agent: { guide: AgentGuideStatus; skill: AgentSkillStatus; instructions: AgentInstructionsState };
  /**
   * Phase 2.5 §3.4: the default system and project pins, each resolved against this root, and the
   * one-time notices of a deleted system ("Acme was deleted, so it is no longer your default.").
   * Always present: the real service fills it on every `GET` and `PUT`.
   */
  systems: { default: SystemChoiceView; pins: SystemPinView[]; notices: string[] };
};

/**
 * `DELETE /agent/skill`: remove the older copy of the `design-chamber` skill a user installed from
 * Settings before the skill was built in, when it is ours and unedited. No path is ever accepted:
 * the target is fixed. Answers the copy's status afterwards (`not-installed` once it is gone).
 */
export type RemoveSkillResponse = { skill: AgentSkillStatus };

/** `name`: a loose `.html`/`.htm` file directly in the root, as listed by `GET /designs`. */
export type ImportLooseBody = { name: string };
/** `originalMovedTo`: where the original went in `.trash/`, or `null` when that move failed (both copies remain). */
export type ImportLooseResponse = { slug: string; title: string; originalMovedTo: string | null };

/** `null` resets a field to its default. 400 `bad-path` for a relative path, a filesystem root, a folder inside the extension package, or one that cannot be created. */
export type PutSettingsBody = {
  root?: string | null;
  chromePath?: string | null;
  /** Phase 2.5 §3.4: the default system choice; `null` is the same as `{ choice: 'ask' }`. 400 `bad-request` for any other shape. */
  systemDefault?: SystemDefaultSetting | null;
  /** Phase 2.5 §3.4: the whole pin list (≤ `SYSTEM_PINS_MAX`); `null` is the same as `[]`. 400 `bad-request` for a bad entry, a repeated folder or too many. */
  systemPins?: SystemPinSetting[] | null;
};

export type ChangesQuery = {
  /** Last `seq` the client has seen; `0` on the first call. */
  since: string;
  /** Epoch the client last saw; empty on the first call (answers `reset:true`). */
  epoch: string;
  /** Long-poll wait in ms, ≤ `CHANGES_WAIT_MAX_MS`; `0` answers at once. */
  wait?: string;
};

export type ChangesResponse = {
  epoch: string;
  /** Highest `seq` emitted so far; pass it back as `since`. */
  seq: number;
  /** The epoch changed or `since` fell out of the ring: refetch everything. */
  reset: boolean;
  events: ChangeEvent[];
};

export type DesignsQuery = { q?: string; kind?: DesignKind };
export type DesignListResponse = {
  root: string;
  designs: DesignSummary[];
  /** Loose html files in the root: `files` ≤ `LOOSE_LIST_MAX`, newest first; `total` counts them all. */
  loose: { files: LooseHtmlFile[]; total: number };
  /**
   * Phase 2.5 §3.2 (G1): ≤ 100 distinct `projectDirectory` values of the listed designs, each
   * `stat`ed (cached 60 s) so the list can say "Folder not found". Optional until G-a fills it.
   */
  projectFolders?: { directory: string; exists: boolean }[];
  /**
   * Phase 4 (library and canvas §A.4): every `artifact.json` folder, known type or not. Pages and canvases stay in
   * `designs`. Optional until WP-L1 fills it (absent reads as none).
   */
  artifacts?: ArtifactSummary[];
};

export type CreateDesignBody = {
  kind: DesignKind;
  title?: string;
  brief?: string;
  preset?: string | null;
  projectDirectory?: string | null;
  sessionId?: string | null;
  /** Page only: initial `index.html`, ≤ `CREATE_INLINE_HTML_MAX`; larger HTML uses `uploadId`. */
  html?: string;
  /** Page only: a completed upload holding the initial `index.html`. */
  uploadId?: string;
};
export type CreateDesignResponse = { slug: string; path: string; design: DesignJson };

export type DesignDetailResponse = {
  slug: string;
  /** Absolute design folder. */
  path: string;
  design: DesignJson;
  pending: boolean;
  files: DesignFiles;
  warnings: DesignWarning[];
  /** sha256 of the raw `screens` value in design.json; null when design.json is missing or unparseable (Phase 2 §5.1). */
  screensStamp: string | null;
  designJson: 'ok' | 'missing' | 'invalid';
  /** Phase 4 (library and canvas AD-C1): the parsed `layout.json`, null when there is none. Optional until WP-C1a fills it. */
  layout?: LayoutView | null;
};

/** `title` writes design.json's title (a user rename). */
export type PatchDesignBody = { title?: string; sessionId?: string | null; projectDirectory?: string | null };
/**
 * A page or canvas answers its `design.json`. An item of a new type (a whiteboard) takes `{ title }` and
 * `{ sessionId }` here, where its type offers them (`null` unlinks), and answers `design: null` with its library entry.
 */
export type PatchDesignResponse = { design: DesignJson } | { design: null; artifact: KnownArtifactSummary };

/** Moves the folder to `<root>/.trash/<slug>-<yyyymmddhhmmss>/`. */
export type DeleteDesignResponse = { trashedTo: string };

export type CreateCommentBody = { screen: string | null; viewport: string; anchor: CommentAnchor; body: string };
export type CommentResponse = { comment: Comment };
/**
 * A comment on an item of a new type (Phase 4 whiteboard AD-20): the type's own anchor, judged by its adapter, and
 * nothing else in the body. Kept in the item's `.chamber/artifact-state.json`; answered as a `TypedComment`.
 */
export type CreateTypedCommentBody = { anchor: JsonObject; body: string };
export type TypedCommentResponse = { comment: TypedComment };
export type TypedMarkSentResponse = { comments: TypedComment[] };
export type PatchCommentBody = { body?: string; status?: CommentStatus };
export type OkResponse = { ok: true };

/**
 * `PUT /view`: what the user has open, reported by the rail and the page (use-the-project spec §2.4).
 * `slug` null is the list, a system page or nothing open (the rest is then null or absent). A slug the
 * design does not have is 404; a `screen` or `viewport` it lacks is 400. The service writes `view.json`
 * beside settings.json; no file content and no comment text goes in. Shape and caps: `src/shared/view.ts`.
 */
export type ViewBody = {
  surface: 'rail' | 'page';
  slug: string | null;
  screen?: string | null;
  viewport?: string | null;
  mode?: 'edit' | 'play' | null;
  selection?: { selector: string; text: string } | null;
  /**
   * Phase 4 Data (AD-D24 item 3): the scheme the window shows and the host theme's chrome tokens (only the names in
   * `VIEW_THEME_TOKEN_NAMES`, strings, ≤ 2 KiB), so `dc check` can draw a data page in the user's theme. Sent with
   * any slug, null included; the service keeps the last set per scheme.
   */
  theme?: { scheme: 'light' | 'dark'; tokens: Record<string, string> } | null;
  /**
   * Phase 4 Data (QA WP-D1g round 1): the locale the window writes numbers and dates in, a BCP 47 tag of up to
   * `VIEW_LOCALE_MAX` characters, so `dc check` plans a data page in it. The service keeps the last one.
   */
  locale?: string | null;
};

export type MarkSentBody = { ids: string[]; version: number | null };
export type MarkSentResponse = { comments: Comment[] };

/** `total` = length (UTF-16 code units) of the whole text, ≤ `UPLOAD_TOTAL_MAX`. TTL `UPLOAD_TTL_MS`, ≤ `UPLOADS_OPEN_MAX` open. `encoding: "base64"` carries binary (Phase 2.5 §5.6): total ≤ `BINARY_UPLOAD_TOTAL_MAX`, ≤ `BINARY_UPLOADS_OPEN_MAX` open. */
/**
 * `purpose` (Phase 4 Data AD-D22, T0-D): `data-file` is a data source file staged on disk and capped at
 * `DATA_UPLOAD_FILE_MAX`; `media` (Phase 4 S1, T0-5) is a design system's picture, video or PDF staged on disk and capped at
 * `SYSTEM_VIDEO_MAX_BYTES`; absent is the in-memory upload.
 */
export type CreateUploadBody = { total: number; encoding?: 'text' | 'base64'; purpose?: 'data-file' | 'media' };
export type CreateUploadResponse = { uploadId: string };
/** Chunk `:index` (0-based, in order); `data` ≤ `UPLOAD_CHUNK_MAX_CHARS` after `JSON.stringify`. */
export type PutUploadChunkBody = { data: string };
/** `received` = characters stored so far; `complete` once it equals `total`. */
export type PutUploadChunkResponse = { received: number; complete: boolean };

/**
 * Phase 2.5 §3.4: `system` names a system's chat delivery (T9). The spec makes `slug` nullable
 * with exactly one of the two set; until T9 the slug stays required, so design deliveries are unchanged.
 */
export type PutOutboxBody = { sessionId: string; slug: string; system?: string; text: string; commentIds: string[]; version: number | null };
/** GET reads the slot, PUT replaces it, DELETE takes it (answers what was there, then clears — exactly-once delivery). */
export type OutboxResponse = { outbox: Outbox | null };

export type RenderQuery = { screen?: string; version?: string };
export type RenderMeta = {
  /** Render key: sha256 of the render inputs. */
  key: string;
  /** Number of `GET /render/chunk` calls needed (n = 0..chunks-1). */
  chunks: number;
  /** UTF-8 bytes of the whole document. */
  bytes: number;
  title: string;
  /** Relative references that point at files that do not exist. */
  missing: string[];
  /** References refused: outside the design folder, module imports, `<object data>`. */
  blocked: string[];
  /** Remote URLs left untouched (the host CSP blocks them). */
  external: string[];
  warnings: DesignWarning[];
};
export type RenderChunkQuery = { key: string; n: string };
/** Raw text, ≤ `RENDER_CHUNK_MAX_BYTES` UTF-8 bytes. 409 `stale` when the key was evicted. */
export type RenderChunkResponse = string;

/**
 * `file` (Phase 4 WP-C5b, AD-H3, AD-H4: the Code panel and shared rule edits): a design-relative `.css` file
 * of the design's own (not under `system/`, not tokens.css), read instead of the entry or screen; `screen` and
 * `file` never together. Its `sha256` is the `base` a rule edit carries in `StyleWhere`.
 */
export type SourceQuery = { screen?: string; file?: string };
export type SourceResponse = {
  text: string;
  bytes: number;
  /** sha256 of the raw bytes: the stamp a text edit carries as `base` (Phase 2 §2.2). */
  sha256: string;
  /** The bytes round-trip through UTF-8 (`Buffer.from(text, 'utf8')` equals them). */
  utf8: boolean;
  /** The file or a folder on its way is a link, so the page disables Edit text before the user types. */
  link: boolean;
};

export type ThumbnailResponse = {
  state: ThumbState;
  key: string | null;
  /** Base64 PNG, present when `state` is `ready`. */
  png?: string;
  width?: number;
  height?: number;
  /** User-facing reason when `failed` or `unavailable`. */
  message?: string;
};
export type ThumbnailRefreshResponse = { state: ThumbState };

/** Set when the version list had to be repaired, recovered or reset, or was written by a newer build (phase-0 spec, 0a). */
export type VersionHistoryState = 'repaired' | 'recovered' | 'reset' | 'unsupported';
export type VersionListResponse = { versions: VersionSummary[]; currentTreeHash: string; dirty: boolean; history?: VersionHistoryState };
export type CreateVersionBody = { reason: 'turn' | 'manual'; sessionId?: string | null; label?: string };
/** `null` = nothing changed since the newest version. */
export type CreateVersionResponse = { created: VersionSummary | null };
export type TurnSnapshotBody = { sessionId: string };
export type TurnSnapshotResponse = { created: { slug: string; id: string }[] };
/** `against`: `current` (default) or a version id. */
export type VersionDiffQuery = { against?: string };
export type VersionDiffResponse = { files: { path: string; change: VersionFileChange }[] };
export type RestoreVersionResponse = {
  restorePoint: VersionSummary | null;
  restored: VersionSummary;
  /** The version that holds the state from just before the restore: the restore point, or the newest version when the files already matched it. */
  before: VersionSummary;
  /**
   * Phase 4 (Whiteboard AD-11): media the version kept by reference only (the disk could neither clone, link nor copy
   * it) that is gone since, so it wasn't brought back. Absent when everything came back.
   */
  missingMedia?: { count: number; message: string };
};

/** `screen`: canvas single-file export only; default the first screen. */
export type ExportBody = { format: ExportFormat; screen?: string };
export type ExportResponse = { path: string; bytes: number; format: ExportFormat };

/**
 * `path` must be an export path issued this run, or a design folder. The system form
 * (Phase 2.5 §3.5) takes no path: the service derives it from the system's recorded home
 * (`folder` = the system folder, `repo` = the repo's system folder, `living-page` = the
 * committed page's folder, selected).
 */
export type RevealBody = { path: string } | { system: string; target: 'folder' | 'repo' | 'living-page' };

export type PresetsResponse = { presets: Preset[] };

export type ChipBody = {
  /**
   * The type to make. Widened in Phase 4 (library and canvas §A.4 Create): a type with `shipped: false` is refused.
   * Absent only with `anyType` (Something else): the agent picks the type.
   */
  kind?: DesignKind | 'data' | 'whiteboard';
  /** Phase 4 Something else: no type chosen; the request asks the agent to choose one and say why. */
  anyType?: boolean;
  brief: string;
  preset?: string | null;
  projectDirectory?: string | null;
  sessionId?: string | null;
  /** The New dialog's explicit design-system choice (Phase 2.5 §3.2): an id, `"none"` or `"ask"`. */
  system?: string;
  /** Phase 2.6 §3.2: folders and projects to file the new design into; a failure never blocks creation. */
  filing?: ChipFiling;
};
export type ChipResponse = { slug: string; chip: DesignChip; filing?: { results: MembershipResult[] } };

/** The element an ask is about: where it is, without a comment body. */
export type AskElement = Omit<CreateCommentBody, 'body'>;

export type PromptBody = {
  /**
   * `offline`: ask the agent to make the design work offline; the service builds the text and the blocked-URL list.
   * `checks`: ask the agent to fix the errors and warnings the design check counts; 422 `invalid` when there are none.
   * `ask`: the user's own words, optionally about one element.
   * `restyle` / `system-update` (Phase 2.5 §8.5): the design's system changed or was updated; `before` names
   * the version holding the previous copy, and the service reads the names from the copies, never the request.
   */
  purpose: 'revision' | 'continue' | 'offline' | 'checks' | 'ask' | 'restyle' | 'system-update';
  commentIds?: string[];
  /** Ask only: what the user wants (1 to `ASK_TEXT_MAX` characters). */
  text?: string;
  /** Ask only: the element the question is about. */
  element?: AskElement;
  /** Ask only, a canvas: ids in drawings.json of the drawings the user picked (≤ `BOARD_ASK_IDS_MAX`). */
  drawings?: string[];
  /** Revision only: how the page found each pinned element (from `anchoring.ts`), so the prompt can flag moved or missing elements. */
  anchorStates?: Record<string, AnchorState>;
  /** Restyle / system-update only: the version id taken before the link or update. */
  before?: string;
  /** Phase 4 whiteboard AD-20, ask only: the board page and items (≤ `BOARD_ASK_IDS_MAX`) or area the question is about. */
  board?: BoardAskTarget;
};
export type PromptResponse = {
  /** Revision: ≤ `REVISION_TEXT_MAX`. Continue: a short resume message. */
  text: string;
  /** Comments included in `text`. */
  commentIds: string[];
  /** Requested comments left out by the length cap; they stay `open` ("K of N sent"). */
  omitted: string[];
  /** Context chip for `startSession`. */
  chip: DesignChip;
  /**
   * The hand-edit block this message carries, for the guest's ledger clear; null when none (Phase 2 §7.3).
   * `drawingsUpTo`: it carries hand changes to a canvas's drawings too, which count in their own ledger; `upTo` is 0
   * when it carries only those.
   */
  handEdits: { upTo: number; count: number; drawingsUpTo?: number } | null;
  /**
   * Phase 3 AD-15: the references block this message carries, for `POST .../references/told` after
   * delivery; null when none. Optional until WP-E fills it (absent reads as null).
   */
  references?: { upTo: number } | null;
};

export type FromMessageBody = {
  /** Completed upload holding the message text. */
  uploadId: string;
  sessionId: string;
  sessionTitle: string;
  messageId: string;
  directory: string | null;
  /** Leave an open request for the rail (`DELETE /open-request`): the background action opens the panel next. */
  open?: boolean;
};
/** 422 `no-html` when the message has no HTML code block. */
export type FromMessageResponse = { slug: string; title: string };

/**
 * `POST /pages/from-file` (native-extras §3.3): the background action on a Files row. Exactly these
 * keys; `path` 1..`FILE_PAGE_PATH_MAX` with no control character, absolute or relative to
 * `directory`; `directory` null or an absolute folder under the same rules.
 */
export type FromFileBody = { path: string; directory: string | null };
/**
 * `reused`: the file was already a page with the same bytes, or a file of an existing design, so
 * nothing was written. `left`: local files the page uses that were not copied (outside its folder,
 * missing, or of a type that is never copied).
 */
export type FromFileResponse = { slug: string; title: string; reused: boolean; left: { outside: number; missing: number; other: number } };

/**
 * Design checks. `static` is computed by the service on every change; `render` comes from the last
 * `.chamber/check.json` (written by the agent's CLI or by `POST .../checks/run`).
 * `render.state`: `none` = never checked or unreadable file; `running` = a service run is under way;
 * `unavailable` / `failed` = as stored; `fresh` = the files are unchanged since the run; else `stale`.
 * `counts` cover static findings plus fresh render findings; stale render findings are listed but not counted.
 */
export type ChecksRenderState = 'none' | 'fresh' | 'stale' | 'running' | 'unavailable' | 'failed';
export type ChecksResponse = {
  static: { findings: CheckFinding[]; partial: boolean; at: IsoDate };
  render: { state: ChecksRenderState; at: IsoDate | null; artboards: number; skipped: number; findings: CheckFinding[] };
  counts: { errors: number; warnings: number; notes: number };
  /** A browser resolves and no run is in progress. */
  canRun: boolean;
  /** A browser resolves. Says why `canRun` is false: no browser (`false`) or a run under way (`true`). */
  browser: boolean;
};
/** `wall` (Phase 4 AD-C4): check only that wall's screens, by id; absent = every screen. */
export type ChecksRunBody = { wall?: string };
/** The run is a background job; it ends with a `checks` change event. 409 `conflict` while another design is being checked. */
export type ChecksRunResponse = { state: 'running' };

/**
 * How the rail opens a requested design: `comment` starts in Edit mode with Comment pressed;
 * `present` starts Present after mount (Phase 3 B15-1).
 */
export type OpenIntent = 'view' | 'comment' | 'present';
/** Where a system open request lands: the system page, its board, or the living page's preview frame. */
export type SystemOpenTarget = 'page' | 'board' | 'preview';
/** A design the rail should open as soon as it is up; taken once, kept `OPEN_REQUEST_TTL_MS`. */
export type DesignOpenRequest = {
  slug: string;
  intent: OpenIntent;
  created: IsoDate;
  /** Phase 4 walls (AD-C4): the wall to open, by name or id; absent = the one last open. */
  wall?: string;
};
/** Phase 2.5: a design system the rail should open (a SystemAsk block's Preview living page / Open the board). */
export type SystemOpenRequest = { system: string; target: SystemOpenTarget; created: IsoDate };
export type OpenRequest = DesignOpenRequest | SystemOpenRequest;
export type OpenRequestResponse = { request: OpenRequest | null };
/** `POST /open-request` (a Work Status row or a chat block): `intent` defaults to `view`; a system's `target` defaults to `page`. */
export type OpenRequestBody = { slug: string; intent?: OpenIntent } | { system: string; target?: SystemOpenTarget };

/** As much of a `ChecksResponse` as a badge needs; a whole `ChecksResponse` fits it. */
export type ChecksSummary = { counts: ChecksResponse['counts']; render: { state: ChecksRenderState }; canRun: boolean; browser: boolean };

// ---- Phase 1.5 (documentation/specs/phase-1-5-sdk-2-7.md §3.5) ----

/** `POST /session-events`: the host's own wire format, read with the SDK's `readSessionEventRequest`. */
export type SessionEventsBody = GuestSessionEventRequest;
/** Exactly `{ ok: true }` once the event is taken; the host reads nothing else. */
export type SessionEventsResponse = GuestSessionEventResult;

export type MentionsSearchBody = MentionsSearchRequest;
export type MentionsSearchResponse = MentionsSearchResult;
export type MentionsResolveBody = MentionsResolveRequest;
export type MentionsResolveResponse = MentionsResolveResult;

/** `GET /status/designs`: the frame's project folder and chat, both optional. */
export type StatusDesignsQuery = { directory?: string; session?: string };
/** The linked agent's state as the rail pill words it (`writing` only with a recent agent file). */
export type StatusAgentState = 'writing' | 'working' | 'failed';
export type StatusDesignRow = {
  slug: string;
  title: string;
  /** What the row is: a canvas or page, or another item the library opens (a whiteboard, a data page). */
  kind: ArtifactTypeId;
  /** Linked to the chat the frame is in. */
  here: boolean;
  agent: StatusAgentState | null;
  /** Base name of the last file the agent wrote, only with `writing`. */
  lastFile: string | null;
  /** `null` when the check state was not read in time: the row shows no check part. */
  checks: ChecksSummary | null;
  pending: boolean;
  openComments: number;
  /** The design's linked chat (`DesignSummary.sessionId`), so the status frame can match a session record's `tool` (native-extras §1.2). */
  sessionId: string | null;
};
/** `rows` ≤ `STATUS_ROWS_MAX`; `total` counts every design that matched. */
export type StatusDesignsResponse = { rows: StatusDesignRow[]; total: number };

// ---- Phase 2: edit on the canvas (documentation/specs/phase-2-technical.md §10.2) ----

/** A screen file's size and mtime as the wall shows them (render keys are built from the same). */
export type FileStamp = { size: number; mtime: IsoDate | null };

/** Where a text edit goes: the clicked element's locator, never offsets (the service re-locates in the bytes). */
export type EditTarget = { tag: string; id: string | null; text: string; sameIndex: number; sameCount: number };

/** One knob's new value: a number for a number knob, an option value for a choice knob. */
export type TweakValue = { var: string; value: number | string };

/** One hand edit per request; the service computes the bytes it writes (AD-1, AD-2). */
export type EditRequest =
  | { op: 'text'; screen: string | null; base: string; target: EditTarget; before: string; after: string }
  | { op: 'tokens'; base: string; values: TweakValue[] }
  | { op: 'reorder'; screens: string; order: string[] }
  | { op: 'duplicate'; screens: string; id: string; file: FileStamp }
  | { op: 'trash-screen'; screens: string; id: string; file: FileStamp | null }
  | { op: 'keep-direction'; screens: string; of: string; keep: string; files: { id: string; file: FileStamp | null }[] }
  /** Phase 2.5 §6.4 "Reset to system": remove these overrides (≤ 200 names) from the design's tokens.css. */
  | { op: 'token-reset'; base: string; names: string[] }
  // Phase 4 library and canvas §F: each op is a stub answering "Not built yet." until its package lands.
  | LayoutEditRequest
  | { op: 'wall'; screens: string; base: string | null; action: WallAction }
  | { op: 'size'; screens: string; screen: string; action: SizeAction }
  | { op: 'style'; screen: string | null; base: string; target: ElementTarget; where: StyleWhere; set: { prop: string; value: string }[]; remove: string[] }
  | { op: 'css'; screen: string | null; base: string; target: ElementTarget; where: StyleWhere; text: string }
  | { op: 'element'; screen: string | null; base: string; targets: ElementTarget[]; action: 'before' | 'after' | 'group' | 'ungroup' | 'delete'; neighbour?: ElementTarget }
  | { op: 'media'; screen: string | null; base: string; target: ElementTarget; upload: { uploadId: string; name: string } | null; crop?: { x: number; y: number; aspect: number | null } }
  | { op: 'goto'; screen: string; base: string; target: ElementTarget; to: string | null }
  /** Borrowed features, item 5b: `colour` as written becomes `var(<token>)` everywhere it may in one screen file (`null` = the page). */
  | { op: 'use-token'; screen: string | null; base: string; colour: string; token: string }
  | {
      op: 'replace-text';
      files: { file: string; base: string }[];
      find: string;
      replace: string;
      matchCase: boolean;
      wholeWord: boolean;
      expectCount: number;
      notes: string[];
      /**
       * Replace one place only (WP-C6): the match at `index` in `findInSource(...).matches` of `file` (document order,
       * locked matches counted), or in `findInDrawings(...).matches` for `drawings.json`. With it, `files` is that one
       * file, `notes` is empty and `expectCount` is 1. Without it, Replace all.
       */
      at?: { file: string; index: number };
      /** The walls whose drawings are replaced too (canvas only): sent exactly when `files` names `drawings.json`. */
      drawings?: string[];
    };

/** Every `EditRequest` op name. */
export type EditOp = EditRequest['op'];

/** Where a style edit writes: the element's own `style` attribute, or one rule of the design's own CSS (AD-H2). */
export type StyleWhere = 'own' | { file: string; base: string; selector: string; index: number };

/** A path into layout.json a patch may touch (AD-C3): exactly the tuples `parseLayoutPath` accepts (ids checked there). */
export type LayoutPath =
  | readonly ['boards', string]
  | readonly ['walls', 'added' | 'names', string]
  | readonly ['walls', 'order' | 'removed']
  | readonly ['screenWall' | 'groups' | 'notes' | 'noteEdits', string]
  | readonly ['locks', 'boards' | 'elements']
  | readonly ['guides', string]
  | readonly ['thumbnail'];
export type LayoutPatchOp = { set: LayoutPath; value: JsonValue } | { remove: LayoutPath };
export type LayoutReason = 'move' | 'resize' | 'tidy' | 'lock' | 'group' | 'note' | 'guides' | 'thumbnail' | 'align';
/** One user layout change (AD-C3): a patch, never a whole file. `base` is the layout.json hash the surface last saw. */
export type LayoutEditRequest = {
  op: 'layout';
  base: string | null;
  patch: LayoutPatchOp[];
  reason: LayoutReason;
  /** The user's yes to "Start a new arrangement?": replaces an unreadable layout.json, only when `base` is its hash. */
  restart?: true;
};

/** A wall op (AD-C4). Add, rename and reorder are layout patches; duplicate and delete also touch screens. */
export type WallAction =
  | { kind: 'add'; name: string }
  | { kind: 'rename'; wall: string; name: string }
  | { kind: 'reorder'; order: string[] }
  | { kind: 'duplicate'; wall: string; name: string }
  | { kind: 'delete'; wall: string; screens: 'trash' | 'move' }
  | { kind: 'move'; screens: string[]; to: string };

/** A size op (AD-C7): add a viewport, change one, or keep a responsive width as a new size. */
export type SizeAction =
  | { kind: 'add'; viewport: { label: string; width: number; height: number; kind?: 'fixed' | 'responsive' | 'print'; paper?: 'letter' | 'a4'; orientation?: 'portrait' | 'landscape' } }
  | { kind: 'change'; viewport: string; width: number; height: number }
  | { kind: 'save-width'; width: number; label: string }
  // Rename and remove a size (WP-C4, appended): `viewport` is the size's id; remove refuses the design's last size.
  | { kind: 'rename'; viewport: string; label: string }
  | { kind: 'remove'; viewport: string };

/** layout.json as a surface reads it (AD-C1, D.2): `sha` is the hash a layout patch sends as `base`. */
export type LayoutView = { sha: string | null; state: 'ok' | 'unreadable'; layout: LayoutJson | null; warnings: DesignWarning[] };

/** The stamps the edit left, for the next action on the same view without a refetch. */
export type EditStamps = { file?: string; tokens?: string; screens?: string };

export type EditResponse = {
  edit: { id: string; label: string; detail?: string; files: string[]; undoable: boolean };
  /** The "Before your edits" / "Before keeping a direction" version, or null when coalesced or deduped. */
  version: VersionSummary | null;
  coalesced: boolean;
  stamps: EditStamps;
  /** Duplicate only: the copy, so the camera can bring it into view. */
  created?: { id: string; title: string };
};

export type UndoEditResponse = { files: string[]; stamps: EditStamps; version: VersionSummary | null };

/** One knob's state in the current tokens.css (§4.2). */
export type TweakState = { var: string; state: 'ok' | 'value' | 'missing' | 'formula' | 'unit' | 'no-file'; value: number | string | null; fileUnit: string | null; alsoSet: string[] };
export type TokensResponse = { exists: boolean; editable: boolean; sha256: string | null; knobs: TweakState[] };

/**
 * Removes ledger entries with `seq ≤ upTo` once the message reached the chat; idempotent. `drawingsUpTo` (designs
 * only) does the same in the drawings' own ledger; `upTo` may be 0 beside it.
 */
export type HandEditsClearBody = { upTo: number; drawingsUpTo?: number };

/** Saved page data: pairs, not an object, so key order is insertion order and any key is plain data (§8.1). */
export type PageStateItems = [string, string][];
export type PageStateResponse = { items: PageStateItems; chars: number; gen: string; damaged?: true };
/** `gen` is opaque to the page except through `isOlderClear`; a PATCH older than a Clear is refused (§8.2). */
export type PageStatePatchBody = { gen: string; clear?: boolean; changes?: [string, string | null][] } | { gen: string; uploadId: string };
export type PageStatePatchResponse = { chars: number; gen: string };
export type PageStateClearResponse = { ok: true; gen: string };

// ---- Phase 2.5: design systems (documentation/specs/phase-2-5-technical.md §3, §6, §7) ----

/** One token edit of a system hand edit or re-sync (§6.1); values pass `validateTokenValue`. */
export type TokenEdit =
  | { kind: 'set'; name: string; mode: 'light' | 'dark'; value: string }
  | { kind: 'add'; name: string; mode: 'light' | 'dark'; value: string }
  | { kind: 'remove'; name: string; mode: 'light' | 'dark' | 'both' };

/** Where a metadata change goes in system.json (§6.2, §2.11); `['tokens', name]` with null removes the metadata. */
export type MetaPath =
  | ['tokens', string, 'note' | 'group' | 'section' | 'breakpoint']
  | ['type', string, 'family' | 'size' | 'weight' | 'lineHeight' | 'letterSpacing' | 'case' | 'note' | 'name']
  | ['components', string, 'note' | 'purpose']
  | ['fonts', string, 'family' | 'weight' | 'style']
  | ['logos', string, 'variant' | 'note']
  | ['patterns', string, 'title' | 'note' | 'kind']
  | ['brand', string, 'title' | 'note' | 'kind']
  | ['tokens', string];

export type MetaChange = { at: MetaPath; value: string | number | boolean | null };

/** The text files a system save may write (§6.2, §2.11): the overview and existing entry bodies. */
export type SystemTextFile = 'OVERVIEW.md' | `notes/${string}.md` | `patterns/${string}.md` | `brand/${string}.md`;

/**
 * `save` carries the user's edits with stamps (null = the file was absent); `resync` is built
 * server-side from the scan job's memory (§6.3), never from guest values: the request names
 * token names and asset paths only.
 */
export type SystemEditRequest =
  | {
      op: 'save';
      stamps: { tokens?: string | null; systemJson?: string | null; texts?: Record<string, string | null> };
      tokens?: TokenEdit[];
      meta?: MetaChange[];
      texts?: { file: SystemTextFile; text: string }[];
      /**
       * Phase 4 S1: the asset groups as the user left them, in order, replacing `system.json` `assetGroups` whole (needs
       * `stamps.systemJson`). Every group the user kept, the virtual Logos group with it; never the virtual Other group.
       */
      assetGroups?: AssetGroupInput[];
      /**
       * Phase 4 S4: the component groups as the user left them, in order, replacing `system.json` `componentGroups` whole
       * (needs `stamps.systemJson`); never the virtual Other group. An empty list removes every group.
       */
      componentGroups?: ComponentGroupInput[];
    }
  | { op: 'resync'; scanId: string; stamp: string; changes: string[]; add: string[]; remove: string[]; useCode: string[]; assets: string[] }
  /**
   * Phase 4 S2: move files of the system's `assets/` and `sources/` to `<root>/.trash`, with Undo for 30 minutes. Each
   * file as the Files view showed it (`stamp` from its row: a file changed since is refused as stale). A file a token,
   * group, font, logo, icon or example still uses is refused with 409 conflict and the sentence to ask with, unless
   * `confirmUsed` is true. At most `SYSTEM_FILES_TRASH_MAX` files (src/shared/system-files.ts).
   */
  | { op: 'files-trash'; files: { path: string; stamp: FileStamp }[]; confirmUsed: boolean };

/** One component group as the user saves it (Phase 4 S4): `components` are component ids, each in one group only. */
export type ComponentGroupInput = { id: string; name: string; components: string[] };

/**
 * One asset group as the user saves it (Phase 4 S1). `id` is kept for an existing group and made with `newAssetGroupId`
 * (src/shared/asset-groups.ts) for a new one; `items` are system-relative files under `assets/logos/` or
 * `assets/media/`, each in one group only.
 */
export type AssetGroupInput = { id: string; name: string; tile: AssetTile; items: string[] };

/** The stamps a system edit left, for the next action without a refetch. */
export type SystemEditStamps = { tokens?: string; systemJson?: string; texts?: Record<string, string> };

export type SystemEditResponse = {
  edit: { id: string; label: string; detail?: string; files: string[]; undoable: boolean };
  version: VersionSummary | null;
  coalesced: boolean;
  stamps: SystemEditStamps;
};

export type SystemUndoEditResponse = { files: string[]; stamps: SystemEditStamps; version: VersionSummary | null };

/** What a code scan found (§7.1); the values stay in the job's memory, only counts and paths travel. */
export type ScanSummary = {
  directory: string;
  counts: Record<TokenSection, number> & { fonts: number; logos: number };
  files: { path: string; found: number }[];
  skipped: { path: string; reason: string }[];
  assets: { path: string; kind: 'font' | 'logo'; bytes: number; family?: string; weight?: number; style?: string }[];
  /** Paths and a reason for the agent, never contents (Tailwind configs, JS themes, …). */
  forAgent: { path: string; why: string }[];
  refused: number;
  partial: boolean;
  /** Phase 2.6 §5.7: files the scan actually read (the old label counted only files with values). */
  read: number;
  /** What the scan never reads: pages, components and themes written in code (Phase 2.6 §5.7). */
  missed: { pages: number; components: number; codeThemes: number };
  /** Project scans only: existing-system locations found in the walk (Phase 2.6 §5.5). */
  candidates?: SystemCandidate[];
  candidatesMore?: number;
  /** Phase 4 A8: themes other than light and dark the scan saw (`[data-theme=ocean]`), by name; absent when there are none. */
  otherThemes?: string[];
  /** Location scans only: what the chosen folder holds (Phase 2.6 §5.6). */
  location?: LocationView;
};

/** The internal-home re-sync review (§7.3): provenance-based, with conflicts and ticks. */
export type CodeResyncReview = {
  kind: 'code';
  changed: { name: string; mode: 'light' | 'dark'; from: string; to: string }[];
  conflicts: { name: string; mode: 'light' | 'dark'; mine: string; code: string }[];
  added: string[];
  removed: string[];
  assets: { path: string; kind: 'font' | 'logo' }[];
  partial: boolean;
};

/** A scan's review: the code flavour for an internal home, the repo flavour for a repo-backed one (§7.4). */
export type ResyncReview = CodeResyncReview | RepoResyncReview;

export type SystemListResponse = { systems: SystemSummary[]; total: number; max: number };

export type CreateSystemBody = {
  name: string;
  code?: { scanId: string; assets: string[] };
  description?: { text: string; preset: string | null };
  brand?: true;
};
export type CreateSystemResponse = { id: string; system: SystemDetail };

/** One of the five patches; `livingPage` is repo home only (rev 3, AD-32), else 422. */
export type PatchSystemBody =
  | { name: string }
  | { status: 'draft' | 'ready' }
  | { review: { section: SystemSection; state: ReviewState; note?: string } }
  | { sessionId: string | null }
  | { livingPage: { embedFonts: boolean } };
export type PatchSystemResponse = { system: SystemSummary; readyNote?: { unreviewed: number } };

/** `repoUntouched: true` on a repo-backed system: only `_systems/<id>` was trashed (§3.5). */
export type DeleteSystemResponse = { trashedTo: string; clearedSettings: { default: boolean; pins: number }; repoUntouched?: true };

/**
 * `media` (Phase 4 S1): a picture, video or PDF for the asset groups, landing in `assets/media/`, sent through an upload
 * made with `purpose: 'media'` (or, for a picture up to 21 MB, an in-memory base64 upload). `group` files the added
 * picture, video or PDF (or logo) in that asset group at its end; absent puts a media file in Other and a logo where it
 * always went.
 */
export type AddSystemAssetBody = { uploadId: string; name: string; kind: 'font' | 'logo' | 'source' | 'media'; group?: string };
/** `group`: the group the file was filed in, null when none (Phase 4 S1). */
export type AddSystemAssetResponse = { asset: { file: string; kind: 'font' | 'logo' | 'source' | 'media'; bytes: number; group?: string | null }; refused: null };
export type AssetsFromFolderBody = { directory: string };
export type AssetsFromFolderResponse = { added: { file: string; kind: 'font' | 'logo' | 'source' | 'media' }[]; refused: { name: string; reason: string }[] };

/** The board render: a version (default live) and a colour scheme (default light). */
/** `proposal`: the preview board of the proposal waiting now (§5.14 step 4); not with `version`. */
export type SystemBoardQuery = { version?: string; proposal?: string; scheme?: 'light' | 'dark' };

// ---- system-builder-depth Phase 2, Wave 0 (§13 T12a) ----
/**
 * One system screen's render: `screen` is a `SYSTEM_ENTRY_ID_PATTERN` id listed in `system.json` `screens`;
 * a version (default live) or the proposal waiting now, not both, as the board. Per screen, not per
 * viewport: the frame sets the width, as `GET /designs/:slug/render` does. Answers `RenderMeta`.
 * `scheme` (default light), as the board: it keys the render, so the page loads it again on a scheme
 * change; the screen's own document is not rewritten (its `prefers-color-scheme` rules follow the frame).
 */
export type SystemScreenRenderQuery = { screen: string; version?: string; proposal?: string; scheme?: 'light' | 'dark' };
// ---- end system-builder-depth Phase 2 ----

// ---- system-builder-depth Phase 3, Wave 0 (§13 T19, T20) ----

/**
 * GET /systems/:id/export (T19): what this system can export now, for the export sheet. `dtcg` and `css`
 * always; `tailwind` only when the project uses Tailwind (a `tailwind.config.*` at the code source's root,
 * the last scan's list, or BUILD.json `drift.kinds` naming `tailwind-config`).
 */
export type SystemExportOptionsResponse = { formats: TokenExportFormat[] };
/**
 * POST /systems/:id/export (T19): a closed body; `formats` absent means every format the system can export.
 * Each listed once; `tailwind` on a project that doesn't use it is refused with a plain sentence (422).
 */
export type SystemExportBody = { formats?: TokenExportFormat[] };
/**
 * `path`: the written `<system id>-tokens.zip`, issued to the reveal registry so `POST /reveal` takes it;
 * `formats`: what the ZIP holds; `renamed`: token names suffixed after a DTCG path clash (also in README.txt).
 */
export type SystemExportResponse = { path: string; bytes: number; formats: TokenExportFormat[]; renamed: number };

/** GET /systems/:id/comments (T20). `damaged`: comments.json couldn't be read; it is set aside on the next write. */
export type SystemCommentsResponse = { comments: SystemComment[]; damaged?: true };
/** POST /systems/:id/comments (T20): `entry` a board entry key in this system, `body` 1..`COMMENT_BODY_MAX`. */
export type CreateSystemCommentBody = { entry: string; body: string };
export type SystemCommentResponse = { comment: SystemComment };
/** PATCH /systems/:id/comments/:commentId (T20); unknown fields refused. */
export type PatchSystemCommentBody = { body?: string; status?: CommentStatus };
/** POST /systems/:id/comments/mark-sent (T20): after the host sent the message; ids already sent stay as they are. */
export type MarkSystemCommentsSentBody = { ids: string[] };
export type MarkSystemCommentsSentResponse = { comments: SystemComment[] };

// ---- end system-builder-depth Phase 3 ----

export type SystemPromptPurpose =
  | 'make' | 'ask' | 'review' | 'resync-notes' | 'checks' | 'continue'
  | 'living-page' | 'reconcile' | 'build-continue'
  // system-builder-depth Phase 3 (§13 T20): every open board comment as one message
  | 'comments';
export type SystemPromptBody = {
  purpose: SystemPromptPurpose;
  /** Ask only: the user's words. */
  text?: string;
  /** Ask only: the board entry the question is about (`BOARD_ENTRY_PATTERN`). */
  entry?: string;
  /** Review only: the section marked needs-work. */
  section?: SystemSection;
  /** Resync-notes / checks: the version to compare against. */
  before?: string;
  /** Comments only (system-builder-depth Phase 3, T20): the open comments to send; absent means every open one. */
  commentIds?: string[];
};
export type SystemPromptResponse = {
  text: string;
  chip: Chip<SystemChipData>;
  handEdits: { upTo: number; count: number } | null;
  /**
   * Comments only (system-builder-depth Phase 3, T20): the comments in `text`, and those the length cap left
   * out (they stay open, "K of N sent"), as `PromptResponse` does for a design.
   */
  comments?: { commentIds: string[]; omitted: string[] };
};

/** Static system findings only (§10.3, §10.4); no browser runs for a system check. */
export type SystemChecksResponse = { findings: CheckFinding[]; counts: { errors: number; warnings: number; notes: number }; at: IsoDate };

export type CreateSystemScanBody = { directory: string; systemId?: string; location?: string };
export type CreateSystemScanResponse = { scanId: string };
export type SystemScanResponse =
  | { state: 'running'; seen: number }
  | { state: 'done'; summary: ScanSummary; review?: ResyncReview }
  | { state: 'failed' | 'cancelled' | 'root-changed'; message: string };

/**
 * Internal home: the ticked lists (§6.3). Repo-backed: `{ scanId, stamp }` only, all or nothing
 * (§7.4); `stamp` is the snapshot's treeHash at scan time, or `"none"` for the first read (rev 3 recovery).
 */
export type SystemResyncBody = {
  scanId: string;
  stamp: string;
  changes?: string[];
  add?: string[];
  remove?: string[];
  useCode?: string[];
  assets?: string[];
};
/** Repo re-sync has no Undo (rev 3, AD-33): `edit.undoable` is false and no undo record is written. */
export type SystemResyncResponse = SystemEditResponse & {
  counts: { changed: number; added: number; removed: number };
  directoryChanged?: boolean;
};

// ---- Phase 2.5: a design's system (§3.2, §2.7) ----

/**
 * What the design shows about its system (§2.7 `designSystemStatus`). `project`: no system linked, the design
 * follows its project's own design files (use-the-project spec §1.7).
 */
export type DesignSystemViewStatus =
  | { state: 'linked'; id: string; name: string; linkState: 'ok' | 'draft' | 'deleted' }
  | { state: 'invalid' }
  | { state: 'none' }
  | { state: 'ask' }
  | { state: 'project' }
  | { state: 'unset' };

/** COPY.json as the route answers it: the record without its file map. */
export type CopyRecordView = Omit<CopyRecord, 'files'> & { fileCount: number };

/** A declaration in the design's own tokens.css whose name the copy defines (§2.6). */
export type Override = { name: string; value: string; systemValue: string };

export type DesignSystemView = {
  status: DesignSystemViewStatus;
  link: CopyRecordView | null;
  systemRevision: number | null;
  updateAvailable: boolean;
  copy: { complete: boolean; missing: string[]; drift: string[]; invalid: boolean };
  overrides: Override[];
  ownTokens: number;
  choiceProblem: SystemChoiceProblem | null;
  /** sha256(COPY.json bytes or "") + ":" + sha256(design tokens.css bytes or ""). */
  stamp: string;
  /**
   * Phase 4 WP-C5a (additive; absent from older services): the custom properties of the design's own
   * `tokens.css` for the Properties panel's token pickers, linked or not (the panel uses it when no
   * system is linked). Only `:root` and `html` scope, last value wins, checked by `designTokensOf`.
   */
  tokens?: DesignToken[];
};

/** One custom property of a design's own tokens.css (`designTokensOf`). */
export type DesignToken = { name: string; value: string };

/** `to`: a system id or `none`. */
export type SystemPreviewQuery = { to: string };
export type SystemPreviewResponse = {
  fromRevision: number | null;
  toRevision: number | null;
  tokens: {
    changed: { name: string; from: string; to: string }[];
    added: string[];
    removed: string[];
    totals: { changed: number; added: number; removed: number };
  };
  components: { changed: string[]; added: string[]; removed: string[]; totals: { changed: number; added: number; removed: number } };
  overrides: string[];
  ownTokens: number;
  bytes: number;
  stamp: string;
};

export type DesignSystemActionBody =
  | { action: 'set'; to: string; stamp: string }
  | { action: 'update'; toRevision: number; stamp: string };
export type DesignSystemActionResponse = {
  before: VersionSummary | null;
  status: DesignSystemViewStatus;
  notice: 'linked' | 'switched' | 'removed' | 'updated' | 'unchanged';
};

// ---- Phase 2.5: folders (§3.3, G1) ----

/** A folder as the list answers it: live members only. */
export type FolderView = { id: string; name: string; created: IsoDate; slugs: string[] };
export type FolderListResponse = { folders: FolderView[]; projects: ProjectMembersView[]; damaged?: true };
export type CreateFolderBody = { name: string };
export type PatchFolderBody = { name: string };
export type FolderResponse = { folder: FolderView };
export type DeleteFolderResponse = { ok: true; designs: number; onlyHere: number };
/** Set semantics, idempotent; unknown slugs are skipped silently. Each list ≤ 200. */
export type FolderDesignsBody = { add?: string[]; remove?: string[] };

// ---- Phase 2.6: memberships, discovery and locations (§3, §5.5 to §5.9) ----

/** A project's manual members (Phase 2.6 AD-1); derived membership stays out of the registry. */
export type ProjectMembersView = { directory: string; slugs: string[] };
export type MembershipTarget = { kind: 'folder'; id: string } | { kind: 'project'; directory: string };
export type MembershipChange = { target: MembershipTarget; add?: string[]; remove?: string[] };
export type MembershipsBody = { changes: MembershipChange[]; atomic?: boolean };
export type MembershipResult =
  | { target: MembershipTarget; ok: true }
  | { target: MembershipTarget; ok: false; code: 'gone' | 'full' | 'invalid'; message: string };
export type MembershipsResponse = { results: MembershipResult[]; list: FolderListResponse };
/** The New dialog's filing pick: folder ids and project directories. */
export type ChipFiling = { folders?: string[]; projects?: string[] };

export type { CandidateMark };
export type SystemCandidate = {
  /** Project-relative, '/' separators, '' = project root. */
  path: string;
  marks: CandidateMark[];
  counts: { colours: number; tokens: number; docs: number; components: number; pages: number };
  /** contract, page, or a design-system-named folder: drives the sheet's nudge. */
  strong: boolean;
  registered: { id: string; name: string } | null;
};
export type LocationView = {
  /** Project-relative ('' = root). */
  path: string;
  marks: CandidateMark[];
  read: { page: string[]; docs: string[]; components: string[] };
  /** null = no system.json + tokens.css at its root. */
  contract: null | { complete: true } | { complete: false; missing: string[] };
};
export type RegisterSystemBody = { scanId: string; name: string };

// ---- Phase 2.5 S8: build tickets, the living page, stops (§3.5) ----

export type SystemChipBody = { brief: string; projectDirectory: string | null; sessionId: string | null };
export type SystemChipResponse = { ticket: string; chip: Chip<BuildChipData> };

/** rev 3: `waiting` carries the project's label (never the path); `made` carries the name. */
export type SystemBuildTicketResponse =
  | { state: 'waiting'; project: { label: string } | null }
  | { state: 'made'; id: string; name: string }
  | { state: 'expired' };

export type LivingPageRenderQuery = { which: 'staged' | 'preview'; scheme?: 'light' | 'dark' };

export type StopBuildBody = { proposalId: string | null };
export type StopBuildResponse = { undoId: string; until: IsoDate };
export type UndoStopResponse = { id: string };

/** GET /systems/:id/proposals/:proposalId (rev 3). */
export type ProposalResponse = ProposalView;
/** GET /systems/:id/living-page. */
export type LivingPageResponse = LivingPageView;

// ---- Phase 3: ways out (documentation/specs/phase-3-technical.md §4, §5) ----
// Every body is validated in its route (strict keys, lengths from limits.ts), never trusted from these types.

/** What an export job makes (AD-1). `capture` is a URL capture into `references/` (AD-17). */
/** Phase 4 whiteboard and Data (C23): the board and data kinds are in the contract, refused until PR 7 builds them. */
export type ExportKind = 'png' | 'wall' | 'pdf' | 'pptx' | 'handoff' | 'capture' | BoardExportKind | DataExportKind;
/** `full`: the whole document, cut at the picture cap (AD-3); `visible`: the viewport height. */
export type ExportLength = 'full' | 'visible';
/** Which screens: all of them, or these screen ids. */
export type ExportWhat = { scope: 'all' } | { scope: 'screens'; screens: string[] } | { scope: 'wall'; wall: string };

export type PictureOptions = { what: ExportWhat; viewports: string[]; length: ExportLength; scale: 1 | 2 };
/** `includeComments`: B14-2, off by default; off means no marker, number or comment text in the file. */
export type PdfOptions = { what: ExportWhat; viewports: string[]; length: ExportLength; includeComments: boolean };
export type PptxOptions = { viewport: string; includeDirections: boolean; notes: boolean };
/** `projectDirectory`: the project the token map scans (B16-2), or null; `zip`: also write `<slug>-handoff.zip`. */
export type HandoffOptions = { projectDirectory: string | null; onlyChanged: boolean; zip: boolean };
/** `allowLoopback`: the user confirmed a localhost address (`capture-check` answered `confirm-local`); `sizes` B17-2. */
export type CaptureOptions = { url: string; allowLoopback: boolean; sizes: 'default' | 'design' };

/**
 * The user's saved Show at choices (they live in the host's storage, so the window sends them): a direction row
 * by its original's id, a flow row and a row group by their keys; the value is a viewport id. Missing means default.
 */
export type WallShowAt = { direction: Record<string, string>; flow: Record<string, string>; row: Record<string, string> };

/** `POST /export-jobs`. `version` (B14-3): export a saved version instead of the current design. */
export type ExportJobBody =
  | { kind: 'png'; slug: string; version?: string; options: PictureOptions }
  | { kind: 'wall'; slug: string; version?: string; showAt?: WallShowAt }
  | { kind: 'pdf'; slug: string; version?: string; options: PdfOptions }
  | { kind: 'pptx'; slug: string; options: PptxOptions }
  | { kind: 'handoff'; slug: string; options: HandoffOptions }
  | { kind: 'capture'; slug: string; options: CaptureOptions }
  // Phase 4 whiteboard (C23, WB §6). `board-import` is not built (owner, 2026-12-21); its job would be started by
  // `POST /whiteboard-imports/:uploadId/finish`, never posted here, so its kind is in `ExportKind` but has no body.
  | { kind: 'board-png'; slug: string; version?: string; options: BoardExportOptions }
  | { kind: 'board-pdf'; slug: string; version?: string; options: BoardExportOptions }
  | { kind: 'board-svg'; slug: string; version?: string; options: BoardExportOptions }
  | { kind: 'board-zip'; slug: string }
  // Phase 4 Data (C23, DATA AD-D19): refused with "Not built yet." until WP-D8 (PR 7).
  | { kind: 'data-png'; slug: string; options: DataPictureExportOptions }
  | { kind: 'data-pdf'; slug: string; options: DataPdfExportOptions }
  // `filters`: the snapshot as the user sees it; absent is the whole page. The route refuses it until Phase 5 T14.
  | { kind: 'data-html'; slug: string; filters?: Record<DataId, FilterValue> }
  | { kind: 'data-csv'; slug: string; options: DataCsvExportOptions };

/** `POST /designs/:slug/export-plan`: the same body as the job it plans, minus handoff, capture and the board and data kinds. No rendering. */
export type ExportPlanBody = Exclude<ExportJobBody, { kind: 'handoff' | 'capture' | BoardExportKind | DataExportKind }>;
export type ExportPlanResponse = {
  browser: 'ready' | 'missing';
  artboards: number;
  files: number;
  pages: number;
  /** Shown as "about N MB" (AD-3). */
  estimateBytes: number;
  refusal: null | { reason: 'no-screens' | 'too-large' | 'too-many' | 'no-browser'; message: string };
  skipped: { unwritten: string[]; missingSize: string[] };
  /** Whole wall only: the scale chosen to fit the caps. */
  wallScale?: number;
};

export type ExportJobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
export type ExportJobView = {
  /** `EXPORT_JOB_ID_PATTERN`. */
  id: string;
  kind: ExportKind;
  slug: string;
  title: string;
  state: ExportJobState;
  /** `label` is the plain line the notice shows ("Exporting 3 of 12 pictures"). */
  progress: { done: number; total: number; label: string };
  result: null | {
    /** The export file, or the handoff folder, or the reference name. */
    path: string | null;
    bytes: number;
    failed: { screen: string; viewport: string; reason: string }[];
    /** Cut lengths, wall scale, blocked remote files, "changed while exporting". */
    notes: string[];
  };
  /** A plain sentence when the job failed. */
  error: string | null;
  started: IsoDate;
  finished: IsoDate | null;
};
export type ExportJobResponse = { job: ExportJobView };
/** Running and queued jobs, and those that finished in the last `EXPORT_JOBS_KEPT_MS`. */
export type ExportJobsResponse = { jobs: ExportJobView[] };

export type HandoffWarning =
  | { kind: 'directions'; screen: string; count: number }
  | { kind: 'open-comments'; count: number }
  | { kind: 'unwritten'; screens: string[] }
  | { kind: 'checks'; count: number }
  | { kind: 'agent-working' }
  | { kind: 'folder-edited' }
  | { kind: 'system-damaged'; system: string };
export type HandoffRecordView = {
  at: IsoDate;
  projectDirectory: string | null;
  sessionId: string | null;
  changedSince: boolean;
  /**
   * Whether the coding chat got the prompt: false when the host made the chat but left it empty
   * (`sent` was `no-model` or `failed`); null when there is no chat (a ZIP export) or the record predates
   * this field. Optional and additive: the service always sets it.
   */
  promptSent?: boolean | null;
};
/** `GET /designs/:slug/handoff`: what the Hand off sheet shows before anything is built (AD-12, AD-14). */
export type HandoffViewResponse = {
  /** The default prompt (AD-14), ≤ `HANDOFF_PROMPT_MAX`. */
  prompt: string;
  bundlePath: string;
  warnings: HandoffWarning[];
  last: HandoffRecordView | null;
  /** B16-1: per screen against the last handoff; null for the first handoff. */
  changes: { screen: string; state: 'new' | 'changed' | 'unchanged' }[] | null;
  browser: 'ready' | 'missing';
};
/** `POST /designs/:slug/handoff/started`: the chat the guest started from a finished handoff job. */
export type HandoffStartedBody = {
  jobId: string;
  sessionId: string;
  projectDirectory: string;
  /** False when the host made the chat but didn't send the prompt. Optional: absent reads as true (older guests). */
  promptSent?: boolean;
};

export type ReferenceType = 'png' | 'jpeg' | 'webp' | 'gif' | 'svg' | 'pdf' | 'md' | 'txt';
export type ReferenceView = {
  name: string;
  /** Design-relative path (`references/<name>`). */
  path: string;
  bytes: number;
  type: ReferenceType;
  /** The user's note, ≤ `REFERENCE_NOTE_MAX`; empty when none. */
  note: string;
  /** Set on a URL capture (AD-17). */
  source: { url: string; capturedAt: IsoDate; width: number } | null;
  added: IsoDate;
};
/** First `REFERENCES_FILES_MAX` by added time then name; `more` counts the rest; `folder` is absolute. */
export type ReferencesResponse = { references: ReferenceView[]; more: number; totalBytes: number; folder: string };
/** A completed upload (`POST /uploads`, base64) added under `name`; never replaces (`-2`, `-3`). */
export type AddReferenceBody = { uploadId: string; name: string; note?: string };
/** Exactly one of the two is set: the added reference, or why it was refused. */
export type AddReferenceResponse = { reference: ReferenceView | null; refused: null | { name: string; reason: string } };
export type PatchReferenceBody = { name: string; note: string };
export type ReferencePreviewQuery = { name: string };
/** `dataUrl` for pictures ≤ `REFERENCE_PREVIEW_BYTES_MAX` (shown only in an `<img>`); `pages` for a PDF when counted. */
export type ReferencePreviewResponse = { dataUrl: string | null; pages: number | null };
export type RemoveReferenceBody = { name: string };
/** The file went to `.trash`; `undoId` works for `REFERENCE_UNDO_MS`. */
export type RemoveReferenceResponse = { undoId: string };
export type UndoReferenceBody = { undoId: string };
/** Clears ledger entries with `seq ≤ upTo` once the message reached the chat; idempotent. */
export type ReferencesToldBody = { upTo: number };

export type CaptureCheckBody = { url: string };
/** A pure check (DNS only, no page load): `confirm-local` asks the user before a localhost capture. */
export type CaptureCheckResponse = { verdict: 'ok' | 'confirm-local' | 'refused'; url: string; message: string | null };

// ---- Watch the agent build (documentation/specs/phase-5-watch.md, part 5) ----

/**
 * The user's edits kept or lost while the agent worked (≤ `KEPT_LIST_MAX`); `more` counts the ones left out. The two flags
 * are about the whole turn, can both be true, and can be true with no entries. `dismiss-all` and the next turn clear them.
 */
export type KeptResponse = {
  entries: KeptEntry[];
  more: number;
  /** `GUARD_PUT_BACKS_MAX` was reached: nothing more is put back this turn. Dismissing it does not start the guard again. */
  stopped: boolean;
  /** Held edits went over `GUARD_HELD_EDITS_MAX` or `GUARD_HELD_BYTES_MAX`: the oldest are no longer protected. */
  dropped: boolean;
};
/** Strict keys. `use-agents` is a user's edit of its own: version first, `origin: 'user'`, no longer held. */
export type KeptBody = { id: string; action: 'use-agents' | 'dismiss' } | { action: 'dismiss-all' };

// ---- The route table ----

// ---- Phase 4: library and canvas (documentation/specs/phase-4-library-and-canvas-technical.md §A.5, §E) ----
// T0 stubs answer "Not built yet." behind the bearer check; each package that builds a route settles its shape here.

/** `POST /artifacts`: make an item of a new type in Design Chamber, without a chat (§A.4 Create). 409 for a type not shipped. */
export type CreateArtifactBody = { type: ArtifactTypeId; title: string; brief: string; projectDirectory: string | null; sessionId?: string | null };

/** A known type's library entry (§A.5). */
export type KnownArtifactSummary = {
  slug: string;
  type: ArtifactTypeId;
  title: string;
  created: IsoDate;
  updated: IsoDate;
  pending: boolean;
  sessionId: string | null;
  projectDirectory: string | null;
  openComments: number;
  thumb: { state: ThumbState; key: string | null };
  facts: ArtifactFacts;
  warnings: DesignWarning[];
  system?: DesignSystemSummary | null;
};
/**
 * The unknown-type card (§A.5): a later type (`newer`), a contract this build can't read (`unreadable`), or a
 * design.json declaring a kind that is not a design (`conflict`). `declared` only when it matches `ARTIFACT_TYPE_PATTERN`;
 * `title` cleaned of display controls and capped, or null.
 */
export type UnknownArtifactSummary = { slug: string; type: 'unknown'; declared: string | null; title: string | null; reason: 'newer' | 'unreadable' | 'conflict'; updated: IsoDate };
export type ArtifactSummary = KnownArtifactSummary | UnknownArtifactSummary;
export type CreateArtifactResponse = { slug: string; summary: ArtifactSummary };

/** `GET /designs/:slug` for a new type (§A.4 Routes). A T0 envelope: WP-L1 settles the rest. */
export type ArtifactDetail = { slug: string; path: string; summary: KnownArtifactSummary; contract: ArtifactJson; comments: TypedComment[] };

/** `GET /designs/:slug/versions/:vid/layout`: an old version's layout, for "Viewing an old version shows its layout". */
export type VersionLayoutResponse = { layout: LayoutView };

/** `GET /systems/:id/review-updates` (§L A5): designs on an older revision (≤ `REVIEW_UPDATES_ROWS`, then `more`). A T0 envelope: WP-S-C settles the rows. */
export type ReviewUpdatesView = {
  revision: number;
  /** `changes`: how many of the design's tokens differ from the system now; `kept`: how many of the design's own overrides stay. Both are absent until the service fills them. */
  rows: { slug: string; title: string; revision: number | null; changes?: number; kept?: number }[];
  more: number;
};
/** `POST /systems/:id/review-updates`: `slugs` ≤ `REVIEW_UPDATES_APPLY_MAX`; each design is all or nothing, version first. */
export type ReviewUpdatesBody = { revision: number; slugs: string[] };
export type ReviewUpdateResult = { slug: string; state: 'updated' | 'skipped'; reason?: string };
export type ReviewUpdatesResponse = { batchId: string; results: ReviewUpdateResult[] };
export type ReviewUpdatesUndoBody = { batchId: string };
export type ReviewUpdatesUndoResponse = { results: ReviewUpdateResult[] };

/**
 * `GET /systems/:id/files` (§L S2): every file in `assets/` and `sources/`, in path order, at most `SYSTEM_FILES_MAX`
 * (`cut` when the folders hold more; the rest are not listed). `totals` count the files listed, against the system's
 * limits. `readOnly`: a repo-backed system (listed, never trashed here).
 */
export type SystemFilesView = { files: SystemFileRow[]; totals: { files: number; bytes: number; maxFiles: number; maxBytes: number }; cut: boolean; readOnly: boolean };

/**
 * One file of the Files view (S2). `stamp` goes back in a `files-trash` request. `uses`: what in the system still uses it
 * (empty: nothing does). `usedBy`: designs whose copy of the system carries it, at most `SYSTEM_FILE_USED_BY_SHOWN`, in
 * title order; `usedByCount` counts them all (src/shared/system-files.ts holds the constants and sentences).
 */
export type SystemFileRow = {
  path: string;
  kind: SystemFileKind;
  bytes: number;
  stamp: FileStamp;
  uses: SystemFileUse[];
  usedBy: { slug: string; title: string }[];
  usedByCount: number;
  /** Whether Move to trash takes it: false for a name the trash refuses (`isSystemFileRel`) or a file over `SYSTEM_FILE_TRASH_BYTES_MAX`. */
  movable: boolean;
};

/** What a system file is, by its folder (fonts, logos, icons, sources, references) and else its extension. */
export type SystemFileKind = 'font' | 'logo' | 'icon' | 'picture' | 'video' | 'pdf' | 'source' | 'reference' | 'other';

/**
 * One thing in the system that uses a file (S2): a font, logo or icon entry of `system.json`, an asset group (the Logos
 * group too while it is virtual; never Other; `position` from 0), a token whose value names the file, or a live example.
 */
export type SystemFileUse =
  | { kind: 'font'; family: string }
  | { kind: 'logo'; variant: string }
  | { kind: 'icon'; name: string }
  | { kind: 'group'; group: string; name: string; position: number }
  | { kind: 'token'; name: string }
  | { kind: 'example'; entry: 'component' | 'pattern' | 'brand'; id: string; name: string };

/** `GET /systems/:id/code-changed` (§L A6): a bounded compare of the recorded source files. */
export type CodeChangedResponse = { changed: boolean; project: string | null; files: number };

// ---- end Phase 4: library and canvas ----

// ---- Phase 4: whiteboard (documentation/specs/phase-4-whiteboard-technical.md §5, §6) ----
// W-T0 stubs answer "Not built yet." behind the bearer check and the whiteboard type guard; each slice builds its
// routes. Every body is validated in its route with strict keys and lengths from limits.ts, never trusted from
// these types. Board file types live in src/shared/board/schema.ts.

/** One problem `parseBoard` found. ≤ 50 per answer, errors first. */
export type BoardProblem = { level: 'error' | 'warning'; code: string; message: string; id: string | null; line: number | null };
/** `GET /whiteboards/:slug/board`: `fallback: 'last-good'` also looks for the newest version whose board.json parses. */
export type BoardReadQuery = { fallback?: 'last-good' };
/** A canvas's drawings: `version` reads what the file held in that version (`missing` when it had none) instead of the file now. */
export type DrawingsReadQuery = BoardReadQuery & { version?: string };
export type DrawingsChunkQuery = RenderChunkQuery & { version?: string };
export type BoardReadResponse = {
  state: 'ok' | 'missing' | 'invalid' | 'newer' | 'too-large' | 'link';
  /** sha256 of the bytes read; the `base` of the next patch. */
  sha: string | null;
  bytes: number;
  /** The text, when `bytes` ≤ `BOARD_READ_INLINE_BYTES_MAX`. */
  text: string | null;
  /** Else a render-chunk key and count (`GET /whiteboards/:slug/board/chunk`). */
  chunk: { key: string; count: number } | null;
  problems: BoardProblem[];
  /** Asked for and the state is not ok: the newest version whose board.json parses. */
  lastGood: { versionId: string; n: number; created: IsoDate } | null;
  media: { bytes: number; files: number };
  /**
   * The board's comments (AD-20) from `.chamber/artifact-state.json`, in the order the file holds them, each anchor
   * the adapter's own copy; whatever state board.json is in. Comments with an anchor the board can't read are left out.
   */
  comments: TypedComment[];
};
/**
 * `POST /whiteboards/:slug/board/patch` (AD-7). `writer` matches `BOARD_WRITER_ID_PATTERN`; `(writer, seq)` makes a retry
 * answer the same. Ops inline, or over `BOARD_PATCH_INLINE_CHARS_MAX` through a text upload named by `uploadId`.
 */
export type BoardPatchBody = { base: string; writer: string; seq: number; ops?: BoardOp[]; uploadId?: string };
export type BoardPatchResponse = { sha: string; version: VersionSummary | null };

/** A media or Board ZIP upload start: refused with the limit named before any byte is kept. */
export type MediaUploadStartBody = { name: string; bytes: number };
/** `uploadId` matches `MEDIA_UPLOAD_ID_PATTERN`; `chunkBytes` is `MEDIA_UPLOAD_CHUNK_BYTES`. */
export type MediaUploadStartResponse = { uploadId: string; chunkBytes: number; chunks: number };
/** One chunk, base64, written at its own offset (chunks may arrive in any order). */
export type MediaUploadChunkBody = { data: string };
export type MediaUploadChunkResponse = { received: number };
export type MediaAsset = {
  /** `assets/<name>`. */
  rel: string;
  sha: string;
  bytes: number;
  kind: 'picture' | 'video';
  type: 'png' | 'jpeg' | 'webp' | 'gif' | 'avif' | 'svg' | 'mp4' | 'webm';
  width: number | null;
  height: number | null;
  seconds: number | null;
  codec: string | null;
  /** The same bytes were already in `assets/`, so that file is used. */
  reused: boolean;
};
export type MediaAddResponse = { asset: MediaAsset | null; refused: { name: string; reason: string } | null };
/** `GET /whiteboards/:slug/media`: `offset` and `length` as whole numbers; `length` ≤ `MEDIA_READ_CHUNK_BYTES`. */
export type MediaReadQuery = { rel: string; offset: string; length: string };
export type MediaChunkResponse = { data: string; total: number; sha: string };
export type MediaListResponse = { files: (MediaAsset & { used: boolean })[]; bytes: number; limitBytes: number; limitFiles: number };
/** `size` is one of `BOARD_PREVIEW_SIZES`. */
export type MediaPreviewQuery = { rel: string; size: string };
export type MediaPreviewResponse = { state: 'ready' | 'queued' | 'unavailable'; dataUrl: string | null; width: number | null; height: number | null };
/**
 * A video poster: WebP, ≤ `BOARD_POSTER_BYTES_MAX`, for the asset with this sha. `data` inline (base64) while the request stays under the host's body cap (about 44 KB of WebP); a larger poster goes
 * through a bytes upload (`POST /uploads`) named by `uploadId`. One of the two, never both.
 */
export type MediaPosterBody = { rel: string; sha: string; data?: string; uploadId?: string };
/** Unused files only, moved to `.trash`; `undoId` works for 30 s. */
export type MediaCleanBody = { rels: string[] };
export type MediaCleanResponse = { undoId: string; moved: number };
export type MediaCleanUndoBody = { undoId: string };
/** Paste from another board under the root. */
export type MediaCopyBody = { fromSlug: string; rels: string[] };
export type MediaCopyResponse = MediaAddResponse[];

export type BoardTemplateView = { id: string; title: string; items: number; created: IsoDate };
/** `GET /board-templates`: with `?id=`, `fragment` is that template's items as the board's clipboard text (`parseFragment`). */
export type BoardTemplatesQuery = { id?: string };
export type BoardTemplatesResponse = { templates: BoardTemplateView[]; fragment?: string };
/** A saved template: the fragment arrives through a text upload and is validated with `parseFragment`. */
export type CreateBoardTemplateBody = { title: string; uploadId: string };

/** `POST /whiteboard-imports`: a Board ZIP upload start (≤ `BOARD_ZIP_IMPORT_BYTES_MAX`). */
export type BoardImportStartBody = MediaUploadStartBody;

/** `GET /whiteboards/:slug/embed`: an agent embed's id (W8). */
export type BoardEmbedQuery = { id: string };
/** A PNG of a running embed for exports, through a media upload. */
export type BoardEmbedSnapshotBody = { id: string; uploadId: string };

/** What a board export covers (W6). */
export type BoardExportWhat =
  | { scope: 'page'; page: string }
  | { scope: 'pages' }
  | { scope: 'section'; page: string; section: string }
  | { scope: 'selection'; page: string; ids: string[] };
export type BoardExportOptions = {
  what: BoardExportWhat;
  background: 'board' | 'white' | 'none';
  theme: 'light' | 'dark';
  scale?: 1 | 2 | 4;
  includeComments?: boolean;
};
/** The board export kinds (C23). `board-import` stays refused with "Not built yet." (owner, 2026-12-21: no ZIP import). */
export type BoardExportKind = 'board-png' | 'board-pdf' | 'board-svg' | 'board-zip' | 'board-import';
export const BOARD_EXPORT_KINDS: readonly BoardExportKind[] = Object.freeze(['board-png', 'board-pdf', 'board-svg', 'board-zip', 'board-import']);

/** `PromptBody.board` (AD-20): what an ask is about. The service reads the ids' text from board.json, never from here. */
export type BoardAskTarget = { page: string; ids: string[]; area?: Rect };

// ---- end Phase 4: whiteboard ----

// ---- Phase 4: Data (documentation/specs/phase-4-data-technical.md §4, §5) ----
// T0-D stubs answer "Not built yet." behind the bearer check and the data guard; each work package builds its routes.
// Every body is validated in its route with strict keys and lengths from limits.ts, never trusted from these types.
// The file shapes (data.json, rows, saved rows, live state) live in src/shared/data/types.ts.

export type DatasetStatus =
  | 'fresh'
  | 'stale'
  | 'refreshing'
  | 'failed'
  | 'not-approved'
  | 'query-changed'
  | 'held'
  | 'declined'
  | 'never-loaded'
  | 'changed-outside'
  | 'unreadable';
export type DatasetView = {
  id: DataId;
  title: string;
  kind: SourceKind;
  rows: number | null;
  columns: number;
  bytes: number | null;
  status: DatasetStatus;
  reason: string | null;
  acceptedAt: IsoDate | null;
  by: string | null;
  /** `full`: the query or address, as data. */
  source: {
    summary: string;
    full: string | null;
    tool: string | null;
    link: string | null;
    file: { name: string; encoding: string; delimiter: string | null; sheet: string | null } | null;
  };
  approval: 'approved' | 'declined' | 'none' | 'certified';
  certifiedIn: string | null;
  verified: string | null;
  /**
   * The parameter values the rows on the page were loaded with, from the signed record: the same in every window. One with
   * `changed` means these are not the usual rows, so the page has to say so. Null when nothing is loaded or it isn't known.
   */
  loadedWith: LoadedValue[] | null;
  badValues: number;
  usedBy: DataId[];
};
export type RefreshRunState = 'queued' | 'asking' | 'running' | 'waiting-user' | 'long' | 'done' | 'failed' | 'cancelled' | 'held';
export type RefreshRunView = {
  id: string;
  datasets: { id: DataId; state: RefreshRunState; message: string | null }[];
  kind: 'web' | 'agent';
  sessionId: string | null;
  started: IsoDate;
  deadline: IsoDate | null;
};
/**
 * A version on show (AD-D17): its own data.json, sources and saved rows, with today's rows of its live sources. `note`
 * says so when it has any ("Shows today's live data"), else null.
 */
export type DataVersionOnShow = { id: string; note: string | null };
/** Route 1. `version`: that version's page, to look at only. */
export type DataPageQuery = { version?: string };
/** Route 1, and the answer of every route that changes the page: the definition and its sources, no rows. */
export type DataPageResponse = {
  /** Present only when a version was asked for. */
  version?: DataVersionOnShow;
  slug: string;
  title: string;
  definition: DataJson;
  definitionSha: string;
  datasets: DatasetView[];
  settings: DataLive['settings'];
  history: DataLive['history'];
  runs: RefreshRunView[];
  warnings: DesignWarning[];
  notice: 'first-live-source' | null;
  secretFiles: string[];
  /**
   * WP-D8 (AD-D16 rule 1): the text of the page's design system copy, `system/tokens.css`, for the chart palette
   * (`systemTokensOfCss`). Present only when that file is a plain file of at most 256 KB of UTF-8 text with no NUL;
   * absent otherwise, and in answers from an older service. Never a path.
   */
  systemTokensCss?: string;
  /** The page's comments, for its pins (T13). `GET /data/:slug` sends them; absent in other answers and from an older service. */
  comments?: TypedComment[];
};
/** Route 2 (answer ≤ `DATA_RESULTS_BYTES_MAX`). */
export type DataQueryBody = {
  filters: Record<DataId, FilterValue>;
  clicks?: { column: string; value: string }[];
  version?: string;
  parts?: DataId[];
  view: 'dashboard' | 'story';
  step?: DataId;
};
export type PartResult = {
  part: DataId;
  state: 'ok' | 'empty' | 'no-rows' | 'error' | 'too-many' | 'gone';
  message: string | null;
  asOf: IsoDate | null;
  stale: boolean;
  data: PartResultData | null;
};
export type DataResultsResponse = {
  /** Present only when a version was asked for. */
  version?: DataVersionOnShow;
  results: PartResult[];
  formulas: { id: DataId; value: number | null; reason: string | null }[];
  filterOptions: Record<DataId, { values: string[]; more: number }>;
  readAloud: { part: DataId | null; text: string }[];
  rejected: { filter: DataId; message: string }[];
};
/** Route 3. */
export type DataTraceBody = { ref: TraceRef; filters: Record<DataId, FilterValue>; version?: string };
export type DataTraceResponse = {
  shown: string;
  raw: number | string | null;
  dataset: { id: DataId; title: string };
  columns: string[];
  rowsUsed: number;
  rowsTotal: number;
  filters: string[];
  formula: { text: string; explain: string } | null;
  source: { kind: SourceKind; text: string; lines: number; age: string | null; mark: string | null };
  /** A grouped slice (a donut's Other): "Other: 5 groups: North, East, South, West and Central" (first 8 named). */
  group?: string;
};
/** Route 4: ≤ `DATA_TABLE_PAGE_ROWS` per page, ≤ `DATA_SHOW_ROWS_MAX` in all for a trace. */
export type DataRowsBody = { dataset?: DataId; ref?: TraceRef; filters: Record<DataId, FilterValue>; offset: number; limit: number; version?: string };
export type DataRowsResponse = {
  columns: { name: string; type: ColumnType }[];
  rows: RowValue[][];
  total: number;
  /**
   * A dataset's rows from a CSV, TSV or text file (not a trace's): beside `rows`, cell for cell, the text as the file
   * wrote it ("10.00", "20/12/2026"), cleaned and at most 200 characters, for the file's first 20 rows; null past them.
   */
  text?: (string | null)[][];
};
/** Route 5: query values are strings (F7); `scheme` is `light` or `dark`, the sizes whole numbers ≤ `DATA_EMBED_SIDE_MAX`. */
export type DataPictureQuery = { scheme: string; width: string; height: string };
export type DataPictureResponse = { svg: string; asOf: IsoDate | null; title: string; state: PartResult['state'] };
/**
 * A web address the user typed and approved on the sheet (phase-5-data-plan.md §4.1). `hash` is `canonicalSource`'s for
 * the same `{ url, format, jsonPath }`, so what the user saw is what is fetched; the service works it out again and
 * answers 409 when it differs. `allowLoopback` is their confirm for an address on this computer.
 */
export type ApprovedWebAddress = Pick<WebSource, 'url' | 'format' | 'jsonPath'> & { hash: string; allowLoopback?: boolean };
/** Route 6: exactly one of `uploadId`, `dataset` and `web`. With `web` the service fetches the address once. */
export type DataPreviewBody = { uploadId?: string; dataset?: DataId; web?: ApprovedWebAddress; /** An upload's file name, which picks its reader. */ name?: string; read?: ReadOptions; sheet?: string; columns?: { name: string; type: ColumnType }[] };
export type DataPreviewResponse = {
  refused: string | null;
  encoding: string;
  delimiter: string | null;
  header: boolean;
  /** False when nothing showed whether the first row is the column names, so the preview asks. */
  headerSure: boolean;
  decimal: '.' | ',';
  dateOrder: 'dmy' | 'mdy' | 'ymd' | null;
  /**
   * `rows` are data rows (no header row) and `columns` their width. `estimated`: the sheet was not read, so they are
   * its own `dimension` claim less a header row (null when it claims none), which can be far from what it holds.
   */
  sheets: { name: string; hidden: boolean; rows: number | null; columns: number | null; estimated: boolean }[] | null;
  columns: { name: string; type: ColumnType; bad: number }[];
  /** ≤ `DATA_PREVIEW_ROWS`, as text. */
  rows: string[][];
  duplicateNames: string[];
  /** A `web` preview's answer, staged like an uploaded file with the hash it was fetched for: route 7 adds it. */
  uploadId?: string;
};
/**
 * Route 7: the upload into `sources/`, its dataset into data.json (compare-and-swap on `baseSha`). With `web`, the
 * `uploadId` is the one its preview answered and must carry the same hash (409 otherwise): the web source goes into
 * data.json, its approval is recorded, and the staged rows are its first load.
 */
export type AddDataSourceBody = { uploadId: string; name: string; read: ReadOptions; sheet?: string; columns: { name: string; type: ColumnType }[]; baseSha: string; web?: ApprovedWebAddress };
/** Route 8: the old file goes to `.trash`. `sheet`: the workbook sheet to read now, when the stored one is gone. */
export type ReplaceDataSourceBody = { uploadId: string; sheet?: string };
/** Route 9: the file goes to `.trash` and the dataset leaves data.json. */
export type RemoveDataSourceBody = { baseSha: string };
export type RemoveDataSourceResponse = { undoId: string };
/** Routes 10 and 22: an undo within `DATA_UNDO_MS`. */
export type DataUndoBody = { undoId: string };
/**
 * Routes 11 to 13. `text` is the query or the address, in full. `format` and `jsonPath` (the place in the JSON file) are a
 * web address's and part of what is approved, so the sheet shows them; null for a query. `refused` names a key-like,
 * private or own-port address.
 */
export type ApprovalView = {
  dataset: DataId;
  title: string;
  kind: 'web' | 'agent';
  tool: string | null;
  language: string | null;
  text: string;
  format: 'csv' | 'tsv' | 'json' | null;
  jsonPath: string | null;
  hash: string;
  params: Param[];
  expectedColumns: string[];
  state: 'pending' | 'approved' | 'declined' | 'changed';
  /** The page's project now: approving a query approves it for this folder, and its answer sends it back. */
  project: string | null;
  /** Why a query approved word for word is `changed`: the page's project isn't the approved one. Null otherwise. */
  projectAsk: string | null;
  looksLikeWrite: boolean;
  isToolOrScript: boolean;
  loopback: { host: string; port: number } | null;
  refused: string | null;
  held: { text: string; hash: string; count: number; at: IsoDate } | null;
};
export type DataApprovalsResponse = { approvals: ApprovalView[] };
/** Route 12: 409 when a hash, or the `project` the sheet showed for a query, no longer matches. */
export type ApproveBody = {
  decisions: { dataset: DataId; hash: string; decision: 'approve' | 'decline'; allowLoopback?: boolean }[];
  refreshNow: boolean;
  agent: string | null;
  project: string | null;
};
/**
 * Route 14: the held-back rows of one dataset, with what the review showed when it was pressed: the rows' `held.hash` and
 * `held.at`, the page's own `hash` (`pageHash`), and whether it said that using them approves the page's query. 409 when
 * any of them isn't so any more; Discard only goes by the rows.
 */
export type HeldRowsBody = { hash: string; at: IsoDate; pageHash: string; approves: boolean; decision: 'approve' | 'discard'; project: string | null };
/** Routes 15 and 16. Route 15 is the only thing that starts a run. */
export type RefreshBody = { datasets: DataId[] | 'all'; reason: 'click' | 'approve' | 'open'; agent: string | null; params?: Record<string, string | number> };
export type RefreshSkipReason = 'not-approved' | 'changed' | 'declined' | 'not-live' | 'running' | 'not-stale' | 'offline';
export type RefreshResponse = { runs: RefreshRunView[]; skipped: { dataset: DataId; reason: RefreshSkipReason; message: string }[] };
/** Route 19. */
export type DataSettingsBody = { cacheAge?: CacheAge | null; cacheAgeBySource?: Record<DataId, CacheAge | null>; refreshOnOpen?: boolean; noticeShown?: true };
/** Route 20: hand edits to data.json, ≤ 20 ops, compare-and-swap on `baseSha`. */
export type DataEditOp =
  | { op: 'set-text'; part: DataId; field: 'title' | 'text' | 'summary'; value: string }
  | { op: 'show-as'; part: DataId; kind: Part['kind'] }
  | { op: 'hide'; part: DataId; hidden: boolean }
  | { op: 'move'; part: DataId; dir: 'up' | 'down' }
  | { op: 'set-appearance'; value: 'light' | 'dark' | 'follow' };
export type DataEditsBody = { baseSha: string; ops: DataEditOp[] };
/** Routes 21 and 22: saved rows, ≤ 50 ops, compare-and-swap on `baseSha`. */
export type SavedRowOp =
  | { op: 'add'; values: Record<string, RowValue> }
  | { op: 'set'; row: string; column: string; value: RowValue }
  | { op: 'delete'; row: string };
export type SavedRowsBody = { baseSha: string; ops: SavedRowOp[] };
export type SavedRowsResponse = { sha: string; rows: { id: string; values: Record<string, RowValue> }[]; undoId: string | null };
/** Route 23: approvals are re-MAC'd only when kept. */
export type DuplicateDataBody = { title: string; keepApprovals: boolean };
export type DuplicateDataResponse = { slug: string };

/** The data export kinds (C23, DATA AD-D19): in the contract since T0-D, refused with "Not built yet." until WP-D8. */
export type DataExportKind = 'data-png' | 'data-pdf' | 'data-html' | 'data-csv';
export const DATA_EXPORT_KINDS: readonly DataExportKind[] = Object.freeze(['data-png', 'data-pdf', 'data-html', 'data-csv']);
/** `data-png`: one picture of the dashboard or the story. */
export type DataPictureExportOptions = { view: 'dashboard' | 'story'; width: 1280 | 390; scale: 1 | 2; filters: Record<DataId, FilterValue> };
/** `data-pdf`: one page per story step, or the dashboard cut into pages. */
export type DataPdfExportOptions = { view: 'dashboard' | 'story'; filters: Record<DataId, FilterValue> };
/** `data-csv`: a whole dataset, or the rows behind one part with its filters. */
export type DataCsvExportOptions = { dataset: DataId } | { part: DataId; filters: Record<DataId, FilterValue> };

// ---- end Phase 4: Data ----

type Route<Query, Body, Response> = { query: Query; body: Body; response: Response };
type NoQuery = Record<never, string>;

export interface ApiRoutes {
  'GET /health': Route<NoQuery, undefined, HealthResponse>;

  // WP1 — service core
  'GET /settings': Route<NoQuery, undefined, SettingsResponse>;
  'PUT /settings': Route<NoQuery, PutSettingsBody, SettingsResponse>;
  'GET /changes': Route<ChangesQuery, undefined, ChangesResponse>;
  'GET /designs': Route<DesignsQuery, undefined, DesignListResponse>;
  'POST /designs': Route<NoQuery, CreateDesignBody, CreateDesignResponse>;
  'GET /designs/:slug': Route<NoQuery, undefined, DesignDetailResponse>;
  'PATCH /designs/:slug': Route<NoQuery, PatchDesignBody, PatchDesignResponse>;
  'DELETE /designs/:slug': Route<NoQuery, undefined, DeleteDesignResponse>;
  // A page or canvas takes and answers element comments; an item of a new type (a whiteboard) its typed ones.
  'POST /designs/:slug/comments': Route<NoQuery, CreateCommentBody | CreateTypedCommentBody, CommentResponse | TypedCommentResponse>;
  'PATCH /designs/:slug/comments/:id': Route<NoQuery, PatchCommentBody, CommentResponse | TypedCommentResponse>;
  'DELETE /designs/:slug/comments/:id': Route<NoQuery, undefined, OkResponse>;
  'POST /designs/:slug/comments/mark-sent': Route<NoQuery, MarkSentBody, MarkSentResponse | TypedMarkSentResponse>;
  'POST /uploads': Route<NoQuery, CreateUploadBody, CreateUploadResponse>;
  'PUT /uploads/:id/:index': Route<NoQuery, PutUploadChunkBody, PutUploadChunkResponse>;
  /** Drop an upload the guest gave up on (KI-22): `{ ok: true }` whether or not it was still open. */
  'DELETE /uploads/:id': Route<NoQuery, undefined, OkResponse>;
  'GET /outbox': Route<NoQuery, undefined, OutboxResponse>;
  'PUT /outbox': Route<NoQuery, PutOutboxBody, OutboxResponse>;
  'DELETE /outbox': Route<NoQuery, undefined, OutboxResponse>;
  'DELETE /agent/skill': Route<NoQuery, undefined, RemoveSkillResponse>;
  'POST /loose/import': Route<NoQuery, ImportLooseBody, ImportLooseResponse>;

  // WP2 — rendering, versions, export, thumbnails
  'GET /designs/:slug/render': Route<RenderQuery, undefined, RenderMeta>;
  'GET /designs/:slug/render/chunk': Route<RenderChunkQuery, undefined, RenderChunkResponse>;
  'GET /designs/:slug/source': Route<SourceQuery, undefined, SourceResponse>;
  'GET /designs/:slug/thumbnail': Route<NoQuery, undefined, ThumbnailResponse>;
  'POST /designs/:slug/thumbnail/refresh': Route<NoQuery, undefined, ThumbnailRefreshResponse>;
  'GET /designs/:slug/versions': Route<NoQuery, undefined, VersionListResponse>;
  'POST /designs/:slug/versions': Route<NoQuery, CreateVersionBody, CreateVersionResponse>;
  'POST /versions/turn': Route<NoQuery, TurnSnapshotBody, TurnSnapshotResponse>;
  'GET /designs/:slug/versions/:vid/diff': Route<VersionDiffQuery, undefined, VersionDiffResponse>;
  'POST /designs/:slug/versions/:vid/restore': Route<NoQuery, undefined, RestoreVersionResponse>;
  'POST /designs/:slug/export': Route<NoQuery, ExportBody, ExportResponse>;
  'POST /reveal': Route<NoQuery, RevealBody, OkResponse>;
  'GET /designs/:slug/checks': Route<NoQuery, undefined, ChecksResponse>;
  'POST /designs/:slug/checks/run': Route<NoQuery, ChecksRunBody, ChecksRunResponse>;

  // WP3 — agent instructions
  'GET /presets': Route<NoQuery, undefined, PresetsResponse>;
  'POST /chip': Route<NoQuery, ChipBody, ChipResponse>;
  'POST /designs/:slug/prompt': Route<NoQuery, PromptBody, PromptResponse>;
  'POST /pages/from-message': Route<NoQuery, FromMessageBody, FromMessageResponse>;
  'POST /pages/from-file': Route<NoQuery, FromFileBody, FromFileResponse>;
  'DELETE /open-request': Route<NoQuery, undefined, OpenRequestResponse>;
  'POST /open-request': Route<NoQuery, OpenRequestBody, OkResponse>;

  // Phase 1.5: host-called routes (session events, the `@` menu) and Work Status
  'POST /session-events': Route<NoQuery, SessionEventsBody, SessionEventsResponse>;
  'POST /mentions/search': Route<NoQuery, MentionsSearchBody, MentionsSearchResponse>;
  'POST /mentions/resolve': Route<NoQuery, MentionsResolveBody, MentionsResolveResponse>;
  'GET /status/designs': Route<StatusDesignsQuery, undefined, StatusDesignsResponse>;

  // Phase 2: edit on the canvas (documentation/specs/phase-2-technical.md §2.2, §8.2)
  'POST /designs/:slug/edits': Route<NoQuery, EditRequest, EditResponse>;
  'POST /designs/:slug/edits/:id/undo': Route<NoQuery, Record<string, never>, UndoEditResponse>;
  'GET /designs/:slug/tokens': Route<NoQuery, undefined, TokensResponse>;
  'POST /designs/:slug/hand-edits/clear': Route<NoQuery, HandEditsClearBody, OkResponse>;
  'GET /designs/:slug/page-state': Route<NoQuery, undefined, PageStateResponse>;
  'PATCH /designs/:slug/page-state': Route<NoQuery, PageStatePatchBody, PageStatePatchResponse>;
  'DELETE /designs/:slug/page-state': Route<NoQuery, undefined, PageStateClearResponse>;

  // Use the project and the native agent (documentation/specs/use-the-project-and-native-agent.md §2.4)
  'PUT /view': Route<NoQuery, ViewBody, OkResponse>;

  // Phase 2.5: design systems (documentation/specs/phase-2-5-technical.md §3)
  'GET /systems': Route<NoQuery, undefined, SystemListResponse>;
  'POST /systems': Route<NoQuery, CreateSystemBody, CreateSystemResponse>;
  'GET /systems/:id': Route<NoQuery, undefined, SystemDetail>;
  'PATCH /systems/:id': Route<NoQuery, PatchSystemBody, PatchSystemResponse>;
  'DELETE /systems/:id': Route<NoQuery, undefined, DeleteSystemResponse>;
  'POST /systems/:id/edits': Route<NoQuery, SystemEditRequest, SystemEditResponse>;
  'POST /systems/:id/edits/:eid/undo': Route<NoQuery, Record<string, never>, SystemUndoEditResponse>;
  'POST /systems/:id/hand-edits/clear': Route<NoQuery, HandEditsClearBody, OkResponse>;
  'POST /systems/:id/assets': Route<NoQuery, AddSystemAssetBody, AddSystemAssetResponse>;
  'POST /systems/:id/assets/from-folder': Route<NoQuery, AssetsFromFolderBody, AssetsFromFolderResponse>;
  'GET /systems/:id/board': Route<SystemBoardQuery, undefined, RenderMeta>;
  'GET /systems/:id/board/chunk': Route<RenderChunkQuery, undefined, RenderChunkResponse>;
  'GET /systems/:id/versions': Route<NoQuery, undefined, VersionListResponse>;
  'GET /systems/:id/versions/:vid/diff': Route<VersionDiffQuery, undefined, VersionDiffResponse>;
  'POST /systems/:id/versions/:vid/restore': Route<NoQuery, undefined, RestoreVersionResponse>;
  'POST /systems/:id/prompt': Route<NoQuery, SystemPromptBody, SystemPromptResponse>;
  'GET /systems/:id/checks': Route<NoQuery, undefined, SystemChecksResponse>;
  'POST /system-scans': Route<NoQuery, CreateSystemScanBody, CreateSystemScanResponse>;
  'GET /system-scans/:scanId': Route<NoQuery, undefined, SystemScanResponse>;
  'DELETE /system-scans/:scanId': Route<NoQuery, undefined, OkResponse>;
  'POST /systems/:id/resync': Route<NoQuery, SystemResyncBody, SystemResyncResponse>;
  'GET /designs/:slug/system': Route<NoQuery, undefined, DesignSystemView>;
  'GET /designs/:slug/system/preview': Route<SystemPreviewQuery, undefined, SystemPreviewResponse>;
  'POST /designs/:slug/system': Route<NoQuery, DesignSystemActionBody, DesignSystemActionResponse>;
  'GET /folders': Route<NoQuery, undefined, FolderListResponse>;
  'POST /folders': Route<NoQuery, CreateFolderBody, FolderResponse>;
  'PATCH /folders/:folderId': Route<NoQuery, PatchFolderBody, FolderResponse>;
  'DELETE /folders/:folderId': Route<NoQuery, undefined, DeleteFolderResponse>;
  'POST /folders/:folderId/undelete': Route<NoQuery, Record<string, never>, FolderResponse>;
  'POST /folders/:folderId/designs': Route<NoQuery, FolderDesignsBody, FolderResponse>;
  // Phase 2.6 (§3)
  'POST /memberships': Route<NoQuery, MembershipsBody, MembershipsResponse>;
  'POST /systems/register': Route<NoQuery, RegisterSystemBody, CreateSystemResponse>;
  // Phase 2.5 S8 (§3.5)
  'POST /systems/chip': Route<NoQuery, SystemChipBody, SystemChipResponse>;
  'GET /system-builds/:ticket': Route<NoQuery, undefined, SystemBuildTicketResponse>;
  'GET /systems/:id/living-page': Route<NoQuery, undefined, LivingPageResponse>;
  // Phase 2.5 rev 3 (§3.5)
  'GET /systems/:id/proposals/:proposalId': Route<NoQuery, undefined, ProposalResponse>;
  'GET /systems/:id/living-page/render': Route<LivingPageRenderQuery, undefined, RenderMeta>;
  'GET /systems/:id/living-page/render/chunk': Route<RenderChunkQuery, undefined, RenderChunkResponse>;
  'POST /systems/:id/build/stop': Route<NoQuery, StopBuildBody, StopBuildResponse>;
  'POST /system-stops/:undoId/undo': Route<NoQuery, Record<string, never>, UndoStopResponse>;
  // ---- system-builder-depth Phase 2 (§13 T12a) ----
  'GET /systems/:id/screens/render': Route<SystemScreenRenderQuery, undefined, RenderMeta>;
  'GET /systems/:id/screens/render/chunk': Route<RenderChunkQuery, undefined, RenderChunkResponse>;
  // ---- end system-builder-depth Phase 2 ----
  // ---- system-builder-depth Phase 3 (§13 T19, T20) ----
  'GET /systems/:id/export': Route<NoQuery, undefined, SystemExportOptionsResponse>;
  'POST /systems/:id/export': Route<NoQuery, SystemExportBody, SystemExportResponse>;
  'GET /systems/:id/comments': Route<NoQuery, undefined, SystemCommentsResponse>;
  'POST /systems/:id/comments': Route<NoQuery, CreateSystemCommentBody, SystemCommentResponse>;
  'PATCH /systems/:id/comments/:commentId': Route<NoQuery, PatchSystemCommentBody, SystemCommentResponse>;
  'DELETE /systems/:id/comments/:commentId': Route<NoQuery, undefined, OkResponse>;
  'POST /systems/:id/comments/mark-sent': Route<NoQuery, MarkSystemCommentsSentBody, MarkSystemCommentsSentResponse>;
  // ---- end system-builder-depth Phase 3 ----
  // ---- Phase 3: ways out (documentation/specs/phase-3-technical.md §4) ----
  'POST /designs/:slug/export-plan': Route<NoQuery, ExportPlanBody, ExportPlanResponse>;
  'POST /export-jobs': Route<NoQuery, ExportJobBody, ExportJobResponse>;
  'GET /export-jobs': Route<NoQuery, undefined, ExportJobsResponse>;
  'GET /export-jobs/:jobId': Route<NoQuery, undefined, ExportJobResponse>;
  'DELETE /export-jobs/:jobId': Route<NoQuery, undefined, OkResponse>;
  'GET /designs/:slug/handoff': Route<NoQuery, undefined, HandoffViewResponse>;
  'POST /designs/:slug/handoff/started': Route<NoQuery, HandoffStartedBody, HandoffViewResponse>;
  'GET /designs/:slug/references': Route<NoQuery, undefined, ReferencesResponse>;
  'POST /designs/:slug/references': Route<NoQuery, AddReferenceBody, AddReferenceResponse>;
  'PATCH /designs/:slug/references': Route<NoQuery, PatchReferenceBody, ReferencesResponse>;
  'GET /designs/:slug/references/preview': Route<ReferencePreviewQuery, undefined, ReferencePreviewResponse>;
  'POST /designs/:slug/references/remove': Route<NoQuery, RemoveReferenceBody, RemoveReferenceResponse>;
  'POST /designs/:slug/references/undo': Route<NoQuery, UndoReferenceBody, ReferencesResponse>;
  'POST /designs/:slug/references/told': Route<NoQuery, ReferencesToldBody, OkResponse>;
  'POST /capture-check': Route<NoQuery, CaptureCheckBody, CaptureCheckResponse>;
  // ---- end Phase 3 ----

  // ---- Watch the agent build (documentation/specs/phase-5-watch.md, part 5) ----
  'GET /designs/:slug/kept': Route<NoQuery, undefined, KeptResponse>;
  'POST /designs/:slug/kept': Route<NoQuery, KeptBody, KeptResponse>;

  // ---- Phase 4: library and canvas (§E) ----
  'POST /artifacts': Route<NoQuery, CreateArtifactBody, CreateArtifactResponse>;
  'GET /designs/:slug/versions/:vid/layout': Route<NoQuery, undefined, VersionLayoutResponse>;
  'GET /systems/:id/review-updates': Route<NoQuery, undefined, ReviewUpdatesView>;
  'POST /systems/:id/review-updates': Route<NoQuery, ReviewUpdatesBody, ReviewUpdatesResponse>;
  'POST /systems/:id/review-updates/undo': Route<NoQuery, ReviewUpdatesUndoBody, ReviewUpdatesUndoResponse>;
  'GET /systems/:id/files': Route<NoQuery, undefined, SystemFilesView>;
  'GET /systems/:id/code-changed': Route<NoQuery, undefined, CodeChangedResponse>;
  // ---- end Phase 4: library and canvas ----

  // ---- Phase 4: whiteboard (WB §5; rows 1 to 24 in table order) ----
  'GET /whiteboards/:slug/board': Route<BoardReadQuery, undefined, BoardReadResponse>;
  'GET /whiteboards/:slug/board/chunk': Route<RenderChunkQuery, undefined, RenderChunkResponse>;
  'POST /whiteboards/:slug/board/patch': Route<NoQuery, BoardPatchBody, BoardPatchResponse>;
  'POST /whiteboards/:slug/media-uploads': Route<NoQuery, MediaUploadStartBody, MediaUploadStartResponse>;
  'PUT /whiteboards/:slug/media-uploads/:uploadId/:index': Route<NoQuery, MediaUploadChunkBody, MediaUploadChunkResponse>;
  'POST /whiteboards/:slug/media-uploads/:uploadId/finish': Route<NoQuery, undefined, MediaAddResponse>;
  'DELETE /whiteboards/:slug/media-uploads/:uploadId': Route<NoQuery, undefined, OkResponse>;
  'GET /whiteboards/:slug/media': Route<MediaReadQuery, undefined, MediaChunkResponse>;
  'GET /whiteboards/:slug/media/list': Route<NoQuery, undefined, MediaListResponse>;
  'GET /whiteboards/:slug/media/preview': Route<MediaPreviewQuery, undefined, MediaPreviewResponse>;
  'PUT /whiteboards/:slug/media/poster': Route<NoQuery, MediaPosterBody, OkResponse>;
  'POST /whiteboards/:slug/media/clean': Route<NoQuery, MediaCleanBody, MediaCleanResponse>;
  'POST /whiteboards/:slug/media/clean/undo': Route<NoQuery, MediaCleanUndoBody, OkResponse>;
  'POST /whiteboards/:slug/media/copy': Route<NoQuery, MediaCopyBody, MediaCopyResponse>;
  'GET /board-templates': Route<BoardTemplatesQuery, undefined, BoardTemplatesResponse>;
  'POST /board-templates': Route<NoQuery, CreateBoardTemplateBody, BoardTemplateView>;
  'DELETE /board-templates/:templateId': Route<NoQuery, undefined, OkResponse>;
  'POST /whiteboard-imports': Route<NoQuery, BoardImportStartBody, MediaUploadStartResponse>;
  'PUT /whiteboard-imports/:uploadId/:index': Route<NoQuery, MediaUploadChunkBody, MediaUploadChunkResponse>;
  'POST /whiteboard-imports/:uploadId/finish': Route<NoQuery, undefined, ExportJobResponse>;
  'DELETE /whiteboard-imports/:uploadId': Route<NoQuery, undefined, OkResponse>;
  'GET /whiteboards/:slug/embed': Route<BoardEmbedQuery, undefined, RenderMeta>;
  'GET /whiteboards/:slug/embed/chunk': Route<RenderChunkQuery, undefined, RenderChunkResponse>;
  'POST /whiteboards/:slug/embed/snapshot': Route<NoQuery, BoardEmbedSnapshotBody, OkResponse>;
  // ---- end Phase 4: whiteboard ----

  // ---- Phase 4: Data (DATA §4; rows 1 to 23 in table order) ----
  'GET /data/:slug': Route<DataPageQuery, undefined, DataPageResponse>;
  'POST /data/:slug/query': Route<NoQuery, DataQueryBody, DataResultsResponse>;
  'POST /data/:slug/trace': Route<NoQuery, DataTraceBody, DataTraceResponse>;
  'POST /data/:slug/rows': Route<NoQuery, DataRowsBody, DataRowsResponse>;
  'GET /data/:slug/parts/:part/picture': Route<DataPictureQuery, undefined, DataPictureResponse>;
  'POST /data/:slug/sources/preview': Route<NoQuery, DataPreviewBody, DataPreviewResponse>;
  'POST /data/:slug/sources': Route<NoQuery, AddDataSourceBody, DataPageResponse>;
  'POST /data/:slug/sources/:dataset/replace': Route<NoQuery, ReplaceDataSourceBody, DataPageResponse>;
  'POST /data/:slug/sources/:dataset/remove': Route<NoQuery, RemoveDataSourceBody, RemoveDataSourceResponse>;
  'POST /data/:slug/sources/undo': Route<NoQuery, DataUndoBody, DataPageResponse>;
  'GET /data/:slug/approvals': Route<NoQuery, undefined, DataApprovalsResponse>;
  'POST /data/:slug/approvals': Route<NoQuery, ApproveBody, DataApprovalsResponse>;
  'DELETE /data/:slug/approvals/:dataset': Route<NoQuery, undefined, DataApprovalsResponse>;
  'POST /data/:slug/held/:dataset': Route<NoQuery, HeldRowsBody, DataPageResponse>;
  'POST /data/:slug/refresh': Route<NoQuery, RefreshBody, RefreshResponse>;
  'GET /data/:slug/refresh': Route<NoQuery, undefined, RefreshResponse>;
  'DELETE /data/:slug/refresh/:runId': Route<NoQuery, undefined, OkResponse>;
  'POST /data/:slug/refresh/:runId/wait': Route<NoQuery, undefined, RefreshResponse>;
  'PATCH /data/:slug/settings': Route<NoQuery, DataSettingsBody, DataPageResponse>;
  'POST /data/:slug/edits': Route<NoQuery, DataEditsBody, DataPageResponse>;
  'PATCH /data/:slug/saved/:dataset': Route<NoQuery, SavedRowsBody, SavedRowsResponse>;
  'POST /data/:slug/saved/:dataset/undo': Route<NoQuery, DataUndoBody, SavedRowsResponse>;
  'POST /data/:slug/duplicate': Route<NoQuery, DuplicateDataBody, DuplicateDataResponse>;
  // ---- end Phase 4: Data ----

  // ---- Drawing on the canvas (documentation/specs/rail-parity-and-canvas-tools.md, Part T) ----
  // The whiteboard's own shapes over `<design>/drawings.json`: no file yet answers an empty board and its sha.
  'GET /designs/:slug/drawings': Route<DrawingsReadQuery, undefined, BoardReadResponse>;
  'GET /designs/:slug/drawings/chunk': Route<DrawingsChunkQuery, undefined, RenderChunkResponse>;
  'POST /designs/:slug/drawings/patch': Route<NoQuery, BoardPatchBody, BoardPatchResponse>;
}

export type RouteKey = keyof ApiRoutes;
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type RouteMethod<K extends RouteKey> = K extends `${infer M extends HttpMethod} ${string}` ? M : never;
export type RoutePattern<K extends RouteKey> = K extends `${HttpMethod} ${infer P}` ? P : never;

type ParamNames<S extends string> = S extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<`/${Rest}`>
  : S extends `${string}:${infer Name}`
    ? Name
    : never;

/** Path params of a route, derived from its pattern (`/designs/:slug` → `{ slug }`). Values are decoded strings. */
export type RouteParams<K extends RouteKey> = { [Name in ParamNames<RoutePattern<K>>]: string };
export type RouteQuery<K extends RouteKey> = ApiRoutes[K]['query'];
export type RouteBody<K extends RouteKey> = ApiRoutes[K]['body'];
export type RouteResponse<K extends RouteKey> = ApiRoutes[K]['response'];

/**
 * Lane that implements each route. Exhaustive by type: adding a route without an owner fails typecheck.
 * `U2` to `U6`: the Phase 1.5 sibling branch that fills the route (documentation/specs/phase-1-5-sdk-2-7.md §10.2).
 * `P2`: the Phase 2 task that fills the route (documentation/specs/phase-2-technical.md §16).
 * `P25`: the Phase 2.5 task that fills the route (documentation/specs/phase-2-5-technical.md §18).
 * `SBD`: the system-builder-depth Phase 2 task that fills the route (documentation/specs/system-builder-depth.md §13).
 * `SBD3`: the system-builder-depth Phase 3 task that fills the route (T19 export, T20 comments; same spec §13).
 * `P3`: the Phase 3 ways-out package that fills the route (documentation/specs/phase-3-technical.md §18).
 * `WATCH`: watch the agent build, task B3 (documentation/specs/phase-5-watch.md §10).
 * `P4L`: the Phase 4 library and canvas package that fills the route (documentation/specs/phase-4-library-and-canvas-technical.md §E).
 * `P4W`: the Phase 4 whiteboard slice that fills the route (documentation/specs/phase-4-whiteboard-technical.md §5).
 * `P4D`: the Phase 4 Data work package that fills the route (documentation/specs/phase-4-data-technical.md §4).
 * `DRAW`: drawing on the canvas (documentation/specs/rail-parity-and-canvas-tools.md, Part T).
 */
export const ROUTE_OWNERS = {
  'GET /health': 'WP0',
  'GET /settings': 'WP1',
  'PUT /settings': 'WP1',
  'GET /changes': 'WP1',
  'GET /designs': 'WP1',
  'POST /designs': 'WP1',
  'GET /designs/:slug': 'WP1',
  'PATCH /designs/:slug': 'WP1',
  'DELETE /designs/:slug': 'WP1',
  'POST /designs/:slug/comments': 'WP1',
  'PATCH /designs/:slug/comments/:id': 'WP1',
  'DELETE /designs/:slug/comments/:id': 'WP1',
  'POST /designs/:slug/comments/mark-sent': 'WP1',
  'POST /uploads': 'WP1',
  'PUT /uploads/:id/:index': 'WP1',
  'DELETE /uploads/:id': 'WP1',
  'GET /outbox': 'WP1',
  'PUT /outbox': 'WP1',
  'DELETE /outbox': 'WP1',
  'DELETE /agent/skill': 'U2',
  'POST /loose/import': 'WP1',
  'GET /designs/:slug/render': 'WP2',
  'GET /designs/:slug/render/chunk': 'WP2',
  'GET /designs/:slug/source': 'WP2',
  'GET /designs/:slug/thumbnail': 'WP2',
  'POST /designs/:slug/thumbnail/refresh': 'WP2',
  'GET /designs/:slug/versions': 'WP2',
  'POST /designs/:slug/versions': 'WP2',
  'POST /versions/turn': 'WP2',
  'GET /designs/:slug/versions/:vid/diff': 'WP2',
  'POST /designs/:slug/versions/:vid/restore': 'WP2',
  'POST /designs/:slug/export': 'WP2',
  'POST /reveal': 'WP2',
  'GET /designs/:slug/checks': 'WP2',
  'POST /designs/:slug/checks/run': 'WP2',
  'GET /presets': 'WP3',
  'POST /chip': 'WP3',
  'POST /designs/:slug/prompt': 'WP3',
  'POST /pages/from-message': 'WP3',
  'POST /pages/from-file': 'WP3',
  'DELETE /open-request': 'WP3',
  'POST /open-request': 'WP3',
  'POST /session-events': 'U4',
  'POST /mentions/search': 'U6',
  'POST /mentions/resolve': 'U6',
  'GET /status/designs': 'U5',
  'POST /designs/:slug/edits': 'P2',
  'POST /designs/:slug/edits/:id/undo': 'P2',
  'GET /designs/:slug/tokens': 'P2',
  'POST /designs/:slug/hand-edits/clear': 'P2',
  'GET /designs/:slug/page-state': 'P2',
  'PATCH /designs/:slug/page-state': 'P2',
  'DELETE /designs/:slug/page-state': 'P2',
  'GET /systems': 'P25',
  'POST /systems': 'P25',
  'GET /systems/:id': 'P25',
  'PATCH /systems/:id': 'P25',
  'DELETE /systems/:id': 'P25',
  'POST /systems/:id/edits': 'P25',
  'POST /systems/:id/edits/:eid/undo': 'P25',
  'POST /systems/:id/hand-edits/clear': 'P25',
  'POST /systems/:id/assets': 'P25',
  'POST /systems/:id/assets/from-folder': 'P25',
  'GET /systems/:id/board': 'P25',
  'GET /systems/:id/board/chunk': 'P25',
  'GET /systems/:id/versions': 'P25',
  'GET /systems/:id/versions/:vid/diff': 'P25',
  'POST /systems/:id/versions/:vid/restore': 'P25',
  'POST /systems/:id/prompt': 'P25',
  'GET /systems/:id/checks': 'P25',
  'POST /system-scans': 'P25',
  'GET /system-scans/:scanId': 'P25',
  'DELETE /system-scans/:scanId': 'P25',
  'POST /systems/:id/resync': 'P25',
  'GET /designs/:slug/system': 'P25',
  'GET /designs/:slug/system/preview': 'P25',
  'POST /designs/:slug/system': 'P25',
  'GET /folders': 'P25',
  'POST /folders': 'P25',
  'PATCH /folders/:folderId': 'P25',
  'DELETE /folders/:folderId': 'P25',
  'POST /folders/:folderId/undelete': 'P25',
  'POST /folders/:folderId/designs': 'P25',
  'POST /systems/chip': 'P25',
  'GET /system-builds/:ticket': 'P25',
  'GET /systems/:id/living-page': 'P25',
  'GET /systems/:id/proposals/:proposalId': 'P25',
  'GET /systems/:id/living-page/render': 'P25',
  'GET /systems/:id/living-page/render/chunk': 'P25',
  'POST /systems/:id/build/stop': 'P25',
  'POST /system-stops/:undoId/undo': 'P25',
  'POST /memberships': 'P26',
  'POST /systems/register': 'P26',
  'PUT /view': 'UP',
  // system-builder-depth Phase 2 (§13 T12a)
  'GET /systems/:id/screens/render': 'SBD',
  'GET /systems/:id/screens/render/chunk': 'SBD',
  // system-builder-depth Phase 3 (§13 T19, T20)
  'GET /systems/:id/export': 'SBD3',
  'POST /systems/:id/export': 'SBD3',
  'GET /systems/:id/comments': 'SBD3',
  'POST /systems/:id/comments': 'SBD3',
  'PATCH /systems/:id/comments/:commentId': 'SBD3',
  'DELETE /systems/:id/comments/:commentId': 'SBD3',
  'POST /systems/:id/comments/mark-sent': 'SBD3',
  // Phase 3: ways out (phase-3-technical.md §4); T0 stubs until WP-A2, WP-E, WP-H and WP-I build them.
  'POST /designs/:slug/export-plan': 'P3',
  'POST /export-jobs': 'P3',
  'GET /export-jobs': 'P3',
  'GET /export-jobs/:jobId': 'P3',
  'DELETE /export-jobs/:jobId': 'P3',
  'GET /designs/:slug/handoff': 'P3',
  'POST /designs/:slug/handoff/started': 'P3',
  'GET /designs/:slug/references': 'P3',
  'POST /designs/:slug/references': 'P3',
  'PATCH /designs/:slug/references': 'P3',
  'GET /designs/:slug/references/preview': 'P3',
  'POST /designs/:slug/references/remove': 'P3',
  'POST /designs/:slug/references/undo': 'P3',
  'POST /designs/:slug/references/told': 'P3',
  'POST /capture-check': 'P3',
  // Watch the agent build (part 5); stubs until B3.
  'GET /designs/:slug/kept': 'WATCH',
  'POST /designs/:slug/kept': 'WATCH',
  'POST /artifacts': 'P4L',
  'GET /designs/:slug/versions/:vid/layout': 'P4L',
  'GET /systems/:id/review-updates': 'P4L',
  'POST /systems/:id/review-updates': 'P4L',
  'POST /systems/:id/review-updates/undo': 'P4L',
  'GET /systems/:id/files': 'P4L',
  'GET /systems/:id/code-changed': 'P4L',
  // Phase 4 whiteboard (WB §5); W-T0 stubs until W1 (rows 1 to 3), W2 (4 to 14), W6 (15 to 21) and W8 (22 to 24).
  'GET /whiteboards/:slug/board': 'P4W',
  'GET /whiteboards/:slug/board/chunk': 'P4W',
  'POST /whiteboards/:slug/board/patch': 'P4W',
  'POST /whiteboards/:slug/media-uploads': 'P4W',
  'PUT /whiteboards/:slug/media-uploads/:uploadId/:index': 'P4W',
  'POST /whiteboards/:slug/media-uploads/:uploadId/finish': 'P4W',
  'DELETE /whiteboards/:slug/media-uploads/:uploadId': 'P4W',
  'GET /whiteboards/:slug/media': 'P4W',
  'GET /whiteboards/:slug/media/list': 'P4W',
  'GET /whiteboards/:slug/media/preview': 'P4W',
  'PUT /whiteboards/:slug/media/poster': 'P4W',
  'POST /whiteboards/:slug/media/clean': 'P4W',
  'POST /whiteboards/:slug/media/clean/undo': 'P4W',
  'POST /whiteboards/:slug/media/copy': 'P4W',
  'GET /board-templates': 'P4W',
  'POST /board-templates': 'P4W',
  'DELETE /board-templates/:templateId': 'P4W',
  'POST /whiteboard-imports': 'P4W',
  'PUT /whiteboard-imports/:uploadId/:index': 'P4W',
  'POST /whiteboard-imports/:uploadId/finish': 'P4W',
  'DELETE /whiteboard-imports/:uploadId': 'P4W',
  'GET /whiteboards/:slug/embed': 'P4W',
  'GET /whiteboards/:slug/embed/chunk': 'P4W',
  'POST /whiteboards/:slug/embed/snapshot': 'P4W',
  // Phase 4 Data (DATA §4); T0-D stubs until the work packages of DATA §18 build them (WP-D1d rows 1 to 10 and 19).
  'GET /data/:slug': 'P4D',
  'POST /data/:slug/query': 'P4D',
  'POST /data/:slug/trace': 'P4D',
  'POST /data/:slug/rows': 'P4D',
  'GET /data/:slug/parts/:part/picture': 'P4D',
  'POST /data/:slug/sources/preview': 'P4D',
  'POST /data/:slug/sources': 'P4D',
  'POST /data/:slug/sources/:dataset/replace': 'P4D',
  'POST /data/:slug/sources/:dataset/remove': 'P4D',
  'POST /data/:slug/sources/undo': 'P4D',
  'GET /data/:slug/approvals': 'P4D',
  'POST /data/:slug/approvals': 'P4D',
  'DELETE /data/:slug/approvals/:dataset': 'P4D',
  'POST /data/:slug/held/:dataset': 'P4D',
  'POST /data/:slug/refresh': 'P4D',
  'GET /data/:slug/refresh': 'P4D',
  'DELETE /data/:slug/refresh/:runId': 'P4D',
  'POST /data/:slug/refresh/:runId/wait': 'P4D',
  'PATCH /data/:slug/settings': 'P4D',
  'POST /data/:slug/edits': 'P4D',
  'PATCH /data/:slug/saved/:dataset': 'P4D',
  'POST /data/:slug/saved/:dataset/undo': 'P4D',
  'POST /data/:slug/duplicate': 'P4D',
  'GET /designs/:slug/drawings': 'DRAW',
  'GET /designs/:slug/drawings/chunk': 'DRAW',
  'POST /designs/:slug/drawings/patch': 'DRAW',
} as const satisfies Record<RouteKey, 'WP0' | 'WP1' | 'WP2' | 'WP3' | 'U2' | 'U4' | 'U5' | 'U6' | 'P2' | 'P25' | 'P26' | 'UP' | 'SBD' | 'SBD3' | 'P3' | 'P4L' | 'P4W' | 'P4D' | 'DRAW' | 'WATCH'>;

export const ROUTE_KEYS = Object.keys(ROUTE_OWNERS) as RouteKey[];

/** Routes whose 200 answer is raw text, not JSON. */
export const RAW_TEXT_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>([
  'GET /designs/:slug/render/chunk',
  'GET /systems/:id/board/chunk',
  'GET /systems/:id/living-page/render/chunk',
  // system-builder-depth Phase 2 (§13 T12a)
  'GET /systems/:id/screens/render/chunk',
  // Phase 4 whiteboard (WB §5 rows 2 and 23): render-chunk answers, as the design render chunk.
  'GET /whiteboards/:slug/board/chunk',
  'GET /whiteboards/:slug/embed/chunk',
  'GET /designs/:slug/drawings/chunk',
]);

export const splitRouteKey = <K extends RouteKey>(key: K): { method: RouteMethod<K>; pattern: RoutePattern<K> } => {
  const space = key.indexOf(' ');
  // Safe: every RouteKey is "<METHOD> <pattern>" by the template types above.
  return { method: key.slice(0, space) as RouteMethod<K>, pattern: key.slice(space + 1) as RoutePattern<K> };
};

/** Concrete request path for a route: each `:param` replaced by its percent-encoded value. */
export const routePath = <K extends RouteKey>(key: K, params: RouteParams<K>): string => {
  const values: Readonly<Record<string, string>> = params;
  return splitRouteKey(key).pattern.replace(/:([A-Za-z]+)/g, (_match, name: string) => {
    const value = values[name];
    if (value === undefined || value === '') throw new Error(`Missing path parameter "${name}" for ${key}.`);
    return encodeURIComponent(value);
  });
};
