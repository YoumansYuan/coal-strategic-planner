import { pitCount, solveWork, splitWork, splitWithProgress } from './nestedWork';
import type { Inputs } from './types';
import { blockValue, plantDistance } from './blocks';
import { add, emptyStats, finish, solvePit, type LgResult, type PitStats } from './lg';
import { forEachNeed } from './slopes';
import { fixedCostPv, orderNpv, yearTable, type BlockArrays, type YearRow } from './shells';

/** One step of the mining order the phases are cut from: a fine shell increment, or one strike slice of a big one. */
export interface PbUnit {
  shell: number; // fine shell index
  slice: number; // 0 .. slices - 1 along strike (0 when the increment is not split)
  slices: number;
  cleanT: number;
}

export type PbRule = 'npv' | 'equal';

/** One way to cut the pit: a boundary rule and a strike direction. */
export interface PbPlan {
  rule: PbRule; // 'npv' = boundaries for the highest NPV, 'equal' = about the same clean coal per phase
  dir: 1 | -1;
  dirLabel: string; // e.g. "south-east to north-west": the order the strike slices are mined in
  units: number; // shell increments and strike slices the boundaries were chosen from
  slicedShells: number[]; // RF of the increments that were cut into strike slices
  /** per block: phase index, 255 = not in the final pit */
  phaseOf: Uint8Array;
  /** per phase: what it mines (after the minimum width rule), the RF of its outer shell and the slices it takes */
  phases: PitStats[];
  phaseRf: number[];
  phaseSlices: string[];
  /** per phase: years at the plant capacity, and the year it starts (from 0) */
  years: number[];
  start: number[];
  /** NPV in phase order (each phase top bench down) before and after the minimum width rule */
  npvChosen: number;
  npv: number;
  yearly: YearRow[];
  /** blocks the minimum width rule moved to the phase before, and narrow blocks left after one pass */
  moved: { blocks: number; bcm: number; narrowLeft: number; passes: number };
  /** per column: first phase that mines it (outline at surface), and the phase of its lowest mined block */
  planFirst: Uint8Array;
  planFloor: Uint8Array;
}

export interface PushbackResult {
  /** revenue factors of the fine nested shells; the last one is the final pit (pbFinalRf, 1.0 = the LG pit) */
  rfs: number[];
  /** cumulative clean t of each fine shell pit */
  fineClean: number[];
  /** strike axis (azimuth of the long axis of the LG pit, deg from north) and the clean t above which an increment is sliced */
  strikeAz: number;
  sliceAbove: number;
  /** 2 rules x 2 directions; chosen = per rule, the direction with the higher NPV */
  plans: PbPlan[];
  chosen: Record<PbRule, number>;
  /** best case (fine shell by shell) and worst case (bench by bench) NPV of the final pit, for comparison */
  best: number;
  worst: number;
  times: { shells: number; choose: number; width: number };
}

/** Revenue factors from min to the final factor (exclusive) in equal steps, then the final factor (at most 1). At most 200. */
export function fineFactors(min: number, step: number, final = 1): number[] {
  const s = Math.max(0.001, step);
  const top = Math.min(1, Math.max(0.001, final));
  const out: number[] = [];
  for (let i = 0; i < 200; i++) {
    const rf = Math.round((Math.min(min, top) + i * s) * 1e6) / 1e6;
    if (rf >= top - 1e-9) break;
    out.push(rf);
  }
  out.push(top);
  return out;
}

const AZ_NAMES = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const azName = (az: number) => AZ_NAMES[Math.round((((az % 360) + 360) % 360) / 45) % 8];

/**
 * Pushbacks (phases) from nested shells (413 / 419: pushback design from the pit-by-pit graph).
 * 1. Fine nested shells from RF min to the final pit (pbFinalRf; 1.0 = the LG pit) in steps of pbRfStep (divide and conquer, as the shells tab).
 * 2. An increment with more clean coal than (LG pit clean coal) / n is cut into slices along the strike axis (the long
 *    axis of the LG pit in plan), with equal clean coal by position; a block whose slope needs a block of a later
 *    slice moves to that slice, so every slice can be mined after the ones before it.
 * 3. Units in order (shell by shell, slices in the strike direction): n phase boundaries by dynamic programming for
 *    the highest NPV of "phase 1, then phase 2, ...", each phase top bench down, on the clean coal clock.
 * 4. Minimum width on each bench (see applyMinWidth). Both strike directions are run; the higher NPV is kept.
 */
