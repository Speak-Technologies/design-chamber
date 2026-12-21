// The locale a data page's check writes numbers and dates in (QA WP-D1g round 1): the one the window last reported in
// view.json (`PUT /view` `locale`), so a user on de-DE gets pictures with "1.234,5" and "15. Jan. 2024", as the window
// shows them; en-US and a note when none was ever reported, or when this runtime has no data for the locale (Node
// built with small ICU), never a throw. The plan fingerprint carries the locale, so a document drawn in another locale
// is another plan. The window side is proven in Chrome by the `data-check-parity` scenario's de-DE pass.
// Mutations that must turn it red: keep planning in en-US; drop the note; throw on a locale the runtime lacks; leave
// the locale out of the plan; accept `__proto__` as a locale.

import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';

import { createDataCheckAdapter, dataCheckLocale, DATA_CHECK_LOCALE } from '../../../src/service/data/check-adapter.ts';
import { formatValue } from '../../../src/shared/data/scene/format.ts';
import { dataWindowLocale, planDataView, planFingerprint } from '../../../src/shared/data/view-plan.ts';
import { VIEW_LOCALE_MAX, viewLocaleOf } from '../../../src/shared/view.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { definitionWith } from './data-fixtures.ts';

const SIGNAL = new AbortController().signal;
const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' };
const NUMBERS = [1234.5, 98765.25, 0.5, 1_000_000, 42, 7.75, 31415.9, 2718.28, 100.1, 55555];
/** The 15th of each month from January 2024, as days since 1970 (how a date column's values are held). */
const DAYS = NUMBERS.map((_, i) => Date.UTC(2024, i, 15) / 86_400_000);
/** Well-formed tags at the cap: 35 characters, 36, 35 that Intl writes as 40, and 38 that it writes as 26. */
const VALID_35 = 'sr-Latn-RS-u-nu-latn-ca-gregory-x-a';
const VALID_36 = 'sr-Latn-RS-u-nu-latn-ca-gregory-x-ab';
const GROWS = 'ar-SA-u-ca-islamicc-nu-arab-x-abcde';
const SHRINKS = 'en-u-ca-ethiopic-amete-alem-x-abcdefgh';
const BAD = ['__proto__', 'constructor', 'en-US-u-nu-', 'de_DE', 'de DE', '', '-', 'en--US', 'x'.repeat(1_000_000), `en-US-${'x'.repeat(40)}`, 'en-US\u0000', 'ｄｅ-DE'];

const writePage = (tmp: TmpRoot): Promise<string> => {
  const definition = definitionWith();
  definition.parts[2] = { ...definition.parts[2], columns: [{ column: 'month' }, { column: 'revenue' }] } as (typeof definition.parts)[number];
  let csv = 'region,month,revenue\n';
  NUMBERS.forEach((n, i) => (csv += `R${i},2024-${String(i + 1).padStart(2, '0')}-15,${n}\n`));
  return tmp.writeDesign('sales', { 'artifact.json': ARTIFACT, 'data.json': definition, 'sources/sales.csv': csv });
};

const writeView = async (tmp: TmpRoot, view: object): Promise<string> => {
  await tmp.write('app/view.json', view);
  return tmp.at('app/view.json');
};

/** The words the document draws in its charts and tables, in order. */
const sceneText = (html: string): string[] => [...html.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1] ?? '');

