import { describe, expect, it } from 'vitest';
import { runLg } from '../src/core/lg';
import { runPushbacks } from '../src/core/pushbacks';
import { parseRamp, runSchedule, schedViz } from '../src/core/schedule';
import { DEFAULT_INPUTS } from '../src/core/inputs';
import type { Deposit, Inputs } from '../src/core/types';
import { runOptimise } from '../src/core/optimise';
import { highsSolver } from '../src/core/highsSolve';
import highsLoader from 'highs';
import { flatCum, replay, riskPrep, unitSums } from '../src/core/schedRisk';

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

describe('yearly schedule', () => {
  it('parses the ramp-up list', () => {
    expect(parseRamp('40, 60, 80')).toEqual([0.4, 0.6, 0.8]);
    expect(parseRamp('')).toEqual([]);
    expect(parseRamp('50;75')).toEqual([0.5, 0.75]);
  });
  const dep = testDeposit(30, 24, 25, 10, 12);
  const inp: Inputs = { ...INP, rfMin: 0.4, pbRfStep: 0.05, nPushbacks: 3, pbMinWidth: 0, plantCapacity: 0.05, schedRamp: '50', schedLag: 2, schedSink: 2, schedMaxStock: 0.01 };
  const r = runLg(dep, inp);
  const pb = runPushbacks(r, inp);
  const plan = pb.plans[pb.chosen.npv];
  const P = plan.phases.length;
  const tot = plan.phases.reduce((a, s) => ({ bcm: a.bcm + s.bcm, clean: a.clean + s.cleanT }), { bcm: 0, clean: 0 });
  for (const cap of [1.5, 0.4]) {
    it(`mines the whole final pit within the rules (cap ${cap} Mbcm/yr)`, () => {
      const s = runSchedule(r, { ...inp, schedBcmCap: cap }, plan.phaseOf, P);
      const bcm = s.years.reduce((a, y) => a + y.bcm, 0), mined = s.years.reduce((a, y) => a + y.minedClean, 0), plant = s.years.reduce((a, y) => a + y.cleanT, 0);
      expect(bcm / tot.bcm).toBeCloseTo(1, 6);
      expect(mined / tot.clean).toBeCloseTo(1, 6);
      expect(plant / tot.clean).toBeCloseTo(1, 6);
      const bh = r.bm.bh;
      s.years.forEach((y, i) => {
        expect(y.bcm).toBeLessThanOrEqual(cap * 1e6 + 1);
        expect(y.cleanT).toBeLessThanOrEqual(y.target + 1);
        expect(y.stock).toBeLessThanOrEqual(inp.schedMaxStock * 1e6 + 1);
        expect(y.target).toBeCloseTo((i === 0 ? 0.5 : 1) * inp.plantCapacity * 1e6, 0);
        expect(y.bcmByPhase.reduce((a, v) => a + v, 0)).toBeCloseTo(y.bcm, 0);
        for (let p = 0; p < P; p++) {
          const prev = i ? s.years[i - 1].floorByPhase[p] : NaN;
          // sinking rate: the floor drops by at most schedSink benches in a year
          if (!Number.isNaN(prev)) expect(prev - y.floorByPhase[p]).toBeLessThanOrEqual(inp.schedSink * bh + 1e-6);
          // bench lag: the phase before has mined at least lag benches deeper, unless it has finished
          if (p > 0 && !Number.isNaN(y.floorByPhase[p]) && s.phaseEnd[p - 1] > y.year)
            expect(y.floorByPhase[p] - y.floorByPhase[p - 1]).toBeGreaterThanOrEqual(inp.schedLag * bh - 1e-6);
        }
      });
      expect(s.maxSink).toBeLessThanOrEqual(inp.schedSink);
      if (!Number.isNaN(s.minLag)) expect(s.minLag).toBeGreaterThanOrEqual(inp.schedLag);
      expect(s.level).toBeLessThanOrEqual(cap * 1e6 + 1);
      const dcf = s.years.reduce((a, y) => a + y.dcf, 0);
      expect(dcf).toBeCloseTo(s.npv, 0);
    });
  }
  it('constant TMM mode: at most the TMM every year, stockpile within its limits, whole pit mined', () => {
    const tmm = 0.6;
    const s = runSchedule(r, { ...inp, schedMode: 'tmm', schedTmm: tmm }, plan.phaseOf, P);
    expect(s.mode).toBe('tmm');
    const mined = s.years.filter((y) => y.bcm > 0);
    mined.forEach((y) => expect(y.bcm).toBeLessThanOrEqual(tmm * 1e6 + 1));
    s.years.forEach((y) => expect(y.stock).toBeLessThanOrEqual(inp.schedMaxStock * 1e6 + 1));
    const going = mined.filter((y) => y.year < s.lastMiningYear);
    going.forEach((y) => { if (y.bcm < tmm * 1e6 * (1 - 1e-4)) expect(s.belowTmmYears).toContain(y.year); });
    expect(s.years.reduce((a, y) => a + y.bcm, 0) / tot.bcm).toBeCloseTo(1, 6);
    expect(s.years.reduce((a, y) => a + y.cleanT, 0) / tot.clean).toBeCloseTo(1, 6);
    expect(s.peakStock).toBeCloseTo(Math.max(...s.years.map((y) => y.stock)), 3);
  });
  it('stockpile minimum: every year ends at or above it unless flagged; the plant is fed first', () => {
    const lim = { ...inp, schedMinStock: 0.01, schedMaxStock: 0.03 };
    const s = runSchedule(r, lim, plan.phaseOf, P);
    s.years.forEach((y) => {
      expect(y.cleanT).toBeLessThanOrEqual(y.target + 1);
      if (y.year < s.lastMiningYear && y.stock < 0.01e6 * (1 - 1e-3)) expect(s.lowStockYears).toContain(y.year);
      expect(y.stock).toBeLessThanOrEqual(0.03e6 + 1);
    });
    expect(s.years.reduce((a, y) => a + y.cleanT, 0) / tot.clean).toBeCloseTo(1, 6);
  });
  it('fixed life mode: the lowest even coal rate that ends mining by the life asked for', () => {
    const coal = runSchedule(r, inp, plan.phaseOf, P);
    const L = coal.lastMiningYear + 4;
    const s = runSchedule(r, { ...inp, schedMode: 'life', schedLife: L }, plan.phaseOf, P);
    expect(s.mode).toBe('life');
    expect(s.lifeOk).toBe(true);
    expect(s.lastMiningYear).toBeLessThanOrEqual(L);
    expect(s.coalRate).toBeLessThan(inp.plantCapacity * 1e6);
    s.years.forEach((y) => expect(y.target).toBeLessThanOrEqual(s.coalRate + 1));
    const impossible = runSchedule(r, { ...inp, schedMode: 'life', schedLife: 1 }, plan.phaseOf, P);
    expect(impossible.lifeOk).toBe(false);
    expect(impossible.coalRate).toBeCloseTo(inp.plantCapacity * 1e6, 0);
  });
  it('even level: no year above it; allowing short years lowers it by at most that many more short years', () => {
    const a = runSchedule(r, { ...inp, schedBcmCap: 0.4, schedShortYears: 0 }, plan.phaseOf, P);
    const b = runSchedule(r, { ...inp, schedBcmCap: 0.4, schedShortYears: 2 }, plan.phaseOf, P);
    const atCap = runSchedule(r, { ...inp, schedBcmCap: 0.4, schedShortYears: 0, schedMode: 'tmm', schedTmm: 0.4 }, plan.phaseOf, P);
    for (const s of [a, b]) for (const y of s.years) expect(y.bcm).toBeLessThanOrEqual(s.level * (1 + 1e-9) + 1);
    expect(b.level).toBeLessThanOrEqual(a.level + 1);
    expect(a.level).toBeLessThanOrEqual(0.4e6 + 1);
    expect(b.shortYears.length).toBeLessThanOrEqual(atCap.shortYears.length + 2);
  });
  it('sequence view: every in-pit block has the years of its phase bench, mined top down in each column', () => {
    const s = runSchedule(r, { ...inp, schedBcmCap: 0.4 }, plan.phaseOf, P);
    const v = schedViz(r, plan.phaseOf, s);
    let inPit = 0;
    for (let b = 0; b < r.bm.n; b++) if (plan.phaseOf[b] !== 255) inPit++;
    expect(v.phase.length).toBe(inPit);
    for (let c = 0; c < v.nx * v.ny; c++)
      for (let o = v.start[c]; o < v.start[c + 1]; o++) {
        expect(v.y1[o]).toBeGreaterThan(0);
        expect(v.y2[o]).toBeGreaterThanOrEqual(v.y1[o]);
        if (o > v.start[c]) { expect(v.z[o]).toBeLessThan(v.z[o - 1]); expect(v.y2[o]).toBeGreaterThanOrEqual(v.y2[o - 1]); }
      }
    // window topo and origin match the deposit grid (the 3D and section views use them)
    const g = r.dep.grid;
    expect(v.topo.length).toBe(v.nx * v.ny);
    expect(v.ex).toBeCloseTo(g.x0 + v.x0 * g.dx);
    expect(v.ny0).toBeCloseTo(g.y0 + v.y0 * g.dx);
    for (let j = 0; j < v.ny; j++) for (let i = 0; i < v.nx; i++) {
      const t = r.dep.topo[(v.y0 + j) * g.nx + v.x0 + i];
      if (Number.isFinite(t)) expect(v.topo[j * v.nx + i]).toBeCloseTo(t, 3);
      const c = j * v.nx + i;
      if (v.start[c + 1] > v.start[c] && Number.isFinite(t)) expect(v.z[v.start[c]]).toBeLessThan(t); // top block floor below topo
    }
  });

  it('optimiser: whole pit mined, rules kept, objective at least the rule schedule\'s', async () => {
    const h = await (highsLoader as unknown as () => Promise<unknown>)();
    const i2 = { ...inp, schedBcmCap: 0.4, optWindow: 1, optPenalty: 1 };
    const rule = runSchedule(r, i2, plan.phaseOf, P);
    const o = runOptimise(r, i2, plan.phaseOf, P, rule, highsSolver(h), 30);
    const q = o.sched;
    expect(o.leftBcm).toBeLessThan(1);
    const bcm = q.years.reduce((a, y) => a + y.bcm, 0);
    expect(bcm).toBeCloseTo(tot.bcm, -3);
    for (const y of q.years) expect(y.bcm).toBeLessThanOrEqual(rule.cap * (1 + 1e-6) + 1);
    // objective of the rule schedule (same terms): margin x feed - cost of mining, discounted, minus undiscounted penalties
    const d = (y: number) => 1 / Math.pow(1 + i2.discountRate, y);
    const objOf = (s: typeof rule) => s.years.reduce((a, y) => a + (y.revenue - y.processing - y.selling - y.mining - y.haul) * d(y.year) - (y.year < rule.lastMiningYear ? o.penalty * Math.max(0, y.target - y.cleanT) : 0), 0);
    expect(o.objective).toBeGreaterThanOrEqual(objOf(rule) - 1e-4 * Math.abs(objOf(rule)));
    expect(objOf(q)).toBeCloseTo(o.objective, -3);
  }, 60000);
  it('risk check: the base model replays the schedule\'s own NPV and shortfall; less coal never feeds the plant more', () => {
    const i2 = { ...inp, schedBcmCap: 0.4, fixedCost: 0.01 };
    const s = runSchedule(r, i2, plan.phaseOf, P);
    const prep = riskPrep(r, i2, plan.phaseOf, P);
    const cum = flatCum(prep, s);
    const tg = s.years.map((y) => y.target);
    const base = replay(prep, r.bm.coalBcm, cum, tg, i2.discountRate, i2.fixedCost * 1e6);
    expect(base.npv).toBeCloseTo(s.npv, -2);
    expect(base.shortfall).toBeCloseTo(s.shortfall, -2);
    expect(base.minedClean / tot.clean).toBeCloseTo(1, 6);
    const less = replay(prep, r.bm.coalBcm.map((c) => c * 0.8), cum, tg, i2.discountRate, i2.fixedCost * 1e6);
    expect(less.minedClean / tot.clean).toBeCloseTo(0.8, 6);
    less.feed.forEach((f, y) => expect(f).toBeLessThanOrEqual((base.feed[y] ?? 0) + 1));
    expect(less.shortfall).toBeGreaterThanOrEqual(base.shortfall);
    // price path: a multiplier of 1 changes nothing; 1.2 adds 20% of the discounted revenue of the coal fed
    const H = base.feed.length, revT = i2.priceUsd * i2.fx;
    const same = replay(prep, r.bm.coalBcm, cum, tg, i2.discountRate, i2.fixedCost * 1e6, { mult: new Float64Array(H).fill(1), revT });
    expect(same.npv).toBeCloseTo(base.npv, 4);
    const up = replay(prep, r.bm.coalBcm, cum, tg, i2.discountRate, i2.fixedCost * 1e6, { mult: new Float64Array(H).fill(1.2), revT });
    const dRev = base.feed.reduce((a, f, y) => a + (0.2 * f * revT) / Math.pow(1 + i2.discountRate, y + 1), 0);
    expect((up.npv - base.npv) / dRev).toBeCloseTo(1, 8);
  });
  it('stochastic schedule (SIP): one plan for all scenarios, whole pit mined, BCM cap kept, at least as good as the rule schedule on them', async () => {
    const h = await (highsLoader as unknown as () => Promise<unknown>)();
    const i2 = { ...inp, schedBcmCap: 0.4, optWindow: 1, optPenalty: 1 };
    const rule = runSchedule(r, i2, plan.phaseOf, P);
    const prep = riskPrep(r, i2, plan.phaseOf, P);
    const sc = [1, 0.85, 1.1].map((f) => unitSums(prep, r.bm.coalBcm.map((c) => c * f)));
    const o = runOptimise(r, i2, plan.phaseOf, P, rule, highsSolver(h), 10, { clean: sc.map((x) => x.clean), dug: sc.map((x) => x.dug), riskDisc: 0.1 });
    expect(o.leftBcm).toBeLessThan(1);
    for (const y of o.sched.years) expect(y.bcm).toBeLessThanOrEqual(rule.cap * (1 + 1e-6) + 1);
    // the windows search only keeps improving the penalised average objective, starting from the rule schedule
    for (let k = 1; k < o.passes.length; k++) expect(o.passes[k].objective).toBeGreaterThanOrEqual(o.passes[k - 1].objective - 1e-6 * Math.abs(o.passes[k - 1].objective));
    expect(o.sched.unitCum).toBeTruthy();
  }, 60000);
});
