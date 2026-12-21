// Types for scripts/build-examples.mjs (build step 10d), so tests import it typed.

/** A malformed example: `message` is the one sentence the build prints. */
export class ExampleError extends Error {}

/** Copies every rules/examples/<name>/ into dist/skills/design-chamber/examples/ after its checks; answers the names (empty without the folder). */
export function buildExamples(input: {
  packageRoot: string;
  distDir: string;
  /** The artifact registry (this build's by default): an example of a type that is not `shipped` is checked but not copied. */
  types?: readonly { id: string; shipped: boolean }[];
}): Promise<string[]>;
