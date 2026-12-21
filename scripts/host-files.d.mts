// Types for scripts/host-files.mjs (build step 9), so tests import it typed.

/** The extensions the host serves from a package, lower case. */
export const HOST_SERVED_EXTENSIONS: readonly string[];
/** The folders under dist/ that hold a frame's HTML. */
export const FRAME_FOLDERS: readonly string[];
/** Every reference in a stylesheet (`url(...)`, `@import "..."`), as written, in order. */
export function cssReferences(css: string): string[];
/** Every reference in an HTML file: tag `src`/`href` and its `<style>` blocks. */
export function htmlReferences(html: string): string[];
/** A reference to a file of the package (no scheme, not a fragment). */
export function isLocalReference(reference: string): boolean;
/** The path part of a local reference, without its query and fragment. */
export function referencePath(reference: string): string;
/** Whether the host serves a file with this name. */
export function isHostServed(file: string): boolean;
/** One sentence per reference in the built frames the host would fail on; empty when every frame loads. */
export function checkFrameFiles(input: { distDir: string }): Promise<string[]>;
