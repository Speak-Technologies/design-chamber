// What the skill build reads from rules/, for the tests that build the skill in memory (skill-doc,
// playbook-docs): the real files, and the registry with every type flipped to shipped or to none.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { ARTIFACT_TYPES, type ArtifactTypeSpec } from '../../src/shared/artifact-types.ts';
import { parsePreset } from '../../src/shared/agent/presets.ts';
import { shippedTypesOf, type ShippedTypes } from '../../src/shared/agent/type-filter.ts';
import { REPO_RULES } from './helpers.ts';

/** The rules folder under test: the repo's, or another one for a mutation check (a copy with one line changed to see a test go red). */
export const RULES_DIR = process.env.DC_TEST_RULES_DIR ?? REPO_RULES;

export const readRules = (...parts: string[]): Promise<string> => readFile(path.join(RULES_DIR, ...parts), 'utf8');

/** The registry with `shipped` set on whiteboard and data (canvas, page and system stay as they are). */
export const typesWith = (shipped: boolean): Readonly<ArtifactTypeSpec>[] =>
  ARTIFACT_TYPES.map((spec) => (spec.id === 'whiteboard' || spec.id === 'data' ? { ...spec, shipped } : spec));

/** Both source kinds of data shipped, for a build that ships everything. */
export const EVERYTHING: ShippedTypes = shippedTypesOf(typesWith(true), ['web', 'agent']);
export const NOTHING: ShippedTypes = shippedTypesOf(typesWith(false), []);

/** Everything that exists in rules/reference/ shipped, as it would be if its type shipped: the largest build the files allow. */
export const existingShipped = (reference: Readonly<Record<string, string>>): ShippedTypes => ({
  ...EVERYTHING,
  whiteboard: 'whiteboard.md' in reference,
  data: 'data.md' in reference,
});

/** rules/reference/*.md by file name. */
export const readReference = async (): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const name of (await readdir(path.join(RULES_DIR, 'reference'))).filter((entry) => entry.endsWith('.md')).sort()) out[name] = await readRules('reference', name);
  return out;
};

/** Every input of `buildBundledSkill` and `buildSkillReferenceDocs`, read from the repo's rules/. */
export const realSkillInput = async () => {
  const presets: { id: string; title: string }[] = [];
  for (const name of (await readdir(path.join(RULES_DIR, 'presets'))).filter((entry) => entry.endsWith('.md')).sort()) {
    const id = name.slice(0, -'.md'.length);
    const preset = parsePreset(id, await readRules('presets', name));
    if (preset) presets.push({ id: preset.id, title: preset.name });
  }
  return {
    designRules: await readRules('DESIGN-RULES.md'),
    questions: await readRules('QUESTIONS.md'),
    waysOut: await readRules('WAYS-OUT.md'),
    chooser: await readRules('CHOOSER.md'),
    reference: await readReference(),
    presets,
  };
};
