// Pure: a dataset's id and title from the name of the file the user added (documentation/specs/phase-4-data-technical.md
// §4 route 7). The service and the guest fake name datasets the same way, so this has no `node:` import.

import { stripDisplayControls } from '../display-text.ts';
import { DATA_ID_PATTERN, DATA_LABEL_MAX } from '../limits.ts';
import type { DataId } from './types.ts';

/** A dataset id from a file name, unique among `taken` (`Sales 2024.csv` → `sales-2024`). */
export const datasetIdFor = (name: string, taken: Iterable<string>): DataId => {
  const stem = name.replace(/\.[A-Za-z0-9]{1,10}$/, '');
  let base = stem
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!/^[a-z]/.test(base)) base = base === '' ? 'data' : `data-${base}`;
  base = base.slice(0, 40).replace(/-+$/, '');
  const used = new Set(taken);
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`;
    // `used` is finite, so a free id is always found.
    if (DATA_ID_PATTERN.test(id) && !used.has(id)) return id;
  }
};

/** A dataset title from a file name (the name without its extension, cleaned). */
export const datasetTitleFor = (name: string): string => {
  const stem = stripDisplayControls(String(name).replace(/\.[A-Za-z0-9]{1,10}$/, '')).replace(/\s+/g, ' ').trim();
  return Array.from(stem === '' ? 'Data' : stem).slice(0, DATA_LABEL_MAX).join('');
};
