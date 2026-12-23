// Domain types shared by the service, the guests and the tests.
// Shapes follow docs/SPEC.md §6 (on-disk contract) and §7 (what the service answers).
// Types plus identity constants only: no logic, no imports from the SDK.

/** Plain JSON: what survives `JSON.stringify` / `JSON.parse` unchanged. */
export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
export type JsonObject = { [key: string]: JsonValue };

/** ISO-8601 timestamp string (`2026-10-26T18:00:00.000Z`). */
export type IsoDate = string;

/** `page` = one `index.html` shown full screen; `canvas` = a wall of screens. Older files saying `artifact` read as `page` (`normalizeKind`). */
export type DesignKind = 'page' | 'canvas';

// ---- design.json [§6.2] ----

export type Viewport = {
  /** `VIEWPORT_ID_PATTERN`, unique within the design. */
  id: string;
  /** 1..`VIEWPORT_LABEL_MAX`; defaults to the id. */
  label: string;
  /** CSS px, integer `VIEWPORT_WIDTH_MIN..MAX`. */
  width: number;
  /** CSS px, integer `VIEWPORT_HEIGHT_MIN..MAX`. */
  height: number;
  /** Phase 4 sizes (library and canvas AD-C7); absent = fixed. Older builds ignore it and show a fixed size. */
  kind?: ViewportKind;
  /** Only on a print size. */
  paper?: PaperSize;
  /** Only on a print size. */
  orientation?: PaperOrientation;
};

export type ViewportKind = 'fixed' | 'responsive' | 'print';
export type PaperSize = 'letter' | 'a4';
export type PaperOrientation = 'portrait' | 'landscape';

export type Screen = {
  /** `SCREEN_ID_PATTERN`, unique within the design. */
  id: string;
  /** 1..`TITLE_MAX`; defaults to the id. */
  title: string;
  /** Always `screens/<id>.html` with `/` separators. */
  file: string;
  /** Subset of the design's viewport ids; absent = every viewport. */
  viewports?: string[];
  /** ≤ `SCREEN_DESCRIPTION_MAX`. */
  description?: string;
  /** Marks this screen as a direction of another screen (Phase 2 §6.1); absent on a normal screen. */
  direction?: DirectionMark;
  /** Set only on a step of a valid flow (2..`FLOW_STEPS_MAX` steps, a shared viewport, not a direction). */
  flow?: FlowMark;
  /** Set only on a member of a valid row group (2..`ROW_SCREENS_MAX` members, a shared viewport, not a direction, not a flow step). */
  row?: RowMark;
  /** The agent's wall for this screen (library and canvas AD-C4), an `AgentWall` id; absent = the first wall. */
  wall?: string;
};

/** A wall the agent names in design.json (AD-C4). `id` follows `SCREEN_ID_PATTERN`; `name` 1..`WALL_NAME_MAX`. */
export type AgentWall = { id: string; name: string };

/** Sticky colours: names, drawn from host tokens (AD-C6), never a value the agent picks. */
export type StickyColor = 'yellow' | 'orange' | 'pink' | 'green' | 'blue' | 'purple' | 'gray';
/** A note's text size (library and canvas D.2). */
export type NoteSize = 'h1' | 'h2' | 'h3' | 'body';

/**
 * A note the agent puts on the wall from design.json (AD-C6): `at` a wall point, or `above` a
 * screen (the board holding it). Absent `at` = placed by the layout rules.
 */
export type AgentNote = {
  id: string;
  kind: 'note' | 'sticky' | 'section';
  wall?: string;
  text: string;
  at?: { x: number; y: number } | { above: string };
  color?: StickyColor;
  size?: NoteSize;
};

/**
 * An element as a design frame saw it (Phase 4 library and canvas AD-H1): the path of same-tag element
 * children from `<body>` (≤ `ELEMENT_DEPTH_MAX` steps), the id (≤ `EDIT_PROBE_ID_MAX`), the raw class
 * attribute (≤ `ELEMENT_CLASS_MAX`) and the first `ELEMENT_TEXT_HEAD_MAX` normalised characters of its
 * text. Advisory: the service re-finds it in the file's source scan and refuses any mismatch.
 * Each step also carries its parent's counts as the frame saw them (QA C5a #1): `of`, the parent's
 * children with this tag, and `children`, all its element children. Where a browser re-parents the
 * markup (a block in `<p>`, a nested `<a>`, foster parenting, `</br>`) the counts differ from the
 * source's, so the service refuses instead of landing on an identical twin.
 */
export type ElementTarget = { steps: { tag: string; nth: number; of: number; children: number }[]; id: string | null; className: string; textHead: string };

/** A step's flow: `key` groups steps (`flowKeyOf`), `name` is the flow's title (its first step's spelling). */
export type FlowMark = { key: string; name: string };

/** Why a flow mark did not make (or paused) a flow row; closed, the check's sentence is chosen from it. */
export type FlowProblem = 'invalid' | 'single-step' | 'too-long' | 'on-direction' | 'split' | 'no-shared-size' | 'paused';

/** A member's row group (row marks §1.2): `key` groups members (`flowKeyOf`), `name` is the first member's spelling, `columns` the readable `rowColumns` value (L1). */
export type RowMark = { key: string; name: string; columns?: number };

/** Why a row mark did not make (or paused) a row group; closed, the check's sentence is chosen from it. */
export type RowProblem = 'invalid' | 'single-screen' | 'too-long' | 'on-direction' | 'on-flow' | 'split' | 'no-shared-size' | 'paused' | 'columns';

/** A direction's letter within its group: four letters cap a group at 4 directions. */
export type DirectionLetter = 'A' | 'B' | 'C' | 'D';

/** Agent-written mark on a screen entry: this screen is direction `letter` of screen `of` (Phase 2 §6.1). */
export type DirectionMark = { of: string; letter: DirectionLetter; name: string };

/** A number knob: a slider over one custom property in tokens.css (Phase 2 §4.1). */
export type TweakNumber = { var: string; label: string; kind: 'number'; min: number; max: number; step: number; unit: string };
/** A choice knob: 2 to 6 named plain values for one custom property (Phase 2 §4.1). */
export type TweakChoice = { var: string; label: string; kind: 'choice'; options: { label: string; value: string }[] };
export type Tweak = TweakNumber | TweakChoice;

export type DesignSystemStatus = {
  /** The agent sets true once the user confirmed DESIGN.md / tokens.css. */
  confirmed: boolean;
};

/** Document px rectangle. */
export type Rect = { x: number; y: number; w: number; h: number };
/** Relative pin offset inside an anchor rect, each axis 0..1. */
export type RelPoint = { x: number; y: number };

export type CommentAnchor = {
  /** CSS selector generated by the bridge (`selector.ts`), ≤ `ANCHOR_SELECTOR_MAX`. */
  selector: string;
  /** Normalised element text, ≤ `ANCHOR_TEXT_MAX`. */
  text: string;
  /** Opening tag snippet, ≤ `ANCHOR_HTML_MAX`. */
  html: string;
  /** Element rect in document px at capture time. */
  rect: Rect;
  /** Where the pin sits inside `rect`. */
  point: RelPoint;
};

export type CommentStatus = 'open' | 'sent' | 'resolved';

/** How the page found a comment's element in the current file (`moved` = matched by text, `detached` = not found). */
export type AnchorState = 'exact' | 'moved' | 'detached';

export type Comment = {
  /** `COMMENT_ID_PATTERN`. */
  id: string;
  /** Screen id on a canvas; `null` on a page. */
  screen: string | null;
  /** Viewport id the comment was made on; on a page also `PAGE_FILL_VIEWPORT_ID` (the Full-width view). */
  viewport: string;
  anchor: CommentAnchor;
  /** 1..`COMMENT_BODY_MAX`. */
  body: string;
  status: CommentStatus;
  created: IsoDate;
  sentAt: IsoDate | null;
  /** Version number (`n`) current when the comment was sent. */
  sentVersion: number | null;
};

/**
 * The normalised read view of `design.json` (schema `design-chamber/design@1`).
 * Unknown top-level keys are not here — they travel separately as `extra` and are
 * never lost on write (see `design-json.ts`).
 */
export type DesignJson = {
  version: 1;
  kind: DesignKind;
  title: string;
  created: IsoDate;
  updated: IsoDate;
  /** ≤ `BRIEF_MAX`; empty string when none. */
  brief: string;
  sessionId: string | null;
  projectDirectory: string | null;
  preset: string | null;
  /** `index.html` for a page, `null` for a canvas. */
  entry: string | null;
  /** 1..`VIEWPORTS_MAX`, ids unique. */
  viewports: Viewport[];
  /** Canvas: 0..`SCREENS_MAX` in wall row order. Page: always `[]`. */
  screens: Screen[];
  designSystem: DesignSystemStatus;
  /** Tweaks knobs for the panel (Phase 2 §4.1); `[]` when absent. */
  tweaks: Tweak[];
  /**
   * The agent's recorded design-system choice (Phase 2.5 §2.7): a system id or `"none"`.
   * Agent-owned; the service never writes it. Absent on old designs and until the agent
   * records an answer; an invalid value is dropped with an `invalid-system-choice` warning.
   */
  systemChoice?: string;
  /**
   * The agent's filing request (Phase 2.6 AD-16): folder names to tag or untag, acted on once
   * by the service. Agent-owned; unknown names warn, never create. Absent on old designs.
   */
  folderRequest?: FolderRequest;
  /** The agent's walls (library and canvas AD-C4); absent = one wall "Main". Absent stays absent. */
  walls?: AgentWall[];
  /** The agent's notes on the wall (AD-C6). Absent stays absent. */
  notes?: AgentNote[];
  comments: Comment[];
};

