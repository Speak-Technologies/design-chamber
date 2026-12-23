// Chat linkage flows (docs/SPEC.md §10): slash-command chips, new design, continue in chat,
// send comments (incl. the outbox for a session that is not selected), session
// reconciliation, turn snapshots, "Open as page", chip clicks, and opening a design in the rail
// from a Work Status row or a chat block (documentation/specs/phase-1-5-sdk-2-7.md §3.2).
// Phase 2.5 S8 (documentation/specs/phase-2-5-technical.md §8.7): `/design-system` and Build with the
// agent… ask the service for a build ticket and its chip (`POST /systems/chip`).
//
// Host constraints these flows are shaped by: `prompt` acts on the selected session only
// (F13); `openSession` closes the page and throws NO_SESSION for an unknown id (F12);
// `startSession` needs a project (F14). The service is the source of truth for designs;
// the host is the source of truth for sessions.

import {
  HostRequestError,
  isGuestAttachItem,
  type GuestActionItem,
  type GuestFileItem,
  isGuestMessageItem,
  type AttachIssueRequest,
  type GuestItem,
  type GuestMessageItem,
  type GuestSessionsSnapshot,
  type PromptResult,
  type ResolveRequest,
  type SessionSnapshot,
} from '@openchamber/sdk';

import { extractHtml } from '../shared/agent/html-extract.ts';
import { clip, oneLine } from '../shared/agent/context.ts';
import type { AskElement, BoardAskTarget, ChipBody, ChipFiling, FromFileResponse, MembershipResult, OpenIntent, PromptBody, PromptResponse, PutOutboxBody, SystemOpenTarget } from '../shared/api.ts';
import { stripDisplayControls } from '../shared/display-text.ts';
import type { AnchorState, BuildChipData, Chip, DesignChip, DesignKind, Outbox } from '../shared/types.ts';
import { CHIP_PROVIDER_ID } from '../shared/types.ts';
import { OUTBOX_TTL_MS, SLUG_PATTERN, SYSTEM_BUILD_TICKET_PATTERN, SYSTEM_ID_PATTERN, TURN_SNAPSHOT_DEDUPE_MS } from '../shared/limits.ts';
import { sameDirectory } from '../shared/path-compare.ts';
import { deviceOf, openHelp } from '../ui/model/device-model.ts';
import type { ChangeBatch } from './changes.ts';
import type { GuestHost, HostLike } from './host.ts';
import { isServiceError, type ServiceClient, type ServiceErrorCode } from './service-client.ts';

export const PANEL_SURFACE_ID = `plugin:${CHIP_PROVIDER_ID}`;
export const OPEN_AS_PAGE_ACTION = 'open-as-page';
/** The Files-row action (documentation/specs/native-extras.md §3.2), its own id beside the message one. */
export const OPEN_FILE_AS_PAGE_ACTION = 'open-file-as-page';
export const CHIP_ID_PREFIX = 'design:';

export const MESSAGES = {
  noProject: 'Open a project first, then try again.',
  busy: 'The agent is busy, so your revision is waiting in the composer.',
  busyAsk: 'The agent is busy, so your message is waiting in the composer.',
  noHtml: 'No HTML code block in this message',
  startFailed: "Couldn't start a chat for this design. It is in your Designs list; try Continue in chat.",
  sendFailed: "The revision didn't reach the chat. Your comments are still open; try again.",
  nothingToSend: 'There are no open comments to send.',
  openingChat: "Opening the linked chat to send your message. If it doesn't show up there, open Design Chamber in that chat and it goes out.",
  notDelivered: "Your message from Design Chamber didn't reach this chat. Copy it and send it yourself.",
  replacedWaiting: 'An earlier message from Design Chamber was still waiting to be sent, and your new one took its place. Copy the earlier one if you still need it.',
  waitedLong: 'This message from Design Chamber waited more than 10 minutes, so it is in the composer for you to check and send.',
  unknownCommand: 'Design Chamber knows /design, /page, /board, /data and /design-system only.',
  noSessionSelected: 'Open a chat first, then try again.',
  markFailed: 'Sent, but the comments could not be marked as sent. Resolve them by hand so they are not sent again.',
  savedPage: (title: string) => `Saved as page “${title}”.`,
  savedPageClosed: (title: string) => `Saved as page “${title}”. Open Design Chamber to see it.`,
  // The Files-row action (native-extras §3.3, §3.4). The service's own sentences are shown as they are.
  fileFolder: 'Pick an .html file to open it as a page.',
  fileNotHtml: 'Only .html and .htm files open as pages.',
  fileSaved: (title: string) => `Saved “${title}” as a page in Design Chamber.`,
  fileSavedClosed: (title: string) => `Saved “${title}” as a page.`,
  fileReused: (title: string) => `“${title}” is already in Design Chamber. Opening it.`,
  fileReusedClosed: (title: string) => `“${title}” is already in Design Chamber.`,
  openToSee: 'Open Design Chamber to see it.',
  fileServiceDown: 'Design Chamber isn’t responding. Try again in a moment.',
  fileFailed: "Design Chamber couldn't open that file. Try again.",
} as const;

/** A title in a toast: a toast holds 500 characters (the SDK's limit), and the counts come after the title. */
const TOAST_TITLE_MAX = 80;

/** The service never answered, as opposed to answering with a sentence of its own. */
const NO_ANSWER: readonly ServiceErrorCode[] = ['SERVICE_FAILED', 'HOST_TIMEOUT', 'REQUEST_FAILED', 'HOST_UNAVAILABLE'];

/** What was not copied, one sentence per reason; empty when everything was. */
const leftOutSentences = ({ outside, missing, other }: FromFileResponse['left']): string[] => {
  const files = (n: number): string => (n === 1 ? '1 file it uses' : `${n} files it uses`);
  const sentences: string[] = [];
  if (outside > 0) sentences.push(`${files(outside)} ${outside === 1 ? 'is outside its folder, so it wasn’t' : 'are outside its folder, so they weren’t'} copied.`);
  if (missing > 0) sentences.push(`${files(missing)} ${missing === 1 ? 'is' : 'are'} missing.`);
  if (other > 0) sentences.push(`${files(other)} can’t be copied into a page, so ${other === 1 ? 'it was' : 'they were'} left out.`);
  return sentences;
};

export type FlowErrorCode = 'no-project' | 'start-failed' | 'send-failed' | 'nothing-to-send' | 'unknown-command' | 'no-session';

/** A flow that could not finish for a reason the user can act on; `message` is shown as is. */
export class FlowError extends Error {
  readonly code: FlowErrorCode;
  constructor(code: FlowErrorCode, message: string) {
    super(message);
    this.name = 'FlowError';
    this.code = code;
  }
}

