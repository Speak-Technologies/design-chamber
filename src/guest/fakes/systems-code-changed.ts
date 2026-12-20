// Fake route for Code changed (documentation/specs/phase-4-library-and-canvas-technical.md §L A6, §E row 7), with
// the real service's answers: `{ changed, project, files }` for a Ready system (`files` is how many of the source
// files its values came from changed, 0 when none did; `project` is the project folder's name, or null when the
// system wasn't made from code), 404 for an unknown system and 422 for a draft. The fake keeps its own systems:
// `acme` (Acme, Ready, made from the project "shop", 2 files changed) and `calm` (Calm, Ready, from "shop",
// unchanged). A test or the harness changes them through the returned control.

import type { CodeChangedResponse } from '../../shared/api.ts';
import type { FakeLane } from './lane.ts';

export type FakeCodeChangedSystem = {
  name: string;
  status: 'draft' | 'ready';
  /** What the route answers for this system while it is Ready. */
  answer: CodeChangedResponse;
};

export type SystemsCodeChangedFakes = {
  /** The fake's systems by id (a test may seed, change, make a draft or remove). */
  readonly systems: Map<string, FakeCodeChangedSystem>;
};

export const register = (fake: FakeLane): SystemsCodeChangedFakes => {
  const systems = new Map<string, FakeCodeChangedSystem>([
    ['acme', { name: 'Acme', status: 'ready', answer: { changed: true, project: 'shop', files: 2 } }],
    ['calm', { name: 'Calm', status: 'ready', answer: { changed: false, project: 'shop', files: 0 } }],
  ]);

  fake.on('GET /systems/:id/code-changed', ({ params }): CodeChangedResponse => {
    const system = systems.get(params.id ?? '');
    if (system === undefined) return fake.fail('not-found', 'That design system is no longer in your Designs folder.');
    if (system.status !== 'ready') return fake.fail('invalid', `${system.name} is a draft, so it can't be used for designs yet.`);
    return { ...system.answer };
  });

  return { systems };
};
