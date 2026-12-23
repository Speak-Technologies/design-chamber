// WP3: POST /chip, POST /designs/:slug/prompt, POST /pages/from-message, POST /pages/from-file, POST and DELETE /open-request
// (docs/SPEC.md §7, §10, §11; documentation/specs/phase-1-5-sdk-2-7.md §3.2),
// and the `onCreate` hook that writes `<design>/.chamber/RULES.md`. Revision and offline prompts
// list the remote URLs the viewer blocks, taken from the bundler's static scan of the design's
// files on disk; a design frame never supplies them (documentation/specs/agent-guidance-and-pages.md §3.6).
// `POST /chip` also files the new design into the folders and projects the New dialog picked
// (Phase 2.6 §5.3), best effort, after it is made; filing never changes the chip or RULES.md.

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { AskTooLongError, buildAskPrompt, type AskDrawing } from '../../shared/agent/ask-prompt.ts';
import { itemTexts } from '../../shared/board/find.ts';
import { isDrawingType } from '../../shared/drawings.ts';
import { readDrawingsFile } from '../drawings/read.ts';
import { ensureDrawingsStore } from '../drawings/store.ts';
import { buildAnyTypeChip, buildChip, titleFromBrief } from '../../shared/agent/chip.ts';
import { clip, noProject, type AgentContext, type AgentPreset, type AgentReferences, type ProjectRules } from '../../shared/agent/context.ts';
import { buildHandEditsBlock, type HandEditsBlock } from '../../shared/agent/hand-edits.ts';
import { derivePageTitle, extractHtml } from '../../shared/agent/html-extract.ts';
import { buildChecksPrompt, buildContinuePrompt, buildOfflinePrompt, buildRevisionPrompt, type ExternalList } from '../../shared/agent/revision-prompt.ts';
import { buildReferencesBlock, type ReferencesBlock } from '../../shared/agent/references-block.ts';
import { buildRulesDoc } from '../../shared/agent/rules-doc.ts';
import { buildDesignRestylePrompt, buildDesignSystemUpdatePrompt } from '../../shared/agent/system-prompts.ts';
import { normalizeExternalUrl, sortFindings } from '../../shared/checks.ts';
import type {
  AskElement,
  ChipResponse,
  FromFileResponse,
  FromMessageResponse,
  MembershipResult,
  MembershipTarget,
  OkResponse,
  OpenIntent,
  OpenRequest,
  OpenRequestResponse,
  PromptBody,
  PromptResponse,
  RenderMeta,
  RenderQuery,
  SystemOpenTarget,
} from '../../shared/api.ts';
import {
  ARTIFACT_TYPE_PATTERN,
  ASK_TEXT_MAX,
  BRIEF_MAX,
  HAND_EDITS_BLOCK_MAX,
  COMMENT_ID_PATTERN,
  COMMENTS_MAX,
  DISCOVERY_TIME_MAX_MS,
  FILING_PROJECTS_MAX,
  FOLDERS_MAX,
  MEMBERSHIP_CHANGES_MAX,
  OPEN_REQUEST_TTL_MS,
  PAGE_FILL_VIEWPORT_ID,
  PRESET_ID_PATTERN,
  PROJECT_DIRECTORY_MAX,
  PROMPT_EXTERNAL_MAX,
  PROMPT_EXTERNAL_SCAN_MS,
  BOARD_ASK_IDS_MAX,
  BOARD_ID_PATTERN,
  PROMPT_EXTERNAL_URL_MAX,
  REVISION_TEXT_MAX,
  SESSION_ID_MAX,
  SLUG_PATTERN,
  SYSTEM_ID_PATTERN,
  SYSTEM_JSON_MAX_BYTES,
  UPLOAD_ID_PATTERN,
  VERSION_ID_PATTERN,
} from '../../shared/limits.ts';
import { COPY_DIR, componentDiff, parseCopyRecordText, tokenDiff } from '../../shared/system-copy.ts';
import { choiceSystemsOf, effectiveSystemChoice, PROJECT_CHOICE } from '../../shared/systems.ts';
import type { EffectiveSystemChoice } from '../../shared/types.ts';
import { ensureLinkService, LINK_NO_COPY_MESSAGE, LINK_SYSTEM_GONE_MESSAGE, linkDraftMessage } from '../systems/link.ts';
import { ensureSystemStore, SYSTEM_GONE_MESSAGE } from '../systems/store.ts';
import { agentSystemOf } from '../agent-system.ts';
import type { AnchorState, Comment, DesignJson, DesignKind, HandEdit } from '../../shared/types.ts';
import type { DesignRecord, ServiceContext } from '../context.ts';
import { assertCreatable } from '../artifacts/create.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import { ensureChecksService } from '../check/service.ts';
import { ensureLauncherService } from '../check/launcher.ts';
import { discoverProjectRules, withDeadline } from '../discovery.ts';
import { createFilePageImporter } from '../file-page.ts';
import { ensureFoldersService } from '../folders.ts';
import { readTokensFile } from '../edits/ops-tokens.ts';
import { ensureEditService } from '../edits/pipeline.ts';
import { ApiError, type Router } from '../http.ts';
import { foldsCase } from '../paths.ts';
import { readCopyRecord } from '../store.ts';
import { ensureVersionsService } from '../versions.ts';
import { createDataChip, dataPageOrNull, dataPrompt } from '../data/data-chat.ts';
import { boardPrompt, createBoardChip } from '../whiteboard/board-chat.ts';
import { parseElement } from './comments.ts';
import { whiteboardOrNull } from './whiteboards.ts';
import { NotADesignError } from '../artifacts/registry.ts';
import { ensureReferences, listReferenceViews } from '../references/store.ts';
import { readPreset, readRulesDocs } from './presets.ts';

// ---- request validation (every body here is untrusted) ----

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

const bodyOf = (body: unknown, what: string): Rec => {
  if (!isRec(body)) throw new ApiError('bad-request', `Send ${what} as a JSON object.`);
  return body;
};

const optionalText = (record: Rec, key: string, max: number, label: string): string | null => {
  const value = record[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length > max) throw new ApiError('bad-request', `The ${label} must be text of at most ${max} characters.`);
  return value;
};

/** An absolute project folder, or `null`. Relative paths and NUL are refused; nothing is touched here. */
export const projectDirectoryOf = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length > PROJECT_DIRECTORY_MAX) throw new ApiError('bad-request', `The project folder must be text of at most ${PROJECT_DIRECTORY_MAX} characters.`);
  if (value.trim() === '') return null;
  if (value.includes('\0') || !path.isAbsolute(value)) throw new ApiError('bad-path', 'The project folder must be an absolute path.');
  return value;
};

