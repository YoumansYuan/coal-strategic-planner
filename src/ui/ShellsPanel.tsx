import { useEffect, useMemo, useRef, useState } from 'react';
import type { Grid, Inputs } from '../core/types';
import { SR_MODES, stripRatio, type PitStats, type SectionData, type SrMode } from '../core/lg';
import type { ShellResult } from '../core/shells';
import type { PitLimit } from '../core/limit';
import { SectionCanvas, shellColor, type LgSummary } from './PitPanel';
import { fmtTime } from './format';

export type ShellSummary = Omit<ShellResult, 'shellOf'>;
type Msg = { type: string; [k: string]: unknown };

const n0 = (x: number) => Math.round(x).toLocaleString();
const n1 = (x: number, d = 1) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const Mx = (x: number, d = 1) => n1(x / 1e6, d);

export function ShellsPanel({ sh, lg, inp, shInp, stale, limit, wasteDensity, run, busy, ask, subscribe }: {
  sh: ShellSummary | null; lg: LgSummary | null; inp: Inputs; shInp: Inputs | null; stale: boolean; limit: PitLimit | null; wasteDensity: number;
  run: () => void; busy: string | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void;
}) {
  const [srMode, setSrModeState] = useState<SrMode>(() => (localStorage.getItem('csp.srMode') as SrMode) || 'bcm');
  const setSrMode = (m: SrMode) => { setSrModeState(m); try { localStorage.setItem('csp.srMode', m); } catch { /* ignore */ } };
  const S = sh?.rfs.length ?? 0;
  const bestIdx = useMemo(() => (sh ? sh.best.reduce((bi, v, i, a) => (v > a[bi] ? i : bi), 0) : -1), [sh]);
  const [hover, setHover] = useState<number | null>(null);
  const k = shInp ?? inp;
  const hasFixed = !!sh && sh.fixed.some((x) => x > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ margin: 0, flex: 1 }}>Nested pit shells by revenue factor</h2>
          {stale && sh && <span className="muted">Inputs changed since these shells were run</span>}
          <button className="btn" onClick={run} disabled={!!busy}>Run nested shells</button>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Revenue factor {inp.rfMin} to {inp.rfMax} in steps of {inp.rfStep} (change on the Inputs tab). Each shell is the LG pit with the price × RF and the same costs.
          Discounted value: {(k.discountRate * 100).toFixed(1)}% per year, {k.plantCapacity} Mt clean coal per year, fixed cost CAD {k.fixedCost} M per year, no limit on waste. Best case = shell by shell, inside out; worst case = the whole pit bench by bench, top down.
          Runs the LG pit first if the inputs changed{lg ? '' : ' (no LG run yet)'}.
        </p>
        {busy && <p>⏳ {busy}</p>}
      </div>

      {sh && (
        <>
          <div className="card">
            <h2>Pit by pit</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <PitChart sh={sh} hover={hover} setHover={setHover} bestIdx={bestIdx} kind="npv" />
              <PitChart sh={sh} hover={hover} setHover={setHover} bestIdx={bestIdx} kind="coal" />
            </div>
            <div style={{ overflowX: 'auto', marginTop: 12 }}><table className="t" style={{ fontSize: 12.5 }}>
              <thead><tr><th>Shell</th><th>RF</th><th>Blocks</th><th>Total Mbcm</th><th>Waste Mbcm</th><th>ROM Mt</th><th>Clean Mt</th>
                <th>SR <select value={srMode} onChange={(e) => setSrMode(e.target.value as SrMode)} style={{ font: 'inherit', fontSize: 12 }}>{SR_MODES.map((m) => <option key={m.k} value={m.k}>{m.label}</option>)}</select></th>
                <th>Value CAD M (undiscounted)</th>{hasFixed && <th>− Fixed CAD M</th>}<th>Best case CAD M</th><th>Worst case CAD M</th><th>Years</th><th>Increment: clean Mt</th><th>Increment SR</th><th title="Price at which this shell is the LG pit: RF × price">Shell price USD/t</th><th title="Price at which the whole pit's undiscounted value (after fixed cost) is zero">B/E pit USD/t</th><th title="Price at which this increment alone pays for itself (undiscounted)">B/E increment USD/t</th><th title="Price at which the best case NPV is zero">B/E best NPV USD/t</th><th title="Price at which the worst case NPV is zero">B/E worst NPV USD/t</th></tr></thead>
              <tbody>
                {sh.pits.map((p, s) => {
                  const inc = sh.incs[s];
                  const sr = (x: PitStats) => { const v = stripRatio(x, srMode, wasteDensity); return Number.isFinite(v) ? v.toFixed(2) : '–'; };
                  return (
                    <tr key={s} onMouseEnter={() => setHover(s)} onMouseLeave={() => setHover(null)}
                      style={{ fontWeight: s === bestIdx || Math.abs(sh.rfs[s] - 1) < 1e-9 ? 650 : undefined, background: hover === s ? '#f3efe6' : undefined }}>
                      <td><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: shellColor(s, S), marginRight: 6 }} />{s + 1}</td>
                      <td>{sh.rfs[s].toFixed(2)}{Math.abs(sh.rfs[s] - 1) < 1e-9 ? ' (LG)' : ''}</td>
                      <td>{n0(p.blocks)}</td><td>{Mx(p.bcm)}</td><td>{Mx(p.wasteBcm)}</td><td>{Mx(p.romT)}</td><td>{Mx(p.cleanT)}</td><td>{sr(p)}</td>
                      <td>{n0(p.value / 1e6)}</td>{hasFixed && <td>{n0((p.value - sh.fixed[s]) / 1e6)}</td>}<td>{n0(sh.best[s] / 1e6)}{s === bestIdx ? ' ★' : ''}</td><td>{n0(sh.worst[s] / 1e6)}</td><td>{n1(sh.life[s], 1)}</td>
                      <td>{Mx(inc.cleanT)}</td><td>{sr(inc)}</td>
                      {(['shell', 'pit', 'inc', 'best', 'worst'] as const).map((key) => <td key={key}>{Number.isFinite(sh.be[key][s]) ? n0(sh.be[key][s]) : '–'}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            <p className="muted" style={{ marginBottom: 0 }}>
              Every pit is valued at the base price (RF 1.0). "− Fixed" = undiscounted value minus fixed cost × years; best / worst case already take off the discounted fixed cost. ★ = highest best-case value.
              Break-even prices (B/E) are in USD per clean t at the exchange rate on the Inputs tab (price now {k.priceUsd}): shell price = RF × price (the last increment of that shell just pays); B/E pit = all costs of the pit (and fixed cost × years) / clean t; B/E increment = the same for the increment alone; B/E best / worst NPV = the price at which that case's NPV is zero. "Increment" = the blocks this shell adds to the one before.
              Solve {fmtTime(sh.times.solve / 1000)}, pit-by-pit {fmtTime(sh.times.npv / 1000)}.
            </p>
          </div>
          {lg && <ShellSection lg={lg} sh={sh} limit={limit} ask={ask} subscribe={subscribe} busy={!!busy} />}
        </>
      )}
    </div>
  );
}

/** Pit-by-pit charts. kind "npv": best and worst case discounted value (one axis, $B). kind "coal": clean coal per pit. */
function PitChart({ sh, hover, setHover, bestIdx, kind }: { sh: ShellSummary; hover: number | null; setHover: (s: number | null) => void; bestIdx: number; kind: 'npv' | 'coal' }) {
  const W = 560, H = 270, L = 56, R = 12, T = 30, B = 40;
  const S = sh.rfs.length;
  const series = kind === 'npv'
    ? [{ name: 'Best case', color: '#257de0', v: sh.best.map((x) => x / 1e9) }, { name: 'Worst case', color: '#f47230', v: sh.worst.map((x) => x / 1e9) }]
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
        <g key={s.name} transform={`translate(${W - R - 170 + i * 88}, 10)`}>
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
      {sh.rfs.map((rf, s) => (S <= 20 || s % 2 === 0) && <text key={s} x={X(s)} y={H - B + 14} textAnchor="middle" fill="#666">{rf.toFixed(2)}</text>)}
      <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" fill="#666">Revenue factor of the final pit</text>
      {hover !== null && <rect x={X(hover) - (W - L - R) / S / 2} y={T} width={(W - L - R) / S} height={H - T - B} fill="#000" opacity={0.05} />}
      {kind === 'coal'
        ? series[0].v.map((v, s) => (
          <path key={s} d={`M${X(s) - bw / 2},${Y(0)} V${Y(v) + Math.min(4, Y(0) - Y(v))} q0,-4 4,-4 H${X(s) + bw / 2 - 4} q4,0 4,4 V${Y(0)} Z`} fill={shellColor(s, S)} />
        ))
        : series.map((sr) => (
          <g key={sr.name}>
            <polyline points={sr.v.map((v, s) => `${X(s)},${Y(v)}`).join(' ')} fill="none" stroke={sr.color} strokeWidth={2} />
            {sr.v.map((v, s) => <circle key={s} cx={X(s)} cy={Y(v)} r={s === bestIdx && sr.name === 'Best case' ? 5.5 : 4} fill={sr.color} stroke="#fff" strokeWidth={2} />)}
          </g>
        ))}
      {kind === 'npv' && bestIdx >= 0 && <text x={X(bestIdx)} y={Y(series[0].v[bestIdx]) - 10} textAnchor="middle" fill="#222" fontWeight={650}>best {fmt(series[0].v[bestIdx])}</text>}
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

function ShellSection({ lg, sh, limit, ask, subscribe, busy }: { lg: LgSummary; sh: ShellSummary; limit: PitLimit | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: boolean }) {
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
  const [sec, setSec] = useState<SectionData | null>(null);
  useEffect(() => subscribe((m) => { if (m.type === 'section') setSec(m.sec as SectionData); }), [subscribe]);
  useEffect(() => { if (!busy) ask({ type: 'section', axis, index }); }, [axis, index, sh, busy]); // eslint-disable-line react-hooks/exhaustive-deps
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
      <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 12 }}>
        <ShellPlan grid={g} plan={sh.planShell} S={S} limit={limit} axis={axis} index={index} onPick={(i, j) => setIndex(axis === 'ew' ? j : i)} />
        {sec ? <SectionCanvas sec={sec} colour="shell" shells={S} picked={-1} onPick={() => undefined} /> : <div className="muted">Loading section…</div>}
      </div>
      <div className="legend">
        <span><i style={{ background: shellColor(0, S) }} />shell 1 (RF {sh.rfs[0].toFixed(2)}, mined first)</span>
        <span><i style={{ background: shellColor(Math.floor((S - 1) / 2), S) }} />middle shells</span>
        <span><i style={{ background: shellColor(S - 1, S) }} />shell {S} (RF {sh.rfs[S - 1].toFixed(2)})</span>
        <span><i style={{ background: '#555', opacity: 0.5 }} />coal outside every shell</span>
        <span><i style={{ background: '#e0663a' }} />LG pit outline (RF 1.0)</span>
        <span><i style={{ background: '#222' }} />design pit shell (dashed)</span>
        <span><i style={{ background: '#4caf50' }} />topo</span>
      </div>
    </div>
  );
}

/** Plan: each column coloured by the smallest shell that mines it (so the shells show as rings). North up. */
function ShellPlan({ grid: g, plan, S, limit, axis, index, onPick }: { grid: Grid; plan: Uint8Array; S: number; limit: PitLimit | null; axis: 'ew' | 'ns'; index: number; onPick: (i: number, j: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 260, s = W / g.nx, H = Math.round(g.ny * s);
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    const img = ctx.createImageData(g.nx, g.ny);
    const rgb = Array.from({ length: S }, (_, q) => shellColor(q, S).match(/\d+/g)!.map(Number));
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
  return (
    <div>
      <canvas ref={ref} width={W} height={H} style={{ width: W, height: H, cursor: 'crosshair', border: '1px solid var(--line)' }}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onPick(Math.floor((e.clientX - r.left) / s), g.ny - 1 - Math.floor((e.clientY - r.top) / s)); }} />
      <p className="muted" style={{ fontSize: 11 }}>North up. Darker = smaller shell (higher value, mined first). Click to move the section.</p>
    </div>
  );
}
