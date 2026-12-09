import type { BlockModel, Deposit, Settings } from './types';
import { miningCostPerBcm, overlap } from './blockModel';

/** Mining cost of a block: base cost on all BCM; the per-bench haul increment on all BCM, or on coal only when waste haul is costed by distance. */
function blockMineCost(bm: BlockModel, b: number, st: Settings, coalBcm: number): number {
  const full = miningCostPerBcm(bm, b, st);
  if (!st.wasteModule || !st.wasteHaulEnabled) return bm.bcm[b] * full;
  return bm.bcm[b] * st.miningCost + Math.min(coalBcm, bm.bcm[b]) * (full - st.miningCost);
}

/** What one block delivers, split by blend group (all arrays indexed by block id). */
export interface BlockContent {
  groups: string[];
  qualities: string[];
  bcm: Float64Array;
  wasteBcm: Float64Array;
  rom: Float64Array;
  clean: Float64Array;
  cleanG: Float64Array[]; // [group][block]
  qualG: Float64Array[][]; // [group][quality][block] = clean t x quality
  mineCost: Float64Array; // $ to mine the whole block
}

export function groupsOf(dep: Deposit): string[] {
  const out: string[] = [];
  for (const s of dep.seams) if (!out.includes(s.group)) out.push(s.group);
  return out;
}

/**
 * Block content from per-seam coal tonnes.
 * ROM t = in-situ coal x recovery / (1 - dilution); clean t = in-situ coal x recovery x plant yield (per seam);
 * group quality = clean-tonne-weighted average of the seam qualities in that group.
 * qualityFactor (optional) multiplies a seam's quality per column (used for quality uncertainty).
 */
export function computeContent(
  dep: Deposit,
  bm: BlockModel,
  st: Settings,
  coalT: Float64Array[] = bm.coalT,
  coalBcm: Float64Array = bm.coalBcm,
  qualityFactor?: Float64Array[], // [seam][column]
): BlockContent {
  const n = bm.n;
  const groups = groupsOf(dep);
  const qualities = dep.qualityNames;
  const gi = dep.seams.map((s) => groups.indexOf(s.group));
  const rom = new Float64Array(n);
  const clean = new Float64Array(n);
  const cleanG = groups.map(() => new Float64Array(n));
  const qualG = groups.map(() => qualities.map(() => new Float64Array(n)));
  const wasteBcm = new Float64Array(n);
  const mineCost = new Float64Array(n);
  const rec = st.miningRecovery;
  const romFactor = rec / Math.max(1e-6, 1 - st.dilution);
  for (let b = 0; b < n; b++) {
    let inSitu = 0;
    const c = bm.col[b];
    for (let s = 0; s < dep.seams.length; s++) {
      const t = coalT[s][b];
      if (t <= 0) continue;
      inSitu += t;
      const seam = dep.seams[s];
      const cl = t * rec * seam.yield;
      clean[b] += cl;
      cleanG[gi[s]][b] += cl;
      const f = qualityFactor ? qualityFactor[s][c] : 1;
      const qg = qualG[gi[s]];
      for (let qi = 0; qi < qualities.length; qi++) qg[qi][b] += cl * (seam.quality[qualities[qi]] ?? 0) * f;
    }
    rom[b] = inSitu * romFactor;
    wasteBcm[b] = Math.max(0, bm.bcm[b] - coalBcm[b]);
    mineCost[b] = blockMineCost(bm, b, st, coalBcm[b]);
  }
  return { groups, qualities, bcm: bm.bcm, wasteBcm, rom, clean, cleanG, qualG, mineCost };
}

