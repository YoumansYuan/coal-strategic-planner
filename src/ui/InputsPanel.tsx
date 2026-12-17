import { useMemo, useState } from 'react';
import type { Grid, Inputs } from '../core/types';
import { parseDxf } from '../core/dxf';
import { chainOutlines, limitMask, polyArea, type PitLimit } from '../core/limit';
import { INPUT_GROUPS, groupUsed, type Field } from '../core/inputs';
import { coneCoverage, hwAngle } from '../core/slopes';
import { estimateSeconds } from '../core/lg';
import { fmtTime } from './format';

const differs = (a: Inputs, b: Inputs, k: keyof Inputs) => (typeof a[k] === 'number' ? Math.abs((a[k] as number) - (b[k] as number)) > 1e-12 : String(a[k]) !== String(b[k]));

/** One input box: number, or text for text fields. */
function FieldInput({ fd, inp, setInp }: { fd: Field; inp: Inputs; setInp: (i: Inputs) => void }) {
  if (fd.options) return <select value={String(inp[fd.k])} onChange={(e) => setInp({ ...inp, [fd.k]: e.target.value })}>{fd.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
  return fd.text
    ? <input type="text" value={String(inp[fd.k])} onChange={(e) => setInp({ ...inp, [fd.k]: e.target.value })} />
    : <input type="number" step={fd.step ?? 1} min={fd.min} value={inp[fd.k] as number} onChange={(e) => e.target.value !== '' && setInp({ ...inp, [fd.k]: Number(e.target.value) })} />;
}

/** Every number the LG run uses, grouped, with the block count and estimated run time. */
export function InputsPanel({ inp, setInp, base, preset, count, est, modelCell, limit, setLimit, grid, siteLimit }: {
  inp: Inputs; setInp: (i: Inputs) => void; base: Inputs; preset: boolean;
  limit: PitLimit | null; setLimit: (l: PitLimit | null) => void; grid?: Grid; siteLimit?: PitLimit | null;
  count: { blocks: number; columns: number; benches: number; bottom: number } | null; est: number; modelCell?: number;
}) {
  const changed = (k: keyof Inputs) => differs(inp, base, k);
  const cadPerClean = inp.priceUsd * inp.fx;
  const sizes = [20, 25, 30, 40, 50];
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
      <LimitCard limit={limit} setLimit={setLimit} grid={grid} siteLimit={siteLimit} />
      {INPUT_GROUPS.map((g) => (
        <div className="card" key={g.title} style={groupUsed(g.title, inp) ? undefined : { opacity: 0.45 }}>
          <h2>{g.title}{!groupUsed(g.title, inp) && <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}> · not used in the current schedule mode</span>}</h2>
          <div className="form">
            {g.fields.map((fd) => (
              <Row key={fd.k} label={fd.label} unit={fd.unit} help={fd.help} changed={changed(fd.k)}>
                <FieldInput fd={fd} inp={inp} setInp={setInp} />
              </Row>
            ))}
          </div>
          {g.title === 'Wall slopes' && <SlopeNote inp={inp} />}
          {g.title === 'Price and costs' && <p className="muted">Price in CAD: {inp.priceUsd} × {inp.fx} = <b>{cadPerClean.toFixed(0)} CAD/clean t</b>, = {(cadPerClean * inp.yieldFrac).toFixed(0)} CAD/ROM t at {inp.yieldFrac} yield. No royalty: BC Mineral Tax is on profit, so it does not move the pit limit.</p>}
        </div>
      ))}
    </div>
  );
}

export function Row({ label, unit, help, changed, children }: { label: string; unit?: string; help: string; changed: boolean; children: React.ReactNode }) {
  return (
    <>
      <label title={help}>{label}{unit && <span className="muted"> ({unit})</span>}{changed && <span title="Changed from the preset" style={{ color: 'var(--accent)' }}> ●</span>}<small>{help}</small></label>
      {children}
    </>
  );
}

