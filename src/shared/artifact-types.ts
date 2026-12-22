// The artifact type contract (documentation/specs/phase-4-library-and-canvas-technical.md §A): every
// kind of item the library holds, what each can do, how a folder is classified, and the tolerant
// readers of a new type's two files. Pure, no Node imports: the service, the UI and the `dc` CLI
// all import it.
//
// A design (page or canvas) keeps `design.json`, whose `kind` stays `page | canvas` for ever. A new
// type is a folder with `artifact.json` and none of the four design markers, so no build released
// before Phase 4 reads, reconciles or rewrites it (§A.1).

import { readAgentFilingFields, isIsoDate } from './design-json.ts';
import { stripDisplayControls } from './display-text.ts';
import {
  ARTIFACT_ANCHOR_MAX_BYTES,
  ARTIFACT_JSON_MAX_BYTES,
  ARTIFACT_TYPE_PATTERN,
  BRIEF_MAX,
  COMMENT_BODY_MAX,
  COMMENT_ID_PATTERN,
  COMMENTS_MAX,
  FOLDER_NAME_MAX,
  FOLDER_REQUEST_NAMES_MAX,
  PROJECT_DIRECTORY_MAX,
  SESSION_ID_MAX,
  SYSTEM_CHOICE_VALUE_MAX,
  SYSTEM_ID_PATTERN,
  TITLE_MAX,
} from './limits.ts';
import type { CommentStatus, DesignWarning, FolderRequest, IsoDate, JsonObject, SystemChoiceProblem } from './types.ts';

// ---- the registry (§A.3) ----

/** Every type this build names. Grows by registration; a folder may declare an id outside it (an unknown type, §A.5). */
export type ArtifactTypeId = 'canvas' | 'page' | 'system' | 'data' | 'whiteboard';
/** How a surface shows an item: `edit`, `view` (no controls that change it), or not at all. */
export type Surface = 'edit' | 'view' | 'none';
/** Where a type's contract lives. */
export type ArtifactContract = 'design-json' | 'artifact-json' | 'system-json';
/** Export names a type may offer: today's design and system exports, then the Data kinds (Data AD-D19). */
export type ArtifactExportName = 'zip' | 'html' | 'png' | 'wall' | 'pdf' | 'pptx' | 'tokens' | 'data-html' | 'data-png' | 'data-pdf' | 'data-csv' | 'board-png' | 'board-pdf' | 'board-svg' | 'board-zip';

export type ArtifactTypeSpec = {
  id: ArtifactTypeId;
  contract: ArtifactContract;
  name: { one: string; many: string };
  /** The tile's and New menu's second line, at most 40 characters. */
  hint: string;
  /** An icon name in `src/ui/components/icons.ts`; the UI shows a neutral mark for a name it does not have yet. */
  mark: string;
  /** Library order: Canvas, Page, Design system, Data, Whiteboard, then later types. */
  order: number;
  /** `false` hides the tile, the New entry and the Type option: the type's slice has not shipped. */
  shipped: boolean;
  capabilities: {
    /** `phone`: `false` when it can be made on a phone, else the sentence saying why it can't (the spec's shape). */
    create: { page: boolean; rail: boolean; phone: false | string };
    surfaces: { page: Surface; rail: Surface; phone: Surface };
    versions: 'turn+manual' | 'manual' | 'none';
    comments: 'element' | 'type-anchor' | 'board' | 'none';
    checks: 'design' | 'type' | 'system' | 'none';
    exports: readonly ArtifactExportName[];
    present: boolean;
    handoff: boolean;
    /** Copy-on-link (canvas, page, data), reads a system's tokens, or none. */
    systems: 'copy' | 'reads' | 'none';
    thumbnail: 'render-html' | 'render-trusted' | 'plate' | 'none';
    projectsAndFolders: 'both' | 'project' | 'none';
    linkedChat: boolean;
    references: boolean;
    /** The @ mention and Work Status rows. */
    mentions: boolean;
    /** Required for every `artifact-json` type (the library's ⋯ relies on them). */
    trash: boolean;
    rename: boolean;
  };
};

