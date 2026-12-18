import type { Inputs } from './types';
import { normals, rng } from './stochastic';

/*
 * Coal price uncertainty (MIME325 price simulation, mean reversion): the log price follows an Ornstein-Uhlenbeck
 * process sampled once a year,
 *   x_y = ln m + (x_{y-1} - ln m) e^{-θ} + s ε_y,   θ = ln 2 / half-life,   ε_y ~ N(0, 1),
 * where s is the yearly shock (standard deviation of the log price change of one year when the price is at its mean)
 * and m = P̄ e^{-sd²/2}, sd = s / sqrt(1 - e^{-2θ}) the long-run spread of the log price, so that the long-run
 * EXPECTED price is the input mean P̄ (a lognormal's mean is its median times e^{sd²/2}). Year 0 is the start price; year y is the average price of year y (approximated by
 * the end-of-year value). The block values use the base clean coal price P, so each path is turned into revenue
 * multipliers r_y = P_y / P (exchange rate fixed).
 */

export interface PriceParams { start: number; mean: number; sigma: number; halfLife: number; base: number }

export const priceParams = (inp: Inputs): PriceParams => ({
  base: inp.priceUsd,
  start: inp.priceStart > 0 ? inp.priceStart : inp.priceUsd,
  mean: inp.priceMean > 0 ? inp.priceMean : inp.priceUsd,
  sigma: Math.max(0, inp.priceSigma),
  halfLife: Math.max(0.01, inp.priceHalfLife),
});

/** Which uncertainty the Uncertainty tab, the risk check and the stochastic schedule use. */
export type UncSource = 'geo' | 'price' | 'both';
export const uncSource = (inp: Inputs): UncSource => (inp.uncSource === 'price' || inp.uncSource === 'both' ? inp.uncSource : 'geo');
export const usesGeo = (s: UncSource) => s !== 'price';
export const usesPrice = (s: UncSource) => s !== 'geo';

/**
 * Price path k (USD / clean t) for years 1..H. Path k is fixed by the seed and k alone, so realisation k of the
 * Uncertainty tab, the risk check and the stochastic schedule all see the same prices.
 */
export function pricePath(p: PriceParams, seed: number, k: number, H: number): Float64Array {
  const g = normals(rng((Math.imul(seed | 0, 2654435761) ^ Math.imul(k + 1, 40503) ^ 0x5bd1e995) >>> 0));
  const a = Math.exp(-Math.LN2 / p.halfLife);
  const lm = logCentre(p);
  let x = Math.log(Math.max(1e-9, p.start));
  const out = new Float64Array(H);
  for (let y = 0; y < H; y++) {
    x = lm + (x - lm) * a + p.sigma * g();
    out[y] = Math.exp(x);
  }
  return out;
}

/** Revenue multipliers r_y = P_y / base price for years 1..H (index y-1). */
export function priceMult(p: PriceParams, seed: number, k: number, H: number): Float64Array {
  const path = pricePath(p, seed, k, H);
  for (let y = 0; y < H; y++) path[y] /= Math.max(1e-9, p.base);
  return path;
}

/** Log of the median the paths revert to: ln P̄ - sd²/2, so the long-run expected price is P̄. */
const logCentre = (p: PriceParams) => Math.log(Math.max(1e-9, p.mean)) - 0.5 * stationarySd(p) ** 2;

/**
 * Expected price of year y (index y-1): E[P_y] = exp(m_y + v_y / 2), with m_y = c + (x_0 - c) a^y the mean and
 * v_y = s² (1 - a^{2y}) / (1 - a²) the variance of the log price after y years (c = logCentre, a = e^{-θ}).
 */
export function pricePathMean(p: PriceParams, H: number): Float64Array {
  const a = Math.exp(-Math.LN2 / p.halfLife);
  const c = logCentre(p);
  const x0 = Math.log(Math.max(1e-9, p.start));
  const out = new Float64Array(H);
  for (let y = 1; y <= H; y++) {
    const m = c + (x0 - c) * Math.pow(a, y);
    const v = (p.sigma ** 2 * (1 - Math.pow(a, 2 * y))) / Math.max(1e-12, 1 - a * a);
    out[y - 1] = Math.exp(m + v / 2);
  }
  return out;
}

/** Long-run (stationary) standard deviation of the log price: s / sqrt(1 - e^{-2θ}). */
export const stationarySd = (p: PriceParams) => p.sigma / Math.sqrt(Math.max(1e-12, 1 - Math.exp((-2 * Math.LN2) / p.halfLife)));

/**
 * Fit the mean-reverting model to a yearly price history (MIME325, after Blanco & Soronow 2001): regress the change
 * of the log price on the previous log price, Δx_t = c + b x_{t-1} + e_t. Then e^{-θ} = 1 + b, half-life = ln 2 / θ,
 * long-run mean price = exp(-c / b + sd²/2) (sd = long-run spread of the log price), and the yearly shock σ = standard
 * error of the regression (STEYX).
 * Returns null when there are fewer than 4 prices or no pull back to a mean (b >= 0, b <= -1, or a half-life over 100
 * years).
 */
export function fitPrice(prices: number[]): { mean: number; sigma: number; halfLife: number; n: number; b: number } | null {
  const p = prices.filter((x) => Number.isFinite(x) && x > 0);
  if (p.length < 4) return null;
  const X: number[] = [], Y: number[] = [];
  for (let i = 1; i < p.length; i++) { X.push(Math.log(p[i - 1])); Y.push(Math.log(p[i]) - Math.log(p[i - 1])); }
  const n = X.length;
  const mx = X.reduce((a, x) => a + x, 0) / n, my = Y.reduce((a, y) => a + y, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (X[i] - mx) * (Y[i] - my); sxx += (X[i] - mx) ** 2; }
  if (sxx <= 0) return null;
  const b = sxy / sxx, c = my - b * mx;
  if (!(b < 0 && b > -1)) return null;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (Y[i] - c - b * X[i]) ** 2;
  const sigma = Math.sqrt(sse / Math.max(1, n - 2));
  const theta = -Math.log(1 + b);
  // -c/b is the log the history reverts to (a median); the long-run mean price is that times e^{sd²/2}
  const sd = sigma / Math.sqrt(1 - (1 + b) ** 2);
  const mean = Math.exp(-c / b + 0.5 * sd * sd), halfLife = Math.LN2 / theta;
  // a pull back slower than 100 years half-life is no mean reversion in this data
  if (!Number.isFinite(mean) || !(halfLife < 100)) return null;
  return { mean, sigma, halfLife, n: p.length, b };
}
