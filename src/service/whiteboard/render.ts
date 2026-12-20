// The whiteboard's trusted render (documentation/specs/phase-4-whiteboard-technical.md AD-21, §12 item 18, §13):
// the document the adapter hands out for a thumbnail, a check picture or a closer look. It is our own HTML around
// the SVG of a placed board page (`sceneToSvg`), with the fonts and pictures as `data:` URLs, and it is served under
// `TRUSTED_DOCUMENT_CSP`, unchanged.
//
// The picture itself is drawn by the check's renderer (src/service/whiteboard/check.ts), so the thumbnail, the check
// pictures and `dc look` are one drawing. This module is the gate every such document passes on its way out: agent
// text reaches the SVG only through `xmlText` / `xmlAttr`, and `assertTrustedBoardDocument` proves it for each
// document made, so a mistake in the writer becomes a failed picture, never markup of the agent's in a trusted page.

import type { LookPart } from '../../shared/artifact-types.ts';
import { THUMB_WIDTH } from '../../shared/limits.ts';
import type { WhiteboardCheck } from './check.ts';

/** Elements our writer and page document use; any other tag in the document is refused. */
const ALLOWED_TAGS: ReadonlySet<string> = new Set(['!doctype', 'html', 'head', 'meta', 'title', 'link', 'style', 'body', 'svg', 'g', 'rect', 'ellipse', 'path', 'text', 'image', 'tspan']);
const TAG = /<\s*\/?\s*([!A-Za-z][A-Za-z0-9:-]*)/g;
/** A link, source or handler attribute. Text and attribute values never hold a raw double quote (they are escaped), so this only meets real attributes. */
const URL_ATTRIBUTE = /\s(?:xlink:href|href|src|action|formaction|data|poster)\s*=\s*"([^"]*)"/gi;
const HANDLER_ATTRIBUTE = /\son[a-z]+\s*=\s*"/i;

export const UNTRUSTED_DOCUMENT_MESSAGE = "The board picture held something Design Chamber doesn't draw, so it was not made.";

/**
 * Refuses a board document that is not what our writer makes: a tag outside the fixed set (so no `script`, `iframe`,
 * `foreignObject`, `object`, `a`), an `on...` handler, or a link or source that is not a `data:` URL.
 */
export const assertTrustedBoardDocument = (html: string): void => {
  for (const match of html.matchAll(TAG)) {
    if (!ALLOWED_TAGS.has((match[1] ?? '').toLowerCase())) throw new Error(UNTRUSTED_DOCUMENT_MESSAGE);
  }
  if (HANDLER_ATTRIBUTE.test(html)) throw new Error(UNTRUSTED_DOCUMENT_MESSAGE);
  for (const match of html.matchAll(URL_ATTRIBUTE)) {
    if (!/^data:/i.test(match[1] ?? '')) throw new Error(UNTRUSTED_DOCUMENT_MESSAGE);
  }
};

export type BoardRender = (dir: string, signal: AbortSignal, part?: LookPart) => Promise<{ html: string; width: number; height: number }>;

/**
 * The adapter's `renderTrusted`. No part: the thumbnail, board page 1 fit to `THUMB_WIDTH`. A part: that page,
 * section or region as the check planned it. Every document is checked before it is answered.
 */
export const createBoardRender = (check: Pick<WhiteboardCheck, 'renderTrusted'>): BoardRender => async (dir, signal, part) => {
  const drawn = await check.renderTrusted(dir, signal, part);
  assertTrustedBoardDocument(drawn.html);
  // The thumbnail is never wider than the list shows it.
  if (part === undefined && drawn.width > THUMB_WIDTH) throw new Error('The board thumbnail came out wider than the list shows it.');
  return drawn;
};
