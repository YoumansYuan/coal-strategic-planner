/// <reference lib="webworker" />
import { depositFromSite, type SiteModel } from './core/siteModel';
import { runLg, pitSurface, section, add, emptyStats, finish, type LgResult } from './core/lg';
import { blockValue, plantDistance } from './core/blocks';
import type { Deposit, Inputs } from './core/types';
import { fixedCostPv, orderNpv, runShells, type ShellResult } from './core/shells';
import { NOT_LG_KEYS, SHELL_KEYS } from './core/inputs';
import { fields, realCoal, runUncertainty, uncContext, type UncContext } from './core/stochastic';
import type { PitLimit } from './core/limit';
import { autoDesign, type AutoDesign } from './core/autoDesign';
import { runPushbacks, type PushbackResult } from './core/pushbacks';
import { runSchedule, schedViz, type ScheduleResult } from './core/schedule';
import { riskPrep, runSchedRisk, unitSums } from './core/schedRisk';
import { priceMult, priceParams, uncSource, usesGeo, usesPrice } from './core/price';
import { runOptimise } from './core/optimise';
import { highsSolver } from './core/highsSolve';
import highsLoader from 'highs';

/** HiGHS (WebAssembly MILP solver), loaded the first time the optimiser runs; the page sends the .wasm bytes. */
let highs: Promise<unknown> | null = null;

/** What the LG pit depends on: inputs except the shell / display ones, and the boundary. */
const lgKey = (inp: Inputs, limit: PitLimit | null) => JSON.stringify([Object.fromEntries(Object.entries(inp).filter(([k]) => !NOT_LG_KEYS.includes(k as keyof Inputs))), limit]);

// The worker keeps the last run so the page can ask for sections and block details without copying every block.
let dep: Deposit | null = null;
let depName = '';
let last: { r: LgResult; inp: Inputs; key: string; limit: PitLimit | null; src: Deposit } | null = null;
let shells: ShellResult | null = null;
/** bench design surface of the chosen final pit shell (cached per shells run and shell index) */
let pbAuto: { pb: PushbackResult; msg: object; a?: AutoDesign } | null = null;
let finalAuto: { shells: ShellResult; idx: number; a: AutoDesign; msg: object } | null = null;
let shellsKey = '';
let unc: { ctx: UncContext; key: string; inp: Inputs } | null = null;
/** The uncertainty choice and price paths of the Uncertainty run, laid over other inputs (risk check, SIP). */
const uncOver = (i: Inputs): Inputs => (unc ? { ...i, uncSource: unc.inp.uncSource, uncSeed: unc.inp.uncSeed, priceStart: unc.inp.priceStart, priceMean: unc.inp.priceMean, priceSigma: unc.inp.priceSigma, priceHalfLife: unc.inp.priceHalfLife } : i);
/** last optimiser run (schedules with their unit fractions), for the risk check */
let lastOpt: { rule: ScheduleResult; opt: ScheduleResult; plan: number; inp: Inputs; key: string } | null = null;
let auto: AutoDesign | null = null;
let pb: PushbackResult | null = null;
let pbRf = 1;
const shKey = (inp: Inputs, limit: PitLimit | null) => lgKey(inp, limit) + JSON.stringify(SHELL_KEYS.map((k) => inp[k]));

/** Progress to the page: text, share done (0..1) within the current stage range, and for a solve with a time limit the
 *  share it will reach when the limit is used up (the page moves the bar with the clock in between). */
let pLo = 0, pHi = 1;
function prog(text: string, frac?: number, limitS?: number, to?: number) {
  const at = (f: number) => pLo + (pHi - pLo) * Math.min(1, Math.max(0, f));
  postMessage({ type: 'progress', text, frac: frac === undefined ? null : at(frac), to: to === undefined ? null : at(to), limitS: limitS ?? null });
}
/** Run fn with its progress mapped into [lo, hi] of the current range. */
function stage<T>(lo: number, hi: number, fn: () => T): T {
  const a = pLo, b = pHi;
  pLo = a + (b - a) * lo; pHi = a + (b - a) * hi;
  try { return fn(); } finally { pLo = a; pHi = b; }
}