/** Fields the service owns; truth is `.chamber/state.json`, design.json carries a mirror [§6.3]. */
export type ServiceOwnedField =
  | 'version'
  | 'kind'
  | 'created'
  | 'brief'
  | 'sessionId'
  | 'projectDirectory'
  | 'preset'
  | 'entry'
  | 'comments';

/**
 * Fields the agent owns; read from design.json only [§6.3]. `title` is also written on a user
 * rename; `screens` is shared — the service writes it for the user's screen actions and the
 * agent's later write wins (Phase 2 §5.1).
 */
export type AgentOwnedField = 'title' | 'updated' | 'viewports' | 'screens' | 'designSystem' | 'tweaks' | 'systemChoice' | 'folderRequest' | 'walls' | 'notes';

/**
 * `.chamber/state.json` — authoritative service-owned fields [§6.3].
 * `provisional: true` marks a state seeded from files before the agent's design.json
 * landed; it is adopted from design.json once that parses, and is never mirrored into
 * design.json. Absent = final.
 *
 * The Phase 2.5 system fields (§2.7) are service-owned too: never mirrored into
 * design.json, never adopted from it, never versioned.
 */
export type ServiceState = Pick<DesignJson, Exclude<ServiceOwnedField, 'version'>> & {
  version: 1;
  provisional?: true;
  /**
   * The design's system decision: `ask` until answered, `none` or `system` after a link action, `project` when it
   * was made to follow its project's own design files (use-the-project spec §1.4; written once at creation).
   */
  systemDecision?: 'ask' | 'none' | 'system' | 'project';
  /** The last design.json `systemChoice` value the service acted on (an id or `"none"`). */
  systemChoiceSeen?: string;
  /** Why the agent's recorded choice could not be acted on. */
  systemChoiceProblem?: SystemChoiceProblem;
  /** The last design.json `folderRequest` stamp the service acted on (Phase 2.6 AD-16). */
  folderRequestSeen?: string;
  /**
   * Folder names in a `folderRequest` that do not exist; never created. `waiting`: the request waits for a
   * retry; `reason: 'write'` when the registry write failed (busy, disk full), absent when it couldn't load.
   */
  folderRequestProblem?: { unknown: string[]; waiting?: true; reason?: 'write' };
  /** The file a page was copied from: a project file opened from a Files row (native-extras §3.3, §5.1), or a loose HTML file imported from the Designs folder. */
  importedFrom?: ImportedFrom;
};

/**
 * Where a copied page came from (a Files row, native-extras §3.3 step 6, or a loose-file import): the absolute source
 * path (≤ `FILE_PAGE_PATH_MAX`), the sha256 of the entry bytes (lowercase hex, 64), and when.
 * Service-owned, state.json only; never in design.json.
 */
export type ImportedFrom = { path: string; sha256: string; at: IsoDate };

/** A `systemChoice` the service could not act on (Phase 2.5 §2.7); `value` is the raw agent text, ≤ 80 chars. */
export type SystemChoiceProblem = {
  value: string;
  reason: 'unknown' | 'draft' | 'being-changed' | 'too-large' | 'failed';
};

/** One problem found while reading agent-written data. Never fatal. */
export type DesignWarning = {
  /** Stable machine code, e.g. `invalid-viewport`, `no-design-json`. */
  code: string;
  /** JSON path of the offending value (`viewports[2].width`), when there is one. */
  field?: string;
  /** User-facing sentence. */
  message: string;
  /** Structured facts behind the sentence, for the check (flow warnings set it). Ids match `SCREEN_ID_PATTERN`. */
  data?: { screen?: string; name?: string; count?: number };
};

// ---- .versions/ [§6.4] ----

/**
 * `manual` is the user's "Snapshot now" (SPEC §14 "WP0 deviations"); `user-edit` and `keep-direction` are the hand-edit versions (Phase 2 §2.1).
 * Phase 2.5: `resync` ("Before re-sync"), `system-change` / `system-update` (a design's copy-on-link / update, §5.4),
 * `repo-read` ("Before reading shop", an agent-triggered snapshot refresh, §5.2).
 */
export type VersionReason =
  | 'auto' | 'turn' | 'manual' | 'restore-point' | 'restored' | 'user-edit' | 'keep-direction'
  | 'resync' | 'system-change' | 'system-update' | 'repo-read';

export type VersionEntry = {
  /** `v<n>`. */
  id: string;
  n: number;
  created: IsoDate;
  reason: VersionReason;
  sessionId: string | null;
  /** sha256 over the tracked file set. */
  treeHash: string;
  /** Tracked relative path (`/` separators) → sha256 of its bytes. */
  files: Record<string, string>;
  /** Sum of tracked file sizes. */
  bytes: number;
  label?: string;
};

/** What routes answer: a version without its file map. */
export type VersionSummary = Omit<VersionEntry, 'files'> & { fileCount: number };

/** `.versions/index.json`. Newest last. */
export type VersionIndex = {
  version: 1;
  next: number;
  versions: VersionEntry[];
};

export type VersionFileChange = 'added' | 'removed' | 'modified';

// ---- Hand edits (Phase 2 §2.1, `.chamber/edits.json` ledger) ----

/** Fields the pipeline adds to every ledger entry; `seq` is monotonic per design and survives clears. */
export type HandEditBase = { seq: number; at: IsoDate; editId: string };

/**
 * One hand edit as the ledger stores it: structured fields only, rendered to text at prompt
 * time (Phase 2 §7), so nothing that writes the design folder can inject lines into a message.
 */
export type HandEdit = HandEditBase & (
  | { kind: 'text'; file: string; screen: string | null; before: string; after: string }
  | { kind: 'tweaks'; changes: { label: string; before: string; after: string }[] }
  | { kind: 'reorder'; moved: string; above: string | null }      // exactly one screen moved
  | { kind: 'reorder-many'; order: string[] }                     // several moved at once (≤ `SCREENS_MAX` titles)
  | { kind: 'duplicate'; screen: string; copy: string; file: string }
  | { kind: 'trash'; screen: string; file: string }
  | { kind: 'keep'; screen: string; letter: DirectionLetter | null; name: string | null }
  | { kind: 'undo'; of: string }
  // Phase 2.5 §6.2: a system's hand edits (its own `.chamber/edits.json` ledger).
  | { kind: 'system-token'; name: string; mode: 'light' | 'dark'; before: string; after: string }
  | { kind: 'system-token-add'; name: string }
  | { kind: 'system-token-remove'; name: string }
  /** `what` names the changed thing, e.g. "the note of --brand-500", ≤ 80 chars. */
  | { kind: 'system-meta'; what: string }
  | { kind: 'system-text'; file: string }
  /** Phase 4 S2: a file of the system's `assets/` or `sources/` the user moved to the trash (its own system.json entries went with it). */
  | { kind: 'system-file-trash'; file: string }
  // Phase 4 library and canvas §F: the free canvas, hand styling, media, links and find. Never coordinates.
  | { kind: 'layout'; wall: string; moved: number; resized: number; tidied: boolean }
  | { kind: 'wall'; action: 'add' | 'rename' | 'duplicate' | 'delete' | 'move'; name: string; count: number }
  | { kind: 'note'; action: 'add' | 'edit' | 'delete'; noteKind: 'note' | 'sticky' | 'section' | 'arrow' | 'link'; text: string; wall: string }
  | { kind: 'size'; screen: string; action: 'add' | 'change' | 'save-width' | 'rename' | 'remove'; label: string; /** `rename` only: the old name. */ from?: string }
  | { kind: 'style'; screen: string | null; element: string; property: string; before: string; after: string; count: number }
  | { kind: 'element'; screen: string | null; element: string; action: 'move' | 'resize' | 'group' | 'ungroup' | 'delete' | 'lock' | 'unlock' }
  | { kind: 'media'; screen: string | null; element: string; file: string }
  | { kind: 'goto'; screen: string | null; element: string; target: string | null }
  | { kind: 'replace-text'; find: string; replace: string; count: number; screens: number; /** Places of `count` in the canvas's drawings; absent when there are none. */ drawings?: number }
  // Phase 4 whiteboard AD-20: the user's board changes on one board page, counted by `diffBoards` over the user's
  // own ops (never Design Chamber's placement). Consecutive patches merge into the newest entry for that page.
  | BoardHandEdit
  // Phase 4 Data AD-D13: a data page's hand edits. `part` and `dataset` match `DATA_ID_PATTERN`; `what` (≤ 80 chars)
  // is Design Chamber's own words, never the page's; saved rows are counts only, never values.
  | { kind: 'data-text'; part: string; before: string; after: string }
  | { kind: 'data-layout'; what: string }
  | { kind: 'saved-rows'; dataset: string; added: number; changed: number; deleted: number });

/** The `board` hand edit (whiteboard AD-20). Lists are capped and fold into their `...More` counts; moves and resizes are counted, never listed. */
export type BoardHandEdit = {
  kind: 'board';
  page: string;
  pageTitle: string;
  /** ≤ 20. */
  added: { id: string; type: string; text: string }[];
  addedMore: number;
  moved: number;
  resized: number;
  restyled: number;
  /** ≤ 5. */
  text: { id: string; before: string; after: string }[];
  textMore: number;
  /** ≤ 10. */
  deleted: { id: string; text: string }[];
  deletedMore: number;
  pages: { added: string[]; renamed: [string, string][]; deleted: string[] };
  /** The imported file's name when the change was an import (W9), else null. */
  imported: string | null;
};

// ---- Settings [§6.5] ----

