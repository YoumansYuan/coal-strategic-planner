import type { Deposit, Grid, Settings, YearRecord } from './types';
import { Rng } from './rng';
import { contentFromIntervals } from './content';
import { replayPlan, type MinePlan } from './schedule';
import { cashFlow, toYears } from './economics';
import type { RunResult } from './pipeline';

/**
 * Unconditional Gaussian random field with unit variance by the moving-average (convolution) method:
 * white noise convolved with a disk of diameter `range`. The resulting covariance is the "circular" model, which
 * reaches zero at distance = range (close to the spherical model used in the variogram labs).
 * A nugget fraction adds uncorrelated noise: Y = sqrt(1 - nugget) * MA + sqrt(nugget) * e.
 */
export function gaussianField(g: Grid, range: number, rng: Rng, nugget = 0.05, box?: { i0: number; j0: number; i1: number; j1: number }): Float64Array {
  const R = Math.max(0.5, range / 2 / g.dx);
  const r = Math.ceil(R);
  const b = box ?? { i0: 0, j0: 0, i1: g.nx - 1, j1: g.ny - 1 };
  const nx = b.i1 - b.i0 + 1;
  const ny = b.j1 - b.j0 + 1;
  const W = nx + 2 * r;
  const H = ny + 2 * r;
  // prefix sums of white noise along each row: the disk kernel is one contiguous span per row offset
  const P = new Float64Array(H * (W + 1));
  for (let y = 0; y < H; y++) {
    let acc = 0;
    const o = y * (W + 1);
    for (let x = 0; x < W; x++) { acc += rng.normal(); P[o + x + 1] = acc; }
  }
  const half: number[] = [];
  let count = 0;
  for (let dj = -r; dj <= r; dj++) {
    const w = R * R - dj * dj >= 0 ? Math.floor(Math.sqrt(R * R - dj * dj) + 1e-9) : -1;
    half.push(w);
    if (w >= 0) count += 2 * w + 1;
  }
  const norm = 1 / Math.sqrt(count);
  const out = new Float64Array(g.nx * g.ny);
  const a = Math.sqrt(1 - nugget);
  const e = Math.sqrt(nugget);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      let s = 0;
      for (let q = 0; q <= 2 * r; q++) {
        const w = half[q];
        if (w < 0) continue;
        const o = (j + q) * (W + 1);
        s += P[o + i + r + w + 1] - P[o + i + r - w];
      }
      out[(j + b.j0) * g.nx + (i + b.i0)] = a * s * norm + e * rng.normal();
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
    // fields only over the seam's own extent; the quality field only when quality is used (blend on)
    const box = { i0: g.nx, j0: g.ny, i1: -1, j1: -1 };
    for (let c = 0; c < s.intervals.length; c++) {
      if (!s.intervals[c]?.length) continue;
      const i = c % g.nx, j = (c - i) / g.nx;
      if (i < box.i0) box.i0 = i; if (i > box.i1) box.i1 = i;
      if (j < box.j0) box.j0 = j; if (j > box.j1) box.j1 = j;
    }
    if (box.i1 < 0) { intervals.push(s.intervals.map(() => [])); qualityFactor.push(new Float64Array(g.nx * g.ny).fill(1)); continue; }
    const zh = gaussianField(g, st.correlationRange, rng, 0.05, box);
    const zt = gaussianField(g, st.correlationRange, rng, 0.05, box);
    const zq = st.blendEnabled ? gaussianField(g, st.correlationRange, rng, 0.05, box) : new Float64Array(g.nx * g.ny);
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
    const content = contentFromIntervals(dep, base.bm, st, intervals, qualityFactor);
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
