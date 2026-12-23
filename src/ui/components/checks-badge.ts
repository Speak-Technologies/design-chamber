// The Checks badge (documentation/specs/agent-render-and-check.md §9): one pill in the viewer's
// header that says how the design stands (`No issues`, `3 issues`, `Checking`) and opens the
// findings. On the full-screen page the findings hang under the badge in a popover; in the rail
// they take the whole panel as a sheet, like Comments. The findings' sentences come from the
// service; text that came from the design (selectors, snippets) goes in through `textContent`.

import type { ChecksResponse } from '../../shared/api.ts';
import type { CheckFinding } from '../../shared/types.ts';
import { mountSwitch } from '@openchamber/sdk/ui';

import { askAgent, client, feed, host, isServiceError } from '../guest.ts';
import { askRequestToast } from '../model/ask-bar-model.ts';
import { hasFullTools } from '../model/surface-model.ts';
import { RAIL_WORDS_QUERY } from '../model/viewer-menu.ts';
import { badgeOf, panelOf, runResultOf, shouldRefetch, type CheckGroup, type PanelView, type RenderNoun } from '../model/checks-model.ts';
import { theWall, wallWords } from '../model/format.ts';
import { toast } from './actions.ts';
import { currentDevice } from './device.ts';
import { createScope, debounce, errorText, h, nextId } from './dom.ts';
import { banner, btn, openPopover, openSheet } from './kit.ts';
import { icon } from './icons.ts';
import { foldDetails } from './motion.ts';

export type ChecksBadgeOptions = {
  slug: string;
  surface: 'panel' | 'page';
  /** Where the popover or sheet mounts: the app root. */
  host: HTMLElement;
  /** What the check renders, said in the rendering line: a design's artboards (the default) or a data page's pictures. */
  renders?: RenderNoun;
  /** Phase 4 AD-C4: the open wall when the canvas has several. The rendering check is run for it and its button says so; null otherwise. */
  wall?: () => { id: string; name: string } | null;
  /** The newest answer the badge has (null until the first one), each time it has asked: the wall's markers are drawn from it. */
  onChecks?: (response: ChecksResponse | null) => void;
  /** A wall with check markers: the panel's Show on the wall switch. */
  wallSwitch?: { on: () => boolean; set: (on: boolean) => void };
  /** What a note's row offers to do about it: a wall's Use this token. A note has no marker, so this is its only button. `done` closes the list. */
  noteControls?: (finding: CheckFinding, done: () => void) => readonly HTMLElement[];
};

export type ChecksBadgeHandle = {
  el: HTMLElement;
  /** Hidden while an old version is on show: the checks describe the current files only. */
  setHidden: (hidden: boolean) => void;
  /** A data page's refresh is running: no "Ask the agent to fix" until it ends. */
  holdAsk: (held: boolean) => void;
  dispose: () => void;
};

/** Changes come in bursts while the agent writes; ask the service once they settle. */
const REFETCH_MS = 600;
/** A running check ends with a `checks` event; this is the safety net if the feed is down. */
const RUNNING_POLL_MS = 4000;

type PanelHandle = { body: HTMLElement; foot: HTMLElement; update: (view: PanelView) => void; /** True when a button took focus. */ focusFirst: () => boolean };

type GroupNode = { el: HTMLElement; title: HTMLElement; list: HTMLElement; collapsed: boolean; signature: string };

/** Make `parent`'s children exactly `wanted`, in order, moving a node only when it is out of place (a moved node loses focus). */
const syncChildren = (parent: HTMLElement, wanted: readonly Node[]): void => {
  wanted.forEach((node, index) => {
    if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] ?? null);
  });
  while (parent.children.length > wanted.length) parent.lastElementChild?.remove();
};

/** Filled when it is the next step, outline otherwise. The kit's own "default" is a faint tint, so the filled look is ours. */
const setPrimary = (button: HTMLElement, primary: boolean): void => {
  if (primary) {
    button.dataset.emphasis = 'primary';
    button.dataset.variant = 'default';
  } else {
    delete button.dataset.emphasis;
    button.dataset.variant = 'outline';
  }
};