/** The service-owned settings file. Every key but `version` optional. */
export type SettingsFile = {
  version: 1;
  root?: string;
  /** ≤ `PREVIOUS_ROOTS_MAX`, newest first. */
  previousRoots?: string[];
  chromePath?: string;
  downloadsDir?: string;
  /** Phase 2.5 §2.9 (AD-11): the default design system; absent = ask. */
  systemDefault?: SystemDefaultSetting;
  /** Phase 2.5 §2.9: per-project pins, ≤ `SYSTEM_PINS_MAX`, first wins per `sameDirectory`. */
  systemPins?: SystemPinSetting[];
};

/** The default system choice for new designs (§2.9); a system is named by id, resolved against the current root. */
export type SystemDefaultSetting = { choice: 'ask' } | { choice: 'none' } | { choice: 'system'; id: string; name: string };

/**
 * A project pin (§2.9; use-the-project spec §1.4). No pin = Use the project. `follow-default` = Use my default, `none`
 * never links, `system` names one. A legacy `default` pin is dropped on read (it reads as Use the project).
 */
export type SystemPinSetting = { directory: string; choice: 'follow-default' | 'none' | 'system'; id?: string; name?: string };

/** Whether a setting's system still resolves in this root (§3.4); `sentence` says why when not ok. `missing`: not in this Designs folder, or unreadable. */
export type SystemSettingState = 'ok' | 'draft' | 'missing';
export type SystemChoiceView = SystemDefaultSetting & { state: SystemSettingState; sentence: string | null };
export type SystemPinView = SystemPinSetting & { state: SystemSettingState; sentence: string | null };

export type BrowserSource = 'setting' | 'detected' | 'none';

// ---- Change hub [§7, §9.4] ----

/**
 * `loose`: the set of loose `.html`/`.htm` files directly in the root changed (slug `null`).
 * `open`: a status or block frame asked the rail to open this design (`POST /open-request`).
 * `activity`: the linked agent's turn state for this design changed (session events).
 * `page-state`: the design's saved page data changed (Phase 2 §8.2; no data in the event).
 * `system`: a design system changed (Phase 2.5 §3.4; `slug` null, `system` + `systemChange` set).
 * `folders`: the folder registry changed (Phase 2.5 G1; `slug` null).
 * `references`: a file in the design's `references/` folder or its record changed (Phase 3 AD-8); it
 * refreshes the references drawer only: never agent writing, a thumbnail or a check.
 * None of these but `page-state` changes design data.
 * `data`: a data page's service-owned state changed (Phase 4 Data AD-D11; `dataChange` says what, never a value);
 * the guest re-reads `GET /data/:slug` and queries again.
 * `kept`: the list of the user's edits kept while the agent works changed (Watch the agent build, part 5; no data in the
 * event); the bar re-reads `GET /designs/:slug/kept`. The file a put-back wrote sends its own `files` event.
 */
export type ChangeKind =
  | 'added' | 'removed' | 'design' | 'files' | 'thumb' | 'versions' | 'comments' | 'root' | 'loose' | 'checks' | 'open' | 'activity' | 'page-state'
  | 'system' | 'folders'
  | 'references'
  | 'data'
  | 'kept';

/** What changed on a data page (Phase 4 Data AD-D11): accepted rows, held-back rows, approvals, refresh runs or settings. */
export type DataChangeReason = 'rows' | 'held' | 'approvals' | 'runs' | 'settings';

/**
 * What changed on a system (Phase 2.5 §3.4, §3.5); `build` = BUILD.json adoption or problem, `proposal` = a new, superseded, rewritten or approved proposal, or a new preview.
 * `comments` (system-builder-depth Phase 3, T20): a board comment was created, changed, deleted or marked sent. Nothing drawn changed, so no render cache drops on it.
 */
export type SystemChangeKind = 'added' | 'removed' | 'files' | 'state' | 'versions' | 'checks' | 'build' | 'living-page' | 'proposal' | 'comments';

/**
 * One of the user's edits that met an agent's save while a turn ran (Watch the agent build, part 5): `kept` = put back,
 * `lost` = its place was rewritten or removed.
 */
export type KeptEntry = {
  /** The hand edit's id (`EDIT_ID_PATTERN`). */
  id: string;
  at: IsoDate;
  state: 'kept' | 'lost';
  /** The slots of our own sentences: cleaned, `KEPT_WORDS_MAX` characters at most. */
  what: { kind: 'item' | 'text' | 'style' | 'token' | 'part'; where: string; words: string; /** The user's change was taking it away. */ removed?: true };
  /** Whether "Use the agent's" can still be done. */
  canUseAgents: boolean;
};

export type ChangeEvent = {
  seq: number;
  /** `null` for root-wide events (`root`, `loose`, `system`, `folders`). */
  slug: string | null;
  kind: ChangeKind;
  /** Relative paths inside the design (`/` separators) for `files` events. */
  files?: string[];
  /** Set only on events the edit pipeline emits for the user's own writes (Phase 2 §2.6); absent on watcher events. */
  origin?: 'user';
  /**
   * Phase 4 whiteboard AD-7, AD-9: on a board patch's `files` event, the surface that wrote it
   * (`BOARD_WRITER_ID_PATTERN`), so that surface ignores its own echo and another surface merges quietly.
   */
  writer?: string;
  /** Phase 4 whiteboard AD-7: on a board patch's `files` event, the sha256 of the `board.json` it wrote. */
  sha?: string;
  /** `system` events only: the system id (`SYSTEM_ID_PATTERN`). */
  system?: string;
  /** `system` events only: what changed. */
  systemChange?: SystemChangeKind;
  /** `data` events only: what changed (Phase 4 Data AD-D11). */
  dataChange?: DataChangeReason;
};

// ---- Summaries and records [§7] ----

export type ThumbState = 'ready' | 'pending' | 'unavailable' | 'failed';

export type DesignSummary = {
  slug: string;
  kind: DesignKind;
  title: string;
  created: IsoDate;
  updated: IsoDate;
  /** No entry/screen file exists yet ("Waiting for agent"). */
  pending: boolean;
  screenCount: number;
  viewports: Viewport[];
  sessionId: string | null;
  /** The project the design was made for (design.json `projectDirectory`); Work Status and mentions filter on it. */
  projectDirectory: string | null;
  openComments: number;
  thumb: { state: ThumbState; key: string | null };
  warnings: DesignWarning[];
  /**
   * Phase 2.5 §2.7: the system this design's copy names, from `system/COPY.json` and the systems
   * index; null when it has none. Optional until T7 fills it (absent reads as null).
   */
  system?: DesignSystemSummary | null;
  /**
   * Phase 3 B16-3 (phase-3-technical.md AD-12): the coding chat the last handoff started, from
   * `.chamber/handoff.json`; null when none. Optional until WP-I fills it (absent reads as null).
   */
  handoffSessionId?: string | null;
};

/** A design's linked system as the list shows it (§2.7). */
export type DesignSystemSummary = {
  id: string;
  name: string;
  revision: number;
  state: 'ok' | 'draft' | 'deleted';
  /** state ok, the system Ready, and its revision newer than the copy's. */
  updateAvailable: boolean;
};

export type FileStatus = { exists: boolean; size: number; mtime: IsoDate | null };

export type DesignFiles = {
  /** Page entry (`index.html`); absent on a canvas. */
  entry?: FileStatus;
  /** Canvas screen id → its file status. Empty on a page. */
  screens: Record<string, FileStatus>;
};

/** A loose `.html`/`.htm` file directly in the designs root: not a design, offered for import. */
export type LooseHtmlFile = { name: string; bytes: number; mtime: IsoDate };

// ---- Agent discovery: guide and skill ----

/** `<root>/AGENTS.md`, kept by the service while it is ours and unedited. */
export type GuideState = 'current' | 'outdated' | 'edited' | 'foreign' | 'missing' | 'no-root' | 'failed';
export type AgentGuideStatus = {
  /** Absolute path of the guide file. */
  path: string;
  state: GuideState;
  /** User-facing sentence, e.g. the reason for `failed`. */
  message?: string;
};

/** The `design-chamber` OpenCode skill, installed only on the user's click. */
export type SkillState = 'not-installed' | 'current' | 'outdated' | 'edited' | 'foreign' | 'unavailable';
export type AgentSkillStatus = {
  /** Absolute path of `SKILL.md` (real path of its folder when it exists). */
  path: string;
  state: SkillState;
  /** Other `design-chamber/SKILL.md` copies OpenCode would also load. */
  duplicates: string[];
  /** User-facing sentence, e.g. the reason for `unavailable`. */
  message?: string;
};

// ---- Design checks (documentation/specs/agent-render-and-check.md §2.2) ----

