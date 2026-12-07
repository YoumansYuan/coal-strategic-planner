import type { Deposit, Grid, Settings, YearRecord } from './types';
import { Rng } from './rng';
import { computeContent, recomputeCoal } from './content';
import { replayPlan, type MinePlan } from './schedule';
import { cashFlow, toYears } from './economics';
import type { RunResult } from './pipeline';

/**
 * Unconditional Gaussian random field with unit variance by the moving-average (convolution) method:
 * white noise convolved with a disk of diameter `range`. The resulting covariance is the "circular" model, which
 * reaches zero at distance = range (close to the spherical model used in the variogram labs).
 * A nugget fraction adds uncorrelated noise: Y = sqrt(1 - nugget) * MA + sqrt(nugget) * e.
 */
export function gaussianField(g: Grid, range: number, rng: Rng, nugget = 0.05): Float64Array {
  const R = Math.max(0.5, range / 2 / g.dx);
  const r = Math.ceil(R);
  const W = g.nx + 2 * r;
  const H = g.ny + 2 * r;
  const noise = new Float64Array(W * H);
  for (let q = 0; q < noise.length; q++) noise[q] = rng.normal();
  const kernel: [number, number][] = [];
  for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) if (di * di + dj * dj <= R * R) kernel.push([di, dj]);
  const norm = 1 / Math.sqrt(kernel.length);
  const out = new Float64Array(g.nx * g.ny);
  const a = Math.sqrt(1 - nugget);
  const e = Math.sqrt(nugget);
  for (let j = 0; j < g.ny; j++)
    for (let i = 0; i < g.nx; i++) {
      let s = 0;
      for (const [di, dj] of kernel) s += noise[(j + r + dj) * W + (i + r + di)];
      out[j * g.nx + i] = a * s * norm + e * rng.normal();
    }
  return out;
}

/** Mean-reverting price path (Ornstein-Uhlenbeck type, MIME325): x_{t+1} = x_t + kappa (theta - x_t) dt + sigma x_t sqrt(dt) eps. */
export function priceReversion(x0: number, theta: number, kappa: number, sigma: number, years: number, rng: Rng): number[] {
  const out: number[] = [];
  let x = x0;
  for (let t = 0; t < years; t++) {
    x = Math.max(0.05 * theta, x + kappa * (theta - x) + sigma * x * rng.normal());
    out.push(x);
  }
  return out;
}

/**
 * One realization of the seam model. Each seam interval [FW, HW] becomes
 *   HW' = HW + sigma_HW * Z_hw,  thickness' = max(0, thickness * (1 + sigma_t * Z_t)),  FW' = HW' - thickness'
 * Z_hw = sqrt(rho) * Z_common + sqrt(1 - rho) * Z_seam keeps the seams moving mostly together (structural error),
 * and HW' is clipped to topography (eroded). Quality factor = 1 + sigma_q * Z_q per seam.
 */
export function perturbDeposit(dep: Deposit, st: Settings, rng: Rng, rho = 0.7): { intervals: number[][][]; qualityFactor: Float64Array[] } {
  const g = dep.grid;
  const common = gaussianField(g, st.correlationRange, rng);
  const intervals: number[][][] = [];
  const qualityFactor: Float64Array[] = [];
  const sr = Math.sqrt(rho);
  const sr1 = Math.sqrt(1 - rho);
  for (const s of dep.seams) {
    const zh = gaussianField(g, st.correlationRange, rng);
    const zt = gaussianField(g, st.correlationRange, rng);
    const zq = gaussianField(g, st.correlationRange, rng);
    const cols: number[][] = new Array(g.nx * g.ny);
    const qf = new Float64Array(g.nx * g.ny);
    for (let c = 0; c < cols.length; c++) {
      const list = s.intervals[c];
      qf[c] = Math.max(0.5, 1 + st.sigmaQuality * zq[c]);
      if (!list || list.length === 0) {
        cols[c] = [];
        continue;
      }
      const shift = st.sigmaHW * (sr * common[c] + sr1 * zh[c]);
      const mult = Math.max(0, 1 + (st.sigmaThickPct / 100) * zt[c]);
      const out: number[] = [];
      for (let q = 0; q + 1 < list.length; q += 2) {
        const th = (list[q + 1] - list[q]) * mult;
        let hw = list[q + 1] + shift;
        hw = Math.min(hw, dep.topo[c]);
        const fw = hw - th;
        if (th > 0.01 && fw < dep.topo[c]) out.push(fw, hw);
      }
      cols[c] = out;
    }
    intervals.push(cols);
    qualityFactor.push(qf);
  }
  return { intervals, qualityFactor };
}