const DESIGN_CAPABILITIES: ArtifactTypeSpec['capabilities'] = {
  create: { page: true, rail: true, phone: false },
  surfaces: { page: 'edit', rail: 'edit', phone: 'view' },
  versions: 'turn+manual',
  comments: 'element',
  checks: 'design',
  exports: ['zip', 'html', 'png', 'wall', 'pdf', 'pptx'],
  present: true,
  handoff: true,
  systems: 'copy',
  thumbnail: 'render-html',
  projectsAndFolders: 'both',
  linkedChat: true,
  references: true,
  mentions: true,
  trash: true,
  rename: true,
};

/**
 * Every type, in library order. The values for canvas, page and system are today's behaviour (§A.3);
 * Data and Whiteboard carry their designs' columns (Data AD-D1, Whiteboard §3.1) and stay
 * `shipped: false` until their slices land (one flip per release, by the main agent).
 */
export const ARTIFACT_TYPES: readonly Readonly<ArtifactTypeSpec>[] = Object.freeze([
  {
    id: 'canvas',
    contract: 'design-json',
    name: { one: 'Canvas', many: 'Canvases' },
    hint: 'several screens',
    mark: 'canvas',
    order: 1,
    shipped: true,
    capabilities: DESIGN_CAPABILITIES,
  },
  {
    id: 'page',
    contract: 'design-json',
    name: { one: 'Page', many: 'Pages' },
    hint: 'one HTML page',
    mark: 'page',
    order: 2,
    shipped: true,
    capabilities: { ...DESIGN_CAPABILITIES, exports: ['zip', 'html', 'png', 'pdf', 'pptx'] },
  },
  {
    id: 'system',
    contract: 'system-json',
    name: { one: 'Design system', many: 'Design systems' },
    hint: 'colours, type and components',
    mark: 'system',
    order: 3,
    shipped: true,
    capabilities: {
      create: { page: true, rail: true, phone: false },
      surfaces: { page: 'edit', rail: 'view', phone: 'view' },
      versions: 'turn+manual',
      comments: 'board',
      checks: 'system',
      exports: ['tokens'],
      present: false,
      handoff: false,
      systems: 'none',
      thumbnail: 'plate',
      projectsAndFolders: 'project',
      linkedChat: true,
      references: false,
      mentions: false,
      trash: true,
      rename: true,
    },
  },
  {
    id: 'data',
    contract: 'artifact-json',
    name: { one: 'Data', many: 'Data pages' },
    hint: 'numbers, charts and tables',
    mark: 'chart',
    order: 4,
    shipped: true,
    capabilities: {
      create: { page: true, rail: true, phone: false },
      surfaces: { page: 'edit', rail: 'edit', phone: 'edit' },
      versions: 'turn+manual',
      comments: 'type-anchor',
      checks: 'type',
      exports: ['zip', 'data-html', 'data-png', 'data-pdf', 'data-csv'],
      present: true,
      handoff: false,
      systems: 'copy',
      thumbnail: 'render-trusted',
      projectsAndFolders: 'both',
      linkedChat: true,
      references: false,
      mentions: true,
      trash: true,
      rename: true,
    },
  },
  {
    id: 'whiteboard',
    contract: 'artifact-json',
    name: { one: 'Whiteboard', many: 'Whiteboards' },
    hint: 'Ideas, maps and flows on one board',
    mark: 'whiteboard',
    order: 5,
    shipped: true,
    capabilities: {
      create: { page: true, rail: true, phone: false },
      surfaces: { page: 'edit', rail: 'edit', phone: 'edit' },
      versions: 'turn+manual',
      comments: 'type-anchor',
      checks: 'type',
      exports: ['board-png', 'board-pdf', 'board-svg', 'board-zip'],
      present: true,
      handoff: false,
      systems: 'none',
      thumbnail: 'render-trusted',
      projectsAndFolders: 'both',
      linkedChat: true,
      references: false,
      mentions: true,
      trash: true,
      rename: true,
    },
  },
]);