/** Closed set: a finding on disk can only name one of these; its severity and sentence come from `src/shared/checks.ts`. */
export type CheckCode =
  // rendering
  | 'overflow-x'
  | 'text-clipped'
  | 'text-overlap'
  | 'contrast'
  | 'img-alt'
  | 'control-label'
  | 'button-name'
  | 'screen-tall'
  | 'page-height'
  | 'console-error'
  | 'request-blocked'
  | 'dialog-opened'
  | 'render-failed'
  | 'render-timeout'
  | 'render-skipped'
  | 'browser-missing'
  // files
  | 'design-json-missing'
  | 'design-json-invalid'
  | 'design-json-field'
  | 'screen-file-missing'
  | 'screen-unlisted'
  | 'screen-per-viewport'
  | 'entry-missing'
  | 'ref-missing'
  | 'ref-outside'
  | 'remote-ref'
  | 'module-import'
  | 'doc-doctype'
  | 'doc-lang'
  | 'doc-viewport'
  | 'doc-title'
  | 'doc-charset'
  | 'token-redefined'
  | 'token-hardcoded'
  | 'tweak-broken'
  | 'check-partial'
  // Phase 2.5: a design against its linked system (§10.1)
  | 'system-drift'
  | 'system-copy-missing'
  | 'system-copy-invalid'
  | 'system-choice'
  // Phase 2.5: checking a system (§10.3)
  | 'system-unreadable'
  | 'system-entry-invalid'
  | 'system-value-invalid'
  | 'system-font-missing'
  | 'system-overview-empty'
  | 'system-overview-long'
  | 'system-note-long'
  | 'system-example-remote'
  | 'system-token-undefined'
  | 'system-token-cap'
  // Phase 2.5 S8: the repo-backed system (§10.4)
  | 'system-living-missing'
  | 'system-living-stale'
  | 'system-living-changed'
  | 'system-living-unsafe'
  | 'system-living-failed'
  | 'system-repo-unreadable'
  | 'system-snapshot-changed'
  | 'system-code-drift'
  | 'system-code-differs'
  | 'system-build-invalid'
  | 'system-coverage-empty'
  // Phase 2.5 rev 3 (§10.4)
  | 'system-living-reformatted'
  | 'system-living-secret'
  | 'system-landed-differs'
  | 'system-proposal-invalid'
  // Board layout hints and the visual system check (documentation/specs/system-board-layout-and-visual-check.md §B.6)
  | 'system-layout-invalid'
  | 'system-board-overflow'
  | 'system-board-preview-wide'
  | 'system-board-preview-outside'
  | 'system-board-text-outside'
  | 'system-board-hint-small'
  | 'system-board-partial'
  // system-builder-depth §4.5
  | 'system-example-missing'
  | 'system-states-missing'
  | 'system-contrast-low'
  | 'system-coverage-gap'
  // ---- system-builder-depth Phase 2, Wave 0 (§13 T10a, T11) ----
  | 'system-motion-no-reduced'
  | 'system-icons-mixed'
  // ---- end system-builder-depth Phase 2 ----
  // ---- system-builder-depth Phase 3, Wave 0 (§13 T16) ----
  | 'system-state-unstyled'
  // T18: a screen's compare sheet that wasn't made (the source's width, an unreadable picture, the cap or the time)
  | 'system-compare-skipped'
  // ---- end system-builder-depth Phase 3 ----
  // Flow rows (documentation/specs/flow-rows-technical.md §1.2)
  | 'design-json-flow'
  // Row marks (documentation/specs/row-marks-technical.md §8)
  | 'design-json-row'
  | 'wall-picture-failed'
  // Phase 4 A1: a design against its linked system (documentation/specs/phase-4-library-and-canvas-technical.md §L)
  | 'system-font'
  | 'system-colour-token'
  | 'system-off-scale'
  // Phase 4 layout: the user's arrangement wins over the agent's (same spec, §K)
  | 'layout-file-edited'
  // drawings.json, what the user drew over a canvas (rail-parity-and-canvas-tools.md, Part T)
  | 'drawings-invalid'
  | 'drawings-type'
  | 'drawings-case'
  | 'drawings-not-drawn'
  | 'wall-overruled'
  | 'note-edited'
  | 'placed-screen-gone'
  // Phase 4 walls (AD-C4): a wall shows up to SCREENS_PER_WALL_MAX screens; the rest are on no wall's view
  | 'wall-full'
  // A grouped row offers only the sizes all its screens have, so a screen's other sizes are off the wall
  | 'wall-hidden'
  // Phase 4 sizes (AD-C7, WP-C4): a print artboard's text cut by a page break, and pages past PRINT_WALL_PAGES_MAX
  | 'print-page-cut'
  | 'print-pages-over'
  // Phase 4 whiteboard AD-26: findings on a board (the rules are `boardFindings` in src/shared/board/check-rules.ts)
  | 'board-invalid'
  | 'board-problem'
  | 'board-design-files'
  | 'board-cap'
  | 'board-overlap'
  | 'board-text-clipped'
  | 'board-text-tiny'
  | 'board-contrast'
  | 'board-connector-loose'
  | 'board-connector-crosses'
  | 'board-far'
  | 'board-outside-section'
  | 'board-section-small'
  | 'board-section-empty'
  | 'board-drawing'
  | 'board-media-missing'
  | 'board-media-case'
  | 'board-media-type'
  | 'board-media-cap'
  | 'board-part-missing'
  | 'board-fonts-missing'
  | 'board-pictures-partial'
  // Phase 4 Data AD-D20, AD-D24: findings on a data page (sentences in src/shared/checks.ts, the CLI's lines in
  // src/service/check/report-text.ts). On a data finding `screen` is the view (`dashboard`, `step-<n>`), `viewport`
  // the width (`full`, `beside-chat`), `params.part` the part id and `detail` the part's title (untrusted).
  | 'data-definition'
  | 'data-missing-dataset'
  | 'data-missing-column'
  | 'data-no-explain'
  | 'data-stale'
  | 'data-part-error'
  | 'data-chart-empty'
  | 'data-axis-unreadable'
  | 'data-table-clipped'
  | 'data-number-clipped'
  | 'data-legend-crowded'
  | 'data-label-cut'
  | 'data-text-clipped'
  | 'data-part-tall'
  | 'data-plan-mismatch'
  | 'data-check-partial'
  | 'data-theme-stand-in'
  | 'data-locale-stand-in';

export type CheckSeverity = 'error' | 'warning' | 'info';

/** Numbers, or ids matching their patterns: the only values a message sentence is filled from. */
export type CheckParams = {
  /** `wall-hidden`: the kind of grouped row. */
  grouped?: 'row' | 'flow' | 'directions';
  /** `wall-hidden`: the boards left off the wall, cleaned and clipped. */
  list?: string;
  px?: number;
  width?: number;
  ratio?: number;
  min?: number;
  count?: number;
  max?: number;
  field?: string;
  base?: string;
  /** `render-skipped` only: why the artboards were not rendered. */
  reason?: 'limit' | 'budget' | 'failures';
  /** `tweak-broken` only: why the knob cannot be tuned (Phase 2 technical design §4.7). */
  tweak?: 'missing' | 'formula' | 'unit' | 'no-tokens';
  /** Phase 2.5: the design system's name (≤ `SYSTEM_NAME_MAX`), for the sentences that name it. */
  system?: string;
  /** Phase 2.5 S8: the repo folder's base name, for the sentences that name it. */
  repo?: string;
  /** Phase 2.5: the raw `systemChoice` value a `system-choice` finding quotes (≤ 80 chars). */
  value?: string;
  /** Phase 2.5: the system's current revision. */
  revision?: number;
  /** Phase 2.5: the revision a living page or copy was generated from. */
  from?: number;
  /** Phase 2.5 S8: token files the scan could not read (their names travel in `detail`). */
  unread?: number;
  /** `system-coverage-empty` only. */
  area?: SystemArea;
  /** `system-living-secret` only: the shape found, never the value. */
  kind?: SecretShapeKind;
  /** `system-living-secret` only: who may open the page; `dev` lowers the severity to warning. */
  access?: 'dev' | 'public';
  /**
   * `system-landed-differs`: the proposal part the agent stamped but Design Chamber did not find (a `ProposalPartName`).
   * Phase 4 Data (AD-D24, T0-D): on a data finding, the part's id (`DATA_ID_PATTERN`). One key, read by code: the
   * parser accepts a data id only for the data codes WP-D1g adds; until then it keeps only proposal part names.
   */
  part?: ProposalPartName | string;
  /** `system-choice` only: why the recorded choice was not accepted. */
  choice?: 'unknown' | 'draft';
  /** `system-living-failed` only: why the page could not be generated. */
  failed?: 'too-large' | 'bundle' | 'unsafe' | 'no-snapshot' | 'secret';
  /** `system-build-invalid` only: the closed reason from §5.9. */
  build?: BuildProblemReason;
  /** `system-proposal-invalid` only: the closed reason from §5.14. */
  proposal?: ProposalProblemReason;
  /** `design-json-flow` only: which flow problem (closed). */
  flow?: FlowProblem;
  /** `design-json-flow` only: the flow's name, cleaned, ≤ `FLOW_NAME_MAX`. */
  flowName?: string;
  /** `design-json-row` only: which row problem (closed). */
  row?: RowProblem;
  /** `design-json-row` only: the row's name, cleaned, ≤ `FLOW_NAME_MAX`. */
  rowName?: string;
  /** `wall-picture-failed` only: why the wall picture was not made (closed). */
  wall?: 'too-large' | 'time' | 'write';
  /** `system-board-hint-small` only: the entry's effective board layout (a `BOARD_LAYOUTS` value). */
  layout?: BoardLayout;
  /** `system-layout-invalid` only: how many of `count` are known layouts in a place that doesn't take them. */
  misplaced?: number;
  /**
   * `system-board-partial` only: what was left out (one note per kind, each area once). `tiles` = full-size
   * pictures stop but the overview shows the rest; `overview` = the overview stops but full-size pictures show
   * the rest; `no-overview` = the overview couldn't be made, the full-size pictures show all of it; `gap` = part
   * of the area is in no picture; `entries` = entries past `max` weren't measured; `states` = only `count`
   * labelled states were forced and pictured (system-builder-depth T16: the `max` limit or the time);
   * `motion` = only `count` motion strips were taken (T17, the same two reasons).
   */
  pictured?: 'tiles' | 'overview' | 'no-overview' | 'gap' | 'entries' | 'states' | 'motion';
  /** `system-example-missing` and `system-coverage-gap`: the system's depth; `full` makes them warnings. */
  depth?: SystemDepth;
  /** `system-contrast-low`, and a dark-pass board finding: which scheme it was found in. */
  scheme?: 'light' | 'dark';
  /** `system-states-missing` only: which list the unlabelled names come from. */
  listed?: 'variants' | 'sizes' | 'states';
  /**
   * `system-state-unstyled` only (system-builder-depth T16): the likely cause the check could tell. `rest` = a
   * state was forced on the labelled copy itself, as there is no resting copy with the same variant and size;
   * `focus-visible` = labelled focus, but forcing :focus-visible changes it; `both` = each for some state.
   */
  hint?: 'rest' | 'focus-visible' | 'both';
  /**
   * `system-contrast-low` only: `auto` when every pair in it was found from token names on a system with
   * no `depth`, which makes it a note (an older system gets no new warnings; the main agent's ruling).
   */
  pairs?: 'auto';
  // ---- Phase 4 A1 and layout (library and canvas spec §K, §L): names cleaned and clipped, the rest shaped ----
  /** `system-font`, `system-colour-token`, `system-off-scale`: the design or screen the sentence names (≤ 80). */
  name?: string;
  /** `system-font` only: the first family of the `font-family` (≤ 80). */
  font?: string;
  /** `system-colour-token`, and `token-hardcoded` beside a `fix`: the colour as written, a hex or an rgb()/hsl() literal. */
  colour?: string;
  /** `system-colour-token` only: the token names that hold it, system order, ≤ 2. */
  tokens?: string[];
  /**
   * `system-colour-token` and `token-hardcoded`: the one token that is safe to use in place of `colour` (op `use-token`).
   * Set only by the live file check. The `check.json` parser (`parseParams`) never reads it, so a forged report can't offer a fix.
   */
  fix?: string;
  /**
   * Beside `fix`: the token's value in dark, after the design's own overrides, only when it is not the light value. Design text on one
   * line (≤ 80), a formula as written: show it, never use it as CSS. Live file check only and dropped by the parser, as `fix` is.
   */
  fixDark?: string;
  /** `system-off-scale` only: which scale (`count` is how many values are off it). */
  scale?: 'spacing' | 'radius' | 'font-size';
  /** `system-off-scale` only: the first value off the scale, a px or rem length. */
  example?: string;
  /** `wall-overruled` only: the wall the agent put the screen on (≤ `WALL_NAME_MAX`). */
  wallFrom?: string;
  /** `wall-overruled`: the wall the user moved it to; `wall-full`: the full wall (≤ `WALL_NAME_MAX`). */
  wallTo?: string;
  /** `note-edited` only: the note's text (≤ 80). */
  text?: string;
};