/**
 * The New dialog's design-system choice (Phase 2.5 §3.2): a system id, `none`, `ask` or Use the project
 * (`PROJECT_CHOICE`, use-the-project spec §1.4); absent → null.
 */
const chipSystemOf = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && (value === 'none' || value === 'ask' || value === PROJECT_CHOICE || SYSTEM_ID_PATTERN.test(value))) return value;
  throw new ApiError('bad-request', 'That is not a design system choice. Pick Use the project, a design system, No design system or Ask me in chat.');
};

const FILING_UNREADABLE = "Design Chamber couldn't read the folders to file this design in. Nothing was made.";

/**
 * Phase 2.6 §3.2, §5.3: the New dialog's filing pick, checked before anything is made (a bad
 * shape is the dialog's bug, not a filing failure). Ids and directories are only shape-checked
 * here; an unknown id or an unusable folder answers that target's own result after creation.
 */
export const parseChipFiling = (value: unknown): MembershipTarget[] | null => {
  if (value === undefined || value === null) return null;
  if (!isRec(value)) throw new ApiError('bad-request', FILING_UNREADABLE);
  const list = (key: 'folders' | 'projects', max: number, itemMax: number): string[] => {
    const items = value[key];
    if (items === undefined || items === null) return [];
    if (!Array.isArray(items) || items.length > max || !items.every((item) => typeof item === 'string' && item.length >= 1 && item.length <= itemMax)) {
      throw new ApiError('bad-request', FILING_UNREADABLE);
    }
    return items;
  };
  const folders = list('folders', FOLDERS_MAX, 64);
  const projects = list('projects', FILING_PROJECTS_MAX, PROJECT_DIRECTORY_MAX);
  if (folders.length + projects.length > MEMBERSHIP_CHANGES_MAX) throw new ApiError('bad-request', FILING_UNREADABLE);
  return [...folders.map((id): MembershipTarget => ({ kind: 'folder', id })), ...projects.map((directory): MembershipTarget => ({ kind: 'project', directory }))];
};

export const FILING_FAILED_MESSAGE = "Folders couldn't be updated. Try again.";

/**
 * Phase 4 §A.4 Create: what a chip request asks for besides a page or canvas. `type` is a new type's id (made by
 * the artifact store), `any` is Something else (AD-L4: no folder, the agent picks the type).
 */
export type ChipRequestOther = { as: 'type'; type: string } | { as: 'any' };

/** `kind` and `anyType` (Phase 4): a page or canvas, a new type's id, or Something else; never both, never neither. */
export const chipRequestOf = (record: Record<string, unknown>): { as: 'design'; kind: DesignKind } | ChipRequestOther => {
  const { kind, anyType } = record;
  if (anyType !== undefined && typeof anyType !== 'boolean') throw new ApiError('bad-request', '"anyType" is true or false.');
  if (anyType === true) {
    if (kind !== undefined) throw new ApiError('bad-request', 'Send either a type or "anyType", not both.');
    return { as: 'any' };
  }
  if (kind === 'canvas' || kind === 'page') return { as: 'design', kind };
  if (typeof kind === 'string' && ARTIFACT_TYPE_PATTERN.test(kind)) return { as: 'type', type: kind };
  throw new ApiError('bad-request', 'Say whether the design is a "canvas" or a "page".');
};

export const ANY_TYPE_NO_BRIEF_MESSAGE = 'Say what you want made, so the agent can pick the type.';

const chipBriefOf = (record: Record<string, unknown>): string => {
  const brief = (optionalText(record, 'brief', Number.MAX_SAFE_INTEGER, 'brief') ?? '').trim();
  if (brief.length > BRIEF_MAX) {
    throw new ApiError('invalid', `The brief is ${brief.length} characters; Design Chamber keeps ${BRIEF_MAX}. Shorten it, or send the extra detail in the chat after the command.`);
  }
  return brief;
};

/** Something else's body: the brief is required (the agent picks the type from it); the chat id goes into the chip text. */
type AnyTypeChipInput = { as: 'any-type'; brief: string; sessionId: string | null; projectDirectory: string | null };

const parseChipBody = (
  body: unknown,
): { kind: DesignKind; brief: string; preset: string | null; projectDirectory: string | null; system: string | null; filing: MembershipTarget[] | null } | { as: 'type'; type: string; brief: string; projectDirectory: string | null } | AnyTypeChipInput => {
  const record = bodyOf(body, 'the new design');
  const request = chipRequestOf(record);
  if (request.as === 'any') {
    const brief = chipBriefOf(record);
    if (brief === '') throw new ApiError('bad-request', ANY_TYPE_NO_BRIEF_MESSAGE);
    const sessionId = optionalText(record, 'sessionId', SESSION_ID_MAX, 'chat id');
    return { as: 'any-type', brief, sessionId, projectDirectory: projectDirectoryOf(record.projectDirectory) };
  }
  // A new type's chip carries the brief and the project too; whether the type can be made is the route's to say.
  if (request.as !== 'design') return { ...request, brief: chipBriefOf(record), projectDirectory: projectDirectoryOf(record.projectDirectory) };
  const { kind } = request;
  const brief = chipBriefOf(record);
  const preset = optionalText(record, 'preset', 60, 'style preset');
  if (preset !== null && !PRESET_ID_PATTERN.test(preset)) throw new ApiError('bad-request', 'That is not a style preset id.');
  // `sessionId` is accepted but deliberately not stored: the user may never send the chip (§10.1).
  optionalText(record, 'sessionId', SESSION_ID_MAX, 'chat id');
  return { kind, brief, preset, projectDirectory: projectDirectoryOf(record.projectDirectory), system: chipSystemOf(record.system), filing: parseChipFiling(record.filing) };
};

const ANCHOR_STATES: ReadonlySet<unknown> = new Set<AnchorState>(['exact', 'moved', 'detached']);

/** `{ [commentId]: AnchorState }` from the page; absent = no flags. */
const parseAnchorStates = (value: unknown): Record<string, AnchorState> => {
  if (value === undefined || value === null) return {};
  const entries = isRec(value) ? Object.entries(value) : null;
  if (entries === null || entries.length > COMMENTS_MAX || !entries.every(([id, state]) => COMMENT_ID_PATTERN.test(id) && ANCHOR_STATES.has(state))) {
    throw new ApiError('bad-request', 'The pin states are not valid.');
  }
  // Safe: every value was just checked against ANCHOR_STATES.
  return Object.fromEntries(entries) as Record<string, AnchorState>;
};

