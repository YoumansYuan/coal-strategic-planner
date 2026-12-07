import { makeDemoDeposit } from '../src/core/demo';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { buildBlockModel, blockEconomics } from '../src/core/blockModel';
import { nestedShells } from '../src/core/pitShells';
const st = { ...DEFAULT_SETTINGS };
let t = Date.now();
const dep = makeDemoDeposit(st.cellSize);
const bm = buildBlockModel(dep, st);
const ec = blockEconomics(dep, bm, st);
console.log('blocks', bm.n, 'nz', bm.nz, 'ms', Date.now() - t);
let tot=0, clean=0; for (let b=0;b<bm.n;b++){tot+=ec.revenue[b]-ec.cost[b]; clean+=ec.clean[b];}
console.log('clean Mt total', (clean/1e6).toFixed(1));
t = Date.now();
const sh = nestedShells(bm, ec, st, (m) => console.log(m, Date.now() - t));
console.log('arcs', sh.arcCount, 'forbidden', sh.forbidden, 'ms', Date.now() - t);
for (const s of sh.stats) console.log(s.rf, (s.bcm/1e6).toFixed(1), 'Mbcm', (s.clean/1e6).toFixed(2), 'Mt clean', (s.value/1e6).toFixed(0), '$M', s.sr.toFixed(2));
