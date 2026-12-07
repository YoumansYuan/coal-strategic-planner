import { useMemo, useState } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { RunResult } from '../core/pipeline';
import type { RiskResult } from '../core/stochastic';
import type { Settings } from '../core/types';
import { ChartBox } from './ChartBox';
import { PHASE_COLORS } from './format';

const GROUP_COLORS = ['#c0392b', '#2471a3', '#7d3c98', '#d68910', '#148f77'];
const mt = (v: number) => v / 1e6;

export function ResultCharts({ res, st }: { res: RunResult; st: Settings }) {
  const years = res.years.map((y) => `Y${y.year}`);
  const groups = Object.keys(res.years[0]?.cleanByGroup ?? {});
  const netPrice = st.price * (1 - st.royaltyPct / 100) - st.sellingCost;

  const material = useMemo<ChartConfiguration>(() => ({
    type: 'bar',
    data: {
      labels: years,
      datasets: [
        ...res.phases.cuts.map((_, p) => ({
          type: 'bar' as const,
          label: `Phase ${p + 1}`,
          data: res.years.map((y) => mt(y.phaseBcm[p] ?? 0)),
          backgroundColor: PHASE_COLORS[p % PHASE_COLORS.length],
          stack: 'bcm',
          yAxisID: 'y',
        })),
        { type: 'line' as const, label: 'BCM max', data: years.map(() => st.bcmMax), borderColor: '#555', borderDash: [5, 4], pointRadius: 0, yAxisID: 'y', stack: 'l1' },
        { type: 'line' as const, label: 'BCM min', data: years.map(() => st.bcmMin), borderColor: '#999', borderDash: [2, 3], pointRadius: 0, yAxisID: 'y', stack: 'l2' },
      ],
    },
    options: { plugins: { title: { display: true, text: 'Total material by phase (Mbcm / yr)' } }, scales: { x: { stacked: true }, y: { stacked: true, title: { display: true, text: 'Mbcm' } } } },
  }), [res, st]);

  const coal = useMemo<ChartConfiguration>(() => ({
    type: 'bar',
    data: {
      labels: years,
      datasets: [
        ...groups.map((g, i) => ({ type: 'bar' as const, label: `${g} clean`, data: res.years.map((y) => mt(y.cleanByGroup[g] ?? 0)), backgroundColor: GROUP_COLORS[i % 5], stack: 'c' })),
        { type: 'line' as const, label: 'ROM fed', data: res.years.map((y) => mt(y.romFed)), borderColor: '#333', pointRadius: 2, stack: 'l1' },
        { type: 'line' as const, label: 'Stockpile (ROM, end of yr)', data: res.years.map((y) => mt(y.stockpile)), borderColor: '#b5651d', borderDash: [4, 3], pointRadius: 0, stack: 'l2' },
        { type: 'line' as const, label: `Target (${st.targetBasis})`, data: years.map(() => st.coalTarget), borderColor: '#2f7d4f', borderDash: [6, 4], pointRadius: 0, stack: 'l3' },
      ],
    },
    options: { plugins: { title: { display: true, text: 'Coal (Mt / yr)' } }, scales: { x: { stacked: true }, y: { stacked: true, title: { display: true, text: 'Mt' } } } },
  }), [res, st]);

  const sr = useMemo<ChartConfiguration>(() => {
    const wasteCost = st.miningCost;
    const beSr = (netPrice * 0.65 - st.processingCost) / wasteCost; // indicative, average yield 65%
    return {
      type: 'line',
      data: {
        labels: years,
        datasets: [
          { label: 'Strip ratio (waste BCM / ROM t)', data: res.years.map((y) => y.sr), borderColor: '#2471a3', backgroundColor: '#2471a3', pointRadius: 2 },
          { label: 'Break-even SR (indicative)', data: years.map(() => beSr), borderColor: '#b3261e', borderDash: [6, 4], pointRadius: 0 },
        ],
      },
      options: { plugins: { title: { display: true, text: 'Stripping ratio' } }, scales: { y: { beginAtZero: true } } },
    };
  }, [res, st]);

  const quality = useMemo<ChartConfiguration[]>(() =>
    st.blend.map((b) => ({
      type: 'line',
      data: {
        labels: years,
        datasets: [
          { label: `${b.group} ${b.quality}`, data: res.years.map((y) => y.quality[b.group]?.[b.quality] ?? null), borderColor: '#7d3c98', pointRadius: 3 },
          { label: 'Upper', data: years.map(() => b.target + b.tolerance), borderColor: '#b3261e', borderDash: [4, 3], pointRadius: 0, fill: false },
          { label: 'Target', data: years.map(() => b.target), borderColor: '#2f7d4f', pointRadius: 0 },
          { label: 'Lower', data: years.map(() => b.target - b.tolerance), borderColor: '#b3261e', borderDash: [4, 3], pointRadius: 0, fill: '-2', backgroundColor: 'rgba(47,125,79,0.08)' },
        ],
      },
      options: { plugins: { title: { display: true, text: `Blend: ${b.group} ${b.quality} (target ${b.target} ± ${b.tolerance})` } } },
    })), [res, st]);

  const cash = useMemo<ChartConfiguration>(() => {
    let cum = -st.capexInitial * 1e6;
    const cumD = res.years.map((y) => (cum += y.dcf) / 1e6);
    return {
      type: 'bar',
      data: {
        labels: years,
        datasets: [
          { type: 'bar' as const, label: 'After-tax cash flow ($M)', data: res.years.map((y) => y.cashFlow / 1e6), backgroundColor: res.years.map((y) => (y.cashFlow >= 0 ? '#2f7d4f' : '#b3261e')) },
          { type: 'line' as const, label: 'Cumulative discounted ($M)', data: cumD, borderColor: '#23262b', pointRadius: 0 },
        ],
      },
      options: { plugins: { title: { display: true, text: `Cash flow (discount rate ${(st.discountRate * 100).toFixed(1)}%)` } } },
    };
  }, [res, st]);

  const pbp = useMemo<ChartConfiguration>(() => ({
    type: 'line',
    data: {
      labels: res.phases.pitByPit.map((p) => (Number.isFinite(p.rf) ? p.rf.toFixed(2) : 'design')),
      datasets: [
        { label: 'Best case (shell by shell)', data: res.phases.pitByPit.map((p) => p.best / 1e6), borderColor: '#2f7d4f', pointRadius: 2 },
        { label: 'Worst case (bench by bench)', data: res.phases.pitByPit.map((p) => p.worst / 1e6), borderColor: '#b3261e', pointRadius: 2 },
        { label: 'Undiscounted', data: res.phases.pitByPit.map((p) => p.undiscounted / 1e6), borderColor: '#999', borderDash: [4, 3], pointRadius: 0 },
      ],
    },
    options: {
      plugins: { title: { display: true, text: 'Pit by pit: value of each shell as the final pit ($M, before tax/capex)' } },
      scales: { x: { title: { display: true, text: 'Revenue factor' } } },
    },
  }), [res]);

  const [mYear, setMYear] = useState(1);
  const monthly = useMemo<ChartConfiguration>(() => {
    const ps = res.periods.filter((p) => p.year === mYear);
    return {
      type: 'bar',
      data: {
        labels: ps.map((p) => `M${p.month}`),
        datasets: [
          { type: 'bar' as const, label: 'Total BCM (M)', data: ps.map((p) => mt(p.bcm)), backgroundColor: '#a39d93', yAxisID: 'y' },
          { type: 'line' as const, label: 'Clean coal (kt)', data: ps.map((p) => p.clean / 1e3), borderColor: '#c0392b', yAxisID: 'y1', pointRadius: 3 },
          { type: 'line' as const, label: 'ROM mined (kt)', data: ps.map((p) => p.romMined / 1e3), borderColor: '#2471a3', yAxisID: 'y1', pointRadius: 2 },
        ],
      },
      options: {
        plugins: { title: { display: true, text: `Monthly, year ${mYear}` } },
        scales: { y: { title: { display: true, text: 'Mbcm' } }, y1: { position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'kt' } } },
      },
    };
  }, [res, mYear]);

  return (
    <>
      <div className="grid2">
        <div className="card"><ChartBox config={material} /></div>
        <div className="card"><ChartBox config={coal} /></div>
        <div className="card"><ChartBox config={sr} /></div>
        {quality.map((q, i) => <div className="card" key={i}><ChartBox config={q} /></div>)}
        <div className="card"><ChartBox config={cash} /></div>
        <div className="card">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            Year
            <input type="number" min={1} max={res.years.length} value={mYear} onChange={(e) => setMYear(Math.max(1, Math.min(res.years.length, Number(e.target.value))))} style={{ width: 60 }} />
          </div>
          <ChartBox config={monthly} height={236} />
        </div>
        <div className="card"><ChartBox config={pbp} /></div>
      </div>
    </>
  );
}

