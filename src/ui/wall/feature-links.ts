// Phase 4 feature mount (seam S9): Link to..., Show links and Play from here (WP-C6 UI; documentation/specs/phase-4-c6-ui-contract.md).
// **Link to…** is on the selection toolbar of a part: a menu of this canvas's screens (a closed list, so the request can only name one of
// them), the part's current link in words, and Remove link; one `goto` edit with one Undo, the service's sentence when it refuses.
// **Show links** (the ⋯ menu) draws a line from each linked part to its screen. **Play from here** (a screen's ⋯ menu) starts Play on that
// screen. Like Edit text, the edit starts only from the user's own press: no frame message reaches a write.

import { phaseOf } from '../../guest/build-activity.ts';
import { targetSelector } from '../../shared/element-target.ts';
import { destinationsOf } from '../../shared/goto-edit.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import { screenFileOf } from '../../shared/design-json.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { currentDevice } from '../components/device.ts';
import { openMenu, type MenuEntry } from '../components/kit.ts';
import { h } from '../components/dom.ts';
import { store } from '../guest.ts';
import { agentIsWorking } from '../model/edit-text-model.ts';
import { lockOf, LOCK_COPY } from '../model/element-locks-model.ts';
import { describeError } from '../model/layers-model.ts';
import { gotoRequest, linkChoices, linkLine, linkOf, linkOff, LINK_COPY, linkTitle, playFromHereOff } from '../model/links-model.ts';
import { HAND_STYLE_NOTICE_MS } from '../model/properties-model.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { undoSlotFor } from './feature-undo.ts';
import { createLinksLayer, type LinksStatus } from './links-layer.ts';
import { readPart } from './part-source.ts';
import { addScreenMenuExtra } from './screen-menu-extras.ts';
import { createSourceReads } from './source-reads.ts';
import type { FeatureMount } from './view-context.ts';
import type { WallPick } from './wall.ts';

/** What the selection toolbar calls. Present only where a part can be linked (a canvas, not a phone). */
export type LinksSeam = {
  /** Open the picker under the toolbar's button for this part. */
  pick: (pick: WallPick, anchor: HTMLElement) => void;
};
const seams = new WeakMap<object, LinksSeam>();
export const linksFor = (wall: object): LinksSeam | undefined => seams.get(wall);

const TOGGLE_ENTRY = 'links-toggle';
const PLAY_ENTRY = 'play-from-here';

