import { useEffect, useMemo, useRef, useState } from 'react';
import type { Inputs } from '../core/types';
import type { PbRule } from '../core/pushbacks';
import { SCHED_KEYS } from '../core/inputs';
import { parseRamp, type SchedViz, type SchedYear, type ScheduleResult } from '../core/schedule';
import { shellColor, shellRgb } from './PitPanel';
import type { PbSummary } from './PushbacksPanel';
import { SeamViewer, type SeqSurface } from './SeamViewer';
import type { LoadedSite } from './site';

type Msg = { type: string; [k: string]: unknown };
const n0 = (x: number) => Math.round(x).toLocaleString();
const n1 = (x: number, d = 1) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const Mx = (x: number, d = 1) => n1(x / 1e6, d);

const MODES: [string, string][] = [['coal', 'Meet the coal target'], ['tmm', 'Constant TMM'], ['life', 'Fixed life']];

export function SchedulePanel({ pb, pbStale, inp, ask, subscribe, busy, setMode, site }: {
  setMode: (m: string) => void; site: LoadedSite;
  pb: PbSummary | null; pbStale: boolean; inp: Inputs; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: string | null;
}) {
  const [rule, setRuleState] = useState<PbRule>(() => (localStorage.getItem('csp.pbRule') as PbRule) || 'npv');
  const setRule = (r: PbRule) => { setRuleState(r); try { localStorage.setItem('csp.pbRule', r); } catch { /* ignore */ } };
  const [res, setRes] = useState<ScheduleResult | null>(null);
  const [viz, setViz] = useState<SchedViz | null>(null);
  const [none, setNone] = useState(false);
  const seq = useRef(0);
  useEffect(() => subscribe((m) => {
    if (m.type !== 'schedule' || m.seq !== seq.current) return;
    if (m.none) { setNone(true); setRes(null); setViz(null); } else { setNone(false); setRes(m.res as ScheduleResult); setViz((m.viz as SchedViz) ?? null); }
  }), [subscribe]);
  const sched = Object.fromEntries(SCHED_KEYS.map((k) => [k, inp[k]]));
  const key = JSON.stringify(sched);
  const idx = pb ? pb.chosen[rule] : -1;
  useEffect(() => {
    if (!pb || busy || idx < 0) return;
    const t = setTimeout(() => { seq.current++; ask({ type: 'schedule', plan: idx, sched, seq: seq.current }); }, 250);
    return () => clearTimeout(t);
  }, [pb, idx, key, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!pb) return <div className="card"><h2>Schedule</h2><p className="muted">Run the pushbacks first (Pushbacks tab): the schedule mines their phases bench by bench.</p></div>;
  const plan = pb.plans[idx];
  const P = plan.phases.length;
  const ramp = parseRamp(inp.schedRamp);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ margin: 0 }}>Yearly schedule</h2>
          <div className="seg">{MODES.map(([k, l]) => <button key={k} className={(inp.schedMode || 'coal') === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}</div>
          <span style={{ flex: 1 }} />
          {pbStale && <span className="muted">Inputs changed since the pushbacks were run</span>}
          <span className="muted">Pushbacks:</span>
          <div className="seg">
            <button className={rule === 'npv' ? 'on' : ''} onClick={() => setRule('npv')}>Highest NPV</button>
            <button className={rule === 'equal' ? 'on' : ''} onClick={() => setRule('equal')}>Equal clean coal</button>
          </div>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          The {P} phases of the pushbacks ({plan.dirLabel}) are mined bench by bench, top bench first in each phase. Coal target {inp.plantCapacity} Mt clean per year
          {ramp.length ? ` (ramp-up ${ramp.map((x) => `${n0(x * 100)}%`).join(', ')}, then 100%)` : ''};
          a phase stays {inp.schedLag} benches behind the phase before; at most {inp.schedSink} new benches per phase per year.{' '}
          ROM stockpile between {inp.schedMinStock || 0} and {inp.schedMaxStock} Mt clean at year end (each year mines coal for the plant plus the minimum).{' '}
          {inp.schedMode === 'tmm' ? <>Every year moves the same <b>{inp.schedTmm} Mbcm</b> (constant TMM): phase order until the coal is covered, then pre-stripping (most waste per coal first) up to the TMM. Coal comes out as it falls; a year mines less than the TMM only when the rules or the full stockpile stop it.</>
            : inp.schedMode === 'life' ? <>Finds the even clean coal rate (at most the plant capacity) whose schedule mines the whole pit within <b>{inp.schedLife} years</b>, mining like the meet-the-coal-target mode at that rate: coal the same every year, BCM levelled under {inp.schedBcmCap} Mbcm.</>
            : <>Each year mines in phase order until the coal is covered, then pre-strips (most waste per coal first) up to an even BCM level, and never more than that level: the lowest level (at most {inp.schedBcmCap} Mbcm) that feeds the plant in all but {inp.schedShortYears} more years than the capacity could. Years that still fall short are flagged, not chased.</>}
          {' '}A rule-based schedule (no optimiser); reruns by itself when a schedule input changes (well under a second).
        </p>
      </div>
      {none && <div className="card muted">The LG pit was run again since these pushbacks: press Run pushbacks on the Pushbacks tab, then come back.</div>}
      {res && <Results res={res} P={P} inp={inp} viz={viz} site={site} />}
    </div>
  );
}

