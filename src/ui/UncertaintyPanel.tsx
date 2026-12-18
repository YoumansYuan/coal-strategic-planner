import { RunProgress } from './Progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Grid, Inputs } from '../core/types';
import type { PitLimit } from '../core/limit';
import { pct, type UncResult } from '../core/stochastic';
import { SIGMA_PRESETS } from '../core/inputs';
import { fitPrice, priceParams, stationarySd, uncSource, usesGeo, usesPrice } from '../core/price';

type Msg = { type: string; [k: string]: unknown };
const n0 = (x: number) => (Number.isFinite(x) ? Math.round(x).toLocaleString() : '–');
const n1 = (x: number, d = 1) => (Number.isFinite(x) ? x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const Mx = (x: number, d = 1) => n1(x / 1e6, d);

export function UncertaintyPanel({ res, inp, setInp, uInp, stale, run, busy, runInfo, grid, limit, ask, subscribe }: {
  res: UncResult | null; inp: Inputs; setInp: (i: Inputs) => void; uInp: Inputs | null; stale: boolean; run: () => void; busy: string | null; runInfo: string;
  grid: Grid | null; limit: PitLimit | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void;
}) {
  const preset = SIGMA_PRESETS.find((p) => p.z0 === inp.sigmaZ0 && p.z500 === inp.sigmaZ500);
  const set = (o: Partial<Inputs>) => setInp({ ...inp, ...o });
  const k = uInp ?? inp;
  const src = uncSource(inp);
  const ksrc = uncSource(k);
  const kp = priceParams(k);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, flex: 1 }}>Uncertainty: geology and coal price</h2>
          {stale && res && <span className="muted">Inputs changed since this run</span>}
          {!busy && runInfo && <span className="muted">{runInfo}</span>}
          <button className="btn" onClick={run} disabled={!!busy}>Run uncertainty</button>
        </div>
        <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap', marginTop: 10, fontSize: 13 }}>
          <span>What is uncertain&nbsp;
            <span className="seg">
              {([['geo', 'Geology'], ['price', 'Coal price'], ['both', 'Geology + price']] as const).map(([v, l]) => <button key={v} className={src === v ? 'on' : ''} onClick={() => set({ uncSource: v })}>{l}</button>)}
            </span>
          </span>
          {usesGeo(src) && <span>HW elevation σ&nbsp;
            <span className="seg">
              {SIGMA_PRESETS.map((p) => <button key={p.name} className={preset === p ? 'on' : ''} onClick={() => set({ sigmaZ0: p.z0, sigmaZ500: p.z500 })} title={`${p.z0} m at topo, ${p.z500} m at ${inp.sigmaDepth} m depth`}>{p.name} ({p.z0} → {p.z500} m)</button>)}
            </span>
            {!preset && <span className="muted"> custom: {inp.sigmaZ0} → {inp.sigmaZ500} m</span>}
          </span>}
          {usesPrice(src) && <span>Price volatility <input type="number" step={0.05} min={0} value={inp.priceSigma} onChange={(e) => set({ priceSigma: Math.max(0, Number(e.target.value) || 0) })} style={{ width: 60 }} /> / yr · half-life <input type="number" step={0.5} min={0.1} value={inp.priceHalfLife} onChange={(e) => set({ priceHalfLife: Math.max(0.1, Number(e.target.value) || 0.1) })} style={{ width: 50 }} /> yr</span>}
          <label>Realisations <input type="number" min={1} value={inp.uncReal} onChange={(e) => set({ uncReal: Math.max(1, Number(e.target.value) || 1) })} style={{ width: 60 }} /></label>
          {usesGeo(src) && <label title="Stage C: each of the first N realisations gets its own LG run, for the probability that a column is mined">Probability map: LG runs <input type="number" min={0} value={inp.uncMapReal} onChange={(e) => set({ uncMapReal: Math.max(0, Number(e.target.value) || 0) })} style={{ width: 60 }} /> <span className="muted">(0 = off)</span></label>}
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Every seam is moved up or down (one HW elevation error per column, the same field for all seams) and made thicker or thinner (one thickness error field per seam).
          The errors grow with depth below topo, because the holes are collared on topo. <b>Stage A</b>: the LG pit, the design pit and every nested shell are kept as they are and valued on each realisation.
          <b> Stage B</b>: one LG run on the expected block value (average over the realisations). <b>Stage C</b> (optional): one LG run per realisation, for the chance that each column is mined.
          <b> Coal price</b>: each realisation is one yearly price path (the log price is pulled back to a long-run mean, plus a random shock each year); the pits and shells are valued with the price of the year each block is mined. The pits themselves do not move with the price (LG uses the base price). With <b>Geology + price</b>, realisation k has seam realisation k and price path k.
          Runs the LG pit and the nested shells first if the inputs changed. Other σ, range and price inputs are on the Inputs tab.
        </p>
        {busy && <RunProgress job="unc" />}
      </div>

      {usesPrice(src) && <PriceFit inp={inp} set={set} />}

      <div className="card">
        <h2>Assumptions in this run</h2>
        <table className="t" style={{ fontSize: 12.5 }}>
          <thead><tr><th>Input</th><th>Value</th><th style={{ textAlign: 'left' }}>Where it comes from</th></tr></thead>
          <tbody>
            <tr><td>What is uncertain</td><td>{ksrc === 'geo' ? 'Geology (seams)' : ksrc === 'price' ? 'Coal price' : 'Geology + coal price'}</td><td className="note">Uncertainty tab, schedule risk check and stochastic schedule all use this.</td></tr>
            {usesPrice(ksrc) && <tr><td>Coal price paths</td><td>start {n0(kp.start)} → long-run mean {n0(kp.mean)} USD/t, volatility {n1(kp.sigma, 2)} / yr, half-life {n1(kp.halfLife, 1)} yr (long-run spread ±{n0(100 * stationarySd(kp))}% of the log price, 1σ); FX fixed at {k.fx}</td><td className="note"><b>Assumption</b>: mean-reverting log price (MIME325 price simulation). Volatility and half-life are not fitted to price history yet. Same seed = same paths.</td></tr>}
            <tr><td>HW elevation σ</td><td>{k.sigmaZ0} m at topo → {k.sigmaZ500} m at {k.sigmaDepth} m depth</td><td className="note"><b>Assumption</b>, no geology data yet. Presets Low / Mid / High agreed as a sensitivity range; ask geology for real numbers.</td></tr>
            <tr><td>Thickness σ</td><td>{n1(k.sigmaT0 * 100, 0)}% at topo → {n1(k.sigmaT500 * 100, 0)}% at {k.sigmaDepth} m</td><td className="note"><b>Assumption</b>, local error per column (no thickness data yet). GSC 88-21's ±10 / 20 / 50% are for whole resource quantities, not local errors; see the check below the results.</td></tr>
            <tr><td>Variogram</td><td>spherical, range {k.rangeStrike} m along strike, {k.rangeDip} m along dip</td><td className="note"><b>Assumption</b> from the GSC 88-21 complex geology hole spacing (Table 5: 100 to 400 m along section, 150 to 600 m between sections). Strike {res ? `${n1(res.strikeAz, 0)}°` : '–'} from the mean dip direction of the model{res ? ` (consistency ${n1(res.dipR, 2)}, 1 = all columns dip the same way)` : ''}.</td></tr>
            <tr><td>Conditioning</td><td>none (unconditional), σ grows with depth</td><td className="note">No hole coordinates. Holes are collared on topo, so σ is smallest at topo ("partial conditioning by depth", your suggestion).</td></tr>
            <tr><td>Realisations, seed</td><td>{k.uncReal}, seed {k.uncSeed}</td><td className="note">Same seed = same realisations. With {k.uncReal} realisations P10 / P90 move by a few percent between seeds.</td></tr>
          </tbody>
        </table>
      </div>

      {res && <Results finalRf={inp.pbFinalRf} res={res} k={k} grid={grid} limit={limit} ask={ask} subscribe={subscribe} busy={!!busy} />}
    </div>
  );
}