type PromptInput = {
  purpose: PromptBody['purpose'];
  commentIds: string[] | null;
  anchorStates: Record<string, AnchorState>;
  /** Ask only: the user's words, trimmed (1 to `ASK_TEXT_MAX`). */
  text: string;
  /** Ask only: the attached element before it is checked against the design. */
  element: AskElement | null;
  /** Restyle / system-update only: the version holding the previous copy. */
  before: string | null;
  /** Ask only: ids of the picked drawings, before they are looked up in drawings.json. */
  drawings?: readonly string[];
};

const parsePromptBody = (body: unknown): PromptInput => {
  const record = bodyOf(body, 'the prompt request');
  const { purpose, commentIds } = record;
  if (purpose !== 'revision' && purpose !== 'continue' && purpose !== 'offline' && purpose !== 'checks' && purpose !== 'ask' && purpose !== 'restyle' && purpose !== 'system-update') {
    throw new ApiError('bad-request', 'The prompt purpose must be "revision", "continue", "offline", "checks", "ask", "restyle" or "system-update".');
  }
  if (purpose === 'ask') {
    if (typeof record.text !== 'string' || record.text.trim() === '') throw new ApiError('bad-request', 'Write what you want the agent to do.');
    const text = record.text.trim();
    if (text.length > ASK_TEXT_MAX) {
      throw new ApiError('invalid', `Your message is ${text.length - ASK_TEXT_MAX} characters over the limit of ${ASK_TEXT_MAX}. Shorten it and send again.`);
    }
    const element = record.element === undefined || record.element === null ? null : parseElement(record.element);
    const picked: unknown = record.drawings ?? [];
    if (!Array.isArray(picked) || picked.length > BOARD_ASK_IDS_MAX || !picked.every((id): id is string => typeof id === 'string' && BOARD_ID_PATTERN.test(id))) {
      throw new ApiError('bad-request', 'The list of picked drawings is not valid.');
    }
    return { purpose, commentIds: null, anchorStates: {}, text, element, before: null, drawings: picked };
  }
  if (purpose === 'restyle' || purpose === 'system-update') {
    if (typeof record.before !== 'string' || !VERSION_ID_PATTERN.test(record.before)) throw new ApiError('bad-request', 'Say which version holds the previous copy.');
    return { purpose, commentIds: null, anchorStates: {}, text: '', element: null, before: record.before };
  }
  const anchorStates = parseAnchorStates(record.anchorStates);
  const base: Omit<PromptInput, 'commentIds'> = { purpose, anchorStates, text: '', element: null, before: null };
  if (commentIds === undefined) return { ...base, commentIds: null };
  const ids = Array.isArray(commentIds) ? commentIds.filter((id): id is string => typeof id === 'string' && COMMENT_ID_PATTERN.test(id)) : [];
  if (!Array.isArray(commentIds) || commentIds.length > COMMENTS_MAX || ids.length !== commentIds.length) throw new ApiError('bad-request', 'The comment list is not valid.');
  return { ...base, commentIds: ids };
};

/**
 * The picked drawings as the message names them, read from drawings.json now: ids nothing answers to (and a file
 * that can't be read) are left out, and a type this build doesn't draw is just an "item".
 */
const pickedDrawings = async (dir: string, design: DesignJson, ids: readonly string[]): Promise<AskDrawing[]> => {
  if (ids.length === 0) return [];
  const read = await readDrawingsFile(dir);
  if (read.state !== 'ok') return [];
  const picked = new Set(ids);
  const walls = new Map((design.walls ?? []).map((wall) => [wall.id, wall.name]));
  return read.file.pages.flatMap((page) =>
    page.items
      .filter((item) => picked.has(item.id))
      .map((item) => ({ id: item.id, type: isDrawingType(item.type) ? item.type : 'item', wall: walls.get(page.id) ?? page.title, words: itemTexts(item) })),
  );
};

const parseFromMessageBody = (body: unknown): { uploadId: string; sessionId: string; sessionTitle: string; directory: string | null; open: boolean } => {
  const record = bodyOf(body, 'the message');
  const { uploadId, sessionId, sessionTitle, messageId } = record;
  if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'The message upload id is not valid.');
  if (typeof sessionId !== 'string' || sessionId.length < 1 || sessionId.length > SESSION_ID_MAX) throw new ApiError('bad-request', 'The chat id is not valid.');
  if (typeof messageId !== 'string' || messageId.length < 1 || messageId.length > 256) throw new ApiError('bad-request', 'The message id is not valid.');
  if (typeof sessionTitle !== 'string' || sessionTitle.length > 1000) throw new ApiError('bad-request', 'The chat title is not valid.');
  if (record.open !== undefined && typeof record.open !== 'boolean') throw new ApiError('bad-request', 'open must be true or false.');
  return { uploadId, sessionId, sessionTitle, directory: projectDirectoryOf(record.directory), open: record.open === true };
};

/**
 * `POST /open-request` body. The slug is checked against `SLUG_PATTERN` here, before any path is
 * built from it; the store then resolves it under the root (containment) and says whether it exists.
 */
export const parseOpenRequestBody = (body: unknown): { slug: string; intent: OpenIntent } | { system: string; target: SystemOpenTarget } => {
  const record = bodyOf(body, 'the open request');
  if (Object.hasOwn(record, 'system')) {
    // Phase 2.5: a system's page, board or living-page preview. A body naming both is refused.
    const { system, target } = record;
    if (Object.hasOwn(record, 'slug') || Object.hasOwn(record, 'intent')) throw new ApiError('bad-request', 'Send a design folder name or a design system, not both.');
    if (typeof system !== 'string' || !SYSTEM_ID_PATTERN.test(system)) throw new ApiError('bad-slug', 'That is not a design system name.');
    if (target !== undefined && target !== 'page' && target !== 'board' && target !== 'preview') throw new ApiError('bad-request', 'The target must be "page", "board" or "preview".');
    return { system, target: target ?? 'page' };
  }
  const { slug, intent } = record;
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) throw new ApiError('bad-slug', 'That is not a design folder name.');
  // Phase 3 B15-1: `present` opens the rail straight into Present.
  if (intent !== undefined && intent !== 'view' && intent !== 'comment' && intent !== 'present') throw new ApiError('bad-request', 'The intent must be "view", "comment" or "present".');
  return { slug, intent: intent ?? 'view' };
};

// ---- RULES.md on disk ----

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
let tmpCounter = 0;

