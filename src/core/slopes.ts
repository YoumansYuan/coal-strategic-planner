import type { BlockModel, Deposit, Inputs } from './types';
import { fillHoles } from './grid';

const D2R = Math.PI / 180;

export interface Offset {
  di: number;
  dj: number;
  dk: number;
}

/** Highwall inter-ramp angle from the bench geometry: atan(h / (h / tan(face) + berm)). */
export function hwAngle(inp: Inputs): number {
  const h = inp.benchHeight;
  return Math.atan(h / (h / Math.tan(inp.hwFaceAngle * D2R) + inp.hwBermWidth)) / D2R;
}

/**
 * Local bedding dip per column. For every seam, the HW surface (top of its highest interval) gives a gradient by
 * central differences; the gradients of all seams in the column are averaged (as vectors). Columns without seams are
 * filled from their neighbours, then the field is smoothed with a 5 x 5 moving average.
 * dip = atan(|grad|) (deg); dipAz = direction the beds go down (deg from north, clockwise).
 */
export function localDip(dep: Deposit): { dip: Float64Array; dipAz: Float64Array; gx: Float64Array; gy: Float64Array } {
  const g = dep.grid;
  const ncol = g.nx * g.ny;
  const sx = new Float64Array(ncol);
  const sy = new Float64Array(ncol);
  const cnt = new Float64Array(ncol);
  for (const s of dep.seams) {
    const hw = new Float64Array(ncol).fill(NaN);
    s.intervals.forEach((l, c) => {
      if (l && l.length >= 2) hw[c] = l[l.length - 1];
    });
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++) {
        const c = j * g.nx + i;
        if (Number.isNaN(hw[c])) continue;
        const d = (a: number, b: number, n: number) => (Number.isNaN(a) || Number.isNaN(b) ? NaN : (a - b) / (n * g.dx));
        const e = i + 1 < g.nx ? hw[c + 1] : NaN;
        const w = i > 0 ? hw[c - 1] : NaN;
        const n = j + 1 < g.ny ? hw[c + g.nx] : NaN;
        const so = j > 0 ? hw[c - g.nx] : NaN;
        let ddx = d(e, w, 2);
        if (Number.isNaN(ddx)) ddx = Number.isNaN(e) ? d(hw[c], w, 1) : d(e, hw[c], 1);
        let ddy = d(n, so, 2);
        if (Number.isNaN(ddy)) ddy = Number.isNaN(n) ? d(hw[c], so, 1) : d(n, hw[c], 1);
        if (Number.isNaN(ddx) || Number.isNaN(ddy)) continue;
        sx[c] += ddx;
        sy[c] += ddy;
        cnt[c]++;
      }
  }
  let gx = new Float64Array(ncol).fill(NaN);
  let gy = new Float64Array(ncol).fill(NaN);
  for (let c = 0; c < ncol; c++)
    if (cnt[c] > 0) {
      gx[c] = sx[c] / cnt[c];
      gy[c] = sy[c] / cnt[c];
    }
  let any = false;
  for (let c = 0; c < ncol; c++) if (!Number.isNaN(gx[c])) any = true;
  if (!any) {
    gx.fill(0);
    gy.fill(0);
  } else {
    gx = fillHoles(g, gx, 10000) as Float64Array;
    gy = fillHoles(g, gy, 10000) as Float64Array;
    gx = smooth(g.nx, g.ny, gx, 2);
    gy = smooth(g.nx, g.ny, gy, 2);
  }
  const dip = new Float64Array(ncol);
  const dipAz = new Float64Array(ncol);
  for (let c = 0; c < ncol; c++) {
    const a = Number.isNaN(gx[c]) ? 0 : gx[c];
    const b = Number.isNaN(gy[c]) ? 0 : gy[c];
    dip[c] = Math.atan(Math.hypot(a, b)) / D2R;
    let az = Math.atan2(-a, -b) / D2R; // downhill direction, x = east, y = north
    if (az < 0) az += 360;
    dipAz[c] = az;
  }
  return { dip, dipAz, gx, gy };
}

function smooth(nx: number, ny: number, s: Float64Array, r: number): Float64Array {
  const out = new Float64Array(s.length);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      let sum = 0;
      let n = 0;
      for (let b = Math.max(0, j - r); b <= Math.min(ny - 1, j + r); b++)
        for (let a = Math.max(0, i - r); a <= Math.min(nx - 1, i + r); a++) {
          const v = s[b * nx + a];
          if (!Number.isNaN(v)) {
            sum += v;
            n++;
          }
        }
      out[j * nx + i] = n ? sum / n : NaN;
    }
  return out;
}