function Results({ res, k, grid, limit, ask, subscribe, busy, finalRf }: { finalRf: number; res: UncResult; k: Inputs; grid: Grid | null; limit: PitLimit | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: boolean }) {
  const t = res.times;
  const row = (xs: number[], base: number, f: (x: number) => string) => (
    <><td>{f(base)}</td><td>{f(pct(xs, 10))}</td><td>{f(pct(xs, 50))}</td><td>{f(pct(xs, 90))}</td></>
  );
  const sb = res.stageB;
  const what = res.source === 'geo' ? 'seam realisations' : res.source === 'price' ? 'coal price paths' : 'realisations (seams + price)';
  return (
    <>
      {res.price && <PriceCard res={res} />}
      <div className="card">
        <h2>Fixed pits on {res.p.n} {what}</h2>
        <div style={{ overflowX: 'auto' }}><table className="t">
          <thead>
            <tr><th rowSpan={2}>Pit</th><th rowSpan={2}>TMM Mbcm</th><th colSpan={4} style={{ textAlign: 'center' }}>Clean coal Mt</th><th colSpan={4} style={{ textAlign: 'center' }}>Value CAD M (undiscounted)</th><th colSpan={4} style={{ textAlign: 'center' }}>NPV CAD M, bench by bench (whole-pit top-down order)</th></tr>
            <tr><th>Base model</th><th>P10</th><th>P50</th><th>P90</th><th>Base model</th><th>P10</th><th>P50</th><th>P90</th><th>Base model</th><th>P10</th><th>P50</th><th>P90</th></tr>
          </thead>
          <tbody>
            {res.pits.map((p) => (
              <tr key={p.name}><td>{p.name}</td><td>{Mx(p.base.bcm)}</td>{row(p.cleanT, p.base.cleanT, (x) => Mx(x, 1))}{row(p.value, p.base.value, (x) => n0(x / 1e6))}{row(p.npv, p.base.npv, (x) => n0(x / 1e6))}</tr>
            ))}
          </tbody>
        </table></div>
        <p className="muted" style={{ marginBottom: 0 }}>
          {finalRf < 1 && !res.pits.some((x) => x.name.startsWith('Final pit')) && <><b>The final pit (RF {finalRf}) is not one of the shells of this run</b> (set the shell RF step so it lands on it), so it has no row here. </>}
          The pit outline stays the same; only {res.source === 'geo' ? 'the coal inside it changes' : res.source === 'price' ? 'the price of each year changes' : 'the coal inside it and the price of each year change'}. Base model = the seam model as loaded (the numbers on the other tabs). P10 = 10% of the realisations are below this value, P50 = median, P90 = 90% below
          (linear interpolation between the sorted realisations). NPV on the same clean coal clock as the nested shells ({k.plantCapacity} Mt clean / yr, {(k.discountRate * 100).toFixed(1)}%).
          Run time: realisations {n1((t.fields + t.coal) / 1000, 1)} s, valuing {n1(t.eval / 1000, 1)} s{sb ? `, Stage B LG ${n1(t.stageB / 1000, 1)} s` : ''}{res.stageC ? `, Stage C ${n1(t.stageC / 1000, 0)} s` : ''}.
        </p>
      </div>

      {res.source !== 'price' && <GscCheck res={res} />}

      {res.shells && <ShellBands res={res} finalRf={finalRf} />}

      {sb && <div className="card">
        <h2>Stage B: LG on the expected block value</h2>
        <table className="t" style={{ maxWidth: 640 }}>
          <thead><tr><th>Blocks</th><th>TMM Mbcm</th><th>Clean Mt (base model)</th></tr></thead>
          <tbody>
            <tr><td>In both pits</td><td>{Mx(sb.both.bcm)}</td><td>{Mx(sb.both.cleanT)}</td></tr>
            <tr><td>Only in the expected-value pit</td><td>{Mx(sb.bOnly.bcm)}</td><td>{Mx(sb.bOnly.cleanT, 2)}</td></tr>
            <tr><td>Only in the base LG pit</td><td>{Mx(sb.lgOnly.bcm)}</td><td>{Mx(sb.lgOnly.cleanT, 2)}</td></tr>
          </tbody>
        </table>
        <p className="muted" style={{ marginBottom: 0 }}>
          Block value is linear in the block's coal, so the expected block value is the value of the average coal over the {res.p.n} realisations. Total coal of the whole model, average realisation ÷ base model: {n1(sb.meanCoalRatio * 100, 2)}%.
        </p>
      </div>}

      {grid && res.source !== 'price' && <RealView res={res} grid={grid} limit={limit} ask={ask} subscribe={subscribe} busy={busy} />}
      {grid && res.stageC && <ProbCard res={res} grid={grid} limit={limit} />}
    </>
  );
}

