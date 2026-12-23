// Every numeric limit and identifier pattern of Design Chamber, in one place.
// Sources: docs/SPEC.md (section in brackets) and the OpenChamber host facts F1–F23 (§2).
// Service, guest and tests import these; never repeat a literal elsewhere.

// ---- Identifiers [§6.1, §6.2] ----

/** A design folder name under the root. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** `slugify(title)` output length before uniqueness suffixes [§9.1]. */
export const SLUG_BASE_MAX = 48;
/** Fallback slug base when a title folds to nothing [§9.1]. */
export const SLUG_FALLBACK = 'design';
/** A canvas screen id; its file is `screens/<id>.html`. */
export const SCREEN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/;
/**
 * A viewport id (`laptop`, `phone`). Not fixed by the spec; WP0 accepts the
 * same shape as a screen id plus upper case and `_`, so agent ids like
 * `Desktop_XL` survive (SPEC §14 "WP0 deviations").
 */
export const VIEWPORT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/;
/** A comment id as the service mints it (`c_8f3k2`). */
export const COMMENT_ID_PATTERN = /^c_[a-z0-9]{4,24}$/;
/** A version id (`v12`). */
export const VERSION_ID_PATTERN = /^v[1-9][0-9]{0,8}$/;
/** A bundled preset id (`minimal-saas`), from `rules/presets/<id>.md`. */
export const PRESET_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,59}$/;
/** An upload id as the service mints it. */
export const UPLOAD_ID_PATTERN = /^u_[A-Za-z0-9_-]{8,40}$/;
/** A lowercase hex sha256 (render keys, tree hashes, object names). */
export const SHA256_PATTERN = /^[0-9a-f]{64}$/;

// ---- design.json fields [§6.2] ----

export const DESIGN_JSON_VERSION = 1;
export const STATE_JSON_VERSION = 1;
export const VERSION_INDEX_VERSION = 1;
export const SETTINGS_FILE_VERSION = 1;
export const TITLE_MIN = 1;
export const TITLE_MAX = 120;
export const BRIEF_MAX = 2000;
export const VIEWPORTS_MIN = 1;
export const VIEWPORTS_MAX = 8;
export const VIEWPORT_LABEL_MAX = 40;
export const VIEWPORT_WIDTH_MIN = 200;
export const VIEWPORT_WIDTH_MAX = 3840;
export const VIEWPORT_HEIGHT_MIN = 200;
export const VIEWPORT_HEIGHT_MAX = 4320;
/** Screens in a canvas. 120 since Phase 4 PR 5 (walls hold 40 each, `SCREENS_PER_WALL_MAX`); a build from before it shows only its first 40. */
export const SCREENS_MAX = 120;
export const SCREEN_DESCRIPTION_MAX = 500;
/** Characters of a session id or project directory kept in design.json. */
export const SESSION_ID_MAX = 128;
export const PROJECT_DIRECTORY_MAX = 4096;

// ---- Comments [§6.2] ----

export const COMMENT_BODY_MIN = 1;
export const COMMENT_BODY_MAX = 2000;
export const ANCHOR_TEXT_MAX = 120;
/** Opening tag snippet of the anchored element. */
export const ANCHOR_HTML_MAX = 200;
/** Not in the spec; bounds a generated selector (6 levels × classes). */
export const ANCHOR_SELECTOR_MAX = 1000;
/** Comments kept per design. Not in the spec; bounds design.json and the revision prompt input. */
export const COMMENTS_MAX = 500;
/** Text-fallback anchor match needs at least this many stored characters [§8.3]. */
export const ANCHOR_TEXT_MATCH_MIN = 12;
/** Selector generation walks at most this many ancestor levels [§8.3]. */
export const SELECTOR_DEPTH_MAX = 6;

// ---- Versions [§6.4, §4.9] ----

export const SNAPSHOT_FILES_MAX = 1000;
export const SNAPSHOT_BYTES_MAX = 100 * 1024 * 1024;
export const VERSIONS_KEEP = 100;
export const VERSION_LABEL_MAX = 120;
/** Auto snapshot after this much quiet following content changes. */
export const VERSION_QUIET_MS = 8000;
/** Turn-snapshot requests for one session within this window collapse into one [§10.6]. */
export const TURN_SNAPSHOT_DEDUPE_MS = 2000;
/** A turn snapshot that finds its files already in an `auto` version this recent relabels it as the turn's. */
export const TURN_PROMOTE_AUTO_MS = 30 * 60_000;

// ---- Settings [§6.5, §9.2] ----

export const PREVIOUS_ROOTS_MAX = 10;
export const SETTINGS_PATH_MAX = 4096;

// ---- Host transport, F7/F8 [§7] ----

/** `serviceRequest` body string, in characters (F7). */
export const HOST_REQUEST_BODY_MAX_CHARS = 64_000;
/** Whole `serviceRequest` JSON the host accepts (F7); the service caps request bodies at this. */
export const SERVICE_REQUEST_BODY_MAX_BYTES = 80_000;
/** `serviceRequest` query value, in characters (F7). */
export const HOST_QUERY_VALUE_MAX = 2000;
/** The host reads at most this many UTF-8 bytes of an answer (F8). */
export const HOST_RESPONSE_MAX_BYTES = 8_000_000;
/** The service never answers more than this (headroom under F8). */
export const SERVICE_RESPONSE_MAX_BYTES = 7_500_000;
/** The host gives up on a service request after this (F8). */
export const HOST_REQUEST_TIMEOUT_MS = 20_000;
/** Every service handler answers within this; longer work becomes a polled job [§7]. */
export const HANDLER_BUDGET_MS = 15_000;

// ---- Uploads (guest → service large text) [§7, §8.2] ----

export const UPLOAD_TOTAL_MAX = 2_000_000;
/** One `PUT /uploads/:id/:index` `data` value, measured after `JSON.stringify`. */
export const UPLOAD_CHUNK_MAX_CHARS = 60_000;
/** One upload chunk body in UTF-8 bytes, so the whole host JSON stays under F7. */
export const UPLOAD_CHUNK_MAX_BYTES = 75_000;
export const UPLOAD_TTL_MS = 10 * 60_000;
export const UPLOADS_OPEN_MAX = 8;
/** `POST /designs` inline `html` above this must go through an upload. */
export const CREATE_INLINE_HTML_MAX = 60_000;

// ---- Outbox [§7, §10.4] ----

export const OUTBOX_TTL_MS = 10 * 60_000;
/** How long "Open as page" waits for the rail to take its open request. */
export const OPEN_REQUEST_TTL_MS = 2 * 60_000;

// ---- Changes / watcher [§4.8, §9.4] ----

export const CHANGES_WAIT_MAX_MS = 15_000;
export const CHANGES_RING_SIZE = 500;
export const WATCH_DEBOUNCE_MS = 250;
export const WATCH_POLL_MS = 3000;
/** Guest long-poll backoff on errors [§8.2]. */
export const CHANGES_BACKOFF_MIN_MS = 1000;
export const CHANGES_BACKOFF_MAX_MS = 10_000;

// ---- Rendering [§4.1, §9.5] ----

/** `GET /render/chunk` raw text chunk, in UTF-8 bytes. */
export const RENDER_CHUNK_MAX_BYTES = 6_000_000;
/** A bundled document larger than this is refused with `too-large`. */
export const RENDER_DOC_MAX_BYTES = 60 * 1024 * 1024;
/** Service render cache (LRU). */
export const RENDER_CACHE_MAX_BYTES = 256 * 1024 * 1024;
/** Guest render-doc cache (LRU of strings) [§8.4]. */
export const GUEST_RENDER_CACHE_MAX_BYTES = 64 * 1024 * 1024;
/** Parallel chunk fetches per render [§8.2]. */
export const RENDER_CHUNK_CONCURRENCY = 3;
export const BUNDLE_REFS_MAX = 500;
export const BUNDLE_CSS_DEPTH_MAX = 8;
/** `GET /designs/:slug/source` text, in characters. */
export const SOURCE_TEXT_MAX = 2_000_000;

// ---- Thumbnails [§4.4, §9.5] ----

export const THUMB_WIDTH = 320;
export const THUMB_TIMEOUT_MS = 20_000;
export const THUMB_DEBOUNCE_MS = 2000;
export const THUMB_CONCURRENCY = 1;

// ---- Design checks (documentation/specs/agent-render-and-check.md) ----

/** Artboards rendered per run; the rest are counted as skipped. */
export const CHECK_ARTBOARDS_MAX = 24;
/** PNG slices per artboard (one per viewport height, from the top). */
export const CHECK_SLICES_MAX = 4;
export const CHECK_ARTBOARD_TIMEOUT_MS = 12_000;
export const CHECK_RUN_BUDGET_MS = 90_000;
export const CHECK_STATIC_BUDGET_MS = 10_000;
/** Findings kept per report. */
export const CHECK_FINDINGS_MAX = 200;
export const CHECK_FINDINGS_PER_CODE = 5;
/** Findings the CLI prints before "and N more". */
export const CHECK_TEXT_SHOWN = 30;
export const CHECK_PROMPT_FINDINGS_MAX = 40;
export const CHECK_DETAIL_MAX = 200;
export const CHECK_SELECTOR_MAX = 300;
/** A `check.json` larger than this is ignored. */
export const CHECK_FILE_MAX_BYTES = 2_000_000;
/** A superseded run folder survives this long, so a concurrent run keeps its PNGs. */
export const CHECK_RUN_KEEP_MS = 120_000;
export const CHECK_TEXT_ELEMENTS_MAX = 2000;
/** `docHeight / viewport height` at or above this is a `screen-tall` warning. */
export const CHECK_TALL_RATIO = 6;
/** Hardcoded colours in one file before a `token-hardcoded` note. */
export const CHECK_TOKEN_LITERALS_MIN = 3;

// ---- Guest frames and wall [§8.2, §8.4] ----

