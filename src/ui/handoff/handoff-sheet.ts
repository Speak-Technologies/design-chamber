// The Hand off sheet (requirement spec item 16; technical design AD-12): the project, Before you hand off, Only what
// changed (B16-1), the prompt with its counter, then Start coding chat, Copy prompt and Export ZIP. Once
// started it shows the run (`handoff-runner.ts`): the bundle's progress with Cancel, then how it ended. A dialog on
// the full-screen page; on the rail and a phone the same dialog sits at the bottom (the export sheet's layout).
// Every word from the design, the service or the host reaches the page as text, never as markup.

import { mountCheckbox, mountProgress, mountSelect, type ProgressHandle } from '@openchamber/sdk/ui';

import type { HandoffViewResponse } from '../../shared/api.ts';
import { client, guestHost, host } from '../guest.ts';
import { createScope, errorText, h, nextId } from '../components/dom.ts';
import { banner, btn, loadingRow, openSheet, type BtnHandle, type SheetHandle } from '../components/kit.ts';
import { progressAnnouncement } from '../model/export-sheet-model.ts';
import { relativeTime } from '../model/format.ts';
import {
  changedSentenceOf,
  defaultProject,
  HANDOFF_COPY,
  onlyChangedOffer,
  plainLine,
  projectName,
  projectOptions,
  projectTriggerName,
  promptCount,
  runViewOf,
  startBlocker,
  warningRows,
  withOnlyChanged,
  withTokenMap,
  type ProjectInfo,
  type RunAction,
  type RunMode,
} from '../model/handoff-model.ts';
import { isBusy, watchExports } from '../export/export-jobs.ts';
import { askToFixChecks, copyPrompt, openCodingChat, showBundle } from './handoff-actions.ts';
import { beginHandoff, cancelHandoff, dismissRun, onRun, recheckHandoff, retryStart, runOf } from './handoff-runner.ts';

export type HandoffSheetOptions = {
  /** Where the dialog mounts (the app root). */
  host: HTMLElement;
  /** The rail or a phone: the dialog sits at the bottom with room for a thumb. */
  compact: boolean;
  /** A phone: no ZIP and no Show in folder (they act on the computer). */
  phone: boolean;
  slug: string;
  title: () => string;
  /** The design's own project (design.json `projectDirectory`). */
  designProject: () => string | null;
  /** The saved version on show, as its number; null for the current design. */
  viewingVersion: () => number | null;
  /** "Keep one first": the wall shows that row; the sheet closes. */
  onKeepOne: (screenTitle: string) => void;
  /** The service's view changed (read on open, or after a chat was recorded): the viewer's line follows it. */
  onView: (view: HandoffViewResponse) => void;
  /** The sheet went away (any way): the viewer's own notice may show again. */
  onClosed?: () => void;
};

/** Host storage: the "reads the bundle from your Designs folder" line was shown once a chat was started (spec item 16). */
const TOLD_KEY = 'handoff:told';
/** Longest wait for the host's project list before the sheet goes on without it. */
const PROJECTS_WAIT_MS = 4000;

/** The projects OpenChamber knows, within a bounded wait. */
export const readProjects = async (): Promise<ProjectInfo[]> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('OpenChamber did not answer.')), PROJECTS_WAIT_MS);
    });
    const { projects } = await Promise.race([guestHost.client.listProjects(), timeout]);
    return projects.map((project) => ({ directory: project.directory, name: project.name }));
  } finally {
    clearTimeout(timer);
  }
};

