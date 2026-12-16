import { describe, expect, it } from 'vitest';
import { runLg } from '../src/core/lg';
import { fineFactors, phasesValid, runPushbacks } from '../src/core/pushbacks';
import { DEFAULT_INPUTS } from '../src/core/inputs';
import { fixedCostPv } from '../src/core/shells';
import type { Deposit, Inputs } from '../src/core/types';

/** Synthetic deposit: sloping topo, one seam dipping to the east (default 20 deg, 3 m thick). */
function testDeposit(nx = 24, ny = 16, dx = 25, dip = 20, thick = 3): Deposit {
  const n = nx * ny;
  const topo = new Float64Array(n);
  const iv: number[][] = [];
  const tan = Math.tan((dip * Math.PI) / 180);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      topo[c] = 1000 + 2 * j;
      const hw = 990 - i * dx * tan;
      iv[c] = hw - thick > 1000 - 300 ? [hw - thick, Math.min(hw, topo[c])] : [];
    }
  return { name: 'test', grid: { x0: 0, y0: 0, dx, nx, ny }, topo, seams: [{ name: 'A', color: '#000', intervals: iv }] };
}
const INP: Inputs = { ...DEFAULT_INPUTS, benchRefElevation: 1000, maxDepth: 300, plantElevation: 1000, plantDistNorth: 4, plantDistSouth: 8 };


describe('pushbacks', () => {
  it('fine revenue factors end at the final factor exactly', () => {
    expect(fineFactors(0.3, 0.1, 0.65)).toEqual([0.3, 0.4, 0.5, 0.6, 0.65]);
    const f = fineFactors(0.3, 0.1);
    expect(f[0]).toBe(0.3);
    expect(f[f.length - 1]).toBe(1);
    expect(f.length).toBe(8);
  });
  it('phases cover the LG pit, can be mined in order, and keep the LG value', () => {
    const dep = testDeposit(30, 24, 25, 10, 12);
    const inp: Inputs = { ...INP, rfMin: 0.4, pbRfStep: 0.05, nPushbacks: 3, pbMinWidth: 50, plantCapacity: 0.05 };
    const r = runLg(dep, inp);
    const pb = runPushbacks(r, inp);
    expect(pb.plans.length).toBe(4);
    for (const p of pb.plans) {
      let inPit = 0, inPhase = 0;
      for (let b = 0; b < r.bm.n; b++) { if (r.inLg[b]) inPit++; if (p.phaseOf[b] !== 255) inPhase++; if (!r.inLg[b]) expect(p.phaseOf[b]).toBe(255); }
      expect(inPhase).toBe(inPit);
      expect(phasesValid(r, p.phaseOf)).toBe(true);
      const v = p.phases.reduce((a, x) => a + x.value, 0);
      expect(v).toBeCloseTo(r.lg.value, 0);
      expect(p.phases.length).toBeLessThanOrEqual(3);
    }
    // the highest-NPV rule is at least as good as the equal-coal rule before the width rule
    const best = (rule: string) => Math.max(...pb.plans.filter((p) => p.rule === rule).map((p) => p.npvChosen));
    expect(best('npv')).toBeGreaterThanOrEqual(best('equal') - 1e-6);
  });
  it('a final pit below RF 1 is a smaller shell inside the LG pit, and the phases cover exactly it', () => {
    const dep = testDeposit(30, 24, 25, 10, 12);
    const inp: Inputs = { ...INP, rfMin: 0.4, pbRfStep: 0.05, nPushbacks: 3, pbMinWidth: 0, plantCapacity: 0.05, pbFinalRf: 0.7 };
    const r = runLg(dep, inp);
    const pb = runPushbacks(r, inp);
    expect(pb.rfs[pb.rfs.length - 1]).toBe(0.7);
    for (const p of pb.plans) {
      let n = 0;
      for (let b = 0; b < r.bm.n; b++) if (p.phaseOf[b] !== 255) { n++; expect(r.inLg[b]).toBe(1); }
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(r.inLg.reduce((a: number, x: number) => a + x, 0));
      expect(phasesValid(r, p.phaseOf)).toBe(true);
    }
  });
  it('with no width rule, the NPV of the chosen boundaries equals the NPV of mining the phases in order', () => {
    const dep = testDeposit(30, 24, 25, 10, 12);
    const inp: Inputs = { ...INP, rfMin: 0.4, pbRfStep: 0.05, nPushbacks: 3, pbMinWidth: 0, plantCapacity: 0.05 };
    const pb = runPushbacks(runLg(dep, inp), inp);
    for (const p of pb.plans) { expect(p.phases.every((x) => x.blocks > 0)).toBe(true); expect(p.npv).toBeCloseTo(p.npvChosen, 0); }
  });
  it('takes off the discounted fixed cost over the life of the final pit, as the shells do', () => {
    const dep = testDeposit(30, 24, 25, 10, 12);
    const inp: Inputs = { ...INP, rfMin: 0.4, pbRfStep: 0.05, nPushbacks: 3, pbMinWidth: 0, plantCapacity: 0.05 };
    const r = runLg(dep, inp);
    const a = runPushbacks(r, inp);
    const b = runPushbacks(r, { ...inp, fixedCost: 5 });
    const L = a.plans[0].years.reduce((x, y) => x + y, 0);
    const pv = fixedCostPv(5e6, L, inp.discountRate);
    expect(pv).toBeGreaterThan(0);
    expect(a.best - b.best).toBeCloseTo(pv, 0);
    expect(a.worst - b.worst).toBeCloseTo(pv, 0);
    a.plans.forEach((p, k) => expect(p.npv - b.plans[k].npv).toBeCloseTo(pv, 0));
    const dcf = b.plans[0].yearly.reduce((x, y) => x + y.dcf, 0);
    expect(dcf).toBeCloseTo(b.plans[0].npv, -1);
  });

  it('never makes an empty phase, even when one block holds more coal than a phase should', () => {
    const dep = testDeposit(30, 24, 25); // a tiny LG pit
    const inp: Inputs = { ...INP, rfMin: 0.4, pbRfStep: 0.05, nPushbacks: 3, pbMinWidth: 0, plantCapacity: 0.05 };
    const pb = runPushbacks(runLg(dep, inp), inp);
    for (const p of pb.plans) { expect(p.phases.every((x) => x.blocks > 0)).toBe(true); expect(Number.isFinite(p.npvChosen)).toBe(true); }
  });
});
