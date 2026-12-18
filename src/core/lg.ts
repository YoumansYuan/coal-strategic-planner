import type { BlockModel, BlockValue, Deposit, Inputs } from './types';
import { blockValue, buildBlocks, plantDistance, regrid } from './blocks';
import { buildSlopes, forbiddenBlocks, forEachNeed, type SlopeModel } from './slopes';
import { maxClosureCsr } from './maxflow';
import { limitMask, type PitLimit } from './limit';

export interface PitStats {
  blocks: number;
  bcm: number;
  wasteBcm: number;
  coalT: number; // in-situ coal tonnes (seams >= min thickness)
  romT: number;
  cleanT: number;
  minedCoalBcm: number; // coal BCM x recovery
  sr: number; // strip ratio, waste BCM / ROM t (the UI offers other definitions, see stripRatio)
  value: number; // undiscounted, CAD
}

export interface LgResult {
  /** per column: 1 inside the pit limit boundary (undefined = no boundary) */
  allowed?: Uint8Array;
  dep: Deposit; // at the run's block size
  bm: BlockModel;
  slopes: SlopeModel;
  value: Float64Array; // block value (CAD)
  inLg: Uint8Array;
  inDesign: Uint8Array;
  forbidden: Uint8Array;
  /** LG pit floor per column (bottom of the lowest mined block), NaN = not mined */
  lgFloor: Float64Array;
  lg: PitStats;
  design: PitStats | null;
  both: PitStats;
  lgOnly: PitStats;
  designOnly: PitStats;
  counts: { blocks: number; solved: number; arcs: number; forbidden: number; positive: number };
  times: { blocks: number; slopes: number; arcs: number; solve: number; total: number };
}

export const emptyStats = (): PitStats => ({ blocks: 0, bcm: 0, wasteBcm: 0, minedCoalBcm: 0, coalT: 0, romT: 0, cleanT: 0, sr: 0, value: 0 });

export function add(s: PitStats, v: BlockValue) {
  s.blocks++;
  s.bcm += v.bcm;
  s.wasteBcm += v.wasteBcm;
  s.minedCoalBcm += v.bcm - v.wasteBcm;
  s.coalT += v.coalT;
  s.romT += v.romT;
  s.cleanT += v.cleanT;
  s.value += v.value;
}
export type SrMode = 'bcm' | 't' | 'bcmRom';
export const SR_MODES: { k: SrMode; label: string; unit: string }[] = [
  { k: 'bcm', label: 'BCM waste / BCM coal', unit: 'BCM/BCM' },
  { k: 't', label: 't waste / t coal', unit: 't/t' },
  { k: 'bcmRom', label: 'BCM waste / ROM t', unit: 'BCM/t' },
];
/**
 * Strip ratio. Coal = mined coal (in-situ coal x recovery): BCM, or t = ROM t. Waste t = waste BCM x waste density.
 */
export function stripRatio(s: PitStats, mode: SrMode, wasteDensity: number): number {
  if (mode === 'bcm') return s.minedCoalBcm > 0 ? s.wasteBcm / s.minedCoalBcm : NaN;
  if (mode === 't') return s.romT > 0 ? (s.wasteBcm * wasteDensity) / s.romT : NaN;
  return s.romT > 0 ? s.wasteBcm / s.romT : NaN;
}
export const finish = (s: PitStats) => ((s.sr = s.romT > 0 ? s.wasteBcm / s.romT : 0), s);

/**
 * Ultimate pit limit by max closure (same pit as Lerchs-Grossmann).
 * 1. Blocks (column x bench) and their values.
 * 2. Slope precedence per column (HW angle, FW angle where beds dip).
 * 3. Only blocks needed by some positive block can be in the best pit, so the solve is limited to the upward cones
 *    of the positive blocks (the answer is the same, the graph is much smaller).
 * 4. Max closure by min cut (push-relabel).
 */
