// Settings (rail R3 and page P5): the designs folder, folders you used before, your agent (what is built in,
// the note in every chat, an older skill copy, and the guide and AGENTS.md lines for agents outside OpenChamber), the browser that makes thumbnails, and the
// opencode.json tip, and whether to watch the agent build. Same content in the rail sheet and the page sheet.

import { mountBadge, mountSelect, mountSwitch } from '@openchamber/sdk/ui';

import { buildAgentsSnippet } from '../../shared/agent/guide.ts';
import type { SettingsResponse } from '../../shared/api.ts';
import { choiceSystemsOf } from '../../shared/systems.ts';
import { client, guestHost, host, store } from '../guest.ts';
import { middlePath } from '../model/format.ts';
import { foldsCaseFor } from '../model/new-model.ts';
import {
  AGENT_SECTION_TEXT,
  AGENT_SECTION_TITLE,
  BUILT_IN_TEXT,
  DEFAULT_NOTE,
  OUTSIDE_TEXT,
  OUTSIDE_TITLE,
  NO_PROJECTS_TEXT,
  SYSTEMS_SECTION_TEXT,
  browserStatus,
  defaultFrom,
  defaultOptions,
  defaultSentence,
  defaultValue,
  designCountLabel,
  duplicateSentences,
  guideSentence,
  instructionsRow,
  isSameRootInput,
  permissionSnippet,
  pinOptions,
  pinsAfter,
  projectRows,
  skillRow,
  validateRootInput,
  type PathSentence,
} from '../model/settings-model.ts';
import { toast } from './actions.ts';
import { currentDevice } from './device.ts';
import { append, createScope, errorText, h } from './dom.ts';
import { textField } from './fields.ts';
import { banner, btn, loadingRow } from './kit.ts';
import { systems as systemsStore, type SystemsState } from './systems-store.ts';
import { foldDetails } from './motion.ts';
import { watchPrefs } from './watch-bar.ts';

/** `typing`: a path has been typed and not yet applied, so closing the sheet would drop it. */
export type SettingsHandle = { typing: () => boolean; dispose: () => void };

/** How long "Saved" and "Copied" stay on their buttons. */
const ACK_MS = 2000;

/** A sentence with its path in code type, shortened in the middle; the full path is the tooltip. `inline` sits beside a badge. */
const sentence = (parts: PathSentence, inline = false): HTMLElement => {
  const path = parts.path === null ? null : h('code', { class: 'dc-path', title: parts.path }, middlePath(parts.path));
  return inline ? h('span', { class: 'dc-muted dc-status-detail' }, parts.before, path, parts.after) : h('p', { class: 'dc-settings-p' }, parts.before, path, parts.after);
};

/** The AGENTS.md lines for this root, or null when the root can't be put in one (the service refuses such roots). */
const agentsSnippetFor = (root: string): string | null => {
  try {
    return buildAgentsSnippet(root);
  } catch {
    return null;
  }
};

const section = (title: string, description: string, ...children: Array<Node | null>): HTMLElement =>
  h('section', { class: 'dc-settings-section' }, h('h3', { class: 'dc-settings-h' }, title), h('p', { class: 'dc-settings-p' }, description), ...children);

