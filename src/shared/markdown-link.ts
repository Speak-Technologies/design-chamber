// The one place that decides which URL a piece of agent-written text may link to. Pure, no imports:
// the systems page renderer (`src/service/systems/markdown-html.ts`, which re-exports
// `markdownLinkUrl`) and the host-chrome note text (`note-text.ts`) both use it. A refused URL is
// shown as written text, never as a link.

/** Control characters and spaces: a scheme split by them (`java\tscript:`) is not a URL we keep. */
const hasControl = (url: string): boolean => {
  for (const ch of url) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029 || code === 0x85) return true;
  }
  return false;
};

const SCHEME = /^([a-z][a-z0-9+.-]*):/;

/**
 * The URL a markdown link may carry, or null when it must not: http, https, mailto, or a relative
 * path (no scheme, not protocol-relative, no backslash, no control character or space). A refused
 * URL is shown as written text, never as a link. The value still goes through `escapeHtml` as an
 * attribute, so an entity or a quote in it cannot leave the attribute either.
 */
export const markdownLinkUrl = (raw: string): string | null => {
  const url = raw.trim();
  if (url === '' || hasControl(url) || url.includes('\\')) return null;
  const scheme = SCHEME.exec(url.toLowerCase())?.[1];
  if (scheme !== undefined) return scheme === 'http' || scheme === 'https' || scheme === 'mailto' ? url : null;
  if (url.startsWith('//')) return null;
  return url;
};

/** The longest address a note link may carry. */
export const NOTE_LINK_URL_MAX = 500;

/**
 * The stricter rule for note text on the wall: an absolute http or https address with a host and no
 * login part, and nothing else (no mailto, no relative path, no fragment-only link). A browser's
 * own URL parser must agree it is http or https, so a trick the scheme check misses still fails.
 * Returns the trimmed address as written, or null.
 */
export const noteLinkUrl = (raw: string): string | null => {
  const url = markdownLinkUrl(raw);
  if (url === null || url.length > NOTE_LINK_URL_MAX) return null;
  const scheme = SCHEME.exec(url.toLowerCase())?.[1];
  if ((scheme !== 'http' && scheme !== 'https') || !/^https?:\/\/[^/]/i.test(url)) return null;
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '' || parsed.username !== '' || parsed.password !== '') return null;
  } catch {
    return null;
  }
  return url;
};
