// Hand off to a coding chat (requirement spec item 16, B16-1 to B16-3; technical design AD-12 to AD-14): the
// decisions and words of the Hand off sheet, its progress and result, and the viewer's quiet handoff line, pure.
// The DOM side is `src/ui/handoff/**`; the bundle is built by the service (`handoff` export job) and the chat is
// started by `startHandoffChat` (src/guest/handoff-chat.ts). Everything that came from a design or the host (titles,
// project names and paths) is made one plain line here before any view shows it, and views only use `textContent`.

import { HANDOFF_MESSAGES } from '../../guest/handoff-chat.ts';
import type { HandoffRecordView, HandoffViewResponse, HandoffWarning } from '../../shared/api.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { HANDOFF_PROMPT_MAX } from '../../shared/limits.ts';
import { sameDirectory } from '../../shared/path-compare.ts';
import type { MenuEntry } from '../components/kit.ts';
import { BUSY_LINE, type TrackedState } from './export-sheet-model.ts';
import { curlyApostrophes, folderName, plural } from './format.ts';

// ---------------------------------------------------------------- words

/** The sheet's sentences that are not the service's or `HANDOFF_MESSAGES`. */
export const HANDOFF_COPY = {
  title: 'Hand off to a coding chat',
  entry: 'Hand off…',
  button: 'Hand off',
  nothing: 'Nothing to hand off yet.',
  noProjects: 'Open a project in OpenChamber to start a coding chat there.',
  projectsFailed: "Couldn’t read OpenChamber’s projects. Copy the prompt or export the bundle instead.",
  noBrowser: 'Pictures and copy need Chrome, Edge or Chromium. The bundle is made without them.',
  outside: 'The coding chat reads the bundle from your Designs folder. OpenChamber may ask you to allow that.',
  keepOpen: 'The chat starts when the bundle is ready. Keep this window open until then.',
  previousKept: 'The previous handoff folder is unchanged.',
  lost: 'The handoff stopped because Design Chamber restarted. Hand off again.',
  silent: 'Design Chamber’s service isn’t answering, so the progress can’t be shown. The handoff may still finish.',
  bundleReady: 'The bundle is ready, so you can copy the prompt or try starting the chat again.',
  copied: 'Prompt copied.',
  copyFailed: "Couldn’t copy the prompt. Select the text in the box and copy it by hand.",
  promptEmptyCopy: 'Write a prompt first, then copy it.',
} as const;