/** Nested-shell order NPV and clean coal per shell: P10-P90 band, P50 line and the base model. One axis per chart. */
function ShellBands({ res, finalRf }: { res: UncResult; finalRf: number }) {
  const sh = res.shells!;
  const S = sh.rfs.length;
  const [hover, setHover] = useState<number | null>(null);
  const col = (m: number[][], s: number) => m.map((r) => r[s]);
  // change from the base model, % of the base model value of the same shell
  const mk = (m: number[][], base: number[]) => {
    const rel = (q: number) => sh.rfs.map((_, s) => (100 * (pct(col(m, s), q) - base[s])) / Math.abs(base[s]));
    return { p10: rel(10), p50: rel(50), p90: rel(90), base: base.map(() => 0) };
  };
  const npv = useMemo(() => mk(sh.best, sh.base.best), [res]); // eslint-disable-line react-hooks/exhaustive-deps
  const coal = useMemo(() => mk(sh.cleanT, sh.base.cleanT), [res]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card">
      <h2>Nested shells on {res.p.n} realisations</h2>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <Band title="Nested-shell order NPV: change from the base model (%)" d={npv} rfs={sh.rfs} hover={hover} setHover={setHover} fmt={(x) => `${x > 0 ? '+' : ''}${n1(x, 1)}%`} />
        <Band title="Clean coal: change from the base model (%)" d={coal} rfs={sh.rfs} hover={hover} setHover={setHover} fmt={(x) => `${x > 0 ? '+' : ''}${n1(x, 1)}%`} />
      </div>
      <div className="legend">
        <span><i style={{ background: '#257de0', opacity: 0.22 }} />P10 to P90 of the realisations</span>
        <span><i style={{ background: '#257de0' }} />P50</span>
        <span><i style={{ background: '#f47230' }} />base model (0%)</span>
      </div>
      <div style={{ overflowX: 'auto', marginTop: 10 }}><table className="t" style={{ fontSize: 12 }}>
        <thead><tr><th>Shell</th><th>RF</th><th>Clean Mt base</th><th>P10</th><th>P90</th><th>Nested-shell order CAD M base</th><th>P10</th><th>P50</th><th>P90</th><th>Whole-pit top-down CAD M base</th><th>P10</th><th>P90</th></tr></thead>
        <tbody>{sh.rfs.map((rf, s) => (
          <tr key={s} style={{ background: hover === s ? '#f3efe6' : undefined, fontWeight: Math.abs(rf - Math.min(1, finalRf)) < 1e-6 ? 650 : undefined }} onMouseEnter={() => setHover(s)} onMouseLeave={() => setHover(null)}>
            <td>{s + 1}</td><td>{rf.toFixed(2)}{Math.abs(rf - Math.min(1, finalRf)) < 1e-6 ? ' ◀ final pit' : ''}</td><td>{Mx(sh.base.cleanT[s])}</td><td>{Mx(pct(col(sh.cleanT, s), 10))}</td><td>{Mx(pct(col(sh.cleanT, s), 90))}</td>
            <td>{n0(sh.base.best[s] / 1e6)}</td><td>{n0(pct(col(sh.best, s), 10) / 1e6)}</td><td>{n0(pct(col(sh.best, s), 50) / 1e6)}</td><td>{n0(pct(col(sh.best, s), 90) / 1e6)}</td>
            <td>{n0(sh.base.worst[s] / 1e6)}</td><td>{n0(pct(col(sh.worst, s), 10) / 1e6)}</td><td>{n0(pct(col(sh.worst, s), 90) / 1e6)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {S > 0 && <p className="muted" style={{ marginBottom: 0 }}>Each shell keeps its outline; the coal in it changes with the realisation. The charts show each percentile as a change from the same shell's base model value; the table gives the values.</p>}
    </div>
  );
}

function Band({ title, d, rfs, hover, setHover, fmt }: { title: string; d: { p10: number[]; p50: number[]; p90: number[]; base: number[] }; rfs: number[]; hover: number | null; setHover: (s: number | null) => void; fmt: (x: number) => string }) {
  const W = 540, H = 250, L = 56, R = 12, T = 26, B = 34;
  const S = rfs.length;
  const all = [...d.p10, ...d.p90, ...d.base].filter(Number.isFinite);
  let lo = Math.min(...all), hi = Math.max(...all);
  const raw = (hi - lo) / 4 || 1, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  if (hi - lo < step) hi = lo + step;
  const X = (s: number) => L + (S <= 1 ? 0.5 : s / (S - 1)) * (W - L - R);
  const Y = (v: number) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) ticks.push(Math.round(v / step) * step);
  const line = (v: number[]) => v.map((y, s) => `${X(s)},${Y(y)}`).join(' ');
  const cw = (W - L - R) / Math.max(1, S - 1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui' }} onMouseLeave={() => setHover(null)}>
      <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>{title}</text>
      {ticks.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={Math.abs(v) < step / 1e6 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{fmt(v)}</text></g>)}
      {rfs.map((rf, s) => s % Math.max(1, Math.ceil(S / 14)) === 0 && <text key={s} x={X(s)} y={H - B + 14} textAnchor="middle" fill="#666">{rf.toFixed(2)}</text>)}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fill="#666">Revenue factor of the final pit</text>
      <polygon points={`${line(d.p90)} ${d.p10.map((y, s) => `${X(s)},${Y(y)}`).reverse().join(' ')}`} fill="#257de0" opacity={0.22} />
      <polyline points={line(d.base)} fill="none" stroke="#f47230" strokeWidth={2} />
      <polyline points={line(d.p50)} fill="none" stroke="#257de0" strokeWidth={2} />
      {hover !== null && <line x1={X(hover)} x2={X(hover)} y1={T} y2={H - B} stroke="#888" strokeDasharray="3 3" />}
      {rfs.map((_, s) => <rect key={s} x={X(s) - cw / 2} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(s)} />)}
      {hover !== null && (() => {
        const lines = [`Shell ${hover + 1} · RF ${rfs[hover].toFixed(2)}`, `Base model ${fmt(d.base[hover])}`, `P90 ${fmt(d.p90[hover])}`, `P50 ${fmt(d.p50[hover])}`, `P10 ${fmt(d.p10[hover])}`];
        const bx = X(hover) > W / 2 ? X(hover) - 150 : X(hover) + 10;
        return (
          <g pointerEvents="none">
            <rect x={bx} y={T + 4} width={140} height={14 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
            {lines.map((l, i) => <text key={i} x={bx + 8} y={T + 18 + i * 14} fill="#222" fontWeight={i === 0 ? 650 : 400}>{l}</text>)}
          </g>
        );
      })()}
    </svg>
  );
}

/** Diverging colour: blue (negative) - grey (0) - red (positive), clipped at +/- m. */
function diverge(v: number, m: number): [number, number, number] {
  const t = Math.max(-1, Math.min(1, v / m));
  const g: [number, number, number] = [238, 236, 232];
  const end: [number, number, number] = t < 0 ? [33, 102, 172] : [178, 24, 43];
  const a = Math.abs(t);
  return [g[0] + (end[0] - g[0]) * a, g[1] + (end[1] - g[1]) * a, g[2] + (end[2] - g[2]) * a];
}
/** Sequential colour (one hue, light to dark) for 0..1. */
function seq(v: number): [number, number, number] {
  const a: [number, number, number] = [240, 244, 250], b: [number, number, number] = [8, 48, 107];
  return [a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v, a[2] + (b[2] - a[2]) * v];
}

function PlanMap({ grid: g, values, colour, tip, limit, W = 420 }: { grid: Grid; values: Float32Array; colour: (v: number) => [number, number, number] | null; tip: (v: number) => string; limit: PitLimit | null; W?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [t, setT] = useState<{ x: number; y: number; text: string } | null>(null);
  const s = W / g.nx, H = Math.round(g.ny * s);
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    const img = ctx.createImageData(g.nx, g.ny);
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++) {
        const c = colour(values[j * g.nx + i]);
        img.data.set([...(c ?? [250, 249, 246]), 255], ((g.ny - 1 - j) * g.nx + i) * 4);
      }
    const off = new OffscreenCanvas(g.nx, g.ny);
    off.getContext('2d')!.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(off, 0, 0, W, H);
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
  }, [g, values, colour, limit, W, H, s]);
  return (
    <div style={{ position: 'relative' }}>
      <canvas ref={ref} width={W} height={H} style={{ width: W, height: H, border: '1px solid var(--line)' }}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.floor((e.clientX - r.left) / s), j = g.ny - 1 - Math.floor((e.clientY - r.top) / s);
          if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) { setT(null); return; }
          setT({ x: e.clientX - r.left, y: e.clientY - r.top, text: tip(values[j * g.nx + i]) });
        }}
        onMouseLeave={() => setT(null)} />
      {t && <div className="map-tip" style={{ left: t.x + 12, top: t.y + 12 }}>{t.text}</div>}
    </div>
  );
}

