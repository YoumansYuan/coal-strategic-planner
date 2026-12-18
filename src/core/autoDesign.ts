import type { Deposit, Grid, Inputs } from './types';
import { overlap } from './blocks';
import { sampleSurface } from './grid';
import { wallAngle } from './slopes';
import { emptyStats, finish, type LgResult, type PitStats } from './lg';
import type { PitLimit } from './limit';
import { valueParts } from './stochastic';

const D2R = Math.PI / 180;

/** Wall type of a design cell: what sets its elevation. */
export const WALL = { ground: 0, floor: 1, highwall: 2, footwall: 3, trench: 4 } as const;

export interface AutoDesign {
  /** fine grid (cell size `cell`) over the LG pit and its walls */
  grid: Grid;
  /** design surface on the fine grid: NaN where it is the topo (not mined) */
  z: Float32Array;
  /** WALL type per fine cell */
  kind: Uint8Array;
  stats: PitStats;
  /** the LG block pit tallied the same way (fine seams, fine topo), for a like-for-like comparison */
  lgFine: PitStats;
  /** cells by type (area m2) */
  area: { floor: number; trench: number; highwall: number; footwall: number };
  /** clean coal (t) in the bottom bench (one bench height above the surface) of floor and trench cells */
  bottomClean: { floor: number; trench: number };
  times: { surface: number; tally: number };
}

/** Stencil of plan directions (di, dj), |di|, |dj| <= R, no common factor: 32 directions for R = 3. */
function stencil(R: number): { di: number; dj: number }[] {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const out: { di: number; dj: number }[] = [];
  for (let dj = -R; dj <= R; dj++)
    for (let di = -R; di <= R; di++) if ((di || dj) && gcd(Math.abs(di), Math.abs(dj)) === 1) out.push({ di, dj });
  return out;
}


/**
 * Mineable coal intervals at a point, from the site model's seam columns: per seam, bilinear between the four nearest
 * columns when they all hold the same number of intervals (the usual case), else the nearest column. Oxidised coal and
 * the min thickness are applied as in the block model.
 */
export function coalAt(site: Deposit, inp: Inputs, x: number, y: number, topo: number, out: number[]): number[] {
  out.length = 0;
  const g = site.grid;
  const fx = (x - g.x0) / g.dx - 0.5, fy = (y - g.y0) / g.dx - 0.5;
  const i0 = Math.max(0, Math.min(g.nx - 2, Math.floor(fx))), j0 = Math.max(0, Math.min(g.ny - 2, Math.floor(fy)));
  const tx = Math.max(0, Math.min(1, fx - i0)), ty = Math.max(0, Math.min(1, fy - j0));
  const c00 = j0 * g.nx + i0, c10 = c00 + 1, c01 = c00 + g.nx, c11 = c01 + 1;
  const near = (tx < 0.5 ? (ty < 0.5 ? c00 : c01) : ty < 0.5 ? c10 : c11);
  const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
  const cap = topo - Math.max(0, inp.oxDepth);
  for (const s of site.seams) {
    const a = s.intervals[c00], b = s.intervals[c10], c = s.intervals[c01], d = s.intervals[c11];
    const n = a ? a.length : 0;
    if (n && b && c && d && b.length === n && c.length === n && d.length === n) {
      for (let q = 0; q + 1 < n; q += 2) {
        const fw = a[q] * w00 + b[q] * w10 + c[q] * w01 + d[q] * w11;
        const hw = Math.min(cap, a[q + 1] * w00 + b[q + 1] * w10 + c[q + 1] * w01 + d[q + 1] * w11);
        if (hw > fw && hw - fw >= inp.minThickness - 0.05) out.push(fw, hw);
      }
    } else {
      const l = s.intervals[near];
      if (!l) continue;
      for (let q = 0; q + 1 < l.length; q += 2) {
        const hw = Math.min(cap, l[q + 1]);
        if (hw > l[q] && hw - l[q] >= inp.minThickness - 0.05) out.push(l[q], hw);
      }
    }
  }
  return out;
}

