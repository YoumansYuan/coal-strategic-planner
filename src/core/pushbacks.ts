import type { Inputs } from './types';
import { blockValue, plantDistance } from './blocks';
import { add, emptyStats, finish, solvePit, type LgResult, type PitStats } from './lg';
import { forEachNeed } from './slopes';
import { orderNpv, revenueFactors, yearTable, type BlockArrays, type YearRow } from './shells';

export interface PushbackResult {
  /** revenue factors of the fine nested shells the boundaries were chosen from; the last one is 1.0 (the LG pit) */
  rfs: number[];
  /** cumulative clean t of each fine shell pit */
  fineClean: number[];
  /** per phase: index into rfs of its outer shell (before the minimum width rule) */
  bounds: number[];
  /** per block: phase index, 255 = not in the LG pit */
  phaseOf: Uint8Array;
  /** per phase: the blocks it adds (after the minimum width rule) */
  phases: PitStats[];
  /** per phase: years at the plant capacity, and the year it starts (from 0) */
  years: number[];
  start: number[];
  /** NPV of the LG pit mined phase by phase (each phase top bench down), and the same for the best / worst case */
  npv: number;
  best: number;
  worst: number;
  /** NPV of the phase order before the minimum width rule (the value the boundaries were chosen for) */
  npvChosen: number;
  yearly: YearRow[];
  /** blocks moved to another phase by the minimum width rule */
  moved: { blocks: number; bcm: number; passes: number };
  /** per column: first phase that mines it (outline at surface), and the phase of its lowest mined block */
  planFirst: Uint8Array;
  planFloor: Uint8Array;
  times: { shells: number; choose: number; width: number };
}

/**
 * Pushbacks (phases) from nested shells (413 / 419: pushback design from the pit-by-pit graph).
 * 1. Fine nested shells from RF min to 1.0 (the LG pit) in steps of pbRfStep (divide and conquer, as the shells tab).
 * 2. Boundaries: n shells, the last one the LG pit, chosen by dynamic programming for the highest NPV of the order
 *    "phase 1, then phase 2, ...", each phase mined top bench down, on the clean coal clock of the shells tab.
 * 3. Minimum width: on each bench a phase must be pbMinWidth wide between its inner wall and its outer wall; narrower
 *    blocks go to the next phase (the last phase's go to the one before), with every block the slopes tie to them.
 */
