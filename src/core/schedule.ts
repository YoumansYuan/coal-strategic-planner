import type { Inputs } from './types';
import { blockValue, plantDistance } from './blocks';
import type { LgResult } from './lg';

/**
 * Yearly schedule of a pushback plan (step 5).
 *
 * Units are phase benches: phase p, bench e (all blocks of the phase on that bench). A unit is mined top bench first
 * inside its phase, and can be mined part by part (a fraction f of a unit mines the fraction f of each of its blocks).
 * Rules:
 *  - inside a phase, a bench starts only when the bench above is finished;
 *  - bench lag: phase p mines bench e only when phase p - 1 has finished every bench down to e - lag (or is finished);
 *  - sinking rate: a phase starts at most `sink` new benches per year;
 *  - BCM per year at most `bcmCap`;
 *  - clean coal goes to a ROM stockpile; the plant takes min(target of the year, stockpile) each year.
 * Each year mines in phase order (lowest phase first, whatever the rules allow) until the year's coal target is
 * covered AND the year has mined at least the level B, or the BCM cap is reached, or nothing more is allowed.
 * B is the smallest level (found by bisection) that keeps the coal shortfall as small as at B = cap: the flattest
 * BCM that still feeds the plant. Mining above the coal need is pre-stripping (its coal waits in the stockpile).
 *
 * Modes (inputs.schedMode):
 *  - 'coal': the above;
 *  - 'tmm': every year mines the constant TMM (level = cap = TMM): coal as it falls, within the stockpile limits;
 *  - 'life': the 'coal' schedule with the coal rate C (at most the plant capacity) found by bisection: the smallest C
 *    whose schedule has mined the whole pit by year `schedLife` (even coal, BCM levelled under the cap).
 * Stockpile limits (all modes): the year mines coal for the plant plus enough to leave `schedMinStock` at year end; the
 * plant still takes min(target, stockpile) (years ending below the minimum are flagged); pre-stripping never leaves
 * more than `schedMaxStock` (a constant TMM year mines less when only coal is left to mine and the stockpile is full).
 */

export interface SchedYear {
  year: number;
  bcm: number; wasteBcm: number;
  /** clean coal mined (to the stockpile) and processed (from it), t */
  minedClean: number; cleanT: number; romT: number;
  /** clean coal target of the year (plant capacity x ramp-up) and the stockpile at year end, t */
  target: number; stock: number;
  /** BCM mined per phase */
  bcmByPhase: number[];
  /** deepest bench elevation (m, toe) reached per phase at year end, NaN = not started */
  floorByPhase: number[];
  revenue: number; mining: number; haul: number; processing: number; selling: number; fixed: number;
  cost: number; cash: number; dcf: number;
}

export interface ScheduleResult {
  years: SchedYear[];
  /** the BCM level B (smallest that keeps the coal shortfall at its minimum) and the cap, BCM / yr */
  level: number; cap: number;
  npv: number;
  /** total clean coal short of the targets in years when mining was still going on (t), and those years */
  shortfall: number; shortYears: number[];
  /** first and last year each phase mines */
  phaseStart: number[]; phaseEnd: number[];
  /** checks on the result: largest benches started by a phase in a year, smallest lag kept (benches) */
  maxSink: number; minLag: number;
  mode: 'coal' | 'tmm' | 'life';
  /** mining capacity input (BCM/yr); `cap` is the most a year mines in this schedule (= the level in the coal / life modes) */
  bcmCap: number;
  /** clean coal rate of the year targets at full production (plant capacity, or the fixed life rate), t/yr */
  coalRate: number;
  /** stockpile limits used (t clean) and the years that ended below the minimum / mined less than the TMM, while mining went on */
  minStock: number; maxStock: number; lowStockYears: number[]; belowTmmYears: number[];
  /** largest year-end stockpile (t clean) and the last year with any mining */
  peakStock: number; lastMiningYear: number;
  /** fixed life mode: the life asked for and whether any TMM meets it (if not, the TMM that gives the shortest life) */
  lifeTarget: number; lifeOk: boolean;
  /** per phase, per bench unit (top first): bench index e and the first / last year it is mined (0 = never) */
  unitYears: { e: number; start: number; end: number }[][];
  /** per phase, per bench unit: fraction mined by the end of each year (index 0 = year 1); the optimiser's starting point */
  unitCum?: number[][][];
  times: { ms: number; vizMs?: number };
}

