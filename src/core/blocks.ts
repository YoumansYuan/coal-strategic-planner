import type { BlockModel, BlockValue, Deposit, Grid, Inputs } from './types';

/**
 * Re-grid a deposit to another block size. Each new column takes the topo, pit shell and seam intervals of the
 * model column under its centre (nearest column). Blocks smaller than the model's column add no geological detail;
 * larger blocks sample the model (no averaging of thin seams across columns).
 */
export function regrid(dep: Deposit, size: number): Deposit {
  const g = dep.grid;
  if (Math.abs(size - g.dx) < 1e-9) return dep;
  const nx = Math.max(1, Math.round((g.nx * g.dx) / size));
  const ny = Math.max(1, Math.round((g.ny * g.dx) / size));
  const ng: Grid = { x0: g.x0, y0: g.y0, dx: size, nx, ny };
  const src = new Int32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const si = Math.min(g.nx - 1, Math.floor(((i + 0.5) * size) / g.dx));
      const sj = Math.min(g.ny - 1, Math.floor(((j + 0.5) * size) / g.dx));
      src[j * nx + i] = sj * g.nx + si;
    }
  const pick = (s: Float64Array) => Float64Array.from(src, (c) => s[c]);
  return {
    name: dep.name,
    grid: ng,
    topo: pick(dep.topo),
    pitShell: dep.pitShell ? pick(dep.pitShell) : undefined,
    seams: dep.seams.map((s) => ({ ...s, intervals: Array.from(src, (c) => s.intervals[c]) })),
  };
}

/** Length of overlap between a flat interval list [fw0,hw0,fw1,hw1,...] and [lo, hi]. */
export function overlap(list: ArrayLike<number> | undefined, lo: number, hi: number): number {
  if (!list || hi <= lo) return 0;
  let s = 0;
  for (let q = 0; q + 1 < list.length; q += 2) {
    const a = Math.max(list[q], lo);
    const b = Math.min(list[q + 1], hi);
    if (b > a) s += b - a;
  }
  return s;
}

/** Lowest bench toe at or below z, on the bench grid ref +/- k h. */
export const toeBelow = (z: number, ref: number, h: number) => ref + Math.floor((z - ref) / h) * h;

/** Count blocks without building them (for the run-time estimate). */
export function countBlocks(dep: Deposit, inp: Inputs): { blocks: number; columns: number; benches: number; bottom: number } {
  const g = regridInfo(dep, inp.blockSize);
  const { bottom, zTop } = verticalRange(dep, inp);
  const h = inp.benchHeight;
  const zBase = toeBelow(bottom, inp.benchRefElevation, h);
  let blocks = 0;
  let columns = 0;
  const step = dep.grid.dx;
  for (let j = 0; j < g.ny; j++)
    for (let i = 0; i < g.nx; i++) {
      const si = Math.min(dep.grid.nx - 1, Math.floor(((i + 0.5) * g.dx) / step));
      const sj = Math.min(dep.grid.ny - 1, Math.floor(((j + 0.5) * g.dx) / step));
      const t = dep.topo[sj * dep.grid.nx + si];
      if (Number.isNaN(t)) continue;
      columns++;
      blocks += Math.max(0, Math.ceil((t - zBase) / h - 0.05));
    }
  return { blocks, columns, benches: Math.ceil((zTop - zBase) / h), bottom };
}

function regridInfo(dep: Deposit, size: number): Grid {
  const g = dep.grid;
  return { x0: g.x0, y0: g.y0, dx: size, nx: Math.max(1, Math.round((g.nx * g.dx) / size)), ny: Math.max(1, Math.round((g.ny * g.dx) / size)) };
}

/** Blocks run from the lowest seam FW (but at most maxDepth below the highest topo) up to the topo. */
export function verticalRange(dep: Deposit, inp: Inputs): { bottom: number; zTop: number } {
  let zTop = -Infinity;
  for (const t of dep.topo) if (!Number.isNaN(t)) zTop = Math.max(zTop, t);
  let lowFw = Infinity;
  for (const s of dep.seams) for (const l of s.intervals) if (l && l.length) lowFw = Math.min(lowFw, l[0]);
  if (!Number.isFinite(lowFw)) lowFw = zTop - inp.benchHeight;
  return { bottom: Math.max(lowFw, zTop - inp.maxDepth), zTop };
}

/**
 * Column x bench block model. Every column holds blocks from the same bottom (lowest seam FW) up to its topo, so the
 * rock under neighbouring columns is always modelled for the slope rules. Coal per block = overlap of the seam
 * intervals with the slab; coal within oxDepth of topo (oxidised) and intersections thinner than the minimum mineable
 * thickness are counted as waste.
 */