export function runPushbacks(r: LgResult, inp: Inputs, progress?: (msg: string) => void): PushbackResult {
  const t0 = performance.now();
  const { bm, slopes, forbidden, dep } = r;
  const plantKm = plantDistance(dep, inp);
  const N = bm.n;
  const rev = new Float64Array(N), cost = new Float64Array(N), base = new Float64Array(N), clean = new Float64Array(N);
  const arr: BlockArrays = { bcm: new Float64Array(N), waste: new Float64Array(N), rom: new Float64Array(N), clean, rev, mining: new Float64Array(N), haul: new Float64Array(N), proc: new Float64Array(N), sell: new Float64Array(N) };
  for (let b = 0; b < N; b++) {
    if (!r.inLg[b]) continue;
    const v = blockValue(bm, b, dep, inp, plantKm);
    rev[b] = v.revenue; cost[b] = v.revenue - v.value; base[b] = v.value; clean[b] = v.cleanT;
    arr.bcm[b] = v.bcm; arr.waste[b] = v.wasteBcm; arr.rom[b] = v.romT;
    arr.mining[b] = v.miningCost; arr.haul[b] = v.coalHaulCost + v.wasteHaulCost; arr.proc[b] = v.processingCost; arr.sell[b] = v.sellingCost;
  }

  // 1. fine nested shells inside the LG pit
  const rfs = revenueFactors(Math.min(inp.rfMin, 1), 1, Math.max(0.001, inp.pbRfStep)).filter((x) => x < 1 - 1e-9);
  rfs.push(1);
  const S = rfs.length;
  const lgPit = Uint8Array.from(r.inLg);
  const pitAt: (Uint8Array | undefined)[] = new Array(S);
  pitAt[S - 1] = lgPit;
  let done = 0;
  const solveAt = (s: number, within?: Uint8Array, fixed?: Uint8Array) => {
    progress?.(`Fine shell ${++done} of ${S - 1} (RF ${rfs[s]})`);
    const val = Float64Array.from(rev, (x, b) => rfs[s] * x - cost[b]);
    pitAt[s] = solvePit(bm, slopes, val, forbidden, within, fixed).inPit;
  };
  if (S > 1) solveAt(0, lgPit);
  const split = (lo: number, hi: number) => {
    if (hi - lo < 2) return;
    const mid = (lo + hi) >> 1;
    solveAt(mid, pitAt[hi], pitAt[lo]);
    split(lo, mid);
    split(mid, hi);
  };
  split(0, S - 1);
  const fineOf = new Uint8Array(N).fill(255);
  for (let s = S - 1; s >= 0; s--) {
    const p = pitAt[s]!;
    for (let b = 0; b < N; b++) if (p[b] && lgPit[b]) fineOf[b] = s;
  }
  const t1 = performance.now();

  // every LG pit block, top bench first (then by column): the order inside a phase
  const all: number[] = [];
  for (let b = 0; b < N; b++) if (lgPit[b]) all.push(b);
  all.sort((a, b) => bm.k[b] - bm.k[a] || bm.col[a] - bm.col[b]);
  const capT = Math.max(1e-9, inp.plantCapacity * 1e6);
  const shellClean = new Array(S).fill(0);
  const shellBlocks = new Array(S).fill(0);
  for (const b of all) { shellClean[fineOf[b]] += clean[b]; shellBlocks[fineOf[b]]++; }
  const fineClean: number[] = [];
  shellClean.reduce((acc, c) => { fineClean.push(acc + c); return acc + c; }, 0);

  // 2. P[a + 1][b] = NPV of phase (a, b] (shells a+1 .. b) started after shells 0..a are mined (clock offset)
  progress?.('Choosing the phase boundaries');
  const maxYears = Math.ceil((fineClean[S - 1] || 0) / capT) + 2;
  const disc = Array.from({ length: maxYears + 1 }, (_, y) => 1 / Math.pow(1 + inp.discountRate, y + 1));
  const P: Float64Array[] = [];
  for (let a = -1; a < S - 1; a++) {
    const off = a >= 0 ? fineClean[a] : 0;
    const npv = new Float64Array(S).fill(-Infinity);
    const w = new Float64Array(S);
    for (let b = a + 1; b < S; b++) npv[b] = 0;
    for (const x of all) {
      const f = fineOf[x];
      if (f <= a) continue;
      const c = clean[x], v = base[x];
      for (let b = f; b < S; b++) {
        const y = Math.floor((off + w[b] + c / 2) / capT);
        npv[b] += v * disc[Math.min(y, maxYears)];
        w[b] += c;
      }
    }
    // a phase must add blocks
    let blocks = 0;
    for (let b = a + 1; b < S; b++) { blocks += shellBlocks[b]; if (!blocks) npv[b] = -Infinity; }
    P.push(npv);
  }
  const n = Math.max(1, Math.min(Math.round(inp.nPushbacks), S));
  // F[k][b]: best NPV of k phases ending at shell b; prev for the boundary before
  const F = Array.from({ length: n + 1 }, () => new Float64Array(S).fill(-Infinity));
  const prev = Array.from({ length: n + 1 }, () => new Int32Array(S).fill(-2));
  for (let b = 0; b < S; b++) { F[1][b] = P[0][b]; prev[1][b] = -1; }
  for (let k = 2; k <= n; k++)
    for (let b = 0; b < S; b++)
      for (let a = 0; a < b; a++) {
        const v = F[k - 1][a] + P[a + 1][b];
        if (v > F[k][b]) { F[k][b] = v; prev[k][b] = a; }
      }
  let k = n;
  while (k > 1 && !Number.isFinite(F[k][S - 1])) k--;
  const bounds: number[] = [];
  for (let b = S - 1, q = k; q >= 1; q--) { bounds.unshift(b); b = prev[q][b]; }
  const npvChosen = F[k][S - 1];
  const nP = bounds.length;
  const phaseOf = new Uint8Array(N).fill(255);
  for (const b of all) { let p = 0; while (fineOf[b] > bounds[p]) p++; phaseOf[b] = p; }
  const t2 = performance.now();

  // 3. minimum pushback width
  progress?.('Minimum pushback width');
  const moved = { blocks: 0, bcm: 0, passes: 0 };
  if (inp.pbMinWidth > 0 && nP > 1) {
    const g = bm.grid, nx = g.nx, ny = g.ny, nz = bm.nz;
    const R = Math.ceil(inp.pbMinWidth / g.dx) + 1;
    const disk: [number, number, number][] = [];
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (di || dj) disk.push([di, dj, Math.hypot(di, dj) * g.dx]);
    disk.sort((a, b) => a[2] - b[2]);
    const byK: number[][] = Array.from({ length: nz }, () => []);
    for (const b of all) byK[bm.k[b]].push(b);
    // state of column c at bench k for phase p: 0 = open before p (air or an earlier phase), 1 = phase p, 2 = still there after p
    const stateAt = (c: number, k: number, p: number) => {
      const b = bm.id[c * nz + k];
      if (b < 0) return bm.zBase + k * bm.bh >= dep.topo[c] - 1e-6 ? 0 : 2;
      const q = phaseOf[b];
      return q === 255 ? 2 : q < p ? 0 : q === p ? 1 : 2;
    };
    const orderUp = all.slice().reverse(); // bottom bench first
    for (let pass = 0; pass < 20; pass++) {
      let changed = 0;
      for (let p = 0; p < nP; p++) {
        const narrow = new Uint8Array(N);
        let any = false;
        for (let kk = 0; kk < nz; kk++)
          for (const b of byK[kk]) {
            if (phaseOf[b] !== p) continue;
            const c = bm.col[b], i = c % nx, j = (c - i) / nx;
            let dIn = Infinity, dOut = Infinity;
            for (const [di, dj, d] of disk) {
              if (d >= dIn && d >= dOut) break;
              const ii = i + di, jj = j + dj;
              if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
              const st = stateAt(jj * nx + ii, kk, p);
              if (st === 0 && d < dIn) dIn = d;
              else if (st === 2 && d < dOut) dOut = d;
            }
            if (dIn + dOut - g.dx < inp.pbMinWidth - 1e-6) { narrow[b] = 1; any = true; }
          }
        if (!any) continue;
        if (p < nP - 1) {
          // later: a block goes to p + 1 if it is narrow or needs a block that is now later (needs are higher benches)
          for (const b of all) {
            if (phaseOf[b] !== p) continue;
            let go = !!narrow[b];
            if (!go) forEachNeed(bm, slopes, b, (u) => { if (u >= 0 && phaseOf[u] !== 255 && phaseOf[u] > p) go = true; });
            if (go) { phaseOf[b] = p + 1; changed++; moved.blocks++; moved.bcm += arr.bcm[b]; }
          }
        } else {
          // last phase: narrow parts go to the phase before, with every block above that they need
          const stack: number[] = [];
          for (const b of orderUp) if (narrow[b]) stack.push(b);
          while (stack.length) {
            const b = stack.pop()!;
            if (phaseOf[b] !== p) continue;
            phaseOf[b] = p - 1; changed++; moved.blocks++; moved.bcm += arr.bcm[b];
            forEachNeed(bm, slopes, b, (u) => { if (u >= 0 && phaseOf[u] === p) stack.push(u); });
          }
        }
      }
      moved.passes = pass + 1;
      if (!changed) break;
    }
  }
  const t3 = performance.now();

  // phase stats, order and value
  const phases = Array.from({ length: nP }, emptyStats);
  for (const b of all) add(phases[phaseOf[b]], blockValue(bm, b, dep, inp, plantKm));
  phases.forEach(finish);
  const order = all.slice().sort((a, b) => phaseOf[a] - phaseOf[b]); // stable: top-down inside a phase
  const npv = orderNpv(order, base, clean, capT, inp.discountRate).npv;
  const best = orderNpv(all.slice().sort((a, b) => fineOf[a] - fineOf[b]), base, clean, capT, inp.discountRate).npv;
  const worst = orderNpv(all, base, clean, capT, inp.discountRate).npv;
  const yearly = yearTable(order, arr, capT, inp.discountRate, 0);
  const years = phases.map((s) => s.cleanT / capT);
  const start: number[] = [];
  years.reduce((acc, y) => { start.push(acc); return acc + y; }, 0);
  const g = dep.grid;
  const planFirst = new Uint8Array(g.nx * g.ny).fill(255);
  const planFloor = new Uint8Array(g.nx * g.ny).fill(255);
  const lowK = new Int32Array(g.nx * g.ny).fill(1 << 30);
  for (const b of all) {
    const c = bm.col[b];
    if (phaseOf[b] < planFirst[c]) planFirst[c] = phaseOf[b];
    if (bm.k[b] < lowK[c]) { lowK[c] = bm.k[b]; planFloor[c] = phaseOf[b]; }
  }
  return {
    rfs, fineClean, bounds, phaseOf, phases, years, start, npv, best, worst, npvChosen, yearly, moved, planFirst, planFloor,
    times: { shells: t1 - t0, choose: t2 - t1, width: t3 - t2 },
  };
}

/** Every block's needs are in the same or an earlier phase (true = the phase order can be mined). */
export function phasesValid(r: LgResult, phaseOf: Uint8Array): boolean {
  let ok = true;
  for (let b = 0; b < r.bm.n && ok; b++) {
    if (phaseOf[b] === 255) continue;
    forEachNeed(r.bm, r.slopes, b, (u) => { if (u >= 0 && (phaseOf[u] === 255 || phaseOf[u] > phaseOf[b])) ok = false; });
  }
  return ok;
}
