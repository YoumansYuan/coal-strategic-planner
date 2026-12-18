import type { Inputs } from './types';
import { blockValue, plantDistance } from './blocks';
import { solvePit, type LgResult } from './lg';
import { fixedCostPv, type ShellResult } from './shells';
import { priceMult, priceParams, pricePathMean, stationarySd, uncSource, usesGeo, usesPrice, type PriceParams, type UncSource } from './price';

/*
 * Step 3: geological uncertainty (413 risk analysis).
 * Seam realisations: every seam interval in a column is moved up or down (HW elevation error, one field shared by all
 * seams of the column) and made thicker or thinner (one thickness error field per seam). The errors are unconditional
 * Gaussian random fields with a spherical variogram; their standard deviation grows with depth below topo because the
 * drill holes are collared on topo and the seam model is less certain at depth ("partial conditioning by depth").
 * Stage A evaluates fixed pits on every realisation, Stage B runs LG once on the expected block value, Stage C
 * (optional) runs LG on each realisation for the probability that a column is mined.
 */

// ---------- random numbers ----------

/** Small seeded generator (mulberry32), uniform in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal numbers from a uniform generator (Box-Muller, both values used). */
export function normals(u: () => number): () => number {
  let spare = NaN;
  return () => {
    if (!Number.isNaN(spare)) { const s = spare; spare = NaN; return s; }
    let a = u();
    while (a <= 1e-300) a = u();
    const r = Math.sqrt(-2 * Math.log(a)), t = 2 * Math.PI * u();
    spare = r * Math.sin(t);
    return r * Math.cos(t);
  };
}

// ---------- FFT ----------

const nextPow2 = (n: number) => { let p = 1; while (p < n) p <<= 1; return p; };

/** In-place radix-2 complex FFT of length n (power of 2), forward sign e^{-2 pi i jk/n}, no scaling. */
function fft1(re: Float64Array, im: Float64Array, n: number) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const a = i + k, b = a + h;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** 2-D FFT of an m1 x m2 array (index j * m1 + i), in place. */
export function fft2(re: Float64Array, im: Float64Array, m1: number, m2: number) {
  const r1 = new Float64Array(m1), i1 = new Float64Array(m1);
  for (let j = 0; j < m2; j++) {
    const o = j * m1;
    for (let i = 0; i < m1; i++) { r1[i] = re[o + i]; i1[i] = im[o + i]; }
    fft1(r1, i1, m1);
    for (let i = 0; i < m1; i++) { re[o + i] = r1[i]; im[o + i] = i1[i]; }
  }
  const r2 = new Float64Array(m2), i2 = new Float64Array(m2);
  for (let i = 0; i < m1; i++) {
    for (let j = 0; j < m2; j++) { r2[j] = re[j * m1 + i]; i2[j] = im[j * m1 + i]; }
    fft1(r2, i2, m2);
    for (let j = 0; j < m2; j++) { re[j * m1 + i] = r2[j]; im[j * m1 + i] = i2[j]; }
  }
}

// ---------- Gaussian random fields ----------

/** Spherical correlation at normalised lag h (= distance / range): 1 - 1.5 h + 0.5 h^3 for h < 1, else 0. */
export const spherical = (h: number) => (h >= 1 ? 0 : 1 - 1.5 * h + 0.5 * h * h * h);

/**
 * Unit-variance Gaussian random fields on an nx x ny grid of cell size dx, by circulant embedding (Dietrich & Newsam
 * 1997): the correlation is laid on a periodic m1 x m2 grid (at least one range bigger than the field each way), its
 * 2-D FFT gives the eigenvalues, and FFT(sqrt(eigenvalue / M) x complex white noise) gives two independent fields
 * (real and imaginary parts). Negative eigenvalues (the embedding is not always positive definite) are set to 0 and
 * the fields rescaled to variance 1; `clipped` is the share of eigenvalue mass removed.
 * Anisotropy: range rS along strike (azimuth strikeAz, deg from north) and rD along dip.
 */
