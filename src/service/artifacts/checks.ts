// Checks for items of a new type (documentation/specs/phase-4-library-and-canvas-technical.md §A.4 Routes):
// `GET /designs/:slug/checks` and `POST /designs/:slug/checks/run` for a type with `checks: 'type'`. The static
// findings come from the type's adapter (memoised until the item changes); the render part is read from the
// item's `.chamber/check.json` (written by `dc check` or by `run`) and re-validated like a design's. A type with
// `checks: 'none'` answers 409 with its sentence. Pages and canvases never come here (`routes/checks.ts`).

import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { ChecksResponse, ChecksRunResponse } from '../../shared/api.ts';
import { countFindings, parseCheckReportText, sortFindings, withMessage } from '../../shared/checks.ts';
import { CHECK_FILE_MAX_BYTES, CHECK_STATIC_BUDGET_MS } from '../../shared/limits.ts';
import type { CheckFinding, CheckFindingData, CheckReport } from '../../shared/types.ts';
import { resolveBrowser, type BrowserResolution } from '../chrome.ts';
import { CheckInterrupted, runTypeCheck } from '../check/engine.ts';
import { defaultProbeSource } from '../check/service.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import type { CheckAdapter } from './registry.ts';
import type { KnownItem } from './store.ts';

export type ItemChecksDeps = {
  probeSource?: () => string | null;
  resolveBrowser?: () => BrowserResolution;
  platform?: NodeJS.Platform;
  isRoot?: () => boolean;
  now?: () => Date;
  /** Test seam: the check itself. */
  runTypeCheck?: typeof runTypeCheck;
};

export type ItemChecks = {
  get(item: KnownItem): Promise<ChecksResponse>;
  run(item: KnownItem): Promise<ChecksRunResponse>;
};

/** The sentence for a type that keeps no checks. */
export const noChecksMessage = (item: KnownItem): string => `This ${item.spec.name.one.toLowerCase()} has no checks yet.`;

/** The item's check adapter, or the 409 a type without checks answers. */
const checkOf = (item: KnownItem): { check: CheckAdapter; type: 'data' | 'whiteboard' } => {
  const check = item.adapter.check;
  // Only the `artifact-json` types have reports of their own kind (`CheckReport.kind`, C24).
  if (item.spec.capabilities.checks !== 'type' || check === undefined || (item.type !== 'data' && item.type !== 'whiteboard')) {
    throw new ApiError('conflict', noChecksMessage(item));
  }
  return { check, type: item.type };
};

/** `page-height` notes are measurements for the agent, not something to fix (as for designs). */
const shown = (findings: CheckFinding[]): CheckFinding[] => findings.filter((finding) => finding.code !== 'page-height');
const messaged = (findings: readonly CheckFindingData[]): CheckFinding[] => sortFindings(findings.map((finding) => withMessage(finding)));

