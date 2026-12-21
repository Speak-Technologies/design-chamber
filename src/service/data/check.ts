// The data page's check hook (documentation/specs/phase-4-data-technical.md AD-D20, AD-D24). WP-D1d builds the
// static rules that need no picture (a part that reads a dataset or a column that isn't there, a calc dataset over
// one that isn't there, a formula without plain words, data.json's own problems) as pure issues; WP-D1g adds the
// data check codes to `CheckCode`, maps these issues to findings, and builds the visual plan. Until then the check
// adapter answers no findings and no pictures, so `dc check` on a data page runs and says nothing wrong.

import type { DataJson, Part } from '../../shared/data/types.ts';
import type { DesignWarning } from '../../shared/types.ts';
import { readPage } from './page.ts';

export type DataIssueRule = 'missing-dataset' | 'missing-column' | 'no-explain' | 'definition';

/**
 * One static problem, with ids only (the finding's sentence is D1g's). `message` is plain words the user may read;
 * `field` is where in data.json it is (`parts[3].x.column`), for the agent only, or null.
 */
export type DataIssue = { rule: DataIssueRule; part: string | null; dataset: string | null; column: string | null; message: string; field: string | null };

/** An id or a name from data.json inside a sentence: one line, in quotes it can't close. */
const said = (text: string): string => `"${text.replace(/\s+/g, ' ').replace(/"/g, "'")}"`;

/** The columns a part reads directly (`x`, `slice`, `series`, a table's columns), each with where it is in the part. */
const columnsOf = (part: Part): { column: string; at: string }[] => {
  switch (part.kind) {
    case 'line':
    case 'area':
    case 'bar':
    case 'scatter':
    case 'combo':
      return [{ column: part.x.column, at: 'x.column' }, ...(part.series !== undefined ? [{ column: part.series.column, at: 'series.column' }] : [])];
    case 'donut':
      return [{ column: part.slice.column, at: 'slice.column' }];
    case 'table':
      return part.columns.flatMap((column, n) => (column.column !== undefined ? [{ column: column.column, at: `columns[${n}].column` }] : []));
    default:
      return [];
  }
};

/** Pure: the static issues of a parsed definition and its parse warnings. */
export const dataStaticIssues = (definition: DataJson, warnings: readonly DesignWarning[]): DataIssue[] => {
  const issues: DataIssue[] = warnings.map((warning) => ({ rule: 'definition', part: null, dataset: null, column: null, message: warning.message, field: warning.field ?? null }));
  const byId = new Map(definition.datasets.map((dataset) => [dataset.id, dataset]));
  definition.datasets.forEach((dataset, d) => {
    if (dataset.source.kind === 'calc' && !byId.has(dataset.source.from)) {
      const message = `Dataset ${said(dataset.title)} is worked out from dataset ${said(dataset.source.from)}, which data.json doesn't have.`;
      issues.push({ rule: 'missing-dataset', part: null, dataset: dataset.source.from, column: null, message, field: `datasets[${d}].source.from` });
    }
  });
  definition.parts.forEach((part, p) => {
    const uses = [
      ...('dataset' in part && typeof part.dataset === 'string' ? [{ id: part.dataset, at: 'dataset' }] : []),
      ...(part.kind === 'number' && part.sparkline !== undefined ? [{ id: part.sparkline.dataset, at: 'sparkline.dataset' }] : []),
    ];
    for (const use of uses) {
      const dataset = byId.get(use.id);
      if (dataset === undefined) {
        const message = `Part ${said(part.id)} uses dataset ${said(use.id)}, which data.json doesn't have.`;
        issues.push({ rule: 'missing-dataset', part: part.id, dataset: use.id, column: null, message, field: `parts[${p}].${use.at}` });
        continue;
      }
      // A calc dataset's columns are its groups and measures; only declared columns are checked here.
      if (dataset.source.kind === 'calc' || dataset.columns.length === 0) continue;
      for (const { column, at } of columnsOf(part)) {
        if (!dataset.columns.some((one) => one.name.toLowerCase() === column.toLowerCase())) {
          const message = `Part ${said(part.id)} uses the column ${said(column)}, which dataset ${said(use.id)} doesn't list.`;
          issues.push({ rule: 'missing-column', part: part.id, dataset: use.id, column, message, field: `parts[${p}].${at}` });
        }
      }
    }
  });
  (definition.formulas ?? []).forEach((formula, f) => {
    if (formula.explain.trim() === '') {
      issues.push({ rule: 'no-explain', part: null, dataset: null, column: null, message: `Formula ${said(formula.id)} has no plain words saying what it works out.`, field: `formulas[${f}].explain` });
    }
  });
  return issues;
};

/** The static issues of the page in `dir`. */
export const readDataIssues = async (slug: string, dir: string): Promise<DataIssue[]> => {
  const page = await readPage(slug, dir);
  return dataStaticIssues(page.definition, page.parsed.warnings);
};