describe('the locale tag', () => {
  test('a well-formed BCP 47 tag is kept as Intl writes it; anything else is no locale', () => {
    assert.equal(viewLocaleOf('de-DE'), 'de-DE');
    assert.equal(viewLocaleOf('de-de'), 'de-DE');
    assert.equal(viewLocaleOf('pt-BR'), 'pt-BR');
    assert.equal(viewLocaleOf('ar-u-nu-arab'), 'ar-u-nu-arab');
    assert.equal(viewLocaleOf('zh-Hant-TW'), 'zh-Hant-TW');
    assert.equal(viewLocaleOf('a'.repeat(VIEW_LOCALE_MAX + 1)), null);
    // The cap on a tag Intl accepts (QA WP-D1g round 2): 35 characters kept, a valid 36 refused, and a 35 that Intl
    // writes longer (islamicc becomes islamic-civil) refused up front rather than saved and read back as none.
    assert.equal(VALID_35.length, VIEW_LOCALE_MAX);
    assert.equal(viewLocaleOf(VALID_35), 'sr-Latn-RS-u-ca-gregory-nu-latn-x-a');
    assert.equal(VALID_36.length, VIEW_LOCALE_MAX + 1);
    assert.equal(Intl.getCanonicalLocales(VALID_36).length, 1, 'Intl takes it');
    assert.equal(viewLocaleOf(VALID_36), null);
    assert.equal(GROWS.length, VIEW_LOCALE_MAX);
    assert.ok((Intl.getCanonicalLocales(GROWS)[0]?.length ?? 0) > VIEW_LOCALE_MAX, 'Intl writes it longer');
    assert.equal(viewLocaleOf(GROWS), null);
    // And on what was sent: a tag over the cap that Intl writes shorter (ethiopic-amete-alem is ethioaa) is refused too.
    assert.equal(SHRINKS.length, 38);
    assert.ok((Intl.getCanonicalLocales(SHRINKS)[0]?.length ?? 99) <= VIEW_LOCALE_MAX, 'Intl writes it shorter');
    assert.equal(viewLocaleOf(SHRINKS), null);
    for (const bad of [...BAD, 12, null, undefined, {}, ['de-DE']]) assert.equal(viewLocaleOf(bad), null, String(bad).slice(0, 30));
  });

  test("the window's rule: the host's locale, else en-US; the check's: the reported one, else en-US with a note", () => {
    assert.equal(dataWindowLocale('de-DE'), 'de-DE');
    assert.equal(dataWindowLocale(''), 'en-US');
    assert.equal(dataWindowLocale(undefined), 'en-US');
    assert.deepEqual(dataCheckLocale('de-DE'), { locale: 'de-DE', standIn: null });
    assert.deepEqual(dataCheckLocale(null), { locale: DATA_CHECK_LOCALE, standIn: 'none' });
    assert.deepEqual(dataCheckLocale('__proto__'), { locale: DATA_CHECK_LOCALE, standIn: 'none' });
    assert.deepEqual(dataCheckLocale('de-DE', () => false), { locale: DATA_CHECK_LOCALE, standIn: 'unsupported' });
  });

  test('the plan carries its locale, so its fingerprint does', () => {
    const definition = definitionWith() as Parameters<typeof planDataView>[0]['definition'];
    const plan = (locale: string) => planDataView({ slug: 'sales', title: 'Sales', definition, results: null, width: 1400, locale, timeZone: 'UTC' });
    assert.equal(plan('de-DE').locale, 'de-DE');
    assert.notEqual(planFingerprint(plan('de-DE')), planFingerprint(plan('en-US')));
  });
});

