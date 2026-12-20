// Fake routes for the artifact type contract (documentation/specs/phase-4-library-and-canvas-technical.md
// §A.4, §E row 1). WP-L1 fills these as it builds the real routes; until then they answer as the service's
// T0 stubs do.

import type { FakeLane } from './lane.ts';

export const register = (fake: FakeLane): void => {
  fake.on('POST /artifacts', () => fake.notBuilt());
};
