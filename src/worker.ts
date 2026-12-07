/// <reference lib="webworker" />
import { runPipeline } from './core/pipeline';
import { riskAnalysis } from './core/stochastic';
import type { Deposit, Settings } from './core/types';
import type { RunResult } from './core/pipeline';

let last: { dep: Deposit; st: Settings; res: RunResult } | null = null;

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as { type: 'run'; dep: Deposit; st: Settings } | { type: 'risk'; st: Settings };
  const progress = (text: string) => self.postMessage({ type: 'progress', text });
  try {
    if (msg.type === 'run') {
      const res = runPipeline(msg.dep, msg.st, progress);
      last = { dep: msg.dep, st: msg.st, res };
      self.postMessage({ type: 'result', res });
    } else if (msg.type === 'risk') {
      if (!last) throw new Error('Run the base case first.');
      const risk = riskAnalysis(last.dep, { ...last.st, ...pickRisk(msg.st) }, last.res, progress);
      self.postMessage({ type: 'risk', risk });
    }
  } catch (err) {
    self.postMessage({ type: 'error', text: err instanceof Error ? err.message : String(err) });
  }
};

function pickRisk(st: Settings): Partial<Settings> {
  const { nReal, seed, sigmaHW, sigmaThickPct, sigmaQuality, correlationRange, priceModel, priceKappa, priceSigma } = st;
  return { nReal, seed, sigmaHW, sigmaThickPct, sigmaQuality, correlationRange, priceModel, priceKappa, priceSigma };
}
