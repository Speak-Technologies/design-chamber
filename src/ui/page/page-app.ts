// The full-screen page app: the library (P1) and one open item (canvas wall P2 / page
// viewer P6, or a later type's own view) as views of one stack. Settings (P5) opens as a side sheet over either.
// Every item opens through one dispatcher (`openDesign`), which asks the type registry for the view (Phase 4 §A.6).

import type { ArtifactTypeId } from '../../shared/artifact-types.ts';
import type { SystemOpenTarget } from '../../shared/api.ts';
import { toast, type ActionContext } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { openSheet } from '../components/kit.ts';
import { keepPlace } from '../components/place-memory.ts';
import { reportNothingOpen, reportReturn, startViewReport } from '../components/view-report.ts';
import { mountSettings, type SettingsHandle } from '../components/settings-view.ts';
import { flows } from '../guest.ts';
import { itemTypeOfSlug, mountItem, resolveItemType, noteSystemOpened, startNew, type ItemView, type NewContext } from '../types/registry.ts';
import { mountSystemsList, type SystemsListHandle } from '../systems/systems-list.ts';
import { mountBuildChipView, type BuildChipViewHandle } from '../systems/build-chip-view.ts';
import { mountSystemPage, type SystemPageHandle } from '../systems/system-page.ts';
import { mountLibrary } from './library-view.ts';

