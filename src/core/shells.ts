import { pitCount, solveWork, splitWork, splitWithProgress } from './nestedWork';
import type { Inputs } from './types';
import { blockValue, plantDistance } from './blocks';
import { add, emptyStats, finish, solvePit, type LgResult, type PitStats } from './lg';

/** Revenue factors from min to max in equal steps (rounded so 0.3 + 14 x 0.05 is exactly 1.0). At most 250 (shellOf is a byte, 255 = no shell). */
export function revenueFactors(min: number, max: number, step: number): number[] {
  if (!(step > 0) || !(max >= min)) return [Math.max(0, min)];
  const n = Math.min(249, Math.floor((max - min) / step + 1e-9));
  return Array.from({ length: n + 1 }, (_, i) => Math.round((min + i * step) * 1e6) / 1e6);
}

export interface ShellResult {
  rfs: number[];
  /** per block: index of the smallest shell (lowest RF) that mines it, 255 = in no shell */
  shellOf: Uint8Array;
  /** per shell s: the pit at RF_s (all blocks with shellOf <= s), valued at the base price (RF 1) */
  pits: PitStats[];
  /** per shell s: blocks added by shell s alone (the increment) */
  incs: PitStats[];
  /** per shell s: discounted value (CAD) if that pit is the final pit, best case / worst case */
  best: number[];
  worst: number[];
  /** per shell s: years to mine the pit at the plant capacity */
  life: number[];
  /** per shell s: fixed costs over the life, undiscounted and discounted (CAD; already taken off best / worst) */
  fixed: number[];
  fixedPv: number[];
  /** break-even clean coal prices, USD/t (see methodology 7.7) */
  be: { shell: number[]; pit: number[]; inc: number[]; best: number[]; worst: number[] };
  /** per column: smallest shell that mines any block, 255 = none */
  planShell: Uint8Array;
  /** per column: largest shell that mines any block (the shell that set the pit floor there), 255 = none */
  planFloor: Uint8Array;
  times: { solve: number; npv: number };
  solved: number[];
  /** per shell s: year-by-year quantities and cash flow if pit s is the final pit, best / worst case order */
  yearly: { best: YearRow[][]; worst: YearRow[][] };
}

/** One year of a mining order (CAD, BCM, t). cash = revenue - all costs - fixed; dcf = cash / (1 + i)^year. */
export interface YearRow {
  year: number;
  bcm: number; wasteBcm: number; romT: number; cleanT: number;
  revenue: number; mining: number; haul: number; processing: number; selling: number; fixed: number;
  cost: number; cash: number; dcf: number;
}

/** Per-block quantities used by yearTable. */
export interface BlockArrays { bcm: Float64Array; waste: Float64Array; rom: Float64Array; clean: Float64Array; rev: Float64Array; mining: Float64Array; haul: Float64Array; proc: Float64Array; sell: Float64Array }

/**
 * Year-by-year table of a mining order, on the same clock as orderNpv (block year y = floor(t) + 1), with the fixed
 * cost F per year over the life L (last, part year pays (L - floor L) F). The sum of dcf equals orderNpv - fixedCostPv.
 */
export function yearTable(order: ArrayLike<number>, a: BlockArrays, capacityT: number, rate: number, F: number): YearRow[] {
  const rows: YearRow[] = [];
  const row = (y: number) => {
    while (rows.length < y) rows.push({ year: rows.length + 1, bcm: 0, wasteBcm: 0, romT: 0, cleanT: 0, revenue: 0, mining: 0, haul: 0, processing: 0, selling: 0, fixed: 0, cost: 0, cash: 0, dcf: 0 });
    return rows[y - 1];
  };
  let cum = 0;
  for (let q = 0; q < order.length; q++) {
    const b = order[q];
    const r = row(Math.floor((cum + a.clean[b] / 2) / capacityT) + 1);
    cum += a.clean[b];
    r.bcm += a.bcm[b]; r.wasteBcm += a.waste[b]; r.romT += a.rom[b]; r.cleanT += a.clean[b];
    r.revenue += a.rev[b]; r.mining += a.mining[b]; r.haul += a.haul[b]; r.processing += a.proc[b]; r.selling += a.sell[b];
  }
  const L = cum / capacityT;
  if (F > 0) {
    const n = Math.floor(L);
    for (let y = 1; y <= n; y++) row(y).fixed = F;
    if (L > n) row(n + 1).fixed = (L - n) * F;
  }
  for (const r of rows) {
    r.cost = r.mining + r.haul + r.processing + r.selling + r.fixed;
    r.cash = r.revenue - r.cost;
    r.dcf = r.cash / Math.pow(1 + rate, r.year);
  }
  return rows;
}

/**
 * Discounted value of a mining order. Clean coal sets the clock: a block is mined at
 * t = (clean coal mined before it + half its own) / capacity (years), and its value is discounted at the end of
 * that year, y = floor(t) + 1: value / (1 + i)^y. Waste is mined together with the coal it uncovers.
 */
