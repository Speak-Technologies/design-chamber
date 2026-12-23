// The composed service (docs/SPEC.md §9.7): every lane's real module wired into one
// ServiceContext and every lane's routes registered on one router. `main.ts` serves it as the
// host's service process; integration tests compose it in-process the same way.

import { randomUUID } from 'node:crypto';

import type { AgentInstructionsState } from '../shared/api.ts';

import { createActivityTracker } from './activity.ts';
import { createAgentSetup } from './agent-setup.ts';
import { createChangeHub } from './changes.ts';
import { createChatClaims } from './chat-claims.ts';
import { unavailable, type Logger, type ServiceContext } from './context.ts';
import { createDesignIndex } from './design-index.ts';
import { ensureHandoffSessions } from './handoff/record.ts';
import { ensureGuard } from './guard/guard.ts';
import { createHostCalls } from './host-calls.ts';
import { createRouter, registerHealthRoute, type Router } from './http.ts';
import { findSkillReferenceDir, instructionsFileOf, startInstructions } from './instructions.ts';
import { createOutboxStore } from './outbox.ts';
import { createPace } from './pace.ts';
import { ensureRenderService } from './render-cache.ts';
import { ensureLauncherService } from './check/launcher.ts';
import { ensureChecksService } from './check/service.ts';
import { registerArtifactsRoutes } from './routes/artifacts.ts';
import { registerBoardTemplatesRoutes } from './routes/board-templates.ts';
import { registerCaptureRoutes } from './routes/capture.ts';
import { registerChangesRoutes } from './routes/changes.ts';
import { registerChecksRoutes } from './routes/checks.ts';
import { registerChatRoutes } from './routes/chat.ts';
import { registerCommentsRoutes } from './routes/comments.ts';
import { dataKeyFilePath } from './data/key.ts';
import { registerDataRoutes } from './routes/data.ts';
import { registerDesignSystemRoutes } from './routes/design-system.ts';
import { registerDesignsRoutes } from './routes/designs.ts';
import { registerDrawingsRoutes } from './routes/drawings.ts';
import { registerEditRoutes } from './routes/edits.ts';
import { registerExportRoutes } from './routes/export.ts';
import { registerExportJobRoutes } from './routes/export-jobs.ts';
import { registerFoldersRoutes } from './routes/folders.ts';
import { registerHandoffRoutes } from './routes/handoff.ts';
import { registerKeptRoutes } from './routes/kept.ts';
import { registerMembershipsRoutes } from './routes/memberships.ts';
import { registerSystemRegisterRoutes } from './routes/system-register.ts';
import { ensureFoldersService } from './folders.ts';
import { registerMentionsRoutes } from './routes/mentions.ts';
import { registerOutboxRoutes } from './routes/outbox.ts';
import { registerPageStateRoutes } from './routes/page-state.ts';
import { registerPresetsRoutes } from './routes/presets.ts';
import { registerReferencesRoutes } from './routes/references.ts';
import { registerRenderRoutes } from './routes/render.ts';
import { registerSessionEventsRoutes, sessionLinksOf } from './routes/session-events.ts';
import { registerSettingsRoutes } from './routes/settings.ts';
import { registerStatusRoutes } from './routes/status.ts';
import { registerSystemAssetRoutes } from './routes/system-assets.ts';
import { registerSystemBoardRoutes } from './routes/system-board.ts';
import { registerSystemScreenRoutes } from './routes/system-screens.ts';
import { registerSystemCommentRoutes } from './routes/system-comments.ts';
import { registerSystemBuildRoutes } from './routes/system-build.ts';
import { registerSystemChatRoutes } from './routes/system-chat.ts';
import { registerSystemChecksRoutes } from './routes/system-checks.ts';
import { registerSystemEditRoutes } from './routes/system-edits.ts';
import { registerSystemScanRoutes } from './routes/system-scans.ts';
import { registerSystemVersionsRoutes } from './routes/system-versions.ts';
import { registerSystemsRoutes } from './routes/systems.ts';
import { registerThumbnailsRoutes } from './routes/thumbnails.ts';
import { registerUploadsRoutes } from './routes/uploads.ts';
import { registerVersionsRoutes } from './routes/versions.ts';
import { registerViewRoutes, viewFilePath } from './routes/view.ts';
import { registerWhiteboardImportsRoutes } from './routes/whiteboard-imports.ts';
import { registerWhiteboardMediaRoutes } from './routes/whiteboard-media.ts';
import { registerWhiteboardsRoutes } from './routes/whiteboards.ts';
import { keepRunningTurns, runningTurnsPath } from './running-turns.ts';
import { writeRuntimeRecord } from './runtime-record.ts';
import { createSelfWrites } from './self-writes.ts';
import { createSessionMarks } from './session-marks.ts';
import { createSettingsStore, settingsFilePath, type SettingsEnv } from './settings.ts';
import { createDesignStore } from './store.ts';
import { startChoiceReconciler } from './systems/choice.ts';
import { startFolderRequests } from './folder-requests.ts';
import { ensureLinkService } from './systems/link.ts';
import { dropBoardRenders } from './systems/board.ts';
import { ensureBuildTickets } from './systems/builds.ts';
import { startHomes } from './systems/homes.ts';
import { dropLivingRenders, startLivingPages } from './systems/living-page.ts';
import { startProposals } from './systems/proposals.ts';
import { startSnapshots } from './systems/snapshot.ts';
import { ensureSystemStore } from './systems/store.ts';
import { ensureSystemVersions } from './systems/versions.ts';
import { ensureThumbnailService } from './thumbnails.ts';
import { createTurnEvents } from './turn-events.ts';
import { createUploadStore } from './uploads.ts';
import { artifactVersionTarget, ensureArtifactVersions, ensureVersionsService } from './versions.ts';
import { ensureArtifactStore } from './artifacts/store.ts';
import { startWatcher, type WatcherOptions } from './watch.ts';

