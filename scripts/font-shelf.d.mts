// Types for scripts/font-shelf.mjs (build step 10a), so tests import it typed.

/** A bad design font shelf: `message` is the one sentence the build prints. */
export class FontShelfError extends Error {}

/** Copies the validated shelf and generated README into `dist/skills/design-chamber/fonts/`; answers the copied relative paths. */
export function copyFontShelf(input: { packageRoot: string; distDir: string }): Promise<string[]>;
