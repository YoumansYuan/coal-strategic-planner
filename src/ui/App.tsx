import { useEffect, useMemo, useRef, useState } from 'react';
import type { Inputs } from '../core/types';
import { DEFAULT_INPUTS, NOT_LG_KEYS, PB_KEYS, SCHED_KEYS, SHELL_KEYS, SIP_KEYS, UNC_KEYS } from '../core/inputs';
import type { PbRule } from '../core/pushbacks';
import { ReportView, stepStatus, type ReportData } from './Report';
import { PushbacksPanel, type PbSummary } from './PushbacksPanel';
import { SchedulePanel } from './SchedulePanel';
import { OptimisePanel, optKey, type OptOut, type RiskOut, type SipOut } from './OptimisePanel';
import type { UncResult } from '../core/stochastic';
import { UncertaintyPanel } from './UncertaintyPanel';
import { countBlocks } from '../core/blocks';
import { estimateSeconds } from '../core/lg';
import { depositFromSite } from '../core/siteModel';
import { Methodology } from './Methodology';
import { SeamViewer } from './SeamViewer';
import { InputsPanel, TabInputs } from './InputsPanel';
import { PitPanel, type AutoSummary, type LgSummary } from './PitPanel';
import { ExamplePanel } from './ExamplePanel';
import { ShellsPanel, type ShellSummary } from './ShellsPanel';
import { RunContext, RunProgress } from './Progress';
import { exportSite, isMeshes, readGz, unpackSite, type LoadedSite } from './site';
import { fmtTime } from './format';
import type { PitLimit } from '../core/limit';
import PlannerWorker from '../worker.ts?worker&inline';

type Tab = 'data' | 'inputs' | 'pit' | 'shells' | 'push' | 'sched' | 'opt' | 'unc' | 'example' | 'method';
/** Input groups (Inputs tab titles) shown again on each tab that uses them. */
/** Inputs shown on each tab: the groups whose values change that tab's result (LG inputs only on the LG tab); [title, keys] keeps only those fields. */
const TAB_GROUPS: Partial<Record<Tab, (string | [string, (keyof Inputs)[]])[]>> = {
  pit: ['Blocks', 'Wall slopes', 'Coal', 'Price and costs', 'Haul (EFH)'],
  shells: ['Nested pit shells (step 2)', ['Pushbacks (step 4)', ['pbFinalRf']]],
  unc: ['Nested pit shells (step 2)', ['Pushbacks (step 4)', ['pbFinalRf']], 'Geological uncertainty (step 3)'],
  push: [['Nested pit shells (step 2)', ['rfMin', 'discountRate', 'plantCapacity']], 'Pushbacks (step 4)'],
  sched: [['Nested pit shells (step 2)', ['discountRate', 'plantCapacity', 'fixedCost']], 'Schedule (step 5): all modes', 'Schedule mode: meet the coal target', 'Schedule mode: constant TMM', 'Schedule mode: fixed life'],
  opt: ['Schedule optimiser (step 6)', ['Nested pit shells (step 2)', ['discountRate', 'plantCapacity', 'fixedCost']], 'Schedule (step 5): all modes', 'Schedule mode: meet the coal target', 'Schedule mode: constant TMM', 'Schedule mode: fixed life'],
};
const lgPart = (i: Inputs) => JSON.stringify(Object.fromEntries(Object.entries(i).filter(([k]) => !NOT_LG_KEYS.includes(k as keyof Inputs))));
const shellPart = (i: Inputs) => lgPart(i) + JSON.stringify(SHELL_KEYS.map((k) => i[k]));
const pbPart = (i: Inputs) => lgPart(i) + JSON.stringify(PB_KEYS.map((k) => i[k]));
const uncPart = (i: Inputs) => shellPart(i) + JSON.stringify([...UNC_KEYS, 'pbFinalRf'].map((k) => i[k as keyof Inputs]));
const KEY = 'csp.inputs.v2';
const SCALE_KEY = 'csp.timeScale';
const limitKey = (site?: LoadedSite | null) => `csp.limit.${site ? site.model.name : 'none'}`;
/** The browser's own boundary if set ("null" = removed on purpose), else the site's default boundary. */
function loadLimit(site?: LoadedSite | null): PitLimit | null {
  try { const raw = localStorage.getItem(limitKey(site)); if (raw !== null) return JSON.parse(raw); } catch { /* ignore */ }
  return site?.model.limit ?? null;
}

