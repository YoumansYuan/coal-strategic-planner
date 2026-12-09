import type { BlockModel, Deposit, Settings } from './types';
import type { BlockContent } from './content';
import { computeContent, recomputeCoal } from './content';
import { forEachArc, slopePattern } from './precedence';
import { perturbDeposit, priceReversion } from './stochastic';
import { replayPlan, type MinePlan } from './schedule';
import { cashFlow, toYears } from './economics';
import { Rng } from './rng';
import type { RunResult } from './pipeline';

/**
 * COSMO-style stochastic schedule optimisation (Goodfellow & Dimitrakopoulos 2016; Ramazan & Dimitrakopoulos 2013),
 * simplified to one pit, one plant and one ROM stockpile.
 *
 *   max  1/|S| sum_s sum_t [ (CF_{t,s} - F_t) / (1+r)^t  -  sum_k c_k d_{k,t,s} / (1+g)^t ]
 * (F_t = fixed site cost in every active year; penalties are discounted by the geological rate g only, as in Ramazan &
 * Dimitrakopoulos.)
 *
 * Decision (scenario-independent): the year each panel is mined, or "not mined".
 * Scenario-dependent: panel tonnes and quality, stockpile, plant feed, cash flow and deviations d from targets.
 * Hard constraints: slope precedence between panels (kept by every move), reserve (each panel once).
 * Soft constraints (penalised): coal target, BCM min/max, blend tolerance.
 * Solved by simulated annealing; every move keeps the slopes feasible.
 */

export interface PanelModel {
  n: number;
  blocks: Int32Array[]; // blocks of each panel
  phase: Int16Array;
  bench: Int16Array;
  needs: Int32Array[]; // panels that must be mined no later than this one
  needed: Int32Array[]; // panels that need this one
  topo: Int32Array; // topological order, top benches first
}

/** Group blocks of the largest shell into panels = phase x bench x square plan tile, and derive panel precedence. */
export function buildPanels(bm: BlockModel, res: RunResult, st: Settings): PanelModel {
  const g = bm.grid;
  const tile = Math.max(1, Math.round(st.panelSize / g.dx));
  const nPh = res.phases.cuts.length;
  const panelOf = new Int32Array(bm.n).fill(-1);
  const key = new Map<string, number>();
  const blocks: number[][] = [];
  const phase: number[] = [];
  const bench: number[] = [];
  for (let b = 0; b < bm.n; b++) {
    if (res.shells.shellOf[b] === 255) continue;
    const p = res.phases.phaseOf[b] >= 0 ? res.phases.phaseOf[b] : nPh; // nPh = expansion beyond the RF 1 pit
    const c = bm.col[b];
    const i = c % g.nx;
    const j = (c - i) / g.nx;
    const k = `${p}|${bm.k[b]}|${Math.floor(i / tile)}|${Math.floor(j / tile)}`;
    let id = key.get(k);
    if (id === undefined) {
      id = blocks.length;
      key.set(k, id);
      blocks.push([]);
      phase.push(p);
      bench.push(bm.k[b]);
    }
    blocks[id].push(b);
    panelOf[b] = id;
  }
  const n = blocks.length;
  const needSets: Set<number>[] = Array.from({ length: n }, () => new Set());
  forEachArc(bm, slopePattern(st, g.dx), (b, u) => {
    if (u < 0) return;
    const pb = panelOf[b];
    const pu = panelOf[u];
    if (pb < 0 || pu < 0 || pb === pu) return;
    needSets[pb].add(pu);
  });
  // phase order inside the same bench is not forced: the optimiser may open phases in any order the slopes allow
  const needed: number[][] = Array.from({ length: n }, () => []);
  needSets.forEach((s, a) => s.forEach((u) => needed[u].push(a)));
  const topo = Int32Array.from({ length: n }, (_, a) => a).sort((a, b) => bench[b] - bench[a]);
  return {
    n,
    blocks: blocks.map((l) => Int32Array.from(l)),
    phase: Int16Array.from(phase),
    bench: Int16Array.from(bench),
    needs: needSets.map((s) => Int32Array.from(s)),
    needed: needed.map((l) => Int32Array.from(l)),
    topo,
  };
}

