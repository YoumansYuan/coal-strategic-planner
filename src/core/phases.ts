import type { BlockEconomics, BlockModel, Settings } from './types';
import type { ShellSet } from './pitShells';
import { slopePattern } from './precedence';

export interface PhaseDesign {
  /** last shell index (inclusive) of each phase; phase p = shells (cuts[p-1], cuts[p]] */
  cuts: number[];
  finalShell: number;
  phaseOf: Int16Array; // per block, -1 outside the final pit
  phaseStats: { bcm: number; wasteBcm: number; rom: number; clean: number; value: number }[];
  specifiedNpv: number;
  evaluated: number;
  /** pit-by-pit curves (Whittle style): discounted value if final pit = shell s */
  pitByPit: { shell: number; rf: number; best: number; worst: number; undiscounted: number; bcm: number; clean: number }[];
}

interface Cell {
  bcm: number;
  units: number;
  value: number;
}

/** Aggregate blocks into a table [shell increment][bench] so phase groupings can be evaluated quickly. */
function aggregate(bm: BlockModel, ec: BlockEconomics, sh: ShellSet, st: Settings): Cell[][] {
  const nS = sh.rfs.length;
  const T: Cell[][] = Array.from({ length: nS }, () => Array.from({ length: bm.nz }, () => ({ bcm: 0, units: 0, value: 0 })));
  for (let b = 0; b < bm.n; b++) {
    const s = sh.shellOf[b];
    if (s === 255) continue;
    const c = T[s][bm.k[b]];
    c.bcm += bm.bcm[b];
    c.units += st.targetBasis === 'clean' ? ec.clean[b] : ec.rom[b];
    c.value += ec.revenue[b] - ec.cost[b];
  }
  return T;
}

/**
 * Discounted value of mining a list of phases in order, each phase bench by bench from the top (Whittle "specified case").
 * Time for each bench chunk = max(BCM / max BCM rate, coal units / coal target rate): whichever limit binds.
 * Value is discounted at the middle of the chunk: v / (1 + r)^t.
 */
function sequenceValue(T: Cell[][], phases: [number, number][], st: Settings): number {
  const bcmRate = st.bcmMax * 1e6;
  const unitRate = st.coalTarget * 1e6;
  const r = st.discountRate;
  const nz = T[0]?.length ?? 0;
  let t = 0;
  let npv = 0;
  for (const [a, b] of phases) {
    for (let k = nz - 1; k >= 0; k--) {
      let bcm = 0;
      let units = 0;
      let value = 0;
      for (let s = a; s <= b; s++) {
        const c = T[s][k];
        bcm += c.bcm;
        units += c.units;
        value += c.value;
      }
      if (bcm === 0) continue;
      const dt = Math.max(bcm / bcmRate, units / unitRate);
      npv += value / Math.pow(1 + r, t + dt / 2);
      t += dt;
    }
  }
  return npv;
}

/**
 * Pushback (phase) design from nested shells.
 * Enumerates groupings of consecutive shell increments into P phases (minPhases..maxPhases), each at least the minimum
 * phase size, and keeps the grouping with the highest specified-case NPV (the idea behind Whittle's Milawa / pushback
 * selection: 2^(N-1) possible groupings of N shells, pruned by the minimum size).
 */
export function designPhases(bm: BlockModel, ec: BlockEconomics, sh: ShellSet, st: Settings): PhaseDesign {
  const T = aggregate(bm, ec, sh, st);
  const nS = sh.rfs.length;
  const F = sh.rf1Index;
  const incBcm = T.map((row) => row.reduce((a, c) => a + c.bcm, 0));
  const minBcm = st.minPhaseMbcm * 1e6;

  // pit-by-pit graph
  const pitByPit: PhaseDesign['pitByPit'] = [];
  for (let s = 0; s < nS; s++) {
    const best = sequenceValue(
      T,
      Array.from({ length: s + 1 }, (_, q) => [q, q] as [number, number]),
      st,
    );
    const worst = sequenceValue(T, [[0, s]], st);
    let und = 0;
    let bcm = 0;
    let clean = 0;
    for (let q = 0; q <= s; q++)
      for (const c of T[q]) {
        und += c.value;
        bcm += c.bcm;
      }
    clean = sh.stats[s]?.clean ?? 0;
    pitByPit.push({ shell: s, rf: sh.rfs[s], best, worst, undiscounted: und, bcm, clean });
  }

  // enumerate groupings of increments 0..F
  let bestNpv = -Infinity;
  let bestCuts: number[] = [F];
  let evaluated = 0;
  const LIMIT = 60000;
  const cuts: number[] = [];
  const rec = (startInc: number, phasesLeft: number) => {
    if (evaluated > LIMIT) return;
    if (phasesLeft === 1) {
      let size = 0;
      for (let q = startInc; q <= F; q++) size += incBcm[q];
      if (size < minBcm && cuts.length > 0) return;
      const all = [...cuts, F];
      const ph: [number, number][] = [];
      let a = 0;
      for (const c of all) {
        ph.push([a, c]);
        a = c + 1;
      }
      evaluated++;
      const v = sequenceValue(T, ph, st);
      if (v > bestNpv) {
        bestNpv = v;
        bestCuts = all;
      }
      return;
    }
    let size = 0;
    for (let c = startInc; c <= F - (phasesLeft - 1); c++) {
      size += incBcm[c];
      if (size < minBcm) continue;
      cuts.push(c);
      rec(c + 1, phasesLeft - 1);
      cuts.pop();
    }
  };
  const maxP = Math.min(st.maxPhases, F + 1);
  for (let P = Math.max(1, Math.min(st.minPhases, maxP)); P <= maxP; P++) rec(0, P);
  if (!Number.isFinite(bestNpv)) {
    bestCuts = [F];
    bestNpv = sequenceValue(T, [[0, F]], st);
  }

  const phaseOfShell = new Int16Array(nS).fill(-1);
  let a = 0;
  bestCuts.forEach((c, p) => {
    for (let q = a; q <= c; q++) phaseOfShell[q] = p;
    a = c + 1;
  });
  const phaseOf = new Int16Array(bm.n).fill(-1);
  const phaseStats = bestCuts.map(() => ({ bcm: 0, wasteBcm: 0, rom: 0, clean: 0, value: 0 }));
  for (let b = 0; b < bm.n; b++) {
    const s = sh.shellOf[b];
    if (s === 255) continue;
    const p = phaseOfShell[s];
    if (p < 0) continue;
    phaseOf[b] = p;
    const ps = phaseStats[p];
    ps.bcm += bm.bcm[b];
    ps.wasteBcm += bm.bcm[b] - bm.coalBcm[b];
    ps.rom += ec.rom[b];
    ps.clean += ec.clean[b];
    ps.value += ec.revenue[b] - ec.cost[b];
  }
  return { cuts: bestCuts, finalShell: F, phaseOf, phaseStats, specifiedNpv: bestNpv, evaluated, pitByPit };
}

