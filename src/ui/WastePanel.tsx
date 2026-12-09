import { useMemo } from 'react';
import type { ChartConfiguration } from 'chart.js';
import type { RunResult } from '../core/pipeline';
import type { Settings } from '../core/types';
import { ChartBox } from './ChartBox';
import { M, money } from './format';

/** Waste dumping: ex-pit dumps first-come, in-pit backfill as soon as the pit is mined out. */
export function WastePanel({ res, st }: { res: RunResult; st: Settings }) {
  const w = res.waste!;
  const noRoom = w.years.reduce((a, y) => a + y.overflow, 0);
  const cfg = useMemo<ChartConfiguration>(() => ({
    type: 'bar',
    data: {
      labels: w.years.map((y) => `Y${y.year}`),
      datasets: [
        { type: 'bar' as const, label: 'In-pit backfill', data: w.years.map((y) => y.inpit / 1e6), backgroundColor: '#2f7d4f', stack: 'w' },
        { type: 'bar' as const, label: 'Ex-pit dumps', data: w.years.map((y) => y.expit / 1e6), backgroundColor: '#b5651d', stack: 'w' },
        { type: 'bar' as const, label: 'No room (needs more dump space)', data: w.years.map((y) => y.overflow / 1e6), backgroundColor: '#b3261e', stack: 'w' },
        { type: 'line' as const, label: 'In-pit void open, not yet filled', data: w.years.map((y) => y.inpitFree / 1e6), borderColor: '#2471a3', pointRadius: 0, yAxisID: 'y2', stack: 'l1' },
        { type: 'line' as const, label: 'Ex-pit room left', data: w.years.map((y) => y.expitFree / 1e6), borderColor: '#b5651d', borderDash: [5, 4], pointRadius: 0, yAxisID: 'y2', stack: 'l2' },
      ],
    },
    options: {
      plugins: { title: { display: true, text: `Waste placed (Mm³ LCM / yr, swell ${st.swellFactor})` } },
      scales: { x: { stacked: true }, y: { stacked: true, title: { display: true, text: 'Mm³ LCM / yr' } }, y2: { position: 'right', grid: { display: false }, title: { display: true, text: 'Mm³ LCM' } } },
    },
  }), [w, st.swellFactor]);
  const haul = useMemo<ChartConfiguration>(() => ({
    type: 'line',
    data: {
      labels: w.years.map((y) => `Y${y.year}`),
      datasets: [
        { label: 'EFH to ex-pit dump (km)', data: w.years.map((y) => (Number.isFinite(y.efhExpit) ? y.efhExpit / 1000 : null)), borderColor: '#b5651d', pointRadius: 2, yAxisID: 'y' },
        { label: 'EFH to in-pit backfill (km)', data: w.years.map((y) => (Number.isFinite(y.efhInpit) ? y.efhInpit / 1000 : null)), borderColor: '#2f7d4f', pointRadius: 2, yAxisID: 'y' },
        { type: 'bar' as const, label: 'Waste haul cost ($M)', data: w.years.map((y) => y.haulCost / 1e6), backgroundColor: 'rgba(120,120,120,.35)', yAxisID: 'y2' },
      ],
    },
    options: {
      plugins: { title: { display: true, text: 'Waste haul: equivalent flat haul (EFH) from each year\'s mining area, and cost' } },
      scales: { y: { title: { display: true, text: 'EFH km' } }, y2: { position: 'right', grid: { display: false }, title: { display: true, text: '$M' } } },
    },
  }), [w]);
  const haulTotal = w.years.reduce((a, y) => a + y.haulCost, 0);
  const kpis: [string, string, string][] = [
    ['Ex-pit dump room', `${M(w.expitCapacity, 0)} Mm³`, w.dumps.length ? w.dumps.map((d) => `${d.name} crest ${d.crest.toFixed(0)} m`).join(', ') : 'no dump outline loaded'],
    ['In-pit backfill', `${(w.inpitPct * 100).toFixed(0)}%`, `${M(w.inpitTotal, 0)} of ${M(w.totalLcm, 0)} Mm³ LCM`],
    ['First year all in-pit', w.firstAllInpit ? `Year ${w.firstAllInpit}` : 'never', w.firstAllInpit ? `${(w.inpitYearsShare * 100).toFixed(0)}% of later years fully in-pit; all from Y${w.allInpitFrom ?? '–'}` : 'pit never mined out early enough'],
    ['Ex-pit dumps full', w.expitFullYear ? `Year ${w.expitFullYear}` : 'never', 'first year with waste left over'],
    ['Waste haul cost', money(haulTotal), st.wasteHaulEnabled ? `$${st.truckCost}/BCM/EFH km, undiscounted` : 'off (per-bench increment used)'],
    ['Waste with no room', `${M(noRoom, 0)} Mm³`, noRoom > 0 ? 'needs another dump or a higher crest' : 'all waste placed'],
  ];
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>Waste dumping</h2>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(6, 1fr)', marginBottom: 12 }}>
        {kpis.map(([l, v, s]) => (
          <div className="kpi" key={l}><div className="l">{l}</div><div className="v">{v}</div><div className="s">{s}</div></div>
        ))}
      </div>
      <ChartBox config={cfg} height={280} />
      <div style={{ marginTop: 12 }}><ChartBox config={haul} height={220} /></div>
      {res.stripTrials.length > 1 && (
        <>
          <h3 style={{ marginTop: 14 }}>Strip advance directions tried</h3>
          <table className="t">
            <thead><tr><th>Advance to</th><th>NPV</th><th>In-pit %</th><th>Waste with no room, Mm³</th></tr></thead>
            <tbody>
              {res.stripTrials.map((t) => (
                <tr key={t.azimuth} style={{ fontWeight: t.azimuth === res.runSt.advanceAzimuth ? 600 : undefined }}>
                  <td>{t.azimuth}°{t.azimuth === res.runSt.advanceAzimuth ? ' (chosen)' : ''}</td><td>{money(t.npv)}</td><td>{(t.inpitPct * 100).toFixed(0)}%</td><td>{M(t.overflow, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="muted">
        Each year waste goes in-pit first, into pit that was mined out to the final floor by the end of the previous year (kept {st.inpitStandoff} m back from the active pit, face {st.dumpFaceAngle}°), then to the ex-pit dumps. Haul: from the centroid of each year's waste to the nearest open in-pit void, or to the ex-pit dump centroid at its fill height; EFH = road factor x distance + EFH per bench climbed or descended. Waste with no room is costed as if it went to the ex-pit dump. Phase mode: {res.runSt.phaseMode}.
      </p>
    </div>
  );
}
