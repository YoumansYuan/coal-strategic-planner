import { describe, expect, it } from 'vitest';
import { maxClosure, maxClosureCsr, maxClosureDinic } from '../src/core/maxflow';
import { parseDxf } from '../src/core/dxf';
import { intervalsFromSolid, surfaceFrom } from '../src/core/importer';
import { blockValue, buildBlocks, climbEfh, overlap, plantDistance, regrid, toeBelow } from '../src/core/blocks';
import { buildSlopes, forEachNeed, hwAngle, slopePattern, wallAngle } from '../src/core/slopes';
import { runLg, solvePit } from '../src/core/lg';
import { fixedCostPv, orderNpv, revenueFactors, runShells } from '../src/core/shells';
import { insidePoly, limitMask } from '../src/core/limit';
import { solveExample } from '../src/core/example';
import { DEFAULT_INPUTS } from '../src/core/inputs';
import type { Deposit, Inputs } from '../src/core/types';

/** Small deterministic random numbers for tests. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Synthetic deposit: sloping topo, one seam dipping 20 deg to the east, 3 m thick. */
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
const INP: Inputs = { ...DEFAULT_INPUTS, benchRefElevation: 1000, maxDepth: 300, plantElevation: 1000, plantDistNorth: 4, plantDistSouth: 8 };

describe('max closure (same pit as Lerchs-Grossmann)', () => {
  it('push-relabel, CSR and Dinic agree on random graphs', () => {
    const rnd = lcg(7);
    for (let trial = 0; trial < 30; trial++) {
      const n = 40;
      const w = new Float64Array(n).map(() => Math.round((rnd() - 0.6) * 100));
      const arcs: number[] = [];
      for (let k = 0; k < 80; k++) {
        const a = Math.floor(rnd() * n), b = Math.floor(rnd() * n);
        if (a !== b) arcs.push(a, b);
      }
      const nodes = Int32Array.from({ length: n }, (_, i) => i);
      const A = maxClosure(n, nodes, w, Int32Array.from(arcs));
      const B = maxClosureDinic(n, nodes, w, Int32Array.from(arcs));
      // CSR form
      const start = new Int32Array(n + 1);
      for (let a = 0; a < arcs.length; a += 2) start[arcs[a] + 1]++;
      for (let v = 0; v < n; v++) start[v + 1] += start[v];
      const pos = Int32Array.from(start.subarray(0, n));
      const adj = new Int32Array(arcs.length / 2);
      for (let a = 0; a < arcs.length; a += 2) adj[pos[arcs[a]]++] = arcs[a + 1];
      const C = maxClosureCsr(n, w, start, adj);
      const val = (m: Uint8Array) => m.reduce((s, x, i) => s + (x ? w[i] : 0), 0);
      expect(val(A)).toBeCloseTo(val(B), 6);
      expect(val(C)).toBeCloseTo(val(B), 6);
      for (let a = 0; a < arcs.length; a += 2) if (A[arcs[a]]) expect(A[arcs[a + 1]]).toBe(1);
      for (let a = 0; a < arcs.length; a += 2) if (C[arcs[a]]) expect(C[arcs[a + 1]]).toBe(1);
    }
  });
  it('one coal block under a waste cone', () => {
    const arcs = Int32Array.from([0, 1, 0, 2, 0, 3]);
    const nodes = Int32Array.from([0, 1, 2, 3]);
    expect([...maxClosure(4, nodes, Float64Array.from([10, -2, -2, -2]), arcs)]).toEqual([1, 1, 1, 1]);
    expect([...maxClosure(4, nodes, Float64Array.from([5, -2, -2, -2]), arcs)]).toEqual([0, 0, 0, 0]);
  });
});

describe('2D check example', () => {
  it('Lerchs-Grossmann DP equals max closure on the shipped example', () => {
    const r = solveExample();
    expect(r.dpValue).toBe(r.lgValue);
    expect(r.dpDepth).toEqual(r.lgDepth);
    expect(r.dpValue).toBe(20);
  });
  it('DP value equals max closure on random sections', () => {
    const rnd = lcg(11);
    for (let t = 0; t < 40; t++) {
      const v = Array.from({ length: 6 }, () => Array.from({ length: 11 }, () => (rnd() < 0.25 ? Math.round(rnd() * 9) : -1)));
      const r = solveExample(v);
      expect(r.lgValue).toBe(r.dpValue);
    }
  });
});

