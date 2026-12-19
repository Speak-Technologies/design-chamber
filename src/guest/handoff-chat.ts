// Start coding chat (documentation/specs/phase-3-technical.md AD-12 steps 3 and 4, A3): after the
// `handoff` job is done, the panel or page (never the service) starts a new chat in the chosen project
// with the prompt the user read and maybe edited, then tells the service which chat it was so the
// design links back (B16-3). Lives beside `flows.ts` and follows its host rules: `startSession` needs a
// project (F14); opening the chat is the user's click (F12), so `navigation: 'preserve'`.
//
// The chip is `handoff:<slug>`, never `design:<slug>`: session reconciliation links a design to the
// newest chat carrying its `design:` chip, and the coding chat must not become the design's chat. A
// click on it still opens the design, because chip clicks route by `data.slug`.

import { clip, oneLine } from '../shared/agent/context.ts';
import { mentionUrlOf } from '../shared/agent/mention.ts';
import type { StartSessionSent } from '@openchamber/sdk';

import type { HandoffViewResponse } from '../shared/api.ts';
import { stripDisplayControls } from '../shared/display-text.ts';
import { HANDOFF_PROMPT_MAX, SLUG_PATTERN } from '../shared/limits.ts';
import { sameDirectory } from '../shared/path-compare.ts';
import { CHIP_PROVIDER_ID } from '../shared/types.ts';
import { FlowError } from './flows.ts';
import type { HostLike } from './host.ts';
import type { ServiceClient } from './service-client.ts';

export const HANDOFF_CHIP_PREFIX = 'handoff:';
/** The chat title's design part; the host clips titles too, this keeps "Build: " in front. */
const TITLE_MAX = 120;

export const HANDOFF_MESSAGES = {
  noProject: 'Choose a project for the coding chat.',
  notProject: (directory: string) => `${directory} isn't an OpenChamber project any more.`,
  emptyPrompt: 'Write a prompt for the coding chat first.',
  tooLong: (length: number) => `The prompt is too long to send (${length.toLocaleString('en-US')} of ${HANDOFF_PROMPT_MAX.toLocaleString('en-US')}).`,
  startFailed: (reason: string) => `Couldn't start the chat: ${reason}`,
  recordFailed: "The chat started, but Design Chamber couldn't remember it.",
  /** `sent` is not `sent`: the host made the chat but left it empty (no model chosen, or the send failed). */
  promptNotSent: "The chat was created but the prompt wasn't sent. Copy the prompt and paste it into the chat.",
} as const;

export type HandoffChatInput = {
  slug: string;
  /** The done `handoff` job whose bundle the prompt points at. */
  jobId: string;
  /** The design's title, for the chat title "Build: <title>". */
  title: string;
  /** The textarea's value; sent trimmed. */
  prompt: string;
  projectDirectory: string;
};

export type HandoffChatResult = {
  sessionId: string;
  /**
   * What the host did with the prompt. Anything but `sent` means the chat exists but is empty (SDK
   * `API.md`: after `no-model` or `failed` the session still exists): the handoff is still recorded, and
   * the sheet shows `promptNotSent` with Copy prompt.
   */
  sent: StartSessionSent;
  /** The service's view after recording; null when the record failed (the chat exists; show `recordFailed`). */
  view: HandoffViewResponse | null;
};

const reasonOf = (error: unknown): string => {
  const message = error instanceof Error ? oneLine(error.message).trim() : '';
  const clean = clip(stripDisplayControls(message), 200);
  return clean === '' ? 'OpenChamber did not answer.' : /[.!?]$/.test(clean) ? clean : `${clean}.`;
};

/** "Build: <title>" (A3), the title made one plain line. */
export const handoffChatTitle = (title: string): string => `Build: ${clip(stripDisplayControls(oneLine(title)).trim(), TITLE_MAX) || 'Untitled design'}`;

/**
 * Starts the coding chat and records it. Throws `FlowError` with the sheet's sentence when nothing was
 * started (no project, prompt empty or too long, the host refused); once a chat exists it never throws.
 */
export const startHandoffChat = async (deps: { host: Pick<HostLike, 'listProjects' | 'startSession'>; client: ServiceClient }, input: HandoffChatInput): Promise<HandoffChatResult> => {
  if (!SLUG_PATTERN.test(input.slug)) throw new FlowError('start-failed', HANDOFF_MESSAGES.startFailed('That is not a design name.'));
  const text = input.prompt.trim();
  if (text === '') throw new FlowError('nothing-to-send', HANDOFF_MESSAGES.emptyPrompt);
  if (text.length > HANDOFF_PROMPT_MAX) throw new FlowError('nothing-to-send', HANDOFF_MESSAGES.tooLong(text.length));
  if (input.projectDirectory.trim() === '') throw new FlowError('no-project', HANDOFF_MESSAGES.noProject);

  let projectId: string | undefined;
  try {
    const { projects } = await deps.host.listProjects();
    projectId = projects.find((project) => sameDirectory(project.directory, input.projectDirectory))?.id;
  } catch (error) {
    throw new FlowError('start-failed', HANDOFF_MESSAGES.startFailed(reasonOf(error)));
  }
  // Never the current project instead: the user chose this one, and the bundle's token map was made for it.
  if (projectId === undefined) throw new FlowError('no-project', HANDOFF_MESSAGES.notProject(clip(stripDisplayControls(oneLine(input.projectDirectory)), 200)));

  let sessionId: string | null;
  let sent: StartSessionSent;
  try {
    const result = await deps.host.startSession({
      providerId: CHIP_PROVIDER_ID,
      id: `${HANDOFF_CHIP_PREFIX}${input.slug}`,
      title: handoffChatTitle(input.title),
      url: mentionUrlOf(input.slug),
      data: { slug: input.slug, role: 'handoff' },
      text,
      projectId,
      navigation: 'preserve',
    });
    sessionId = result.sessionId;
    sent = result.sent;
  } catch (error) {
    throw new FlowError('start-failed', HANDOFF_MESSAGES.startFailed(reasonOf(error)));
  }
  // `sessionId: null` is the host's bootstrap or create failure: no chat at all, so nothing is recorded.
  if (sessionId === null) throw new FlowError('start-failed', HANDOFF_MESSAGES.startFailed('OpenChamber could not create the chat.'));

  // Recorded whatever `sent` says, as `flows.ts` keeps a new linked chat whose first message failed: the
  // chat exists in the project, and Work Status should list the design there (B16-3).
  try {
    const view = await deps.client.call('POST /designs/:slug/handoff/started', { params: { slug: input.slug }, body: { jobId: input.jobId, sessionId, projectDirectory: input.projectDirectory, promptSent: sent === 'sent' } });
    return { sessionId, sent, view };
  } catch {
    // The chat exists; only the link back is missing.
    return { sessionId, sent, view: null };
  }
};
