// WP1 — GET /designs, POST /designs, GET /designs/:slug, PATCH /designs/:slug, DELETE /designs/:slug,
// POST /loose/import (docs/SPEC.md §7, §9.3; documentation/specs/agent-guidance-and-pages.md §3.5).

import { realpath } from 'node:fs/promises';
import path from 'node:path';

import type {
  CreateDesignBody,
  CreateDesignResponse,
  DeleteDesignResponse,
  DesignDetailResponse,
  DesignListResponse,
  ImportLooseResponse,
  PatchDesignBody,
  PatchDesignResponse,
} from '../../shared/api.ts';
import {
  BRIEF_MAX,
  CREATE_INLINE_HTML_MAX,
  PRESET_ID_PATTERN,
  SESSION_ID_MAX,
  TITLE_MAX,
  UPLOAD_ID_PATTERN,
} from '../../shared/limits.ts';
import type { ArtifactTypeSpec } from '../../shared/artifact-types.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { isChatFolder } from '../../shared/path-compare.ts';
import type { DesignKind } from '../../shared/types.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError, type Router } from '../http.ts';
import { createProjectFolderStats, normalizeProjectDirectory, PROJECT_UNUSABLE } from '../folders.ts';
import { createLooseImporter, listLooseHtml, type LooseList } from '../loose.ts';
import { designSystemSummary, type IndexedSystem } from '../../shared/system-copy.ts';
import { isDirectory } from '../root.ts';
import { ensureLinkService } from '../systems/link.ts';
import { projectPicked } from '../data/approvals.ts';
import { unsupportedMessage } from '../artifacts/registry.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import { readLayoutView } from '../layout-file.ts';
import { projectDirectoryOf } from './chat.ts';

const isBodyRecord = (body: unknown): body is Record<string, unknown> =>
  typeof body === 'object' && body !== null && !Array.isArray(body);

const optionalText = (value: unknown, max: number, label: string): string | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > max) {
    throw new ApiError('bad-request', `The ${label} must be text of at most ${max} characters.`);
  }
  return value;
};

/** Request input from our own same-version guests: the new names only (the `artifact` alias is for files on disk). */
const isKind = (value: unknown): value is DesignKind => value === 'page' || value === 'canvas';

const validateCreate = (ctx: ServiceContext, body: unknown): CreateDesignBody => {
  if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The new-design request must be a JSON object.');
  if (!isKind(body.kind)) throw new ApiError('bad-request', 'A design is either a "page" or a "canvas".');

  const title = optionalText(body.title, TITLE_MAX, 'title');
  const brief = optionalText(body.brief, BRIEF_MAX, 'brief');
  const preset = optionalText(body.preset, 60, 'preset');
  const projectDirectory = body.projectDirectory === undefined ? undefined : projectDirectoryOf(body.projectDirectory);
  const sessionId = optionalText(body.sessionId, SESSION_ID_MAX, 'chat session id');
  if (title !== undefined && title !== null && title.trim().length === 0) throw new ApiError('bad-request', 'The title must not be empty.');
  if (preset !== undefined && preset !== null && !PRESET_ID_PATTERN.test(preset)) throw new ApiError('bad-request', 'That is not a preset id.');

  const html = body.html;
  const uploadId = body.uploadId;
  if (body.kind === 'canvas' && (html !== undefined || uploadId !== undefined)) {
    throw new ApiError('bad-request', 'A canvas starts as an empty folder; only pages take initial HTML.');
  }
  let initialHtml: string | undefined;
  if (typeof html === 'string') {
    if (html.length > CREATE_INLINE_HTML_MAX) {
      throw new ApiError('too-large', `Initial HTML over ${CREATE_INLINE_HTML_MAX.toLocaleString('en-US')} characters must arrive as an upload.`);
    }
    initialHtml = html;
  } else if (html !== undefined) {
    throw new ApiError('bad-request', 'The initial HTML must be text.');
  }
  if (uploadId !== undefined) {
    if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', 'That is not an upload id.');
    if (initialHtml !== undefined) throw new ApiError('bad-request', 'Send the initial HTML either inline or as an upload, not both.');
    // take() throws not-found (unknown/expired) or conflict (incomplete) itself.
    initialHtml = ctx.uploads.take(uploadId);
  }

  return {
    kind: body.kind,
    ...(title !== undefined && title !== null ? { title } : {}),
    ...(brief !== undefined && brief !== null ? { brief } : {}),
    ...(preset !== undefined ? { preset } : {}),
    ...(projectDirectory !== undefined ? { projectDirectory } : {}),
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(initialHtml !== undefined ? { html: initialHtml } : {}),
  };
};

