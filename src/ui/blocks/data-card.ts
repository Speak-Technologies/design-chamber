// The DataCard chat block (documentation/specs/phase-4-data-technical.md AD-D18, BD-4). PLACEHOLDER from the
// T0-7 interface step: it only says what the block is, so the manifest slot, the shared block frame and the build
// are in place. WP-D7's UI builder replaces this file with the real card (the part's picture, title, age and Open).

import { notice, type BlockView } from './block-view.ts';

export const mountDataCard = (root: HTMLElement): BlockView => {
  root.replaceChildren(notice({ icon: 'chart', text: 'Data card' }));
  return { update: () => undefined, dispose: () => root.replaceChildren() };
};
