import type { BlockEconomics, BlockModel, Deposit, Settings } from './types';

/** Length of overlap between a flat interval list [fw0,hw0,fw1,hw1,...] and [lo, hi]. */
export function overlap(list: number[] | undefined, lo: number, hi: number): number {
  if (!list || hi <= lo) return 0;
  let s = 0;
  for (let q = 0; q + 1 < list.length; q += 2) {
    const a = Math.max(list[q], lo);
    const b = Math.min(list[q + 1], hi);
    if (b > a) s += b - a;
  }
  return s;
}

/**
 * Build the column x bench block model.
 * Each block is the slab [zb, zb + bh] clipped by topography (top) and, in design mode, by the pit shell (bottom).
 * Coal volume per seam = exact overlap of the seam's FW-HW intervals with the slab, so thin dipping seams are not
 * averaged into a block grade: tonnes and quality are carried per seam inside every block.
 */
export function buildBlockModel(dep: Deposit, st: Settings): BlockModel {
  const g = dep.grid;
  const bh = st.benchHeight;
  const ncol = g.nx * g.ny;
  let zmin = Infinity;
  let zmax = -Infinity;
  for (let c = 0; c < ncol; c++) {
    const t = dep.topo[c];
    if (Number.isNaN(t)) continue;
    zmax = Math.max(zmax, t);
    zmin = Math.min(zmin, t);
    for (const s of dep.seams) {
      const iv = s.intervals[c];
      if (iv && iv.length) zmin = Math.min(zmin, Math.max(iv[0], t - st.maxDepth));
    }
    if (dep.pitShell && !Number.isNaN(dep.pitShell[c])) zmin = Math.min(zmin, dep.pitShell[c]);
  }
  // align benches so that one bench toe sits on the bench reference elevation: toes at ref +/- k x bench height
  const ref = st.benchRefElevation;
  const zBase = ref - Math.ceil((ref - (zmin - bh)) / bh) * bh;
  const nz = Math.max(1, Math.ceil((zmax - zBase) / bh));

  const id = new Int32Array(ncol * nz).fill(-1);
  const colA: number[] = [];
  const kA: number[] = [];
  const bcmA: number[] = [];
  const coalBcmA: number[] = [];
  const mineA: number[] = [];
  const coalA: number[][] = dep.seams.map(() => []);
  const area = g.dx * g.dx;
  const design = st.pitMode === 'design' && !!dep.pitShell;

  for (let c = 0; c < ncol; c++) {
    const t = dep.topo[c];
    if (Number.isNaN(t)) continue;
    let floor = -Infinity;
    if (design) {
      const sh = dep.pitShell![c];
      floor = Number.isNaN(sh) ? t : sh; // outside the shell footprint nothing is mined
    }
    const allowed = dep.permit ? dep.permit[c] === 1 : true;
    for (let k = 0; k < nz; k++) {
      const zb = zBase + k * bh;
      const top = Math.min(zb + bh, t);
      const bot = Math.max(zb, floor);
      if (zb + bh < t - st.maxDepth) continue; // deeper than the modelled depth
      if (top - bot < 0.05 * bh) continue; // air or below design floor
      const b = colA.length;
      id[c * nz + k] = b;
      colA.push(c);
      kA.push(k);
      const vol = (top - bot) * area;
      bcmA.push(vol);
      let coalV = 0;
      dep.seams.forEach((s, si) => {
        const th = overlap(s.intervals[c], bot, top);
        coalV += th * area;
        coalA[si].push(th * area * s.density);
      });
      coalBcmA.push(Math.min(coalV, vol));
      mineA.push(allowed ? 1 : 0);
    }
  }
  return {
    grid: g,
    nz,
    zBase,
    bh,
    id,
    n: colA.length,
    col: Int32Array.from(colA),
    k: Int32Array.from(kA),
    bcm: Float64Array.from(bcmA),
    coalBcm: Float64Array.from(coalBcmA),
    coalT: coalA.map((a) => Float64Array.from(a)),
    mineable: Uint8Array.from(mineA),
  };
}

/** Per-block ROM, clean tonnes and revenue / cost at revenue factor 1. */
export function blockEconomics(dep: Deposit, bm: BlockModel, st: Settings): BlockEconomics {
  const n = bm.n;
  const clean = new Float64Array(n);
  const rom = new Float64Array(n);
  const revenue = new Float64Array(n);
  const cost = new Float64Array(n);
  const netPrice = st.price * (1 - st.royaltyPct / 100) - st.sellingCost;
  for (let b = 0; b < n; b++) {
    let inSitu = 0;
    let cl = 0;
    dep.seams.forEach((s, si) => {
      const t = bm.coalT[si][b];
      inSitu += t;
      cl += t * st.miningRecovery * s.yield;
    });
    const r = (inSitu * st.miningRecovery) / Math.max(1e-6, 1 - st.dilution);
    clean[b] = cl;
    rom[b] = r;
    revenue[b] = cl * netPrice;
    cost[b] = r * st.processingCost + bm.bcm[b] * miningCostPerBcm(bm, b, st);
  }
  return { clean, rom, revenue, cost };
}

/** $/BCM for a block: base mining cost + haul increment for each bench below the reference elevation. */
export function miningCostPerBcm(bm: BlockModel, b: number, st: Settings): number {
  const zMid = bm.zBase + (bm.k[b] + 0.5) * bm.bh;
  const benchesBelow = Math.max(0, (st.haulRefElevation - zMid) / bm.bh);
  return st.miningCost + st.haulIncrement * benchesBelow;
}
