import type { BlockModel, Deposit, DumpArea, Grid, Settings, YearRecord } from './types';

/**
 * Waste dumping: ex-pit dump areas (toe outline from DXF) and in-pit backfill of mined-out pit.
 * Works for any site: inputs are the topo, the dump outlines, the block model and the schedule.
 *
 * Ex-pit dump: inside the toe outline the dump surface rises from the toe (topo at the outline)
 * at the overall spoil face angle, up to the crest elevation:
 *   z_dump(c) = min(crest, min_b [z_topo(b) + d(c, b) tan(face)])   (b = toe cells)
 *   capacity  = sum_c max(0, z_dump(c) - z_topo(c)) A                 (LCM)
 * In-pit backfill: a column is open for backfill once every in-pit block in it is mined.
 * At the end of year y, with O = in-pit columns not yet mined out (active pit),
 *   z_fill(c) = min(z_topo(c) - offset, min_o [z_floor(o) + (d(c, o) - standoff) tan(face)])
 *   void(y)   = sum over mined-out c of max(0, z_fill(c) - z_floor(c)) A
 * Void(y) is usable from year y + 1. Each year waste LCM = waste BCM x swell goes in-pit first
 * (up to the void not yet used), the rest to the ex-pit dumps, any excess is flagged.
 */

export interface WasteYear {
  year: number;
  wasteLcm: number;
  inpit: number; // LCM placed in-pit
  expit: number; // LCM placed in ex-pit dumps
  overflow: number; // LCM with no room
  inpitVoid: number; // cumulative in-pit void open for backfill (LCM) at the start of the year
  inpitFree: number; // void left after this year
  expitFree: number; // ex-pit capacity left after this year
  expitUsed: number; // cumulative LCM in ex-pit dumps at the end of the year
}

export interface WastePlan {
  dumps: { name: string; capacity: number; cells: number; crest: number }[];
  expitCapacity: number;
  inpitVoidTotal: number; // void open at the end of mining
  years: WasteYear[];
  totalLcm: number;
  inpitTotal: number;
  inpitPct: number;
  /** first year from which all later waste goes in-pit (null = never) */
  allInpitFrom: number | null;
  /** first year whose waste all goes in-pit (null = never), and share of years from then on that are fully in-pit */
  firstAllInpit: number | null;
  inpitYearsShare: number;
  /** year the ex-pit dumps are full (null = never) */
  expitFullYear: number | null;
  /** for the 3D view: ex-pit dump design top, in-pit backfill top and the year each column was last raised (NaN / -1 = none) */
  dumpSurface: Float32Array;
  backfillSurface: Float32Array;
  backfillYear: Int16Array;
  flags: string[];
}

const SQ2 = Math.SQRT2;

/** Lower envelope of cones: out(c) = min_s (seed(s) + d(c, s) * slope), chamfer distance (8 neighbours). */
export function coneEnvelope(g: Grid, seed: Float64Array, slope: number): Float64Array {
  const { nx, ny, dx } = g;
  const a = dx * slope, b = dx * SQ2 * slope;
  const f = Float64Array.from(seed);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      let v = f[c];
      if (i > 0) v = Math.min(v, f[c - 1] + a);
      if (j > 0) {
        v = Math.min(v, f[c - nx] + a);
        if (i > 0) v = Math.min(v, f[c - nx - 1] + b);
        if (i < nx - 1) v = Math.min(v, f[c - nx + 1] + b);
      }
      f[c] = v;
    }
  for (let j = ny - 1; j >= 0; j--)
    for (let i = nx - 1; i >= 0; i--) {
      const c = j * nx + i;
      let v = f[c];
      if (i < nx - 1) v = Math.min(v, f[c + 1] + a);
      if (j < ny - 1) {
        v = Math.min(v, f[c + nx] + a);
        if (i < nx - 1) v = Math.min(v, f[c + nx + 1] + b);
        if (i > 0) v = Math.min(v, f[c + nx - 1] + b);
      }
      f[c] = v;
    }
  return f;
}