const inputsKey = (site?: LoadedSite | null) => (site ? `${KEY}.site.${site.model.name}` : KEY);
/** Only keys that exist in Inputs (old presets carry other keys). */
function clean(p: Record<string, unknown> | undefined): Partial<Inputs> {
  const out: Partial<Inputs> = {};
  for (const k of Object.keys(DEFAULT_INPUTS) as (keyof Inputs)[]) if (p && typeof p[k] === typeof DEFAULT_INPUTS[k]) (out as Record<string, unknown>)[k] = p[k];
  return out;
}
/** Starting values: generic defaults, then the site's private preset (encrypted inside the site build). */
export function baseInputs(site?: LoadedSite | null): Inputs {
  return { ...DEFAULT_INPUTS, ...clean(site?.model.settings as Record<string, unknown> | undefined) };
}
function loadInputs(site?: LoadedSite | null): Inputs {
  try {
    const raw = localStorage.getItem(inputsKey(site));
    if (raw) return { ...baseInputs(site), ...clean(JSON.parse(raw)) };
  } catch { /* ignore */ }
  return baseInputs(site);
}

export function App({ site: initialSite }: { site?: LoadedSite | null }) {
  const [site, setSite] = useState<LoadedSite | null>(initialSite ?? null);
  const [tab, setTab] = useState<Tab>(initialSite ? 'inputs' : 'data');
  const [inp, setInp] = useState<Inputs>(() => loadInputs(initialSite));
  const [limit, setLimit] = useState<PitLimit | null>(() => loadLimit(initialSite));
  const [runLimit, setRunLimit] = useState<PitLimit | null>(null);
  const [res, setRes] = useState<LgSummary | null>(null);
  const [runInp, setRunInp] = useState<Inputs | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const [runStart, setRunStart] = useState(0);
  const [prog, setProg] = useState<{ frac: number | null; to: number | null; limitS: number | null; at: number }>({ frac: null, to: null, limitS: null, at: 0 });
  const beginRun = (j: string) => { setJob(j); setRunStart(performance.now()); setProg({ frac: null, to: null, limitS: null, at: performance.now() }); };
  /** last optimiser result: kept here so it survives switching tabs */
  const [optOut, setOptOut] = useState<OptOut | null>(null);
  const [riskOut, setRiskOut] = useState<RiskOut | null>(null);
  const [sipOut, setSipOut] = useState<SipOut | null>(null);
  const [reportGate, setReportGate] = useState(false);
  const [report, setReport] = useState<ReportData | null>(null);
  const [autoRes, setAutoRes] = useState<AutoSummary | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [shRes, setShRes] = useState<ShellSummary | null>(null);
  const [shInp, setShInp] = useState<Inputs | null>(null);
  const [shLimit, setShLimit] = useState<PitLimit | null>(null);
  const [pbRes, setPbRes] = useState<PbSummary | null>(null);
  const [pbInp, setPbInp] = useState<Inputs | null>(null);
  const [pbLimit, setPbLimit] = useState<PitLimit | null>(null);
  const [pbFactor, setPbFactor] = useState(() => Number(localStorage.getItem('csp.pbFactor')) || 2.5);
  const [uRes, setURes] = useState<UncResult | null>(null);
  const [uInp, setUInp] = useState<Inputs | null>(null);
  const [uLimit, setULimit] = useState<PitLimit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(() => Number(localStorage.getItem(SCALE_KEY)) || 1.3);
  const worker = useRef<Worker | null>(null);
  const listeners = useRef(new Set<(m: { type: string; [k: string]: unknown }) => void>());
  const started = useRef(0);
  const estRef = useRef(0);
  const cntRef = useRef(1);

  useEffect(() => {
    try { localStorage.setItem(inputsKey(site), JSON.stringify(inp)); } catch { /* ignore */ }
  }, [inp, site]);
  useEffect(() => {
    try { localStorage.setItem(limitKey(site), JSON.stringify(limit)); } catch { /* ignore */ }
  }, [limit, site]);

  const dep = useMemo(() => (site?.topo ? depositFromSite(site.model, site.view.map((v) => v.intervals)) : null), [site]);
  // the worker never needs the 3D display meshes: leave them out of every message (structured clone of ~7 MB)
  const workerModel = useMemo(() => { if (!site) return null; const { display: _d, ...m } = site.model; return m; }, [site]);
  const count = useMemo(() => (dep ? countBlocks(dep, inp) : null), [dep, inp.blockSize, inp.benchHeight, inp.benchRefElevation, inp.maxDepth]); // eslint-disable-line react-hooks/exhaustive-deps
  const est = count ? estimateSeconds(count.blocks, scale) : 0;
  // nested shells take about shellFactor x the LG run time (learned from the last shells run in this browser)
  const [shellFactor, setShellFactor] = useState(() => Number(localStorage.getItem('csp.shellFactor')) || 1.5);

  const [exporting, setExporting] = useState(false);
  const [exportName, setExportName] = useState('');
  const doExport = async () => {
    if (!site) return;
    const name = exportName.trim() || site.model.name;
    setExporting(true);
    try {
      const blob = await exportSite(site, name, inp, limit);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${name.replace(/[\\/:*?"<>|]+/g, '_')}.json.gz`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setExporting(false);
  };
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
      setInp(loadInputs(s));
      setLimit(loadLimit(s));
      setRes(null);
      setAutoRes(null);
      setShRes(null);
      setPbRes(null);
      setURes(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  const getWorker = () => {
    if (!worker.current) {
      const w = new PlannerWorker();
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') { setBusy(m.text); setProg({ frac: m.frac ?? null, to: m.to ?? null, limitS: m.limitS ?? null, at: performance.now() }); }
        else if (m.type === 'autoBusy') setAutoBusy(true);
        else if (m.type === 'auto') { setAutoRes(m.res); setAutoBusy(false); }
        else if (m.type === 'result') {
          setRes(m.res);
          setAutoRes(null);
          setBusy(null);
          const secs = (performance.now() - started.current) / 1000;
          if (estRef.current > 0 && secs > 3) {
            const s = Math.min(5, Math.max(0.3, (scale * secs) / estRef.current));
            setScale(s);
            try { localStorage.setItem(SCALE_KEY, String(s)); } catch { /* ignore */ }
          }
        } else if (m.type === 'unc') {
          setURes(m.res);
          setBusy(null);
          const t = m.res.times as UncResult['times'];
          const per = (t.fields + t.coal + t.eval) / 1000 / Math.max(1, m.res.p.n);
          try { localStorage.setItem('csp.uncPer', String(per / Math.max(0.1, cntRef.current / 889e3))); } catch { /* ignore */ }
        } else if (m.type === 'shells') {
          setShRes(m.res);
          if (!m.quiet) setBusy(null);
          const t = m.res.times as { solve: number; npv: number };
          const secs = (t.solve + t.npv) / 1000;
          if (estRef.current > 0 && secs > 3) {
            const f = Math.min(10, Math.max(0.3, secs / estRef.current));
            setShellFactor(f);
            try { localStorage.setItem('csp.shellFactor', String(f)); } catch { /* ignore */ }
          }
        } else if (m.type === 'pushbacks') {
          setPbRes(m.res);
          setBusy(null);
          const t = m.res.times as { shells: number; choose: number; width: number };
          const secs = (t.shells + t.choose + t.width) / 1000;
          if (estRef.current > 0 && secs > 3) {
            const f = Math.min(20, Math.max(0.3, secs / estRef.current));
            setPbFactor(f);
            try { localStorage.setItem('csp.pbFactor', String(f)); } catch { /* ignore */ }
          }
        } else if (m.type === 'optimise') { setBusy(null); setOptOut(m.none ? null : { res: m.res, rule: m.rule, viz: m.viz, ruleViz: m.ruleViz, key: m.key }); setRiskOut(null); setSipOut(null); }
        else if (m.type === 'sip') { setBusy(null); setSipOut(m.none ? { none: m.none as string } : { res: m.res, check: m.check, viz: m.viz, key: m.key, sipKey: m.sipKey, solveMs: m.solveMs } as SipOut); }
        else if (m.type === 'report') { setBusy(null); setReport(m.data as ReportData); }
        else if (m.type === 'schedRisk') { setBusy(null); setRiskOut(m.none ? { none: m.none as string } : { res: m.res, key: m.key, uncKey: m.uncKey }); }
        else if (m.type === 'error') { setError(m.text); setBusy(null); }
        listeners.current.forEach((fn) => fn(m));
      };
      worker.current = w;
    }
    return worker.current;
  };
  const run = () => {
    if (!site) return;
    setError(null);
    setBusy('Starting');
    beginRun('lg');
    // the same LG inputs give the same pit: the worker keeps its shells, so keep their table too
    if (!runInp || lgPart(runInp) !== lgPart(inp) || JSON.stringify(runLimit) !== JSON.stringify(limit)) setShRes(null);
    setRunInp(inp);
    setRunLimit(limit);
    started.current = performance.now();
    estRef.current = est;
    getWorker().postMessage({ type: 'run', model: workerModel, inp, limit });
    setTab('pit');
  };
  const runShells = () => {
    if (!site) return;
    setError(null);
    setBusy('Starting');
    beginRun('shells');
    if (!res || !runInp || lgPart(runInp) !== lgPart(inp) || JSON.stringify(runLimit) !== JSON.stringify(limit)) {
      setRunInp(inp);
      setRunLimit(limit);
      started.current = performance.now();
      estRef.current = est;
    }
    estRef.current = est;
    setShInp(inp);
    setShLimit(limit);
    getWorker().postMessage({ type: 'shells', model: workerModel, inp, limit });
  };
  const runPb = () => {
    if (!site) return;
    setError(null);
    setBusy('Starting');
    beginRun('pb');
    if (!res || !runInp || lgPart(runInp) !== lgPart(inp) || JSON.stringify(runLimit) !== JSON.stringify(limit)) {
      setRunInp(inp);
      setRunLimit(limit);
    }
    estRef.current = est;
    setPbInp(inp);
    setPbLimit(limit);
    getWorker().postMessage({ type: 'pushbacks', model: workerModel, inp, limit });
  };
  const runUnc = () => {
    if (!site) return;
    setError(null);
    setBusy('Starting');
    beginRun('unc');
    if (!res || !runInp || lgPart(runInp) !== lgPart(inp) || JSON.stringify(runLimit) !== JSON.stringify(limit)) {
      setRunInp(inp);
      setRunLimit(limit);
    }
    if (!shRes || !shInp || shellPart(shInp) !== shellPart(inp) || JSON.stringify(shLimit) !== JSON.stringify(limit)) {
      setShInp(inp);
      setShLimit(limit);
    }
    estRef.current = 0;
    cntRef.current = count?.blocks ?? 1;
    setUInp(inp);
    setULimit(limit);
    getWorker().postMessage({ type: 'unc', model: workerModel, inp, limit });
  };
  const JOBS: Record<string, string> = { optimise: 'opt', schedRisk: 'risk', sip: 'sip', report: 'report' };
  const ask = (msg: object) => {
    const t = (msg as { type?: string }).type;
    if (t && JOBS[t]) beginRun(JOBS[t]);
    getWorker().postMessage(msg);
  };
  const subscribe = (fn: (m: { type: string; [k: string]: unknown }) => void) => {
    listeners.current.add(fn);
    return () => { listeners.current.delete(fn); };
  };
  const lgSurf = useMemo(() => (res ? { grid: res.grid, z: res.surface } : undefined), [res]);
  const stale = !!res && !!runInp && (lgPart(runInp) !== lgPart(inp) || JSON.stringify(runLimit) !== JSON.stringify(limit));
  const uStale = !!uRes && !!uInp && (uncPart(uInp) !== uncPart(inp) || JSON.stringify(uLimit) !== JSON.stringify(limit));
  // uncertainty run time: per realisation (learned, per 889k blocks, about 0.45 s in a browser) + one LG solve (Stage B) + one per map run
  const uncPer = (Number(localStorage.getItem('csp.uncPer')) || 0.45) * ((count?.blocks ?? 0) / 889e3);
  const pbStale = !!pbRes && !!pbInp && (pbPart(pbInp) !== pbPart(inp) || JSON.stringify(pbLimit) !== JSON.stringify(limit));
  const shStale = !!shRes && !!shInp && (shellPart(shInp) !== shellPart(inp) || JSON.stringify(shLimit) !== JSON.stringify(limit));

  const tabs: [Tab, string][] = [['data', 'Data'], ['inputs', 'Inputs'], ['pit', 'Pit limit (LG)'], ['shells', 'Pit shells (RF)'], ['unc', 'Uncertainty'], ['push', 'Pushbacks'], ['sched', 'Schedule'], ['opt', 'Optimiser'], ['example', 'Check example'], ['method', 'Methodology']];
  return (
    <RunContext.Provider value={{ busy, job, frac: prog.frac, to: prog.to, limitS: prog.limitS, at: prog.at, start: runStart }}>
      <header className="top">
        <h1>Coal <span>Strategic</span> Planner</h1>
        <nav className="tabs">
          {tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </nav>
        <div className="runbar">
          {busy && <RunProgress compact />}
          {!busy && stale && <span>Inputs changed since the last run</span>}
          {!busy && count && <span>{inp.blockSize} m blocks · {count.blocks.toLocaleString()} blocks · LG about {fmtTime(est)}</span>}
          <button className="btn" onClick={run} disabled={!!busy || !dep}>Run LG pit limit</button>
          <button className="btn ghost" onClick={() => setReportGate(true)} disabled={!!busy || !site}>Report</button>
        </div>
      </header>
      {reportGate && (() => {
        const ok = optOut && optOut.key === optKey(inp, pbRes);
        const steps = stepStatus({
          res: !!res, lgStale: stale, auto: !!autoRes, sh: !!shRes, shStale, unc: !!uRes, uStale, pb: !!pbRes, pbStale,
          opt: !!optOut, optStale: !ok || pbStale,
          risk: !!riskOut && 'res' in riskOut, riskStale: !ok || uStale || (!!riskOut && 'res' in riskOut && riskOut.key !== optOut?.key),
          sip: !!sipOut && 'res' in sipOut, sipStale: !ok || uStale || (!!sipOut && 'res' in sipOut && (sipOut.key !== optOut?.key || sipOut.sipKey !== JSON.stringify(SIP_KEYS.map((k) => inp[k])))),
        });
        const bad = steps.filter((x) => x.state !== 'ok').length;
        const rule = ((localStorage.getItem('csp.pbRule') as PbRule) || 'npv');
        const go = () => { setReportGate(false); setBusy('Preparing the report'); ask({ type: 'report', plan: pbRes && !pbStale ? pbRes.chosen[rule] : -1, sched: Object.fromEntries(SCHED_KEYS.map((k) => [k, inp[k]])), finalRf: inp.pbFinalRf }); };
        return (
          <div className="modal-back" onClick={() => setReportGate(false)}>
            <div className="card modal" onClick={(e) => e.stopPropagation()}>
              <h2 style={{ marginTop: 0 }}>General report: steps run</h2>
              <p className="muted" style={{ marginTop: 0 }}>The report shows what each step did to the pit against the design pit shell. Steps not run (or run with older inputs) are left out or marked in the report.</p>
              <table className="kpi"><tbody>{steps.map((x) => (
                <tr key={x.name}><td>{x.state === 'ok' ? '✓' : x.state === 'stale' ? '⚠' : '✗'}</td><td><b>{x.name}</b></td><td className="muted">{x.tab}</td>
                  <td style={{ color: x.state === 'ok' ? 'var(--good, #2e7d32)' : 'var(--bad)' }}>{x.state === 'ok' ? 'done' : x.state === 'stale' ? 'inputs changed since the run: run again' : `not run: ${x.note}`}</td></tr>))}</tbody></table>
              <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end' }}>
                <button onClick={() => setReportGate(false)}>Cancel</button>
                <button className="btn" onClick={go} disabled={!res}>{bad ? `Make the report anyway (${bad} step${bad > 1 ? 's' : ''} missing or out of date)` : 'Make the report'}</button>
              </div>
            </div>
          </div>
        );
      })()}
      {report && site && <ReportView onClose={() => setReport(null)} r={{ siteName: site.model.name, inp, res: stale ? null : res, auto: stale ? null : autoRes, sh: shStale ? null : shRes, unc: uStale ? null : uRes, pb: pbStale ? null : pbRes, opt: optOut && optOut.key === optKey(inp, pbRes) && !pbStale ? optOut : null, risk: riskOut, sip: sipOut, data: report }} />}
      <main>
        {error && <div className="card" style={{ borderColor: 'var(--bad)', color: 'var(--bad)', marginBottom: 12 }}>{error}</div>}
        {tab === 'data' && (
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: site ? 10 : 0 }}>
              <h2 style={{ margin: 0, flex: 1 }}>
                {site ? <>Site model: {site.model.name} · {site.model.seams.length} seams · 3D meshes {site.meshes ? 'yes' : 'no'} · design pit shell {site.pitShell ? 'yes' : 'no'} · topo {site.topo ? 'yes' : <span style={{ color: 'var(--bad)' }}>missing</span>} · {site.model.grid.dx} m columns</> : 'Site model'}
              </h2>
              <label className="btn ghost" style={{ cursor: 'pointer' }}>
                Load site model (.json.gz)
                <input type="file" accept=".gz" multiple style={{ display: 'none' }} onChange={async (e) => { const fs = [...(e.target.files ?? [])].sort((a, b) => Number(a.name.includes('mesh')) - Number(b.name.includes('mesh'))); for (const f of fs) await loadSiteFile(f); }} />
              </label>
              {site && <input className="export-name" value={exportName} placeholder={`Export name (${site.model.name})`} onChange={(e) => setExportName(e.target.value)} style={{ width: 210 }} title="Name stored in the exported file. Inputs are kept per site name in this browser, so a new name starts from the exported settings." />}
              {site && <button className="btn ghost" onClick={doExport} disabled={exporting} title="One .json.gz with this site model, its 3D meshes, all current inputs (as the file's preset) and the pit limit boundary in use. Results are not saved: run the steps again after loading.">{exporting ? 'Exporting…' : 'Export site (.json.gz)'}</button>}
            </div>
            {site
              ? <SeamViewer grid={site.model.grid} seams={site.view} pitShell={site.pitShell} topo={site.topo} meshes={site.meshes} lgPit={lgSurf} />
              : <p className="muted" style={{ margin: 0 }}>A site model is the compact form of the Hexagon DXFs (seam solids, topo, design pit shell), made once with scripts/siteModel.ts; one file can also hold the 3D display meshes. It loads in seconds and shows every seam in 3D.</p>}
          </div>
        )}
        {tab === 'inputs' && <InputsPanel inp={inp} setInp={setInp} base={baseInputs(site)} preset={!!site?.model.settings} count={count} est={est} modelCell={site?.model.grid.dx} limit={limit} setLimit={setLimit} grid={site?.model.grid} siteLimit={site?.model.limit ?? null} />}
        {['pit', 'shells', 'unc', 'push', 'sched'].includes(tab) && site && (
          <TabInputs key={tab} id={tab} inp={inp} setInp={setInp} base={baseInputs(site)} groups={TAB_GROUPS[tab] ?? []} />
        )}
        {tab === 'pit' && (
          res && site
            ? <PitPanel res={res} auto={autoRes} autoBusy={autoBusy} inp={runInp ?? inp} limit={runLimit} wasteDensity={inp.wasteDensity} site={site} ask={ask} subscribe={subscribe} busy={!!busy} />
            : <div className="card">{busy ? <RunProgress /> : site ? <>Check the <b>Inputs</b> tab, then press <b>Run LG pit limit</b> (about {fmtTime(est)}).</> : 'Load a site model on the Data tab first.'}</div>
        )}
        {tab === 'shells' && (site
          ? <ShellsPanel setFinalRf={(rf) => setInp({ ...inp, pbFinalRf: rf })} sh={shStale && busy ? null : shRes} lg={res} inp={inp} shInp={shInp} stale={shStale} limit={shLimit ?? limit} wasteDensity={inp.wasteDensity} run={runShells} busy={busy} runInfo={count ? `${inp.blockSize} m blocks (${count.blocks.toLocaleString()}) · about ${fmtTime((stale || !res ? est : 0) + est * shellFactor)}${stale || !res ? ' incl. the LG run' : ''}` : ''} ask={ask} subscribe={subscribe} />
          : <div className="card">Load a site model on the Data tab first.</div>)}
        {tab === 'push' && (site
          ? <PushbacksPanel site={site} pb={pbStale && busy ? null : pbRes} lg={res} inp={inp} pbInp={pbInp} stale={pbStale} limit={pbLimit ?? limit} wasteDensity={inp.wasteDensity} run={runPb} busy={busy} ask={ask} subscribe={subscribe}
              runInfo={count ? `${inp.blockSize} m blocks (${count.blocks.toLocaleString()}) · about ${fmtTime((stale || !res ? est : 0) + est * pbFactor)}${stale || !res ? ' incl. the LG run' : ''}` : ''} />
          : <div className="card">Load a site model on the Data tab first.</div>)}
        {tab === 'sched' && (site
          ? <SchedulePanel site={site} setMode={(m) => setInp({ ...inp, schedMode: m })} pb={pbStale && busy ? null : pbRes} pbStale={pbStale} inp={inp} ask={ask} subscribe={subscribe} busy={busy} />
          : <div className="card">Load a site model on the Data tab first.</div>)}
        {tab === 'opt' && (site
          ? <OptimisePanel out={optOut} risk={riskOut} sip={sipOut} uncRun={!!uRes} uncStale={uStale} site={site} pb={pbStale && busy ? null : pbRes} pbStale={pbStale} inp={inp} ask={ask} subscribe={subscribe} busy={busy} />
          : <div className="card">Load a site model on the Data tab first.</div>)}
        {tab === 'unc' && (site
          ? (() => {
            const needLg = stale || !res, needSh = needLg || shStale || !shRes;
            const tot = (needLg ? est : 0) + (needSh ? est * shellFactor : 0) + inp.uncReal * uncPer + est * (1 + inp.uncMapReal);
            const info = count ? `${inp.blockSize} m blocks (${count.blocks.toLocaleString()}) · ${inp.uncReal} realisations${inp.uncMapReal ? ` + ${inp.uncMapReal} LG runs` : ''} · about ${fmtTime(tot)}${needSh ? (needLg ? ' incl. LG and shells' : ' incl. the shells') : ''}` : '';
            return <UncertaintyPanel res={uStale && busy ? null : uRes} inp={inp} setInp={setInp} uInp={uInp} stale={uStale} run={runUnc} busy={busy} runInfo={info} grid={res?.grid ?? null} limit={uLimit ?? limit} ask={ask} subscribe={subscribe} />;
          })()
          : <div className="card">Load a site model on the Data tab first.</div>)}
        {tab === 'example' && <ExamplePanel />}
        {tab === 'method' && <Methodology />}
      </main>
    </RunContext.Provider>
  );
}
