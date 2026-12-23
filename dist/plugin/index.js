// src/shared/limits.ts
var SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
var SCREEN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/;
var VIEWPORT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/;
var PROJECT_DIRECTORY_MAX = 4096;
var SNAPSHOT_BYTES_MAX = 100 * 1024 * 1024;
var TURN_PROMOTE_AUTO_MS = 30 * 6e4;
var UPLOAD_TTL_MS = 10 * 6e4;
var OUTBOX_TTL_MS = 10 * 6e4;
var OPEN_REQUEST_TTL_MS = 2 * 6e4;
var RENDER_DOC_MAX_BYTES = 60 * 1024 * 1024;
var RENDER_CACHE_MAX_BYTES = 256 * 1024 * 1024;
var GUEST_RENDER_CACHE_MAX_BYTES = 64 * 1024 * 1024;
var CHECK_SELECTOR_MAX = 300;
var LOOSE_IMPORT_MAX_BYTES = 20 * 1024 * 1024;
var ACTIVITY_WORKING_EXPIRY_MS = 30 * 6e4;
var CHECK_TOOL_TIMEOUT_MS = 18e4;
var CHECK_TOOL_KILL_GRACE_MS = 5e3;
var CHECK_TOOL_STDOUT_MAX_BYTES = 1048576;
var CHECK_TOOL_STDERR_MAX_BYTES = 65536;
var CHECK_TOOL_ERROR_TEXT_MAX = 2e3;
var CHECK_TOOL_SCREENS_MAX = 16;
var RUNTIME_PATH_MAX = 4096;
var STATUS_RECENT_MS = 7 * 864e5;
var USER_UNDO_TTL_MS = 30 * 6e4;
var FLOW_NAME_MAX = 40;
var SYSTEM_ID_PATTERN = SLUG_PATTERN;
var SYSTEM_ENTRY_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
var SYSTEM_BYTES_MAX = 256 * 1024 * 1024;
var SYSTEM_FONT_MAX_BYTES = 5 * 1024 * 1024;
var SYSTEM_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
var SYSTEM_DOCUMENT_MAX_BYTES = 32 * 1024 * 1024;
var SYSTEM_VIDEO_MAX_BYTES = 32 * 1024 * 1024;
var SYSTEM_BOARD_VIDEO_BYTES_MAX = 32 * 1024 * 1024;
var SCAN_TTL_MS = 10 * 6e4;
var FOLDER_UNDO_MS = 60 * 6e4;
var SYSTEM_BUILD_TTL_MS = 7 * 864e5;
var LIVING_PAGE_MAX_BYTES = 20 * 1024 * 1024;
var LIVING_PAGE_ASSET_MAX_BYTES = 4 * 1024 * 1024;
var SCAN_JSON_MAX_BYTES = 2 * 1024 * 1024;
var FILE_PAGE_COPY_MAX_BYTES = 50 * 1024 * 1024;
var EXPORT_FILE_BYTES_MAX = 500 * 1024 * 1024;
var REFERENCES_BYTES_MAX = 100 * 1024 * 1024;
var REFERENCE_PICTURE_BYTES_MAX = 10 * 1024 * 1024;
var REFERENCE_DOCUMENT_BYTES_MAX = 20 * 1024 * 1024;
var REFERENCE_PREVIEW_BYTES_MAX = 2 * 1024 * 1024;
var REFERENCE_PDF_COUNT_BYTES_MAX = 4 * 1024 * 1024;
var CAPTURE_BYTES_IN_MAX = 50 * 1024 * 1024;
var HANDOFF_BUNDLE_BYTES_MAX = 500 * 1024 * 1024;
var EXAMPLE_BYTES_MAX = 150 * 1024;
var LAYOUT_JSON_MAX_BYTES = 2 * 1024 * 1024;
var DESIGN_PICTURE_BYTES_MAX = 10 * 1024 * 1024;
var DESIGN_VIDEO_BYTES_MAX = 32 * 1024 * 1024;
var DESIGN_MEDIA_BYTES_MAX = 200 * 1024 * 1024;
var LOOK_TARGETS_MAX = 4;
var LOOK_PICTURES_MAX = 12;
var LOOK_FRAMES_MAX = 6;
var LOOK_FRAME_AT_MAX_MS = 1e4;
var LOOK_SELECTOR_MAX = CHECK_SELECTOR_MAX;
var BOARD_FILE_BYTES_MAX = 5 * 1024 * 1024;
var BOARD_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
var BOARD_COORD_MAX = 1e6;
var BOARD_ILLUSTRATION_LAYER_BYTES_MAX = 200 * 1024;
var BOARD_PICTURE_BYTES_MAX = 20 * 1024 * 1024;
var BOARD_SVG_PICTURE_BYTES_MAX = 5 * 1024 * 1024;
var BOARD_VIDEO_BYTES_MAX = 100 * 1024 * 1024;
var BOARD_MEDIA_BYTES_MAX = 250 * 1024 * 1024;
var BOARD_SNAPSHOT_MEDIA_COPY_MAX = 100 * 1024 * 1024;
var MEDIA_LINK_MIN_BYTES = 256 * 1024;
var BOARD_GUEST_MEDIA_BYTES_MAX = 512 * 1024 * 1024;
var BOARD_GUEST_MEDIA_PHONE_BYTES_MAX = 192 * 1024 * 1024;
var BOARD_DRAFT_BYTES_MAX = 256 * 1024;
var MEDIA_UPLOAD_TTL_MS = 30 * 6e4;
var MEDIA_READ_CHUNK_BYTES = 4 * 1024 * 1024;
var BOARD_POSTER_BYTES_MAX = 512 * 1024;
var BOARD_PREVIEW_SIZES = Object.freeze([512, 2048]);
var BOARD_SHOW_BYTES_MAX = 200 * 1024;
var BOARD_ZIP_IMPORT_BYTES_MAX = 300 * 1024 * 1024;
var BOARD_ZIP_NAMES_BYTES_MAX = 64 * 1024;
var BOARD_TEMPLATE_BYTES_MAX = 512 * 1024;
var BOARD_ANCHOR_IDS_MAX = 50;
var BOARD_CAMERA_PAN_MAX = BOARD_COORD_MAX * 8 + 1e4;
var DATA_ID_PATTERN = /^[a-z][a-z0-9-]{0,47}$/;
var DATA_JSON_MAX_BYTES = 2 * 1024 * 1024;
var DATA_STORY_STEPS_MAX = 30;
var DATA_FILE_BYTES_MAX = 50 * 1024 * 1024;
var DATA_JSON_FILE_BYTES_MAX = 20 * 1024 * 1024;
var DATA_PAGE_SOURCES_BYTES_MAX = 200 * 1024 * 1024;
var DATA_REFRESH_BYTES_MAX = 20 * 1024 * 1024;
var DATA_CACHE_BYTES_MAX = 256 * 1024 * 1024;
var DATA_XLSX_ENTRY_INFLATED_MAX = 200 * 1024 * 1024;
var DATA_XLSX_INFLATED_MAX = 300 * 1024 * 1024;
var DATA_XLSX_SHARED_CHARS_MAX = 64 * 1024 * 1024;
var DATA_PREVIEW_BYTES = 256 * 1024;
var DATA_FORMULA_NODES_MAX = 200;
var DATA_FORMULA_EXPANDED_MAX = DATA_FORMULA_NODES_MAX * 10;
var DATA_RESULTS_BYTES_MAX = 2 * 1024 * 1024;
var DATA_SAVED_BYTES_MAX = 1024 * 1024;
var DATA_UPLOAD_FILE_MAX = 50 * 1024 * 1024;
var DATA_SNAPSHOT_BYTES_MAX = 30 * 1024 * 1024;
var DATA_CERTIFIED_FILE_BYTES_MAX = 64 * 1024;
var DATA_APPROVAL_COUNTER_BYTES_MAX = 1024 * 1024;
var GUARD_HELD_BYTES_MAX = 1024 * 1024;
var GUARD_HELD_MS_MAX = 30 * 6e4;
var GUARD_QUIET_TURN_MS = 2 * 6e4;