export function Results({ res, P, inp, viz, site }: { res: ScheduleResult; P: number; inp: Inputs; viz: SchedViz | null; site: LoadedSite }) {
  const Y = res.years;
  const life = Y.length;
  const totBcm = Y.reduce((a, y) => a + y.bcm, 0), totClean = Y.reduce((a, y) => a + y.cleanT, 0);
  const fullYears = Y.filter((y) => y.cleanT >= y.target - 1e-3 * y.target).length;
  return (
    <>
      <div className="card">
        <table className="t kpi" style={{ fontSize: 13 }}>
          <tbody>
            <tr><td>NPV (schedule)</td><td><b>{n0(res.npv / 1e6)}</b> CAD M</td><td className="muted">cash flow of each year discounted at year end, minus the fixed cost each year</td></tr>
            <tr><td>Life</td><td><b>{life}</b> years</td><td className="muted">mining ends in year {res.lastMiningYear}{life > res.lastMiningYear ? `, the plant runs on from the stockpile to year ${life}` : ''}; {fullYears} years at the full coal target; {n1(totClean / 1e6)} Mt clean, {n1(totBcm / 1e6)} Mbcm in all</td></tr>
            {res.mode === 'coal' && <tr><td>Even TMM level</td><td><b>{Mx(res.level)}</b> Mbcm/yr</td><td className="muted">every year mines at most this (mining capacity {Mx(res.bcmCap)}); the lowest level with at most {inp.schedShortYears} more short years than at the capacity</td></tr>}
            {res.mode === 'tmm' && <tr><td>Constant TMM</td><td><b>{Mx(res.cap)}</b> Mbcm/yr</td><td className="muted">every year until the pit runs out (Inputs: Constant TMM); a year mines less only where the bench lag, sinking rate or a full stockpile stop it</td></tr>}
            {res.mode === 'tmm' && res.belowTmmYears.length > 0 && <tr style={{ color: 'var(--bad)' }}><td>Years below the TMM</td><td><b>{res.belowTmmYears.length}</b></td><td>years {res.belowTmmYears.join(', ')}: the bench lag, sinking rate or the full stockpile stopped mining before the TMM</td></tr>}
            {res.mode === 'life' && <tr style={res.lifeOk ? undefined : { color: 'var(--bad)' }}><td>Coal rate for the life</td><td><b>{Mx(res.coalRate, 2)}</b> Mt clean/yr</td><td>{res.lifeOk ? `lowest even coal rate (at most the plant capacity) that mines the whole pit by year ${res.lifeTarget}` : `${res.lifeTarget} years is not possible: even at the plant capacity mining ends in year ${res.lastMiningYear}. This is that schedule.`}</td></tr>}
            {res.mode === 'life' && <tr><td>Even TMM level</td><td><b>{Mx(res.level)}</b> Mbcm/yr</td><td className="muted">every year mines at most this (mining capacity {Mx(res.bcmCap)})</td></tr>}
            <tr><td>Largest stockpile</td><td><b>{Mx(res.peakStock, 2)}</b> Mt clean</td><td className="muted">year end; limits {Mx(res.minStock, 1)} to {Number.isFinite(res.maxStock) ? Mx(res.maxStock, 1) : '–'} Mt</td></tr>
            {res.lowStockYears.length > 0 && <tr style={{ color: 'var(--bad)' }}><td>Below the stockpile minimum</td><td><b>{res.lowStockYears.length}</b> years</td><td>years {res.lowStockYears.join(', ')} (the plant was fed first)</td></tr>}
            <tr style={res.shortfall > 0 ? { color: 'var(--bad)' } : undefined}><td>Coal short of the target</td><td><b>{Mx(res.shortfall, 1)}</b> Mt clean</td><td>{res.shortYears.length ? `years ${res.shortYears.join(', ')}` : 'none'} (while mining is still going on)</td></tr>
            <tr><td>Checks</td><td colSpan={2} className="muted">most new benches a phase started in a year: {res.maxSink}; smallest bench lag kept: {Number.isNaN(res.minLag) ? '–' : res.minLag} benches; run {n0(res.times.ms)} ms{res.times.vizMs != null ? ` + ${n0(res.times.vizMs)} ms for the sequence view` : ''}</td></tr>
            <tr><td>Phases</td><td colSpan={2}>{res.phaseStart.map((s, p) => <span key={p} style={{ marginRight: 14 }}><i style={{ display: 'inline-block', width: 10, height: 10, background: shellColor(p, P), marginRight: 4, borderRadius: 2 }} />Phase {p + 1}: years {s}–{res.phaseEnd[p]}</span>)}</td></tr>
          </tbody>
        </table>
      </div>
      <Bars title="TMM per year (Mbcm), by phase" years={Y} P={P} cap={(res.mode === 'tmm' ? res.cap : res.bcmCap) / 1e6} level={res.level / 1e6} tmm={res.mode === 'tmm'} />
      <CoalBars years={Y} />
      {viz && <Sequence res={res} viz={viz} P={P} site={site} />}
      <YearTable years={Y} P={P} />
    </>
  );
}