/** Panel content for one scenario, flattened: D values per panel. */
interface Layout {
  G: number;
  Q: number;
  D: number;
}
// offsets: 0 bcm, 1 waste, 2 rom, 3 clean, 4 mineCost, 5.. cleanG[g], then qualG[g][q]
const O_BCM = 0, O_WASTE = 1, O_ROM = 2, O_CLEAN = 3, O_COST = 4, O_G = 5;

function aggregatePanels(pm: PanelModel, c: BlockContent, L: Layout): Float64Array {
  const out = new Float64Array(pm.n * L.D);
  for (let a = 0; a < pm.n; a++) {
    const o = a * L.D;
    for (const b of pm.blocks[a]) {
      out[o + O_BCM] += c.bcm[b];
      out[o + O_WASTE] += c.wasteBcm[b];
      out[o + O_ROM] += c.rom[b];
      out[o + O_CLEAN] += c.clean[b];
      out[o + O_COST] += c.mineCost[b];
      for (let g = 0; g < L.G; g++) {
        const cg = c.cleanG[g][b];
        if (!cg) continue;
        out[o + O_G + g] += cg;
        for (let q = 0; q < L.Q; q++) out[o + O_G + L.G + g * L.Q + q] += c.qualG[g][q][b];
      }
    }
  }
  return out;
}

export interface SaProgress {
  iter: number;
  objective: number;
  best: number;
  temperature: number;
  accepted: number;
}

export interface SaResult {
  period: Int16Array; // per panel, Y = not mined
  objective: number;
  trace: SaProgress[];
  penaltyCosts: { coal: number; bcmOver: number; bcmUnder: number; blend: number };
}

/**
 * Simulated annealing over panel periods.
 * Scenario content arrays: one Float64Array (n x D) per scenario. pricePaths optional per scenario.
 */