export class FieldGen {
  readonly m1: number;
  readonly m2: number;
  readonly clipped: number;
  private sq: Float64Array;
  private re: Float64Array;
  private im: Float64Array;
  constructor(readonly nx: number, readonly ny: number, dx: number, rS: number, rD: number, strikeAz: number) {
    const pad = Math.ceil(Math.max(rS, rD) / dx) + 1;
    this.m1 = nextPow2(nx + pad);
    this.m2 = nextPow2(ny + pad);
    const { m1, m2 } = this;
    const M = m1 * m2;
    const a = (strikeAz * Math.PI) / 180;
    const sE = Math.sin(a), sN = Math.cos(a); // strike unit vector (east, north)
    const re = new Float64Array(M), im = new Float64Array(M);
    for (let j = 0; j < m2; j++)
      for (let i = 0; i < m1; i++) {
        const e = (i <= m1 / 2 ? i : i - m1) * dx, n = (j <= m2 / 2 ? j : j - m2) * dx;
        const u = e * sE + n * sN, v = -e * sN + n * sE; // along strike, along dip
        re[j * m1 + i] = spherical(Math.hypot(u / Math.max(1e-9, rS), v / Math.max(1e-9, rD)));
      }
    fft2(re, im, m1, m2);
    let pos = 0, neg = 0;
    for (let k = 0; k < M; k++) if (re[k] > 0) pos += re[k]; else neg -= re[k];
    this.clipped = neg / Math.max(1e-300, pos + neg);
    const var0 = pos / M; // variance after clipping
    this.sq = Float64Array.from(re, (l) => Math.sqrt(Math.max(0, l) / M / var0));
    this.re = re;
    this.im = im;
  }
  /** Two independent unit-variance fields (length nx * ny, index j * nx + i). */
  pair(z: () => number): [Float32Array, Float32Array] {
    const { m1, m2, nx, ny, sq, re, im } = this;
    for (let k = 0; k < m1 * m2; k++) { re[k] = sq[k] * z(); im[k] = sq[k] * z(); }
    fft2(re, im, m1, m2);
    const a = new Float32Array(nx * ny), b = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { a[j * nx + i] = re[j * m1 + i]; b[j * nx + i] = im[j * m1 + i]; }
    return [a, b];
  }
}

// ---------- realisations ----------

export interface UncParams {
  n: number; seed: number;
  sz0: number; sz1: number; // HW elevation sigma (m) at topo and at the reference depth
  st0: number; st1: number; // thickness sigma (fraction of thickness) at topo and at the reference depth
  depth: number; // reference depth (m); sigma grows linearly to it, constant below
  rS: number; rD: number; // variogram ranges (m) along strike / dip
}
export const uncParams = (inp: Inputs): UncParams => ({
  n: Math.max(1, Math.round(inp.uncReal)), seed: Math.round(inp.uncSeed), sz0: inp.sigmaZ0, sz1: inp.sigmaZ500, st0: inp.sigmaT0, st1: inp.sigmaT500,
  depth: Math.max(1, inp.sigmaDepth), rS: inp.rangeStrike, rD: inp.rangeDip,
});

/** Sigma at depth d below topo: linear from s0 at topo to s1 at the reference depth, constant below. */
export const sigmaAt = (s0: number, s1: number, d: number, D: number) => s0 + (s1 - s0) * Math.min(1, Math.max(0, d) / D);

/** Mean dip direction (deg from north) of the columns with a dip, each weighted by sin(dip); and how consistent it is (0-1). */
export function meanDipAz(dip: Float64Array, dipAz: Float64Array): { az: number; R: number } {
  let e = 0, n = 0, w = 0;
  for (let c = 0; c < dip.length; c++) {
    if (!Number.isFinite(dipAz[c]) || !Number.isFinite(dip[c])) continue;
    const s = Math.sin((dip[c] * Math.PI) / 180), a = (dipAz[c] * Math.PI) / 180;
    e += s * Math.sin(a); n += s * Math.cos(a); w += s;
  }
  if (w <= 0) return { az: 0, R: 0 };
  return { az: ((Math.atan2(e, n) * 180) / Math.PI + 360) % 360, R: Math.hypot(e, n) / w };
}