export const mountSettings = (container: HTMLElement): SettingsHandle => {
  const scope = createScope();
  const body = h('div', { class: 'dc-settings' });
  // Outside `body` on purpose: the view repaints often, and a live region that is rebuilt is not announced reliably.
  const live = h('p', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite' });
  container.append(body, live);
  let version = '';
  const footText = (): string => (version ? `Design Chamber ${version.startsWith('v') ? version : `v${version}`}` : 'Design Chamber');
  void client.call('GET /health').then(
    (health) => {
      version = health.version;
      // Only the footer changes: a repaint would close a select the user has already opened.
      const foot = body.querySelector('.dc-settings-foot');
      if (foot) foot.textContent = footText();
    },
    () => undefined,
  );

  // Design systems: the host's project list (for the pin rows) and the one-time notices the service sent.
  let projects: Array<{ directory: string; name: string }> | null = null;
  void guestHost.client.listProjects().then(
    (answer) => {
      projects = answer.projects.map((project) => ({ directory: project.directory, name: project.name }));
      paint();
    },
    (error: unknown) => {
      console.warn('Design Chamber: the project list could not be read', error);
      projects = [];
      paint();
    },
  );
  void systemsStore().load();
  // Repaint only when the choices or the row sentences change (each system's name, status and the project it belongs
  // to). The reload after a save moves badges this view doesn't draw, and a repaint would close a select the user has
  // already opened.
  const choicesKey = (state: SystemsState): string => (state.systems === null ? 'loading' : JSON.stringify(choiceSystemsOf(state.systems).map((system) => [system.id, system.name, system.status, system.belongsTo])));
  // Starts at what is already loaded, so the reload this view asks for on open does not repaint when nothing changed.
  let systemChoices = choicesKey(systemsStore().get());
  scope.add(
    systemsStore().subscribe((state) => {
      const next = choicesKey(state);
      if (next === systemChoices) return;
      systemChoices = next;
      paint();
    }),
  );
  const systemNotices: string[] = [];
  let systemError: string | null = null;
  let systemBusy = false;
  /** The select that had focus when a change was saved (its row is rebuilt by the repaint). */
  let systemFocus: string | null = null;

  // Watching the agent build: kept on this computer, not by the service, so it is drawn once and only its switch changes.
  const watch = watchPrefs();
  const watchHost = h('div', { class: 'dc-field', 'data-watch-setting': '' });
  const watchSwitch = mountSwitch(watchHost, {
    label: 'Watch the agent build',
    description: 'A pointer marked Agent goes to each new thing as it appears. When this is off, new work just appears.',
    checked: watch.get().on,
    onChange: (on) => watch.set({ on }),
  });
  scope.add(watch.subscribe((prefs) => watchSwitch.update({ checked: prefs.on })));
  void watch.load();
  const watching = section('While the agent works', 'New work can play step by step after each save.', watchHost);

  // Field state survives repaints (a settings refresh must not wipe what is being typed).
  let rootDraft: string | null = null;
  let rootError: string | null = null;
  let chromeDraft: string | null = null;
  let chromeError: string | null = null;
  let rootBusy = false;
  let rootSaved = false;
  let chromeBusy = false;
  let skillError: string | null = null;
  let skillBusy = false;
  /** The collapsed "outside OpenChamber" part stays as the person left it across repaints. */
  let outsideOpen = false;
  /** Where focus goes after the next repaint, because the control that had it was rebuilt. */
  let skillFocus: 'action' | 'row' | null = null;
  const copied = { permissions: false, agents: false, skill: false };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number): void => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };

  const applyRoot = async (value: string | null, current: SettingsResponse): Promise<void> => {
    if (value !== null) {
      if (isSameRootInput(value, current.root)) return;
      rootError = validateRootInput(value);
      if (rootError !== null) return paint();
    } else if (current.root === current.defaultRoot) return;
    rootBusy = true;
    rootError = null;
    paint();
    try {
      await store.updateSettings({ root: value === null ? null : value.trim() });
      rootDraft = null;
      rootSaved = true;
      later(() => {
        rootSaved = false;
        paint();
      }, ACK_MS);
      await store.refreshDesigns();
      toast('success', 'Designs folder changed. Designs in the earlier folder stay where they were.');
    } catch (error) {
      rootError = errorText(error);
    } finally {
      rootBusy = false;
      paint();
    }
  };

  const saveSystem = async (focus: string, patch: { systemDefault: ReturnType<typeof defaultFrom> } | { systemPins: ReturnType<typeof pinsAfter> }): Promise<void> => {
    systemBusy = true;
    systemError = null;
    systemFocus = focus;
    paint();
    try {
      await store.updateSettings(patch);
      // The Default and Pinned badges come from `GET /systems`, and a settings save sends no change event, so re-read the list.
      void systemsStore().load();
    } catch (error) {
      systemError = `Couldn’t save that. ${errorText(error)}`;
    } finally {
      systemBusy = false;
      paint();
    }
  };

  const switchBack = async (path: string): Promise<void> => {
    try {
      await store.updateSettings({ root: path });
      await store.refreshDesigns();
      toast('success', 'Switched back to that folder.');
    } catch (error) {
      toast('error', `Couldn’t switch back. ${errorText(error)}`);
    }
  };

  const applyChrome = async (value: string | null): Promise<void> => {
    chromeBusy = true;
    chromeError = null;
    paint();
    try {
      const next = await store.updateSettings({ chromePath: value === null ? null : value.trim() });
      if (value !== null && next.chrome.source !== 'setting') chromeError = 'That file isn’t a browser Design Chamber can use. Check the path and try again.';
      else {
        chromeDraft = null;
        toast('success', value === null ? 'Using the detected browser.' : 'That browser works. Thumbnails will use it.');
      }
    } catch (error) {
      chromeError = errorText(error);
    } finally {
      chromeBusy = false;
      paint();
    }
  };

  const copySnippet = async (snippet: string, which: keyof typeof copied): Promise<void> => {
    if (await host.writeClipboard(snippet)) {
      copied[which] = true;
      paint();
      later(() => {
        copied[which] = false;
        paint();
      }, ACK_MS);
    } else toast('error', 'Couldn’t reach the clipboard. Select the text and copy it by hand.');
  };

  // The only way to remove the old copy. The service refuses anything that isn't ours and unedited
  // (409 with a sentence), so there is nothing to confirm here: the built-in skill replaces it.
  const removeOldCopy = async (): Promise<void> => {
    if (skillBusy) return;
    skillBusy = true;
    skillError = null;
    live.textContent = ''; // so a second removal later is announced again, not seen as the same text
    paint();
    try {
      await client.call('DELETE /agent/skill');
      live.textContent = 'Old copy removed.';
      toast('success', 'Old copy removed.');
      await store.loadSettings();
      skillFocus = 'row';
    } catch (error) {
      skillError = errorText(error);
      skillFocus = 'action';
    } finally {
      skillBusy = false;
      paint();
    }
  };

  const paint = (): void => {
    const state = store.getState().settings;
    body.replaceChildren();
    if (state.status === 'idle' || (state.status === 'loading' && !state.data)) {
      body.append(loadingRow('Loading settings…'));
      return;
    }
    if (!state.data) {
      body.append(banner({ tone: 'error', title: 'Settings didn’t load', body: state.error?.message ?? 'The local service didn’t answer.', action: { label: 'Try again', onClick: () => void store.loadSettings() } }));
      return;
    }
    const settings = state.data;

    // Designs folder
    const folderHost = h('div');
    const draft = rootDraft ?? settings.root;
    const unchanged = (value: string): boolean => isSameRootInput(value, settings.root);
    const folderField = textField(folderHost, {
      label: 'Designs folder',
      value: draft,
      mono: true,
      disabled: rootBusy,
      error: rootError ?? undefined,
      helper: settings.rootExists ? 'Existing designs aren’t moved when you change this.' : 'This folder doesn’t exist yet. It is created when you apply.',
      onChange: (next) => {
        rootDraft = next;
        if (rootError !== null) {
          rootError = null;
          folderField.update({ error: undefined });
        }
        rootSaved = false;
        apply.set(applyState(next));
      },
    });
    // Disabled while the field names the current folder: there is nothing to apply, and the title says so.
    const applyState = (value: string): { label: string; icon: 'check' | undefined; disabled: boolean; title: string | undefined } => ({
      label: rootSaved ? 'Saved' : 'Apply folder',
      icon: rootSaved ? 'check' : undefined,
      disabled: rootBusy || unchanged(value),
      title: !rootSaved && unchanged(value) ? 'Change the path above to apply it.' : undefined,
    });
    const apply = btn({ variant: 'default', emphasis: 'primary', loading: rootBusy, ...applyState(draft), onClick: () => void applyRoot(rootDraft ?? settings.root, settings) });
    const reset = btn({ label: 'Use default', variant: 'ghost', disabled: rootBusy || settings.root === settings.defaultRoot, title: settings.defaultRoot, onClick: () => void applyRoot(null, settings) });
    folderHost.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
        event.preventDefault();
        void applyRoot(rootDraft ?? settings.root, settings);
      }
    });
    // On a phone the path names a folder on another machine: say which one, so nobody looks for it on the phone.
    const onComputer = currentDevice().form === 'phone' ? h('p', { class: 'dc-muted dc-settings-where' }, 'This folder is on the computer that runs OpenChamber.') : null;
    const folder = section('Where designs live', 'Your chat agent writes each design as its own folder here.', folderHost, onComputer, h('div', { class: 'dc-row-actions' }, apply.el, reset.el));

    // Design systems: the default for new designs and one row per project.
    const systemsSection = ((): HTMLElement | null => {
      const answer = settings.systems;
      if (answer === undefined) return null;
      for (const note of answer.notices) if (!systemNotices.includes(note)) systemNotices.push(note);
      const list = systemsStore().get().systems ?? [];
      const defaultHost = h('div', { class: 'dc-field', 'data-system-select': 'default' });
      mountSelect(defaultHost, { label: 'Default for new designs', value: defaultValue(answer.default), options: defaultOptions(list), disabled: systemBusy, onChange: (value) => void saveSystem('default', { systemDefault: defaultFrom(value, list) }) });
      defaultHost.append(h('p', { class: 'oc-sdk-field-note' }, DEFAULT_NOTE));
      const defaultNote = defaultSentence(answer.default);
      if (defaultNote !== null) defaultHost.append(h('p', { class: 'oc-sdk-field-note' }, defaultNote));
      const foldsCase = foldsCaseFor(settings.root, typeof navigator === 'undefined' ? '' : navigator.platform);
      const rows = projectRows(projects ?? [], answer.pins, { systems: systemsStore().get().systems, defaultView: answer.default, foldsCase }).map((row) => {
        const selectHost = h('div', { class: 'dc-sys-pin-select', 'data-system-select': `pin:${row.directory}` });
        mountSelect(selectHost, { value: row.value, options: pinOptions(list), disabled: systemBusy, onChange: (value) => void saveSystem(`pin:${row.directory}`, { systemPins: pinsAfter(answer.pins, row.directory, value, list) }) });
        selectHost.querySelector('button, [role="combobox"]')?.setAttribute('aria-label', `Design system for ${row.name}`);
        return h(
          'li',
          { class: 'dc-sys-pin' },
          h('div', { class: 'dc-sys-pin-text' }, h('span', { class: 'dc-sys-pin-name', title: row.directory }, row.name), row.sentence !== null ? h('span', { class: 'oc-sdk-field-note dc-sys-pin-note' }, row.sentence) : null),
          selectHost,
        );
      });
      const projectsBlock =
        projects === null
          ? h('div', { class: 'dc-field' }, loadingRow('Reading your projects'))
          : h('div', { class: 'dc-field' }, h('span', { class: 'oc-sdk-field-label' }, 'Projects'), rows.length > 0 ? h('ul', { class: 'dc-sys-pins' }, ...rows) : h('p', { class: 'dc-muted' }, NO_PROJECTS_TEXT));
      return section(
        'Design systems',
        SYSTEMS_SECTION_TEXT,
        ...systemNotices.map((note) => banner({ tone: 'info', title: note })),
        defaultHost,
        projectsBlock,
        systemError !== null ? h('p', { class: 'dc-form-error', role: 'alert' }, systemError) : null,
      );
    })();

    // Previous folders
    let previous: HTMLElement | null = null;
    if (settings.previousRoots.length > 0) {
      const rows = settings.previousRoots.map((root) => {
        const switchButton = btn({ label: 'Switch back', variant: 'outline', size: 'xs', disabled: !root.exists, title: root.exists ? undefined : 'This folder no longer exists.', onClick: () => void switchBack(root.path) });
        return h(
          'li',
          { class: 'dc-prev' },
          h('div', { class: 'dc-prev-text' }, h('code', { class: 'dc-path', title: root.path }, middlePath(root.path)), h('span', { class: 'dc-muted' }, root.exists ? `${designCountLabel(root.designCount)} remain here` : 'Folder not found')),
          switchButton.el,
        );
      });
      previous = section('Earlier folders', 'Designs in these folders were left in place. Switch back to see them again.', h('ul', { class: 'dc-prev-list' }, ...rows));
    }

    // Your agent (use-the-project spec §2.6): what is built in, whether the note in every chat was kept, an older
    // installed copy of the skill when there is one, and, folded away, what an agent outside OpenChamber needs.
    const builtIn = h('div', { class: 'dc-field', role: 'group', 'aria-label': 'Built in', tabindex: '-1', 'data-agent-built-in': '' }, h('span', { class: 'oc-sdk-field-label' }, 'Built in'), h('p', { class: 'dc-settings-p' }, BUILT_IN_TEXT));

    const note = instructionsRow(settings.agent.instructions);
    const noteBadge = h('span');
    mountBadge(noteBadge, { label: note.badge, tone: note.tone });
    const inEveryChat = h('div', { class: 'dc-field', 'data-agent-note': settings.agent.instructions }, h('span', { class: 'oc-sdk-field-label' }, 'In every chat'), h('div', { class: 'dc-status-line' }, noteBadge, h('span', { class: 'dc-muted dc-status-detail' }, note.detail)));

    const older = skillRow(settings.agent.skill);
    const duplicates = duplicateSentences(settings.agent.skill);
    let olderCopy: HTMLElement | null = null;
    if (older !== null || duplicates.length > 0) {
      olderCopy = h('div', { class: 'dc-field', role: 'group', 'aria-label': 'Older copy', tabindex: '-1', 'data-skill-row': '' }, h('span', { class: 'oc-sdk-field-label' }, 'Older copy'));
      if (older !== null) olderCopy.append(sentence(older.sentence));
      if (older?.control === 'remove-old-copy') {
        const remove = btn({ label: 'Remove old copy', variant: 'outline', size: 'xs', loading: skillBusy, onClick: () => void removeOldCopy() });
        remove.el.dataset.skillAction = '';
        olderCopy.append(h('div', { class: 'dc-row-actions' }, remove.el));
      } else if (older?.control === 'copy-path') {
        const skillPath = settings.agent.skill.path;
        const copyPath = btn({ label: copied.skill ? 'Copied' : 'Copy path', variant: 'outline', size: 'xs', icon: copied.skill ? 'check' : 'copy', onClick: () => void copySnippet(skillPath, 'skill') });
        copyPath.el.setAttribute('aria-label', copied.skill ? 'Copied the path of the older copy' : 'Copy the path of the older copy');
        olderCopy.append(h('div', { class: 'dc-row-actions' }, copyPath.el));
      }
      if (skillError !== null) olderCopy.append(h('p', { class: 'dc-form-error', role: 'alert' }, skillError));
      for (const duplicate of duplicates) {
        const badge = h('span');
        mountBadge(badge, { label: 'Duplicate', tone: 'warning' });
        olderCopy.append(h('div', { class: 'dc-status-line' }, badge, sentence(duplicate, true)));
      }
    }

    const guide = h('div', { class: 'dc-field' }, h('span', { class: 'oc-sdk-field-label' }, 'Guide in your designs folder'), sentence(guideSentence(settings.agent.guide)));
    const agentsSnippet = agentsSnippetFor(settings.root);
    let snippetBlock: HTMLElement | null = null;
    if (agentsSnippet !== null) {
      const copyAgents = btn({ label: copied.agents ? 'Copied' : 'Copy', variant: 'outline', size: 'sm', icon: copied.agents ? 'check' : 'copy', onClick: () => void copySnippet(agentsSnippet, 'agents') });
      copyAgents.el.setAttribute('aria-label', copied.agents ? 'Copied the AGENTS.md lines' : 'Copy the AGENTS.md lines');
      snippetBlock = h(
        'div',
        { class: 'dc-field' },
        h('span', { class: 'oc-sdk-field-label' }, 'Lines for AGENTS.md'),
        h('p', { class: 'dc-settings-p' }, 'Paste this into a project’s AGENTS.md or your global ~/.config/opencode/AGENTS.md.'),
        h('pre', { class: 'dc-code', 'data-wrap': 'true', tabindex: '0', 'aria-label': 'AGENTS.md lines' }, agentsSnippet),
        h('div', { class: 'dc-row-actions' }, copyAgents.el),
      );
    }
    // Native <details>: keyboard and screen reader behaviour for free. Its open state survives a repaint (Copy repaints).
    const outsideBody = h('div', { class: 'dc-more-body' }, h('p', { class: 'dc-settings-p' }, OUTSIDE_TEXT), guide, snippetBlock);
    const outside = h('details', { class: 'dc-more', 'data-agent-outside': '' }, h('summary', { class: 'dc-more-summary' }, OUTSIDE_TITLE), outsideBody);
    foldDetails(outside, outsideBody);
    outside.open = outsideOpen;
    outside.addEventListener('toggle', () => {
      outsideOpen = outside.open;
    });
    const agents = section(AGENT_SECTION_TITLE, AGENT_SECTION_TEXT, builtIn, inEveryChat, olderCopy, outside);

    // Browser
    const status = browserStatus(settings.chrome.path, settings.chrome.source);
    const statusBadge = h('span');
    mountBadge(statusBadge, { label: status.title, tone: status.tone });
    const chromeHost = h('div');
    const chromeField = textField(chromeHost, {
      label: 'Use a different browser',
      value: chromeDraft ?? '',
      mono: true,
      placeholder: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      disabled: chromeBusy,
      error: chromeError ?? undefined,
      helper: 'Optional. Chrome, Edge or Chromium; used only to take thumbnails.',
      onChange: (next) => {
        chromeDraft = next;
        if (chromeError !== null) {
          chromeError = null;
          chromeField.update({ error: undefined });
        }
      },
    });
    const test = btn({ label: 'Test and save', variant: 'outline', loading: chromeBusy, onClick: () => {
      if ((chromeDraft ?? '').trim() === '') {
        chromeError = 'Enter the path of a browser to test.';
        return paint();
      }
      void applyChrome(chromeDraft);
    } });
    const detected = btn({ label: 'Use detected', variant: 'ghost', disabled: chromeBusy || settings.chrome.source !== 'setting', onClick: () => void applyChrome(null) });
    const browser = section(
      'Browser for thumbnails',
      'A headless browser takes the previews. Without one, thumbnails fall back to live previews.',
      h('div', { class: 'dc-status-line' }, statusBadge, h('span', { class: 'dc-muted dc-status-detail' }, status.detail)),
      chromeHost,
      h('div', { class: 'dc-row-actions' }, test.el, detected.el),
    );

    // Permissions
    const snippet = permissionSnippet(settings.root);
    const copy = btn({ label: copied.permissions ? 'Copied' : 'Copy', variant: 'outline', size: 'sm', icon: copied.permissions ? 'check' : 'copy', onClick: () => void copySnippet(snippet, 'permissions') });
    copy.el.setAttribute('aria-label', copied.permissions ? 'Copied the opencode.json snippet' : 'Copy the opencode.json snippet');
    const permissions = section(
      'Let your agent write here',
      'OpenCode asks before your agent writes outside the project. To allow your Designs folder once, add this to opencode.json. Design Chamber never edits that file.',
      h('pre', { class: 'dc-code', tabindex: '0', 'aria-label': 'opencode.json snippet' }, snippet),
      h('div', { class: 'dc-row-actions' }, copy.el),
    );

    append(body, folder, systemsSection, previous, watching, agents, browser, permissions, h('p', { class: 'dc-settings-foot' }, footText()));

    if (systemFocus !== null) {
      body.querySelector<HTMLElement>(`[data-system-select="${CSS.escape(systemFocus)}"] button`)?.focus();
      systemFocus = null;
    }

    // The remove button was rebuilt (and is gone once the copy is): put focus back where the user was.
    if (skillFocus !== null) {
      // The old copy's row is gone once it is removed: focus then goes to the Built in row just above it.
      const target = skillFocus === 'action' ? '[data-skill-action]' : '[data-skill-row]';
      (body.querySelector<HTMLElement>(target) ?? body.querySelector<HTMLElement>('[data-agent-built-in]'))?.focus();
      skillFocus = null;
    }
  };

  // Repaint only when what is drawn changed: other store traffic (the designs list) must not steal focus from a field being
  // typed in, and a reload passing through "loading" with the same settings must not close a select the user has open.
  let seen = '';
  scope.add(
    store.subscribe(() => {
      const state = store.getState().settings;
      const signature = state.data ? JSON.stringify(state.data) : state.status === 'error' ? `error:${state.error?.message ?? ''}` : 'loading';
      if (signature === seen) return;
      seen = signature;
      paint();
    }),
  );
  void store.loadSettings();
  paint();
  return {
    typing: () => {
      const current = store.getState().settings.data?.root;
      return (rootDraft !== null && current !== undefined && !isSameRootInput(rootDraft, current)) || (chromeDraft ?? '').trim() !== '';
    },
    dispose: () => {
      scope.dispose();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      body.remove();
      live.remove();
    },
  };
};
