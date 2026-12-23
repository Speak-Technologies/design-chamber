// `dc check <design>`: the command an agent runs to look at its own work
// (documentation/specs/agent-render-and-check.md §4.7). It runs in the agent's shell, needs no
// service and no token: it reads the design's files, starts its own headless browser, prints what
// it found and exits 0 (no errors), 1 (errors) or 2 (it could not run).
// `dc list` and `dc read <design>` (use-the-project spec §2.3) only read: the library, one design's
// pins, hand edits, system and last check, and what the user has open. Exit 0 or 2.
// `dc board <whiteboard> outline|show` (whiteboard AD-5) only reads board.json, bounded. Exit 0 or 2.
// `dc board <whiteboard> import <file>` is the one command here that writes (service/whiteboard/board-import.ts).
//
// Built to dist/cli/dc.mjs (scripts/build.mjs) with the probe embedded as `__DC_PROBE__`; the
// launcher the service writes (`<root>/.chamber/bin/dc`) calls it with `--root`.

import { readFileSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { leaveChatClaim } from '../service/chat-claims.ts';
import { CheckInterrupted, CheckUsageError, runCheck, runTypeCheck } from '../service/check/engine.ts';
import {
  allFindings,
  boardJsonOutput,
  checkScreensRefusal,
  dataJsonOutput,
  exitCodeOf,
  formatBoardCheckText,
  formatDataCheckText,
  formatBoardOutline,
  formatBoardShow,
  formatCheckText,
  formatLookText,
  formatSystemCheckText,
  jsonOutput,
  lookExitCode,
  lookJsonOutput,
  parseArgs,
  systemFindingsOf,
  systemJsonOutput,
  USAGE,
  type CliCommand,
} from '../service/check/report-text.ts';
import { CheckOutputError } from '../service/check/output.ts';
import { cliSystemStore, runSystemCheck } from '../service/check/system-run.ts';
import { resolveSystemTarget, resolveTarget } from '../service/check/target.ts';
import { resolveBrowser } from '../service/chrome.ts';
import { classifyDir, defaultDesignsRoot, isDesignFolder, isDirectory } from '../service/root.ts';
import { createArtifactRegistry, productionAdapters, unknownItemMessage, type ArtifactRegistry } from '../service/artifacts/registry.ts';
import { artifactTypeOf, type FolderClass } from '../shared/artifact-types.ts';
import { withMessage } from '../shared/checks.ts';
import { readSettingsFile, settingsFilePath } from '../service/settings.ts';
import { formatItemText, listDesigns, readOneDesign, readOneItem, readViewFile } from '../service/agent-read.ts';
import { runBoardLook } from '../service/look/board-run.ts';
import { LookInterrupted, LookRefused, runDesignLook, runSystemLook, type LookResult } from '../service/look/run.ts';
import { lookUnshippedSentence } from '../service/look/targets.ts';
import { importIntoBoard } from '../service/whiteboard/board-import.ts';
import { readBoardSource } from '../service/whiteboard/check.ts';
import { readDataFacts } from '../service/data/check-adapter.ts';
import { runDataLook } from '../service/look/data-run.ts';
import { formatListText, formatReadText, listJson, parseReadArgs, readJson, type ReadCommand } from '../shared/agent/read-text.ts';
import { CHAT_SESSION_ENV } from '../shared/chat-claim.ts';
import type { SettingsFile, SystemArea } from '../shared/types.ts';
import type { CheckScheme } from '../service/check/report-text.ts';

const out = (text: string): void => {
  process.stdout.write(text);
};
const fail = (message: string): number => {
  process.stderr.write(`${message}\n`);
  return 2;
};

const versionOf = (): string => {
  try {
    const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const parsed: unknown = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed && typeof parsed.version === 'string') return parsed.version;
  } catch {
    /* an unreadable package.json is not worth failing a check for */
  }
  return '0.0.0';
};

/** The designs root: `--root` (the launcher passes it), else the setting, else the default. */
const rootFrom = async (given: string | null): Promise<{ root: string; chromePath: string | undefined; settings: SettingsFile }> => {
  const { settings } = await readSettingsFile(settingsFilePath());
  return { root: given ?? settings.root ?? defaultDesignsRoot(), chromePath: settings.chromePath, settings };
};