/** Upload a closed polyline DXF: the whole pit (every block and its slope) must stay inside it. */
function LimitCard({ limit, setLimit, grid, siteLimit }: { limit: PitLimit | null; setLimit: (l: PitLimit | null) => void; grid?: Grid; siteLimit?: PitLimit | null }) {
  const isDefault = !!limit && !!siteLimit && JSON.stringify(limit) === JSON.stringify(siteLimit);
  const [err, setErr] = useState<string | null>(null);
  const load = async (f: File) => {
    setErr(null);
    try {
      const f0 = parseDxf(await f.text());
      const pieces = [...f0.layers.values()].flatMap((l) => l.lines);
      const chains = chainOutlines(pieces).filter((c) => c.pts.length >= 3);
      if (!chains.length) throw new Error('No outline (POLYLINE / LWPOLYLINE / LINEs with 3+ vertices) found in this DXF.');
      const open = chains.filter((c) => !c.closed).length;
      const lim: PitLimit = { name: f.name.replace(/\.dxf$/i, ''), polys: chains.map((c) => ({ x: c.pts.map((p) => p.x), y: c.pts.map((p) => p.y) })), open, pieces: pieces.length };
      if (grid) {
        let n = 0;
        for (const v of limitMask(grid, lim)) n += v;
        if (!n) throw new Error('The outline does not cover any column of the site model (check the coordinate system).');
      }
      setLimit(lim);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  const area = limit ? limit.polys.reduce((a, p) => a + polyArea(p.x, p.y), 0) : 0;
  return (
    <div className="card" style={{ gridColumn: '1 / -1', display: 'flex', gap: 16, alignItems: 'center' }}>
      <div style={{ flex: 1 }}>
        <h2 style={{ margin: 0 }}>Pit limit boundary</h2>
        <span className="muted">
          {limit
            ? <>Using <b>{limit.name}</b>: {limit.polys.length} outline{limit.polys.length > 1 ? 's' : ''}{limit.pieces ? ` (joined from ${limit.pieces} DXF pieces)` : ''}, {(area / 1e6).toFixed(2)} km². Every block of the LG pit, including its slope, stays inside. {isDefault ? 'This is the site default boundary (inside the encrypted build).' : 'Kept in this browser only.'} Check its shape on the plan map of the Pit limit tab.
              {!!limit.open && <span style={{ color: 'var(--bad)' }}> {limit.open} outline{limit.open > 1 ? 's do' : ' does'} not close; closed with a straight line from end to start.</span>}</>
            : 'None: the model edge is the only limit. Upload a DXF with a closed polyline (permit, lease, infrastructure offset); the LG pit will stay inside it.'}
        </span>
        {err && <div style={{ color: 'var(--bad)', fontSize: 13 }}>{err}</div>}
      </div>
      <label className="btn ghost" style={{ cursor: 'pointer' }}>
        {limit ? 'Replace boundary DXF' : 'Upload boundary DXF'}
        <input type="file" accept=".dxf" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) load(f); e.target.value = ''; }} />
      </label>
      {limit && <button className="btn ghost" onClick={() => setLimit(null)}>Remove</button>}
      {siteLimit && !isDefault && <button className="btn ghost" onClick={() => setLimit(siteLimit)}>Use site default</button>}
    </div>
  );
}

