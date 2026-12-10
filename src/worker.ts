/// <reference lib="webworker" />
import { depositFromSite, type SiteModel } from './core/siteModel';
import { runLg, pitSurface, section, type LgResult } from './core/lg';
import { blockValue, plantDistance } from './core/blocks';
import type { Deposit, Inputs } from './core/types';
import { runShells, type ShellResult } from './core/shells';
import { NOT_LG_KEYS } from './core/inputs';
import type { PitLimit } from './core/limit';

/** What the LG pit depends on: inputs except the shell / display ones, and the boundary. */
const lgKey = (inp: Inputs, limit: PitLimit | null) => JSON.stringify([Object.fromEntries(Object.entries(inp).filter(([k]) => !NOT_LG_KEYS.includes(k as keyof Inputs))), limit]);

// The worker keeps the last run so the page can ask for sections and block details without copying every block.
let dep: Deposit | null = null;
let depName = '';
let last: { r: LgResult; inp: Inputs; key: string } | null = null;
let shells: ShellResult | null = null;

function lgRun(m: { model?: SiteModel; inp: Inputs; limit?: PitLimit | null }) {
  const model = m.model as SiteModel | undefined;
  if (model && (!dep || depName !== model.name)) {
    dep = depositFromSite(model);
    depName = model.name;
  }
  if (!dep) throw new Error('No site model loaded.');
  const inp = m.inp as Inputs;
  last = null;
  const r = runLg(dep, inp, (text) => postMessage({ type: 'progress', text }), m.limit ?? null);
  last = { r, inp, key: lgKey(inp, m.limit ?? null) };
  shells = null;
  const g = r.dep.grid;
  const ncol = g.nx * g.ny;
  // plan map: 0 none, 1 design only, 2 LG only, 3 both (per column, any block)
  const plan = new Uint8Array(ncol);
  for (let b = 0; b < r.bm.n; b++) plan[r.bm.col[b]] |= (r.inLg[b] ? 2 : 0) | (r.inDesign[b] ? 1 : 0);
  let fwCols = 0;
  let hasSeam = 0;
  for (let c = 0; c < ncol; c++) if (!Number.isNaN(r.slopes.fwAngle[c])) fwCols++;
  for (const s of r.dep.seams) s.intervals.forEach((l) => l && l.length && hasSeam++);
  postMessage({
    type: 'result',
    res: {
      grid: g, lg: r.lg, design: r.design, both: r.both, lgOnly: r.lgOnly, designOnly: r.designOnly,
      counts: r.counts, times: r.times, hw: r.slopes.hw, patterns: r.slopes.patterns.length, fwCols, cols: ncol,
      surface: pitSurface(r), plan, nz: r.bm.nz, zBase: r.bm.zBase, allowed: r.allowed ?? null,
    },
  });
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'run') {
      lgRun(m);
    } else if (m.type === 'shells') {
      const inp = m.inp as Inputs;
      if (!last || last.key !== lgKey(inp, m.limit ?? null)) lgRun(m);
      shells = null;
      const sr = runShells(last!.r, inp, (text) => postMessage({ type: 'progress', text }));
      shells = sr;
      const { shellOf: _s, ...rest } = sr;
      postMessage({ type: 'shells', res: rest });
    } else if (m.type === 'section') {
      if (!last) return;
      postMessage({ type: 'section', sec: section(last.r, m.axis, m.index, shells?.shellOf) });
    } else if (m.type === 'block') {
      if (!last) return;
      const { r, inp } = last;
      const b = m.b as number;
      const c = r.bm.col[b];
      const v = blockValue(r.bm, b, r.dep, inp, plantDistance(r.dep, inp));
      const zMid = r.bm.zBase + (r.bm.k[b] + 0.5) * r.bm.bh;
      const pat = r.slopes.patternOf[c];
      postMessage({
        type: 'block',
        info: {
          b, v, zBot: r.bm.zBase + r.bm.k[b] * r.bm.bh, zTop: Math.min(r.bm.zBase + (r.bm.k[b] + 1) * r.bm.bh, r.dep.topo[c]), zMid,
          crest: r.dep.topo[c], design: r.dep.pitShell ? r.dep.pitShell[c] : NaN, thinBcm: r.bm.thinBcm[b],
          plantKm: plantDistance(r.dep, inp)(c), dip: r.slopes.dip[c], dipAz: r.slopes.dipAz[c], fw: r.slopes.fwAngle[c],
          upDip: r.slopes.cases[pat].upDipAz, arcs: r.slopes.patterns[pat].length,
          inLg: !!r.inLg[b], inDesign: !!r.inDesign[b], forbidden: !!r.forbidden[b], outsideLimit: !!r.allowed && !r.allowed[c],
        },
      });
    }
  } catch (x) {
    postMessage({ type: 'error', text: x instanceof Error ? x.message : String(x) });
  }
};