export function runLg(dep0: Deposit, inp: Inputs, progress?: (msg: string, frac?: number) => void, limit?: PitLimit | null): LgResult {
  const t0 = performance.now();
  const dep = regrid(dep0, inp.blockSize);
  progress?.('Building blocks', 0);
  const bm = buildBlocks(dep, inp);
  const plantKm = plantDistance(dep, inp);
  const value = new Float64Array(bm.n);
  for (let b = 0; b < bm.n; b++) value[b] = blockValue(bm, b, dep, inp, plantKm).value;
  const t1 = performance.now();
  progress?.(`Slope rules (${bm.n.toLocaleString()} blocks)`, 0.08);
  const slopes = buildSlopes(dep, inp);
  const t2 = performance.now();
  progress?.('Precedence (slope) rules', 0.45);
  const allowed = limit && limit.polys.length ? limitMask(dep.grid, limit) : undefined;
  const forbidden = forbiddenBlocks(bm, slopes, allowed);
  const t3 = performance.now();
  progress?.('Solving max closure', 0.55);
  const sol = solvePit(bm, slopes, value, forbidden);
  const inLg = sol.inPit;
  const { N, arcs, positive } = sol;
  const t4 = performance.now();

  // design shell: block mined if its centre is at or above the shell surface
  const inDesign = new Uint8Array(bm.n);
  const hasDesign = !!dep.pitShell;
  if (dep.pitShell)
    for (let b = 0; b < bm.n; b++) {
      const sh = dep.pitShell[bm.col[b]];
      if (!Number.isNaN(sh) && bm.zBase + (bm.k[b] + 0.5) * bm.bh >= sh) inDesign[b] = 1;
    }
  const lg = emptyStats(), design = emptyStats(), both = emptyStats(), lgOnly = emptyStats(), designOnly = emptyStats();
  const lgFloor = new Float64Array(dep.grid.nx * dep.grid.ny).fill(NaN);
  for (let b = 0; b < bm.n; b++) {
    const a = inLg[b], d = inDesign[b];
    if (!a && !d) continue;
    const v = blockValue(bm, b, dep, inp, plantKm);
    if (a) {
      add(lg, v);
      const z = bm.zBase + bm.k[b] * bm.bh;
      const c = bm.col[b];
      if (!(lgFloor[c] <= z)) lgFloor[c] = z;
    }
    if (d) add(design, v);
    if (a && d) add(both, v);
    else if (a) add(lgOnly, v);
    else add(designOnly, v);
  }
  let nf = 0;
  for (let b = 0; b < bm.n; b++) nf += forbidden[b];
  const t5 = performance.now();
  return {
    allowed,
    dep,
    bm,
    slopes,
    value,
    inLg,
    inDesign,
    forbidden,
    lgFloor,
    lg: finish(lg),
    design: hasDesign ? finish(design) : null,
    both: finish(both),
    lgOnly: finish(lgOnly),
    designOnly: finish(designOnly),
    counts: { blocks: bm.n, solved: N, arcs, forbidden: nf, positive },
    times: { blocks: t1 - t0, slopes: t2 - t1, arcs: t3 - t2, solve: t4 - t3, total: t5 - t0 },
  };
}

/**
 * Max closure of the block values `value`, by min cut. Only the upward slope cones of the positive, not forbidden
 * blocks go into the solve (no other block can improve the pit). `within` (optional) limits the solve to a set of
 * blocks that is itself a closure (e.g. a larger pit) and `fixed` (optional) is a closure that is mined anyway (e.g. a
 * smaller pit): its blocks are left out and arcs to them are already met. With nested pits the answer is the same.
 * The returned pit includes `fixed`.
 */
export function solvePit(bm: BlockModel, slopes: SlopeModel, value: Float64Array, forbidden: Uint8Array, within?: Uint8Array, fixed?: Uint8Array): { inPit: Uint8Array; N: number; arcs: number; positive: number } {
  const local = new Int32Array(bm.n).fill(-1);
  const nodes: number[] = [];
  let positive = 0;
  for (let b = 0; b < bm.n; b++)
    if (value[b] > 0 && !forbidden[b] && (!within || within[b]) && !(fixed && fixed[b])) {
      positive++;
      local[b] = nodes.length;
      nodes.push(b);
    }
  for (let q = 0; q < nodes.length; q++)
    forEachNeed(bm, slopes, nodes[q], (u) => {
      if (u >= 0 && local[u] < 0 && !(fixed && fixed[u])) {
        local[u] = nodes.length;
        nodes.push(u);
      }
    });
  const N = nodes.length;
  const live = (u: number) => u >= 0 && !(fixed && fixed[u]);
  const start = new Int32Array(N + 1);
  for (let q = 0; q < N; q++) {
    let d = 0;
    forEachNeed(bm, slopes, nodes[q], (u) => live(u) && d++);
    start[q + 1] = start[q] + d;
  }
  const adj = new Int32Array(start[N]);
  for (let q = 0, w = 0; q < N; q++) forEachNeed(bm, slopes, nodes[q], (u) => live(u) && (adj[w++] = local[u]));
  const weight = new Float64Array(N);
  for (let q = 0; q < N; q++) weight[q] = value[nodes[q]];
  const inPit = fixed ? Uint8Array.from(fixed) : new Uint8Array(bm.n);
  if (N) {
    const side = maxClosureCsr(N, weight, start, adj);
    for (let q = 0; q < N; q++) if (side[q]) inPit[nodes[q]] = 1;
  }
  return { inPit, N, arcs: adj.length, positive };
}