// src/shared/chat-claim.ts
var CHAT_SESSION_ENV = "OPENCODE_SESSION_ID";
var CHAT_SESSION_PATTERN = /^ses_[A-Za-z0-9]{8,64}$/;
var CHAT_CLAIM_TTL_MS = 6 * 60 * 60 * 1e3;
var isChatSessionId = (value) => typeof value === "string" && CHAT_SESSION_PATTERN.test(value);

// src/shared/design-json.ts
var VIEWPORT_LAPTOP = Object.freeze({ id: "laptop", label: "Laptop", width: 1280, height: 800 });
var VIEWPORT_PHONE = Object.freeze({ id: "phone", label: "Phone", width: 390, height: 844 });
var CANONICAL_ORDER = [
  "version",
  "kind",
  "title",
  "created",
  "updated",
  "brief",
  "sessionId",
  "projectDirectory",
  "preset",
  "entry",
  "viewports",
  "screens",
  "designSystem",
  "tweaks",
  "systemChoice",
  "folderRequest",
  "walls",
  "notes",
  "comments"
];
var KNOWN_FIELDS = new Set(CANONICAL_ORDER);
var FLOW_WARNING_CODES = Object.freeze({
  invalid: "invalid-flow",
  "single-step": "flow-single-step",
  "too-long": "flow-too-long",
  "on-direction": "flow-on-direction",
  split: "flow-split",
  "no-shared-size": "flow-no-shared-size",
  paused: "flow-paused"
});
var FLOW_PROBLEM_BY_CODE = new Map(
  // Safe: the keys of FLOW_WARNING_CODES are exactly the FlowProblem union (its Record type).
  Object.entries(FLOW_WARNING_CODES).map(([problem, code]) => [code, problem])
);
var ROW_WARNING_CODES = Object.freeze({
  invalid: "invalid-row",
  "single-screen": "row-single-screen",
  "too-long": "row-too-long",
  "on-direction": "row-on-direction",
  "on-flow": "row-on-flow",
  split: "row-split",
  "no-shared-size": "row-no-shared-size",
  paused: "row-paused",
  columns: "row-columns"
});
var ROW_PROBLEM_BY_CODE = new Map(
  // Safe: the keys of ROW_WARNING_CODES are exactly the RowProblem union (its Record type).
  Object.entries(ROW_WARNING_CODES).map(([problem, code]) => [code, problem])
);

// src/shared/walls.ts
var DEFAULT_WALL = Object.freeze({ id: "main", name: "Main" });

