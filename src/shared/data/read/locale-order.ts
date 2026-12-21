// The order a computer writes a short date in, as the readers' tie-break for slash dates (phase-4-data-technical.md
// AD-D4 step 4): used only when no date in a file says which way it goes (`01/02/2024` everywhere, never a `13/02`).
// Day first unless the locale writes the month before the day. A year-first locale (ja, zh, ko, sv) can't read
// `a/b/yyyy` year first, so its own month and day order decides (month first for each of those). Shared by the window's
// import preview and the service, so both read a file the same way on one computer.

/** `dmy` or `mdy` for a BCP 47 tag; null when the tag is not one this runtime has date data for. */
export const localeDateOrderOf = (locale: string): 'dmy' | 'mdy' | null => {
  try {
    if (Intl.DateTimeFormat.supportedLocalesOf([locale]).length === 0) return null;
    const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2026, 11, 31, 12)));
    const month = parts.findIndex((part) => part.type === 'month');
    const day = parts.findIndex((part) => part.type === 'day');
    if (month < 0 || day < 0) return null;
    return month < day ? 'mdy' : 'dmy';
  } catch {
    return null;
  }
};