/**
 * Run-time estimate from the block count. Measured on the real site model in Node (2026-12-09):
 * 569k blocks (50 m) 5.4 s, 2.26M blocks (25 m) 60 s, i.e. time grows with blocks^1.8 (the min cut dominates).
 * `scale` corrects for the computer: measured / estimated from the last run in this browser.
 */
export function estimateSeconds(blocks: number, scale = 1): number {
  return 60 * Math.pow(blocks / 2.26e6, 1.8) * scale;
}

/** LG pit surface for display: pit floor where mined, topo on the ring of columns next to the pit (so the walls reach
 *  the crest), NaN elsewhere (outside the pit nothing is drawn). */
export function pitSurface(r: LgResult): Float64Array {
  const g = r.dep.grid;
  const s = new Float64Array(g.nx * g.ny).fill(NaN);
  for (let j = 0; j < g.ny; j++)
    for (let i = 0; i < g.nx; i++) {
      const c = j * g.nx + i;
      if (!Number.isNaN(r.lgFloor[c])) { s[c] = r.lgFloor[c]; continue; }
      let near = false;
      for (let dj = -1; dj <= 1 && !near; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < g.nx && jj < g.ny && !Number.isNaN(r.lgFloor[jj * g.nx + ii])) { near = true; break; }
        }
      if (near) s[c] = r.dep.topo[c];
    }
  return s;
}

export interface SectionData {
  axis: 'ew' | 'ns';
  index: number;
  n: number; // columns along the section
  dx: number;
  zBase: number;
  bh: number;
  topo: Float64Array;
  design: Float64Array; // NaN where no design shell
  lgFloor: Float64Array;
  /** blocks along the section: position along (column number), bench, block id, value, flags (1 LG, 2 design, 4 forbidden, 8 has coal) */
  pos: Int32Array;
  k: Int32Array;
  b: Int32Array;
  value: Float64Array;
  flags: Uint8Array;
  /** fraction of the block that is coal */
  coalFrac: Float32Array;
  /** nested shell of each block (255 = none), when shells have been run */
  shell?: Uint8Array;
  /** bench design surface along the section (u in column units from the section start, z NaN = not dug), when built */
  auto?: { u: Float32Array; z: Float32Array; kind: Uint8Array };
  /** bench design surface of the final pit shell (shells tab) */
  finalSurf?: { u: Float32Array; z: Float32Array; kind: Uint8Array };
}

/** Blocks on one E-W row (index = row, west to east) or N-S column (index = column, north to south). */
export function section(r: LgResult, axis: 'ew' | 'ns', index: number, shellOf?: Uint8Array): SectionData {
  const g = r.dep.grid;
  const bm = r.bm;
  const n = axis === 'ew' ? g.nx : g.ny;
  const colAt = (p: number) => (axis === 'ew' ? index * g.nx + p : (g.ny - 1 - p) * g.nx + index);
  const topo = new Float64Array(n), design = new Float64Array(n), floor = new Float64Array(n);
  const pos: number[] = [], kk: number[] = [], ids: number[] = [], val: number[] = [], fl: number[] = [], cf: number[] = [];
  for (let p = 0; p < n; p++) {
    const c = colAt(p);
    topo[p] = r.dep.topo[c];
    design[p] = r.dep.pitShell ? r.dep.pitShell[c] : NaN;
    floor[p] = r.lgFloor[c];
    for (let k = 0; k < bm.nz; k++) {
      const b = bm.id[c * bm.nz + k];
      if (b < 0) continue;
      pos.push(p);
      kk.push(k);
      ids.push(b);
      val.push(r.value[b]);
      fl.push((r.inLg[b] ? 1 : 0) | (r.inDesign[b] ? 2 : 0) | (r.forbidden[b] ? 4 : 0) | (bm.coalBcm[b] > 0 ? 8 : 0));
      cf.push(bm.coalBcm[b] / bm.bcm[b]);
    }
  }
  return {
    axis, index, n, dx: g.dx, zBase: bm.zBase, bh: bm.bh, topo, design, lgFloor: floor,
    pos: Int32Array.from(pos), k: Int32Array.from(kk), b: Int32Array.from(ids), value: Float64Array.from(val), flags: Uint8Array.from(fl), coalFrac: Float32Array.from(cf),
    shell: shellOf ? Uint8Array.from(ids, (b) => shellOf[b]) : undefined,
  };
}