export const isHostError = (error: unknown, code: string): boolean => error instanceof HostRequestError && error.code === code;

/** The chip as the SDK's attach request (our chip type is structurally one). */
export const toAttachRequest = (chip: DesignChip | Chip<BuildChipData>): AttachIssueRequest => ({
  providerId: chip.providerId,
  id: chip.id,
  title: chip.title,
  url: chip.url,
  text: chip.text,
  data: 'build' in chip.data ? { build: chip.data.build } : { slug: chip.data.slug, kind: chip.data.kind },
});

// ---- §10.5 reconciliation, pure ----

export type DesignLink = { slug: string; sessionId: string | null };
export type LinkedDesign = DesignLink & { projectDirectory: string | null };

/**
 * Links to repair from one sessions snapshot: for each design whose chip (`design:<slug>`) is
 * on sessions of this project — when the design has no session, or its session is not in the
 * (ready) snapshot — link it to the newest such session by `updatedAt`.
 *
 * The snapshot holds one project's chats only, so a linked chat missing from it may be alive in
 * another project. A link is therefore replaced only by a chat in the design's own folder: a chip
 * left behind on another project's chat never takes a design over (issue #69).
 */
export const planReconciliation = (snapshot: GuestSessionsSnapshot, designs: readonly LinkedDesign[]): DesignLink[] => {
  if (snapshot.state !== 'ready') return [];
  const known = new Set(snapshot.sessions.map((session) => session.id));
  const newest = new Map<string, { id: string; updatedAt: number; directory: string }>();
  for (const session of snapshot.sessions) {
    for (const item of session.items) {
      if (!item.id.startsWith(CHIP_ID_PREFIX)) continue;
      const slug = item.id.slice(CHIP_ID_PREFIX.length);
      const best = newest.get(slug);
      if (!best || session.updatedAt > best.updatedAt) newest.set(slug, { id: session.id, updatedAt: session.updatedAt, directory: session.directory });
    }
  }
  const patches: DesignLink[] = [];
  for (const design of designs) {
    const best = newest.get(design.slug);
    if (!best || best.id === design.sessionId) continue;
    const gone = design.sessionId !== null && !known.has(design.sessionId) && design.projectDirectory !== null && sameDirectory(best.directory, design.projectDirectory);
    if (design.sessionId === null || gone) patches.push({ slug: design.slug, sessionId: best.id });
  }
  return patches;
};

/**
 * Sessions whose turn just ended, from two consecutive snapshots: working before (running,
 * retrying or waiting on the user), idle now. Lets a frame snapshot the turn of a linked chat
 * that is not selected — `onSessionLifecycle` reports the frame's own session only (F18).
 */
export const finishedTurns = (previous: ReadonlyMap<string, string>, snapshot: GuestSessionsSnapshot): string[] => {
  if (snapshot.state !== 'ready') return [];
  return snapshot.sessions
    .filter((session) => session.activity === 'idle' && ['running', 'retrying', 'waiting-permission', 'waiting-question'].includes(previous.get(session.id) ?? ''))
    .map((session) => session.id);
};

// ---- Results ----

export type NewDesignInput = {
  /** A design kind, or `whiteboard` (the service makes the board, then the chip with the `/board` text). */
  kind: DesignKind | 'whiteboard';
  brief: string;
  preset?: string | null;
  /** The New dialog's design-system choice: a system id, `none` or `ask` (Phase 2.5 §3.2). Absent: the service decides from the settings. */
  system?: string;
  /** `new-chat` (default in the dialog) starts a session; `current-chat` attaches to the selected one. */
  destination: 'new-chat' | 'current-chat';
  /** Phase 2.6 AD-5: folder ids and project directories to file the new design into (best effort). */
  filing?: ChipFiling;
};
/** `filing` is present only when filing was asked: one result per target; a failure never stops the design. */
export type NewDesignResult = { slug: string; sessionId: string | null; filing?: { results: MembershipResult[] } };

/** Something else (Phase 4 AD-L4): a brief and no type. The service makes no folder; the agent picks the type and writes it. */
export type NewAnyTypeInput = { brief: string; destination: 'new-chat' | 'current-chat' };

export type ContinueResult = { outcome: 'opened' | 'new-session'; sessionId: string };

/** Build with the agent… (§8.7): the user's words and where the agent works. */
export type BuildSystemInput = { brief: string; destination: 'new-chat' | 'current-chat' };
/**
 * `sent` / `composed`: the request went to the selected chat (composed when it was busy) · `new-session`:
 * a new chat was started with it · `not-sent`: the ticket exists but the chat did not take the request;
 * `text` is the request for **Copy request**, and **Try again** calls `buildSystem` again.
 */
export type BuildSystemResult =
  | { outcome: 'sent' | 'composed' | 'new-session'; ticket: string; sessionId: string | null }
  | { outcome: 'not-sent'; ticket: string; text: string };

/** The first message of a build when the user added no words. */
export const BUILD_SYSTEM_DEFAULT_TEXT = "Let's build a design system.";

/**
 * `sent`: delivered to the selected chat · `composed`: the agent was busy, text is in the
 * composer · `outbox`: handed to the rail, which delivers after `openSession` · `new-session`:
 * a new chat was started with it · `nothing`: no open comments.
 */
export type SendCommentsOutcome = 'sent' | 'composed' | 'outbox' | 'new-session' | 'nothing';
/** `markFailed`: the chat got the revision but the comments are still `open` (KI-2) — never a send error. */
export type SendCommentsResult = { outcome: SendCommentsOutcome; sessionId: string | null; commentIds: string[]; omitted: string[]; markFailed?: true };

/** What the ask bar sends: the user's words and, when one is attached, the element they are about. */
/**
 * `board`: what the ask is about on a whiteboard (its page and selected ids, or the area on show). `link`: the item's
 * chat link when the caller already has it (an item of a new type has no `GET /designs/:slug` to read it from).
 */
export type AskInput = { text: string; element?: AskElement | null; board?: BoardAskTarget | null; /** The ids of the picked drawings on a canvas. */ drawings?: readonly string[]; link?: ItemLink };
/** An item's linked chat and project, as the library summary carries them. */
export type ItemLink = { sessionId: string | null; projectDirectory: string | null };
/** As `SendCommentsOutcome`, minus `nothing`: an ask always has something to send. */
export type AskOutcome = 'sent' | 'composed' | 'outbox' | 'new-session';
export type AskResult = { outcome: AskOutcome; sessionId: string | null };

export type DeliverOutboxResult = 'delivered' | 'composed' | 'none';

