// A data page in the chat (documentation/specs/phase-4-data-technical.md §12.5): the chip the New dialog and `/data`
// attach (the folder is made first: artifact.json, service state, an empty data.json, then the chip names it), and
// `POST /designs/:slug/prompt` for a page that exists: Continue in chat, Ask the agent (and the first ask after Start),
// the Checks badge's ask and Send comments (AD-D17: each comment's part, point and the value it shows now, as data).
// Every message that asks for work carries the user's hand edits since the last message (AD-D13). Their text names
// the page by title and folder name and carries the `dc read` outline, never a row or a value; only Send comments
// quotes a value, the one each pin shows now, as AD-D17 asks (src/shared/agent/data-prompts.ts).
//
// The chip's link is the https link every chip uses (`chipUrlOf`), never a `file:` URL, and its text carries the
// folder, never the bearer token or a secret. Nothing here writes a file except the create a new chip asks for.

import { buildDataChipText } from '../../shared/agent/data-chip.ts';
import { buildDataAskText, buildDataChecksText, buildDataContinueText, buildDataPageChipText, buildDataRevisionText, DataAskTooLongError, type DataCommentInput } from '../../shared/agent/data-prompts.ts';
import { buildHandEditsBlock, type HandEditsBlock } from '../../shared/agent/hand-edits.ts';
import type { TypedComment } from '../../shared/artifact-types.ts';
import { dataAnchorWords, parseDataAnchor } from '../../shared/data/anchor.ts';
import { chipUrlOf, titleFromBrief } from '../../shared/agent/chip.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import type { ChipResponse, PromptResponse } from '../../shared/api.ts';
import { DATA_SOURCE_KINDS_SHIPPED, type DataCommentAnchor, type Part, type TraceRef } from '../../shared/data/types.ts';
import { ASK_TEXT_MAX, COMMENT_ID_PATTERN, COMMENTS_MAX, HOST_ATTACH_TITLE_MAX, HOST_TEXT_MAX, REVISION_TEXT_MAX } from '../../shared/limits.ts';
import { CHIP_PROVIDER_ID, type DesignChip } from '../../shared/types.ts';
import { createArtifact } from '../artifacts/create.ts';
import { ensureArtifactStore, type KnownItem } from '../artifacts/store.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { findSkillReferenceDir } from '../instructions.ts';
import { formatDataSection, readDataSection } from './data-read.ts';
import { ensureDataLedger } from './edits.ts';
import { dataServiceOrNull } from './service.ts';
import { createDataEngine } from './engine.ts';
import { pageDatasets, readPage } from './page.ts';
import { setImmediateYield } from './store.ts';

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
type DataPromptInput = { purpose: 'continue' } | { purpose: 'checks' } | { purpose: 'ask'; text: string } | { purpose: 'revision'; commentIds: string[] | null };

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
  if (purpose === 'revision') {
    const { commentIds } = body;
    if (commentIds === undefined) return { purpose, commentIds: null };
    if (!Array.isArray(commentIds) || commentIds.length > COMMENTS_MAX || !commentIds.every((id): id is string => typeof id === 'string' && COMMENT_ID_PATTERN.test(id))) {
      throw new ApiError('bad-request', 'The comment list is not valid.');
    }
    return { purpose, commentIds: [...commentIds] };
  }
  if (purpose === 'offline' || purpose === 'restyle' || purpose === 'system-update') throw new ApiError('conflict', DATA_PURPOSE_MESSAGE);
  throw new ApiError('bad-request', 'The prompt purpose must be "continue", "ask", "checks" or "revision".');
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

// ---- what a comment points at, read from the page ----

const KIND_NAMES: Readonly<Record<string, string>> = { number: 'number', line: 'line chart', area: 'area chart', bar: 'bar chart', scatter: 'scatter chart', combo: 'chart', donut: 'donut', table: 'table', text: 'text', filter: 'filter' };

/** The trace that gives the value a pin shows, when there is one: a number's value, a chart's point, a donut's slice. */
const traceOf = (part: Part, anchor: DataCommentAnchor): TraceRef | null => {
  if (part.kind === 'number') return anchor.point === null ? { part: part.id, slot: 'value', key: {} } : null;
  if (anchor.point === null || part.kind === 'table' || part.kind === 'text' || part.kind === 'filter') return null;
  const key: TraceRef['key'] = {};
  if (anchor.point.series !== null) key.series = anchor.point.series;
  if (anchor.point.x !== null) key.x = anchor.point.x;
  return { part: part.id, slot: 'point', key };
};

/** Time all the pins' values may take together; the comments after it go without a value. */
export const DATA_COMMENT_VALUES_MS = 3_000;

/**
 * The open comments chosen, each with its part as data.json has it now and the value its pin shows (worked out with
 * the page's default filters, by the routes' engine when it is running; a value that can't be worked out, or not
 * within `DATA_COMMENT_VALUES_MS` for them all, is left out, never a guess). Every string is from the files or the
 * stored anchor; the prompt quotes them as data.
 */
