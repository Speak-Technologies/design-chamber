// A token or CSS value as two places compare it (the design-system drift check, the check's system fit and the handoff
// token map all call this one). Pure.

/** Trimmed, hex lower-cased: `#FFF ` and `#fff` are the same value (§5.12). */
export const normaliseValue = (value: string): string => value.trim().replace(/#[0-9a-fA-F]{3,8}\b/g, (hex) => hex.toLowerCase());
