import { BusyBar } from './Progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BlockValue, Grid, Inputs } from '../core/types';
import { SR_MODES, stripRatio, type PitStats, type SectionData, type SrMode } from '../core/lg';
import { SeamViewer } from './SeamViewer';
import type { LoadedSite } from './site';
import { fmtTime } from './format';
import type { PitLimit } from '../core/limit';
import { sampleSurface } from '../core/grid';

/** Bench design built from the LG pit (worker 'auto' message). */
export interface AutoSummary {
  grid: Grid;
  z: Float32Array;
  kind: Uint8Array;
  stats: PitStats;
  lgFine: PitStats;
  area: { floor: number; trench: number; highwall: number; footwall: number };
  bottomClean: { floor: number; trench: number };
  times: { surface: number; tally: number };
}

export interface LgSummary {
  grid: Grid;
  lg: PitStats;
  design: PitStats | null;
  both: PitStats;
  lgOnly: PitStats;
  designOnly: PitStats;
  counts: { blocks: number; solved: number; arcs: number; forbidden: number; positive: number };
  times: { blocks: number; slopes: number; arcs: number; solve: number; total: number };
  hw: number;
  patterns: number;
  fwCols: number;
  cols: number;
  surface: Float64Array;
  plan: Uint8Array;
  nz: number;
  zBase: number;
  allowed: Uint8Array | null;
}

interface BlockInfo {
  b: number; v: BlockValue; zBot: number; zTop: number; zMid: number; crest: number; design: number; thinBcm: number; plantKm: number;
  dip: number; dipAz: number; fw: number; upDip: number; arcs: number; inLg: boolean; inDesign: boolean; forbidden: boolean; outsideLimit: boolean;
}
type Msg = { type: string; [k: string]: unknown };

const n0 = (x: number) => Math.round(x).toLocaleString();
const n1 = (x: number, d = 1) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const Mx = (x: number, d = 1) => n1(x / 1e6, d);