/** FW of interval q of seam s at a point: bilinear when the four nearest site columns all hold that interval, else the nearest column; NaN if none. */
export function seamFwAt(site: Deposit, s: number, q: number, x: number, y: number): number {
  const g = site.grid;
  const fx = (x - g.x0) / g.dx - 0.5, fy = (y - g.y0) / g.dx - 0.5;
  const i0 = Math.max(0, Math.min(g.nx - 2, Math.floor(fx))), j0 = Math.max(0, Math.min(g.ny - 2, Math.floor(fy)));
  const tx = Math.max(0, Math.min(1, fx - i0)), ty = Math.max(0, Math.min(1, fy - j0));
  const c00 = j0 * g.nx + i0;
  const cs = [c00, c00 + 1, c00 + g.nx, c00 + g.nx + 1];
  const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  const iv = site.seams[s].intervals;
  let sum = 0, ws = 0, all = true;
  for (let k = 0; k < 4; k++) {
    const l = iv[cs[k]];
    if (!l || l.length <= q + 1) { all = false; break; }
    sum += l[q] * w[k];
    ws += w[k];
  }
  if (all && ws > 0) return sum / ws;
  const near = cs[(tx < 0.5 ? 0 : 1) + (ty < 0.5 ? 0 : 2)];
  const l = iv[near];
  return l && l.length > q + 1 ? l[q] : NaN;
}

/** Per fine cell: 1 if its centre is inside any outline of the limit (scanline fill, even-odd per outline). */
export function rasterLimit(grid: Grid, lim: PitLimit): Uint8Array {
  const m = new Uint8Array(grid.nx * grid.ny);
  const xs: number[] = [];
  for (const poly of lim.polys) {
    const n = poly.x.length;
    for (let j = 0; j < grid.ny; j++) {
      const y = grid.y0 + (j + 0.5) * grid.dx;
      xs.length = 0;
      for (let a = 0, b = n - 1; a < n; b = a++) {
        const ya = poly.y[a], yb = poly.y[b];
        if (ya > y !== yb > y) xs.push(poly.x[a] + ((y - ya) * (poly.x[b] - poly.x[a])) / (yb - ya));
      }
      xs.sort((u, v) => u - v);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const i0 = Math.max(0, Math.ceil((xs[q] - grid.x0) / grid.dx - 0.5));
        const i1 = Math.min(grid.nx - 1, Math.floor((xs[q + 1] - grid.x0) / grid.dx - 0.5));
        for (let i = i0; i <= i1; i++) m[j * grid.nx + i] = 1;
      }
    }
  }
  return m;
}

/** Binary min-heap of (key, id) with lazy deletion. */
class Heap {
  k = new Float64Array(1 << 16);
  v = new Int32Array(1 << 16);
  n = 0;
  push(key: number, id: number) {
    if (this.n === this.k.length) {
      const k = new Float64Array(this.n * 2), v = new Int32Array(this.n * 2);
      k.set(this.k);
      v.set(this.v);
      this.k = k;
      this.v = v;
    }
    let i = this.n++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= key) break;
      this.k[i] = this.k[p];
      this.v[i] = this.v[p];
      i = p;
    }
    this.k[i] = key;
    this.v[i] = id;
  }
  pop(): number {
    const top = this.v[0];
    const key = this.k[--this.n], id = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] < this.k[c]) c++;
      if (this.k[c] >= key) break;
      this.k[i] = this.k[c];
      this.v[i] = this.v[c];
      i = c;
    }
    this.k[i] = key;
    this.v[i] = id;
    return top;
  }
}

/**
 * Benched highwall profile as a remap of a smooth inter-ramp wall elevation s (see the methodology, "Bench design"):
 * toes at z0 + n h; between toes the face rises at the face angle, then the berm is flat. f(s) >= s, so the toes sit on
 * the inter-ramp line.
 */
export function benchRemap(s: number, z0: number, h: number, tanFace: number, tanIra: number): number {
  const k = Math.floor((s - z0) / h);
  const toe = z0 + k * h;
  return toe + Math.min(h, (s - toe) * (tanFace / tanIra));
}

/**
 * Automatic pit design from the LG pit.
 * 1. Floor: in every LG column, the bottom of the lowest mined block, raised to the FW of the coal in that block
 *    (the coal footwall is kept as the pit floor). Bilinear on the fine grid.
 * 2. Walls: the highest surface below the topo and the floor whose rise between two cells never exceeds the wall
 *    angle for that direction (highwall angle, or the FW angle up-dip where the FW rule applies, as in the LG). Found
 *    by a Dijkstra sweep from the lowest cells up.
 * 3. Highwall cells (rise set by the highwall angle) get benches: face angle and flat berms between fixed toe
 *    elevations. Footwall cells keep the smooth bedding-plane wall (blast footwall), floor cells the coal footwall.
 * 4. Tally on the LG blocks: per fine cell, the part of each block above the design surface; coal from the same seam
 *    intervals as the LG, value from the block's linear value parts (exact for the block value formula).
 */