/** A new name: 1 to `TITLE_MAX` characters of text, trimmed. */
const titleOf = (value: unknown): string => {
  const title = optionalText(value, TITLE_MAX, 'title');
  if (title === null || title === undefined || title.trim().length === 0) throw new ApiError('bad-request', 'The title must be 1–120 characters of text.');
  return title.trim();
};

const validatePatch = (body: unknown): PatchDesignBody => {
  if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The update must be a JSON object.');
  const patch: PatchDesignBody = {};
  let fields = 0;
  if (body.title !== undefined) {
    patch.title = titleOf(body.title);
    fields += 1;
  }
  if (body.sessionId !== undefined) {
    patch.sessionId = optionalText(body.sessionId, SESSION_ID_MAX, 'chat session id');
    fields += 1;
  }
  if (body.projectDirectory !== undefined) {
    patch.projectDirectory = projectDirectoryOf(body.projectDirectory);
    fields += 1;
  }
  if (fields === 0) throw new ApiError('bad-request', 'Say what to change: "title", "sessionId" and/or "projectDirectory".');
  return patch;
};

/**
 * The project a data page is linked to: a folder that is there, by its full path, and none of the ones that are no
 * project (the designs folder or inside it, a drive, a chat's own folder), also when a link leads there. The agent will
 * be started in it, so anything else is refused. Kept as it was picked, the name OpenChamber knows the project by.
 */
const linkedProjectOf = async (value: unknown, root: string): Promise<string> => {
  const picked = normalizeProjectDirectory(value, root);
  const real = picked === null || !path.isAbsolute(picked) ? null : await realpath(picked).catch(() => null);
  const directory = real === null ? null : normalizeProjectDirectory(real, await realpath(root).catch(() => root));
  if (picked === null || directory === null || path.parse(directory).root === directory || isChatFolder(picked) || isChatFolder(directory) || !(await isDirectory(directory))) throw new ApiError('bad-path', PROJECT_UNUSABLE);
  return picked;
};

const ARTIFACT_PATCH_KEYS: readonly string[] = ['title', 'sessionId', 'projectDirectory'];

/**
 * The body of a new-type item's `PATCH /designs/:slug`: its name, its chat link and, for a data page, its project (its
 * refresh chat runs there; any other type answers its "can't do that" sentence). The store refuses a name or a link the
 * type does not offer. Strict: a JSON object of known keys, a title as a design's, and a session id that is one
 * printable word of 1 to `SESSION_ID_MAX` characters (or `null` to unlink). Nothing else reaches the store.
 */
const validateArtifactPatch = async (body: unknown, spec: Readonly<ArtifactTypeSpec>, root: string): Promise<PatchDesignBody> => {
  if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The update must be a JSON object.');
  if (Object.keys(body).some((key) => !ARTIFACT_PATCH_KEYS.includes(key))) throw new ApiError('bad-request', 'Say what to change: "title" and/or "sessionId".');
  if (body.projectDirectory !== undefined && spec.id !== 'data') throw new ApiError('conflict', unsupportedMessage(spec));
  const patch: PatchDesignBody = body.title === undefined ? {} : { title: titleOf(body.title) };
  if (body.projectDirectory !== undefined) patch.projectDirectory = await linkedProjectOf(body.projectDirectory, root);
  const { sessionId } = body;
  if (sessionId === undefined && Object.keys(patch).length > 0) return patch;
  if (sessionId === null) return { ...patch, sessionId: null };
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > SESSION_ID_MAX || /\s/.test(sessionId) || stripDisplayControls(sessionId) !== sessionId) {
    throw new ApiError('bad-request', `The chat id must be one word of at most ${SESSION_ID_MAX} characters, or null.`);
  }
  return { ...patch, sessionId };
};

/**
 * Registers:
 * - 'GET /designs'
 * - 'POST /designs'
 * - 'GET /designs/:slug'
 * - 'PATCH /designs/:slug'
 * - 'DELETE /designs/:slug'
 * - 'POST /loose/import'
 * Every slug is validated by pattern and resolved through the containment function by the
 * store before any filesystem access.
 */