/** What the surface should show for the item it was opened with. `intent` comes with an open request (§3.2); absent = `view`. */
export type DesignTarget = { kind: 'open-design'; slug: string; intent?: OpenIntent };
/** A `system-build:<ticket>` chip: the rail shows how that build is going (Phase 2.5 §9.6). */
export type BuildTarget = { kind: 'open-build'; ticket: string };
/** A design system to show: its page, its board, or the living page's preview frame (Phase 2.5; a `system:<id>` chip opens the page). */
export type SystemTarget = { kind: 'open-system'; system: string; target: SystemOpenTarget };
export type ItemTarget = DesignTarget | BuildTarget | SystemTarget;

/** Change batches after which the rail looks for an open request: a reset, a new design (`added`), or an `open` request. */
export const takesOpenRequest = (batch: ChangeBatch): boolean => batch.reset || batch.events.some((event) => event.kind === 'added' || event.kind === 'open');

/** `opened`: the rail is on screen and will open it · `not-here`: this OpenChamber window has no rail to show · `gone`: the design is no longer in the folder. */
export type OpenInRailOutcome = 'opened' | 'not-here' | 'gone';

/**
 * Open an existing design in the rail panel from a Work Status row or a chat block: leave an open
 * request, then show the panel, which takes it (on mount, or on the `open` event when it is
 * already up). Where the panel cannot open, the request is taken back, so it cannot pop the design
 * open the next time the user opens the rail for something else (a failed take-back is ignored: the
 * request expires after `OPEN_REQUEST_TTL_MS`). Other errors reach the caller.
 */
export const openInRail = async (
  deps: { client: ServiceClient; host: Pick<HostLike, 'openSurface'> },
  slug: string,
  intent: OpenIntent,
): Promise<OpenInRailOutcome> => leaveAndOpen(deps, { slug, intent });

/**
 * As `openInRail`, for a design system (a SystemAsk block's **Preview living page** / **Open the
 * board**): the rail opens the system page, and for `preview` its living-page preview frame.
 * `gone`: the system is no longer in the Designs folder.
 */
export const openSystemInRail = async (
  deps: { client: ServiceClient; host: Pick<HostLike, 'openSurface'> },
  system: string,
  target: SystemOpenTarget,
): Promise<OpenInRailOutcome> => leaveAndOpen(deps, { system, target });

const leaveAndOpen = async (
  deps: { client: ServiceClient; host: Pick<HostLike, 'openSurface'> },
  body: { slug: string; intent: OpenIntent } | { system: string; target: SystemOpenTarget },
): Promise<OpenInRailOutcome> => {
  try {
    await deps.client.call('POST /open-request', { body });
  } catch (error) {
    if (isServiceError(error, 'not-found')) return 'gone';
    throw error;
  }
  try {
    await deps.host.openSurface(PANEL_SURFACE_ID);
    return 'opened';
  } catch (error) {
    try {
      await deps.client.call('DELETE /open-request');
    } catch {
      // The request expires on its own after OPEN_REQUEST_TTL_MS.
    }
    if (isHostError(error, 'NO_DIRECTORY') || isHostError(error, 'UNSUPPORTED')) return 'not-here';
    throw error;
  }
};

/**
 * Where a click on one of our chips lands when the attach dialog is on (phase-3-technical.md AD-16).
 * OpenChamber opens a dialog-mode guest's chip in the dialog window, not on the rail, so the dialog
 * decides first:
 * - `add`: no chip of ours (the + menu, or a chip this build cannot read): the add flow.
 * - `references`: a chip the dialog made: show that design's references (`names` as they were when it was added).
 * - `opened`: handed to the rail, so the dialog can close; the person lands where a chip click landed before.
 * - `not-here`: this window has no rail (a mini chat): say so; `title` is the chip's own.
 * - `gone`: the design or system is no longer in the Designs folder.
 */
export type ChipRoute =
  | { kind: 'add' }
  | { kind: 'references'; slug: string; title: string; names: string[] }
  | { kind: 'opened' }
  | { kind: 'not-here'; what: 'design' | 'system' | 'build'; title: string }
  | { kind: 'gone'; what: 'design' | 'system' };

/** The most reference names a chip lists back: the add flow caps a design at `REFERENCES_FILES_MAX`, and a chip's data is untrusted. */
const CHIP_NAMES_MAX = 50;
const CHIP_TITLE_MAX = 80;

/**
 * The attach dialog's first decision for `ready.item` (`null` from the + menu). Only a chip of ours with
 * data we can read routes anywhere; everything else is the add flow. A service failure reaches the caller
 * (the dialog shows it with Try again); a rail that cannot open is an outcome, not an error.
 */
export const routeChipInDialog = async (deps: { client: ServiceClient; host: Pick<HostLike, 'openSurface'> }, item: GuestItem | null): Promise<ChipRoute> => {
  if (!isGuestAttachItem(item) || item.providerId !== CHIP_PROVIDER_ID) return { kind: 'add' };
  const data = item.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { kind: 'add' };
  const title = clip(stripDisplayControls(oneLine(item.title)), CHIP_TITLE_MAX);
  const { slug, build, system, role, names } = data;
  if (typeof build === 'string') {
    // A build has no open request, so the rail cannot be sent to it from here.
    return SYSTEM_BUILD_TICKET_PATTERN.test(build) ? { kind: 'not-here', what: 'build', title } : { kind: 'add' };
  }
  if (typeof system === 'string') {
    if (!SYSTEM_ID_PATTERN.test(system)) return { kind: 'add' };
    const outcome = await openSystemInRail(deps, system, 'page');
    return outcome === 'opened' ? { kind: 'opened' } : outcome === 'gone' ? { kind: 'gone', what: 'system' } : { kind: 'not-here', what: 'system', title };
  }
  if (typeof slug !== 'string' || !SLUG_PATTERN.test(slug)) return { kind: 'add' };
  if (role === 'references') {
    const listed = Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string').slice(0, CHIP_NAMES_MAX) : [];
    return { kind: 'references', slug, title, names: listed.map((name) => clip(stripDisplayControls(oneLine(name)), 120)) };
  }
  const outcome = await openInRail(deps, slug, 'view');
  return outcome === 'opened' ? { kind: 'opened' } : outcome === 'gone' ? { kind: 'gone', what: 'design' } : { kind: 'not-here', what: 'design', title };
};

