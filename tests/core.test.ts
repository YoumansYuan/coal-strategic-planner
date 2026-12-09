import { describe, expect, it } from 'vitest';
import { maxClosure, maxClosureDinic } from '../src/core/maxflow';
import { parseDxf } from '../src/core/dxf';
import { surfacesToDxf, surfaceLayer } from '../src/core/dxfWrite';
import { depositFromDxf } from '../src/core/importer';
import { makeDemoDeposit } from '../src/core/demo';
import { irr, cashFlow } from '../src/core/economics';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { Rng } from '../src/core/rng';
import { slopePattern, wallAngle } from '../src/core/precedence';
import { overlap } from '../src/core/blockModel';

describe('max closure (LG equivalent)', () => {
  it('push-relabel matches Dinic on random graphs', () => {
    const rng = new Rng(7);
    for (let trial = 0; trial < 30; trial++) {
      const n = 40;
      const w = new Float64Array(n).map(() => Math.round((rng.next() - 0.6) * 100));
      const arcs: number[] = [];
      for (let k = 0; k < 80; k++) {
        const a = Math.floor(rng.next() * n), b = Math.floor(rng.next() * n);
        if (a !== b) arcs.push(a, b);
      }
      const nodes = Int32Array.from({ length: n }, (_, i) => i);
      const A = maxClosure(n, nodes, w, Int32Array.from(arcs));
      const B = maxClosureDinic(n, nodes, w, Int32Array.from(arcs));
      const val = (m: Uint8Array) => m.reduce((s, x, i) => s + (x ? w[i] : 0), 0);
      expect(val(A)).toBeCloseTo(val(B), 6);
      for (let a = 0; a < arcs.length; a += 2) if (A[arcs[a]]) expect(A[arcs[a + 1]]).toBe(1);
    }
  });
  it('classic 2D example: ore block under waste cone', () => {
    // block 0 (ore, +10) needs 1,2,3 (waste -2 each) -> mine all, value 4
    const w = Float64Array.from([10, -2, -2, -2]);
    const m = maxClosure(4, Int32Array.from([0, 1, 2, 3]), w, Int32Array.from([0, 1, 0, 2, 0, 3]));
    expect([...m]).toEqual([1, 1, 1, 1]);
    const w2 = Float64Array.from([5, -2, -2, -2]);
    const m2 = maxClosure(4, Int32Array.from([0, 1, 2, 3]), w2, Int32Array.from([0, 1, 0, 2, 0, 3]));
    expect([...m2]).toEqual([0, 0, 0, 0]);
  });
});

describe('slopes', () => {
  it('FW rule caps the wall angle in the dip direction', () => {
    const st = { ...DEFAULT_SETTINGS, overallSlope: 45, seamDip: 25, fwCap: 35, seamDipAzimuth: 90, fwRule: true };
    // offset towards up-dip (west, 270): wall dips east like the seams -> FW angle 25
    expect(wallAngle(270, st)).toBeCloseTo(25, 5);
    expect(wallAngle(90, st)).toBeCloseTo(45, 5);
    expect(wallAngle(0, st)).toBeCloseTo(45, 5);
    expect(slopePattern(st, 25).length).toBeGreaterThan(5);
  });
});