export const PAGE_LIVE_FRAMES_MAX = 12;
export const RAIL_LIVE_FRAMES_MAX = 4;
/** Artboards beyond the viewport by more than this fraction of it may unload. */
export const FRAME_UNLOAD_MARGIN = 0.5;
export const CAMERA_SCALE_MIN = 0.05;
export const CAMERA_SCALE_MAX = 4;
export const CAMERA_PAN_MAX = 1e6;
/** `scale *= exp(-deltaY * WHEEL_ZOOM_RATE)`. */
export const WHEEL_ZOOM_RATE = 0.005;
export const WALL_GAP = 96;
export const ARTBOARD_LABEL_HEIGHT = 28;
/** Viewport id of a page's Full-width view; comments made there record it as `Comment.viewport`. */
export const PAGE_FILL_VIEWPORT_ID = 'fill';

// ---- Bridge [§8.3] ----

/** `size` reports are throttled to one per this many ms. */
export const BRIDGE_SIZE_THROTTLE_MS = 100;
/** Anchors per `resolve-anchors` / `anchors` message. */
export const BRIDGE_ANCHORS_MAX = COMMENTS_MAX;
export const BRIDGE_TITLE_MAX = 200;
export const BRIDGE_URL_MAX = 2000;
export const BRIDGE_TAG_MAX = 64;
export const BRIDGE_ARTBOARD_ID_MAX = 100;
export const BRIDGE_NONCE_MAX = 64;
/** Coordinates and sizes outside ±this are rejected as malformed. */
export const BRIDGE_COORD_MAX = 1e7;

// ---- Chat / agent instructions [§10, §11], host caps F13/F15 ----

/** Host cap on chip text, prompt and compose text. */
export const HOST_TEXT_MAX = 16_000;
/** Host cap on `JSON.stringify(chip.data)`. */
export const HOST_ATTACH_DATA_MAX = 16_000;
export const HOST_ATTACH_ID_MAX = 128;
export const HOST_ATTACH_TITLE_MAX = 200;
export const HOST_ATTACH_URL_MAX = 2000;
/** `writeClipboard` text cap; Copy HTML is offered only up to this. */
export const HOST_CLIPBOARD_MAX = 32_000;
/** Host cap on a toast message. */
export const HOST_TOAST_MAX = 500;
/** `GuestMessageItem.text` cap (F17). */
export const HOST_MESSAGE_TEXT_MAX = 200_000;
/** Chip core text target and hard cap asserted in tests [§11]. */
export const CHIP_TEXT_TARGET = 5000;
export const CHIP_TEXT_HARD_MAX = 15_000;
/** Revision prompt cap [§11.4]. */
export const REVISION_TEXT_MAX = HOST_TEXT_MAX;
/** What a user may type in the ask bar. The service adds the folder, rules path and element lines, which must still fit `HOST_TEXT_MAX`. */
export const ASK_TEXT_MAX = 12_000;
/** Project sources listed in the chip core [§11.3]. */
export const CHIP_PROJECT_PATHS_MAX = 6;
/** Chip build budget, discovery included [§10.1]. */
export const CHIP_BUILD_BUDGET_MS = 3000;
/** Remote URLs listed in a revision or offline prompt, each at most this many characters. */
export const PROMPT_EXTERNAL_MAX = 20;
export const PROMPT_EXTERNAL_URL_MAX = 200;
/** Time budget for rendering screens to collect their remote URLs. */
export const PROMPT_EXTERNAL_SCAN_MS = 5000;

// ---- Agent discovery: guide, skill, snippet ----

export const GUIDE_TEXT_MAX = 8000;
/** The old Settings-installed `design-chamber` skill only; the builder skill uses SYSTEM_SKILL_TEXT_MAX (Phase 2.5 rev 3). */
export const SKILL_TEXT_MAX = 6000;
export const SKILL_DESCRIPTION_MAX = 1024;
export const AGENTS_SNIPPET_MAX = 1000;

// ---- Loose html files in the root ----

/** Names returned by `GET /designs` `loose.files`. */
export const LOOSE_LIST_MAX = 20;
/** Root html entries `stat`ed per listing; the rest are only counted. */
export const LOOSE_SCAN_MAX = 200;
export const LOOSE_IMPORT_MAX_BYTES = 20 * 1024 * 1024;
/** Bytes read from a loose file to find its `<title>`. */
export const LOOSE_TITLE_SCAN_BYTES = 65_536;

// ---- Project-rules discovery [§11.1] ----

export const DISCOVERY_DEPTH_MAX = 4;
export const DISCOVERY_ENTRIES_MAX = 3000;
export const DISCOVERY_TIME_MAX_MS = 1500;
export const DISCOVERY_SOURCES_MAX = 20;
/** CSS `@media` widths turned into viewport suggestions. */
export const DISCOVERY_BREAKPOINTS_MAX = 4;
/** Custom properties in one `:root{}` block that make a CSS file a token source. */
export const DISCOVERY_ROOT_VARS_MIN = 5;

// ---- Phase 1.5: SDK 2.7 (documentation/specs/phase-1-5-sdk-2-7.md §3.6) ----
// SDK limits (SERVICE_INSTRUCTIONS_MAX, MENTIONS_ITEMS_MAX, GUEST_BLOCK_*, ...) are imported from
// `@openchamber/sdk` where they are used, never copied here: this file stays import-free so the
// OpenCode plugin can inline it.

/** The design index refreshes this long after a change event (coalesced) [§3.1]. */
export const DESIGN_INDEX_REFRESH_MS = 300;
/** A turn event waits this long for a cold design index before falling back to a store walk [U4]. */
export const DESIGN_INDEX_TURN_WAIT_MS = 5000;
/** A mention search waits this long for a cold design index [U6]. */
export const MENTION_INDEX_WAIT_MS = 1500;
/** Characters of an `@` query kept [U6]. */
export const MENTION_QUERY_MAX = 200;
/** Turn events waiting for work; the oldest is dropped past this [U4]. */
export const TURN_EVENT_QUEUE_MAX = 64;
/** Sessions the activity tracker remembers [U4]. */
export const ACTIVITY_SESSIONS_MAX = 500;
/** A `working` session with no event this long reads as unknown [U4]. */
export const ACTIVITY_WORKING_EXPIRY_MS = 30 * 60_000;
/** A file landed less than this long ago: the agent is writing right now (build strip, Work Status). */
export const WRITING_WINDOW_MS = 15_000;
/** The `design_check` tool stops its child after this long [U3]. */
export const CHECK_TOOL_TIMEOUT_MS = 180_000;
/** SIGTERM, then SIGKILL after this long [U3]. */
export const CHECK_TOOL_KILL_GRACE_MS = 5000;
export const CHECK_TOOL_STDOUT_MAX_BYTES = 1_048_576;
export const CHECK_TOOL_STDERR_MAX_BYTES = 65_536;
/** Characters of the "could not run" sentence the tool answers with [U3]. */
export const CHECK_TOOL_ERROR_TEXT_MAX = 2000;
/** Screen ids one `design_check` call may name [U3]. */
export const CHECK_TOOL_SCREENS_MAX = 16;
/** Characters of `runtime.json` `execPath` [U3]. */
export const RUNTIME_PATH_MAX = 4096;
/** Rows in the Work Status section, and the most check reads per answer [U5]. */
export const STATUS_ROWS_MAX = 5;
/** Without a project, Work Status lists designs updated this recently [U5]. */
export const STATUS_RECENT_MS = 7 * 86_400_000;
/** The status frame refetches this long after the last change event [U5]. */
export const STATUS_REFETCH_DEBOUNCE_MS = 250;
/** How long the service may stay unreachable before "starting" becomes "isn’t responding" [U5]. */
export const STATUS_STARTING_GIVE_UP_MS = 10_000;
/** A cold design index is waited for this long; then Work Status answers an empty list, not an error [U5]. */
export const STATUS_INDEX_WAIT_MS = 1500;
/** One design's check state is read for this long; a slower read leaves that row without a check part [U5]. */
export const STATUS_CHECK_READ_MS = 1500;
/** How long Work Status trusts its list of whiteboards and data pages before reading it again. */
export const STATUS_ITEMS_TTL_MS = 2000;
/** Base64 text accepted into a thumbnail `data:` URL in a chat block [U7, U8]. */
export const THUMB_DATA_TEXT_MAX = 4_194_304;
/** A pending thumbnail in a chat block is asked again after these delays [U7, U8]. */
export const THUMB_RETRY_DELAYS_MS: readonly number[] = [2000, 5000, 10_000];
export const BLOCK_TITLE_MAX = 80;
export const BLOCK_SCREEN_TITLE_MAX = 40;
/** Screens a design card lists before "+N more" [U7]. */
export const BLOCK_SCREENS_SHOWN = 6;
export const DIRECTION_QUESTION_MAX = 200;
export const DIRECTION_LABEL_MAX = 80;
/** Options a direction pick needs, and allows [U8]. */
export const DIRECTION_OPTIONS_MIN = 2;
export const DIRECTION_OPTIONS_MAX = 4;

// ---- Phase 2: edit on the canvas (documentation/specs/phase-2-technical.md §10.3) ----