export interface Unit { e: number; bcm: number; waste: number; rom: number; clean: number; rev: number; mining: number; haul: number; proc: number; sell: number }

/** Parse a ramp-up list like "40, 60, 80" (percent of the target in years 1, 2, 3; 100% after). */
export function parseRamp(s: string): number[] {
  return String(s ?? '').split(/[\s,;/]+/).filter(Boolean).map(Number).filter((x) => Number.isFinite(x) && x >= 0).map((x) => x / 100);
}

/** Phase bench units of a plan (phaseOf per block, 255 = not in the final pit). */
export function phaseUnits(r: LgResult, inp: Inputs, phaseOf: Uint8Array, nP: number): Unit[][] {
  const { bm, dep } = r;
  const pk = plantDistance(dep, inp);
  const maps = Array.from({ length: nP }, () => new Map<number, Unit>());
  for (let b = 0; b < bm.n; b++) {
    const p = phaseOf[b];
    if (p === 255) continue;
    const e = bm.k[b];
    let u = maps[p].get(e);
    if (!u) { u = { e, bcm: 0, waste: 0, rom: 0, clean: 0, rev: 0, mining: 0, haul: 0, proc: 0, sell: 0 }; maps[p].set(e, u); }
    const v = blockValue(bm, b, dep, inp, pk);
    u.bcm += v.bcm; u.waste += v.wasteBcm; u.rom += v.romT; u.clean += v.cleanT; u.rev += v.revenue;
    u.mining += v.miningCost; u.haul += v.coalHaulCost + v.wasteHaulCost; u.proc += v.processingCost; u.sell += v.sellingCost;
  }
  return maps.map((m) => [...m.values()].sort((a, b) => b.e - a.e)); // top bench first
}

interface SimOpts { target: (y: number) => number; cap: number; level: number; lag: number; sink: number; minStock: number; maxStock: number; rate: number; F: number; zBase: number; bh: number }