/** One line of text from a design, the service or the host: no control or bidi characters, spaces collapsed, clipped. */
export const plainLine = (text: string, max = 200): string => {
  // Line breaks become spaces first (stripping would glue words), then the controls go, then the runs of spaces.
  const flat = stripDisplayControls(text.replace(/[\r\n\t\u2028\u2029]+/g, ' ')).replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

// ---------------------------------------------------------------- entry points

export type HandoffEntryInput = {
  isPage: boolean;
  /** The page's `index.html`, or a canvas screen, exists. */
  written: boolean;
};

/** Why Hand off is off for this design, or null: a canvas with no written screen, a page with no file yet. */
export const handoffOffReason = (input: HandoffEntryInput): string | null => (input.written ? null : HANDOFF_COPY.nothing);

/** The menu entry (rail ⋯, the page's Export menu, a phone's menu): id `handoff`, off with its reason. */
export const handoffEntry = (input: HandoffEntryInput): MenuEntry => {
  const reason = handoffOffReason(input);
  return { id: 'handoff', label: HANDOFF_COPY.entry, ...(reason === null ? {} : { disabled: true, reason }) };
};

// ---------------------------------------------------------------- the project

export type ProjectInfo = { directory: string; name: string };

export type ProjectDefault = {
  /** A project's own spelling of its folder, or null for none chosen. */
  directory: string | null;
  /** The line under the select when none could be chosen; null when one was. */
  note: string | null;
};

const knownProject = (projects: readonly ProjectInfo[], directory: string | null | undefined): ProjectInfo | undefined =>
  directory ? projects.find((project) => sameDirectory(project.directory, directory)) : undefined;

/**
 * The project the sheet starts on: the last handoff's (Hand off again goes to the same place), else the design's
 * own, else the project this window is in; the first that is still an OpenChamber project. None: the line says why.
 */
export const defaultProject = (input: { projects: readonly ProjectInfo[]; lastDirectory: string | null; designDirectory: string | null; currentDirectory: string | null }): ProjectDefault => {
  for (const candidate of [input.lastDirectory, input.designDirectory, input.currentDirectory]) {
    const found = knownProject(input.projects, candidate);
    if (found) return { directory: found.directory, note: null };
  }
  if (input.projects.length === 0) return { directory: null, note: HANDOFF_COPY.noProjects };
  const gone = input.lastDirectory ?? input.designDirectory;
  return { directory: null, note: gone ? `${plainLine(gone)} isn’t an OpenChamber project any more.` : null };
};

/** The select's options: the project's name, its folder as the hint (both plain lines). */
export const projectOptions = (projects: readonly ProjectInfo[]): Array<{ id: string; label: string; hint: string }> =>
  projects.map((project) => ({ id: project.directory, label: plainLine(project.name, 80) || folderName(project.directory), hint: plainLine(project.directory) }));

/** What a screen reader hears on the project control: the caption and what it holds ("Project: shop-web"). */
export const projectTriggerName = (shown: string): string => (shown.trim() === '' ? 'Project' : `Project: ${shown.trim()}`);

/** What a project is called in a sentence: its name when OpenChamber knows it, else its folder's last part. */
export const projectName = (directory: string, projects: readonly ProjectInfo[]): string => {
  const found = knownProject(projects, directory);
  return plainLine(found?.name ?? '', 80) || plainLine(folderName(directory), 80);
};

// ---------------------------------------------------------------- Before you hand off

export type WarningAction = { kind: 'keep-one'; screen: string } | { kind: 'ask-fix' };
export type WarningRow = { id: string; text: string; action: WarningAction | null };

/** One row per warning, in the service's order; a fix where there is one (spec item 16, "Before you hand off"). */
export const warningRows = (warnings: readonly HandoffWarning[]): WarningRow[] =>
  warnings.map((warning, index): WarningRow => {
    const id = `${warning.kind}-${index}`;
    switch (warning.kind) {
      case 'directions':
        return { id, text: `${plainLine(warning.screen, 80)} still has ${plural(warning.count, 'direction')}. Only Current goes in the handoff.`, action: { kind: 'keep-one', screen: warning.screen } };
      case 'open-comments':
        return { id, text: `${warning.count === 1 ? '1 comment is' : `${warning.count} comments are`} still open. They go in as notes.`, action: null };
      case 'unwritten':
        return { id, text: `${warning.screens.length === 1 ? '1 screen isn’t' : `${warning.screens.length} screens aren’t`} written yet. ${warning.screens.length === 1 ? 'It is' : 'They are'} left out.`, action: null };
      case 'checks':
        return { id, text: `Checks found ${plural(warning.count, 'issue')}.`, action: { kind: 'ask-fix' } };
      case 'agent-working':
        return { id, text: 'The agent is still working on this design.', action: null };
      case 'folder-edited':
        return { id, text: 'Files in the handoff folder were changed. Hand off replaces the whole folder.', action: null };
      case 'system-damaged':
        return { id, text: `The design’s copy of ${plainLine(warning.system, 80)} can’t be read, so the tokens come from tokens.css.`, action: null };
    }
  });

// ---------------------------------------------------------------- the prompt

/** B16-1: the sentence the service adds when only what changed goes to the coder. */
const ONLY_CHANGED = / Update only these screens: [^\n]*? The rest are unchanged since the last handoff\./;
const START_WITH = 'Start with HANDOFF.md.';
/** B16-2: the prompt's token line without and with the token map. Straight apostrophes: they match the service's prompt text, which goes to the agent as written. */
const STRAIGHT = String.fromCharCode(39); // kept out of the literals so the UI copy check sees only the app's own sentences
const TOKENS_PLAIN = `Map tokens.json onto the project${STRAIGHT}s tokens.`;
const TOKENS_MAPPED = `Map tokens.json onto the project${STRAIGHT}s tokens; HANDOFF.md lists which ones already match.`;

/** The Only what changed sentence in the service's prompt, or null when it has none. */
export const changedSentenceOf = (prompt: string): string | null => ONLY_CHANGED.exec(prompt)?.[0] ?? null;

/**
 * The prompt with Only what changed on or off. Works on an edited prompt too: off takes the sentence out; on puts it
 * back after "Start with HANDOFF.md." when the user left that in. Anything else the user wrote stays as it is.
 */
export const withOnlyChanged = (text: string, sentence: string | null, on: boolean): string => {
  if (sentence === null) return text;
  const has = text.includes(sentence);
  if (!on) return has ? text.replace(sentence, '') : text;
  if (has || !text.includes(START_WITH)) return text;
  return text.replace(START_WITH, `${START_WITH}${sentence}`);
};

/** The token line says HANDOFF.md has a token map when a project is chosen (the bundle maps it then, B16-2). */
export const withTokenMap = (text: string, on: boolean): string => (on ? text.replace(TOKENS_PLAIN, TOKENS_MAPPED) : text.replace(TOKENS_MAPPED, TOKENS_PLAIN));

/** The counter under the prompt: "1,234 of 16,000", counted as it is sent (trimmed). */
export const promptCount = (text: string, locale: string): { label: string; over: boolean } => {
  const length = text.trim().length;
  const format = new Intl.NumberFormat(locale);
  return { label: `${format.format(length)} of ${format.format(HANDOFF_PROMPT_MAX)}`, over: length > HANDOFF_PROMPT_MAX };
};

/** Only what changed is offered when the design changed since the last handoff; on by default then (B16-1). */
export const onlyChangedOffer = (view: Pick<HandoffViewResponse, 'changes' | 'prompt'>): { offered: boolean; summary: string | null } => {
  const changes = view.changes;
  if (changes === null || changedSentenceOf(view.prompt) === null) return { offered: false, summary: null };
  const fresh = changes.filter((change) => change.state === 'new').length;
  const changed = changes.filter((change) => change.state === 'changed').length;
  const parts = [changed > 0 ? `${changed} changed` : '', fresh > 0 ? `${fresh} new` : ''].filter((part) => part !== '');
  return { offered: parts.length > 0, summary: parts.length > 0 ? `${parts.join(', ')} since the last handoff` : null };
};

// ---------------------------------------------------------------- the buttons

export type StartInput = { projectDirectory: string | null; prompt: string; busy: boolean };

/** Why Start coding chat is off, said under it; null when it can start. Same order the guest checks in. */
export const startBlocker = (input: StartInput): string | null => {
  if (input.busy) return BUSY_LINE;
  if (input.projectDirectory === null) return HANDOFF_MESSAGES.noProject;
  const length = input.prompt.trim().length;
  if (length === 0) return HANDOFF_MESSAGES.emptyPrompt;
  if (length > HANDOFF_PROMPT_MAX) return HANDOFF_MESSAGES.tooLong(length);
  return null;
};

// ---------------------------------------------------------------- one handoff, from Start to its result

export type RunMode = 'chat' | 'zip';
export type RunPhase = 'preparing' | 'starting' | 'started' | 'not-sent' | 'start-failed' | 'zipped' | 'failed' | 'cancelled';

export type RunState = {
  mode: RunMode;
  phase: RunPhase;
  /** The bundle's job while it is made (and after: Start again uses the same bundle). */
  jobId: string | null;
  /** The job as last polled, while it runs. */
  tracked: TrackedState | null;
  projectDirectory: string | null;
  /** How the project is named in sentences (a plain line). */
  projectName: string | null;
  /** The text the user chose to send. */
  prompt: string;
  sessionId: string | null;
  /** The service remembered the chat (B16-3); false shows `recordFailed`. */
  recorded: boolean;
  /** A plain sentence for `failed` and `start-failed`. */
  error: string | null;
  /** The bundle folder, or the ZIP for `zipped`. */
  path: string | null;
  notes: string[];
  /** A handoff folder existed before this one, so a failure leaves it. */
  hadPrevious: boolean;
};

export type RunAction = 'cancel' | 'recheck' | 'open-chat' | 'copy-prompt' | 'retry-start' | 'show-folder' | 'hand-off-again' | 'dismiss';

export type RunView = {
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  lines: string[];
  /** The folder or ZIP, shown whole. */
  path: string | null;
  /** 0 to 1 while the bundle is made; null otherwise. */
  progress: number | null;
  /** The step the bar is on ("Picture 3 of 7"), its label; null when there is none. */
  step: string | null;
  actions: RunAction[];
  /** Still going: the sheet keeps its progress, the notice its Cancel. */
  active: boolean;
};

const notPhone = (phone: boolean, action: RunAction): RunAction[] => (phone ? [] : [action]);

/** The service's sentence under a title that already says it: "Couldn't prepare the handoff: the disk is full." reads "The disk is full." */
const afterTitle = (title: string, said: string): string => {
  const sentence = curlyApostrophes(said);
  const lead = title.replace(/[.…]+$/, '').toLowerCase();
  if (!sentence.toLowerCase().startsWith(lead)) return sentence;
  const rest = sentence.slice(lead.length).replace(/^[\s:.,]+/, '');
  return rest === '' ? sentence : `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
};

const previousLine = (run: RunState, sentence: string): string[] => (run.hadPrevious && !/previous handoff folder/i.test(sentence) ? [HANDOFF_COPY.previousKept] : []);

/** What the sheet and the viewer's notice show for this run. `phone`: no folder to show (it is on the computer). */
export const runViewOf = (run: RunState, phone: boolean): RunView => {
  const base = { lines: [] as string[], path: null, progress: null, step: null, active: false };
  switch (run.phase) {
    case 'preparing': {
      const tracked = run.tracked;
      const job = tracked?.job ?? null;
      const intro = run.mode === 'chat' ? [HANDOFF_COPY.keepOpen] : [];
      if (tracked?.silent) return { ...base, tone: 'warning', title: 'Preparing the handoff', lines: [HANDOFF_COPY.silent], actions: ['recheck', 'cancel'], active: true };
      if (tracked?.cancelling) return { ...base, tone: 'info', title: 'Stopping the handoff…', progress: 0, actions: [], active: true };
      if (job === null || job.state === 'queued') return { ...base, tone: 'info', title: 'Waiting to prepare the handoff…', progress: 0, lines: intro, actions: ['cancel'], active: true };
      const { done, total } = job.progress;
      // The title already says "Preparing handoff", so the bar names only the step: "Picture 3 of 7".
      const label = plainLine(job.progress.label, 120).replace(/[.…]+$/, '').replace(/^preparing (the )?handoff:?\s*/i, '');
      const step = label === '' ? null : `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
      return { ...base, tone: 'info', title: 'Preparing handoff…', lines: intro, step, progress: total > 0 ? Math.min(1, done / total) : 0, actions: ['cancel'], active: true };
    }
    case 'starting':
      return { ...base, tone: 'info', title: 'Starting the coding chat…', actions: [], active: true };
    case 'started':
      return {
        ...base,
        tone: run.recorded ? 'success' : 'warning',
        title: `Started a coding chat in ${run.projectName ?? 'the project'}.`,
        lines: [...run.notes, ...(run.recorded ? [] : [curlyApostrophes(HANDOFF_MESSAGES.recordFailed)])],
        path: run.path,
        actions: ['open-chat', ...notPhone(phone, 'show-folder'), 'dismiss'],
      };
    case 'not-sent':
      return {
        ...base,
        tone: 'warning',
        title: "The prompt wasn’t sent",
        lines: [curlyApostrophes(HANDOFF_MESSAGES.promptNotSent), ...(run.recorded ? [] : ["Design Chamber couldn’t remember the chat, so the design won’t link to it."])],
        path: run.path,
        actions: ['copy-prompt', 'open-chat', 'dismiss'],
      };
    case 'start-failed':
      return { ...base, tone: 'error', title: "Couldn’t start the coding chat", lines: [afterTitle("Couldn’t start the coding chat", run.error ?? "Couldn’t start the chat."), HANDOFF_COPY.bundleReady], path: run.path, actions: ['retry-start', 'copy-prompt', 'dismiss'] };
    case 'zipped':
      return { ...base, tone: 'success', title: 'Handoff bundle saved', lines: run.notes, path: run.path, actions: [...notPhone(phone, 'show-folder'), 'dismiss'] };
    case 'failed': {
      const sentence = afterTitle("Couldn’t prepare the handoff", run.error ?? "Couldn’t prepare the handoff. Try again.");
      return { ...base, tone: 'error', title: "Couldn’t prepare the handoff", lines: [sentence, ...previousLine(run, sentence)], actions: ['hand-off-again', 'dismiss'] };
    }
    case 'cancelled':
      return { ...base, tone: 'info', title: 'Handoff stopped.', lines: run.hadPrevious ? [HANDOFF_COPY.previousKept] : [], actions: ['hand-off-again', 'dismiss'] };
  }
};

