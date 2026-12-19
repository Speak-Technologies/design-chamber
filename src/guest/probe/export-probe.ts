// The export probe (documentation/specs/phase-3-technical.md AD-7): built as an IIFE
// (`__dcExportProbe`, scripts/build.mjs) and embedded in the service as `__DC_EXPORT_PROBE__`, to be
// evaluated in each export render for links, copy text and comment anchors.
//
// T0 placeholder: WP-A2 writes the real probe. Until then nothing evaluates it, and it answers nothing.

/** The probe's answer shape is WP-A2's; `sanitizeExportProbe` in the service validates whatever comes back. */
export const collect = (): null => null;