export type Flows = {
  /** Background frame: `/design <brief>` and `/page <brief>` → our chip. */
  resolveSlashCommand(request: ResolveRequest): Promise<AttachIssueRequest>;
  newDesign(input: NewDesignInput): Promise<NewDesignResult>;
  /** Something else: `POST /chip` with `anyType`, then the same chat delivery as `newDesign`. Nothing to link until the agent's folder appears. */
  newAnyType(input: NewAnyTypeInput): Promise<{ sessionId: string | null }>;
  /** Build with the agent… on the systems list: a build ticket, then the chip to the current or a new chat. */
  buildSystem(input: BuildSystemInput): Promise<BuildSystemResult>;
  /** `link`: as `AskInput.link`, for an item with no `GET /designs/:slug`. */
  continueInChat(slug: string, link?: ItemLink): Promise<ContinueResult>;
  /**
   * One revision request with the given (default: all open) comments. `anchorStates` comes from
   * the artboards' pin trackers (`anchorStatesOf`) so the prompt flags moved or missing elements.
   * `link`: as `AskInput.link`, when the caller has it (a whiteboard); left out, the saved link is read.
   */
  sendComments(slug: string, commentIds?: string[], anchorStates?: Readonly<Record<string, AnchorState>>, link?: ItemLink): Promise<SendCommentsResult>;
  /**
   * The ask bar: one message to the design's linked chat by the same delivery path as the
   * comments (selected chat, outbox, or a new linked chat). Nothing is recorded on the design.
   */
  ask(slug: string, input: AskInput): Promise<AskResult>;
  /**
   * A service-written request ("Ask the agent to fix it": the Checks badge, the remote-files
   * banner) by the same delivery path as the ask bar: one message to the linked chat, in a new
   * linked chat when there is none or it is gone. The service answers 422 when there is nothing
   * to ask any more; that error reaches the caller before any chat is touched.
   */
  askAgent(slug: string, purpose: 'offline' | 'checks' | 'restyle' | 'system-update', before?: string): Promise<AskResult>;
  /** Rail panel and Work Status frame: deliver a waiting outbox to `session` when it is the one the outbox is for. */
  deliverOutbox(session?: SessionSnapshot | null): Promise<DeliverOutboxResult>;
  /** Patch every link `planReconciliation` finds; returns what was patched. */
  reconcile(snapshot: GuestSessionsSnapshot, designs: readonly LinkedDesign[]): Promise<DesignLink[]>;
  /** POST /versions/turn, deduped per session within TURN_SNAPSHOT_DEDUPE_MS. */
  snapshotTurn(sessionId: string): Promise<void>;
  /**
   * Message action: the message's HTML block becomes a page; null when it has none (toast
   * shown). `open` leaves an open request the rail takes (see `watchOpenRequests`).
   */
  openAsPage(item: GuestMessageItem, options?: { open?: boolean }): Promise<{ slug: string; title: string } | null>;
  /**
   * Background frame (`onAction`): "Open as page" saves the page, opens the rail (which
   * takes the open request and shows the viewer) and confirms with a host toast, so the user
   * sees the result whether or not the rail was open. On a Files row it asks the service to
   * copy the file into a page; every end of that path, refusals and failures included, is a
   * toast, and it never throws. Not retried (the user clicks again).
   */
  runAction(item: GuestActionItem): Promise<void>;
  /** Chip click or "Open as page": what to open, or null. */
  handleItem(item: GuestItem | null): Promise<ItemTarget | null>;

  /** Turn snapshots from `onSessionLifecycle` (every visible frame). */
  watchTurns(): () => void;
  /** Rail panel only: deliver the outbox when the matching session becomes selected (also on mount). */
  watchOutbox(): () => void;
  /**
   * Reconcile on mount and on every sessions snapshot of the current project; a linked chat
   * whose turn ends there gets its turn snapshot even when it is not the selected one.
   */
  watchSessions(designs: () => readonly LinkedDesign[]): () => void;
  /** Open what the surface was opened for (deduped: each chip/message once). */
  watchItems(open: (target: ItemTarget) => void, onError?: (error: unknown) => void): () => void;
  /**
   * Rail panel only: take the open request left by "Open as page", a Work Status row or a chat
   * block on mount and after every batch `takesOpenRequest` accepts (the rail may already be
   * open), and open it with its intent. `subscribe` is the change feed's.
   */
  watchOpenRequests(
    subscribe: (listener: (batch: ChangeBatch) => void) => () => void,
    open: (target: DesignTarget) => void,
    /** A system request (Phase 2.5); without it a system request is taken and dropped. */
    openSystem?: (target: SystemTarget) => void,
  ): () => void;
};

export type FlowDeps = {
  host: GuestHost;
  client: ServiceClient;
  now?: () => number;
  /** `__DC_PANEL_MOBILE__` from the frame's entry: whether the rail can open on a phone at all. */
  panelOnPhone?: boolean;
};

/** A message that will not be sent, kept on screen with a button that copies it. */
const offerCopy = async (host: Pick<HostLike, 'toast'>, message: string, text: string): Promise<void> => {
  try {
    await host.toast({ kind: 'error', message, persistent: true, copy: { text } });
  } catch (error) {
    console.warn('Design Chamber: toast failed', error);
  }
};

/**
 * Leave a message for a linked chat that is not the selected one, and open that chat. The host only sends to the chat a
 * frame is in, so our rail or Work Status frame there delivers it (`watchOutbox`); the toast says what to do when neither
 * is on screen, and comes first because `openSession` closes the page. Resolves false when the chat is gone (nothing is
 * left waiting); any other refusal rejects, with nothing left waiting either.
 */
export const sendThroughOutbox = async (
  { host, client }: { host: Pick<HostLike, 'openSurface' | 'openSession' | 'toast'>; client: Pick<ServiceClient, 'call'> },
  body: PutOutboxBody,
): Promise<boolean> => {
  const waiting = (await client.call('DELETE /outbox')).outbox;
  await client.call('PUT /outbox', { body });
  if (waiting) await offerCopy(host, MESSAGES.replacedWaiting, waiting.text);
  try {
    await host.openSurface(PANEL_SURFACE_ID);
  } catch {
    // The rail may already be open or unavailable here; openSession still selects the chat.
  }
  try {
    await host.toast({ kind: 'info', message: MESSAGES.openingChat });
  } catch (error) {
    console.warn('Design Chamber: toast failed', error);
  }
  try {
    await host.openSession(body.sessionId);
    return true;
  } catch (error) {
    const { outbox } = await client.call('DELETE /outbox');
    if (isHostError(error, 'NO_SESSION')) return false;
    // Already taken: the chat did open and a frame there has the message.
    if (outbox === null) return true;
    throw error;
  }
};

