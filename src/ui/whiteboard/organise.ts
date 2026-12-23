// The organising parts of the whiteboard, put together (WP-W5): arrange (align, distribute, tidy), the minimap, find
// and replace, item links and nested pages. The board editor mounts this once with its `OrganiseHost` and calls
// `update` when the board, page or selection changed, `follow` when the camera moved and `key` for the keys the parts
// own. Each part is a mount function in its own file; adding one here is one import and one line in `parts`.

import type { BoardItem } from '../../shared/board/schema.ts';
import { mountArrange } from './arrange.ts';
import { mountLayers } from './layers.ts';
import { mountMinimap } from './minimap.ts';
import { mountGaps } from './gaps.ts';
import { mountOrder } from './order.ts';
import type { TypedName } from './chrome/page-model.ts';
import type { ExtraControl } from './chrome/port.ts';
import { mountFind } from './find-bar.ts';
import { mountLinks } from './link-editor.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';
import { mountPages } from './pages-bar.ts';

export type Organise = {
  /** The buttons the parts add to the selected item's toolbar. */
  controls: (items: readonly BoardItem[]) => ExtraControl[];
  /** A key one part owns: true when used. */
  key: (event: KeyboardEvent) => boolean;
  /** The page name being typed in the Pages panel, if any. */
  typedName: () => TypedName | null;
  /** The Pages button and breadcrumb: the editor puts them beside the page strip (`chrome.setPagesEl`). */
  pagesEl: HTMLElement | null;
  update: () => void;
  follow: () => void;
  /** The editor needs the room a part's panel takes. */
  closePanels: () => void;
  dispose: () => void;
};

export const mountOrganise = (host: OrganiseHost): Organise => {
  const pages = mountPages(host);
  const layers = mountLayers(host);
  // Beside Pages: both are about what is on the board and where.
  pages.el.querySelector('.dc-pg-trigger')?.after(layers.el);
  const parts: OrganisePart[] = [
    // <parts>
    pages,
    layers,
    mountLinks(host),
    mountArrange(host),
    mountOrder(host),
    mountMinimap(host),
    mountGaps(host),
    mountFind(host),
  ];
  void host;
  return {
    controls: (items) => parts.flatMap((part) => part.controls?.(items) ?? []),
    key: (event) => parts.some((part) => part.key?.(event) === true),
    typedName: () => pages.typedName(),
    pagesEl: pages.el,
    update: () => {
      for (const part of parts) part.update();
    },
    follow: () => {
      for (const part of parts) part.follow?.();
    },
    closePanels: () => layers.close(),
    dispose: () => {
      for (const part of parts) part.dispose();
    },
  };
};
