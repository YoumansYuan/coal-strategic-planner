import { blockValue, plantDistance } from './blocks';
import type { Inputs } from './types';
import type { LgResult } from './lg';
import type { ScheduleResult } from './schedule';
import { phaseUnits } from './schedule';
import { fields, pct, realCoal, type UncContext } from './stochastic';
import { priceMult, priceParams, uncSource, usesGeo, usesPrice, type UncSource } from './price';

/**
 * Risk check of a fixed schedule (413 "risk analysis of a traditional design"): the digging of each year is kept
 * (fraction of each phase-bench unit mined by the end of each year, `unitCum`); only the coal in the blocks changes
 * with the seam realisation. Each realisation is replayed through the same ROM stockpile and plant rule as the
 * schedule (plant takes min(target, stockpile)), giving coal to the plant, shortfall and NPV per realisation.
 *
 * Block cash parts are linear in the block's coal BCM c:  dug cost = a0 + a1 c (mining + haul, paid the year it is
 * dug),  clean t = kc c,  plant value = n x clean t (revenue - processing - selling per clean t, the same for every
 * block), so a realisation only re-adds per-unit sums.
 */

export interface RiskPrep {
  /** flat unit index per block (-1 = not in the final pit) */
  unitOf: Int32Array;
  nU: number;
  /** flat index of phase p, unit k */
  id: number[][];
  a0: Float64Array; a1: Float64Array; kc: number; net: number;
}

export function riskPrep(r: LgResult, inp: Inputs, phaseOf: Uint8Array, nP: number): RiskPrep {
  const { bm, dep } = r;
  const units = phaseUnits(r, inp, phaseOf, nP);
  const id: number[][] = [];
  const pos: Map<number, number>[] = [];
  let nU = 0;
  units.forEach((us, p) => {
    id[p] = [];
    pos[p] = new Map();
    us.forEach((u, k) => { id[p][k] = nU; pos[p].set(u.e, nU); nU++; });
  });
  const km = plantDistance(dep, inp);
  const zero = { ...bm, coalBcm: new Float64Array(bm.n) };
  const one = { ...bm, coalBcm: new Float64Array(bm.n).fill(1) };
  const unitOf = new Int32Array(bm.n).fill(-1);
  const a0 = new Float64Array(bm.n), a1 = new Float64Array(bm.n);
  let kc = 0, net = 0;
  for (let b = 0; b < bm.n; b++) {
    const p = phaseOf[b];
    if (p === 255) continue;
    unitOf[b] = pos[p].get(bm.k[b]) ?? -1;
    const v0 = blockValue(zero, b, dep, inp, km), v1 = blockValue(one, b, dep, inp, km);
    const dug0 = v0.miningCost + v0.coalHaulCost + v0.wasteHaulCost, dug1 = v1.miningCost + v1.coalHaulCost + v1.wasteHaulCost;
    a0[b] = dug0; a1[b] = dug1 - dug0;
    if (!kc && v1.cleanT > 0) { kc = v1.cleanT; net = (v1.revenue - v1.processingCost - v1.sellingCost) / v1.cleanT; }
  }
  return { unitOf, nU, id, a0, a1, kc, net };
}

export interface Replay {
  npv: number; minedClean: number; shortfall: number; shortYears: number; peakStock: number;
  /** clean t to the plant per year, and whether the year was short (mining still going) */
  feed: number[]; short: boolean[];
}

/**
 * Replay a fixed schedule on one block coal array. `cum[u][y-1]` = fraction of flat unit u mined by the end of year y.
 * Targets after the schedule's last year repeat its last target.
 */
/** Clean t and mining + haul cost of each flat unit for one block coal array. */
export function unitSums(prep: RiskPrep, coal: ArrayLike<number>): { clean: Float64Array; dug: Float64Array } {
  const { unitOf, nU, a0, a1, kc } = prep;
  const clean = new Float64Array(nU), dug = new Float64Array(nU);
  for (let b = 0; b < unitOf.length; b++) {
    const u = unitOf[b];
    if (u < 0) continue;
    clean[u] += coal[b] * kc;
    dug[u] += a0[b] + coal[b] * a1[b];
  }
  return { clean, dug };
}

/**
 * `price`: revenue multipliers by year (index y-1, P_y / base price) and the revenue per clean t at the base price;
 * the coal fed in year y is then worth net + (r_y - 1) x revenue per clean t.
 */