/** A finding as `check.json` stores it. `detail` and `selector` are untrusted design text. */
export type CheckFindingData = {
  code: CheckCode;
  /** Design-relative path with `/` separators. */
  file: string | null;
  screen: string | null;
  viewport: string | null;
  params?: CheckParams;
  /** ≤ `CHECK_DETAIL_MAX`, one line, untrusted. */
  detail?: string;
  /** ≤ `CHECK_SELECTOR_MAX`, one line, untrusted. */
  selector?: string;
  /**
   * Phase 4 whiteboard AD-26: where on the board a finding is. `page` and every id match `BOARD_ID_PATTERN`
   * (checked when read back), at most 20 ids; `line` is the 1-based line in board.json. On a board finding
   * `screen` holds the board page id and `viewport` is null.
   */
  board?: { page: string; ids: string[]; section?: string; line?: number };
};

/** One picture of a board check (whiteboard AD-26), as `--json` and `check.json` record it. */
export type BoardPictureRecord = {
  /** `.chamber/check/r-<runId>/<name>.png`, design-relative. */
  path: string;
  page: string;
  section: string | null;
  /** The pictured region in board units. */
  region: Rect;
  scale: number;
  /** The scale is at least the readable floor (`LOOK_SCALE_MIN`). */
  readable: boolean;
  /** 1 to `BOARD_CHECK_TILES_MAX` when the region was tiled, else null. */
  tile: number | null;
};

/** What the service answers: the stored finding plus the severity and sentence it derives from `code`. */
export type CheckFinding = CheckFindingData & { severity: CheckSeverity; message: string };

export type CheckBrowser = 'chrome' | 'msedge' | 'chromium' | 'brave' | 'other';

/** `done` = every planned artboard rendered; `partial` = some were skipped or failed; `unavailable` = no browser. */
export type RenderCheckState = 'done' | 'partial' | 'unavailable' | 'failed';

export type ArtboardCheck = {
  /** Screen id on a canvas; `null` for a page. */
  screen: string | null;
  viewport: string;
  width: number;
  height: number;
  docHeight: number;
  /** `.chamber/check/r-<runId>/<name>.png`, design-relative. */
  pngs: string[];
  ok: boolean;
  ms: number;
  /**
   * Phase 4 Data (AD-D24, T0-D): the scheme the artboard was drawn in. On a data page `screen` is the view
   * (`dashboard`, `step:<n>`) and `viewport` is `full` or `beside-chat`. Absent on design artboards.
   */
  scheme?: 'light' | 'dark';
  /**
   * Phase 4 Data (AD-D24): the fingerprint (16 hex, `planFingerprint`) of the view plan the picture was drawn from,
   * the same plan the window draws for the same page, width and results. Absent on design artboards.
   */
  plan?: string;
};

/** What a check report is about: a design kind, or a Phase 4 type that has its own check. */
export type CheckReportKind = DesignKind | 'data' | 'whiteboard';

/** `<design>/.chamber/check.json` (schema `design-chamber/check@1`). */
export type CheckReport = {
  version: 1;
  slug: string;
  /** Widened in Phase 4 (library and canvas A.11 item 4): a new type's report names its type here. Design code only meets `page` and `canvas`. */
  kind: CheckReportKind;
  createdAt: IsoDate;
  tool: 'cli' | 'service';
  static: { findings: CheckFindingData[] };
  render: {
    state: RenderCheckState;
    /** Basename class of the browser, never a path. */
    browser: CheckBrowser | null;
    keys: { design: string; entries: Record<string, string> };
    artboards: ArtboardCheck[];
    skipped: number;
    findings: CheckFindingData[];
    /** `.chamber/check/<runId>/wall.png`, design-relative, when the wall picture was made. */
    wall?: string;
    /** Phase 4 whiteboard AD-26: a board's pictures (`artboards` stays empty on a board). */
    board?: { pictures: BoardPictureRecord[] };
  } | null;
};

// ---- Chat linkage [§10] ----

export const CHIP_PROVIDER_ID = 'design-chamber';

/**
 * Data stored on our chip; the host hands it back as `ready.item.data` [§10].
 * Phase 2.5 §3.4: a design chip carries `{ slug, kind }` (id `design:<slug>`), a system chip
 * `{ system: id }` (id `system:<id>`), a build chip `{ build: ticket }` (id `system-build:<ticket>`).
 */
export type ChipData = DesignChipData | SystemChipData | BuildChipData;
/**
 * A design chip's data: the slug, and the kind the agent is to keep building. A whiteboard's chip says `whiteboard`
 * (Phase 4 PR 3) and a data page's says `data` (Phase 4 PR 4), never a design kind, so the agent never reads either
 * as a canvas to build.
 */
export type DesignChipData = { slug: string; kind: DesignKind | 'whiteboard' | 'data' };
export type SystemChipData = { system: string };
export type BuildChipData = { build: string };

/**
 * Our attach chip. Structurally an SDK `AttachIssueRequest`
 * (`id = "design:<slug>"`, `url = file URL of the folder or ""`). `D` narrows the data to
 * one chip kind: `DesignChip` for designs, `Chip<SystemChipData>` / `Chip<BuildChipData>` for systems.
 */
export type Chip<D extends ChipData = ChipData> = {
  providerId: typeof CHIP_PROVIDER_ID;
  id: string;
  title: string;
  url: string;
  text: string;
  data: D;
};

export type DesignChip = Chip<DesignChipData>;

/** One pending "send comments" delivery for a session that is not selected [§10.4]. */
export type Outbox = {
  sessionId: string;
  slug: string;
  /** Phase 2.5 §3.4: a delivery for a system's chat names the system id (T9 fills it; absent for designs). */
  system?: string;
  text: string;
  commentIds: string[];
  version: number | null;
  created: IsoDate;
};

export type Preset = { id: string; name: string; bestFor: string };

// ---- Export [§9.5] ----

export type ExportFormat = 'zip' | 'html';

// ---- Phase 2.5: design systems (documentation/specs/phase-2-5-technical.md §2, §4) ----

/**
 * How the specimen board lays one entry out (documentation/specs/system-board-layout-and-visual-check.md §A).
 * The agent picks from this closed set per entry or per section; `card` is the default. Presentation only:
 * never part of a section fingerprint.
 */
export type BoardLayout = 'card' | 'compact' | 'full' | 'table';

/**
 * The board's sections; `patterns` and `brand` are S8 (AD-22). `motion` is system-builder-depth Phase 2
 * (§13 T10a): a foundations section after `shadows`, and a token section (durations and easings).
 */
export type SystemSection =
  | 'overview' | 'colours' | 'typography' | 'spacing' | 'radius' | 'shadows'
  | 'motion'
  | 'layers' | 'sizes'
  | 'components' | 'patterns' | 'brand' | 'assets';

/** The sections a token can belong to (`other` shows at the end of Sizes). */
export type TokenSection = Exclude<SystemSection, 'overview' | 'components' | 'patterns' | 'brand' | 'assets'> | 'other';

/** The four coverage areas (S8, AD-22); sections group under them. */
export type SystemArea = 'foundations' | 'components' | 'patterns' | 'brand';

