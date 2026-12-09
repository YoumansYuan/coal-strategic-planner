import type { BlockModel, PeriodRecord, Settings } from './types';
import type { BlockContent } from './content';

/** Amounts mined (or held) in one period, split by blend group. */
export interface Agg {
  bcm: number;
  wasteBcm: number;
  rom: number;
  clean: number;
  cleanG: number[];
  qualG: number[][];
  mineCost: number;
  phaseBcm: number[];
}

export function emptyAgg(nG: number, nQ: number, nP: number): Agg {
  return {
    bcm: 0,
    wasteBcm: 0,
    rom: 0,
    clean: 0,
    cleanG: new Array(nG).fill(0),
    qualG: Array.from({ length: nG }, () => new Array(nQ).fill(0)),
    mineCost: 0,
    phaseBcm: new Array(nP).fill(0),
  };
}

function addBlock(a: Agg, c: BlockContent, b: number, f: number, phase: number): void {
  a.bcm += c.bcm[b] * f;
  a.wasteBcm += c.wasteBcm[b] * f;
  a.rom += c.rom[b] * f;
  a.clean += c.clean[b] * f;
  a.mineCost += c.mineCost[b] * f;
  if (phase >= 0) a.phaseBcm[phase] += c.bcm[b] * f;
  for (let g = 0; g < c.groups.length; g++) {
    const cg = c.cleanG[g][b];
    if (cg === 0) continue;
    a.cleanG[g] += cg * f;
    const qg = a.qualG[g];
    for (let q = 0; q < c.qualities.length; q++) qg[q] += c.qualG[g][q][b] * f;
  }
}

/**
 * Plant + ROM stockpile. Each period all mined ROM joins the stockpile pool (assumed well mixed); the plant takes
 * min(plant capacity, ROM needed to make the coal target, ROM available). The rest stays on the stockpile.
 * Reclaimed tonnes (fed - mined this period, if positive) pay the rehandle cost.
 */
export class Processor {
  stock: Agg;
  constructor(
    private st: Settings,
    private c: BlockContent,
    private nPhases: number,
    private pricePath?: number[],
  ) {
    this.stock = emptyAgg(c.groups.length, c.qualities.length, nPhases);
  }
  units(a: Agg): number {
    return this.st.targetBasis === 'clean' ? a.clean : a.rom;
  }
  stockUnits(): number {
    // the plant can only reclaim up to its capacity, but for planning the whole pile counts
    return this.units(this.stock);
  }
  step(mined: Agg, period: number): PeriodRecord {
    const st = this.st;
    const c = this.c;
    const nG = c.groups.length;
    const nQ = c.qualities.length;
    const pool = emptyAgg(nG, nQ, this.nPhases);
    for (const a of [this.stock, mined]) {
      pool.rom += a.rom;
      pool.clean += a.clean;
      for (let g = 0; g < nG; g++) {
        pool.cleanG[g] += a.cleanG[g];
        for (let q = 0; q < nQ; q++) pool.qualG[g][q] += a.qualG[g][q];
      }
    }
    const targetM = (st.coalTarget * 1e6) / 12;
    const capM = (st.plantCapacity * 1e6) / 12;
    const poolUnits = this.units(pool);
    // a pool with (almost) no saleable coal is fed as is, so it can't sit on the pad forever
    const romForTarget = poolUnits > 1e-6 * pool.rom ? (targetM * pool.rom) / poolUnits : pool.rom;
    const feedRom = Math.max(0, Math.min(capM, pool.rom, romForTarget));
    const f = pool.rom > 0 ? feedRom / pool.rom : 0;
    const fed = emptyAgg(nG, nQ, this.nPhases);
    fed.rom = pool.rom * f;
    fed.clean = pool.clean * f;
    const next = emptyAgg(nG, nQ, this.nPhases);
    next.rom = pool.rom - fed.rom;
    next.clean = pool.clean - fed.clean;
    for (let g = 0; g < nG; g++) {
      fed.cleanG[g] = pool.cleanG[g] * f;
      next.cleanG[g] = pool.cleanG[g] - fed.cleanG[g];
      for (let q = 0; q < nQ; q++) {
        fed.qualG[g][q] = pool.qualG[g][q] * f;
        next.qualG[g][q] = pool.qualG[g][q] - fed.qualG[g][q];
      }
    }
    if (next.rom < 1000) {
      // numerical dust
      next.rom = 0;
      next.clean = 0;
      next.cleanG.fill(0);
      next.qualG.forEach((r) => r.fill(0));
    }
    this.stock = next;
    const year = Math.floor(period / 12);
    const price = this.pricePath?.[year] ?? st.price;
    const netPrice = price * (1 - st.royaltyPct / 100) - st.sellingCost;
    const reclaim = Math.max(0, fed.rom - mined.rom);
    const quality: PeriodRecord['quality'] = {};
    const cleanByGroup: Record<string, number> = {};
    c.groups.forEach((gname, g) => {
      cleanByGroup[gname] = fed.cleanG[g];
      const qv: Record<string, number> = {};
      c.qualities.forEach((qname, q) => {
        qv[qname] = fed.cleanG[g] > 0 ? fed.qualG[g][q] / fed.cleanG[g] : NaN;
      });
      quality[gname] = qv;
    });
    return {
      year: year + 1,
      month: (period % 12) + 1,
      bcm: mined.bcm,
      wasteBcm: mined.wasteBcm,
      romMined: mined.rom,
      romFed: fed.rom,
      clean: fed.clean,
      stockpile: next.rom,
      quality,
      cleanByGroup,
      revenue: fed.clean * netPrice,
      miningCost: mined.mineCost,
      processingCost: fed.rom * st.processingCost,
      rehandleCost: reclaim * st.rehandleCost,
      phaseBcm: mined.phaseBcm.slice(),
    };
  }
}

