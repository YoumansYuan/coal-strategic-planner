import type { Inputs } from './types';
import type { LgResult } from './lg';
import { parseRamp, phaseUnits, type ScheduleResult, type SchedYear, type Unit } from './schedule';

/**
 * Max-NPV schedule of the pushback phases (step 6), as a mixed-integer program solved with HiGHS.
 *
 * Same units as the rule schedule: phase p, bench e (top bench first). Decision variables, per unit u and year y:
 *   X[u,y] in [0,1]  fraction of the unit mined by the end of year y (cumulative, non-decreasing);
 *   W[u,y] in {0,1}  the unit is finished by the end of year y (W <= X, non-decreasing).
 * Rules (the same as the rule schedule, written as constraints):
 *   - inside a phase the bench below is worked in year y only if the bench above is finished by the end of y: X[b,y] <= W[a,y];
 *   - bench lag: phase p bench e only when phase p-1 has finished its bench at e - lag (or the deepest above it);
 *   - sinking: at most `sink` benches of a phase finished in a year;
 *   - BCM per year at most the cap the rule schedule used (its even level in the coal / fixed life modes, the TMM in
 *     the constant TMM mode), so both schedules move the same tonnage per year at most;
 *   - stockpile: S[y] = S[y-1] + coal mined - plant feed, 0..maxStock; below the minimum costs a penalty;
 *   - plant feed F[y] <= the year's target; the shortfall costs a penalty per clean t.
 * Objective: discounted (coal margin x feed - mining and haul cost of what is mined - penalties). The margin per clean t
 * (revenue - processing - selling) is the same for every block (one price, one yield), so the stockpile stays linear.
 * The fixed cost per year is not in the objective (it would need a binary per year); it is taken off the NPV after,
 * as in the rule schedule.
 */

export interface OptResult {
  sched: ScheduleResult;
  /** solver status and objective (M CAD, includes the penalties), problem size and time */
  status: string; gap?: number; objective: number; vars: number; binaries: number; rows: number; horizon: number;
  /** the rule schedule's NPV and shortfall with the same inputs, for the comparison */
  rule: { npv: number; shortfall: number; shortYears: number[]; lastMiningYear: number };
  /** penalty used, CAD per clean t short, and the coal margin it is based on */
  penalty: number; margin: number;
  /** largest spread of the per-unit margin around the average (check that the stockpile stays linear) */
  marginSpread: number;
  times: { build: number; solve: number; total: number };
  /** one entry per sliding-window pass */
  passes: { objective: number; status: string; gap?: number; ms: number; binaries: number }[];
  /** benches of the pit left unmined at the end of the horizon (should be 0) */
  leftBcm: number;
}

/** Solves an LP-format model, optionally from a starting solution (column name -> value); returns values by name. */
export type LpSolve = (lp: string, opts: Record<string, unknown>, start?: Map<string, number>) => { status: string; objective: number; values: Map<string, number>; gap?: number };