export type ReviewState = 'not-reviewed' | 'looks-good' | 'needs-work';

export type ColourGroup = 'brand' | 'surface' | 'text' | 'border' | 'status' | 'data' | 'other';

/** One token value as the panel and board show it; `problem` says why it is not editable. */
export type TokenValue = { text: string; editable: 'ok' | 'formula' | 'unreadable'; problem: string | null };

export type SystemToken = {
  name: string;
  section: TokenSection;
  group: ColourGroup | null;
  light: TokenValue | null;
  dark: TokenValue | null;
  note: string;
  breakpoint: boolean;
  /** Other contexts the name is also set in, ≤ 3 labels. */
  alsoSet: string[];
  /** The value came from the project's code (provenance recorded for re-sync). */
  fromCode: boolean;
  problem: string | null;
};

/** One type style; every value is text checked with `validateTokenValue` (a `var(--x)` reads as a formula). */
export type TypeStyle = {
  id: string;
  name: string;
  family: string;
  size: string;
  weight: string;
  lineHeight: string;
  letterSpacing: string;
  case: 'none' | 'upper' | 'lower' | 'title';
  note: string;
};

export type FontAsset = { file: string; family: string; weight: number; style: 'normal' | 'italic' };
export type LogoAsset = { file: string; variant: string; note: string };

export type SystemComponent = {
  id: string;
  name: string;
  purpose: string;
  note: string;
  variants: string[];
  /** Size names (≤ 10, as `variants`); [] when not listed (system-builder-depth §4.3). */
  sizes: string[];
  states: string[];
  /** Token names the component uses. */
  tokens: string[];
  /** Where it lives in the code, shown as text only (never resolved, never opened). */
  source: string | null;
  /** The example's remote refs, found while bundling; null when the component has no example. */
  example: { remote: string[] } | null;
  /** Named tokens the system does not define. */
  undefinedTokens: string[];
  /** The agent's board layout hint; null when not set on the entry (the section default applies). */
  layout: BoardLayout | null;
};

/**
 * A Patterns & voice or Brand & marketing entry; `text` is the body file, shown as text, never markup.
 * `example` is the live example (`patterns/<id>.html` / `brand/<id>.html`), drawn exactly like a
 * component example; null when the entry has none (system-builder-depth §4.3, D4).
 */
export type SystemEntryText = {
  id: string;
  kind: string;
  title: string;
  note: string;
  text: string | null;
  problem: string | null;
  layout: BoardLayout | null;
  example: { remote: string[] } | null;
};

/** How complete a system means to be (system-builder-depth D7): the completeness checklist keys on it. */
export type SystemDepth = 'tokens' | 'core' | 'full';

/** The level a colour pair must reach (WCAG): body text 4.5:1, large text and UI parts 3:1. */
export type ColourPairUse = 'text' | 'large' | 'ui';

/**
 * A declared colour pair (`system.json` `pairs[]`), or an automatic one (`--x-fg` / `--on-x` on `--x`,
 * `auto: true`). `fg` and `bg` are colour token names of this system.
 */
export type SystemColourPair = { fg: string; bg: string; use: ColourPairUse; note: string; auto: boolean };

/**
 * One completeness checklist topic (system-builder-depth §4.5): a closed list, so the check's detail
 * and `outOfScope` never carry agent text. `SYSTEM_TOPIC_IDS` in `system-checklist.ts` lists them.
 */
export type SystemTopicId =
  | 'surface' | 'text' | 'border' | 'brand' | 'status' | 'type-styles' | 'spacing' | 'radius' | 'pairs' | 'dark-values'
  | 'state-colours' | 'data-colours' | 'control-sizes' | 'breakpoints' | 'elevation' | 'layers' | 'motion'
  | 'components' | 'examples' | 'focus-disabled'
  | 'voice' | 'navigation' | 'overlays' | 'forms' | 'feedback' | 'states' | 'data-display' | 'accessibility' | 'responsive'
  | 'logo' | 'brand-colour' | 'imagery' | 'marketing'
  // system-builder-depth Phase 2 (§13 T11): T11 adds it to `SYSTEM_TOPIC_IDS` with its rule.
  | 'icons';

/** Where a system lives (S8, AD-14): in the Designs folder, or read from a repo folder. */
export type SystemHomeView =
  | { kind: 'internal' }
  | {
      kind: 'repo';
      /** Realpath of the repo at adoption. */
      directory: string;
      /** The listProjects name, else the base name (§9.5 rule). */
      label: string;
      /** Repo-relative, `/` separators. */
      folder: string;
      livingPage: string;
      readable: boolean;
      problem: string | null;
      lastRead: IsoDate | null;
    };

/** The interview record as the page shows it (BUILD.json, §2.13). */
export type BuildView = {
  mode: 'fix' | 'describe' | 'none';
  dark: boolean;
  calls: { topic: string; choice: string; note: string }[];
  access: 'dev' | 'public' | null;
  round: 1 | 2 | 'done';
  applied: { at: IsoDate; parts: string[]; skipped: string[] } | null;
};

/** The committed living page's state (§5.11); `reformatted` is rev 3 (mark current, normalised hash differs). */
export type LivingPageState = 'fresh' | 'out-of-date' | 'missing' | 'changed' | 'unsafe' | 'unreadable' | 'reformatted';

/** GET /systems/:id/living-page (§4.3); the committed page itself is never served. */
export type LivingPageView =
  | { home: 'internal' }
  | {
      home: 'repo';
      /** Repo-relative path of the committed page. */
      path: string;
      absolute: string;
      staged: {
        revision: number;
        bytes: number;
        omitted: { what: string; name: string; reason: string }[];
        problem: string | null;
        /** rev 3 (AD-32): whether fonts were embedded. */
        fonts: 'embedded' | 'fallback';
        /** rev 3: secret shapes found (kind and entry key, never the value). */
        secrets: { kind: string; where: string }[];
        /** rev 3: the proposal preview's record, when one was generated. */
        preview: { proposal: string; problem: string | null } | null;
      } | null;
      committed: { state: LivingPageState; revision: number | null; sentence: string; reasons: string[] };
      repoReadable: boolean;
      /** rev 3 (AD-32): the user's Embed fonts switch; absent state reads as false. */
      embedFonts: boolean;
    };

/** One file of a proposal's diff (rev 3, §2.15); every string is shown as text. */
export type ProposalFile = {
  path: string;
  change: 'create' | 'modify' | 'delete';
  summary: string;
  added: number;
  removed: number;
  patch: string | null;
  /** The patch was over the cap and dropped; the file says so. */
  patchOmitted: boolean;
  /** `proposal/<rel>` for a create in system-files or docs; null otherwise. */
  from: string | null;
  /** Size of the `from` file, when read. */
  bytes: number | null;
  /** Rewrites of uses, only when the agent listed them (§8.8). */
  usages: { count: number; listed: boolean } | null;
};

export type ProposalPartName = 'system-files' | 'token-fixes' | 'docs' | 'living-page';
export type ProposalPart = { name: ProposalPartName; files: ProposalFile[] };

/** GET /systems/:id/proposals/:proposalId (rev 3, §4.3). */
export type ProposalView =
  | {
      state: 'current';
      /** First 16 hex digits of the recorded sha256: the answer's `sha=` matches it. */
      sha16: string;
      preview: { board: boolean; livingPage: 'ready' | 'generating' | 'failed' | 'none'; sentence: string | null };
      proposal: {
        id: string;
        supersedes: string | null;
        created: IsoDate;
        mode: 'fix' | 'describe' | 'none';
        summary: string;
        parts: ProposalPart[];
        wayBack: { kind: string; name: string; text: string };
        access: 'dev' | 'public' | null;
        home: SystemHomeView;
        /** ≤ 10 sentences; any problem disables Approve. */
        problems: string[];
      };
    }
  | { state: 'superseded'; by: string | null }
  | { state: 'rewritten' }
  | { state: 'approved' | 'declined'; at: IsoDate }
  | { state: 'unknown' }
  | { state: 'unreadable'; sentence: string };

/**
 * A repo-backed system's re-sync review (S8, §4.3, §7.4): a read of the repo's system folder,
 * all or nothing, no conflicts. Token lists ≤ 200 each (totals carried), file lists ≤ 50 each.
 */
export type RepoResyncReview = {
  kind: 'repo';
  directory: string;
  directoryChanged: boolean;
  folderFound: boolean;
  tokens: {
    changed: { name: string; mode: 'light' | 'dark'; from: string; to: string }[];
    added: string[];
    removed: string[];
    totals: { changed: number; added: number; removed: number };
  };
  /** Non-token content files. */
  files: { changed: string[]; added: string[]; removed: string[] };
  livingPageFound: boolean;
  refused: number;
  skipped: { path: string; reason: string }[];
};

/** What landed in the repo vs the approved proposal (rev 3, §5.14). */
export type LandedView = { proposal: string; matches: boolean; differ: string[]; unclaimed: string[]; sentence: string | null };

/** The sources line of a system row: what it was made from, and when the code was last read. */
export type SourceLine = {
  code: { directory: string; lastScan: IsoDate; partial: boolean; project?: string; existing?: { location: string } } | null;
  brand: number;
  description: boolean;
};