export const openHandoffSheet = (options: HandoffSheetOptions): SheetHandle => {
  const { slug } = options;
  const scope = createScope();
  const locale = host.snapshot()?.locale ?? 'en';
  const sheet = openSheet(options.host, { title: HANDOFF_COPY.title, variant: 'dialog', onClose: () => {
      scope.dispose();
      options.onClosed?.();
    },
  });
  sheet.el.classList.add('dc-export-sheet', 'dc-handoff-sheet');
  sheet.el.dataset.compact = options.compact ? 'true' : 'false';

  let view: { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: HandoffViewResponse } = { state: 'loading' };
  let projects: { state: 'loading' } | { state: 'ready'; list: ProjectInfo[] } | { state: 'error' } = { state: 'loading' };
  let told = false;
  /** The chosen project; undefined until the default is worked out. */
  let chosen: string | null | undefined;
  let onlyChanged = false;
  let prompt = '';
  let sentence: string | null = null;
  let starting: RunMode | null = null;
  let startError: string | null = null;
  /** The form is shown even though a run exists (Hand off again from a result). */
  let mode: 'form' | 'run' = runOf(slug) ? 'run' : 'form';

  // ---------------------------------------------------------------- reading

  const load = async (): Promise<void> => {
    view = { state: 'loading' };
    paint();
    const [answer, list, toldBefore] = await Promise.allSettled([
      client.call('GET /designs/:slug/handoff', { params: { slug } }),
      readProjects(),
      host.storage.get(TOLD_KEY),
    ]);
    if (!sheet.el.isConnected) return;
    told = toldBefore.status === 'fulfilled' && toldBefore.value === true;
    projects = list.status === 'fulfilled' ? { state: 'ready', list: list.value } : { state: 'error' };
    if (list.status === 'rejected') console.warn('Design Chamber: the project list could not be read for the handoff', list.reason);
    if (answer.status === 'rejected') {
      view = { state: 'error', message: errorText(answer.reason) };
      paint();
      return;
    }
    const data = answer.value;
    view = { state: 'ready', data };
    options.onView(data);
    const known = projects.state === 'ready' ? projects.list : [];
    const fallback = defaultProject({ projects: known, lastDirectory: data.last?.projectDirectory ?? null, designDirectory: options.designProject(), currentDirectory: host.snapshot()?.directory ?? null });
    if (chosen === undefined) chosen = fallback.directory;
    sentence = changedSentenceOf(data.prompt);
    onlyChanged = onlyChangedOffer(data).offered;
    prompt = withTokenMap(withOnlyChanged(data.prompt, sentence, onlyChanged), chosen !== null && chosen !== undefined);
    buildForm();
    paint();
    // The sheet opened on a loading line, so focus rests on its panel: once the form is there it goes to the first control,
    // as in the export sheets (Close is then the last stop of the Tab cycle in both).
    const rest = document.activeElement;
    if (rest === null || rest === document.body || rest === sheet.el.querySelector('.dc-sheet-panel')) {
      const first = projectTrigger !== null && !(projectTrigger as HTMLButtonElement).disabled ? projectTrigger : area;
      first?.focus({ preventScroll: true });
    }
  };

  // ---------------------------------------------------------------- the form

  const form = h('div', { class: 'dc-handoff-form' });
  const reasonId = nextId('dc-handoff-reason');
  const reason = h('p', { class: 'dc-handoff-reason', id: reasonId });
  const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  const outside = h('p', { class: 'dc-handoff-note' }, HANDOFF_COPY.outside);
  let projectLine: HTMLElement | null = null;
  let counter: HTMLElement | null = null;
  let area: HTMLTextAreaElement | null = null;
  let projectTrigger: HTMLElement | null = null;
  let formScope = createScope();
  scope.add(() => formScope.dispose());

  const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet.close() });
  const copy = btn({ label: 'Copy prompt', variant: 'outline', icon: 'copy', onClick: () => void copyPrompt(prompt) });
  const zip = btn({ label: 'Export ZIP', variant: 'outline', icon: 'download', title: 'Saves the bundle as a ZIP in your export folder', onClick: () => void start('zip') });
  const go = btn({ label: 'Start coding chat', variant: 'default', emphasis: 'primary', icon: 'chat', onClick: () => void start('chat') });
  go.el.setAttribute('aria-describedby', reasonId);

  const knownProjects = (): ProjectInfo[] => (projects.state === 'ready' ? projects.list : []);
  const currentProject = (): string | null => chosen ?? null;

  const paintProjectLine = (): void => {
    if (!projectLine || view.state !== 'ready') return;
    const data = view.data;
    let text: string;
    let tone = 'muted';
    if (projects.state === 'error') {
      text = HANDOFF_COPY.projectsFailed;
      tone = 'warning';
    } else if (currentProject() !== null) text = plainLine(currentProject() ?? '', 1000);
    else {
      const fallback = defaultProject({ projects: knownProjects(), lastDirectory: data.last?.projectDirectory ?? null, designDirectory: options.designProject(), currentDirectory: null });
      text = fallback.note ?? 'Choose the project the coding chat works in.';
      tone = fallback.note ? 'warning' : 'muted';
    }
    projectLine.textContent = text;
    projectLine.dataset.tone = tone;
  };

  const buildForm = (): void => {
    if (view.state !== 'ready') return;
    const data = view.data;
    formScope.dispose();
    formScope = createScope();
    form.replaceChildren();

    // An old version is on show: the handoff is of the current design, and says so.
    const version = options.viewingVersion();
    if (version !== null) form.append(h('p', { class: 'dc-handoff-note', 'data-tone': 'info' }, `Hand off uses the current design, not v${version}.`));

    // 1. The project.
    const projectHost = h('div', { class: 'dc-handoff-project' });
    const list = knownProjects();
    const select = mountSelect(projectHost, {
      label: 'Project',
      value: currentProject(),
      options: projectOptions(list).map((option) => ({ id: option.id, label: option.label })),
      placeholder: list.length === 0 ? 'No projects open' : 'Choose a project',
      disabled: list.length === 0,
      onChange: (id) => {
        chosen = id;
        select.update({ value: id });
        nameTrigger();
        setPrompt(withTokenMap(prompt, true));
        paintProjectLine();
        paintState();
      },
    });
    // The control says what it holds ("Project: shop-web"), not only its caption.
    const trigger = projectHost.querySelector<HTMLElement>('.oc-sdk-trigger');
    projectTrigger = trigger;
    const nameTrigger = (): void => {
      const value = projectHost.querySelector('.oc-sdk-trigger-value')?.textContent?.trim() ?? '';
      trigger?.removeAttribute('aria-labelledby');
      trigger?.setAttribute('aria-label', projectTriggerName(value));
    };
    nameTrigger();
    formScope.own(select);
    projectLine = h('p', { class: 'dc-handoff-line', 'aria-live': 'polite' });
    form.append(h('div', { class: 'dc-handoff-field' }, projectHost, projectLine));
    paintProjectLine();

    // 2. Before you hand off, only when something applies.
    const rows = warningRows(data.warnings);
    if (rows.length > 0) {
      const items = rows.map((row) => {
        const fix =
          row.action?.kind === 'keep-one'
            ? btn({ label: 'Keep one first', variant: 'outline', size: 'xs', onClick: () => { const screen = row.action?.kind === 'keep-one' ? row.action.screen : ''; sheet.close(); options.onKeepOne(screen); } }).el
            : row.action?.kind === 'ask-fix'
              ? btn({ label: 'Ask the agent to fix', variant: 'outline', size: 'xs', onClick: () => void askToFixChecks(slug) }).el
              : null;
        return h('li', { class: 'dc-handoff-warning' }, h('span', { class: 'dc-handoff-warning-text' }, row.text), fix);
      });
      form.append(h('section', { class: 'dc-handoff-before', 'aria-labelledby': `${reasonId}-before` }, h('h3', { class: 'oc-sdk-field-label', id: `${reasonId}-before` }, 'Before you hand off'), h('ul', { class: 'dc-handoff-warnings' }, ...items)));
    }
    if (data.browser === 'missing') form.append(h('p', { class: 'dc-handoff-note', 'data-tone': 'info' }, HANDOFF_COPY.noBrowser));

    // B16-1: Only what changed.
    const offer = onlyChangedOffer(data);
    if (offer.offered) {
      const holder = h('div', { class: 'dc-handoff-only' });
      const box = mountCheckbox(holder, {
        label: 'Only what changed',
        description: offer.summary ?? undefined,
        checked: onlyChanged,
        onChange: (on) => {
          onlyChanged = on;
          box.update({ checked: on });
          setPrompt(withOnlyChanged(prompt, sentence, on));
        },
      });
      formScope.own(box);
      form.append(holder);
    }

    // 3. The prompt: editable, counted against the limit; what is in the box is what is sent.
    const areaId = nextId('dc-handoff-prompt');
    const countId = `${areaId}-count`;
    area = h('textarea', { class: 'oc-sdk oc-sdk-input dc-textarea dc-handoff-prompt', id: areaId, rows: options.compact ? 7 : 11, spellcheck: 'false', 'aria-describedby': countId });
    area.value = prompt;
    area.addEventListener('input', () => {
      prompt = area?.value ?? '';
      startError = null;
      paintState();
    });
    counter = h('span', { class: 'dc-handoff-count', id: countId });
    form.append(h('div', { class: 'dc-handoff-field' }, h('div', { class: 'dc-handoff-label-row' }, h('label', { class: 'oc-sdk-field-label', for: areaId }, 'Prompt'), counter), area));
    if (data.last) {
      const project = data.last.projectDirectory ? projectName(data.last.projectDirectory, list) : null;
      const when = relativeTime(data.last.at, Date.now(), locale);
      form.append(h('p', { class: 'dc-handoff-note', title: data.last.projectDirectory ? plainLine(data.last.projectDirectory, 1000) : null }, `Last handed off${project ? ` to ${project}` : ''}${when ? `, ${when}` : ''}.`));
    }
  };

  const setPrompt = (next: string): void => {
    prompt = next;
    if (area && area.value !== next) area.value = next;
    paintState();
  };

  /** The counter, the reason under the button, and the buttons: nothing is rebuilt, so focus stays where it is. */
  const paintState = (): void => {
    const ready = view.state === 'ready';
    const busy = isBusy(slug);
    const count = promptCount(prompt, locale);
    if (counter) {
      counter.textContent = count.label;
      counter.dataset.over = count.over ? 'true' : 'false';
    }
    const blocker = ready ? startBlocker({ projectDirectory: currentProject(), prompt, busy }) : null;
    reason.textContent = blocker ?? '';
    reason.hidden = blocker === null;
    failure.textContent = startError ?? '';
    failure.hidden = startError === null;
    outside.hidden = !ready || told || blocker !== null;
    go.set({ label: starting === 'chat' ? 'Starting…' : 'Start coding chat', loading: starting === 'chat', disabled: !ready || blocker !== null || starting !== null });
    zip.set({ label: starting === 'zip' ? 'Exporting…' : 'Export ZIP', loading: starting === 'zip', disabled: !ready || busy || starting !== null });
    copy.set({ disabled: !ready || prompt.trim() === '' });
    zip.el.hidden = options.phone;
  };

  const start = async (kind: RunMode): Promise<void> => {
    if (starting !== null || view.state !== 'ready') return;
    if (kind === 'chat' && startBlocker({ projectDirectory: currentProject(), prompt, busy: isBusy(slug) }) !== null) return;
    starting = kind;
    startError = null;
    paintState();
    const project = currentProject();
    try {
      await beginHandoff({
        slug,
        title: options.title(),
        mode: kind,
        projectDirectory: project,
        projectName: project === null ? null : projectName(project, knownProjects()),
        prompt,
        onlyChanged,
        hadPrevious: view.data.last !== null,
      });
      if (kind === 'chat' && !told) {
        told = true;
        void host.storage.set(TOLD_KEY, true);
      }
      starting = null;
      mode = 'run';
      paint();
    } catch (error) {
      // Kept as typed: the prompt, the project and the choices stay; the sentence says what to do.
      starting = null;
      startError = errorText(error);
      paintState();
      (kind === 'chat' ? go : zip).el.focus();
    }
  };

  // ---------------------------------------------------------------- the run

  const runEl = h('div', { class: 'dc-handoff-run' });
  const spoken = h('span', { class: 'dc-sr-only', role: 'status' });
  let progress: ProgressHandle | null = null;
  let runKey = '';
  let said: number | null = null;
  scope.add(() => progress?.dispose());

  const actionButton = (action: RunAction, primary: boolean): BtnHandle | null => {
    const run = runOf(slug);
    if (!run) return null;
    const look = { variant: primary ? ('default' as const) : ('outline' as const), ...(primary ? { emphasis: 'primary' as const } : {}) };
    switch (action) {
      case 'cancel':
        return btn({ label: 'Cancel handoff', variant: 'outline', onClick: () => void cancelHandoff(slug).catch((error: unknown) => { startError = `Couldn’t cancel the handoff. ${errorText(error)}`; paint(); }) });
      case 'recheck':
        return btn({ label: 'Check again', variant: 'outline', onClick: () => recheckHandoff(slug) });
      case 'open-chat':
        return run.sessionId ? btn({ label: 'Open chat', icon: 'chat', ...look, onClick: () => void openCodingChat(run.sessionId ?? '') }) : null;
      case 'copy-prompt':
        return btn({ label: 'Copy prompt', icon: 'copy', ...look, onClick: () => void copyPrompt(run.prompt) });
      case 'retry-start':
        return btn({ label: 'Try again', ...look, onClick: () => retryStart(slug) });
      case 'show-folder':
        return run.path ? btn({ label: 'Show in folder', icon: 'folder', ...look, onClick: () => showBundle(run.path ?? '') }) : null;
      case 'hand-off-again':
        return btn({
          label: 'Hand off again',
          ...look,
          onClick: () => {
            mode = 'form';
            dismissRun(slug);
            void load();
          },
        });
      case 'dismiss':
        return btn({
          label: 'Done',
          variant: 'ghost',
          onClick: () => {
            sheet.close();
            dismissRun(slug);
          },
        });
    }
  };

  /** The one action that leads: the result's own way on; Cancel and Done never lead. */
  const PRIMARY: readonly RunAction[] = ['open-chat', 'retry-start', 'hand-off-again', 'copy-prompt', 'show-folder'];

  const paintRun = (): void => {
    const run = runOf(slug);
    if (!run) return;
    const shown = runViewOf(run, options.phone);
    const key = JSON.stringify([run.phase, shown.title, shown.lines, shown.path, shown.actions, shown.progress === null, startError]);
    if (shown.progress !== null && progress && key === runKey) {
      progress.update({ value: Math.round(shown.progress * 100), label: shown.step ?? shown.title });
    } else if (key !== runKey) {
      runKey = key;
      const hadFocus = sheet.el.contains(document.activeElement) && document.activeElement !== sheet.el.querySelector('.dc-sheet-panel');
      progress?.dispose();
      progress = null;
      const bar = shown.progress === null ? null : h('div', { class: 'dc-export-progress' });
      if (bar && shown.progress !== null) progress = mountProgress(bar, { value: Math.round(shown.progress * 100), label: shown.step ?? shown.title });
      runEl.dataset.tone = shown.tone;
      runEl.replaceChildren(
        ...[
        h('p', { class: 'dc-handoff-run-title', 'aria-hidden': 'true' }, shown.title),
        bar,
        shown.lines.length > 0 ? h('ul', { class: 'dc-handoff-run-lines' }, ...shown.lines.map((line) => h('li', null, line))) : null,
        shown.path ? h('code', { class: 'dc-path dc-handoff-path', title: shown.path }, shown.path) : null,
        startError ? h('p', { class: 'dc-form-error', role: 'alert' }, startError) : null,
        ].filter((node): node is HTMLElement => node !== null),
      );
      const primary = shown.actions.find((action) => PRIMARY.includes(action)) ?? null;
      const buttons = shown.actions.map((action) => actionButton(action, action === primary)).filter((one): one is BtnHandle => one !== null);
      const close = shown.active ? btn({ label: 'Close', variant: 'ghost', onClick: () => sheet.close() }) : null;
      // Ghosts first, the leading action last, as in the form.
      const ordered = [...(close ? [close] : []), ...buttons.filter((one) => one.el.dataset.variant === 'ghost'), ...buttons.filter((one) => one.el.dataset.variant !== 'ghost' && one.el.dataset.emphasis !== 'primary'), ...buttons.filter((one) => one.el.dataset.emphasis === 'primary')];
      sheet.foot.replaceChildren(...ordered.map((one) => one.el));
      if (hadFocus || !sheet.el.contains(document.activeElement)) (ordered.at(-1)?.el ?? runEl).focus({ preventScroll: true });
    }
    // Read out at the start, each quarter and the end, never at every step.
    if (progressAnnouncement(said, shown.progress) || shown.progress === null) {
      const words = [shown.title, shown.step ?? '', ...shown.lines.slice(0, 1)].filter((part) => part !== '').join(' ');
      if (spoken.textContent !== words) spoken.textContent = words;
      said = shown.progress;
    }
  };

  // ---------------------------------------------------------------- painting

  const paint = (): void => {
    if (mode === 'run' && runOf(slug)) {
      sheet.setTitle(HANDOFF_COPY.title);
      if (!sheet.body.contains(runEl)) sheet.body.replaceChildren(runEl, spoken);
      sheet.el.dataset.mode = 'run';
      paintRun();
      return;
    }
    runKey = '';
    sheet.el.dataset.mode = 'form';
    progress?.dispose();
    progress = null;
    if (view.state === 'loading') {
      sheet.body.replaceChildren(loadingRow('Reading the design…'));
    } else if (view.state === 'error') {
      sheet.body.replaceChildren(banner({ tone: 'error', title: "Couldn’t read this design for the handoff", body: view.message, action: { label: 'Try again', onClick: () => void load() } }));
    } else if (!sheet.body.contains(form)) {
      sheet.body.replaceChildren(form, reason, failure, outside);
    }
    if (!sheet.foot.contains(go.el)) sheet.foot.replaceChildren(cancel.el, copy.el, zip.el, go.el);
    paintState();
  };

  // A run of this design moving on, and an export of it starting or ending elsewhere (Start goes off while busy).
  scope.add(
    onRun(slug, () => {
      if (!runOf(slug) && mode === 'run') {
        mode = 'form';
        void load();
        return;
      }
      paint();
    }),
  );

  // Busy changes when an export or handoff of this design starts or ends anywhere: Start and the ZIP follow it.
  scope.add(watchExports(slug, () => paintState()));

  paint();
  void load();
  return sheet;
};
