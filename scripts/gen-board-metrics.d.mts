// Types for scripts/gen-board-metrics.mjs, so the drift test imports it typed.

/** A font the generator cannot read: `message` is the one sentence it prints. */
export class BoardMetricsError extends Error {}

/** The text of src/shared/board/fonts/metrics.generated.ts for the fonts under `filesDir`. */
export function generateBoardMetrics(input: { filesDir: string }): Promise<string>;

/** `[codePoint, width]` pairs, sorted, as the `cover` ranges and the `widths` string fonts/metrics.ts decodes. */
export function encodeAdvances(widths: readonly (readonly [number, number])[]): { cover: number[]; widths: string };

export const DEFAULT_FILES_DIR: string;
export const DEFAULT_OUTPUT: string;
