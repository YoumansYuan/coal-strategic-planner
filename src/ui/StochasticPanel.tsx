import type { ChartConfiguration } from 'chart.js';
import type { StochasticRun } from '../core/stochasticOpt';
import type { RunResult } from '../core/pipeline';
import type { Settings } from '../core/types';
import { ChartBox } from './ChartBox';
import { money, pct } from './format';

export type StochResult = StochasticRun & { view: RunResult };

const PLAN_COLORS = ['#7f8c8d', '#2471a3', '#c0392b'];

/** Comparison of the conventional, deterministic SA and stochastic SA plans on independent test realizations. */
export function StochasticPanel({ stoch, st }: { stoch: StochResult; st: Settings }) {
  const ev = stoch.evals;
  const nTest = ev[0]?.npv.length ?? 0;

  // NPV distribution: shared bins for the three plans
  const all = ev.flatMap((e) => e.npv.map((x) => x / 1e6));
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const nb = Math.min(16, Math.max(6, Math.round(Math.sqrt(nTest) * 2)));
  const w = (hi - lo) / nb || 1;
  const npvHist: ChartConfiguration = {
    type: 'bar',
    data: {
      labels: Array.from({ length: nb }, (_, i) => (lo + (i + 0.5) * w).toFixed(0)),
      datasets: ev.map((e, k) => {
        const c = new Array(nb).fill(0);
        e.npv.forEach((x) => c[Math.min(nb - 1, Math.floor((x / 1e6 - lo) / w))]++);
        return { label: e.name, data: c, backgroundColor: PLAN_COLORS[k] + 'cc' };
      }),
    },
    options: {
      plugins: { title: { display: true, text: `NPV on ${nTest} test realizations ($M)` } },
      scales: { x: { title: { display: true, text: 'NPV $M' } }, y: { title: { display: true, text: 'Realizations' } } },
    },
  };

  // median coal per year for each plan, with the stochastic plan's P10-P90 band
  const ny = Math.max(...ev.map((e) => Math.max(...e.clean.map((c) => c.length))));
  const labels = Array.from({ length: ny }, (_, y) => `Y${y + 1}`);
  const q = (e: (typeof ev)[number], y: number, p: number) => {
    const v = e.clean.map((c) => c[y] ?? 0).sort((a, b) => a - b);
    return v[Math.round((v.length - 1) * p)] / 1e6;
  };
  const sto = ev[2];
  const coal: ChartConfiguration = {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Stochastic SA P90', data: labels.map((_, y) => q(sto, y, 0.9)), borderColor: PLAN_COLORS[2], borderDash: [4, 3], pointRadius: 0, fill: false },
        { label: 'Stochastic SA P10', data: labels.map((_, y) => q(sto, y, 0.1)), borderColor: PLAN_COLORS[2], borderDash: [4, 3], pointRadius: 0, fill: '-1', backgroundColor: PLAN_COLORS[2] + '22' },
        ...ev.map((e, k) => ({ label: `${e.name} P50`, data: labels.map((_, y) => q(e, y, 0.5)), borderColor: PLAN_COLORS[k], pointRadius: 2 })),
        { label: 'Target', data: labels.map(() => st.coalTarget), borderColor: '#2f7d4f', pointRadius: 0 },
      ],
    },
    options: { plugins: { title: { display: true, text: `Coal per year (Mt ${st.targetBasis}), test realizations` } } },
  };

  // SA convergence (objective = expected NPV of the panel schedule minus penalties)
  const conv: ChartConfiguration = {
    type: 'line',
    data: {
      labels: stoch.sa.trace.map((p) => `${Math.round(p.iter / 1000)}k`),
      datasets: [
        { label: 'Stochastic SA current', data: stoch.sa.trace.map((p) => p.objective / 1e6), borderColor: PLAN_COLORS[2] + '88', pointRadius: 0, borderWidth: 1 },
        { label: 'Stochastic SA best', data: stoch.sa.trace.map((p) => p.best / 1e6), borderColor: PLAN_COLORS[2], pointRadius: 0 },
        { label: 'Deterministic SA best', data: stoch.detSa.trace.map((p) => p.best / 1e6), borderColor: PLAN_COLORS[1], pointRadius: 0 },
      ],
    },
    options: {
      plugins: { title: { display: true, text: 'Annealing convergence: objective ($M) = E[NPV] - penalties' } },
      scales: { x: { title: { display: true, text: 'Moves' }, ticks: { maxTicksLimit: 11 } } },
    },
  };

  const pc = stoch.sa.penaltyCosts;
  const time = Object.values(stoch.timings).reduce((a, b) => a + b, 0) / 1000;
  return (
    <div>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <div className="kpi"><div className="l">Value of the stochastic solution</div><div className="v">{money(stoch.vss)}</div><div className="s">E[NPV] stochastic - deterministic SA</div></div>
        <div className="kpi"><div className="l">Stochastic plan E[NPV]</div><div className="v">{money(sto.meanNpv)}</div><div className="s">P10 {money(sto.p10)} · P90 {money(sto.p90)}</div></div>
        <div className="kpi"><div className="l">Gain over conventional</div><div className="v">{money(sto.meanNpv - ev[0].meanNpv)}</div><div className="s">LG + heuristic schedule</div></div>
        <div className="kpi"><div className="l">Run</div><div className="v">{time.toFixed(0)} s</div><div className="s">{stoch.panels.toLocaleString()} panels, {stoch.arcs.toLocaleString()} slope arcs</div></div>
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Plans compared on {nTest} new realizations (not used by the optimiser)</h2>
        <table className="t">
          <thead><tr><th>Plan</th><th>E[NPV]</th><th>P10</th><th>P50</th><th>P90</th><th>P10-P90 spread</th><th>P(coal ≥ 98% target)</th><th>P(blend in tolerance)</th></tr></thead>
          <tbody>
            {ev.map((e, k) => (
              <tr key={e.name}>
                <td><span style={{ display: 'inline-block', width: 10, height: 10, background: PLAN_COLORS[k], marginRight: 6 }} />{e.name}</td>
                <td>{money(e.meanNpv)}</td><td>{money(e.p10)}</td><td>{money(e.p50)}</td><td>{money(e.p90)}</td><td>{money(e.p90 - e.p10)}</td>
                <td>{pct(e.pMeet, 0)}</td><td>{pct(e.pBlend, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">
          Penalty costs used by the optimiser (priority {st.targetPriority}): coal short ${pc.coal.toFixed(0)}/t, BCM over max ${pc.bcmOver.toFixed(2)}/BCM,
          BCM under min ${pc.bcmUnder.toFixed(2)}/BCM{pc.blend ? `, blend $${pc.blend.toFixed(0)} per t per unit outside the band` : ''}. Penalties are discounted at the
          geological risk rate of {(st.geoDiscount * 100).toFixed(0)}%/yr, so the optimiser protects early years most. Open the Plan tab and pick "Stochastic SA" to see this plan in 3D.
        </p>
      </div>
      <div className="grid2">
        <div className="card"><ChartBox config={npvHist} /></div>
        <div className="card"><ChartBox config={coal} /></div>
        <div className="card"><ChartBox config={conv} /></div>
      </div>
    </div>
  );
}
