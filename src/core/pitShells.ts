import type { BlockEconomics, BlockModel, Settings } from './types';
import { forEachArc, slopePattern } from './precedence';
import { maxClosure } from './maxflow';

export interface ShellSet {
  rfs: number[]; // ascending, one per distinct shell
  /** index of the smallest shell containing the block; 255 = outside every shell */
  shellOf: Uint8Array;
  stats: { rf: number; bcm: number; wasteBcm: number; rom: number; clean: number; value: number; sr: number }[];
  /** index into rfs of the shell at RF = 1 (or the full design pit) */
  rf1Index: number;
  arcCount: number;
  forbidden: number;
}

export function revenueFactors(st: Settings): number[] {
  const out = new Set<number>();
  const step = Math.max(0.01, st.rfStep);
  for (let rf = st.rfMin; rf <= st.rfMax + 1e-9; rf += step) out.add(Math.round(rf * 1000) / 1000);
  out.add(1);
  return [...out].sort((a, b) => a - b);
}

/**
 * Nested pit shells by parametric revenue factor (Whittle): solve the max closure for block values
 * v(RF) = RF * revenue - cost, from the largest RF down. Shells are nested, so each smaller-RF problem only needs the
 * blocks of the previous (larger) shell. In design mode the whole design pit is added as the outermost shell.
 */
export function nestedShells(
  bm: BlockModel,
  ec: BlockEconomics,
  st: Settings,
  progress?: (msg: string) => void,
): ShellSet {
  const n = bm.n;
  const pattern = slopePattern(st, bm.grid.dx);
  // 1. forbidden blocks: outside permit, or needing ground outside the grid, or needing a forbidden block
  const forbidden = new Uint8Array(n);
  for (let b = 0; b < n; b++) if (!bm.mineable[b]) forbidden[b] = 1;
  const arcsV: number[] = [];
  const arcsU: number[] = [];
  forEachArc(bm, pattern, (b, u) => {
    if (u === -2) forbidden[b] = 1;
    else {
      arcsV.push(b);
      arcsU.push(u);
    }
  });
  // propagate downwards: process blocks from the top bench down
  const order = Array.from({ length: n }, (_, b) => b).sort((a, b) => bm.k[b] - bm.k[a]);
  const needs: number[][] = Array.from({ length: n }, () => []);
  for (let a = 0; a < arcsV.length; a++) needs[arcsV[a]].push(arcsU[a]);
  for (const b of order) {
    if (forbidden[b]) continue;
    for (const u of needs[b])
      if (forbidden[u]) {
        forbidden[b] = 1;
        break;
      }
  }
  const arcs: number[] = [];
  for (let a = 0; a < arcsV.length; a++) if (!forbidden[arcsV[a]]) arcs.push(arcsV[a], arcsU[a]);
  const arcArr = Int32Array.from(arcs);

  const design = st.pitMode === 'design';
  const rfs = revenueFactors(st).filter((r) => !design || r <= 1 + 1e-9);
  let domain: number[] = [];
  for (let b = 0; b < n; b++) if (!forbidden[b]) domain.push(b);
  const weight = new Float64Array(n);
  const membership: Uint8Array[] = new Array(rfs.length);
  for (let q = rfs.length - 1; q >= 0; q--) {
    const rf = rfs[q];
    progress?.(`Pit shell RF ${rf.toFixed(2)} (${domain.length.toLocaleString()} blocks)`);
    for (const b of domain) weight[b] = rf * ec.revenue[b] - ec.cost[b];
    const nodes = Int32Array.from(domain);
    const inPit = maxClosure(n, nodes, weight, arcArr);
    membership[q] = inPit;
    domain = domain.filter((b) => inPit[b]);
  }
  // distinct shells
  const shellOf = new Uint8Array(n).fill(255);
  const distinctRfs: number[] = [];
  let prevCount = -1;
  let rf1Index = -1;
  for (let q = 0; q < rfs.length; q++) {
    let count = 0;
    for (let b = 0; b < n; b++) if (membership[q][b]) count++;
    if (count === 0) continue;
    if (count === prevCount) {
      if (Math.abs(rfs[q] - 1) < 1e-9) rf1Index = distinctRfs.length - 1;
      continue;
    }
    const idx = distinctRfs.length;
    distinctRfs.push(rfs[q]);
    if (Math.abs(rfs[q] - 1) < 1e-9) rf1Index = idx;
    for (let b = 0; b < n; b++) if (membership[q][b] && shellOf[b] === 255) shellOf[b] = Math.min(254, idx);
    prevCount = count;
  }
  if (design) {
    // whole design pit as the outermost shell (blocks that LG drops at RF<=1 are still mined in design mode)
    const idx = distinctRfs.length;
    let added = 0;
    for (let b = 0; b < n; b++)
      if (!forbidden[b] && shellOf[b] === 255) {
        shellOf[b] = Math.min(254, idx);
        added++;
      }
    if (added > 0 || idx === 0) distinctRfs.push(Infinity);
    rf1Index = distinctRfs.length - 1;
  }
  if (rf1Index < 0) rf1Index = distinctRfs.length - 1;

  // cumulative stats at RF = 1
  const stats = distinctRfs.map((rf) => ({ rf, bcm: 0, wasteBcm: 0, rom: 0, clean: 0, value: 0, sr: 0 }));
  for (let b = 0; b < n; b++) {
    const s = shellOf[b];
    if (s === 255) continue;
    for (let q = s; q < stats.length; q++) {
      stats[q].bcm += bm.bcm[b];
      stats[q].wasteBcm += bm.bcm[b] - bm.coalBcm[b];
      stats[q].rom += ec.rom[b];
      stats[q].clean += ec.clean[b];
      stats[q].value += ec.revenue[b] - ec.cost[b];
    }
  }
  for (const s of stats) s.sr = s.rom > 0 ? s.wasteBcm / s.rom : 0;
  let nForbidden = 0;
  for (let b = 0; b < n; b++) nForbidden += forbidden[b];
  return { rfs: distinctRfs, shellOf, stats, rf1Index, arcCount: arcArr.length / 2, forbidden: nForbidden };
}
