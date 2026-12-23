// Visual harness only: puts the in-memory fake service behind a frame's host connection, so the real
// UI, service client, store and change feed run unchanged. Every harness frame (panel, page, Work
// Status, chat block) goes through here: `fake-main.ts` for the panel and the page, and `fake-sdk.ts`
// (a stand-in for `connectHost`) for the frames whose real entry point calls `getGuestHost()`.
//
// Scenario hooks, all on `window.__dcFake` of the frame:
//   - the fake backend's own (writePending, writeFile, ageDesign, linkDesign, padScreens, unwriteScreen, stallFrames, addDirections, addFlow, addRow, failNextRestore, touchTokens, checks, pageState, artifacts);
//   - `route(key, override)` / `clearRoutes()`: answer one route yourself (see `RouteOverride`);
//   - `layout`: the free canvas's layout.json, layout op and agent notes (`fake-layout.ts`);
//   - `walls`, `sizes`: the wall and size edit ops (`fake-walls.ts`, `fake-sizes.ts`);
//   - the page URL's `?routes=<json>` sets overrides before the first request, which `route()` cannot:
//     {"GET /status/designs": {"status": 200, "body": {"rows": [], "total": 0}}}.

import { ROUTE_KEYS, type RouteKey } from '../../../src/shared/api.ts';
import type { HostLike } from '../../../src/guest/host.ts';
import { withFakeLayout, type FakeLayoutHooks } from './fake-layout.ts';
import { withFakeSizes, type FakeSizesHooks } from './fake-sizes.ts';
import { withFakeWalls, type FakeWallsHooks } from './fake-walls.ts';
import { createFakeTransport, type FakeTransport, type RouteOverride } from './fake-transport.ts';

export type FakeHooks = Pick<FakeTransport['backend'], 'writePending' | 'writeFile' | 'ageDesign' | 'linkDesign' | 'padScreens' | 'unwriteScreen' | 'stallFrames' | 'addDirections' | 'addFlow' | 'addRow' | 'failNextRestore' | 'touchTokens' | 'checks' | 'pageState' | 'exports' | 'handoff' | 'references' | 'folders' | 'systems' | 'systemFiles' | 'reviewUpdates' | 'systemComments' | 'designSystem' | 'setProject' | 'setWarnings' | 'setMissingProjects' | 'requestSystemOpen' | 'views' | 'setInstructions' | 'artifacts' | 'whiteboards' | 'drawings' | 'data' | 'dataLive' | 'kept'> & {
  route: FakeTransport['routes']['set'];
  clearRoutes: FakeTransport['routes']['clear'];
  routeHits: FakeTransport['routes']['hits'];
  routeLastBody: FakeTransport['routes']['lastBody'];
  /** The free canvas: layout.json, the layout op and agent notes (`fake-layout.ts`). */
  layout: FakeLayoutHooks;
  walls: FakeWallsHooks;
  /** Sizes: the size edit op and its Undo (`fake-sizes.ts`). */
  sizes: FakeSizesHooks;
};

const isRouteKey = (key: string): key is RouteKey => (ROUTE_KEYS as readonly string[]).includes(key);

/** `?routes=` from the frame's own URL (the host page passes its query on); a typo is reported, not ignored. */
const routesFromUrl = (): Array<[RouteKey, RouteOverride]> => {
  const raw = new URLSearchParams(location.search).get('routes');
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object');
    return Object.entries(parsed).flatMap(([key, override]): Array<[RouteKey, RouteOverride]> => {
      if (isRouteKey(key)) return [[key, override as RouteOverride]];
      console.error(`design chamber harness: ?routes names an unknown route "${key}"`);
      return [];
    });
  } catch (error) {
    console.error(`design chamber harness: ?routes is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
    return [];
  }
};

/**
 * `?live=1`: answer service requests from the real built service instead of the fake backend. `shoot.mjs` proxies
 * `/live/*` to the service named by DC_LIVE_PORT and DC_LIVE_TOKEN, so the token never reaches the page. The call carries
 * this run's secret (`__DC_LIVE_SECRET__`, baked in by shoot.mjs) or the proxy refuses it. Only the README screenshot
 * scenario uses it, against a scratch designs root.
 */
declare const __DC_LIVE_SECRET__: string | undefined;
const liveRequest = async (request: { method: string; path: string; query?: Record<string, string>; body?: string }): Promise<{ status: number; body: string }> => {
  const query = new URLSearchParams(request.query ?? {}).toString();
  const response = await fetch(`/live/${request.path.replace(/^\/+/, '')}${query ? `?${query}` : ''}`, {
    method: request.method,
    headers: { 'x-dc-live': typeof __DC_LIVE_SECRET__ === 'string' ? __DC_LIVE_SECRET__ : '', ...(request.body ? { 'content-type': 'application/json' } : {}) },
    ...(request.body ? { body: request.body } : {}),
  });
  return { status: response.status, body: await response.text() };
};

/** The real host (talking to `host.html`) with `serviceRequest` answered by the fake backend. */
export const installFakeHost = <T extends HostLike>(real: T): T => {
  const fake = createFakeTransport();
  const live = new URLSearchParams(location.search).get('live') === '1';
  for (const [key, override] of routesFromUrl()) fake.routes.set(key, override);
  const walls = withFakeWalls(fake.serviceRequest);
  const sizes = withFakeSizes(walls.serviceRequest);
  const layout = withFakeLayout(sizes.serviceRequest);
  (window as unknown as { __dcFake?: FakeHooks }).__dcFake = {
    writePending: fake.backend.writePending,
    writeFile: fake.backend.writeFile,
    ageDesign: fake.backend.ageDesign,
    linkDesign: fake.backend.linkDesign,
    padScreens: fake.backend.padScreens,
    unwriteScreen: fake.backend.unwriteScreen,
    stallFrames: fake.backend.stallFrames,
    addDirections: fake.backend.addDirections,
    addFlow: fake.backend.addFlow,
    addRow: fake.backend.addRow,
    failNextRestore: fake.backend.failNextRestore,
    touchTokens: fake.backend.touchTokens,
    checks: fake.backend.checks,
    pageState: fake.backend.pageState,
    exports: fake.backend.exports,
    handoff: fake.backend.handoff,
    references: fake.backend.references,
    folders: fake.backend.folders,
    systems: fake.backend.systems,
    systemFiles: fake.backend.systemFiles,
    reviewUpdates: fake.backend.reviewUpdates,
    systemComments: fake.backend.systemComments,
    designSystem: fake.backend.designSystem,
    setWarnings: fake.backend.setWarnings,
    setProject: fake.backend.setProject,
    setMissingProjects: fake.backend.setMissingProjects,
    requestSystemOpen: fake.backend.requestSystemOpen,
    views: fake.backend.views,
    setInstructions: fake.backend.setInstructions,
    artifacts: fake.backend.artifacts,
    whiteboards: fake.backend.whiteboards,
    drawings: fake.backend.drawings,
    data: fake.backend.data,
    dataLive: fake.backend.dataLive,
    kept: fake.backend.kept,
    route: fake.routes.set,
    clearRoutes: fake.routes.clear,
    routeHits: fake.routes.hits,
    routeLastBody: fake.routes.lastBody,
    layout: layout.hooks,
    walls: walls.hooks,
    sizes: sizes.hooks,
  };
  return new Proxy(real, {
    get: (target, key, receiver) => (key === 'serviceRequest' ? (live ? liveRequest : layout.serviceRequest) : Reflect.get(target, key, receiver)),
  });
};
