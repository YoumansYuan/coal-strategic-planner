import type { BlockModel, Deposit, EconomicSummary, Settings, YearRecord, PeriodRecord } from './types';
import { blockEconomics, buildBlockModel } from './blockModel';
import { nestedShells, type ShellSet } from './pitShells';
import { designPhases, type PhaseDesign } from './phases';
import { computeContent, type BlockContent } from './content';
import { sequenceMine, type MinePlan } from './schedule';
import { cashFlow, toYears, yearFlags } from './economics';

export interface RunResult {
  bm: BlockModel;
  shells: ShellSet;
  phases: PhaseDesign;
  content: BlockContent;
  plan: MinePlan;
  periods: PeriodRecord[];
  years: YearRecord[];
  summary: EconomicSummary;
  flags: string[];
  timings: Record<string, number>;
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
  const phases = designPhases(bm, ec, shells, st);
  lap('phases');
  progress?.('Scheduling');
  const content = computeContent(dep, bm, st);
  const plan = sequenceMine(bm, content, phases.phaseOf, phases.cuts.length, st);
  lap('schedule');
  const { years, summary } = cashFlow(toYears(plan.periods), st);
  const lastMiningYear = Math.ceil(plan.minedPeriods / 12);
  const flags = [...plan.flags, ...yearFlags(years, st, lastMiningYear)];
  lap('economics');
  return { bm, shells, phases, content, plan, periods: plan.periods, years, summary, flags, timings };
}
