// A registry for the type-contract tests: a copy of ARTIFACT_TYPES with Data and Whiteboard shipped (as this build
// ships them) or turned off, and a fake adapter for each (the real ones have their own tests). An item is "pending" (no content yet)
// while its content file is missing or empty, which is what rule 4 asks of a type switch.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { ARTIFACT_TYPES, type ArtifactTypeId, type ArtifactTypeSpec } from '../../../src/shared/artifact-types.ts';
import { createArtifactRegistry, type ArtifactAdapter, type ArtifactRegistry } from '../../../src/service/artifacts/registry.ts';

export type FakeTypeId = Extract<ArtifactTypeId, 'data' | 'whiteboard'>;

/** The content file each fake type reads; empty or missing = pending. */
export const CONTENT_FILE: Readonly<Record<FakeTypeId, string>> = { data: 'data.json', whiteboard: 'board.json' };

/** The types with exactly `ids` of Data and Whiteboard shipped (this build ships both; a test can turn one off). */
export const shippedTypes = (ids: readonly FakeTypeId[] = ['data', 'whiteboard']): readonly Readonly<ArtifactTypeSpec>[] =>
  ARTIFACT_TYPES.map((spec) => (spec.id === 'data' || spec.id === 'whiteboard' ? { ...spec, shipped: ids.includes(spec.id) } : spec));

/** The types of a build from before the whiteboard's release (PR 3): the whiteboard and data named, neither shipped. */
export const beforeBoardTypes = (): readonly Readonly<ArtifactTypeSpec>[] =>
  ARTIFACT_TYPES.map((spec) => (spec.id === 'whiteboard' || spec.id === 'data' ? { ...spec, shipped: false } : spec));

/** The registry of a build from before the whiteboard's release: no type of its own ships, so no adapter. */
export const beforeBoardRegistry = (): ArtifactRegistry => createArtifactRegistry(beforeBoardTypes(), []);

/** The types of a build from before data pages' release (PR 4): the whiteboard shipped, data named but not shipped. */
export const beforeDataTypes = (): readonly Readonly<ArtifactTypeSpec>[] => ARTIFACT_TYPES.map((spec) => (spec.id === 'data' ? { ...spec, shipped: false } : spec));

/** The registry of a build from before data pages' release: the whiteboard with a fake adapter, no data adapter. */
export const beforeDataRegistry = (): ArtifactRegistry => {
  const types = beforeDataTypes();
  return createArtifactRegistry(types, [fakeAdapter(types, 'whiteboard')]);
};

export type FakeAdapterOptions = {
  /** Replaces the scaffold (a test of a bad path or a failing write). */
  scaffold?: ArtifactAdapter['scaffold'];
  /** Replaces the card's facts (a test of what happens while the item is being read). */
  summarize?: ArtifactAdapter['summarize'];
};

export const fakeAdapter = (types: readonly Readonly<ArtifactTypeSpec>[], id: FakeTypeId, options: FakeAdapterOptions = {}): ArtifactAdapter => {
  const spec = types.find((one) => one.id === id);
  if (spec === undefined) throw new Error(`no spec for ${id}`);
  return {
    spec,
    summarize:
      options.summarize ??
      (async (dir) => {
        const text = await readFile(path.join(dir, CONTENT_FILE[id]), 'utf8').catch(() => '');
        return { pending: text.trim() === '', counts: [], warnings: [] };
      }),
    scaffold: options.scaffold ?? (() => [{ rel: CONTENT_FILE[id], bytes: new TextEncoder().encode('') }]),
    check: {
      static: async () => ({ findings: [] }),
      plan: async () => ({ parts: [], skipped: 0, notes: [] }),
    },
  };
};

export const fakeRegistry = (options: Partial<Record<FakeTypeId, FakeAdapterOptions>> = {}): ArtifactRegistry => {
  const types = shippedTypes();
  return createArtifactRegistry(types, [fakeAdapter(types, 'data', options.data), fakeAdapter(types, 'whiteboard', options.whiteboard)]);
};
