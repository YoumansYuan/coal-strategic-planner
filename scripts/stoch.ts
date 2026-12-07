import { makeDemoDeposit } from '../src/core/demo';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { runPipeline } from '../src/core/pipeline';
import { runStochastic } from '../src/core/stochasticOpt';
const st = { ...DEFAULT_SETTINGS, targetPriority: Number(process.argv[4] ?? 1), saIterations: Number(process.argv[2] ?? 100), nReal: Number(process.argv[3] ?? 10) };
const dep = makeDemoDeposit(st.cellSize);
const base = runPipeline(dep, st);
let last = 0;
const r = runStochastic(dep, st, base, (m) => { const n = Date.now(); if (n - last > 3000) { console.log(m); last = n; } });
console.log('panels', r.panels, 'arcs', r.arcs, r.timings);
console.log('SA obj', (r.sa.objective/1e6).toFixed(1), 'det', (r.detSa.objective/1e6).toFixed(1), 'trace first', (r.sa.trace[0].objective/1e6).toFixed(1), 'accepted', r.sa.trace.at(-1)!.accepted);
for (const e of r.evals) console.log(e.name.padEnd(32), 'E', (e.meanNpv/1e6).toFixed(1), 'P10', (e.p10/1e6).toFixed(1), 'P90', (e.p90/1e6).toFixed(1), 'meet', e.pMeet.toFixed(2), 'blend', e.pBlend.toFixed(2));
console.log('VSS $M', (r.vss/1e6).toFixed(1));
for (const e of r.evals) {
  const ny = Math.max(...e.clean.map(c => c.length));
  const med = Array.from({length: ny}, (_, y) => { const v = e.clean.map(c => c[y] ?? 0).sort((a,b)=>a-b); return (v[Math.floor(v.length/2)]/1e6).toFixed(2); });
  console.log(e.name.slice(0,12), med.join(' '));
}