describe('the check in the reported locale', () => {
  test('de-DE: ten numbers and ten dates written as the window writes them, and no note', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-locale-');
    const dir = await writePage(tmp);
    const viewFile = await writeView(tmp, { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, locale: 'de-DE' });
    const data = createDataCheckAdapter({ viewFile, timeZone: 'UTC' });
    const words = sceneText((await data.renderTrusted(dir, SIGNAL)).html);
    for (let i = 0; i < NUMBERS.length; i += 1) {
      // The window's table cells: `formatValue` with the window's locale (src/ui/data/rows-table.ts, part-card.ts).
      const number = formatValue(NUMBERS[i], { type: 'number' }, { locale: 'de-DE', timeZone: 'UTC' });
      const day = formatValue(DAYS[i], { type: 'date' }, { locale: 'de-DE', timeZone: 'UTC' });
      assert.ok(words.includes(number), `${number} in ${words.join(' | ')}`);
      assert.ok(words.includes(day), `${day} in ${words.join(' | ')}`);
    }
    assert.ok(words.includes('1.234,5') && words.includes('15. März 2024'), 'German grouping and month names');
    const { findings } = await data.check.static(dir, SIGNAL);
    assert.ok(!findings.some((one) => one.code === 'data-locale-stand-in'), JSON.stringify(findings));
  });

  test('a digit system from a Unicode extension is drawn too: ar-u-nu-arab writes Arabic-Indic digits', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-locale-');
    const dir = await writePage(tmp);
    const viewFile = await writeView(tmp, { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, locale: 'ar-u-nu-arab' });
    const words = sceneText((await createDataCheckAdapter({ viewFile, timeZone: 'UTC' }).renderTrusted(dir, SIGNAL)).html);
    const number = formatValue(1234.5, { type: 'number' }, { locale: 'ar-u-nu-arab', timeZone: 'UTC' });
    assert.match(number, /^[٠-٩٬٫]+$/);
    assert.ok(words.includes(number), number);
  });

  test('never reported, an old view.json, or a bad value: en-US and a note saying so; the saved theme is still used', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-locale-');
    const dir = await writePage(tmp);
    const old = { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, themes: { dark: { background: '#101010', foreground: '#eeeeee' }, last: 'dark' } };
    for (const view of [null, old, { ...old, locale: '__proto__' }, { ...old, locale: 'x'.repeat(1_000) }, { ...old, locale: 7 }]) {
      const viewFile = view === null ? null : await writeView(tmp, view);
      const data = createDataCheckAdapter({ viewFile, timeZone: 'UTC' });
      const { findings } = await data.check.static(dir, SIGNAL);
      const notes = findings.filter((one) => one.code === 'data-locale-stand-in');
      assert.deepEqual(notes.map((one) => one.params?.field), ['none'], JSON.stringify(view).slice(0, 60));
      const words = sceneText((await data.renderTrusted(dir, SIGNAL)).html);
      assert.ok(words.includes('1,234.5'), 'en-US');
      if (view !== null) {
        const planned = await data.check.plan(dir, SIGNAL, null);
        assert.ok(!('refused' in planned) && !planned.notes.some((one) => one.code === 'data-theme-stand-in' && one.params?.scheme === 'dark'), 'the saved dark theme is used');
      }
    }
  });

  test('a locale this runtime has no data for: en-US, a note that says why, and no throw', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-locale-');
    const dir = await writePage(tmp);
    const viewFile = await writeView(tmp, { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, locale: 'de-DE' });
    const data = createDataCheckAdapter({ viewFile, timeZone: 'UTC', localeSupported: () => false });
    const { findings } = await data.check.static(dir, SIGNAL);
    assert.deepEqual(findings.filter((one) => one.code === 'data-locale-stand-in').map((one) => one.params?.field), ['unsupported']);
    assert.ok(sceneText((await data.renderTrusted(dir, SIGNAL)).html).includes('1,234.5'));
  });

  test('the window and the check plan the same page alike in the same locale', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-locale-');
    const dir = await writePage(tmp);
    const viewFile = await writeView(tmp, { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, locale: 'pt-BR' });
    const data = createDataCheckAdapter({ viewFile, timeZone: 'UTC' });
    const planned = await data.check.plan(dir, SIGNAL, ['dashboard']);
    assert.ok(!('refused' in planned));
    if ('refused' in planned) return;
    const de = createDataCheckAdapter({ viewFile: await writeView(tmp, { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, locale: 'de-DE' }), timeZone: 'UTC' });
    const other = await de.check.plan(dir, SIGNAL, ['dashboard']);
    assert.ok(!('refused' in other));
    if ('refused' in other) return;
    assert.notEqual(planned.parts[0]?.plan, other.parts[0]?.plan, 'another locale is another plan');
    assert.equal(path.basename(dir), 'sales');
  });
});

describe("the window's date order in the check", () => {
  test('slash dates no value decides follow view.json in a long-lived adapter, as in a fresh one (mutation: leave the order out of the memo key)', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-check-order-');
    const definition = definitionWith();
    definition.parts[2] = { ...definition.parts[2], columns: [{ column: 'month' }, { column: 'revenue' }] } as (typeof definition.parts)[number];
    const dir = await tmp.writeDesign('sales', { 'artifact.json': ARTIFACT, 'data.json': definition, 'sources/sales.csv': 'region,month,revenue\nEU,01/02/2024,100\nUS,03/04/2024,200\n' });
    const view = (locale: string) => ({ v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, locale });
    const viewFile = await writeView(tmp, view('en-US'));
    const words = async (adapter: ReturnType<typeof createDataCheckAdapter>): Promise<string[]> => sceneText((await adapter.renderTrusted(dir, SIGNAL)).html);
    const kept = createDataCheckAdapter({ viewFile, timeZone: 'UTC' });
    const usFirst = await words(kept);
    assert.deepEqual(usFirst, await words(createDataCheckAdapter({ viewFile, timeZone: 'UTC' })));
    await writeView(tmp, view('en-GB'));
    const gbFresh = await words(createDataCheckAdapter({ viewFile, timeZone: 'UTC' }));
    assert.deepEqual(await words(kept), gbFresh, 'the same adapter reads the file again in the new order');
    // And the two orders are different days (2 January month first, 1 February day first).
    assert.ok(gbFresh.some((word) => /Feb/.test(word)), gbFresh.join(' | '));
    assert.ok(usFirst.some((word) => /Jan/.test(word)) && !usFirst.some((word) => /Feb/.test(word)), usFirst.join(' | '));
  });
});