export const createFlows = ({ host, client, now = Date.now, panelOnPhone = true }: FlowDeps): Flows => {
  const api = host.client;
  const lastTurn = new Map<string, number>();
  let deliveries: Promise<unknown> = Promise.resolve();

  const toast = async (kind: 'info' | 'success' | 'error', message: string): Promise<void> => {
    try {
      await api.toast({ kind, message });
    } catch {
      // A toast that cannot show must not fail the flow it reports on.
    }
  };

  /** Shows the rail, which takes the open request the service left. False where it cannot open. */
  const showRail = async (): Promise<boolean> => {
    try {
      await api.openSurface(PANEL_SURFACE_ID);
      return true;
    } catch {
      // No side panel here (or the rail cannot open): the toast says where to find it.
      return false;
    }
  };

  /** native-extras §3.3 frame branch and §3.4 toasts. */
  const openFileAsPage = async (item: GuestFileItem): Promise<void> => {
    // The host puts the entry on every Files row, folders included.
    if (item.isDirectory) return toast('info', MESSAGES.fileFolder);
    if (!/\.html?$/i.test(item.path)) return toast('info', MESSAGES.fileNotHtml);
    const ready = host.ready.get();
    const device = deviceOf(ready ?? {});
    const help = openHelp(device, panelOnPhone);
    let answer: FromFileResponse;
    try {
      // Both keys, always: the route refuses a body without `directory`.
      answer = await client.call('POST /pages/from-file', { body: { path: item.path, directory: item.directory || null } });
    } catch (error) {
      if (!isServiceError(error)) return toast('error', MESSAGES.fileFailed);
      if (NO_ANSWER.includes(error.code)) return toast('error', device.form === 'phone' ? help.serviceDown : MESSAGES.fileServiceDown);
      return toast(error.code === 'conflict' ? 'info' : 'error', error.message);
    }
    const opened = await showRail();
    const title = clip(stripDisplayControls(oneLine(answer.title)), TOAST_TITLE_MAX);
    const lead = answer.reused
      ? (opened ? MESSAGES.fileReused : MESSAGES.fileReusedClosed)(title)
      : (opened ? MESSAGES.fileSaved : MESSAGES.fileSavedClosed)(title);
    // A phone without the panel has only the More menu to point at.
    const where = opened ? [] : [device.form === 'phone' && !panelOnPhone ? help.notHere : MESSAGES.openToSee];
    await toast(answer.reused ? 'info' : 'success', [lead, ...where, ...leftOutSentences(answer.left)].join(' '));
  };

  const latestVersion = async (slug: string): Promise<number | null> => {
    try {
      const { versions } = await client.call('GET /designs/:slug/versions', { params: { slug } });
      return versions.reduce<number | null>((max, version) => (max === null || version.n > max ? version.n : max), null);
    } catch {
      // The version number is a label on the sent comments, not a precondition.
      return null;
    }
  };

  /**
   * After the chat already has the revision: mark the comments sent, retrying once. A failure is
   * reported (false), never thrown — rejecting would invite a duplicate send (KI-2).
   */
  const markSent = async (slug: string, ids: string[], version: number | null): Promise<boolean> => {
    if (ids.length === 0) return true;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await client.call('POST /designs/:slug/comments/mark-sent', { params: { slug }, body: { ids, version } });
        return true;
      } catch {
        // Retried once below; then the caller tells the user to resolve them by hand.
      }
    }
    return false;
  };

  /**
   * As `markSent`, for a design system's board comments: the outbox entry a system's send left names the system, and its
   * comments stay open until the chat has the message (KI-43).
   */
  const markSystemSent = async (system: string, ids: string[]): Promise<boolean> => {
    if (ids.length === 0) return true;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await client.call('POST /systems/:id/comments/mark-sent', { params: { id: system }, body: { ids } });
        return true;
      } catch {
        // Retried once; then the caller tells the user to resolve them by hand.
      }
    }
    return false;
  };

  const projectIdFor = async (directory: string | null): Promise<string | undefined> => {
    if (!directory) return undefined;
    try {
      const { projects } = await api.listProjects();
      return projects.find((project) => sameDirectory(project.directory, directory))?.id;
    } catch {
      // Without the project list startSession falls back to the current project.
      return undefined;
    }
  };

  /**
   * §10.4 step 1: prompt the selected session; busy → appended to its composer + toast. Append,
   * never replace: whatever the user was typing there stays.
   */
  const promptSelected = async (session: SessionSnapshot, text: string, busyMessage: string): Promise<'sent' | 'composed'> => {
    const composeBusy = async (): Promise<'composed'> => {
      await api.compose({ text, mode: 'append' });
      await toast('info', busyMessage);
      return 'composed';
    };
    if (session.busy) return composeBusy();
    let result: PromptResult;
    try {
      result = await api.prompt({ text, send: true });
    } catch (error) {
      if (!isHostError(error, 'SESSION_BUSY')) throw error;
      return composeBusy();
    }
    if (result.sent === 'sent') return 'sent';
    throw new FlowError('send-failed', MESSAGES.sendFailed);
  };

  /** §10.4 step 3 / §10.3 fallback: a new chat carrying the design chip. */
  const startLinkedSession = async (slug: string, chip: DesignChip, text: string, projectDirectory: string | null) => {
    // The design's own project when the host knows it, else the current one (§10.3).
    const projectId = (await projectIdFor(projectDirectory)) ?? (await projectIdFor(host.directory.get()));
    if (!projectId && !host.directory.get()) throw new FlowError('no-project', MESSAGES.noProject);
    const request = { ...toAttachRequest(chip), text, navigation: 'open' as const, ...(projectId ? { projectId } : {}) };
    const result = await api.startSession(request);
    if (result.sessionId === null) throw new FlowError('start-failed', MESSAGES.startFailed);
    await client.call('PATCH /designs/:slug', { params: { slug }, body: { sessionId: result.sessionId } });
    return result;
  };

  type Delivery = { outcome: AskOutcome; sessionId: string | null };

  /**
   * An item's chat link and project. A page or canvas answers `GET /designs/:slug`; an item of a newer type (a data
   * page, a whiteboard) answers 409 there, so its link is read from the library list, where every item carries it.
   */
  const linkOf = async (slug: string): Promise<{ sessionId: string | null; projectDirectory: string | null }> => {
    try {
      return (await client.call('GET /designs/:slug', { params: { slug } })).design;
    } catch (error) {
      if (!isServiceError(error, 'conflict')) throw error;
      const item = (await client.call('GET /designs')).artifacts?.find((one) => one.slug === slug);
      if (item === undefined || item.type === 'unknown') throw error;
      return { sessionId: item.sessionId, projectDirectory: item.projectDirectory };
    }
  };

  /** The prompt as `deliver` needs it: the message, its chip, and the hand-edit block it carries (Phase 2 §7.3). */
  type DeliverPrompt = Pick<PromptResponse, 'text' | 'chip' | 'commentIds' | 'handEdits' | 'references'>;

  /**
   * §10.4 steps 1 to 3, shared by the comments and the ask bar: the prompt goes to the linked
   * chat when it is the selected one, via the outbox when it is another chat (the rail or the Work
   * Status frame there delivers after `openSession`), or into a new linked chat when there is none or it is gone.
   */
  const deliverOnce = async (
    slug: string,
    prompt: DeliverPrompt,
    design: { sessionId: string | null; projectDirectory: string | null },
    version: number | null,
    busyMessage: string,
  ): Promise<Delivery> => {
    // 1. The linked session is the selected one.
    const selected = host.session.get();
    if (design.sessionId && selected?.id === design.sessionId) {
      return { outcome: await promptSelected(selected, prompt.text, busyMessage), sessionId: selected.id };
    }

    // 2. Linked but not selected: a frame in that chat delivers after openSession (which closes the page).
    if (design.sessionId) {
      const body = { sessionId: design.sessionId, slug, text: prompt.text, commentIds: prompt.commentIds, version };
      if (await sendThroughOutbox({ host: api, client }, body)) return { outcome: 'outbox', sessionId: design.sessionId };
    }

    // 3. No session, or it is gone: a new chat with the message as its first one.
    const result = await startLinkedSession(slug, prompt.chip, prompt.text, design.projectDirectory);
    if (result.sent !== 'sent') throw new FlowError('send-failed', MESSAGES.sendFailed);
    return { outcome: 'new-session', sessionId: result.sessionId };
  };

  const takeAndDeliver = async (session: SessionSnapshot | null): Promise<'delivered' | 'composed' | 'none'> => {
    // The host sends to the chat this frame is in now, whatever `session` says.
    const isHere = (sessionId: string): boolean => sessionId === session?.id && sessionId === host.session.get()?.id;
    if (!session) return 'none';
    const { outbox } = await client.call('GET /outbox');
    if (!outbox || !isHere(outbox.sessionId)) return 'none';
    // Take it first: whoever deletes it delivers it (exactly once across rail + Work Status frames).
    const taken = (await client.call('DELETE /outbox')).outbox;
    if (!taken) return 'none';
    if (!isHere(taken.sessionId)) {
      // Replaced between read and take, or the user moved on: put it back untouched.
      const { created: _created, ...rest } = taken;
      await client.call('PUT /outbox', { body: rest });
      return 'none';
    }
    let outcome: 'sent' | 'composed';
    try {
      if (isFresh(taken, now())) {
        // An ask carries no comments; its busy notice says message, not revision.
        outcome = await promptSelected(host.session.get() ?? session, taken.text, taken.commentIds.length === 0 ? MESSAGES.busyAsk : MESSAGES.busy);
      } else {
        await api.compose({ text: taken.text, mode: 'append' });
        await toast('info', MESSAGES.waitedLong);
        outcome = 'composed';
      }
    } catch (error) {
      console.warn('Design Chamber: a waiting message could not be delivered', error);
      await offerCopy(api, MESSAGES.notDelivered, taken.text);
      return 'none';
    }
    const marked = taken.system === undefined ? await markSent(taken.slug, taken.commentIds, taken.version) : await markSystemSent(taken.system, taken.commentIds);
    if (!marked) await toast('info', MESSAGES.markFailed);
    return outcome === 'sent' ? 'delivered' : 'composed';
  };

  /**
   * The one delivery path (comments, ask bar, "Ask the agent to fix"). After the message reaches
   * the chat or its outbox queue, the hand-edit lines it carried are cleared from the ledger
   * (Phase 2 §7.3), so they are not repeated in the next message; then the references it carried
   * are marked told (Phase 3 AD-15). A failed delivery clears nothing (`deliverOnce` threw); a
   * failed clear is logged and ignored: the same lines may repeat next time, which is harmless.
   */
  const deliver = async (
    slug: string,
    prompt: DeliverPrompt,
    design: { sessionId: string | null; projectDirectory: string | null },
    version: number | null,
    busyMessage: string,
  ): Promise<Delivery> => {
    const delivery = await deliverOnce(slug, prompt, design, version, busyMessage);
    if (prompt.handEdits) {
      const { upTo, drawingsUpTo } = prompt.handEdits;
      try {
        await client.call('POST /designs/:slug/hand-edits/clear', { params: { slug }, body: { upTo, ...(drawingsUpTo === undefined ? {} : { drawingsUpTo }) } });
      } catch (error) {
        console.warn('Design Chamber: the hand-edit ledger could not be cleared after the message was delivered', error);
      }
    }
    if (prompt.references) {
      try {
        await client.call('POST /designs/:slug/references/told', { params: { slug }, body: { upTo: prompt.references.upTo } });
      } catch (error) {
        console.warn('Design Chamber: the references could not be marked as told after the message was delivered', error);
      }
    }
    return delivery;
  };

  const flows: Flows = {
    resolveSlashCommand: async ({ command, args }) => {
      const kind: ChipBody['kind'] | null = command === 'design' ? 'canvas' : command === 'page' ? 'page' : command === 'board' ? 'whiteboard' : command === 'data' ? 'data' : null;
      if (!kind && command !== 'design-system') throw new FlowError('unknown-command', MESSAGES.unknownCommand);
      const ready = host.ready.get();
      const projectDirectory = ready?.directory ?? null;
      const sessionId = ready?.session?.id ?? null;
      try {
        if (!kind) {
          // `/design-system`: a build ticket bound to this chat's project and session (§8.7).
          const { chip } = await client.call('POST /systems/chip', { body: { brief: args.trim(), projectDirectory, sessionId } });
          return toAttachRequest(chip);
        }
        const { chip } = await client.call('POST /chip', { body: { kind, brief: args.trim(), projectDirectory, sessionId } });
        return toAttachRequest(chip);
      } catch (error) {
        // The host shows a thrown error's message to the user (F15).
        throw new Error(error instanceof Error ? error.message : String(error));
      }
    },

    newDesign: async ({ kind, brief, preset = null, system, destination, filing }) => {
      const ready = host.ready.get();
      const directory = host.directory.get();
      const text = brief.trim();
      // Optional parts of the chip body travel only when the dialog set them.
      // A whiteboard takes no preset (nor a system or folder: the dialog sends none).
      const extra = { ...(kind === 'whiteboard' ? {} : { preset }), ...(system === undefined ? {} : { system }), ...(filing === undefined ? {} : { filing }) };
      const filed = (answer: { filing?: { results: MembershipResult[] } }): Pick<NewDesignResult, 'filing'> => (answer.filing === undefined ? {} : { filing: answer.filing });
      if (destination === 'new-chat') {
        if (!directory) throw new FlowError('no-project', MESSAGES.noProject);
        const answer = await client.call('POST /chip', { body: { kind, brief: text, projectDirectory: directory, sessionId: null, ...extra } });
        const { slug, chip } = answer;
        const result = await api.startSession({ ...toAttachRequest(chip), text: text || (kind === 'whiteboard' ? "Let's start this whiteboard." : "Let's start this design."), navigation: 'open' });
        if (result.sessionId === null) throw new FlowError('start-failed', MESSAGES.startFailed);
        await client.call('PATCH /designs/:slug', { params: { slug }, body: { sessionId: result.sessionId } });
        return { slug, sessionId: result.sessionId, ...filed(answer) };
      }
      const session = host.session.get();
      const answer = await client.call('POST /chip', {
        body: { kind, brief: text, projectDirectory: directory, sessionId: session?.id ?? null, ...extra },
      });
      const { slug, chip } = answer;
      await api.attach(toAttachRequest(chip));
      if (text) await api.compose({ text, mode: 'append' });
      if (ready?.surface === 'page') await api.close();
      // The link is made by reconciliation once the chip is on a session (§10.5).
      return { slug, sessionId: session?.id ?? null, ...filed(answer) };
    },

    newAnyType: async ({ brief, destination }) => {
      const ready = host.ready.get();
      const directory = host.directory.get();
      const text = brief.trim();
      if (destination === 'new-chat') {
        if (!directory) throw new FlowError('no-project', MESSAGES.noProject);
        const { chip } = await client.call('POST /chip', { body: { anyType: true, brief: text, projectDirectory: directory, sessionId: null } });
        const result = await api.startSession({ ...toAttachRequest(chip), text, navigation: 'open' });
        if (result.sessionId === null) throw new FlowError('start-failed', MESSAGES.startFailed);
        return { sessionId: result.sessionId };
      }
      const session = host.session.get();
      const { chip } = await client.call('POST /chip', { body: { anyType: true, brief: text, projectDirectory: directory, sessionId: session?.id ?? null } });
      await api.attach(toAttachRequest(chip));
      if (text) await api.compose({ text, mode: 'append' });
      if (ready?.surface === 'page') await api.close();
      return { sessionId: session?.id ?? null };
    },

    buildSystem: async ({ brief, destination }) => {
      const ready = host.ready.get();
      const directory = host.directory.get();
      const words = brief.trim();
      const text = words || BUILD_SYSTEM_DEFAULT_TEXT;
      if (destination === 'new-chat') {
        // A new chat needs a project (F14); with none the dialog offers This chat only.
        if (!directory) throw new FlowError('no-project', MESSAGES.noProject);
        const { ticket, chip } = await client.call('POST /systems/chip', { body: { brief: words, projectDirectory: directory, sessionId: null } });
        try {
          const result = await api.startSession({ ...toAttachRequest(chip), text, navigation: 'open' });
          if (result.sessionId === null) return { outcome: 'not-sent', ticket, text: chip.text };
          // The chat is recorded in the ticket from its first session event (session-links, marker-gated).
          return { outcome: 'new-session', ticket, sessionId: result.sessionId };
        } catch (error) {
          if (error instanceof HostRequestError) return { outcome: 'not-sent', ticket, text: chip.text };
          throw error;
        }
      }
      const session = host.session.get();
      if (!session) throw new FlowError('no-session', MESSAGES.noSessionSelected);
      const { ticket, chip } = await client.call('POST /systems/chip', { body: { brief: words, projectDirectory: directory, sessionId: session.id } });
      try {
        await api.attach(toAttachRequest(chip));
        const outcome = await promptSelected(session, text, MESSAGES.busyAsk);
        if (ready?.surface === 'page') await api.close();
        return { outcome, ticket, sessionId: session.id };
      } catch (error) {
        if (error instanceof HostRequestError || (error instanceof FlowError && error.code === 'send-failed')) return { outcome: 'not-sent', ticket, text: chip.text };
        throw error;
      }
    },

    continueInChat: async (slug, link) => {
      const design = link ?? (await linkOf(slug));
      if (design.sessionId) {
        try {
          await api.openSession(design.sessionId);
          return { outcome: 'opened', sessionId: design.sessionId };
        } catch (error) {
          if (!isHostError(error, 'NO_SESSION')) throw error;
        }
      }
      const { text, chip } = await client.call('POST /designs/:slug/prompt', { params: { slug }, body: { purpose: 'continue' } });
      const result = await startLinkedSession(slug, chip, text, design.projectDirectory);
      // Safe: startLinkedSession throws when the host returned no session id.
      return { outcome: 'new-session', sessionId: result.sessionId as string };
    },

    sendComments: async (slug, commentIds, anchorStates, link) => {
      const body: PromptBody = { purpose: 'revision' };
      if (commentIds) body.commentIds = commentIds;
      if (anchorStates && Object.keys(anchorStates).length > 0) body.anchorStates = { ...anchorStates };
      const prompt = await client.call('POST /designs/:slug/prompt', { params: { slug }, body });
      if (prompt.commentIds.length === 0) return { outcome: 'nothing', sessionId: null, commentIds: [], omitted: prompt.omitted };
      const design = link ?? (await linkOf(slug));
      const version = await latestVersion(slug);
      const delivery = await deliver(slug, prompt, design, version, MESSAGES.busy);
      // Through the outbox the rail delivers, and marks the comments sent when it does.
      const marked = delivery.outcome === 'outbox' ? true : await markSent(slug, prompt.commentIds, version);
      return {
        outcome: delivery.outcome,
        sessionId: delivery.sessionId,
        commentIds: prompt.commentIds,
        omitted: prompt.omitted,
        ...(marked ? {} : { markFailed: true as const }),
      };
    },

    ask: async (slug, input) => {
      const body: PromptBody = { purpose: 'ask', text: input.text };
      if (input.element) body.element = input.element;
      if (input.board) body.board = input.board;
      if (input.drawings !== undefined && input.drawings.length > 0) body.drawings = [...input.drawings];
      const prompt = await client.call('POST /designs/:slug/prompt', { params: { slug }, body });
      const design = input.link ?? (await linkOf(slug));
      return deliver(slug, prompt, design, null, MESSAGES.busyAsk);
    },

    askAgent: async (slug, purpose, before) => {
      const prompt = await client.call('POST /designs/:slug/prompt', { params: { slug }, body: before === undefined ? { purpose } : { purpose, before } });
      const design = await linkOf(slug);
      return deliver(slug, prompt, design, null, MESSAGES.busyAsk);
    },

    // One look at a time, and a chat selected meanwhile gets its own look afterwards.
    deliverOutbox: (session = host.session.get()) => {
      const run = deliveries.then(() => takeAndDeliver(session));
      deliveries = run.catch(() => undefined);
      return run;
    },

    reconcile: async (snapshot, designs) => {
      const patches = planReconciliation(snapshot, designs);
      const done: DesignLink[] = [];
      for (const patch of patches) {
        try {
          await client.call('PATCH /designs/:slug', { params: { slug: patch.slug }, body: { sessionId: patch.sessionId } });
          done.push(patch);
        } catch {
          // One design failing to link (deleted meanwhile) must not stop the others.
        }
      }
      return done;
    },

    snapshotTurn: async (sessionId) => {
      const at = now();
      const last = lastTurn.get(sessionId);
      if (last !== undefined && at - last < TURN_SNAPSHOT_DEDUPE_MS) return;
      lastTurn.set(sessionId, at);
      await client.call('POST /versions/turn', { body: { sessionId } });
    },

    openAsPage: async (item, options = {}) => {
      // Early answer for the common case; the service's 422 below stays the authority.
      if (extractHtml(item.text) === null) {
        await toast('info', MESSAGES.noHtml);
        return null;
      }
      try {
        const uploadId = await client.upload(item.text);
        const body = { uploadId, sessionId: item.sessionId, sessionTitle: item.sessionTitle, messageId: item.messageId, directory: item.directory };
        return await client.call('POST /pages/from-message', { body: options.open ? { ...body, open: true } : body });
      } catch (error) {
        if (isServiceError(error, 'no-html')) {
          await toast('info', MESSAGES.noHtml);
          return null;
        }
        throw error;
      }
    },

    runAction: async (item) => {
      if (item.kind === 'file' && item.action === OPEN_FILE_AS_PAGE_ACTION) return openFileAsPage(item);
      if (!isGuestMessageItem(item) || item.action !== OPEN_AS_PAGE_ACTION) return;
      const created = await flows.openAsPage(item, { open: true });
      if (!created) return;
      const opened = await showRail();
      await toast('success', opened ? MESSAGES.savedPage(created.title) : MESSAGES.savedPageClosed(created.title));
    },

    handleItem: async (item) => {
      if (isGuestAttachItem(item)) {
        if (item.providerId !== CHIP_PROVIDER_ID) return null;
        const data = item.data;
        if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
        const { slug, build, system } = data;
        if (typeof build === 'string') return SYSTEM_BUILD_TICKET_PATTERN.test(build) ? { kind: 'open-build', ticket: build } : null;
        if (typeof system === 'string') return SYSTEM_ID_PATTERN.test(system) ? { kind: 'open-system', system, target: 'page' } : null;
        return typeof slug === 'string' && SLUG_PATTERN.test(slug) ? { kind: 'open-design', slug } : null;
      }
      if (isGuestMessageItem(item) && item.action === OPEN_AS_PAGE_ACTION) {
        const created = await flows.openAsPage(item);
        return created ? { kind: 'open-design', slug: created.slug } : null;
      }
      return null;
    },

    watchTurns: () => {
      // The host reports `completed` for any idle session it shows (mount, chat switch), so only
      // a `completed` after a `started` seen here ends a real turn.
      const working = new Set<string>();
      return host.onLifecycle((event) => {
        if (event.phase === 'started') {
          working.add(event.sessionId);
          return;
        }
        const ended = working.delete(event.sessionId);
        if (event.phase !== 'completed' || !ended) return;
        flows.snapshotTurn(event.sessionId).catch(() => {
          // Quiet-period auto snapshots (§4.9) cover a turn snapshot that failed.
        });
      });
    },

    watchOutbox: () =>
      host.session.subscribe((session) => {
        if (!session) return;
        flows.deliverOutbox(session).catch(async (error: unknown) => {
          await toast('error', error instanceof Error && error.message ? error.message : MESSAGES.sendFailed);
        });
      }),

    watchSessions: (designs) => {
      let unsubscribe: (() => void) | null = null;
      let generation = 0;
      const subscribe = async (directory: string | null): Promise<void> => {
        generation += 1;
        const mine = generation;
        unsubscribe?.();
        unsubscribe = null;
        const projectId = await projectIdFor(directory);
        if (!projectId || mine !== generation) return;
        const activity = new Map<string, string>();
        const stop = await api.onSessions(projectId, (snapshot) => {
          void flows.reconcile(snapshot, designs());
          const linked = new Set(designs().map((design) => design.sessionId));
          for (const sessionId of finishedTurns(activity, snapshot)) {
            if (!linked.has(sessionId)) continue;
            flows.snapshotTurn(sessionId).catch(() => {
              // Quiet-period auto snapshots (§4.9) cover a turn snapshot that failed.
            });
          }
          if (snapshot.state === 'ready') for (const session of snapshot.sessions) activity.set(session.id, session.activity);
        });
        if (mine !== generation) stop();
        else unsubscribe = stop;
      };
      const unwatch = host.directory.subscribe((directory) => {
        subscribe(directory).catch(() => {
          // No project list (no `sessions` grant yet): links come from explicit flows only.
        });
      });
      return () => {
        generation += 1;
        unwatch();
        unsubscribe?.();
      };
    },

    watchItems: (open, onError) => {
      // Messages are handled once per frame (each run would create another page); a chip
      // only when it differs from the last item, since snapshots replay the current item.
      const seenMessages = new Set<string>();
      let lastKey: string | null = null;
      return host.item.subscribe((item) => {
        if (!item) {
          lastKey = null;
          return;
        }
        const key = isGuestMessageItem(item) ? `message:${item.sessionId}:${item.messageId}` : isGuestAttachItem(item) ? `chip:${item.providerId}:${item.id}` : null;
        if (!key || key === lastKey || seenMessages.has(key)) return;
        lastKey = key;
        if (isGuestMessageItem(item)) seenMessages.add(key);
        flows.handleItem(item).then(
          (target) => {
            if (target) open(target);
          },
          (error: unknown) => onError?.(error),
        );
      });
    },

    watchOpenRequests: (subscribe, open, openSystem) => {
      let stopped = false;
      const take = (): void => {
        client.call('DELETE /open-request').then(
          ({ request }) => {
            if (!request || stopped) return;
            if ('system' in request) {
              const target = request.target === 'board' || request.target === 'preview' ? request.target : 'page';
              if (SYSTEM_ID_PATTERN.test(request.system)) openSystem?.({ kind: 'open-system', system: request.system, target });
              return;
            }
            if (SLUG_PATTERN.test(request.slug)) {
              open({ kind: 'open-design', slug: request.slug, intent: openIntentOf(request.intent) });
            }
          },
          () => {
            // The design is in the list either way; a lost open request only skips the jump.
          },
        );
      };
      take();
      const unsubscribe = subscribe((batch) => {
        if (takesOpenRequest(batch)) take();
      });
      return () => {
        stopped = true;
        unsubscribe();
      };
    },
  };

  return flows;
};

/** The service's answer is a boundary: a known intent passes, anything else opens as `view`. */
export const openIntentOf = (intent: unknown): OpenIntent => (intent === 'comment' || intent === 'present' ? intent : 'view');

const isFresh = (outbox: Outbox, at: number): boolean => {
  const created = Date.parse(outbox.created);
  return Number.isNaN(created) || at - created < OUTBOX_TTL_MS;
};
