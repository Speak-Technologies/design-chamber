// The `handoff` export job (documentation/specs/phase-3-technical.md AD-13; requirement spec item 16,
// B16-1, B16-2): the bundle a coding chat builds from, made in a staging folder under the design's
// `.chamber/`, optionally zipped into the export folder, then swapped into `<design>/handoff/` as a
// whole (`swap.ts`). Any failure before the swap leaves the previous `handoff/` as it was.
//
// What goes in: only class `design` files the current screens read (never `.chamber/`, `.versions/`,
// `references/`, `handoff/`), Current of each direction row, written screens, every size. Pictures and
// copy need the offline check browser; without one the bundle is made without them and says so. The
// project folder (B16-2) is only read, through the systems scan the service already runs, and only
// when it passes the scan folder rules (outside the designs root, not a drive root).
//
// Everything a file of the bundle says about the design is untrusted text: it goes through
// `handoffText` / `mdText` (one line, no controls, no home folder, no secret shape, clipped).

import { mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { HandoffOptions } from '../../shared/api.ts';
import { buildHandoffIndex, buildHandoffPrompt, type HandoffIndexComment, type HandoffIndexScreen } from '../../shared/agent/handoff-prompt.ts';
import { exportFileName } from '../../shared/export-names.ts';
import { HANDOFF_BUNDLE_BYTES_MAX, PAGE_FILL_VIEWPORT_ID, PROJECT_DIRECTORY_MAX } from '../../shared/limits.ts';
import type { DesignJson } from '../../shared/types.ts';
import { createLiveFileSource } from '../bundle.ts';
import type { DesignRecord, ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { foldsCase, resolveInside, resolvePlainTarget } from '../paths.ts';
import { ensureScanJobs } from '../systems/extract.ts';
import { ensureSystemStore } from '../systems/store.ts';
import { validateScanFolder } from '../systems/scan-folder.ts';
import { ensureVersionsService } from '../versions.ts';
import { writeZipFile, type ZipSource } from '../zip.ts';
import { JobFailed, type ExportKindHandler, type JobOutcome, type JobRun } from '../export/jobs.ts';
import { sanitizeExportProbe } from '../export/probe-sanitize.ts';
import { renderItems, type PictureKindsDeps, type RenderItem } from '../export/runners.ts';
import { copyMd, type CopyScreen } from './copy-md.ts';
import { interactionsMd, screenLinks } from './interactions-md.ts';
import { NOTHING_TO_HAND_OFF, planHandoff, screenChanges, type HandoffPlan, type PlannedScreen } from './plan.ts';
import { ensureHandoffSessions, readHandoffRecord, writeHandoffRecord, type HandoffRecord } from './record.ts';
import { assertReplaceable, BUNDLE_DIR, COMPLETE_MARKER, makeStaging, recoverHandoff, swapIntoPlace } from './swap.ts';
import { folderInProject, locationOf, readRepoSystem, systemTokensOf, type RepoSystemReader } from './repo-system.ts';
import { matchTokens, type ProjectToken, type TokenMap } from './token-map.ts';
import { componentsMd, readHandoffTokens, tokenFiles } from './tokens.ts';

export const BAD_HANDOFF_OPTIONS = "That handoff request isn't one Design Chamber understands.";
export const NO_PICTURES_NOTE = 'Pictures and copy need Chrome, Edge or Chromium.';
export const HANDOFF_STOPPED = 'The handoff was stopped.';
export const UNEXPECTED_HANDOFF = "Couldn't prepare the handoff because something went wrong. The previous handoff folder is unchanged. Try again.";
export const BUNDLE_TOO_LARGE = "The handoff would be over 500 MB, so it wasn't made. Remove large files the screens don't need, then try again.";
const NOTES_FILE = 'INTERACTIONS.md';
const NOTES_BYTES_MAX = 256 * 1024;
const BUILDS_KEPT = 20;

/** The options, checked to the last field (`routes/export-jobs.ts` checks only the envelope). */
export const parseHandoffOptions = (raw: unknown): HandoffOptions => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ApiError('bad-request', BAD_HANDOFF_OPTIONS);
  const options = raw as Record<string, unknown>;
  const keys = ['projectDirectory', 'onlyChanged', 'zip'];
  if (Object.keys(options).some((key) => !keys.includes(key)) || keys.some((key) => !Object.hasOwn(options, key))) throw new ApiError('bad-request', BAD_HANDOFF_OPTIONS);
  const { projectDirectory, onlyChanged, zip } = options;
  if (typeof onlyChanged !== 'boolean' || typeof zip !== 'boolean') throw new ApiError('bad-request', BAD_HANDOFF_OPTIONS);
  if (projectDirectory !== null && (typeof projectDirectory !== 'string' || projectDirectory.trim() === '' || projectDirectory.length > PROJECT_DIRECTORY_MAX || /[\u0000-\u001f\u007f]/.test(projectDirectory))) {
    throw new ApiError('bad-request', BAD_HANDOFF_OPTIONS);
  }
  return { projectDirectory, onlyChanged, zip };
};

// ---- what a finished job leaves for `POST /handoff/started` ----

export type BuiltHandoff = { jobId: string; slug: string; at: string; bundlePath: string; files: Record<string, string>; versionId: string | null };

const builds = new WeakMap<object, Map<string, BuiltHandoff>>();

const buildsOf = (ctx: object): Map<string, BuiltHandoff> => {
  const existing = builds.get(ctx);
  if (existing !== undefined) return existing;
  const created = new Map<string, BuiltHandoff>();
  builds.set(ctx, created);
  return created;
};

/** The bundle a finished handoff job built, or null (unknown job, another design, a service restart). */
export const builtHandoff = (ctx: object, jobId: string): BuiltHandoff | null => buildsOf(ctx).get(jobId) ?? null;

/** The design's newest finished handoff in memory: an older build's folder has been replaced since. */
export const newestBuiltHandoff = (ctx: object, slug: string): BuiltHandoff | null => {
  let newest: BuiltHandoff | null = null;
  for (const built of buildsOf(ctx).values()) if (built.slug === slug) newest = built; // insertion order: last wins
  return newest;
};

const remember = (ctx: object, built: BuiltHandoff): void => {
  const map = buildsOf(ctx);
  map.set(built.jobId, built);
  while (map.size > BUILDS_KEPT) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
};

// ---- helpers ----

/** The design's live bundle folder, the absolute path the prompt and HANDOFF.md name. */
export const bundlePathOf = (designDir: string): string => path.join(designDir, BUNDLE_DIR);

/** The design's saved version the handoff is (the newest, when nothing changed since); null otherwise. */
export const currentVersion = async (ctx: ServiceContext, slug: string): Promise<{ id: string; n: number } | null> => {
  try {
    const listed = await ensureVersionsService(ctx).list(slug);
    const newest = listed.versions[0];
    return listed.dirty || newest === undefined ? null : { id: newest.id, n: newest.n };
  } catch {
    return null;
  }
};

/** Project tokens for B16-2, through the systems scan (read only); throws when the folder breaks the scan rules. */
const scanProjectTokens = async (ctx: ServiceContext, directory: string): Promise<ProjectToken[]> => {
  const real = await validateScanFolder(directory, ctx.settings.root());
  const result = await ensureScanJobs(ctx).runInternal('drift', real, []);
  return result.tokens.map((token) => ({ name: token.name, light: token.light, file: token.file }));
};

const viewportLabel = (design: DesignJson, id: string): string => (id === PAGE_FILL_VIEWPORT_ID ? 'Full width' : (design.viewports.find((viewport) => viewport.id === id)?.label ?? id));

const openComments = (design: DesignJson): HandoffIndexComment[] =>
  design.comments
    .filter((comment) => comment.status === 'open')
    .map((comment) => ({
      screen: comment.screen === null ? null : (design.screens.find((screen) => screen.id === comment.screen)?.title ?? comment.screen),
      viewport: viewportLabel(design, comment.viewport),
      body: comment.body,
      created: comment.created,
    }));

/** `screens/<screen>-<viewport>.png` (a page's screen is `page`). */
const pictureName = (screen: PlannedScreen, viewportId: string): string => `screens/${screen.id ?? 'page'}-${viewportId}.png`;

/** Where a design file goes: HTML and CSS under `source/`, everything else under `assets/` (one `assets/` prefix, never two). */
export const bundleRelOf = (rel: string): string => (/\.(?:html?|css)$/i.test(rel) ? `source/${rel}` : rel.startsWith('assets/') ? rel : `assets/${rel}`);

/**
 * `wanted`, or `-2`, `-3`… before its extension when that name is already in `taken` (compared without
 * case: Windows and macOS fold it). Two sources can join to one name (screens `home` and `home-wide` at
 * `wide-laptop` and `laptop`; `logo.png` and `assets/logo.png`), and the bundle never replaces a file (KI-49).
 * Adds the answer to `taken`.
 */
export const uniqueBundleName = (taken: Set<string>, wanted: string): string => {
  const slash = wanted.lastIndexOf('/');
  const dot = wanted.lastIndexOf('.');
  const cut = dot > slash + 1 ? dot : wanted.length;
  let name = wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${wanted.slice(0, cut)}-${n}${wanted.slice(cut)}`;
  taken.add(name.toLowerCase());
  return name;
};

/** A staging folder writer: contained, never replaces, counts bytes against the bundle cap. */
const stagingWriter = (staging: string) => {
  const written: string[] = [];
  let bytes = 0;
  return {
    written,
    put: async (rel: string, data: string | Buffer): Promise<void> => {
      const buffer = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
      bytes += buffer.length;
      if (bytes > HANDOFF_BUNDLE_BYTES_MAX) throw new JobFailed('too-large', BUNDLE_TOO_LARGE);
      const target = await resolveInside(staging, rel.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buffer, { flag: 'wx' });
      written.push(rel);
    },
  };
};

/** The design agent's notes file, or null (none, a link, too large, unreadable). */
const readNotes = async (designDir: string): Promise<string | null> => {
  try {
    const file = await resolvePlainTarget(designDir, [NOTES_FILE], { allowAbsent: true });
    const info = await stat(file);
    if (!info.isFile() || info.size > NOTES_BYTES_MAX) return null;
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
};

// ---- the job ----

export type HandoffKindDeps = PictureKindsDeps & {
  ctx: ServiceContext;
  /** B16-2 project tokens; default the systems scan. Test seam. */
  projectTokens?: (directory: string) => Promise<ProjectToken[]>;
  /** KI-50: the repo-backed system behind the design's copy; default the system store (read only). Test seam. */
  repoSystem?: RepoSystemReader;
  now?: () => Date;
};

type Prep = { record: DesignRecord; plan: HandoffPlan; options: HandoffOptions; last: HandoffRecord | null; browserPath: string | null };

/** Pictures the job renders: every screen at every size it is made at, or none without a browser. */
const boardCount = (prep: Pick<Prep, 'browserPath' | 'plan'>): number => (prep.browserPath === null ? 0 : prep.plan.screens.reduce((sum, screen) => sum + screen.viewports.length, 0));

const prepare = async (deps: HandoffKindDeps, slug: string, options: HandoffOptions): Promise<Prep> => {
  const record = await deps.store.get(slug);
  if (record.designJson === 'invalid') throw new ApiError('invalid', "This design's design.json can't be read, so it can't be handed off. Ask the agent to fix it.");
  await assertReplaceable(record.path);
  const plan = await planHandoff(record, foldsCase());
  if (plan.screens.length === 0) throw new ApiError('invalid', NOTHING_TO_HAND_OFF);
  return { record, plan, options, last: await readHandoffRecord(record.path), browserPath: deps.browserPath() };
};

const run = async (deps: HandoffKindDeps, prep: Prep, job: JobRun): Promise<JobOutcome> => {
  const { ctx } = deps;
  const { record, plan, options, last } = prep;
  const design = plan.design;
  const designDir = record.path;
  const source = createLiveFileSource(designDir);
  const now = deps.now?.() ?? new Date();
  const stopped = (): void => {
    if (job.signal.aborted) throw new JobFailed('aborted', HANDOFF_STOPPED);
  };

  // A swap a restart interrupted is finished first; this design's lane is ours until the job ends.
  await recoverHandoff(designDir);
  const staging = await makeStaging(designDir);
  const out = stagingWriter(staging);
  const notes: string[] = [];
  const failed: JobOutcome['failed'] = [];
  const total = boardCount(prep) + 1;
  /** Every name the bundle holds so far, lower-cased (`uniqueBundleName`). */
  const names = new Set<string>(['handoff.md', 'tokens.json', 'tokens.css', 'components.md', 'copy.md', 'interactions.md']);
  /** Design-relative file → its name in the bundle. */
  const bundled = new Map<string, string>();
  try {
    // Pictures and copy (AD-2: 1x, full length; the probe's copy per artboard).
    const pictures = new Map<string, string>();
    const copyScreens: CopyScreen[] = [];
    if (prep.browserPath !== null) {
      const boards = plan.screens.flatMap((screen) => screen.viewports.map((viewport) => ({ screen, viewport })));
      const probeSource = deps.exportProbe();
      const items: RenderItem[] = boards.map((board, index) => ({
        art: { file: board.screen.file, screen: board.screen.id, viewport: board.viewport, scale: 1 },
        output: {
          kind: 'file',
          stagedName: `h${index}.png`,
          spec: { viewport: board.viewport, length: 'full', deviceScale: 1, mode: 'picture', probe: probeSource === null ? null : { source: probeSource, options: { file: board.screen.file, links: false, copy: true, anchors: [] } } },
        },
      }));
      const delivery = await deps.openDelivery();
      try {
        const rendered = await renderItems(deps, {
          src: { record, design, source, exists: () => true, versionNumber: null, live: true },
          items,
          job,
          delivery,
          browserPath: prep.browserPath,
          counted: items.length + 1,
          progressLabel: (done, total) => `Preparing handoff: picture ${Math.min(done + 1, total - 1)} of ${total - 1}`,
        });
        stopped();
        const files = new Set(plan.screens.map((screen) => screen.file));
        for (const screen of plan.screens) {
          const sizes: CopyScreen['sizes'][number][] = [];
          for (const viewport of screen.viewports) {
            const index = boards.findIndex((board) => board.screen === screen && board.viewport === viewport);
            const done = rendered.done.get(index);
            if (done?.staged == null || done.size === null) {
              failed.push({ screen: screen.title, viewport: viewport.label, reason: rendered.reasons.get(index) ?? "It couldn't be rendered." });
              continue;
            }
            const name = uniqueBundleName(names, pictureName(screen, viewport.id));
            await out.put(name, await readFile(done.staged));
            await rm(done.staged, { force: true });
            pictures.set(`${screen.file}@${viewport.id}`, name);
            const probe = sanitizeExportProbe(done.probe, { files, width: done.size.cssWidth, height: done.size.cssHeight, anchorIds: new Set() });
            sizes.push({ label: viewport.label, copy: probe.copy });
          }
          copyScreens.push({ title: screen.title, sizes });
        }
        if (rendered.changed) notes.push('The design changed while the handoff was made. Hand off again for the latest.');
      } finally {
        await delivery.cleanup();
      }
    } else {
      notes.push(NO_PICTURES_NOTE);
    }
    const hasPictures = pictures.size > 0;
    const hasCopy = hasPictures && deps.exportProbe() !== null;
    job.progress(total - 1, total, 'Preparing handoff: writing the files');

    // The design's own files: screens and stylesheets under source/, what they read under assets/.
    const extras = ['tokens.css', 'system/system.css'];
    for (const rel of [...plan.screens.flatMap((screen) => screen.inputs), ...extras]) {
      if (bundled.has(rel)) continue;
      const file = await source.read(rel).catch(() => null);
      if (file === null) continue;
      const name = uniqueBundleName(names, bundleRelOf(rel));
      bundled.set(rel, name);
      await out.put(name, file.bytes);
    }
    stopped();

    // Tokens and components.
    const tokens = await readHandoffTokens(designDir, now.toISOString());
    const tokenText = tokenFiles(tokens.tokens);
    await out.put('tokens.json', tokenText.json);
    await out.put('tokens.css', tokenText.css);
    await out.put('components.md', componentsMd(tokens.components, tokens.system !== null && !tokens.system.damaged ? tokens.system.name : null));
    if (tokens.system?.damaged === true) notes.push(`The design's copy of its design system can't be read, so the tokens come from tokens.css.`);

    // Copy and interactions.
    if (hasCopy) await out.put('copy.md', copyMd(copyScreens));
    const titleOfFile = (file: string): string | null => plan.screens.find((screen) => screen.file === file)?.title ?? null;
    const linked: { title: string; links: ReturnType<typeof screenLinks> }[] = [];
    for (const screen of plan.screens) {
      const file = await source.read(screen.file).catch(() => null);
      linked.push({ title: screen.title, links: file === null ? [] : screenLinks({ title: screen.title, file: screen.file, html: file.bytes.toString('utf8') }, titleOfFile) });
    }
    await out.put('interactions.md', interactionsMd({ screens: linked, tweaks: design.tweaks, notes: await readNotes(designDir) }));

    // KI-50: a system that lives in a project repo is named with its folder, and is a second token source.
    const repoSystem = tokens.systemId === null ? null : await (deps.repoSystem ?? readRepoSystem(ensureSystemStore(ctx)))(tokens.systemId).catch(() => null);

    // B16-2: the token map, read only.
    let tokenMap: TokenMap | null = null;
    if (options.projectDirectory !== null) {
      let projectTokens: ProjectToken[] = [];
      try {
        projectTokens = await (deps.projectTokens ?? ((directory: string) => scanProjectTokens(ctx, directory)))(options.projectDirectory);
      } catch {
        projectTokens = []; // a folder the scan refuses or can't read: "No project tokens found".
      }
      if (repoSystem !== null) {
        const projectReal = await realpath(options.projectDirectory).catch(() => null);
        // Both sides are compared as real paths: a system home or temp folder reached through a symlink or a
        // Windows short name (RUNNER~1) would otherwise never read as inside the project.
        const systemReal = await realpath(repoSystem.directory).catch(() => repoSystem.directory);
        const folder = projectReal === null ? null : folderInProject({ directory: systemReal, folder: repoSystem.folder }, projectReal);
        if (folder !== null) projectTokens = [...projectTokens, ...systemTokensOf(repoSystem, folder)];
      }
      tokenMap = matchTokens(tokens.tokens, projectTokens);
    }
    stopped();

    // HANDOFF.md last: its presence makes the staging whole (recovery's test).
    const bundlePath = bundlePathOf(designDir);
    const changes = options.onlyChanged && last !== null ? screenChanges(plan, last) : null;
    const changedTitles = changes === null ? null : plan.screens.filter((_, index) => changes[index]?.state !== 'unchanged').map((screen) => screen.title);
    const comments = openComments(design);
    // The prompt names where the bundle is: the absolute folder on this machine, or (inside the ZIP, which
    // is shared) the ZIP's own folder, so no home folder name leaves the machine with it.
    const promptAt = (where: string): string => buildHandoffPrompt({
      title: design.title,
      bundlePath: where,
      viewports: design.viewports,
      changedScreens: changedTitles,
      tokenMap: tokenMap !== null && tokenMap.found,
      pictures: hasPictures,
      copy: hasCopy,
      openComments: comments.length,
    });
    const version = await currentVersion(ctx, record.slug);
    const indexScreens: HandoffIndexScreen[] = plan.screens.map((screen, index) => ({
      title: screen.title,
      description: screen.description,
      source: bundled.get(screen.file) ?? bundleRelOf(screen.file),
      sizes: screen.viewports.map((viewport) => ({ viewport, picture: pictures.get(`${screen.file}@${viewport.id}`) ?? null })),
      state: changes?.[index]?.state ?? null,
      sharedChanged: changes?.[index]?.shared ?? false,
    }));
    const flows = new Map<string, { name: string; steps: string[] }>();
    for (const screen of design.screens) {
      if (screen.flow === undefined || !plan.screens.some((planned) => planned.id === screen.id)) continue;
      const flow = flows.get(screen.flow.key) ?? { name: screen.flow.name, steps: [] };
      flow.steps.push(screen.title);
      flows.set(screen.flow.key, flow);
    }
    const project = options.projectDirectory ?? design.projectDirectory;
    const indexAt = (where: string): string =>
      buildHandoffIndex({
        prompt: promptAt(where),
        title: design.title,
        kind: design.kind,
        project: project === null ? null : path.basename(project),
        date: now.toISOString(),
        version: version?.n ?? null,
        viewports: design.viewports,
        screens: indexScreens,
        flows: [...flows.values()],
        directions: plan.directions,
        unwritten: plan.unwritten,
        system: tokens.system === null ? null : { ...tokens.system, location: repoSystem === null ? null : locationOf(repoSystem) },
        parts: { pictures: hasPictures, copy: hasCopy, components: tokens.components !== null },
        tokenMap,
        comments,
      });
    await out.put(COMPLETE_MARKER, indexAt(bundlePath));
    stopped();

    // Export bundle: the staged set as `<slug>-handoff.zip`, before the swap (AD-13 step 5).
    let zipPath: string | null = null;
    let zipBytes = 0;
    if (options.zip) {
      const delivery = await deps.openDelivery();
      try {
        const folder = `${record.slug}-handoff`;
        // HANDOFF.md inside the ZIP names the ZIP's folder, never this machine's absolute bundle path.
        const zipIndex = Buffer.from(indexAt(`${folder}/`), 'utf8');
        const sources: ZipSource[] = out.written.map((rel) => ({
          name: `${folder}/${rel}`,
          label: rel,
          read: async () => (rel === COMPLETE_MARKER ? zipIndex : readFile(await resolveInside(staging, rel.split('/')))),
        }));
        const staged = await delivery.staged('handoff.zip');
        await writeZipFile(staged, sources);
        zipBytes = (await stat(staged)).size;
        stopped();
        zipPath = await delivery.place(staged, exportFileName('handoff', { slug: record.slug }));
        if (delivery.note !== null) notes.push(delivery.note);
      } finally {
        await delivery.cleanup();
      }
    }

    stopped();
    await swapIntoPlace(designDir, staging);
    const built: BuiltHandoff = { jobId: job.id, slug: record.slug, at: now.toISOString(), bundlePath, files: Object.fromEntries(plan.hashes), versionId: version?.id ?? null };
    remember(ctx, built);
    if (zipPath !== null) {
      // A ZIP export is a handoff too (AD-13 step 6), with no chat.
      try {
        await writeHandoffRecord(designDir, { at: built.at, projectDirectory: options.projectDirectory, sessionId: null, promptSent: null, versionId: built.versionId, files: built.files, bundlePath });
        ensureHandoffSessions(ctx.store).set(record.slug, null);
      } catch (error) {
        ctx.log.warn('handoff.record-failed', { slug: record.slug, error: error instanceof Error ? error.name : 'unknown' });
      }
    }
    job.progress(total, total, 'Handoff ready');
    return { path: zipPath ?? bundlePath, bytes: zipBytes, failed, notes };
  } catch (error) {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    if (error instanceof JobFailed) throw error;
    if (error instanceof ApiError) throw new JobFailed('handoff-failed', `Couldn't prepare the handoff: ${error.message}`);
    // A disk error or a bug: the previous bundle is untouched; the log names the design and the error kind only.
    ctx.log.warn('handoff.build-failed', { slug: record.slug, error: error instanceof Error ? error.name : 'unknown', code: (error as NodeJS.ErrnoException | null)?.code ?? null });
    throw new JobFailed('handoff-failed', UNEXPECTED_HANDOFF);
  }
};

/** The `handoff` kind for `createExportJobs` (export lane: one export or handoff per design at a time). */
export const createHandoffKind = (deps: HandoffKindDeps): ExportKindHandler => ({
  lane: 'export',
  prepare: async (body) => {
    if (body.kind !== 'handoff') throw new ApiError('bad-request', 'That is not this kind of export.');
    const options = parseHandoffOptions(body.options);
    const prep = await prepare(deps, body.slug, options);
    return { title: prep.plan.design.title, total: boardCount(prep) + 1, label: 'Waiting to prepare the handoff', run: (job) => run(deps, prep, job) };
  },
});
