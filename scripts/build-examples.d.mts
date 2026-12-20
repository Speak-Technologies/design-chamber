// Types for scripts/build-examples.mjs (build step 10d), so tests import it typed.

/** A malformed example: `message` is the one sentence the build prints. */
export class ExampleError extends Error {}

/** Copies every rules/examples/<name>/ into dist/skills/design-chamber/examples/ after its checks; answers the names (empty without the folder). */
export function buildExamples(input: { packageRoot: string; distDir: string }): Promise<string[]>;
