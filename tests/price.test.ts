import { describe, expect, it } from 'vitest';
import { priceMult, priceParams, pricePath, pricePathMean, stationarySd } from '../src/core/price';
import { DEFAULT_INPUTS } from '../src/core/inputs';
import { runLg } from '../src/core/lg';
import { runShells } from '../src/core/shells';
import { runUncertainty } from '../src/core/stochastic';
import type { Deposit, Inputs } from '../src/core/types';

/** Same synthetic deposit as the stochastic tests (generic numbers). */
function testDeposit(nx = 24, ny = 16, dx = 25): Deposit {
  const topo = new Float64Array(nx * ny);
  const iv: number[][] = [];
  const tan = Math.tan((20 * Math.PI) / 180);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      topo[c] = 1000 + 2 * j;
      const hw = 990 - i * dx * tan;
      iv[c] = hw - 3 > 1000 - 300 ? [hw - 3, Math.min(hw, topo[c])] : [];
    }
  return { name: 'test', grid: { x0: 0, y0: 0, dx, nx, ny }, topo, seams: [{ name: 'A', color: '#000', intervals: iv }] };
}
const INP: Inputs = { ...DEFAULT_INPUTS, blockSize: 25, benchRefElevation: 1000, maxDepth: 300, plantElevation: 1000, plantDistNorth: 4, plantDistSouth: 8, uncReal: 4, rfMin: 0.6, rfMax: 1.2, rfStep: 0.2 };

describe('coal price paths', () => {
  it('no volatility: the path goes from the start to the mean with the half-life', () => {
    const p = priceParams({ ...INP, priceStart: 100, priceMean: 200, priceSigma: 0, priceHalfLife: 2 });
    const x = pricePath(p, 1, 0, 6);
    // log gap halves every 2 years
    const gap = (y: number) => Math.log(200) - Math.log(x[y - 1]);
    expect(gap(2) / Math.log(2)).toBeCloseTo(0.5, 10);
    expect(gap(4) / Math.log(2)).toBeCloseTo(0.25, 10);
    pricePathMean(p, 6).forEach((v, i) => expect(v).toBeCloseTo(x[i], 9));
  });
  it('long-run mean price = the input mean; spread of the log price and the expected path match the formulas', () => {
    const p = priceParams({ ...INP, priceStart: 100, priceMean: 150, priceSigma: 0.3, priceHalfLife: 2 });
    let s = 0, s2 = 0, n = 0, sp = 0;
    const e3 = new Float64Array(30);
    for (let k = 0; k < 8000; k++) {
      const x = pricePath(p, 7, k, 30);
      const l = Math.log(x[29]);
      s += l; s2 += l * l; n++; sp += x[29];
      for (let y = 0; y < 30; y++) e3[y] += x[y];
    }
    expect(sp / n / 150).toBeGreaterThan(0.97); expect(sp / n / 150).toBeLessThan(1.03);
    const ex = pricePathMean(p, 30);
    for (const y of [0, 2, 5, 29]) { expect(e3[y] / n / ex[y]).toBeGreaterThan(0.97); expect(e3[y] / n / ex[y]).toBeLessThan(1.03); }
    expect(Math.sqrt(s2 / n - (s / n) ** 2) / stationarySd(p)).toBeGreaterThan(0.95);
    expect(Math.sqrt(s2 / n - (s / n) ** 2) / stationarySd(p)).toBeLessThan(1.05);
  });
  it('same seed and k give the same path; different k differ', () => {
    const p = priceParams({ ...INP, priceSigma: 0.3 });
    expect(Array.from(pricePath(p, 3, 5, 10))).toEqual(Array.from(pricePath(p, 3, 5, 10)));
    expect(pricePath(p, 3, 5, 10)[0]).not.toBe(pricePath(p, 3, 6, 10)[0]);
  });
  it('price only with no volatility at the base price: every realisation equals the base model', () => {
    const inp = { ...INP, uncSource: 'price', priceSigma: 0 };
    for (const m of priceMult(priceParams(inp), 1, 0, 5)) expect(m).toBeCloseTo(1, 12);
    const r = runLg(testDeposit(), inp);
    const sh = runShells(r, inp);
    const u = runUncertainty(r, sh, inp, 2);
    expect(u.stageB).toBeNull();
    expect(u.stageC).toBeNull();
    for (const pt of u.pits) for (const v of pt.npv) expect(v).toBeCloseTo(pt.base.npv, 2);
    u.shells!.best.forEach((row) => row.forEach((v, s) => expect(v).toBeCloseTo(sh.best[s], 2)));
  });
  it('a price 10% higher in every year raises the NPV by 10% of the discounted revenue', () => {
    const inp = { ...INP, uncSource: 'price', priceSigma: 0, priceStart: INP.priceUsd * 1.1, priceMean: INP.priceUsd * 1.1 };
    const r = runLg(testDeposit(), inp);
    const u = runUncertainty(r, null, inp, 0);
    const up = runUncertainty(r, null, { ...inp, uncSource: 'geo', sigmaZ0: 0, sigmaZ500: 0, sigmaT0: 0, sigmaT500: 0, priceUsd: INP.priceUsd * 1.1 }, 0);
    // same pit order valued at 1.1 x price (the pit is the base LG pit in both)
    expect(u.pits[0].npv[0]).toBeCloseTo(up.pits[0].base.npv, 0);
  });
});

describe('fitting the price model to a history', () => {
  it('recovers the parameters of a long simulated path', () => {
    const p = priceParams({ ...INP, priceStart: 150, priceMean: 180, priceSigma: 0.25, priceHalfLife: 1.5 });
    const x = Array.from(pricePath(p, 11, 0, 3000));
    const f = (window0: number[]) => import('../src/core/price').then((m) => m.fitPrice(window0));
    return f(x).then((r) => {
      expect(r).not.toBeNull();
      expect(r!.halfLife).toBeGreaterThan(1.3); expect(r!.halfLife).toBeLessThan(1.7);
      expect(r!.sigma).toBeGreaterThan(0.24); expect(r!.sigma).toBeLessThan(0.26);
      expect(r!.mean / 180).toBeGreaterThan(0.95); expect(r!.mean / 180).toBeLessThan(1.05);
    });
  });
  it('no mean reversion (a steady rise) gives null', async () => {
    const { fitPrice } = await import('../src/core/price');
    expect(fitPrice([100, 110, 121, 133.1, 146.41, 161.05])).toBeNull();
    expect(fitPrice([100, 120])).toBeNull();
  });
});