function ScaleBar({ stops, labels }: { stops: string; labels: string[] }) {
  return (
    <div style={{ width: 260, fontSize: 11, color: '#555' }}>
      <div style={{ height: 10, borderRadius: 2, background: `linear-gradient(to right, ${stops})` }} />
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>{labels.map((l, i) => <span key={i}>{l}</span>)}</div>
    </div>
  );
}

/** One realisation in plan: HW shift of the shallowest seam, or the change of the total mineable coal thickness. */
function RealView({ res, grid, limit, ask, subscribe, busy }: { res: UncResult; grid: Grid; limit: PitLimit | null; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: boolean }) {
  const [k, setK] = useState(0);
  const [layer, setLayer] = useState<'shift' | 'dThk'>('shift');
  const [data, setData] = useState<{ k: number; shift: Float32Array; dThk: Float32Array } | null>(null);
  useEffect(() => subscribe((m) => { if (m.type === 'uncMap') setData({ k: m.k as number, shift: m.shift as Float32Array, dThk: m.dThk as Float32Array }); }), [subscribe]);
  useEffect(() => { if (!busy) ask({ type: 'uncMap', k }); }, [k, res, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const m = layer === 'shift' ? Math.max(1, Math.round(res.p.sz1 * 2)) : Math.max(1, Math.round(res.p.sz1));
  const vals = data ? (layer === 'shift' ? data.shift : data.dThk) : null;
  const colour = useMemo(() => (layer === 'shift' ? (v: number) => (Number.isNaN(v) ? null : diverge(v, m)) : (v: number) => (v === 0 ? null : diverge(v, m))), [layer, m]);
  const stats = useMemo(() => {
    if (!vals) return null;
    let n = 0, s = 0, s2 = 0, lo = Infinity, hi = -Infinity;
    for (const v of vals) if (!Number.isNaN(v) && (layer === 'shift' || v !== 0)) { n++; s += v; s2 += v * v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return { n, mean: s / n, sd: Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)), lo, hi };
  }, [vals, layer]);
  const lgP = res.pits[0];
  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>Check a realisation</h2>
        <label className="muted">Realisation&nbsp;
          <select value={k} onChange={(e) => setK(Number(e.target.value))} style={{ font: 'inherit' }}>
            {Array.from({ length: res.p.n }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
          </select>
        </label>
        <div className="seg">
          <button className={layer === 'shift' ? 'on' : ''} onClick={() => setLayer('shift')}>HW shift, shallowest seam</button>
          <button className={layer === 'dThk' ? 'on' : ''} onClick={() => setLayer('dThk')}>Change in total coal thickness</button>
        </div>
        <span className="muted">LG pit in this realisation: {Mx(lgP.cleanT[k])} Mt clean, CAD {n0(lgP.value[k] / 1e6)} M (base model {Mx(lgP.base.cleanT)} Mt, CAD {n0(lgP.base.value / 1e6)} M)</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '420px 1fr', gap: 16, alignItems: 'start' }}>
        {vals ? <PlanMap grid={grid} values={vals} colour={colour} limit={limit} tip={(v) => (Number.isNaN(v) || (layer === 'dThk' && v === 0) ? 'No coal' : `${v >= 0 ? '+' : ''}${n1(v, 2)} m`)} /> : <div className="muted">Loading…</div>}
        <div style={{ fontSize: 13 }}>
          <ScaleBar stops="rgb(33,102,172), rgb(238,236,232), rgb(178,24,43)" labels={[`−${m} m`, '0', `+${m} m`]} />
          <p className="muted">{layer === 'shift'
            ? 'How far the HW of the shallowest seam in each column moved (up = red). Deeper seams in the same column move the same way, more (σ grows with depth).'
            : 'Mineable coal thickness of all seams in the column, realisation minus base model (thicker = red). Seams that drop below the min mineable thickness count as lost.'}</p>
          {stats && <table className="t" style={{ maxWidth: 320 }}><tbody>
            <tr><td>Columns with coal</td><td>{stats.n.toLocaleString()}</td></tr>
            <tr><td>Mean</td><td>{n1(stats.mean, 2)} m</td></tr>
            <tr><td>Standard deviation</td><td>{n1(stats.sd, 2)} m</td></tr>
            <tr><td>Min / max</td><td>{n1(stats.lo, 1)} / {n1(stats.hi, 1)} m</td></tr>
          </tbody></table>}
          <p className="muted">North up; dashed = pit limit boundary. Field cells {res.field.nx} × {res.field.ny} columns (FFT grid {res.field.m1} × {res.field.m2}{res.clipped > 0 ? `, ${n1(res.clipped * 100, 2)}% of the spectrum clipped` : ''}).</p>
        </div>
      </div>
    </div>
  );
}

