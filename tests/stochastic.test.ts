import { describe, expect, it } from 'vitest';
import { blockValue, plantDistance } from '../src/core/blocks';
import { runLg } from '../src/core/lg';
import { runShells } from '../src/core/shells';
import { FieldGen, normals, pct, realCoal, rng, runUncertainty, sigmaAt, spherical, uncContext, valueParts } from '../src/core/stochastic';
import { DEFAULT_INPUTS } from '../src/core/inputs';
import { buildBlocks } from '../src/core/blocks';
import { coneCoverage } from '../src/core/slopes';
import type { Deposit, Inputs } from '../src/core/types';

/** Synthetic deposit (generic numbers): sloping topo, one seam dipping 20 deg to the east, 3 m thick. */
function testDeposit(nx = 24, ny = 16, dx = 25): Deposit {
  const n = nx * ny;
  const topo = new Float64Array(n);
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
const INP: Inputs = { ...DEFAULT_INPUTS, blockSize: 25, benchRefElevation: 1000, maxDepth: 300, plantElevation: 1000, plantDistNorth: 4, plantDistSouth: 8, uncReal: 4 };
const ZERO: Partial<Inputs> = { sigmaZ0: 0, sigmaZ500: 0, sigmaT0: 0, sigmaT500: 0 };

describe('random numbers and fields', () => {
  it('normals have mean 0 and variance 1', () => {
    const z = normals(rng(3));
    let s = 0, s2 = 0;
    const n = 40000;
    for (let i = 0; i < n; i++) { const x = z(); s += x; s2 += x * x; }
    expect(Math.abs(s / n)).toBeLessThan(0.02);
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.03);
  });
  it('spherical correlation', () => {
    expect(spherical(0)).toBe(1);
    expect(spherical(0.5)).toBeCloseTo(0.3125, 10);
    expect(spherical(1)).toBe(0);
    expect(spherical(2)).toBe(0);
    expect(sigmaAt(1, 6, 250, 500)).toBeCloseTo(3.5, 10);
    expect(sigmaAt(1, 6, 900, 500)).toBe(6);
    expect(sigmaAt(1, 6, -5, 500)).toBe(1);
  });
  it('fields have variance 1 and the anisotropic spherical correlation (strike north, 400 m; dip 200 m)', () => {
    const nx = 40, ny = 40, dx = 25;
    const gen = new FieldGen(nx, ny, dx, 400, 200, 0);
    const z = normals(rng(11));
    const acc = { v: 0, n: 0, n8: 0, e4: 0, e20: 0, cn: 0, ce: 0, ce20: 0 };
    for (let rep = 0; rep < 150; rep++)
      for (const f of gen.pair(z))
        for (let j = 0; j < ny; j++)
          for (let i = 0; i < nx; i++) {
            const a = f[j * nx + i];
            acc.v += a * a; acc.n++;
            if (j + 8 < ny) { acc.n8 += a * f[(j + 8) * nx + i]; acc.cn++; }
            if (i + 4 < nx) { acc.e4 += a * f[j * nx + i + 4]; acc.ce++; }
            if (i + 20 < nx) { acc.e20 += a * f[j * nx + i + 20]; acc.ce20++; }
          }
    expect(acc.v / acc.n).toBeGreaterThan(0.93);
    expect(acc.v / acc.n).toBeLessThan(1.07);
    expect(acc.n8 / acc.cn).toBeCloseTo(0.3125, 1); // 200 m along strike = half the 400 m range
    expect(acc.e4 / acc.ce).toBeCloseTo(0.3125, 1); // 100 m along dip = half the 200 m range
    expect(Math.abs(acc.e20 / acc.ce20)).toBeLessThan(0.06); // 500 m along dip: beyond the range
  });
});

