// Hand off in one design's viewer (requirement spec item 16): the entries (the page's toolbar button and Export
// menu, the rail's ⋯, a phone's menu), the sheet they open, and the viewer's notice. The notice shows a run that is
// still going or has just ended (the sheet may be closed), and otherwise the quiet line "Handed off to <project> ·
// Open chat", then "Changed since handoff · Hand off again" once the design changed (On Start step 4).
// design-view.ts creates one per open design.

import { mountProgress, type ProgressHandle } from '@openchamber/sdk/ui';

import type { DesignDetailResponse, HandoffRecordView, HandoffViewResponse } from '../../shared/api.ts';
import { client, guestHost } from '../guest.ts';
import { debounce, errorText, h } from '../components/dom.ts';
import { bannerWithActions, btn, type BtnHandle, type MenuEntry, type SheetHandle } from '../components/kit.ts';
import type { NoticesHandle } from '../components/notices.ts';
import { HANDOFF_COPY, handoffEntry, handoffLineOf, handoffOffReason, runViewOf, type ProjectInfo, type RunAction } from '../model/handoff-model.ts';
import { copyPrompt, openCodingChat, showBundle } from './handoff-actions.ts';
import { cancelHandoff, dismissRun, onRun, recheckHandoff, retryStart, runOf } from './handoff-runner.ts';
import { openHandoffSheet } from './handoff-sheet.ts';
import { toast } from '../components/actions.ts';

export type DesignHandoffOptions = {
  slug: string;
  /** The rail or a phone: the sheet sits at the bottom. */
  compact: boolean;
  /** A phone: no ZIP, no Show in folder. */
  phone: boolean;
  /** Where the sheet mounts (the app root). */
  host: HTMLElement;
  notices: NoticesHandle;
  detail: () => DesignDetailResponse;
  /** The saved version on show, as its number; null for the current design. */
  viewingVersion: () => number | null;
  /** "Keep one first" on a directions warning: show that row on the wall. */
  onKeepOne: (screenTitle: string) => void;
  /** Where focus goes when the notice that had it goes away. */
  focusWall: () => void;
};

export type DesignHandoff = {
  /** The menu entry, id `handoff`, off with its reason when nothing is written yet. */
  entry: () => MenuEntry;
  /** The full-screen page's toolbar button. */
  button: BtnHandle;
  open: () => void;
  /** The design changed: the line may now say "Changed since handoff". */
  refresh: () => void;
  dispose: () => void;
};

/** A design change refetches the handoff state this long after the last one (it hashes the screens). */
const REFRESH_MS = 1500;
const BUTTON_TITLE = 'Start a coding chat that builds this design in a project';

/**
 * The prompt of the latest run of each design, as the user left it in the sheet. The run panel is dismissed and the
 * design closed and reopened, but "Copy prompt" on the "Prompt not sent" line must still copy what they wrote, not the
 * service's default. Kept here, not in the instance, so it outlives the viewer.
 */
const writtenPrompts = new Map<string, string>();