function ProbCard({ res, grid, limit }: { res: UncResult; grid: Grid; limit: PitLimit | null }) {
  const c = res.stageC!;
  const [layer, setLayer] = useState<'floor' | 'prob'>('floor');
  const fMax = useMemo(() => { let m = 0; for (const v of c.floorRange) if (v > m) m = v; return Math.max(15, Math.ceil(m / 15) * 15); }, [c]);
  const colour = useMemo(() => (layer === 'prob' ? (v: number) => (v > 0 ? seq(v) : null) : (v: number) => (Number.isNaN(v) ? null : seq(Math.min(1, v / fMax)))), [layer, fMax]);
  const area = (lo: number) => { let n = 0; for (const v of c.prob) if (v >= lo - 1e-9) n++; return (n * grid.dx * grid.dx) / 1e6; };
  const moved = useMemo(() => { let n = 0, m = 0; for (const v of c.floorRange) if (!Number.isNaN(v)) { m++; if (v > 0) n++; } return { n, m }; }, [c]);
  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0 }}>Stage C: LG pit of each realisation ({c.n} LG runs)</h2>
        <div className="seg">
          <button className={layer === 'floor' ? 'on' : ''} onClick={() => setLayer('floor')}>Pit floor range</button>
          <button className={layer === 'prob' ? 'on' : ''} onClick={() => setLayer('prob')}>Chance a column is mined</button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '420px 1fr', gap: 16, alignItems: 'start' }}>
        <PlanMap grid={grid} values={layer === 'prob' ? c.prob : c.floorRange} colour={colour} limit={limit}
          tip={(v) => (layer === 'prob' ? (v > 0 ? `Mined in ${Math.round(v * c.n)} of ${c.n} realisations` : 'Never mined') : Number.isNaN(v) ? 'Never mined' : `Floor moves ${n0(v)} m between realisations`)} />
        <div style={{ fontSize: 13 }}>
          {layer === 'prob'
            ? <ScaleBar stops="rgb(240,244,250), rgb(8,48,107)" labels={['0%', '50%', '100%']} />
            : <ScaleBar stops="rgb(240,244,250), rgb(8,48,107)" labels={['0 m', `${fMax / 2} m`, `${fMax} m`]} />}
          <p className="muted">{layer === 'prob'
            ? 'Share of the realisations whose own LG pit mines at least one block of the column.'
            : 'Deepest minus shallowest pit floor of the column over the realisations\' own LG pits (a column that one pit leaves unmined counts at topo). 0 = the floor is the same bench in every realisation.'}</p>
          <table className="t" style={{ maxWidth: 420, marginTop: 10 }}><tbody>
            <tr><td>Area mined in every realisation</td><td>{n1(area(1), 2)} km²</td></tr>
            <tr><td>Area mined in at least one</td><td>{n1(area(1 / c.n), 2)} km²</td></tr>
            <tr><td>Mined columns whose floor moves</td><td>{moved.n.toLocaleString()} of {moved.m.toLocaleString()}</td></tr>
          </tbody></table>
          <table className="t" style={{ maxWidth: 420, marginTop: 10 }}>
            <thead><tr><th>Own LG pit of each realisation</th><th>P10</th><th>P50</th><th>P90</th></tr></thead>
            <tbody>
              <tr><td>TMM Mbcm</td><td>{Mx(pct(c.bcm, 10))}</td><td>{Mx(pct(c.bcm, 50))}</td><td>{Mx(pct(c.bcm, 90))}</td></tr>
              <tr><td>Clean Mt</td><td>{Mx(pct(c.cleanT, 10))}</td><td>{Mx(pct(c.cleanT, 50))}</td><td>{Mx(pct(c.cleanT, 90))}</td></tr>
              <tr><td>Value CAD M (undiscounted)</td><td>{n0(pct(c.value, 10) / 1e6)}</td><td>{n0(pct(c.value, 50) / 1e6)}</td><td>{n0(pct(c.value, 90) / 1e6)}</td></tr>
            </tbody>
          </table>
          <p className="muted">Each of these pits is fitted to its own realisation (perfect information), so on average they are worth more than any one pit fixed in advance. They show how far the best pit moves, not a value to plan on.{c.n < 10 ? ` With only ${c.n} runs these percentiles are rough.` : ''}</p>
        </div>
      </div>
    </div>
  );
}