/** The spec of a type id in `types` (this build's registry by default), or `undefined` for an id it does not name. */
export const artifactTypeOf = (id: string, types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES): Readonly<ArtifactTypeSpec> | undefined =>
  types.find((spec) => spec.id === id);

/**
 * A part of an item that `dc look` and a type's check can picture (playbook PB-0). The envelope is
 * this; each type's part adds its own JSON fields. A placeholder until PB-0 lands the targets.
 */
export type LookPart = { type: ArtifactTypeId; label: string } & JsonObject;

/** Summary facts a type reads from its own files (§A.4 `summarize`). */
export type ArtifactFacts = { pending: boolean; counts: { label: string; n: number }[]; warnings: DesignWarning[] };

// ---- the two files (§A.2) ----

export const ARTIFACT_SCHEMA = 'design-chamber/artifact@1';
export const ARTIFACT_JSON_FILE = 'artifact.json';
/** Design-relative path of the service-owned state of a new type (never `.chamber/state.json`). */
export const ARTIFACT_STATE_FILE = '.chamber/artifact-state.json';

/** `artifact.json`, normalised. Unknown keys travel in the raw object and are kept on every service write. */
export type ArtifactJson = {
  schema: typeof ARTIFACT_SCHEMA;
  type: string;
  title: string;
  updated?: IsoDate;
  systemChoice?: string;
  folderRequest?: FolderRequest;
};

/** A comment on a new type: the type's own anchor (validated by its adapter) instead of an element anchor. */
export type TypedComment = {
  id: string;
  anchor: JsonObject;
  body: string;
  status: CommentStatus;
  created: IsoDate;
  sentAt: IsoDate | null;
  sentVersion: number | null;
};

/** `.chamber/artifact-state.json`: the service-owned truth of a new type (no mirror into artifact.json). */
export type ArtifactState = {
  version: 1;
  /** Fixed after creation (§A.4 rule 4). */
  type: string;
  created: IsoDate;
  brief: string;
  sessionId: string | null;
  projectDirectory: string | null;
  provisional?: true;
  /** Made empty by the person in the library, with nothing asked of the agent: it waits for nobody. */
  byHand?: true;
  comments: TypedComment[];
  systemDecision?: 'ask' | 'none' | 'system' | 'project';
  systemChoiceSeen?: string;
  systemChoiceProblem?: SystemChoiceProblem;
  folderRequestSeen?: string;
  folderRequestProblem?: { unknown: string[]; waiting?: true; reason?: 'write' };
};

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = (record: Rec, key: string): boolean => Object.hasOwn(record, key);
const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

/** How much of an unsupported `schema` value a warning repeats. */
const SCHEMA_SHOWN_MAX = 80;

/** A title fit to show on a card whose contract could not be read: display controls removed, trimmed, capped. */
const cardTitle = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const title = stripDisplayControls(value).trim().slice(0, TITLE_MAX);
  return title.length > 0 ? title : null;
};

/** A raw type id fit to name, or null (§A.5: `declared` only when it matches the pattern). */
const declaredOf = (value: unknown): string | null => (typeof value === 'string' && ARTIFACT_TYPE_PATTERN.test(value) ? value : null);

export type ParsedArtifactJson =
  | { ok: true; contract: ArtifactJson; raw: JsonObject; warnings: DesignWarning[] }
  /** Not JSON, not an object, over `ARTIFACT_JSON_MAX_BYTES`, or no usable `type`: the unreadable card. */
  | { ok: false; reason: 'not-json' | 'not-object' | 'too-large' | 'no-type'; declared: string | null; title: string | null };