export function buildBlocks(dep: Deposit, inp: Inputs): BlockModel {
  const g = dep.grid;
  const h = inp.benchHeight;
  const { bottom, zTop } = verticalRange(dep, inp);
  const zBase = toeBelow(bottom, inp.benchRefElevation, h);
  const nz = Math.max(1, Math.ceil((zTop - zBase) / h));
  const ncol = g.nx * g.ny;
  const area = g.dx * g.dx;
  // per column: thick (mineable) and thin intervals of all seams
  const thick: number[][] = Array.from({ length: ncol }, () => []);
  const thin: number[][] = Array.from({ length: ncol }, () => []);
  for (const s of dep.seams)
    s.intervals.forEach((l, c) => {
      if (!l) return;
      for (let q = 0; q + 1 < l.length; q += 2) {
        const fw = l[q];
        const hw = Math.min(l[q + 1], dep.topo[c] - Math.max(0, inp.oxDepth)); // oxidised coal near topo = waste
        if (!(hw > fw)) continue;
        (hw - fw >= inp.minThickness - 0.05 ? thick[c] : thin[c]).push(fw, hw);
      }
    });
  const id = new Int32Array(ncol * nz).fill(-1);
  const col: number[] = [], kk: number[] = [], bcm: number[] = [], coal: number[] = [], thinV: number[] = [];
  for (let c = 0; c < ncol; c++) {
    const t = dep.topo[c];
    if (Number.isNaN(t)) continue;
    for (let k = 0; k < nz; k++) {
      const zb = zBase + k * h;
      const top = Math.min(zb + h, t);
      if (top - zb < 0.05 * h) break;
      id[c * nz + k] = col.length;
      col.push(c);
      kk.push(k);
      const v = (top - zb) * area;
      bcm.push(v);
      const cv = Math.min(v, overlap(thick[c], zb, top) * area);
      coal.push(cv);
      thinV.push(Math.min(v - cv, overlap(thin[c], zb, top) * area));
    }
  }
  return {
    grid: g,
    nz,
    zBase,
    bh: h,
    id,
    n: col.length,
    col: Int32Array.from(col),
    k: Int32Array.from(kk),
    bcm: Float64Array.from(bcm),
    coalBcm: Float64Array.from(coal),
    thinBcm: Float64Array.from(thinV),
  };
}

/** EFH (m) for a loaded climb of `benches` benches (fractional): first bench at efhFirstBench, each further one at efhPerBench. */
export function climbEfh(benches: number, inp: Inputs): number {
  if (benches <= 0) return 0;
  if (benches <= 1) return benches * inp.efhFirstBench;
  return inp.efhFirstBench + (benches - 1) * inp.efhPerBench;
}

/** Surface haul distance to the plant (km) by northing: straight line between the north and south ends of the coal. */
export function plantDistance(dep: Deposit, inp: Inputs): (c: number) => number {
  const g = dep.grid;
  let jN = -Infinity, jS = Infinity;
  for (const s of dep.seams)
    s.intervals.forEach((l, c) => {
      if (!l || !l.length) return;
      const j = Math.floor(c / g.nx);
      if (j > jN) jN = j;
      if (j < jS) jS = j;
    });
  if (!Number.isFinite(jN) || jN === jS) return () => inp.plantDistNorth;
  return (c) => {
    const j = Math.floor(c / g.nx);
    const f = Math.min(1, Math.max(0, (jN - j) / (jN - jS))); // 0 = north end, 1 = south end
    return inp.plantDistNorth + f * (inp.plantDistSouth - inp.plantDistNorth);
  };
}

/**
 * EFH (m) to move a loaded truck from elevation zFrom to zTo: climbing uses climbEfh (first bench, then each further
 * bench); going down uses efhDownPerBench per bench.
 */
export function liftEfh(zFrom: number, zTo: number, inp: Inputs): number {
  const n = (zTo - zFrom) / inp.benchHeight;
  return n >= 0 ? climbEfh(n, inp) : -n * inp.efhDownPerBench;
}

/**
 * Value of a block (CAD):
 *   coal t   = coal BCM x density;  mined = coal t x recovery;  ROM = mined / (1 - dilution);  clean = ROM x yield
 *   revenue  = clean x price (USD) x FX;  selling = clean x selling cost;  processing = ROM x processing cost
 *   mining   = BCM x mining cost
 *   haul     = truck cost x (coal BCM mined x EFH to plant + waste BCM x EFH to dump)
 * EFH (km): vertical lift from the block's mid-height to the plant (coal) or the waste dump (waste) elevation, up or
 * down by benches, plus a flat surface leg (plant distance by northing; waste surface haul). The pit is mined top
 * down, so a block's haul does not climb over the ground that used to be above it.
 */
export function blockValue(bm: BlockModel, b: number, _dep: Deposit, inp: Inputs, plantKm: (c: number) => number): BlockValue {
  const c = bm.col[b];
  const zMid = bm.zBase + (bm.k[b] + 0.5) * bm.bh;
  const bcm = bm.bcm[b];
  const coalBcm = bm.coalBcm[b];
  const coalT = coalBcm * inp.coalDensity;
  const mined = coalT * inp.recovery;
  const romT = mined / Math.max(1e-6, 1 - inp.dilution);
  const cleanT = romT * inp.yieldFrac;
  const revenue = cleanT * inp.priceUsd * inp.fx;
  const sellingCost = cleanT * inp.sellingCost;
  const processingCost = romT * inp.processingCost;
  const miningCost = bcm * inp.miningCost;
  const efhCoalKm = liftEfh(zMid, inp.plantElevation, inp) / 1000 + plantKm(c);
  const efhWasteKm = liftEfh(zMid, inp.wasteDumpElevation, inp) / 1000 + inp.wasteSurfaceKm;
  const minedBcm = coalBcm * inp.recovery;
  const wasteBcm = bcm - minedBcm;
  const coalHaulCost = minedBcm * inp.truckCost * efhCoalKm;
  const wasteHaulCost = wasteBcm * inp.truckCost * efhWasteKm;
  const value = revenue - sellingCost - processingCost - miningCost - coalHaulCost - wasteHaulCost;
  return { bcm, coalBcm, wasteBcm, coalT, romT, cleanT, revenue, sellingCost, processingCost, miningCost, coalHaulCost, wasteHaulCost, efhCoalKm, efhWasteKm, value };
}