/** A hand-edit id as the service mints it (`e_…`), kept in `.chamber/edits.json`. */
export const EDIT_ID_PATTERN = /^e_[a-z0-9]{8,24}$/;
/** Characters of element text one hand edit may replace [§3.4]. */
export const TEXT_EDIT_MAX = 5000;
/** Characters of an element id the edit probe reports [§3.1]. */
export const EDIT_PROBE_ID_MAX = 200;
/** Elements the edit probe scans for same-text candidates before it stops counting [§3.1]. */
export const EDIT_PROBE_SCAN_MAX = 5000;
/** Hand edits within this window, with no other writer between, share one "Before your edits" version [§2.4]. */
export const USER_EDIT_COALESCE_MS = 60_000;
/** Undo records kept per design [§2.1]. */
export const USER_UNDO_KEEP = 10;
/** An undo record older than this is gone [§2.1]. */
export const USER_UNDO_TTL_MS = 30 * 60_000;
/** How long the edit notice with Undo stays [§2.7]. */
export const USER_EDIT_NOTICE_MS = 10_000;
/** Self-write entries remembered (least recently recorded dropped first) [§2.6]. */
export const SELF_WRITES_MAX = 1024;
/** `.chamber/edits.json` larger than this reads as empty [§2.1]. */
export const EDITS_FILE_MAX_BYTES = 262_144;
/** Hand-edit ledger entries kept; the rest are counted in `dropped` [§7.1]. */
export const HAND_EDITS_LEDGER_MAX = 30;
/** Characters of a quoted before/after/title in a ledger entry [§2.1]. */
export const HAND_EDIT_QUOTE_MAX = 80;
/** A `board` ledger entry's lists (whiteboard AD-20); what is over a cap folds into the entry's `...More` count. */
export const HAND_EDIT_ADDED_MAX = 20;
export const HAND_EDIT_TEXT_MAX = 5;
export const HAND_EDIT_DELETED_MAX = 10;
/** Characters of one rendered ledger line [§7.2]. */
export const HAND_EDIT_LINE_MAX = 240;
/** Characters of the whole hand-edit block in a message [§7.2]. */
export const HAND_EDITS_BLOCK_MAX = 1500;