/**
 * Read `artifact.json` text tolerantly (§A.2): bad agent fields are dropped with a warning, never
 * fatal, and unknown keys stay in `raw`. Only a file that is not a JSON object, is too large, or has
 * no `type` matching `ARTIFACT_TYPE_PATTERN` is unreadable. `fallbackTitle` (the slug) stands in for
 * a missing or unusable title.
 */
export const parseArtifactJson = (text: string, fallbackTitle: string): ParsedArtifactJson => {
  if (utf8Bytes(text) > ARTIFACT_JSON_MAX_BYTES) return { ok: false, reason: 'too-large', declared: null, title: null };
  let value: unknown;
  try {
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, reason: 'not-json', declared: null, title: null };
  }
  if (!isRec(value)) return { ok: false, reason: 'not-object', declared: null, title: null };
  const type = declaredOf(value.type);
  if (type === null) return { ok: false, reason: 'no-type', declared: null, title: cardTitle(value.title) };

  const warnings: DesignWarning[] = [];
  if (has(value, 'schema') && value.schema !== ARTIFACT_SCHEMA) {
    // The agent's value is echoed, so it is cleaned and clipped: a warning line, never a copy of the file.
    const said = stripDisplayControls(String(value.schema)).replace(/\s+/g, ' ').trim();
    const shown = said.length > SCHEMA_SHOWN_MAX ? `${said.slice(0, SCHEMA_SHOWN_MAX - 1).trimEnd()}…` : said;
    warnings.push({ code: 'unsupported-schema', field: 'schema', message: `artifact.json says schema ${shown}; this Design Chamber reads ${ARTIFACT_SCHEMA} and shows what it can.` });
  }
  let title = typeof value.title === 'string' ? value.title.trim() : '';
  if (title.length < 1 || title.length > TITLE_MAX) {
    if (has(value, 'title')) warnings.push({ code: 'invalid-title', field: 'title', message: `The title must be 1 to ${TITLE_MAX} characters; "${fallbackTitle}" is shown instead.` });
    title = fallbackTitle;
  }
  const contract: ArtifactJson = { schema: ARTIFACT_SCHEMA, type, title };
  if (has(value, 'updated')) {
    if (isIsoDate(value.updated)) contract.updated = value.updated;
    else warnings.push({ code: 'invalid-updated', field: 'updated', message: 'The updated time in artifact.json is not an ISO date and is ignored.' });
  }
  const filing = readAgentFilingFields(value);
  if (filing.systemChoice !== null) contract.systemChoice = filing.systemChoice;
  if (filing.folderRequest !== null) contract.folderRequest = filing.folderRequest;
  warnings.push(...filing.warnings);
  // Safe: JSON.parse output that is a non-array object is a JsonObject.
  return { ok: true, contract, raw: value as JsonObject, warnings };
};

const COMMENT_STATUSES: readonly CommentStatus[] = ['open', 'sent', 'resolved'];
const SYSTEM_CHOICE_PROBLEM_REASONS: readonly SystemChoiceProblem['reason'][] = ['unknown', 'draft', 'being-changed', 'too-large', 'failed'];

const optionalText = (value: unknown, max: number): string | null => (typeof value === 'string' && value.length >= 1 && value.length <= max ? value : null);

/** One stored comment of a new type; its anchor only checked for shape and size here (the type's `parseAnchor` judges it). */
export const parseTypedComment = (value: unknown): TypedComment | null => {
  if (!isRec(value)) return null;
  const { id, anchor, body, status, created } = value;
  if (typeof id !== 'string' || !COMMENT_ID_PATTERN.test(id)) return null;
  // Safe: a record read from JSON holds only JSON values.
  if (!isRec(anchor) || utf8Bytes(JSON.stringify(anchor)) > ARTIFACT_ANCHOR_MAX_BYTES) return null;
  if (typeof body !== 'string' || body.trim().length < 1 || body.length > COMMENT_BODY_MAX) return null;
  const known = COMMENT_STATUSES.find((one) => one === status);
  if (known === undefined || !isIsoDate(created)) return null;
  const sentAt = value.sentAt === undefined || value.sentAt === null ? null : isIsoDate(value.sentAt) ? value.sentAt : undefined;
  const sentVersion =
    value.sentVersion === undefined || value.sentVersion === null
      ? null
      : typeof value.sentVersion === 'number' && Number.isInteger(value.sentVersion) && value.sentVersion >= 1
        ? value.sentVersion
        : undefined;
  if (sentAt === undefined || sentVersion === undefined) return null;
  return { id, anchor: anchor as JsonObject, body, status: known, created, sentAt, sentVersion };
};

