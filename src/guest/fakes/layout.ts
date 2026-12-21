// Fake routes for the free design canvas (documentation/specs/phase-4-library-and-canvas-technical.md §C,
// §E row 2). WP-C1a fills these as it builds `layout.json`; until then they answer as the service's T0 stubs do.

import type { FakeLane } from './lane.ts';

export const register = (fake: FakeLane): void => {
  fake.on('GET /designs/:slug/versions/:vid/layout', ({ params }) => {
    fake.get(params.slug ?? '');
    return fake.notBuilt();
  });
};