export function PitPanel({ res, auto, autoBusy, inp, site, ask, subscribe, busy, wasteDensity, limit }: {
  res: LgSummary; auto: AutoSummary | null; autoBusy: boolean; inp: Inputs; wasteDensity: number; limit: PitLimit | null; site: LoadedSite; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: boolean;
}) {
  const g = res.grid;
  // default section: the E-W row with the most LG pit columns
  const bestRow = useMemo(() => {
    let best = 0, bj = Math.floor(g.ny / 2);
    for (let j = 0; j < g.ny; j++) {
      let n = 0;
      for (let i = 0; i < g.nx; i++) if (res.plan[j * g.nx + i] & 2) n++;
      if (n > best) { best = n; bj = j; }
    }
    return bj;
  }, [res, g]);
  const [axis, setAxis] = useState<'ew' | 'ns'>('ew');
  const [index, setIndex] = useState(bestRow);
  const [sec, setSec] = useState<SectionData | null>(null);
  const [info, setInfo] = useState<BlockInfo | null>(null);
  const [colour, setColour] = useState<'value' | 'coal'>('value');
  const [srMode, setSrModeState] = useState<SrMode>(() => (localStorage.getItem('csp.srMode') as SrMode) || 'bcm');
  const setSrMode = (m: SrMode) => { setSrModeState(m); try { localStorage.setItem('csp.srMode', m); } catch { /* ignore */ } };
  useEffect(() => { setIndex(axis === 'ew' ? bestRow : Math.floor(g.nx / 2)); }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => subscribe((m) => {
    if (m.type === 'section') setSec(m.sec as SectionData);
    if (m.type === 'block') setInfo(m.info as BlockInfo);
  }), [subscribe]);
  useEffect(() => { if (!busy) ask({ type: 'section', axis, index }); }, [axis, index, res, busy, auto]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setInfo(null), [res]);

  const rows: [string, PitStats | null, string][] = [
    ['LG pit', res.lg, 'max-closure pit with these inputs'],
    ['Design pit shell', res.design, 'blocks with centre above the Hexagon shell'],
    ['In both', res.both, ''],
    ['LG only', res.lgOnly, 'LG takes, design leaves'],
    ['Design only', res.designOnly, 'design takes, LG leaves'],
  ];
  const autoRows: [string, PitStats, string][] = auto ? [
    ['Bench design (auto)', auto.stats, 'LG floor on the coal FW, benched highwall, smooth blast footwall, inside the pit limit; no ramps'],
    ['LG pit, same tally', auto.lgFine, 'the LG blocks measured the same way (5 m seams and topo), to compare with the bench design'],
  ] : [];
  const t = res.times;
  const lgSurf = useMemo(() => ({ grid: g, z: res.surface }), [res, g]);
  // pit limit outlines draped on the topo for the 3D view
  const limitLines = useMemo(() => {
    if (!limit || !site.topo) return undefined;
    const topo = Float64Array.from(site.topo);
    return limit.polys.map((p, i) => ({ name: `Pit limit ${i + 1}`, x: p.x, y: p.y, z: p.x.map((x, q) => { const z = sampleSurface(site.model.grid, topo, x, p.y[q]); return Number.isNaN(z) ? 0 : z; }) }));
  }, [limit, site]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <h2>LG pit vs design pit shell</h2>
        <table className="t">
          <thead><tr><th>Pit</th><th>Blocks</th><th>TMM Mbcm</th><th>Waste Mbcm</th><th>Coal Mt (in-situ)</th><th>ROM Mt</th><th>Clean Mt</th><th>SR <select value={srMode} onChange={(e) => setSrMode(e.target.value as SrMode)} style={{ font: 'inherit', fontSize: 12 }}>{SR_MODES.map((m) => <option key={m.k} value={m.k}>{m.label}</option>)}</select></th><th>Value $M (undiscounted)</th><th></th></tr></thead>
          <tbody>
            {rows.map(([l, s, note]) => s && (
              <tr key={l} style={{ fontWeight: l === 'LG pit' || l === 'Design pit shell' ? 650 : undefined }}>
                <td>{l}</td><td>{n0(s.blocks)}</td><td>{Mx(s.bcm)}</td><td>{Mx(s.wasteBcm)}</td><td>{Mx(s.coalT)}</td><td>{Mx(s.romT)}</td><td>{Mx(s.cleanT)}</td>
                <td>{Number.isFinite(stripRatio(s, srMode, wasteDensity)) ? stripRatio(s, srMode, wasteDensity).toFixed(2) : '–'}</td><td>{n0(s.value / 1e6)}</td><td className="muted note">{note}</td>
              </tr>
            ))}
            {autoRows.map(([l, s, note]) => (
              <tr key={l} style={{ fontWeight: l.startsWith('Bench') ? 650 : undefined, borderTop: l.startsWith('Bench') ? '2px solid #ddd' : undefined }}>
                <td>{l}</td><td>{n0(s.blocks)}</td><td>{Mx(s.bcm)}</td><td>{Mx(s.wasteBcm)}</td><td>{Mx(s.coalT)}</td><td>{Mx(s.romT)}</td><td>{Mx(s.cleanT)}</td>
                <td>{Number.isFinite(stripRatio(s, srMode, wasteDensity)) ? stripRatio(s, srMode, wasteDensity).toFixed(2) : '–'}</td><td>{n0(s.value / 1e6)}</td><td className="muted note">{note}</td>
              </tr>
            ))}
            {!auto && <tr><td colSpan={10} className="muted">{autoBusy ? <BusyBar text="Building the bench design (a few seconds)" /> : <button className="btn" onClick={() => ask({ type: 'auto' })}>Build bench design</button>}</td></tr>}
          </tbody>
        </table>
        {auto && (() => {
          const km = (m2: number) => (m2 / 1e6).toFixed(2);
          const tot = auto.area.floor + auto.area.trench + auto.area.highwall + auto.area.footwall;
          return <p style={{ margin: '8px 0 0' }}>Bench design surface ({km(tot)} km² dug): floor ≤ {inp.floorMaxDip}° <b>{km(auto.area.floor)} km²</b> ({Mx(auto.bottomClean.floor)} Mt clean in its bottom bench) · trench floor &gt; {inp.floorMaxDip}° <b>{km(auto.area.trench)} km²</b> ({Mx(auto.bottomClean.trench)} Mt clean in its bottom bench, by trench mining) · blast footwall <b>{km(auto.area.footwall)} km²</b> · benched highwall <b>{km(auto.area.highwall)} km²</b>.</p>;
        })()}
        <p className="muted" style={{ marginBottom: 0 }}>
          Value = sum of block values (revenue − selling − processing − mining − haul), no discounting, no fixed costs, no tax. Both pits are valued with the same blocks and inputs. The bench design rows are measured on a 5 m grid with the seams and topo interpolated between the site model columns, so compare the bench design with "LG pit, same tally" (blocks = volume / block volume).
          Run: {n0(res.counts.blocks)} blocks, {n0(res.counts.positive)} with positive value, {n0(res.counts.solved)} in their slope cones solved with {n0(res.counts.arcs)} precedence arcs;
          {' '}{n0(res.counts.forbidden)} blocks can't be mined because their slope would need ground outside the model.
          {' '}{limit ? <>Pit limit boundary: <b>{limit.name}</b> (columns outside it can't be mined). </> : 'No pit limit boundary. '}
          Highwall {res.hw.toFixed(1)}°, FW rule on {Math.round((100 * res.fwCols) / res.cols)}% of columns ({res.patterns} slope patterns).
          Time {fmtTime(t.total / 1000)} (blocks {fmtTime(t.blocks / 1000)}, slopes {fmtTime((t.slopes + t.arcs) / 1000)}, min cut {fmtTime(t.solve / 1000)}).
        </p>
      </div>

      <div className="card">
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Cross-section</h2>
          <div className="seg">
            <button className={axis === 'ew' ? 'on' : ''} onClick={() => { setAxis('ew'); setIndex(bestRow); }}>West → East</button>
            <button className={axis === 'ns' ? 'on' : ''} onClick={() => { setAxis('ns'); setIndex(Math.floor(g.nx / 2)); }}>North → South</button>
          </div>
          <input type="range" min={0} max={(axis === 'ew' ? g.ny : g.nx) - 1} value={index} onChange={(e) => setIndex(Number(e.target.value))} style={{ flex: 1 }} />
          <span className="muted">section {index + 1} of {axis === 'ew' ? g.ny : g.nx} ({(index * g.dx).toFixed(0)} m from the {axis === 'ew' ? 'south' : 'west'} edge of the model)</span>
          <div className="seg">
            <button className={colour === 'value' ? 'on' : ''} onClick={() => setColour('value')}>Colour by value</button>
            <button className={colour === 'coal' ? 'on' : ''} onClick={() => setColour('coal')}>Coal / waste</button>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr 380px', gap: 12 }}>
          <PlanMap res={res} limit={limit} axis={axis} index={index} onPick={(i, j) => setIndex(axis === 'ew' ? j : i)} />
          {sec ? <SectionCanvas sec={sec} colour={colour} picked={info?.b ?? -1} onPick={(b) => ask({ type: 'block', b })} /> : <div className="muted">Loading section…</div>}
          <BlockPanel info={info} inp={inp} />
        </div>
        <div className="legend">
          {colour === 'value'
            ? <><span><i style={{ background: '#2e8b57' }} />positive value</span><span><i style={{ background: '#c0504d' }} />negative value (darker = more)</span></>
            : <><span><i style={{ background: '#222' }} />coal (≥ min thickness)</span><span><i style={{ background: '#c9b48a' }} />waste</span></>}
          <span><i style={{ background: '#999', opacity: 0.4 }} />faded = outside the LG pit</span>
          <span><i style={{ background: 'linear-gradient(45deg, transparent 45%, #555 50%, transparent 55%)' }} />crossed out = can't be mined (outside the pit limit, or its slope would need ground outside the pit limit or the model)</span>
          <span><i style={{ background: '#e0663a' }} />LG pit outline</span>
          {auto && <span><i style={{ background: '#6a3d9a' }} />bench design (auto)</span>}
          <span><i style={{ background: '#3a7bd5' }} />design pit shell</span>
          <span><i style={{ background: '#4caf50' }} />topo</span>
        </div>
      </div>

      <div className="card">
        <h2>3D: LG pit and bench design with seams, topo and the design shell</h2>
        <SeamViewer grid={site.model.grid} seams={site.view} pitShell={site.pitShell} topo={site.topo} meshes={site.meshes} lgPit={lgSurf} dumps={limitLines} autoPit={auto ?? undefined} />
        {auto && <div className="legend"><span><i style={{ background: 'rgb(92,92,97)' }} />bench design: floor on the coal FW (≤ {inp.floorMaxDip}°)</span><span><i style={{ background: 'rgb(64,82,115)' }} />trench floor (coal FW steeper than {inp.floorMaxDip}°)</span><span><i style={{ background: 'rgb(217,158,97)' }} />benched highwall</span><span><i style={{ background: 'rgb(148,115,189)' }} />blast footwall (follows the beds, up to {inp.fwMaxAngle}°)</span><span className="muted">Built in {fmtTime((auto.times.surface + auto.times.tally) / 1000)} · no ramps · LG pit layer off by default</span></div>}
      </div>
    </div>
  );
}

/** Plan of the model: which columns each pit takes. Click to move the section. North is up. */
function PlanMap({ res, limit, axis, index, onPick }: { res: LgSummary; limit: PitLimit | null; axis: 'ew' | 'ns'; index: number; onPick: (i: number, j: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const g = res.grid;
  const W = 260;
  const s = W / g.nx;
  const H = Math.round(g.ny * s);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(g.nx, g.ny);
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++) {
        const v = res.plan[j * g.nx + i];
        const p = ((g.ny - 1 - j) * g.nx + i) * 4;
        const out = res.allowed && !res.allowed[j * g.nx + i];
        const c = v === 3 ? [224, 130, 80] : v === 2 ? [200, 60, 40] : v === 1 ? [90, 130, 200] : out ? [190, 186, 178] : [235, 232, 225];
        img.data.set([...c, 255], p);
      }
    const off = new OffscreenCanvas(g.nx, g.ny);
    off.getContext('2d')!.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(off, 0, 0, W, H);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (axis === 'ew') { const y = (g.ny - 1 - index + 0.5) * s; ctx.moveTo(0, y); ctx.lineTo(W, y); }
    else { const x = (index + 0.5) * s; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    ctx.stroke();
    // pit limit boundary outline
    if (limit) {
      ctx.strokeStyle = '#2a2a2a';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 3]);
      for (const p of limit.polys) {
        ctx.beginPath();
        p.x.forEach((x, q) => {
          const px = ((x - g.x0) / g.dx) * s, py = H - ((p.y[q] - g.y0) / g.dx) * s;
          if (q) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        });
        ctx.closePath();
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    // section end labels on the plan
    ctx.font = 'bold 12px system-ui';
    ctx.fillStyle = '#b5561f';
    if (axis === 'ew') { const y = (g.ny - 1 - index + 0.5) * s; ctx.textAlign = 'left'; ctx.fillText('W', 3, y - 4); ctx.textAlign = 'right'; ctx.fillText('E', W - 3, y - 4); }
    else { const x = (index + 0.5) * s; ctx.textAlign = 'left'; ctx.fillText('N', x + 4, 13); ctx.fillText('S', x + 4, H - 4); }
    ctx.textAlign = 'left';
  }, [res, axis, index, g, s, H, limit]);
  return (
    <div>
      <canvas ref={ref} width={W} height={H} style={{ width: W, height: H, cursor: 'crosshair', border: '1px solid var(--line)' }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onPick(Math.floor((e.clientX - r.left) / s), g.ny - 1 - Math.floor((e.clientY - r.top) / s));
        }} />
      <div className="legend" style={{ fontSize: 11 }}>
        <span><i style={{ background: 'rgb(224,130,80)' }} />both</span><span><i style={{ background: 'rgb(200,60,40)' }} />LG only</span><span><i style={{ background: 'rgb(90,130,200)' }} />design only</span>{res.allowed && <span><i style={{ background: 'rgb(190,186,178)' }} />outside pit limit (dashed line)</span>}
      </div>
      <p className="muted" style={{ fontSize: 11 }}>North up. The section's left end is N (or W), right end is S (or E). Click to move the section. Coordinates are hidden in this build.</p>
    </div>
  );
}

/** Shell colour: one blue ramp, shell 0 (mined first) darkest. */
// viridis (dark purple -> blue -> green -> yellow): ordered, and neighbouring shells stay distinct
const VIRIDIS = [[68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142], [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37]];
export function shellRgb(s: number, S: number): number[] {
  const t = (S > 1 ? s / (S - 1) : 0) * (VIRIDIS.length - 1);
  const i = Math.min(VIRIDIS.length - 2, Math.floor(t)), f = t - i;
  return VIRIDIS[i].map((v, c) => Math.round(v + f * (VIRIDIS[i + 1][c] - v)));
}
export function shellColor(s: number, S: number): string {
  return `rgb(${shellRgb(s, S).join(',')})`;
}

export function SectionCanvas({ sec, colour, picked, onPick, shells, rfs, unit = 'Shell' }: { sec: SectionData; colour: 'value' | 'coal' | 'shell'; picked: number; onPick: (b: number) => void; shells?: number; rfs?: number[]; unit?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const W = 900, H = 460, PAD = 40;
  // extent: columns with blocks in either pit (or coal), plus a margin
  const view = useMemo(() => {
    let p0 = Infinity, p1 = -Infinity, zLo = Infinity, zHi = -Infinity;
    for (let q = 0; q < sec.pos.length; q++)
      if (sec.flags[q] & 11) {
        p0 = Math.min(p0, sec.pos[q]); p1 = Math.max(p1, sec.pos[q]);
        zLo = Math.min(zLo, sec.zBase + sec.k[q] * sec.bh);
      }
    if (!Number.isFinite(p0)) { p0 = 0; p1 = sec.n - 1; }
    p0 = Math.max(0, p0 - 8); p1 = Math.min(sec.n - 1, p1 + 8);
    for (let p = p0; p <= p1; p++) if (!Number.isNaN(sec.topo[p])) zHi = Math.max(zHi, sec.topo[p]);
    if (!Number.isFinite(zLo)) zLo = sec.zBase;
    zLo -= 2 * sec.bh; zHi += sec.bh;
    const sx = (W - 2 * PAD) / ((p1 - p0 + 1) * sec.dx);
    const sz = (H - 2 * PAD) / (zHi - zLo);
    let vmax = 1;
    for (let q = 0; q < sec.value.length; q++) if (sec.pos[q] >= p0 && sec.pos[q] <= p1) vmax = Math.max(vmax, Math.abs(sec.value[q]));
    return { p0, p1, zLo, zHi, sx, sz, vmax };
  }, [sec]);
  const X = (p: number) => PAD + (p - view.p0) * sec.dx * view.sx;
  const Z = (z: number) => H - PAD - (z - view.zLo) * view.sz;
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fbfaf7';
    ctx.fillRect(0, 0, W, H);
    const bw = sec.dx * view.sx;
    for (let q = 0; q < sec.pos.length; q++) {
      const p = sec.pos[q];
      if (p < view.p0 || p > view.p1) continue;
      const zb = sec.zBase + sec.k[q] * sec.bh;
      if (zb + sec.bh < view.zLo) continue;
      const f = sec.flags[q];
      const top = Math.min(zb + sec.bh, sec.topo[p]);
      let col: string;
      if (colour === 'shell') col = sec.shell && sec.shell[q] !== 255 ? shellColor(sec.shell[q], shells ?? 1) : sec.coalFrac[q] > 0 ? '#555' : '#d9d2c3';
      else if (colour === 'coal') col = sec.coalFrac[q] > 0 ? `rgb(${Math.round(201 - 170 * Math.min(1, sec.coalFrac[q] * 2))},${Math.round(180 - 150 * Math.min(1, sec.coalFrac[q] * 2))},${Math.round(138 - 110 * Math.min(1, sec.coalFrac[q] * 2))})` : '#c9b48a';
      else {
        const t = Math.min(1, Math.sqrt(Math.abs(sec.value[q]) / view.vmax));
        col = sec.value[q] >= 0 ? `rgb(${Math.round(200 - 154 * t)},${Math.round(225 - 86 * t)},${Math.round(200 - 113 * t)})` : `rgb(${Math.round(240 - 48 * t)},${Math.round(215 - 135 * t)},${Math.round(205 - 128 * t)})`;
      }
      ctx.globalAlpha = colour === 'shell' ? (sec.shell && sec.shell[q] !== 255 ? 1 : 0.5) : f & 1 ? 1 : 0.35;
      ctx.fillStyle = col;
      const gap = colour !== 'shell' && bw > 4 ? 0.5 : 0;
      if (gap) ctx.fillRect(X(p), Z(top), Math.max(1, bw - gap), Math.max(1, (top - zb) * view.sz - gap));
      else { const x0 = Math.floor(X(p)), y0 = Math.floor(Z(top)); ctx.fillRect(x0, y0, Math.ceil(X(p) + bw) - x0, Math.ceil(Z(zb)) - y0); }
      if (f & 4) {
        // can't be mined: keep its colour (coal stays visible), cross it out in grey
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = '#555';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(X(p), Z(top) + (top - zb) * view.sz);
        ctx.lineTo(X(p) + bw, Z(top));
        ctx.stroke();
      }
      if (sec.b[q] === picked) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 2;
        ctx.strokeRect(X(p), Z(top), bw, (top - zb) * view.sz);
      }
    }
    ctx.globalAlpha = 1;
    if (colour === 'shell' && sec.shell) {
      // thin dark line wherever two touching blocks belong to different shells
      const at = new Map<number, number>();
      for (let q = 0; q < sec.pos.length; q++) at.set(sec.pos[q] * 4096 + sec.k[q], q);
      const sh = sec.shell;
      ctx.strokeStyle = 'rgba(20,20,20,0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let q = 0; q < sec.pos.length; q++) {
        const p = sec.pos[q];
        if (p < view.p0 || p > view.p1) continue;
        const zb = sec.zBase + sec.k[q] * sec.bh;
        const r = at.get((p + 1) * 4096 + sec.k[q]);
        if (r !== undefined && sh[r] !== sh[q] && (sh[r] !== 255 || sh[q] !== 255) && p + 1 <= view.p1) {
          const top = Math.min(zb + sec.bh, sec.topo[p], sec.topo[p + 1]);
          ctx.moveTo(X(p + 1), Z(zb)); ctx.lineTo(X(p + 1), Z(top));
        }
        const u = at.get(p * 4096 + sec.k[q] + 1);
        if (u !== undefined && sh[u] !== sh[q] && (sh[u] !== 255 || sh[q] !== 255)) {
          ctx.moveTo(X(p), Z(zb + sec.bh)); ctx.lineTo(X(p + 1), Z(zb + sec.bh));
        }
      }
      ctx.stroke();
    }
    const line = (z: (p: number) => number, color: string, width: number, dash: number[] = [], step = false) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash);
      ctx.beginPath();
      let on = false;
      for (let p = view.p0; p <= view.p1; p++) {
        const v = z(p);
        if (Number.isNaN(v)) { on = false; continue; }
        if (step) {
          if (!on) ctx.moveTo(X(p), Z(v)); else ctx.lineTo(X(p), Z(v));
          ctx.lineTo(X(p + 1), Z(v));
        } else {
          const x = X(p + 0.5);
          if (!on) ctx.moveTo(x, Z(v)); else ctx.lineTo(x, Z(v));
        }
        on = true;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };
    line((p) => sec.topo[p], '#4caf50', 2);
    line((p) => (Number.isNaN(sec.design[p]) || sec.design[p] >= sec.topo[p] - 0.5 ? NaN : sec.design[p]), colour === 'shell' ? '#222' : '#3a7bd5', 2, [6, 4]);
    line((p) => (Number.isNaN(sec.lgFloor[p]) ? sec.topo[p] : sec.lgFloor[p]), '#e0663a', 2.5, [], true);
    const surf = sec.finalSurf ?? sec.auto;
    if (surf) {
      // bench design (of the LG pit, or of the final pit shell on the shells tab): line at its own 5 m spacing, only where it is dug
      const { u, z } = surf;
      ctx.strokeStyle = sec.finalSurf ? '#d81b60' : '#6a3d9a';
      ctx.lineWidth = sec.finalSurf ? 2.4 : 1.6;
      ctx.beginPath();
      let on = false;
      for (let q = 0; q < u.length; q++) {
        if (u[q] < view.p0 || u[q] > view.p1 + 1 || Number.isNaN(z[q])) { on = false; continue; }
        if (!on) ctx.moveTo(X(u[q]), Z(z[q])); else ctx.lineTo(X(u[q]), Z(z[q]));
        on = true;
      }
      ctx.stroke();
    }
    // axes
    ctx.fillStyle = '#555';
    ctx.font = '11px system-ui';
    ctx.strokeStyle = '#ccc';
    ctx.lineWidth = 1;
    const zStep = view.zHi - view.zLo > 600 ? 100 : 50;
    for (let z = Math.ceil(view.zLo / zStep) * zStep; z <= view.zHi; z += zStep) {
      ctx.beginPath(); ctx.moveTo(PAD - 4, Z(z)); ctx.lineTo(PAD, Z(z)); ctx.stroke();
      ctx.fillText(String(z), 2, Z(z) + 4);
    }
    const len = (view.p1 - view.p0 + 1) * sec.dx;
    const dStep = len > 3000 ? 500 : len > 1200 ? 200 : 100;
    for (let d = 0; d <= len; d += dStep) {
      const x = PAD + d * view.sx;
      ctx.beginPath(); ctx.moveTo(x, H - PAD); ctx.lineTo(x, H - PAD + 4); ctx.stroke();
      ctx.fillText(`${d} m`, x - 10, H - PAD + 16);
    }
    const vex = view.sz / view.sx;
    ctx.fillText(`Elevation (m) · distance along section from its ${sec.axis === 'ew' ? 'west' : 'north'} end of this view · vertical exaggeration ×${vex.toFixed(1)}`, PAD, 14);
    // end labels: which way the section looks
    const [lo, hi] = sec.axis === 'ew' ? ['W', 'E'] : ['N', 'S'];
    const [loT, hiT] = sec.axis === 'ew' ? ['West', 'East'] : ['North', 'South'];
    ctx.font = 'bold 22px system-ui';
    ctx.fillStyle = '#b5561f';
    ctx.textAlign = 'left';
    ctx.fillText(lo, PAD + 4, 44);
    ctx.textAlign = 'right';
    ctx.fillText(hi, W - 8, 44);
    ctx.font = '11px system-ui';
    ctx.fillText(hiT + ' →', W - 8, 58);
    ctx.textAlign = 'left';
    ctx.fillText('← ' + loT, PAD + 4, 58);
  }, [sec, view, colour, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const blockAt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) * W) / r.width;
    const y = ((e.clientY - r.top) * H) / r.height;
    const p = view.p0 + Math.floor((x - PAD) / (sec.dx * view.sx));
    const z = view.zLo + (H - PAD - y) / view.sz;
    const k = Math.floor((z - sec.zBase) / sec.bh);
    for (let q = 0; q < sec.pos.length; q++) if (sec.pos[q] === p && sec.k[q] === k) return { q, x: e.clientX - r.left, y: e.clientY - r.top };
    return null;
  };
  return (
    <div style={{ position: 'relative', maxWidth: W }}>
      <canvas ref={ref} width={W} height={H} style={{ width: '100%', maxWidth: W, cursor: 'pointer', border: '1px solid var(--line)' }}
        onClick={(e) => { const h = blockAt(e); if (h) onPick(sec.b[h.q]); }}
        onMouseMove={(e) => {
          if (colour !== 'shell' || !sec.shell) return;
          const h = blockAt(e);
          if (!h) { setTip(null); return; }
          const v = sec.shell[h.q];
          setTip({ x: h.x, y: h.y, text: v === 255 ? (sec.coalFrac[h.q] > 0 ? `Coal outside every ${unit.toLowerCase()}` : `Not in any ${unit.toLowerCase()}`) : `${unit} ${v + 1}${rfs ? ` · RF ${rfs[v].toFixed(2)}` : ''}` });
        }}
        onMouseLeave={() => setTip(null)} />
      {tip && <div className="map-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
    </div>
  );
}