const isRealDirectory = async (dir: string): Promise<boolean> => {
  const info = await lstat(dir).catch(() => null);
  return info !== null && info.isDirectory() && !info.isSymbolicLink();
};

/**
 * `dc check --system <id>`: draw the board at two widths (and dark), then every screen at its viewports, and
 * save the pictures; `--screen` draws only those screens; `--static` checks the files only.
 */
const checkSystem = async (input: {
  root: string;
  settings: SettingsFile;
  id: string;
  json: boolean;
  staticOnly: boolean;
  chromePath: string | undefined;
  area: SystemArea | null;
  scheme: CheckScheme | null;
  /** `--screen` (T12b): only these system screens, no board. */
  screens: string[];
}): Promise<number> => {
  const target = await resolveSystemTarget({ id: input.id, root: input.root }, { path, realpath, isRealDirectory, platform: process.platform });
  if (!target.ok) return fail(target.message);
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const browser = input.staticOnly ? { path: null } : resolveBrowser(input.chromePath === undefined ? {} : { chromePath: input.chromePath });
  const store = cliSystemStore(target.root, input.settings);
  try {
    const result = await runSystemCheck(store, target.id, {
      now: new Date(),
      tool: 'cli',
      ...(input.staticOnly
        ? {}
        : {
            render: {
              browserPath: browser.path,
              probeSource: typeof __DC_PROBE__ === 'string' ? __DC_PROBE__ : '',
              platform: process.platform,
              isRoot: process.getuid?.() === 0,
              signal: controller.signal,
              area: input.area,
              scheme: input.scheme,
              screens: input.screens,
            },
          }),
    });
    // Every picture of a run sits in one run folder: printed once, the pictures by name inside it.
    const firstPng = result.pngs[0];
    const runDir = firstPng === undefined ? null : path.dirname(firstPng);
    const text = { report: result.report, name: result.detail.name, reportPath: result.reportPath, pngs: result.pngs, runDir };
    out(input.json ? systemJsonOutput(text) : formatSystemCheckText(text));
    return exitCodeOf(systemFindingsOf(result.report));
  } catch (error) {
    // An unknown --screen id is refused before anything is drawn (CheckUsageError): exit 2 with its sentence.
    if (error instanceof CheckInterrupted || error instanceof CheckOutputError || error instanceof CheckUsageError) return fail(error.message);
    return fail(`The check could not run: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await store.dispose();
  }
};

/**
 * Which chat checked it, for the service to link a design or item that has no chat (issue #69). Before the
 * check, because the report it writes last is what makes the service look. Never the check's problem.
 */
const claimForChat = async (root: string, slug: string): Promise<void> => {
  await leaveChatClaim(root, { slug, sessionId: process.env[CHAT_SESSION_ENV] }, Date.now()).catch(() => false);
};

/**
 * `dc check <slug>` for an item that is not a page or canvas (Phase 4 §A.8): a type with `checks: 'type'` runs its
 * adapter's check through the generic engine; `checks: 'none'` says so and exits 0; a type this build doesn't know
 * exits 2 with its sentence. Nothing is written for an unknown item.
 */
const checkItem = async (input: {
  registry: ArtifactRegistry;
  /** The designs folder, for the claim. */
  root: string;
  folder: Exclude<FolderClass, { as: 'none' | 'design' }>;
  dir: string;
  slug: string;
  json: boolean;
  staticOnly: boolean;
  screens: string[];
  chromePath: string | undefined;
}): Promise<number> => {
  const { folder } = input;
  if (folder.as === 'unknown') {
    if (folder.declared !== null && folder.reason !== 'unreadable') return fail(`This Design Chamber doesn't know the type "${folder.declared}". Use canvas or page.`);
    return fail(unknownItemMessage(folder.reason));
  }
  const spec = artifactTypeOf(folder.type, input.registry.types);
  const adapter = input.registry.adapterOf(folder.type);
  if (spec === undefined || adapter === undefined) return fail(`This Design Chamber doesn't know the type "${folder.type}". Use canvas or page.`);
  if (spec.capabilities.checks !== 'type' || adapter.check === undefined || (folder.type !== 'data' && folder.type !== 'whiteboard')) {
    out(`This ${spec.name.one.toLowerCase()} has no checks yet.\n`);
    return 0;
  }
  await claimForChat(input.root, input.slug);
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  const browser = input.staticOnly ? { path: null } : resolveBrowser(input.chromePath === undefined ? {} : { chromePath: input.chromePath });
  try {
    const result = await runTypeCheck({
      dir: input.dir,
      slug: input.slug,
      type: folder.type,
      adapter: { check: adapter.check, ...(adapter.renderTrusted !== undefined ? { renderTrusted: adapter.renderTrusted } : {}) },
      only: input.screens.length > 0 ? input.screens : null,
      staticOnly: input.staticOnly,
      tool: 'cli',
      browserPath: browser.path,
      probeSource: typeof __DC_PROBE__ === 'string' ? __DC_PROBE__ : '',
      platform: process.platform,
      isRoot: process.getuid?.() === 0,
      now: () => new Date(),
      signal: controller.signal,
    });
    const findings = [...result.report.static.findings, ...(result.report.render?.findings ?? [])].map((finding) => withMessage(finding));
    if (folder.type === 'whiteboard') {
      // Whiteboard AD-26: the board's own text, each picture with what it shows and each finding with its page, ids and line.
      const source = await readBoardSource(input.dir);
      const text = { report: result.report, title: folder.parsed.contract.title, slug: input.slug, dir: input.dir, board: source.ok ? source.board : null, reportPath: result.reportPath };
      out(input.json ? boardJsonOutput(text) : formatBoardCheckText(text));
      return exitCodeOf(findings);
    }
    if (folder.type === 'data') {
      // Data AD-D24: each picture with its view, width and scheme; each finding with its part and the part's title.
      const text = { report: result.report, title: folder.parsed.contract.title, slug: input.slug, dir: input.dir, facts: await readDataFacts(input.dir), reportPath: result.reportPath };
      out(input.json ? dataJsonOutput(text) : formatDataCheckText(text));
      return exitCodeOf(findings);
    }
    if (input.json) out(`${JSON.stringify({ report: result.report, reportPath: result.reportPath, pngs: result.pngs }, null, 2)}\n`);
    else {
      const lines = [`${spec.name.one} check: ${findings.length === 0 ? 'nothing to report.' : `${findings.length} ${findings.length === 1 ? 'finding' : 'findings'}.`}`];
      for (const finding of findings) lines.push(`- ${finding.severity}: ${finding.message}`);
      if (result.reportPath !== null) lines.push(`Report: ${result.reportPath}`);
      for (const png of result.pngs) lines.push(`Picture: ${png}`);
      out(`${lines.join('\n')}\n`);
    }
    return exitCodeOf(findings);
  } catch (error) {
    if (error instanceof CheckUsageError || error instanceof CheckOutputError || error instanceof CheckInterrupted) return fail(error.message);
    return fail(`The check could not run: ${error instanceof Error ? error.message : String(error)}`);
  }
};

/**
 * `dc board <slug> outline|show` (whiteboard AD-5): read board.json bounded and print an outline or some of its lines.
 * `import` adds to it. Exit 0 when done, 2 when it could not (the sentence says why).
 */
const boardRead = async (input: { registry: ArtifactRegistry; command: Extract<CliCommand, { kind: 'board' }>; target: { dir: string; slug: string; folder?: FolderClass } }): Promise<number> => {
  const { command, target } = input;
  const folder = target.folder;
  if (folder === undefined || folder.as === 'design') return fail(`dc board is for a whiteboard, and ${target.slug} is a design. Read it with dc read ${target.slug}.`);
  if (folder.as === 'none') return fail(`That is not a whiteboard: ${target.slug}.`);
  if (folder.as === 'unknown') {
    if (folder.declared !== null && folder.reason !== 'unreadable') return fail(`This Design Chamber doesn't know the type "${folder.declared}". Use canvas or page.`);
    return fail(unknownItemMessage(folder.reason));
  }
  if (folder.type !== 'whiteboard') return fail(`dc board is for a whiteboard, and ${target.slug} is a ${(artifactTypeOf(folder.type, input.registry.types)?.name.one ?? folder.type).toLowerCase()}.`);
  if (command.action === 'import') {
    const done = await importIntoBoard({ dir: target.dir, slug: target.slug, file: path.resolve(command.file ?? ''), page: command.page });
    if (!done.ok) return fail(done.message);
    out(done.text);
    return 0;
  }
  try {
    const source = await readBoardSource(target.dir);
    if (!source.ok) return fail(source.message);
    const board = { title: folder.parsed.contract.title, slug: target.slug, board: source.board, text: source.text };
    if (command.action === 'outline') {
      out(formatBoardOutline(board));
      return 0;
    }
    const shown = formatBoardShow(board, { page: command.page ?? '', section: command.section, items: command.items });
    if (!shown.ok) return fail(shown.message);
    out(shown.text);
    return 0;
  } catch (error) {
    return fail(`Design Chamber couldn't read the board: ${error instanceof Error ? error.message : String(error)}`);
  }
};

/** A look's answer: the text or JSON on stdout, exit 0 with a picture, 2 without (the text says why). */
const printLook = (result: LookResult, json: boolean): number => {
  out(json ? lookJsonOutput(result) : formatLookText(result));
  return lookExitCode(result);
};

const lookFailure = (error: unknown): number => {
  if (error instanceof LookRefused || error instanceof LookInterrupted || error instanceof CheckOutputError) return fail(error.message);
  return fail(`The look could not run: ${error instanceof Error ? error.message : String(error)}`);
};

/** Stop on Ctrl-C or a kill: the run folder is removed and nothing half-done is kept. */
const stopSignal = (): AbortSignal => {
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return controller.signal;
};

/** `dc look <design>` (playbook C.3): pictures of a page or a canvas; never check.json. */
const lookDesign = async (input: {
  registry: ArtifactRegistry;
  command: Extract<CliCommand, { kind: 'look' }>;
  target: { dir: string; slug: string; folder?: FolderClass };
  chromePath: string | undefined;
}): Promise<number> => {
  const { command, target } = input;
  const folder = target.folder;
  if (folder !== undefined && folder.as !== 'design') {
    if (folder.as === 'none') return fail(`That is not a design: ${target.slug}.`);
    if (folder.as === 'unknown') {
      if (folder.declared !== null && folder.reason !== 'unreadable') return fail(`This Design Chamber doesn't know the type "${folder.declared}". Use canvas or page.`);
      return fail(unknownItemMessage(folder.reason));
    }
    // A data page is pictured by its own views (PB-4b): the dashboard, the story, a step or a part.
    const dataAdapter = folder.type === 'data' ? input.registry.adapterOf(folder.type) : undefined;
    if (dataAdapter !== undefined && dataAdapter.renderTrusted !== undefined && dataAdapter.lookParts !== undefined) {
      const now = new Date();
      const view = command.what.some((what) => what.kind === 'open') ? await readViewFile(path.dirname(settingsFilePath()), now.getTime()) : null;
      const browser = resolveBrowser(input.chromePath === undefined ? {} : { chromePath: input.chromePath });
      try {
        const result = await runDataLook({
          dir: target.dir,
          slug: target.slug,
          title: folder.parsed.contract.title,
          adapter: dataAdapter,
          targets: command.what,
          options: command.options,
          open: view === null || view.slug === null ? null : { slug: view.slug, screen: view.screen, viewport: view.viewport },
          browserPath: browser.path,
          probeSource: typeof __DC_PROBE__ === 'string' ? __DC_PROBE__ : '',
          platform: process.platform,
          isRoot: process.getuid?.() === 0,
          now: () => new Date(),
          signal: stopSignal(),
        });
        return printLook(result, command.json);
      } catch (error) {
        return lookFailure(error);
      }
    }
    // A whiteboard is pictured by its own targets (PB-4a); a type this build lists but can't picture says so.
    const adapter = folder.type === 'whiteboard' ? input.registry.adapterOf(folder.type) : undefined;
    if (adapter !== undefined && adapter.renderTrusted !== undefined && adapter.lookIndex !== undefined) {
      const now = new Date();
      const view = command.what.some((what) => what.kind === 'open') ? await readViewFile(path.dirname(settingsFilePath()), now.getTime()) : null;
      const browser = resolveBrowser(input.chromePath === undefined ? {} : { chromePath: input.chromePath });
      try {
        const result = await runBoardLook({
          dir: target.dir,
          slug: target.slug,
          title: folder.parsed.contract.title,
          adapter,
          targets: command.what,
          options: command.options,
          open: view === null || view.slug === null ? null : { slug: view.slug, screen: view.screen, viewport: view.viewport },
          browserPath: browser.path,
          probeSource: typeof __DC_PROBE__ === 'string' ? __DC_PROBE__ : '',
          platform: process.platform,
          isRoot: process.getuid?.() === 0,
          now: () => new Date(),
          signal: stopSignal(),
        });
        return printLook(result, command.json);
      } catch (error) {
        return lookFailure(error);
      }
    }
    return fail(lookUnshippedSentence(artifactTypeOf(folder.type, input.registry.types)?.name.one ?? folder.type));
  }
  const now = new Date();
  // `open` reads the same view file `dc read` does (beside settings.json, so DC_SETTINGS_PATH moves both).
  const view = command.what.some((what) => what.kind === 'open') ? await readViewFile(path.dirname(settingsFilePath()), now.getTime()) : null;
  const open = view === null || view.slug === null ? null : { slug: view.slug, screen: view.screen, viewport: view.viewport };
  const browser = resolveBrowser(input.chromePath === undefined ? {} : { chromePath: input.chromePath });
  try {
    const result = await runDesignLook({
      dir: target.dir,
      slug: target.slug,
      targets: command.what,
      options: command.options,
      open,
      browserPath: browser.path,
      probeSource: typeof __DC_PROBE__ === 'string' ? __DC_PROBE__ : '',
      platform: process.platform,
      isRoot: process.getuid?.() === 0,
      now: () => new Date(),
      signal: stopSignal(),
    });
    return printLook(result, command.json);
  } catch (error) {
    return lookFailure(error);
  }
};

/** `dc look --system <id>`: an area, one entry, or a system screen. */
const lookSystem = async (input: { root: string; settings: SettingsFile; command: Extract<CliCommand, { kind: 'look-system' }>; chromePath: string | undefined }): Promise<number> => {
  const { command } = input;
  const target = await resolveSystemTarget({ id: command.system, root: input.root }, { path, realpath, isRealDirectory, platform: process.platform });
  if (!target.ok) return fail(target.message);
  const browser = resolveBrowser(input.chromePath === undefined ? {} : { chromePath: input.chromePath });
  const store = cliSystemStore(target.root, input.settings);
  try {
    const result = await runSystemLook({
      store,
      id: target.id,
      targets: command.what,
      width: command.width,
      scheme: command.scheme,
      browserPath: browser.path,
      probeSource: typeof __DC_PROBE__ === 'string' ? __DC_PROBE__ : '',
      platform: process.platform,
      isRoot: process.getuid?.() === 0,
      now: () => new Date(),
      signal: stopSignal(),
    });
    return printLook(result, command.json);
  } catch (error) {
    return lookFailure(error);
  } finally {
    await store.dispose();
  }
};

/**
 * `dc list` and `dc read` (use-the-project spec §2.3): read the designs folder and answer.
 * Nothing is written; exit 0 when answered, 2 when it could not run.
 */
const readCommand = async (command: Exclude<ReadCommand, { kind: 'error' }>): Promise<number> => {
  const settingsFile = settingsFilePath();
  const { root, settings } = await rootFrom(command.root);
  if (!path.isAbsolute(root)) return fail(`The designs folder must be a full path, not ${root}.`);
  if (!(await isDirectory(root))) return fail(`The designs folder ${root} does not exist.`);
  // view.json sits beside settings.json (§2.4), so a DC_SETTINGS_PATH test seam moves both.
  const dataDir = path.dirname(settingsFile);
  const now = new Date();
  try {
    if (command.kind === 'list') {
      const answer = await listDesigns({ root, settings, dataDir, now, project: command.project, kind: command.designKind, text: command.text });
      out(command.json ? listJson(answer) : formatListText(answer));
      return 0;
    }
    const result = await readOneDesign({ root, settings, dataDir, now, slug: command.slug });
    if (!result.ok) {
      // Phase 4 §A.8: an item of a new type answers its type instead of "not a design".
      const item = await readOneItem({ root, settings, dataDir, now, slug: command.slug });
      if (item === null) return fail(result.message);
      out(command.json ? `${JSON.stringify(item, null, 2)}\n` : formatItemText(item, item.type === null ? null : (artifactTypeOf(item.type)?.name.one ?? null)));
      return 0;
    }
    out(command.json ? readJson(result.answer) : formatReadText(result.answer));
    return 0;
  } catch (error) {
    return fail(`Design Chamber couldn't read the designs folder: ${error instanceof Error ? error.message : String(error)}`);
  }
};

const main = async (): Promise<number> => {
  const argv = process.argv.slice(2);
  const read = parseReadArgs(argv, path.isAbsolute);
  if (read !== null) return read.kind === 'error' ? fail(read.message) : readCommand(read);
  const command = parseArgs(argv);
  switch (command.kind) {
    case 'help':
      out(`${USAGE}\n`);
      return 0;
    case 'version':
      out(`${versionOf()}\n`);
      return 0;
    case 'error':
      return fail(command.message);
    case 'check':
    case 'check-system':
    case 'look':
    case 'look-system':
    case 'board':
      break;
  }

  const { root, chromePath, settings } = await rootFrom(command.root);
  if (!path.isAbsolute(root)) return fail(`The designs folder must be a full path, not ${root}.`);
  if (!(await isDirectory(root))) return fail(`The designs folder ${root} does not exist.`);
  if (command.kind === 'check-system') {
    return checkSystem({ root, settings, id: command.system, json: command.json, staticOnly: command.staticOnly, chromePath, area: command.area, scheme: command.scheme, screens: command.screens });
  }
  if (command.kind === 'look-system') return lookSystem({ root, settings, command, chromePath });
  const registry = createArtifactRegistry(undefined, productionAdapters());
  const target = await resolveTarget(
    { arg: command.target, root, cwd: process.cwd() },
    { path, realpath, isDesignFolder, classify: (dir, slug) => classifyDir(dir, slug, registry.types), platform: process.platform },
  );
  if (!target.ok) return fail(target.message);
  if (command.kind === 'look') return lookDesign({ registry, command, target, chromePath });
  if (command.kind === 'board') return boardRead({ registry, command, target });
  const screensRefused = checkScreensRefusal(command.screens, target.folder);
  if (screensRefused !== null) return fail(screensRefused);
  if (target.folder !== undefined && target.folder.as !== 'design') {
    return checkItem({ registry, root: target.root, folder: target.folder, dir: target.dir, slug: target.slug, json: command.json, staticOnly: command.staticOnly, screens: command.screens, chromePath });
  }

  await claimForChat(target.root, target.slug);

  const controller = new AbortController();
  const stop = (): void => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const browser = command.staticOnly ? { path: null } : resolveBrowser(chromePath === undefined ? {} : { chromePath });
  let result;
  try {
    result = await runCheck({
      designDir: target.dir,
      slug: target.slug,
      ...(command.screens.length > 0 ? { screens: command.screens } : {}),
      ...(command.fromScreen !== null ? { fromScreen: command.fromScreen } : {}),
      ...(command.wall !== null ? { wall: command.wall } : {}),
      staticOnly: command.staticOnly,
      tool: 'cli',
      browserPath: browser.path,
      probeSource: typeof __DC_PROBE__ === 'string' ? __DC_PROBE__ : '',
      platform: process.platform,
      isRoot: process.getuid?.() === 0,
      now: () => new Date(),
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof CheckUsageError || error instanceof CheckOutputError || error instanceof CheckInterrupted) return fail(error.message);
    return fail(`The check could not run: ${error instanceof Error ? error.message : String(error)}`);
  }

  const input = { report: result.report, design: result.design, pngs: result.pngs, reportPath: result.reportPath, wall: result.wall, batch: result.batch };
  out(command.json ? jsonOutput(input) : formatCheckText(input));
  return exitCodeOf(allFindings(result.report, result.design.viewports));
};

process.exitCode = await main();
