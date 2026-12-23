// Types for scripts/board-fonts.mjs (build step 5b), so tests import it typed.

/** A font file the build refuses: `message` is the one sentence the build prints. */
export class BoardFontsError extends Error {}

/** Copies src/shared/board/fonts/files/ (`*.woff2` and `OFL.txt`, layout kept) into dist/panel/fonts/; answers the copied paths (empty without the folder). */
export function copyBoardFonts(input: { packageRoot: string; distDir: string }): Promise<string[]>;

/** `css` with every `url(fonts/<file>.woff2)` written as a `data:` URL of that file under src/shared/board/fonts/files/; everything else is unchanged. */
export function inlineBoardFonts(input: { css: string; packageRoot: string }): Promise<string>;
