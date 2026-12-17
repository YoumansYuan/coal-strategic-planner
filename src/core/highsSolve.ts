import type { LpSolve } from './optimise';

const STATUS: Record<number, string> = {
  7: 'Optimal', 8: 'Infeasible', 9: 'Unbounded or infeasible', 10: 'Unbounded', 13: 'Time limit reached', 14: 'Iteration limit reached', 17: 'Interrupted',
};

/** Minimal shape of the HiGHS runtime used here (the `highs` package, loaded in Node or in the worker). */
interface HighsLike {
  withModel<R>(source: { format: 'lp'; data: string }, op: (m: {
    options: { set(v: Record<string, unknown>): unknown };
    getDimensions(): { numCols: number };
    getColName(j: number): string;
    setSolution(s: { colValue: Float64Array }): unknown;
    run(): { modelStatus: number };
    getSolution(): { colValue: Float64Array };
    getObjectiveValue(): number;
    info: { get(name: string): number | bigint };
  }) => R): R;
}

/** LP / MIP solve through HiGHS' persistent model: options, a starting solution (MIP start), run, values by column name. */
export function highsSolver(h: unknown): LpSolve {
  const hs = h as HighsLike;
  return (lp, opts, start) => hs.withModel({ format: 'lp', data: lp }, (m) => {
    m.options.set({ output_flag: false, ...opts });
    const n = m.getDimensions().numCols;
    const names = Array.from({ length: n }, (_, j) => m.getColName(j));
    if (start) {
      const v = new Float64Array(n);
      names.forEach((nm, j) => { v[j] = start.get(nm) ?? 0; });
      try { m.setSolution({ colValue: v }); } catch { /* a rejected start only costs time */ }
    }
    const rr = m.run();
    const feasible = Number(m.info.get('primal_solution_status')) === 2;
    const values = new Map<string, number>();
    if (feasible) {
      const x = m.getSolution().colValue;
      names.forEach((nm, j) => values.set(nm, x[j]));
    }
    let gap: number | undefined;
    try { gap = Number(m.info.get('mip_gap')); } catch { gap = undefined; }
    return { status: (STATUS[rr.modelStatus] ?? `status ${rr.modelStatus}`) + (feasible ? '' : ', no feasible schedule found'), objective: feasible ? m.getObjectiveValue() : NaN, values, gap };
  });
}