describe('slopes', () => {
  it('HW angle from a 70 deg face and 8 m bench on 15 m benches is 48.1 deg', () => {
    expect(hwAngle({ ...INP, benchHeight: 15, hwFaceAngle: 70, hwBermWidth: 8 })).toBeCloseTo(48.1, 1);
  });
  it('FW angle applies towards up-dip only', () => {
    const sc = { fw: 25, upDipAz: 270 };
    expect(wallAngle(270, 41.4, sc)).toBeCloseTo(25, 5);
    expect(wallAngle(90, 41.4, sc)).toBeCloseTo(41.4, 5);
    expect(wallAngle(0, 41.4, sc)).toBeCloseTo(41.4, 5);
    expect(wallAngle(0, 41.4, { fw: null, upDipAz: 0 })).toBeCloseTo(41.4, 5);
  });
  it('pattern contains the block straight above and keeps the cone', () => {
    const p = slopePattern(41.4, { fw: null, upDipAz: 0 }, 15, 25, 6);
    expect(p.some((o) => o.di === 0 && o.dj === 0 && o.dk === 1)).toBe(true);
    // 41.4 deg over 6 benches = 102 m set-back: offset 4 columns (100 m) at 6 benches must be reachable by chaining
    const reach = new Set<string>(['0,0,0']);
    for (let l = 0; l < 6; l++)
      for (const r of [...reach]) {
        const [a, b, c] = r.split(',').map(Number);
        for (const o of p) if (c + o.dk <= 6) reach.add(`${a + o.di},${b + o.dj},${c + o.dk}`);
      }
    expect(reach.has('4,0,6')).toBe(true);
    expect(reach.has('5,0,6')).toBe(false);
  });
  it('local dip of the test seam is 20 deg towards the east', () => {
    const sl = buildSlopes(testDeposit(), INP);
    const c = 8 * 24 + 6;
    expect(sl.dip[c]).toBeCloseTo(20, 0);
    expect(sl.dipAz[c]).toBeCloseTo(90, 0);
  });
});

describe('blocks and block value', () => {
  it('interval overlap and bench toes', () => {
    expect(overlap([0, 5, 10, 12], 3, 11)).toBeCloseTo(3);
    expect(toeBelow(1011, 1005, 15)).toBe(1005);
    expect(toeBelow(1000, 1005, 15)).toBe(990);
  });
  it('EFH: first bench, then a different EFH per further bench', () => {
    const e = { ...INP, efhFirstBench: 250, efhPerBench: 400 };
    expect(climbEfh(1, e)).toBe(250);
    expect(climbEfh(3, e)).toBe(250 + 2 * 400);
    expect(climbEfh(0.5, e)).toBeCloseTo(125);
  });
  it('block volumes add up to the column volume and coal to the seam volume', () => {
    const dep = testDeposit();
    const bm = buildBlocks(dep, INP);
    const c = 5 * 24 + 3;
    let v = 0, coal = 0;
    for (let k = 0; k < bm.nz; k++) {
      const b = bm.id[c * bm.nz + k];
      if (b >= 0) { v += bm.bcm[b]; coal += bm.coalBcm[b]; }
    }
    const l = dep.seams[0].intervals[c];
    expect(coal).toBeCloseTo((l[1] - l[0]) * 625, 3);
    expect(v).toBeCloseTo((dep.topo[c] - bm.zBase) * 625, 0);
  });
  it('block value follows the written formula', () => {
    const dep = testDeposit();
    const bm = buildBlocks(dep, INP);
    let b = 0;
    while (bm.coalBcm[b] <= 0) b++;
    const km = plantDistance(dep, INP);
    const v = blockValue(bm, b, dep, INP, km);
    const t = v.coalT * INP.recovery / (1 - INP.dilution);
    expect(v.romT).toBeCloseTo(t, 6);
    expect(v.cleanT).toBeCloseTo(t * INP.yieldFrac, 6);
    const rev = v.cleanT * INP.priceUsd * INP.fx;
    expect(v.value).toBeCloseTo(rev - v.cleanT * INP.sellingCost - v.romT * INP.processingCost - v.bcm * INP.miningCost - v.coalHaulCost - v.wasteHaulCost, 4);
  });
  it('regrid keeps the extent', () => {
    const dep = testDeposit();
    const r = regrid(dep, 50);
    expect(r.grid.nx * 50).toBe(dep.grid.nx * 25);
    expect(r.topo[0]).toBe(dep.topo[1 * dep.grid.nx + 1]); // the 25 m column under the 50 m block centre
  });
});

