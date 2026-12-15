import { describe, expect, it } from 'vitest';
import { runLg } from '../src/core/lg';
import { autoDesign, benchRemap, WALL } from '../src/core/autoDesign';
import { insidePoly } from '../src/core/limit';
import { buildSlopes, hwAngle } from '../src/core/slopes';
import { DEFAULT_INPUTS } from '../src/core/inputs';
import type { Deposit, Inputs } from '../src/core/types';

const D2R = Math.PI / 180;
const INP: Inputs = { ...DEFAULT_INPUTS, blockSize: 25, benchRefElevation: 1000, maxDepth: 200, plantElevation: 1000, plantDistNorth: 4, plantDistSouth: 8 };

/** Flat topo at 1000 m, optional flat seam (generic numbers). */
function flatDeposit(seam: [number, number] | null, nx = 40, ny = 40, dx = 25): Deposit {
  const n = nx * ny;
  return {
    name: 'flat', grid: { x0: 0, y0: 0, dx, nx, ny }, topo: new Float64Array(n).fill(1000),
    seams: [{ name: 'A', color: '#000', intervals: Array.from({ length: n }, () => (seam ? [...seam] : [])) }],
  };
}

describe('bench design', () => {
  it('bench remap: toes on the inter-ramp line, face at the face angle, flat berms', () => {
    const h = 15, tf = Math.tan(70 * D2R), ti = Math.tan(45 * D2R);
    expect(benchRemap(1000, 1000, h, tf, ti)).toBeCloseTo(1000, 9); // a toe stays
    for (let s = 1000; s < 1060; s += 0.7) expect(benchRemap(s, 1000, h, tf, ti)).toBeGreaterThanOrEqual(s - 1e-9);
    // along the wall s rises at tan(IRA) per m; the face rises at tan(face) per m, then stays flat on the berm
    const ds = 0.01;
    expect((benchRemap(1000 + ds, 1000, h, tf, ti) - 1000) / (ds / ti)).toBeCloseTo(tf, 6);
    expect(benchRemap(1014.9, 1000, h, tf, ti)).toBeCloseTo(1015, 9); // berm at the crest elevation
  });

  it('wall from a single deep column: crest at the inter-ramp angle in every direction', () => {
    const dep = flatDeposit(null);
    const r = runLg(dep, INP);
    const c = 20 * 40 + 20;
    r.lgFloor.fill(NaN);
    r.lgFloor[c] = 910; // 6 benches deep under one 25 m column (centre 512.5, 512.5)
    const a = autoDesign(r, INP, dep, 5);
    const ira = hwAngle(INP);
    const reach = 90 / Math.tan(ira * D2R); // floor edge to crest
    const f = a.grid;
    const dug = (x: number, y: number) => {
      const i = Math.floor((x - f.x0) / f.dx), j = Math.floor((y - f.y0) / f.dx);
      return !Number.isNaN(a.z[j * f.nx + i]);
    };
    // east: floor edge at x = 525; toes sit on the inter-ramp line, so the top crest is one berm short of it
    let x = 525; while (dug(x + 2.5, 512.5)) x += 5;
    expect(Math.abs(x - (525 + reach - INP.hwBermWidth))).toBeLessThan(5.1);
    // north-east diagonal from the floor corner (525, 525)
    let d = 0; while (dug(525 + d / Math.SQRT2 + 1, 525 + d / Math.SQRT2 + 1)) d += 1;
    expect(Math.abs(d - (reach - INP.hwBermWidth))).toBeLessThan(6);
    // benched: the highwall has flat berms (cells at a toe / crest elevation)
    let kinds = 0, flat = 0;
    for (let q = 0; q < a.z.length; q++) if (a.kind[q] === WALL.highwall) { kinds++; if (Math.abs(((a.z[q] - 1000) / 15) - Math.round((a.z[q] - 1000) / 15)) < 1e-6) flat++; }
    expect(kinds).toBeGreaterThan(100);
    expect(flat / kinds).toBeGreaterThan(0.3);
  });

  it('with matching geology the LG pit measured on the fine grid equals the LG pit', () => {
    const dep = flatDeposit([950, 958]);
    const inp = { ...INP, priceUsd: 400 };
    const r = runLg(dep, inp);
    expect(r.lg.bcm).toBeGreaterThan(0);
    const a = autoDesign(r, inp, dep, 5);
    expect(a.lgFine.bcm).toBeCloseTo(r.lg.bcm, -1);
    expect(a.lgFine.coalT).toBeCloseTo(r.lg.coalT, -1);
    expect(a.lgFine.value / r.lg.value).toBeCloseTo(1, 6);
    // the design floor sits on the seam FW (950), never below it
    let lo = Infinity;
    for (const z of a.z) if (!Number.isNaN(z)) lo = Math.min(lo, z);
    expect(lo).toBeCloseTo(950, 6);
  });

  it('stays inside the pit limit boundary, walls included', () => {
    const dep = flatDeposit(null);
    const r = runLg(dep, INP);
    r.lgFloor.fill(NaN);
    r.lgFloor[20 * 40 + 20] = 910; // deep column at (512.5, 512.5); its unlimited crest is about 80 m out
    const lim = { name: 'box', polys: [{ x: [470, 560, 560, 470], y: [470, 470, 560, 560] }] };
    const free = autoDesign(r, INP, dep, 5);
    const a = autoDesign(r, INP, dep, 5, lim);
    let dugFree = 0, dug = 0, out = 0;
    for (let j = 0; j < a.grid.ny; j++)
      for (let i = 0; i < a.grid.nx; i++) {
        const f = j * a.grid.nx + i;
        if (!Number.isNaN(free.z[f])) dugFree++;
        if (Number.isNaN(a.z[f])) continue;
        dug++;
        if (!insidePoly(a.grid.x0 + (i + 0.5) * a.grid.dx, a.grid.y0 + (j + 0.5) * a.grid.dx, lim.polys[0].x, lim.polys[0].y)) out++;
      }
    expect(dug).toBeGreaterThan(0);
    expect(dug).toBeLessThan(dugFree);
    expect(out).toBe(0);
    expect(a.stats.bcm).toBeLessThan(free.stats.bcm);
  });

  it('blast footwall only between the FW rule dip and its max dip; steeper beds get the highwall', () => {
    // one seam dipping 20 deg to the east (generic numbers)
    const nx = 30, ny = 10, dx = 25, n = nx * ny, tan = Math.tan(20 * D2R);
    const dep: Deposit = { name: 'dip', grid: { x0: 0, y0: 0, dx, nx, ny }, topo: new Float64Array(n).fill(1000),
      seams: [{ name: 'A', color: '#000', intervals: Array.from({ length: n }, (_, c) => { const hw = 990 - (c % nx) * dx * tan; return [hw - 3, hw]; }) }] };
    const fwOf = (inp: Inputs) => { const sl = buildSlopes(dep, inp); return sl.fwAngle[5 * nx + 15]; };
    expect(fwOf({ ...INP, fwMinAngle: 15, fwMaxAngle: 30 })).toBe(17.5); // 20 deg rounded down to 2.5
    expect(Number.isNaN(fwOf({ ...INP, fwMinAngle: 15, fwMaxAngle: 19 }))).toBe(true); // beds steeper than the max: highwall
    expect(Number.isNaN(fwOf({ ...INP, fwMinAngle: 25, fwMaxAngle: 30 }))).toBe(true); // flatter than the FW rule dip
  });
});
