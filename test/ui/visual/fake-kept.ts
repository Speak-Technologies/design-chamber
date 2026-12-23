// Visual harness only: the "kept yours" list behind the fake backend, with the guest fakes' own routes
// (src/guest/fakes/kept.ts). `window.__dcFake.kept.set(slug, list)` plays the guard.

import { register, type KeptFakes } from '../../../src/guest/fakes/kept.ts';
import type { FakeLane, FakeRouteHandler } from '../../../src/guest/fakes/lane.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { ServiceError } from './service-error.ts';

export const createFakeKept = (emitEvent: (event: Omit<ChangeEvent, 'seq'>) => void): { handlers: Record<string, FakeRouteHandler>; hooks: KeptFakes } => {
  const handlers: Record<string, FakeRouteHandler> = {};
  const unused = (): never => {
    throw new ServiceError('internal', 'The kept fake has no designs of its own.');
  };
  const lane: FakeLane = {
    on: (key, handler) => void (handlers[key] = handler),
    designs: new Map(),
    get: unused,
    emit: (slug, kind) => emitEvent({ slug, kind }),
    takeUpload: () => null,
    fail: (code, message) => {
      throw new ServiceError(code, message);
    },
    notBuilt: unused,
  };
  return { handlers, hooks: register(lane) };
};