/** Tweaks knobs per design [§4.1]. */
export const TWEAKS_MAX = 12;
export const TWEAK_LABEL_MAX = 40;
/** A CSS custom property name a knob may name. */
export const TWEAK_VAR_PATTERN = /^--[A-Za-z0-9_-]{1,64}$/;
/** A number knob's unit: lower-case letters or %, possibly empty. */
export const TWEAK_UNIT_PATTERN = /^[a-z%]{0,6}$/;
/** Absolute bound of a number knob's min and max. */
export const TWEAK_NUMBER_ABS_MAX = 1_000_000;
export const TWEAK_CHOICES_MIN = 2;
export const TWEAK_CHOICES_MAX = 6;
export const TWEAK_CHOICE_LABEL_MAX = 30;
/** A choice value: plain text that cannot break out of a CSS declaration (no `; { } < > \ *`). */
export const TWEAK_CHOICE_VALUE_PATTERN = /^[A-Za-z0-9 #%.,()+\-'"/]{1,80}$/;
/** A live preview value: the same plain shape, up to 100 characters (plus balanced quotes, §4.2). */
export const TOKEN_PREVIEW_VALUE_PATTERN = /^[A-Za-z0-9 #%.,()+\-'"/]{1,100}$/;
/** `tokens.css` larger than this is not editable [§4.2]. */
export const TOKENS_CSS_MAX_BYTES = 1_000_000;
/** Characters of a direction mark's name [§6.1]. */
export const DIRECTION_NAME_MAX = 40;
/** Characters of a flow mark's name (flow rows §1.3). */
export const FLOW_NAME_MAX = 40;
/** Steps in one flow row: fewer is a normal row, more and the rest show as normal rows (flow rows §1.3). */
export const FLOW_STEPS_MIN = 2;
/** Raised from 12 in Phase 4 (library and canvas §G); rows follow (decision R5). */
export const FLOW_STEPS_MAX = 20;
/**
 * Screens in one row group (row marks §1.3): fewer is a normal row, more and the rest show as
 * normal rows. Equal to the flow numbers by decision R5, separate so one can change alone. The
 * name length is `FLOW_NAME_MAX` (one parser for both marks).
 */
export const ROW_SCREENS_MIN = 2;
export const ROW_SCREENS_MAX = 20;
/** The largest `rowColumns` (screens per line on the page) a row group accepts (row marks §1.3, L1). */
export const ROW_COLUMNS_MAX = 12;

/** Saved page data per design, in UTF-16 code units of keys plus values (owner 19-7). */
export const PAGE_STATE_MAX_CHARS = 1_048_576;
/** `.chamber/page-state.json` larger than this reads as empty (room for JSON escaping) [§8.1]. */
export const PAGE_STATE_FILE_MAX_BYTES = 8_388_608;
/** Changes in one PATCH or one storage batch [§8.2, §8.3]. */
export const PAGE_STATE_CHANGES_MAX = 10_000;
/** At most one disk write per design per this many ms [§8.2]. */
export const PAGE_STATE_WRITE_MIN_MS = 1000;
/** At most one PATCH per surface per this many ms [§8.4]. */
export const PAGE_STATE_FLUSH_MS = 1000;
/** Characters of keys plus values in one storage batch (= PAGE_STATE_MAX_CHARS) [§8.3]. */
export const PAGE_STATE_BATCH_MAX_CHARS = PAGE_STATE_MAX_CHARS;
/** In-memory page-state cache across designs (least recently used dropped after a flush) [§8.2]. */
export const PAGE_STATE_CACHE_MAX_BYTES = 33_554_432;

// ---- Phase 2.5: design systems (documentation/specs/phase-2-5-technical.md §12) ----

/** A system folder name under `_systems`; the id is minted from the name and never renamed. */
export const SYSTEM_ID_PATTERN = SLUG_PATTERN;
export const SYSTEMS_MAX = 50;
export const SYSTEM_NAME_MAX = 60;
/** Token declarations read from a system's tokens.css; the rest are named, not read. */
export const SYSTEM_TOKENS_MAX = 2000;
export const SYSTEM_TOKEN_NAME_PATTERN = /^--[A-Za-z0-9_-]{1,60}$/;
/** Characters of one token value (the preview pattern already caps at 100). */
export const SYSTEM_TOKEN_VALUE_MAX = 100;
/** Type style, component, note, pattern and brand entry ids. */
export const SYSTEM_ENTRY_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const SYSTEM_COMPONENTS_MAX = 200;
export const SYSTEM_TYPE_STYLES_MAX = 60;
export const SYSTEM_NOTES_MAX = 50;
export const SYSTEM_OVERVIEW_MAX = 4000;
/** Characters of one note, pattern or brand body file. */
export const SYSTEM_NOTE_MAX = 20_000;
/** Characters of a usage note (token, type style, component, font, logo, pattern, brand). */
export const SYSTEM_USAGE_NOTE_MAX = 500;
export const SYSTEM_EXAMPLE_MAX = 20_000;
export const SYSTEM_JSON_MAX_BYTES = 1_048_576;
/**
 * Files and bytes across a system's assets/ and sources/. 400 since system-builder-depth Phase 2
 * (owner decision 6), so a full icon set fits; 1,000 files and 256 MiB since Phase 4 PR 5 (C9), so
 * video and PDF fit.
 */
export const SYSTEM_FILES_MAX = 1_000;
export const SYSTEM_BYTES_MAX = 256 * 1024 * 1024;
export const SYSTEM_FONT_MAX_BYTES = 5 * 1024 * 1024;
export const SYSTEM_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const SYSTEM_DOCUMENT_MAX_BYTES = 32 * 1024 * 1024;
/** A system's video file (Phase 4 PR 5, asset groups). */
export const SYSTEM_VIDEO_MAX_BYTES = 32 * 1024 * 1024;
/** Named asset groups in a system's `system.json` `assetGroups` (Phase 4 S1, §G). */
export const SYSTEM_ASSET_GROUPS_MAX = 24;
/** Characters of an asset group's name (S1: 1 to 40, unique ignoring case). */
export const SYSTEM_ASSET_GROUP_NAME_MAX = 40;
/** Named component groups in a system's `system.json` `componentGroups` (Phase 4 S4, §G); names follow the asset group rules. */
export const SYSTEM_COMPONENT_GROUPS_MAX = 24;
/**
 * Video bytes the specimen board plays (S1): videos are inlined into the board document (`RENDER_DOC_MAX_BYTES`), so
 * past this total a video shows a sentence instead of playing. One video at its 32 MB cap does not always fit: base64 makes
 * it about 43 MB, so with about 14 MB of fonts and logos the document passes 60 MB, and then the board is drawn once more
 * playing no video at all, each video card saying why (KI-134, `bundleBoard` in board-assemble.ts).
 */
export const SYSTEM_BOARD_VIDEO_BYTES_MAX = 32 * 1024 * 1024;
/** Disk-staged `media` uploads (system video, PDF and pictures, S1) open at once. */
export const MEDIA_STAGED_OPEN_MAX = 2;
/** Quiet period before a non-user system change bumps the revision (= VERSION_QUIET_MS). */
export const SYSTEM_QUIET_MS = 8000;
/** Whole-file undo text cap for a token edit; over it the edit stands with undoable: false. */
export const SYSTEM_UNDO_TEXT_MAX = 262_144;
export const SYSTEM_EDITS_FILE_MAX_BYTES = 1_048_576;
/** Base64 characters of one binary upload (28 000 000 chars = 21 MB decoded). */
export const BINARY_UPLOAD_TOTAL_MAX = 28_000_000;
export const BINARY_UPLOADS_OPEN_MAX = 2;

// ---- Phase 2.5: code scans and the design's copy ----

export const SCAN_ID_PATTERN = /^sc_[A-Za-z0-9_-]{16,40}$/;
export const SCAN_DEPTH_MAX = 8;
export const SCAN_ENTRIES_MAX = 20_000;
export const SCAN_TIME_MS = 10_000;
export const SCAN_FILE_MAX_BYTES = 1_000_000;
export const SCAN_CANDIDATES_MAX = 200;
export const SCANS_RUNNING_MAX = 2;
export const SCANS_KEPT_MAX = 4;
export const SCAN_TTL_MS = 10 * 60_000;
/** `<design>/system/COPY.json` larger than this reads as invalid. */
export const COPY_RECORD_MAX_BYTES = 65_536;
/** Characters of a `systemChoiceProblem.value` (the raw agent value, shown as text). */
export const SYSTEM_CHOICE_VALUE_MAX = 80;

// ---- Phase 2.5: folders (G1) ----

export const FOLDER_ID_PATTERN = /^f_[a-z0-9]{10}$/;
export const FOLDERS_MAX = 50;
export const FOLDER_NAME_MAX = 40;
export const FOLDER_DESIGNS_MAX = 2000;
/** Undo window for a soft-deleted folder. */
export const FOLDER_UNDO_MS = 60 * 60_000;

// ---- Phase 2.6: memberships, filing and discovery (§4.3) ----

/** Projects with manual members in the registry. */
export const PROJECT_ENTRIES_MAX = 100;
/** Changes per POST /memberships, and targets per chip filing. */
export const MEMBERSHIP_CHANGES_MAX = 64;
/** Slugs across one membership batch. */
export const MEMBERSHIP_SLUGS_TOTAL_MAX = 400;
/** Project targets in one chip filing. */
export const FILING_PROJECTS_MAX = 14;
/** Names per add/remove list of design.json folderRequest. */
export const FOLDER_REQUEST_NAMES_MAX = 10;
/** Existing-system candidates computed per scan. */
export const SYSTEM_CANDIDATES_MAX = 50;
/** Candidates travelling in ScanSummary. */
export const SYSTEM_CANDIDATES_SHOWN_MAX = 10;
/** Paths per kind in LocationView.read and sources.code.existing.read. */
export const LOCATION_READ_LIST_MAX = 20;
/** Token colours on a system tile plate. */
export const SYSTEM_SWATCHES_MAX = 6;

// ---- Phase 2.5: settings pins, board preview and entries ----

export const SYSTEM_PINS_MAX = 50;
/** `set-tokens` vars per message (the board preview; the page is the only sender). */
export const TOKEN_PREVIEW_VARS_MAX = 512;
/** A custom property name the board preview may set (a superset of TWEAK_VAR_PATTERN). */
export const TOKEN_PREVIEW_NAME_PATTERN = /^--[A-Za-z0-9_-]{1,80}$/;
/** Characters of one board entry key (`data-dc-entry`). */
export const BOARD_ENTRY_MAX = 120;
/** Characters of an ignored layout hint's value shown in `boardLayout.ignored` (one line, clipped). */
export const BOARD_LAYOUT_TEXT_MAX = 16;
/** Ignored layout hints kept in `boardLayout.ignored`; `ignoredCount` carries the true total. */
export const SYSTEM_LAYOUT_PROBLEMS_MAX = 20;

// ---- Visual system check (documentation/specs/system-board-layout-and-visual-check.md §B.3) ----

/** The board widths the check draws: a 1920px and a 1440px window with the side panel open (D7). */
export const SYSTEM_CHECK_BOARD_WIDTHS = [
  { id: 'wide', label: 'Wide board', width: 1526, height: 900 },
  { id: 'narrow', label: 'Narrow board', width: 1046, height: 900 },
] as const;
/**
 * Full-size board pictures per run, in pixels, split evenly between the widths: about 32 000px of board
 * at 1526px and 47 000px at 1046px, so a system the size of a full product (nexus: 25 000px) is pictured
 * whole. Tiles around entries with a finding are taken first; past the budget the overview carries on.
 */
export const SYSTEM_CHECK_TILE_PIXELS_MAX = 100_000_000;
/** Full-size tiles taken first around one entry with a finding (its top tiles). */
export const SYSTEM_CHECK_ENTRY_TILES_MAX = 2;
/** PNGs per system check run (overviews and full-size tiles), split evenly between the widths. */
export const SYSTEM_CHECK_PNGS_MAX = 120;
/** An area overview's height in pixels: the whole area, scaled to fit, within the scale bounds below. */
export const SYSTEM_CHECK_OVERVIEW_HEIGHT_MAX = 4000;
/** Overview scale bounds: never larger than half size; below a fifth an area's overview stops early. */
export const SYSTEM_CHECK_OVERVIEW_SCALE_MAX = 0.5;
export const SYSTEM_CHECK_OVERVIEW_SCALE_MIN = 0.2;
/** Share of one width's time after which only overviews and finding tiles are still captured. */
export const SYSTEM_CHECK_OPTIONAL_TILES_TIME_SHARE = 0.6;
/** One board width's render budget. */
export const SYSTEM_CHECK_BOARD_TIMEOUT_MS = 45_000;
/** The whole system render's budget; the tool kills at CHECK_TOOL_TIMEOUT_MS (180s). */
export const SYSTEM_CHECK_RENDER_BUDGET_MS = 110_000;
/** Entries the board probe measures; the rest raise `system-board-partial`. */
export const SYSTEM_BOARD_ITEMS_MEASURED_MAX = 1000;
/** Text nodes scanned per entry for `textOut`. */
export const SYSTEM_BOARD_TEXT_NODES_PER_ITEM = 50;
/** Shadow elements scanned per preview. */
export const SYSTEM_BOARD_PREVIEW_ELEMENTS_MAX = 400;
/** Findings kept per board code (after dedupe across widths). */
export const SYSTEM_BOARD_FINDINGS_PER_CODE = 20;

// ---- Phase 2.5 S8: building systems with the agent ----

export const SYSTEM_BUILD_TICKET_PATTERN = /^sb_[a-z0-9]{12}$/;
export const SYSTEM_BUILDS_MAX = 20;
export const SYSTEM_BUILD_TTL_MS = 7 * 86_400_000;
export const SYSTEM_BUILD_JSON_MAX_BYTES = 65_536;
export const SYSTEM_BUILD_CALLS_MAX = 20;
/** Characters of a `buildProblem.value` (the raw agent value, shown as text; §2.5). */
export const BUILD_PROBLEM_VALUE_MAX = 80;
/** A repo-relative path: up to 5 segments, each 1..64 chars, no dot-only segment. */
export const REPO_REL_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}(\/[A-Za-z0-9_][A-Za-z0-9._-]{0,63}){0,4}$/;
export const SYSTEM_PATTERNS_MAX = 100;
export const SYSTEM_BRAND_MAX = 100;

// ---- System builder depth (documentation/specs/system-builder-depth.md §4.3, §4.5) ----

/** Colour pairs per system, declared and automatic together. */
export const SYSTEM_PAIRS_MAX = 60;
/** Size names per component (as variants and states, which take 20). */
export const SYSTEM_COMPONENT_SIZES_MAX = 10;
/** `outOfScope` topic ids per system (more than the checklist has, so a full list always fits). */
export const SYSTEM_OUT_OF_SCOPE_MAX = 40;
/** One shipped reference doc of the builder skill, and all of them together, in characters (T3's build). */
export const SYSTEM_REFERENCE_DOC_MAX = 12_000;
export const SYSTEM_REFERENCE_TOTAL_MAX = 80_000;
/** Checklist topic ids a `system-coverage-gap` finding names in its detail. */
export const SYSTEM_GAP_TOPICS_SHOWN = 8;
/** Example labels (`data-dc-variant|size|state`) read per example file, and characters of one value. */
export const SYSTEM_EXAMPLE_LABELS_MAX = 500;
export const SYSTEM_EXAMPLE_LABEL_VALUE_MAX = 40;

// ---- System builder depth Phase 2, Wave 0 (documentation/specs/system-builder-depth.md §13 T10 to T12) ----

/** A motion duration token's value range, in milliseconds (`ms` or `s`; T10a). */
export const SYSTEM_MOTION_DURATION_MAX_MS = 10_000;
/** `steps(n)` easings take n from 1 to this (T10a). */
export const SYSTEM_MOTION_STEPS_MAX = 100;
/** Entries of `system.json` `icons` (owner decision 6; T11). */
export const SYSTEM_ICONS_MAX = 150;
/** Entries of `system.json` `screens` (T12a). */
export const SYSTEM_SCREENS_MAX = 24;
/** Characters of one `screens/<id>.html` (T12a). */
export const SYSTEM_SCREEN_MAX = 60_000;
/**
 * The screen pass's share of `SYSTEM_CHECK_RENDER_BUDGET_MS` when a system has screens (T12b, §16): the
 * board passes keep the other 70 s, so the run stays under the check tool's 180 s kill.
 */
export const SYSTEM_CHECK_SCREENS_BUDGET_MS = 40_000;

// ---- end System builder depth Phase 2 ----

// ---- System builder depth Phase 3, Wave 0 (documentation/specs/system-builder-depth.md §13 T16 to T20) ----

/** Forced-state pictures (`<component>-<state>@wide.png`) per check run; then one `system-board-partial` note (T16). */
export const SYSTEM_STATE_SHOTS_MAX = 60;
/** Frames per motion strip: 0, 1/3, 2/3 and the end (T17). */
export const SYSTEM_MOTION_FRAMES = 4;
/** Motion strips (`<entry>-motion@wide.png`) per check run (T17). */
export const SYSTEM_MOTION_SHOTS_MAX = 24;
/** Compare sheets (`compare-<id>@<viewport>.png`) per check run (T18). */
export const SYSTEM_COMPARE_SHEETS_MAX = 24;
/** Board comments per system (T20). */
export const SYSTEM_COMMENTS_MAX = 200;
/** `_systems/<id>/.chamber/comments.json`, in bytes (T20). */
export const SYSTEM_COMMENTS_FILE_MAX_BYTES = 1_048_576;

// ---- end System builder depth Phase 3 ----
/** The staged living page, in UTF-8 bytes (encoded assets included). */
export const LIVING_PAGE_MAX_BYTES = 20 * 1024 * 1024;
/** One font or logo embedded into the living page. */
export const LIVING_PAGE_ASSET_MAX_BYTES = 4 * 1024 * 1024;
export const LIVING_PAGE_OMITTED_MAX = 50;
/** rev 3: PNG examples (S8's 1 is superseded); rev 4 (value 3): markdown bodies; value 4: board layout runs and tables, the 90ch measure; value 5: pattern and brand examples, colour pairs; value 6: motion specimens, the tinted icon grid, screen pictures; value 7: a body that opens with its own title no longer shows it twice (KI-36). */
export const LIVING_PAGE_GENERATOR_VERSION = 7;
/**
 * The example pictures' own generator: their inputs (example HTML, tokens, fonts) did not change with
 * markdown, so the PNG cache survives a page-generator bump. The cache key is the picture's content
 * only, never an entry id, so pattern and brand examples sharing it left this at 2 (system-builder-depth §4.4).
 */
export const LIVING_EXAMPLE_GENERATOR_VERSION = 2;
export const LIVING_PAGE_MARK_NAME = 'dc-living-page';
/** `.chamber/scan.json`, the build scan's certain values for the agent. */
export const SCAN_JSON_MAX_BYTES = 2 * 1024 * 1024;
export const SNAPSHOT_SKIPPED_MAX = 50;
export const CODE_DRIFT_NAMES_MAX = 20;
/** The rail build chip polls GET /system-builds/:ticket this often while visible. */
export const SYSTEM_BUILD_POLL_MS = 3000;
/** Header budget of the ticket's builder-rules file, on top of SYSTEM_SKILL_TEXT_MAX (§2.12). */
export const SYSTEM_BUILD_HEADER_MAX = 1000;

// ---- Phase 2.5 rev 3: the builder skill, proposals, SystemAsk, PNG examples ----

/** The design-system-builder skill text; the ticket file adds SYSTEM_BUILD_HEADER_MAX. */
export const SYSTEM_SKILL_TEXT_MAX = 24_000;
/** SP-3 fallback only: both skills merged into one file when the host refuses two. */
export const SKILL_TEXT_MAX_MERGED = 48_000;
export const SYSTEM_PROPOSAL_ID_PATTERN = /^p_[a-z0-9]{8,16}$/;
export const SYSTEM_PROPOSAL_MAX_BYTES = 524_288;
export const SYSTEM_PROPOSAL_FILES_MAX = 200;
/** Patch characters per file, and across the whole proposal. */
export const SYSTEM_PROPOSAL_PATCH_MAX = 20_000;
export const SYSTEM_PROPOSAL_PATCHES_MAX = 400_000;
export const SYSTEM_PROPOSALS_KEPT = 50;
/** A proposal file path: REPO_REL_PATTERN with up to 8 segments. */
export const REPO_PATH_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}(\/[A-Za-z0-9_][A-Za-z0-9._-]{0,63}){0,7}$/;
/** Undo window for a stopped build (in memory; a restart forgets it). */
export const SYSTEM_STOP_UNDO_MS = 600_000;
export const SYSTEM_STOP_UNDO_PATTERN = /^su_[a-z0-9]{12}$/;
/** The SystemAsk block refetches its route this often while visible and unanswered. */
export const SYSTEM_ASK_POLL_MS = 5000;
/** Round-two calls the block shows; each why ≤ SYSTEM_ASK_WHY_MAX, proposed ≤ SYSTEM_ASK_PROPOSED_MAX. */
export const SYSTEM_ASK_CALLS_MAX = 8;
export const SYSTEM_ASK_WHY_MAX = 300;
export const SYSTEM_ASK_PROPOSED_MAX = 200;
/** The skill waits this long after an apply for the staged page's forApplied before asking. */
export const LIVING_PAGE_FORAPPLIED_WAIT_MS = 30_000;
/** Example PNG shots: CSS px width, device scale, clamped content height. */
export const LIVING_EXAMPLE_WIDTH = 720;
export const LIVING_EXAMPLE_SCALE = 2;
export const LIVING_EXAMPLE_HEIGHT_MAX = 1200;
export const LIVING_EXAMPLE_PNG_MAX_BYTES = 1_048_576;
export const LIVING_EXAMPLE_TIMEOUT_MS = 5000;
export const LIVING_EXAMPLES_BUDGET_MS = 60_000;
export const LIVING_EXAMPLES_CACHE_MAX = 800;
/** Secret-shape hits recorded per page (kind and entry key, never the value). */
export const SECRET_SHAPES_MAX = 10;

