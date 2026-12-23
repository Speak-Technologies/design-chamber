// The rail panel app (320–480 px): the list (R1), the compact viewer (R2) and settings (R3) as
// views of one stack, plus the New dialog. Chat links ("Open as page", a chip click) open
// the viewer here, because an extension cannot open the full-screen page from code.
// On a phone the full-screen page is this app too (`phone-page`, documentation/specs/native-extras.md
// §2.2): the layout is already built for 320 to 480 px. It reports and remembers as the page, shows no
// footer hint and no first-run tip, and leaves open requests to the panel tab, which takes them.
// Every item opens through one dispatcher (`openViewer`), which asks the type registry for the view (Phase 4 §A.6).

import type { ArtifactTypeId } from '../../shared/artifact-types.ts';
import type { SystemOpenTarget } from '../../shared/api.ts';
import { toast, type ActionContext } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { openSheet } from '../components/kit.ts';
import { keepPlace } from '../components/place-memory.ts';
import { reportNothingOpen, reportReturn, startViewReport } from '../components/view-report.ts';
import { mountSettings, type SettingsHandle } from '../components/settings-view.ts';
import { feed, flows } from '../guest.ts';
import type { DeviceHelp } from '../model/device-model.ts';
import { itemTypeOfSlug, mountItem, resolveItemType, noteSystemOpened, startNew, type ItemView, type NewContext } from '../types/registry.ts';
import { mountSystemsList, type SystemsListHandle } from '../systems/systems-list.ts';
import { mountBuildChipView, type BuildChipViewHandle } from '../systems/build-chip-view.ts';
import { mountSystemPage, type SystemPageHandle } from '../systems/system-page.ts';
import { mountListView } from './list-view.ts';

export type RailOptions = {
  /** `panel`: the rail (or the phone's workspace drawer tab). `phone-page`: the full-screen page on a phone. */
  variant: 'panel' | 'phone-page';
  /** Where the full-screen page is, in this device's words (`openHelp`). */
  help: DeviceHelp;
};