function simulate(units: Unit[][], o: SimOpts, full: boolean) {
  const P = units.length;
  const idx = new Array(P).fill(0), frac = new Array(P).fill(0);
  const left = units.map((us) => us.length);
  const stock = { clean: 0, rom: 0, rev: 0, proc: 0, sell: 0 };
  const years: SchedYear[] = [];
  let shortfall = 0;
  const shortYears: number[] = [], lowStockYears: number[] = [], belowTmmYears: number[] = [];
  const phaseStart = new Array(P).fill(0), phaseEnd = new Array(P).fill(0);
  let maxSink = 0, minLag = Infinity;
  const eps = 1e-9;
  const done = (p: number) => idx[p] >= units[p].length;
  // current (unfinished) bench elevation index of phase p; -Infinity when finished
  const curE = (p: number) => (done(p) ? -Infinity : units[p][idx[p]].e);
  let lastFloor = new Array(P).fill(NaN);
  const uy = full ? units.map((us) => us.map((u) => ({ e: u.e, start: 0, end: 0 }))) : [];
  const cum: number[][][] = full ? units.map((us) => us.map(() => [])) : [];
  for (let y = 1; y <= 400; y++) {
    const allMined = left.every((n) => n === 0);
    if (allMined && stock.clean <= 1e-6) break;
    const T = o.target(y);
    const yr: SchedYear = {
      year: y, bcm: 0, wasteBcm: 0, minedClean: 0, cleanT: 0, romT: 0, target: T, stock: 0, bcmByPhase: new Array(P).fill(0),
      floorByPhase: lastFloor.slice(), revenue: 0, mining: 0, haul: 0, processing: 0, selling: 0, fixed: 0, cost: 0, cash: 0, dcf: 0,
    };
    const started = new Array(P).fill(0);
    for (let guard = 0; guard < 100000; guard++) {
      const need = T + o.minStock; // coal for the plant plus the stockpile minimum left at year end
      const coalMet = stock.clean + yr.minedClean >= need - 1e-6;
      if ((coalMet && yr.bcm >= o.level - 1e-6) || yr.bcm >= o.cap - 1e-6) break;
      // allowed phases: next bench free of the bench lag and the sinking rate
      const ok: number[] = [];
      for (let q = 0; q < P; q++) {
        if (done(q)) continue;
        if (frac[q] === 0 && started[q] >= o.sink) continue;
        const e = units[q][idx[q]].e;
        if (q > 0 && !(curE(q - 1) < e - o.lag)) continue;
        ok.push(q);
      }
      if (!ok.length) break;
      // coal still needed: lowest phase first. Coal covered, BCM below the level: pre-strip, most waste per coal first,
      // keeping the stockpile at most maxStock above what the plant takes this year
      if (coalMet) ok.sort((a, b) => units[a][idx[a]].clean / units[a][idx[a]].bcm - units[b][idx[b]].clean / units[b][idx[b]].bcm);
      let p = -1, g = 0;
      for (const q of ok) {
        const u = units[q][idx[q]];
        const rem = 1 - frac[q];
        const gCap = (o.cap - yr.bcm) / u.bcm;
        const gCoal = coalMet ? 0 : u.clean > 0 ? (need - stock.clean - yr.minedClean) / u.clean : Infinity;
        const gLev = yr.bcm >= o.level ? 0 : (o.level - yr.bcm) / u.bcm;
        const room = T + o.maxStock - stock.clean - yr.minedClean;
        // room >= the coal still needed, so this never stops mining for the plant; it stops mining for the BCM level
        // from pushing the stockpile past maxStock (also while coal is still needed)
        const gStock = u.clean > 0 ? Math.max(0, room) / u.clean : Infinity;
        const gq = Math.max(0, Math.min(rem, gCap, gStock, Math.max(gCoal, gLev)));
        if (gq > eps) { p = q; g = gq; break; }
        if (!coalMet) break; // the lowest allowed phase is always taken while coal is needed
      }
      if (p < 0) break;
      const u = units[p][idx[p]];
      if (frac[p] === 0) {
        started[p]++;
        if (!phaseStart[p]) phaseStart[p] = y;
        if (full && p > 0 && !done(p - 1)) minLag = Math.min(minLag, u.e - curE(p - 1) - 1);
      }
      if (full) { const r = uy[p][idx[p]]; if (!r.start) r.start = y; r.end = y; }
      frac[p] += g;
      yr.bcm += g * u.bcm; yr.wasteBcm += g * u.waste; yr.minedClean += g * u.clean; yr.bcmByPhase[p] += g * u.bcm;
      yr.mining += g * u.mining; yr.haul += g * u.haul;
      stock.rom += g * u.rom; stock.rev += g * u.rev; stock.proc += g * u.proc; stock.sell += g * u.sell;
      yr.floorByPhase[p] = o.zBase + u.e * o.bh;
      if (frac[p] >= 1 - 1e-9) { frac[p] = 0; idx[p]++; left[p]--; if (left[p] === 0) phaseEnd[p] = y; }
      else phaseEnd[p] = Math.max(phaseEnd[p], y);
    }
    for (let p = 0; p < P; p++) { maxSink = Math.max(maxSink, started[p]); if (yr.bcmByPhase[p] > 0) phaseEnd[p] = Math.max(phaseEnd[p], y); }
    stock.clean += yr.minedClean;
    // plant: up to the target of the year, from the stockpile (value per clean t = stockpile average)
    const take = Math.min(T, stock.clean);
    const f = stock.clean > 0 ? take / stock.clean : 0;
    yr.cleanT = take; yr.romT = f * stock.rom; yr.revenue = f * stock.rev; yr.processing = f * stock.proc; yr.selling = f * stock.sell;
    stock.clean -= take; stock.rom -= yr.romT; stock.rev -= yr.revenue; stock.proc -= yr.processing; stock.sell -= yr.selling;
    yr.stock = stock.clean;
    const going = !left.every((n) => n === 0);
    if (going && take < T - 1e-3 * Math.max(1, T)) { shortfall += T - take; shortYears.push(y); }
    if (going && o.minStock > 0 && stock.clean < o.minStock - 1e-3 * Math.max(1, o.minStock)) lowStockYears.push(y);
    if (going && o.level >= o.cap - 1 && yr.bcm < o.cap * (1 - 1e-4)) belowTmmYears.push(y);
    yr.fixed = o.F;
    yr.cost = yr.mining + yr.haul + yr.processing + yr.selling + yr.fixed;
    yr.cash = yr.revenue - yr.cost;
    yr.dcf = yr.cash / Math.pow(1 + o.rate, y);
    lastFloor = yr.floorByPhase;
    years.push(yr);
    if (full) for (let p = 0; p < P; p++) cum[p].forEach((c, k) => c.push(k < idx[p] ? 1 : k === idx[p] ? frac[p] : 0));
  }
  const npv = years.reduce((a, r) => a + r.dcf, 0);
  let lastMiningYear = 0, peakStock = 0;
  for (const r of years) { if (r.bcm > 0) lastMiningYear = r.year; peakStock = Math.max(peakStock, r.stock); }
  return { years, shortfall, shortYears, lowStockYears, belowTmmYears, npv, phaseStart, phaseEnd, maxSink, minLag, lastMiningYear, peakStock, unitYears: uy, unitCum: cum };
}