export function annealSchedule(
  pm: PanelModel,
  scen: Float64Array[],
  prices: (number[] | undefined)[],
  L: Layout,
  st: Settings,
  groups: string[],
  qualities: string[],
  init: Int16Array,
  progress?: (p: SaProgress) => void,
): SaResult {
  const S = scen.length;
  const Y = Math.max(1, Math.round(st.horizonYears));
  const D = L.D;
  const netPrice0 = st.price * (1 - st.royaltyPct / 100) - st.sellingCost;
  // default penalty costs, scaled by the target priority
  const pr = st.targetPriority;
  const cCoal = pr * Math.max(1, netPrice0) * 0.5; // $ per t of coal short of target
  const cOver = pr * st.miningCost * 1.5; // $ per BCM above the fleet maximum
  const cUnder = pr * st.miningCost * 0.5; // $ per BCM below the minimum (idle fleet)
  const blends = st.blend
    .map((b) => ({ g: groups.indexOf(b.group), q: qualities.indexOf(b.quality), target: b.target, tol: b.tolerance }))
    .filter((b) => b.g >= 0 && b.q >= 0);
  const cBlend = (tol: number) => (pr * Math.max(1, netPrice0) * 0.25) / Math.max(0.1, tol); // $ per (t x unit outside band)
  const target = st.coalTarget * 1e6;
  const cap = st.plantCapacity * 1e6;
  const bMax = st.bcmMax * 1e6;
  const bMin = st.bcmMin * 1e6;
  const disc = Array.from({ length: Y + 1 }, (_, t) => 1 / Math.pow(1 + st.discountRate, t + 1));
  const gdisc = Array.from({ length: Y + 1 }, (_, t) => 1 / Math.pow(1 + st.geoDiscount, t));
  const clean = st.targetBasis === 'clean';
  const fixedCost = st.fixedCost * 1e6;

  // yearly mined totals, flat [year][scenario][d] so that moving a panel is one contiguous loop over S*D values
  const SD = S * D;
  const period = Int16Array.from(init);
  const scenAll = new Float64Array(pm.n * SD); // [panel][scenario][d]
  for (let a = 0; a < pm.n; a++) for (let s = 0; s < S; s++) scenAll.set(scen[s].subarray(a * D, a * D + D), a * SD + s * D);
  const agg = new Float64Array(Y * SD);
  const apply = (a: number, t: number, sign: number) => {
    if (t >= Y) return;
    const o = a * SD;
    const od = t * SD;
    if (sign > 0) for (let k = 0; k < SD; k++) agg[od + k] += scenAll[o + k];
    else for (let k = 0; k < SD; k++) agg[od + k] -= scenAll[o + k];
  };
  for (let a = 0; a < pm.n; a++) apply(a, period[a], 1);

  // stockpile pool (well mixed), reused buffers
  const pool = new Float64Array(D);
  const stock = new Float64Array(D);
  // the mine runs continuously from year 1 to its last mining year: idle years inside the life still pay the fixed
  // cost and count as missing the BCM minimum and the coal target
  let lastActive = Y - 1;
  const findLast = () => {
    let l = -1;
    for (let t = 0; t < Y; t++) if (agg[t * SD + O_BCM] > 1) l = t;
    return l;
  };
  // Incremental evaluation: per scenario, cache the stock entering each year and the value of all earlier years.
  // A move only changes years >= t0 (the earliest old or new year of the moved panels), so only those are recomputed.
  // Trial results go to separate buffers and are copied over on accept.
  const stockC = scen.map(() => new Float64Array((Y + 1) * D));
  const valC = scen.map(() => new Float64Array(Y + 1));
  const totC = new Float64Array(S);
  const stockT = scen.map(() => new Float64Array((Y + 1) * D));
  const valT = scen.map(() => new Float64Array(Y + 1));
  const totT = new Float64Array(S);
  const lastPrice = st.price * (1 - st.royaltyPct / 100) - st.sellingCost;
  const scenValue = (s: number, t0: number, SB: Float64Array, VB: Float64Array): number => {
    const S0 = stockC[s];
    for (let d = 0; d < D; d++) stock[d] = S0[t0 * D + d];
    let v = valC[s][t0];
    const path = prices[s];
    for (let t = t0; t < Y; t++) {
      const o = t * SD + s * D;
      for (let d = 0; d < D; d++) pool[d] = stock[d] + agg[o + d];
      const minedBcm = agg[o + (st.limitBasis === 'waste' ? O_WASTE : O_BCM)];
      const minedRom = agg[o + O_ROM];
      const units = clean ? pool[O_CLEAN] : pool[O_ROM];
      const romForTarget = units > 1e-6 * pool[O_ROM] ? (target * pool[O_ROM]) / units : pool[O_ROM];
      const feed = Math.max(0, Math.min(cap, pool[O_ROM], romForTarget));
      const f = pool[O_ROM] > 0 ? feed / pool[O_ROM] : 0;
      const fedClean = pool[O_CLEAN] * f;
      const price = path ? path[t] ?? st.price : st.price;
      const np = price * (1 - st.royaltyPct / 100) - st.sellingCost;
      const reclaim = Math.max(0, feed - minedRom);
      const cf = fedClean * np - agg[o + O_COST] - feed * st.processingCost - reclaim * st.rehandleCost;
      let pen = 0;
      const fedUnits = clean ? fedClean : feed;
      // only penalise years where there is still something to mine or in stock
      const active = t <= lastActive || pool[O_ROM] > 1000;
      const fixed = active ? fixedCost : 0;
      if (active) {
        if (fedUnits < target) pen += cCoal * (target - fedUnits);
        if (minedBcm > bMax) pen += cOver * (minedBcm - bMax);
        if (minedBcm < bMin && t < lastActive) pen += cUnder * (bMin - minedBcm);
        for (const b of blends) {
          const cg = pool[O_G + b.g] * f;
          if (cg <= 0) continue;
          const qv = (pool[O_G + L.G + b.g * L.Q + b.q] * f) / cg;
          const dev = Math.abs(qv - b.target) - b.tol;
          if (dev > 0) pen += cBlend(b.tol) * dev * cg;
        }
      }
      v += (cf - fixed) * disc[t] - pen * gdisc[t];
      const on = (t + 1) * D;
      for (let d = 0; d < D; d++) SB[on + d] = stock[d] = pool[d] * (1 - f);
      VB[t + 1] = v;
    }
    // stockpile left at the end is sold in the year after (no penalty)
    return v + (stock[O_CLEAN] * lastPrice - stock[O_ROM] * (st.processingCost + st.rehandleCost)) * disc[Y];
  };
  /** full rebuild of the committed caches */
  const rebuild = (): number => {
    lastActive = findLast();
    let v = 0;
    for (let s = 0; s < S; s++) {
      stockC[s].fill(0);
      valC[s][0] = 0;
      totC[s] = scenValue(s, 0, stockC[s], valC[s]);
      v += totC[s];
    }
    return v / S;
  };
  let trialT0 = 0;
  let trialLast = lastActive;
  /** objective of the trial plan, recomputing years >= t0 only (all years if the mine life changed) */
  const trial = (t0: number): number => {
    trialLast = findLast();
    const committedLast = lastActive;
    lastActive = trialLast;
    if (trialLast !== committedLast) t0 = 0;
    t0 = Math.max(0, Math.min(Y, t0));
    trialT0 = t0;
    let v = 0;
    for (let s = 0; s < S; s++) {
      totT[s] = scenValue(s, t0, stockT[s], valT[s]);
      v += totT[s];
    }
    lastActive = committedLast;
    return v / S;
  };
  const commit = () => {
    lastActive = trialLast;
    const t0 = trialT0;
    for (let s = 0; s < S; s++) {
      stockC[s].set(stockT[s].subarray((t0 + 1) * D), (t0 + 1) * D);
      valC[s].set(valT[s].subarray(t0 + 1), t0 + 1);
      totC[s] = totT[s];
    }
  };

  // --- moves ---
  const rng = new Rng(st.seed + 99);
  const changed: number[] = []; // panel ids
  const oldP: number[] = [];
  const setP = (a: number, t: number) => {
    if (period[a] === t) return;
    changed.push(a);
    oldP.push(period[a]);
    apply(a, period[a], -1);
    apply(a, t, 1);
    period[a] = t;
  };
  const stack: number[] = [];
  /** move panel a to year t, pulling predecessors earlier or pushing successors later so slopes stay feasible */
  const move = (a: number, t: number, limit: number): boolean => {
    changed.length = 0;
    oldP.length = 0;
    if (t < period[a]) {
      stack.length = 0;
      stack.push(a);
      setP(a, t);
      while (stack.length) {
        const x = stack.pop()!;
        for (const u of pm.needs[x])
          if (period[u] > t) {
            setP(u, t);
            stack.push(u);
            if (changed.length > limit) return false;
          }
      }
    } else {
      stack.length = 0;
      stack.push(a);
      setP(a, t);
      while (stack.length) {
        const x = stack.pop()!;
        for (const w of pm.needed[x])
          if (period[w] < t) {
            setP(w, t);
            stack.push(w);
            if (changed.length > limit) return false;
          }
      }
    }
    return true;
  };
  const undo = () => {
    for (let q = changed.length - 1; q >= 0; q--) {
      const a = changed[q];
      apply(a, period[a], -1);
      apply(a, oldP[q], 1);
      period[a] = oldP[q];
    }
    changed.length = 0;
    oldP.length = 0;
  };
  /** earliest year touched by the last move */
  const moveT0 = (): number => {
    let t0 = Y;
    for (let q = 0; q < changed.length; q++) t0 = Math.min(t0, oldP[q], period[changed[q]]);
    return t0;
  };
  const randomMove = (): boolean => {
    const a = Math.floor(rng.next() * pm.n);
    const cur = period[a];
    let t: number;
    const r = rng.next();
    if (cur >= Y) t = Math.max(0, Y - 1 - Math.floor(rng.next() * 3)); // try to mine a panel left out
    else if (r < 0.05) t = Y; // drop from the plan
    else {
      const step = 1 + Math.floor(rng.next() * 2);
      t = rng.next() < 0.5 ? cur - step : cur + step;
      t = Math.max(0, Math.min(Y - 1, t));
    }
    if (t === cur) return false;
    return move(a, t, 400);
  };

  // --- annealing with an automatic temperature (COSMO uses an acceptance probability instead of raw temperatures) ---
  let f0 = rebuild();
  const worse: number[] = [];
  for (let k = 0; k < 300; k++) {
    const ok = randomMove();
    if (ok) {
      const f1 = trial(moveT0());
      if (f1 < f0) worse.push(f0 - f1);
    }
    undo();
  }
  worse.sort((x, y) => x - y);
  const med = worse.length ? worse[Math.floor(worse.length / 2)] : Math.abs(f0) * 1e-4 + 1;
  let T = med / Math.log(1 / 0.1); // median worsening accepted with probability 0.1 at the start
  const iters = Math.max(1000, Math.round(st.saIterations * 1000));
  const Tend = med * 1e-3; // at the end only tiny worsening moves pass
  const alpha = Math.pow(Tend / T, 1 / iters);
  let best = f0;
  let bestP = Int16Array.from(period);
  let accepted = 0;
  const trace: SaProgress[] = [];
  const every = Math.max(1, Math.floor(iters / 100));
  for (let it = 0; it < iters; it++) {
    if (randomMove()) {
      const f1 = trial(moveT0());
      if (f1 >= f0 || rng.next() < Math.exp((f1 - f0) / T)) {
        commit();
        f0 = f1;
        accepted++;
        if (f1 > best) {
          best = f1;
          bestP = Int16Array.from(period);
        }
        changed.length = 0;
        oldP.length = 0;
      } else undo();
    } else undo();
    T *= alpha;
    // every 5% of the run, go back to the best plan found so far (restart from the incumbent)
    if (it > 0 && it % Math.max(1, Math.floor(iters / 20)) === 0 && f0 < best) {
      for (let a = 0; a < pm.n; a++) period[a] = bestP[a];
      agg.fill(0);
      for (let a = 0; a < pm.n; a++) apply(a, period[a], 1);
      f0 = rebuild();
    }
    if (it % every === 0) {
      const p = { iter: it, objective: f0, best, temperature: T, accepted };
      trace.push(p);
      if (it % (every * 10) === 0) progress?.(p);
    }
  }
  // tail clean-up: fold sparse late years (less than half the BCM minimum) into the last full year, so the plan does not
  // keep a fleet on site for a few small panels. Slopes stay feasible because every moved panel goes to the same year.
  const yb = new Float64Array(Y + 1);
  for (let a = 0; a < pm.n; a++) if (bestP[a] < Y) yb[bestP[a]] += scen[0][a * D + O_BCM];
  let lastMain = -1;
  for (let t = 0; t < Y; t++) if (yb[t] >= 0.5 * bMin) lastMain = t;
  if (lastMain >= 0) for (let a = 0; a < pm.n; a++) if (bestP[a] > lastMain && bestP[a] < Y) bestP[a] = lastMain;
  for (let a = 0; a < pm.n; a++) period[a] = bestP[a];
  agg.fill(0);
  for (let a = 0; a < pm.n; a++) apply(a, period[a], 1);
  best = rebuild();
  return {
    period: bestP,
    objective: best,
    trace,
    penaltyCosts: { coal: cCoal, bcmOver: cOver, bcmUnder: cUnder, blend: blends.length ? cBlend(blends[0].tol) : 0 },
  };
}

