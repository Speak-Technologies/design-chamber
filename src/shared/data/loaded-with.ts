// The parameter values a live source's rows were loaded with, and the words for them. A page whose rows were asked for
// with other values than usual (Apply and refresh) shows less, or something else, than its queries say: every window, a
// copy of the page and every export can tell from the signed record, whoever pressed the button. Pure.

import { oneLine } from '../agent/context.ts';
import { stripInvisible } from '../display-text.ts';
import type { ParamValue } from './approval.ts';
import type { DataId, DataJson, Param, Source } from './types.ts';

/** One value the rows on the page were loaded with. `changed`: it isn't the parameter's usual value (its default on the page now). */
export type LoadedValue = { name: string; value: ParamValue; changed: boolean };

/** Every parameter's value: the given ones, and the default of each that isn't given. */
export const withDefaults = (params: readonly Param[], given: Readonly<Record<string, ParamValue>>): Record<string, ParamValue> =>
  Object.fromEntries([...params.map((param): [string, ParamValue] => [param.name, param.default]), ...Object.entries(given)]);

/** The recorded values in the page's order, then the ones it no longer lists. Null when they aren't known. */
export const loadedValues = (source: Source, recorded: Readonly<Record<string, ParamValue>> | undefined): LoadedValue[] | null => {
  if (recorded === undefined || (source.kind !== 'web' && source.kind !== 'agent')) return null;
  const params = source.params ?? [];
  const known = params.flatMap(({ name, default: usual }): LoadedValue[] => {
    const value = Object.hasOwn(recorded, name) ? recorded[name] : undefined;
    return value === undefined ? [] : [{ name, value, changed: value !== usual }];
  });
  return [...known, ...Object.entries(recorded).flatMap(([name, value]): LoadedValue[] => (params.some((param) => param.name === name) ? [] : [{ name, value, changed: true }]))];
};

/** Text the agent wrote, on one line and with nothing hidden in it. */
export const loadedText = (value: ParamValue): string => oneLine(stripInvisible(String(value)));

/**
 * A sentence for each source whose rows were loaded with other values than usual. `only`: just the one this dataset gets
 * its rows from. A value is named as its filter is, or by its parameter when no filter asks for it.
 */
export const loadedLines = (definition: Pick<DataJson, 'datasets' | 'filters'>, loaded: readonly { id: DataId; loadedWith?: readonly LoadedValue[] | null }[], only?: DataId): string[] => {
  const from = new Set<DataId>();
  for (let id = only; id !== undefined && !from.has(id); ) {
    from.add(id);
    const source = definition.datasets.find((one) => one.id === id)?.source;
    id = source?.kind === 'calc' ? source.from : undefined;
  }
  return definition.datasets.flatMap(({ id, title }) => {
    const changed = (only !== undefined && !from.has(id) ? null : loaded.find((one) => one.id === id)?.loadedWith)?.filter((one) => one.changed) ?? [];
    if (changed.length === 0) return [];
    const said = changed.map(({ name, value }) => {
      const filter = definition.filters?.find((one) => one.asksSource?.dataset === id && one.asksSource.param === name);
      return `${filter === undefined ? name : loadedText(filter.label) || name}: ${loadedText(value)}`;
    });
    return [`${loadedText(title) || id} was loaded with ${said.join(', ')}, not with its usual values.`];
  });
};