export function runSchedule(r: LgResult, inp: Inputs, phaseOf: Uint8Array, nP: number): ScheduleResult {
  const t0 = performance.now();
  const units = phaseUnits(r, inp, phaseOf, nP);
  const ramp = parseRamp(inp.schedRamp);
  const capT = Math.max(0, inp.plantCapacity * 1e6);
  const minStock = Math.max(0, (inp.schedMinStock || 0) * 1e6);
  const maxStock = inp.schedMaxStock >= 0 ? Math.max(minStock, inp.schedMaxStock * 1e6) : Infinity;
  const targetAt = (C: number) => (y: number) => Math.min(C, capT * (y <= ramp.length ? ramp[y - 1] : 1));
  const base: SimOpts = {
    target: targetAt(capT),
    cap: Math.max(1, inp.schedBcmCap * 1e6), level: 0, minStock, maxStock, lag: Math.max(0, Math.round(inp.schedLag)), sink: Math.max(1, Math.round(inp.schedSink)),
    rate: inp.discountRate, F: inp.fixedCost * 1e6, zBase: r.bm.zBase, bh: r.bm.bh,
  };
  /** meet-the-coal-target: the lowest BCM level (bisection) whose schedule has at most `allow` more short years than
   *  the schedule at the cap. A few hard years are flagged rather than raising the BCM of every year for them. */
  const allow = Math.max(0, Math.round(inp.schedShortYears ?? 0));
  const coalPlan = (o: SimOpts, steps = 40): SimOpts => {
    const atCap = simulate(units, { ...o, level: o.cap }, false);
    const tol = Math.max(1, 1e-4 * capT);
    const ok = (s: ReturnType<typeof simulate>) => (allow > 0 ? s.shortYears.length <= atCap.shortYears.length + allow : s.shortfall <= atCap.shortfall + tol);
    // every year mines (up to) the level: no year jumps to the cap to save its coal; those years are flagged
    let lo = 0, hi = o.cap;
    for (let it = 0; it < steps && hi - lo > 1e4; it++) {
      const mid = (lo + hi) / 2;
      if (ok(simulate(units, { ...o, level: mid, cap: mid }, false))) hi = mid; else lo = mid;
    }
    return { ...o, level: hi, cap: hi };
  };
  const mode: ScheduleResult['mode'] = inp.schedMode === 'tmm' || inp.schedMode === 'life' ? inp.schedMode : 'coal';
  const lifeTarget = Math.max(1, Math.round(inp.schedLife));
  let lifeOk = true;
  let coalRate = capT;
  let opts: SimOpts;
  if (mode === 'coal') opts = coalPlan(base);
  else if (mode === 'tmm') { const t = Math.max(1, inp.schedTmm * 1e6); opts = { ...base, cap: t, level: t }; }
  else {
    // fixed life: the smallest coal rate C <= plant capacity whose coal-target schedule ends mining by the life asked for
    const fin = (C: number) => simulate(units, coalPlan({ ...base, target: targetAt(C) }, 25), false).lastMiningYear;
    if (fin(capT) > lifeTarget) lifeOk = false;
    else {
      let lo = 0, hi = capT;
      for (let it = 0; it < 25 && hi - lo > Math.max(1e3, 1e-4 * capT); it++) {
        const mid = (lo + hi) / 2;
        if (fin(mid) <= lifeTarget) hi = mid; else lo = mid;
      }
      coalRate = hi;
    }
    opts = coalPlan({ ...base, target: targetAt(coalRate) });
  }
  const s = simulate(units, opts, true);
  return {
    years: s.years, level: opts.level, cap: opts.cap, npv: s.npv, shortfall: s.shortfall, shortYears: s.shortYears,
    phaseStart: s.phaseStart, phaseEnd: s.phaseEnd, maxSink: s.maxSink, minLag: Number.isFinite(s.minLag) ? s.minLag : NaN,
    mode, bcmCap: base.cap, coalRate, minStock, maxStock, lowStockYears: s.lowStockYears, belowTmmYears: mode === 'tmm' ? s.belowTmmYears : [],
    peakStock: s.peakStock, lastMiningYear: s.lastMiningYear, lifeTarget, lifeOk, unitYears: s.unitYears, unitCum: s.unitCum,
    times: { ms: performance.now() - t0 },
  };
}