export const mountPage = (root: HTMLElement): void => {
  const app = h('div', { class: 'dc-app', 'data-surface': 'page' });
  root.replaceChildren(app);
  // Always on: the service learns which design is open, so the user's agent can answer "this one" (spec §2.4).
  startViewReport('page');

  let open: { slug: string; handle: ItemView } | null = null;
  /** The design systems list, while it is the view on screen. */
  let systemsView: SystemsListHandle | null = null;
  /** One design system, open from the list (the list stays behind it, hidden, so Back returns to it). */
  let systemPage: { id: string; handle: SystemPageHandle; /** Opened straight from the library (a chip, a tile): Back returns there, not to the systems list. */ fromLibrary: boolean } | null = null;
  /** How a design system build is going, opened by its chip in the chat. */
  let buildView: { ticket: string; handle: BuildChipViewHandle } | null = null;

  /** What the service is told is on screen: the open design, unless a system page, the systems list or a build covers it. */
  const syncView = (): void => {
    if (!open || systemPage || systemsView || buildView) reportNothingOpen();
    else reportReturn(open.slug);
  };

  const closeDesign = (): void => {
    openSeq += 1;
    const slug = open?.slug;
    open?.handle.dispose();
    open = null;
    library.el.hidden = false;
    place.clear();
    if (slug) library.focusCard(slug);
  };

  const showDesign = (slug: string): void => {
    // Said now, not on mount: an open that waits for the list must not lose to the remembered design meanwhile.
    place.giveUp();
    open?.handle.dispose();
    open = null;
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
        if (mine === openSeq) mountDesign(slug, type);
      });
      return;
    }
    mountDesign(slug, known);
  };

  /** Each open bumps this, so an open still waiting for the list gives way to a later one. */
  let openSeq = 0;

  const mountDesign = (slug: string, type: ArtifactTypeId | null): void => {
    const handle = type === null ? undefined : mountItem(type, { slug, surface: 'page', actions, onBack: leaveDesign });
    if (handle === undefined) {
      // An item of a type this build can't open (its card says so too); the library stays as it was.
      open = null;
      library.el.hidden = false;
      syncView();
      toast('info', 'This Design Chamber can’t open that item. Update to open it.');
      return;
    }
    open = { slug, handle };
    place.remember(slug);
    library.el.hidden = true;
    app.append(handle.el);
  };

  /** Back to the library; unsaved tweaks ask first ("Save your tweaks?"), and Keep editing stays here. */
  const leaveDesign = (): void => {
    const current = open;
    if (!current) return;
    void current.handle.beforeLeave().then((leave) => {
      if (leave && open === current) closeDesign();
    });
  };

  const openDesign = (slug: string): void => {
    if (open?.slug === slug) return;
    // Another design replaces the open one: the same question as going back.
    const current = open;
    if (current) {
      void current.handle.beforeLeave().then((leave) => {
        if (leave && open === current) showDesign(slug);
      });
      return;
    }
    leaveSystem(() => showDesign(slug));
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

  // The frame reloads when the extension updates; reopen the design that was open (the user's own choice wins).
  const place = keepPlace({ surface: 'page', isOpen: () => open !== null, open: openDesign });

  const actions: ActionContext = {
    host: app,
    onOpen: openDesign,
    onRemoved: (slug) => {
      if (open?.slug === slug) closeDesign();
    },
    onOpenSystem: (id, target) => {
      const current = open;
      if (!current) {
        // The system already on show only moves to what was asked for, and a Back still waiting for its answer is dropped.
        if (systemPage?.id === id) {
          wanted = null;
          return openSystem(id, target);
        }
        return leaveSystem(() => openSystem(id, target));
      }
      void current.handle.beforeLeave().then((leave) => {
        if (!leave || open !== current) return;
        closeDesign();
        openSystem(id, target);
      });
    },
  };

  const openSettings = (): void => {
    let settings: SettingsHandle | null = null;
    const sheet = openSheet(app, { title: 'Settings', variant: 'side', keep: () => settings?.typing() === true, onClose: () => settings?.dispose() });
    settings = mountSettings(sheet.body);
  };

  const closeBuild = (): void => {
    buildView?.handle.dispose();
    buildView = null;
    library.el.hidden = false;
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
    const handle = mountBuildChipView({ ticket, surface: 'page', actions, onBack: closeBuild, leaveThrough: leaveSystem });
    buildView = { ticket, handle };
    library.el.hidden = true;
    app.append(handle.el);
    handle.focus();
    syncView();
  };
  /** A build chip opened from the chat. An open design with unsaved tweaks asks first, like going back. */
  const openBuild = (ticket: string): void => {
    if (buildView?.ticket === ticket) return;
    const current = open;
    if (!current) return leaveSystem(() => showBuild(ticket));
    void current.handle.beforeLeave().then((leave) => {
      if (!leave || open !== current) return;
      closeDesign();
      showBuild(ticket);
    });
  };

  const closeSystems = (focus: 'button' | 'none' = 'button'): void => {
    systemPage?.handle.dispose();
    systemPage = null;
    systemsView?.dispose();
    systemsView = null;
    library.el.hidden = false;
    syncView();
    if (focus === 'button') library.focusSystems();
  };
  const showSystems = (): void => {
    if (systemsView) return;
    place.giveUp();
    openSeq += 1;
    buildView?.handle.dispose();
    buildView = null;
    systemsView = mountSystemsList({ surface: 'page', actions, onBack: () => closeSystems(), onOpen: (id) => openSystem(id), onShowDesigns: showDesignsOf });
    library.el.hidden = true;
    app.append(systemsView.el);
    systemsView.focus();
    syncView();
  };

  /** A used-by link in the systems list: back to the library, filtered to that system. */
  const showDesignsOf = (id: string): void => {
    closeSystems('none');
    library.filterBySystem(id);
  };

  const closeSystemPage = (): void => {
    const origin = systemPage;
    systemPage?.handle.dispose();
    systemPage = null;
    if (origin?.fromLibrary) {
      closeSystems('none');
      library.focusSystemEntry(origin.id);
      return;
    }
    if (systemsView) {
      systemsView.el.hidden = false;
      systemsView.focus();
    }
  };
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
    const handle = mountSystemPage({ id, surface: 'page', actions, onBack: closeSystemPage, leaveThrough: leaveSystem, backTo: fromLibrary ? 'library' : undefined });
    noteSystemOpened(id);
    systemPage = { id, handle, fromLibrary };
    app.append(handle.el);
    handle.focus();
    if (target !== 'page') handle.showTarget(target);
  };

  const newContext: NewContext = { host: app, surface: 'page', onCreated: openDesign, onSystems: showSystems, onOpenSystem: (id) => actions.onOpenSystem?.(id) };
  const library = mountLibrary({
    actions,
    onOpen: openDesign,
    onSystems: showSystems,
    onSettings: openSettings,
    onNew: (type, prefill) => startNew(type, newContext, prefill),
  });
  app.append(library.el);

  // A system goes through `actions.onOpenSystem`, which closes an open design first (unsaved tweaks ask).
  flows.watchItems(
    (target) => (target.kind === 'open-build' ? openBuild(target.ticket) : target.kind === 'open-system' ? actions.onOpenSystem?.(target.system, target.target) : openDesign(target.slug)),
    (error) => toast('error', `Couldn’t open that design. ${errorText(error)}`),
  );
};