// ---- Native extras on OpenChamber 2.8 (documentation/specs/native-extras.md §5.1) ----
// SERVICE_MARKS_MAX and SERVICE_MARK_TEXT_MAX are the SDK's: import them from `@openchamber/sdk`.

/** A session record's `tool.name`, after trimming (§1.2). */
export const SESSION_TOOL_NAME_MAX = 128;
/** A session record's `tool.target`, after control characters are stripped and it is trimmed (§1.2). */
export const SESSION_TOOL_TARGET_MAX = 1024;
/** A strip or Work Status change that differs only in the tool repaints at most this often (trailing). */
export const TOOL_REPAINT_MS = 1000;
/** `POST /pages/from-file`: `path` and `directory`, in characters (§3.3). */
export const FILE_PAGE_PATH_MAX = 4096;
/** The local files copied with a page from a Files row, entry excluded (§3.3 step 7). */
export const FILE_PAGE_COPY_MAX_BYTES = 50 * 1024 * 1024;
/** A copy still running after this stops, trashes the half-made design and answers 413 (§3.5). */
export const FILE_PAGE_COPY_BUDGET_MS = 12_000;
/** Pages scanned, newest first, for a copy of the same file with the same bytes (§3.3 step 6). */
export const FILE_PAGE_DEDUPE_SCAN_MAX = 50;
/** Sidebar mark changes sent a minute; under the host's SERVICE_MARK_RATE_MAX (§4.2). */
export const MARKS_RATE_PER_MIN = 50;
/** At most one marks reconcile this often, never two in flight (§4.2). */
export const MARKS_DEBOUNCE_MS = 2000;
/** One design's check read for its mark loses after this; the last count is kept (§4.2). */
export const MARK_CHECK_READ_MS = 5000;
/** A design's check count is recomputed only after it has been quiet this long (§4.2). */
export const MARK_SETTLE_MS = 5000;
/** No `GET /changes` for this long puts the service in quiet mode (§4.3). */
export const QUIET_AFTER_MS = 600_000;
/** The watcher's backstop poll in quiet mode (§4.3); WATCH_POLL_MS while active. */
export const WATCH_POLL_QUIET_MS = 60_000;

// ---- Phase 3: ways out (documentation/specs/phase-3-technical.md §6) ----

/** One exported picture: a side in output px, and its pixels (AD-3). At 2x a full-length screen stops at 8,192 CSS px. */
export const EXPORT_PICTURE_SIDE_MAX = 16_384;
export const EXPORT_PICTURE_PIXELS_MAX = 64_000_000;
/** Device px per captured strip; memory holds one strip, not the picture (AD-2). */
export const EXPORT_STRIP_DEVICE_PX = 2048;
/** Artboards one job renders (40 screens × 8 viewports; a canvas of more is exported by wall, or refused with a sentence). */
export const EXPORT_ARTBOARDS_MAX = 320;
/** One artboard's render, and one whole job; at the budget the job ends with what is done (AD-1). */
export const EXPORT_ARTBOARD_TIMEOUT_MS = 20_000;
export const EXPORT_JOB_BUDGET_MS = 600_000;
/** One output file; estimated before work and counted while writing (AD-3). */
export const EXPORT_FILE_BYTES_MAX = 500 * 1024 * 1024;
/** Jobs waiting behind the running one (AD-1). */
export const EXPORT_JOBS_QUEUED_MAX = 8;
/** A finished job stays in `GET /export-jobs` this long, so a reopened viewer shows its notice. */
export const EXPORT_JOBS_KEPT_MS = 600_000;
/** The guest polls a running job this often. */
export const EXPORT_POLL_MS = 750;
/** An export job id (§11). */
export const EXPORT_JOB_ID_PATTERN = /^j_[A-Za-z0-9_-]{8,40}$/;
/** The whole-wall picture (AD-4): scale ≤ 1, chosen to fit. */
export const WALL_EXPORT_SIDE_MAX = 16_384;
export const WALL_EXPORT_PIXELS_MAX = 64_000_000;
/** A PDF page side in points (PDF 1.x viewers), and the CSS px length a PDF page is cut at (AD-3). */
export const PDF_PAGE_PT_MAX = 14_400;
export const PDF_PAGE_CSS_PX_MAX = 16_384;
/** Pages in one PDF (WP-C4): a print size makes one page per printed page, so the total is bounded before a page is added. */
export const PDF_PAGES_MAX = 4_000;
/** `/Link` annotations per PDF page (B14-1). */
export const PDF_LINKS_PER_PAGE_MAX = 500;
/** Slides per deck (40 screens × Current + up to 3 directions). */
export const PPTX_SLIDES_MAX = 160;
/** Slide size in EMU: the long side (13.333 in, PowerPoint's 16:9 width), and the format's minimum side (AD-6). */
export const PPTX_SLIDE_LONG_EMU = 12_192_000;
export const PPTX_SLIDE_EMU_MIN = 914_400;
/** Slide title and speaker notes, in characters after `xmlText`. */
export const PPTX_TITLE_MAX = 200;
export const PPTX_NOTES_MAX = 4_000;
/** The export probe's answer after `sanitizeExportProbe` (AD-7). */
export const EXPORT_PROBE_LINKS_MAX = 500;
export const EXPORT_PROBE_COPY_ENTRIES_MAX = 2_000;
export const EXPORT_PROBE_COPY_CHARS_MAX = 20_000;
export const EXPORT_PROBE_ANCHORS_MAX = 200;
/** A design's `references/` folder (AD-15): files, total bytes, and bytes per picture and per document. */
export const REFERENCES_FILES_MAX = 50;
export const REFERENCES_BYTES_MAX = 100 * 1024 * 1024;
export const REFERENCE_PICTURE_BYTES_MAX = 10 * 1024 * 1024;
export const REFERENCE_DOCUMENT_BYTES_MAX = 20 * 1024 * 1024;
/** A reference's name (after cleaning, before the suffix) and its note, in characters. */
export const REFERENCE_NAME_MAX = 120;
export const REFERENCE_NOTE_MAX = 500;
/** Folder entries read for the drawer's list. */
export const REFERENCES_SCAN_MAX = 2_000;
/** Pictures previewed as a data URL up to this size; a PDF's pages are counted up to the next. */
export const REFERENCE_PREVIEW_BYTES_MAX = 2 * 1024 * 1024;
export const REFERENCE_PDF_COUNT_BYTES_MAX = 4 * 1024 * 1024;
/** The references block in front of a message, in characters (dropped last before comments). */
export const REFERENCES_BLOCK_MAX = 1_500;
/** Ledger entries kept in `.chamber/references.json`. */
export const REFERENCES_LEDGER_MAX = 100;
/** A removed reference can be put back this long (in memory). */
export const REFERENCE_UNDO_MS = 30_000;
/** URL capture (AD-17): the address, the job, main-frame redirects, the default width, the length and the sizes (B17-2). */
export const CAPTURE_URL_MAX = 2_000;
export const CAPTURE_TIMEOUT_MS = 20_000;
export const CAPTURE_REDIRECTS_MAX = 5;
export const CAPTURE_WIDTH = 1280;
export const CAPTURE_HEIGHT_MAX = 16_384;
export const CAPTURE_SIZES_MAX = 8;
/** The egress proxy: bytes in, open connections, and an idle socket's life. */
export const CAPTURE_BYTES_IN_MAX = 50 * 1024 * 1024;
export const CAPTURE_CONNECTIONS_MAX = 64;
export const CAPTURE_SOCKET_IDLE_MS = 10_000;
/** The handoff prompt; equals the SDK's GUEST_ATTACH_TEXT_MAX (a test asserts it). */
export const HANDOFF_PROMPT_MAX = 16_000;
/** File hashes kept in `.chamber/handoff.json` (B16-1). */
export const HANDOFF_FILE_HASHES_MAX = 2_000;
/** Token map rows in HANDOFF.md (B16-2). */
export const HANDOFF_TOKEN_MAP_ROWS_MAX = 500;
/** The handoff bundle and its ZIP. */
export const HANDOFF_BUNDLE_BYTES_MAX = 500 * 1024 * 1024;
/** One example design shipped beside the skill (AD-18), all its files together. */
export const EXAMPLE_BYTES_MAX = 150 * 1024;
/** Present (AD-10): the page bar hides after this idle time; a swipe's least distance and longest time. */
export const PRESENT_BAR_IDLE_MS = 2_000;
export const PRESENT_SWIPE_MIN_PX = 48;
export const PRESENT_SWIPE_MAX_MS = 600;
/** The bridge posts `activity` at most this often in present mode. */
export const PRESENT_ACTIVITY_THROTTLE_MS = 250;
/** A typed screen number clears after this. */
export const PRESENT_DIGITS_MS = 1_500;