export const mount: FeatureMount = (ctx) => {
  const { wall, slug } = ctx;
  const canvas = !ctx.isPage;
  const phone = currentDevice().form === 'phone';
  let disposed = false;

  const undoSlot = undoSlotFor(wall);
  const notice = createEditNotice({
    notices: ctx.notices,
    undo: async (editId) => {
      await store.undoEdit(slug, editId);
    },
    onNoticeUndo: undoSlot.noticeUndo,
    focusWall: () => wall.focus(),
    viewing: () => ctx.viewing() !== null,
    onViewing: ctx.onViewing,
  });
  const agentWorking = (): boolean => {
    const watcher = buildActivityFor(wall);
    return watcher !== undefined && agentIsWorking(phaseOf(watcher.get(), Date.now()));
  };
  const titleOf = (id: string): string => linkTitle(ctx.detail().design.screens.find((screen) => screen.id === id)?.title ?? id, id);

  // ---------------------------------------------------------------- Link to…

  const pick = async (target: WallPick, anchor: HTMLElement): Promise<void> => {
    const screen = target.screen;
    if (screen === null) return;
    const off = linkOff({ canvas, viewing: ctx.viewing() !== null, phone });
    const blockedMenu = (sentence: string): void => {
      openMenu(anchor, [{ id: 'none', label: LINK_COPY.title, disabled: true, explainedBy: 'foot' }], () => undefined, { foot: sentence });
    };
    if (off !== null) {
      blockedMenu(off);
      return;
    }
    anchor.setAttribute('aria-busy', 'true');
    const answer = await readPart(wall, slug, target);
    anchor.removeAttribute('aria-busy');
    if (disposed) return;
    if (!answer.ok) {
      blockedMenu(answer.sentence);
      return;
    }
    const { part } = answer;
    const detail = ctx.detail();
    const screens = detail.design.screens;
    const selector = targetSelector(part.report.target);
    const state = linkOf(destinationsOf(scanHtml(part.source.text), screenFileOf(screen), screens.map((one) => one.id)), selector);
    const locked = lockOf(detail.layout?.layout?.locks?.elements, screen, selector);
    // A locked part, and a link the agent wrote as an href, can't be changed here: the rows say so, with the reason under the list.
    const blocked = locked ? LOCK_COPY.sentence : state.kind === 'href' ? linkLine(state, titleOf) : null;
    const choices = linkChoices(screens, screen, state.kind === 'goto' || state.kind === 'href' ? state.to : null);
    const removable = (state.kind === 'goto' || state.kind === 'gone') && !locked;
    const entries: MenuEntry[] = [
      ...(removable ? [{ id: 'remove', label: LINK_COPY.remove } satisfies MenuEntry, { separator: true } as const] : []),
      ...choices.map(
        (choice): MenuEntry => ({
          id: `to:${choice.id}`,
          label: choice.title,
          ...(choice.current ? { hint: 'linked' } : choice.here ? { hint: LINK_COPY.here } : {}),
          ...(blocked !== null ? { disabled: true, explainedBy: 'foot' as const } : choice.current ? { disabled: true } : {}),
        }),
      ),
    ];
    const send = async (to: string | null): Promise<void> => {
      try {
        const response = await store.applyEdit(slug, gotoRequest({ screen, base: part.source.sha256, target: part.report.target, to }));
        if (disposed) return;
        if (response.edit.undoable) undoSlot.edited(response.edit.id);
        notice.saved(response.edit, HAND_STYLE_NOTICE_MS);
      } catch (error) {
        if (disposed) return;
        notice.failed(to === null ? 'Couldn’t remove the link' : 'Couldn’t add the link', describeError(error).message);
      }
    };
    openMenu(
      anchor,
      entries,
      (id) => {
        if (id === 'remove') void send(null);
        else if (id.startsWith('to:')) void send(id.slice(3));
      },
      { foot: blocked ?? linkLine(state, titleOf), ...(agentWorking() ? { lead: 'The agent is working on this design. It may write over your change.' } : {}) },
    );
  };

  if (canvas && !phone) seams.set(wall, { pick: (target, anchor) => void pick(target, anchor) });

  // ---------------------------------------------------------------- Show links

  const reads = createSourceReads(slug, () => ctx.detail());
  const status = h('p', { class: 'dc-links-status', role: 'status', 'aria-live': 'polite', hidden: true });
  const paintStatus = (next: LinksStatus): void => {
    const text =
      next.kind === 'reading'
        ? LINK_COPY.linksReading
        : next.kind === 'none'
          ? LINK_COPY.noLinks
          : next.kind === 'failed' || (next.kind === 'some' && next.failed > 0)
            ? LINK_COPY.linksFailed
            : next.kind === 'some' && next.capped
              ? `Showing the first ${next.shown.toLocaleString('en-US')} links.`
              : '';
    status.textContent = text;
    status.hidden = text === '';
    status.dataset.tone = next.kind === 'failed' || (next.kind === 'some' && next.failed > 0) ? 'warning' : 'muted';
  };
  const layer = canvas ? createLinksLayer({ wall, detail: () => ctx.detail(), reads, onStatus: paintStatus }) : null;
  if (canvas) ctx.slots.overlay.append(status);

  const offMenu = ctx.menu.register(
    () => (canvas && layer !== null ? [{ id: TOGGLE_ENTRY, label: layer.isOn() ? LINK_COPY.hideLinks : LINK_COPY.showLinks, hint: layer.isOn() ? undefined : LINK_COPY.showLinksHint }] : []),
    (id) => {
      if (id !== TOGGLE_ENTRY || layer === null) return;
      layer.setOn(!layer.isOn());
      wall.focus();
    },
  );
  const offDetail = ctx.onDetail(() => layer?.changed());
  const offWalls = ctx.walls.onChange(() => layer?.changed());
  // A screen the watch playback has just shown (or holds back) changes which links can be drawn.
  const offHeld = ctx.wall.onHeld(() => layer?.changed());

  // ---------------------------------------------------------------- Play from here

  const offScreenMenu = canvas
    ? addScreenMenuExtra(wall, {
        entries: (press) => {
          if (press.part === 'flow' || press.part === 'row') return [];
          const reason = playFromHereOff({ hasFile: ctx.detail().files.screens[press.screenId]?.exists === true, viewing: ctx.viewing() !== null });
          return [{ id: PLAY_ENTRY, label: LINK_COPY.playFromHere, ...(reason === null ? {} : { disabled: true, reason }) }];
        },
        select: (id, press) => {
          if (id === PLAY_ENTRY) ctx.play(press.screenId, press.viewport);
        },
      })
    : () => undefined;

  return () => {
    disposed = true;
    if (seams.get(wall) !== undefined) seams.delete(wall);
    offMenu();
    offDetail();
    offWalls();
    offHeld();
    offScreenMenu();
    layer?.dispose();
    status.remove();
    notice.dispose();
  };
};
