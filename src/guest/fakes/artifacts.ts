// Fake routes for the artifact type contract (documentation/specs/phase-4-library-and-canvas-technical.md
// §A.4, §A.5, §E row 1), as the real service answers them in a build that ships no new type yet:
//   - `GET /designs` lists `artifacts` (the aggregator reads `list()`): unless the fake starts empty, one item of a
//     later type (`newer`, declared "mindmap") and one whose artifact.json can't be read (`unreadable`);
//   - `POST /artifacts` checks the body as the service does (400), then refuses every type: 409 for Data and
//     Whiteboard ("... aren't available in this version of Design Chamber yet."), 400 for any other id;
//   - an unknown item is never changed: its slug is not a design, so the aggregator's design routes answer 404.
// A test or the harness adds or removes cards through `items`.

import type { ArtifactSummary } from '../../shared/api.ts';
import { ARTIFACT_TYPES, artifactTypeOf } from '../../shared/artifact-types.ts';
import { ARTIFACT_TYPE_PATTERN, BRIEF_MAX, TITLE_MAX } from '../../shared/limits.ts';
import type { FakeLane } from './lane.ts';

export type ArtifactFakes = {
  /** Every new-type card, by slug (a test may seed or remove). */
  readonly items: Map<string, ArtifactSummary>;
  /** The `artifacts` field of `GET /designs`, newest first. */
  list(): ArtifactSummary[];
};

const BODY_KEYS: ReadonlySet<string> = new Set(['type', 'title', 'brief', 'projectDirectory', 'sessionId']);

const sampleItems = (): [string, ArtifactSummary][] => [
  ['team-offsite-map', { slug: 'team-offsite-map', type: 'unknown', declared: 'mindmap', title: 'Team offsite map', reason: 'newer', updated: '2026-12-18T10:00:00.000Z' }],
  ['q3-numbers', { slug: 'q3-numbers', type: 'unknown', declared: null, title: null, reason: 'unreadable', updated: '2026-12-17T09:30:00.000Z' }],
];

export const register = (fake: FakeLane): ArtifactFakes => {
  // The aggregator seeds its sample designs first; an empty fake starts without cards too.
  const items = new Map<string, ArtifactSummary>(fake.designs.size > 0 ? sampleItems() : []);

  fake.on('POST /artifacts', ({ body }) => {
    const extra = Object.keys(body).find((key) => !BODY_KEYS.has(key));
    if (extra !== undefined) fake.fail('bad-request', `The new-item request has a field Design Chamber doesn't know: "${extra.slice(0, 40)}".`);
    const { type, title, brief } = body;
    if (typeof type !== 'string' || !ARTIFACT_TYPE_PATTERN.test(type)) return fake.fail('bad-request', 'Say which type to make.');
    if (typeof title !== 'string' || title.trim().length === 0 || title.length > TITLE_MAX) return fake.fail('bad-request', `The title must be 1 to ${TITLE_MAX} characters of text.`);
    if (typeof brief !== 'string' || brief.length > BRIEF_MAX) return fake.fail('bad-request', `The brief must be text of at most ${BRIEF_MAX} characters.`);
    if (!Object.hasOwn(body, 'projectDirectory')) return fake.fail('bad-request', 'Say which project this belongs to, or null for none.');
    const spec = artifactTypeOf(type, ARTIFACT_TYPES);
    if (spec === undefined || spec.contract !== 'artifact-json') return fake.fail('bad-request', 'That is not a type Design Chamber can make here.');
    // No new type ships in this build, so every one is refused here, as the service does.
    return fake.fail('conflict', `${spec.name.many} aren't available in this version of Design Chamber yet.`);
  });

  return {
    items,
    list: () => [...items.values()].sort((a, b) => (a.updated === b.updated ? a.slug.localeCompare(b.slug) : b.updated.localeCompare(a.updated))),
  };
};