/** Spread of total clean coal over the realisations, next to the GSC 88-21 quantity ranges of the resource categories. */
function GscCheck({ res }: { res: UncResult }) {
  const rel = (xs: number[], base: number, q: number) => (100 * (pct(xs, q) - base)) / base;
  const f = (x: number) => `${x > 0 ? '+' : ''}${n1(x, 1)}%`;
  const lg = res.pits[0];
  const rows: [string, number[], number][] = [['Whole model (every block)', res.modelClean.real, res.modelClean.base], ['LG pit (base model outline)', lg.cleanT, lg.base.cleanT]];
  return (
    <div className="card">
      <h2>Check: how big is this uncertainty overall?</h2>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, alignItems: 'start' }}>
        <table className="t">
          <thead><tr><th>Clean coal, change from the base model</th><th>P10</th><th>P50</th><th>P90</th></tr></thead>
          <tbody>{rows.map(([name, xs, base]) => <tr key={name}><td>{name}</td><td>{f(rel(xs, base, 10))}</td><td>{f(rel(xs, base, 50))}</td><td>{f(rel(xs, base, 90))}</td></tr>)}</tbody>
        </table>
        <table className="t">
          <thead><tr><th>GSC 88-21 resource category</th><th>Quantity known within about</th></tr></thead>
          <tbody><tr><td>Measured</td><td>±10%</td></tr><tr><td>Indicated</td><td>±20%</td></tr><tr><td>Inferred</td><td>±50%</td></tr></tbody>
        </table>
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>
        GSC Paper 88-21 (p. 9) says that, from experience with Canadian coal deposits, measured resource quantities are known within about 10%, indicated within about 20% and inferred within about 50%.
        Those are errors of whole resource estimates, not of one column. Local errors that are not correlated over long distances largely cancel over a deposit, so the total spread here is much smaller than the local σ.
        If the seam model is mostly indicated or inferred, a total spread this small means the σ or the ranges are probably too small (or structure, which is not simulated, carries most of the risk). Ask geology which category the model is.
      </p>
    </div>
  );
}