// ---- Phase 4: library and canvas (documentation/specs/phase-4-library-and-canvas-technical.md §G) ----
// Not here yet, by the build plan (documentation/specs/phase-4-build-plan.md): `INSPECT_PROPS` lands
// with the properties panel's property list (WP-C5a). `SCREENS_MAX` (120, C7) and the design-system
// file limits (C9) were raised in T0-5.

/** A new type's id in `artifact.json` (§A.2). */
export const ARTIFACT_TYPE_PATTERN = /^[a-z][a-z0-9-]{1,23}$/;
/** `artifact.json`, `.chamber/artifact-state.json`, one typed comment anchor, and a type's summary read. */
export const ARTIFACT_JSON_MAX_BYTES = 65_536;
export const ARTIFACT_STATE_MAX_BYTES = 1_048_576;
export const ARTIFACT_ANCHOR_MAX_BYTES = 4_096;
export const ARTIFACT_SUMMARY_READ_BYTES = 1_048_576;
/** Entries kept in the library's Opened list (view state). */
export const OPENED_MAX = 1_000;
/** Screens shown on one wall; past it a screen is not shown there (`wall-full`). */
export const SCREENS_PER_WALL_MAX = 40;
/** Walls per canvas, and a wall name's length (flow-name character rules). */
export const WALLS_MAX = 20;
export const WALL_NAME_MAX = FLOW_NAME_MAX;
/** Everything placed on all walls of one canvas: artboards, notes, stickies, sections, arrows, link cards. */
export const BOARDS_MAX = 3_000;
/** Notes the agent may put in design.json, and link cards in layout.json. */
export const AGENT_NOTES_MAX = 200;
export const LINK_CARDS_MAX = 50;
/** Text lengths of a note, a sticky, a section title and an arrow label. */
export const NOTE_TEXT_MAX = 2_000;
export const STICKY_TEXT_MAX = 500;
export const SECTION_TITLE_MAX = 120;
export const ARROW_LABEL_MAX = 120;
/** Board groups and element locks in layout.json. */
export const BOARD_GROUPS_MAX = 200;
export const ELEMENT_LOCKS_MAX = 500;
/** layout.json on disk. */
export const LAYOUT_JSON_MAX_BYTES = 2 * 1024 * 1024;
/** Every placed coordinate stays within this many px of the origin, each way. */
export const WORLD_HALF = 100_000;
/** px between an agent note placed `above` a screen and that screen's board. */
export const NOTE_ABOVE_GAP = 24;
/** Alt+arrow nudges within this time become one layout write. */
export const NUDGE_COMMIT_MS = 400;
/** A responsive board's width range, and how close to a design width it snaps. */
export const RESPONSIVE_WIDTH_MIN = 320;
export const RESPONSIVE_WIDTH_MAX = 1_920;
export const RESPONSIVE_SNAP_PX = 12;
/** Pages of a print size drawn on the wall (and pictured by the check). */
export const PRINT_WALL_PAGES_MAX = 20;
/** Pages of one print artboard a PDF export makes (WP-C4): each is one strip capture, inside the artboard's 20 s. */
export const PRINT_EXPORT_PAGES_MAX = 40;
/** Steps of an `ElementTarget` path from `<body>`, its class attribute and its text head (AD-H1). */
export const ELEMENT_DEPTH_MAX = 64;
export const ELEMENT_CLASS_MAX = 200;
export const ELEMENT_TEXT_HEAD_MAX = 80;
/** What an `inspect-result` may carry. */
export const INSPECT_RULES_MAX = 50;
export const INSPECT_RULE_TEXT_MAX = 2_000;
export const INSPECT_MESSAGE_MAX_BYTES = 65_536;
/** Computed properties one `inspect-result` lists (the panel's list is about 45), each value, and the own `style` text (AD-H3). */
export const INSPECT_COMPUTED_MAX = 64;
export const INSPECT_VALUE_MAX = 200;
export const INSPECT_OWN_STYLE_MAX = 4_000;
/** A matched rule's selector text, and the most a rule's `matches` count says. */
export const INSPECT_SELECTOR_MAX = 300;
export const INSPECT_MATCHES_MAX = 999;
/** Declarations one `preview-style` message sets (J.1). */
export const PREVIEW_STYLE_DECLS_MAX = 50;
/** A CSS property name a bridge message may carry: a standard name or a custom property. */
export const CSS_PROPERTY_PATTERN = /^(?:--[A-Za-z0-9_-]{1,62}|-?[a-z][a-z0-9-]{0,62})$/;
/** Elements listed in the Layers panel. */
export const LAYERS_NODES_MAX = 5_000;
/** Hand styling: one CSS value, the declarations in one edit, and the Code panel's text. */
export const CSS_VALUE_MAX = 2_000;
export const CSS_DECLARATIONS_MAX = 200;
export const CSS_EDIT_TEXT_MAX = 20_000;
/** Matches one find counts. */
export const FIND_MATCHES_MAX = 2_000;
/** Media a user puts into a design: a picture, a video, all media together, and the picture bounds. */
export const DESIGN_PICTURE_BYTES_MAX = 10 * 1024 * 1024;
export const DESIGN_VIDEO_BYTES_MAX = 32 * 1024 * 1024;
export const DESIGN_MEDIA_BYTES_MAX = 200 * 1024 * 1024;
export const MEDIA_PIXELS_MAX = 64_000_000;
export const MEDIA_SIDE_MAX = 16_384;
/** Review updates: rows listed, and designs updated in one batch. */
export const REVIEW_UPDATES_ROWS = 60;
export const REVIEW_UPDATES_APPLY_MAX = 200;
/**
 * `dist/panel/main.js` in bytes (build plan C11). A drift alarm, not a host limit: raised only by the
 * main agent with the measured size in the PR text. Measured 2,636,208 bytes with the whiteboard
 * work and the borrowed features merged so far on 0.10.3; the cap is that plus 10%, rounded up to the next 10,000.
 */
export const PANEL_BUNDLE_MAX_BYTES = 2_900_000;

// ---- end Phase 4: library and canvas ----

// ---- Agent look (documentation/specs/phase-4-agent-playbook.md C.3) ----

/** Targets in one `dc look` call, and pictures it answers across all of them. */
export const LOOK_TARGETS_MAX = 4;
export const LOOK_PICTURES_MAX = 12;
/** A picture's longest side; above it a model downscales, so a look tiles instead. */
export const LOOK_SIDE_MAX = 1_600;
/** Below half size text stops being readable: split rather than shrink. */
export const LOOK_SCALE_MIN = 0.5;
/** Tiles per target. */
export const LOOK_TILES_MAX = 6;
/** Animation frames per target, each at 0 to `LOOK_FRAME_AT_MAX_MS`. */
export const LOOK_FRAMES_MAX = 6;
export const LOOK_FRAME_AT_MAX_MS = 10_000;
/** A selector a look names (the check's own cap). */
export const LOOK_SELECTOR_MAX = CHECK_SELECTOR_MAX;
/** One look run, under the tool's `CHECK_TOOL_TIMEOUT_MS`. */
export const LOOK_RUN_BUDGET_MS = 60_000;
/** Look runs kept; older ones are pruned after `CHECK_RUN_KEEP_MS`. */
export const LOOK_RUNS_KEPT = 3;

// ---- end Agent look ----

// ---- Phase 4: whiteboard (documentation/specs/phase-4-whiteboard-technical.md §7) ----
// Every cap is checked before anything is allocated for it; board units are the board's own coordinates.

