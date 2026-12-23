// What a part link names (documentation/specs/phase-4-data-technical.md AD-D18, §9). Pure; the one reader of a ref, for
// a design's embeds, a whiteboard's data parts and the page that opens one.

import { DATA_ID_PATTERN, DATA_PART_REF_PATTERN, SLUG_PATTERN } from '../limits.ts';

/** What Copy part link puts before the ref. */
export const PART_LINK_PREFIX = 'dc-part:';

export type PartTarget = { slug: string; part: string };

/** The data page and part a ref (`<slug>#<part>`) names, or null when it is not a part link. */
export const partTargetOf = (ref: unknown): PartTarget | null => {
  if (typeof ref !== 'string' || !DATA_PART_REF_PATTERN.test(ref)) return null;
  const hash = ref.indexOf('#');
  const slug = ref.slice(0, hash);
  const part = ref.slice(hash + 1);
  return SLUG_PATTERN.test(slug) && DATA_ID_PATTERN.test(part) ? { slug, part } : null;
};

/** The ref of text that is one part link and nothing else (space round it aside), or null. */
export const partRefOfText = (text: string): string | null => {
  // A link is far shorter: a long paste is not read twice.
  if (text.length > 400) return null;
  const link = text.trim();
  if (!link.startsWith(PART_LINK_PREFIX)) return null;
  const ref = link.slice(PART_LINK_PREFIX.length);
  return partTargetOf(ref) === null ? null : ref;
};