describe('geometry', () => {
  it('interval overlap', () => {
    expect(overlap([0, 5, 10, 12], 3, 11)).toBeCloseTo(3);
  });
  it('DXF round trip of topo and a seam solid', () => {
    const dep = makeDemoDeposit(50);
    const g = dep.grid;
    const s = dep.seams[1];
    const hw = (i: number, j: number) => s.intervals[j * g.nx + i][1] ?? NaN;
    const fw = (i: number, j: number) => s.intervals[j * g.nx + i][0] ?? NaN;
    const topo = parseDxf(surfacesToDxf(g, [surfaceLayer(g, dep.topo, 'TOPO')]));
    const solid = parseDxf(surfacesToDxf(g, [{ name: 'B_HW', z: hw }, { name: 'B_FW', z: fw }]));
    expect(topo.entityCounts['3DFACE']).toBeGreaterThan(100);
    const r = depositFromDxf('t', topo, [{ name: 'B', dxf: solid, density: 1.4, yield: 0.7, group: 'HCC', quality: { 'Ash %': 9 }, color: '#f00' }], 50);
    // interior column, compare thickness
    const g2 = r.deposit.grid;
    let checked = 0;
    for (let j = 5; j < g2.ny - 5; j += 5)
      for (let i = 5; i < g2.nx - 5; i += 5) {
        const x = g2.x0 + (i + 0.5) * 50, y = g2.y0 + (j + 0.5) * 50;
        const io = Math.round((x - g.x0) / 50 - 0.5), jo = Math.round((y - g.y0) / 50 - 0.5);
        const a = r.deposit.seams[0].intervals[j * g2.nx + i];
        const b = s.intervals[jo * g.nx + io];
        if (a.length === 2 && b.length === 2 && b[1] < dep.topo[jo * g.nx + io] - 1) {
          expect(Math.abs(a[1] - a[0] - (b[1] - b[0]))).toBeLessThan(1.5);
          checked++;
        }
      }
    expect(checked).toBeGreaterThan(5);
    expect(r.dip).toBeGreaterThan(18);
    expect(r.dip).toBeLessThan(32);
  });
});

describe('economics', () => {
  it('IRR of a simple project', () => {
    expect(irr([-100, 60, 60])!).toBeCloseTo(0.1307, 3);
  });
  it('NPV discounts end-of-year cash flows', () => {
    const st = { ...DEFAULT_SETTINGS, capexInitial: 0, sustainingCapex: 0, closureCost: 0, taxRate: 0, discountRate: 0.1 };
    const y = { year: 1, bcm: 0, wasteBcm: 0, romMined: 0, romFed: 0, clean: 0, stockpile: 0, quality: {}, cleanByGroup: {}, revenue: 110, miningCost: 0, processingCost: 0, rehandleCost: 0, phaseBcm: [], sr: 0 };
    expect(cashFlow([y], st).summary.npv).toBeCloseTo(100, 6);
  });
});

describe('stochastic SA schedule', () => {
  it('keeps every panel no earlier than the panels it needs, and does not lose value', async () => {
    const { annealSchedule } = await import('../src/core/stochasticOpt');
    const nc = 12, nk = 6, n = nc * nk, D = 7;
    const id = (c: number, k: number) => k * nc + c;
    const needs: Int32Array[] = [], needed: number[][] = Array.from({ length: n }, () => []);
    for (let k = 0; k < nk; k++) for (let c = 0; c < nc; c++) {
      const l: number[] = [];
      if (k > 0) for (let d = -1; d <= 1; d++) if (c + d >= 0 && c + d < nc) l.push(id(c + d, k - 1));
      needs[id(c, k)] = Int32Array.from(l);
      for (const u of l) needed[u].push(id(c, k));
    }
    const scen = [0, 1, 2].map((s) => {
      const a = new Float64Array(n * D);
      for (let k = 0; k < nk; k++) for (let c = 0; c < nc; c++) {
        const o = id(c, k) * D;
        const coal = k >= 2 ? 3e5 * (1 + 0.2 * (s - 1)) * (1 + c / nc) : 0;
        a[o] = 1.5e6; a[o + 1] = 1.5e6 - coal / 1.4; a[o + 2] = coal; a[o + 3] = coal * 0.7; a[o + 4] = 1.5e6 * 4.5;
        a[o + 5] = coal * 0.7; a[o + 6] = coal * 0.7 * 9.2;
      }
      return a;
    });
    const st = { ...DEFAULT_SETTINGS, horizonYears: 12, saIterations: 5, coalTarget: 1, bcmMin: 4, bcmMax: 12 };
    const init = new Int16Array(n);
    for (let k = 0; k < nk; k++) for (let c = 0; c < nc; c++) init[id(c, k)] = Math.min(11, 2 * k);
    const pm = { n, blocks: [], phase: new Int16Array(n), bench: new Int16Array(n), needs, needed: needed.map((l) => Int32Array.from(l)), topo: Int32Array.from({ length: n }, (_, i) => i) };
    const r = annealSchedule(pm, scen, [undefined, undefined, undefined], { G: 1, Q: 1, D }, st, ['HCC'], ['Ash %'], init);
    for (let a = 0; a < n; a++) for (const u of needs[a]) expect(r.period[u]).toBeLessThanOrEqual(r.period[a]);
    expect(r.objective).toBeGreaterThanOrEqual(r.trace[0].objective - 1);
  });
});