// src/service/look/targets.ts
var LOOK_TOO_MANY_TARGETS = `Look at up to ${LOOK_TARGETS_MAX} targets at a time.`;
var LOOK_TOO_MANY_PICTURES = `Showing ${LOOK_PICTURES_MAX} pictures; ask for fewer targets or use --from.`;
var LOOK_WALL_ID_SENTENCE = "wall: needs a wall id, such as wall:main.";
var LOOK_SYSTEM_NEEDS_TARGET = "Say what to look at: foundations, components, patterns or brand, <area>/<entry id>, or screen:<id>.";
var LOOK_WIDTH_SENTENCE = "--width needs a width from 320 to 1920 (CSS px).";
var LOOK_SYSTEM_WIDTH_SENTENCE = "--width takes wide or narrow with --system.";
var LOOK_FROM_SENTENCE = "--from needs a page height in px, 0 or more.";
var LOOK_FRAMES_SENTENCE = `--frames takes up to ${LOOK_FRAMES_MAX} times in ms, each 0 to ${LOOK_FRAME_AT_MAX_MS}, such as 0,300,600.`;
var LOOK_ELEMENT_SENTENCE = `--element needs a CSS selector of up to ${LOOK_SELECTOR_MAX} characters on one line.`;
var LOOK_SIZE_SENTENCE = "--size needs a viewport id from design.json, such as laptop or phone.";
var LOOK_SCHEME_SENTENCE = "--scheme takes light or dark for a look.";
var CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
var oneLine = (text, max) => {
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}\u2026` : flat;
};
var quoted = (text) => `"${oneLine(text, 60).replace(/"/g, "'")}"`;
var LOOK_WIDTH_MIN = 320;
var LOOK_WIDTH_MAX = 1920;
var LOOK_FROM_MAX = 1e6;
var wholeNumber = (text) => /^\d{1,7}$/.test(text) ? Number(text) : null;
var parseWidthValue = (value) => {
  const width = typeof value === "number" ? value : typeof value === "string" ? wholeNumber(value) : null;
  return width !== null && Number.isInteger(width) && width >= LOOK_WIDTH_MIN && width <= LOOK_WIDTH_MAX ? width : null;
};
var parseFromValue = (value) => {
  const from = typeof value === "number" ? value : typeof value === "string" ? wholeNumber(value) : null;
  return from !== null && Number.isInteger(from) && from >= 0 && from <= LOOK_FROM_MAX ? from : null;
};
var parseFramesValue = (value) => {
  const parts = typeof value === "string" ? value.split(",").map((part) => part.trim()) : Array.isArray(value) ? value : [];
  if (parts.length === 0) return null;
  const frames = [];
  for (const part of parts) {
    const ms = typeof part === "number" ? part : typeof part === "string" ? wholeNumber(part) : null;
    if (ms === null || !Number.isInteger(ms) || ms < 0 || ms > LOOK_FRAME_AT_MAX_MS) return null;
    if (!frames.includes(ms)) frames.push(ms);
  }
  return frames.length <= LOOK_FRAMES_MAX ? frames : null;
};
var parseSelectorValue = (value) => typeof value === "string" && value.trim() !== "" && value.length <= LOOK_SELECTOR_MAX && !CONTROL.test(value) ? value : null;
var parseSizeValue = (value) => typeof value === "string" && VIEWPORT_ID_PATTERN.test(value) ? value : null;
var parseSchemeValue = (value) => value === "light" || value === "dark" ? value : null;
var parseBoardWidthValue = (value) => value === "wide" || value === "narrow" ? value : null;
var LOOK_DATA_TARGETS = "Use dashboard, story, step:<n> or part:<id>.";
var DATA_WORD = /^(?:step|part):/;
var STEP_TEXT = /^[1-9][0-9]?$/;
var parseDataWhat = (text) => {
  if (text === "dashboard") return { kind: "dashboard" };
  if (text === "story") return { kind: "story" };
  if (text.startsWith("step:")) {
    const step = text.slice("step:".length);
    return STEP_TEXT.test(step) && Number(step) <= DATA_STORY_STEPS_MAX ? { kind: "step", step: Number(step) } : { error: `step: needs a story step number from 1 to ${DATA_STORY_STEPS_MAX}, such as step:2.` };
  }
  if (text.startsWith("part:")) {
    const id = text.slice("part:".length);
    return DATA_ID_PATTERN.test(id) ? { kind: "part", id } : { error: `${plainEcho(text)} isn't a data page look target. A part id is small letters, digits and -, up to 48 characters, starting with a letter.` };
  }
  return { error: `${plainEcho(text)} isn't a data page look target. ${LOOK_DATA_TARGETS}` };
};
var checkScreenRefusal = (text, sentence) => {
  if (!isDataStepScreen(text)) return SCREEN_ID_PATTERN.test(text) ? null : sentence;
  const parsed = parseDataWhat(text);
  return "error" in parsed ? parsed.error : null;
};
var isDataStepScreen = (text) => text.startsWith("step:");
var LOOK_BOARD_TARGETS = `Use page:<id>, section:<id>, item:<id>, items:<id>,<id> (up to ${BOARD_ANCHOR_IDS_MAX}) or region:<page id>:<x>,<y>,<w>,<h>.`;
var LOOK_BOARD_REGION_SENTENCE = `region needs a board page id and four plain numbers: x and y from -${BOARD_COORD_MAX.toLocaleString("en-US")} to ${BOARD_COORD_MAX.toLocaleString("en-US")}, w and h above 0 up to ${(BOARD_COORD_MAX * 2).toLocaleString("en-US")}, such as region:pg_main:0,0,800,600.`;
var LOOK_BOARD_IDS_SENTENCE = `items: takes up to ${BOARD_ANCHOR_IDS_MAX} item ids separated by commas, such as items:st_a,st_b.`;
var LOOK_BOARD_ID_SENTENCE = "A board id is letters, digits, _ and - only, up to 64 characters.";
var BOARD_TARGET_TEXT_MAX = BOARD_ANCHOR_IDS_MAX * 65 + 16;
var BOARD_WORD = /^(?:page|section|items?|region):/;
var BOARD_COORD_TEXT = /^-?\d{1,8}(?:\.\d{1,6})?$/;
var plainEcho = (text) => {
  const flat = text.replace(/[^A-Za-z0-9_:,.\-]/g, "?");
  return `"${flat.length > 60 ? `${flat.slice(0, 59)}\u2026` : flat}"`;
};
var notABoardTarget = (text) => `${plainEcho(text)} isn't a whiteboard look target. ${LOOK_BOARD_TARGETS}`;
var parseBoardWhat = (text) => {
  if (typeof text !== "string" || text.length > BOARD_TARGET_TEXT_MAX || !BOARD_WORD.test(text)) return { error: notABoardTarget(String(text).slice(0, 80)) };
  const colon = text.indexOf(":");
  const word = text.slice(0, colon);
  const rest = text.slice(colon + 1);
  if (word === "page" || word === "section" || word === "item") {
    return BOARD_ID_PATTERN.test(rest) ? { kind: word, id: rest } : { error: `${notABoardTarget(text)} ${LOOK_BOARD_ID_SENTENCE}` };
  }
  if (word === "items") {
    const ids = rest.split(",");
    if (ids.length > BOARD_ANCHOR_IDS_MAX) return { error: LOOK_BOARD_IDS_SENTENCE };
    if (!ids.every((id) => BOARD_ID_PATTERN.test(id))) return { error: `${notABoardTarget(text)} ${LOOK_BOARD_ID_SENTENCE}` };
    return { kind: "items", ids: [...new Set(ids)] };
  }
  const parts = rest.split(":");
  const numbers = parts[1]?.split(",") ?? [];
  const page = parts[0] ?? "";
  if (parts.length !== 2 || !BOARD_ID_PATTERN.test(page) || numbers.length !== 4 || !numbers.every((one) => BOARD_COORD_TEXT.test(one))) return { error: LOOK_BOARD_REGION_SENTENCE };
  const [x = NaN, y = NaN, w = NaN, h = NaN] = numbers.map(Number);
  const inside = (value) => Number.isFinite(value) && Math.abs(value) <= BOARD_COORD_MAX;
  const size = (value) => Number.isFinite(value) && value > 0 && value <= BOARD_COORD_MAX * 2;
  if (!inside(x) || !inside(y) || !size(w) || !size(h)) return { error: LOOK_BOARD_REGION_SENTENCE };
  return { kind: "region", page, x, y, w, h };
};
var SYSTEM_LOOK_AREAS = Object.freeze(["foundations", "components", "patterns", "brand"]);
var notATarget = (text) => `${quoted(text)} isn't a look target. Use a screen id, row:<name>, flow:<name>, wall, wall:<id>, page or open.`;
var notASystemTarget = (text) => `${quoted(text)} isn't a look target for a design system. Use foundations, components, patterns or brand, <area>/<entry id>, or screen:<id>.`;
var parseDesignWhat = (text) => {
  if (text === "wall") return { kind: "wall" };
  if (text === "open") return { kind: "open" };
  if (text === "page") return { kind: "page" };
  if (text.startsWith("wall:")) {
    const id2 = text.slice("wall:".length);
    return SCREEN_ID_PATTERN.test(id2) ? { kind: "wall", id: id2 } : { error: LOOK_WALL_ID_SENTENCE };
  }
  if (BOARD_WORD.test(text)) {
    const board = parseBoardWhat(text);
    return "error" in board ? board : { kind: "board", what: board };
  }
  if (DATA_WORD.test(text)) {
    const data = parseDataWhat(text);
    return "error" in data ? data : { kind: "data", what: data };
  }
  for (const mark of ["row", "flow"]) {
    if (!text.startsWith(`${mark}:`)) continue;
    const name = text.slice(mark.length + 1);
    if (name.trim() === "" || name.length > FLOW_NAME_MAX || CONTROL.test(name)) return { error: `${mark}: needs the ${mark} name from design.json, up to ${FLOW_NAME_MAX} characters.` };
    return { kind: "mark", mark, name };
  }
  const id = text.startsWith("screen:") ? text.slice("screen:".length) : text;
  if (SCREEN_ID_PATTERN.test(id)) return { kind: "screen", id };
  return { error: notATarget(text) };
};
var parseSystemWhat = (text) => {
  if (SYSTEM_LOOK_AREAS.includes(text)) return { kind: "area", area: text };
  if (text.startsWith("screen:")) {
    const id = text.slice("screen:".length);
    return SYSTEM_ENTRY_ID_PATTERN.test(id) ? { kind: "screen", id } : { error: notASystemTarget(text) };
  }
  const slash = text.indexOf("/");
  if (slash > 0) {
    const area = text.slice(0, slash);
    const id = text.slice(slash + 1);
    if (SYSTEM_LOOK_AREAS.includes(area) && SYSTEM_ENTRY_ID_PATTERN.test(id)) return { kind: "entry", area, id };
  }
  return { error: notASystemTarget(text) };
};
var NO_LOOK_OPTIONS = Object.freeze({ size: null, width: null, from: null, element: null, frames: null, scheme: null });

// src/shared/app-data.ts
var RUNTIME_FILE = "runtime.json";
var given = (value) => typeof value === "string" && value.trim() !== "";
var designChamberDataDir = ({ platform, homeDir, appData, xdgConfigHome, join }) => {
  if (platform === "win32") return join(given(appData) ? appData : join(homeDir, "AppData", "Roaming"), "Design Chamber");
  if (platform === "darwin") return join(homeDir, "Library", "Application Support", "Design Chamber");
  return join(given(xdgConfigHome) ? xdgConfigHome : join(homeDir, ".config"), "design-chamber");
};

// src/shared/path-compare.ts
var foldsCase = (p, platform) => p.sep === "\\" || platform === "darwin";
var isEscaping = (relative, p) => relative === ".." || relative.startsWith(`..${p.sep}`) || p.isAbsolute(relative);
var relativeFolded = (from, to, p, platform) => {
  const left = p.resolve(from);
  const right = p.resolve(to);
  return foldsCase(p, platform) ? p.relative(left.toLowerCase(), right.toLowerCase()) : p.relative(left, right);
};
var isStrictlyInside = (base, target, p, platform) => {
  const relative = relativeFolded(base, target, p, platform);
  return relative !== "" && !isEscaping(relative, p);
};

