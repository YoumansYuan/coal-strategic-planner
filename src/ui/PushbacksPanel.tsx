import { RunProgress } from './Progress';
import { useEffect, useMemo, useState } from 'react';
import type { Inputs } from '../core/types';
import { SR_MODES, stripRatio, type PitStats, type SectionData, type SrMode } from '../core/lg';
import type { PbPlan, PbRule, PushbackResult } from '../core/pushbacks';
import type { YearRow } from '../core/shells';
import type { PitLimit } from '../core/limit';
import { SectionCanvas, shellColor, type LgSummary } from './PitPanel';
import { ShellPlan } from './ShellsPanel';
import { SeamViewer } from './SeamViewer';
import type { LoadedSite } from './site';
import { sampleSurface } from '../core/grid';
import type { Grid } from '../core/types';
import { fmtTime } from './format';

export type PbSummary = Omit<PushbackResult, 'plans'> & { plans: Omit<PbPlan, 'phaseOf'>[] };
type Msg = { type: string; [k: string]: unknown };

const n0 = (x: number) => Math.round(x).toLocaleString();
const n1 = (x: number, d = 1) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const Mx = (x: number, d = 1) => n1(x / 1e6, d);

export function PushbacksPanel({ pb, lg, inp, pbInp, stale, limit, wasteDensity, run, busy, runInfo, ask, subscribe, site }: {
  site: LoadedSite; pb: PbSummary | null; lg: LgSummary | null; inp: Inputs; pbInp: Inputs | null; stale: boolean; limit: PitLimit | null; wasteDensity: number;
  run: () => void; busy: string | null; runInfo: string; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void;
}) {
  const [rule, setRuleState] = useState<PbRule>(() => (localStorage.getItem('csp.pbRule') as PbRule) || 'npv');
  const setRule = (r: PbRule) => { setRuleState(r); try { localStorage.setItem('csp.pbRule', r); } catch { /* ignore */ } };
  const [srMode, setSrModeState] = useState<SrMode>(() => (localStorage.getItem('csp.srMode') as SrMode) || 'bcm');
  const setSrMode = (m: SrMode) => { setSrModeState(m); try { localStorage.setItem('csp.srMode', m); } catch { /* ignore */ } };
  const k = pbInp ?? inp;
  const idx = pb ? pb.chosen[rule] : -1;
  const plan = pb && idx >= 0 ? pb.plans[idx] : null;
  const sr = (x: PitStats) => { const v = stripRatio(x, srMode, wasteDensity); return Number.isFinite(v) ? v.toFixed(2) : '–'; };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ margin: 0, flex: 1 }}>Pushbacks (phases)</h2>
          {stale && pb && <span className="muted">Inputs changed since these pushbacks were run</span>}
          {!busy && runInfo && <span className="muted">{runInfo}</span>}
          <button className="btn" onClick={run} disabled={!!busy}>Run pushbacks</button>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          The final pit ({inp.pbFinalRf >= 1 ? 'RF 1.0 = the LG pit' : `the RF ${inp.pbFinalRf} shell`}) is cut into {inp.nPushbacks} phases, mined inside out, each phase top bench down. Phases come from nested shells from RF {inp.rfMin} to {Math.min(1, inp.pbFinalRf)} in steps of {inp.pbRfStep}; a shell increment with more clean coal than the pit's total / {inp.nPushbacks} is cut into slices along strike, and both strike directions are tried.
          Minimum pushback width {inp.pbMinWidth} m on every bench. Same clock as the shells tab: {k.plantCapacity} Mt clean coal per year, {(k.discountRate * 100).toFixed(1)}% discount, no BCM limit (the Schedule tab adds the mining capacity, bench lag and stockpile).
          Runs the LG pit first if the inputs changed{lg ? '' : ' (no LG run yet)'}.
        </p>
        {busy && <RunProgress job="pb" />}
      </div>
      {pb && plan && (
        <>
          <div className="card">
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
              <h2 style={{ margin: 0, flex: 1 }}>Phases</h2>
              <span className="muted">Phase boundaries:</span>
              <div className="seg">
                <button className={rule === 'npv' ? 'on' : ''} onClick={() => setRule('npv')} title="Boundaries chosen by dynamic programming for the highest NPV in phase order">Highest NPV</button>
                <button className={rule === 'equal' ? 'on' : ''} onClick={() => setRule('equal')} title="Each boundary at the shell or slice closest to an equal share of the clean coal">Equal clean coal</button>
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}><table className="t" style={{ fontSize: 12.5 }}>
              <thead><tr><th>Phase</th><th>Outer shell RF</th><th>Strike slices</th><th>Blocks</th><th>TMM Mbcm</th><th>Waste Mbcm</th><th>ROM Mt</th><th>Clean Mt</th>
                <th>SR <select value={srMode} onChange={(e) => setSrMode(e.target.value as SrMode)} style={{ font: 'inherit', fontSize: 12 }}>{SR_MODES.map((m) => <option key={m.k} value={m.k}>{m.label}</option>)}</select></th>
                <th>Value CAD M (undiscounted)</th><th>Years at plant capacity</th><th>Years (from – to)</th></tr></thead>
              <tbody>
                {plan.phases.map((p, q) => (
                  <tr key={q}>
                    <td><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: shellColor(q, plan.phases.length), marginRight: 6 }} />{q + 1}</td>
                    <td>{plan.phaseRf[q].toFixed(2)}</td><td style={{ maxWidth: 260 }}>{plan.phaseSlices[q] || '–'}</td>
                    <td>{n0(p.blocks)}</td><td>{Mx(p.bcm)}</td><td>{Mx(p.wasteBcm)}</td><td>{Mx(p.romT)}</td><td>{Mx(p.cleanT)}</td><td>{sr(p)}</td>
                    <td>{n0(p.value / 1e6)}</td><td>{n1(plan.years[q], 1)}</td><td>{n1(plan.start[q], 1)} – {n1(plan.start[q] + plan.years[q], 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>NPV of the final pit (RF {pb.rfs[pb.rfs.length - 1].toFixed(2)}), CAD M</h3>
            <table className="t" style={{ fontSize: 12.5, width: 'auto' }}>
              <thead><tr><th>Order</th><th>Strike slices mined</th><th>NPV before the width rule</th><th>NPV</th><th>Moved by the width rule</th><th>Narrow blocks left</th></tr></thead>
              <tbody>
                {pb.plans.map((p, i) => (
                  <tr key={i} style={{ fontWeight: i === idx ? 650 : undefined, opacity: p.rule === rule ? 1 : 0.6 }}>
                    <td>{p.rule === 'npv' ? 'Phases, highest NPV' : 'Phases, equal clean coal'}{i === idx ? ' ◀ shown' : ''}</td><td>{p.slicedShells.length ? p.dirLabel : '– (none sliced)'}</td>
                    <td>{n0(p.npvChosen / 1e6)}</td><td>{n0(p.npv / 1e6)}</td><td>{n0(p.moved.blocks)} blocks, {Mx(p.moved.bcm, 0)} Mbcm</td><td>{n0(p.moved.narrowLeft)}</td>
                  </tr>
                ))}
                <tr><td>Nested-shell order: fine shell by shell</td><td>–</td><td></td><td>{n0(pb.best / 1e6)}</td><td></td><td></td></tr>
                <tr><td>Whole-pit top-down: bench by bench</td><td>–</td><td></td><td>{n0(pb.worst / 1e6)}</td><td></td><td></td></tr>
              </tbody>
            </table>
            <p className="muted" style={{ marginBottom: 0 }}>
              {pb.rfs.length} fine shells (RF {pb.rfs[0]} to {pb.rfs[pb.rfs.length - 1]}). Increments over {Mx(pb.sliceAbove)} Mt clean ({pb.plans[idx].slicedShells.length ? `RF ${pb.plans[idx].slicedShells.map((x) => x.toFixed(2)).join(', ')}` : 'none'}) are cut into strike slices along the pit's long axis (azimuth {n0(pb.strikeAz)}°); the order shown takes the direction with the higher NPV.
              Minimum width: a block is narrow where its phase is less than {k.pbMinWidth} m wide on its bench (between the phase before and what is still standing after it; a bench that runs out to the hillside does not count). Narrow parts join the phase before, with the blocks above that their slopes need. One pass: repeating it would erode whole phases, so a few narrow blocks are left (listed) for the design to fix.
              Fine shells {fmtTime(pb.times.shells / 1000)}, boundaries {fmtTime(pb.times.choose / 1000)}, width and values {fmtTime(pb.times.width / 1000)}.
            </p>
          </div>
          <YearlyBcm rows={plan.yearly} />
          {lg && <PhaseSection lg={lg} plan={plan} idx={idx} limit={limit} ask={ask} subscribe={subscribe} busy={!!busy} />}
          {lg && <PbVsDesign pb={pb} site={site} limit={limit} ask={ask} subscribe={subscribe} busy={!!busy} />}
        </>
      )}
    </div>
  );
}