/** A slope case: FW angle (deg, or null = no FW reduction) and the up-dip azimuth it applies towards. */
export interface SlopeCase {
  fw: number | null;
  upDipAz: number;
}

/**
 * Wall angle (deg) for a precedence offset pointing towards azimuth `az` (from the block up to the block it needs).
 * That wall face dips towards az + 180; it is a footwall when it dips the same way as the beds, i.e. when az points
 * up-dip. Weight w = cos^2(angle between az and up-dip) for |angle| < 90, else 0; the horizontal set-back per bench
 * (cot of the angle) is interpolated: cot = w cot(FW) + (1 - w) cot(HW).
 */
export function wallAngle(az: number, hw: number, sc: SlopeCase): number {
  if (sc.fw === null || sc.fw >= hw) return hw;
  let d = Math.abs((((az - sc.upDipAz) % 360) + 360) % 360);
  if (d > 180) d = 360 - d;
  const w = d >= 90 ? 0 : Math.cos(d * D2R) ** 2;
  const cot = w / Math.tan(sc.fw * D2R) + (1 - w) / Math.tan(hw * D2R);
  return Math.atan(1 / cot) / D2R;
}

/**
 * Minimal multi-bench slope pattern (minimum-arc precedence for LG / max-flow).
 * 1. Cone: every offset (di, dj, l), l = 1..L benches up, whose plan distance <= l x h / tan(angle(az)).
 * 2. Walk the cone by increasing level and distance; keep an offset only if chaining the offsets kept so far cannot
 *    already reach it ("needs" is transitive). Same cone, far fewer arcs.
 */
const patternCache = new Map<string, Offset[]>();
/** Patterns are kept between runs (the same slope inputs give the same pattern); callers must not change them. */
export function slopePattern(hw: number, sc: SlopeCase, bh: number, dx: number, L: number): Offset[] {
  const ck = `${hw}|${sc.fw}|${sc.upDipAz}|${bh}|${dx}|${L}`;
  const hit = patternCache.get(ck);
  if (hit) return hit;
  if (patternCache.size > 20000) patternCache.clear();
  const out = slopePatternUncached(hw, sc, bh, dx, L);
  patternCache.set(ck, out);
  return out;
}
function slopePatternUncached(hw: number, sc: SlopeCase, bh: number, dx: number, L: number): Offset[] {
  L = Math.max(1, Math.round(L));
  const minAngle = sc.fw === null ? hw : Math.min(hw, sc.fw);
  const M = Math.ceil((L * bh) / Math.tan(Math.max(5, minAngle) * D2R) / dx) + 1;
  const W = 2 * M + 1;
  const key = (di: number, dj: number, l: number) => (l * W + (dj + M)) * W + (di + M);
  const cands: Offset[] = [];
  for (let l = 1; l <= L; l++)
    for (let dj = -M; dj <= M; dj++)
      for (let di = -M; di <= M; di++) {
        let ok = di === 0 && dj === 0;
        if (!ok) {
          let az = Math.atan2(di, dj) / D2R;
          if (az < 0) az += 360;
          const r = bh / Math.tan(wallAngle(az, hw, sc) * D2R);
          ok = Math.hypot(di, dj) * dx <= l * r + 1e-9;
        }
        if (ok) cands.push({ di, dj, dk: l });
      }
  const reach = new Uint8Array((L + 1) * W * W);
  const reachList: Offset[] = [];
  const out: Offset[] = [];
  const addReach = (o: Offset) => {
    const stack: Offset[] = [o];
    while (stack.length) {
      const a = stack.pop()!;
      if (a.dk > L || Math.abs(a.di) > M || Math.abs(a.dj) > M) continue;
      const kk = key(a.di, a.dj, a.dk);
      if (reach[kk]) continue;
      reach[kk] = 1;
      reachList.push(a);
      for (const p of out) stack.push({ di: a.di + p.di, dj: a.dj + p.dj, dk: a.dk + p.dk });
    }
  };
  cands.sort((a, b) => a.dk - b.dk || Math.hypot(a.di, a.dj) - Math.hypot(b.di, b.dj));
  for (const c of cands) {
    if (reach[key(c.di, c.dj, c.dk)]) continue;
    out.push(c);
    const snapshot = reachList.slice();
    addReach(c);
    for (const r of snapshot) addReach({ di: r.di + c.di, dj: r.dj + c.dj, dk: r.dk + c.dk });
  }
  return out;
}

