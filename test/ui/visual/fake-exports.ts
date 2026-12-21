// Visual harness only: in-memory export jobs (Phase 3 AD-1) for the export sheet and notice. A job moves one step per
// poll (or not at all while held), so a scenario can look at the running notice before the result. The real rules are
// the service's (src/service/export/**, test/service/export/*.test.ts); this answers the same shapes and sentences.
// Busy, queue full, a lost job and a silent service are shown with route overrides (`p.route`), not here.

import type { ExportJobBody, ExportJobResponse, ExportJobsResponse, ExportJobView, ExportPlanBody, ExportPlanResponse, OkResponse } from '../../../src/shared/api.ts';
import { EXPORT_FILE_BYTES_MAX } from '../../../src/shared/limits.ts';
import type { DesignJson } from '../../../src/shared/types.ts';
import { ServiceError } from './service-error.ts';

type Req = { params: Record<string, string> };

/** How the next job ends. `wall-scale` adds the scale note; `partial` fails two artboards; `none` renders nothing. */
export type FakeExportEnd = 'done' | 'partial' | 'none' | 'deleted' | 'notes' | 'save-failed';

export type FakeExports = {
  handlers: {
    'POST /designs/:slug/export-plan': (req: Req & { body: ExportPlanBody }) => ExportPlanResponse;
    'POST /export-jobs': (req: { body: ExportJobBody }) => ExportJobResponse;
    'GET /export-jobs': () => ExportJobsResponse;
    'GET /export-jobs/:jobId': (req: Req) => ExportJobResponse;
    'DELETE /export-jobs/:jobId': (req: Req) => OkResponse;
  };
  /** Test hooks (shoot.mjs reaches them through `window.__dcFake.exports`). */
  hooks: {
    /** Jobs stop moving (true) or move one step per poll again (false). */
    hold: (on: boolean) => void;
    /** How the next job ends. */
    endNext: (end: FakeExportEnd) => void;
    /** Plans and starts refuse with this reason until cleared with null. */
    refuse: (reason: 'too-large' | 'no-browser' | null) => void;
    /** The bodies of the jobs started, oldest first. */
    started: () => ExportJobBody[];
    /** How many cancels reached the fake. */
    cancels: () => number;
    /** The service restarted: every job is forgotten. */
    restart: () => void;
    /** Settings' browser: a path, or null for none (the menus read it again when a design opens). */
    setChrome: (path: string | null) => void;
    /** Phase 3 WP-J: a job as the service would answer it now, without moving it (the handoff record checks it); null when unknown. */
    job: (id: string) => ExportJobView | null;
  };
};

const NO_BROWSER = 'Needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.';
const TOO_LARGE = 'This export would be over 500 MB. Export fewer screens or use 1x.';
const DOWNLOADS = 'C:\\Users\\you\\Downloads';
const DESIGNS = 'C:\\Users\\you\\Documents\\Designs';
/** Phase 3 WP-J: a handoff job's steps are its pictures plus one for the files, as the service counts them. */
const HANDOFF_LABEL = (done: number, total: number): string => (done < total - 1 ? `Preparing handoff: picture ${done + 1} of ${total - 1}` : 'Preparing handoff: writing the files');

/** Phase 3 WP-H: a picture a capture saved goes into the design's references (fake-references.ts). */
export type CapturedPicture = (slug: string, name: string, url: string, width: number, bytes: number) => string;

/** Phase 4 Data (WP-D8): what every data export says in its notes, as the service does (`DATA_IN_FILE_NOTE`). */
const DATA_NOTE = 'This file contains your data.';
type DataBody = Extract<ExportJobBody, { kind: 'data-png' | 'data-pdf' | 'data-html' | 'data-csv' }>;
const isDataBody = (body: ExportJobBody): body is DataBody => isDataKind(body.kind);
const isDataKind = (kind: string): kind is 'data-png' | 'data-pdf' | 'data-html' | 'data-csv' => kind === 'data-png' || kind === 'data-pdf' || kind === 'data-html' || kind === 'data-csv';