/**
 * Strip phases (backfill-friendly): the final pit is cut into N strips across the advance direction, with equal BCM.
 * Phase k = slope closure of strips 1..k minus phase k-1, so every cumulative phase is a valid pit (slopes held)
 * and each phase is mined to the final floor before the advance moves on. Mined-out strips open in-pit void behind
 * the advance (strip / terrace mining). Columns are ordered by t = x sin(az) + y cos(az), az = advance azimuth.
 */
export function stripPhases(bm: BlockModel, ec: BlockEconomics, inPit: Int16Array, st: Settings, azimuth: number, nStrips: number): PhaseDesign {
  const g = bm.grid;
  const { nx, ny } = g;
  const nz = bm.nz;
  const N = Math.max(1, Math.round(nStrips));
  const az = (azimuth * Math.PI) / 180;
  const sx = Math.sin(az), sy = Math.cos(az);
  // column BCM inside the pit, then equal-BCM strips by projected position
  const colBcm = new Float64Array(nx * ny);
  let total = 0;
  for (let b = 0; b < bm.n; b++) if (inPit[b] >= 0) { colBcm[bm.col[b]] += bm.bcm[b]; total += bm.bcm[b]; }
  const cols: number[] = [];
  for (let c = 0; c < nx * ny; c++) if (colBcm[c] > 0) cols.push(c);
  const t = (c: number) => { const i = c % nx; return i * sx + ((c - i) / nx) * sy; };
  cols.sort((a, b) => t(a) - t(b));
  const stripOf = new Int16Array(nx * ny).fill(-1);
  let acc = 0;
  for (const c of cols) {
    stripOf[c] = Math.min(N - 1, Math.floor((acc / total) * N));
    acc += colBcm[c];
  }
  const pattern = slopePattern(st, g.dx);
  const phaseOf = new Int16Array(bm.n).fill(-1);
  const byStrip: number[][] = Array.from({ length: N }, () => []);
  for (let b = 0; b < bm.n; b++) if (inPit[b] >= 0) byStrip[stripOf[bm.col[b]]].push(b);
  const stack: number[] = [];
  for (let k = 0; k < N; k++) {
    for (const b of byStrip[k]) if (phaseOf[b] < 0) { phaseOf[b] = k; stack.push(b); }
    // upward slope closure inside the pit
    while (stack.length) {
      const b = stack.pop()!;
      const c = bm.col[b];
      const i = c % nx, j = (c - i) / nx, kb = bm.k[b];
      for (const o of pattern) {
        const kk = kb + o.dk, ii = i + o.di, jj = j + o.dj;
        if (kk >= nz || ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const u = bm.id[(jj * nx + ii) * nz + kk];
        if (u >= 0 && inPit[u] >= 0 && phaseOf[u] < 0) { phaseOf[u] = k; stack.push(u); }
      }
    }
  }
  // drop empty phases (renumber)
  const used = new Int16Array(N).fill(-1);
  let P = 0;
  for (let b = 0; b < bm.n; b++) if (phaseOf[b] >= 0 && used[phaseOf[b]] < 0) used[phaseOf[b]] = 1;
  const map = new Int16Array(N).fill(-1);
  for (let k = 0; k < N; k++) if (used[k] > 0) map[k] = P++;
  const phaseStats = Array.from({ length: P }, () => ({ bcm: 0, wasteBcm: 0, rom: 0, clean: 0, value: 0 }));
  for (let b = 0; b < bm.n; b++) {
    if (phaseOf[b] < 0) continue;
    const p = (phaseOf[b] = map[phaseOf[b]]);
    const ps = phaseStats[p];
    ps.bcm += bm.bcm[b];
    ps.wasteBcm += bm.bcm[b] - bm.coalBcm[b];
    ps.rom += ec.rom[b];
    ps.clean += ec.clean[b];
    ps.value += ec.revenue[b] - ec.cost[b];
  }
  return { cuts: phaseStats.map((_, p) => p), finalShell: -1, phaseOf, phaseStats, specifiedNpv: NaN, evaluated: 0, pitByPit: [] };
}