export interface SlopeModel {
  hw: number;
  /** per column: index into patterns */
  patternOf: Int32Array;
  patterns: Offset[][];
  cases: SlopeCase[];
  dip: Float64Array;
  dipAz: Float64Array;
  /** FW angle used per column (deg), NaN = highwall only (bedding flatter than fwMinAngle or steeper than fwMaxAngle) */
  fwAngle: Float64Array;
}

/**
 * Slope rules per column. Highwall angle everywhere; where the local bedding dips between fwMinAngle and fwMaxAngle
 * (blast footwall), walls facing down-dip (footwalls) follow the bedding: FW = bedding dip. Steeper beds get the
 * benched highwall (user decision 2026-12-15). To keep the number of patterns small the FW angle is
 * rounded DOWN to a 2.5 deg step (flatter = safer) and the up-dip direction to one of 8 directions (45 deg).
 */
export function buildSlopes(dep: Deposit, inp: Inputs): SlopeModel {
  const hw = hwAngle(inp);
  const { dip, dipAz } = localDip(dep);
  const ncol = dep.grid.nx * dep.grid.ny;
  const patternOf = new Int32Array(ncol);
  const fwAngle = new Float64Array(ncol).fill(NaN);
  const cases: SlopeCase[] = [{ fw: null, upDipAz: 0 }];
  const patterns: Offset[][] = [slopePattern(hw, cases[0], inp.benchHeight, dep.grid.dx, inp.slopeLevels)];
  const byKey = new Map<string, number>();
  for (let c = 0; c < ncol; c++) {
    if (dip[c] < inp.fwMinAngle || dip[c] > inp.fwMaxAngle) continue;
    const fw = Math.max(2.5, Math.floor(dip[c] / 2.5) * 2.5);
    if (fw >= hw) continue;
    const up = (Math.round(((dipAz[c] + 180) % 360) / 45) % 8) * 45;
    fwAngle[c] = fw;
    const k = `${fw}|${up}`;
    let q = byKey.get(k);
    if (q === undefined) {
      q = cases.length;
      cases.push({ fw, upDipAz: up });
      patterns.push(slopePattern(hw, cases[q], inp.benchHeight, dep.grid.dx, inp.slopeLevels));
      byKey.set(k, q);
    }
    patternOf[c] = q;
  }
  clipFwArcs(dep.grid.nx, dep.grid.ny, patternOf, patterns, cases, fwAngle);
  return { hw, patternOf, patterns, cases, dip, dipAz, fwAngle };
}

/**
 * A blast footwall follows the beds, so a FW column's slope may only project its own (flat) angle while the beds keep
 * that angle. Drop every arc of a FW column whose straight plan path crosses a column with a steeper wall (a steeper
 * FW angle, or the highwall); those blocks are then reached by chaining through the columns on the way, each with
 * its own angle, so the wall steepens where the beds steepen. Columns whose arcs are all kept share their pattern.
 */
export function clipFwArcs(nx: number, ny: number, patternOf: Int32Array, patterns: Offset[][], cases: SlopeCase[], fwAngle: Float64Array): void {
  const byKey = new Map<string, number>();
  const nBase = patterns.length;
  for (let c = 0; c < nx * ny; c++) {
    const q = patternOf[c];
    if (q === 0 || q >= nBase) continue;
    const fw = fwAngle[c];
    const i0 = c % nx;
    const j0 = (c - i0) / nx;
    const drop: number[] = [];
    patterns[q].forEach((o, n) => {
      const steps = Math.max(Math.abs(o.di), Math.abs(o.dj));
      for (let t = 1; t < steps; t++) {
        const i = Math.round(i0 + (o.di * t) / steps);
        const j = Math.round(j0 + (o.dj * t) / steps);
        if (i < 0 || j < 0 || i >= nx || j >= ny) break;
        const a = fwAngle[j * nx + i];
        if (Number.isNaN(a) || a > fw) {
          drop.push(n);
          break;
        }
      }
    });
    if (!drop.length) continue;
    const key = `${q}|${drop.join(',')}`;
    let k = byKey.get(key);
    if (k === undefined) {
      const d = new Set(drop);
      k = patterns.length;
      patterns.push(patterns[q].filter((_, n) => !d.has(n)));
      cases.push(cases[q]);
      byKey.set(key, k);
    }
    patternOf[c] = k;
  }
}