/** The board file inside a whiteboard folder, and the schema it declares (AD-4). */
export const BOARD_FILE = 'board.json';
/** What the user draws over a canvas's screens, in the board file's own format (src/shared/drawings.ts). */
export const DRAWINGS_FILE = 'drawings.json';
export const BOARD_SCHEMA = 'design-chamber/board@1';
/** `board.json` on disk; a larger file is refused before it is parsed. */
export const BOARD_FILE_BYTES_MAX = 5 * 1024 * 1024;
/** Items, topics, connectors and strokes together, across every board page. */
export const BOARD_ITEMS_MAX = 3_000;
/** Board pages, and how deep a page may nest under another. */
export const BOARD_PAGES_MAX = 50;
export const BOARD_PAGE_DEPTH_MAX = 3;
/** Sections inside sections, and groups inside groups (through `in` chains). */
export const BOARD_SECTION_DEPTH_MAX = 3;
export const BOARD_GROUP_DEPTH_MAX = 8;
/** Page, item and topic ids, unique across the whole board. */
export const BOARD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** The per-surface writer id a patch and its change event carry (AD-9). */
export const BOARD_WRITER_ID_PATTERN = /^w_[A-Za-z0-9]{8,24}$/;
/** A board page or section title. */
export const BOARD_TITLE_MAX = 200;
/** Characters of one item's text, and runs in one rich text. */
export const BOARD_TEXT_MAX = 10_000;
export const BOARD_RUNS_MAX = 2_000;
/** Every coordinate stays within this many board units of the origin, each way. */
export const BOARD_COORD_MAX = 1_000_000;
/** A connector's `lane`: how many steps further out than usual its elbow passes the shapes it goes round. */
export const BOARD_LANE_MAX = 7;
/** An item's width and height. */
export const BOARD_ITEM_SIDE_MAX = 200_000;
export const BOARD_ITEM_SIDE_MIN = 1;
/** A numeric text size, in board units. */
export const BOARD_TEXT_SIZE_MIN = 8;
export const BOARD_TEXT_SIZE_MAX = 400;
/** Tables (W2). */
export const BOARD_TABLE_ROWS_MAX = 200;
export const BOARD_TABLE_COLS_MAX = 30;
export const BOARD_TABLE_CELLS_MAX = 5_000;
export const BOARD_TABLE_CELL_CHARS_MAX = 1_000;
/** Mind maps (W4): topics in one map and its depth; topics count towards `BOARD_ITEMS_MAX`. */
export const BOARD_MAP_TOPICS_MAX = 500;
export const BOARD_MAP_DEPTH_MAX = 32;
/** Points in one pen stroke (W3). */
export const BOARD_STROKE_POINTS_MAX = 5_000;
/** Vector illustrations (W7). */
export const BOARD_ILLUSTRATION_LAYERS_MAX = 30;
export const BOARD_ILLUSTRATION_LAYER_BYTES_MAX = 200 * 1024;
export const BOARD_ILLUSTRATION_PATHS_MAX = 2_000;
/** Commands in one path's data. */
export const BOARD_VECTOR_COMMANDS_MAX = 20_000;
/** Media (W2, AD-11): one picture, its pixels, an animated picture's pixels per frame, an SVG picture. */
export const BOARD_PICTURE_BYTES_MAX = 20 * 1024 * 1024;
export const BOARD_PICTURE_PIXELS_MAX = 50_000_000;
export const BOARD_ANIMATED_PIXELS_MAX = 8_000_000;
export const BOARD_SVG_PICTURE_BYTES_MAX = 5 * 1024 * 1024;
/** One video and its length in seconds. */
export const BOARD_VIDEO_BYTES_MAX = 100 * 1024 * 1024;
export const BOARD_VIDEO_SECONDS_MAX = 600;
/** All media in one board's `assets/`. */
export const BOARD_MEDIA_BYTES_MAX = 250 * 1024 * 1024;
export const BOARD_MEDIA_FILES_MAX = 800;
/** Media copied into one snapshot when the disk can neither clone nor hard-link; past it, by reference only. */
export const BOARD_SNAPSHOT_MEDIA_COPY_MAX = 100 * 1024 * 1024;
/** Media at least this large is cloned or linked into versions, not copied (AD-11). */
export const MEDIA_LINK_MIN_BYTES = 256 * 1024;
/** Videos playing at once (AD-12), on a desktop and on a phone. */
export const BOARD_VIDEOS_PLAYING_MAX = 4;
export const BOARD_VIDEOS_PLAYING_PHONE_MAX = 2;
/** The guest's media memory budget, least recently used released first. */
export const BOARD_GUEST_MEDIA_BYTES_MAX = 512 * 1024 * 1024;
export const BOARD_GUEST_MEDIA_PHONE_BYTES_MAX = 192 * 1024 * 1024;
/** Agent embeds (W8): running at once, the watchdog's ping and hang times, and the board summary an embed may read. */
export const BOARD_EMBEDS_RUNNING_MAX = 3;
export const BOARD_EMBED_PING_MS = 2_000;
export const BOARD_EMBED_HANG_MS = 6_000;
export const BOARD_EMBED_SUMMARY_ITEMS_MAX = 500;
/** Undo steps kept at least, and the most kept before pruning (AD-10). */
export const BOARD_UNDO_STEPS = 200;
export const BOARD_UNDO_KEEP = 300;
/** The save loop (AD-7): a save starts this long after the last change, and at most this long after the first. */
export const BOARD_SAVE_DEBOUNCE_MS = 800;
export const BOARD_SAVE_MAX_WAIT_MS = 3_000;
/** Rebase and save again at most this many times in a row (AD-8). */
export const BOARD_REBASE_ATTEMPTS = 5;
/** A board.json that fails to parse this soon after a change is taken as still being written (AD-9). */
export const BOARD_WRITING_GRACE_MS = 1_500;
/** Operations in one patch, and the ops text sent inline (longer goes through a text upload). */
export const BOARD_PATCH_OPS_MAX = 5_000;
export const BOARD_PATCH_INLINE_CHARS_MAX = 60_000;
/** A patch's (slug, writer, seq) answer is remembered this long, so a retry gets the same answer. */
export const BOARD_PATCH_MEMO_MS = 600_000;
/** `GET /whiteboards/:slug/board` answers the text inline up to this size, else a chunk key. */
export const BOARD_READ_INLINE_BYTES_MAX = 1_000_000;
/** Pending operations mirrored to host storage; over it they stay in memory only. */
export const BOARD_DRAFT_BYTES_MAX = 256 * 1024;
/** Items one copy may carry. */
export const BOARD_CLIPBOARD_ITEMS_MAX = 3_000;
/** Media upload ids (AD-12). */
export const MEDIA_UPLOAD_ID_PATTERN = /^mu_[A-Za-z0-9_-]{16,40}$/;
/**
 * Bytes per media upload chunk. The spec's 45,000 encodes to 60,002 characters as a JSON string, over
 * `UPLOAD_CHUNK_MAX_CHARS`; 44,997 (a multiple of 3, as `BASE64_CHUNK_BYTES`) encodes to 59,998.
 */
export const MEDIA_UPLOAD_CHUNK_BYTES = 44_997;
/** Chunks in flight per upload, and media uploads open at once. */
export const MEDIA_UPLOAD_PARALLEL = 4;
export const MEDIA_UPLOADS_OPEN_MAX = 4;
/** A staged upload left this long is swept. */
export const MEDIA_UPLOAD_TTL_MS = 30 * 60_000;
/** One media read answer, before base64. */
export const MEDIA_READ_CHUNK_BYTES = 4 * 1024 * 1024;
/** A video poster the guest sends (WebP). */
export const BOARD_POSTER_BYTES_MAX = 512 * 1024;
/** Picture preview widths the service caches. */
export const BOARD_PREVIEW_SIZES: readonly number[] = Object.freeze([512, 2048]);
/** One check picture's longest side and pixels (AD-26); larger regions are tiled. */
export const BOARD_CHECK_PICTURE_SIDE_MAX = 4_096;
export const BOARD_CHECK_PICTURE_PIXELS_MAX = 16_000_000;
/** Section detail pictures per board page. */
export const BOARD_CHECK_SECTION_PICTURES_MAX = 12;
/** An item further than this from its page's content is reported as far away. */
export const BOARD_FAR_UNITS = 40_000;
/** A page with more items than this gets detail pictures (the readable floor and tile side are `LOOK_SCALE_MIN` and `LOOK_SIDE_MAX`). */
export const BOARD_CHECK_DETAIL_ITEMS = 150;
/** Loose areas pictured per page, tiles per region, and the margin around a looked-at item. */
export const BOARD_CHECK_AREAS_PER_PAGE = 4;
export const BOARD_CHECK_TILES_MAX = 4;
export const BOARD_LOOK_ITEM_MARGIN = 200;
/** One check run: board pages, pictures and pixels. */
export const BOARD_CHECK_PAGES_MAX = 20;
export const BOARD_CHECK_PNGS_MAX = 60;
export const BOARD_CHECK_RUN_PIXELS_MAX = 400_000_000;
/** Text smaller than this at 100% is reported; overlap share and the distance a free connector end counts as loose. */
export const BOARD_TINY_TEXT_UNITS = 10;
export const BOARD_OVERLAP_SHARE = 0.3;
export const BOARD_LOOSE_END_UNITS = 24;
/** The library draws a live mini board for a board.json up to this size, else the type plate. */
export const BOARD_LIVE_THUMB_BYTES_MAX = 1_000_000;
/** `dc board outline` lines, and what `dc board show` prints. */
export const BOARD_OUTLINE_LINES_MAX = 2_000;
export const BOARD_SHOW_BYTES_MAX = 200 * 1024;
/** Board ZIP import (W6): the ZIP, its entries and the bytes of their names. */
export const BOARD_ZIP_IMPORT_BYTES_MAX = 300 * 1024 * 1024;
export const BOARD_ZIP_ENTRIES_MAX = 1_000;
export const BOARD_ZIP_NAMES_BYTES_MAX = 64 * 1024;
/** Saved board templates and the size of one (W6). */
export const BOARD_TEMPLATES_MAX = 50;
export const BOARD_TEMPLATE_BYTES_MAX = 512 * 1024;
/** Mermaid import (W9). */
export const BOARD_MERMAID_CHARS_MAX = 100_000;
export const BOARD_MERMAID_NODES_MAX = 500;
export const BOARD_MERMAID_EDGES_MAX = 1_000;
/** Item ids an ask may name, and ids one comment anchor may hold. */
export const BOARD_ASK_IDS_MAX = 200;
export const BOARD_ANCHOR_IDS_MAX = 50;
/** The camera: 5% to 800% zoom, and how far it may pan. */
export const BOARD_CAMERA_SCALE_MIN = 0.05;
export const BOARD_CAMERA_SCALE_MAX = 8;
export const BOARD_CAMERA_PAN_MAX = BOARD_COORD_MAX * 8 + 10_000;