// src/plugin/run-cli.ts
var RECORD_TEXT_MAX_BYTES = 16 * 1024;
var installRootOf = (opencodeExecPath, p, platform) => {
  if (!p.isAbsolute(opencodeExecPath)) return null;
  const resolved = p.resolve(opencodeExecPath);
  const fsRoot = p.parse(resolved).root;
  const segments = resolved.slice(fsRoot.length).split(p.sep).filter((segment) => segment !== "");
  const fold = foldsCase(p, platform) ? (segment) => segment.toLowerCase() : (segment) => segment;
  for (let index = segments.length - 3; index >= 1; index -= 1) {
    if (fold(segments[index] ?? "") === "resources" && fold(segments[index + 1] ?? "") === "opencode-cli") {
      return p.join(fsRoot, ...segments.slice(0, index));
    }
  }
  return null;
};
var recordExecPath = (record, p) => {
  if (typeof record !== "object" || record === null || Array.isArray(record)) return null;
  const { v, execPath } = record;
  if (v !== 1 || typeof execPath !== "string") return null;
  if (execPath.length === 0 || execPath.length > RUNTIME_PATH_MAX || /[\u0000-\u001f\u007f]/.test(execPath)) return null;
  return p.isAbsolute(execPath) ? execPath : null;
};
var isOpenChamberName = (file, p) => p.basename(file).toLowerCase().replace(/\.exe$/, "") === "openchamber";
var validateRuntime = (check, p, platform) => {
  const { realExecPath, realInstallRoot } = check;
  if (recordExecPath(check.record, p) === null) return { ok: false };
  if (realExecPath === null || realInstallRoot === null || !check.isFile) return { ok: false };
  if (!p.isAbsolute(realExecPath) || !p.isAbsolute(realInstallRoot)) return { ok: false };
  if (!isOpenChamberName(realExecPath, p)) return { ok: false };
  if (!isStrictlyInside(realInstallRoot, realExecPath, p, platform)) return { ok: false };
  return { ok: true, execPath: realExecPath };
};
var runtimeRecordFile = (env, platform, homeDir, p) => p.join(designChamberDataDir({ platform, homeDir, appData: env.APPDATA, xdgConfigHome: void 0, join: p.join }), RUNTIME_FILE);
var CHILD_ENV_KEYS = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "SystemRoot",
  "ComSpec",
  "PATHEXT",
  "windir"
];
var childEnv = (env, platform) => {
  const windows = platform === "win32";
  const allowed = new Set(CHILD_ENV_KEYS.map((key) => windows ? key.toUpperCase() : key));
  const out = {};
  const taken = /* @__PURE__ */ new Set();
  for (const [key, value] of Object.entries(env)) {
    const name = windows ? key.toUpperCase() : key;
    if (typeof value !== "string" || !allowed.has(name) || taken.has(name)) continue;
    taken.add(name);
    out[key] = value;
  }
  out.ELECTRON_RUN_AS_NODE = "1";
  return out;
};
var errorCode = (error) => {
  const code = typeof error === "object" && error !== null ? error.code : void 0;
  return typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : "unknown error";
};
var collector = (max) => {
  const chunks = [];
  let size = 0;
  let cut = false;
  return {
    push(chunk) {
      if (size >= max) {
        cut = cut || chunk.byteLength > 0;
        return;
      }
      const room = max - size;
      const kept = chunk.byteLength > room ? chunk.subarray(0, room) : chunk;
      if (kept.byteLength < chunk.byteLength) cut = true;
      chunks.push(kept);
      size += kept.byteLength;
    },
    text() {
      const all = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        all.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return new TextDecoder().decode(all);
    },
    get cut() {
      return cut;
    }
  };
};
var runChild = (deps, execPath, args, env, signal, timeoutMs = CHECK_TOOL_TIMEOUT_MS) => new Promise((resolve) => {
  let child;
  try {
    child = deps.spawn(execPath, args, { env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    resolve({ kind: "spawn-error", code: errorCode(error) });
    return;
  }
  const stdout = collector(deps.stdoutMaxBytes ?? CHECK_TOOL_STDOUT_MAX_BYTES);
  const stderr = collector(deps.stderrMaxBytes ?? CHECK_TOOL_STDERR_MAX_BYTES);
  let settled = false;
  let timedOut = false;
  let killTimer = null;
  const stop = () => {
    if (killTimer !== null) return;
    child.kill("SIGTERM");
    killTimer = setTimeout(() => child.kill("SIGKILL"), deps.killGraceMs ?? CHECK_TOOL_KILL_GRACE_MS);
  };
  const onAbort = () => stop();
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, deps.timeoutMs ?? timeoutMs);
  const finish = (outcome) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (killTimer !== null) clearTimeout(killTimer);
    signal?.removeEventListener("abort", onAbort);
    resolve(outcome);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  child.stdout?.on("data", (chunk) => stdout.push(chunk));
  child.stderr?.on("data", (chunk) => stderr.push(chunk));
  child.on("error", (error) => {
    finish({ kind: "spawn-error", code: errorCode(error) });
  });
  child.on("close", (code) => {
    finish(timedOut ? { kind: "timeout" } : { kind: "exit", code, stdout: stdout.text(), stderr: stderr.text(), stdoutCut: stdout.cut });
  });
});
var parseRecord = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
var runsOnNode = (versions, execPath, p, singleFile = false) => {
  if (versions.bun !== void 0 || singleFile) return false;
  if (versions.electron !== void 0) return true;
  return versions.node !== void 0 && NODE_NAME.test(p.basename(execPath));
};
var NODE_NAME = /^node(js)?(-?\d+(\.\d+)*)?(\.exe)?$/i;
var resolveRuntime = async (deps) => {
  const p = deps.path;
  let text;
  try {
    text = await deps.readText(runtimeRecordFile(deps.env, deps.platform, deps.homeDir, p), RECORD_TEXT_MAX_BYTES);
  } catch {
    return { ok: false, reason: "launcher" };
  }
  if (text === null) return { ok: false, reason: "setup" };
  const record = parseRecord(text);
  const opencode = await deps.realpath(deps.opencodeExecPath) ?? deps.opencodeExecPath;
  if (deps.opencodeRunsOnNode) {
    if (!p.isAbsolute(opencode) || !await deps.isFile(opencode)) return { ok: false, reason: "launcher" };
    if (!await deps.isFile(deps.cliPath)) return { ok: false, reason: "cli-missing" };
    return { ok: true, execPath: opencode };
  }
  const installRoot = installRootOf(opencode, p, deps.platform);
  const candidate = recordExecPath(record, p);
  if (installRoot === null || candidate === null) return { ok: false, reason: "launcher" };
  const realExecPath = await deps.realpath(candidate);
  const check = {
    record,
    realExecPath,
    realInstallRoot: await deps.realpath(installRoot),
    isFile: realExecPath === null ? false : await deps.isFile(realExecPath)
  };
  const runtime = validateRuntime(check, p, deps.platform);
  if (!runtime.ok) return { ok: false, reason: "launcher" };
  if (!await deps.isFile(deps.cliPath)) return { ok: false, reason: "cli-missing" };
  return { ok: true, execPath: runtime.execPath };
};

// src/plugin/check-tool.ts
var TOOL_NAME = "design_check";
var NOT_A_DESIGN_SENTENCE = "That is not a design folder name. Use the name of a folder in the Designs folder, such as pricing-page.";
var NOT_SCREENS_SENTENCE = "Those are not screen ids. Use the ids listed in the design.json screens, such as home or pricing.";
var TOO_MANY_SCREENS_SENTENCE = `Check at most ${CHECK_TOOL_SCREENS_MAX} screens at a time, or leave screens out to check them all.`;
var NOT_STATIC_SENTENCE = "static takes true or false.";
var NOT_A_SYSTEM_SENTENCE = "That is not a design system id. Use the name of a folder in the Designs folder's _systems folder, such as acme.";
var BOTH_SENTENCE = "Check a design or a design system, not both: give design or system.";
var NOT_SYSTEM_SCREENS_SENTENCE = "Those are not screen ids. Use the ids listed in the design system's system.json screens, such as home.";
var SYSTEM_SCREENS_AREA_SENTENCE = "screens can't be combined with area: screens checks only those screens and skips the board.";
var SYSTEM_SCREENS_STATIC_SENTENCE = "screens draws screens; leave out static, or leave out screens to check the files only.";
var NOT_AREA_SENTENCE = "area takes foundations, components, patterns or brand.";
var NOT_SCHEME_SENTENCE = "scheme takes light, dark or both.";
var DESIGN_AREA_SENTENCE = "area and scheme are for a design system: give system instead of design.";
var SETUP_SENTENCE = "Design Chamber hasn't set up its check tool yet. Open the Design Chamber panel once, then try again.";
var LAUNCHER_SENTENCE = "The design_check tool can't run in this setup. Run the check command from the AGENTS.md file in the Designs folder instead.";
var CLI_MISSING_SENTENCE = "Design Chamber's check program is missing from its extension folder. Reinstall Design Chamber, then try again.";
var STOPPED_SENTENCE = "The check was stopped before it finished, so no report was saved.";
var TIMEOUT_SENTENCE = 'The check took longer than 3 minutes and was stopped. Try one screen with screens: ["<id>"].';
var SYSTEM_TIMEOUT_SENTENCE = 'The check took longer than 3 minutes and was stopped. Check one area with area, or some screens with screens: ["<id>"], or the files only with static: true.';
var COULD_NOT_RUN = "The check could not run: ";
var TOOL_DESCRIPTION = "Check a design or a design system in the Designs folder before you say it is done: renders every screen at its sizes offline, saves PNGs to look at, and lists what to fix.";
var TOOL_INPUT = {
  type: "object",
  additionalProperties: true,
  // One of design or system (Phase 2.5 §10.2); parseToolInput enforces it.
  properties: {
    design: { type: "string", description: "The design folder name, such as pricing-page" },
    system: { type: "string", description: "Instead of design: a design system id, such as acme. Draws its board at two widths, then its screens at their viewports, and saves PNGs to look at, dark too when it has dark values" },
    area: { type: "string", enum: ["foundations", "components", "patterns", "brand"], description: "Design systems only: picture and measure just this area (the file checks still cover all of it)" },
    scheme: { type: "string", enum: ["light", "dark", "both"], description: "Design systems only: which schemes to draw (default both when it has dark values)" },
    screens: { type: "array", items: { type: "string" }, description: "Check just these screen ids: a canvas design's, or a design system's (then its board is skipped; not with area). A data page: dashboard, story or step:<n>" },
    static: { type: "boolean", description: "Check the files only, without a browser (designs and systems)" }
  }
};
var answer = (content, exit) => ({ content, metadata: { designChamber: { exit } } });
var AREAS = ["foundations", "components", "patterns", "brand"];
var SCHEMES = ["light", "dark", "both"];
var closedValue = (value, options) => {
  if (value === void 0 || value === null) return void 0;
  return typeof value === "string" && options.includes(value) ? value : false;
};
var staticValue = (value) => {
  if (value === void 0 || value === null) return false;
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "false") return value === "true";
  return null;
};
var screenList = (value) => {
  if (value === void 0 || value === null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return text.split(",").map((part) => part.trim()).filter((part) => part !== "");
};
var parseToolInput = (input) => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, message: NOT_A_DESIGN_SENTENCE };
  const value = input;
  if (value.system !== void 0 && value.system !== null) {
    if (value.design !== void 0 && value.design !== null) return { ok: false, message: BOTH_SENTENCE };
    if (typeof value.system !== "string" || !SYSTEM_ID_PATTERN.test(value.system) || value.system === "none" || value.system === "ask") return { ok: false, message: NOT_A_SYSTEM_SENTENCE };
    const listed = screenList(value.screens);
    if (listed === null || !listed.every((screen) => typeof screen === "string" && SYSTEM_ENTRY_ID_PATTERN.test(screen))) {
      return { ok: false, message: NOT_SYSTEM_SCREENS_SENTENCE };
    }
    const screens2 = [...new Set(listed)];
    if (screens2.length > CHECK_TOOL_SCREENS_MAX) return { ok: false, message: TOO_MANY_SCREENS_SENTENCE };
    const systemStatic = staticValue(value.static);
    if (systemStatic === null) return { ok: false, message: NOT_STATIC_SENTENCE };
    const area = closedValue(value.area, AREAS);
    if (area === false) return { ok: false, message: NOT_AREA_SENTENCE };
    const scheme = closedValue(value.scheme, SCHEMES);
    if (scheme === false) return { ok: false, message: NOT_SCHEME_SENTENCE };
    if (screens2.length > 0 && area !== void 0) return { ok: false, message: SYSTEM_SCREENS_AREA_SENTENCE };
    if (screens2.length > 0 && systemStatic) return { ok: false, message: SYSTEM_SCREENS_STATIC_SENTENCE };
    return {
      ok: true,
      system: value.system,
      static: systemStatic,
      ...area !== void 0 ? { area } : {},
      ...scheme !== void 0 ? { scheme } : {},
      ...screens2.length > 0 ? { screens: screens2 } : {}
    };
  }
  if (value.area !== void 0 && value.area !== null || value.scheme !== void 0 && value.scheme !== null) return { ok: false, message: DESIGN_AREA_SENTENCE };
  if (typeof value.design !== "string" || !SLUG_PATTERN.test(value.design)) return { ok: false, message: NOT_A_DESIGN_SENTENCE };
  const list = screenList(value.screens);
  if (list === null || !list.every((screen) => typeof screen === "string")) return { ok: false, message: NOT_SCREENS_SENTENCE };
  for (const screen of list) {
    const refusal = checkScreenRefusal(screen, NOT_SCREENS_SENTENCE);
    if (refusal !== null) return { ok: false, message: refusal };
  }
  const screens = [...new Set(list)];
  if (screens.length > CHECK_TOOL_SCREENS_MAX) return { ok: false, message: TOO_MANY_SCREENS_SENTENCE };
  const staticOnly = staticValue(value.static);
  if (staticOnly === null) return { ok: false, message: NOT_STATIC_SENTENCE };
  return { ok: true, design: value.design, screens, static: staticOnly };
};
var buildChildArgs = (cliPath, input) => "system" in input ? [
  cliPath,
  "check",
  "--system",
  input.system,
  ...input.area !== void 0 ? ["--area", input.area] : [],
  ...input.scheme !== void 0 ? ["--scheme", input.scheme] : [],
  ...(input.screens ?? []).flatMap((screen) => ["--screen", screen]),
  ...input.static ? ["--static"] : []
] : [cliPath, "check", input.design, ...input.screens.flatMap((screen) => ["--screen", screen]), ...input.static ? ["--static"] : []];
var toolResult = (outcome, system = false) => {
  if (outcome.kind === "timeout") return answer(system ? SYSTEM_TIMEOUT_SENTENCE : TIMEOUT_SENTENCE, 2);
  if (outcome.kind === "spawn-error") return answer(`Design Chamber could not start its check (${outcome.code}).`, 2);
  if (outcome.code === 0 || outcome.code === 1) {
    const note = outcome.stdoutCut ? `
(The rest of the check output was cut at ${Math.round(CHECK_TOOL_STDOUT_MAX_BYTES / 1048576)} MB.)
` : "";
    return answer(`${outcome.stdout}${note}`, outcome.code);
  }
  if (outcome.code === null) return answer(STOPPED_SENTENCE, 2);
  const raw = outcome.stderr.trim();
  const sentence = (raw.startsWith(COULD_NOT_RUN) ? raw.slice(COULD_NOT_RUN.length) : raw).slice(0, CHECK_TOOL_ERROR_TEXT_MAX);
  return answer(`${COULD_NOT_RUN}${sentence === "" ? `it stopped with exit code ${outcome.code}.` : sentence}`, 2);
};
var runDesignCheck = async (input, signal, deps, sessionId) => {
  try {
    const parsed = parseToolInput(input);
    if (!parsed.ok) return answer(parsed.message, 2);
    const runtime = await resolveRuntime(deps);
    if (!runtime.ok) return answer(runtime.reason === "setup" ? SETUP_SENTENCE : runtime.reason === "cli-missing" ? CLI_MISSING_SENTENCE : LAUNCHER_SENTENCE, 2);
    if (signal?.aborted) return answer(STOPPED_SENTENCE, 2);
    const env = childEnv(deps.env, deps.platform);
    if ("design" in parsed && isChatSessionId(sessionId)) env[CHAT_SESSION_ENV] = sessionId;
    const outcome = await runChild(deps, runtime.execPath, buildChildArgs(deps.cliPath, parsed), env, signal);
    return toolResult(outcome, "system" in parsed);
  } catch (error) {
    return answer(`Design Chamber could not start its check (${errorCode(error)}).`, 2);
  }
};
var createDesignCheckTool = (deps) => ({
  name: TOOL_NAME,
  description: TOOL_DESCRIPTION,
  // Seen directly in the tool list: an agent finishing a design should not have to search for it (§U3.3).
  options: { codemode: false },
  input: TOOL_INPUT,
  async execute(input, context) {
    let built;
    try {
      built = deps();
    } catch (error) {
      return answer(`Design Chamber could not start its check (${errorCode(error)}).`, 2);
    }
    return runDesignCheck(input, context?.signal, built, context?.sessionID);
  }
});