/**
 * Write `<folder>/.chamber/RULES.md` atomically (tmp + rename), skipping the write when the bytes
 * are unchanged. `folder` must already be a contained design or system folder (`store.dir` / a
 * record's `path` / `systems.dir`). The agent writes into the folder too, so a `.chamber` that is a
 * link or a plain file is refused rather than followed out of the folder. `what` names the folder's
 * owner in the refusal sentence ('design' or 'system').
 */
export const writeRulesFile = async (folder: string, text: string, what: 'design' | 'system' = 'design'): Promise<void> => {
  const dir = path.join(folder, '.chamber');
  const info = await lstat(dir).catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (info !== null && (info.isSymbolicLink() || !info.isDirectory())) {
    throw new ApiError('internal', `This ${what}'s .chamber entry is not a normal folder, so Design Chamber cannot write the agent instructions there. Remove it and try again.`);
  }
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, 'RULES.md');
  if ((await readFile(target, 'utf8').catch(() => null)) === text) return;
  tmpCounter += 1;
  const tmp = `${target}.${process.pid}.${tmpCounter}.tmp`;
  await writeFile(tmp, text, 'utf8');
  try {
    // Windows refuses to rename over a file another process has open for a moment (an agent reading it).
    for (let attempt = 1; ; attempt += 1) {
      try {
        await rename(tmp, target);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error;
        await sleep(40 * attempt);
      }
    }
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
};

const isFile = (file: string): Promise<boolean> => stat(file).then((info) => info.isFile(), () => false);

// ---- instruction assembly ----

const DISCOVERY_CACHE_MS = 15_000;
const DISCOVERY_CACHE_MAX = 8;
/** The scan's own cap plus a second of slack, inside the chip's 3 s build budget. */
const DISCOVERY_DEADLINE_MS = DISCOVERY_TIME_MAX_MS + 1000;

/**
 * The discovery cache key for a project folder: folded on case-insensitive filesystems (Windows,
 * macOS, per `foldsCase`), so `/Users/me/App` and `/users/me/app` share one scan; exact on Linux.
 */
export const discoveryKeyOf = (directory: string, platform: NodeJS.Platform = process.platform): string =>
  foldsCase(platform === 'win32' ? path.win32 : path.posix, platform) ? directory.toLowerCase() : directory;

type Instructions = {
  /** The agent context and RULES.md text for a design, from disk. Throws when `rules/` is unreadable. */
  prepare(record: DesignRecord): Promise<{ context: AgentContext; text: string }>;
  discover(directory: string | null): Promise<ProjectRules>;
};

const createInstructions = (ctx: ServiceContext): Instructions => {
  // One scan serves the chip route and the `onCreate` hook it triggers.
  const scans = new Map<string, { at: number; result: Promise<ProjectRules> }>();

  const discover = (directory: string | null): Promise<ProjectRules> => {
    if (directory === null) return Promise.resolve(noProject('no project folder was given'));
    const key = discoveryKeyOf(directory);
    const cached = scans.get(key);
    if (cached && Date.now() - cached.at < DISCOVERY_CACHE_MS) return cached.result;
    const result = withDeadline(
      discoverProjectRules(directory, { designsRoot: ctx.settings.root() }),
      DISCOVERY_DEADLINE_MS,
      { ...noProject('the folder did not answer in time', directory), state: 'unreadable' as const },
    );
    scans.delete(key);
    scans.set(key, { at: Date.now(), result });
    for (const oldest of scans.keys()) {
      if (scans.size <= DISCOVERY_CACHE_MAX) break;
      scans.delete(oldest);
    }
    return result;
  };

  const loadPreset = async (id: string | null): Promise<AgentPreset | null> => {
    if (id === null) return null;
    const found = await readPreset(ctx.packageRoot, id);
    if (found === null) ctx.log.warn('agent.preset-missing', { preset: id });
    return found === null ? null : { id: found.preset.id, name: found.preset.name, text: found.text };
  };

  const referencesOf = async (record: DesignRecord): Promise<AgentReferences> => {
    try {
      const { views } = await listReferenceViews(record.path);
      return { count: views.length, files: views.map((view) => ({ name: view.name, note: view.note })) };
    } catch (error) {
      ctx.log.warn('agent.references-unreadable', { slug: record.slug, error: error instanceof ApiError ? error.code : ((error as NodeJS.ErrnoException | null)?.code ?? 'unknown') });
      return { count: 0, files: [] };
    }
  };

  return {
    discover,
    async prepare(record) {
      const { design } = record;
      const [files, preset, project, hasDesignMd, hasTokensCss, checkCommand, system, references] = await Promise.all([
        readRulesDocs(ctx.packageRoot),
        loadPreset(design.preset),
        discover(design.projectDirectory),
        isFile(path.join(record.path, 'DESIGN.md')),
        isFile(path.join(record.path, 'tokens.css')),
        ensureLauncherService(ctx).commandFor(ctx.settings.root(), record.slug),
        // Phase 2.5 §8.1: the design's system (linked, ask, none or unset) for the precedence layer.
        agentSystemOf({ systems: ensureSystemStore(ctx), settings: () => ctx.settings.read(), log: ctx.log }, record),
        // Phase 3 AD-15, B17-3: the references the RULES.md line and the continue chip name. A read only; unreadable reads as none.
        referencesOf(record),
      ]);
      const context: AgentContext = {
        title: design.title,
        kind: design.kind,
        folder: record.path,
        designsRoot: ctx.settings.root(),
        brief: design.brief,
        project,
        preset,
        viewports: design.viewports,
        screenIds: design.screens.map((screen) => screen.id),
        pending: record.pending,
        designSystem: { confirmed: design.designSystem.confirmed, hasDesignMd, hasTokensCss },
        checkCommand,
        system,
        references,
      };
      return { context, text: buildRulesDoc(context, files) };
    },
  };
};

// ---- remote URLs the viewer blocks ----

// Lives in shared/checks.ts so the check CLI does not import routes; re-exported for the existing callers.
export { normalizeExternalUrl };