describe('LG pit on a synthetic deposit', () => {
  it('pit respects every slope arc and its value is the sum of its blocks', () => {
    const dep = testDeposit();
    const r = runLg(dep, INP);
    expect(r.lg.blocks).toBeGreaterThan(0);
    let sum = 0;
    for (let b = 0; b < r.bm.n; b++)
      if (r.inLg[b]) {
        sum += r.value[b];
        forEachNeed(r.bm, r.slopes, b, (u) => {
          expect(u).not.toBe(-2);
          expect(r.inLg[u]).toBe(1);
        });
      }
    expect(r.lg.value).toBeCloseTo(sum, 2);
  });
});

describe('nested shells', () => {
  it('revenue factors hit 1.0 exactly', () => {
    const r = revenueFactors(0.3, 1.2, 0.05);
    expect(r.length).toBe(19);
    expect(r).toContain(1);
    expect(r[18]).toBe(1.2);
  });
  it('discounting on the clean coal clock', () => {
    // 3 blocks of 1 Mt clean, capacity 1 Mt/yr: mined in years 1, 2, 3
    const v = Float64Array.from([100, 100, 100]), c = Float64Array.from([1e6, 1e6, 1e6]);
    const r = orderNpv([0, 1, 2], v, c, 1e6, 0.1);
    expect(r.npv).toBeCloseTo(100 / 1.1 + 100 / 1.21 + 100 / 1.331, 9);
  });
  it('fixed cost over a part-year life', () => {
    expect(fixedCostPv(100, 2.5, 0.1)).toBeCloseTo(100 / 1.1 + 100 / 1.21 + 50 / 1.331, 9);
    expect(fixedCostPv(100, 0, 0.1)).toBe(0);
  });
  it('shells are nested, RF 1 gives the LG value, and restricting to the larger pit changes nothing', () => {
    const dep = testDeposit();
    const inp = { ...INP, rfMin: 0.5, rfMax: 1.5, rfStep: 0.25, plantCapacity: 0.05 };
    const r = runLg(dep, inp);
    const sh = runShells(r, inp);
    expect(sh.rfs).toEqual([0.5, 0.75, 1, 1.25, 1.5]);
    for (let s = 1; s < sh.rfs.length; s++) expect(sh.pits[s].blocks).toBeGreaterThanOrEqual(sh.pits[s - 1].blocks);
    expect(sh.pits[2].value).toBeCloseTo(r.lg.value, 2);
    // unrestricted solve at RF 0.75 has the same value as the nested one
    const rev = new Float64Array(r.bm.n), cost = new Float64Array(r.bm.n);
    const km = plantDistance(r.dep, inp);
    for (let b = 0; b < r.bm.n; b++) { const v = blockValue(r.bm, b, r.dep, inp, km); rev[b] = v.revenue; cost[b] = v.revenue - v.value; }
    const val = Float64Array.from(rev, (x, b) => 0.75 * x - cost[b]);
    const free = solvePit(r.bm, r.slopes, val, r.forbidden);
    let fv = 0, nv = 0;
    for (let b = 0; b < r.bm.n; b++) { if (free.inPit[b]) fv += val[b]; if (sh.shellOf[b] <= 1) nv += val[b]; }
    expect(nv).toBeCloseTo(fv, 2);
    // every shell pit respects the slopes
    for (let b = 0; b < r.bm.n; b++) if (sh.shellOf[b] !== 255) forEachNeed(r.bm, r.slopes, b, (u) => expect(sh.shellOf[u]).toBeLessThanOrEqual(sh.shellOf[b]));
    // pit break-even: the price at which the pit's undiscounted value is zero
    for (let s = 0; s < sh.rfs.length; s++)
      if (sh.pits[s].cleanT > 0) expect(sh.be.pit[s]).toBeCloseTo(inp.priceUsd - sh.pits[s].value / (sh.pits[s].cleanT * inp.fx), 6);
    // best / worst break-even: at that price the same pit's NPV is zero (RF = old price / new price keeps the pit)
    const one = runShells(r, { ...inp, rfMin: 1, rfMax: 1, fixedCost: 10 });
    for (const key of ['best', 'worst'] as const) {
      const P = one.be[key][0];
      const again = runShells(r, { ...inp, priceUsd: P, rfMin: inp.priceUsd / P, rfMax: inp.priceUsd / P, fixedCost: 10 });
      expect(again.pits[0].blocks).toBe(one.pits[0].blocks);
      expect(Math.abs(again[key][0])).toBeLessThan(1e-6 * Math.abs(one[key][0]) + 1);
    }
    // best case is never below worst case
    for (let s = 0; s < sh.rfs.length; s++) expect(sh.best[s]).toBeGreaterThanOrEqual(sh.worst[s] - 1e-6);
    // yearly tables add up: discounted cash flow = best / worst NPV, cash = pit value - fixed cost x life
    for (const fx of [0, 10]) {
      const y = fx ? one : sh;
      for (let s = 0; s < y.rfs.length; s++)
        for (const key of ['best', 'worst'] as const) {
          const rows = y.yearly[key][s];
          const sum = (f: (r: (typeof rows)[0]) => number) => rows.reduce((t, r) => t + f(r), 0);
          expect(sum((r) => r.dcf)).toBeCloseTo(y[key][s], 2);
          expect(sum((r) => r.cash)).toBeCloseTo(y.pits[s].value - y.fixed[s], 2);
          expect(sum((r) => r.cleanT)).toBeCloseTo(y.pits[s].cleanT, 2);
        }
    }
  });
});