export interface MinePlan {
  nPhases: number;
  /** mining trace in order: block, fraction of the block, period */
  traceBlock: Int32Array;
  traceFrac: Float64Array;
  tracePeriod: Int32Array;
  periodOf: Int32Array; // period the block was finished, -1 = not mined
  startPeriodOf: Int32Array;
  periods: PeriodRecord[];
  minedPeriods: number; // periods with mining
  flags: string[];
}

/**
 * Monthly sequencing heuristic (coal-target driven, stable stripping ratio).
 * Phases are mined bench by bench from the top; inside a bench blocks advance along the chosen azimuth.
 * Precedence between phases: an outer phase may only work bench k when every inner phase is at bench k - lag or deeper.
 * Each month:
 *   A. Coal: mine from the innermost available phase (then the next) until mined + stockpiled coal meets the monthly
 *      target, without exceeding the monthly BCM cap.
 *   B. Pre-strip: keep mining the outer phases (then the current one) until total BCM reaches the desired BCM, where
 *      desired = clamp(levelled stripping rate, BCM min, BCM max), re-set every year (see levelledBcm). This keeps
 *      waste stripped ahead of coal and the stripping ratio steady instead of high-grading the early years.
 */
export function sequenceMine(
  bm: BlockModel,
  c: BlockContent,
  phaseOf: Int16Array,
  nPhases: number,
  st: Settings,
  pricePath?: number[],
): MinePlan {
  const g = bm.grid;
  const az = (st.advanceAzimuth * Math.PI) / 180;
  const ax = Math.sin(az);
  const ay = Math.cos(az);
  const lists: number[][] = Array.from({ length: nPhases }, () => []);
  for (let b = 0; b < bm.n; b++) if (phaseOf[b] >= 0) lists[phaseOf[b]].push(b);
  const proj = (b: number) => {
    const col = bm.col[b];
    const i = col % g.nx;
    const j = (col - i) / g.nx;
    return i * ax + j * ay;
  };
  for (const l of lists) {
    const pr = new Map<number, number>();
    for (const b of l) pr.set(b, proj(b));
    l.sort((a, b) => bm.k[b] - bm.k[a] || pr.get(a)! - pr.get(b)!);
  }
  const units = st.targetBasis === 'clean' ? c.clean : c.rom;
  const pos = new Int32Array(nPhases);
  const rem = new Float64Array(nPhases).fill(1);
  const curK = (p: number) => (pos[p] < lists[p].length ? bm.k[lists[p][pos[p]]] : -Infinity);
  const done = (p: number) => pos[p] >= lists[p].length;
  const avail = (p: number) => {
    if (done(p)) return false;
    const k = curK(p);
    for (let q = 0; q < p; q++) if (!done(q) && curK(q) > k - st.phaseLag) return false;
    return true;
  };
  const tB: number[] = [];
  const tF: number[] = [];
  const tP: number[] = [];
  const periodOf = new Int32Array(bm.n).fill(-1);
  const startPeriodOf = new Int32Array(bm.n).fill(-1);
  const proc = new Processor(st, c, nPhases, pricePath);
  const periods: PeriodRecord[] = [];
  const flags: string[] = [];
  const nG = c.groups.length;
  const nQ = c.qualities.length;
  const targetM = (st.coalTarget * 1e6) / 12;
  // yearly limits count total material or waste only
  const waste = st.limitBasis === 'waste';
  const meter = waste ? c.wasteBcm : c.bcm;
  const metered = (a: Agg) => (waste ? a.wasteBcm : a.bcm);
  const bcmMaxM = (st.bcmMax * 1e6) / 12;
  const bcmMinM = (st.bcmMin * 1e6) / 12;
  const horizon = Math.max(1, Math.round(st.horizonYears)) * 12;
  let desiredM = bcmMinM;
  let minedPeriods = 0;

  /**
   * Levelled stripping rate (re-set each year). Walk the remaining blocks in phase order (the order coal will be exposed)
   * and find, for every horizon of h years, the BCM that must be moved to deliver h years of coal:
   *   desired annual BCM = max over h of B(h x annual target) / h
   * Moving at least this rate keeps enough waste stripped ahead so coal never waits on stripping (if under the BCM max).
   */
  const levelledBcm = (): number => {
    const T = st.coalTarget * 1e6;
    let cumB = 0;
    let cumU = proc.stockUnits();
    let h = 1;
    let best = 0;
    for (let p = 0; p < nPhases; p++)
      for (let q = pos[p]; q < lists[p].length; q++) {
        const b = lists[p][q];
        const f = q === pos[p] ? rem[p] : 1;
        cumB += meter[b] * f;
        cumU += units[b] * f;
        while (cumU >= h * T) {
          best = Math.max(best, cumB / h);
          h++;
        }
      }
    if (cumU > 0 && cumU < h * T) best = Math.max(best, cumB / Math.max(1, cumU / T));
    return best;
  };

  /** take part of the current block of phase p; returns false if nothing could be taken */
  const take = (p: number, agg: Agg, period: number, unitsLeft: number, bcmLeft: number): boolean => {
    const b = lists[p][pos[p]];
    let f = rem[p];
    if (meter[b] > 0) f = Math.min(f, bcmLeft / meter[b]);
    if (units[b] > 0 && Number.isFinite(unitsLeft)) f = Math.min(f, unitsLeft / units[b]);
    if (f <= 1e-9) return false;
    addBlock(agg, c, b, f, p);
    tB.push(b);
    tF.push(f);
    tP.push(period);
    if (startPeriodOf[b] < 0) startPeriodOf[b] = period;
    rem[p] -= f;
    if (rem[p] <= 1e-9) {
      periodOf[b] = period;
      pos[p]++;
      rem[p] = 1;
    }
    return true;
  };

  let period = 0;
  for (; period < horizon; period++) {
    const allDone = lists.every((_, p) => done(p));
    if (allDone) break;
    if (period % 12 === 0) desiredM = Math.min(bcmMaxM, Math.max(bcmMinM, levelledBcm() / 12));
    const agg = emptyAgg(nG, nQ, nPhases);
    const stockU = proc.stockUnits();
    // A. coal
    for (let p = 0; p < nPhases; p++) {
      let guard = 0;
      while (avail(p) && guard++ < 1e6) {
        const need = targetM - (proc.units(agg) + stockU);
        const bcmLeft = bcmMaxM - metered(agg);
        if (need <= 1e-6 || bcmLeft <= 1e-6) break;
        if (!take(p, agg, period, need, bcmLeft)) break;
      }
    }
    // B. pre-strip / reach desired BCM
    let first = 0;
    while (first < nPhases && done(first)) first++;
    const order: number[] = [];
    for (let p = first + 1; p < nPhases; p++) order.push(p);
    if (first < nPhases) order.push(first);
    for (const p of order) {
      let guard = 0;
      while (avail(p) && guard++ < 1e6) {
        const bcmLeft = desiredM - metered(agg);
        if (bcmLeft <= 1e-6) break;
        if (!take(p, agg, period, Infinity, bcmLeft)) break;
      }
    }
    minedPeriods = period + 1;
    periods.push(proc.step(agg, period));
  }
  if (lists.some((_, p) => !done(p))) flags.push(`Horizon of ${st.horizonYears} years ends before the final pit is mined out.`);
  // drain the stockpile after mining ends
  let guard = 0;
  while (proc.stock.rom > 1 && period < horizon + 600 && guard++ < 600) {
    periods.push(proc.step(emptyAgg(nG, nQ, nPhases), period));
    period++;
  }
  return {
    nPhases,
    traceBlock: Int32Array.from(tB),
    traceFrac: Float64Array.from(tF),
    tracePeriod: Int32Array.from(tP),
    periodOf,
    startPeriodOf,
    periods,
    minedPeriods,
    flags,
  };
}

/** Re-run the plant / stockpile for a fixed mining sequence with different block content (one realization). */
export function replayPlan(
  plan: MinePlan,
  c: BlockContent,
  phaseOf: Int16Array,
  st: Settings,
  pricePath?: number[],
): PeriodRecord[] {
  const nG = c.groups.length;
  const nQ = c.qualities.length;
  const nP = plan.nPhases;
  const nPer = plan.minedPeriods;
  const aggs = Array.from({ length: nPer }, () => emptyAgg(nG, nQ, nP));
  for (let q = 0; q < plan.traceBlock.length; q++) {
    const b = plan.traceBlock[q];
    addBlock(aggs[plan.tracePeriod[q]], c, b, plan.traceFrac[q], phaseOf[b]);
  }
  const proc = new Processor(st, c, nP, pricePath);
  const out = aggs.map((a, p) => proc.step(a, p));
  let period = nPer;
  let guard = 0;
  while (proc.stock.rom > 1 && guard++ < 600) out.push(proc.step(emptyAgg(nG, nQ, nP), period++));
  return out;
}