export function runPushbacks(r: LgResult, inp: Inputs, progress?: (msg: string, frac?: number) => void): PushbackResult {
  const t0 = performance.now();
  const { bm, slopes, forbidden, dep } = r;
  const plantKm = plantDistance(dep, inp);
  const N = bm.n;
  const g = bm.grid;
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
  const rfs = fineFactors(inp.rfMin, inp.pbRfStep, inp.pbFinalRf);
  const S = rfs.length;
  let lgPit = Uint8Array.from(r.inLg); // the final pit: the LG pit, or the shell at pbFinalRf inside it
  const pitAt: (Uint8Array | undefined)[] = new Array(S);
  let done = 0;
  const cnt = new Float64Array(S);
  const solveAt = (s: number, within?: Uint8Array, fixed?: Uint8Array, frac = 0) => {
    const nSolve = rfs[S - 1] < 1 - 1e-9 ? S : S - 1;
    progress?.(`Fine shell ${++done} of ${nSolve} (RF ${rfs[s]})`, 0.7 * frac);
    const val = new Float64Array(rev.length);
    for (let b = 0, f = rfs[s]; b < val.length; b++) val[b] = f * rev[b] - cost[b];
    pitAt[s] = solvePit(bm, slopes, val, forbidden, within, fixed).inPit;
    cnt[s] = pitCount(pitAt[s]);
  };
  // progress by expected work (the first solves are the biggest); the LG pit size stands in until they are known
  const guess = pitCount(lgPit);
  const firsts = rfs[S - 1] < 1 - 1e-9 ? 2 : 1;
  const tot = firsts * solveWork(guess) + splitWork(guess, S - 1);
  if (rfs[S - 1] < 1 - 1e-9) { solveAt(S - 1, lgPit, undefined, 0); lgPit = pitAt[S - 1]!; } else { pitAt[S - 1] = lgPit; cnt[S - 1] = guess; }
  if (S > 1) solveAt(0, lgPit, undefined, ((firsts - 1) * solveWork(guess)) / tot);
  splitWithProgress(0, S - 1, (firsts * solveWork(guess)) / tot, 1, (k) => cnt[k], (mid, lo, hi, f) => solveAt(mid, pitAt[hi], pitAt[lo], f));
  const fineOf = new Uint8Array(N).fill(255);
  for (let s = S - 1; s >= 0; s--) {
    const p = pitAt[s]!;
    for (let b = 0; b < N; b++) if (p[b] && lgPit[b]) fineOf[b] = s;
  }
  const t1 = performance.now();

  // every final pit block, top bench first (then by column): the order inside a phase
  const all: number[] = [];
  for (let b = 0; b < N; b++) if (lgPit[b]) all.push(b);
  all.sort((a, b) => bm.k[b] - bm.k[a] || bm.col[a] - bm.col[b]);
  const capT = Math.max(1e-9, inp.plantCapacity * 1e6);
  const shellClean = new Array(S).fill(0);
  for (const b of all) shellClean[fineOf[b]] += clean[b];
  const fineClean: number[] = [];
  shellClean.reduce((acc, c) => { fineClean.push(acc + c); return acc + c; }, 0);
  const total = fineClean[S - 1] || 0;
  const n = Math.max(1, Math.round(inp.nPushbacks));
  const sliceAbove = total / n;

  // strike axis = long axis of the LG pit in plan (principal axis of its columns, weighted by blocks)
  let sx = 0, sy = 0, sw = 0;
  const cx = (b: number) => (bm.col[b] % g.nx);
  const cy = (b: number) => Math.floor(bm.col[b] / g.nx);
  for (const b of all) { sx += cx(b); sy += cy(b); sw++; }
  const mx = sx / Math.max(1, sw), my = sy / Math.max(1, sw);
  let xx = 0, yy = 0, xy = 0;
  for (const b of all) { const dx = cx(b) - mx, dy = cy(b) - my; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  const theta = 0.5 * Math.atan2(2 * xy, xx - yy); // angle of the long axis from east, counter-clockwise
  let ax = Math.cos(theta), ay = Math.sin(theta);
  if (ay < 0 || (Math.abs(ay) < 1e-9 && ax < 0)) { ax = -ax; ay = -ay; } // + direction points north-ish
  const strikeAz = ((Math.atan2(ax, ay) * 180) / Math.PI + 360) % 360;
  const proj = (b: number) => (cx(b) - mx) * ax + (cy(b) - my) * ay;

  const maxYears = Math.ceil(total / capT) + 2;
  const disc = Array.from({ length: maxYears + 1 }, (_, y) => 1 / Math.pow(1 + inp.discountRate, y + 1));
  const lowNames = (d: 1 | -1) => (d === 1 ? `${azName(strikeAz + 180)} to ${azName(strikeAz)}` : `${azName(strikeAz)} to ${azName(strikeAz + 180)}`);

  const runDir = (dir: 1 | -1) => {
    // 2. units: shell increments, big ones in strike slices
    const units: PbUnit[] = [];
    const unitOf = new Uint16Array(N).fill(65535);
    for (let s = 0; s < S; s++) {
      const inc = all.filter((b) => fineOf[b] === s);
      if (!inc.length) continue;
      const shC = shellClean[s];
      const m = shellClean[s] > sliceAbove * 1.0001 ? Math.ceil(shellClean[s] / sliceAbove) : 1;
      const first = units.length;
      for (let q = 0; q < m; q++) units.push({ shell: s, slice: q, slices: m, cleanT: 0 });
      if (m === 1) { for (const b of inc) unitOf[b] = first; continue; }
      // cut positions: equal clean coal along the axis (in the mining direction)
      const byPos = inc.slice().sort((a, b) => dir * (proj(a) - proj(b)));
      const sl = new Map<number, number>();
      let acc = 0;
      for (const b of byPos) { sl.set(b, Math.min(m - 1, Math.floor((acc + clean[b] / 2) / (shC / m)))); acc += clean[b]; }
      // blocks with no coal follow their position too; a block that needs a later slice waits for it (top down: needs are higher)
      for (const b of inc) {
        let q = sl.get(b)!;
        forEachNeed(bm, slopes, b, (u) => { if (u >= 0 && fineOf[u] === s) { const qu = unitOf[u] - first; if (qu >= 0 && qu < m && qu > q) q = qu; } });
        unitOf[b] = first + q;
      }
    }
    // drop slices left empty (a slice whose blocks all wait for a later one, or more slices than blocks)
    const cnt = new Int32Array(units.length);
    for (const b of all) cnt[unitOf[b]]++;
    const remap = new Int32Array(units.length);
    let kept = 0;
    units.forEach((_, u) => { remap[u] = kept; if (cnt[u]) units[kept++] = units[u]; });
    units.length = kept;
    for (const b of all) unitOf[b] = remap[unitOf[b]];
    for (const b of all) units[unitOf[b]].cleanT += clean[b];
    const U = units.length;
    const cumClean: number[] = [];
    units.reduce((acc, u) => { cumClean.push(acc + u.cleanT); return acc + u.cleanT; }, 0);
    const unitBlocks = new Array(U).fill(0);
    for (const b of all) unitBlocks[unitOf[b]]++;
    // 3. P[a + 1][b] = NPV of phase (a, b] started after units 0..a (clock offset)
    const P: Float64Array[] = [];
    for (let a = -1; a < U - 1; a++) {
      const off = a >= 0 ? cumClean[a] : 0;
      const npv = new Float64Array(U).fill(-Infinity);
      const w = new Float64Array(U);
      for (let b = a + 1; b < U; b++) npv[b] = 0;
      for (const x of all) {
        const f = unitOf[x];
        if (f <= a) continue;
        const c = clean[x], v = base[x];
        for (let b = f; b < U; b++) {
          const y = Math.floor((off + w[b] + c / 2) / capT);
          npv[b] += v * disc[Math.min(y, maxYears)];
          w[b] += c;
        }
      }
      let blocks = 0;
      for (let b = a + 1; b < U; b++) { blocks += unitBlocks[b]; if (!blocks) npv[b] = -Infinity; }
      P.push(npv);
    }
    const nn = Math.min(n, U);
    const F = Array.from({ length: nn + 1 }, () => new Float64Array(U).fill(-Infinity));
    const prev = Array.from({ length: nn + 1 }, () => new Int32Array(U).fill(-2));
    for (let b = 0; b < U; b++) { F[1][b] = P[0][b]; prev[1][b] = -1; }
    for (let k = 2; k <= nn; k++)
      for (let b = 0; b < U; b++)
        for (let a = 0; a < b; a++) {
          const v = F[k - 1][a] + P[a + 1][b];
          if (v > F[k][b]) { F[k][b] = v; prev[k][b] = a; }
        }
    let k = nn;
    while (k > 1 && !Number.isFinite(F[k][U - 1])) k--;
    const npvBounds: number[] = [];
    for (let b = U - 1, q = k; q >= 1; q--) { npvBounds.unshift(b); b = prev[q][b]; }
    // equal coal: each boundary at the unit end closest to p / n of the clean coal
    const eqBounds: number[] = [];
    for (let p = 1; p < nn; p++) {
      const target = (total * p) / nn;
      let best = -1, bd = Infinity;
      for (let u = eqBounds.length ? eqBounds[eqBounds.length - 1] + 1 : 0; u < U - 1; u++) { const d = Math.abs(cumClean[u] - target); if (d < bd) { bd = d; best = u; } }
      if (best >= 0) eqBounds.push(best);
    }
    eqBounds.push(U - 1);
    return ([['npv', npvBounds], ['equal', eqBounds]] as const).map(([rule, bounds]) => {
      const phaseOf = new Uint8Array(N).fill(255);
      for (const b of all) { let p = 0; while (unitOf[b] > bounds[p]) p++; phaseOf[b] = p; }
      let v = 0, a = -1;
      for (const b of bounds) { v += P[a + 1][b]; a = b; }
      return { rule, dir, units, bounds: bounds.slice(), npvChosen: v, phaseOf };
    });
  };

  progress?.('Choosing the phase boundaries', 0.7);
  const raw = ([1, -1] as const).flatMap((d) => runDir(d));
  const t2 = performance.now();

  progress?.('Minimum pushback width', 0.85);
  // fixed cost per year over the life of the final pit (same for every plan: same pit, same clean coal)
  const F = inp.fixedCost * 1e6;
  let totalClean = 0;
  for (const b of all) totalClean += clean[b];
  const fixedPv = fixedCostPv(F, totalClean / capT, inp.discountRate);
  const best = orderNpv(all.slice().sort((a, b) => fineOf[a] - fineOf[b]), base, clean, capT, inp.discountRate).npv - fixedPv;
  const worst = orderNpv(all, base, clean, capT, inp.discountRate).npv - fixedPv;
  const plans: PbPlan[] = raw.map((x) => {
    const { phaseOf, units, bounds } = x;
    const moved = applyMinWidth(r, phaseOf, bounds.length, inp.pbMinWidth, all, arr.bcm);
    const nP = bounds.length;
    const phases = Array.from({ length: nP }, emptyStats);
    for (const b of all) add(phases[phaseOf[b]], blockValue(bm, b, dep, inp, plantKm));
    phases.forEach(finish);
    const ord = all.slice().sort((a, b) => phaseOf[a] - phaseOf[b]); // stable: top bench down inside a phase
    const npv = orderNpv(ord, base, clean, capT, inp.discountRate).npv - fixedPv;
    const yearly = yearTable(ord, arr, capT, inp.discountRate, F);
    const years = phases.map((st) => st.cleanT / capT);
    const start: number[] = [];
    years.reduce((acc, y) => { start.push(acc); return acc + y; }, 0);
    const phaseRf = bounds.map((u) => rfs[units[u].shell]);
    const phaseSlices = bounds.map((u, p) => {
      const parts: string[] = [];
      for (let q = p ? bounds[p - 1] + 1 : 0; q <= u; q++) { const un = units[q]; if (un.slices > 1) parts.push(`RF ${rfs[un.shell].toFixed(2)} slice ${un.slice + 1}/${un.slices}`); }
      return parts.join(', ');
    });
    const planFirst = new Uint8Array(g.nx * g.ny).fill(255);
    const planFloor = new Uint8Array(g.nx * g.ny).fill(255);
    const lowK = new Int32Array(g.nx * g.ny).fill(1 << 30);
    for (const b of all) {
      const c = bm.col[b];
      if (phaseOf[b] < planFirst[c]) planFirst[c] = phaseOf[b];
      if (bm.k[b] < lowK[c]) { lowK[c] = bm.k[b]; planFloor[c] = phaseOf[b]; }
    }
    return {
      rule: x.rule, dir: x.dir, dirLabel: lowNames(x.dir), units: units.length, slicedShells: [...new Set(units.filter((u) => u.slices > 1).map((u) => rfs[u.shell]))],
      phaseOf, phases, phaseRf, phaseSlices, years, start, npvChosen: x.npvChosen - fixedPv, npv, yearly, moved, planFirst, planFloor,
    };
  });
  const t3 = performance.now();
  // per rule, the direction with the higher NPV
  const pick = (rule: PbRule) => plans.reduce((bi, p, i) => (p.rule === rule && (bi < 0 || p.npv > plans[bi].npv) ? i : bi), -1);
  return {
    rfs, fineClean, strikeAz, sliceAbove, plans, chosen: { npv: pick('npv'), equal: pick('equal') }, best, worst,
    times: { shells: t1 - t0, choose: t2 - t1, width: t3 - t2 },
  };
}

/**
 * Minimum pushback width, one pass per phase from the second: on each bench, a block of phase p is narrow when
 * (distance to the nearest column of an earlier phase) + (distance to the nearest column still standing after p:
 * a later phase or outside the pit) - one column < W. Air (above topo) counts on neither side. Narrow blocks go to
 * phase p - 1, with every block of p above them that they need, so p - 1 can still be mined on its own.
 * Returns what moved and how many narrow blocks are left (narrow parts a single pass could not remove).
 */
export function applyMinWidth(r: LgResult, phaseOf: Uint8Array, nP: number, W: number, allTopDown: number[], bcm: Float64Array): { blocks: number; bcm: number; narrowLeft: number; passes: number } {
  const out = { blocks: 0, bcm: 0, narrowLeft: 0, passes: 0 };
  if (!(W > 0) || nP < 2) return out;
  const { bm, slopes, dep } = r;
  const g = bm.grid, nx = g.nx, ny = g.ny, nz = bm.nz;
  const R = Math.ceil(W / g.dx) + 1;
  const disk: [number, number, number][] = [];
  for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (di || dj) disk.push([di, dj, Math.hypot(di, dj) * g.dx]);
  disk.sort((a, b) => a[2] - b[2]);
  const stateAt = (c: number, k: number, p: number) => {
    const b = bm.id[c * nz + k];
    if (b < 0) return bm.zBase + k * bm.bh >= dep.topo[c] - 1e-6 ? 3 : 2; // 3 = air: neither side (a bench that daylights is not a pushback)
    const q = phaseOf[b];
    return q === 255 ? 2 : q < p ? 0 : q === p ? 1 : 2;
  };
  const narrowOf = (p: number) => {
    const nar: number[] = [];
    for (const b of allTopDown) {
      if (phaseOf[b] !== p) continue;
      const c = bm.col[b], i = c % nx, j = (c - i) / nx, kk = bm.k[b];
      let dIn = Infinity, dOut = Infinity;
      for (const [di, dj, d] of disk) {
        if (d >= dIn && d >= dOut) break;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const st = stateAt(jj * nx + ii, kk, p);
        if (st === 0 && d < dIn) dIn = d;
        else if (st === 2 && d < dOut) dOut = d;
      }
      if (dIn + dOut - g.dx < W - 1e-6) nar.push(b);
    }
    return nar;
  };
  // narrow parts of phase p go to the phase before (p - 1), with every block of p above them that they need
  for (let pass = 0; pass < 1; pass++) { // one pass: repeating it erodes whole phases into the one before
   let changed = 0;
   for (let p = 1; p < nP; p++) {
    const stack = narrowOf(p);
    while (stack.length) {
      const b = stack.pop()!;
      if (phaseOf[b] !== p) continue;
      phaseOf[b] = p - 1; out.blocks++; out.bcm += bcm[b]; changed++;
      forEachNeed(bm, slopes, b, (u) => { if (u >= 0 && phaseOf[u] === p) stack.push(u); });
    }
   }
   out.passes = pass + 1;
   if (!changed) break;
  }
  for (let p = 1; p < nP; p++) out.narrowLeft += narrowOf(p).length;
  return out;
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