/** Everything a realisation needs, built once per run. */
export interface UncContext {
  r: LgResult; inp: Inputs; p: UncParams;
  /** coal columns' bounding box (fields cover it only) */
  i0: number; j0: number; fx: number; fy: number;
  gen: FieldGen;
  strikeAz: number; dipR: number;
  /** seams with any interval (the others need no field) */
  seamIdx: number[];
}

export function uncContext(r: LgResult, inp: Inputs): UncContext {
  const g = r.dep.grid;
  let i0 = g.nx, i1 = -1, j0 = g.ny, j1 = -1;
  const seamIdx: number[] = [];
  r.dep.seams.forEach((s, si) => {
    let any = false;
    s.intervals.forEach((l, c) => {
      if (!l || !l.length) return;
      any = true;
      const i = c % g.nx, j = (c / g.nx) | 0;
      if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
    });
    if (any) seamIdx.push(si);
  });
  if (i1 < 0) { i0 = 0; i1 = 0; j0 = 0; j1 = 0; }
  const p = uncParams(inp);
  const { az, R } = meanDipAz(r.slopes.dip, r.slopes.dipAz);
  const strikeAz = (az + 90) % 360;
  const fx = i1 - i0 + 1, fy = j1 - j0 + 1;
  return { r, inp, p, i0, j0, fx, fy, gen: new FieldGen(fx, fy, g.dx, p.rS, p.rD, strikeAz), strikeAz, dipR: R, seamIdx };
}

/** The random fields of realisation k (0-based): HW shift field Z and one thickness field per seam (null = seam has none). */
export function fields(ctx: UncContext, k: number): { Z: Float32Array; E: (Float32Array | null)[] } {
  const z = normals(rng((ctx.p.seed * 7919 + k * 104729 + 17) >>> 0));
  const need = 1 + ctx.seamIdx.length;
  const out: Float32Array[] = [];
  while (out.length < need) out.push(...ctx.gen.pair(z));
  const E: (Float32Array | null)[] = ctx.r.dep.seams.map(() => null);
  ctx.seamIdx.forEach((si, q) => (E[si] = out[q + 1]));
  return { Z: out[0], E };
}

/**
 * Coal BCM per block in one realisation. For each seam interval [FW, HW] (HW clipped to topo), thickness t = HW - FW,
 * depth d = topo - HW:  HW' = HW + sigma_z(d) Z,  t' = max(0, t (1 + sigma_t(d) E_seam)),  FW' = HW' - t',  HW' clipped
 * to topo less the oxidised depth. Intervals thinner than the min mineable thickness are waste (as in the base model). Z = null gives the
 * base model. `perCol` (optional) receives, per column, the HW shift of the shallowest seam and the change of the
 * total mineable coal thickness (m).
 */