// src/plugin/look-tool.ts
var LOOK_TOOL_NAME = "design_look";
var LOOK_TOOL_DESCRIPTION = "Picture one screen, row, wall, section, part or element of a design at a size you can read, and save the PNGs to look at. Use it after design_check when a picture is too small to read.";
var LOOK_TOOL_INPUT = {
  type: "object",
  additionalProperties: true,
  properties: {
    design: { type: "string", description: "The design folder name, such as pricing-page" },
    system: { type: "string", description: "Instead of design: a design system id, such as acme" },
    what: {
      type: "array",
      items: { type: "string" },
      description: "Up to 4 targets. A page: page or open. A canvas: a screen id, row:<name>, flow:<name>, wall (the first wall, the default), wall:<id> (one wall) or open. A design system: foundations, components, patterns, brand, <area>/<entry id> or screen:<id>. A whiteboard: page:<id>, section:<id>, item:<id>, items:<id>,<id>, region:<page id>:<x>,<y>,<w>,<h> (the first board page by default). A data page: dashboard (the default), story, step:<n> or part:<id>"
    },
    size: { type: "string", description: "One viewport id from design.json, such as phone" },
    width: { type: ["number", "string"], description: "A page or screen: a width from 320 to 1920 that replaces the viewport width. A design system: wide or narrow. A data page: 1400, 400 or 390" },
    from: { type: "number", description: "Start the pictures this far down the page, in px, to see further down" },
    element: { type: "string", description: "A CSS selector: picture the first element it matches, close up" },
    frames: { type: "array", items: { type: "number" }, description: "Up to 6 times in ms (0 to 10000): pause every CSS and Web Animation at each and picture it" },
    scheme: { type: "string", enum: ["light", "dark"], description: "Draw in light or dark colours" }
  }
};
var NOT_A_DESIGN_SENTENCE2 = "That is not a design folder name. Use the name of a folder in the Designs folder, such as pricing-page.";
var NOT_A_SYSTEM_SENTENCE2 = "That is not a design system id. Use the name of a folder in the Designs folder's _systems folder, such as acme.";
var BOTH_SENTENCE2 = "Look at a design or a design system, not both: give design or system.";
var NOT_AN_OBJECT_SENTENCE = 'Give the tool its input as an object, such as { "design": "shop", "what": ["home"] }.';
var NOT_A_LIST_SENTENCE = 'what takes a list of targets, such as ["home", "row:Plans"].';
var SYSTEM_OPTIONS_SENTENCE = "A design system takes only what, width (wide or narrow) and scheme (light or dark).";
var SETUP_SENTENCE2 = "Design Chamber hasn't set up its tools yet. Open the Design Chamber panel once, then try again.";
var LAUNCHER_SENTENCE2 = "The design_look tool can't run in this setup. Run dc look with the launcher named in the AGENTS.md file in the Designs folder instead.";
var CLI_MISSING_SENTENCE2 = "Design Chamber's program is missing from its extension folder. Reinstall Design Chamber, then try again.";
var STOPPED_SENTENCE2 = "The look was stopped before it finished, so no pictures were kept.";
var TIMEOUT_SENTENCE2 = "The look took longer than 3 minutes and was stopped. Look at fewer targets at a time.";
var COULD_NOT_RUN2 = "The look could not run: ";
var answer2 = (content, exit) => ({ content, metadata: { designChamber: { exit } } });
var given2 = (value) => value !== void 0 && value !== null && value !== "";
var targetList = (value) => {
  if (!given2(value)) return [];
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return [text];
};
var framesText = (value) => {
  if (typeof value === "string" && value.trim().startsWith("[")) {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
};
var parseLookInput = (input) => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, message: NOT_AN_OBJECT_SENTENCE };
  const value = input;
  const list = targetList(value.what);
  if (list === null || !list.every((one) => typeof one === "string")) return { ok: false, message: NOT_A_LIST_SENTENCE };
  const what = [...new Set(list)];
  if (what.length > LOOK_TARGETS_MAX) return { ok: false, message: LOOK_TOO_MANY_TARGETS };
  const scheme = given2(value.scheme) ? parseSchemeValue(value.scheme) : null;
  if (given2(value.scheme) && scheme === null) return { ok: false, message: LOOK_SCHEME_SENTENCE.replace("--scheme", "scheme") };
  if (given2(value.system)) {
    if (given2(value.design)) return { ok: false, message: BOTH_SENTENCE2 };
    if (typeof value.system !== "string" || !SYSTEM_ID_PATTERN.test(value.system) || value.system === "none" || value.system === "ask") return { ok: false, message: NOT_A_SYSTEM_SENTENCE2 };
    if (given2(value.size) || given2(value.from) || given2(value.element) || given2(value.frames)) return { ok: false, message: SYSTEM_OPTIONS_SENTENCE };
    const width2 = given2(value.width) ? parseBoardWidthValue(value.width) : null;
    if (given2(value.width) && width2 === null) return { ok: false, message: LOOK_SYSTEM_WIDTH_SENTENCE.replace("--width", "width").replace("--system", "system") };
    if (what.length === 0) return { ok: false, message: LOOK_SYSTEM_NEEDS_TARGET };
    for (const one of what) {
      const parsed = parseSystemWhat(one);
      if ("error" in parsed) return { ok: false, message: parsed.error };
    }
    return { ok: true, system: value.system, what, width: width2, scheme };
  }
  if (typeof value.design !== "string" || !SLUG_PATTERN.test(value.design)) return { ok: false, message: NOT_A_DESIGN_SENTENCE2 };
  for (const one of what) {
    const parsed = parseDesignWhat(one);
    if ("error" in parsed) return { ok: false, message: parsed.error };
  }
  const size = given2(value.size) ? parseSizeValue(value.size) : null;
  if (given2(value.size) && size === null) return { ok: false, message: LOOK_SIZE_SENTENCE.replace("--size", "size") };
  const width = given2(value.width) ? parseWidthValue(value.width) : null;
  if (given2(value.width) && width === null) return { ok: false, message: LOOK_WIDTH_SENTENCE.replace("--width", "width") };
  const from = given2(value.from) ? parseFromValue(value.from) : null;
  if (given2(value.from) && from === null) return { ok: false, message: LOOK_FROM_SENTENCE.replace("--from", "from") };
  const element = given2(value.element) ? parseSelectorValue(value.element) : null;
  if (given2(value.element) && element === null) return { ok: false, message: LOOK_ELEMENT_SENTENCE.replace("--element", "element") };
  const frames = given2(value.frames) ? parseFramesValue(framesText(value.frames)) : null;
  if (given2(value.frames) && frames === null) return { ok: false, message: LOOK_FRAMES_SENTENCE.replace("--frames", "frames") };
  return { ok: true, design: value.design, what, size, width, from, element, frames, scheme };
};
var buildLookArgs = (cliPath, input) => {
  const scheme = input.scheme !== null ? [`--scheme=${input.scheme}`] : [];
  if ("system" in input) return [cliPath, "look", `--system=${input.system}`, ...input.what, ...input.width !== null ? [`--width=${input.width}`] : [], ...scheme];
  return [
    cliPath,
    "look",
    input.design,
    ...input.what,
    ...input.size !== null ? [`--size=${input.size}`] : [],
    ...input.width !== null ? [`--width=${input.width}`] : [],
    ...input.from !== null ? [`--from=${input.from}`] : [],
    ...input.element !== null ? [`--element=${input.element}`] : [],
    ...input.frames !== null ? [`--frames=${input.frames.join(",")}`] : [],
    ...scheme
  ];
};
var lookToolResult = (outcome) => {
  if (outcome.kind === "timeout") return answer2(TIMEOUT_SENTENCE2, 2);
  if (outcome.kind === "spawn-error") return answer2(`Design Chamber could not start its look (${outcome.code}).`, 2);
  if (outcome.code === null) return answer2(STOPPED_SENTENCE2, 2);
  const note = outcome.stdoutCut ? `
(The rest of the output was cut at ${Math.round(CHECK_TOOL_STDOUT_MAX_BYTES / 1048576)} MB.)
` : "";
  if (outcome.code === 0) return answer2(`${outcome.stdout}${note}`, 0);
  if (outcome.stdout.trim() !== "") return answer2(`${outcome.stdout}${note}`, 2);
  const raw = outcome.stderr.trim().slice(0, CHECK_TOOL_ERROR_TEXT_MAX);
  return answer2(raw === "" ? `${COULD_NOT_RUN2}it stopped with exit code ${outcome.code}.` : raw, 2);
};
var runDesignLook = async (input, signal, deps) => {
  try {
    const parsed = parseLookInput(input);
    if (!parsed.ok) return answer2(parsed.message, 2);
    const runtime = await resolveRuntime(deps);
    if (!runtime.ok) return answer2(runtime.reason === "setup" ? SETUP_SENTENCE2 : runtime.reason === "cli-missing" ? CLI_MISSING_SENTENCE2 : LAUNCHER_SENTENCE2, 2);
    if (signal?.aborted) return answer2(STOPPED_SENTENCE2, 2);
    const outcome = await runChild(deps, runtime.execPath, buildLookArgs(deps.cliPath, parsed), childEnv(deps.env, deps.platform), signal);
    return lookToolResult(outcome);
  } catch (error) {
    return answer2(`Design Chamber could not start its look (${errorCode(error)}).`, 2);
  }
};
var createDesignLookTool = (deps) => ({
  name: LOOK_TOOL_NAME,
  description: LOOK_TOOL_DESCRIPTION,
  // Seen directly in the tool list, next to design_check.
  options: { codemode: false },
  input: LOOK_TOOL_INPUT,
  async execute(input, context) {
    let built;
    try {
      built = deps();
    } catch (error) {
      return answer2(`Design Chamber could not start its look (${errorCode(error)}).`, 2);
    }
    return runDesignLook(input, context?.signal, built);
  }
});