/** Initial panel periods from a block plan: latest year any block of the panel is finished, then made slope-feasible. */
export function periodsFromPlan(pm: PanelModel, plan: MinePlan, Y: number): Int16Array {
  const p = new Int16Array(pm.n);
  for (let a = 0; a < pm.n; a++) {
    let t = -1;
    for (const b of pm.blocks[a]) {
      const per = plan.periodOf[b];
      if (per < 0) {
        t = Y;
        break;
      }
      t = Math.max(t, Math.floor(per / 12));
    }
    p[a] = Math.min(Y, Math.max(0, t));
  }
  // a panel can't be mined before the panels it needs: walk top benches first
  for (const a of pm.topo) for (const u of pm.needs[a]) if (p[u] > p[a]) p[a] = p[u];
  for (let pass = 0; pass < 3; pass++) for (const a of pm.topo) for (const u of pm.needs[a]) if (p[u] > p[a]) p[a] = p[u];
  return p;
}

/**
 * Turn panel years into a monthly block trace. Inside a year, panels go top bench first (and by phase), and months
 * are assigned by cumulative share of coal (70%) and BCM (30%), so the existing plant / stockpile model and charts can be reused.
 */
export function planFromPeriods(pm: PanelModel, bm: BlockModel, period: Int16Array, nPhases: number, Y: number, units: Float64Array): MinePlan {
  const tB: number[] = [];
  const tF: number[] = [];
  const tP: number[] = [];
  const periodOf = new Int32Array(bm.n).fill(-1);
  const startPeriodOf = new Int32Array(bm.n).fill(-1);
  let last = 0;
  for (let t = 0; t < Y; t++) {
    const list = [];
    for (let a = 0; a < pm.n; a++) if (period[a] === t) list.push(a);
    if (!list.length) continue;
    list.sort((a, b) => pm.bench[b] - pm.bench[a] || pm.phase[a] - pm.phase[b]);
    // months follow the cumulative share of coal (so the plant gets an even feed), blended with BCM share
    const w = (b: number) => (totU > 0 ? 0.7 * (units[b] / totU) : 0) + (totU > 0 ? 0.3 : 1) * (bm.bcm[b] / totB);
    let totB = 0;
    let totU = 0;
    for (const a of list)
      for (const b of pm.blocks[a]) {
        totB += bm.bcm[b];
        totU += units[b];
      }
    totB = Math.max(1, totB);
    let cum = 0;
    for (const a of list)
      for (const b of pm.blocks[a]) {
        const wb = w(b);
        const m = Math.min(11, Math.floor(12 * (cum + wb / 2)));
        cum += wb;
        const per = t * 12 + m;
        tB.push(b);
        tF.push(1);
        tP.push(per);
        periodOf[b] = per;
        startPeriodOf[b] = per;
        last = Math.max(last, per + 1);
      }
  }
  return {
    nPhases,
    traceBlock: Int32Array.from(tB),
    traceFrac: Float64Array.from(tF),
    tracePeriod: Int32Array.from(tP),
    periodOf,
    startPeriodOf,
    periods: [],
    minedPeriods: last,
    flags: [],
  };
}