/** Price paths by year: P10-P90 band, P50 and the expected price. */
function PriceCard({ res }: { res: UncResult }) {
  const pr = res.price!;
  const ys = pr.years;
  const W = 760, H = 260, L = 56, R = 14, T = 26, B = 34;
  const all = ys.flatMap((y) => [y.p10, y.p90, y.expected]);
  let lo = Math.min(...all, pr.params.base), hi = Math.max(...all, pr.params.base);
  const raw = (hi - lo) / 4 || 1, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
  lo = Math.max(0, Math.floor(lo / step) * step); hi = Math.ceil(hi / step) * step;
  const X = (i: number) => L + (ys.length <= 1 ? 0.5 : i / (ys.length - 1)) * (W - L - R);
  const Y = (v: number) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
  const line = (f: (y: typeof ys[number]) => number) => ys.map((y, i) => `${X(i)},${Y(f(y))}`).join(' ');
  const [hv, setHv] = useState<number | null>(null);
  const cw = (W - L - R) / Math.max(1, ys.length - 1);
  return (
    <div className="card">
      <h2>Coal price paths ({res.p.n})</h2>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: W, font: '11px system-ui' }} onMouseLeave={() => setHv(null)}>
        <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>Clean coal price, USD/t</text>
        {ticks.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="#e6e2da" /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
        {ys.map((y, i) => i % Math.max(1, Math.ceil(ys.length / 15)) === 0 && <text key={i} x={X(i)} y={H - B + 14} textAnchor="middle" fill="#666">{y.year}</text>)}
        <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fill="#666">Year</text>
        <polygon points={`${line((y) => y.p90)} ${ys.map((y, i) => `${X(i)},${Y(y.p10)}`).reverse().join(' ')}`} fill="#257de0" opacity={0.22} />
        <line x1={L} x2={W - R} y1={Y(pr.params.base)} y2={Y(pr.params.base)} stroke="#f47230" strokeWidth={2} />
        <polyline points={line((y) => y.expected)} fill="none" stroke="#555" strokeWidth={1.5} strokeDasharray="5 4" />
        <polyline points={line((y) => y.p50)} fill="none" stroke="#257de0" strokeWidth={2} />
        {hv !== null && <line x1={X(hv)} x2={X(hv)} y1={T} y2={H - B} stroke="#888" strokeDasharray="3 3" />}
        {ys.map((_, i) => <rect key={i} x={X(i) - cw / 2} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHv(i)} />)}
        {hv !== null && (() => {
          const y = ys[hv];
          const lines = [`Year ${y.year}`, `P90 ${n0(y.p90)}`, `P50 ${n0(y.p50)}`, `P10 ${n0(y.p10)}`, `Expected ${n0(y.expected)}`];
          const bx = X(hv) > W / 2 ? X(hv) - 130 : X(hv) + 10;
          return <g pointerEvents="none"><rect x={bx} y={T + 4} width={120} height={14 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />{lines.map((l, i) => <text key={i} x={bx + 8} y={T + 18 + i * 14} fill="#222" fontWeight={i === 0 ? 650 : 400}>{l}</text>)}</g>;
        })()}
      </svg>
      <div className="legend">
        <span><i style={{ background: '#257de0', opacity: 0.22 }} />P10 to P90 of the paths</span>
        <span><i style={{ background: '#257de0' }} />P50</span>
        <span><i style={{ background: '#555' }} />expected price (start → long-run mean)</span>
        <span><i style={{ background: '#f47230' }} />base price used by LG and the other tabs</span>
      </div>
      <p className="muted" style={{ marginBottom: 0 }}>
        Average price over the LG pit life, P10 / P50 / P90 of the paths: {n0(pct(pr.avg, 10))} / {n0(pct(pr.avg, 50))} / {n0(pct(pr.avg, 90))} USD/t (base {n0(pr.params.base)}).
        The log price moves halfway back every {n1(pr.params.halfLife, 1)} years, plus a shock of {n1(pr.params.sigma, 2)} (1σ) each year; in the long run it spreads ±{n0(100 * pr.sdLong)}% (1σ of the log price) and the expected price is the long-run mean, {n0(pr.params.mean)} USD/t. The median (P50) sits a little below the expected price because a price can rise further than it can fall.
      </p>
    </div>
  );
}

