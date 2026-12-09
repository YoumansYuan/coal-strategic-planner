import type { Inputs } from '../core/types';
import { INPUT_GROUPS } from '../core/inputs';
import { hwAngle } from '../core/slopes';
import { estimateSeconds } from '../core/lg';
import { fmtTime } from './format';

/** Every number the LG run uses, grouped, with the block count and estimated run time. */
export function InputsPanel({ inp, setInp, base, preset, count, est, modelCell }: {
  inp: Inputs; setInp: (i: Inputs) => void; base: Inputs; preset: boolean;
  count: { blocks: number; columns: number; benches: number; bottom: number } | null; est: number; modelCell?: number;
}) {
  const set = (k: keyof Inputs, v: number) => setInp({ ...inp, [k]: v });
  const changed = (k: keyof Inputs) => Math.abs(inp[k] - base[k]) > 1e-12;
  const cadPerClean = inp.priceUsd * inp.fx;
  const sizes = [12.5, 25, 50, 75, 100];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 16 }}>
      <div className="card" style={{ gridColumn: '1 / -1', display: 'flex', gap: 24, alignItems: 'center' }}>
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0 }}>Run size</h2>
          {count
            ? <span className="muted">
                {inp.blockSize} × {inp.blockSize} × {inp.benchHeight} m blocks · {count.columns.toLocaleString()} columns × up to {count.benches} benches = <b>{count.blocks.toLocaleString()} blocks</b> ·
                bottom {count.bottom.toFixed(0)} m · estimated run time <b>{fmtTime(est)}</b>
                {count.blocks > 4e6 && <span style={{ color: 'var(--bad)' }}> · may run out of browser memory</span>}
              </span>
            : <span className="muted">Load a site model to see the block count.</span>}
          {modelCell && inp.blockSize < modelCell && <div className="muted" style={{ color: 'var(--bad)' }}>Blocks smaller than the site model's {modelCell} m columns add no geological detail (each takes the column under its centre). Rebuild the site model at a finer cell for real detail.</div>}
        </div>
        {count && (
          <table className="t" style={{ width: 'auto' }}>
            <thead><tr><th>Block size</th>{sizes.map((s) => <th key={s}>{s} m</th>)}</tr></thead>
            <tbody><tr><td>Est. time</td>{sizes.map((s) => {
              const n = count.blocks * (inp.blockSize / s) ** 2;
              return <td key={s} style={{ fontWeight: s === inp.blockSize ? 700 : undefined }}>{fmtTime(estimateSeconds(n, est / Math.max(1e-9, estimateSeconds(count.blocks))))}</td>;
            })}</tr></tbody>
          </table>
        )}
        <button className="btn ghost" onClick={() => setInp(base)}>{preset ? 'Reset to site preset' : 'Reset to defaults'}</button>
      </div>
      {INPUT_GROUPS.map((g) => (
        <div className="card" key={g.title}>
          <h2>{g.title}</h2>
          <div className="form">
            {g.fields.map((fd) => (
              <Row key={fd.k} label={fd.label} unit={fd.unit} help={fd.help} changed={changed(fd.k)}>
                <input type="number" step={fd.step ?? 1} value={inp[fd.k]} onChange={(e) => e.target.value !== '' && set(fd.k, Number(e.target.value))} />
              </Row>
            ))}
          </div>
          {g.title === 'Wall slopes' && <p className="muted">HW inter-ramp angle = atan(h / (h / tan(face) + bench)) = <b>{hwAngle(inp).toFixed(1)}°</b>. FW = min(local bedding dip, {inp.fwMaxAngle}°) on walls that face down-dip, where bedding dips at least {inp.fwMinAngle}°.</p>}
          {g.title === 'Price and costs' && <p className="muted">Price in CAD: {inp.priceUsd} × {inp.fx} = <b>{cadPerClean.toFixed(0)} CAD/clean t</b>, = {(cadPerClean * inp.yieldFrac).toFixed(0)} CAD/ROM t at {inp.yieldFrac} yield. No royalty: BC Mineral Tax is on profit, so it does not move the pit limit.</p>}
        </div>
      ))}
    </div>
  );
}

function Row({ label, unit, help, changed, children }: { label: string; unit?: string; help: string; changed: boolean; children: React.ReactNode }) {
  return (
    <>
      <label title={help}>{label}{unit && <span className="muted"> ({unit})</span>}{changed && <span title="Changed from the preset" style={{ color: 'var(--accent)' }}> ●</span>}<small>{help}</small></label>
      {children}
    </>
  );
}
