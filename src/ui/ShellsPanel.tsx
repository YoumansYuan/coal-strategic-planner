import { RunProgress } from './Progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Grid, Inputs } from '../core/types';
import { SR_MODES, stripRatio, type PitStats, type SectionData, type SrMode } from '../core/lg';
import type { ShellResult, YearRow } from '../core/shells';
import type { PitLimit } from '../core/limit';
import { SectionCanvas, shellColor, shellRgb, type LgSummary } from './PitPanel';
import { fmtTime } from './format';

export type ShellSummary = Omit<ShellResult, 'shellOf'>;
type Msg = { type: string; [k: string]: unknown };

const n0 = (x: number) => Math.round(x).toLocaleString();
const n1 = (x: number, d = 1) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const Mx = (x: number, d = 1) => n1(x / 1e6, d);

export function ShellsPanel({ sh, lg, inp, shInp, stale, limit, wasteDensity, run, busy, ask, subscribe, runInfo, setFinalRf }: {
  setFinalRf: (rf: number) => void;
  sh: ShellSummary | null; lg: LgSummary | null; inp: Inputs; shInp: Inputs | null; stale: boolean; limit: PitLimit | null; wasteDensity: number;
  run: () => void; busy: string | null; runInfo: string; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void;
}) {
  const [srMode, setSrModeState] = useState<SrMode>(() => (localStorage.getItem('csp.srMode') as SrMode) || 'bcm');
  const setSrMode = (m: SrMode) => { setSrModeState(m); try { localStorage.setItem('csp.srMode', m); } catch { /* ignore */ } };
  const S = sh?.rfs.length ?? 0;
  const bestIdx = useMemo(() => (sh ? sh.best.reduce((bi, v, i, a) => (v > a[bi] ? i : bi), 0) : -1), [sh]);
  const [hover, setHover] = useState<number | null>(null);
  const k = shInp ?? inp;
  // final pit hints (only shells up to RF 1.0 can be a final pit inside the LG pit)
  const hint = useMemo(() => {
    if (!sh) return null;
    const ok = sh.rfs.map((rf) => rf <= 1 + 1e-9);
    const arg = (v: number[]) => v.reduce((bi, x, i) => (ok[i] && (bi < 0 || x > v[bi]) ? i : bi), -1);
    const worstIdx = arg(sh.worst), bestOk = arg(sh.best);
    if (worstIdx < 0 || bestOk < 0) return null;
    const top = sh.best[bestOk];
    const flatIdx = sh.best.findIndex((x, i) => ok[i] && x >= top - 0.01 * Math.abs(top));
    const lo = Math.min(worstIdx, flatIdx), hi = Math.max(worstIdx, flatIdx);
    const lgIdx = sh.rfs.findIndex((rf) => Math.abs(rf - 1) < 1e-9);
    return { worstIdx, flatIdx, bestOk, lo, hi, lgIdx, top };
  }, [sh]);
  const finalIdx = sh ? sh.rfs.findIndex((rf) => Math.abs(rf - Math.min(1, inp.pbFinalRf)) < 1e-6) : -1;
  const hasFixed = !!sh && sh.fixed.some((x) => x > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ margin: 0, flex: 1 }}>Nested pit shells by revenue factor</h2>
          {stale && sh && <span className="muted">Inputs changed since these shells were run</span>}
          {!busy && runInfo && <span className="muted">{runInfo}</span>}
          <button className="btn" onClick={run} disabled={!!busy}>Run nested shells</button>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Revenue factor {inp.rfMin} to {inp.rfMax} in steps of {inp.rfStep} (change on the Inputs tab). Each shell is the LG pit with the price × RF and the same costs.
          Discounted value: {(k.discountRate * 100).toFixed(1)}% per year, {k.plantCapacity} Mt clean coal per year, fixed cost CAD {k.fixedCost} M per year, no limit on waste. Nested-shell order = shell by shell, inside out; whole-pit top-down = the whole pit bench by bench, top down.
          Runs the LG pit first if the inputs changed{lg ? '' : ' (no LG run yet)'}.
        </p>
        {busy && <RunProgress job="shells" />}
      </div>

      {sh && (
        <>
          {hint && (
            <div className="card">
              <h2>Choosing the final pit</h2>
              <p style={{ margin: '0 0 8px' }}>
                Whole-pit top-down is highest at <b>RF {sh.rfs[hint.worstIdx].toFixed(2)}</b> ({n0(sh.worst[hint.worstIdx] / 1e6)} M ▲). The nested-shell order (shell by shell) is within 1% of its highest from <b>RF {sh.rfs[hint.flatIdx].toFixed(2)}</b> ({n0(sh.best[hint.flatIdx] / 1e6)} M ●, highest {n0(hint.top / 1e6)} M at RF {sh.rfs[hint.bestOk].toFixed(2)}).
                A real schedule lands between the two curves, so a final pit between <b>RF {sh.rfs[hint.lo].toFixed(2)} and {sh.rfs[hint.hi].toFixed(2)}</b> (green rows) gives up little value against a bigger pit, with less waste, a shorter life and room if the price falls (RF 0.8 = the last increment still pays at 20% below today's price).
                Also check the P10 of that shell on the Uncertainty tab, and the pit limit, dumps and infrastructure.
              </p>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="muted">Final pit for the pushbacks: RF {Math.min(1, inp.pbFinalRf).toFixed(2)}</span>
                {[...new Set([hint.worstIdx, hint.flatIdx, hint.lgIdx].filter((s) => s >= 0))].map((s) => (
                  <button key={s} className={`btn ghost${s === finalIdx ? ' on' : ''}`} onClick={() => setFinalRf(sh.rfs[s])} disabled={s === finalIdx}>
                    Use RF {sh.rfs[s].toFixed(2)}{s === hint.worstIdx ? ' (top-down peak)' : s === hint.flatIdx ? ' (nested-shell order flat)' : ' (LG pit)'}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="card">
            <h2>Pit by pit</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <PitChart sh={sh} hover={hover} setHover={setHover} bestIdx={bestIdx} finalIdx={finalIdx} kind="npv" />
              <PitChart sh={sh} hover={hover} setHover={setHover} bestIdx={bestIdx} finalIdx={finalIdx} kind="coal" />
            </div>
            <div style={{ overflowX: 'auto', marginTop: 12 }}><table className="t" style={{ fontSize: 12.5 }}>
              <thead><tr><th>Shell</th><th>RF</th><th>Blocks</th><th>TMM Mbcm</th><th>Waste Mbcm</th><th>ROM Mt</th><th>Clean Mt</th>
                <th>SR <select value={srMode} onChange={(e) => setSrMode(e.target.value as SrMode)} style={{ font: 'inherit', fontSize: 12 }}>{SR_MODES.map((m) => <option key={m.k} value={m.k}>{m.label}</option>)}</select></th>
                <th>Value CAD M (undiscounted)</th>{hasFixed && <th>− Fixed CAD M</th>}<th>Nested-shell order CAD M</th><th>Whole-pit top-down CAD M</th><th>Years</th><th>Increment: clean Mt</th><th>Increment SR</th><th title="Price at which this shell is the LG pit: RF × price">Shell price USD/t</th><th title="Price at which the whole pit's undiscounted value (after fixed cost) is zero">B/E pit USD/t</th><th title="Price at which this increment alone pays for itself (undiscounted)">B/E increment USD/t</th><th title="Price at which the nested-shell order NPV is zero">B/E nested-shell NPV USD/t</th><th title="Price at which the whole-pit top-down NPV is zero">B/E top-down NPV USD/t</th></tr></thead>
              <tbody>
                {sh.pits.map((p, s) => {
                  const inc = sh.incs[s];
                  const sr = (x: PitStats) => { const v = stripRatio(x, srMode, wasteDensity); return Number.isFinite(v) ? v.toFixed(2) : '–'; };
                  return (
                    <tr key={s} onMouseEnter={() => setHover(s)} onMouseLeave={() => setHover(null)}
                      style={{ fontWeight: s === bestIdx || s === finalIdx || Math.abs(sh.rfs[s] - 1) < 1e-9 ? 650 : undefined, background: hover === s ? '#f3efe6' : hint && s >= hint.lo && s <= hint.hi ? '#eef6ea' : undefined }}>
                      <td><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: shellColor(s, S), marginRight: 6 }} />{s + 1}</td>
                      <td>{sh.rfs[s].toFixed(2)}{Math.abs(sh.rfs[s] - 1) < 1e-9 ? ' (LG)' : ''}{s === finalIdx ? ' ◀ final pit' : ''}</td>
                      <td>{n0(p.blocks)}</td><td>{Mx(p.bcm)}</td><td>{Mx(p.wasteBcm)}</td><td>{Mx(p.romT)}</td><td>{Mx(p.cleanT)}</td><td>{sr(p)}</td>
                      <td>{n0(p.value / 1e6)}</td>{hasFixed && <td>{n0((p.value - sh.fixed[s]) / 1e6)}</td>}<td>{n0(sh.best[s] / 1e6)}{s === bestIdx ? ' ★' : ''}{hint && s === hint.flatIdx && s !== bestIdx ? ' ●' : ''}</td><td>{n0(sh.worst[s] / 1e6)}{hint && s === hint.worstIdx ? ' ▲' : ''}</td><td>{n1(sh.life[s], 1)}</td>
                      <td>{Mx(inc.cleanT)}</td><td>{sr(inc)}</td>
                      {(['shell', 'pit', 'inc', 'best', 'worst'] as const).map((key) => <td key={key}>{Number.isFinite(sh.be[key][s]) ? n0(sh.be[key][s]) : '–'}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            <p className="muted" style={{ marginBottom: 0 }}>
              Every pit is valued at the base price (RF 1.0). "− Fixed" = undiscounted value minus fixed cost × years; nested-shell / whole-pit top-down orders already take off the discounted fixed cost. ★ = highest nested-shell order value; ▲ = highest whole-pit top-down value; ● = first shell whose nested-shell order is within 1% of the highest (up to RF 1.0); green rows = the range between ▲ and ●; ◀ = the final pit set for the pushbacks.
              Break-even prices (B/E) are in USD per clean t at the exchange rate on the Inputs tab (price now {k.priceUsd}): shell price = RF × price (the last increment of that shell just pays); B/E pit = all costs of the pit (and fixed cost × years) / clean t; B/E increment = the same for the increment alone; B/E nested-shell / top-down NPV = the price at which the NPV in that order is zero. "Increment" = the blocks this shell adds to the one before.
              Solve {fmtTime(sh.times.solve / 1000)}, pit-by-pit {fmtTime(sh.times.npv / 1000)}.
            </p>
          </div>
          <YearlyCard key={finalIdx} sh={sh} bestIdx={bestIdx} finalIdx={finalIdx} />
          {lg && <ShellSection lg={lg} sh={sh} limit={limit} ask={ask} subscribe={subscribe} busy={!!busy} finalRf={inp.pbFinalRf} wasteDensity={wasteDensity} />}
        </>
      )}
    </div>
  );
}

/** Pit-by-pit charts. kind "npv": nested-shell and whole-pit top-down orders discounted value (one axis, $B). kind "coal": clean coal per pit. */
function PitChart({ sh, hover, setHover, bestIdx, finalIdx, kind }: { sh: ShellSummary; hover: number | null; setHover: (s: number | null) => void; bestIdx: number; finalIdx: number; kind: 'npv' | 'coal' }) {
  const W = 560, H = 280, L = 56, R = 12, T = 42, B = 40;
  const S = sh.rfs.length;
  const series = kind === 'npv'
    ? [{ name: 'Nested-shell order', color: '#257de0', v: sh.best.map((x) => x / 1e9) }, { name: 'Whole-pit top-down', color: '#f47230', v: sh.worst.map((x) => x / 1e9) }]
    : [{ name: 'Clean coal', color: '#257de0', v: sh.pits.map((p) => p.cleanT / 1e6) }];
  const all = series.flatMap((s) => s.v);
  let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  if (hi === lo) hi = lo + 1;
  const span = hi - lo;
  const raw = span / 5, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const X = (s: number) => L + ((s + 0.5) * (W - L - R)) / S;
  const Y = (v: number) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  const bw = Math.max(2, ((W - L - R) / S) * 0.6);
  const unit = kind === 'npv' ? 'CAD B' : 'Mt';
  const title = kind === 'npv' ? 'Discounted value of each final pit (CAD B)' : 'Clean coal in each pit (Mt)';
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v / step) * step);
  const fmt = (v: number) => (kind === 'npv' ? v.toFixed(2) : v.toFixed(0));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: W, font: '11px system-ui', color: '#555' }} onMouseLeave={() => setHover(null)}>
      <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>{title}</text>
      {series.length > 1 && series.map((s, i) => (
        <g key={s.name} transform={`translate(${L + i * 150}, 25)`}>
          <line x1={0} x2={14} y1={0} y2={0} stroke={s.color} strokeWidth={2} /><circle cx={7} cy={0} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />
          <text x={19} y={4} fill="#444">{s.name}</text>
        </g>
      ))}
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v === 0 ? '#999' : '#e6e2da'} strokeWidth={1} />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{fmt(v)}</text>
        </g>
      ))}
      {sh.rfs.map((rf, s) => s % Math.max(1, Math.ceil(S / 14)) === 0 && <text key={s} x={X(s)} y={H - B + 14} textAnchor="middle" fill="#666">{rf.toFixed(2)}</text>)}
      <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" fill="#666">Revenue factor of the final pit</text>
      {hover !== null && <rect x={X(hover) - (W - L - R) / S / 2} y={T} width={(W - L - R) / S} height={H - T - B} fill="#000" opacity={0.05} />}
      {kind === 'coal'
        ? series[0].v.map((v, s) => (
          <path key={s} d={`M${X(s) - bw / 2},${Y(0)} V${Y(v) + Math.min(4, Y(0) - Y(v))} q0,-4 4,-4 H${X(s) + bw / 2 - 4} q4,0 4,4 V${Y(0)} Z`} fill={shellColor(s, S)} />
        ))
        : series.map((sr) => (
          <g key={sr.name}>
            <polyline points={sr.v.map((v, s) => `${X(s)},${Y(v)}`).join(' ')} fill="none" stroke={sr.color} strokeWidth={2} />
            {sr.v.map((v, s) => <circle key={s} cx={X(s)} cy={Y(v)} r={(s === bestIdx && sr.name === 'Nested-shell order' ? 5.5 : 4) * (S > 40 ? 0.6 : 1)} fill={sr.color} stroke="#fff" strokeWidth={S > 40 ? 1 : 2} />)}
          </g>
        ))}
      {kind === 'npv' && bestIdx >= 0 && <text x={X(bestIdx)} y={Y(series[0].v[bestIdx]) + (finalIdx >= 0 && Math.abs(X(finalIdx) - X(bestIdx)) < 160 ? 18 : -10)} stroke="#fff" strokeWidth={4} strokeLinejoin="round" paintOrder="stroke" textAnchor={bestIdx > S * 0.85 ? 'end' : bestIdx < S * 0.15 ? 'start' : 'middle'} fill="#222" fontWeight={650}>★ highest nested-shell order {fmt(series[0].v[bestIdx])}</text>}
      {finalIdx >= 0 && <g><line x1={X(finalIdx)} x2={X(finalIdx)} y1={T - 10} y2={H - B} stroke="#d81b60" strokeWidth={1.5} strokeDasharray="4 3" /><text x={X(finalIdx) + (finalIdx > S * 0.7 ? -5 : 5)} y={T - 1} textAnchor={finalIdx > S * 0.7 ? 'end' : 'start'} fill="#d81b60" fontWeight={650} stroke="#fff" strokeWidth={4} strokeLinejoin="round" paintOrder="stroke">final pit RF {sh.rfs[finalIdx].toFixed(2)}</text></g>}
      {sh.rfs.map((_, s) => <rect key={s} x={X(s) - (W - L - R) / S / 2} y={T} width={(W - L - R) / S} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(s)} />)}
      {hover !== null && (() => {
        const lines = [`Shell ${hover + 1} · RF ${sh.rfs[hover].toFixed(2)}`, ...series.map((s) => `${s.name}: ${fmt(s.v[hover])} ${unit}`), `${n1(sh.life[hover], 1)} years`];
        const bx = Math.min(X(hover) + 10, W - R - 150);
        return (
          <g pointerEvents="none">
            <rect x={bx} y={T + 4} width={148} height={14 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
            {lines.map((l, i) => <text key={i} x={bx + 8} y={T + 18 + i * 14} fill="#222" fontWeight={i === 0 ? 650 : 400}>{l}</text>)}
          </g>
        );
      })()}
    </svg>
  );
}

