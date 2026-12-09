import { useMemo, useState } from 'react';
import { exampleValues, solveExample } from '../core/example';

/** A 2D section small enough to redo in Excel: the DP of Lerchs-Grossmann (1965) and the app's max-closure solver must agree. */
export function ExamplePanel() {
  const [values, setValues] = useState<number[][]>(exampleValues);
  const r = useMemo(() => solveExample(values), [values]);
  const W = values[0].length;
  const H = values.length;
  const same = r.dpValue === r.lgValue;
  const sameDepth = r.dpDepth.every((d, i) => d === r.lgDepth[i]);
  const edit = (j: number, i: number, v: number) => setValues(values.map((row, jj) => row.map((x, ii) => (jj === j && ii === i ? v : x))));
  const csv = () => {
    const lines = values.map((row) => row.join(','));
    const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lg-2d-example.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  const cell = (j: number, i: number) => {
    const inPit = r.lgDepth[i] >= j;
    const v = values[j][i];
    return {
      background: r.forbidden[j][i] ? '#bbb' : v > 0 ? (v >= 8 ? '#2e2e2e' : '#555') : '#e8dcc2',
      color: v > 0 && !r.forbidden[j][i] ? '#fff' : '#333',
      outline: inPit ? '2px solid #e0663a' : undefined,
      outlineOffset: -2,
    };
  };
  const fmt = (x: number) => (x === -Infinity ? '–' : String(x));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <h2>Check example: 2D pit by hand (Lerchs-Grossmann dynamic programme) vs the app's solver</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          A {W}-column × {H}-row section. Square blocks, 45° walls: a block needs the three blocks touching it in the row above (left, above, right).
          Ground outside the section is unknown, so a block whose cone leaves the section can't be mined (grey), the same rule as the 3D model.
          Values: waste −1, coal +4, rich coal +8 (any units). Click a value to change it; both methods re-solve.
        </p>
        <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start' }}>
          <table className="t" style={{ width: 'auto' }}>
            <thead><tr><th>Row</th>{Array.from({ length: W }, (_, i) => <th key={i}>{i + 1}</th>)}</tr></thead>
            <tbody>
              {values.map((row, j) => (
                <tr key={j}>
                  <td>{j + 1}</td>
                  {row.map((v, i) => (
                    <td key={i} style={{ ...cell(j, i), textAlign: 'center', padding: 0 }}>
                      <input value={v} onChange={(e) => { const x = Number(e.target.value); if (Number.isFinite(x)) edit(j, i, x); }}
                        style={{ width: 34, textAlign: 'center', background: 'transparent', color: 'inherit', border: 0, font: 'inherit', padding: '5px 0' }} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ minWidth: 280 }}>
            <div className="kpi" style={{ marginBottom: 10 }}>
              <div className="l">Result</div>
              <div className="v" style={{ color: same && sameDepth ? 'var(--good)' : 'var(--bad)' }}>{same && sameDepth ? '✓ Same pit' : same ? '✓ Same value' : '✗ Different'}</div>
              <div className="s">DP value {r.dpValue} · max closure value {r.lgValue}{same && !sameDepth ? ' (a tie: two pits with the same value)' : ''}</div>
            </div>
            <table className="t">
              <thead><tr><th>Column</th>{Array.from({ length: W }, (_, i) => <th key={i}>{i + 1}</th>)}</tr></thead>
              <tbody>
                <tr><td>DP depth</td>{r.dpDepth.map((d, i) => <td key={i}>{d + 1}</td>)}</tr>
                <tr><td>Max-closure depth</td>{r.lgDepth.map((d, i) => <td key={i}>{d + 1}</td>)}</tr>
              </tbody>
            </table>
            <p className="muted">Depth = rows mined in the column (0 = not mined). Orange outline = blocks in the pit.</p>
            <button className="btn ghost" onClick={csv}>Download values (CSV for Excel)</button>{' '}
            <button className="btn ghost" onClick={() => setValues(exampleValues())}>Reset</button>
          </div>
        </div>
      </div>
      <div className="grid2">
        <div className="card">
          <h2>Step 1: M(i, d) = value of column i mined down to row d</h2>
          <p className="muted" style={{ marginTop: 0 }}>Running sum down each column. Row 0 = column not mined (value 0).</p>
          <DpTable rows={H} cols={W} get={(d, i) => fmt(r.M[i][d])} />
        </div>
        <div className="card">
          <h2>Step 2: P(i, d) = M(i, d) + max of P(i−1, d−1), P(i−1, d), P(i−1, d+1)</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Best value of columns 1..i when column i is mined to row d. Column 1: only d ≤ 1 is allowed (outside the section counts as not mined), so P(1, d) = M(1, d) for d ≤ 1.
            The pit value is the best P in the last column with d ≤ 1; then trace back which d gave each max.
          </p>
          <DpTable rows={H} cols={W} get={(d, i) => fmt(r.P[i][d])} highlight={(d, i) => r.dpDepth[i] + 1 === d} />
        </div>
      </div>
    </div>
  );
}

function DpTable({ rows, cols, get, highlight }: { rows: number; cols: number; get: (d: number, i: number) => string; highlight?: (d: number, i: number) => boolean }) {
  return (
    <table className="t">
      <thead><tr><th>d (rows mined)</th>{Array.from({ length: cols }, (_, i) => <th key={i}>{i + 1}</th>)}</tr></thead>
      <tbody>
        {Array.from({ length: rows + 1 }, (_, d) => (
          <tr key={d}>
            <td>{d}</td>
            {Array.from({ length: cols }, (_, i) => <td key={i} style={{ background: highlight?.(d, i) ? '#f6d2bf' : undefined, fontWeight: highlight?.(d, i) ? 700 : undefined }}>{get(d, i)}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
