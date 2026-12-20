// Visual harness only: the handoff state of each design (Phase 3 AD-12 to AD-14), in memory, enough for the Hand off
// sheet, its notice and the viewer's handoff line to run against. The real rules are the service's
// (src/service/routes/handoff.ts, src/service/handoff/**); this answers the same shapes and sentences. The bundle job
// itself is fake-exports.ts's (`kind: 'handoff'`).

import type { ExportJobView, HandoffRecordView, HandoffStartedBody, HandoffViewResponse, HandoffWarning } from '../../../src/shared/api.ts';
import { buildHandoffPrompt } from '../../../src/shared/agent/handoff-prompt.ts';
import type { DesignJson } from '../../../src/shared/types.ts';
import { ServiceError } from './service-error.ts';

type Req = { params: Record<string, string> };

export type FakeHandoff = {
  handlers: {
    'GET /designs/:slug/handoff': (req: Req) => HandoffViewResponse;
    'POST /designs/:slug/handoff/started': (req: Req & { body: HandoffStartedBody }) => HandoffViewResponse;
  };
  /** Test hooks (shoot.mjs reaches them through `window.__dcFake.handoff`). */
  hooks: {
    /** A design was handed off before: to this project, with this chat; `changed` names screens changed since. */
    seed: (slug: string, record: { projectDirectory: string | null; sessionId: string | null; changed?: string[]; promptSent?: boolean | null }) => void;
    /** Extra rows under "Before you hand off" (checks, agent working and the like the fake does not work out). */
    warn: (slug: string, warnings: HandoffWarning[]) => void;
    /** The chats recorded, oldest first. */
    started: () => HandoffStartedBody[];
  };
};

const DESIGNS = 'C:\\Users\\you\\Documents\\Designs';

export const createFakeHandoff = (deps: {
  design: (slug: string) => DesignJson;
  written: (slug: string, screen: string) => boolean;
  job: (id: string) => ExportJobView | null;
  chrome: () => boolean;
}): FakeHandoff => {
  const records = new Map<string, { at: string; projectDirectory: string | null; sessionId: string | null; changed: string[]; promptSent: boolean | null }>();
  const extra = new Map<string, HandoffWarning[]>();
  const started: HandoffStartedBody[] = [];

  const view = (slug: string): HandoffViewResponse => {
    const design = deps.design(slug);
    const bundlePath = `${DESIGNS}\\${slug}\\handoff`;
    const roots = new Map<string, number>();
    for (const screen of design.screens) if (screen.direction) roots.set(screen.direction.of, (roots.get(screen.direction.of) ?? 0) + 1);
    const open = design.comments.filter((comment) => comment.status === 'open').length;
    const unwritten = design.kind === 'canvas' ? design.screens.filter((screen) => !deps.written(slug, screen.id)).map((screen) => screen.title) : [];
    const warnings: HandoffWarning[] = [...roots].map(([id, count]) => ({ kind: 'directions', screen: design.screens.find((screen) => screen.id === id)?.title ?? id, count }));
    if (unwritten.length > 0) warnings.push({ kind: 'unwritten', screens: unwritten });
    if (open > 0) warnings.push({ kind: 'open-comments', count: open });
    warnings.push(...(extra.get(slug) ?? []));
    const record = records.get(slug) ?? null;
    const kept = design.screens.filter((screen) => screen.direction === undefined);
    const changes = record === null ? null : kept.map((screen) => ({ screen: screen.title, state: record.changed.includes(screen.title) ? ('changed' as const) : ('unchanged' as const) }));
    const last: HandoffRecordView | null = record === null ? null : { at: record.at, projectDirectory: record.projectDirectory, sessionId: record.sessionId, promptSent: record.promptSent, changedSince: record.changed.length > 0 };
    // As the service: the prompt names the screens to update when any changed since the last handoff.
    const changedScreens = changes !== null && changes.some((change) => change.state !== 'unchanged') ? changes.filter((change) => change.state !== 'unchanged').map((change) => change.screen) : null;
    return {
      prompt: buildHandoffPrompt({ title: design.title, bundlePath, viewports: design.viewports, changedScreens, tokenMap: false, pictures: deps.chrome(), copy: deps.chrome(), openComments: open }),
      bundlePath,
      warnings,
      last,
      changes,
      browser: deps.chrome() ? 'ready' : 'missing',
    };
  };

  return {
    handlers: {
      'GET /designs/:slug/handoff': ({ params }) => view(params.slug ?? ''),
      'POST /designs/:slug/handoff/started': ({ params, body }) => {
        const slug = params.slug ?? '';
        deps.design(slug);
        const job = deps.job(body.jobId);
        if (job === null || job.slug !== slug || job.kind !== 'handoff' || job.state !== 'done') throw new ServiceError('not-found', "That handoff isn't there any more. Hand off again.");
        started.push({ ...body });
        records.set(slug, { at: new Date().toISOString(), projectDirectory: body.projectDirectory, sessionId: body.sessionId, changed: [], promptSent: body.promptSent === false ? false : true });
        return view(slug);
      },
    },
    hooks: {
      seed: (slug, record) => {
        records.set(slug, { at: new Date(Date.now() - 3 * 3600_000).toISOString(), projectDirectory: record.projectDirectory, sessionId: record.sessionId, changed: record.changed ?? [], promptSent: record.promptSent === undefined ? (record.sessionId === null ? null : true) : record.promptSent });
      },
      warn: (slug, warnings) => {
        extra.set(slug, warnings);
      },
      started: () => started.map((one) => ({ ...one })),
    },
  };
};