export function orderNpv(order: ArrayLike<number>, value: Float64Array, clean: Float64Array, capacityT: number, rate: number, at?: (q: number, npv: number, cum: number) => void): { npv: number; cleanT: number } {
  let npv = 0, cum = 0;
  for (let q = 0; q < order.length; q++) {
    const b = order[q];
    const t = (cum + clean[b] / 2) / capacityT;
    const y = Math.floor(t) + 1;
    npv += value[b] / Math.pow(1 + rate, y);
    cum += clean[b];
    at?.(q, npv, cum);
  }
  return { npv, cleanT: cum };
}

/**
 * Present value of a fixed cost F per year over a life of L years (paid at each year end; the last, part year pays
 * its share): sum_{y=1}^{floor L} F / (1+i)^y + (L - floor L) F / (1+i)^{floor L + 1}.
 */
export function fixedCostPv(F: number, L: number, rate: number): number {
  let pv = 0;
  const n = Math.floor(L);
  for (let y = 1; y <= n; y++) pv += F / Math.pow(1 + rate, y);
  if (L > n) pv += ((L - n) * F) / Math.pow(1 + rate, n + 1);
  return pv;
}

/**
 * Nested pit shells by revenue factor (413: parametric pits, pit-by-pit graph).
 * Block value at factor RF: v_b(RF) = RF x revenue_b - (selling + processing + mining + haul)_b.
 * Pits are nested (a higher RF pit contains a lower RF pit), so a shell between two solved shells is solved on the
 * blocks between them only (divide and conquer; same answer, much smaller graphs).
 * Best case: shell 1 first, then each shell increment in turn, each top bench down. Worst case: the whole final pit
 * bench by bench, top down. Both on the clock of orderNpv, minus the fixed cost per year over the pit life.
 */