/** Mined BCM and clean coal per year in phase order: where the waste peaks are (the schedule will smooth them). */
function YearlyBcm({ rows }: { rows: YearRow[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1100, H = 230, L = 56, R = 12, T = 28, B = 30;
  const N = Math.max(1, rows.length);
  let hi = Math.max(1, ...rows.map((r) => r.bcm / 1e6));
  const raw = hi / 5, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
  hi = Math.ceil(hi / step) * step;
  const cw = (W - L - R) / N, bw = Math.max(2, Math.min(26, cw * 0.7));
  const X = (y: number) => L + y * cw;
  const Y = (v: number) => T + ((hi - v) * (H - T - B)) / hi;
  const ticks: number[] = [];
  for (let v = 0; v <= hi + 1e-9; v += step) ticks.push(v);
  const avg = rows.reduce((a, r) => a + r.bcm, 0) / N / 1e6;
  return (
    <div className="card">
      <h2>Year by year in phase order</h2>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui' }} onMouseLeave={() => setHover(null)}>
        <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>TMM per year, Mbcm (coal at the plant capacity every year)</text>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v === 0 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
        <line x1={L} x2={W - R} y1={Y(avg)} y2={Y(avg)} stroke="#555" strokeDasharray="4 3" />
        <text x={W - R} y={14} textAnchor="end" fill="#555">- - - average {n0(avg)} Mbcm / yr</text>
        {rows.map((r, y) => {
          const v = r.bcm / 1e6, h = Y(0) - Y(v), rr = Math.min(3, h, bw / 2), x = X(y) + (cw - bw) / 2;
          return (
            <g key={y}>
              <path d={`M${x},${Y(0)} V${Y(v) + rr} q0,-${rr} ${rr},-${rr} H${x + bw - rr} q${rr},0 ${rr},${rr} V${Y(0)} Z`} fill={hover === y ? '#1c5fb0' : '#257de0'} />
              {(y % Math.ceil(N / 30) === 0) && <text x={X(y) + cw / 2} y={H - B + 14} textAnchor="middle" fill="#666">{r.year}</text>}
              <rect x={X(y)} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(y)} />
            </g>
          );
        })}
        {hover !== null && rows[hover] && (() => {
          const r = rows[hover];
          const lines = [`Year ${r.year}`, `${n1(r.bcm / 1e6, 1)} Mbcm (${n1(r.wasteBcm / 1e6, 1)} waste)`, `${n1(r.cleanT / 1e6, 2)} Mt clean`, `Cash flow ${n0(r.cash / 1e6)} CAD M`];
          const bx = Math.min(X(hover) + cw + 6, W - R - 200);
          return (
            <g pointerEvents="none">
              <rect x={bx} y={T + 4} width={196} height={14 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
              {lines.map((l, i) => <text key={i} x={bx + 8} y={T + 18 + i * 14} fill="#222" fontWeight={i === 0 ? 650 : 400}>{l}</text>)}
            </g>
          );
        })()}
      </svg>
      <p className="muted" style={{ marginBottom: 0 }}>Each phase strips its own waste when its coal is mined (no pre-stripping, no BCM limit), so the BCM per year jumps where a phase with a high strip ratio starts. The Schedule tab levels it (BCM limit per year, phases overlapping with a bench lag, pre-stripping into a stockpile).</p>
    </div>
  );
}

type PbCmp = {
  rf: number; area: { both: number; finalOnly: number; designOnly: number };
  rows: { pit: PitStats; design: PitStats | null; both: PitStats; finalOnly: PitStats; designOnly: PitStats; surface: PitStats };
  surf: { grid: Grid; z: Float32Array; kind: Uint8Array };
};

/** The pushbacks' final pit against the design pit shell: overlap in BCM, clean coal and plan area, and a 3D view of both. */
function PbVsDesign({ pb, site, limit, ask, subscribe, busy }: { pb: PbSummary; site: LoadedSite; limit: PitLimit | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: boolean }) {
  const [cmp, setCmp] = useState<PbCmp | null>(null);
  useEffect(() => subscribe((m) => { if (m.type === 'pbCompare') setCmp(m as unknown as PbCmp); }), [subscribe]);
  useEffect(() => { setCmp(null); if (!busy) ask({ type: 'pbCompare' }); }, [pb, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const limitLines = useMemo(() => {
    if (!limit || !site.topo) return undefined;
    const topo = Float64Array.from(site.topo);
    return limit.polys.map((p, i) => ({ name: `Pit limit ${i + 1}`, x: p.x, y: p.y, z: p.x.map((x, q) => { const z = sampleSurface(site.model.grid, topo, x, p.y[q]); return Number.isNaN(z) ? 0 : z; }) }));
  }, [limit, site]);
  const autoPit = useMemo(() => (cmp ? cmp.surf : undefined), [cmp]);
  if (!cmp || !cmp.rows) return <div className="card"><h2>Final pit vs design pit shell</h2><p className="muted">{cmp && !cmp.rows ? 'The LG pit was run again since these pushbacks: press Run pushbacks to see this.' : '⏳ Building the final pit surface…'}</p></div>;
  const R = cmp.rows, A = cmp.area;
  const d = R.design;
  const areaF = A.both + A.finalOnly, areaD = A.both + A.designOnly;
  const pct = (x: number, of: number) => (of > 0 ? `${n1((100 * x) / of, 1)}%` : '–');
  const pitName = cmp.rf >= 1 ? 'LG pit, RF 1.0' : `RF ${cmp.rf.toFixed(2)} shell`;
  const sub = (x: PitStats, y: PitStats): PitStats => ({ blocks: x.blocks - y.blocks, bcm: x.bcm - y.bcm, wasteBcm: x.wasteBcm - y.wasteBcm, coalT: x.coalT - y.coalT, romT: x.romT - y.romT, cleanT: x.cleanT - y.cleanT, minedCoalBcm: x.minedCoalBcm - y.minedCoalBcm, sr: 0, value: x.value - y.value });
  const sgn = (x: number, f: (v: number) => string) => (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x));
  const wpc = (st: PitStats) => (Math.abs(st.cleanT) > 1e3 ? n1(st.wasteBcm / st.cleanT, 1) : '–');
  const row = (label: string, note: string, st: PitStats, ar: number, style: React.CSSProperties = {}, signed = false) => {
    const f = (v: number, d = 1) => (signed ? sgn(v, (x) => n1(x / 1e6, d)) : Mx(v, d));
    return (
      <tr style={style}>
        <td>{label}</td><td className="muted note">{note}</td>
        <td>{f(st.bcm)}</td><td>{f(st.wasteBcm)}</td><td>{f(st.cleanT)}</td><td>{signed ? '' : wpc(st)}</td>
        <td>{signed ? sgn(st.value, (x) => n0(x / 1e6)) : n0(st.value / 1e6)}</td><td>{signed ? sgn(ar, (x) => n1(x / 1e6, 2)) : n1(ar / 1e6, 2)}</td>
      </tr>
    );
  };
  return (
    <div className="card">
      <h2>Final pit ({pitName}) vs design pit shell</h2>
      {d ? (() => {
        const diff = sub(R.pit, d);
        return (
        <>
          <p style={{ marginTop: 0, fontSize: 15 }}>
            Our final pit mines <b>{sgn(diff.bcm, (x) => n1(x / 1e6))} Mbcm</b> TMM ({sgn(diff.wasteBcm, (x) => n1(x / 1e6))} Mbcm waste) for <b>{sgn(diff.cleanT, (x) => n1(x / 1e6))} Mt</b> clean coal compared with the design pit shell.
            {' '}It shares <b>{pct(R.both.bcm, d.bcm)}</b> of the design's TMM and <b>{pct(R.both.cleanT, d.cleanT)}</b> of its clean coal; it <span style={{ color: '#1f6fb2' }}>adds</span> {Mx(R.finalOnly.bcm)} Mbcm with {Mx(R.finalOnly.cleanT)} Mt clean coal the design leaves, and <span style={{ color: '#c4661f' }}>leaves</span> {Mx(R.designOnly.bcm)} Mbcm with {Mx(R.designOnly.cleanT)} Mt clean coal the design mines.
          </p>
          <div style={{ overflowX: 'auto' }}><table className="t" style={{ fontSize: 12.5 }}>
            <thead>
              <tr><th>Part</th><th></th><th>TMM, Mbcm</th><th>Waste, Mbcm</th><th>Clean coal, Mt</th><th>Waste per clean t, BCM/t</th><th>Value, CAD M</th><th>Plan area, km²</th></tr>
            </thead>
            <tbody>
              {row('In both', 'mined by both pits', R.both, A.both)}
              {row('Only in our final pit', 'we mine it, the design does not', R.finalOnly, A.finalOnly, { background: '#eaf2fa', boxShadow: 'inset 4px 0 #1f6fb2' })}
              {row('Only in the design', 'the design mines it, we do not', R.designOnly, A.designOnly, { background: '#fbefe4', boxShadow: 'inset 4px 0 #c4661f' })}
              {row('Our final pit', '= in both + only in our final pit', R.pit, areaF, { fontWeight: 650, borderTop: '2px solid #ccc' })}
              {row('Design pit shell', '= in both + only in the design', d, areaD, { fontWeight: 650 })}
              {row('Difference', 'our final pit − design = blue row − orange row', diff, areaF - areaD, { fontWeight: 650, borderTop: '2px solid #ccc' }, true)}
            </tbody>
          </table></div>
          <p className="muted" style={{ fontSize: 11 }}>Counted on the run's blocks (same tally as the LG tab: a block belongs to the design if its centre is inside the design shell). TMM = all BCM moved (waste + coal). Value = undiscounted block value. Plan area = block columns with at least one mined block.</p>
        </>
        );
      })() : <p className="muted">This site has no design pit shell to compare with.</p>}
      <h2 style={{ marginTop: 12 }}>3D: final pit bench design with the design pit shell</h2>
      <SeamViewer grid={site.model.grid} seams={site.view} pitShell={site.pitShell} topo={site.topo} meshes={site.meshes} dumps={limitLines} autoPit={autoPit} />
      <p className="muted" style={{ fontSize: 11, marginBottom: 0 }}>Bench design = the final pit's surface on a 5 m grid with the same wall rules as the LG tab (floor on the coal FW, benched highwall, blast footwall, inside the pit limit; no ramps). Turn the design pit shell and the bench design on and off, or change their opacity, in the layer list.</p>
    </div>
  );
}

function PhaseSection({ lg, plan, idx, limit, ask, subscribe, busy }: { lg: LgSummary; plan: Omit<PbPlan, 'phaseOf'>; idx: number; limit: PitLimit | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: boolean }) {
  const g = lg.grid;
  const P = plan.phases.length;
  const bestRow = useMemo(() => {
    let best = 0, bj = Math.floor(g.ny / 2);
    for (let j = 0; j < g.ny; j++) {
      let n = 0;
      for (let i = 0; i < g.nx; i++) if (plan.planFirst[j * g.nx + i] !== 255) n++;
      if (n > best) { best = n; bj = j; }
    }
    return bj;
  }, [plan, g]);
  const [axis, setAxis] = useState<'ew' | 'ns'>('ew');
  const [index, setIndex] = useState(bestRow);
  const [planMode, setPlanMode] = useState<'floor' | 'first'>('first');
  const [sec, setSec] = useState<SectionData | null>(null);
  useEffect(() => subscribe((m) => { if (m.type === 'section' && m.by === 'phase') setSec(m.sec as SectionData); }), [subscribe]);
  useEffect(() => { if (!busy) ask({ type: 'section', axis, index, by: 'phase', plan: idx }); }, [axis, index, idx, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Phases in plan and section</h2>
        <div className="seg">
          <button className={axis === 'ew' ? 'on' : ''} onClick={() => { setAxis('ew'); setIndex(bestRow); }}>West → East</button>
          <button className={axis === 'ns' ? 'on' : ''} onClick={() => { setAxis('ns'); setIndex(Math.floor(g.nx / 2)); }}>North → South</button>
        </div>
        <input type="range" min={0} max={(axis === 'ew' ? g.ny : g.nx) - 1} value={index} onChange={(e) => setIndex(Number(e.target.value))} style={{ flex: 1 }} />
        <span className="muted">section {index + 1} of {axis === 'ew' ? g.ny : g.nx}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: 12 }}>
        <ShellPlan unit="Phase" grid={g} plan={planMode === 'floor' ? plan.planFloor : plan.planFirst} mode={planMode} setMode={setPlanMode} S={P} rfs={plan.phaseRf} limit={limit} axis={axis} index={index} onPick={(i, j) => setIndex(axis === 'ew' ? j : i)} />
        {sec ? <SectionCanvas unit="Phase" sec={sec} colour="shell" shells={P} rfs={plan.phaseRf} picked={-1} onPick={() => undefined} /> : <div className="muted">Loading section…</div>}
      </div>
      <div className="legend">
        {plan.phaseRf.map((rf, q) => <span key={q}><i style={{ background: shellColor(q, P) }} />Phase {q + 1} (to RF {rf.toFixed(2)}{plan.phaseSlices[q] ? ', strike slices' : ''})</span>)}
        <span><i style={{ background: '#555', opacity: 0.5 }} />coal outside the final pit</span>
        <span><i style={{ background: '#e0663a' }} />LG pit outline</span>
        <span><i style={{ background: '#222' }} />design pit shell (dashed)</span>
      </div>
    </div>
  );
}