export function autoDesign(r: LgResult, inp: Inputs, site: Deposit, cell = 5, limit?: PitLimit | null): AutoDesign {
  const t0 = performance.now();
  const { dep } = r;
  const g = dep.grid;
  const h = inp.benchHeight;
  const ncol = g.nx * g.ny;

  // 1. pit columns (LG grid) and the box the design can reach
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity, zLow = Infinity, zHigh = -Infinity;
  for (let c = 0; c < ncol; c++) {
    const zf = r.lgFloor[c];
    if (Number.isNaN(zf)) continue;
    const i = c % g.nx, j = (c - i) / g.nx;
    i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
    zLow = Math.min(zLow, zf);
  }
  // floor seam per LG column: the lowest mineable coal interval in its bottom mined bench (LG block geology)
  const floorSeam = new Int32Array(ncol).fill(-1), floorIv = new Int32Array(ncol);
  for (let c = 0; c < ncol; c++) {
    const zf = r.lgFloor[c];
    if (Number.isNaN(zf)) continue;
    let best = Infinity;
    dep.seams.forEach((sm, si) => {
      const iv = sm.intervals[c];
      if (!iv) return;
      for (let q = 0; q + 1 < iv.length; q += 2) {
        const hw = Math.min(iv[q + 1], dep.topo[c] - Math.max(0, inp.oxDepth));
        if (hw - iv[q] < inp.minThickness - 0.05 || !(hw > zf && iv[q] < zf + h)) continue;
        if (iv[q] < best) { best = iv[q]; floorSeam[c] = si; floorIv[c] = q; }
      }
    });
  }
  const tanHw = Math.tan(r.slopes.hw * D2R);
  if (!Number.isFinite(i0)) {
    const grid = { x0: g.x0, y0: g.y0, dx: cell, nx: 0, ny: 0 };
    return { grid, z: new Float32Array(0), kind: new Uint8Array(0), stats: finish(emptyStats()), lgFine: finish(emptyStats()), area: { floor: 0, trench: 0, highwall: 0, footwall: 0 }, bottomClean: { floor: 0, trench: 0 }, times: { surface: 0, tally: 0 } };
  }
  let minAng = r.slopes.hw;
  for (const sc of r.slopes.cases) if (sc.fw !== null) minAng = Math.min(minAng, sc.fw);
  for (let c = 0; c < ncol; c++) if (!Number.isNaN(dep.topo[c])) zHigh = Math.max(zHigh, dep.topo[c]);
  const margin = Math.min(3000, (zHigh - zLow) / Math.tan(minAng * D2R) + 2 * g.dx);

  // fine grid aligned with the LG grid
  const sub = Math.max(1, Math.round(g.dx / cell));
  const dx = g.dx / sub;
  const mc = Math.ceil(margin / g.dx);
  const ci0 = Math.max(0, i0 - mc), ci1 = Math.min(g.nx - 1, i1 + mc), cj0 = Math.max(0, j0 - mc), cj1 = Math.min(g.ny - 1, j1 + mc);
  const grid: Grid = { x0: g.x0 + ci0 * g.dx, y0: g.y0 + cj0 * g.dx, dx, nx: (ci1 - ci0 + 1) * sub, ny: (cj1 - cj0 + 1) * sub };
  const N = grid.nx * grid.ny;
  const lgCol = new Int32Array(N);
  const S = new Float64Array(N);
  const topoF = new Float64Array(N);
  const kind = new Uint8Array(N);
  for (let fj = 0; fj < grid.ny; fj++)
    for (let fi = 0; fi < grid.nx; fi++) {
      const f = fj * grid.nx + fi;
      const c = (cj0 + Math.floor(fj / sub)) * g.nx + ci0 + Math.floor(fi / sub);
      lgCol[f] = c;
      const x = grid.x0 + (fi + 0.5) * dx, y = grid.y0 + (fj + 0.5) * dx;
      let t = sampleSurface(site.grid, site.topo, x, y);
      if (Number.isNaN(t)) t = dep.topo[c];
      topoF[f] = t;
      S[f] = t;
      const zf = r.lgFloor[c];
      if (!Number.isNaN(zf)) {
        // floor = FW of the floor seam of this LG column (followed smoothly across the column), else the block bottom
        let bz = zf;
        if (floorSeam[c] >= 0) {
          const fw = seamFwAt(site, floorSeam[c], floorIv[c], x, y);
          if (!Number.isNaN(fw)) bz = Math.min(zf + h, Math.max(zf - h, fw));
        }
        if (bz < t) {
          S[f] = bz;
          kind[f] = WALL.floor;
        }
      }
    }
  for (let f = 0; f < N; f++) if (kind[f] !== WALL.floor) kind[f] = WALL.ground;

  const dirs = stencil(3);
  const nd = dirs.length;
  const tanTab = new Float64Array(r.slopes.cases.length * nd);
  const isHw = new Uint8Array(r.slopes.cases.length * nd);
  r.slopes.cases.forEach((sc, q) =>
    dirs.forEach((d, k) => {
      let az = Math.atan2(d.di, d.dj) / D2R;
      if (az < 0) az += 360;
      const a = wallAngle(az, r.slopes.hw, sc);
      tanTab[q * nd + k] = Math.tan(a * D2R);
      isHw[q * nd + k] = a >= r.slopes.hw - 0.5 ? 1 : 0;
    }),
  );
  const dist = dirs.map((d) => Math.hypot(d.di, d.dj) * dx);

  // 2a. pit limit: cells outside it stay at the topo, so a cell y inside can't go below
  //     L(y) = max over x of [L(x) - d tan(angle of the wall rising from y towards x)], with L = topo outside.
  //     Settled from the highest down (Dijkstra on -L); the floor is raised to L.
  let low: Float64Array | null = null;
  if (limit && limit.polys.length) {
    const inside = rasterLimit(grid, limit);
    low = new Float64Array(N).fill(-Infinity);
    const doneL = new Uint8Array(N);
    const hl = new Heap();
    for (let f = 0; f < N; f++) if (!inside[f]) { low[f] = topoF[f]; hl.push(-low[f], f); }
    while (hl.n) {
      const x = hl.pop();
      if (doneL[x]) continue;
      doneL[x] = 1;
      const lx = low[x];
      const xi = x % grid.nx, xj = (x - xi) / grid.nx;
      for (let k = 0; k < nd; k++) {
        // y = x - dir: the wall rises from y towards x in direction k
        const yi = xi - dirs[k].di, yj = xj - dirs[k].dj;
        if (yi < 0 || yj < 0 || yi >= grid.nx || yj >= grid.ny) continue;
        const y = yj * grid.nx + yi;
        if (doneL[y]) continue;
        const cand = lx - dist[k] * tanTab[r.slopes.patternOf[lgCol[y]] * nd + k];
        if (cand > low[y] + 1e-9) {
          low[y] = cand;
          hl.push(-cand, y);
        }
      }
    }
    for (let f = 0; f < N; f++)
      if (low[f] > S[f]) {
        S[f] = Math.min(topoF[f], low[f]);
        if (S[f] >= topoF[f] - 0.01) kind[f] = WALL.ground;
      }
  }

  // 2b. walls: Dijkstra from the lowest cells; S(x) <= S(y) + d tan(angle of the wall rising from y towards x)
  const done = new Uint8Array(N);
  const heap = new Heap();
  // cells still at natural ground only matter once a wall reaches them (then they are pushed): a ground cell popped at its
  // own height can lower nothing (every later candidate is higher), so leaving them out gives the same surface
  for (let f = 0; f < N; f++) if (S[f] < topoF[f] - 0.01) heap.push(S[f], f);
  while (heap.n) {
    const y = heap.pop();
    if (done[y]) continue;
    done[y] = 1;
    const sy = S[y];
    if (!(sy < topoF[y] - 0.01)) continue; // natural ground may be steeper than a wall: only dug cells need walls
    const yi = y % grid.nx, yj = (y - yi) / grid.nx;
    const q = r.slopes.patternOf[lgCol[y]];
    for (let k = 0; k < nd; k++) {
      const xi = yi + dirs[k].di, xj = yj + dirs[k].dj;
      if (xi < 0 || xj < 0 || xi >= grid.nx || xj >= grid.ny) continue;
      const x = xj * grid.nx + xi;
      if (done[x]) continue;
      const cand = sy + dist[k] * tanTab[q * nd + k];
      if (cand < S[x] - 1e-9) {
        S[x] = cand;
        kind[x] = isHw[q * nd + k] ? WALL.highwall : WALL.footwall;
        heap.push(cand, x);
      }
    }
  }

  // 3. what each floor cell (on the seam FW) is, by the dip of that surface: floor up to A; steeper near the pit bottom =
  //    trench floor; steeper higher up = blast footwall up to B; steeper than B = benched highwall (benches along the FW)
  // dip of the floor surface itself: central differences over +-2 cells (+-10 m) when those cells are floor too,
  // else the local bedding dip of the LG column
  const isFloor = Uint8Array.from(kind, (k) => (k === WALL.floor ? 1 : 0));
  // lowest dug elevation within +-100 m (square window, separable min filter): "near the pit bottom" = within a bench of it
  const localMin = new Float64Array(N);
  {
    const w = Math.max(1, Math.round(100 / dx));
    const tmp = new Float64Array(N);
    const dug = (f: number) => (S[f] < topoF[f] - 0.01 ? S[f] : Infinity);
    for (let j = 0; j < grid.ny; j++)
      for (let i = 0; i < grid.nx; i++) {
        let m = Infinity;
        for (let a = Math.max(0, i - w); a <= Math.min(grid.nx - 1, i + w); a++) m = Math.min(m, dug(j * grid.nx + a));
        tmp[j * grid.nx + i] = m;
      }
    for (let j = 0; j < grid.ny; j++)
      for (let i = 0; i < grid.nx; i++) {
        let m = Infinity;
        for (let b = Math.max(0, j - w); b <= Math.min(grid.ny - 1, j + w); b++) m = Math.min(m, tmp[b * grid.nx + i]);
        localMin[j * grid.nx + i] = m;
      }
  }
  const floorDip = (f: number): number => {
    const i = f % grid.nx, j = (f - i) / grid.nx;
    const ok = (ii: number, jj: number) => ii >= 0 && jj >= 0 && ii < grid.nx && jj < grid.ny && isFloor[jj * grid.nx + ii] === 1;
    if (!(ok(i - 2, j) && ok(i + 2, j) && ok(i, j - 2) && ok(i, j + 2))) return r.slopes.dip[lgCol[f]];
    const gx = (S[f + 2] - S[f - 2]) / (4 * dx), gy = (S[f + 2 * grid.nx] - S[f - 2 * grid.nx]) / (4 * dx);
    return Math.atan(Math.hypot(gx, gy)) / D2R;
  };
  const tanAlpha = new Float32Array(N).fill(tanHw);
  {
    const fds = new Float32Array(N);
    for (let f = 0; f < N; f++) if (kind[f] === WALL.floor) fds[f] = floorDip(f);
    for (let f = 0; f < N; f++) {
      if (kind[f] !== WALL.floor || !(S[f] < topoF[f] - 0.01)) continue;
      const fd = fds[f];
      if (fd <= inp.floorMaxDip) continue;
      if (S[f] - localMin[f] <= h) kind[f] = WALL.trench;
      else if (fd <= inp.fwMaxAngle) kind[f] = WALL.footwall;
      else {
        kind[f] = WALL.highwall;
        tanAlpha[f] = Math.tan(Math.min(fd, inp.hwFaceAngle - 1) * D2R);
      }
    }
  }

  // 4. benches on the highwall: faces at the face angle, berms between toes on the wall line (the inter-ramp line, or
  //    the seam FW where a too-steep FW is benched)
  const tanFace = Math.tan(inp.hwFaceAngle * D2R);
  const z0 = inp.benchRefElevation;
  for (let f = 0; f < N; f++) if (kind[f] === WALL.highwall) S[f] = Math.min(topoF[f], benchRemap(S[f], z0, h, tanFace, tanAlpha[f]));
  if (low) for (let f = 0; f < N; f++) if (low[f] > S[f]) S[f] = Math.min(topoF[f], low[f]); // never below the limit cone
  const t1 = performance.now();

  const z = new Float32Array(N);
  const area = { floor: 0, trench: 0, highwall: 0, footwall: 0 };
  const bottomClean = { floor: 0, trench: 0 };
  const cleanPerCoalM = dx * dx * ((inp.coalDensity * inp.recovery) / Math.max(1e-6, 1 - inp.dilution)) * inp.yieldFrac;
  const cbuf: number[] = [];
  for (let f = 0; f < N; f++) {
    const mined = S[f] < topoF[f] - 0.01;
    z[f] = mined ? S[f] : NaN;
    if (!mined) { kind[f] = WALL.ground; continue; }
    const k = kind[f];
    if (k === WALL.floor || k === WALL.trench) {
      const fi = f % grid.nx, fj = (f - fi) / grid.nx;
      const l = coalAt(site, inp, grid.x0 + (fi + 0.5) * dx, grid.y0 + (fj + 0.5) * dx, topoF[f], cbuf);
      const t = overlap(l, S[f], Math.min(topoF[f], S[f] + h)) * cleanPerCoalM;
      if (k === WALL.floor) { area.floor += dx * dx; bottomClean.floor += t; } else { area.trench += dx * dx; bottomClean.trench += t; }
    } else if (k === WALL.highwall) area.highwall += dx * dx;
    else if (k === WALL.footwall) area.footwall += dx * dx;
  }
  // the LG pit itself on the same fine tally (bottom of its lowest mined block in each column)
  const lgS = Float64Array.from(lgCol, (c) => (Number.isNaN(r.lgFloor[c]) ? Infinity : r.lgFloor[c]));
  const [stats, lgFine] = tallySurfaces(r, inp, site, grid, lgCol, [S, lgS], topoF);
  return { grid, z, kind, stats, lgFine, area, bottomClean, times: { surface: t1 - t0, tally: performance.now() - t1 } };
}