/**
 * Read `.chamber/artifact-state.json` content. `null` when it is unusable (wrong version, no usable
 * type or created time); the store then seeds a provisional state from the files (P1). An unusable
 * optional field is dropped, never fatal; comments past `COMMENTS_MAX` are not read.
 */
export const parseArtifactState = (raw: unknown): ArtifactState | null => {
  if (!isRec(raw) || raw.version !== 1 || !isIsoDate(raw.created)) return null;
  const type = declaredOf(raw.type);
  if (type === null) return null;
  const comments: TypedComment[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw.comments) ? raw.comments : []) {
    const comment = parseTypedComment(entry);
    if (comment === null || seen.has(comment.id)) continue;
    seen.add(comment.id);
    comments.push(comment);
  }
  const state: ArtifactState = {
    version: 1,
    type,
    created: raw.created,
    brief: typeof raw.brief === 'string' ? raw.brief.slice(0, BRIEF_MAX) : '',
    sessionId: optionalText(raw.sessionId, SESSION_ID_MAX),
    projectDirectory: optionalText(raw.projectDirectory, PROJECT_DIRECTORY_MAX),
    comments: comments.slice(0, COMMENTS_MAX),
  };
  if (raw.provisional === true) state.provisional = true;
  if (raw.byHand === true) state.byHand = true;
  const decision = raw.systemDecision;
  if (decision === 'ask' || decision === 'none' || decision === 'system' || decision === 'project') state.systemDecision = decision;
  if (typeof raw.systemChoiceSeen === 'string' && (raw.systemChoiceSeen === 'none' || SYSTEM_ID_PATTERN.test(raw.systemChoiceSeen))) state.systemChoiceSeen = raw.systemChoiceSeen;
  const problem = raw.systemChoiceProblem;
  if (isRec(problem) && typeof problem.value === 'string') {
    const reason = SYSTEM_CHOICE_PROBLEM_REASONS.find((one) => one === problem.reason);
    if (reason !== undefined) state.systemChoiceProblem = { value: problem.value.slice(0, SYSTEM_CHOICE_VALUE_MAX), reason };
  }
  if (typeof raw.folderRequestSeen === 'string' && /^[0-9a-f]{64}$/.test(raw.folderRequestSeen)) state.folderRequestSeen = raw.folderRequestSeen;
  const filing = raw.folderRequestProblem;
  if (isRec(filing) && Array.isArray(filing.unknown)) {
    const unknown = filing.unknown
      .filter((name): name is string => typeof name === 'string' && name.length >= 1 && name.length <= FOLDER_NAME_MAX)
      .slice(0, FOLDER_REQUEST_NAMES_MAX);
    const waiting = filing.waiting === true;
    if (unknown.length > 0 || waiting) {
      state.folderRequestProblem = { unknown, ...(waiting ? { waiting: true as const } : {}), ...(waiting && filing.reason === 'write' ? { reason: 'write' as const } : {}) };
    }
  }
  return state;
};

// ---- classify (§A.1) ----

