// Phase 4 feature mount: link cards (documentation/features/free-canvas.md "Link cards"). The notes layer holds the cards; this
// file gives them the view's way of opening a design, and the Add menu its "Add link card…" entry with a picker of the other
// pages and canvases in this designs folder. The rail and a phone show cards and open them; they are added on the full-screen
// page, like notes.

import { mountSearchField } from '@openchamber/sdk/ui';

import type { DesignListResponse } from '../../shared/api.ts';
import type { DesignSummary } from '../../shared/types.ts';
import { errorText, h } from '../components/dom.ts';
import { bannerWithActions, btn, loadingRow, openSheet, type SheetHandle } from '../components/kit.ts';
import { mountThumb, type ThumbHandle } from '../components/thumb.ts';
import { client } from '../guest.ts';
import { KIND_LABEL, LINK_COPY, pickableDesigns } from '../model/link-card-model.ts';
import type { Point } from '../model/wall-model.ts';
import type { FeatureMount } from './view-context.ts';

export const mount: FeatureMount = (ctx) => {
  const notes = ctx.wall.notes;
  if (ctx.isPage || notes === null) return () => undefined;
  notes.links.setOpener((slug) => ctx.actions.onOpen(slug));
  if (!notes.editable) return () => undefined;

  let sheet: SheetHandle | null = null;

  const pick = (at?: Point): void => {
    sheet?.close();
    let list: DesignListResponse | null = null;
    let query = '';
    let closed = false;
    /** One row per design, made when it first matches, so typing in the search does not load its picture again. */
    const rows = new Map<string, { el: HTMLElement; thumb: ThumbHandle }>();
    const opened = openSheet(ctx.actions.host, {
      title: LINK_COPY.picker,
      subtitle: LINK_COPY.pickerHint,
      variant: 'dialog',
      onClose: () => {
        closed = true;
        for (const row of rows.values()) row.thumb.dispose();
        rows.clear();
        sheet = null;
      },
    });
    sheet = opened;
    const searchHost = h('div', { class: 'dc-search' });
    const search = mountSearchField(searchHost, {
      value: '',
      placeholder: LINK_COPY.search,
      label: LINK_COPY.search,
      onChange: (value) => {
        query = value;
        search.update({ value });
        paint();
      },
    });
    const results = h('div', { class: 'dc-linkpick' });
    opened.body.append(searchHost, results);

    const rowOf = (design: DesignSummary): HTMLElement => {
      const known = rows.get(design.slug);
      if (known !== undefined) return known.el;
      const thumb = mountThumb(design);
      const button = h(
        'button',
        { type: 'button', class: 'oc-sdk dc-linkpick-row' },
        thumb.el,
        h('span', { class: 'dc-linkpick-text' }, h('span', { class: 'dc-linkpick-title' }, design.title), h('span', { class: 'dc-linkpick-kind' }, KIND_LABEL[design.kind])),
      );
      button.addEventListener('click', () => {
        // Closed first: focus goes back where it was, then on to the new card.
        opened.close();
        notes.addLink(design, at);
      });
      const el = h('li', null, button);
      rows.set(design.slug, { el, thumb });
      return el;
    };

    const say = (text: string): HTMLElement => h('p', { class: 'dc-linkpick-say', role: 'status' }, text);
    const paint = (): void => {
      if (list === null) return;
      const none = pickableDesigns(list, ctx.slug, '').length === 0;
      searchHost.hidden = none;
      const shown = pickableDesigns(list, ctx.slug, query);
      if (none) results.replaceChildren(say(LINK_COPY.empty));
      else if (shown.length === 0) results.replaceChildren(say(LINK_COPY.noMatch));
      else results.replaceChildren(h('ul', { class: 'dc-linkpick-list' }, ...shown.map(rowOf)));
    };

    const load = (): void => {
      results.replaceChildren(loadingRow(LINK_COPY.loading));
      client.call('GET /designs', { query: {} }).then(
        (answer) => {
          if (closed) return;
          list = answer;
          paint();
        },
        (error: unknown) => {
          if (closed) return;
          results.replaceChildren(h('div', { class: 'dc-banner' }, ...bannerWithActions('error', LINK_COPY.listFailed, [errorText(error)], [btn({ label: LINK_COPY.retry, variant: 'outline', size: 'xs', onClick: load }).el])));
        },
      );
    };
    load();
  };

  notes.setLinkPicker(pick);
  return () => {
    sheet?.close();
    notes.setLinkPicker(null);
  };
};
