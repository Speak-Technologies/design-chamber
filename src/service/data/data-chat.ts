// A data page in the chat (documentation/specs/phase-4-data-technical.md §12.5): the chip the New dialog and `/data`
// attach. The folder is made first (artifact.json, service state, an empty data.json), then the chip names it.
//
// The chip's link is the https link every chip uses (`chipUrlOf`), never a `file:` URL, and its text carries the
// folder, never the bearer token or a secret. Nothing here writes a file except the create a new chip asks for.

import { buildDataChipText } from '../../shared/agent/data-chip.ts';
import { chipUrlOf, titleFromBrief } from '../../shared/agent/chip.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import type { ChipResponse } from '../../shared/api.ts';
import { DATA_SOURCE_KINDS_SHIPPED } from '../../shared/data/types.ts';
import { HOST_ATTACH_TITLE_MAX } from '../../shared/limits.ts';
import { CHIP_PROVIDER_ID, type DesignChip } from '../../shared/types.ts';
import { createArtifact } from '../artifacts/create.ts';
import { ensureArtifactStore } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { findSkillReferenceDir } from '../instructions.ts';

/**
 * The chip of a data page. `data.kind` is `canvas`: the chip's data names a design kind and has no word for another
 * type, the same stand-in the whiteboard's chip uses; the slug is what links the chip to the page.
 */
const chipOf = (slug: string, title: string, created: string, text: string): DesignChip => ({
  providerId: CHIP_PROVIDER_ID,
  id: `design:${slug}`,
  title: clip(oneLine(title), HOST_ATTACH_TITLE_MAX),
  url: chipUrlOf('design', slug, created),
  text,
  data: { slug, kind: 'canvas' },
});

/** A new data page for the New dialog or `/data`: the folder is made, then the chip. */
export const createDataChip = async (ctx: ServiceContext, input: { brief: string; projectDirectory: string | null }): Promise<ChipResponse> => {
  const store = ensureArtifactStore(ctx);
  const fromBrief = titleFromBrief(input.brief, 'canvas');
  const title = input.brief.trim() === '' || fromBrief === titleFromBrief('', 'canvas') ? 'New data page' : fromBrief;
  const slug = await createArtifact({ store, settings: ctx.settings, hub: ctx.hub, log: ctx.log }, { type: 'data', title, brief: input.brief, projectDirectory: input.projectDirectory, sessionId: null, from: 'chip' });
  const detail = await store.detail(slug);
  const text = buildDataChipText({
    title: detail.summary.title,
    folder: detail.path,
    slug,
    sources: DATA_SOURCE_KINDS_SHIPPED,
    referenceDir: await findSkillReferenceDir(ctx.packageRoot),
    brief: input.brief,
  });
  return { slug, chip: chipOf(slug, detail.summary.title, detail.summary.created, text) };
};