export function realCoal(ctx: UncContext, f: { Z: Float32Array; E: (Float32Array | null)[] } | null, perCol?: { shift: Float32Array; dThk: Float32Array }): Float64Array {
  const { r, inp, p, i0, j0, fx, fy } = ctx;
  const { bm, dep } = r;
  const g = dep.grid, nz = bm.nz, h = bm.bh, zBase = bm.zBase, area = g.dx * g.dx;
  const coal = new Float64Array(bm.n);
  const minT = inp.minThickness - 0.05;
  const ox = Math.max(0, inp.oxDepth);
  const topHw = perCol ? new Float64Array(g.nx * g.ny).fill(-Infinity) : null;
  if (perCol) { perCol.shift.fill(NaN); perCol.dThk.fill(0); }
  for (const si of ctx.seamIdx) {
    const s = dep.seams[si];
    const E = f ? f.E[si] : null;
    for (let c = 0; c < s.intervals.length; c++) {
      const l = s.intervals[c];
      if (!l || !l.length) continue;
      const topo = dep.topo[c];
      if (Number.isNaN(topo)) continue;
      const fi = (((c / g.nx) | 0) - j0) * fx + ((c % g.nx) - i0);
      const inF = f && (c % g.nx) - i0 >= 0 && (c % g.nx) - i0 < fx && ((c / g.nx) | 0) - j0 >= 0 && ((c / g.nx) | 0) - j0 < fy;
      for (let q = 0; q + 1 < l.length; q += 2) {
        const fw0 = l[q], hw0 = Math.min(l[q + 1], topo);
        if (!(hw0 > fw0)) continue;
        let HW = hw0, FW = fw0;
        if (inF) {
          const d = topo - hw0, t = hw0 - fw0;
          const dz = sigmaAt(p.sz0, p.sz1, d, p.depth) * f!.Z[fi];
          HW = hw0 + dz;
          const T = Math.max(0, t * (1 + sigmaAt(p.st0, p.st1, d, p.depth) * (E ? E[fi] : 0)));
          FW = HW - T;
          if (HW > topo - ox) HW = topo - ox;
          if (perCol && hw0 > topHw![c]) { topHw![c] = hw0; perCol.shift[c] = dz; }
        }
        if (!inF && HW > topo - ox) HW = topo - ox;
        const t0 = Math.min(hw0, topo - ox) - fw0;
        const ok0 = t0 >= minT, ok1 = HW - FW >= minT;
        if (perCol) perCol.dThk[c] += (ok1 ? Math.max(0, HW - FW) : 0) - (ok0 ? t0 : 0);
        if (!ok1) continue;
        const k0 = Math.max(0, Math.floor((FW - zBase) / h)), k1 = Math.min(nz - 1, Math.floor((HW - zBase) / h));
        for (let k = k0; k <= k1; k++) {
          const b = bm.id[c * nz + k];
          if (b < 0) continue;
          const zb = zBase + k * h, top = Math.min(zb + h, topo);
          const ov = Math.min(HW, top) - Math.max(FW, zb);
          if (ov > 0) coal[b] += ov * area;
        }
      }
    }
  }
  for (let b = 0; b < bm.n; b++) if (coal[b] > bm.bcm[b]) coal[b] = bm.bcm[b];
  return coal;
}

// ---------- evaluation ----------

/** Block value and clean coal are linear in the block's coal BCM: value = v0 + coal x dv, clean = coal x kc. */
export function valueParts(r: LgResult, inp: Inputs): { v0: Float64Array; dv: Float64Array; kc: number } {
  const { bm, dep } = r;
  const km = plantDistance(dep, inp);
  const zero = { ...bm, coalBcm: new Float64Array(bm.n) };
  const one = { ...bm, coalBcm: new Float64Array(bm.n).fill(1) };
  const v0 = new Float64Array(bm.n), dv = new Float64Array(bm.n);
  for (let b = 0; b < bm.n; b++) {
    v0[b] = blockValue(zero, b, dep, inp, km).value;
    dv[b] = blockValue(one, b, dep, inp, km).value - v0[b];
  }
  const kc = (inp.coalDensity * inp.recovery * inp.yieldFrac) / Math.max(1e-6, 1 - inp.dilution);
  return { v0, dv, kc };
}

/** Discount factor table 1 / (1 + i)^y, y = 0..n. */
const dfTable = (rate: number, n: number) => Float64Array.from({ length: n + 1 }, (_, y) => 1 / Math.pow(1 + rate, y));

/** NPV of an order on the clean coal clock (same as orderNpv in shells.ts). */
function npvOf(order: Int32Array, val: Float64Array, clean: Float64Array, capT: number, df: Float64Array, rate: number, pm: PriceMod | null): { npv: number; cleanT: number; value: number } {
  let npv = 0, cum = 0, value = 0;
  for (let q = 0; q < order.length; q++) {
    const b = order[q];
    const y = Math.floor((cum + clean[b] / 2) / capT) + 1;
    const v = pm ? val[b] + (pm.mult[Math.min(y, pm.mult.length) - 1] - 1) * clean[b] * pm.revT : val[b];
    npv += v * (y < df.length ? df[y] : 1 / Math.pow(1 + rate, y));
    cum += clean[b];
    value += v;
  }
  return { npv, cleanT: cum, value };
}