describe('pit limit boundary', () => {
  it('point in polygon', () => {
    const x = [0, 10, 10, 0], y = [0, 0, 10, 10];
    expect(insidePoly(5, 5, x, y)).toBe(true);
    expect(insidePoly(15, 5, x, y)).toBe(false);
  });
  it('LG pit stays inside the boundary', () => {
    const dep = testDeposit();
    const lim = { name: 'L', polys: [{ x: [-100, 300, 300, -100], y: [-100, -100, 250, 250] }] };
    const r = runLg(dep, INP, undefined, lim);
    const mask = limitMask(r.dep.grid, lim);
    let n = 0;
    for (let b = 0; b < r.bm.n; b++) if (r.inLg[b]) { n++; expect(mask[r.bm.col[b]]).toBe(1); }
    expect(n).toBeGreaterThan(0);
    expect(r.lg.value).toBeLessThanOrEqual(runLg(dep, INP).lg.value + 1e-6);
  });
});

describe('DXF', () => {
  it('reads a 3DFACE surface and a closed solid into intervals', () => {
    const face = (pts: number[][]) => ['0', '3DFACE', '8', 'L', ...pts.flatMap((p, i) => [`1${i}`, String(p[0]), `2${i}`, String(p[1]), `3${i}`, String(p[2])])];
    const sq = (z: number) => [[0, 0, z], [100, 0, z], [100, 100, z], [0, 100, z]];
    const box = [face(sq(10)), face(sq(20))].flat();
    const txt = ['0', 'SECTION', '2', 'ENTITIES', ...box, '0', 'ENDSEC', '0', 'EOF'].join('\n');
    const f = parseDxf(txt);
    const g = { x0: 0, y0: 0, dx: 25, nx: 4, ny: 4 };
    const s = surfaceFrom(g, parseDxf(['0', 'SECTION', '2', 'ENTITIES', ...face(sq(50)), '0', 'ENDSEC', '0', 'EOF'].join('\n')));
    expect(s[5]).toBeCloseTo(50);
    const iv = intervalsFromSolid(g, f);
    expect(iv[5]).toEqual([10, 20]);
  });
});

describe('boundary outline joining', () => {
  it('joins pieces into one closed outline', async () => {
    const { chainOutlines } = await import('../src/core/limit');
    const a = [{ x: 0, y: 0 }, { x: 10, y: 0 }], b = [{ x: 10, y: 10 }, { x: 10, y: 0 }], c = [{ x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }];
    const r = chainOutlines([a, b, c]);
    expect(r.length).toBe(1);
    expect(r[0].closed).toBe(true);
    expect(r[0].pts.length).toBe(4);
  });
});