function lgRun(m: { model?: SiteModel; inp: Inputs; limit?: PitLimit | null }) {
  const model = m.model as SiteModel | undefined;
  if (model && (!dep || depName !== model.name)) {
    dep = depositFromSite(model);
    depName = model.name;
  }
  if (!dep) throw new Error('No site model loaded.');
  const inp = m.inp as Inputs;
  // the same inputs on the same site give the same block model: keep the shells, pushbacks and uncertainty that
  // depend on it (pressing Run again on the LG tab used to drop the pushbacks the Schedule tab needs)
  const key = lgKey(inp, m.limit ?? null);
  const same = !!last && last.key === key && last.src === dep;
  last = null;
  auto = null;
  const r = runLg(dep, inp, prog, m.limit ?? null);
  last = { r, inp, key, limit: m.limit ?? null, src: dep };
  if (!same) {
    shells = null;
    unc = null;
    pb = null;
    lastOpt = null;
  }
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

/** Bench design from the last LG pit (posted separately: the LG result shows first). */
function runAuto() {
  if (!last || !dep) return;
  postMessage({ type: 'autoBusy' });
  auto = autoDesign(last.r, last.inp, dep, 5, last.limit);
  const { grid, z, kind, stats, lgFine, area, bottomClean, times } = auto;
  const zc = z.slice(), kc = kind.slice();
  postMessage({ type: 'auto', res: { grid, z: zc, kind: kc, stats, lgFine, area, bottomClean, times } }, { transfer: [zc.buffer, kc.buffer] });
}

/** Bench design surface along a section (same orientation and units as SectionData positions). */
/** Bench design surface of the final pit shell: the same rules as the LG bench design, from that shell's column floors. */
function finalSurface(rf: number): AutoDesign | null {
  if (!last || !dep || !shells || !(rf > 0)) return null;
  const idx = shells.rfs.findIndex((x) => Math.abs(x - Math.min(1, rf)) < 1e-6);
  if (idx < 0) return null;
  if (finalAuto && finalAuto.shells === shells && finalAuto.idx === idx) { postMessage(finalAuto.msg); return finalAuto.a; }
  const { r } = last;
  const g = r.dep.grid;
  const floor = new Float64Array(g.nx * g.ny).fill(NaN);
  const sOf = shells.shellOf;
  for (let b = 0; b < r.bm.n; b++) {
    if (sOf[b] > idx) continue;
    const c = r.bm.col[b], z = r.bm.zBase + r.bm.k[b] * r.bm.bh;
    if (!(floor[c] <= z)) floor[c] = z;
  }
  const a = autoDesign({ ...r, lgFloor: floor }, last.inp, dep, 5, last.limit);
  // final pit (shell blocks) vs the design pit shell, like the LG page table
  const pk = plantDistance(r.dep, last.inp);
  const pit = emptyStats(), both = emptyStats(), fOnly = emptyStats(), dOnly = emptyStats();
  const val = new Float64Array(r.bm.n), cl = new Float64Array(r.bm.n);
  const fBlocks: number[] = [], dBlocks: number[] = [];
  for (let b = 0; b < r.bm.n; b++) {
    const f = sOf[b] <= idx, d = !!r.inDesign[b];
    if (!f && !d) continue;
    const v = blockValue(r.bm, b, r.dep, last.inp, pk);
    val[b] = v.value; cl[b] = v.cleanT;
    if (f) { add(pit, v); fBlocks.push(b); }
    if (d) dBlocks.push(b);
    add(f && d ? both : f ? fOnly : dOnly, v);
  }
  // NPV of each pit on the clean coal clock, minus the discounted fixed cost (as on the shells table):
  // best case = shell by shell (design blocks in no shell last), worst case = bench by bench
  const inp = last.inp, capT = Math.max(1e-9, inp.plantCapacity * 1e6), F = inp.fixedCost * 1e6;
  const npvOf = (blocks: number[]) => {
    const byBench = blocks.slice().sort((a, b) => r.bm.k[b] - r.bm.k[a] || r.bm.col[a] - r.bm.col[b]);
    const byShell = byBench.slice().sort((a, b) => sOf[a] - sOf[b]);
    let c = 0;
    for (const b of blocks) c += cl[b];
    const fx = fixedCostPv(F, c / capT, inp.discountRate);
    return { best: orderNpv(byShell, val, cl, capT, inp.discountRate).npv - fx, worst: orderNpv(byBench, val, cl, capT, inp.discountRate).npv - fx };
  };
  const npv = { pit: npvOf(fBlocks), design: dBlocks.length ? npvOf(dBlocks) : null };
  const msg = { type: 'finalCompare', rf: shells.rfs[idx], npv, rows: { pit: finish(pit), design: r.design ?? null, both: finish(both), finalOnly: finish(fOnly), designOnly: finish(dOnly), surface: a.stats, sameTally: a.lgFine, area: a.area } };
  finalAuto = { shells, idx, a, msg };
  postMessage(msg);
  return a;
}

/** Bench design surface of the pushbacks' final pit and its overlap with the design pit shell (Pushbacks tab 3D). */
function pbCompare() {
  if (!last || !dep || !pb || !pb.plans.length) { postMessage({ type: 'pbCompare', none: true }); return; }
  if (pbAuto && pbAuto.pb === pb) { postMessage(pbAuto.msg); return; }
  const { r, inp } = last;
  const g = r.dep.grid, ncol = g.nx * g.ny;
  const ph = pb.plans[0].phaseOf; // every plan covers the same final pit
  const floor = new Float64Array(ncol).fill(NaN);
  const colF = new Uint8Array(ncol), colD = new Uint8Array(ncol);
  const pk = plantDistance(r.dep, inp);
  const fin = emptyStats(), both = emptyStats(), fOnly = emptyStats(), dOnly = emptyStats();
  for (let b = 0; b < r.bm.n; b++) {
    const f = ph[b] !== 255, d = !!r.inDesign[b];
    if (!f && !d) continue;
    const c = r.bm.col[b];
    if (f) { colF[c] = 1; const z = r.bm.zBase + r.bm.k[b] * r.bm.bh; if (!(floor[c] <= z)) floor[c] = z; }
    if (d) colD[c] = 1;
    const v = blockValue(r.bm, b, r.dep, inp, pk);
    if (f) add(fin, v);
    add(f && d ? both : f ? fOnly : dOnly, v);
  }
  // plan area: block columns dug by each pit
  const area = { both: 0, finalOnly: 0, designOnly: 0 };
  const ca = g.dx * g.dx;
  for (let c = 0; c < ncol; c++) {
    if (colF[c] && colD[c]) area.both += ca; else if (colF[c]) area.finalOnly += ca; else if (colD[c]) area.designOnly += ca;
  }
  const a = autoDesign({ ...r, lgFloor: floor }, inp, dep, 5, last.limit);
  const z = a.z.slice(), kind = a.kind.slice();
  const msg = {
    type: 'pbCompare', rf: Math.min(1, pbRf),
    rows: { pit: finish(fin), design: r.design ?? null, both: finish(both), finalOnly: finish(fOnly), designOnly: finish(dOnly), surface: a.stats },
    area, surf: { grid: a.grid, z, kind },
  };
  pbAuto = { pb, msg, a };
  postMessage(msg);
}

function autoSection(axis: 'ew' | 'ns', index: number, src: AutoDesign | null = auto): { u: Float32Array; z: Float32Array; kind: Uint8Array } | undefined {
  const auto = src;
  if (!auto || !last || !auto.grid.nx) return undefined;
  const g = last.r.dep.grid, f = auto.grid;
  const sub = Math.round(g.dx / f.dx);
  const ci0 = Math.round((f.x0 - g.x0) / g.dx), cj0 = Math.round((f.y0 - g.y0) / g.dx);
  if (axis === 'ew') {
    const fj = (index - cj0) * sub + Math.floor(sub / 2);
    if (fj < 0 || fj >= f.ny) return undefined;
    const u = new Float32Array(f.nx), z = new Float32Array(f.nx), kind = new Uint8Array(f.nx);
    for (let fi = 0; fi < f.nx; fi++) { u[fi] = ci0 + (fi + 0.5) / sub; z[fi] = auto.z[fj * f.nx + fi]; kind[fi] = auto.kind[fj * f.nx + fi]; }
    return { u, z, kind };
  }
  const fi = (index - ci0) * sub + Math.floor(sub / 2);
  if (fi < 0 || fi >= f.nx) return undefined;
  const u = new Float32Array(f.ny), z = new Float32Array(f.ny), kind = new Uint8Array(f.ny);
  for (let q = 0; q < f.ny; q++) {
    const fj = f.ny - 1 - q; // north to south
    u[q] = g.ny - (cj0 + (fj + 0.5) / sub);
    z[q] = auto.z[fj * f.nx + fi];
    kind[q] = auto.kind[fj * f.nx + fi];
  }
  return { u, z, kind };
}

/** Data for the printed report that only the worker holds: final pit vs design, a W–E section through the pit and the rule schedule. */
function reportData(planIdx: number, schedInp: Partial<Inputs>, finalRf: number) {
  if (!last) return null;
  const { r } = last;
  const g = r.dep.grid, ncol = g.nx * g.ny, bm = r.bm;
  const plan = pb?.plans[planIdx] ?? null;
  if (pb && (!pbAuto || pbAuto.pb !== pb)) pbCompare();
  const cmp = pb && pbAuto && pbAuto.pb === pb ? pbAuto : null;
  // the chosen final pit as a nested shell (Shells tab) and its bench design
  const fi = shells ? shells.rfs.findIndex((x) => Math.abs(x - Math.min(1, finalRf || 1)) < 1e-6) : -1;
  const shFloor = new Float64Array(ncol).fill(NaN);
  if (shells && fi >= 0) for (let b = 0; b < bm.n; b++) if (shells.shellOf[b] <= fi) { const c = bm.col[b], z = bm.zBase + bm.k[b] * bm.bh; if (!(shFloor[c] <= z)) shFloor[c] = z; }
  const shBench = finalAuto && finalAuto.shells === shells && finalAuto.idx === fi ? finalAuto.a : cmp?.a ?? null;
  // the pushbacks' final pit floor per column
  const pbFloor = new Float64Array(ncol).fill(NaN);
  if (plan) for (let b = 0; b < bm.n; b++) if (plan.phaseOf[b] !== 255) { const c = bm.col[b], z = bm.zBase + bm.k[b] * bm.bh; if (!(pbFloor[c] <= z)) pbFloor[c] = z; }
  const finOf = (c: number) => (plan ? pbFloor[c] : fi >= 0 ? shFloor[c] : r.lgFloor[c]);
  // sections: the W–E row and the N–S column with the most final pit columns
  let bestR = -1, row = (g.ny / 2) | 0, bestC = -1, colI = (g.nx / 2) | 0;
  for (let j = 0; j < g.ny; j++) { let n = 0; for (let i = 0; i < g.nx; i++) if (!Number.isNaN(finOf(j * g.nx + i))) n++; if (n > bestR) { bestR = n; row = j; } }
  for (let i = 0; i < g.nx; i++) { let n = 0; for (let j = 0; j < g.ny; j++) if (!Number.isNaN(finOf(j * g.nx + i))) n++; if (n > bestC) { bestC = n; colI = i; } }
  const sec = (axis: 'ew' | 'ns', index: number) => {
    const n = axis === 'ew' ? g.nx : g.ny;
    const colAt = (q: number) => (axis === 'ew' ? index * g.nx + q : (g.ny - 1 - q) * g.nx + index);
    const posOf = new Int32Array(ncol).fill(-1);
    for (let q = 0; q < n; q++) posOf[colAt(q)] = q;
    const pick = (a: ArrayLike<number> | null | undefined) => Float32Array.from({ length: n }, (_, q) => (a ? a[colAt(q)] : NaN));
    const bq: number[] = [], bk: number[] = [], bp: number[] = [];
    if (plan) for (let b = 0; b < bm.n; b++) { const q = posOf[bm.col[b]]; if (q >= 0 && plan.phaseOf[b] !== 255) { bq.push(q); bk.push(bm.k[b]); bp.push(plan.phaseOf[b]); } }
    return {
      axis, index, n, dx: g.dx, zBase: bm.zBase, bh: bm.bh,
      topo: pick(r.dep.topo), design: pick(r.dep.pitShell), lg: pick(r.lgFloor), sh: fi >= 0 ? pick(shFloor) : null, pb: plan ? pick(pbFloor) : null,
      lgBench: autoSection(axis, index, auto) ?? null, shBench: autoSection(axis, index, shBench) ?? null, pbBench: autoSection(axis, index, cmp?.a ?? null) ?? null,
      blocks: plan ? { q: Int16Array.from(bq), k: Int16Array.from(bk), ph: Uint8Array.from(bp) } : null,
    };
  };
  // rule schedule with the Schedule tab's inputs
  let sched: ScheduleResult | null = null, viz = null;
  if (plan) {
    const s = runSchedule(r, { ...last.inp, ...schedInp }, plan.phaseOf, plan.phases.length);
    viz = schedViz(r, plan.phaseOf, s);
    const { unitCum: _c, ...rest } = s;
    sched = rest as ScheduleResult;
  }
  return { ew: sec('ew', row), ns: sec('ns', colI), shellRf: fi >= 0 ? shells!.rfs[fi] : null, cmp: cmp ? (({ rows, area, rf }) => ({ rows, area, rf }))(cmp.msg as { rows: unknown; area: unknown; rf: number }) : null, sched, viz, haveAuto: !!auto };
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  try {
    if (m.type === 'run') {
      lgRun(m);
      runAuto();
    } else if (m.type === 'auto') {
      if (last && !auto) runAuto();
    } else if (m.type === 'shells') {
      const inp = m.inp as Inputs;
      const needLg = !last || last.key !== lgKey(inp, m.limit ?? null);
      if (needLg) stage(0, 0.3, () => lgRun(m));
      shells = null;
      const sr = stage(needLg ? 0.3 : 0, 1, () => runShells(last!.r, inp, prog));
      shells = sr;
      shellsKey = shKey(inp, m.limit ?? null);
      const { shellOf: _s, ...rest } = sr;
      postMessage({ type: 'shells', res: rest });
    } else if (m.type === 'pushbacks') {
      const inp = m.inp as Inputs;
      const needLg = !last || last.key !== lgKey(inp, m.limit ?? null);
      if (needLg) stage(0, 0.25, () => lgRun(m));
      pb = null;
      lastOpt = null;
      const res = stage(needLg ? 0.25 : 0, 1, () => runPushbacks(last!.r, inp, prog));
      pb = res;
      pbRf = inp.pbFinalRf;
      postMessage({ type: 'pushbacks', res: { ...res, plans: res.plans.map(({ phaseOf: _p, ...rest }) => rest) } });
    } else if (m.type === 'unc') {
      const inp = m.inp as Inputs;
      const lim = m.limit ?? null;
      const needLg = !last || last.key !== lgKey(inp, lim);
      const needSh = needLg || !shells || shellsKey !== shKey(inp, lim);
      const a = needLg ? 0.15 : 0, b = needSh ? a + 0.35 : a;
      if (needLg) stage(0, a, () => lgRun(m));
      if (!shells || shellsKey !== shKey(inp, lim)) {
        const sr = stage(a, b, () => runShells(last!.r, inp, (text, f) => prog(`Nested shells first: ${text}`, f)));
        shells = sr;
        shellsKey = shKey(inp, lim);
        const { shellOf: _s, ...rest } = sr;
        postMessage({ type: 'shells', res: rest, quiet: true });
      }
      const u = stage(b, 1, () => runUncertainty(last!.r, shells!, inp, inp.uncMapReal, prog));
      unc = { ctx: uncContext(last!.r, inp), key: JSON.stringify(inp), inp };
      postMessage({ type: 'unc', res: u });
    } else if (m.type === 'schedule') {
      const plan = pb?.plans[m.plan as number];
      if (!last || !pb || !plan) { postMessage({ type: 'schedule', none: true, seq: m.seq }); return; }
      // block values from the LG run's inputs; the schedule inputs (ramp, cap, lag, sinking, capacity, rate, fixed cost) from this message
      const res = runSchedule(last.r, { ...last.inp, ...(m.sched as Partial<Inputs>) }, plan.phaseOf, plan.phases.length);
      const t0 = performance.now();
      const viz = schedViz(last.r, plan.phaseOf, res);
      res.times.vizMs = performance.now() - t0;
      postMessage({ type: 'schedule', res, viz, seq: m.seq });
    } else if (m.type === 'optimise') {
      const plan = pb?.plans[m.plan as number];
      if (!last || !pb || !plan) { postMessage({ type: 'optimise', none: true, seq: m.seq }); return; }
      const inp = { ...last.inp, ...(m.sched as Partial<Inputs>) };
      if (!highs) {
        const bytes = m.wasm as ArrayBuffer;
        // instantiateWasm: hand HiGHS the compiled module from the page's bytes (it would otherwise fetch highs.wasm)
        highs = (highsLoader as unknown as (o: object) => Promise<unknown>)({
          instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) => { WebAssembly.instantiate(bytes, imports).then((r) => done(r.instance)); return {}; },
        });
      }
      prog('Loading the solver');
      highs.then((h) => {
        prog(`Optimising the schedule (at most ${inp.optTime} s)`, 0, inp.optTime, 0.95);
        const rule = runSchedule(last!.r, inp, plan.phaseOf, plan.phases.length);
        const opt = runOptimise(last!.r, inp, plan.phaseOf, plan.phases.length, rule, highsSolver(h), inp.optTime);
        const viz = schedViz(last!.r, plan.phaseOf, opt.sched);
        const ruleViz = schedViz(last!.r, plan.phaseOf, rule);
        lastOpt = { rule, opt: opt.sched, plan: m.plan as number, inp, key: m.key as string };
        const strip = (s: ScheduleResult) => { const { unitCum: _c, ...rest } = s; return rest; };
        postMessage({ type: 'optimise', res: { ...opt, sched: strip(opt.sched) }, rule: strip(rule), viz, ruleViz, seq: m.seq, key: m.key });
      }).catch((err) => { highs = null; postMessage({ type: 'error', text: 'Optimiser: ' + (err instanceof Error ? err.message : String(err)) }); });
    } else if (m.type === 'schedRisk') {
      const plan = lastOpt && pb?.plans[lastOpt.plan];
      if (!unc) { postMessage({ type: 'schedRisk', none: 'Run the Uncertainty tab first (the risk check uses its realisations).' }); return; }
      if (!last || !plan || !lastOpt) { postMessage({ type: 'schedRisk', none: 'Run the optimiser first.' }); return; }
      const res = runSchedRisk(unc.ctx, uncOver(lastOpt.inp), plan.phaseOf, plan.phases.length,
        [{ name: 'Rule schedule', s: lastOpt.rule }, { name: 'Optimised', s: lastOpt.opt }], prog);
      postMessage({ type: 'schedRisk', res, key: lastOpt.key, uncKey: unc.key });
    } else if (m.type === 'sip') {
      const plan = lastOpt && pb?.plans[lastOpt.plan];
      if (!unc) { postMessage({ type: 'sip', none: 'Run the Uncertainty tab first (the stochastic schedule uses its realisations).' }); return; }
      if (!last || !plan || !lastOpt || !highs) { postMessage({ type: 'sip', none: 'Run the optimiser first.' }); return; }
      const lo = lastOpt;
      const inp = uncOver({ ...lo.inp, ...(m.sip as Partial<Inputs>) });
      highs.then((h) => {
        const ctx = unc!.ctx;
        const prep = riskPrep(last!.r, inp, plan.phaseOf, plan.phases.length);
        const n = Math.max(1, Math.round(ctx.p.n));
        const clean: Float64Array[] = [], dug: Float64Array[] = [], mult: Float64Array[] = [];
        const src = uncSource(inp), pp = priceParams(inp);
        const base = usesGeo(src) ? null : unitSums(prep, realCoal(ctx, null));
        for (let k = 0; k < n; k++) {
          prog(`Stochastic schedule: realisation ${k + 1} of ${n}`, 0.1 * k / n);
          const u = base ?? unitSums(prep, realCoal(ctx, fields(ctx, k)));
          clean.push(u.clean); dug.push(u.dug);
          if (usesPrice(src)) mult.push(priceMult(pp, ctx.p.seed, k, 400));
        }
        prog(`Stochastic schedule: solving for ${n} realisations at once (at most ${inp.sipTime} s)`, 0.1, inp.sipTime, 0.92);
        const t0 = performance.now();
        const res = runOptimise(last!.r, inp, plan.phaseOf, plan.phases.length, lo.rule, highsSolver(h), inp.sipTime, { clean, dug, riskDisc: inp.sipRiskDisc, mult: mult.length ? mult : undefined });
        const solveMs = performance.now() - t0;
        // check all three schedules on as many NEW realisations (not the ones the SIP was solved on)
        const check = runSchedRisk(ctx, inp, plan.phaseOf, plan.phases.length,
          [{ name: 'Rule schedule', s: lo.rule }, { name: 'Optimised', s: lo.opt }, { name: 'Stochastic (SIP)', s: res.sched }],
          (text, f) => stage(0.92, 1, () => prog('New realisations: ' + text, f)), n);
        const viz = schedViz(last!.r, plan.phaseOf, res.sched);
        const { unitCum: _c, ...sched } = res.sched;
        postMessage({ type: 'sip', res: { ...res, sched }, check, viz, key: lo.key, sipKey: m.key, solveMs });
      }).catch((err) => postMessage({ type: 'error', text: 'Stochastic schedule: ' + (err instanceof Error ? err.message : String(err)) }));
    } else if (m.type === 'report') {
      postMessage({ type: 'report', data: reportData(m.plan as number, m.sched as Partial<Inputs>, m.finalRf as number) });
    } else if (m.type === 'pbCompare') {
      pbCompare();
    } else if (m.type === 'uncMap') {
      if (!unc) return;
      const g = unc.ctx.r.dep.grid;
      const per = { shift: new Float32Array(g.nx * g.ny), dThk: new Float32Array(g.nx * g.ny) };
      realCoal(unc.ctx, fields(unc.ctx, m.k as number), per);
      postMessage({ type: 'uncMap', k: m.k, ...per });
    } else if (m.type === 'section') {
      if (!last) return;
      const by = m.by === 'phase' && pb ? pb.plans[m.plan as number]?.phaseOf : shells?.shellOf;
      const fin = m.by !== 'phase' && m.finalRf ? finalSurface(m.finalRf as number) : null;
      postMessage({ type: 'section', by: m.by ?? 'shell', sec: { ...section(last.r, m.axis, m.index, by), auto: autoSection(m.axis, m.index), finalSurf: fin ? autoSection(m.axis, m.index, fin) : undefined } });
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