/** Dedupe, keep the first `PROMPT_EXTERNAL_MAX` (each cut to `PROMPT_EXTERNAL_URL_MAX`), count the rest. */
export const capExternal = (raw: Iterable<string>): ExternalList => {
  const seen = new Set<string>();
  const urls: string[] = [];
  let more = 0;
  for (const entry of raw) {
    const href = normalizeExternalUrl(entry);
    if (href === null || seen.has(href)) continue;
    seen.add(href);
    if (urls.length < PROMPT_EXTERNAL_MAX) urls.push(clip(href, PROMPT_EXTERNAL_URL_MAX));
    else more += 1;
  }
  return { urls, more };
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The remote URLs a design's own files load, from the render bundler (`RenderMeta.external`).
 * A page renders its entry; a canvas each screen whose file exists, one at a time, until
 * `PROMPT_EXTERNAL_SCAN_MS` is spent. A screen that fails to render is skipped and logged: the
 * list is advice for the agent, so a partial list is better than no request at all.
 */
export const collectExternal = async (ctx: Pick<ServiceContext, 'renders' | 'log'>, record: DesignRecord): Promise<ExternalList> => {
  const { design, files } = record;
  const targets: RenderQuery[] =
    design.kind === 'page'
      ? files.entry?.exists === true
        ? [{}]
        : []
      : design.screens.filter((screen) => files.screens[screen.id]?.exists === true).map((screen) => ({ screen: screen.id }));
  const started = Date.now();
  const found: string[] = [];
  for (const [index, query] of targets.entries()) {
    const remaining = PROMPT_EXTERNAL_SCAN_MS - (Date.now() - started);
    let meta: RenderMeta | null = null;
    if (remaining > 0) {
      try {
        meta = await withDeadline<RenderMeta | null>(ctx.renders.render(record.slug, query), remaining, null);
      } catch (error) {
        ctx.log.warn('agent.external-scan-skipped', { slug: record.slug, screen: query.screen ?? null, error: errorText(error) });
        continue;
      }
    }
    if (meta === null) {
      ctx.log.warn('agent.external-scan-timeout', { slug: record.slug, unscanned: targets.length - index });
      break;
    }
    found.push(...meta.external);
  }
  return capExternal(found);
};

const selectComments = (all: readonly Comment[], ids: readonly string[] | null): Comment[] => {
  const picked = ids === null ? all.filter((comment) => comment.status === 'open') : all.filter((comment) => ids.includes(comment.id));
  if (picked.length === 0) throw new ApiError('invalid', ids === null ? 'There are no open comments to send.' : 'None of those comments exist any more.');
  return picked;
};

// ---- the hand-edit block (Phase 2 §7.3) and the references block (Phase 3 AD-15) ----

/**
 * The blocks in front of a message: the hand edits first, then the references, each followed by a
 * blank line, then the message; the budget leaves room for all of them.
 */
export type Blocks = { hand: HandBlock | null; refs: ReferencesBlock | null };
/** `drawingsUpTo`: the text carries hand changes to the drawings up to there; `upTo` is 0 when it carries only those. */
type HandBlock = HandEditsBlock & { drawingsUpTo?: number };
type Ledger = { ledger: readonly HandEdit[]; dropped: number };
const BLOCK_SEPARATOR = '\n\n';

/**
 * The design's hand edits and the hand changes to its drawings (their own ledger, src/service/drawings/store.ts) as
 * one block: they shrink, go and are cleared together. They share one cap; the drawings take half of it at most, and
 * a list that still does not fit stays in its ledger for the next message.
 */
const handBlockOf = (edits: Ledger, drawings: Ledger, compact = false): HandBlock | null => {
  const drawn = buildHandEditsBlock(drawings.ledger, drawings.dropped, { drawings: true, compact, maxChars: Math.floor(HAND_EDITS_BLOCK_MAX / 2) });
  if (drawn === null) return buildHandEditsBlock(edits.ledger, edits.dropped, { compact });
  const hand = buildHandEditsBlock(edits.ledger, edits.dropped, { compact, maxChars: HAND_EDITS_BLOCK_MAX - drawn.text.length - BLOCK_SEPARATOR.length });
  if (hand === null) return { ...drawn, upTo: 0, drawingsUpTo: drawn.upTo };
  return { ...hand, text: `${hand.text}${BLOCK_SEPARATOR}${drawn.text}`, count: hand.count + drawn.count, drawingsUpTo: drawn.upTo };
};
const blockTexts = (blocks: Blocks): string[] => [...(blocks.hand === null ? [] : [blocks.hand.text]), ...(blocks.refs === null ? [] : [blocks.refs.text])];
export const budgetFor = (blocks: Blocks): number => REVISION_TEXT_MAX - blockTexts(blocks).reduce((sum, text) => sum + text.length + BLOCK_SEPARATOR.length, 0);
export const withBlocks = (blocks: Blocks, text: string): string => [...blockTexts(blocks), text].join(BLOCK_SEPARATOR);
const handEditsOf = (blocks: Blocks): PromptResponse['handEdits'] =>
  blocks.hand === null ? null : { upTo: blocks.hand.upTo, count: blocks.hand.count, ...(blocks.hand.drawingsUpTo === undefined ? {} : { drawingsUpTo: blocks.hand.drawingsUpTo }) };
const referencesOf = (blocks: Blocks): PromptResponse['references'] => (blocks.refs === null ? null : { upTo: blocks.refs.upTo });

/**
 * The ways the blocks shrink when a message does not fit, in order: as built; the hand edits compact;
 * the references compact; the references gone (their ledger stays for the next message); with
 * `dropAll` (an ask, whose words are never cut) the hand edits gone too. The references are dropped
 * last before anything of the message itself (spec AD-15). Steps that change nothing are left out.
 */
export const blockLadder = (full: Blocks, compact: Blocks, dropAll: boolean): Blocks[] => {
  const steps: Blocks[] = [full];
  const push = (step: Blocks): void => {
    if (!steps.some((one) => one.hand === step.hand && one.refs === step.refs)) steps.push(step);
  };
  push({ hand: compact.hand, refs: full.refs });
  push({ hand: compact.hand, refs: compact.refs });
  push({ hand: compact.hand, refs: null });
  if (dropAll) push({ hand: null, refs: null });
  return steps;
};

/**
 * Registers:
 * - 'POST /chip'
 * - 'POST /designs/:slug/prompt'
 * - 'POST /pages/from-message'
 * - 'POST /pages/from-file' (native-extras §3.3)
 * - 'POST /open-request'
 * - 'DELETE /open-request'
 * and hooks design creation so every new design gets its `.chamber/RULES.md`.
 * Design folders come from `ctx.store` (slug pattern + containment, §9.1); the only path this
 * module adds is the fixed `.chamber/RULES.md`. The project folder is read-only input to discovery.
 */
export function registerChatRoutes(router: Router, ctx: ServiceContext): void {
  const instructions = createInstructions(ctx);
  const filePages = createFilePageImporter({ settings: ctx.settings, store: ctx.store, designIndex: ctx.designIndex, selfWrites: ctx.selfWrites, log: ctx.log });
  // One slot, taken exactly once: a newer request ("Open as page", a Work Status row, a chat block)
  // replaces an untaken older one.
  let openRequest: { request: OpenRequest; at: number } | null = null;
  const leaveOpenRequest = (slug: string, intent: OpenIntent): void => {
    openRequest = { request: { slug, intent, created: new Date().toISOString() }, at: Date.now() };
  };
  const leaveSystemRequest = (system: string, target: SystemOpenTarget): void => {
    openRequest = { request: { system, target, created: new Date().toISOString() }, at: Date.now() };
  };

  try {
    ctx.onDispose(
      ctx.store.onCreate(async (record) => {
        const { text } = await instructions.prepare(record);
        await writeRulesFile(record.path, text);
      }),
    );
  } catch (error) {
    // Until the integration pass wires the real store (SPEC §14) its methods answer "not built yet".
    ctx.log.warn('agent.rules-hook-unavailable', { error: error instanceof Error ? error.message : String(error) });
  }

  /**
   * Phase 2.5 §2.9, §5.4: a new design's system. A system is linked at creation (no version: the
   * design holds nothing yet); `none`, `ask` and `project` (use-the-project spec §1.5) are recorded
   * as the decision; `none-silent` (no Ready system in this folder, nothing in the project) leaves
   * the design exactly as before Phase 2.5.
   */
  const applySystemChoice = async (slug: string, choice: EffectiveSystemChoice): Promise<void> => {
    if (choice.choice === 'none-silent') return;
    if (choice.choice === 'system') {
      try {
        await ensureLinkService(ctx).link(slug, { to: choice.id, by: 'creation', reason: 'system-change' });
        return;
      } catch (error) {
        // The design is made either way; with the copy refused (the system changed a moment ago), the agent asks
        // instead, or follows the project when it was the project's own system (the project still has its files).
        ctx.log.warn('systems.creation-link-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      }
    }
    const decision = choice.choice === 'none' ? 'none' : choice.choice === 'project' || (choice.choice === 'system' && choice.why === 'project') ? 'project' : 'ask';
    await ctx.store.updateSystemState(slug, (state) => ({ ...state, systemDecision: decision })).catch((error: unknown) => {
      ctx.log.warn('systems.creation-decision-failed', { slug, error: error instanceof Error ? error.message : String(error) });
    });
  };

  /** Best effort, per target; a registry that can't be written reports every target as failed. */
  const fileNewDesign = async (slug: string, targets: MembershipTarget[]): Promise<MembershipResult[]> => {
    if (targets.length === 0) return [];
    try {
      return (await ensureFoldersService(ctx).changeMany(targets.map((target) => ({ target, add: [slug], remove: [] })), { atomic: false })).results;
    } catch (error) {
      ctx.log.warn('folders.creation-filing-failed', { targets: targets.length, error: error instanceof ApiError ? error.code : 'internal' });
      // A refusal with its own sentence (a missing root, folders full) says so; anything else is the generic one.
      const message = error instanceof ApiError ? error.message : FILING_FAILED_MESSAGE;
      return targets.map((target): MembershipResult => ({ target, ok: false, code: 'invalid', message }));
    }
  };

  router.on('POST /chip', async ({ body }): Promise<ChipResponse> => {
    const input = parseChipBody(body);
    if ('as' in input) {
      if (input.as === 'any-type') {
        // Something else (AD-L4): no folder is made and nothing is linked; the agent picks the type and writes
        // its folder, which the store adopts like any design an agent made.
        const root = ctx.settings.root();
        const chip = buildAnyTypeChip({
          brief: input.brief,
          designsRoot: root,
          sessionId: input.sessionId,
          checkCommand: await ensureLauncherService(ctx).commandFor(root, '<slug>'),
          nonce: randomBytes(6).toString('hex'),
        });
        return { slug: '', chip };
      }
      // A new type: refused here unless this build ships it (409, nothing made). Each shipped type attaches its
      // own text; the whiteboard's is the `/board` text (whiteboard technical §14.3).
      const adapter = assertCreatable(ensureArtifactStore(ctx).registry, input.type, 'chip');
      if (adapter.spec.id === 'whiteboard') return createBoardChip(ctx, { brief: input.brief, projectDirectory: input.projectDirectory });
      if (adapter.spec.id === 'data') return createDataChip(ctx, { brief: input.brief, projectDirectory: input.projectDirectory });
      throw new ApiError('internal', 'Not built yet.');
    }
    if (input.preset !== null && (await readPreset(ctx.packageRoot, input.preset)) === null) {
      throw new ApiError('bad-request', 'That style preset is not available. Pick another or start without one.');
    }
    // Phase 2.5 §2.9: which system the new design gets. An explicit pick that is gone or a draft by now
    // is refused before anything is made (the dialog offered it as Ready). Unreadable systems are left out.
    const systems = choiceSystemsOf(await ensureSystemStore(ctx).list());
    if (input.system !== null && input.system !== 'none' && input.system !== 'ask' && input.system !== PROJECT_CHOICE) {
      const picked = systems.find((one) => one.id === input.system);
      if (picked === undefined) throw new ApiError('invalid', LINK_SYSTEM_GONE_MESSAGE);
      if (picked.status !== 'ready') throw new ApiError('invalid', linkDraftMessage(picked.name));
    }
    // Use-the-project spec §1.5: the project scan runs before the rules (cached and shared with `prepare`).
    const project = await instructions.discover(input.projectDirectory);
    const choice = effectiveSystemChoice({
      explicit: input.system,
      projectDirectory: input.projectDirectory,
      project: { state: project.state, found: project.sources.length > 0 },
      designsRoot: ctx.settings.root(),
      settings: ctx.settings.read(),
      systems,
      foldsCase: foldsCase(),
    });
    const created = await ctx.store.create({
      kind: input.kind,
      title: titleFromBrief(input.brief, input.kind),
      brief: input.brief,
      preset: input.preset,
      projectDirectory: input.projectDirectory,
    });
    // Phase 2.6 AD-5: filing at creation. Organisation only: it never changes `projectDirectory`,
    // RULES.md, the system choice or the chip, and a failure never fails the chip.
    const filing = input.filing === null ? undefined : { results: await fileNewDesign(created.slug, input.filing) };
    await applySystemChoice(created.slug, choice);
    // Re-read: the link wrote the copy and the decision the rules file reads.
    const record = choice.choice === 'none-silent' ? created : await ctx.store.get(created.slug);
    // The chip makes RULES.md mandatory reading, so a failure to write it is a failure of the chip.
    const { context, text } = await instructions.prepare(record);
    await writeRulesFile(record.path, text);
    const chip = buildChip(context, { slug: record.slug, mode: 'new', created: record.state.created });
    return filing === undefined ? { slug: record.slug, chip } : { slug: record.slug, chip, filing };
  });

  router.on('POST /designs/:slug/prompt', async ({ params, body }): Promise<PromptResponse> => {
    // A whiteboard has its own messages (AD-20): the board page, item ids and their text, read from board.json.
    const board = await whiteboardOrNull(ctx, params.slug);
    if (board !== null) return boardPrompt(ctx, board, body);
    // A data page has its own messages too (data technical §12.5): the `dc read` outline, never a row or a value.
    const data = await dataPageOrNull(ctx, params.slug);
    if (data !== null) return dataPrompt(ctx, data, body);
    const input = parsePromptBody(body);
    const record = await ctx.store.get(params.slug);
    const { context, text: rulesText } = await instructions.prepare(record);
    try {
      await writeRulesFile(record.path, rulesText);
    } catch (error) {
      // A refresh that fails (a file lock) leaves the earlier RULES.md in place; the message can still go out.
      ctx.log.warn('agent.rules-refresh-failed', { slug: record.slug, error: error instanceof Error ? error.message : String(error) });
    }
    const chip = buildChip(context, { slug: record.slug, mode: 'continue', created: record.state.created });
    const { design } = record;

    if (input.purpose === 'continue') {
      const openComments = design.comments.filter((comment) => comment.status === 'open').length;
      // No hand-edit block on a resume: nothing is asked, so nothing is cleared (§7.3).
      return { text: buildContinuePrompt({ title: design.title, kind: design.kind, folder: record.path, openComments }), commentIds: [], omitted: [], chip, handEdits: null, references: null };
    }

    // The user's hand edits since the last message ride along on every other purpose (§7.3).
    // A read only: the edits file is replaced atomically, and a damaged one reads as empty.
    const edits = await ensureEditService(ctx).editsFile.read(record.slug, record.path);
    const drawn = design.kind === 'canvas' ? await ensureDrawingsStore(ctx).ledger.read(record.slug, record.path) : { ledger: [], dropped: 0 };
    // Phase 3 AD-15: the references added, removed or re-noted since the last message. Reading them
    // brings the record in line with the folder (an agent's or a file manager's change is found here).
    const ledger = await ensureReferences(ctx)
      .pending(record.slug)
      .catch((error: unknown) => {
        // The message still goes out; the same changes are found next time.
        ctx.log.warn('agent.references-pending-failed', { slug: record.slug, error: error instanceof ApiError ? error.code : ((error as NodeJS.ErrnoException | null)?.code ?? 'unknown') });
        return [];
      });
    const block: Blocks = { hand: handBlockOf(edits, drawn), refs: buildReferencesBlock(ledger) };
    const compact: Blocks = {
      hand: block.hand === null ? null : handBlockOf(edits, drawn, true),
      refs: block.refs === null ? null : buildReferencesBlock(ledger, { compact: true }),
    };

    if (input.purpose === 'restyle' || input.purpose === 'system-update') {
      // Phase 2.5 §8.5: the names and the changes are read from the two copies (the before
      // version's and the live one), never from the request. Safe: parsePromptBody set `before`.
      const before = input.before as string;
      const { source } = await ensureVersionsService(ctx).readTree(record.slug, before);
      const oldCopyBytes = await source.read(`${COPY_DIR}/COPY.json`);
      const oldCopy = oldCopyBytes === null ? null : parseCopyRecordText(oldCopyBytes.bytes.toString('utf8'));
      const nowCopy = await readCopyRecord(record.path);
      const from = oldCopy?.name ?? null;
      const to = nowCopy.kind === 'ok' ? nowCopy.record.name : null;
      if (input.purpose === 'restyle') {
        if (from === null && to === null) throw new ApiError('invalid', "This design's design system didn't change.");
        const text = buildDesignRestylePrompt({ title: design.title, kind: design.kind, folder: record.path, from, to, maxChars: budgetFor(block) });
        return { text: withBlocks(block, text), commentIds: [], omitted: [], chip, handEdits: handEditsOf(block), references: referencesOf(block) };
      }
      if (nowCopy.kind !== 'ok') throw new ApiError('invalid', LINK_NO_COPY_MESSAGE);
      const oldCss = await source.read(`${COPY_DIR}/tokens.css`);
      const oldJson = await source.read(`${COPY_DIR}/system.json`);
      const nowCss = await readTokensFile(record.path, [COPY_DIR, 'tokens.css']);
      const nowJson = await readTokensFile(record.path, [COPY_DIR, 'system.json'], SYSTEM_JSON_MAX_BYTES);
      const tokens = tokenDiff(oldCss === null ? null : oldCss.bytes.toString('utf8'), nowCss.kind === 'read' ? nowCss.text : null);
      const components = componentDiff(oldJson === null ? null : oldJson.bytes.toString('utf8'), nowJson.kind === 'read' ? nowJson.text : null);
      const changed = tokens.changed.length + tokens.added.length + tokens.removed.length + components.changed.length + components.added.length + components.removed.length;
      if (changed === 0) throw new ApiError('invalid', 'Nothing changed between the two copies; the design is already up to date.');
      const text = buildDesignSystemUpdatePrompt({
        title: design.title,
        kind: design.kind,
        folder: record.path,
        name: nowCopy.record.name,
        revision: nowCopy.record.revision,
        tokens: { added: tokens.added, changed: tokens.changed.map((change) => change.name), removed: tokens.removed },
        components,
        maxChars: budgetFor(block),
      });
      return { text: withBlocks(block, text), commentIds: [], omitted: [], chip, handEdits: handEditsOf(block), references: referencesOf(block) };
    }

    if (input.purpose === 'offline') {
      const external = await collectExternal(ctx, record);
      if (external.urls.length === 0) throw new ApiError('invalid', "This design doesn't load anything from the internet.");
      const text = buildOfflinePrompt({ title: design.title, kind: design.kind, folder: record.path, external, maxChars: budgetFor(block) });
      return { text: withBlocks(block, text), commentIds: [], omitted: [], chip, handEdits: handEditsOf(block), references: referencesOf(block) };
    }

    if (input.purpose === 'ask') {
      const { element } = input;
      if (element !== null) {
        if (element.screen !== null && !design.screens.some((screen) => screen.id === element.screen)) {
          throw new ApiError('bad-request', 'That element is on a screen this design does not have.');
        }
        if (element.viewport !== PAGE_FILL_VIEWPORT_ID && !design.viewports.some((viewport) => viewport.id === element.viewport)) {
          throw new ApiError('bad-request', 'That element was picked at a viewport this design does not have.');
        }
      }
      const drawings = design.kind === 'canvas' ? await pickedDrawings(record.path, design, input.drawings ?? []) : [];
      // The words are never cut: the element detail goes first (the builder's ladder), then the
      // blocks shrink to their compact forms, then they go and their ledgers stay for next time.
      let over = 0;
      for (const use of blockLadder(block, compact, true)) {
        try {
          const { text } = buildAskPrompt({ title: design.title, kind: design.kind, folder: record.path, screens: design.screens, viewports: design.viewports, text: input.text, element, drawings, maxChars: budgetFor(use) });
          return { text: withBlocks(use, text), commentIds: [], omitted: [], chip, handEdits: handEditsOf(use), references: referencesOf(use) };
        } catch (error) {
          if (!(error instanceof AskTooLongError)) throw error;
          over = error.over;
        }
      }
      throw new ApiError('invalid', `Your message is ${over} characters too long for the chat. Shorten it and send again.`);
    }
    if (input.purpose === 'checks') {
      // The findings the Checks badge counts, errors and warnings only: findings about files that changed since a render are not asked for.
      const checks = await ensureChecksService(ctx).forPrompt(record.slug);
      const counted = checks.findings.filter((finding) => finding.severity !== 'info');
      if (counted.length === 0) throw new ApiError('invalid', 'There is nothing to fix.');
      const base = {
        title: design.title,
        kind: design.kind,
        folder: record.path,
        findings: sortFindings(counted),
        renderStale: checks.renderStale,
        checkCommand: context.checkCommand,
      };
      // Findings had to go: give them the room back, a block step at a time.
      let used = block;
      let prompt = buildChecksPrompt({ ...base, maxChars: budgetFor(used) });
      for (const step of blockLadder(block, compact, false).slice(1)) {
        if (prompt.omitted === 0) break;
        used = step;
        prompt = buildChecksPrompt({ ...base, maxChars: budgetFor(used) });
      }
      return { text: withBlocks(used, prompt.text), commentIds: [], omitted: [], chip, handEdits: handEditsOf(used), references: referencesOf(used) };
    }

    // Validate the comment choice before spending time on the scan.
    const comments = selectComments(design.comments, input.commentIds);
    const base = {
      title: design.title,
      kind: design.kind,
      folder: record.path,
      screens: design.screens,
      viewports: design.viewports,
      comments,
      anchorStates: input.anchorStates,
      external: await collectExternal(ctx, record),
    };
    let used = block;
    let prompt = buildRevisionPrompt({ ...base, maxChars: budgetFor(used) });
    // Anchor text had to be shortened (level 2): the hand edits go compact. Comments had to go
    // (level 3): the references go compact, then go, before any comment is left out.
    for (const step of blockLadder(block, compact, false).slice(1)) {
      const needed = step.refs === used.refs ? 2 : 3;
      if (prompt.level < needed) break;
      used = step;
      prompt = buildRevisionPrompt({ ...base, maxChars: budgetFor(used) });
    }
    return { text: withBlocks(used, prompt.text), commentIds: prompt.commentIds, omitted: prompt.omitted, chip, handEdits: handEditsOf(used), references: referencesOf(used) };
  });

  router.on('POST /pages/from-message', async ({ body }): Promise<FromMessageResponse> => {
    const input = parseFromMessageBody(body);
    const messageText = ctx.uploads.take(input.uploadId);
    const html = extractHtml(messageText);
    if (html === null) throw new ApiError('no-html', 'This message has no HTML code block to open as a page.');
    const record = await ctx.store.create({
      kind: 'page',
      title: derivePageTitle(messageText, html, input.sessionTitle),
      brief: '',
      preset: null,
      projectDirectory: input.directory,
      sessionId: input.sessionId,
      html,
    });
    // The background action opens the rail next; the rail takes this on mount or on `added`.
    if (input.open) leaveOpenRequest(record.slug, 'view');
    return { slug: record.slug, title: record.design.title };
  });

  // native-extras §3.3: "Open as page in Design Chamber" on a Files row. The importer checks the
  // body, reads only the picked file and the local files it uses from its own folder, and writes
  // only a new design (src/service/file-page.ts). Here: the open request, as for a message, plus
  // `open` so a rail that is already up takes it (a reused page fires no `added`).
  router.on('POST /pages/from-file', async ({ body }): Promise<FromFileResponse> => {
    const result = await filePages.open(body);
    leaveOpenRequest(result.slug, 'view');
    ctx.hub.emit({ slug: result.slug, kind: 'open' });
    return result;
  });

  // A Work Status row or a chat block: open an existing design in the rail. The `open` event
  // reaches a rail that is already up; one opened next takes the request on mount.
  router.on('POST /open-request', async ({ body }): Promise<OkResponse> => {
    const parsed = parseOpenRequestBody(body);
    if ('system' in parsed) {
      // The id passed SYSTEM_ID_PATTERN; the system store resolves it under the root (containment).
      try {
        await ensureSystemStore(ctx).dir(parsed.system);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'not-found') throw new ApiError('not-found', SYSTEM_GONE_MESSAGE);
        throw error;
      }
      leaveSystemRequest(parsed.system, parsed.target);
      ctx.hub.emit({ slug: null, kind: 'open' });
      return { ok: true };
    }
    const { slug, intent } = parsed;
    try {
      await ctx.store.dir(slug);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not-found') throw new ApiError('not-found', 'That design is no longer in your Designs folder.');
      // Any item this build opens: a data page (AD-D18, a click on an embedded part) or a whiteboard, from its card in a
      // chat. The item store's own guard judges it (slug pattern, inside the root, the folder's type); an item this
      // build can't open keeps its 409.
      if (!(error instanceof NotADesignError)) throw error;
      await ensureArtifactStore(ctx).assertKnownType(slug);
    }
    leaveOpenRequest(slug, intent);
    ctx.hub.emit({ slug, kind: 'open' });
    return { ok: true };
  });

  router.on('DELETE /open-request', (): OpenRequestResponse => {
    const taken = openRequest !== null && Date.now() - openRequest.at <= OPEN_REQUEST_TTL_MS ? openRequest.request : null;
    openRequest = null;
    return { request: taken };
  });
}
