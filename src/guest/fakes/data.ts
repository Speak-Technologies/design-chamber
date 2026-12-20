// Fake routes for Data (documentation/specs/phase-4-data-technical.md §4). T0-D registers the 23 routes as the
// service's stubs answer them ("Not built yet."); each work package replaces its rows here when it builds them.

import { ROUTE_KEYS, ROUTE_OWNERS } from '../../shared/api.ts';
import type { FakeLane } from './lane.ts';

export const register = (fake: FakeLane): void => {
  for (const key of ROUTE_KEYS) {
    if (ROUTE_OWNERS[key] === 'P4D') fake.on(key, () => fake.notBuilt());
  }
};
