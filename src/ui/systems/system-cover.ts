// The cover at the top of the design system page's panel (Phase 4 S5): the logo, the name, one line about the system, its
// plate colours and when it last changed. Drawn from `detail.cover` (`cover-model.ts`), never from agent markup: the logo is
// an `<img>` of a picture data URL the board already carried, the plates are painted through the style object after the
// colour was checked, and every word reaches the screen through `textContent`. A logo that is missing, isn't a picture or
// couldn't be drawn leaves the system's own mark in its place.

import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { COVER_LABEL, type CoverView } from '../model/cover-model.ts';
import { checkValue } from '../model/system-edit-model.ts';

export const renderCover = (view: CoverView, compact: boolean): HTMLElement => {
  const mark = h('span', { class: 'dc-cover-mark', 'data-empty': view.logo === null ? 'true' : 'false', 'aria-hidden': 'true' });
  if (view.logo === null) mark.append(icon('system', compact ? 20 : 26));
  else mark.append(h('img', { class: 'dc-cover-logo', alt: '', draggable: 'false', src: view.logo }));
  const plates = h('ul', { class: 'dc-cover-plates', 'aria-label': 'Colours' });
  for (const plate of view.plates) {
    const swatch = h('span', { class: 'dc-cover-swatch', 'aria-hidden': 'true' });
    if (checkValue('colours', null, plate.value).ok) swatch.style.setProperty('background-color', plate.value);
    plates.append(h('li', { class: 'dc-cover-plate', title: `${plate.name}: ${plate.value}`, 'aria-label': `${plate.name}, ${plate.value}` }, swatch));
  }
  return h(
    'section',
    { class: 'dc-cover', 'data-compact': compact ? 'true' : 'false', 'aria-label': COVER_LABEL, 'data-testid': 'cover' },
    mark,
    h(
      'div',
      { class: 'dc-cover-text' },
      h('p', { class: 'dc-cover-name', dir: 'auto' }, view.name),
      view.description === null ? null : h('p', { class: 'dc-cover-desc dc-muted', dir: 'auto' }, view.description),
      view.plates.length === 0 ? null : plates,
      view.updated === '' ? null : h('p', { class: 'dc-cover-updated dc-muted' }, view.updated),
    ),
  );
};
