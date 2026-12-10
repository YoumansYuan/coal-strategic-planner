// Run the LG pit limit in Node on a site model (private data stays outside the repo):
//   npx tsx scripts/lg.ts site-model.json.gz site-inputs.json [--key=value ...] [--shells]
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { depositFromSite, type SiteModel } from '../src/core/siteModel';
import { DEFAULT_INPUTS } from '../src/core/inputs';
import { runLg } from '../src/core/lg';
import { runShells } from '../src/core/shells';
import { parseDxf } from '../src/core/dxf';
import { chainOutlines, type PitLimit } from '../src/core/limit';
import { countBlocks } from '../src/core/blocks';
import type { Inputs } from '../src/core/types';

const [modelPath, inputsPath, ...rest] = process.argv.slice(2);
const m = JSON.parse(gunzipSync(readFileSync(modelPath)).toString()) as SiteModel;
const inp: Inputs = { ...DEFAULT_INPUTS, ...(inputsPath ? JSON.parse(readFileSync(inputsPath, 'utf8')) : {}) };
const doShells = rest.includes('--shells');
const limArg = rest.find((a) => a.startsWith('--limit='));
let limit: PitLimit | null = null;
if (limArg) {
  const f = parseDxf(readFileSync(limArg.slice(8), 'utf8'));
  const ch = chainOutlines([...f.layers.values()].flatMap((l) => l.lines)).filter((c) => c.pts.length >= 3);
  limit = { name: 'limit', polys: ch.map((c) => ({ x: c.pts.map((p) => p.x), y: c.pts.map((p) => p.y) })) };
}
for (const a of rest.filter((a) => a !== '--shells' && !a.startsWith('--limit='))) {
  const [k, v] = a.replace(/^--/, '').split('=');
  (inp as unknown as Record<string, number>)[k] = Number(v);
}
const dep = depositFromSite(m);
console.log('count', countBlocks(dep, inp));
const r = runLg(dep, inp, (s) => console.log('..', s), limit);
const M = (x: number) => (x / 1e6).toFixed(1);
for (const [k, s] of Object.entries({ lg: r.lg, design: r.design, both: r.both, lgOnly: r.lgOnly, designOnly: r.designOnly }))
  if (s) console.log(k.padEnd(10), `blocks ${s.blocks}  Mbcm ${M(s.bcm)}  waste ${M(s.wasteBcm)}  coal Mt ${M(s.coalT)}  ROM ${M(s.romT)}  clean ${M(s.cleanT)}  SR ${s.sr.toFixed(2)}  value $M ${M(s.value)}`);
console.log('counts', r.counts);
console.log('times ms', Object.fromEntries(Object.entries(r.times).map(([k, v]) => [k, Math.round(v)])));
console.log('hw', r.slopes.hw.toFixed(1), 'patterns', r.slopes.patterns.length, 'arcs/pattern', r.slopes.patterns.map((p) => p.length).join(','));
console.log('maxRSS MB', Math.round(process.resourceUsage().maxRSS / 1024));
if (doShells) {
  const sh = runShells(r, inp, (s) => console.log('..', s));
  sh.rfs.forEach((rf, s) => {
    const p = sh.pits[s];
    console.log(`RF ${rf.toFixed(2)}  Mbcm ${M(p.bcm)}  clean ${M(p.cleanT)}  value $M ${M(p.value)}  best $M ${M(sh.best[s])}  worst $M ${M(sh.worst[s])}  yrs ${sh.life[s].toFixed(1)}  solved ${sh.solved[s]}`);
  });
  console.log('shell times ms', Math.round(sh.times.solve), Math.round(sh.times.npv));
}