// src/shared/agent/context.ts
var VIEWPORT_TABLET = Object.freeze({ id: "tablet", label: "Tablet", width: 834, height: 1194 });
var VIEWPORT_DESKTOP = Object.freeze({ id: "desktop", label: "Desktop", width: 1440, height: 900 });

// src/shared/agent/read-text.ts
var LIST_TEXT_MAX = 100;
var NOT_A_TEXT = `--text needs 1 to ${LIST_TEXT_MAX} characters on one line.`;

// src/plugin/read-tools.ts
var LIST_TOOL_NAME = "design_list";
var READ_TOOL_NAME = "design_read";
var READ_TOOL_TIMEOUT_MS = 2e4;
var LIST_TOOL_DESCRIPTION = "List everything in the user's Designs folder (designs, whiteboards, data pages and design systems), newest first, each with its type, and say which design the user has open now.";
var READ_TOOL_DESCRIPTION = "Read one design's state: the user's open pins with the element each points at, what the user has open, hand edits waiting, the system it uses and the last check.";
var LIST_TOOL_INPUT = {
  type: "object",
  additionalProperties: true,
  properties: {
    project: { type: "string", description: "Only designs made for this project folder (its full path)" },
    kind: { type: "string", enum: ["page", "canvas"], description: "Only pages or only canvases" },
    text: { type: "string", description: "Only designs whose folder name or title contains this" }
  }
};
var READ_TOOL_INPUT = {
  type: "object",
  additionalProperties: true,
  properties: {
    // Phase 4 §A.8: `dc read` also answers an item of another type (its type, and its facts when this build knows it).
    design: { type: "string", description: "The design folder name, such as pricing-page. Another item type answers its type and facts." }
  },
  required: ["design"]
};
var NOT_A_DESIGN_SENTENCE3 = "That is not a design folder name. Use the name of a folder in the Designs folder, such as pricing-page.";
var NOT_A_PROJECT_SENTENCE = "project must be the full path of a project folder, such as /home/you/code/shop.";
var NOT_A_KIND_SENTENCE = "kind takes page or canvas.";
var NOT_A_TEXT_SENTENCE = `text must be 1 to ${LIST_TEXT_MAX} characters on one line.`;
var NOT_AN_OBJECT_SENTENCE2 = 'Give the tool its input as an object, such as { "project": "/home/you/code/shop" }, or no input at all.';
var SETUP_SENTENCE3 = "Design Chamber hasn't set up its tools yet. Open the Design Chamber panel once, then try again.";
var launcherSentence = (name, command) => `The ${name} tool can't run in this setup. Run ${command} with the launcher named in the AGENTS.md file in the Designs folder instead.`;
var CLI_MISSING_SENTENCE3 = "Design Chamber's program is missing from its extension folder. Reinstall Design Chamber, then try again.";
var STOPPED_SENTENCE3 = "The read was stopped before it finished.";
var TIMEOUT_SENTENCE3 = "Reading the Designs folder took longer than 20 seconds and was stopped. Try again, or narrow the list with project, kind or text.";
var COULD_NOT_READ = "Design Chamber couldn't read the Designs folder: ";
var CONTROL2 = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
var answer3 = (content, exit) => ({ content, metadata: { designChamber: { exit } } });
var given3 = (value) => value !== void 0 && value !== null && value !== "";
var parseListInput = (input, isAbsolute) => {
  if (input === void 0 || input === null) return { ok: true, project: null, kind: null, text: null };
  if (typeof input !== "object" || Array.isArray(input)) return { ok: false, message: NOT_AN_OBJECT_SENTENCE2 };
  const value = input;
  let project = null;
  if (given3(value.project)) {
    if (typeof value.project !== "string" || value.project.length > PROJECT_DIRECTORY_MAX || CONTROL2.test(value.project) || !isAbsolute(value.project)) {
      return { ok: false, message: NOT_A_PROJECT_SENTENCE };
    }
    project = value.project;
  }
  let kind = null;
  if (given3(value.kind)) {
    if (value.kind !== "page" && value.kind !== "canvas") return { ok: false, message: NOT_A_KIND_SENTENCE };
    kind = value.kind;
  }
  let text = null;
  if (given3(value.text)) {
    if (typeof value.text !== "string" || value.text.trim() === "" || value.text.length > LIST_TEXT_MAX || CONTROL2.test(value.text)) return { ok: false, message: NOT_A_TEXT_SENTENCE };
    text = value.text;
  }
  return { ok: true, project, kind, text };
};
var parseReadInput = (input) => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, message: NOT_A_DESIGN_SENTENCE3 };
  const design = input.design;
  if (typeof design !== "string" || !SLUG_PATTERN.test(design)) return { ok: false, message: NOT_A_DESIGN_SENTENCE3 };
  return { ok: true, design };
};
var buildListArgs = (cliPath, input) => [
  cliPath,
  "list",
  ...input.project === null ? [] : [`--project=${input.project}`],
  ...input.kind === null ? [] : [`--kind=${input.kind}`],
  ...input.text === null ? [] : [`--text=${input.text}`]
];
var buildReadArgs = (cliPath, design) => [cliPath, "read", design];
var readToolResult = (outcome) => {
  if (outcome.kind === "timeout") return answer3(TIMEOUT_SENTENCE3, 2);
  if (outcome.kind === "spawn-error") return answer3(`Design Chamber could not start its program (${outcome.code}).`, 2);
  if (outcome.code === 0) {
    const note = outcome.stdoutCut ? `
(The rest of the answer was cut at ${Math.round(CHECK_TOOL_STDOUT_MAX_BYTES / 1048576)} MB.)
` : "";
    return answer3(`${outcome.stdout}${note}`, 0);
  }
  if (outcome.code === null) return answer3(STOPPED_SENTENCE3, 2);
  const sentence = outcome.stderr.trim().slice(0, CHECK_TOOL_ERROR_TEXT_MAX);
  return answer3(sentence === "" ? `${COULD_NOT_READ}it stopped with exit code ${outcome.code}.` : sentence, 2);
};
var runRead = async (run, signal, deps) => {
  const runtime = await resolveRuntime(deps);
  if (!runtime.ok) return answer3(runtime.reason === "setup" ? SETUP_SENTENCE3 : runtime.reason === "cli-missing" ? CLI_MISSING_SENTENCE3 : launcherSentence(run.name, run.command), 2);
  if (signal?.aborted) return answer3(STOPPED_SENTENCE3, 2);
  const outcome = await runChild(deps, runtime.execPath, run.args(deps.cliPath), childEnv(deps.env, deps.platform), signal, READ_TOOL_TIMEOUT_MS);
  return readToolResult(outcome);
};
var runDesignList = async (input, signal, deps) => {
  try {
    const parsed = parseListInput(input, deps.path.isAbsolute);
    if (!parsed.ok) return answer3(parsed.message, 2);
    return await runRead({ name: LIST_TOOL_NAME, command: "dc list", args: (cli) => buildListArgs(cli, parsed) }, signal, deps);
  } catch (error) {
    return answer3(`Design Chamber could not start its program (${errorCode(error)}).`, 2);
  }
};
var runDesignRead = async (input, signal, deps) => {
  try {
    const parsed = parseReadInput(input);
    if (!parsed.ok) return answer3(parsed.message, 2);
    return await runRead({ name: READ_TOOL_NAME, command: `dc read ${parsed.design}`, args: (cli) => buildReadArgs(cli, parsed.design) }, signal, deps);
  } catch (error) {
    return answer3(`Design Chamber could not start its program (${errorCode(error)}).`, 2);
  }
};
var tool = (name, description, input, run, deps) => ({
  name,
  description,
  // Seen directly in the tool list, as design_check is.
  options: { codemode: false },
  input,
  async execute(value, context) {
    let built;
    try {
      built = deps();
    } catch (error) {
      return answer3(`Design Chamber could not start its program (${errorCode(error)}).`, 2);
    }
    return run(value, context?.signal, built);
  }
});
var createDesignListTool = (deps) => tool(LIST_TOOL_NAME, LIST_TOOL_DESCRIPTION, LIST_TOOL_INPUT, runDesignList, deps);
var createDesignReadTool = (deps) => tool(READ_TOOL_NAME, READ_TOOL_DESCRIPTION, READ_TOOL_INPUT, runDesignRead, deps);

