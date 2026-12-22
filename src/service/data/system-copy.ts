// A data page's design system copy as its charts read it (documentation/specs/phase-4-data-technical.md AD-D16 rule 1):
// the text of `system/tokens.css` in the page's folder, the file a design's copy-on-link writes (`systems/link.ts`).
// The chart palette takes its series and its up and down colours from that text (`systemTokensOfCss`), on the page
// (through `GET /data/:slug`) and in every picture the service draws of the page (PNG, PDF, the snapshot).
//
// Read only, bounded and link-free: the file is resolved inside the page with no link on the way, opened without
// following a final link, and held to `SYSTEM_TOKENS_CSS_MAX` before a byte is read. Only UTF-8 text with no NUL is
// answered; anything else (missing, a link, too large, another encoding) is null and the palette falls to the host
// theme. Never throws.

import { readPlainBytes } from './files.ts';

/** The most of `system/tokens.css` the service hands to the palette. */
export const SYSTEM_TOKENS_CSS_MAX = 256 * 1024;
/** Where the copy's tokens are, inside the page's folder. */
export const SYSTEM_TOKENS_SEGMENTS: readonly string[] = Object.freeze(['system', 'tokens.css']);

/** The bytes as text when they are UTF-8 with no NUL and not blank (a leading BOM dropped); else null. */
export const systemCssText = (bytes: Uint8Array): string | null => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (text.includes('\u0000') || text.trim() === '') return null;
  return text;
};

/** The page's `system/tokens.css` as text, or null. */
export const readSystemTokensCss = async (dir: string): Promise<string | null> => {
  const read = await readPlainBytes(dir, SYSTEM_TOKENS_SEGMENTS, SYSTEM_TOKENS_CSS_MAX);
  return read.kind === 'ok' ? systemCssText(read.bytes) : null;
};