export function runOptimise(r: LgResult, inp: Inputs, phaseOf: Uint8Array, nP: number, rule: ScheduleResult, solve: LpSolve, timeLimit = 60): OptResult {
  const t0 = performance.now();
  const units: Unit[][] = phaseUnits(r, inp, phaseOf, nP);
  const P = units.length;
  const flat: { p: number; k: number; u: Unit }[] = [];
  units.forEach((us, p) => us.forEach((u, k) => flat.push({ p, k, u })));
  const id = units.map(() => [] as number[]);
  flat.forEach((f, i) => { id[f.p][f.k] = i; });
  // margin per clean t (revenue - processing - selling): constant for every block when price and yield are constant
  let cl = 0, mv = 0, rom = 0, rev = 0, proc = 0, sell = 0;
  for (const { u } of flat) { cl += u.clean; mv += u.rev - u.proc - u.sell; rom += u.rom; rev += u.rev; proc += u.proc; sell += u.sell; }
  const margin = cl > 0 ? mv / cl : 0; // CAD per clean t
  let spread = 0;
  for (const { u } of flat) if (u.clean > 1e3) spread = Math.max(spread, Math.abs((u.rev - u.proc - u.sell) / u.clean - margin) / Math.max(1e-9, Math.abs(margin)));
  const penMult = Math.max(0, inp.optPenalty ?? 1);
  const pen = penMult * Math.max(0, margin); // CAD per clean t short
  // horizon: a few years past the rule schedule (and the life asked for)
  const H = Math.max(rule.years.length, rule.mode === 'life' ? rule.lifeTarget : 0) + 3;
  const ramp = parseRamp(inp.schedRamp);
  const C = rule.coalRate;
  const T = (y: number) => Math.min(C, inp.plantCapacity * 1e6 * (y <= ramp.length ? ramp[y - 1] : 1));
  const cap = rule.cap; // BCM / yr
  const Lr = Math.max(1, rule.lastMiningYear);
  const lag = Math.max(0, Math.round(inp.schedLag)), sink = Math.max(1, Math.round(inp.schedSink));
  const d = (y: number) => 1 / Math.pow(1 + inp.discountRate, y);
  // units: Mt, Mbcm, M CAD
  const M = 1e6;
  const X = (i: number, y: number) => `x${i}_${y}`, W = (i: number, y: number) => `w${i}_${y}`;
  const lines: string[] = [];
  const obj: string[] = [];
  const term = (c: number, v: string) => (Math.abs(c) < 1e-12 ? '' : `${c >= 0 ? '+' : '-'} ${Math.abs(c).toPrecision(10)} ${v}`);
  for (let i = 0; i < flat.length; i++) {
    const c = (flat[i].u.mining + flat[i].u.haul) / M;
    for (let y = 1; y <= H; y++) obj.push(term(-c * d(y) + (y < H ? c * d(y + 1) : 0), X(i, y)));
  }
  for (let y = 1; y <= H; y++) {
    obj.push(term((margin * d(y)) , `f${y}`)); // margin per t x feed (Mt) = M CAD
    // penalties are not discounted: a short year late in the life counts as much as an early one
    obj.push(term(-pen, `s${y}`));
    obj.push(term(-pen, `l${y}`));
  }
  let nr = 0;
  const row = (s: string) => { lines.push(` r${nr++}: ${s}`); };
  for (let i = 0; i < flat.length; i++) {
    for (let y = 1; y <= H; y++) {
      if (y > 1) row(`${X(i, y)} - ${X(i, y - 1)} >= 0`);
      if (y > 1) row(`${W(i, y)} - ${W(i, y - 1)} >= 0`);
      row(`${W(i, y)} - ${X(i, y)} <= 0`);
    }
  }
  // precedence inside a phase and bench lag between phases
  for (let p = 0; p < P; p++)
    for (let k = 0; k < units[p].length; k++) {
      const i = id[p][k];
      if (k > 0) for (let y = 1; y <= H; y++) row(`${X(i, y)} - ${W(id[p][k - 1], y)} <= 0`);
      if (p > 0 && units[p - 1].length) {
        // deepest bench of phase p-1 at or above e - lag (rule: p-1 has finished every bench down to e - lag)
        const lim = units[p][k].e - lag;
        let q = -1;
        for (let k2 = 0; k2 < units[p - 1].length; k2++) if (units[p - 1][k2].e >= lim) q = k2;
        if (q >= 0) for (let y = 1; y <= H; y++) row(`${X(i, y)} - ${W(id[p - 1][q], y)} <= 0`);
      }
    }
  // sinking: benches finished per phase per year
  for (let p = 0; p < P; p++)
    for (let y = 1; y <= H; y++) {
      // benches opened in the year = benches above them finished (the last bench of the phase opens nothing)
      const t = units[p].slice(0, -1).map((_, k) => (y > 1 ? `+ ${W(id[p][k], y)} - ${W(id[p][k], y - 1)}` : `+ ${W(id[p][k], y)}`)).join(' ');
      if (t) row(`${t} <= ${sink}`);
    }
  for (let y = 1; y <= H; y++) {
    // BCM cap
    const b = flat.map((f, i) => `${term(f.u.bcm / M, X(i, y))} ${y > 1 ? term(-f.u.bcm / M, X(i, y - 1)) : ''}`).join(' ');
    row(`${b} <= ${(cap / M).toPrecision(10)}`);
    // stockpile balance: S_y - S_{y-1} - mined + feed = 0
    const m = flat.map((f, i) => `${term(-f.u.clean / M, X(i, y))} ${y > 1 ? term(f.u.clean / M, X(i, y - 1)) : ''}`).join(' ');
    row(`k${y} ${y > 1 ? `- k${y - 1}` : ''} ${m} + f${y} = 0`);
    // the target counts while the rule schedule was still mining (afterwards the pit may simply be empty)
    if (y < Lr) row(`f${y} + s${y} = ${(T(y) / M).toPrecision(10)}`);
    else row(`f${y} <= ${(T(y) / M).toPrecision(10)}`);
    if (rule.minStock > 0) row(`k${y} + l${y} >= ${(rule.minStock / M).toPrecision(10)}`);
  }
  // Time windows (sliding): each unit may finish at most `win` years earlier or later, and start at most `win` years
  // earlier, than in the current schedule. The first pass is centred on the rule schedule; each later pass is centred
  // on the previous answer and starts from it, until a pass gains almost nothing or the time limit is reached.
  const win = Math.max(0, Math.round(inp.optWindow ?? 1));
  const head = ['Maximize', ' obj: ' + obj.filter(Boolean).join(' '), 'Subject To', ...lines].join('\n');
  const bins = ' ' + flat.flatMap((_, i) => Array.from({ length: H }, (_, y) => W(i, y + 1))).join(' ');
  const t1 = performance.now();
  // centre: cumulative fraction per unit and year (index y-1)
  let centre: number[][] | null = rule.unitCum ? flat.map((f) => Array.from({ length: H }, (_, y) => {
    const c = rule.unitCum![f.p]?.[f.k];
    return c && c.length ? c[Math.min(y, c.length - 1)] : 0;
  })) : null;
  // starting point: the rule schedule (feasible for these constraints), so the solver only has to improve on it
  let start = new Map<string, number>();
  if (centre) {
    let stock = 0;
    flat.forEach((_, i) => { for (let y = 1; y <= H; y++) { const c = centre![i][y - 1]; start.set(X(i, y), c); start.set(W(i, y), c >= 1 - 1e-9 ? 1 : 0); } });
    for (let y = 1; y <= H; y++) {
      const ry = rule.years[y - 1];
      const mined = ry ? ry.minedClean : 0, feed = ry ? ry.cleanT : 0;
      stock += mined - feed;
      start.set(`f${y}`, feed / M); start.set(`s${y}`, y < Lr ? Math.max(0, T(y) - feed) / M : 0);
      start.set(`k${y}`, Math.max(0, stock) / M); start.set(`l${y}`, Math.max(0, rule.minStock - stock) / M);
    }
  }
  let sol: ReturnType<LpSolve> = { status: 'Not run', objective: -Infinity, values: new Map() };
  const passes: { objective: number; status: string; gap?: number; ms: number; binaries: number }[] = [];
  let fixedBins = 0;
  for (let pass = 0; pass < 50; pass++) {
    const left = timeLimit - (performance.now() - t1) / 1000;
    if (pass > 0 && left < 1) break;
    const bounds: string[] = [];
    fixedBins = 0;
    for (let i = 0; i < flat.length; i++) {
      let s = 1, e = H;
      if (centre) {
        s = centre[i].findIndex((v) => v > 1e-9) + 1; e = centre[i].findIndex((v) => v >= 1 - 1e-9) + 1;
        if (s <= 0) s = H; if (e <= 0) e = H;
      }
      for (let y = 1; y <= H; y++) {
        const lo = centre && y >= e + win ? 1 : 0, hi = centre && y < s - win ? 0 : 1;
        bounds.push(` ${lo} <= ${X(i, y)} <= ${Math.max(lo, hi)}`);
        if (centre && y < e - win) { bounds.push(` 0 <= ${W(i, y)} <= 0`); fixedBins++; }
        else if (centre && y >= e + win) { bounds.push(` 1 <= ${W(i, y)} <= 1`); fixedBins++; }
      }
    }
    for (let y = 1; y <= H; y++) {
      bounds.push(` 0 <= k${y} <= ${Number.isFinite(rule.maxStock) ? (rule.maxStock / M).toPrecision(10) : '1e30'}`);
      bounds.push(` 0 <= f${y} <= 1e30`, ` 0 <= s${y} <= ${y < Lr ? '1e30' : '0'}`, ` 0 <= l${y} <= 1e30`);
    }
    const lp = [head, 'Bounds', ...bounds, 'Binary', bins, 'End'].join('\n');
    const tp = performance.now();
    const res = solve(lp, { time_limit: Math.max(1, left), mip_rel_gap: 1e-4 }, start.size ? start : undefined);
    passes.push({ objective: res.objective * M, status: res.status, gap: res.gap, ms: performance.now() - tp, binaries: flat.length * H - fixedBins });
    if (!res.values.size) break; // no schedule found in this pass: keep the previous one
    const gain = res.objective - sol.objective;
    sol = res;
    if (!centre) break; // no rule schedule to centre on: one solve of the full model
    centre = flat.map((_, i) => Array.from({ length: H }, (_, y) => Math.min(1, Math.max(0, res.values.get(X(i, y + 1)) ?? 0))));
    start = res.values;
    if (pass > 0 && gain < 1e-4 * Math.max(1, Math.abs(res.objective))) break;
  }
  const t2 = performance.now();
  const col = (v: string) => sol.values.get(v) ?? 0;
  // rebuild the yearly result like the rule schedule
  const cum = flat.map((_, i) => Array.from({ length: H + 1 }, (_, y) => (y === 0 ? 0 : Math.min(1, Math.max(0, col(X(i, y)))))));
  for (const c of cum) for (let y = 1; y <= H; y++) c[y] = Math.max(c[y], c[y - 1]);
  const romPerT = cl > 0 ? rom / cl : 0, revPerT = cl > 0 ? rev / cl : 0, procPerT = cl > 0 ? proc / cl : 0, sellPerT = cl > 0 ? sell / cl : 0;
  const years: SchedYear[] = [];
  let stock = 0, npv = 0, shortfall = 0, peakStock = 0, lastMiningYear = 0;
  const shortYears: number[] = [], lowStockYears: number[] = [], belowTmmYears: number[] = [];
  const phaseStart = new Array(P).fill(0), phaseEnd = new Array(P).fill(0);
  let floor = new Array(P).fill(NaN);
  const uy = units.map((us) => us.map((u) => ({ e: u.e, start: 0, end: 0 })));
  const minedBy = (y: number) => flat.reduce((a, f, i) => a + f.u.bcm * (1 - cum[i][y]), 0);
  for (let y = 1; y <= H; y++) {
    const yr: SchedYear = {
      year: y, bcm: 0, wasteBcm: 0, minedClean: 0, cleanT: 0, romT: 0, target: T(y), stock: 0, bcmByPhase: new Array(P).fill(0),
      floorByPhase: floor.slice(), revenue: 0, mining: 0, haul: 0, processing: 0, selling: 0, fixed: inp.fixedCost * 1e6, cost: 0, cash: 0, dcf: 0,
    };
    flat.forEach((f, i) => {
      const g = cum[i][y] - cum[i][y - 1];
      if (g <= 1e-6) return;
      const u = f.u;
      yr.bcm += g * u.bcm; yr.wasteBcm += g * u.waste; yr.minedClean += g * u.clean; yr.bcmByPhase[f.p] += g * u.bcm;
      yr.mining += g * u.mining; yr.haul += g * u.haul;
      const z = r.bm.zBase + u.e * r.bm.bh;
      if (!(yr.floorByPhase[f.p] <= z)) yr.floorByPhase[f.p] = z;
      const w = uy[f.p][f.k];
      if (!w.start) w.start = y;
      w.end = y;
      if (!phaseStart[f.p]) phaseStart[f.p] = y;
      phaseEnd[f.p] = y;
    });
    // plant takes the target from the stockpile (the solver's feed, capped by what is there)
    const avail = stock + yr.minedClean;
    const feed = Math.min(T(y), avail, Math.max(0, col(`f${y}`) * M));
    stock = avail - feed;
    yr.cleanT = feed; yr.romT = feed * romPerT; yr.revenue = feed * revPerT; yr.processing = feed * procPerT; yr.selling = feed * sellPerT;
    yr.stock = stock;
    if (yr.bcm > 0) lastMiningYear = y;
    const going = minedBy(y) > 1; // same rule as the rule schedule: pit not empty at the end of the year
    if (going && feed < T(y) - 1e-3 * Math.max(1, T(y))) { shortfall += T(y) - feed; shortYears.push(y); }
    if (going && rule.minStock > 0 && stock < rule.minStock * (1 - 1e-3)) lowStockYears.push(y);
    if (going && rule.mode === 'tmm' && yr.bcm < cap * (1 - 1e-4)) belowTmmYears.push(y);
    yr.cost = yr.mining + yr.haul + yr.processing + yr.selling + yr.fixed;
    yr.cash = yr.revenue - yr.cost;
    yr.dcf = yr.cash * d(y);
    peakStock = Math.max(peakStock, stock);
    floor = yr.floorByPhase;
    years.push(yr);
    if (minedBy(y) <= 1 && stock <= 1) break;
  }
  npv = years.reduce((a, x) => a + x.dcf, 0);
  // trim trailing shortfall years after mining ended (plant runs dry, as in the rule schedule)
  const leftBcm = minedBy(years.length);
  // checks as in the rule schedule: most benches a phase started in one year, smallest bench lag kept
  let maxSink = 0, minLag = Infinity;
  for (let p = 0; p < P; p++) {
    const cnt = new Map<number, number>();
    for (const w of uy[p]) if (w.start) cnt.set(w.start, (cnt.get(w.start) ?? 0) + 1);
    for (const n of cnt.values()) maxSink = Math.max(maxSink, n);
  }
  for (let p = 1; p < P; p++)
    for (let k = 0; k < units[p].length; k++) {
      const s = uy[p][k].start;
      if (!s) continue;
      // phase p-1's deepest finished bench at the end of the start year
      let deepest = Infinity;
      for (let k2 = 0; k2 < units[p - 1].length; k2++) if (cum[id[p - 1][k2]][s] >= 1 - 1e-6) deepest = units[p - 1][k2].e;
      const allDone = units[p - 1].every((_, k2) => cum[id[p - 1][k2]][s] >= 1 - 1e-6);
      if (!allDone && Number.isFinite(deepest)) minLag = Math.min(minLag, units[p][k].e - deepest);
    }
  const sched: ScheduleResult = {
    years, level: cap, cap, npv, shortfall, shortYears, phaseStart, phaseEnd, maxSink, minLag: Number.isFinite(minLag) ? minLag : NaN,
    mode: rule.mode, bcmCap: rule.bcmCap, coalRate: C, minStock: rule.minStock, maxStock: rule.maxStock, lowStockYears, belowTmmYears,
    peakStock, lastMiningYear, lifeTarget: rule.lifeTarget, lifeOk: rule.lifeOk, unitYears: uy, unitCum: units.map((us, p) => us.map((_, k) => cum[id[p][k]].slice(1))), times: { ms: t2 - t1 },
  };
  return {
    sched, status: sol.status, gap: sol.gap, objective: sol.objective * M, vars: 2 * flat.length * H + 4 * H, binaries: flat.length * H - fixedBins, passes, rows: nr, horizon: H,
    rule: { npv: rule.npv, shortfall: rule.shortfall, shortYears: rule.shortYears, lastMiningYear: rule.lastMiningYear },
    penalty: pen, margin, marginSpread: spread, times: { build: t1 - t0, solve: t2 - t1, total: performance.now() - t0 }, leftBcm,
  };
}
