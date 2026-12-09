import type { BlockModel, Deposit, EconomicSummary, Settings, YearRecord, PeriodRecord } from './types';
import { blockEconomics, buildBlockModel } from './blockModel';
import { nestedShells, type ShellSet } from './pitShells';
import { designPhases, stripPhases, type PhaseDesign } from './phases';
import { computeContent, type BlockContent } from './content';
import { sequenceMine, type MinePlan } from './schedule';
import { cashFlow, toYears, yearFlags } from './economics';
import { wastePlan, type WastePlan } from './dump';

export interface RunResult {
  bm: BlockModel;
  shells: ShellSet;
  phases: PhaseDesign;
  content: BlockContent;
  plan: MinePlan;
  periods: PeriodRecord[];
  years: YearRecord[];
  summary: EconomicSummary;
  waste?: WastePlan;
  /** strips mode: every advance direction tried */
  stripTrials: { azimuth: number; npv: number; overflow: number; inpitPct: number }[];
  /** settings the plan was made with (strips mode sets the advance azimuth) */
  runSt: Settings;
  flags: string[];
  timings: Record<string, number>;
}

/** Cash flow with the waste dumping plan; waste haulage by distance is added to each year's mining cost. */
export function withWaste(dep: Deposit, bm: BlockModel, plan: MinePlan, phaseOf: Int16Array, st: Settings) {
  const yrs = toYears(plan.periods);
  if (!st.wasteModule) return { ...cashFlow(yrs, st), waste: undefined };
  const waste = wastePlan(dep, bm, plan.periodOf, phaseOf, yrs as YearRecord[], st);
  yrs.forEach((y, i) => { y.miningCost += waste.years[i]?.haulCost ?? 0; });
  const { years, summary } = cashFlow(yrs, st);
  return { years, summary, waste };
}

export function runPipeline(dep: Deposit, st: Settings, progress?: (msg: string) => void): RunResult {
  const timings: Record<string, number> = {};
  let t = performance.now();
  const lap = (name: string) => {
    const now = performance.now();
    timings[name] = now - t;
    t = now;
  };
  progress?.('Building block model');
  const bm = buildBlockModel(dep, st);
  const ec = blockEconomics(dep, bm, st);
  lap('blockModel');
  const shells = nestedShells(bm, ec, st, progress);
  lap('shells');
  progress?.('Designing phases');
  const shellPhases = designPhases(bm, ec, shells, st);
  lap('phases');
  const content = computeContent(dep, bm, st);
  const evaluate = (phases: PhaseDesign, s: Settings) => {
    const plan = sequenceMine(bm, content, phases.phaseOf, phases.cuts.length, s);
    const { years, summary, waste } = withWaste(dep, bm, plan, phases.phaseOf, s);
    return { phases, plan, years, summary, waste, st: s };
  };
  let best: ReturnType<typeof evaluate>;
  const tried: { azimuth: number; npv: number; overflow: number; inpitPct: number }[] = [];
  if (st.phaseMode === 'strips') {
    const azs = st.stripAzimuth >= 0 ? [st.stripAzimuth] : [0, 45, 90, 135, 180, 225, 270, 315];
    let bestScore = -Infinity;
    best = null as unknown as ReturnType<typeof evaluate>;
    for (const az of azs) {
      progress?.(`Scheduling strips advancing to ${az}°`);
      const ph = { ...stripPhases(bm, ec, shellPhases.phaseOf, st, az, st.stripCount), pitByPit: shellPhases.pitByPit };
      const r = evaluate(ph, { ...st, advanceAzimuth: az });
      const overflow = r.waste ? r.waste.years.reduce((a, y) => a + y.overflow, 0) : 0;
      tried.push({ azimuth: az, npv: r.summary.npv, overflow, inpitPct: r.waste?.inpitPct ?? NaN });
      // least waste with no room first (1 Mm3 steps), then NPV
      const score = -Math.round(overflow / 1e6) * 1e12 + r.summary.npv;
      if (score > bestScore) { bestScore = score; best = r; }
    }
  } else {
    progress?.('Scheduling');
    best = evaluate(shellPhases, st);
  }
  lap('schedule');
  const { phases, plan, years, summary, waste } = best;
  const lastMiningYear = Math.ceil(plan.minedPeriods / 12);
  const flags = [...plan.flags, ...yearFlags(years, st, lastMiningYear), ...(waste?.flags ?? [])];
  lap('economics');
  return { bm, shells, phases, content, plan, periods: plan.periods, years, summary, waste, flags, timings, stripTrials: tried, runSt: best.st };
}