/** Cells whose centre is inside the closed outline (even-odd rule). */
export function polygonMask(g: Grid, d: DumpArea): Uint8Array {
  const { nx, ny, dx, x0, y0 } = g;
  const m = new Uint8Array(nx * ny);
  const n = d.x.length;
  for (let j = 0; j < ny; j++) {
    const y = y0 + (j + 0.5) * dx;
    const xs: number[] = [];
    for (let p = 0, q = n - 1; p < n; q = p++) {
      const ya = d.y[p], yb = d.y[q];
      if ((ya > y) !== (yb > y)) xs.push(d.x[p] + ((y - ya) / (yb - ya)) * (d.x[q] - d.x[p]));
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / dx - 0.5));
      const i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / dx - 0.5));
      for (let i = i0; i <= i1; i++) m[j * nx + i] = 1;
    }
  }
  return m;
}

export function exPitDumps(dep: Deposit, st: Settings, exclude?: Uint8Array) {
  const g = dep.grid;
  const N = g.nx * g.ny;
  const tan = Math.tan((st.dumpFaceAngle * Math.PI) / 180);
  const surface = new Float32Array(N).fill(NaN);
  const out: WastePlan['dumps'] = [];
  for (const d of dep.dumps ?? []) {
    const m = polygonMask(g, d);
    if (exclude) for (let c = 0; c < N; c++) if (exclude[c]) m[c] = 0;
    const seed = new Float64Array(N).fill(Infinity);
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++) {
        const c = j * g.nx + i;
        if (!m[c] || !Number.isFinite(dep.topo[c])) continue;
        const edge = i === 0 || j === 0 || i === g.nx - 1 || j === g.ny - 1 || !m[c - 1] || !m[c + 1] || !m[c - g.nx] || !m[c + g.nx];
        if (edge) seed[c] = dep.topo[c];
      }
    const env = coneEnvelope(g, seed, tan);
    const crest = st.dumpCrestElevation > 0 ? st.dumpCrestElevation : Math.max(...d.z);
    let cap = 0, cells = 0;
    for (let c = 0; c < N; c++) {
      if (!m[c] || !Number.isFinite(dep.topo[c])) continue;
      cells++;
      const z = Math.min(crest, env[c]);
      if (z > dep.topo[c]) {
        cap += (z - dep.topo[c]) * g.dx * g.dx;
        surface[c] = z;
      }
    }
    out.push({ name: d.name, capacity: cap, cells, crest });
  }
  return { dumps: out, surface };
}