const commentInputs = async (ctx: ServiceContext, item: KnownItem, chosen: readonly TypedComment[]): Promise<DataCommentInput[]> => {
  const page = await readPage(item.slug, item.dir);
  // The routes' engine and the window's date order when they are there, so the value is the one the page shows.
  const service = dataServiceOrNull(ctx);
  const engine = service?.engine ?? createDataEngine({ yieldNow: setImmediateYield });
  let datasets: Awaited<ReturnType<typeof pageDatasets>> | null = null;
  const until = Date.now() + DATA_COMMENT_VALUES_MS;
  const out: DataCommentInput[] = [];
  for (const comment of chosen) {
    // The store kept only anchors the adapter accepts; parsed again here because this is where it is quoted.
    const parsed = parseDataAnchor(comment.anchor);
    if (parsed === null) continue;
    // Safe: parseDataAnchor builds a DataCommentAnchor.
    const anchor = parsed as unknown as DataCommentAnchor;
    const part = page.definition.parts.find((one) => one.id === anchor.part) ?? null;
    let value: string | null = null;
    const ref = part === null ? null : traceOf(part, anchor);
    if (ref !== null && Date.now() < until) {
      datasets ??= service === null ? await pageDatasets(page) : await pageDatasets(page, await service.dateOrder().catch(() => undefined), await service.live(page));
      const traced = await engine.trace({ definition: page.definition, datasets, body: { view: 'dashboard', filters: {} } }, ref).catch(() => null);
      if (traced !== null && traced.ok) value = traced.trace.shown;
    }
    out.push({
      id: comment.id,
      body: comment.body,
      part: { id: anchor.part, title: part === null ? null : 'title' in part ? part.title : '', kind: part === null ? null : (KIND_NAMES[part.kind] ?? null) },
      point: dataAnchorWords(anchor),
      label: anchor.label,
      value,
    });
  }
  return out;
};

type Hand = { full: HandEditsBlock | null; compact: HandEditsBlock | null };
const SEPARATOR = '\n\n';
const handOf = (block: HandEditsBlock | null): PromptResponse['handEdits'] => (block === null ? null : { upTo: block.upTo, count: block.count });

/** `POST /designs/:slug/prompt` for a data page. `item` is the guard's (`assertKnownType`, type checked by the caller). */
export const dataPrompt = async (ctx: ServiceContext, item: KnownItem, body: unknown): Promise<PromptResponse> => {
  const input = parseDataPromptBody(body);
  const detail = await ensureArtifactStore(ctx).detail(item.slug);
  const { title, created } = detail.summary;
  const ref = { title, slug: item.slug };
  const chip = chipOf(item.slug, title, created, buildDataPageChipText({ ...ref, folder: detail.path }));
  const section = await readDataSection(item.slug, item.dir);
  const outline = formatDataSection(section, item.slug);
  const open = detail.comments.filter((comment) => comment.status === 'open');

  if (input.purpose === 'continue') {
    // No hand-edit block on a resume: nothing is asked, so nothing is cleared.
    return { text: buildDataContinueText({ ...ref, outline, openComments: open.length }), commentIds: [], omitted: [], chip, handEdits: null, references: null };
  }

  // The user's own changes since the last message ride along on every message that asks for work (Data AD-D13).
  const ledger = await ensureDataLedger(ctx).read(item.slug, item.dir);
  const hand: Hand = { full: buildHandEditsBlock(ledger.ledger, ledger.dropped), compact: buildHandEditsBlock(ledger.ledger, ledger.dropped, { compact: true }) };
  /** The block's largest form that leaves `text` within `max`, then none. */
  const withHand = (build: (max: number) => string, max: number): { text: string; block: HandEditsBlock | null } => {
    for (const block of [hand.full, hand.compact, null]) {
      const room = max - (block === null ? 0 : block.text.length + SEPARATOR.length);
      if (room <= 0) continue;
      try {
        const text = build(room);
        if (text.length <= room) return { text: block === null ? text : `${block.text}${SEPARATOR}${text}`, block };
      } catch (error) {
        if (!(error instanceof DataAskTooLongError) || block === null) throw error;
      }
    }
    return { text: build(max), block: null };
  };
  const answer = (text: string, block: HandEditsBlock | null, commentIds: string[] = [], omitted: string[] = []): PromptResponse => ({ text, commentIds, omitted, chip, handEdits: handOf(block), references: null });

  if (input.purpose === 'checks') {
    const check = section.check;
    if (check.state === 'none' || check.errors + check.warnings === 0) throw new ApiError('invalid', 'There is nothing to fix.');
    const built = withHand((max) => buildDataChecksText({ ...ref, outline, maxChars: max }), HOST_TEXT_MAX);
    return answer(built.text, built.block);
  }
  if (input.purpose === 'ask') {
    try {
      const built = withHand((max) => buildDataAskText({ ...ref, text: input.text, outline, maxChars: max }).text, HOST_TEXT_MAX);
      return answer(built.text, built.block);
    } catch (error) {
      if (!(error instanceof DataAskTooLongError)) throw error;
      throw new ApiError('invalid', `Your message is ${error.over} characters over what fits in one message. Shorten it and send again.`);
    }
  }

  // revision: Send comments.
  const ids = input.commentIds;
  const chosen = ids === null ? open : open.filter((comment) => ids.includes(comment.id));
  if (chosen.length === 0) throw new ApiError('invalid', ids === null ? 'There are no open comments to send.' : 'None of those comments exist any more.');
  const comments = await commentInputs(ctx, item, chosen);
  if (comments.length === 0) throw new ApiError('invalid', 'None of those comments exist any more.');
  for (const block of [hand.full, hand.compact, null]) {
    const prompt = buildDataRevisionText({ ...ref, comments, maxChars: REVISION_TEXT_MAX - (block === null ? 0 : block.text.length + SEPARATOR.length) });
    if (prompt.commentIds.length === 0) continue;
    return answer(block === null ? prompt.text : `${block.text}${SEPARATOR}${prompt.text}`, block, prompt.commentIds, prompt.omitted);
  }
  throw new ApiError('invalid', 'That comment is too long to send in one message. Shorten it and send again.');
};