/** Every step of one block's value, with the numbers. */
function BlockPanel({ info, inp }: { info: BlockInfo | null; inp: Inputs }) {
  if (!info) return <div className="muted" style={{ padding: 8 }}>Click a block in the section to see how its value is calculated.</div>;
  const v = info.v;
  const A = inp.blockSize * inp.blockSize;
  const h = info.zTop - info.zBot;
  const minedBcm = v.coalBcm * inp.recovery;
  const lift = (zTo: number) => {
    const n = (zTo - info.zMid) / inp.benchHeight;
    const m = n >= 0 ? (n <= 1 ? n * inp.efhFirstBench : inp.efhFirstBench + (n - 1) * inp.efhPerBench) : -n * inp.efhDownPerBench;
    const how = n >= 0
      ? `${n1(n, 2)} benches up: ${n <= 1 ? `${n1(n, 2)} × ${inp.efhFirstBench}` : `${inp.efhFirstBench} + ${n1(n - 1, 2)} × ${inp.efhPerBench}`}`
      : `${n1(-n, 2)} benches down × ${inp.efhDownPerBench}`;
    return { m, how };
  };
  const lc = lift(inp.plantElevation);
  const lw = lift(inp.wasteDumpElevation);
  const rowsL: [string, string, string][] = [
    ['Block', `${n1(info.zBot, 0)} to ${n1(info.zTop, 0)} m`, info.forbidden ? `can't be mined: ${info.outsideLimit ? 'outside the pit limit boundary' : 'its slope would need ground outside the pit limit boundary or the model'}` : `${info.inLg ? 'in LG pit' : 'outside LG pit'} · ${info.inDesign ? 'in design shell' : 'outside design shell'}`],
    ['Volume', `${n0(v.bcm)} BCM`, `${A} m² × ${n1(h, 2)} m`],
    ['Coal volume', `${n0(v.coalBcm)} BCM`, `seam intersections ≥ ${inp.minThickness} m${info.thinBcm > 0 ? ` (+${n0(info.thinBcm)} BCM thin coal counted as waste)` : ''}`],
    ['Coal in-situ', `${n0(v.coalT)} t`, `${n0(v.coalBcm)} × ${inp.coalDensity} t/m³`],
    ['ROM', `${n0(v.romT)} t`, `${n0(v.coalT)} × ${inp.recovery} / (1 − ${inp.dilution})`],
    ['Clean coal', `${n0(v.cleanT)} t`, `${n0(v.romT)} × ${inp.yieldFrac} yield`],
    ['Revenue', `$${n0(v.revenue)}`, `${n0(v.cleanT)} × ${inp.priceUsd} USD × ${inp.fx}`],
    ['− Selling', `$${n0(v.sellingCost)}`, `${n0(v.cleanT)} × ${inp.sellingCost}`],
    ['− Processing', `$${n0(v.processingCost)}`, `${n0(v.romT)} × ${inp.processingCost}`],
    ['− Mining', `$${n0(v.miningCost)}`, `${n0(v.bcm)} BCM × ${inp.miningCost}`],
    ['Coal EFH', `${n1(v.efhCoalKm, 2)} km`, `block mid ${n1(info.zMid, 0)} m to plant ${inp.plantElevation} m: ${lc.how} = ${n0(lc.m)} m, + ${n1(info.plantKm, 2)} km flat to plant`],
    ['Waste EFH', `${n1(v.efhWasteKm, 2)} km`, `to dump ${inp.wasteDumpElevation} m: ${lw.how} = ${n0(lw.m)} m, + ${inp.wasteSurfaceKm} km flat`],
    ['− Coal haul', `$${n0(v.coalHaulCost)}`, `${n0(minedBcm)} BCM × ${inp.truckCost} × ${n1(v.efhCoalKm, 2)}`],
    ['− Waste haul', `$${n0(v.wasteHaulCost)}`, `${n0(v.wasteBcm)} BCM × ${inp.truckCost} × ${n1(v.efhWasteKm, 2)}`],
    ['= Block value', `$${n0(v.value)}`, ''],
    ['Slope here', Number.isNaN(info.fw) ? 'Highwall only' : `FW ${info.fw}°`, `local bedding dip ${n1(info.dip, 1)}° towards ${n0(info.dipAz)}°${Number.isNaN(info.fw) ? ` (${info.dip > inp.fwMaxAngle ? `> ${inp.fwMaxAngle}°` : `< ${inp.fwMinAngle}°`}, highwall angle all round)` : `, FW angle on walls facing ${n0((info.upDip + 180) % 360)}°`} · ${info.arcs} arcs per block`],
  ];
  return (
    <div style={{ fontSize: 12.5 }}>
      <table className="t">
        <tbody>
          {rowsL.map(([a, b, c]) => (
            <tr key={a} style={{ fontWeight: a.startsWith('=') ? 700 : undefined }}>
              <td>{a}</td><td>{b}</td><td className="muted" style={{ textAlign: 'left', whiteSpace: 'normal' }}>{c}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Costs in CAD. Mined coal BCM = coal BCM × recovery; waste BCM = block BCM − mined coal BCM.</p>
    </div>
  );
}
