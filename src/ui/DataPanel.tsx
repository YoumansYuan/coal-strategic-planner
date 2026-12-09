import { useState } from 'react';
import type { Deposit, Settings } from '../core/types';
import { parseDxf, type DxfFile } from '../core/dxf';
import { depositFromDxf } from '../core/importer';
import { makeDemoDeposit } from '../core/demo';
import { surfacesToDxf, surfaceLayer } from '../core/dxfWrite';
import { M } from './format';

const SEAM_COLORS = ['#e0a030', '#d04040', '#4060d0', '#30a060', '#9050c0', '#20a0b0', '#c06030', '#708030'];

interface Loaded { name: string; file: DxfFile }

export function DataPanel({
  dep, setDep, st, setSt,
}: { dep: Deposit; setDep: (d: Deposit) => void; st: Settings; setSt: (s: Settings) => void }) {
  const [topo, setTopo] = useState<Loaded | null>(null);
  const [pit, setPit] = useState<Loaded | null>(null);
  const [seams, setSeams] = useState<Loaded[]>([]);
  const [msg, setMsg] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const read = async (f: File): Promise<Loaded> => ({ name: f.name.replace(/\.dxf$/i, ''), file: parseDxf(await f.text()) });
  const describe = (l: Loaded) => {
    const c = Object.entries(l.file.entityCounts).map(([k, v]) => `${v} ${k}`).join(', ');
    const tris = [...l.file.layers.values()].reduce((a, x) => a + x.tris.length, 0);
    return `${c || 'no entities'} → ${tris.toLocaleString()} triangles, z ${l.file.bbox.zmin.toFixed(0)}–${l.file.bbox.zmax.toFixed(0)} m`;
  };

  const build = () => {
    if (!topo || !seams.length) return;
    setBusy(true);
    setTimeout(() => {
      try {
        const qn = dep.qualityNames;
        const r = depositFromDxf(
          topo.name,
          topo.file,
          seams.map((s, i) => ({
            name: s.name, dxf: s.file, density: 1.45, yield: 0.65, group: 'HCC',
            quality: Object.fromEntries(qn.map((q) => [q, 0])), color: SEAM_COLORS[i % SEAM_COLORS.length],
          })),
          st.cellSize,
          pit?.file,
        );
        setDep(r.deposit);
        setSt({ ...st, seamDip: Math.round(r.dip * 10) / 10, seamDipAzimuth: Math.round(r.dipAzimuth), pitMode: pit ? 'design' : st.pitMode });
        setMsg([`Model built: ${r.deposit.grid.nx} × ${r.deposit.grid.ny} columns of ${st.cellSize} m. Estimated dip ${r.dip.toFixed(1)}° towards ${r.dipAzimuth.toFixed(0)}°. Fill in the seam table below.`, ...r.warnings]);
      } catch (e) {
        setMsg([`Could not build the model: ${e instanceof Error ? e.message : e}`]);
      }
      setBusy(false);
    }, 20);
  };

  const downloadDemo = () => {
    const d = makeDemoDeposit(25);
    const g = d.grid;
    const files: [string, string][] = [['demo_topo.dxf', surfacesToDxf(g, [surfaceLayer(g, d.topo, 'TOPO')])]];
    for (const s of d.seams) {
      const hw = (i: number, j: number) => s.intervals[j * g.nx + i][1] ?? NaN;
      const fw = (i: number, j: number) => s.intervals[j * g.nx + i][0] ?? NaN;
      files.push([`demo_seam_${s.name}.dxf`, surfacesToDxf(g, [{ name: `${s.name}_HW`, z: hw }, { name: `${s.name}_FW`, z: fw }])]);
    }
    for (const [name, text] of files) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/dxf' }));
      a.download = name;
      a.click();
    }
  };

  const updSeam = (i: number, patch: Partial<Deposit['seams'][number]>) =>
    setDep({ ...dep, seams: dep.seams.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const updQ = (i: number, q: string, v: number) => updSeam(i, { quality: { ...dep.seams[i].quality, [q]: v } });

  // in-situ tonnes per seam (inside the model)
  const area = dep.grid.dx * dep.grid.dx;
  const tonnes = dep.seams.map((s) => {
    let t = 0;
    s.intervals.forEach((l) => { for (let q = 0; q + 1 < l.length; q += 2) t += (l[q + 1] - l[q]) * area * (st.seamPropsEnabled ? s.density : st.coalDensity); });
    return t;
  });

  return (
    <div>
      <div className="grid2">
        <div className="card">
          <h2>Load DXF files</h2>
          <p className="muted">
            Export from Hexagon: topography as a triangulated surface, the pit shell (optional) as a surface, and each coal seam as a closed solid, one file per seam.
            Files are read in this browser only and never uploaded.
          </p>
          <div className="form" style={{ gridTemplateColumns: '150px 1fr' }}>
            <label>Topography</label>
            <input type="file" accept=".dxf" style={{ width: '100%', textAlign: 'left' }} onChange={async (e) => e.target.files?.[0] && setTopo(await read(e.target.files[0]))} />
            <label>Pit shell (optional)</label>
            <input type="file" accept=".dxf" style={{ width: '100%', textAlign: 'left' }} onChange={async (e) => setPit(e.target.files?.[0] ? await read(e.target.files[0]) : null)} />
            <label>Seam solids</label>
            <input type="file" accept=".dxf" multiple style={{ width: '100%', textAlign: 'left' }} onChange={async (e) => setSeams(await Promise.all([...(e.target.files ?? [])].map(read)))} />
          </div>
          <ul className="muted">
            {topo && <li>Topo {topo.name}: {describe(topo)}</li>}
            {pit && <li>Pit shell {pit.name}: {describe(pit)}</li>}
            {seams.map((s) => <li key={s.name}>Seam {s.name}: {describe(s)}</li>)}
          </ul>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={!topo || !seams.length || busy} onClick={build}>{busy ? 'Building…' : 'Build model'}</button>
            <button className="btn ghost" onClick={() => { setDep(makeDemoDeposit(st.cellSize)); setMsg(['Demo deposit loaded (synthetic, not real data).']); }}>Load demo</button>
            <button className="btn ghost" onClick={downloadDemo}>Download demo DXFs</button>
          </div>
          {msg.map((m, i) => <p key={i} className="muted">{m}</p>)}
        </div>
        <div className="card">
          <h2>Current model: {dep.name}</h2>
          <table className="t">
            <tbody>
              <tr><td>Columns</td><td>{dep.grid.nx} × {dep.grid.ny} at {dep.grid.dx} m</td></tr>
              <tr><td>Extent</td><td>{(dep.grid.nx * dep.grid.dx / 1000).toFixed(2)} × {(dep.grid.ny * dep.grid.dx / 1000).toFixed(2)} km</td></tr>
              <tr><td>Pit shell</td><td>{dep.pitShell ? 'loaded (design mode available)' : 'none (LG finds the limit)'}</td></tr>
              <tr><td>Seams</td><td>{dep.seams.length}</td></tr>
              <tr><td>In-situ coal under topo</td><td>{M(tonnes.reduce((a, b) => a + b, 0))} Mt</td></tr>
              <tr><td>Dip used by FW rule</td><td>{st.seamDip}° towards {st.seamDipAzimuth}°</td></tr>
            </tbody>
          </table>
          <p className="muted">Changing the column size in Settings needs the model to be rebuilt (Build model or Load demo).</p>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Seam table</h2>
        {!st.seamPropsEnabled && <p className="muted">Per-seam values are switched off: every seam uses {st.coalDensity} t/m³ and yield {st.coalYield} (Settings → Coal properties). The table is kept for when you switch them on.</p>}
        <div className="scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Seam</th><th>Colour</th><th>Blend group</th><th>Density t/m³</th><th>Yield (clean/ROM)</th>
                {dep.qualityNames.map((q) => <th key={q}>{q}</th>)}
                <th>In-situ Mt</th>
              </tr>
            </thead>
            <tbody>
              {dep.seams.map((s, i) => (
                <tr key={i}>
                  <td><input value={s.name} onChange={(e) => updSeam(i, { name: e.target.value })} /></td>
                  <td><input type="color" value={s.color} onChange={(e) => updSeam(i, { color: e.target.value })} style={{ width: 40 }} /></td>
                  <td><input value={s.group} onChange={(e) => updSeam(i, { group: e.target.value })} /></td>
                  <td><input type="number" step="0.01" value={s.density} onChange={(e) => updSeam(i, { density: Number(e.target.value) })} /></td>
                  <td><input type="number" step="0.01" value={s.yield} onChange={(e) => updSeam(i, { yield: Number(e.target.value) })} /></td>
                  {dep.qualityNames.map((q) => (
                    <td key={q}><input type="number" step="0.1" value={s.quality[q] ?? 0} onChange={(e) => updQ(i, q, Number(e.target.value))} /></td>
                  ))}
                  <td>{M(tonnes[i], 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
          <button className="btn ghost" onClick={() => {
            const q = prompt('Quality name (e.g. FSI, Ash %, VM %, S %)');
            if (q && !dep.qualityNames.includes(q)) setDep({ ...dep, qualityNames: [...dep.qualityNames, q] });
          }}>Add quality column</button>
          <span className="muted">Quality is on a clean-coal basis. Seams with the same blend group are blended into one product.</span>
        </div>
      </div>
    </div>
  );
}