export type ComposeOptions = {
  token: string;
  log: Logger;
  packageRoot: string;
  version: string;
  /**
   * Environment seam (`DC_SETTINGS_PATH`, `XDG_CONFIG_HOME`, the host callback); defaults to
   * `process.env`. A test that passes one gets no host callback, so host calls answer `unavailable`.
   */
  env?: SettingsEnv;
  homeDir?: string;
  /** Watcher seams for tests: timing, and the fingerprint (holding it holds back the baseline). */
  watch?: Pick<WatcherOptions, 'pollMs' | 'debounceMs' | 'fingerprint'>;
};

export type ComposedService = {
  ctx: ServiceContext;
  router: Router;
  /** Run every `onDispose` callback (reverse order); failures are logged, never thrown. */
  dispose(): Promise<void>;
};

export const composeService = async (options: ComposeOptions): Promise<ComposedService> => {
  const { log, packageRoot } = options;
  const disposers: (() => void | Promise<void>)[] = [];

  const settings = await createSettingsStore({
    log,
    packageRoot,
    ...(options.env ? { env: options.env } : {}),
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
  });
  const epoch = randomUUID();
  const hub = createChangeHub(epoch);
  // One registry shared by the watcher's echo filter and the edit service (Phase 2 §2.6).
  const selfWrites = createSelfWrites();
  settings.onRootChange(() => selfWrites.clear());
  hub.subscribe((event) => {
    if (event.kind === 'removed' && event.slug !== null) selfWrites.forgetDesign(event.slug);
  });
  // The store reads list thumb states from the thumbnail service, which itself needs the store:
  // the store asks through the context, which holds the real service before any request runs.
  const store = createDesignStore({ settings, log, hub, thumbnails: { peek: (slug) => ctx.thumbnails.peek(slug) } });
  // In-memory summaries for the routes the host calls on its own clock (mentions, session events, Work Status).
  // Phase 3 B16-3: summaries carry each design's handoff chat, so Work Status lists it in that chat.
  // Phase 4 §A.4 Versions: new-type items with a chat take turn snapshots too (read when the first list lands).
  const turnItems = async (): Promise<{ slug: string; sessionId: string | null }[]> => (await artifactVersionTarget(ensureArtifactStore(ctx), hub).list()).map(({ key, sessionId }) => ({ slug: key, sessionId }));
  const designIndex = createDesignIndex({ store, hub, log, handoffSessions: ensureHandoffSessions(store), turnItems });

  // The turns a stopped service left running, read before any event, save or folder change is looked at.
  const turns = await keepRunningTurns(createActivityTracker(), { file: runningTurnsPath(options.env, options.homeDir), log });

  const ctx: ServiceContext = {
    packageRoot,
    version: options.version,
    epoch,
    log,
    settings,
    store,
    hub,
    uploads: createUploadStore(),
    outbox: createOutboxStore(),
    renders: unavailable('rendering'),
    thumbnails: unavailable('thumbnails'),
    designIndex,
    hostCalls: createHostCalls({ env: options.env ?? process.env, log }),
    activity: turns.activity,
    selfWrites,
    // Replaced as soon as the watcher it slows has started.
    pace: unavailable('quiet mode'),
    onDispose: (fn) => {
      disposers.push(fn);
    },
  };
  ctx.onDispose(() => designIndex.dispose());
  ctx.onDispose(() => turns.idle());
  // Eager, so the versions service (created with the render service) takes quiet-period
  // snapshots from the first content event on, and the routes share these same instances.
  ctx.renders = ensureRenderService(ctx);
  ctx.thumbnails = ensureThumbnailService(ctx);
  // Eager, so the systems index loads and agent changes to a system count towards a new revision
  // from the first event on (Phase 2.5 §5.1, AD-13).
  ensureSystemStore(ctx);
  // Eager, so a system's quiet-period snapshots start from the first content event (Phase 2.5 §5.2, AD-3).
  ensureSystemVersions(ctx);
  // Eager, so a removed design leaves the folder registry from the first event on (Phase 2.5 §5.8).
  ensureFoldersService(ctx);
  // Eager, so an item the agent makes is picked up (P1) and a type switch adopted (P2) from the first event on (Phase 4 §A.4).
  ensureArtifactStore(ctx);
  // Eager, so expired and over-the-cap build tickets are swept at service start (Phase 2.5 §2.12).
  ensureBuildTickets(ctx);

  // Before the watcher: an agent's save is settled against the user's edits before anyone hears of it (phase-5-watch.md, part 5).
  const guard = ensureGuard(ctx, { activity: turns.forGuard });
  ctx.guard = guard;
  const watcher = startWatcher({ settings, hub, log, selfWrites, settle: (slug, files) => guard.settle(slug, files), ...options.watch });
  ctx.onDispose(() => watcher.stop());

  // Quiet mode (native-extras §4.3): with no window asking for changes, the watcher's backstop
  // slows and the rendered documents are let go. It has no timer of its own, so nothing to dispose.
  const renders = ensureRenderService(ctx);
  ctx.pace = createPace({
    watcher,
    renders: {
      dropAll: () => {
        renders.dropAll();
        dropLivingRenders(ctx);
        dropBoardRenders(ctx);
      },
    },
    log,
  });

  // Sidebar marks on linked design chats (native-extras §4.2): set once the watcher's baseline is
  // seeded; from then on they follow the change hub.
  const marks = createSessionMarks({ index: designIndex, checks: ensureChecksService(ctx), activity: ctx.activity, hostCalls: ctx.hostCalls, hub, log });
  ctx.onDispose(() => marks.dispose());
  void watcher.ready
    .then(() => marks.start())
    .catch((error: unknown) => log.warn('session-marks.start-failed', { error: error instanceof Error ? error.name : 'unknown' }));

  // Phase 2.5 §5.4, §5.5: a copy swap a restart interrupted is finished or undone, and the agent's
  // recorded `systemChoice` is acted on from the first design event on, plus one sweep once the
  // watcher's baseline (or a new root's baseline) is seeded, as for folder requests below. A link
  // waits for the copy recovery first.
  const copiesRecovered = ensureLinkService(ctx).recoverAll();
  ctx.onDispose(() => copiesRecovered);
  ctx.onDispose(startChoiceReconciler(ctx, () => watcher.ready));
  // Phase 2.6 AD-16: the agent's folderRequest pickup (F1). It listens to live events from here (the
  // watcher's baseline seed emits none) and sweeps every design once that baseline, or a new root's
  // baseline, is seeded, so a request written while the service was down is acted on (KI-26).
  ctx.onDispose(startFolderRequests(ctx, () => watcher.ready));
  // Phase 2.5 §5.9: BUILD.json is adopted and followed from the watcher's baseline on.
  ctx.onDispose(startHomes(ctx, () => watcher.ready));
  // Phase 2.5 §5.10: a snapshot swap a restart interrupted is finished or undone, and a snapshot
  // changed outside Design Chamber is marked tampered (a link refuses it until a re-sync).
  ctx.onDispose(startSnapshots(ctx));
  // Phase 2.5 §5.11: the committed living page's state joins the system rows, and a staged page from
  // another revision or generator is regenerated once after the watcher's baseline.
  ctx.onDispose(startLivingPages(ctx, () => watcher.ready));
  // Phase 2.5 §5.14: each PROPOSAL.json is settled, recorded and previewed after the watcher's baseline.
  ctx.onDispose(startProposals(ctx, () => watcher.ready));

  // The guide at <root>/AGENTS.md: synced after the watcher's baseline, on root changes and on
  // new designs. The skill ships inside the extension; an older installed copy is only read here.
  // The check launcher is written first: the guide quotes its command.
  const launcher = ensureLauncherService(ctx);
  const agent = createAgentSetup({
    log,
    settings,
    checkCommand: (root) => launcher.commandFor(root, '<slug>'),
    ...(options.env ? { env: options.env } : {}),
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
  });
  const stopAgent = agent.start({ hub, ready: watcher.ready });
  ctx.onDispose(async () => {
    stopAgent();
    await agent.idle();
  });

  // The Design Chamber note in every agent's instructions: after the baseline and on root changes;
  // plus one line per pinned project (Phase 2.5 §8.6), also on settings and system changes.
  const systemStore = ensureSystemStore(ctx);
  // Settings "Your agent" shows whether the host saved the note (use-the-project spec §2.6).
  let instructionsState: AgentInstructionsState = 'pending';
  ctx.onDispose(
    startInstructions(ctx, {
      commandFor: (root) => launcher.commandFor(root, '<slug>'),
      ready: watcher.ready,
      // Looked up once: the package does not change while the service runs.
      referenceDir: (() => {
        const found = findSkillReferenceDir(ctx.packageRoot);
        return () => found;
      })(),
      onStatus: (state) => {
        instructionsState = state;
      },
      pins: {
        settings: () => settings.read(),
        systems: () => systemStore.list(),
        file: instructionsFileOf(settingsFilePath(options.env ?? process.env, process.platform, options.homeDir)),
        onSettingsChange: (listener) => settings.onChange(listener),
        subscribe: (listener) => hub.subscribe(listener),
      },
    }),
  );

  // Session events: the route answers at once; this queue snapshots linked designs after each turn.
  const turnEvents = createTurnEvents({
    index: designIndex,
    // Phase 4 C2: the chat's pages and canvases, then its new-type items.
    versions: { turn: async (sessionId) => [...(await ensureVersionsService(ctx).turn(sessionId)), ...(await ensureArtifactVersions(ctx).turn(sessionId))] },
    // Phase 2.5 §8.5: the systems linked to the chat get their turn snapshot too.
    systemVersions: { turn: (sessionId) => ensureSystemVersions(ctx).turn(sessionId), any: () => systemStore.index().length > 0 },
    activity: ctx.activity,
    guard,
    hub,
    log,
  });
  ctx.onDispose(() => turnEvents.dispose());

  // A design an ordinary chat made and checked is linked to that chat (issue #69), from the claim its
  // check left: when the check lands and on turn events. Shutdown waits for a link write in flight.
  const chatClaims = createChatClaims({ settings, store, items: ensureArtifactStore(ctx), index: designIndex, hub, log });
  ctx.onDispose(async () => {
    chatClaims.dispose();
    await chatClaims.idle();
  });

  // runtime.json for the OpenCode design_check tool; it never rejects, and shutdown waits for it.
  const runtimeRecord = writeRuntimeRecord({
    log,
    version: options.version,
    ...(options.env ? { env: options.env } : {}),
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
  }).catch((error: unknown) => log.warn('runtime-record.write-failed', { error: error instanceof Error ? error.message : String(error) }));
  ctx.onDispose(() => runtimeRecord);

  const router = createRouter({ token: options.token, log });
  registerHealthRoute(router, { version: ctx.version, epoch: ctx.epoch });
  // WP1
  registerSettingsRoutes(router, ctx, agent, () => instructionsState);
  registerChangesRoutes(router, ctx);
  registerDesignsRoutes(router, ctx);
  registerCommentsRoutes(router, ctx);
  registerUploadsRoutes(router, ctx);
  registerOutboxRoutes(router, ctx);
  // WP2
  registerRenderRoutes(router, ctx);
  registerVersionsRoutes(router, ctx);
  registerExportRoutes(router, ctx);
  registerThumbnailsRoutes(router, ctx);
  registerChecksRoutes(router, ctx);
  // WP3 (registers the RULES.md `onCreate` hook on the real store)
  registerPresetsRoutes(router, ctx);
  registerChatRoutes(router, ctx);
  // Phase 1.5: host-called routes and Work Status (documentation/specs/phase-1-5-sdk-2-7.md §3.5)
  registerSessionEventsRoutes(router, ctx, turnEvents, sessionLinksOf(ctx), chatClaims);
  registerMentionsRoutes(router, ctx);
  registerStatusRoutes(router, ctx);
  // Phase 2: hand edits (the edit pipeline) and saved page data (per-design page state).
  registerEditRoutes(router, ctx);
  registerPageStateRoutes(router, ctx);
  // Phase 2.5: design systems and folders (documentation/specs/phase-2-5-technical.md §3); T0 stubs
  // answer "not built yet" until each task replaces its file's registrations.
  registerSystemsRoutes(router, ctx);
  registerSystemVersionsRoutes(router, ctx);
  registerSystemEditRoutes(router, ctx);
  registerSystemScanRoutes(router, ctx);
  registerSystemAssetRoutes(router, ctx);
  registerSystemBoardRoutes(router, ctx);
  registerSystemChatRoutes(router, ctx);
  registerSystemChecksRoutes(router, ctx);
  registerDesignSystemRoutes(router, ctx);
  registerFoldersRoutes(router, ctx);
  registerSystemBuildRoutes(router, ctx);
  // system-builder-depth Phase 2 (§13 T12a): system screens render and its chunks.
  registerSystemScreenRoutes(router, ctx);
  // system-builder-depth Phase 3 (§13 T20): board comments; a Wave 0 stub until T20. (T19's export
  // routes register from registerExportRoutes, beside the reveal registry.)
  registerSystemCommentRoutes(router, ctx);
  // Phase 2.6 routes: POST /memberships (folders.ts, AD-2) and POST /systems/register (systems/register.ts, AD-10).
  registerMembershipsRoutes(router, ctx);
  registerSystemRegisterRoutes(router, ctx);
  // Use the project and the native agent: what the user has open, in view.json beside settings.json.
  registerViewRoutes(router, ctx, { file: viewFilePath(options.env ?? process.env, process.platform, options.homeDir) });
  // Phase 3: ways out (documentation/specs/phase-3-technical.md §4); T0 stubs answer "Not built yet."
  // until WP-A2 (export jobs), WP-I (handoff), WP-E (references) and WP-H (capture) replace them.
  registerExportJobRoutes(router, ctx);
  registerHandoffRoutes(router, ctx);
  registerReferencesRoutes(router, ctx);
  registerCaptureRoutes(router, ctx);
  // Watch the agent build (documentation/specs/phase-5-watch.md, part 5): the list of what the guard kept.
  registerKeptRoutes(router, ctx);
  // Phase 4: library and canvas (documentation/specs/phase-4-library-and-canvas-technical.md §E). `POST /artifacts`
  // is a T0 stub until WP-L1; the layout and system stubs register with their lanes (versions, systems).
  registerArtifactsRoutes(router, ctx);
  // Phase 4: whiteboard (documentation/specs/phase-4-whiteboard-technical.md §5). W-T0 stubs answer "Not built yet."
  // behind the bearer check and the whiteboard guard until W1, W2, W6 and W8 build them.
  registerWhiteboardsRoutes(router, ctx);
  registerWhiteboardMediaRoutes(router, ctx);
  registerBoardTemplatesRoutes(router, ctx);
  registerWhiteboardImportsRoutes(router, ctx);
  // Phase 4: Data (documentation/specs/phase-4-data-technical.md §4). Duplicate answers "Not built yet." behind the bearer
  // check and the data guard until its work package. Refreshes run from here on a click only, and stop with the service.
  // The refresh chat hears its turns through `turnEvents`, and the watcher says when an agent left rows in a page's
  // `incoming/`. The data key lives beside settings.json (AD-D8), so DC_SETTINGS_PATH moves it too.
  registerDataRoutes(router, ctx, {
    keyFile: dataKeyFilePath(options.env ?? process.env, process.platform, options.homeDir),
    turns: turnEvents,
    drops: { onIncoming: watcher.onIncoming, ready: () => watcher.ready },
  });
  // Drawing on the canvas (documentation/specs/rail-parity-and-canvas-tools.md, Part T): drawings.json over a canvas's screens.
  registerDrawingsRoutes(router, ctx);

  let disposed = false;
  return {
    ctx,
    router,
    async dispose() {
      if (disposed) return;
      disposed = true;
      for (const dispose of disposers.reverse()) {
        try {
          await dispose();
        } catch (error) {
          log.warn('service.dispose-failed', { error: error instanceof Error ? error.message : String(error) });
        }
      }
    },
  };
};