/** What the caller found at a slug folder's top level. Gathering it (bounded reads, no links followed) is the service's job. */
export type FolderFacts = {
  /** `design.json`, `index.html`, a `screens/` folder or `.chamber/state.json` is there (`isDesignFolder`'s four markers). */
  designMarker: boolean;
  /** design.json's parsed value; `undefined` when it is absent or did not parse. */
  designJson?: unknown;
  /** `.chamber/state.json` reads as a usable state. */
  validState: boolean;
  /** `artifact.json`: absent (`null`), its text, or over `ARTIFACT_JSON_MAX_BYTES` (not read). */
  artifactJson: null | { text: string } | { tooLarge: true };
};

export type UnknownReason = 'newer' | 'unreadable' | 'conflict';

export type FolderClass =
  /** A page or canvas, read exactly as before; `warnings` holds `artifact-json-ignored` when both contracts are there. */
  | { as: 'design'; warnings: DesignWarning[] }
  /** A type this build ships, with its read contract. */
  | { as: 'artifact'; type: ArtifactTypeId; parsed: Extract<ParsedArtifactJson, { ok: true }> }
  /**
   * The unknown-type card (§A.5), nothing ever written: a type this build does not ship (`newer`), a
   * contract it cannot read (`unreadable`), or a design.json declaring a kind that is not a design (`conflict`).
   */
  | { as: 'unknown'; reason: UnknownReason; declared: string | null; title: string | null }
  /** Neither contract: not an item. */
  | { as: 'none' };

/** design.json kinds a design may say, after trim and lower-case (the read alias `artifact` included). */
const DESIGN_KIND_WORDS: ReadonlySet<string> = new Set(['page', 'canvas', 'artifact']);

/**
 * How this build treats a slug folder (§A.1, in this order):
 * 1. A design marker, no usable `state.json`, and design.json's `kind` a string that is not a design
 *    kind: the unknown card (Phase 4 hardening; a valid state keeps today's rule, state wins).
 * 2. Any other design marker: a page or canvas as today; a stray `artifact.json` beside it is ignored with a warning.
 * 3. No `artifact.json`: not an item.
 * 4. `artifact.json` too large, not an object, or without a usable `type`: unreadable.
 * 5. Its type is an `artifact-json` type this build ships: that type. Any other well-formed id: `newer`.
 *
 * `types` is this build's registry; a test passes a copy with a type flipped to shipped.
 */
export const classifyFolder = (facts: FolderFacts, fallbackTitle: string, types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES): FolderClass => {
  if (facts.designMarker) {
    const design = isRec(facts.designJson) ? facts.designJson : null;
    const kind = design?.kind;
    if (!facts.validState && typeof kind === 'string' && !DESIGN_KIND_WORDS.has(kind.trim().toLowerCase())) {
      return { as: 'unknown', reason: 'conflict', declared: declaredOf(kind.trim().toLowerCase()), title: cardTitle(design?.title) };
    }
    const warnings: DesignWarning[] =
      facts.artifactJson === null ? [] : [{ code: 'artifact-json-ignored', field: 'artifact.json', message: 'This folder has design.json, so artifact.json is ignored.' }];
    return { as: 'design', warnings };
  }
  if (facts.artifactJson === null) return { as: 'none' };
  if ('tooLarge' in facts.artifactJson) return { as: 'unknown', reason: 'unreadable', declared: null, title: null };
  const parsed = parseArtifactJson(facts.artifactJson.text, fallbackTitle);
  if (!parsed.ok) return { as: 'unknown', reason: 'unreadable', declared: parsed.declared, title: parsed.title };
  const spec = artifactTypeOf(parsed.contract.type, types);
  if (spec !== undefined && spec.contract === 'artifact-json' && spec.shipped) return { as: 'artifact', type: spec.id, parsed };
  // A design or system id in artifact.json is not a usable type; any other well-formed id is a later type.
  const reason: UnknownReason = spec !== undefined && spec.contract !== 'artifact-json' ? 'unreadable' : 'newer';
  return { as: 'unknown', reason, declared: parsed.contract.type, title: cardTitle(parsed.contract.title) };
};