export function runShells(r: LgResult, inp: Inputs, progress?: (msg: string, frac?: number) => void): ShellResult {
  const t0 = performance.now();
  const { bm, slopes, forbidden, dep } = r;
  const rfs = revenueFactors(inp.rfMin, inp.rfMax, inp.rfStep);
  const S = rfs.length;
  const plantKm = plantDistance(dep, inp);
  const rev = new Float64Array(bm.n), cost = new Float64Array(bm.n), base = new Float64Array(bm.n), clean = new Float64Array(bm.n);
  const arr: BlockArrays = { bcm: new Float64Array(bm.n), waste: new Float64Array(bm.n), rom: new Float64Array(bm.n), clean, rev, mining: new Float64Array(bm.n), haul: new Float64Array(bm.n), proc: new Float64Array(bm.n), sell: new Float64Array(bm.n) };
  for (let b = 0; b < bm.n; b++) {
    const v = blockValue(bm, b, dep, inp, plantKm);
    rev[b] = v.revenue;
    cost[b] = v.revenue - v.value;
    base[b] = v.value;
    clean[b] = v.cleanT;
    arr.bcm[b] = v.bcm; arr.waste[b] = v.wasteBcm; arr.rom[b] = v.romT;
    arr.mining[b] = v.miningCost; arr.haul[b] = v.coalHaulCost + v.wasteHaulCost; arr.proc[b] = v.processingCost; arr.sell[b] = v.sellingCost;
  }
  const shellOf = new Uint8Array(bm.n).fill(255);
  const solved = new Array(S).fill(0);
  const pitAt: (Uint8Array | undefined)[] = new Array(S);
  let done = 0;
  const cnt = new Float64Array(S);
  const solveAt = (s: number, within?: Uint8Array, fixed?: Uint8Array, frac = 0) => {
    progress?.(`Shell ${++done} of ${S} (RF ${rfs[s]})`, 0.92 * frac);
    const val = new Float64Array(rev.length);
    for (let b = 0, f = rfs[s]; b < val.length; b++) val[b] = f * rev[b] - cost[b];
    const sol = solvePit(bm, slopes, val, forbidden, within, fixed);
    solved[s] = sol.N;
    pitAt[s] = sol.inPit;
    cnt[s] = pitCount(sol.inPit);
  };
  // largest and smallest first, then divide and conquer: a shell between two solved shells only needs the blocks
  // between them (the smaller pit is mined anyway, the larger one bounds it), so each level of the split costs about
  // one solve of the whole pit, not one per shell.
  // progress by expected work (the first two solves are the biggest); the LG pit size stands in until they are known
  const guess = pitCount(r.inLg);
  const tot = 2 * solveWork(guess) + splitWork(guess, S - 1);
  solveAt(S - 1, undefined, undefined, 0);
  if (S > 1) solveAt(0, pitAt[S - 1], undefined, solveWork(guess) / tot);
  splitWithProgress(0, S - 1, (2 * solveWork(guess)) / tot, 1, (k) => cnt[k], (mid, lo, hi, f) => solveAt(mid, pitAt[hi], pitAt[lo], f));
  for (let s = S - 1; s >= 0; s--) {
    const p = pitAt[s]!;
    for (let b = 0; b < bm.n; b++) if (p[b]) shellOf[b] = s;
  }
  const t1 = performance.now();
  progress?.('Pit-by-pit values', 0.92);

  // stats per increment and per pit (valued at the base price)
  const incs = Array.from({ length: S }, emptyStats);
  for (let b = 0; b < bm.n; b++) {
    const s = shellOf[b];
    if (s === 255) continue;
    add(incs[s], blockValue(bm, b, dep, inp, plantKm));
  }
  const pits: PitStats[] = [];
  let acc = emptyStats();
  for (let s = 0; s < S; s++) {
    const n = { ...acc };
    const i = incs[s];
    n.blocks += i.blocks; n.bcm += i.bcm; n.wasteBcm += i.wasteBcm; n.minedCoalBcm += i.minedCoalBcm;
    n.coalT += i.coalT; n.romT += i.romT; n.cleanT += i.cleanT; n.value += i.value;
    pits.push(finish(n));
    acc = n;
    finish(i);
  }

  // mining orders: every shell block, top bench first (then by column)
  const all: number[] = [];
  for (let b = 0; b < bm.n; b++) if (shellOf[b] !== 255) all.push(b);
  const byBench = all.slice().sort((a, b) => bm.k[b] - bm.k[a] || bm.col[a] - bm.col[b]);
  const byShell = byBench.slice().sort((a, b) => shellOf[a] - shellOf[b]); // stable: keeps top-down within a shell
  const capT = Math.max(1e-9, inp.plantCapacity * 1e6);
  const best = new Array(S).fill(0);
  // revenue per USD of price (clean t x FX) and cost per block, for the break-even prices
  const unitRev = Float64Array.from(clean, (c) => c * inp.fx);
  // best case for pit s = the order by shell, stopped after shell s: a prefix of byShell
  const atShellEnd = (into: number[]) => (q: number, npv: number) => {
    const s = shellOf[byShell[q]];
    const next = q + 1 < byShell.length ? shellOf[byShell[q + 1]] : 255;
    if (next !== s) for (let t = s; t < (next === 255 ? S : next); t++) into[t] = npv;
  };
  orderNpv(byShell, base, clean, capT, inp.discountRate, atShellEnd(best));
  const bestRevPv = new Array(S).fill(0), bestCostPv = new Array(S).fill(0);
  orderNpv(byShell, unitRev, clean, capT, inp.discountRate, atShellEnd(bestRevPv));
  orderNpv(byShell, cost, clean, capT, inp.discountRate, atShellEnd(bestCostPv));
  const worstRevPv = new Array(S).fill(0), worstCostPv = new Array(S).fill(0);
  const worst = new Array(S).fill(0);
  const life = new Array(S).fill(0);
  const F = inp.fixedCost * 1e6;
  const yearly: ShellResult['yearly'] = { best: [], worst: [] };
  for (let s = 0; s < S; s++) {
    const order = byBench.filter((b) => shellOf[b] <= s);
    yearly.worst.push(yearTable(order, arr, capT, inp.discountRate, F));
    yearly.best.push(yearTable(byShell.filter((b) => shellOf[b] <= s), arr, capT, inp.discountRate, F));
    const w = orderNpv(order, base, clean, capT, inp.discountRate);
    worst[s] = w.npv;
    worstRevPv[s] = orderNpv(order, unitRev, clean, capT, inp.discountRate).npv;
    worstCostPv[s] = orderNpv(order, cost, clean, capT, inp.discountRate).npv;
    life[s] = w.cleanT / capT;
  }
  const fixed = life.map((L) => F * L);
  const fixedPv = life.map((L) => fixedCostPv(F, L, inp.discountRate));
  for (let s = 0; s < S; s++) {
    best[s] -= fixedPv[s];
    worst[s] -= fixedPv[s];
  }
  // break-even prices (USD / clean t): cost / (clean t x FX), undiscounted or discounted on the same clock
  const div = (a: number, b: number) => (b > 0 ? a / b : NaN);
  const incCost = new Array(S).fill(0);
  for (const b of all) incCost[shellOf[b]] += cost[b];
  let cumCost = 0;
  const be = {
    shell: rfs.map((rf) => rf * inp.priceUsd),
    pit: incCost.map((c, s) => { cumCost += c; return div(cumCost + fixed[s], pits[s].cleanT * inp.fx); }),
    inc: incCost.map((c, s) => div(c, incs[s].cleanT * inp.fx)),
    best: rfs.map((_, s) => div(bestCostPv[s] + fixedPv[s], bestRevPv[s])),
    worst: rfs.map((_, s) => div(worstCostPv[s] + fixedPv[s], worstRevPv[s])),
  };
  const g = dep.grid;
  const planShell = new Uint8Array(g.nx * g.ny).fill(255);
  const planFloor = new Uint8Array(g.nx * g.ny).fill(255);
  for (const b of all) {
    const c = bm.col[b];
    if (shellOf[b] < planShell[c]) planShell[c] = shellOf[b];
    if (planFloor[c] === 255 || shellOf[b] > planFloor[c]) planFloor[c] = shellOf[b];
  }
  return { rfs, shellOf, pits, incs, best, worst, life, fixed, fixedPv, be, planShell, planFloor, solved, yearly, times: { solve: t1 - t0, npv: performance.now() - t1 } };
}