/**
 * Calls fn(u) for every block u that block b needs (its own column's pattern).
 * u = -2: the needed position is outside the grid while the nearest edge column still has ground there (unknown
 * ground, so b cannot be mined). A missing block inside the grid is air above the topo and needs nothing.
 */
export function forEachNeed(bm: BlockModel, sl: SlopeModel, b: number, fn: (u: number) => void): void {
  const { nx, ny } = bm.grid;
  const nz = bm.nz;
  const c = bm.col[b];
  const i = c % nx;
  const j = (c - i) / nx;
  const k = bm.k[b];
  for (const o of sl.patterns[sl.patternOf[c]]) {
    const kk = k + o.dk;
    if (kk >= nz) continue;
    const ii = i + o.di;
    const jj = j + o.dj;
    if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) {
      const ci = Math.min(nx - 1, Math.max(0, ii));
      const cj = Math.min(ny - 1, Math.max(0, jj));
      if (bm.id[(cj * nx + ci) * nz + kk] >= 0) fn(-2);
      continue;
    }
    const u = bm.id[(jj * nx + ii) * nz + kk];
    if (u >= 0) fn(u);
  }
}

/**
 * Blocks that can never be mined: blocks in columns outside the pit limit boundary (allowed[c] = 0), and blocks that
 * need unknown ground outside the grid or a forbidden block, directly or through blocks above.
 */
export function forbiddenBlocks(bm: BlockModel, sl: SlopeModel, allowed?: Uint8Array): Uint8Array {
  const f = new Uint8Array(bm.n);
  const ncol = bm.grid.nx * bm.grid.ny;
  for (let k = bm.nz - 1; k >= 0; k--)
    for (let c = 0; c < ncol; c++) {
      const b = bm.id[c * bm.nz + k];
      if (b < 0) continue;
      if (allowed && !allowed[c]) {
        f[b] = 1;
        continue;
      }
      forEachNeed(bm, sl, b, (u) => {
        if (u === -2 || f[u]) f[b] = 1;
      });
    }
  return f;
}

/**
 * How much of the target slope cone the chained pattern really reaches, N benches above a block: number of columns
 * reached at level N (by chaining the pattern from the block) / number of columns whose centre is inside the target
 * cone at that level. 1 = exact; below 1 = the walls come out steeper than set.
 */
export function coneCoverage(hw: number, sc: SlopeCase, bh: number, dx: number, L: number, N = 30): number {
  const pat = slopePattern(hw, sc, bh, dx, L);
  const minAngle = sc.fw === null ? hw : Math.min(hw, sc.fw);
  const R = Math.ceil((N * bh) / Math.tan(Math.max(5, minAngle) * D2R) / dx) + 2;
  const W = 2 * R + 1;
  let cur = new Uint8Array((N + 1) * W * W);
  const at = (l: number, di: number, dj: number) => (l * W + (dj + R)) * W + (di + R);
  cur[at(0, 0, 0)] = 1;
  for (let l = 0; l < N; l++)
    for (let dj = -R; dj <= R; dj++)
      for (let di = -R; di <= R; di++) {
        if (!cur[at(l, di, dj)]) continue;
        for (const o of pat) {
          const l2 = l + o.dk, i2 = di + o.di, j2 = dj + o.dj;
          if (l2 > N || Math.abs(i2) > R || Math.abs(j2) > R) continue;
          cur[at(l2, i2, j2)] = 1;
        }
      }
  let got = 0, ideal = 0;
  for (let dj = -R; dj <= R; dj++)
    for (let di = -R; di <= R; di++) {
      let inside = di === 0 && dj === 0;
      if (!inside) {
        let az = Math.atan2(di, dj) / D2R;
        if (az < 0) az += 360;
        inside = Math.hypot(di, dj) * dx <= (N * bh) / Math.tan(wallAngle(az, hw, sc) * D2R) + 1e-9;
      }
      if (inside) { ideal++; if (cur[at(N, di, dj)]) got++; }
    }
  cur = new Uint8Array(0);
  return ideal ? got / ideal : 1;
}