describe('seam realisations', () => {
  const dep = testDeposit();
  it('zero sigma gives the base coal per block (also with an oxidised depth)', () => {
    const inp = { ...INP, ...ZERO, oxDepth: 12 };
    const r = runLg(dep, inp);
    const ctx = uncContext(r, inp);
    const z = new Float32Array(ctx.fx * ctx.fy).fill(1.7);
    const coal = realCoal(ctx, { Z: z, E: [z] });
    for (let b = 0; b < r.bm.n; b++) expect(coal[b]).toBeCloseTo(r.bm.coalBcm[b], 6);
    expect(realCoal(ctx, null)).toEqual(Float64Array.from(r.bm.coalBcm));
  });
  it('thickness error +10% everywhere adds 10% coal; a uniform 5 m shift up keeps the total', () => {
    const inp = { ...INP, ...ZERO, sigmaT0: 0.1, sigmaT500: 0.1 };
    const r = runLg(dep, inp);
    const ctx = uncContext(r, inp);
    const one = new Float32Array(ctx.fx * ctx.fy).fill(1), zero = new Float32Array(ctx.fx * ctx.fy);
    const sum = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0);
    const base = sum(r.bm.coalBcm);
    expect(sum(realCoal(ctx, { Z: zero, E: [one] })) / base).toBeCloseTo(1.1, 9);
    const inp2 = { ...INP, ...ZERO, sigmaZ0: 5, sigmaZ500: 5 };
    const ctx2 = uncContext(r, inp2);
    // 5 m up: the seam stays below topo (a shift down can push the deepest coal below the lowest block, where it is lost)
    const up = new Float32Array(ctx.fx * ctx.fy).fill(1);
    expect(sum(realCoal(ctx2, { Z: up, E: [zero] })) / base).toBeCloseTo(1, 6);
  });
  it('block value is linear in coal: v0 + coal x dv', () => {
    const r = runLg(dep, INP);
    const { v0, dv, kc } = valueParts(r, INP);
    const km = plantDistance(r.dep, INP);
    for (let b = 0; b < r.bm.n; b += 7) {
      const v = blockValue(r.bm, b, r.dep, INP, km);
      expect(v0[b] + r.bm.coalBcm[b] * dv[b]).toBeCloseTo(v.value, 4);
      expect(r.bm.coalBcm[b] * kc).toBeCloseTo(v.cleanT, 6);
    }
  });
  it('zero sigma: every realisation equals the base model, which equals the LG and shell results', () => {
    const inp = { ...INP, ...ZERO, rfMin: 0.6, rfMax: 1.2, rfStep: 0.2 };
    const r = runLg(dep, inp);
    const sh = runShells(r, inp);
    const u = runUncertainty(r, sh, inp, 2);
    const lg = u.pits[0];
    expect(lg.base.value).toBeCloseTo(r.lg.value, 2);
    expect(lg.base.cleanT).toBeCloseTo(r.lg.cleanT, 4);
    for (const x of lg.value) expect(x).toBeCloseTo(lg.base.value, 2);
    u.shells!.base.best.forEach((b, s) => expect(b).toBeCloseTo(sh.best[s], 2));
    u.shells!.base.worst.forEach((w, s) => expect(w).toBeCloseTo(sh.worst[s], 2));
    expect(u.stageB!.bOnly.bcm + u.stageB!.lgOnly.bcm).toBe(0);
    expect(u.stageC!.value[0]).toBeCloseTo(r.lg.value, 2);
    for (const p of u.stageC!.prob) expect(p === 0 || p === 1).toBe(true);
    for (const f of u.stageC!.floorRange) expect(Number.isNaN(f) || f === 0).toBe(true);
  });
  it('same seed gives the same realisations; σ > 0 spreads the values', () => {
    const r = runLg(dep, INP);
    const a = runUncertainty(r, null, INP, 0), b = runUncertainty(r, null, INP, 0);
    expect(a.pits[0].value).toEqual(b.pits[0].value);
    expect(new Set(a.pits[0].value.map((x) => Math.round(x))).size).toBeGreaterThan(1);
  });
  it('percentiles by linear interpolation', () => {
    expect(pct([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(pct([10, 0], 10)).toBeCloseTo(1, 10);
    expect(pct([0, 10, 20, 30, 40, 50, 60, 70, 80, 90], 90)).toBeCloseTo(81, 10);
  });
});

describe('review fixes', () => {
  it('oxidised depth removes the coal within that depth of topo', () => {
    const dep = testDeposit();
    const a = buildBlocks(dep, INP), b = buildBlocks(dep, { ...INP, oxDepth: 12 });
    const sum = (x: Float64Array) => x.reduce((s, v) => s + v, 0);
    // the test seam: HW at 990 - i * dx tan20, topo 1000 + 2j: only columns whose HW is within 12 m of topo lose coal
    let want = 0;
    const tan = Math.tan((20 * Math.PI) / 180);
    for (let j = 0; j < 16; j++) for (let i = 0; i < 24; i++) {
      const hw = 990 - i * 25 * tan, fw = hw - 3, top = 1000 + 2 * j - 12;
      if (fw > 700) want += Math.max(0, Math.min(hw, top) - fw) >= 0.95 ? Math.max(0, Math.min(hw, top) - fw) * 625 : 0;
    }
    expect(sum(b.coalBcm)).toBeCloseTo(want, 3);
    expect(sum(b.coalBcm)).toBeLessThan(sum(a.coalBcm));
  });
  it('cone coverage: a 6-bench pattern on 40 m blocks misses part of a 45 deg cone, 12 benches reach it', () => {
    // just above 45 deg (45.01) a 12-bench pattern misses part of the cone 60 benches up; 30 benches is close to exact
    expect(coneCoverage(45.01, { fw: null, upDipAz: 0 }, 15, 40, 12, 60)).toBeLessThan(0.97);
    expect(coneCoverage(45.01, { fw: null, upDipAz: 0 }, 15, 40, 30, 60)).toBeGreaterThan(0.985);
    expect(coneCoverage(45, { fw: 30, upDipAz: 90 }, 15, 40, 30, 60)).toBeGreaterThan(0.985);
  });
});
