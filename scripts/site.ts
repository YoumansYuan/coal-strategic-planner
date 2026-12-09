/**
 * Run the pipeline (and optionally the stochastic SA) on a private site model in Node.
 *   node --max-old-space-size=7000 node_modules/.bin/tsx scripts/site.ts model.json.gz [site-settings.json] [--stoch]
 * Inputs hold site data: keep them outside the repo.
 */
import { readFileSync } from 'fs';
import { gunzipSync } from 'zlib';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { depositFromSite, type SiteModel } from '../src/core/siteModel';
import { effectiveDeposit, effectiveSettings } from '../src/core/toggles';
import { runPipeline } from '../src/core/pipeline';
import { runStochastic } from '../src/core/stochasticOpt';
import type { Settings } from '../src/core/types';

const args = process.argv.slice(2);
const stoch = args.includes('--stoch');
const [gz, setPath] = args.filter((a) => !a.startsWith('--'));
const m: SiteModel = JSON.parse(gunzipSync(readFileSync(gz)).toString('utf8'));
const preset = setPath ? JSON.parse(readFileSync(setPath, 'utf8')) : m.settings ?? {};
const over = Object.fromEntries(args.filter((a) => a.startsWith('--') && a.includes('=')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, isNaN(Number(v)) ? (v === 'true' ? true : v === 'false' ? false : v) : Number(v)]; }));
const raw: Settings = { ...DEFAULT_SETTINGS, cellSize: m.grid.dx, ...preset, ...over };
const st = effectiveSettings(raw);
const t0 = Date.now();
const dep = effectiveDeposit(depositFromSite(m, [], ['Ash %']).deposit, raw);
console.log('deposit', dep.seams.length, 'seams', ((Date.now() - t0) / 1e3).toFixed(1), 's');
const r = runPipeline(dep, st);
console.log('timings', r.timings);
console.log('blocks', (r as any).model?.n ?? '', 'shells', r.shells.rfs.length, 'phases', r.phases.phaseStats.length);
console.log(r.phases.phaseStats.map((p) => `${(p.bcm / 1e6).toFixed(0)}Mbcm ${(p.clean / 1e6).toFixed(1)}Mt`).join(' | '));
for (const y of r.years) console.log(y.year, 'bcm', (y.bcm / 1e6).toFixed(1), 'rom', (y.romFed / 1e6).toFixed(2), 'clean', (y.clean / 1e6).toFixed(2), 'SR', y.sr.toFixed(1), 'CF', (y.cashFlow / 1e6).toFixed(0));
console.log(r.summary); console.log('trials', JSON.stringify(r.stripTrials.map(t => ({ az: t.azimuth, npv: Math.round(t.npv / 1e6), over: Math.round(t.overflow / 1e6), inpit: Math.round(t.inpitPct * 100) }))));
console.log(r.flags.slice(0, 15).join('\n'));
const w = r.waste;
if (w) {
console.log('dumps', w.dumps.map((d) => `${d.name} ${(d.capacity / 1e6).toFixed(0)} Mm3 LCM, crest ${d.crest.toFixed(0)} m, ${(d.cells * m.grid.dx ** 2 / 1e6).toFixed(2)} km2`).join('; '));
console.log('waste LCM', (w.totalLcm / 1e6).toFixed(0), 'in-pit', (w.inpitTotal / 1e6).toFixed(0), `(${(w.inpitPct * 100).toFixed(0)}%)`, 'all in-pit from year', w.allInpitFrom, 'ex-pit full year', w.expitFullYear, 'final void', (w.inpitVoidTotal / 1e6).toFixed(0));
for (const y of w.years) console.log(y.year, 'efhEx', Math.round(y.efhExpit), 'efhIn', Math.round(y.efhInpit), 'haul$M', (y.haulCost / 1e6).toFixed(0), 'waste', (y.wasteLcm / 1e6).toFixed(0), 'in', (y.inpit / 1e6).toFixed(0), 'ex', (y.expit / 1e6).toFixed(0), 'over', (y.overflow / 1e6).toFixed(0), 'void', (y.inpitVoid / 1e6).toFixed(0), 'exFree', (y.expitFree / 1e6).toFixed(0));
}
if (stoch) {
  const t1 = Date.now();
  const s = runStochastic(dep, r.runSt, r);
  console.log('stoch s', ((Date.now() - t1) / 1e3).toFixed(0), 'panels', s.panels, 'VSS', (s.vss / 1e6).toFixed(0));
  for (const e of s.evals) console.log(e.name, 'E[NPV]', (e.meanNpv / 1e6).toFixed(0), 'P10', (e.p10 / 1e6).toFixed(0), 'P90', (e.p90 / 1e6).toFixed(0), 'pMeet', (e.pMeet * 100).toFixed(0));
  console.log(JSON.stringify(s.timings));
}