export type SystemSummary = {
  id: string;
  name: string;
  status: 'draft' | 'ready';
  changesToReview: boolean;
  sources: SourceLine;
  /** Phase 2.6 AD-14: creation time and up to SYSTEM_SWATCHES_MAX token colours for the tile plate. */
  created: IsoDate;
  swatches: string[];
  usedBy: number;
  isDefault: boolean;
  /** Directories the system is pinned for. */
  pinnedFor: string[];
  updated: IsoDate;
  revision: number;
  empty: boolean;
  unreadable: string | null;
  /** S8: `repo` carries the label and the directory. */
  home: 'internal' | { repo: string; directory: string };
  /** BUILD.json round ≠ done, or a repo home with no snapshot yet. */
  building: boolean;
  /** The other system sharing this repo, by name. */
  sharedRepoWith: string | null;
  livingPage: LivingPageState | null;
  /** rev 3: a current proposal, not yet approved or declined. */
  proposalWaiting: boolean;
  /** system-builder-depth §4.3: `system.json` `depth`; null when absent, invalid or unreadable. */
  depth: SystemDepth | null;
};

export type SystemDetail = {
  id: string;
  name: string;
  path: string;
  status: 'draft' | 'ready';
  revision: number;
  created: IsoDate;
  updated: IsoDate;
  sessionId: string | null;
  sources: SourceLine;
  review: Record<SystemSection, { state: ReviewState; note: string | null }>;
  changesToReview: boolean;
  overview: { text: string; problem: string | null } | null;
  notes: { id: string; title: string; text: string; problem: string | null; layout: BoardLayout | null }[];
  tokens: SystemToken[];
  type: TypeStyle[];
  fonts: FontAsset[];
  logos: LogoAsset[];
  sourceFiles: { file: string; bytes: number }[];
  components: SystemComponent[];
  /** The "3 entries couldn't be read." list. */
  problems: { entry: string; message: string }[];
  /** Whole-system reason (RS S1 states); null when readable. */
  unreadable: string | null;
  stamps: { tokens: string | null; systemJson: string | null; overview: string | null; notes: Record<string, string> };
  usedBy: number;
  isDefault: boolean;
  pinnedFor: string[];
  empty: boolean;
  // S8 (§4.3)
  home: SystemHomeView;
  /** Internal home and not viewing a version; a repo-backed system is never editable here (AD-20). */
  editable: boolean;
  build: BuildView | null;
  /** The adoption problem's sentence (§5.9), null when none. */
  buildProblem: string | null;
  coverage: SystemArea[];
  patterns: SystemEntryText[];
  brand: SystemEntryText[];
  /** `treeHash` is the repo re-sync's stamp (§7.4): the apply carries it so a snapshot that moved under the sheet answers stale. */
  snapshot: { at: IsoDate; by: 'agent' | 'user'; tampered: boolean; treeHash: string } | null;
  codeDrift: { at: IsoDate; mode: 'fix' | 'describe'; differ: number; names: string[]; partial: boolean; unread: string[] } | null;
  /** The living page's summary; the route has the detail. */
  livingPage: { state: LivingPageState | null; sentence: string | null } | null;
  // rev 3 (§4.3)
  proposal: { id: string; state: ProposalView['state'] } | null;
  landed: LandedView | null;
  /** BUILD.json's own drift count, labelled "The agent reports" (never added to Design Chamber's). */
  agentDrift: { differ: number; kinds: string[]; note: string } | null;
  /**
   * The board layout hints as read (§A.1): valid section defaults, and the hints that were ignored
   * (unknown or misplaced). `ignored` is capped at `SYSTEM_LAYOUT_PROBLEMS_MAX`; `ignoredCount` is the
   * true total. A bad hint never drops its entry and never lands in `problems`.
   */
  boardLayout: {
    sections: Partial<Record<SystemSection, BoardLayout>>;
    ignored: { entry: string; value: string; reason: 'unknown' | 'not-here' }[];
    ignoredCount: number;
  };
  // system-builder-depth §4.3 (all optional in system.json; absent reads as null or [])
  /** `system.json` `depth`; null when absent or invalid (no completeness check then). In no fingerprint. */
  depth: SystemDepth | null;
  /** Declared pairs first, then automatic ones; ≤ `SYSTEM_PAIRS_MAX` in all. */
  pairs: SystemColourPair[];
  /** Checklist topics the agent marked out of scope (known ids only, each once). In no fingerprint. */
  outOfScope: SystemTopicId[];
  // ---- system-builder-depth Phase 2, Wave 0 (§13 T11, T12a); absent `icons` and `screens` read as [] ----
  /** `system.json` `icons`: SVG files under `assets/icons/`, ≤ `SYSTEM_ICONS_MAX`, drawn only as `<img>`. */
  icons: SystemIcon[];
  /** `system.json` `screens`: full documents `screens/<id>.html`, ≤ `SYSTEM_SCREENS_MAX`. */
  screens: SystemScreen[];
  /**
   * `system.json` `viewports` (the design.json shape), the screens' default sizes; the default pair
   * (Laptop 1280×800, Phone 390×844) when absent or invalid.
   */
  viewports: Viewport[];
  // ---- end system-builder-depth Phase 2 ----
  // ---- Phase 4 S1, S5 (documentation/specs/phase-4-library-and-canvas-technical.md §L); optional so an older fake
  // or a cached detail still reads; the service always sets both ----
  /**
   * The asset groups in order: `system.json` `assetGroups` as read, or, when the key is absent, a virtual "Logos" group
   * holding the logos (nothing is written until the user changes a group). Files under `assets/logos/` and
   * `assets/media/` that no group lists come last in a virtual "Other" group. Empty when there is nothing to show.
   */
  assetGroups?: SystemAssetGroup[];
  /** The cover (S5): drawn from system data only, never from agent markup. */
  cover?: SystemCover;
  /**
   * Phase 4 S4: the component groups in order, `system.json` `componentGroups` as read, then a virtual "Other" group of the
   * components no group lists. Empty when the key is absent (the components show as one list, as before groups existed).
   */
  componentGroups?: SystemComponentGroup[];
};

/**
 * One component group (Phase 4 S4). `components` are component ids in the group's order, each a component the system
 * lists; `virtual` is the "Other" group (`_other`) of components no group lists, never written.
 */
export type SystemComponentGroup = { id: string; name: string; virtual: boolean; components: string[] };

/** An asset group's tile size on the board and the living page (S1): small, medium, large. */
export type AssetTile = 's' | 'm' | 'l';

/**
 * One asset group. `virtual` groups are not in `system.json`: `logos` (no `assetGroups` key yet) and `_other` (files
 * no group lists). Saving the groups writes every group the user kept, the virtual Logos group with it.
 */
export type SystemAssetGroup = { id: string; name: string; tile: AssetTile; virtual: boolean; items: SystemAssetItem[] };

/**
 * One file in a group, relative to the system folder (`assets/logos/…` or `assets/media/…`). `pages` is a PDF's page
 * count when it could be counted, else null (also for every other kind).
 */
export type SystemAssetItem = { file: string; kind: 'picture' | 'video' | 'pdf'; bytes: number; pages: number | null };

/**
 * The cover (S5): the system's name, one line of description (null when there is none), up to six plate colours (a
 * colour token's name and its light value, already checked as a colour), the first picture of the Logos group (or the
 * first logo), and when the system last changed.
 */
export type SystemCover = { name: string; description: string | null; plates: { name: string; value: string }[]; logo: string | null; updated: IsoDate };

// ---- system-builder-depth Phase 2, Wave 0 (§13 T11, T12a) ----

/** One icon (`system.json` `icons[]`); `file` is relative to the system folder, under `assets/icons/`. */
export type SystemIcon = { file: string; name: string; note: string };

/**
 * What a system screen shows (§4.6): `page`, `pattern` and `state` fold into the patterns fingerprint,
 * `marketing` into the brand fingerprint.
 */
export type SystemScreenKind = 'page' | 'pattern' | 'state' | 'marketing';

/**
 * One system screen (`system.json` `screens[]`, file `screens/<id>.html`). `viewports` is the screen's
 * own list, which replaces the system's (fixed-size social and email templates, owner decision 5);
 * null when the entry has none. `problem` is the entry's sentence (missing file, over the cap), else null.
 */
export type SystemScreen = {
  id: string;
  title: string;
  kind: SystemScreenKind;
  viewports: Viewport[] | null;
  problem: string | null;
  // ---- system-builder-depth Phase 3, Wave 0 (§13 T18) ----
  /**
   * `system.json` `screens[].source`: a screenshot of the real app, exactly `sources/screens/<name>.png`
   * (or `.jpg`, `.jpeg`; relative to the system folder), for the check's compare sheet. Agent reference only:
   * never copied, exported or put on the living page. null when absent or refused (an entry problem says why).
   */
  source: string | null;
  // ---- end system-builder-depth Phase 3 ----
};

// ---- end system-builder-depth Phase 2 ----

// ---- system-builder-depth Phase 3, Wave 0 (§13 T19, T20) ----

/**
 * One token export format (T19): `dtcg` the W3C design tokens `tokens.json`, `css` a regenerated
 * `tokens.css`, `tailwind` a Tailwind v4 `@theme` block in `tailwind-theme.css` (decision 9), only when
 * the project uses Tailwind.
 */
export type TokenExportFormat = 'dtcg' | 'css' | 'tailwind';

/**
 * One board comment (T20), stored in `_systems/<id>/.chamber/comments.json` (service-owned, never in the
 * repo, decision 10). `entry` is a board entry key (`isBoardEntryKey`), not a selector, so it survives
 * re-generation. `id` matches `COMMENT_ID_PATTERN`; `body` is 1..`COMMENT_BODY_MAX`.
 */
export type SystemComment = {
  id: string;
  entry: string;
  body: string;
  status: CommentStatus;
  created: IsoDate;
  sentAt: IsoDate | null;
};

// ---- end system-builder-depth Phase 3 ----

// ---- Phase 2.5: the system's own files (§2.5, §2.13, §2.15, §2.6, §2.8) ----