// ---- end Phase 4: whiteboard ----

// ---- Phase 4: Data (documentation/specs/phase-4-data-technical.md §6) ----

/** A dataset, part, formula, filter or story step id (unique per kind), and a refresh run id. */
export const DATA_ID_PATTERN = /^[a-z][a-z0-9-]{0,47}$/;
export const DATA_RUN_ID_PATTERN = /^r_[A-Za-z0-9]{16}$/;
/** A part link (`dc-part:<slug>#<part>` without the prefix), as `open-part` and `data-dc-part` carry it (§9). */
export const DATA_PART_REF_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}#[a-z][a-z0-9-]{0,47}$/;
/** data.json and what it may hold. */
export const DATA_JSON_MAX_BYTES = 2 * 1024 * 1024;
export const DATA_DATASETS_MAX = 50;
export const DATA_PARTS_MAX = 80;
export const DATA_FORMULAS_MAX = 200;
export const DATA_FILTERS_MAX = 30;
export const DATA_STORY_STEPS_MAX = 30;
export const DATA_LABEL_MAX = 120;
export const DATA_TEXT_MAX = 4_000;
export const DATA_SUMMARY_MAX = 300;
export const DATA_QUERY_TEXT_MAX = 20_000;
export const DATA_TOOL_NAME_MAX = 120;
export const DATA_URL_MAX = 2_000;
export const DATA_PARAMS_MAX = 10;
export const DATA_PARAM_TEXT_MAX = 100;
export const DATA_FILTER_OPTIONS_MAX = 1_000;
/** Source files: one file, one JSON file, all of a page's sources, one refresh answer. */
export const DATA_FILE_BYTES_MAX = 50 * 1024 * 1024;
export const DATA_JSON_FILE_BYTES_MAX = 20 * 1024 * 1024;
export const DATA_PAGE_SOURCES_BYTES_MAX = 200 * 1024 * 1024;
export const DATA_REFRESH_BYTES_MAX = 20 * 1024 * 1024;
/** Rows, columns and cells while reading (AD-D4), and the loaded-dataset cache. */
export const DATA_ROWS_MAX = 500_000;
export const DATA_COLUMNS_MAX = 200;
export const DATA_DATASET_CELLS_MAX = 5_000_000;
export const DATA_PAGE_CELLS_MAX = 10_000_000;
export const DATA_CELL_CHARS_MAX = 10_000;
export const DATA_CACHE_BYTES_MAX = 256 * 1024 * 1024;
/** The JSON prescan (`jsonShapeWithin`). */
export const DATA_JSON_DEPTH_MAX = 32;
export const DATA_JSON_VALUES_MAX = 6_000_000;
/** XLSX (AD-D5): entries, inflated bytes per entry and in all, the ratio after the first MiB, sheets, XML depth. */
export const DATA_XLSX_ENTRIES_MAX = 2_000;
export const DATA_XLSX_ENTRY_INFLATED_MAX = 200 * 1024 * 1024;
export const DATA_XLSX_INFLATED_MAX = 300 * 1024 * 1024;
export const DATA_XLSX_RATIO_MAX = 200;
export const DATA_XLSX_SHEETS_MAX = 100;
export const DATA_XML_DEPTH_MAX = 64;
export const DATA_SHARED_STRINGS_MAX = 2_000_000;
/** Characters of shared strings held while one sheet is read. */
export const DATA_XLSX_SHARED_CHARS_MAX = 64 * 1024 * 1024;
/** The import preview. */
export const DATA_PREVIEW_ROWS = 20;
export const DATA_PREVIEW_BYTES = 256 * 1024;
/** Formulas (AD-D6): text length, parsed nodes and depth; the time one page's queries may take. */
export const DATA_FORMULA_MAX = 500;
export const DATA_FORMULA_NODES_MAX = 200;
export const DATA_FORMULA_DEPTH_MAX = 32;
/** Parts one measure may stand for once every formula it uses is written out (formulas that use each other multiply). */
export const DATA_FORMULA_EXPANDED_MAX = DATA_FORMULA_NODES_MAX * 10;
export const DATA_COMPUTE_BUDGET_MS = 2_000;
/** What a drawn part holds, and what the query answers carry. */
export const DATA_CHART_POINTS_MAX = 5_000;
export const DATA_SERIES_MAX = 12;
export const DATA_DONUT_SLICES_MAX = 12;
export const DATA_TABLE_PAGE_ROWS = 100;
export const DATA_SHOW_ROWS_MAX = 500;
export const DATA_RESULTS_BYTES_MAX = 2 * 1024 * 1024;
/** Saved rows (AD-D13), history entries, and how long an undo lasts. */
export const DATA_SAVED_ROWS_MAX = 5_000;
export const DATA_SAVED_BYTES_MAX = 1024 * 1024;
export const DATA_HISTORY_MAX = 50;
export const DATA_UNDO_MS = 30_000;
/** Web sources (AD-D9). */
export const DATA_FETCH_CONNECT_MS = 10_000;
export const DATA_FETCH_TIMEOUT_MS = 20_000;
export const DATA_FETCH_REDIRECTS_MAX = 5;
export const DATA_FETCH_CONCURRENCY = 4;
export const DATA_REFRESH_MIN_GAP_MS = 5_000;
/** Through-the-agent sources (AD-D10). */
export const DATA_AGENT_WAIT_MS = 300_000;
export const DATA_AGENT_STATUS_POLL_MS = 3_000;
export const DATA_REQUEST_TEXT_MAX = 60_000;
export const DATA_INGEST_SETTLE_MS = 500;
export const DATA_TOMBSTONE_MS = 3_600_000;
/** Disk-staged data file uploads (AD-D22), the snapshot export (AD-D19), part embeds (AD-D18). */
export const DATA_UPLOAD_FILE_MAX = 50 * 1024 * 1024;
export const DATA_UPLOADS_OPEN_MAX = 1;
export const DATA_SNAPSHOT_BYTES_MAX = 30 * 1024 * 1024;
export const DATA_EMBEDS_PER_DOC_MAX = 20;
export const DATA_EMBED_SIDE_MAX = 2_000;
/** Certified queries in a project (AD-D21). */
export const DATA_CERTIFIED_FILES_MAX = 200;
export const DATA_CERTIFIED_FILE_BYTES_MAX = 64 * 1024;
/** Filters wait this long after typing; the approval key's length. */
export const DATA_FILTER_DEBOUNCE_MS = 150;
export const DATA_KEY_BYTES = 32;
/** `data-approvals.json` beside the key (phase-5-data-plan.md §5.2): one counter per page folder name, about 13,000 pages. */
export const DATA_APPROVAL_COUNTER_BYTES_MAX = 1024 * 1024;
/**
 * The visual check (AD-D24): pictures per run, story steps pictured, the two widths and the beside-chat scale. One
 * beside-chat section is `LOOK_SIDE_MAX / DATA_CHECK_BESIDE_CHAT_SCALE` tall.
 */
export const DATA_CHECK_PNGS_MAX = 24;
export const DATA_CHECK_STORY_STEPS_MAX = 12;
export const DATA_CHECK_FULL_WIDTH = 1400;
export const DATA_CHECK_BESIDE_CHAT_WIDTH = 400;
export const DATA_CHECK_BESIDE_CHAT_SCALE = 2;
export const DATA_CHECK_COMPUTE_MS = 20_000;
export const DATA_CHECK_RENDER_BUDGET_MS = 60_000;
export const DATA_CHECK_THEME_BYTES_MAX = 2_048;
/** `rules/reference/data.md`. */
export const DATA_GUIDE_TEXT_MAX = 10_000;

// ---- end Phase 4: Data ----

// ---- Phase 4 Data WP-D3 (additive): how many changes one request may carry (AD-D13) ----
/** `PATCH /data/:slug/saved/:dataset`: saved-row ops per body. */
export const DATA_SAVED_OPS_MAX = 50;
/** `POST /data/:slug/edits`: hand-edit ops per body. */
export const DATA_EDIT_OPS_MAX = 20;

// ---- Watch the agent build: the guard (documentation/specs/phase-5-watch.md, part 5) ----

/** The user's edits held for one item (`.chamber/held.json`), as edits and as bytes; past either the oldest go. */
export const GUARD_HELD_EDITS_MAX = 500;
export const GUARD_HELD_BYTES_MAX = 1024 * 1024;
/** Held edits older than this are emptied, never applied (a stopped turn sends no event). */
export const GUARD_HELD_MS_MAX = 30 * 60_000;
/** Without a linked chat, the turn lasts this long after the agent's last save. */
export const GUARD_QUIET_TURN_MS = 2 * 60_000;
/** How long the watcher waits for a put-back before the agent's `files` event goes out. */
export const GUARD_SETTLE_MS = 1_500;
/** Put-backs per item per turn; then the guard stops for that turn. */
export const GUARD_PUT_BACKS_MAX = 20;
/** Tries at one put-back whose file changed right before the rename, one per flush. */
export const GUARD_WRITE_TRIES_MAX = 3;
/** Characters kept on each side of a held splice to find its place again, longest first. */
export const GUARD_ANCHOR_CHARS: readonly number[] = Object.freeze([64, 32, 16]);
/** What stands between the two sides may be twice our words plus this many characters; longer is `lost`. */
export const GUARD_RUN_SLACK_CHARS = 80;
/** Entries `GET /designs/:slug/kept` answers (the rest are counted), and the characters of each of an entry's words. */
export const KEPT_LIST_MAX = 100;
export const KEPT_WORDS_MAX = 80;

// ---- end Watch the agent build ----