/** Highwall IRA and how well the slope pattern reaches the target cone (30 benches up) at this block size. */
export function SlopeNote({ inp }: { inp: Inputs }) {
  const hw = hwAngle(inp);
  const cov = useMemo(() => {
    const fw = Math.max(2.5, Math.floor(Math.min(inp.fwMaxAngle, hw) / 2.5) * 2.5); // steepest blast footwall
    return {
      hw: coneCoverage(hw, { fw: null, upDipAz: 0 }, inp.benchHeight, inp.blockSize, inp.slopeLevels, 60),
      fw: fw < hw ? coneCoverage(hw, { fw, upDipAz: 0 }, inp.benchHeight, inp.blockSize, inp.slopeLevels, 60) : NaN,
      fwAngle: fw,
    };
  }, [hw, inp.fwMaxAngle, inp.benchHeight, inp.blockSize, inp.slopeLevels]);
  const pc = (x: number) => `${(100 * x).toFixed(0)}%`;
  const low = cov.hw < 0.985 || cov.fw < 0.985;
  return (
    <p className="muted">
      Highwall inter-ramp angle = atan(h / (h / tan(face) + bench)) = <b>{hw.toFixed(1)}°</b>. Walls that face down-dip follow the bedding (blast footwall, FW = local dip) where the beds dip {inp.fwMinAngle}° to {inp.fwMaxAngle}°; flatter or steeper beds get the highwall.
      <br />Cone coverage 60 benches (900 m at 15 m benches) up at {inp.blockSize} m blocks, {inp.slopeLevels}-bench pattern: highwall <b style={{ color: cov.hw < 0.985 ? 'var(--bad)' : undefined }}>{pc(cov.hw)}</b>{Number.isFinite(cov.fw) && <>, footwall {cov.fwAngle}° <b style={{ color: cov.fw < 0.985 ? 'var(--bad)' : undefined }}>{pc(cov.fw)}</b></>} of the target cone{low ? ' — the walls come out steeper than set; raise the slope pattern depth.' : '.'}
    </p>
  );
}

/**
 * The inputs one tab uses, shown on that tab too (same values as the Inputs tab; editing either changes both).
 * Collapsible; the open / closed state is kept per tab in this browser.
 */
export function TabInputs({ id, groups, inp, setInp, base, note }: { id: string; groups: (string | [string, (keyof Inputs)[]])[]; inp: Inputs; setInp: (i: Inputs) => void; base: Inputs; note?: React.ReactNode }) {
  const key = `csp.tabInputs.v2.${id}`; // hidden unless the user opened it
  const [open, setOpenState] = useState(() => localStorage.getItem(key) === '1');
  const setOpen = (o: boolean) => { setOpenState(o); try { localStorage.setItem(key, o ? '1' : '0'); } catch { /* ignore */ } };
  const gs = groups.flatMap((sel) => {
    const [title, keys] = typeof sel === 'string' ? [sel, null] : sel;
    const g = INPUT_GROUPS.find((x) => x.title === title);
    return g ? [{ ...g, fields: keys ? g.fields.filter((fd) => keys.includes(fd.k)) : g.fields }] : [];
  });
  const nChanged = gs.reduce((n, g) => n + g.fields.filter((fd) => differs(inp, base, fd.k)).length, 0);
  return (
    <div className="card tab-inputs">
      <div className="head">
        <h2>Inputs for this tab</h2>
        <span className="muted">{gs.map((g) => g.title).join(' · ')}{nChanged ? ` · ${nChanged} changed from the preset` : ''} · same values as the Inputs tab</span>
        <button className="btn ghost" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button>
      </div>
      {open && (
        <>
          <div className="groups">
            {gs.map((g) => (
              <div key={g.title} style={groupUsed(g.title, inp) ? undefined : { opacity: 0.45 }}>
                <h3>{g.title}{!groupUsed(g.title, inp) && <span className="muted" style={{ fontWeight: 400 }}> · not used in this mode</span>}</h3>
                <div className="form">
                  {g.fields.map((fd) => (
                    <Row key={fd.k} label={fd.label} unit={fd.unit} help={fd.help} changed={differs(inp, base, fd.k)}>
                      <FieldInput fd={fd} inp={inp} setInp={setInp} />
                    </Row>
                  ))}
                </div>
                {g.title === 'Wall slopes' && <SlopeNote inp={inp} />}
              </div>
            ))}
          </div>
          {note}
        </>
      )}
    </div>
  );
}
