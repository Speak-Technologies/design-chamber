// Which type an item is, for opening it (src/ui/types/registry.ts `itemTypeOfSlug`). Pure: no DOM, no store.

import type { DesignListResponse } from '../../shared/api.ts';
import type { ArtifactTypeId } from '../../shared/artifact-types.ts';

/**
 * The type of the item `slug` names: from the list first, then from what this frame just made (a New flow knows the
 * type before the list does). Null for an item of a type this build can't open; undefined when neither knows yet,
 * so the caller waits for the list instead of guessing (a data page opened as a canvas crashed the design view).
 */
export const typeOfSlugIn = (
  list: Pick<DesignListResponse, 'designs' | 'artifacts'> | null | undefined,
  made: ReadonlyMap<string, ArtifactTypeId>,
  slug: string,
): ArtifactTypeId | null | undefined => {
  const design = list?.designs.find((entry) => entry.slug === slug);
  if (design) return design.kind;
  const artifact = list?.artifacts?.find((entry) => entry.slug === slug);
  if (artifact) return artifact.type === 'unknown' ? null : artifact.type;
  return made.get(slug);
};