/** Recompute per-seam coal tonnes for the same block geometry with different seam intervals (one realization). */
export function recomputeCoal(
  dep: Deposit,
  bm: BlockModel,
  st: Settings,
  intervals: number[][][], // [seam][column] flat interval lists
): { coalT: Float64Array[]; coalBcm: Float64Array } {
  const n = bm.n;
  const area = bm.grid.dx * bm.grid.dx;
  const coalT = dep.seams.map(() => new Float64Array(n));
  const coalBcm = new Float64Array(n);
  const design = st.pitMode === 'design' && !!dep.pitShell;
  // seams present in each column (CSR), so blocks only look at their own seams
  const N = bm.grid.nx * bm.grid.ny;
  const start = new Int32Array(N + 1);
  for (let s = 0; s < intervals.length; s++) for (let c = 0; c < N; c++) if (intervals[s][c]?.length) start[c + 1]++;
  for (let c = 0; c < N; c++) start[c + 1] += start[c];
  const fill = start.slice(0, N);
  const list = new Int32Array(start[N]);
  for (let s = 0; s < intervals.length; s++) for (let c = 0; c < N; c++) if (intervals[s][c]?.length) list[fill[c]++] = s;
  for (let b = 0; b < n; b++) {
    const c = bm.col[b];
    const zb = bm.zBase + bm.k[b] * bm.bh;
    const t = dep.topo[c];
    let floor = -Infinity;
    if (design) {
      const sh = dep.pitShell![c];
      floor = Number.isNaN(sh) ? t : sh;
    }
    const top = Math.min(zb + bm.bh, t);
    const bot = Math.max(zb, floor);
    let v = 0;
    for (let q = start[c]; q < start[c + 1]; q++) {
      const s = list[q];
      const th = overlap(intervals[s][c], bot, top);
      v += th * area;
      coalT[s][b] = th * area * dep.seams[s].density;
    }
    coalBcm[b] = Math.min(v, bm.bcm[b]);
  }
  return { coalT, coalBcm };
}

/**
 * One realization's block content straight from perturbed seam intervals (same result as recomputeCoal followed by
 * computeContent, without the per-seam tonnage arrays). Only the seams present in a column are visited.
 */
export function contentFromIntervals(dep: Deposit, bm: BlockModel, st: Settings, intervals: number[][][], qualityFactor?: Float64Array[]): BlockContent {
  const n = bm.n;
  const area = bm.grid.dx * bm.grid.dx;
  const N = bm.grid.nx * bm.grid.ny;
  const groups = groupsOf(dep);
  const qualities = dep.qualityNames;
  const gi = dep.seams.map((s) => groups.indexOf(s.group));
  const rom = new Float64Array(n);
  const clean = new Float64Array(n);
  const cleanG = groups.map(() => new Float64Array(n));
  const qualG = groups.map(() => qualities.map(() => new Float64Array(n)));
  const wasteBcm = new Float64Array(n);
  const mineCost = new Float64Array(n);
  const rec = st.miningRecovery;
  const romFactor = rec / Math.max(1e-6, 1 - st.dilution);
  const design = st.pitMode === 'design' && !!dep.pitShell;
  const start = new Int32Array(N + 1);
  for (let s = 0; s < intervals.length; s++) for (let c = 0; c < N; c++) if (intervals[s][c]?.length) start[c + 1]++;
  for (let c = 0; c < N; c++) start[c + 1] += start[c];
  const fill = start.slice(0, N);
  const list = new Int32Array(start[N]);
  for (let s = 0; s < intervals.length; s++) for (let c = 0; c < N; c++) if (intervals[s][c]?.length) list[fill[c]++] = s;
  for (let b = 0; b < n; b++) {
    const c = bm.col[b];
    const zb = bm.zBase + bm.k[b] * bm.bh;
    const t0 = dep.topo[c];
    let floor = -Infinity;
    if (design) {
      const sh = dep.pitShell![c];
      floor = Number.isNaN(sh) ? t0 : sh;
    }
    const top = Math.min(zb + bm.bh, t0);
    const bot = Math.max(zb, floor);
    let v = 0;
    let inSitu = 0;
    for (let q = start[c]; q < start[c + 1]; q++) {
      const s = list[q];
      const th = overlap(intervals[s][c], bot, top);
      if (th <= 0) continue;
      v += th * area;
      const seam = dep.seams[s];
      const t = th * area * seam.density;
      inSitu += t;
      const cl = t * rec * seam.yield;
      clean[b] += cl;
      cleanG[gi[s]][b] += cl;
      const f = qualityFactor ? qualityFactor[s][c] : 1;
      const qg = qualG[gi[s]];
      for (let qi = 0; qi < qualities.length; qi++) qg[qi][b] += cl * (seam.quality[qualities[qi]] ?? 0) * f;
    }
    rom[b] = inSitu * romFactor;
    wasteBcm[b] = Math.max(0, bm.bcm[b] - Math.min(v, bm.bcm[b]));
    mineCost[b] = blockMineCost(bm, b, st, v);
  }
  return { groups, qualities, bcm: bm.bcm, wasteBcm, rom, clean, cleanG, qualG, mineCost };
}
