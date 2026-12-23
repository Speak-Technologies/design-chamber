// Items this frame made, by type, until the list holds them (a New flow opens its item before the list is read again).
// Its own file so the New dialog can note a blank board without importing the registry, which imports the dialog.

import type { ArtifactTypeId } from '../../shared/artifact-types.ts';

export const madeTypes = new Map<string, ArtifactTypeId>();

/** A New flow made `slug` as `type`: open it as that, even while the list is stale. */
export const noteMadeType = (slug: string, type: ArtifactTypeId): void => {
  madeTypes.set(slug, type);
};