export const mountRail = (root: HTMLElement, rail: RailOptions): void => {
  const phonePage = rail.variant === 'phone-page';
  /** The surface the host opened: what the service is told is on screen, and the place-memory key. */
  const surface = phonePage ? 'page' : 'panel';
  // `data-surface` stays `panel`: it picks the compact layout in styles.css. `data-variant` adds the phone page's insets.
  const app = h('div', { class: 'dc-app', 'data-surface': 'panel', 'data-variant': rail.variant });
  root.replaceChildren(app);
  // Always on: the service learns which design is open, so the user's agent can answer "this one" (spec §2.4).
  startViewReport(surface);
  // The phone page is already full screen, so it points nowhere.
  const hint = phonePage ? null : rail.help.fullScreenHint;

  let viewer: { slug: string; handle: ItemView } | null = null;
  /** The design systems list, while it is the view on screen. */
  let systemsView: SystemsListHandle | null = null;
  /** One design system, open from the list (the list stays behind it, hidden, so Back returns to it). */
  let systemPage: { id: string; handle: SystemPageHandle; /** Opened straight from the library (a chip, a tile): Back returns there, not to the systems list. */ fromLibrary: boolean } | null = null;
  /** How a design system build is going, opened by its chip in the chat. */
  let buildView: { ticket: string; handle: BuildChipViewHandle } | null = null;

  /** What the service is told is on screen: the open design, unless a system page, the systems list or a build covers it. */
  const syncView = (): void => {
    if (!viewer || systemPage || systemsView || buildView) reportNothingOpen();
    else reportReturn(viewer.slug);
  };

  const closeViewer = (): void => {
    openSeq += 1;
    const slug = viewer?.slug;
    viewer?.handle.dispose();
    viewer = null;
    list.el.hidden = false;
    place.clear();
    if (slug) list.focusRow(slug);
  };

  const showViewer = (slug: string, options: { startIn?: 'view' | 'comment' | 'present' }): void => {
    // Said now, not on mount: an open that waits for the list must not lose to the remembered design meanwhile.
    place.giveUp();
    viewer?.handle.dispose();
    viewer = null;
    // A chip click or an open request lands here while the systems list is up: it gives way to the design.
    systemPage?.handle.dispose();
    systemPage = null;
    systemsView?.dispose();
    systemsView = null;
    buildView?.handle.dispose();
    buildView = null;
    openSeq += 1;
    const known = itemTypeOfSlug(slug);
    if (known === undefined) {
      // The list doesn't hold it yet: read it again and open the item as what it is, unless another open came first.
      const mine = openSeq;
      void resolveItemType(slug).then((type) => {
        if (mine === openSeq) mountViewer(slug, type, options);
      });
      return;
    }
    mountViewer(slug, known, options);
  };

  /** Each open bumps this, so an open still waiting for the list gives way to a later one. */
  let openSeq = 0;

  const mountViewer = (slug: string, type: ArtifactTypeId | null, options: { startIn?: 'view' | 'comment' | 'present' }): void => {
    const handle = type === null ? undefined : mountItem(type, { slug, surface: 'panel', actions, onBack: leaveViewer, ...(options.startIn ? { startIn: options.startIn } : {}), hint });
    if (handle === undefined) {
      // An item of a type this build can't open (its row says so too); the list stays as it was.
      viewer = null;
      list.el.hidden = false;
      syncView();
      toast('info', 'This Design Chamber can’t open that item. Update to open it.');
      return;
    }
    viewer = { slug, handle };
    place.remember(slug);
    list.el.hidden = true;
    app.append(handle.el);
  };

  /** Back to the list; unsaved tweaks ask first ("Save your tweaks?"), and Keep editing stays here. */
  const leaveViewer = (): void => {
    const current = viewer;
    if (!current) return;
    void current.handle.beforeLeave().then((leave) => {
      if (leave && viewer === current) closeViewer();
    });
  };

  /**
   * `startIn: 'comment'` or `'present'` comes with an open request (Work Status, a chat block); it also reaches a design
   * that is already open.
   */
  const openViewer = (slug: string, options: { startIn?: 'view' | 'comment' | 'present' } = {}): void => {
    if (viewer?.slug === slug) {
      if (options.startIn === 'comment') viewer.handle.startComment?.();
      else if (options.startIn === 'present') viewer.handle.startPresent?.();
      return;
    }
    // Another design replaces the open one: the same question as going back.
    const current = viewer;
    if (current) {
      void current.handle.beforeLeave().then((leave) => {
        if (leave && viewer === current) showViewer(slug, options);
      });
      return;
    }
    leaveSystem(() => showViewer(slug, options));
  };

  /** A system page with unsaved values (on its own, or in a build chip) asks before anything takes its place. Only the latest request goes on. */
  let wanted: (() => void) | null = null;
  const leaveSystem = (go: () => void): void => {
    const current = systemPage ?? buildView;
    if (!current) return go();
    wanted = go;
    void current.handle.beforeLeave().then((leave) => {
      if (leave && wanted === go && (systemPage ?? buildView) === current) go();
    });
  };

  // The frame reloads when the extension updates; reopen the design that was open (an open request or the user's own choice wins).
  const place = keepPlace({ surface, isOpen: () => viewer !== null, open: (slug) => openViewer(slug) });

  const actions: ActionContext = {
    host: app,
    onOpen: openViewer,
    onRemoved: (slug) => {
      if (viewer?.slug === slug) closeViewer();
    },
    onOpenSystem: (id, target) => {
      const current = viewer;
      if (!current) {
        // The system already on show only moves to what was asked for, and a Back still waiting for its answer is dropped.
        if (systemPage?.id === id) {
          wanted = null;
          return openSystem(id, target);
        }
        return leaveSystem(() => openSystem(id, target));
      }
      void current.handle.beforeLeave().then((leave) => {
        if (!leave || viewer !== current) return;
        closeViewer();
        openSystem(id, target);
      });
    },
  };

  const openSettings = (): void => {
    let settings: SettingsHandle | null = null;
    const sheet = openSheet(app, { title: 'Settings', variant: 'full', onClose: () => settings?.dispose() });
    settings = mountSettings(sheet.body);
  };

  const closeBuild = (): void => {
    buildView?.handle.dispose();
    buildView = null;
    list.el.hidden = false;
    syncView();
  };
  const showBuild = (ticket: string): void => {
    place.giveUp();
    openSeq += 1;
    systemPage?.handle.dispose();
    systemPage = null;
    systemsView?.dispose();
    systemsView = null;
    buildView?.handle.dispose();
    const handle = mountBuildChipView({ ticket, surface: 'panel', actions, onBack: closeBuild, leaveThrough: leaveSystem });
    buildView = { ticket, handle };
    list.el.hidden = true;
    app.append(handle.el);
    handle.focus();
    syncView();
  };
  /** A build chip opened from the chat. An open design with unsaved tweaks asks first, like going back. */
  const openBuild = (ticket: string): void => {
    if (buildView?.ticket === ticket) return;
    const current = viewer;
    if (!current) return leaveSystem(() => showBuild(ticket));
    void current.handle.beforeLeave().then((leave) => {
      if (!leave || viewer !== current) return;
      closeViewer();
      showBuild(ticket);
    });
  };

  const closeSystems = (focus: 'button' | 'none' = 'button'): void => {
    systemPage?.handle.dispose();
    systemPage = null;
    systemsView?.dispose();
    systemsView = null;
    list.el.hidden = false;
    syncView();
    if (focus === 'button') list.focusSystems();
  };
  const showSystems = (): void => {
    if (systemsView) return;
    place.giveUp();
    openSeq += 1;
    buildView?.handle.dispose();
    buildView = null;
    systemsView = mountSystemsList({ surface: 'panel', actions, onBack: () => closeSystems(), onOpen: (id) => openSystem(id), onShowDesigns: showDesignsOf });
    list.el.hidden = true;
    app.append(systemsView.el);
    systemsView.focus();
    syncView();
  };

  /** A used-by link in the systems list: back to the library, filtered to that system. */
  const showDesignsOf = (id: string): void => {
    closeSystems('none');
    list.filterBySystem(id);
  };

  const closeSystemPage = (): void => {
    const origin = systemPage;
    systemPage?.handle.dispose();
    systemPage = null;
    if (origin?.fromLibrary) {
      closeSystems('none');
      list.focusSystemEntry(origin.id);
      return;
    }
    if (systemsView) {
      systemsView.el.hidden = false;
      systemsView.focus();
    }
  };
  /** The system's page; `board` and `preview` also bring the board or the living page's preview forward. */
  const openSystem = (id: string, target: SystemOpenTarget = 'page'): void => {
    if (systemPage?.id === id) {
      if (target !== 'page') systemPage.handle.showTarget(target);
      return;
    }
    systemPage?.handle.dispose();
    systemPage = null;
    const fromLibrary = systemsView === null;
    if (!systemsView) showSystems();
    if (!systemsView) return;
    systemsView.el.hidden = true;
    const handle = mountSystemPage({ id, surface: 'panel', actions, onBack: closeSystemPage, leaveThrough: leaveSystem, backTo: fromLibrary ? 'library' : undefined });
    noteSystemOpened(id);
    systemPage = { id, handle, fromLibrary };
    app.append(handle.el);
    handle.focus();
    if (target !== 'page') handle.showTarget(target);
  };

  const newContext: NewContext = { host: app, surface: 'panel', onCreated: (slug) => openViewer(slug), onSystems: showSystems, onOpenSystem: (id) => actions.onOpenSystem?.(id) };
  const list = mountListView({
    actions,
    onOpen: openViewer,
    onSystems: showSystems,
    onSettings: openSettings,
    onNew: (type) => startNew(type, newContext),
    firstRunTip: phonePage ? null : rail.help.firstRunTip,
  });
  app.append(list.el);

  // A chip click or "Open as page" opens the viewer here. A system goes through `actions.onOpenSystem`, which closes an
  // open design first (unsaved tweaks ask), so the two are never in the window together.
  flows.watchItems(
    (target) => (target.kind === 'open-build' ? openBuild(target.ticket) : target.kind === 'open-system' ? actions.onOpenSystem?.(target.system, target.target) : openViewer(target.slug)),
    (error) => toast('error', `Couldn’t open that design. ${errorText(error)}`),
  );
  // "Open as page" (background frame), a Work Status row or a chat block leaves a design for us to open.
  // A system request opens the system page, then jumps to its board or the living page preview when it asked for one.
  // Only the panel takes them: on a phone the drawer tab is opened for the request, and the page must not take it first.
  if (phonePage) return;
  flows.watchOpenRequests(
    (listener) => feed.subscribe(listener),
    // `present` (Phase 3 B15-1) opens the design and starts Present on the rail.
    (target) => openViewer(target.slug, { startIn: target.intent ?? 'view' }),
    (target) => actions.onOpenSystem?.(target.system, target.target),
  );
};