/** Paste a yearly price history, fit the mean-reverting model (MIME325 regression) and use its volatility and half-life. */
function PriceFit({ inp, set }: { inp: Inputs; set: (o: Partial<Inputs>) => void }) {
  const [text, setText] = useState('');
  const nums = useMemo(() => (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number), [text]);
  // "2015 102.5" pairs: keep the price of each line (the last number on it)
  const prices = useMemo(() => {
    const lines = text.split(/\n/).map((l) => (l.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)).filter((x) => x.length);
    return lines.every((l) => l.length >= 2) ? lines.map((l) => l[l.length - 1]) : nums;
  }, [text, nums]);
  const f = useMemo(() => fitPrice(prices), [prices]);
  return (
    <div className="card">
      <h2>Fit the price model to a price history (optional)</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Paste one price per year, oldest first (a "year price" pair per line also works), e.g. yearly averages of the premium hard coking coal benchmark from a public source.
        The change of the log price is regressed on the previous log price (MIME325, Blanco &amp; Soronow): slope → half-life, intercept → long-run mean, standard error → volatility.
        Nothing is changed until you press Use.
      </p>
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} style={{ width: 260, font: '12px ui-monospace, monospace' }} placeholder={'2015 102\n2016 143\n…'} />
        <div style={{ fontSize: 13 }}>
          {prices.length > 0 && <div>{prices.length} prices read</div>}
          {prices.length >= 4 && !f && <div style={{ color: 'var(--bad)' }}>No pull back to a mean in these prices (or too few): keep the inputs as they are.</div>}
          {f && <>
            <table className="t" style={{ fontSize: 12.5 }}>
              <tbody>
                <tr><td>Volatility (yearly shock)</td><td>{n1(f.sigma, 2)}</td><td className="muted">now {n1(inp.priceSigma, 2)}</td></tr>
                <tr><td>Half-life</td><td>{n1(f.halfLife, 1)} yr</td><td className="muted">now {n1(inp.priceHalfLife, 1)}</td></tr>
                <tr><td>Long-run mean of the history</td><td>{n0(f.mean)} USD/t</td><td className="muted">now {inp.priceMean > 0 ? n0(inp.priceMean) : `= clean coal price (${n0(inp.priceUsd)})`}</td></tr>
              </tbody>
            </table>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button className="btn" onClick={() => set({ priceSigma: Math.round(f.sigma * 1000) / 1000, priceHalfLife: Math.round(f.halfLife * 100) / 100 })}>Use volatility + half-life</button>
              <button className="btn ghost" onClick={() => set({ priceSigma: Math.round(f.sigma * 1000) / 1000, priceHalfLife: Math.round(f.halfLife * 100) / 100, priceMean: Math.round(f.mean) })}>Use all three</button>
            </div>
            <p className="note" style={{ marginBottom: 0 }}>{f.n} years is a short history: the half-life in particular is uncertain. Nominal prices; the long-run mean of the past is not a forecast.</p>
          </>}
        </div>
      </div>
    </div>
  );
}