function niceStep(hi: number) {
  const raw = hi / 5, mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
}

/** Stacked bars: BCM per year by phase, with the cap and the even level. */
function Bars({ title, years, P, cap, level, tmm }: { title: string; years: SchedYear[]; P: number; cap: number; level: number; tmm: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1100, H = 260, L = 56, R = 12, T = 30, B = 30;
  const N = Math.max(1, years.length);
  const step = niceStep(Math.max(cap, ...years.map((y) => y.bcm / 1e6)));
  const hi = Math.ceil(Math.max(cap, ...years.map((y) => y.bcm / 1e6)) / step) * step;
  const cw = (W - L - R) / N, bw = Math.max(2, Math.min(26, cw * 0.72));
  const X = (y: number) => L + y * cw;
  const Yp = (v: number) => T + ((hi - v) * (H - T - B)) / hi;
  const ticks: number[] = [];
  for (let v = 0; v <= hi + 1e-9; v += step) ticks.push(v);
  return (
    <div className="card">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui' }} onMouseLeave={() => setHover(null)}>
        <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>{title}</text>
        {Array.from({ length: P }, (_, p) => <g key={p} transform={`translate(${W - R - (P - p) * 74}, 6)`}><rect width={10} height={10} rx={2} fill={shellColor(p, P)} /><text x={14} y={9} fill="#444">Phase {p + 1}</text></g>)}
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Yp(v)} y2={Yp(v)} stroke={v === 0 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Yp(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
        {years.map((yr, y) => {
          let acc = 0;
          const x = X(y) + (cw - bw) / 2;
          return (
            <g key={y}>
              {yr.bcmByPhase.map((v, p) => {
                if (v <= 0) return null;
                const a = acc / 1e6, b = (acc + v) / 1e6;
                acc += v;
                const h = Yp(a) - Yp(b);
                return <rect key={p} x={x} y={Yp(b)} width={bw} height={Math.max(0, h - (h > 3 ? 1 : 0))} fill={shellColor(p, P)} opacity={hover === null || hover === y ? 1 : 0.75} />;
              })}
              {(y % Math.ceil(N / 30) === 0) && <text x={X(y) + cw / 2} y={H - B + 14} textAnchor="middle" fill="#666">{yr.year}</text>}
              <rect x={X(y)} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(y)} />
            </g>
          );
        })}
        {tmm ? <>
          <line x1={L} x2={W - R} y1={Yp(cap)} y2={Yp(cap)} stroke="#333" strokeDasharray="5 3" />
          <text x={L + 4} y={Yp(cap) - 4} fill="#333">TMM {n1(cap, 1)}</text>
        </> : <>
          <line x1={L} x2={W - R} y1={Yp(cap)} y2={Yp(cap)} stroke="#c0392b" strokeDasharray="5 3" />
          <text x={L + 4} y={Yp(cap) - 4} fill="#c0392b">TMM cap {n0(cap)}</text>
          <line x1={L} x2={W - R} y1={Yp(level)} y2={Yp(level)} stroke="#333" strokeDasharray="2 3" />
          <text x={L + 70} y={Yp(level) - 4} fill="#333">even TMM level {n1(level, 1)}</text>
        </>}
        {hover !== null && years[hover] && (() => {
          const yr = years[hover];
          const lines = [`Year ${yr.year}: TMM ${n1(yr.bcm / 1e6)} Mbcm`, ...yr.bcmByPhase.map((v, p) => (v > 0 ? `Phase ${p + 1}: ${n1(v / 1e6)}` : '')).filter(Boolean)];
          const bx = Math.min(X(hover) + cw + 6, W - R - 170);
          return (
            <g pointerEvents="none">
              <rect x={bx} y={T + 4} width={166} height={14 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
              {lines.map((l, i) => <text key={i} x={bx + 8} y={T + 18 + i * 14} fill="#222" fontWeight={i === 0 ? 650 : 400}>{l}</text>)}
            </g>
          );
        })()}
      </svg>
    </div>
  );
}

/** Clean coal to the plant per year against the target, and the stockpile at year end. */
function CoalBars({ years }: { years: SchedYear[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1100, H = 230, L = 56, R = 12, T = 30, B = 30;
  const N = Math.max(1, years.length);
  const top = Math.max(...years.map((y) => Math.max(y.target, y.cleanT, y.stock) / 1e6), 1);
  const step = niceStep(top);
  const hi = Math.ceil(top / step) * step;
  const cw = (W - L - R) / N, bw = Math.max(2, Math.min(26, cw * 0.72));
  const X = (y: number) => L + y * cw;
  const Yp = (v: number) => T + ((hi - v) * (H - T - B)) / hi;
  const ticks: number[] = [];
  for (let v = 0; v <= hi + 1e-9; v += step) ticks.push(v);
  const tgt = years.map((y, i) => `${i ? 'L' : 'M'}${X(i)},${Yp(y.target / 1e6)} H${X(i + 1)}`).join(' ');
  const stock = years.map((y, i) => `${X(i) + cw / 2},${Yp(y.stock / 1e6)}`).join(' ');
  return (
    <div className="card">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui' }} onMouseLeave={() => setHover(null)}>
        <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>Clean coal to the plant per year (Mt), target and stockpile</text>
        <g transform={`translate(${W - R - 330}, 6)`}>
          <rect width={10} height={10} rx={2} fill="#257de0" /><text x={14} y={9} fill="#444">to the plant</text>
          <line x1={100} x2={118} y1={5} y2={5} stroke="#c0392b" strokeWidth={2} /><text x={122} y={9} fill="#444">target</text>
          <line x1={180} x2={198} y1={5} y2={5} stroke="#8e44ad" strokeWidth={2} strokeDasharray="4 2" /><text x={202} y={9} fill="#444">stockpile (year end)</text>
        </g>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Yp(v)} y2={Yp(v)} stroke={v === 0 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Yp(v) + 4} textAnchor="end" fill="#666">{n1(v, step < 1 ? 1 : 0)}</text></g>)}
        {years.map((yr, y) => {
          const v = yr.cleanT / 1e6, h = Yp(0) - Yp(v), x = X(y) + (cw - bw) / 2, short = yr.cleanT < yr.target * 0.999;
          return (
            <g key={y}>
              <rect x={x} y={Yp(v)} width={bw} height={Math.max(0, h)} rx={Math.min(3, bw / 2, h)} fill={short ? '#e8a33c' : '#257de0'} />
              {(y % Math.ceil(N / 30) === 0) && <text x={X(y) + cw / 2} y={H - B + 14} textAnchor="middle" fill="#666">{yr.year}</text>}
              <rect x={X(y)} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(y)} />
            </g>
          );
        })}
        <path d={tgt} fill="none" stroke="#c0392b" strokeWidth={2} />
        <polyline points={stock} fill="none" stroke="#8e44ad" strokeWidth={2} strokeDasharray="4 2" />
        {hover !== null && years[hover] && (() => {
          const yr = years[hover];
          const lines = [`Year ${yr.year}`, `to the plant ${n1(yr.cleanT / 1e6, 2)} Mt`, `target ${n1(yr.target / 1e6, 2)} Mt`, `mined ${n1(yr.minedClean / 1e6, 2)} Mt`, `stockpile ${n1(yr.stock / 1e6, 2)} Mt`];
          const bx = Math.min(X(hover) + cw + 6, W - R - 160);
          return (
            <g pointerEvents="none">
              <rect x={bx} y={T + 4} width={156} height={14 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
              {lines.map((l, i) => <text key={i} x={bx + 8} y={T + 18 + i * 14} fill="#222" fontWeight={i === 0 ? 650 : 400}>{l}</text>)}
            </g>
          );
        })()}
      </svg>
      <p className="muted" style={{ marginBottom: 0, fontSize: 11 }}>Orange bars = years below the coal target.</p>
    </div>
  );
}

function YearTable({ years, P }: { years: SchedYear[]; P: number }) {
  return (
    <div className="card">
      <h2>Year by year</h2>
      <div style={{ overflowX: 'auto' }}><table className="t" style={{ fontSize: 12 }}>
        <thead><tr><th>Year</th><th>TMM Mbcm</th><th>Waste Mbcm</th>{Array.from({ length: P }, (_, p) => <th key={p}>Phase {p + 1} Mbcm</th>)}<th>Clean mined Mt</th><th>Target Mt</th><th>To plant Mt</th><th>Stockpile Mt</th>
          <th>Revenue CAD M</th><th>Cost CAD M</th><th>Cash flow CAD M</th><th>Discounted CAD M</th></tr></thead>
        <tbody>{years.map((y) => (
          <tr key={y.year} style={y.cleanT < y.target * 0.999 ? { background: '#fdf1df' } : undefined}>
            <td>{y.year}</td><td>{Mx(y.bcm)}</td><td>{Mx(y.wasteBcm)}</td>{y.bcmByPhase.map((v, p) => <td key={p}>{v > 0 ? Mx(v) : '–'}</td>)}
            <td>{Mx(y.minedClean, 2)}</td><td>{Mx(y.target, 2)}</td><td>{Mx(y.cleanT, 2)}</td><td>{Mx(y.stock, 2)}</td>
            <td>{n0(y.revenue / 1e6)}</td><td>{n0(y.cost / 1e6)}</td><td>{n0(y.cash / 1e6)}</td><td>{n0(y.dcf / 1e6)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <p className="muted" style={{ fontSize: 11, marginBottom: 0 }}>Shaded rows: coal below the target. Mining and haulage costs count in the year the BCM is mined; revenue, processing and selling in the year the coal goes to the plant (stockpile coal at the stockpile's average value).</p>
    </div>
  );
}

/** Mining sequence: plan view of the pit at the end of a chosen year, with a year slider and play button. */
/** Per column at the end of year t: the block being mined (first listed with y1 <= t <= y2) and the deepest finished one. */
function yearState(v: SchedViz, t: number) {
  const N = v.nx * v.ny, active = new Int32Array(N).fill(-1), deep = new Int32Array(N).fill(-1), mined = new Int32Array(N);
  for (let c = 0; c < N; c++)
    for (let o = v.start[c]; o < v.start[c + 1]; o++) {
      if (v.y2[o] && v.y2[o] <= t) { mined[c]++; deep[c] = o; }
      if (active[c] < 0 && v.y1[o] && v.y1[o] <= t && v.y2[o] >= t) active[c] = o;
    }
  return { active, deep, mined };
}
const PALE = 0.62;
const pale = (q: number[]) => q.map((x) => Math.round(x + (255 - x) * PALE));
const UNMINED = [214, 211, 204];

export function Sequence({ res, viz: v, P, site }: { res: ScheduleResult; viz: SchedViz; P: number; site: LoadedSite }) {
  const Y = res.years;
  const [t, setT] = useState(1);
  const [play, setPlay] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [stip, setStip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [axis, setAxis] = useState<'ew' | 'ns'>('ns');
  const [pos, setPos] = useState<{ i: number; j: number }>({ i: -1, j: -1 });
  const ref = useRef<HTMLCanvasElement>(null);
  const sref = useRef<HTMLCanvasElement>(null);
  // the step after the last year shows the final pit (everything mined)
  const fin = t > Y.length;
  const yr = fin ? Y.length + 1 : Math.max(1, t);
  useEffect(() => { if (t > Y.length + 1) setT(Y.length + 1); }, [Y.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!play) return;
    const h = setInterval(() => setT((x) => { if (x >= Y.length + 1) { setPlay(false); return x; } return x + 1; }), 700);
    return () => clearInterval(h);
  }, [play, Y.length]);
  // section position: keep it inside the window, default through the middle
  const si = pos.i >= 0 && pos.i < v.nx ? pos.i : Math.floor(v.nx / 2);
  const sj = pos.j >= 0 && pos.j < v.ny ? pos.j : Math.floor(v.ny / 2);
  const rgb = useMemo(() => Array.from({ length: P }, (_, p) => shellRgb(p, P)), [P]);
  const st = useMemo(() => yearState(v, yr), [v, yr]);
  const W = 500, s = Math.min(W / Math.max(1, v.nx), 460 / Math.max(1, v.ny)), CW = Math.round(v.nx * s), CH = Math.round(v.ny * s);
  const colInfo = (c: number) => {
    const a = v.start[c], b = v.start[c + 1];
    return a === b ? null : { n: b - a, mined: st.mined[c], active: st.active[c], deep: st.deep[c], a, last: b - 1 };
  };
  // plan
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx || !v.nx) return;
    const img = ctx.createImageData(v.nx, v.ny);
    for (let j = 0; j < v.ny; j++)
      for (let i = 0; i < v.nx; i++) {
        const c = j * v.nx + i;
        let px: number[];
        if (v.start[c] === v.start[c + 1]) px = [250, 249, 246];
        else if (st.active[c] >= 0) px = rgb[v.phase[st.active[c]]];
        else if (st.mined[c] > 0) px = fin ? rgb[v.phase[st.deep[c]]] : pale(rgb[v.phase[st.deep[c]]]);
        else px = UNMINED;
        img.data.set([px[0], px[1], px[2], 255], ((v.ny - 1 - j) * v.nx + i) * 4);
      }
    const off = new OffscreenCanvas(v.nx, v.ny);
    off.getContext('2d')!.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, CW, CH);
    ctx.drawImage(off, 0, 0, CW, CH);
    // section line
    ctx.strokeStyle = '#c0392b';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (axis === 'ew') { const yy = (v.ny - 1 - sj + 0.5) * s; ctx.moveTo(0, yy); ctx.lineTo(CW, yy); }
    else { const xx = (si + 0.5) * s; ctx.moveTo(xx, 0); ctx.lineTo(xx, CH); }
    ctx.stroke();
    ctx.setLineDash([]);
  }, [v, st, rgb, CW, CH, s, axis, si, sj, fin]);

  // elevation range of the window (for the section)
  const zr = useMemo(() => {
    let lo = Infinity, hi = -Infinity;
    for (let o = 0; o < v.z.length; o++) { lo = Math.min(lo, v.z[o]); hi = Math.max(hi, v.z[o] + v.bh); }
    for (let c = 0; c < v.topo.length; c++) if (Number.isFinite(v.topo[c])) hi = Math.max(hi, v.topo[c]);
    return { lo: lo - 20, hi: hi + 20 };
  }, [v]);
  // section: columns along the chosen line; W left for W–E, N left for N–S (as on the other tabs)
  const line = useMemo(() => {
    const cols: number[] = [];
    if (axis === 'ew') for (let i = 0; i < v.nx; i++) cols.push(sj * v.nx + i);
    else for (let j = v.ny - 1; j >= 0; j--) cols.push(j * v.nx + si);
    return cols;
  }, [v, axis, si, sj]);
  const SW = 730, SH = 400, PADL = 46, PADB = 22;
  const sx = (SW - PADL - 8) / Math.max(1, line.length);
  const hm = line.length * v.dx, vm = zr.hi - zr.lo;
  const sy = (SH - PADB - 8) / Math.max(1, vm);
  const ve = sy / Math.max(1e-9, sx / v.dx);
  const Xs = (k: number) => PADL + k * sx, Ys = (z: number) => 8 + (zr.hi - z) * sy;
  useEffect(() => {
    const ctx = sref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, SW, SH);
    ctx.fillStyle = '#fbfaf8';
    ctx.fillRect(PADL, 8, SW - PADL - 8, SH - PADB - 8);
    // grid lines every 100 m
    ctx.strokeStyle = '#e4e1da'; ctx.fillStyle = '#777'; ctx.font = '11px system-ui'; ctx.lineWidth = 1;
    for (let z = Math.ceil(zr.lo / 100) * 100; z <= zr.hi; z += 100) {
      const y = Math.round(Ys(z)) + 0.5;
      ctx.beginPath(); ctx.moveTo(PADL, y); ctx.lineTo(SW - 8, y); ctx.stroke();
      ctx.fillText(String(z), 4, y + 4);
    }
    const end: number[] = [];
    line.forEach((c, k) => {
      const a = v.start[c], b = v.start[c + 1];
      const x0 = Xs(k), w = Math.max(1, sx - (sx > 4 ? 0.6 : 0));
      for (let o = a; o < b; o++) {
        const done = v.y2[o] && v.y2[o] < yr, now = v.y1[o] && v.y1[o] <= yr && v.y2[o] >= yr;
        if (done) continue;
        const q = now ? rgb[v.phase[o]] : pale(rgb[v.phase[o]]);
        ctx.fillStyle = `rgb(${q[0]},${q[1]},${q[2]})`;
        const top = o === a && Number.isFinite(v.topo[c]) ? Math.min(v.topo[c], v.z[o] + v.bh) : v.z[o] + v.bh;
        ctx.fillRect(x0, Ys(top), w, Math.max(1, Ys(v.z[o]) - Ys(top)));
      }
      end.push(a === b ? v.topo[c] : st.deep[c] >= 0 ? v.z[st.deep[c]] : Number.isFinite(v.topo[c]) ? v.topo[c] : v.z[a] + v.bh);
    });
    const step = (zs: (k: number) => number, colr: string, wdt: number, dash: number[] = []) => {
      ctx.strokeStyle = colr; ctx.lineWidth = wdt; ctx.setLineDash(dash); ctx.beginPath();
      let pen = false;
      line.forEach((_, k) => {
        const z = zs(k);
        if (!Number.isFinite(z)) { pen = false; return; }
        if (!pen) { ctx.moveTo(Xs(k), Ys(z)); pen = true; } else ctx.lineTo(Xs(k), Ys(z));
        ctx.lineTo(Xs(k + 1), Ys(z));
      });
      ctx.stroke(); ctx.setLineDash([]);
    };
    // final pit bottom (bench floor of the deepest block), topo, and the surface at the end of the year
    step((k) => { const c = line[k]; return v.start[c] === v.start[c + 1] ? NaN : v.z[v.start[c + 1] - 1]; }, '#8a8579', 1.2, [4, 3]);
    step((k) => v.topo[line[k]], '#7a5a2c', 1.2);
    step((k) => end[k], '#1d2126', 2);
    ctx.fillStyle = '#444'; ctx.font = '12px system-ui';
    ctx.fillText(axis === 'ew' ? 'W' : 'N', PADL + 4, SH - 6);
    const r2 = axis === 'ew' ? 'E' : 'S';
    ctx.fillText(r2, SW - 8 - ctx.measureText(r2).width - 2, SH - 6);
  }, [line, v, st, yr, rgb, zr, sx, sy]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3D: one block-top per in-pit column, the surface at the end of the year
  const g3 = useMemo(() => ({ x0: v.ex, y0: v.ny0, dx: v.dx, nx: v.nx, ny: v.ny }), [v]);
  const mask = useMemo(() => { const m = new Uint8Array(v.nx * v.ny); for (let c = 0; c < m.length; c++) m[c] = v.start[c + 1] > v.start[c] ? 1 : 0; return m; }, [v]);
  const seq = useMemo<SeqSurface>(() => {
    const N = v.nx * v.ny, z = new Float32Array(N), col = new Float32Array(N * 3), edge = new Float32Array(N);
    for (let c = 0; c < N; c++) {
      const a = v.start[c];
      if (a === v.start[c + 1]) continue;
      const top = Number.isFinite(v.topo[c]) ? Math.min(v.topo[c], v.z[a] + v.bh) : v.z[a] + v.bh;
      edge[c] = Number.isFinite(v.topo[c]) ? v.topo[c] : top;
      let q: number[];
      if (st.deep[c] >= 0) { z[c] = v.z[st.deep[c]]; q = st.active[c] >= 0 || fin ? rgb[v.phase[st.active[c] >= 0 ? st.active[c] : st.deep[c]]] : pale(rgb[v.phase[st.deep[c]]]); }
      else { z[c] = top; q = st.active[c] >= 0 ? rgb[v.phase[st.active[c]]] : UNMINED; }
      col[3 * c] = q[0] / 255; col[3 * c + 1] = q[1] / 255; col[3 * c + 2] = q[2] / 255;
    }
    return { grid: g3, mask, z, rgb: col, edge, label: fin ? 'Final pit (all mined)' : `Pit at the end of year ${yr}`, sub: fin ? 'coloured by the phase that mines the pit floor' : 'strong colour = mined this year, pale = mined before, grey = not mined yet' };
  }, [v, st, rgb, g3, mask, yr, fin]);

  const y = Y[yr - 1];
  const act = y ? y.bcmByPhase.map((b, p) => ({ p, b })).filter((x) => x.b > 0) : [];
  let cum = 0, cumC = 0;
  for (let q = 0; q < Math.min(yr, Y.length); q++) { cum += Y[q].bcm; cumC += Y[q].minedClean; }
  // per phase: share of its TMM mined by the end of the year
  const phTot = Array.from({ length: P }, (_, p) => Y.reduce((a2, r) => a2 + r.bcmByPhase[p], 0));
  const phCum = Array.from({ length: P }, (_, p) => Y.slice(0, Math.min(yr, Y.length)).reduce((a2, r) => a2 + r.bcmByPhase[p], 0));
  const tot = Y.reduce((a, r) => a + r.bcm, 0), totC = Y.reduce((a, r) => a + r.minedClean, 0);
  const planHit = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left) / s), j = v.ny - 1 - Math.floor((e.clientY - r.top) / s);
    return i >= 0 && j >= 0 && i < v.nx && j < v.ny ? { i, j, x: e.clientX - r.left, y: e.clientY - r.top } : null;
  };
  const nSec = axis === 'ew' ? v.ny : v.nx, kSec = axis === 'ew' ? sj : si;
  const bar = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <button onClick={() => { if (!play && yr >= Y.length) setT(1); setPlay(!play); }}>{play ? 'Pause' : 'Play'}</button>
      <input type="range" min={1} max={Y.length + 1} value={yr} onChange={(e) => { setPlay(false); setT(+e.target.value); }} style={{ flex: 1 }} aria-label="Year" />
      <b style={{ minWidth: 90 }}>{fin ? 'Final pit' : `Year ${yr}`}</b>
    </div>
  );
  const kpi = (label: string, val: React.ReactNode) => <div style={{ padding: '4px 10px', borderLeft: '1px solid var(--line)' }}><div className="muted" style={{ fontSize: 11 }}>{label}</div><div>{val}</div></div>;
  return (
    <div className="card">
      <h2 style={{ margin: '0 0 6px' }}>Mining sequence</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        The pit at the end of each year ({n0(v.dx)} m columns, {n0(v.bh)} m benches); one year bar (between the 2D views and the 3D view) drives all three. Strong colour = mined in that year, by phase;
        pale = mined in earlier years (plan, 3D) or still to mine (section); grey = in the final pit, not mined yet. A bench counts as mined in every year from its first to its last year. Updates with the schedule.
      </p>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
        <span className="muted">Section:</span>
        <div className="seg">
          <button className={axis === 'ns' ? 'on' : ''} onClick={() => setAxis('ns')} title="Section running north–south">N–S</button>
          <button className={axis === 'ew' ? 'on' : ''} onClick={() => setAxis('ew')} title="Section running west–east">W–E</button>
        </div>
        <input type="range" min={0} max={nSec - 1} value={kSec} style={{ width: 200 }} aria-label="Section position"
          onChange={(e) => { const k = +e.target.value; setPos(axis === 'ew' ? { i: si, j: k } : { i: k, j: sj }); }} />
        <span className="muted">{kSec + 1} of {nSec} · or click the plan to move it</span>
      </div>
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative' }}>
          <canvas ref={ref} width={CW} height={CH} style={{ width: CW, height: CH, border: '1px solid var(--line)', cursor: 'crosshair' }}
            onClick={(e) => { const h = planHit(e); if (h) setPos({ i: h.i, j: h.j }); }}
            onMouseMove={(e) => {
              const h = planHit(e);
              const c = h ? colInfo(h.j * v.nx + h.i) : null;
              if (!h || !c) { setTip(null); return; }
              const parts: string[] = [];
              if (c.active >= 0) parts.push(`mining phase ${v.phase[c.active] + 1} at ${n0(v.z[c.active])} m this year`);
              parts.push(c.mined ? `${c.mined} of ${c.n} benches mined, floor ${n0(v.z[c.deep])} m` : `${c.n} benches, none mined yet`);
              parts.push(`pit bottom ${n0(v.z[c.last])} m, done in year ${v.y2[c.last]}`);
              setTip({ x: h.x, y: h.y, text: parts.join(' · ') });
            }}
            onMouseLeave={() => setTip(null)} />
          {tip && <div className="map-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
          <div style={{ fontSize: 11, color: '#666', marginTop: 4 }}>Plan, N up · red dashed line = the section on the right</div>
        </div>
        <div style={{ position: 'relative' }}>
          <canvas ref={sref} width={SW} height={SH} style={{ width: SW, height: SH, border: '1px solid var(--line)' }}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const k = Math.floor((e.clientX - r.left - PADL) / sx), z = zr.hi - (e.clientY - r.top - 8) / sy;
              if (k < 0 || k >= line.length) { setStip(null); return; }
              const c = line[k], a = v.start[c], b = v.start[c + 1];
              let text = `elev ${n0(z)} m`;
              for (let o = a; o < b; o++) if (z >= v.z[o] && z < v.z[o] + v.bh) {
                text = `phase ${v.phase[o] + 1}, bench ${n0(v.z[o])}–${n0(v.z[o] + v.bh)} m, mined ${v.y1[o] === v.y2[o] ? `in year ${v.y1[o]}` : `years ${v.y1[o]}–${v.y2[o]}`}`;
                break;
              }
              setStip({ x: e.clientX - r.left, y: e.clientY - r.top, text });
            }}
            onMouseLeave={() => setStip(null)} />
          {stip && <div className="map-tip" style={{ left: stip.x + 12, top: stip.y + 12 }}>{stip.text}</div>}
          <div style={{ fontSize: 11, color: '#666', marginTop: 4, maxWidth: SW }}>
            Section {axis === 'ew' ? 'W–E' : 'N–S'}, {n1(hm / 1000)} km long · vertical ×{n1(ve)} · black = {fin ? 'final pit surface' : `surface at the end of year ${yr}`} · brown = topo · dashed = final pit bottom · white below the topo = mined already
          </div>
        </div>
        <div style={{ minWidth: 230, fontSize: 12.5 }}>
          <b>{fin ? 'Final pit' : `End of year ${yr}`}</b>
          <div className="muted" style={{ fontSize: 11, margin: '2px 0 8px' }}>share of each phase's TMM mined</div>
          {phTot.map((tt, p) => {
            const f = tt > 0 ? phCum[p] / tt : 0;
            const working = !fin && y && y.bcmByPhase[p] > 0;
            return <div key={p} style={{ marginBottom: 7 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span><i style={{ display: 'inline-block', width: 10, height: 10, background: shellColor(p, P), marginRight: 5, borderRadius: 2 }} />Phase {p + 1}{working ? ' · working' : ''}</span><span>{n0(100 * f)}%</span></div>
              <div style={{ height: 6, background: '#ebe8e1', borderRadius: 3, marginTop: 2 }}><div style={{ width: `${100 * f}%`, height: 6, background: shellColor(p, P), borderRadius: 3 }} /></div>
              <div className="muted" style={{ fontSize: 11 }}>{Mx(phCum[p])} of {Mx(tt)} Mbcm{working ? `, floor ${n0(y!.floorByPhase[p])} m` : ''}</div>
            </div>;
          })}
          <div style={{ borderTop: '1px solid var(--line)', paddingTop: 6, marginTop: 4 }}>
            <div>Pit: <b>{n0((100 * cum) / Math.max(1, tot))}%</b> of TMM, <b>{n0((100 * cumC) / Math.max(1, totC))}%</b> of clean coal mined</div>
            {!fin && y && <div>Stockpile {Mx(y.stock, 2)} Mt · plant {Mx(y.cleanT, 2)} of {Mx(y.target, 2)} Mt</div>}
          </div>
        </div>
      </div>
      <div style={{ margin: '16px 0 8px', padding: '10px 12px', background: '#f6f4ef', borderRadius: 8 }}>
        {bar}
        <div style={{ display: 'flex', flexWrap: 'wrap', marginTop: 8, fontSize: 13 }}>
          {fin && kpi('Final pit', <><b>{Mx(tot)}</b> Mbcm TMM, {Mx(totC)} Mt clean coal, mined in {Y.length} years</>)}
          {!fin && kpi('TMM this year', <><b>{y ? Mx(y.bcm) : '–'}</b> Mbcm</>)}
          {!fin && kpi('Clean coal mined', <>{y ? Mx(y.minedClean, 2) : '–'} Mt</>)}
          {!fin && kpi('Plant feed / target', <span style={y && res.shortYears.includes(yr) ? { color: 'var(--bad)' } : undefined}>{y ? `${Mx(y.cleanT, 2)} / ${Mx(y.target, 2)}` : '–'} Mt{res.shortYears.includes(yr) ? ' (short)' : ''}</span>)}
          {!fin && kpi('Stockpile, year end', <>{y ? Mx(y.stock, 2) : '–'} Mt</>)}
          {!fin && kpi('Phases working', act.length ? act.map(({ p, b }) => (
            <span key={p} style={{ marginRight: 12, whiteSpace: 'nowrap' }}><i style={{ display: 'inline-block', width: 10, height: 10, background: shellColor(p, P), marginRight: 4, borderRadius: 2 }} />{p + 1}: {Mx(b)} Mbcm, floor {n0(y!.floorByPhase[p])} m</span>
          )) : <span className="muted">none (plant runs on the stockpile)</span>)}
        </div>
      </div>
      <h3 style={{ margin: '10px 0 8px' }}>3D, {fin ? 'final pit (all mined)' : `end of year ${yr}`}</h3>
      <p className="muted" style={{ marginTop: 0 }}>Same colours as the plan; each {n0(v.dx)} m column is drawn as a flat block top at its year-end floor (topo where not mined yet). Seams and the design shell start hidden: switch them on in the list.</p>
      <SeamViewer grid={site.model.grid} seams={site.view} pitShell={site.pitShell} topo={site.topo} meshes={site.meshes} seq={seq} seamsOn={false} pitOn={false} />
    </div>
  );
}
