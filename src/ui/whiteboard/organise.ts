// The organising parts of the whiteboard, put together (WP-W5): arrange (align, distribute, tidy), the minimap, find
// and replace, item links and nested pages. The board editor mounts this once with its `OrganiseHost` and calls
// `update` when the board, page or selection changed, `follow` when the camera moved and `key` for the keys the parts
// own. Each part is a mount function in its own file; adding one here is one import and one line in `parts`.

import type { BoardItem } from '../../shared/board/schema.ts';
import type { ExtraControl } from './chrome/port.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';

export type Organise = {
  /** The buttons the parts add to the selected item's toolbar. */
  controls: (items: readonly BoardItem[]) => ExtraControl[];
  /** A key one part owns: true when used. */
  key: (event: KeyboardEvent) => boolean;
  update: () => void;
  follow: () => void;
  dispose: () => void;
};

export const mountOrganise = (host: OrganiseHost): Organise => {
  const parts: OrganisePart[] = [
    // <parts>
  ];
  void host;
  return {
    controls: (items) => parts.flatMap((part) => part.controls?.(items) ?? []),
    key: (event) => parts.some((part) => part.key?.(event) === true),
    update: () => {
      for (const part of parts) part.update();
    },
    follow: () => {
      for (const part of parts) part.follow?.();
    },
    dispose: () => {
      for (const part of parts) part.dispose();
    },
  };
};