export const createFakeExports = (deps: { design: (slug: string) => DesignJson; written: (slug: string, screen: string) => boolean; setChrome: (path: string | null) => void; captured?: CapturedPicture; dataTitle?: (slug: string) => string | null }): FakeExports => {
  const jobs = new Map<string, { view: ExportJobView; body: ExportJobBody; end: FakeExportEnd }>();
  const started: ExportJobBody[] = [];
  const names = new Set<string>();
  let counter = 0;
  let held = false;
  let nextEnd: FakeExportEnd = 'done';
  let refusal: 'too-large' | 'no-browser' | null = null;
  let cancels = 0;

  /** The artboards a body asks for: written screens times chosen sizes, as the service plans them. */
  const count = (slug: string, body: ExportPlanBody): { boards: number; unwritten: string[] } => {
    const design = deps.design(slug);
    if (design.kind === 'page') return { boards: body.kind === 'png' || body.kind === 'pdf' ? body.options.viewports.length : 1, unwritten: [] };
    const screens = body.kind === 'png' || body.kind === 'pdf' ? (body.options.what.scope === 'all' ? design.screens : design.screens.filter((screen) => body.options.what.scope === 'screens' && body.options.what.screens.includes(screen.id))) : design.screens;
    const written = screens.filter((screen) => deps.written(slug, screen.id));
    const unwritten = screens.filter((screen) => !deps.written(slug, screen.id)).map((screen) => screen.title);
    const sizes = body.kind === 'png' || body.kind === 'pdf' ? body.options.viewports.length : 1;
    return { boards: written.length * (body.kind === 'wall' ? 1 : sizes), unwritten };
  };

  const plan = (slug: string, body: ExportPlanBody): ExportPlanResponse => {
    const { boards, unwritten } = count(slug, body);
    const scale = body.kind === 'png' ? body.options.scale : 2;
    const estimateBytes = refusal === 'too-large' ? EXPORT_FILE_BYTES_MAX + 1 : boards * (scale === 2 ? 1_400_000 : 380_000);
    const reason =
      refusal === 'no-browser'
        ? { reason: 'no-browser' as const, message: NO_BROWSER }
        : refusal === 'too-large'
          ? { reason: 'too-large' as const, message: TOO_LARGE }
          : boards === 0
            ? { reason: 'no-screens' as const, message: 'This canvas has no screens yet.' }
            : null;
    return {
      browser: refusal === 'no-browser' ? 'missing' : 'ready',
      artboards: boards,
      files: boards === 0 ? 0 : 1,
      pages: body.kind === 'pdf' || body.kind === 'pptx' ? boards : 0,
      estimateBytes,
      refusal: reason,
      skipped: { unwritten, missingSize: [] },
      ...(body.kind === 'wall' ? { wallScale: 0.32 } : {}),
    };
  };

  const fileName = (job: ExportJobView, body: ExportJobBody): string => {
    const version = 'version' in body && typeof body.version === 'string' ? `-${body.version}` : '';
    const base =
      body.kind === 'data-csv'
        ? `${job.slug}-${'dataset' in body.options ? body.options.dataset : body.options.part}.csv`
        : body.kind === 'data-html'
          ? `${job.slug}-snapshot.html`
          : body.kind === 'data-png'
            ? job.progress.total > 1
              ? `${job.slug}-pictures.zip`
              : `${job.slug}.png`
            : body.kind === 'data-pdf'
              ? `${job.slug}.pdf`
              : body.kind === 'handoff'
        ? `${job.slug}-handoff.zip`
        : body.kind === 'pptx'
          ? `${job.slug}${version}.pptx`
          : body.kind === 'wall'
        ? `${job.slug}${version}-wall.png`
        : body.kind === 'pdf'
          ? `${job.slug}${version}.pdf`
          : job.progress.total > 1
            ? `${job.slug}${version}-pictures.zip`
            : body.kind === 'png' && body.options.what.scope === 'screens'
              ? `${job.slug}-${body.options.what.screens[0] ?? 'screen'}-${body.options.viewports[0] ?? 'size'}${version}.png`
              : `${job.slug}${version}.png`;
    // Never replaces a file: the second one with a name gets " (2)", as the service names it.
    let name = base;
    for (let n = 2; names.has(name); n += 1) name = base.replace(/(\.[a-z]+)$/, ` (${n})$1`);
    names.add(name);
    return name;
  };

  const advance = (entry: { view: ExportJobView; body: ExportJobBody; end: FakeExportEnd }): void => {
    if (held || (entry.view.state !== 'running' && entry.view.state !== 'queued')) return;
    const total = entry.view.progress.total;
    const done = entry.view.progress.done + 1;
    const noun = entry.view.kind === 'pdf' || entry.view.kind === 'data-pdf' ? 'pages' : entry.view.kind === 'pptx' ? 'slides' : 'pictures';
    if (done < total) {
      entry.view = { ...entry.view, state: 'running', progress: { done, total, label: entry.body.kind === 'handoff' ? HANDOFF_LABEL(done, total) : `Exporting ${done + 1} of ${total} ${noun}` } };
      return;
    }
    if (entry.body.kind === 'capture') {
      const finished = new Date().toISOString();
      const address = new URL(entry.body.options.url);
      const host = address.hostname.replace(/[^a-z0-9.-]/gi, '-');
      const fail = (error: string): void => {
        entry.view = { ...entry.view, state: 'failed', error, finished };
      };
      if (host.startsWith('timeout.')) return fail(`Couldn't capture ${entry.body.options.url}: it took too long.`);
      if (host.startsWith('empty.')) return fail('The page was empty, so nothing was captured.');
      if (host.startsWith('notfound.')) return fail(`Couldn't find ${address.host}.`);
      if (host.startsWith('refused.')) return fail(`${address.host} refused the connection.`);
      if (host.startsWith('cert.')) return fail("The site's certificate isn't valid, so it wasn't captured.");
      if (entry.end === 'deleted') return fail('This design was deleted while capturing.');
      const sizes = entry.body.options.sizes === 'design' ? deps.design(entry.view.slug).viewports : [{ label: '', width: 1280 }];
      const failedSize = entry.end === 'partial' && sizes.length > 1 ? sizes.at(-1) : undefined;
      const made = sizes.filter((size) => size !== failedSize);
      const saved = made.map((size) => deps.captured?.(entry.view.slug, size.label === '' ? `${host}.png` : `${host}-${size.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`, address.href, size.width, 380_000 + size.width * 40) ?? `${host}.png`);
      entry.view = {
        ...entry.view,
        state: 'done',
        progress: { done: total, total, label: 'Captured' },
        result: { path: saved[0] ?? null, bytes: made.length * 420_000, failed: failedSize ? [{ screen: address.host, viewport: failedSize.label, reason: 'It took longer than 20 seconds to draw.' }] : [], notes: [] },
        finished,
      };
      return;
    }
    if (entry.body.kind === 'handoff') {
      const finished = new Date().toISOString();
      const zip = entry.body.options.zip;
      if (entry.end === 'save-failed' || entry.end === 'none') entry.view = { ...entry.view, state: 'failed', error: "Couldn't prepare the handoff: the disk is full.", finished };
      else if (entry.end === 'deleted') entry.view = { ...entry.view, state: 'failed', error: 'This design was deleted while exporting.', finished };
      else {
        const notes = [...(refusal === 'no-browser' ? ['Pictures and copy need Chrome, Edge or Chromium.'] : []), ...(entry.end === 'notes' ? ['The design changed while the handoff was made. Hand off again for the latest.'] : [])];
        const path = zip ? `${DOWNLOADS}\\${fileName(entry.view, entry.body)}` : `${DESIGNS}\\${entry.view.slug}\\handoff`;
        entry.view = { ...entry.view, state: 'done', progress: { done: total, total, label: 'Handoff ready' }, result: { path, bytes: zip ? total * 900_000 : 0, failed: [], notes }, finished };
      }
      return;
    }
    const finished = new Date().toISOString();
    // The name is chosen when the file is written, as the service does, so a cancelled job takes no name.
    const path = `${DOWNLOADS}\\${fileName(entry.view, entry.body)}`;
    switch (entry.end) {
      case 'none':
        entry.view = { ...entry.view, state: 'failed', error: isDataKind(entry.view.kind) && entry.view.kind === 'data-csv' ? 'Orders couldn’t be read, so there are no rows to export.' : 'Nothing could be rendered. Run Check to see why.', finished };
        return;
      case 'deleted':
        entry.view = { ...entry.view, state: 'failed', error: 'This design was deleted while exporting.', finished };
        return;
      case 'save-failed':
        entry.view = { ...entry.view, state: 'failed', error: `Couldn't save to ${DOWNLOADS}: the disk is full.`, finished };
        return;
      case 'partial':
        entry.view = {
          ...entry.view,
          state: 'done',
          progress: { done: total, total, label: `Exported ${total} of ${total}` },
          result: {
            path,
            bytes: total * 900_000,
            failed: [
              { screen: 'Checkout', viewport: 'Phone', reason: 'It took longer than 20 seconds to draw.' },
              { screen: 'Pricing', viewport: 'Laptop', reason: 'The page stopped with an error.' },
            ],
            notes: ['Home is taller than this picture allows at 2x, so it stops at 8,192 px. Export at 1x for 16,384 px.'],
          },
          finished,
        };
        return;
      default: {
        const dataNotes = isDataKind(entry.view.kind) ? [DATA_NOTE, ...(entry.end === 'notes' ? ["1 story step isn't in the file, because it would be over 30 MB."] : [])] : null;
        const notes = dataNotes ?? (entry.view.kind === 'pptx' ? ["Slides are pictures of each screen. Text isn't editable in PowerPoint."] : entry.view.kind === 'wall' ? ['Saved at 32% so the whole wall fits.'] : entry.end === 'notes' ? ["Files from the internet aren't in the export: fonts.example.com/inter.css."] : []);
        entry.view = { ...entry.view, state: 'done', progress: { done: total, total, label: `Exported ${total} of ${total}` }, result: { path, bytes: total * 900_000, failed: [], notes }, finished };
      }
    }
  };

  return {
    handlers: {
      'POST /designs/:slug/export-plan': ({ params, body }) => {
        deps.design(params.slug ?? '');
        return plan(params.slug ?? '', body);
      },
      'POST /export-jobs': ({ body }) => {
        // Phase 4 Data (WP-D8): a data page has no design record; its jobs are named by its title.
        if (isDataBody(body)) {
          const title = deps.dataTitle?.(body.slug) ?? null;
          if (title === null) throw new ServiceError('not-found', 'That data page isn’t there any more.');
          if ([...jobs.values()].some((job) => job.view.slug === body.slug && job.view.kind !== 'capture' && (job.view.state === 'queued' || job.view.state === 'running'))) throw new ServiceError('conflict', 'An export of this design is already running.');
          if ((body.kind === 'data-png' || body.kind === 'data-pdf') && refusal === 'no-browser') throw new ServiceError('invalid', NO_BROWSER);
          started.push(structuredClone(body));
          counter += 1;
          const story = (body.kind === 'data-png' || body.kind === 'data-pdf') && body.options.view === 'story';
          const total = body.kind === 'data-pdf' ? (story ? 4 : 2) : body.kind === 'data-png' && story ? 4 : 1;
          const noun = body.kind === 'data-pdf' ? 'pages' : 'pictures';
          const view: ExportJobView = { id: `j_fake${counter.toString().padStart(8, '0')}`, kind: body.kind, slug: body.slug, title, state: 'running', progress: { done: 0, total, label: `Exporting 1 of ${total} ${noun}` }, result: null, error: null, started: new Date().toISOString(), finished: null };
          jobs.set(view.id, { view, body: structuredClone(body), end: nextEnd });
          nextEnd = 'done';
          return { job: structuredClone(view) };
        }
        const design = deps.design(body.slug);
        const isCapture = body.kind === 'capture';
        // A capture has its own lane: one at a time per design, never behind an export.
        if ([...jobs.values()].some((job) => job.view.slug === body.slug && (job.view.kind === 'capture') === isCapture && (job.view.state === 'queued' || job.view.state === 'running'))) {
          throw new ServiceError('conflict', isCapture ? 'A capture of this design is already running.' : 'An export of this design is already running.');
        }
        if (body.kind === 'capture') {
          if (refusal === 'no-browser') throw new ServiceError('invalid', NO_BROWSER);
          started.push(structuredClone(body));
          counter += 1;
          const total = body.options.sizes === 'design' ? design.viewports.length : 1;
          const view: ExportJobView = { id: `j_fake${counter.toString().padStart(8, '0')}`, kind: 'capture', slug: body.slug, title: body.options.url, state: 'running', progress: { done: 0, total, label: `Capturing 1 of ${total}` }, result: null, error: null, started: new Date().toISOString(), finished: null };
          jobs.set(view.id, { view, body: structuredClone(body), end: nextEnd });
          nextEnd = 'done';
          return { job: structuredClone(view) };
        }
        if (body.kind === 'handoff') {
          // Phase 3 WP-J: Chrome missing does not refuse a handoff; the bundle is made without pictures (a note says so).
          const written = design.kind === 'page' ? 1 : design.screens.filter((screen) => deps.written(body.slug, screen.id)).length;
          if (written === 0) throw new ServiceError('invalid', 'Nothing to hand off yet.');
          started.push(structuredClone(body));
          counter += 1;
          const total = (refusal === 'no-browser' ? 0 : written * design.viewports.length) + 1;
          const view: ExportJobView = { id: `j_fake${counter.toString().padStart(8, '0')}`, kind: 'handoff', slug: body.slug, title: design.title, state: 'running', progress: { done: 0, total, label: HANDOFF_LABEL(0, total) }, result: null, error: null, started: new Date().toISOString(), finished: null };
          jobs.set(view.id, { view, body: structuredClone(body), end: nextEnd });
          nextEnd = 'done';
          return { job: structuredClone(view) };
        }
        // Phase 4 whiteboard (C23): the board kinds are refused as the service does until W6.
        if (body.kind === 'board-png' || body.kind === 'board-pdf' || body.kind === 'board-svg' || body.kind === 'board-zip') throw new ServiceError('internal', 'Not built yet.');
        const planned = plan(body.slug, body);
        if (planned.refusal) throw new ServiceError('invalid', planned.refusal.message);
        started.push(structuredClone(body));
        counter += 1;
        const total = Math.max(1, planned.artboards);
        const view: ExportJobView = {
          id: `j_fake${counter.toString().padStart(8, '0')}`,
          kind: body.kind,
          slug: body.slug,
          title: design.title,
          state: 'running',
          progress: { done: 0, total, label: `Exporting 1 of ${total} ${body.kind === 'pdf' ? 'pages' : body.kind === 'pptx' ? 'slides' : 'pictures'}` },
          result: null,
          error: null,
          started: new Date().toISOString(),
          finished: null,
        };
        const entry = { view, body: structuredClone(body), end: nextEnd };
        nextEnd = 'done';
        jobs.set(view.id, entry);
        return { job: structuredClone(view) };
      },
      'GET /export-jobs': () => ({ jobs: [...jobs.values()].map((job) => structuredClone(job.view)) }),
      'GET /export-jobs/:jobId': ({ params }) => {
        const entry = jobs.get(params.jobId ?? '');
        if (!entry) throw new ServiceError('not-found', 'That export is not running any more.');
        advance(entry);
        return { job: structuredClone(entry.view) };
      },
      'DELETE /export-jobs/:jobId': ({ params }) => {
        cancels += 1;
        const entry = jobs.get(params.jobId ?? '');
        if (entry && (entry.view.state === 'queued' || entry.view.state === 'running')) entry.view = { ...entry.view, state: 'cancelled', finished: new Date().toISOString() };
        return { ok: true };
      },
    },
    hooks: {
      hold: (on) => {
        held = on;
      },
      endNext: (end) => {
        nextEnd = end;
      },
      refuse: (reason) => {
        refusal = reason;
      },
      started: () => structuredClone(started),
      cancels: () => cancels,
      restart: () => jobs.clear(),
      setChrome: deps.setChrome,
      job: (id) => {
        const entry = jobs.get(id);
        return entry ? structuredClone(entry.view) : null;
      },
    },
  };
};
