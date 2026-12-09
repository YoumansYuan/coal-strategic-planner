/// <reference lib="webworker" />
import { runPipeline } from './core/pipeline';
import { riskAnalysis } from './core/stochastic';
import { runStochastic } from './core/stochasticOpt';
import { cashFlow, toYears, yearFlags } from './core/economics';
import { wastePlan } from './core/dump';
import type { Deposit, Settings } from './core/types';
import type { RunResult } from './core/pipeline';

let last: { dep: Deposit; st: Settings; res: RunResult } | null = null;

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as { type: 'run'; dep: Deposit; st: Settings } | { type: 'risk' | 'stochastic'; st: Settings };
  const progress = (text: string) => self.postMessage({ type: 'progress', text });
  try {
    if (msg.type === 'run') {
      const res = runPipeline(msg.dep, msg.st, progress);
      last = { dep: msg.dep, st: res.runSt, res };
      self.postMessage({ type: 'result', res });
    } else if (msg.type === 'risk') {
      if (!last) throw new Error('Run the base case first.');
      const risk = riskAnalysis(last.dep, { ...last.st, ...pickRisk(msg.st) }, last.res, progress);
      self.postMessage({ type: 'risk', risk });
    } else if (msg.type === 'stochastic') {
      if (!last) throw new Error('Run the base case first.');
      const st = { ...last.st, ...pickRisk(msg.st), ...pickSa(msg.st) };
      const run = runStochastic(last.dep, st, last.res, progress);
      // the stochastic plan as a full result, so the Plan tab can show it with the same charts and tables
      const { years, summary } = cashFlow(toYears(run.plan.periods), last.st);
      const waste = wastePlan(last.dep, last.res.bm, run.plan.periodOf, last.res.phases.phaseOf, years, last.st);
      const flags = [...run.plan.flags, ...yearFlags(years, last.st, Math.ceil(run.plan.minedPeriods / 12)), ...waste.flags];
      const view: RunResult = { ...last.res, plan: run.plan, periods: run.plan.periods, years, summary, waste, flags, timings: { ...last.res.timings, ...run.timings } };
      self.postMessage({ type: 'stochastic', stoch: { ...run, view } });
    }
  } catch (err) {
    self.postMessage({ type: 'error', text: err instanceof Error ? err.message : String(err) });
  }
};

function pickRisk(st: Settings): Partial<Settings> {
  const { nReal, seed, sigmaHW, sigmaThickPct, sigmaQuality, correlationRange, priceModel, priceKappa, priceSigma } = st;
  return { nReal, seed, sigmaHW, sigmaThickPct, sigmaQuality, correlationRange, priceModel, priceKappa, priceSigma };
}

function pickSa(st: Settings): Partial<Settings> {
  const { panelSize, targetPriority, geoDiscount, saIterations } = st;
  return { panelSize, targetPriority, geoDiscount, saIterations };
}