export const createDesignHandoff = (options: DesignHandoffOptions): DesignHandoff => {
  const { slug } = options;
  let disposed = false;
  let last: HandoffRecordView | null = null;
  /** The default prompt from the last read: what "Copy prompt" on the line copies when the chat was made empty. */
  let lastPrompt = '';
  let projects: ProjectInfo[] = [];
  let node: HTMLElement | null = null;
  let key = '';
  let progress: ProgressHandle | null = null;
  /** The open Hand off sheet shows the run itself, so the viewer's notice stays away until it closes. */
  let sheet: SheetHandle | null = null;

  const written = (): boolean => {
    const data = options.detail();
    return data.design.kind === 'page' ? data.files.entry?.exists === true : Object.values(data.files.screens).some((file) => file.exists);
  };
  const entryInput = () => ({ isPage: options.detail().design.kind === 'page', written: written() });

  const button = btn({ label: HANDOFF_COPY.button, variant: 'outline', size: 'sm', icon: 'send', title: BUTTON_TITLE, onClick: () => open() });
  const paintButton = (): void => {
    const reason = handoffOffReason(entryInput());
    button.set({ disabled: reason !== null, title: reason ?? BUTTON_TITLE });
  };

  const open = (): void => {
    const reason = handoffOffReason(entryInput());
    if (reason !== null) return toast('info', reason);
    sheet = openHandoffSheet({
      onClosed: () => {
        sheet = null;
        paint();
      },
      host: options.host,
      compact: options.compact,
      phone: options.phone,
      slug,
      title: () => options.detail().design.title,
      designProject: () => options.detail().design.projectDirectory,
      viewingVersion: options.viewingVersion,
      onKeepOne: options.onKeepOne,
      onView: (view) => takeView(view),
    });
    paint();
  };

  const takeView = (view: HandoffViewResponse): void => {
    last = view.last;
    lastPrompt = view.prompt;
    paint();
  };

  const fetchView = async (): Promise<void> => {
    try {
      const view = await client.call('GET /designs/:slug/handoff', { params: { slug } });
      if (!disposed) takeView(view);
    } catch (error) {
      // The line is a convenience: a design that can't be read for a handoff shows none, and the sheet says why.
      console.warn('Design Chamber: the handoff state could not be read', errorText(error));
    }
  };
  const refreshSoon = debounce(() => void fetchView(), REFRESH_MS);

  // ---------------------------------------------------------------- the notice

  const runButton = (action: RunAction): HTMLElement | null => {
    const run = runOf(slug);
    if (!run) return null;
    switch (action) {
      case 'cancel':
        return btn({ label: 'Cancel handoff', variant: 'outline', size: 'xs', onClick: () => void cancelHandoff(slug).catch((error: unknown) => toast('error', `Couldn’t cancel the handoff. ${errorText(error)}`)) }).el;
      case 'recheck':
        return btn({ label: 'Check again', variant: 'outline', size: 'xs', onClick: () => recheckHandoff(slug) }).el;
      case 'open-chat':
        return run.sessionId ? btn({ label: 'Open chat', variant: 'default', size: 'xs', onClick: () => void openCodingChat(run.sessionId ?? '') }).el : null;
      case 'copy-prompt':
        return btn({ label: 'Copy prompt', variant: 'default', size: 'xs', onClick: () => void copyPrompt(run.prompt) }).el;
      case 'retry-start':
        return btn({ label: 'Try again', variant: 'default', size: 'xs', onClick: () => retryStart(slug) }).el;
      case 'show-folder':
        return run.path ? btn({ label: 'Show in folder', variant: 'outline', size: 'xs', icon: 'folder', onClick: () => showBundle(run.path ?? '') }).el : null;
      case 'hand-off-again':
        return btn({
          label: 'Hand off again',
          variant: 'default',
          size: 'xs',
          onClick: () => {
            dismissRun(slug);
            open();
          },
        }).el;
      case 'dismiss':
        return btn({ label: 'Dismiss', variant: 'ghost', size: 'xs', onClick: () => dismissRun(slug) }).el;
    }
  };

  const lineNode = (): HTMLElement | null => {
    const line = handoffLineOf(last, projects);
    if (line === null) return null;
    const openChat = (): HTMLElement | null => (last?.sessionId ? btn({ label: 'Open chat', variant: 'ghost', size: 'xs', onClick: () => void openCodingChat(last?.sessionId ?? '') }).el : null);
    const actions: Array<HTMLElement | null> =
      line.action === 'open-chat'
        ? [openChat()]
        : line.action === 'open-chat-copy'
          ? [openChat(), btn({ label: 'Copy prompt', variant: 'ghost', size: 'xs', onClick: () => void copyPrompt(writtenPrompts.get(slug) ?? lastPrompt) }).el]
          : line.action === 'hand-off-again'
            ? [btn({ label: 'Hand off again', variant: 'ghost', size: 'xs', onClick: () => open() }).el]
            : [];
    // The path is the project's folder from the record: shown as text in the tooltip, never as markup.
    return h('div', { class: 'dc-handoff-strip', 'data-changed': last?.changedSince ? 'true' : 'false' }, h('span', { class: 'dc-handoff-dot', 'aria-hidden': 'true' }), h('span', { class: 'dc-handoff-strip-text', title: line.detail }, line.text), ...actions.filter((one): one is HTMLElement => one !== null));
  };

  const paint = (): void => {
    if (disposed) return;
    paintButton();
    const written = runOf(slug)?.prompt;
    if (written !== undefined && written.trim() !== '') writtenPrompts.set(slug, written);
    if (sheet?.el.isConnected) {
      if (node !== null) {
        progress?.dispose();
        progress = null;
        node = null;
        key = '';
        options.notices.setTransient('handoff', null);
      }
      return;
    }
    const run = runOf(slug);
    const shown = run ? runViewOf(run, options.phone) : null;
    const nextKey = JSON.stringify(shown ? [run?.phase, shown.title, shown.lines, shown.path, shown.actions, shown.progress === null] : ['line', last, projects.length, lastPrompt]);
    if (nextKey === key && node?.isConnected) {
      if (shown?.progress !== null && shown?.progress !== undefined) progress?.update({ value: Math.round(shown.progress * 100), label: shown.step ?? shown.title });
      return;
    }
    key = nextKey;
    const hadFocus = node?.contains(document.activeElement) ?? false;
    progress?.dispose();
    progress = null;
    if (shown) {
      const body: HTMLElement[] = [];
      if (shown.progress !== null) {
        const bar = h('div', { class: 'dc-export-progress' });
        progress = mountProgress(bar, { value: Math.round(shown.progress * 100), label: shown.step ?? shown.title });
        body.push(bar);
      }
      if (shown.lines.length > 0) body.push(h('ul', { class: 'dc-export-lines' }, ...shown.lines.map((line) => h('li', null, line))));
      if (shown.path) body.push(h('code', { class: 'dc-path dc-export-path', title: shown.path }, shown.path));
      const actions = shown.actions.map(runButton).filter((one): one is HTMLElement => one !== null);
      node = h('div', { class: 'dc-banner dc-handoff-notice', 'data-actions': 'stack', 'data-phase': run?.phase ?? '' });
      node.append(...bannerWithActions(shown.tone, shown.title, body, actions));
    } else node = lineNode();
    options.notices.setTransient('handoff', node);
    if (hadFocus) {
      const next = node?.querySelector<HTMLElement>('button:not([disabled])');
      if (next) next.focus({ preventScroll: true });
      else options.focusWall();
    }
  };

  const stopRun = onRun(slug, () => {
    const run = runOf(slug);
    // A run that ended with a chat or a ZIP wrote the record: the line reads it again.
    if (run && (run.phase === 'started' || run.phase === 'not-sent' || run.phase === 'zipped')) void fetchView();
    paint();
  });

  // The host's project names, for the line; a failed read leaves folder names.
  void guestHost.client.listProjects().then(
    ({ projects: list }) => {
      projects = list.map((project) => ({ directory: project.directory, name: project.name }));
      paint();
    },
    (error: unknown) => console.warn('Design Chamber: the project list could not be read for the handoff line', error),
  );
  void fetchView();
  paint();

  return {
    entry: () => handoffEntry(entryInput()),
    button,
    open,
    refresh: () => {
      paintButton();
      // Only a line that could change needs the service: one that says "Handed off" until the design changes.
      if (last !== null && !last.changedSince) refreshSoon();
    },
    dispose: () => {
      disposed = true;
      stopRun();
      progress?.dispose();
      progress = null;
      options.notices.setTransient('handoff', null);
    },
  };
};