function ShellSection({ lg, sh, limit, ask, subscribe, busy, finalRf, wasteDensity }: { finalRf: number; wasteDensity: number; lg: LgSummary; sh: ShellSummary; limit: PitLimit | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: boolean }) {
  const g = lg.grid;
  const S = sh.rfs.length;
  const bestRow = useMemo(() => {
    let best = 0, bj = Math.floor(g.ny / 2);
    for (let j = 0; j < g.ny; j++) {
      let n = 0;
      for (let i = 0; i < g.nx; i++) if (sh.planShell[j * g.nx + i] !== 255) n++;
      if (n > best) { best = n; bj = j; }
    }
    return bj;
  }, [sh, g]);
  const [axis, setAxis] = useState<'ew' | 'ns'>('ew');
  const [index, setIndex] = useState(bestRow);
  const [planMode, setPlanMode] = useState<'floor' | 'first'>('floor');
  const [sec, setSec] = useState<SectionData | null>(null);
  const [cmp, setCmp] = useState<{ rf: number; npv?: { pit: { best: number; worst: number }; design: { best: number; worst: number } | null }; rows: Record<string, PitStats | null> } | null>(null);
  const [srMode, setSrMode] = useState<SrMode>(() => (localStorage.getItem('csp.srMode') as SrMode) || 'bcm');
  useEffect(() => subscribe((m) => {
    if (m.type === 'section' && m.by !== 'phase') setSec(m.sec as SectionData);
    if (m.type === 'finalCompare') setCmp(m as unknown as { rf: number; npv?: { pit: { best: number; worst: number }; design: { best: number; worst: number } | null }; rows: Record<string, PitStats | null> });
  }), [subscribe]);
  useEffect(() => { if (!busy) ask({ type: 'section', axis, index, finalRf }); }, [axis, index, sh, busy, finalRf]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Shells in plan and section</h2>
        <div className="seg">
          <button className={axis === 'ew' ? 'on' : ''} onClick={() => { setAxis('ew'); setIndex(bestRow); }}>West → East</button>
          <button className={axis === 'ns' ? 'on' : ''} onClick={() => { setAxis('ns'); setIndex(Math.floor(g.nx / 2)); }}>North → South</button>
        </div>
        <input type="range" min={0} max={(axis === 'ew' ? g.ny : g.nx) - 1} value={index} onChange={(e) => setIndex(Number(e.target.value))} style={{ flex: 1 }} />
        <span className="muted">section {index + 1} of {axis === 'ew' ? g.ny : g.nx}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: 12 }}>
        <ShellPlan grid={g} plan={planMode === 'floor' ? sh.planFloor : sh.planShell} mode={planMode} setMode={setPlanMode} S={S} rfs={sh.rfs} limit={limit} axis={axis} index={index} onPick={(i, j) => setIndex(axis === 'ew' ? j : i)} />
        {sec ? <SectionCanvas sec={sec} colour="shell" shells={S} rfs={sh.rfs} picked={-1} onPick={() => undefined} /> : <div className="muted">Loading section…</div>}
      </div>
      <div className="shell-bar" title="Shell number and revenue factor">
        {sh.rfs.map((rf, q) => <div key={q}><i style={{ background: shellColor(q, S) }} />{q + 1}<br />{rf.toFixed(2)}</div>)}
      </div>
      <div className="muted" style={{ fontSize: 11 }}>Shell number (top) and revenue factor (bottom). Shell 1 is mined first; thin dark lines mark the edge of each shell.</div>
      <div className="legend">
        <span><i style={{ background: '#555', opacity: 0.5 }} />coal outside every shell</span>
        <span><i style={{ background: '#e0663a' }} />LG pit outline (RF 1.0)</span>
        <span><i style={{ background: '#222' }} />design pit shell (dashed)</span>
        <span><i style={{ background: '#4caf50' }} />topo</span>
        {sh.rfs.some((rf) => Math.abs(rf - Math.min(1, finalRf)) < 1e-6)
          ? <span><i style={{ background: '#d81b60' }} />final pit RF {Math.min(1, finalRf).toFixed(2)}: bench design surface (same wall rules as the LG bench design)</span>
          : <span className="muted">final pit RF {finalRf} is not one of these shells: no surface drawn</span>}
      </div>
      {cmp && Math.abs(cmp.rf - Math.min(1, finalRf)) < 1e-6 && (() => {
        const R = cmp.rows;
        const rows: [string, PitStats | null, string][] = [
          [`Final pit (RF ${cmp.rf.toFixed(2)} shell)`, R.pit, 'blocks of the chosen shell'],
          ['Design pit shell', R.design, 'blocks whose centre is inside the Hexagon design shell'],
          ['In both', R.both, ''],
          ['Final pit only', R.finalOnly, 'mined by the chosen shell, not by the design'],
          ['Design only', R.designOnly, 'mined by the design, not by the chosen shell'],
          ['Final pit bench design surface', R.surface, 'the magenta surface, 5 m grid'],
          ['Final pit, same tally', R.sameTally, 'the shell blocks measured like the surface (compare with the row above)'],
        ];
        const srv = (x: PitStats) => { const v = stripRatio(x, srMode, wasteDensity); return Number.isFinite(v) ? v.toFixed(2) : '–'; };
        return (
          <div style={{ marginTop: 12 }}>
            <h3 style={{ margin: '0 0 6px', fontSize: 14 }}>Final pit vs design pit shell</h3>
            <table className="t">
              <thead><tr><th>Pit</th><th>TMM Mbcm</th><th>Waste Mbcm</th><th>ROM Mt</th><th>Clean Mt</th><th>SR <select value={srMode} onChange={(e) => setSrMode(e.target.value as SrMode)} style={{ font: 'inherit', fontSize: 12 }}>{SR_MODES.map((md) => <option key={md.k} value={md.k}>{md.label}</option>)}</select></th><th>Value CAD M (undiscounted)</th><th>NPV nested-shell order CAD M</th><th>NPV whole-pit top-down CAD M</th><th></th></tr></thead>
              <tbody>{rows.map(([l, s, note], q) => s && (
                <tr key={l} style={{ fontWeight: q < 2 || q === 5 ? 650 : undefined, borderTop: q === 5 ? '2px solid #ddd' : undefined }}>
                  <td>{l}</td><td>{Mx(s.bcm)}</td><td>{Mx(s.wasteBcm)}</td><td>{Mx(s.romT)}</td><td>{Mx(s.cleanT)}</td><td>{srv(s)}</td><td>{n0(s.value / 1e6)}</td>{(() => { const v = q === 0 ? cmp.npv?.pit : q === 1 ? cmp.npv?.design : null; return v ? <><td>{n0(v.best / 1e6)}</td><td>{n0(v.worst / 1e6)}</td></> : <><td className="muted">–</td><td className="muted">–</td></>; })()}<td className="muted note">{note}</td>
                </tr>
              ))}</tbody>
            </table>
            <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>NPV on the clean coal clock at the plant capacity, minus the discounted fixed cost (same as the shells table). Nested-shell order = shell by shell (design pit: design blocks in no shell come last); whole-pit top-down = bench by bench from the top. A real schedule lands between the two.</div>
          </div>
        );
      })()}
    </div>
  );
}