// src/plugin/index.ts
var builtin = (id) => {
  const get = process.getBuiltinModule;
  const module = typeof get === "function" ? get(id) : void 0;
  if (module === void 0 || module === null) throw Object.assign(new Error(`${id} is not available`), { code: "NO_BUILTIN" });
  return module;
};
var isSingleFile = () => {
  const get = process.getBuiltinModule;
  const sea = typeof get === "function" ? get("node:sea") : void 0;
  return sea?.isSea?.() === true;
};
var nodeDeps = () => {
  const fs = builtin("node:fs");
  const path = builtin("node:path");
  const os = builtin("node:os");
  const url = builtin("node:url");
  const childProcess = builtin("node:child_process");
  return {
    platform: process.platform,
    path,
    env: process.env,
    homeDir: os.homedir(),
    opencodeExecPath: process.execPath,
    opencodeRunsOnNode: runsOnNode(process.versions, process.execPath, path, isSingleFile()),
    // Ships in the same package as this file, so the CLI and the plugin are always one version.
    cliPath: url.fileURLToPath(new URL("../cli/dc.mjs", import.meta.url)),
    async readText(file, maxBytes) {
      let handle;
      try {
        handle = await fs.promises.open(file, "r");
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      try {
        const buffer = new Uint8Array(maxBytes + 1);
        const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, 0);
        return bytesRead > maxBytes ? "" : new TextDecoder().decode(buffer.subarray(0, bytesRead));
      } finally {
        await handle.close();
      }
    },
    realpath: (file) => fs.promises.realpath(file).catch(() => null),
    isFile: (file) => fs.promises.stat(file).then((info) => info.isFile(), () => false),
    // A Node ChildProcess has every member SpawnedChild names; the cast narrows it to them.
    spawn: (command, args, options) => childProcess.spawn(command, [...args], options)
  };
};
var index_default = {
  id: "design-chamber",
  setup: async (ctx) => {
    await ctx.tool.transform((tools) => {
      tools.add(createDesignCheckTool(nodeDeps));
      tools.add(createDesignLookTool(nodeDeps));
      tools.add(createDesignListTool(nodeDeps));
      tools.add(createDesignReadTool(nodeDeps));
    });
  }
};
export {
  index_default as default
};