export function replay(prep: RiskPrep, coal: Float64Array, cum: number[][], targets: number[], rate: number, F: number, price?: { mult: Float64Array; revT: number }): Replay {
  const { nU, net } = prep;
  const { clean: cleanU, dug: dugU } = unitSums(prep, coal);
  let lastY = 0; // last year any unit is still being mined
  for (const c of cum) for (let y = 0; y < c.length; y++) if (c[y] - (y ? c[y - 1] : 0) > 1e-9) lastY = Math.max(lastY, y + 1);
  const at = (c: number[], y: number) => (y <= 0 ? 0 : c[Math.min(y, c.length) - 1] ?? 0);
  let stock = 0, npv = 0, minedClean = 0, shortfall = 0, shortYears = 0, peakStock = 0;
  const feed: number[] = [], short: boolean[] = [];
  for (let y = 1; y <= 400; y++) {
    if (y > lastY && stock <= 1e-6) break;
    let mined = 0, dug = 0;
    if (y <= lastY) for (let u = 0; u < nU; u++) {
      const g = at(cum[u], y) - at(cum[u], y - 1);
      if (g > 1e-12) { mined += g * cleanU[u]; dug += g * dugU[u]; }
    }
    const T = targets.length ? targets[Math.min(y, targets.length) - 1] : 0;
    stock += mined;
    minedClean += mined;
    const take = Math.min(T, stock);
    stock -= take;
    const going = y < lastY;
    const isShort = going && take < T - 1e-3 * Math.max(1, T);
    if (isShort) { shortfall += T - take; shortYears++; }
    feed.push(take); short.push(isShort);
    peakStock = Math.max(peakStock, stock);
    const nt = price ? net + (price.mult[Math.min(y, price.mult.length) - 1] - 1) * price.revT : net;
    npv += (take * nt - dug - F) / Math.pow(1 + rate, y);
  }
  return { npv, minedClean, shortfall, shortYears, peakStock, feed, short };
}

/** Flat cum table of a schedule (unitCum is [phase][unit][year]). */
export function flatCum(prep: RiskPrep, s: ScheduleResult): number[][] {
  const out: number[][] = Array.from({ length: prep.nU }, () => []);
  s.unitCum?.forEach((us, p) => us.forEach((c, k) => { const i = prep.id[p]?.[k]; if (i !== undefined) out[i] = c; }));
  return out;
}

export interface SchedRiskOne {
  name: string;
  /** the schedule's own NPV / shortfall, and the same schedule replayed on the base model (should match) */
  own: { npv: number; shortfall: number };
  base: Replay;
  npv: number[]; minedClean: number[]; shortfall: number[]; shortYears: number[]; peakStock: number[];
  /** per year: P10 / P50 / P90 of clean t to the plant, base feed, target, realisations short */
  years: { year: number; target: number; base: number; p10: number; p50: number; p90: number; shortN: number }[];
}

/** `offset`: first realisation used (0 = the Uncertainty tab's; n = as many new ones) */
export interface SchedRiskResult { n: number; offset: number; source: UncSource; scheds: SchedRiskOne[]; ms: number }

export function runSchedRisk(
  ctx: UncContext, inp: Inputs, phaseOf: Uint8Array, nP: number,
  scheds: { name: string; s: ScheduleResult }[], progress?: (msg: string, frac?: number) => void, offset = 0,
): SchedRiskResult {
  const t0 = performance.now();
  const prep = riskPrep(ctx.r, inp, phaseOf, nP);
  const n = Math.max(1, Math.round(ctx.p.n));
  const cums = scheds.map((x) => flatCum(prep, x.s));
  const tg = scheds.map((x) => x.s.years.map((y) => y.target));
  const F = inp.fixedCost * 1e6;
  const src = uncSource(inp), pp = priceParams(inp), revT = inp.priceUsd * inp.fx;
  const run = (coal: Float64Array, price?: { mult: Float64Array; revT: number }) => scheds.map((_, i) => replay(prep, coal, cums[i], tg[i], inp.discountRate, F, price));
  const baseCoal = realCoal(ctx, null);
  const base = run(baseCoal);
  const reals: Replay[][] = [];
  for (let k = 0; k < n; k++) {
    progress?.(`Schedule risk: realisation ${k + 1} of ${n}`, k / n);
    const coal = usesGeo(src) ? realCoal(ctx, fields(ctx, k + offset)) : baseCoal;
    reals.push(run(coal, usesPrice(src) ? { mult: priceMult(pp, ctx.p.seed, k + offset, 400), revT } : undefined));
  }
  const out = scheds.map((x, i) => {
    const rs = reals.map((rr) => rr[i]);
    const H = Math.max(base[i].feed.length, ...rs.map((r) => r.feed.length));
    const years = Array.from({ length: H }, (_, y) => {
      const v = rs.map((r) => r.feed[y] ?? 0);
      return {
        year: y + 1, target: tg[i][Math.min(y + 1, tg[i].length) - 1] ?? 0, base: base[i].feed[y] ?? 0,
        p10: pct(v, 10), p50: pct(v, 50), p90: pct(v, 90), shortN: rs.filter((r) => r.short[y]).length,
      };
    });
    return {
      name: x.name, own: { npv: x.s.npv, shortfall: x.s.shortfall }, base: base[i],
      npv: rs.map((r) => r.npv), minedClean: rs.map((r) => r.minedClean), shortfall: rs.map((r) => r.shortfall),
      shortYears: rs.map((r) => r.shortYears), peakStock: rs.map((r) => r.peakStock), years,
    };
  });
  return { n, offset, source: src, scheds: out, ms: performance.now() - t0 };
}
