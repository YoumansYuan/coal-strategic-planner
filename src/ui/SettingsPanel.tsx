import type { Settings, BlendSpec } from '../core/types';
import { DEFAULT_SETTINGS, SETTINGS_HELP } from '../core/settings';

type Field = { k: keyof Settings; label: string; unit?: string; step?: number; options?: string[] };

const SECTIONS: { title: string; fields: Field[] }[] = [
  {
    title: 'Model and geometry',
    fields: [
      { k: 'cellSize', label: 'Column size', unit: 'm', step: 5 },
      { k: 'benchHeight', label: 'Bench height', unit: 'm' },
      { k: 'benchRefElevation', label: 'Bench reference elevation (toe)', unit: 'm' },
      { k: 'maxDepth', label: 'Max depth below topo', unit: 'm', step: 25 },
      { k: 'pitMode', label: 'Pit limit', options: ['optimise', 'design'] },
      { k: 'overallSlope', label: 'Overall slope (HW, end walls)', unit: '°' },
      { k: 'fwRule', label: 'FW rule: min(dip, cap)', options: ['true', 'false'] },
      { k: 'fwCap', label: 'FW angle cap', unit: '°', step: 0.1 },
      { k: 'seamDip', label: 'Seam dip', unit: '°', step: 0.1 },
      { k: 'seamDipAzimuth', label: 'Dip direction', unit: '° from N' },
      { k: 'precedenceLevels', label: 'Slope pattern levels', unit: 'benches' },
    ],
  },
  {
    title: 'Mining and plant',
    fields: [
      { k: 'miningRecovery', label: 'Coal mining recovery', unit: 'fraction', step: 0.01 },
      { k: 'dilution', label: 'Dilution (of ROM t)', unit: 'fraction', step: 0.01 },
      { k: 'targetBasis', label: 'Coal target basis', options: ['clean', 'rom'] },
      { k: 'coalTarget', label: 'Coal target', unit: 'Mt/yr', step: 0.1 },
      { k: 'plantCapacity', label: 'Plant capacity', unit: 'Mt ROM/yr', step: 0.1 },
      { k: 'bcmLimitsEnabled', label: 'Apply yearly material limits', options: ['true', 'false'] },
      { k: 'limitBasis', label: 'Limits apply to', options: ['total', 'waste'] },
      { k: 'bcmMin', label: 'Material min', unit: 'Mbcm/yr' },
      { k: 'bcmMax', label: 'Material max', unit: 'Mbcm/yr' },
      { k: 'horizonYears', label: 'Horizon', unit: 'years' },
      { k: 'phaseLag', label: 'Phase lag', unit: 'benches' },
      { k: 'advanceAzimuth', label: 'Bench advance direction', unit: '° from N' },
    ],
  },
  {
    title: 'Phases (pushbacks)',
    fields: [
      { k: 'phaseMode', label: 'Phase design', options: ['shells', 'strips'] },
      { k: 'stripCount', label: 'Strips (strips mode)' },
      { k: 'stripAzimuth', label: 'Strip advance direction', unit: '° from N, -1 auto', step: 45 },
      { k: 'rfMin', label: 'Revenue factor min', step: 0.05 },
      { k: 'rfMax', label: 'Revenue factor max', step: 0.05 },
      { k: 'rfStep', label: 'Revenue factor step', step: 0.01 },
      { k: 'minPhases', label: 'Min phases' },
      { k: 'maxPhases', label: 'Max phases' },
      { k: 'minPhaseMbcm', label: 'Min phase size', unit: 'Mbcm' },
    ],
  },
  {
    title: 'Waste dumping',
    fields: [
      { k: 'wasteModule', label: 'Waste dumping module', options: ['false', 'true'] },
      { k: 'dumpEnabled', label: 'Use ex-pit dump outlines', options: ['true', 'false'] },
      { k: 'dumpCrestElevation', label: 'Ex-pit dump crest', unit: 'm, 0 = auto' },
      { k: 'dumpFaceAngle', label: 'Spoil face angle', unit: '°', step: 0.5 },
      { k: 'swellFactor', label: 'Swell factor', unit: 'LCM/BCM', step: 0.01 },
      { k: 'inpitEnabled', label: 'In-pit backfill', options: ['true', 'false'] },
      { k: 'inpitStandoff', label: 'Standoff from active pit', unit: 'm', step: 25 },
      { k: 'inpitBelowTopo', label: 'Backfill top below original topo', unit: 'm' },
      { k: 'inpitMaxElevation', label: 'Backfill max elevation', unit: 'm, 0 = none' },
      { k: 'wasteHaulEnabled', label: 'Cost waste haul by distance', options: ['true', 'false'] },
      { k: 'truckCost', label: 'Truck cost', unit: '$/BCM/EFH km', step: 0.01 },
      { k: 'haulRoadFactor', label: 'Road / straight-line distance', step: 0.05 },
      { k: 'efhUpPerBench', label: 'EFH per bench climbed', unit: 'm' },
      { k: 'efhDownPerBench', label: 'EFH per bench descended', unit: 'm' },
    ],
  },
  {
    title: 'Economics',
    fields: [
      { k: 'price', label: 'Clean coal price', unit: '$/t' },
      { k: 'sellingCost', label: 'Selling cost (rail, port)', unit: '$/clean t' },
      { k: 'royaltyPct', label: 'Royalty', unit: '% revenue', step: 0.5 },
      { k: 'processingCost', label: 'Processing cost', unit: '$/ROM t', step: 0.1 },
      { k: 'miningCost', label: 'Mining cost at reference', unit: '$/BCM', step: 0.05 },
      { k: 'haulIncrement', label: 'Haul increment per bench below ref.', unit: '$/BCM', step: 0.01 },
      { k: 'haulRefElevation', label: 'Haul reference elevation', unit: 'm' },
      { k: 'rehandleCost', label: 'Stockpile rehandle', unit: '$/t', step: 0.1 },
      { k: 'discountRate', label: 'Discount rate', unit: 'fraction', step: 0.005 },
      { k: 'taxRate', label: 'Tax rate', unit: 'fraction', step: 0.01 },
      { k: 'capexInitial', label: 'Initial capex', unit: '$M' },
      { k: 'sustainingCapex', label: 'Sustaining capex', unit: '$M/yr' },
      { k: 'fixedCost', label: 'Fixed site cost', unit: '$M/yr' },
      { k: 'closureCost', label: 'Closure cost (last year)', unit: '$M' },
    ],
  },
  {
    title: 'Uncertainty and stochastic optimiser',
    fields: [
      { k: 'nReal', label: 'Realizations' },
      { k: 'seed', label: 'Random seed' },
      { k: 'sigmaHW', label: 'σ HW elevation', unit: 'm', step: 0.5 },
      { k: 'sigmaThickPct', label: 'σ thickness', unit: '%' },
      { k: 'sigmaQuality', label: 'σ quality (relative)', unit: 'fraction', step: 0.01 },
      { k: 'correlationRange', label: 'Correlation range', unit: 'm', step: 25 },
      { k: 'priceModel', label: 'Price model', options: ['fixed', 'mean-reversion'] },
      { k: 'priceKappa', label: 'Mean reversion speed κ', unit: '/yr', step: 0.05 },
      { k: 'priceSigma', label: 'Price volatility σ', unit: '/yr', step: 0.01 },
      { k: 'panelSize', label: 'SA panel size', unit: 'm', step: 25 },
      { k: 'targetPriority', label: 'Target priority', unit: '0.5 relaxed, 1 normal, 3 strict', step: 0.5 },
      { k: 'geoDiscount', label: 'Geological risk discount', unit: 'fraction/yr', step: 0.01 },
      { k: 'saIterations', label: 'SA moves', unit: 'thousands', step: 50 },
    ],
  },
];

