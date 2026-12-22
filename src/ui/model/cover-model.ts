// The cover at the top of the design system page (Phase 4 S5): the system's name, one line about it, its plate colours,
// its logo and when it last changed. Drawn from `detail.cover` only (system data the service already checked), so no agent
// markup ever reaches it. Pure: no DOM.

import type { SystemCover } from '../../shared/types.ts';
import { shownName, baseOf } from './asset-groups-model.ts';
import { plural, relativeTime } from './format.ts';

export type CoverPlate = { name: string; value: string };

export type CoverView = {
  name: string;
  description: string | null;
  plates: CoverPlate[];
  /** The logo picture's data URL, or null: no logo, a file that isn't a picture, or one the board couldn't draw. */
  logo: string | null;
  /** The logo's file name for the screen reader, or null when there is no logo to show. */
  logoName: string | null;
  updated: string;
  ariaLabel: string;
};

export const COVER_LABEL = 'Cover';

export const coverView = (cover: SystemCover, pictures: ReadonlyMap<string, string>, nowMs: number, locale: string): CoverView => {
  const file = cover.logo === null ? null : baseOf(cover.logo);
  const logo = file === null ? null : (pictures.get(file) ?? null);
  const updated = relativeTime(cover.updated, nowMs, locale);
  const name = shownName(cover.name);
  const description = cover.description === null ? null : shownName(cover.description).trim() || null;
  return {
    name,
    description,
    plates: cover.plates.map((plate) => ({ name: shownName(plate.name), value: plate.value })),
    logo,
    logoName: logo === null || file === null ? null : shownName(file),
    updated: updated === '' ? '' : `Updated ${updated}`,
    ariaLabel: [name, description, cover.plates.length === 0 ? null : plural(cover.plates.length, 'colour'), updated === '' ? null : `Updated ${updated}`]
      .filter((part): part is string => part !== null)
      .map((part) => part.replace(/[.]+$/, ''))
      .join('. '),
  };
};
