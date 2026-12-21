// A data page in the chat (documentation/specs/phase-4-data-technical.md §12.5): the chip the New dialog and `/data`
// attach (the folder is made first: artifact.json, service state, an empty data.json, then the chip names it), and
// `POST /designs/:slug/prompt` for a page that exists: Continue in chat, Ask the agent (and the first ask after Start)
// and the Checks badge's ask. Their text names the page by title and folder name and carries the `dc read` outline,
// never a row or a value (src/shared/agent/data-prompts.ts).
//
// The chip's link is the https link every chip uses (`chipUrlOf`), never a `file:` URL, and its text carries the
// folder, never the bearer token or a secret. Nothing here writes a file except the create a new chip asks for.

import { buildDataChipText } from '../../shared/agent/data-chip.ts';
import { buildDataAskText, buildDataChecksText, buildDataContinueText, buildDataPageChipText, DataAskTooLongError } from '../../shared/agent/data-prompts.ts';
import { chipUrlOf, titleFromBrief } from '../../shared/agent/chip.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import type { ChipResponse, PromptResponse } from '../../shared/api.ts';
import { DATA_SOURCE_KINDS_SHIPPED } from '../../shared/data/types.ts';
import { ASK_TEXT_MAX, HOST_ATTACH_TITLE_MAX } from '../../shared/limits.ts';
import { CHIP_PROVIDER_ID, type DesignChip } from '../../shared/types.ts';
import { createArtifact } from '../artifacts/create.ts';
import { ensureArtifactStore, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { findSkillReferenceDir } from '../instructions.ts';
import { formatDataSection, readDataSection } from './data-read.ts';

/**
 * The chip of a data page, for every way one is made (`POST /chip` and each purpose of the page's prompt). `data.kind`
 * is `data`, so nothing reads the page as a canvas to build; the slug is what links the chip to the page.
 */
const chipOf = (slug: string, title: string, created: string, text: string): DesignChip => ({
  providerId: CHIP_PROVIDER_ID,
  id: `design:${slug}`,
  // The host shows it and the agent may read it: one line with nothing invisible (`stripInvisible`).
  title: clip(stripInvisible(oneLine(title)), HOST_ATTACH_TITLE_MAX),
  url: chipUrlOf('design', slug, created),
  text,
  data: { slug, kind: 'data' },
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

// ---- a page that exists ----

/** A purpose a data page has no message for (its sentence; the user can still ask in their own words). */
export const DATA_PURPOSE_MESSAGE = "A data page doesn't have that. Ask the agent in your own words instead.";
/** Comments on a data page are kept, but this version doesn't send them to the chat yet. */
export const DATA_COMMENTS_MESSAGE = "A data page's comments can't be sent to the chat in this version. Ask the agent in your own words instead.";

type DataPromptInput = { purpose: 'continue' } | { purpose: 'checks' } | { purpose: 'ask'; text: string };

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The body of a data page's prompt (untrusted). */
export const parseDataPromptBody = (body: unknown): DataPromptInput => {
  if (!isObj(body)) throw new ApiError('bad-request', 'The prompt request is not valid.');
  const { purpose } = body;
  if (purpose === 'continue' || purpose === 'checks') return { purpose };
  if (purpose === 'ask') {
    if (typeof body.text !== 'string' || body.text.trim() === '') throw new ApiError('bad-request', 'Write what you want the agent to do.');
    const text = body.text.trim();
    if (text.length > ASK_TEXT_MAX) throw new ApiError('invalid', `Your message is ${text.length - ASK_TEXT_MAX} characters over the limit of ${ASK_TEXT_MAX}. Shorten it and send again.`);
    if (body.element !== undefined && body.element !== null) throw new ApiError('bad-request', 'A data page ask names no page element.');
    if (body.board !== undefined && body.board !== null) throw new ApiError('bad-request', 'A data page ask names no board items.');
    return { purpose, text };
  }
  if (purpose === 'revision') throw new ApiError('conflict', DATA_COMMENTS_MESSAGE);
  if (purpose === 'offline' || purpose === 'restyle' || purpose === 'system-update') throw new ApiError('conflict', DATA_PURPOSE_MESSAGE);
  throw new ApiError('bad-request', 'The prompt purpose must be "continue", "ask" or "checks".');
};

/** The data page at `slug` when this build ships the type, else null (a page or canvas, another type, no folder). */
export const dataPageOrNull = async (ctx: ServiceContext, slug: string): Promise<KnownItem | null> => {
  try {
    const item = await ensureArtifactStore(ctx).assertKnownType(slug);
    return item.as === 'artifact' && item.type === 'data' ? item : null;
  } catch (error) {
    if (error instanceof ApiError && (error.code === 'not-found' || error.code === 'bad-slug')) return null;
    throw error;
  }
};

/** `POST /designs/:slug/prompt` for a data page. `item` is the guard's (`assertKnownType`, type checked by the caller). */
export const dataPrompt = async (ctx: ServiceContext, item: KnownItem, body: unknown): Promise<PromptResponse> => {
  const input = parseDataPromptBody(body);
  const detail = await ensureArtifactStore(ctx).detail(item.slug);
  const { title, created } = detail.summary;
  const ref = { title, slug: item.slug };
  const chip = chipOf(item.slug, title, created, buildDataPageChipText({ ...ref, folder: detail.path }));
  const section = await readDataSection(item.slug, item.dir);
  const outline = formatDataSection(section, item.slug);
  const answer = (text: string): PromptResponse => ({ text, commentIds: [], omitted: [], chip, handEdits: null, references: null });

  if (input.purpose === 'continue') {
    const openComments = detail.comments.filter((comment) => comment.status === 'open').length;
    return answer(buildDataContinueText({ ...ref, outline, openComments }));
  }
  if (input.purpose === 'checks') {
    const check = section.check;
    if (check.state === 'none' || check.errors + check.warnings === 0) throw new ApiError('invalid', 'There is nothing to fix.');
    return answer(buildDataChecksText({ ...ref, outline }));
  }
  try {
    return answer(buildDataAskText({ ...ref, text: input.text, outline }).text);
  } catch (error) {
    if (!(error instanceof DataAskTooLongError)) throw error;
    throw new ApiError('invalid', `Your message is ${error.over} characters over what fits in one message. Shorten it and send again.`);
  }
};