/** The run after a poll of its job: still preparing, or failed, cancelled or lost; `done` is the caller's next step. */
export const afterPoll = (run: RunState, tracked: TrackedState): RunState => {
  if (run.phase !== 'preparing') return run;
  if (tracked.lost) return { ...run, tracked: null, phase: 'failed', error: HANDOFF_COPY.lost };
  switch (tracked.job.state) {
    case 'queued':
    case 'running':
      return { ...run, tracked };
    case 'cancelled':
      return { ...run, tracked: null, phase: 'cancelled' };
    case 'failed':
      return { ...run, tracked: null, phase: 'failed', error: curlyApostrophes(plainLine(tracked.job.error ?? '', 400)) || "Couldn’t prepare the handoff. Try again." };
    case 'done': {
      const result = tracked.job.result;
      const path = result?.path ? plainLine(result.path, 1000) : null;
      const notes = (result?.notes ?? []).map((note) => plainLine(note, 300)).filter((note) => note !== '');
      return { ...run, tracked: null, phase: run.mode === 'chat' ? 'starting' : 'zipped', path, notes };
    }
  }
};

/** The host toast for a run that finished while no sheet or viewer of its design was open; null for none. */
export const runToast = (run: RunState, title: string): { kind: 'success' | 'error' | 'info'; message: string; copy: string | null } | null => {
  const name = plainLine(title, 80) || 'Untitled design';
  switch (run.phase) {
    case 'started':
      return { kind: 'success', message: `Started a coding chat for “${name}” in ${run.projectName ?? 'the project'}.`, copy: null };
    case 'not-sent':
      return { kind: 'info', message: `“${name}”: ${curlyApostrophes(HANDOFF_MESSAGES.promptNotSent)}`, copy: run.prompt };
    case 'start-failed':
      return { kind: 'error', message: `${curlyApostrophes(run.error ?? 'Couldn’t start the chat.')} The prompt for “${name}” can be copied.`, copy: run.prompt };
    case 'zipped':
      return { kind: 'success', message: run.path ? `Saved the handoff bundle for “${name}”. ${run.path}` : `Saved the handoff bundle for “${name}”.`, copy: run.path };
    case 'failed':
      return { kind: 'error', message: `Couldn’t prepare the handoff for “${name}”. ${curlyApostrophes(run.error ?? '')}`.trim(), copy: null };
    default:
      return null;
  }
};