/**
 * The findings, laid out once and repainted in place: every node a person can focus (the group
 * disclosures, the buttons, the retry button) survives a refresh, so a refetch never drops focus
 * out of the dialog, and a group they opened stays open.
 */
const buildPanel = (actions: { ask: () => void; run: () => void; retry: () => void; wallName: () => string | null; note: (finding: CheckFinding) => readonly HTMLElement[] }, wallSwitch: ChecksBadgeOptions['wallSwitch']): PanelHandle => {
  // Groups the person opened stay open, also when a group goes away and comes back.
  const opened = new Set<string>();
  const nodes = new Map<CheckGroup['id'], GroupNode>();

  const summary = h('p', { class: 'dc-checks-summary', id: nextId('dc-checks-summary') });
  // Not a live region: the badge's own region announces when a check starts and ends, once.
  const renderLine = h('p', { class: 'dc-checks-render' });
  const notice = h('div', { class: 'dc-checks-notice' });
  const groups = h('div', { class: 'dc-checks-groups' });
  // Focus lands here when the button a person pressed turns off while it works.
  const body = h('div', { class: 'dc-checks-panel', tabindex: '-1' }, summary, renderLine, notice, groups);
  if (wallSwitch) {
    const holder = h('div', { class: 'dc-checks-wall' });
    const toggle = mountSwitch(holder, {
      label: 'Show on the wall',
      checked: wallSwitch.on(),
      onChange: (on) => {
        wallSwitch.set(on);
        toggle.update({ checked: on });
      },
    });
    body.append(holder);
  }

  const ask = btn({ label: 'Ask the agent to fix', variant: 'default', size: 'sm', icon: 'send', emphasis: 'primary', onClick: actions.ask });
  const run = btn({ label: 'Check rendering', variant: 'outline', size: 'sm', onClick: actions.run });
  // A disabled button gives its reason to a screen reader through the summary beside it, not only a tooltip.
  ask.el.setAttribute('aria-describedby', summary.id);
  const foot = h('div', { class: 'dc-checks-actions' }, ask.el, run.el);
  const next = h('p', { class: 'dc-checks-next' });
  const skeleton = h('div', { class: 'dc-checks-skeleton', 'aria-hidden': 'true' }, h('span', { class: 'dc-checks-skel', 'data-w': 'short' }), h('span', { class: 'dc-checks-skel' }), h('span', { class: 'dc-checks-skel' }), h('span', { class: 'dc-checks-skel', 'data-w': 'mid' }));
  let noticeKey = '';

  const row = (finding: CheckFinding): HTMLElement =>
    h(
      'li',
      { class: 'dc-checks-item', 'data-severity': finding.severity },
      h('p', { class: 'dc-checks-msg' }, finding.message),
      // Design text: shown as text in a code element, whole value on hover, never parsed.
      finding.detail ? h('code', { class: 'dc-path dc-checks-code', title: finding.detail }, finding.detail) : null,
      finding.selector ? h('code', { class: 'dc-path dc-checks-code', 'data-kind': 'selector', title: finding.selector }, finding.selector) : null,
      ...(finding.severity === 'info' ? actions.note(finding) : []),
    );

  const createGroup = (entry: CheckGroup): GroupNode => {
    const list = h('ul', { class: 'dc-checks-list' });
    if (!entry.collapsed) {
      const title = h('h3', { class: 'dc-checks-group-title' });
      return { el: h('section', { class: 'dc-checks-group' }, title, list), title, list, collapsed: false, signature: '' };
    }
    const title = h('summary', { class: 'dc-checks-group-title' });
    const details = h('details', { class: 'dc-checks-group' }, title, list);
    details.open = opened.has(entry.id);
    details.addEventListener('toggle', () => void (details.open ? opened.add(entry.id) : opened.delete(entry.id)));
    foldDetails(details, list);
    return { el: details, title, list, collapsed: true, signature: '' };
  };

  const groupNode = (entry: CheckGroup): HTMLElement => {
    let node = nodes.get(entry.id);
    if (!node || node.collapsed !== entry.collapsed) {
      node = createGroup(entry);
      nodes.set(entry.id, node);
    }
    node.el.dataset.tone = entry.tone;
    node.title.textContent = `${entry.title} · ${entry.items.length}`;
    const signature = JSON.stringify(entry.items.map((item) => [item.message, item.detail, item.selector, item.screen, item.params?.colour, item.params?.fix, item.params?.fixDark]));
    if (signature !== node.signature) {
      node.list.replaceChildren(...entry.items.map(row));
      node.signature = signature;
    }
    return node.el;
  };

  return {
    body,
    foot,
    update: (view) => {
      const hadFocus = document.activeElement;
      body.setAttribute('aria-busy', view.phase === 'loading' ? 'true' : 'false');
      summary.textContent = view.summary;
      summary.hidden = view.summary === '';
      renderLine.hidden = view.renderLine === null;
      renderLine.textContent = view.renderLine?.text ?? '';
      renderLine.dataset.tone = view.renderLine?.tone ?? 'muted';

      // The error banner is rebuilt only when what it says changes, so its Try again button keeps focus.
      const wantedKey = view.error ? `${view.error.title}\n${view.error.message}` : '';
      if (wantedKey !== noticeKey) {
        noticeKey = wantedKey;
        notice.replaceChildren();
        if (view.error) notice.append(banner({ tone: 'error', title: view.error.title, body: view.error.message, action: { label: 'Try again', onClick: actions.retry } }));
      }

      const wanted: Node[] = [];
      if (view.phase === 'loading') wanted.push(skeleton);
      else if (view.phase === 'ready') {
        if (view.nextStep) {
          next.textContent = view.nextStep;
          wanted.push(next);
        }
        const shown = view.groups.map(groupNode);
        wanted.push(...shown);
        for (const id of [...nodes.keys()]) if (!view.groups.some((entry) => entry.id === id)) nodes.delete(id);
      } else nodes.clear();
      syncChildren(groups, wanted);

      foot.hidden = view.phase !== 'ready';
      ask.set({ disabled: view.ask.disabled, title: view.ask.disabled ? 'Nothing to fix' : undefined });
      ask.el.hidden = view.ask.hidden;
      run.el.hidden = !view.run.visible;
      run.set({ label: view.run.label, loading: view.run.busy });
      const wallName = actions.wallName();
      run.el.title = wallName === null ? '' : `Checks the rendering of ${theWall(wallName)}`;
      setPrimary(ask.el, view.primary === 'ask');
      setPrimary(run.el, view.primary === 'run');
      // A button that switched itself off (the check is running) must not take the person's place with it.
      if ((hadFocus === ask.el && (ask.el.disabled || ask.el.hidden)) || (hadFocus === run.el && (run.el.disabled || run.el.hidden))) body.focus({ preventScroll: true });
    },
    focusFirst: () => {
      const target = !ask.el.disabled ? ask.el : !run.el.hidden && !run.el.disabled ? run.el : null;
      target?.focus({ preventScroll: true });
      return target !== null;
    },
  };
};

