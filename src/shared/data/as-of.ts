// When a part's numbers are from, in words. Pure: the chat's DataCard, a whiteboard's data part and its exports.

export type TimeOptions = { locale: string; timeZone: string };

/** `As of <date, time>` as the data page's own header writes it (view-plan.ts `asOfText`): 19 Dec 2026, 09:40. */
export const asOfLine = (iso: string | null, options: TimeOptions): string | null => {
  const at = iso === null ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const parts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const make = (locale: string, timeZone: string): Intl.DateTimeFormat => new Intl.DateTimeFormat(locale, { ...parts, timeZone });
  let format: Intl.DateTimeFormat;
  try {
    format = make(options.locale || 'en-US', options.timeZone || 'UTC');
  } catch {
    format = make('en-GB', 'UTC');
  }
  return `As of ${format.format(at).replace(/[\u202f\u00a0]/gu, ' ')}`;
};