/** How a coding chat that exists ends: `started` only when the host sent the prompt; any other answer (no model chosen, a failed send) is an empty chat. */
export const phaseAfterStart = (sent: string): 'started' | 'not-sent' => (sent === 'sent' ? 'started' : 'not-sent');

// ---------------------------------------------------------------- the viewer's line

/** `open-chat-copy`: the chat was made but the host left it empty, so the line also offers the prompt to copy. */
export type HandoffLine = { text: string; detail: string | null; action: 'open-chat' | 'open-chat-copy' | 'hand-off-again' | null };

/**
 * The quiet line in the viewer after a handoff (spec item 16, On Start step 4): "Handed off to <project> · Open chat"
 * until the design changes, then "Changed since handoff · Hand off again". A ZIP export is a handoff with no chat. A chat the
 * host made but left empty says so ("Prompt not sent · Open chat · Copy prompt"), never "Handed off".
 */
export const handoffLineOf = (last: HandoffRecordView | null, projects: readonly ProjectInfo[]): HandoffLine | null => {
  if (last === null) return null;
  const detail = last.projectDirectory ? plainLine(last.projectDirectory, 1000) : null;
  if (last.changedSince) return { text: 'Changed since handoff', detail, action: 'hand-off-again' };
  const project = last.projectDirectory ? projectName(last.projectDirectory, projects) : null;
  // `promptSent === false` only: null (a ZIP export, or a record from before the field) and true keep the usual line.
  if (last.sessionId !== null && last.promptSent === false) return { text: 'Prompt not sent', detail, action: 'open-chat-copy' };
  if (last.sessionId !== null) return { text: project ? `Handed off to ${project}` : 'Handed off to a coding chat', detail, action: 'open-chat' };
  return { text: project ? `Handoff bundle saved for ${project}` : 'Handoff bundle saved', detail, action: null };
};