export interface PlanEval {
  name: string;
  npv: number[]; // per test realization, after tax
  clean: number[][]; // [realization][year]
  meanNpv: number;
  p10: number;
  p50: number;
  p90: number;
  pMeet: number; // share of (realization, full year) with coal >= 98% target
  pBlend: number; // share of (realization, year, blend spec) inside tolerance
}

export interface StochasticRun {
  sa: SaResult;
  detSa: SaResult;
  plan: MinePlan; // stochastic plan
  detPlan: MinePlan; // deterministic SA plan (base model only)
  evals: PlanEval[]; // conventional, deterministic SA, stochastic SA, on independent test realizations
  vss: number; // E[NPV stochastic plan] - E[NPV deterministic SA plan], test set
  panels: number;
  arcs: number;
  timings: Record<string, number>;
}

/**
 * Full stochastic run:
 * 1. panels from the LG shells and phases of the base run,
 * 2. N training realizations (seed) -> panel contents,
 * 3. SA on the base model only (deterministic plan) and on the N realizations (stochastic plan), both starting from the
 *    conventional LG + heuristic plan,
 * 4. all three plans evaluated on N NEW realizations (seed + 1000), so the comparison is not biased by the training set.
 */
export function runStochastic(dep: Deposit, st: Settings, base: RunResult, progress?: (msg: string) => void): StochasticRun {
  const timings: Record<string, number> = {};
  let t0 = performance.now();
  const lap = (k: string) => {
    const now = performance.now();
    timings[k] = now - t0;
    t0 = now;
  };
  const Y = Math.max(1, Math.round(st.horizonYears));
  progress?.('Building panels');
  const pm = buildPanels(base.bm, base, st);
  let arcs = 0;
  for (const l of pm.needs) arcs += l.length;
  const G = base.content.groups.length;
  const Q = base.content.qualities.length;
  const L: Layout = { G, Q, D: O_G + G + G * Q };
  lap('panels');

  const rng = new Rng(st.seed);
  const scen: Float64Array[] = [];
  const prices: (number[] | undefined)[] = [];
  for (let r = 0; r < st.nReal; r++) {
    progress?.(`Training realization ${r + 1} / ${st.nReal}`);
    const { intervals, qualityFactor } = perturbDeposit(dep, st, rng);
    const { coalT, coalBcm } = recomputeCoal(dep, base.bm, st, intervals);
    const c = computeContent(dep, base.bm, st, coalT, coalBcm, qualityFactor);
    scen.push(aggregatePanels(pm, c, L));
    prices.push(st.priceModel === 'mean-reversion' ? priceReversion(st.price, st.price, st.priceKappa, st.priceSigma, Y + 2, rng) : undefined);
  }
  lap('realizations');

  const init = periodsFromPlan(pm, base.plan, Y);
  const baseScen = aggregatePanels(pm, base.content, L);
  progress?.('Annealing on the base model (deterministic)');
  const detSa = annealSchedule(pm, [baseScen], [undefined], L, st, base.content.groups, base.content.qualities, init, (p) =>
    progress?.(`Deterministic SA ${Math.round((100 * p.iter) / (st.saIterations * 1000))}%`),
  );
  lap('detSa');
  progress?.('Annealing over all realizations (stochastic)');
  const sa = annealSchedule(pm, scen, prices, L, st, base.content.groups, base.content.qualities, init, (p) =>
    progress?.(`Stochastic SA ${Math.round((100 * p.iter) / (st.saIterations * 1000))}%`),
  );
  lap('stochSa');

  const nPh = base.phases.cuts.length;
  const unitsArr = st.targetBasis === 'clean' ? base.content.clean : base.content.rom;
  const plan = planFromPeriods(pm, base.bm, sa.period, nPh, Y, unitsArr);
  const detPlan = planFromPeriods(pm, base.bm, detSa.period, nPh, Y, unitsArr);
  plan.periods = replayPlan(plan, base.content, base.phases.phaseOf, st);
  detPlan.periods = replayPlan(detPlan, base.content, base.phases.phaseOf, st);

  // independent test set
  const plans: [string, MinePlan][] = [
    ['Conventional (LG + heuristic)', base.plan],
    ['Deterministic SA', detPlan],
    ['Stochastic SA', plan],
  ];
  const npvs = plans.map(() => [] as number[]);
  const cleans = plans.map(() => [] as number[][]);
  const meet = plans.map(() => [0, 0]);
  const blendOk = plans.map(() => [0, 0]);
  const test = new Rng(st.seed + 1000);
  const target = st.coalTarget * 1e6;
  for (let r = 0; r < st.nReal; r++) {
    progress?.(`Test realization ${r + 1} / ${st.nReal}`);
    const { intervals, qualityFactor } = perturbDeposit(dep, st, test);
    const { coalT, coalBcm } = recomputeCoal(dep, base.bm, st, intervals);
    const c = computeContent(dep, base.bm, st, coalT, coalBcm, qualityFactor);
    const path = st.priceModel === 'mean-reversion' ? priceReversion(st.price, st.price, st.priceKappa, st.priceSigma, Y + 2, test) : undefined;
    plans.forEach(([, p], i) => {
      const periods = replayPlan(p, c, base.phases.phaseOf, st, path);
      const { years, summary } = cashFlow(toYears(periods), st);
      npvs[i].push(summary.npv);
      cleans[i].push(years.map((y) => (st.targetBasis === 'clean' ? y.clean : y.romFed)));
      const lastFull = Math.floor(p.minedPeriods / 12);
      for (const y of years) {
        if (y.year > lastFull) continue;
        meet[i][1]++;
        if ((st.targetBasis === 'clean' ? y.clean : y.romFed) >= 0.98 * target) meet[i][0]++;
        for (const b of st.blend) {
          const v = y.quality[b.group]?.[b.quality];
          if (v === undefined || !Number.isFinite(v)) continue;
          blendOk[i][1]++;
          if (Math.abs(v - b.target) <= b.tolerance) blendOk[i][0]++;
        }
      }
    });
  }
  lap('test');
  const pc = (v: number[], p: number) => {
    const s = v.slice().sort((a, b) => a - b);
    const x = (s.length - 1) * p;
    const lo = Math.floor(x);
    const hi = Math.ceil(x);
    return s[lo] + (s[hi] - s[lo]) * (x - lo);
  };
  const evals: PlanEval[] = plans.map(([name], i) => ({
    name,
    npv: npvs[i],
    clean: cleans[i],
    meanNpv: npvs[i].reduce((a, b) => a + b, 0) / Math.max(1, npvs[i].length),
    p10: pc(npvs[i], 0.1),
    p50: pc(npvs[i], 0.5),
    p90: pc(npvs[i], 0.9),
    pMeet: meet[i][1] ? meet[i][0] / meet[i][1] : NaN,
    pBlend: blendOk[i][1] ? blendOk[i][0] / blendOk[i][1] : NaN,
  }));
  return { sa, detSa, plan, detPlan, evals, vss: evals[2].meanNpv - evals[1].meanNpv, panels: pm.n, arcs, timings };
}