/** Mining sequence for the plan view: in-pit blocks grouped by column (CSR, top block first) with the phase and the
 *  first / last schedule year of the block's phase bench. A block counts as mined at the end of its bench's last year. */
export interface SchedViz {
  /** grid columns of the cropped window: x0, y0 offset in the full grid, nx, ny size */
  x0: number; y0: number; nx: number; ny: number;
  /** column of the window (j * nx + i) -> start in the block lists; length nx*ny+1 */
  start: Int32Array;
  phase: Uint8Array; y1: Uint16Array; y2: Uint16Array;
  /** bench elevation (m, bench floor) of each listed block */
  z: Float32Array;
  years: number;
  /** column size, m */
  dx: number;
  /** bench height, m */
  bh: number;
  /** world coordinates of the window's lower-left corner (m) */
  ex: number; ny0: number;
  /** topo per window column (m), NaN = none */
  topo: Float32Array;
}

export function schedViz(r: LgResult, phaseOf: Uint8Array, res: ScheduleResult): SchedViz {
  const { bm } = r;
  const g = bm.grid;
  const yrs = new Map<number, { start: number; end: number }>();
  res.unitYears.forEach((us, p) => us.forEach((u) => yrs.set(p * 100000 + u.e, u)));
  let x0 = g.nx, y0 = g.ny, x1 = -1, y1 = -1;
  for (let b = 0; b < bm.n; b++) {
    if (phaseOf[b] === 255) continue;
    const c = bm.col[b], i = c % g.nx, j = (c - i) / g.nx;
    if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j;
  }
  if (x1 < 0) return { x0: 0, y0: 0, nx: 0, ny: 0, start: new Int32Array(1), phase: new Uint8Array(0), y1: new Uint16Array(0), y2: new Uint16Array(0), z: new Float32Array(0), years: res.years.length, dx: g.dx, bh: bm.bh, ex: g.x0, ny0: g.y0, topo: new Float32Array(0) };
  const nx = x1 - x0 + 1, ny = y1 - y0 + 1;
  const cnt = new Int32Array(nx * ny + 1);
  const win = (b: number) => { const c = bm.col[b], i = c % g.nx, j = (c - i) / g.nx; return (j - y0) * nx + (i - x0); };
  for (let b = 0; b < bm.n; b++) if (phaseOf[b] !== 255) cnt[win(b) + 1]++;
  for (let c = 0; c < nx * ny; c++) cnt[c + 1] += cnt[c];
  const n = cnt[nx * ny];
  const ids = new Int32Array(n), fill = cnt.slice(0, nx * ny);
  for (let b = 0; b < bm.n; b++) if (phaseOf[b] !== 255) ids[fill[win(b)]++] = b;
  const phase = new Uint8Array(n), a1 = new Uint16Array(n), a2 = new Uint16Array(n), z = new Float32Array(n);
  for (let c = 0; c < nx * ny; c++) {
    const seg = Array.from(ids.subarray(cnt[c], cnt[c + 1])).sort((p, q) => bm.k[q] - bm.k[p]); // top first
    seg.forEach((b, t) => {
      const o = cnt[c] + t, p = phaseOf[b], u = yrs.get(p * 100000 + bm.k[b]);
      phase[o] = p; a1[o] = u?.start ?? 0; a2[o] = u?.end ?? 0; z[o] = bm.zBase + bm.k[b] * bm.bh;
    });
  }
  const topo = new Float32Array(nx * ny);
  const tg = r.dep.grid, tz = r.dep.topo;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      // the deposit is on the block grid (same origin and size); guard anyway
      const ti = x0 + i, tj = y0 + j;
      topo[j * nx + i] = tg.nx === g.nx && tg.ny === g.ny ? tz[tj * g.nx + ti] : NaN;
    }
  return { x0, y0, nx, ny, start: cnt, phase, y1: a1, y2: a2, z, years: res.years.length, dx: g.dx, bh: bm.bh, ex: g.x0 + x0 * g.dx, ny0: g.y0 + y0 * g.dx, topo };
}