/**
 * Price path of one realisation: revenue multipliers by year (index y-1) and the base revenue per clean t (CAD).
 * A block mined in year y is worth val + (r_y - 1) x clean t x revenue per clean t.
 */
interface PriceMod { mult: Float64Array; revT: number }

/** Results of one fixed pit over the realisations. Arrays have one entry per realisation; `base` is the deterministic model. */
export interface PitRisk {
  name: string;
  base: { cleanT: number; value: number; npv: number; bcm: number };
  cleanT: number[]; value: number[]; npv: number[];
}

export interface UncResult {
  p: UncParams;
  /** what varied between realisations, and the price paths (P10 / P50 / P90 USD per clean t by year) when price did */
  source: UncSource;
  price: { params: PriceParams; sdLong: number; years: { year: number; p10: number; p50: number; p90: number; expected: number }[]; avg: number[] } | null;
  strikeAz: number; dipR: number; clipped: number; field: { nx: number; ny: number; m1: number; m2: number };
  /** fixed pits: base LG, design (if any), expected-value LG (Stage B) */
  pits: PitRisk[];
  /** nested shells on each realisation: [realisation][shell] */
  shells: { rfs: number[]; base: { cleanT: number[]; value: number[]; best: number[]; worst: number[] }; cleanT: number[][]; value: number[][]; best: number[][]; worst: number[][] } | null;
  /** clean coal of the whole model (every block), base model and each realisation */
  modelClean: { base: number; real: number[] };
  /** Stage B pit against the base LG pit (BCM, clean t, base model) */
  stageB: { both: { bcm: number; cleanT: number }; bOnly: { bcm: number; cleanT: number }; lgOnly: { bcm: number; cleanT: number }; meanCoalRatio: number } | null;
  /** Stage C: per column, share of realisations whose own LG pit mines it; per realisation optimal pit */
  stageC: { n: number; prob: Float32Array; floorRange: Float32Array; cleanT: number[]; value: number[]; bcm: number[] } | null;
  times: { context: number; fields: number; coal: number; eval: number; stageB: number; stageC: number; total: number };
}

/** Percentile (0-100) by linear interpolation between sorted values. */
export function pct(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = xs.slice().sort((a, b) => a - b);
  const x = (q / 100) * (s.length - 1), lo = Math.floor(x), hi = Math.ceil(x);
  return s[lo] + (s[hi] - s[lo]) * (x - lo);
}

/**
 * Stage A + B (+ C if mapN > 0). Needs the LG run and (optionally) the nested shells of the same inputs.
 */