export interface RiskResult {
  nReal: number;
  years: number[];
  npv: number[]; // sorted
  /** per year: [P10, P50, P90] */
  clean: [number, number, number][];
  cashFlow: [number, number, number][];
  quality: { group: string; quality: string; target: number; tolerance: number; band: [number, number, number][]; pInTol: number[] }[];
  pMeetTarget: number[]; // per year, fraction of realizations meeting >= 98% of target
  baseNpv: number;
  realizationNpv: number[]; // unsorted, by realization
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const x = (sorted.length - 1) * p;
  const lo = Math.floor(x);
  const hi = Math.ceil(x);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (x - lo);
}

/**
 * Risk profile of a FIXED mine plan over N seam realizations (and optional price paths):
 * the base-case mining sequence is replayed on each realization; tonnes, quality, cash flow and NPV are recomputed.
 * This is the "risk analysis of a conventional schedule" of MIME413 (Dimitrakopoulos et al. 2002).
 */
export function riskAnalysis(dep: Deposit, st: Settings, base: RunResult, progress?: (msg: string) => void): RiskResult {
  const rng = new Rng(st.seed);
  const plan: MinePlan = base.plan;
  const runs: YearRecord[][] = [];
  const npvs: number[] = [];
  for (let r = 0; r < st.nReal; r++) {
    progress?.(`Realization ${r + 1} / ${st.nReal}`);
    const { intervals, qualityFactor } = perturbDeposit(dep, st, rng);
    const { coalT, coalBcm } = recomputeCoal(dep, base.bm, st, intervals);
    const content = computeContent(dep, base.bm, st, coalT, coalBcm, qualityFactor);
    const pricePath =
      st.priceModel === 'mean-reversion'
        ? priceReversion(st.price, st.price, st.priceKappa, st.priceSigma, Math.ceil(plan.periods.length / 12) + 2, rng)
        : undefined;
    const periods = replayPlan(plan, content, base.phases.phaseOf, st, pricePath);
    const { years, summary } = cashFlow(toYears(periods), st);
    runs.push(years);
    npvs.push(summary.npv);
  }
  const nY = Math.max(base.years.length, ...runs.map((y) => y.length));
  const yearsIdx = Array.from({ length: nY }, (_, i) => i + 1);
  const band = (f: (y: YearRecord | undefined) => number) =>
    yearsIdx.map((_, i) => {
      const v = runs.map((ys) => f(ys[i])).sort((a, b) => a - b);
      return [pct(v, 0.1), pct(v, 0.5), pct(v, 0.9)] as [number, number, number];
    });
  const target = st.coalTarget * 1e6;
  const unitsOf = (y?: YearRecord) => (y ? (st.targetBasis === 'clean' ? y.clean : y.romFed) : 0);
  const quality = st.blend.map((b) => {
    const qv = (y?: YearRecord) => y?.quality[b.group]?.[b.quality] ?? NaN;
    const bandQ = yearsIdx.map((_, i) => {
      const v = runs
        .map((ys) => qv(ys[i]))
        .filter((x) => Number.isFinite(x))
        .sort((a, c) => a - c);
      return [pct(v, 0.1), pct(v, 0.5), pct(v, 0.9)] as [number, number, number];
    });
    const pIn = yearsIdx.map((_, i) => {
      const v = runs.map((ys) => qv(ys[i])).filter((x) => Number.isFinite(x));
      if (!v.length) return NaN;
      return v.filter((x) => Math.abs(x - b.target) <= b.tolerance).length / v.length;
    });
    return { group: b.group, quality: b.quality, target: b.target, tolerance: b.tolerance, band: bandQ, pInTol: pIn };
  });
  return {
    nReal: st.nReal,
    years: yearsIdx,
    npv: npvs.slice().sort((a, b) => a - b),
    realizationNpv: npvs,
    clean: band((y) => unitsOf(y)),
    cashFlow: band((y) => y?.cashFlow ?? 0),
    quality,
    pMeetTarget: yearsIdx.map((_, i) => runs.filter((ys) => unitsOf(ys[i]) >= 0.98 * target).length / runs.length),
    baseNpv: base.summary.npv,
  };
}