/** Plan: each column coloured by the smallest shell that mines it (so the shells show as rings), shell edges drawn. North up. */
export function ShellPlan({ grid: g, plan, mode, setMode, S, rfs, limit, axis, index, onPick, unit = 'Shell' }: { grid: Grid; plan: Uint8Array; mode: 'floor' | 'first'; setMode: (m: 'floor' | 'first') => void; S: number; rfs: number[]; limit: PitLimit | null; axis: 'ew' | 'ns'; index: number; onPick: (i: number, j: number) => void; unit?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const W = 360, s = W / g.nx, H = Math.round(g.ny * s);
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    const img = ctx.createImageData(g.nx, g.ny);
    const rgb = Array.from({ length: S }, (_, q) => shellRgb(q, S));
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++) {
        const v = plan[j * g.nx + i];
        img.data.set([...(v === 255 ? [235, 232, 225] : rgb[v]), 255], ((g.ny - 1 - j) * g.nx + i) * 4);
      }
    const off = new OffscreenCanvas(g.nx, g.ny);
    off.getContext('2d')!.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(off, 0, 0, W, H);
    // shell edges: a line between two neighbouring columns of different shells
    ctx.strokeStyle = 'rgba(20,20,20,0.7)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++) {
        const v = plan[j * g.nx + i];
        const y0 = (g.ny - 1 - j) * s;
        if (i + 1 < g.nx) { const r = plan[j * g.nx + i + 1]; if (r !== v) { ctx.moveTo((i + 1) * s, y0); ctx.lineTo((i + 1) * s, y0 + s); } }
        if (j + 1 < g.ny) { const u = plan[(j + 1) * g.nx + i]; if (u !== v) { ctx.moveTo(i * s, y0); ctx.lineTo((i + 1) * s, y0); } }
      }
    ctx.stroke();
    ctx.strokeStyle = '#b5561f';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (axis === 'ew') { const y = (g.ny - 1 - index + 0.5) * s; ctx.moveTo(0, y); ctx.lineTo(W, y); }
    else { const x = (index + 0.5) * s; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    ctx.stroke();
    if (limit) {
      ctx.strokeStyle = '#2a2a2a';
      ctx.setLineDash([4, 3]);
      for (const p of limit.polys) {
        ctx.beginPath();
        p.x.forEach((x, q) => { const px = ((x - g.x0) / g.dx) * s, py = H - ((p.y[q] - g.y0) / g.dx) * s; if (q) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
        ctx.closePath();
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    ctx.font = 'bold 12px system-ui';
    ctx.fillStyle = '#b5561f';
    if (axis === 'ew') { const y = (g.ny - 1 - index + 0.5) * s; ctx.textAlign = 'left'; ctx.fillText('W', 3, y - 4); ctx.textAlign = 'right'; ctx.fillText('E', W - 3, y - 4); }
    else { const x = (index + 0.5) * s; ctx.textAlign = 'left'; ctx.fillText('N', x + 4, 13); ctx.fillText('S', x + 4, H - 4); }
  }, [g, plan, S, limit, axis, index, s, H]);
  const cell = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { i: Math.floor((e.clientX - r.left) / s), j: g.ny - 1 - Math.floor((e.clientY - r.top) / s), x: e.clientX - r.left, y: e.clientY - r.top };
  };
  return (
    <div style={{ position: 'relative' }}>
      <div className="seg" style={{ marginBottom: 6 }}>
        <button className={mode === 'floor' ? 'on' : ''} onClick={() => setMode('floor')} title="Largest shell in each column: the shell that took the pit floor down there">Pit floor {unit.toLowerCase()}</button>
        <button className={mode === 'first' ? 'on' : ''} onClick={() => setMode('first')} title="Smallest shell in each column: where each shell's outline reaches at surface">First mined {unit.toLowerCase()}</button>
      </div>
      <canvas ref={ref} width={W} height={H} style={{ width: W, height: H, cursor: 'crosshair', border: '1px solid var(--line)' }}
        onClick={(e) => { const c = cell(e); onPick(c.i, c.j); }}
        onMouseMove={(e) => {
          const c = cell(e);
          if (c.i < 0 || c.j < 0 || c.i >= g.nx || c.j >= g.ny) { setTip(null); return; }
          const v = plan[c.j * g.nx + c.i];
          setTip({ x: c.x, y: c.y, text: v === 255 ? `Not in any ${unit.toLowerCase()}` : `${unit} ${v + 1} · RF ${rfs[v].toFixed(2)}` });
        }}
        onMouseLeave={() => setTip(null)} />
      {tip && <div className="map-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
      <p className="muted" style={{ fontSize: 11 }}>North up. Pit floor {unit.toLowerCase()} = the last {unit.toLowerCase()} that deepens the pit in that column; first mined {unit.toLowerCase()} = the first one that touches the column (its outline at surface). Hover to read it, click to move the section.</p>
    </div>
  );
}

/** Year by year for one final pit (nested-shell or whole-pit top-down order): quantities, revenue, each cost and the cash flow. */
function YearlyCard({ sh, bestIdx, finalIdx }: { sh: ShellSummary; bestIdx: number; finalIdx: number }) {
  const S = sh.rfs.length;
  const lgIdx = sh.rfs.findIndex((rf) => Math.abs(rf - 1) < 1e-9);
  const [shell, setShell] = useState(finalIdx >= 0 ? finalIdx : Math.max(0, bestIdx)); // the chosen final pit first
  const [mode, setMode] = useState<'best' | 'worst'>('best');
  const [hover, setHover] = useState<number | null>(null);
  const s = Math.min(shell, S - 1);
  const rows = sh.yearly[mode][s];
  const hasFixed = rows.some((r) => r.fixed > 0);
  const tot = rows.reduce<YearRow>((t, r) => {
    const o = { ...t };
    for (const k of Object.keys(r) as (keyof YearRow)[]) if (k !== 'year') o[k] += r[k];
    return o;
  }, { year: 0, bcm: 0, wasteBcm: 0, romT: 0, cleanT: 0, revenue: 0, mining: 0, haul: 0, processing: 0, selling: 0, fixed: 0, cost: 0, cash: 0, dcf: 0 });
  const M = (x: number) => n0(x / 1e6);
  const sr = (r: YearRow) => { const c = r.bcm - r.wasteBcm; return c > 0 ? (r.wasteBcm / c).toFixed(2) : '–'; };
  const line = (r: YearRow, label: string, key: string | number, bold = false) => (
    <tr key={key} style={{ fontWeight: bold ? 650 : undefined, background: hover === r.year - 1 && !bold ? '#f3efe6' : undefined }}
      onMouseEnter={() => !bold && setHover(r.year - 1)} onMouseLeave={() => setHover(null)}>
      <td>{label}</td><td>{Mx(r.bcm)}</td><td>{Mx(r.wasteBcm)}</td><td>{Mx(r.romT, 2)}</td><td>{Mx(r.cleanT, 2)}</td><td>{sr(r)}</td>
      <td>{M(r.revenue)}</td><td>{M(r.mining)}</td><td>{M(r.haul)}</td><td>{M(r.processing)}</td><td>{M(r.selling)}</td>{hasFixed && <td>{M(r.fixed)}</td>}
      <td>{M(r.cost)}</td><td>{r.cleanT > 0 ? n0(r.cost / r.cleanT) : '–'}</td><td>{M(r.cash)}</td><td>{M(r.dcf)}</td>
    </tr>
  );
  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Year by year</h2>
        <label className="muted">Final pit&nbsp;
          <select value={s} onChange={(e) => setShell(Number(e.target.value))} style={{ font: 'inherit' }}>
            {sh.rfs.map((rf, i) => <option key={i} value={i}>Shell {i + 1} · RF {rf.toFixed(2)}{i === lgIdx ? ' (LG)' : ''}{i === bestIdx ? ' ★' : ''}{i === finalIdx ? ' ◀ final pit' : ''}</option>)}
          </select>
        </label>
        <div className="seg">
          <button className={mode === 'best' ? 'on' : ''} onClick={() => setMode('best')}>Nested-shell order</button>
          <button className={mode === 'worst' ? 'on' : ''} onClick={() => setMode('worst')}>Whole-pit top-down</button>
        </div>
      </div>
      <YearChart rows={rows} hover={hover} setHover={setHover} />
      <div style={{ overflowX: 'auto', marginTop: 8, maxHeight: 520 }}><table className="t" style={{ fontSize: 12.5 }}>
        <thead><tr><th>Year</th><th>TMM Mbcm</th><th>Waste Mbcm</th><th>ROM Mt</th><th>Clean Mt</th><th>SR BCM/BCM</th>
          <th>Revenue CAD M</th><th>Mining CAD M</th><th>Haul CAD M</th><th>Processing CAD M</th><th>Selling CAD M</th>{hasFixed && <th>Fixed CAD M</th>}
          <th>Total cost CAD M</th><th>Cost CAD / clean t</th><th>Cash flow CAD M</th><th>Discounted CAD M</th></tr></thead>
        <tbody>
          {rows.map((r) => line(r, String(r.year), r.year))}
          {line(tot, 'Total', 'tot', true)}
        </tbody>
      </table></div>
      <p className="muted" style={{ marginBottom: 0 }}>
        Same clock as the nested-shell / whole-pit top-down orders: a block is in the year its clean coal comes out at the plant capacity; waste goes with the coal it uncovers (no BCM limit yet), so the waste per year follows the order, not a fleet.
        Cash flow = revenue − total cost; discounted = cash flow / (1 + i)^year, and the discounted total equals the {mode} case value of this pit in the table above. All money CAD (price in USD × exchange rate).
      </p>
    </div>
  );
}

/** Revenue and total cost per year (CAD M, one axis), grouped bars. */
export function YearChart({ rows, hover, setHover }: { rows: YearRow[]; hover: number | null; setHover: (y: number | null) => void }) {
  const W = 1100, H = 240, L = 60, R = 12, T = 30, B = 34;
  const N = Math.max(1, rows.length);
  const series = [{ name: 'Revenue', color: '#257de0', v: rows.map((r) => r.revenue / 1e6) }, { name: 'Total cost', color: '#f47230', v: rows.map((r) => r.cost / 1e6) }];
  let hi = Math.max(1, ...series.flatMap((x) => x.v));
  const raw = hi / 5, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
  hi = Math.ceil(hi / step) * step;
  const cw = (W - L - R) / N;
  const X = (y: number) => L + y * cw;
  const Y = (v: number) => T + ((hi - v) * (H - T - B)) / hi;
  const bw = Math.max(1.5, Math.min(18, cw * 0.36));
  const ticks: number[] = [];
  for (let v = 0; v <= hi + 1e-9; v += step) ticks.push(v);
  const bar = (x: number, v: number, c: string, k: string) => {
    const h = Y(0) - Y(v), rr = Math.min(3, h, bw / 2);
    return <path key={k} d={`M${x},${Y(0)} V${Y(v) + rr} q0,-${rr} ${rr},-${rr} H${x + bw - rr} q${rr},0 ${rr},${rr} V${Y(0)} Z`} fill={c} />;
  };
  const every = Math.ceil(N / 30);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui' }} onMouseLeave={() => setHover(null)}>
      <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>Revenue and total cost per year (CAD M)</text>
      {series.map((s, i) => (
        <g key={s.name} transform={`translate(${W - R - 190 + i * 90}, 6)`}><rect width={10} height={10} rx={2} fill={s.color} /><text x={15} y={9} fill="#444">{s.name}</text></g>
      ))}
      {ticks.map((v) => (
        <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v === 0 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>
      ))}
      {hover !== null && hover < N && <rect x={X(hover)} y={T} width={cw} height={H - T - B} fill="#000" opacity={0.05} />}
      {rows.map((r, y) => (
        <g key={y}>
          {bar(X(y) + cw / 2 - bw - 1, series[0].v[y], series[0].color, 'a')}
          {bar(X(y) + cw / 2 + 1, series[1].v[y], series[1].color, 'b')}
          {(y % every === 0) && <text x={X(y) + cw / 2} y={H - B + 14} textAnchor="middle" fill="#666">{r.year}</text>}
          <rect x={X(y)} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(y)} />
        </g>
      ))}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fill="#666">Year</text>
      {hover !== null && rows[hover] && (() => {
        const r = rows[hover];
        const lines = [`Year ${r.year}`, `Revenue ${n0(r.revenue / 1e6)}`, `Total cost ${n0(r.cost / 1e6)}`, `Cash flow ${n0(r.cash / 1e6)}`, `${n1(r.bcm / 1e6, 1)} Mbcm · ${n1(r.cleanT / 1e6, 2)} Mt clean`];
        const bx = Math.min(X(hover) + cw + 6, W - R - 190);
        return (
          <g pointerEvents="none">
            <rect x={bx} y={T + 4} width={186} height={14 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
            {lines.map((l, i) => <text key={i} x={bx + 8} y={T + 18 + i * 14} fill="#222" fontWeight={i === 0 ? 650 : 400}>{l}</text>)}
          </g>
        );
      })()}
    </svg>
  );
}
