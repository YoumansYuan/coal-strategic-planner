import { useEffect, useMemo, useRef, useState } from 'react';
import type { Deposit, Settings } from '../core/types';
import type { RunResult } from '../core/pipeline';
import type { RiskResult } from '../core/stochastic';
import { DEFAULT_SETTINGS } from '../core/settings';
import { WastePanel } from './WastePanel';
import { makeDemoDeposit } from '../core/demo';
import { groupsOf } from '../core/content';
import { View3D } from './View3D';
import { ResultCharts, RiskCharts } from './Charts';
import { SettingsPanel } from './SettingsPanel';
import { DataPanel } from './DataPanel';
import { Methodology } from './Methodology';
import { StochasticPanel, type StochResult } from './StochasticPanel';
import { SeamViewer } from './SeamViewer';
import { isMeshes, readGz, unpackSite, type LoadedSite } from './site';
import { depositFromSite, type SeamProps } from '../core/siteModel';
import { effectiveDeposit, effectiveSettings } from '../core/toggles';
import PlannerWorker from '../worker.ts?worker&inline';
import { M, money, pct, f, PHASE_COLORS } from './format';

type Tab = 'plan' | 'risk' | 'data' | 'settings' | 'method';
const KEY = 'csp.settings.v1';

/** Settings key: one per real site, so a site's preset and edits never mix with the demo. */
const settingsKey = (site?: LoadedSite | null) => (site ? `${KEY}.site.${site.model.name}` : KEY);
/** Starting values: generic defaults, then the site's private preset (embedded, encrypted) if any. */
function baseSettings(site?: LoadedSite | null): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS, ...(site?.model.settings ?? {}) };
  if (site) { s.cellSize = site.model.grid.dx; if (site.pitShell && !site.model.settings?.pitMode) s.pitMode = 'design'; }
  return s;
}
function loadSettings(site?: LoadedSite | null): Settings {
  try {
    const raw = localStorage.getItem(settingsKey(site));
    if (raw) return { ...baseSettings(site), ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return baseSettings(site);
}

const propsKey = (name: string) => `csp.seams.${name}`;
function loadProps(name: string): SeamProps[] {
  try { return JSON.parse(localStorage.getItem(propsKey(name)) ?? '[]'); } catch { return []; }
}
function siteDeposit(site: LoadedSite): Deposit | null {
  if (!site.topo) return null;
  const props = loadProps(site.model.name);
  const qn = [...new Set(props.flatMap((p) => Object.keys(p.quality)))];
  return depositFromSite(site.model, props, qn.length ? qn : ['Ash %']).deposit;
}

export function App({ site: initialSite }: { site?: LoadedSite | null }) {
  const [site, setSite] = useState<LoadedSite | null>(initialSite ?? null);
  const [tab, setTab] = useState<Tab>(initialSite ? 'data' : 'plan');
  const [st, setSt] = useState<Settings>(() => loadSettings(initialSite));
  const [dep, setDep] = useState<Deposit>(() => (initialSite && siteDeposit(initialSite)) || makeDemoDeposit(loadSettings().cellSize));
  const [res, setRes] = useState<RunResult | null>(null);
  const [risk, setRisk] = useState<RiskResult | null>(null);
  const [stoch, setStoch] = useState<StochResult | null>(null);
  const [planSrc, setPlanSrc] = useState<'conv' | 'stoch'>('conv');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const worker = useRef<Worker | null>(null);
  const runSt = useRef<Settings>(st);

  useEffect(() => {
    try { localStorage.setItem(settingsKey(site), JSON.stringify(st)); } catch { /* ignore */ }
    setStale(true);
  }, [st]);
  useEffect(() => { setStale(true); setRisk(null); setStoch(null); setPlanSrc('conv'); }, [dep]);
  // remember the seam table of a real site in this browser
  useEffect(() => {
    if (site && dep.name === site.model.name)
      try {
        localStorage.setItem(propsKey(site.model.name), JSON.stringify(dep.seams.map((x) => ({ name: x.name, density: x.density, yield: x.yield, group: x.group, quality: x.quality }))));
      } catch { /* ignore */ }
  }, [dep, site]);
  const siteNoTopo = !!site && !site.topo;
  const loadSiteFile = async (f: File) => {
    try {
      const x = await readGz(new Uint8Array(await f.arrayBuffer()));
      if (isMeshes(x)) {
        if (!site) throw new Error('Load the site model (.json.gz) before its display meshes.');
        setSite({ ...site, meshes: x });
        return;
      }
      const s = unpackSite(x);
      setSite(s);
      setSt(loadSettings(s));
      const d = siteDeposit(s);
      if (d) setDep(d);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const getWorker = () => {
    if (!worker.current) {
      const w = new PlannerWorker();
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') setBusy(m.text);
        else if (m.type === 'result') { setRes(m.res); setRisk(null); setStoch(null); setPlanSrc('conv'); setBusy(null); setStale(false); }
        else if (m.type === 'stochastic') { setStoch(m.stoch); setBusy(null); }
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
    const eff = effectiveSettings(st);
    runSt.current = eff;
    getWorker().postMessage({ type: 'run', dep: effectiveDeposit(dep, st), st: eff });
  };
  const runRisk = () => {
    setError(null);
    setBusy('Starting realizations');
    getWorker().postMessage({ type: 'risk', st: effectiveSettings(st) });
  };
  const runStoch = () => {
    setError(null);
    setBusy('Starting stochastic optimisation');
    getWorker().postMessage({ type: 'stochastic', st: effectiveSettings(st) });
  };
  // first run on load
  useEffect(() => { if (!site) run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
        {tab === 'plan' && (
          <>
            {stoch && (
              <div className="card" style={{ marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center' }}>
                <span className="muted">Schedule shown:</span>
                <div className="seg">
                  <button className={planSrc === 'conv' ? 'on' : ''} onClick={() => setPlanSrc('conv')}>Conventional (LG + heuristic)</button>
                  <button className={planSrc === 'stoch' ? 'on' : ''} onClick={() => setPlanSrc('stoch')}>Stochastic SA</button>
                </div>
                <span className="muted">{planSrc === 'stoch' ? 'Base geology model, stochastic plan. Expected values over realizations are on the Uncertainty tab.' : ''}</span>
              </div>
            )}
            {site && !siteNoTopo && !res
              ? <div className="card">Site model <b>{site.model.name}</b> is loaded ({site.model.seams.length} seams). Check the seam table and Settings (prices, costs, targets), then press <b>Run optimisation</b>. With the pit shell as the limit (design mode) a run takes about 1-2 minutes.</div>
              : siteNoTopo && !res
              ? <div className="card">Site model <b>{site!.model.name}</b> is loaded ({site!.model.seams.length} seams, pit shell {site!.pitShell ? 'yes' : 'no'}) but has no topography yet, so tonnes, waste and the schedule can't be computed. See the seams in 3D on the Data &amp; seams tab.</div>
              : <PlanTab dep={dep} res={planSrc === 'stoch' && stoch ? stoch.view : res} st={rst} />}
          </>
        )}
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
            <div className="card" style={{ margin: '16px 0', display: 'flex', gap: 16, alignItems: 'center' }}>
              <div style={{ flex: 1 }} className="muted">
                <b>Optimise under uncertainty</b> (COSMO-style simultaneous stochastic optimisation). Panels of {st.panelSize} m inside the largest shell are moved between years by
                simulated annealing ({st.saIterations}k moves) to maximise expected NPV over {st.nReal} realizations, with soft penalties for coal, BCM and blend targets.
                Slopes stay hard constraints. The result is compared with the conventional plan on {st.nReal} new realizations.
              </div>
              <button className="btn" onClick={runStoch} disabled={!!busy || !res}>Optimise under uncertainty</button>
            </div>
            {stoch && <StochasticPanel stoch={stoch} st={rst} />}
          </div>
        )}
        {tab === 'data' && (
          <>
            <div className="card" style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: site ? 10 : 0 }}>
                <h2 style={{ margin: 0, flex: 1 }}>
                  {site ? <>Site model: {site.model.name} · {site.model.seams.length} seams · pit shell {site.pitShell ? 'yes' : 'no'} · topo {site.topo ? 'yes' : <span style={{ color: 'var(--bad)' }}>missing</span>}</> : 'Site model'}
                </h2>
                <label className="btn ghost" style={{ cursor: 'pointer' }}>
                  Load site model (.json.gz)
                  <input type="file" accept=".gz" multiple style={{ display: 'none' }} onChange={async (e) => { const fs = [...(e.target.files ?? [])].sort((a, b) => Number(a.name.includes('mesh')) - Number(b.name.includes('mesh'))); for (const f of fs) await loadSiteFile(f); }} />
                </label>
              </div>
              {site
                ? <SeamViewer grid={site.model.grid} seams={site.view} pitShell={site.pitShell} topo={site.topo} meshes={site.meshes} dumps={st.wasteModule ? site.model.dumps : undefined} />
                : <p className="muted" style={{ margin: 0 }}>A site model is the compact form of the Hexagon DXFs (made once with scripts/siteModel.ts). It loads in seconds and shows every seam in 3D.</p>}
            </div>
            <DataPanel dep={dep} setDep={setDep} st={st} setSt={setSt} />
          </>
        )}
        {tab === 'settings' && <SettingsPanel st={st} setSt={setSt} defaults={baseSettings(site)} preset={!!site?.model.settings} groups={groups} qualities={dep.qualityNames} />}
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
    ['Phases', String(res.phases.cuts.length), res.runSt?.phaseMode === 'strips' ? `strips advancing to ${res.runSt.advanceAzimuth}°` : `${res.shells.rfs.length} nested shells`],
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
            <p className="muted">{res.runSt?.phaseMode === 'strips' ? 'Strips across the advance, each closed for slopes and mined to the floor before the next.' : `Best of ${res.phases.evaluated.toLocaleString()} shell groupings by specified-case NPV.`}</p>
          </div>
        </div>
      </div>
      <ResultCharts res={res} st={st} />
      {res.waste && <WastePanel res={res} st={st} />}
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