export function SettingsPanel({ st, setSt, groups, qualities, defaults = DEFAULT_SETTINGS, preset = false }: { st: Settings; setSt: (s: Settings) => void; groups: string[]; qualities: string[]; defaults?: Settings; preset?: boolean }) {
  const set = (k: keyof Settings, raw: string) => {
    const def = DEFAULT_SETTINGS[k];
    let v: unknown = raw;
    if (typeof def === 'number') v = Number(raw);
    else if (typeof def === 'boolean') v = raw === 'true';
    setSt({ ...st, [k]: v });
  };
  const setBlend = (i: number, patch: Partial<BlendSpec>) => setSt({ ...st, blend: st.blend.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const exportJson = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(st, null, 2)], { type: 'application/json' }));
    a.download = 'planner-settings.json';
    a.click();
  };
  const importJson = async (file: File) => {
    try {
      const obj = JSON.parse(await file.text());
      setSt({ ...defaults, ...obj });
    } catch {
      alert('Not a valid settings file.');
    }
  };
  return (
    <div>
      <div className="card" style={{ marginBottom: 16, display: 'flex', gap: 10, alignItems: 'center' }}>
        <span className="muted" style={{ flex: 1 }}>
          {preset
            ? 'Started from the site preset that came with this private build (assumed values marked in the help). Every value can be changed; edits are saved in this browser only.'
            : 'Defaults are generic placeholders, not site values. Settings are saved in this browser only. Export them to a file to keep site parameters on your own computer.'}
        </span>
        <button className="btn ghost" onClick={exportJson}>Export settings</button>
        <label className="btn ghost">
          Import settings
          <input type="file" accept=".json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
        </label>
        <button className="btn ghost" onClick={() => setSt({ ...defaults })}>{preset ? 'Reset to site preset' : 'Reset'}</button>
      </div>
      <div className="grid3">
        {SECTIONS.map((s) => (s.title === 'Waste dumping' && !st.wasteModule ? { ...s, fields: s.fields.slice(0, 1) } : s)).map((s) => (
          <div className="card" key={s.title}>
            <h2>{s.title}</h2>
            <div className="form">
              {s.fields.map((fd) => (
                <FieldRow key={fd.k} fd={fd} value={st[fd.k]} onChange={(v) => set(fd.k, v)} />
              ))}
            </div>
          </div>
        ))}
        <div className="card">
          <h2>Coal properties</h2>
          <label className="check" title={SETTINGS_HELP.seamPropsEnabled}>
            <input type="checkbox" checked={st.seamPropsEnabled} onChange={(e) => setSt({ ...st, seamPropsEnabled: e.target.checked })} /> Use per-seam density, yield and quality (seam table)
          </label>
          <div className="form" style={{ opacity: st.seamPropsEnabled ? 0.4 : 1 }}>
            <FieldRow fd={{ k: 'coalDensity', label: 'Coal density, all seams', unit: 't/m³', step: 0.01 }} value={st.coalDensity} onChange={(v) => set('coalDensity', v)} />
            <FieldRow fd={{ k: 'coalYield', label: 'Plant yield, all seams', unit: 'clean/ROM', step: 0.01 }} value={st.coalYield} onChange={(v) => set('coalYield', v)} />
          </div>
          <p className="muted">{st.seamPropsEnabled ? 'Each seam uses the values in Data & seams → Seam table.' : 'All coal is treated the same. Switch on to use the seam table.'}</p>
        </div>
        <div className="card">
          <h2>Blend targets</h2>
          <label className="check">
            <input type="checkbox" checked={st.blendEnabled} onChange={(e) => setSt({ ...st, blendEnabled: e.target.checked })} /> Apply blend targets (needs seam quality)
          </label>
          <div style={{ opacity: st.blendEnabled ? 1 : 0.4, pointerEvents: st.blendEnabled ? undefined : 'none' }}>
          <table className="t">
            <thead>
              <tr><th>Group</th><th>Quality</th><th>Target</th><th>± Tol</th><th /></tr>
            </thead>
            <tbody>
              {st.blend.map((b, i) => (
                <tr key={i}>
                  <td>
                    <select value={b.group} onChange={(e) => setBlend(i, { group: e.target.value })}>
                      {[...new Set([...groups, b.group])].map((g) => <option key={g}>{g}</option>)}
                    </select>
                  </td>
                  <td>
                    <select value={b.quality} onChange={(e) => setBlend(i, { quality: e.target.value })}>
                      {[...new Set([...qualities, b.quality])].map((q) => <option key={q}>{q}</option>)}
                    </select>
                  </td>
                  <td><input type="number" step="0.1" value={b.target} onChange={(e) => setBlend(i, { target: Number(e.target.value) })} /></td>
                  <td><input type="number" step="0.1" value={b.tolerance} onChange={(e) => setBlend(i, { tolerance: Number(e.target.value) })} /></td>
                  <td><button onClick={() => setSt({ ...st, blend: st.blend.filter((_, j) => j !== i) })}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn ghost" style={{ marginTop: 8 }} onClick={() => setSt({ ...st, blend: [...st.blend, { group: groups[0] ?? 'HCC', quality: qualities[0] ?? 'Ash %', target: 0, tolerance: 0 }] })}>
            Add blend target
          </button>
          <p className="muted">Quality is the clean-tonne weighted average of the seams in the group, per year of plant feed.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function FieldRow({ fd, value, onChange }: { fd: Field; value: unknown; onChange: (v: string) => void }) {
  const help = SETTINGS_HELP[fd.k];
  return (
    <>
      <label title={help}>
        {fd.label}
        {fd.unit && <small>{fd.unit}</small>}
      </label>
      {fd.options ? (
        <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {fd.options.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : (
        <input type="number" step={fd.step ?? 1} value={Number(value)} onChange={(e) => onChange(e.target.value)} />
      )}
    </>
  );
}