/** Waste dumping plan for a schedule: periodOf / phaseOf per block (months, 0-based). */
export function wastePlan(dep: Deposit, bm: BlockModel, periodOf: Int32Array, phaseOf: Int16Array, years: YearRecord[], st: Settings): WastePlan {
  const g = dep.grid;
  const N = g.nx * g.ny;
  const A = g.dx * g.dx;
  const tan = Math.tan((st.dumpFaceAngle * Math.PI) / 180);
  // per column: in pit, year mined out (Infinity = never), floor elevation
  const inPit = new Uint8Array(N);
  const doneYear = new Float64Array(N);
  const floor = new Float64Array(N).fill(Infinity);
  for (let b = 0; b < bm.n; b++) {
    if (phaseOf[b] < 0) continue;
    const c = bm.col[b];
    inPit[c] = 1;
    const p = periodOf[b];
    doneYear[c] = p < 0 ? Infinity : Math.max(doneYear[c], Math.floor(p / 12) + 1);
    floor[c] = Math.min(floor[c], bm.zBase + bm.k[b] * bm.bh);
  }
  const ex = st.dumpEnabled ? exPitDumps(dep, st, inPit) : { dumps: [], surface: new Float32Array(N).fill(NaN) };
  const expitCapacity = ex.dumps.reduce((s, d) => s + d.capacity, 0);
  const Y = years.length;
  const backfill = new Float32Array(N).fill(NaN);

  // void open at the end of each year y (index y), with the backfill top it allows per column
  const voidEnd = new Float64Array(Y + 1);
  const cut = st.inpitStandoff * tan;
  let top = new Float64Array(N).fill(NaN);
  let lastDone = -1;
  const openAt = (y: number) => {
    let nDone = 0;
    for (let c = 0; c < N; c++) if (inPit[c] && doneYear[c] <= y) nDone++;
    if (nDone === 0 || nDone === lastDone) return voidEnd[y - 1] ?? 0;
    lastDone = nDone;
    const seed = new Float64Array(N).fill(Infinity);
    for (let c = 0; c < N; c++) if (inPit[c] && doneYear[c] > y) seed[c] = floor[c];
    const env = coneEnvelope(g, seed, tan);
    top = new Float64Array(N).fill(NaN);
    let v = 0;
    for (let c = 0; c < N; c++) {
      if (!inPit[c] || doneYear[c] > y || !Number.isFinite(dep.topo[c])) continue;
      let t = Math.min(dep.topo[c] - st.inpitBelowTopo, env[c] - cut);
      if (st.inpitMaxElevation > 0) t = Math.min(t, st.inpitMaxElevation);
      if (t > floor[c]) { v += (t - floor[c]) * A; top[c] = t; }
    }
    return v;
  };
  // columns in the order they open (earliest mined out, then deepest floor)
  const order: number[] = [];
  for (let c = 0; c < N; c++) if (inPit[c] && Number.isFinite(doneYear[c])) order.push(c);
  order.sort((a, b) => doneYear[a] - doneYear[b] || floor[a] - floor[b]);
  const level = Float64Array.from(floor);
  const fillYear = new Int16Array(N).fill(-1);

  const out: WasteYear[] = [];
  let used = 0, exUsed = 0;
  let expitFullYear: number | null = null;
  const flags: string[] = [];
  for (let y = 1; y <= Y; y++) {
    if (st.inpitEnabled && y > 1) voidEnd[y - 1] = openAt(y - 1);
    const w = years[y - 1].wasteBcm * st.swellFactor;
    const open = voidEnd[y - 1];
    const inpit = Math.min(w, Math.max(0, open - used));
    used += inpit;
    // place this year's in-pit waste column by column, for the 3D view
    let left = inpit;
    for (let q = 0; q < order.length && left > 0; q++) {
      const c = order[q];
      if (doneYear[c] > y - 1) break;
      if (!(top[c] > level[c] + 0.01)) continue;
      const room = (top[c] - level[c]) * A;
      const put = Math.min(room, left);
      level[c] += put / A;
      left -= put;
      fillYear[c] = y;
    }
    const exp = Math.min(w - inpit, Math.max(0, expitCapacity - exUsed));
    exUsed += exp;
    const over = w - inpit - exp;
    if (over > 1 && expitFullYear === null) expitFullYear = y;
    out.push({ year: y, wasteLcm: w, inpit, expit: exp, overflow: over, inpitVoid: open, inpitFree: open - used, expitFree: expitCapacity - exUsed, expitUsed: exUsed });
  }
  if (st.inpitEnabled) voidEnd[Y] = openAt(Y);
  for (let c = 0; c < N; c++) if (fillYear[c] > 0) backfill[c] = level[c];
  const totalLcm = out.reduce((s, r) => s + r.wasteLcm, 0);
  const inpitTotal = used;
  let allInpitFrom: number | null = null;
  for (let y = Y; y >= 1; y--) {
    const r = out[y - 1];
    if (r.wasteLcm > 0 && r.inpit < r.wasteLcm - 1) break;
    if (r.wasteLcm > 0) allInpitFrom = y;
  }
  const full = (r: WasteYear) => r.wasteLcm > 0 && r.inpit >= r.wasteLcm * 0.99;
  const fi = out.findIndex((r, q) => q > 0 && full(r));
  const firstAllInpit = fi >= 0 ? fi + 1 : null;
  const after = fi >= 0 ? out.slice(fi).filter((r) => r.wasteLcm > 0) : [];
  const inpitYearsShare = after.length ? after.filter(full).length / after.length : 0;
  if (expitFullYear !== null) flags.push(`Year ${expitFullYear}: ex-pit dump capacity used up; ${(out.reduce((s, r) => s + r.overflow, 0) / 1e6).toFixed(0)} Mm³ LCM of waste has no room.`);
  if (st.dumpEnabled && !(dep.dumps ?? []).length) flags.push('No ex-pit dump outline loaded: all waste not placed in-pit is counted as overflow.');
  return {
    dumps: ex.dumps,
    expitCapacity,
    inpitVoidTotal: voidEnd[Y],
    years: out,
    totalLcm,
    inpitTotal,
    inpitPct: totalLcm > 0 ? inpitTotal / totalLcm : 0,
    allInpitFrom,
    firstAllInpit,
    inpitYearsShare,
    expitFullYear,
    dumpSurface: ex.surface,
    backfillSurface: backfill,
    backfillYear: fillYear,
    flags,
  };
}
