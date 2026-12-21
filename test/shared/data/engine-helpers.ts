// Helpers for the formula and query tests: tables built straight into the column store, a scope over them, and a
// measure worked out over a whole table or its groups.
import { ColumnStore, type StoreValue } from '../../../src/shared/data/columns.ts';
import { bindMeasure, type Bound, type Scope, type ScopeColumn } from '../../../src/shared/data/formula/bind.ts';
import { evaluate, valueAt, type EvalEnv, type Frame } from '../../../src/shared/data/formula/evaluate.ts';
import { Budget } from '../../../src/shared/data/query/budget.ts';
import { groupRows } from '../../../src/shared/data/query/group.ts';
import { allRows, type DataTable } from '../../../src/shared/data/query/table.ts';

export const makeTable = (id: string, columns: readonly ScopeColumn[], rows: readonly (readonly StoreValue[])[], options: { title?: string; rowIds?: string[]; hash?: string } = {}): DataTable => {
  const store = new ColumnStore(columns);
  for (const row of rows) store.appendRow(row);
  return { id, title: options.title ?? id, columns, store, rowIds: options.rowIds ?? null, hash: options.hash ?? `test:${id}:${rows.length}` };
};

export const scopeFor = (tables: readonly DataTable[], options: { dataset?: string | null; formulas?: Record<string, string>; timeZone?: string } = {}): Scope => ({
  datasets: new Map(tables.map((table) => [table.id, { id: table.id, title: table.title, columns: table.columns }])),
  formulas: new Map(Object.entries(options.formulas ?? {}).map(([id, expr]) => [id, { id, expr }])),
  dataset: options.dataset === undefined ? (tables[0]?.id ?? null) : options.dataset,
  timeZone: options.timeZone ?? 'UTC',
});

export const bindOk = (expr: string, scope: Scope): Bound => {
  const bound = bindMeasure(expr, scope);
  if (!bound.ok) throw new Error(`"${expr}" didn't bind: ${bound.error.message}`);
  return bound.bound;
};

export type Got = { value: number | null; reason: string | null };

/** One value of `expr` over all rows of `tables`. */
export const one = async (expr: string, tables: readonly DataTable[], options: { formulas?: Record<string, string>; dataset?: string | null } = {}): Promise<Got> => {
  const bound = bindOk(expr, scopeFor(tables, options));
  const frames = new Map<string, Frame>();
  for (const table of tables) {
    const sel = allRows(table);
    frames.set(table.id, { table, sel, gid: new Int32Array(sel.length), groups: 1, partition: null });
  }
  const env: EvalEnv = { frames, grouped: null, budget: new Budget({ budgetMs: 60_000 }) };
  return valueAt(await evaluate(bound.e, env), 0);
};

/** `expr` per group of `table` grouped by column `by`, with the group keys in order. */
export const grouped = async (expr: string, table: DataTable, by: string, options: { formulas?: Record<string, string>; budget?: Budget } = {}): Promise<{ keys: unknown[]; values: Got[]; env: EvalEnv; bound: Bound }> => {
  const bound = bindOk(expr, scopeFor([table], options));
  const budget = options.budget ?? new Budget({ budgetMs: 60_000 });
  const sel = allRows(table);
  const col = table.columns.findIndex((column) => column.name === by);
  const grouping = await groupRows(table, sel, [{ col }], 'UTC', budget);
  const frame: Frame = { table, sel, gid: grouping.gid, groups: grouping.count, partition: null };
  const env: EvalEnv = { frames: new Map([[table.id, frame]]), grouped: table.id, budget };
  const values = await evaluate(bound.e, env);
  return { keys: grouping.keys.map((key) => key[0]), values: Array.from({ length: grouping.count }, (_, g) => valueAt(values, g)), env, bound };
};
