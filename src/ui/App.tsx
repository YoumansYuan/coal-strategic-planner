import { useEffect, useMemo, useRef, useState } from 'react';
import type { Deposit, Settings } from '../core/types';
import type { RunResult } from '../core/pipeline';
import type { RiskResult } from '../core/stochastic';
import { DEFAULT_SETTINGS } from '../core/settings';
import { makeDemoDeposit } from '../core/demo';
import { groupsOf } from '../core/content';
import { View3D } from './View3D';
import { ResultCharts, RiskCharts } from './Charts';
import { SettingsPanel } from './SettingsPanel';
import { DataPanel } from './DataPanel';
import { Methodology } from './Methodology';
import PlannerWorker from '../worker.ts?worker&inline';
import { M, money, pct, f, PHASE_COLORS } from './format';

type Tab = 'plan' | 'risk' | 'data' | 'settings' | 'method';
const KEY = 'csp.settings.v1';

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { ...DEFAULT_SETTINGS };
}

export function App() {
  const [tab, setTab] = useState<Tab>('plan');
  const [st, setSt] = useState<Settings>(loadSettings);
  const [dep, setDep] = useState<Deposit>(() => makeDemoDeposit(loadSettings().cellSize));
  const [res, setRes] = useState<RunResult | null>(null);
  const [risk, setRisk] = useState<RiskResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const worker = useRef<Worker | null>(null);
  const runSt = useRef<Settings>(st);

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ }
    setStale(true);
  }, [st]);
  useEffect(() => { setStale(true); setRisk(null); }, [dep]);

  const getWorker = () => {
    if (!worker.current) {
      const w = new PlannerWorker();
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') setBusy(m.text);
        else if (m.type === 'result') { setRes(m.res); setRisk(null); setBusy(null); setStale(false); }
        else if (m.type === 'risk') { setRisk(m.risk); setBusy(null); }
        else if (m.type === 'error') { setError(m.text); setBusy(null); }
      };
      worker.current = w;
    }
    return worker.current;
  };
  const run = () => {
    setError(null);
    setBusy('Starting');
    runSt.current = st;
    getWorker().postMessage({ type: 'run', dep, st });
  };
  const runRisk = () => {
    setError(null);
    setBusy('Starting realizations');
    getWorker().postMessage({ type: 'risk', st });
  };
  // first run on load
  useEffect(() => { run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => groupsOf(dep), [dep]);
  const rst = runSt.current;

  return (
    <>
      <header className="top">
        <h1>Coal <span>Strategic</span> Planner</h1>
        <nav className="tabs">
          {([['plan', 'Plan'], ['risk', 'Uncertainty'], ['data', 'Data & seams'], ['settings', 'Settings'], ['method', 'Methodology']] as [Tab, string][]).map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </nav>
        <div className="runbar">
          {busy && <span>⏳ {busy}</span>}
          {!busy && stale && res && <span>Inputs changed since last run</span>}
          <button className="btn" onClick={run} disabled={!!busy}>Run optimisation</button>
        </div>
      </header>
      <main>
        {error && <div className="card" style={{ borderColor: 'var(--bad)', color: 'var(--bad)', marginBottom: 12 }}>{error}</div>}
        {tab === 'plan' && <PlanTab dep={dep} res={res} st={rst} />}
        {tab === 'risk' && (
          <div>
            <div className="card" style={{ marginBottom: 16, display: 'flex', gap: 16, alignItems: 'center' }}>
              <div style={{ flex: 1 }} className="muted">
                Runs the current plan through {st.nReal} equally likely versions of the seam model (HW ± {st.sigmaHW} m, thickness ± {st.sigmaThickPct}%, quality ± {(st.sigmaQuality * 100).toFixed(0)}%,
                correlated over {st.correlationRange} m){st.priceModel === 'mean-reversion' ? ', with mean-reverting price paths' : ''}. The mining sequence stays fixed; tonnes, blend and cash flow change.
              </div>
              <button className="btn" onClick={runRisk} disabled={!!busy || !res}>Run {st.nReal} realizations</button>
            </div>
            {risk && <RiskSummary risk={risk} />}
            {risk && <RiskCharts risk={risk} st={rst} />}
          </div>
        )}
        {tab === 'data' && <DataPanel dep={dep} setDep={setDep} st={st} setSt={setSt} />}
        {tab === 'settings' && <SettingsPanel st={st} setSt={setSt} groups={groups} qualities={dep.qualityNames} />}
        {tab === 'method' && <Methodology />}
      </main>
    </>
  );
}

function PlanTab({ dep, res, st }: { dep: Deposit; res: RunResult | null; st: Settings }) {
  if (!res) return <div className="card">Running the first optimisation…</div>;
  const s = res.summary;
  const pit = res.shells.stats[res.shells.rf1Index];
  const kpis: [string, string, string][] = [
    ['NPV', money(s.npv), `${(st.discountRate * 100).toFixed(1)}% after tax`],
    ['IRR', pct(s.irr), s.paybackYears !== null ? `payback ${s.paybackYears.toFixed(1)} yr` : 'no payback'],
    ['Mine life', `${s.lifeYears} yr`, `${Math.ceil(res.plan.minedPeriods / 12)} yr mining`],
    ['Clean coal', `${M(s.totalClean)} Mt`, `ROM ${M(s.totalRom)} Mt`],
    ['Total material', `${M(s.totalBcm, 0)} Mbcm`, `SR ${f(pit ? pit.sr : NaN, 1)} BCM/ROM t`],
    ['Phases', String(res.phases.cuts.length), `${res.shells.rfs.length} nested shells`],
    ['Run time', `${((Object.values(res.timings).reduce((a, b) => a + b, 0)) / 1000).toFixed(1)} s`, `${res.bm.n.toLocaleString()} blocks`],
  ];
  return (
    <div>
      <div className="kpis">
        {kpis.map(([l, v, sub]) => (
          <div className="kpi" key={l}><div className="l">{l}</div><div className="v">{v}</div><div className="s">{sub}</div></div>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: 16, marginBottom: 16 }}>
        <div className="card"><View3D dep={dep} res={res} /></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <h2>Checks</h2>
            {res.flags.length ? <ul className="flags">{res.flags.slice(0, 12).map((x, i) => <li key={i}>{x}</li>)}{res.flags.length > 12 && <li>… {res.flags.length - 12} more</li>}</ul>
              : <ul className="flags ok"><li>✓ Coal target, BCM range and blend met in every full year.</li></ul>}
          </div>
          <div className="card">
            <h2>Phases</h2>
            <table className="t">
              <thead><tr><th>Phase</th><th>Mbcm</th><th>Clean Mt</th><th>SR</th><th>$M (RF 1)</th></tr></thead>
              <tbody>
                {res.phases.phaseStats.map((p, i) => (
                  <tr key={i}>
                    <td><span style={{ display: 'inline-block', width: 10, height: 10, background: PHASE_COLORS[i % PHASE_COLORS.length], marginRight: 6 }} />{i + 1}</td>
                    <td>{M(p.bcm, 1)}</td><td>{M(p.clean, 2)}</td><td>{p.rom > 0 ? (p.wasteBcm / p.rom).toFixed(1) : '–'}</td><td>{(p.value / 1e6).toFixed(0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">Best of {res.phases.evaluated.toLocaleString()} shell groupings by specified-case NPV.</p>
          </div>
        </div>
      </div>
      <ResultCharts res={res} st={st} />
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Yearly schedule</h2>
        <div className="scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Year</th><th>Total Mbcm</th><th>Waste Mbcm</th><th>ROM mined Mt</th><th>ROM fed Mt</th><th>Clean Mt</th><th>SR</th><th>Stockpile kt</th>
                {st.blend.map((b) => <th key={b.group + b.quality}>{b.group} {b.quality}</th>)}
                <th>Revenue $M</th><th>Op. cost $M</th><th>Tax $M</th><th>Cash flow $M</th>
              </tr>
            </thead>
            <tbody>
              {res.years.map((y) => (
                <tr key={y.year}>
                  <td>{y.year}</td><td>{M(y.bcm, 2)}</td><td>{M(y.wasteBcm, 2)}</td><td>{M(y.romMined, 2)}</td><td>{M(y.romFed, 2)}</td><td>{M(y.clean, 2)}</td>
                  <td>{y.sr.toFixed(1)}</td><td>{(y.stockpile / 1e3).toFixed(0)}</td>
                  {st.blend.map((b) => {
                    const v = y.quality[b.group]?.[b.quality];
                    const bad = v !== undefined && Number.isFinite(v) && Math.abs(v - b.target) > b.tolerance;
                    return <td key={b.group + b.quality} style={{ color: bad ? 'var(--bad)' : undefined }}>{f(v ?? NaN)}</td>;
                  })}
                  <td>{(y.revenue / 1e6).toFixed(0)}</td><td>{((y.miningCost + y.processingCost + y.rehandleCost) / 1e6).toFixed(0)}</td>
                  <td>{(y.tax / 1e6).toFixed(0)}</td><td>{(y.cashFlow / 1e6).toFixed(0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function RiskSummary({ risk }: { risk: RiskResult }) {
  const p = (q: number) => risk.npv[Math.round((risk.npv.length - 1) * q)];
  const below = risk.realizationNpv.filter((x) => x < risk.baseNpv).length / risk.nReal;
  return (
    <div className="kpis" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
      <div className="kpi"><div className="l">Base case NPV</div><div className="v">{money(risk.baseNpv)}</div><div className="s">one geology model</div></div>
      <div className="kpi"><div className="l">NPV P10</div><div className="v">{money(p(0.1))}</div><div className="s">90% of cases above</div></div>
      <div className="kpi"><div className="l">NPV P50</div><div className="v">{money(p(0.5))}</div><div className="s">median</div></div>
      <div className="kpi"><div className="l">NPV P90</div><div className="v">{money(p(0.9))}</div><div className="s">10% of cases above</div></div>
      <div className="kpi"><div className="l">Below base case</div><div className="v">{pct(below, 0)}</div><div className="s">of {risk.nReal} realizations</div></div>
    </div>
  );
}