/**
 * Pit stats of surfaces on a fine grid whose cells each lie in one LG column (lgCol): the rock between each surface and
 * the topo (topoF) in every cell, coal from the site seam model at the cell (coalAt), and the value from the linear
 * value parts of the LG block at that elevation (per BCM and per coal BCM; exact for the block value formula).
 */
export function tallySurfaces(r: LgResult, inp: Inputs, site: Deposit, grid: Grid, lgCol: Int32Array, surfaces: ArrayLike<number>[], topoF: ArrayLike<number>): PitStats[] {
  const { bm } = r;
  const { v0, dv } = valueParts(r, inp);
  const h = bm.bh;
  const a = grid.dx * grid.dx;
  const out = surfaces.map(() => emptyStats());
  const vol = surfaces.map(() => 0);
  const kc = inp.coalDensity * inp.recovery;
  const dil = Math.max(1e-6, 1 - inp.dilution);
  const buf: number[] = [];
  for (let fj = 0; fj < grid.ny; fj++)
    for (let fi = 0; fi < grid.nx; fi++) {
      const f = fj * grid.nx + fi;
      const t = topoF[f];
      if (Number.isNaN(t)) continue;
      let low = Infinity;
      for (const S of surfaces) low = Math.min(low, S[f]);
      if (!(low < t)) continue;
      const c = lgCol[f];
      const l = coalAt(site, inp, grid.x0 + (fi + 0.5) * grid.dx, grid.y0 + (fj + 0.5) * grid.dx, t, buf);
      surfaces.forEach((S, q) => {
        const s = S[f];
        if (!(s < t)) return;
        const st = out[q];
        let last = -1;
        for (let k = 0; k < bm.nz; k++) {
          const zb = bm.zBase + k * h;
          if (zb >= t) break;
          const id = bm.id[c * bm.nz + k];
          if (id >= 0) last = id;
          const top = Math.min(zb + h, t);
          const lo = Math.max(s, zb);
          if (top <= lo) continue;
          const b = id >= 0 ? id : last;
          if (b < 0) continue;
          const bcm = (top - lo) * a;
          const coal = Math.min(bcm, overlap(l, lo, top) * a);
          st.bcm += bcm;
          st.coalT += coal * inp.coalDensity;
          st.minedCoalBcm += coal * inp.recovery;
          st.wasteBcm += bcm - coal * inp.recovery;
          st.romT += (coal * kc) / dil;
          st.cleanT += ((coal * kc) / dil) * inp.yieldFrac;
          st.value += (v0[b] / bm.bcm[b]) * bcm + coal * dv[b];
          vol[q] += bcm;
        }
      });
    }
  return out.map((st, q) => ((st.blocks = Math.round(vol[q] / (r.dep.grid.dx * r.dep.grid.dx * h))), finish(st)));
}