export const createItemChecks = (ctx: ServiceContext, deps: ItemChecksDeps = {}): ItemChecks => {
  const { log } = ctx;
  const now = deps.now ?? (() => new Date());
  const platform = deps.platform ?? process.platform;
  const isRoot = deps.isRoot ?? (() => process.getuid?.() === 0);
  const probeSource = deps.probeSource ?? defaultProbeSource;
  const detect = deps.resolveBrowser ?? (() => resolveBrowser(ctx.settings.read()));

  type StaticMemo = { findings: CheckFindingData[]; at: string };
  const memos = new Map<string, Promise<StaticMemo>>();
  /** When each item last changed during this run: a report written before that describes older files. */
  const changedAt = new Map<string, number>();
  let job: { slug: string; controller: AbortController } | null = null;
  let disposed = false;

  const off = ctx.hub.subscribe((event) => {
    if (event.kind === 'root') {
      memos.clear();
      changedAt.clear();
      return;
    }
    if (event.slug === null) return;
    if (event.kind === 'added' || event.kind === 'removed' || event.kind === 'design' || event.kind === 'files') {
      memos.delete(event.slug);
      changedAt.set(event.slug, Date.now());
    } else if (event.kind === 'data') {
      // A data page's rows, approvals and runs are announced as `data`, not `files`: its findings are about them, and a
      // picture made before new rows shows the old ones.
      memos.delete(event.slug);
      if (event.dataChange === 'rows') changedAt.set(event.slug, Date.now());
    }
  });
  ctx.onDispose(() => {
    disposed = true;
    off();
    job?.controller.abort();
  });

  const staticFor = (item: KnownItem, check: CheckAdapter): Promise<StaticMemo> => {
    const known = memos.get(item.slug);
    if (known !== undefined) return known;
    const started = check.static(item.dir, AbortSignal.timeout(CHECK_STATIC_BUDGET_MS)).then((run) => ({ findings: run.findings, at: now().toISOString() }));
    memos.set(item.slug, started);
    // A failed run is not memoised: the next request tries again.
    started.catch(() => {
      if (memos.get(item.slug) === started) memos.delete(item.slug);
    });
    return started;
  };

  /** The item's `check.json` when it is a valid report of this type; null otherwise (never a link, never too big). */
  const readReport = async (item: KnownItem): Promise<CheckReport | null> => {
    const chamber = path.join(item.dir, '.chamber');
    try {
      const dir = await lstat(chamber);
      if (dir.isSymbolicLink() || !dir.isDirectory()) return null;
      const file = path.join(chamber, 'check.json');
      const info = await lstat(file);
      if (info.isSymbolicLink() || !info.isFile() || info.size > CHECK_FILE_MAX_BYTES) return null;
      const report = parseCheckReportText(await readFile(file, 'utf8'));
      return report !== null && report.kind === item.type && report.slug === item.slug ? report : null;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') log.warn('check.item-report-unreadable', { slug: item.slug, code: code ?? null });
      return null;
    }
  };

  return {
    async get(item) {
      const { check } = checkOf(item);
      const [memo, report] = await Promise.all([staticFor(item, check), readReport(item)]);
      const staticFindings = shown(messaged(memo.findings));
      const running = job?.slug === item.slug;
      const render = report?.render ?? null;
      const changed = changedAt.get(item.slug);
      const fresh = report !== null && (changed === undefined || Date.parse(report.createdAt) >= changed);
      let state: ChecksResponse['render']['state'] = 'none';
      if (running) state = 'running';
      else if (render !== null) state = render.state === 'unavailable' || render.state === 'failed' ? render.state : fresh ? 'fresh' : 'stale';
      const renderFindings = render === null ? [] : shown(messaged(render.findings));
      const counted = [...staticFindings, ...(fresh && !running ? renderFindings : [])];
      const hasBrowser = detect().path !== null;
      return {
        static: { findings: staticFindings, partial: false, at: memo.at },
        render: { state, at: report?.createdAt ?? null, artboards: render?.artboards.length ?? 0, skipped: render?.skipped ?? 0, findings: renderFindings },
        counts: countFindings(counted),
        canRun: job === null && hasBrowser && item.adapter.renderTrusted !== undefined,
        browser: hasBrowser,
      };
    },

    async run(item) {
      const { check, type } = checkOf(item);
      if (job !== null) {
        if (job.slug === item.slug) return { state: 'running' };
        throw new ApiError('conflict', 'Another item is being checked. Try again in a moment.');
      }
      const resolution = detect();
      if (resolution.path === null) throw new ApiError('invalid', "No Chrome, Edge or Chromium browser was found, so Design Chamber can't render this item.");
      const probe = probeSource();
      if (probe === null) throw new ApiError('internal', 'The rendering check is not available in this build of Design Chamber.');
      if (disposed) throw new ApiError('internal', 'Design Chamber is shutting down. Try again in a moment.');
      const controller = new AbortController();
      job = { slug: item.slug, controller };
      ctx.hub.emit({ slug: item.slug, kind: 'checks' });
      void (deps.runTypeCheck ?? runTypeCheck)({
        dir: item.dir,
        slug: item.slug,
        type,
        adapter: { check, ...(item.adapter.renderTrusted !== undefined ? { renderTrusted: item.adapter.renderTrusted } : {}) },
        only: null,
        tool: 'service',
        browserPath: resolution.path,
        probeSource: probe,
        platform,
        isRoot: isRoot(),
        now,
        signal: controller.signal,
      })
        .catch((error: unknown) => {
          if (error instanceof CheckInterrupted) return;
          log.warn('check.item-run-failed', { slug: item.slug, error: error instanceof Error ? error.message : String(error) });
        })
        .finally(() => {
          job = null;
          if (!disposed) ctx.hub.emit({ slug: item.slug, kind: 'checks' });
        });
      return { state: 'running' };
    },
  };
};

const instances = new WeakMap<ServiceContext, ItemChecks>();

/** One item-checks service per context. */
export const ensureItemChecks = (ctx: ServiceContext, deps?: ItemChecksDeps): ItemChecks => {
  const existing = instances.get(ctx);
  if (existing) return existing;
  const created = createItemChecks(ctx, deps);
  instances.set(ctx, created);
  return created;
};
