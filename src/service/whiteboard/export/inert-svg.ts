// Whether an SVG picture may be put inside an exported SVG file (AD-22: "no script, no event attribute, no external
// reference"). Shown as a picture (`<image>`), an SVG runs no script and loads nothing in any browser; this is about
// the file somebody passes on, which other programs open and take apart. Anything not plainly harmless is refused, and
// the picture then shows as a grey box with a note. Pure; reads the text only.

const REFUSED: readonly RegExp[] = [
  // Elements that run, embed or change things, with any namespace prefix.
  /<\s*(?:[\w.-]+:)?(?:script|foreignObject|iframe|object|embed|handler|listener)\b/i,
  // An animation that writes a link or a handler.
  /attributeName\s*=\s*["']?\s*(?:[\w.-]+:)?(?:href|on\w+)/i,
  /[\s"'/]on[a-z]+\s*=/i,
  // Entities and stylesheets from outside, and a doctype that could declare them.
  /<!(?:doctype|entity)/i,
  /<\?xml-stylesheet/i,
  /@import/i,
  /image-set\s*\(/i,
  /\bsrc\s*\(/i,
  // Makes `#a` a link to somewhere else.
  /\bxml:base\b/i,
  /javascript\s*:/i,
  // A CSS escape can spell any of the above (`@\import` is `@import`), and a plain picture has no use for a backslash.
  /\\/,
  // Web page elements inside the picture load things in ways of their own (`poster`, `srcset`, a refresh).
  /http:\/\/www\.w3\.org\/1999\/xhtml/i,
  // Not text we can judge: another encoding, or bytes that are not UTF-8.
  /[\0\ufffd]/,
  /<\?xml[^>]*encoding\s*=\s*["'](?!utf-8["']|us-ascii["'])/i,
  // A named entity other than XML's five: declared somewhere, or read differently by an HTML program.
  /&(?!(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});)/i,
];

const charOf = (code: number): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd');
/** Character references as the characters they are: `u&#114;l(` is `url(` to whatever reads the picture. */
const decoded = (text: string): string => text.replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));/gi, (_, hex: string | undefined, dec: string | undefined) => charOf(hex !== undefined ? Number.parseInt(hex, 16) : Number(dec)));

/** A link inside the picture itself, or a plain picture held in it. */
const INNER_LINK = /^\s*(?:#|data:image\/(?:png|jpeg|gif|webp);base64,)/i;
const LINK_ATTRIBUTE = /[\s"'/](?:[\w.-]+:)?(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*))/gi;
const CSS_URL = /url\(\s*(?:&quot;|&apos;|["'])?([^)]{0,64})/gi;

const isInertText = (text: string): boolean => {
  for (const match of text.matchAll(LINK_ATTRIBUTE)) if (!INNER_LINK.test(match[1] ?? match[2] ?? match[3] ?? '')) return false;
  for (const match of text.matchAll(CSS_URL)) if (!INNER_LINK.test(match[1] ?? '')) return false;
  return true;
};

/** True when the SVG holds no script, no handler and nothing that points outside it. */
export const isInertSvg = (bytes: Uint8Array): boolean => {
  const text = new TextDecoder('utf-8').decode(bytes);
  // The markup as written (an attribute can't be made of character references), then what its text and values say.
  if (REFUSED.some((pattern) => pattern.test(text)) || !isInertText(text)) return false;
  const read = decoded(text);
  if (read === text) return true;
  // Decoding can leave a lone `&` (from `&#38;`): that rule is for the markup, so it is not asked again.
  return !REFUSED.slice(0, -1).some((pattern) => pattern.test(read)) && isInertText(read);
};