export function registerDesignsRoutes(router: Router, ctx: ServiceContext): void {
  const looseImporter = createLooseImporter({ settings: ctx.settings, store: ctx.store, selfWrites: ctx.selfWrites, log: ctx.log });
  const projectFolders = createProjectFolderStats();

  router.on('GET /designs', async ({ query }): Promise<DesignListResponse> => {
    const q = query.get('q') ?? undefined;
    const kindParam = query.get('kind') ?? undefined;
    if (kindParam !== undefined && !isKind(kindParam)) throw new ApiError('bad-request', 'The kind filter is "page" or "canvas".');
    const root = ctx.settings.root();
    const listed = await ctx.store.list({ ...(q !== undefined ? { q } : {}), ...(kindParam !== undefined ? { kind: kindParam } : {}) });
    // Phase 2.5 §2.7: each copy's line joined with the systems index (current name, draft or deleted, update available).
    // When the systems can't be read the copy's own line stays (never a false "deleted").
    let systems: IndexedSystem[] | null = null;
    if (listed.some((design) => design.system)) {
      try {
        systems = await ensureLinkService(ctx).indexed();
      } catch (error) {
        ctx.log.warn('systems.index-unavailable', { error: error instanceof Error ? error.message : String(error) });
      }
    }
    const designs = listed.map((design) => ({ ...design, system: design.system && systems !== null ? designSystemSummary(design.system, systems) : (design.system ?? null) }));
    // The loose-file banner is a hint: if the root cannot be listed for it, the designs still show.
    const loose = await listLooseHtml(root).catch((error: unknown): LooseList => {
      ctx.log.warn('loose.list-failed', { error: error instanceof Error ? error.message : String(error) });
      return { files: [], total: 0 };
    });
    // Phase 4 §A.4 List: every artifact.json folder, known or not, beside the pages and canvases. The kind filter
    // and search are the designs' own; the library filters new types itself.
    const artifacts = kindParam !== undefined ? [] : await ensureArtifactStore(ctx).list();
    return { root, designs, loose, projectFolders: await projectFolders(designs), artifacts };
  });

  router.on('POST /loose/import', async ({ body }): Promise<ImportLooseResponse> => {
    if (!isBodyRecord(body)) throw new ApiError('bad-request', 'The import request must be a JSON object.');
    return looseImporter.importFile(body.name);
  });

  router.on('POST /designs', async ({ body }): Promise<CreateDesignResponse> => {
    const record = await ctx.store.create(validateCreate(ctx, body));
    return { slug: record.slug, path: record.path, design: record.design };
  });

  // Phase 4 §A.4 Routes: the generic routes classify the folder first. An unknown item answers 409 with nothing
  // read beyond the classification; a known item of a new type is the artifact store's.
  router.on('GET /designs/:slug', async ({ params }): Promise<DesignDetailResponse> => {
    const item = await ensureArtifactStore(ctx).assertKnownType(params.slug);
    // The detail of a new type (`ArtifactDetail`) needs the route's answer type widened in api.ts first.
    if (item.as === 'artifact') throw new ApiError('conflict', unsupportedMessage(item.spec));
    const record = await ctx.store.get(params.slug);
    return {
      slug: record.slug,
      path: record.path,
      design: record.design,
      pending: record.pending,
      files: record.files,
      warnings: record.warnings,
      screensStamp: record.screensStamp,
      designJson: record.designJson,
      // Phase 4 AD-C1: a canvas's arrangement; a page has none.
      layout: record.design.kind === 'canvas' ? await readLayoutView(record.path, ctx.log) : null,
    };
  });

  router.on('PATCH /designs/:slug', async ({ params, body }): Promise<PatchDesignResponse> => {
    const artifacts = ensureArtifactStore(ctx);
    const item = await artifacts.assertKnownType(params.slug);
    // A new type's item keeps its name in artifact.json and its chat link in its own state
    // (`.chamber/artifact-state.json`). The store refuses what the type does not offer with its sentence. Nothing is
    // written for a refusal.
    if (item.as === 'artifact') {
      const patch = await validateArtifactPatch(body, item.spec, ctx.settings.root());
      const artifact = await artifacts.patch(params.slug, patch);
      if (typeof patch.projectDirectory === 'string') await projectPicked(ctx, params.slug, patch.projectDirectory);
      return { design: null, artifact };
    }
    const patch = validatePatch(body);
    const record = await ctx.store.patch(params.slug, patch);
    return { design: record.design };
  });

  router.on('DELETE /designs/:slug', async ({ params }): Promise<DeleteDesignResponse> => {
    const artifacts = ensureArtifactStore(ctx);
    const item = await artifacts.assertKnownType(params.slug);
    return { trashedTo: item.as === 'artifact' ? await artifacts.trash(params.slug) : await ctx.store.trash(params.slug) };
  });
}