import { coneEnvelope, polygonMask, exPitDumps } from '../src/core/dump';

describe('waste dumping', () => {
  const g = { x0: 0, y0: 0, dx: 10, nx: 41, ny: 41 };
  it('cone envelope rises at the face angle from a seed', () => {
    const seed = new Float64Array(g.nx * g.ny).fill(Infinity);
    seed[20 * g.nx + 20] = 100;
    const e = coneEnvelope(g, seed, 0.5);
    expect(e[20 * g.nx + 30]).toBeCloseTo(150, 6); // 100 m east, slope 0.5
    expect(Math.abs(e[30 * g.nx + 30] - (100 + Math.hypot(100, 100) * 0.5))).toBeLessThan(1); // diagonal exact
  });
  it('polygon mask covers the outline area', () => {
    const m = polygonMask(g, { name: 'sq', x: [100, 300, 300, 100], y: [100, 100, 300, 300], z: [0, 0, 0, 0] });
    expect(m.reduce((a, v) => a + v, 0)).toBe(20 * 20);
  });
  it('ex-pit dump on flat ground is a frustum limited by the crest', () => {
    const topo = new Float64Array(g.nx * g.ny).fill(0);
    const dep = { name: 't', grid: g, topo, seams: [], qualityNames: [], dumps: [{ name: 'd', x: [50, 350, 350, 50], y: [50, 50, 350, 350], z: [0, 0, 0, 0] }] };
    const r = exPitDumps(dep as never, { ...DEFAULT_SETTINGS, dumpFaceAngle: 45, dumpCrestElevation: 50 });
    // 30 x 30 cells, edge ring at 0, height = min(50, distance to edge)
    expect(r.dumps[0].capacity).toBeGreaterThan(0.6 * 300 * 300 * 50);
    expect(r.dumps[0].capacity).toBeLessThan(300 * 300 * 50);
  });
});

import { buildBlockModel as bbm } from '../src/core/blockModel';
import { computeContent as cc, recomputeCoal as rc, contentFromIntervals } from '../src/core/content';
import { perturbDeposit as pd } from '../src/core/stochastic';

describe('realization content', () => {
  it('fused content equals recomputeCoal + computeContent', () => {
    const st = { ...DEFAULT_SETTINGS, blendEnabled: true };
    const dep = makeDemoDeposit(st.cellSize);
    const bm = bbm(dep, st);
    const { intervals, qualityFactor } = pd(dep, st, new Rng(3));
    const { coalT, coalBcm } = rc(dep, bm, st, intervals);
    const a = cc(dep, bm, st, coalT, coalBcm, qualityFactor);
    const b = contentFromIntervals(dep, bm, st, intervals, qualityFactor);
    let d = 0;
    for (let q = 0; q < bm.n; q++) d = Math.max(d, Math.abs(a.rom[q] - b.rom[q]), Math.abs(a.wasteBcm[q] - b.wasteBcm[q]), Math.abs(a.qualG[0][0][q] - b.qualG[0][0][q]));
    expect(d).toBeLessThan(1e-6);
  });
});
