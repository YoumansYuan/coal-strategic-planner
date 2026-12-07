import type { BlockModel, Settings } from './types';

export interface Offset {
  di: number;
  dj: number;
  dk: number;
}

const D2R = Math.PI / 180;

/** Wall angle (deg) for a precedence offset pointing towards azimuth `az` (deg from north).
 *  The wall between a block and the blocks it needs above dips back towards the block, i.e. towards az + 180.
 *  Footwall rule: where that face dips the same way as the seams, the angle is min(seam dip, FW cap). */
export function wallAngle(az: number, st: Settings): number {
  const ov = st.overallSlope;
  if (!st.fwRule) return ov;
  const fw = Math.min(st.seamDip, st.fwCap);
  const upDip = st.seamDipAzimuth + 180;
  let d = Math.abs(((az - upDip) % 360) + 360) % 360;
  if (d > 180) d = 360 - d;
  const w = d >= 90 ? 0 : Math.cos(d * D2R) ** 2;
  // interpolate the horizontal set-back per bench (cot of the angle), not the angle itself
  const cot = w / Math.tan(Math.max(5, fw) * D2R) + (1 - w) / Math.tan(ov * D2R);
  return Math.atan(1 / cot) / D2R;
}

/**
 * Multi-bench slope precedence pattern.
 * 1. Candidate cone: every offset (di, dj, l), l = 1..L benches up, with plan distance <= l * r(az), where
 *    r(az) = bench height / tan(angle(az)).
 * 2. Minimal pattern: walk the candidates by increasing level and keep an offset only if it cannot already be reached by
 *    chaining offsets kept so far (transitivity of "needs"). This keeps the same cone with far fewer arcs
 *    (the classic minimum-arc pattern used with LG / max-flow pit solvers).
 */
export function slopePattern(st: Settings, dx: number): Offset[] {
  const L = Math.max(1, Math.round(st.precedenceLevels));
  const minAngle = Math.min(st.overallSlope, st.fwRule ? Math.min(st.fwCap, st.seamDip) : 90);
  const M = Math.ceil((L * st.benchHeight) / Math.tan(Math.max(5, minAngle) * D2R) / dx) + 1;
  const W = 2 * M + 1;
  const key = (di: number, dj: number, l: number) => (l * W + (dj + M)) * W + (di + M);
  const inCone = new Uint8Array((L + 1) * W * W);
  const cands: Offset[] = [];
  for (let l = 1; l <= L; l++)
    for (let dj = -M; dj <= M; dj++)
      for (let di = -M; di <= M; di++) {
        const dist = Math.hypot(di, dj) * dx;
        let ok = di === 0 && dj === 0;
        if (!ok) {
          let az = Math.atan2(di, dj) / D2R; // x = east, y = north
          if (az < 0) az += 360;
          const r = st.benchHeight / Math.tan(wallAngle(az, st) * D2R);
          ok = dist <= l * r + 1e-9;
        }
        if (ok) {
          inCone[key(di, dj, l)] = 1;
          cands.push({ di, dj, dk: l });
        }
      }
  // reachable set from chaining kept offsets
  const reach = new Uint8Array((L + 1) * W * W);
  const reachList: Offset[] = [];
  const out: Offset[] = [];
  const addReach = (o: Offset) => {
    // BFS: everything reachable as o + (kept offsets chains), and chains + o
    const queue: Offset[] = [o];
    while (queue.length) {
      const a = queue.pop()!;
      if (a.dk > L || Math.abs(a.di) > M || Math.abs(a.dj) > M) continue;
      const kk = key(a.di, a.dj, a.dk);
      if (reach[kk]) continue;
      reach[kk] = 1;
      reachList.push(a);
      for (const p of out) queue.push({ di: a.di + p.di, dj: a.dj + p.dj, dk: a.dk + p.dk });
    }
  };
  cands.sort((a, b) => a.dk - b.dk || Math.hypot(a.di, a.dj) - Math.hypot(b.di, b.dj));
  for (const c of cands) {
    if (reach[key(c.di, c.dj, c.dk)]) continue;
    out.push(c);
    // new reachable = c alone, c + existing reach, existing reach + c (then closed by BFS)
    const snapshot = reachList.slice();
    addReach(c);
    for (const r of snapshot) addReach({ di: r.di + c.di, dj: r.dj + c.dj, dk: r.dk + c.dk });
  }
  void inCone;
  return out;
}

/** Calls fn(b, u) for each precedence arc "block b needs block u" inside the model.
 *  u = -2 means the needed position is outside the grid (unknown ground): callers treat b as not mineable. */
export function forEachArc(bm: BlockModel, pattern: Offset[], fn: (b: number, u: number) => void): void {
  const { nx, ny } = bm.grid;
  const nz = bm.nz;
  for (let b = 0; b < bm.n; b++) {
    const c = bm.col[b];
    const i = c % nx;
    const j = (c - i) / nx;
    const k = bm.k[b];
    for (const o of pattern) {
      const kk = k + o.dk;
      if (kk >= nz) continue;
      const ii = i + o.di;
      const jj = j + o.dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) {
        // ground outside the grid is assumed to continue at the nearest edge column's elevation
        const ci = Math.min(nx - 1, Math.max(0, ii));
        const cj = Math.min(ny - 1, Math.max(0, jj));
        if (bm.id[(cj * nx + ci) * nz + kk] >= 0) fn(b, -2);
        continue;
      }
      const u = bm.id[(jj * nx + ii) * nz + kk];
      if (u >= 0) fn(b, u);
    }
  }
}