export function runUncertainty(r: LgResult, sh: ShellResult | null, inp: Inputs, mapN: number, progress?: (msg: string, frac?: number) => void): UncResult {
  const T0 = performance.now();
  const ctx = uncContext(r, inp);
  const { bm } = r;
  const p = ctx.p;
  const { v0, dv, kc } = valueParts(r, inp);
  const capT = Math.max(1e-9, inp.plantCapacity * 1e6);
  const rate = inp.discountRate;
  const df = dfTable(rate, 400);
  const F = inp.fixedCost * 1e6;
  const tm = { context: performance.now() - T0, fields: 0, coal: 0, eval: 0, stageB: 0, stageC: 0, total: 0 };
  const src = uncSource(inp);
  const geo = usesGeo(src), withPrice = usesPrice(src);
  const pp = priceParams(inp);
  const revT = inp.priceUsd * inp.fx; // CAD revenue per clean t at the base price
  const PH = 200; // years of price path (longer than any pit life here; later years repeat the last)
  let pm: PriceMod | null = null;

  // mining orders (top bench first, then by column), fixed across realisations
  const benchOrder = (sel: (b: number) => boolean) => {
    const o: number[] = [];
    for (let b = 0; b < bm.n; b++) if (sel(b)) o.push(b);
    o.sort((a, b) => bm.k[b] - bm.k[a] || bm.col[a] - bm.col[b]);
    return Int32Array.from(o);
  };
  const lgOrder = benchOrder((b) => !!r.inLg[b]);
  const designOrder = r.design ? benchOrder((b) => !!r.inDesign[b]) : null;
  // the final pit chosen for the pushbacks (a shell below RF 1; at RF 1 it is the LG pit row)
  const fRf = Math.min(1, inp.pbFinalRf);
  const fIdx = sh && fRf < 1 - 1e-9 ? sh.rfs.findIndex((rf) => Math.abs(rf - fRf) < 1e-6) : -1;
  const finalOrder = fIdx >= 0 ? benchOrder((b) => sh!.shellOf[b] <= fIdx) : null;
  const S = sh ? sh.rfs.length : 0;
  let byBench: Int32Array | null = null, byShell: Int32Array | null = null;
  if (sh) {
    byBench = benchOrder((b) => sh.shellOf[b] !== 255);
    byShell = Int32Array.from(Array.from(byBench).sort((a, b) => sh.shellOf[a] - sh.shellOf[b]));
  }
  const val = new Float64Array(bm.n), clean = new Float64Array(bm.n);
  const setValues = (coal: Float64Array) => { for (let b = 0; b < bm.n; b++) { val[b] = v0[b] + coal[b] * dv[b]; clean[b] = coal[b] * kc; } };
  const evalPit = (o: Int32Array) => {
    const x = npvOf(o, val, clean, capT, df, rate, pm);
    return { cleanT: x.cleanT, value: x.value - F * (x.cleanT / capT), npv: x.npv - fixedCostPv(F, x.cleanT / capT, rate) };
  };
  const evalShells = () => {
    const sOf = sh!.shellOf;
    const cl = new Array(S).fill(0), va = new Array(S).fill(0), best = new Array(S).fill(0), worst = new Array(S).fill(0);
    // best case: prefix of the shell order
    let npv = 0, cum = 0, value = 0, q = 0;
    const o = byShell!;
    for (let s = 0; s < S; s++) {
      while (q < o.length && sOf[o[q]] === s) {
        const b = o[q++];
        const y = Math.floor((cum + clean[b] / 2) / capT) + 1;
        const v = pm ? val[b] + (pm.mult[Math.min(y, PH) - 1] - 1) * clean[b] * revT : val[b];
        npv += v * (y < df.length ? df[y] : 1 / Math.pow(1 + rate, y));
        cum += clean[b];
        value += v;
      }
      const L = cum / capT;
      cl[s] = cum; va[s] = value - F * L; best[s] = npv - fixedCostPv(F, L, rate);
    }
    for (let s = 0; s < S; s++) {
      let w = 0, c2 = 0;
      const ob = byBench!;
      for (let k = 0; k < ob.length; k++) {
        const b = ob[k];
        if (sOf[b] > s) continue;
        const y = Math.floor((c2 + clean[b] / 2) / capT) + 1;
        const v = pm ? val[b] + (pm.mult[Math.min(y, PH) - 1] - 1) * clean[b] * revT : val[b];
        w += v * (y < df.length ? df[y] : 1 / Math.pow(1 + rate, y));
        c2 += clean[b];
      }
      worst[s] = w - fixedCostPv(F, c2 / capT, rate);
    }
    return { cleanT: cl, value: va, best, worst };
  };
  const bcmOf = (o: Int32Array) => { let s = 0; for (let q = 0; q < o.length; q++) s += bm.bcm[o[q]]; return s; };

  // base model
  setValues(bm.coalBcm);
  const baseLg = evalPit(lgOrder), baseDesign = designOrder ? evalPit(designOrder) : null;
  const baseShells = sh ? evalShells() : null;
  const pits: PitRisk[] = [{ name: fRf >= 1 - 1e-9 ? 'LG pit (base model) = final pit' : 'LG pit (base model)', base: { ...baseLg, bcm: bcmOf(lgOrder) }, cleanT: [], value: [], npv: [] }];
  const orders: Int32Array[] = [lgOrder];
  if (finalOrder) { const e = evalPit(finalOrder); pits.push({ name: `Final pit (RF ${fRf.toFixed(2)} shell)`, base: { ...e, bcm: bcmOf(finalOrder) }, cleanT: [], value: [], npv: [] }); orders.push(finalOrder); }
  if (designOrder && baseDesign) { pits.push({ name: 'Design pit shell', base: { ...baseDesign, bcm: bcmOf(designOrder) }, cleanT: [], value: [], npv: [] }); orders.push(designOrder); }
  const shells = sh && baseShells ? { rfs: sh.rfs, base: baseShells, cleanT: [] as number[][], value: [] as number[][], best: [] as number[][], worst: [] as number[][] } : null;

  // Stage A: every realisation, fixed pits; and the mean coal per block for Stage B
  const meanCoal = new Float64Array(bm.n);
  let baseSum = 0;
  for (let b = 0; b < bm.n; b++) baseSum += bm.coalBcm[b];
  const modelClean = { base: baseSum * kc, real: [] as number[] };
  const coals: Float32Array[] = []; // kept for the second pass (Stage B pit) and Stage C
  const mults: Float64Array[] = [];
  const doC = geo && mapN > 0;
  for (let k = 0; k < p.n; k++) {
    progress?.(`Realisation ${k + 1} of ${p.n}`, (doC ? 0.35 : geo ? 0.65 : 1) * k / p.n);
    let t = performance.now();
    let coal: Float64Array = bm.coalBcm;
    if (geo) {
      const f = fields(ctx, k);
      tm.fields += performance.now() - t; t = performance.now();
      coal = realCoal(ctx, f);
      tm.coal += performance.now() - t; t = performance.now();
    }
    let sum = 0;
    for (let b = 0; b < bm.n; b++) { meanCoal[b] += coal[b] / p.n; sum += coal[b]; }
    modelClean.real.push(sum * kc);
    if (geo) coals.push(Float32Array.from(coal));
    if (withPrice) { const m = priceMult(pp, p.seed, k, PH); mults.push(m); pm = { mult: m, revT }; }
    setValues(coal);
    pits.forEach((pt, q) => {
      const e = evalPit(orders[q]);
      pt.cleanT.push(e.cleanT); pt.value.push(e.value); pt.npv.push(e.npv);
    });
    if (shells) {
      const e = evalShells();
      shells.cleanT.push(e.cleanT); shells.value.push(e.value); shells.best.push(e.best); shells.worst.push(e.worst);
    }
    tm.eval += performance.now() - t;
  }

  // Stage B: LG on the expected block value (value is linear in coal, so E[value] = value of the mean coal). Only
  // when the seams vary: the LG pit is undiscounted at the base price, so a price path alone does not move it.
  pm = null;
  let t = performance.now();
  let stageB: UncResult['stageB'] = null;
  if (geo) {
    progress?.('Stage B: LG on the expected block value', doC ? 0.35 : 0.65);
    setValues(meanCoal);
    const sol = solvePit(bm, r.slopes, val, r.forbidden);
    const bOrder = benchOrder((b) => !!sol.inPit[b]);
    tm.stageB = performance.now() - t;
    setValues(bm.coalBcm);
    const baseB = evalPit(bOrder);
    const pB: PitRisk = { name: 'Expected-value LG pit (Stage B)', base: { ...baseB, bcm: bcmOf(bOrder) }, cleanT: [], value: [], npv: [] };
    t = performance.now();
    for (let k = 0; k < p.n; k++) {
      const cf = coals[k];
      for (let b = 0; b < bm.n; b++) { val[b] = v0[b] + cf[b] * dv[b]; clean[b] = cf[b] * kc; }
      pm = withPrice ? { mult: mults[k], revT } : null;
      const e = evalPit(bOrder);
      pB.cleanT.push(e.cleanT); pB.value.push(e.value); pB.npv.push(e.npv);
    }
    pm = null;
    tm.eval += performance.now() - t;
    pits.push(pB);

    const sb = { both: { bcm: 0, cleanT: 0 }, bOnly: { bcm: 0, cleanT: 0 }, lgOnly: { bcm: 0, cleanT: 0 }, meanCoalRatio: 0 };
    let mc = 0, bc = 0;
    for (let b = 0; b < bm.n; b++) {
      mc += meanCoal[b]; bc += bm.coalBcm[b];
      const a = r.inLg[b], m = sol.inPit[b];
      const x = a && m ? sb.both : m ? sb.bOnly : a ? sb.lgOnly : null;
      if (x) { x.bcm += bm.bcm[b]; x.cleanT += bm.coalBcm[b] * kc; }
    }
    sb.meanCoalRatio = bc > 0 ? mc / bc : NaN;
    stageB = sb;
  }

  // Stage C: LG on each realisation
  let stageC: UncResult['stageC'] = null;
  const nC = geo ? Math.min(p.n, Math.max(0, Math.round(mapN))) : 0;
  if (nC > 0) {
    t = performance.now();
    const g = r.dep.grid;
    const cnt = new Float32Array(g.nx * g.ny);
    const lo = new Float32Array(g.nx * g.ny).fill(Infinity), hi = new Float32Array(g.nx * g.ny).fill(-Infinity);
    const floor = new Float32Array(g.nx * g.ny);
    const sc = { n: nC, prob: cnt, floorRange: new Float32Array(g.nx * g.ny).fill(NaN), cleanT: [] as number[], value: [] as number[], bcm: [] as number[] };
    const seen = new Uint8Array(g.nx * g.ny);
    for (let k = 0; k < nC; k++) {
      progress?.(`Stage C: LG on realisation ${k + 1} of ${nC}`, 0.5 + 0.5 * k / nC);
      const cf = coals[k];
      for (let b = 0; b < bm.n; b++) { val[b] = v0[b] + cf[b] * dv[b]; clean[b] = cf[b] * kc; }
      const s2 = solvePit(bm, r.slopes, val, r.forbidden);
      seen.fill(0);
      floor.fill(Infinity);
      let cl = 0, va = 0, bcm = 0;
      for (let b = 0; b < bm.n; b++) if (s2.inPit[b]) {
        const c = bm.col[b];
        seen[c] = 1; cl += clean[b]; va += val[b]; bcm += bm.bcm[b];
        const z = bm.zBase + bm.k[b] * bm.bh;
        if (z < floor[c]) floor[c] = z;
      }
      // a column not mined counts as floor = topo for the range
      for (let c = 0; c < seen.length; c++) {
        cnt[c] += seen[c];
        const f = seen[c] ? floor[c] : r.dep.topo[c];
        if (f < lo[c]) lo[c] = f;
        if (f > hi[c]) hi[c] = f;
      }
      sc.cleanT.push(cl); sc.value.push(va - F * (cl / capT)); sc.bcm.push(bcm);
    }
    for (let c = 0; c < cnt.length; c++) {
      cnt[c] /= nC;
      if (cnt[c] > 0) sc.floorRange[c] = hi[c] - lo[c];
    }
    stageC = sc;
    tm.stageC = performance.now() - t;
  }
  tm.total = performance.now() - T0;
  let price: UncResult['price'] = null;
  if (withPrice) {
    const life = Math.max(1, Math.ceil(pits[0].base.cleanT / capT));
    const H = Math.min(PH, life + 2);
    const usd = mults.map((m) => Array.from(m.subarray(0, H), (x) => x * pp.base));
    const nm = pricePathMean(pp, H);
    price = {
      params: pp, sdLong: stationarySd(pp),
      years: Array.from({ length: H }, (_, y) => { const v = usd.map((u) => u[y]); return { year: y + 1, p10: pct(v, 10), p50: pct(v, 50), p90: pct(v, 90), expected: nm[y] }; }),
      avg: usd.map((u) => u.slice(0, life).reduce((a, x) => a + x, 0) / life),
    };
  }
  return {
    source: src, price,
    p, strikeAz: ctx.strikeAz, dipR: ctx.dipR, clipped: ctx.gen.clipped, field: { nx: ctx.fx, ny: ctx.fy, m1: ctx.gen.m1, m2: ctx.gen.m2 },
    pits, shells, modelClean, stageB, stageC, times: tm,
  };
}
