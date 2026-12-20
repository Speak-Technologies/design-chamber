// The data page's check hook (documentation/specs/phase-4-data-technical.md AD-D20, AD-D24). WP-D1d builds the
// static rules that need no picture (a part that reads a dataset or a column that isn't there, a calc dataset over
// one that isn't there, a formula without plain words, data.json's own problems) as pure issues; WP-D1g adds the
// data check codes to `CheckCode`, maps these issues to findings, and builds the visual plan. Until then the check
// adapter answers no findings and no pictures, so `dc check` on a data page runs and says nothing wrong.

import type { CheckAdapter } from '../artifacts/registry.ts';
import type { DataJson, Part } from '../../shared/data/types.ts';
import type { DesignWarning } from '../../shared/types.ts';
import { readPage } from './page.ts';

export type DataIssueRule = 'missing-dataset' | 'missing-column' | 'no-explain' | 'definition';

/** One static problem, with ids only (the finding's sentence is D1g's). */
export type DataIssue = { rule: DataIssueRule; part: string | null; dataset: string | null; column: string | null; message: string };

/** The columns a part reads directly (`x`, `slice`, `series`, a table's columns). */
const columnsOf = (part: Part): string[] => {
  switch (part.kind) {
    case 'line':
    case 'area':
    case 'bar':
    case 'scatter':
    case 'combo':
      return [part.x.column, ...(part.series !== undefined ? [part.series.column] : [])];
    case 'donut':
      return [part.slice.column];
    case 'table':
      return part.columns.flatMap((column) => (column.column !== undefined ? [column.column] : []));
    default:
      return [];
  }
};

/** Pure: the static issues of a parsed definition and its parse warnings. */
export const dataStaticIssues = (definition: DataJson, warnings: readonly DesignWarning[]): DataIssue[] => {
  const issues: DataIssue[] = warnings.map((warning) => ({ rule: 'definition', part: null, dataset: null, column: null, message: warning.message }));
  const byId = new Map(definition.datasets.map((dataset) => [dataset.id, dataset]));
  for (const dataset of definition.datasets) {
    if (dataset.source.kind === 'calc' && !byId.has(dataset.source.from)) {
      issues.push({ rule: 'missing-dataset', part: null, dataset: dataset.source.from, column: null, message: `${dataset.title} is worked out from ${dataset.source.from}, which isn't there.` });
    }
  }
  for (const part of definition.parts) {
    const ids = [...('dataset' in part && typeof part.dataset === 'string' ? [part.dataset] : []), ...(part.kind === 'number' && part.sparkline !== undefined ? [part.sparkline.dataset] : [])];
    for (const id of ids) {
      const dataset = byId.get(id);
      if (dataset === undefined) {
        issues.push({ rule: 'missing-dataset', part: part.id, dataset: id, column: null, message: `${part.id} uses ${id}, which isn't there.` });
        continue;
      }
      // A calc dataset's columns are its groups and measures; only declared columns are checked here.
      if (dataset.source.kind === 'calc' || dataset.columns.length === 0) continue;
      for (const column of columnsOf(part)) {
        if (!dataset.columns.some((one) => one.name.toLowerCase() === column.toLowerCase())) {
          issues.push({ rule: 'missing-column', part: part.id, dataset: id, column, message: `${part.id} uses ${id}.${column}, which isn't there.` });
        }
      }
    }
  }
  for (const formula of definition.formulas ?? []) {
    if (formula.explain.trim() === '') issues.push({ rule: 'no-explain', part: null, dataset: null, column: null, message: `${formula.id} has no plain words saying what it works out.` });
  }
  return issues;
};

/** The static issues of the page in `dir`. */
export const readDataIssues = async (slug: string, dir: string): Promise<DataIssue[]> => {
  const page = await readPage(slug, dir);
  return dataStaticIssues(page.definition, page.parsed.warnings);
};

/** The check adapter (`checks: 'type'`): no findings and no pictures until WP-D1g. */
export const createDataCheck = (): CheckAdapter => ({
  static: async () => ({ findings: [] }),
  plan: async () => ({ parts: [], skipped: 0, notes: [] }),
});