export function RiskCharts({ risk, st }: { risk: RiskResult; st: Settings }) {
  const labels = risk.years.map((y) => `Y${y}`);
  const band = (rows: [number, number, number][], scale: number, color: string, label: string): ChartConfiguration['data']['datasets'] => [
    { label: `${label} P90`, data: rows.map((r) => r[2] * scale), borderColor: color, borderDash: [4, 3], pointRadius: 0, fill: false },
    { label: `${label} P50`, data: rows.map((r) => r[1] * scale), borderColor: color, pointRadius: 2 },
    { label: `${label} P10`, data: rows.map((r) => r[0] * scale), borderColor: color, borderDash: [4, 3], pointRadius: 0, fill: '-2', backgroundColor: color + '22' },
  ];
  const coal: ChartConfiguration = {
    type: 'line',
    data: { labels, datasets: [...band(risk.clean, 1e-6, '#c0392b', 'Coal (Mt)'), { label: 'Target', data: labels.map(() => st.coalTarget), borderColor: '#2f7d4f', pointRadius: 0 }] },
    options: { plugins: { title: { display: true, text: `Coal per year over ${risk.nReal} realizations (same plan)` } } },
  };
  const cf: ChartConfiguration = {
    type: 'line',
    data: { labels, datasets: band(risk.cashFlow, 1e-6, '#2471a3', 'Cash flow ($M)') },
    options: { plugins: { title: { display: true, text: 'After-tax cash flow ($M)' } } },
  };
  const npv = (() => {
    const v = risk.npv.map((x) => x / 1e6);
    const lo = Math.min(...v), hi = Math.max(...v);
    const nb = Math.min(15, Math.max(5, Math.round(Math.sqrt(v.length) * 2)));
    const w = (hi - lo) / nb || 1;
    const counts = new Array(nb).fill(0);
    v.forEach((x) => counts[Math.min(nb - 1, Math.floor((x - lo) / w))]++);
    return {
      type: 'bar',
      data: { labels: counts.map((_, i) => (lo + (i + 0.5) * w).toFixed(0)), datasets: [{ label: 'Realizations', data: counts, backgroundColor: '#7d3c98' }] },
      options: { plugins: { title: { display: true, text: `NPV distribution ($M). Base case ${(risk.baseNpv / 1e6).toFixed(0)}` } }, scales: { x: { title: { display: true, text: 'NPV $M' } } } },
    } as ChartConfiguration;
  })();
  const pmeet: ChartConfiguration = {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: 'P(coal ≥ 98% of target)', data: risk.pMeetTarget.map((p) => p * 100), backgroundColor: '#2f7d4f' },
        ...risk.quality.map((q, i) => ({ label: `P(${q.group} ${q.quality} in tolerance)`, data: q.pInTol.map((p) => p * 100), backgroundColor: GROUP_COLORS[(i + 1) % 5] })),
      ],
    },
    options: { plugins: { title: { display: true, text: 'Probability of meeting targets (%)' } }, scales: { y: { max: 100, beginAtZero: true } } },
  };
  const qual = risk.quality.map((q) => ({
    type: 'line',
    data: {
      labels,
      datasets: [
        ...band(q.band, 1, '#7d3c98', `${q.group} ${q.quality}`),
        { label: 'Target ± tol', data: labels.map(() => q.target + q.tolerance), borderColor: '#b3261e', borderDash: [2, 2], pointRadius: 0 },
        { label: '', data: labels.map(() => q.target - q.tolerance), borderColor: '#b3261e', borderDash: [2, 2], pointRadius: 0 },
      ],
    },
    options: { plugins: { title: { display: true, text: `${q.group} ${q.quality}: P10 / P50 / P90` } } },
  }) as ChartConfiguration);
  return (
    <div className="grid2">
      <div className="card"><ChartBox config={coal} /></div>
      <div className="card"><ChartBox config={npv} /></div>
      <div className="card"><ChartBox config={pmeet} /></div>
      {qual.map((c, i) => <div className="card" key={i}><ChartBox config={c} /></div>)}
      <div className="card"><ChartBox config={cf} /></div>
    </div>
  );
}
