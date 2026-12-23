// Types for scripts/build-skill.mjs (build step 10b), so tests import it typed.
import type { ArtifactTypeSpec } from '../src/shared/artifact-types.ts';
import type { SystemQuestionSet } from '../src/shared/types.ts';

/** Writes dist/skills/design-system-builder/SKILL.md and returns the parsed interview (§8.8 rev 3). */
export function buildBuilderSkill(input: { packageRoot: string; distDir: string }): Promise<SystemQuestionSet>;

/**
 * Writes dist/skills/design-chamber/ (SKILL.md within its cap, presets/ and the capped reference/ docs); throws one sentence on a bad input.
 * `types` (this build's registry by default) and `dataSources` (this build's shipped kinds by default) say what ships; tests pass both to build for every type or none.
 */
export function buildDesignChamberSkill(input: {
  packageRoot: string;
  distDir: string;
  types?: readonly Readonly<ArtifactTypeSpec>[];
  dataSources?: readonly string[];
}): Promise<void>;