export const mountChecksBadge = (options: ChecksBadgeOptions): ChecksBadgeHandle => {
  const { slug } = options;
  const compact = options.surface === 'panel';
  // The rail shows the count alone; from 400 px on a computer or tablet there is room for the words.
  const roomy = window.matchMedia(RAIL_WORDS_QUERY);
  const terse = (): boolean => compact && !(hasFullTools(currentDevice().form) && roomy.matches);
  const scope = createScope();

  let response: ChecksResponse | null = null;
  let error: string | null = null;
  /** The person asked for a rendering check; true until the service has answered after it started the job. */
  let requested = false;
  let jobStarted = false;
  let wasBusy = false;
  let disposed = false;
  let token = 0;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;

  // ---- the badge
  // The kit's badge look (tone colours from `data-tone`) on a real button, with a shape beside the words.
  const glyph = h('span', { class: 'dc-checks-glyph', 'aria-hidden': 'true' });
  const ring = h('span', { class: 'oc-sdk-spinner-ring dc-checks-ring', 'aria-hidden': 'true' });
  const label = h('span', { class: 'dc-checks-label' }, 'Checking');
  const button = h('button', { type: 'button', class: 'oc-sdk oc-sdk-badge dc-checks-badge', 'data-compact': compact ? 'true' : 'false', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, glyph, ring, label);
  // The one live region: written only when its sentence changes, so a repaint or a refetch says nothing.
  const live = h('span', { class: 'dc-sr-only', role: 'status', 'aria-live': 'polite' });
  let lastAnnounced = '';
  const el = h('div', { class: 'dc-checks', 'data-surface': options.surface }, button, live);

  const busy = (): boolean => requested || response?.render.state === 'running';
  /**
   * The wall of the rendering check started here (a canvas with several walls checks the open one). The answer does not
   * say which screens it rendered, so the wall is named only while the rendering shown is that run's (its time): a later
   * check of every screen, by the agent's `dc check`, is never put down to a wall.
   */
  let ran: { name: string; at: string | null } | null = null;
  const ranWall = (): string | null => (ran !== null && (busy() || (ran.at !== null && response?.render.at === ran.at)) ? ran.name : null);

  // ---- the findings, in a popover (page) or a sheet (rail)
  let panel: PanelHandle | null = null;
  let closeSurface: ((restoreFocus?: boolean) => void) | null = null;

  let held = false;
  const view = (): PanelView => panelOf(response, error, busy(), Date.now(), host.snapshot()?.locale ?? 'en', options.renders, ranWall(), held);

  const paint = (): void => {
    const next = badgeOf(response, error, busy());
    // The rail has no room for words: the number alone, the sentence in the accessible name and the tooltip.
    button.dataset.compact = String(terse());
    label.textContent = terse() ? (next.count > 0 ? String(next.count) : '') : next.label;
    label.hidden = terse() && next.count === 0;
    if (next.tone === 'neutral') button.removeAttribute('data-tone');
    else button.dataset.tone = next.tone;
    button.setAttribute('aria-label', next.ariaLabel);
    button.title = next.ariaLabel;
    const checking = next.label === 'Checking';
    button.setAttribute('aria-busy', checking ? 'true' : 'false');
    ring.hidden = !checking;
    glyph.replaceChildren();
    if (!checking) {
      // Beside the words a shape only backs up colour; alone in the rail it is the whole message.
      const clean = next.label === 'No issues';
      const mark = next.tone === 'success' || (terse() && clean) ? icon('check', 12) : next.tone === 'error' || next.tone === 'warning' || (terse() && next.label === 'Checks') ? icon('alert', 12) : null;
      if (mark) glyph.append(mark);
    }
    glyph.hidden = glyph.childElementCount === 0;
    panel?.update(view());
  };

  const announce = (text: string): void => {
    if (text === lastAnnounced) return;
    lastAnnounced = text;
    live.textContent = text;
  };

  const poll = (): void => {
    clearTimeout(pollTimer);
    if (disposed || !busy()) return;
    pollTimer = setTimeout(() => void load(), RUNNING_POLL_MS);
  };

  const load = async (): Promise<void> => {
    token += 1;
    const mine = token;
    try {
      const answer = await client.call('GET /designs/:slug/checks', { params: { slug } });
      if (disposed || mine !== token) return;
      response = answer;
      error = null;
      // The service has started our job once it answers "running" or has finished it: either way its word is the truth now.
      if (requested && jobStarted && answer.render.state !== 'running') {
        requested = false;
        jobStarted = false;
      }
    } catch (failure) {
      if (disposed || mine !== token) return;
      // The last good answer stays on screen; the panel says the refresh failed.
      error = errorText(failure);
      if (requested && jobStarted) {
        requested = false;
        jobStarted = false;
      }
    }
    const nowBusy = busy();
    if (ran !== null && ran.at === null && !nowBusy && response !== null) ran.at = response.render.at;
    if (wasBusy && !nowBusy && response && error === null) announce(runResultOf(response, ranWall()));
    wasBusy = nowBusy;
    paint();
    options.onChecks?.(response);
    poll();
  };

  const refetchSoon = debounce(() => {
    if (!disposed) void load();
  }, REFETCH_MS);

  scope.add(
    feed.subscribe((batch) => {
      if (shouldRefetch(batch, slug)) refetchSoon();
    }),
  );
  scope.add(() => clearTimeout(pollTimer));
  if (compact) {
    roomy.addEventListener('change', paint);
    scope.add(() => roomy.removeEventListener('change', paint));
  }

  // ---- actions
  let asking = false;
  const askToFix = async (): Promise<void> => {
    if (asking) return;
    asking = true;
    try {
      const said = askRequestToast(await askAgent(slug, 'checks'));
      if (said !== null) toast('success', said);
      closeSurface?.(false);
    } catch (failure) {
      // The panel stays open so nothing is lost; a 422 means the issues went away in the meantime.
      toast('error', `Couldn’t ask the agent. ${errorText(failure)}`);
      if (isServiceError(failure, 'invalid')) void load();
    } finally {
      asking = false;
    }
  };

  const checkRendering = async (): Promise<void> => {
    if (busy()) return;
    requested = true;
    jobStarted = false;
    wasBusy = true;
    paint();
    const wallNow = options.wall?.() ?? null;
    ran = wallNow === null ? null : { name: wallNow.name, at: null };
    announce(wallNow === null ? 'Checking the rendering…' : `Checking the rendering of ${theWall(wallNow.name)}…`);
    try {
      await client.call('POST /designs/:slug/checks/run', { params: { slug }, body: wallNow === null ? {} : { wall: wallNow.id } });
      jobStarted = true;
    } catch (failure) {
      requested = false;
      ran = null;
      wasBusy = false;
      lastAnnounced = '';
      live.textContent = '';
      toast('error', `Couldn’t check the rendering. ${errorText(failure)}`);
      paint();
      void load();
      return;
    }
    await load();
  };

  // ---- open and close
  const open = (): void => {
    if (closeSurface) return;
    const handle = buildPanel({ ask: () => void askToFix(), run: () => void checkRendering(), retry: () => void load(), wallName: () => options.wall?.()?.name ?? null, note: (finding) => options.noteControls?.(finding, () => closeSurface?.(false)) ?? [] }, options.wallSwitch);
    let popoverEl: HTMLElement | null = null;
    const release = (): void => {
      closeSurface = null;
      panel = null;
      button.setAttribute('aria-expanded', 'false');
    };
    // With several walls the header names the open one, the wall Check rendering is for (seen on touch too, unlike its tooltip).
    const wallNow = options.wall?.() ?? null;
    const title = wallNow === null ? 'Checks' : `Checks · ${wallWords(wallNow.name)}`;
    if (compact) {
      const sheet = openSheet(options.host, { title, variant: 'full', onClose: release });
      sheet.body.append(handle.body);
      sheet.foot.append(handle.foot);
      closeSurface = () => sheet.close();
    } else {
      const popover = openPopover(options.host, button, { title, onClose: release });
      popover.body.append(handle.body);
      popover.foot.append(handle.foot);
      closeSurface = (restoreFocus) => popover.close(restoreFocus);
      popoverEl = popover.el;
    }
    panel = handle;
    button.setAttribute('aria-expanded', 'true');
    paint();
    // openSheet focuses on a microtask of its own; this one runs after it.
    // With nothing to press yet (still loading) focus goes to the dialog itself, so Escape and Tab behave.
    queueMicrotask(() => void (handle.focusFirst() || popoverEl?.focus({ preventScroll: true })));
    // Opening is the moment to be current, whatever the feed has or has not said.
    void load();
  };

  button.addEventListener('click', () => {
    if (closeSurface) closeSurface();
    else open();
  });

  paint();
  void load();

  return {
    el,
    setHidden: (next) => {
      el.hidden = next;
      if (next) closeSurface?.(false);
    },
    holdAsk: (next) => {
      if (held === next) return;
      held = next;
      paint();
    },
    dispose: () => {
      disposed = true;
      closeSurface?.(false);
      scope.dispose();
      el.remove();
    },
  };
};
