// The window's date order for the readers (phase-4-data-technical.md AD-D4 step 4): from the locale the window last
// reported in view.json (beside settings.json), so a page whose slash dates are all ambiguous (`01/02/2024`) reads
// them the way the person who opens it writes dates. Only that tie-break: a date over 12 in a file decides the order
// by itself, and a source's own `read.dateOrder` in data.json wins over both. Never throws: no view.json, a link, a
// file too large or a locale this runtime doesn't know all give no order, and the readers keep month first.

import path from 'node:path';

import { localeDateOrderOf } from '../../shared/data/read/locale-order.ts';
import { VIEW_FILE, viewLocaleOf } from '../../shared/view.ts';
import { readPlainBounded } from '../root.ts';

/** view.json is read up to this size (the cap the check and `dc read` use). */
const VIEW_READ_MAX = 16 * 1024;

/** The locale view.json holds (checked by `viewLocaleOf`), or null. */
export const readWindowLocale = async (viewFile: string | null): Promise<string | null> => {
  if (viewFile === null) return null;
  const read = await readPlainBounded(path.dirname(viewFile), [path.basename(viewFile)], VIEW_READ_MAX).catch(() => null);
  if (read === null || read.kind !== 'ok') return null;
  try {
    const raw = JSON.parse(read.text) as unknown;
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? viewLocaleOf((raw as Record<string, unknown>).locale) : null;
  } catch {
    return null;
  }
};

/** The date order of the window's locale, or undefined when there is none to go by. */
export const windowDateOrder = async (viewFile: string | null): Promise<'dmy' | 'mdy' | undefined> => {
  const locale = await readWindowLocale(viewFile);
  return (locale === null ? null : localeDateOrderOf(locale)) ?? undefined;
};

/** view.json's place beside the key file (both live beside settings.json). */
export const viewFileBeside = (keyFile: string): string => path.join(path.dirname(keyFile), VIEW_FILE);