/** Why a BUILD.json could not be adopted or followed (§5.9's closed list). */
export type BuildProblemReason =
  | 'unreadable' | 'ticket-unknown' | 'ticket-needed' | 'repo-outside-project' | 'repo-overlap'
  | 'living-page-exists' | 'code-outside-project' | 'home-changed' | 'ticket-changed' | 'applied-unknown-proposal'
  | 'existing-outside-project';

/** `<system>/.chamber/state.json` (schema `design-chamber/system-state@1`, service-owned, §2.5). */
export type SystemState = {
  v: 1;
  id: string;
  name: string;
  created: IsoDate;
  updated: IsoDate;
  status: 'draft' | 'ready';
  sessionId: string | null;
  revision: { n: number; treeHash: string; at: IsoDate };
  /** Per section; absent = Not reviewed. Shown only while the fingerprint still matches (`deriveReview`). */
  review: Partial<Record<SystemSection, { state: ReviewState; fingerprint: string; at: IsoDate; note?: string }>>;
  readyFingerprints: Partial<Record<SystemSection, string>> | null;
  sources: {
    /** `forAgent`: the scan's files Design Chamber doesn't run, which the make prompt asks the agent to read (absent in older state). */
    code: {
      directory: string; lastScan: IsoDate; partial: boolean; scanned: string[]; forAgent?: { path: string; why: string }[];
      /** T19: a CSS file the scan read imports `tailwindcss` (v4); absent when none did, and in older state. */
      tailwind?: boolean;
      /** Phase 2.6 AD-9: the project's realpath when the code source is a location inside it. */
      project?: string;
      /** Phase 2.6 AD-9/AD-11: the existing-system location the system was made from or registered against. */
      existing?: { location: string; marks: CandidateMark[]; read: { page: string[]; docs: string[]; components: string[] } };
    } | null;
    brand: { files: string[] } | null;
    description: { text: string; preset: string | null } | null;
  };
  /** Tokens that came from code, for re-sync (internal home only). */
  provenance: Record<string, { file: string; line: number; light: string | null; dark: string | null }>;
  handEditsSeq: number;
  /** S8: absent = internal home. */
  home?:
    | { kind: 'internal' }
    | { kind: 'repo'; directory: string; folder: string; livingPage: string; adoptedAt: IsoDate };
  build?: {
    ticket: string | null;
    adoptedAt: IsoDate;
    appliedSeen: IsoDate | null;
    /** rev 3 (AD-28): copied from the ticket at adoption, outlives it. */
    projectDirectory?: string | null;
    /** rev 3: the last approval the service saw (§5.14). */
    approved?: { proposal: string; sha256: string; parts: string[] } | null;
  };
  buildProblem?: { reason: BuildProblemReason; value: string } | null;
  repoProblem?: { reason: 'missing' | 'not-a-folder' | 'unreadable' | 'folder-missing' | 'too-large' | 'being-changed'; at: IsoDate } | null;
  snapshot?: { at: IsoDate; by: 'agent' | 'user'; treeHash: string; tampered: boolean } | null;
  codeDrift?: { at: IsoDate; mode: 'fix' | 'describe'; differ: number; names: string[]; partial: boolean; unread?: string[] } | null;
  /** rev 3 (AD-32): the user's Embed fonts switch; absent = false. */
  livingPage?: { embedFonts: boolean } | null;
  /** rev 3: what landed vs the approved proposal (§5.14). */
  landed?: { proposal: string; matches: boolean; differ: string[]; unclaimed: string[] } | null;
};

/** `_systems/<id>/BUILD.json` (schema `design-chamber/system-build@1`, agent-written, §2.13). */
export type BuildJson = {
  version: 1;
  ticket: string | null;
  name: string;
  home: 'internal' | 'repo';
  repo: { directory: string; folder: string; livingPage: string } | null;
  code: { directory: string } | null;
  /** Phase 2.6 AD-11: the existing-system folder the agent found, relative to the project. */
  existing?: { folder: string } | null;
  mode: 'fix' | 'describe' | 'none';
  /** system-builder-depth §4.2: the round-one depth answer; absent when not written or not valid. */
  depth?: SystemDepth;
  /** system-builder-depth §4.2: the platforms choice ids (≤ 4, each once); absent when not written or not valid. */
  platforms?: string[];
  dark: boolean;
  calls: { topic: string; choice: string; note: string }[];
  access: 'dev' | 'public' | null;
  round: 1 | 2 | 'done';
  applied: { at: IsoDate; parts: string[]; skipped: string[] } | null;
  /** rev 3: the approved proposal `applied.at` refers to. */
  proposal: string | null;
  /** rev 3: the agent's own drift count for what Design Chamber can't read (§5.12). */
  drift: { differ: number; kinds: string[]; note: string } | null;
};

/** One proposal file as PROPOSAL.json writes it (rev 3, §2.15); the view adds `patchOmitted` and `bytes`. */
export type ProposalFileEntry = {
  path: string;
  change: 'create' | 'modify' | 'delete';
  summary: string;
  added: number;
  removed: number;
  patch?: string | null;
  from?: string | null;
  usages?: { count: number; listed: boolean } | null;
};

/** `_systems/<id>/PROPOSAL.json` (schema `design-chamber/system-proposal@1`, agent-written, §2.15). */
export type ProposalJson = {
  version: 1;
  id: string;
  supersedes: string | null;
  created: IsoDate;
  mode: 'fix' | 'describe' | 'none';
  summary: string;
  parts: { name: ProposalPartName; files: ProposalFileEntry[] }[];
  wayBack: { kind: 'commit' | 'branch' | 'stash' | 'none'; name: string; text: string };
  access: 'dev' | 'public' | null;
};

/** Why a proposal cannot be approved (§5.14's closed list; the first problem's sentence is the finding's). */
export type ProposalProblemReason =
  | 'not-adopted' | 'round' | 'path-outside' | 'living-page-path' | 'create-exists' | 'from-missing'
  | 'describe-change' | 'internal-parts' | 'none-fixes' | 'rewritten' | 'unreadable'
  // §5.14 step 4: the preview's own problems block approval too.
  | 'preview-too-large' | 'preview-unsafe' | 'preview-secret';

/** `<design>/system/COPY.json` (schema `design-chamber/system-copy@1`, §2.6); Design Chamber writes it last. */
export type CopyRecord = {
  v: 1;
  id: string;
  name: string;
  revision: number;
  treeHash: string;
  at: IsoDate;
  by: 'user' | 'agent' | 'creation';
  /** The design version taken first (the Undo target); null at creation. */
  before: string | null;
  /** Copy-relative paths (`/` separators) → sha256, without COPY.json itself. */
  files: Record<string, string>;
};

/** One folder of the registry (`<root>/.chamber/folders.json`, schema `design-chamber/folders@1`, §2.8). */
export type FolderRecord = {
  id: string;
  name: string;
  created: IsoDate;
  /** Soft delete; Undo within FOLDER_UNDO_MS clears it. */
  deleted: IsoDate | null;
  /** Membership is by slug AND the design's created time. */
  designs: { slug: string; created: IsoDate }[];
};

// ---- Phase 2.6: folder requests, project members, discovery marks (§2) ----

/** The agent's filing request in design.json (AD-16); names, never ids; ≤ FOLDER_REQUEST_NAMES_MAX each. */
export type FolderRequest = { add?: string[]; remove?: string[]; at?: IsoDate };

/** A project's manual members in the registry (AD-1); derived membership is never stored. */
export type ProjectMembersRecord = { directory: string; designs: { slug: string; created: IsoDate }[] };

/** What marks a folder as an existing design system (AD-7); re-exported by api.ts. */
export type CandidateMark = 'page' | 'tokens' | 'docs' | 'theme' | 'components' | 'contract';

// ---- Phase 2.5: secret shapes and the SystemAsk block (rev 3) ----

/** The high-confidence shapes `findSecretShapes` looks for (§5.11); never logged with the match. */
export type SecretShapeKind = 'aws-key' | 'github-token' | 'openai-style-key' | 'slack-token' | 'google-key' | 'private-key';

/** The SystemAsk block's arguments (untrusted, model-written; §8.12). Names come from the service, never from here. */
export type SystemAskArgs =
  | { kind: 'interview-1'; ticket: string }
  | { kind: 'interview-2'; systemId: string; calls: { topic: string; why: string; proposed: string }[] }
  | { kind: 'diff'; systemId: string; proposalId: string };

/** One interview question, parsed from rules/SYSTEM-QUESTIONS.md at build time (§8.9, §8.12). */
export type SystemQuestion = {
  topic: string;
  label: string;
  multiple: boolean;
  options: { choice: string; label: string; why: string; recommended: boolean }[];
};

export type SystemQuestionSet = { roundOne: SystemQuestion[]; roundTwo: SystemQuestion[]; closing: string };

// ---- Phase 2.5: the effective choice for a new design (§2.9, RS S5-1) ----

/** Why a system was chosen: the New dialog, a project pin, the default, or because it is the project's own system. */
export type SystemChoiceWhy = 'explicit' | 'pinned' | 'default' | 'project';

/**
 * `none-silent`: ask, but no Ready system exists in this root, so behave as before (no ask, nothing linked).
 * `project`: link nothing and follow the project's own design files (use-the-project spec §1.2); `why: 'default'`
 * means no pin said otherwise.
 */
export type EffectiveSystemChoice =
  | { choice: 'system'; id: string; why: SystemChoiceWhy }
  | { choice: 'project'; why: 'explicit' | 'pinned' | 'default' }
  | { choice: 'none'; why: SystemChoiceWhy }
  | { choice: 'ask' }
  | { choice: 'none-silent' };
