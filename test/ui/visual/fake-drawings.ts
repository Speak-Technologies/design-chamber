// Visual harness only: a canvas's drawings behind the fake backend. The routes are the guest fakes' own
// (src/guest/fakes/drawings.ts: read, chunk and patch with the real service's rules), over a `files` map per design.

import type { FakeDesign } from '../../../src/guest/fake-services.ts';
import type { FakeLane, FakeRouteHandler } from '../../../src/guest/fakes/lane.ts';
import { register } from '../../../src/guest/fakes/drawings.ts';
import type { RouteKey } from '../../../src/shared/api.ts';
import { DRAWINGS_FILE } from '../../../src/shared/drawings.ts';
import { LAYOUT_FILE } from '../../../src/shared/layout-json.ts';
import type { ChangeEvent, DesignJson } from '../../../src/shared/types.ts';
import { ServiceError } from './service-error.ts';

export type FakeDrawingsHooks = {
  /** drawings.json as it is saved now, or null while the canvas has none. */
  text: (slug: string) => string | null;
  /** The agent writes drawings.json as it is (valid or not); a `files` event follows. */
  agentWrite: (slug: string, text: string) => void;
  /** What drawings.json held when a version was taken. */
  atVersion: (slug: string, vid: string, text: string | null) => void;
  /** Design Chamber's own write (a Replace, or its Undo): the event carries `origin: 'user'`, as the service's does. */
  userWrite: (slug: string, text: string) => void;
  /** design.json now: drawing must leave it as it was. */
  design: (slug: string) => string;
};

export type FakeDrawingsDeps = {
  emitEvent: (event: Omit<ChangeEvent, 'seq'>) => void;
  design: (slug: string) => DesignJson;
  /** layout.json now, for which walls there are. */
  layoutText: (slug: string) => string | null;
};

export const createFakeDrawings = (deps: FakeDrawingsDeps): { handlers: Record<string, FakeRouteHandler>; hooks: FakeDrawingsHooks } => {
  const texts = new Map<string, Record<string, string>>();
  const routes = new Map<RouteKey, FakeRouteHandler>();
  const get = (slug: string): FakeDesign => {
    const files = texts.get(slug) ?? {};
    texts.set(slug, files);
    const layout = deps.layoutText(slug);
    if (layout === null) delete files[LAYOUT_FILE];
    else files[LAYOUT_FILE] = layout;
    // Safe: the drawings fake reads `design` and `files` only.
    return { design: deps.design(slug), files } as FakeDesign;
  };
  const lane: FakeLane = {
    on: (key, handler) => void routes.set(key, handler),
    designs: new Map<string, FakeDesign>(),
    get,
    emit: (slug, kind, files, origin, written) => deps.emitEvent({ slug, kind, ...(files ? { files } : {}), ...(origin ? { origin } : {}), ...(written ? { writer: written.writer, sha: written.sha } : {}) }),
    takeUpload: () => null,
    fail: (code, message) => {
      throw new ServiceError(code, message);
    },
    notBuilt: () => {
      throw new ServiceError('internal', 'This route is not built yet.');
    },
  };
  const fakes = register(lane);
  return {
    handlers: Object.fromEntries(routes),
    hooks: {
      text: (slug) => get(slug).files[DRAWINGS_FILE] ?? null,
      agentWrite: fakes.agentWrite,
      atVersion: fakes.atVersion,
      userWrite: (slug, text) => {
        get(slug).files[DRAWINGS_FILE] = text;
        deps.emitEvent({ slug, kind: 'files', files: [DRAWINGS_FILE], origin: 'user' });
      },
      design: (slug) => JSON.stringify(deps.design(slug)),
    },
  };
};
