import type { EconomicSummary, PeriodRecord, Settings, YearRecord } from './types';

/** Sum monthly records into years. Group quality is the clean-tonne-weighted average. */
export function toYears(periods: PeriodRecord[]): Omit<YearRecord, 'cashFlow' | 'dcf' | 'tax' | 'capex'>[] {
  const out: Omit<YearRecord, 'cashFlow' | 'dcf' | 'tax' | 'capex'>[] = [];
  for (const p of periods) {
    let y = out[p.year - 1];
    if (!y) {
      for (let q = out.length; q < p.year; q++)
        out.push({
          year: q + 1,
          bcm: 0,
          wasteBcm: 0,
          romMined: 0,
          romFed: 0,
          clean: 0,
          stockpile: 0,
          quality: {},
          cleanByGroup: {},
          revenue: 0,
          miningCost: 0,
          processingCost: 0,
          rehandleCost: 0,
          phaseBcm: p.phaseBcm.map(() => 0),
          sr: 0,
        });
      y = out[p.year - 1];
    }
    y.bcm += p.bcm;
    y.wasteBcm += p.wasteBcm;
    y.romMined += p.romMined;
    y.romFed += p.romFed;
    y.clean += p.clean;
    y.stockpile = p.stockpile;
    y.revenue += p.revenue;
    y.miningCost += p.miningCost;
    y.processingCost += p.processingCost;
    y.rehandleCost += p.rehandleCost;
    p.phaseBcm.forEach((v, i) => (y!.phaseBcm[i] = (y!.phaseBcm[i] ?? 0) + v));
    for (const [g, cl] of Object.entries(p.cleanByGroup)) {
      const prev = y.cleanByGroup[g] ?? 0;
      y.cleanByGroup[g] = prev + cl;
      const qy = (y.quality[g] = y.quality[g] ?? {});
      for (const [q, v] of Object.entries(p.quality[g] ?? {})) {
        if (!Number.isFinite(v) || cl <= 0) continue;
        // running weighted mean
        const old = qy[q];
        qy[q] = old === undefined || !Number.isFinite(old) || prev <= 0 ? v : (old * prev + v * cl) / (prev + cl);
      }
    }
  }
  for (const y of out) y.sr = y.romMined > 0 ? y.wasteBcm / y.romMined : 0;
  return out;
}

/**
 * After-tax cash flow per year (end-of-year convention):
 *   operating margin = revenue - mining - processing - rehandle - fixed site cost (years with activity)
 *   taxable income   = operating margin - depreciation - sustaining capex, depreciation = initial capex straight-line over the life
 *   tax              = max(0, taxable) x tax rate
 *   cash flow        = operating margin - sustaining capex - tax (- closure cost in the last year)
 *   NPV = -capex0 + sum CF_t / (1 + r)^t
 */
export function cashFlow(
  yearsIn: Omit<YearRecord, 'cashFlow' | 'dcf' | 'tax' | 'capex'>[],
  st: Settings,
): { years: YearRecord[]; summary: EconomicSummary } {
  const life = yearsIn.length;
  const dep = life > 0 ? (st.capexInitial * 1e6) / life : 0;
  const r = st.discountRate;
  const years: YearRecord[] = yearsIn.map((y, i) => {
    const t = i + 1;
    const active = y.bcm > 0 || y.romFed > 1000;
    const margin = y.revenue - y.miningCost - y.processingCost - y.rehandleCost - (active ? st.fixedCost * 1e6 : 0);
    const capex = st.sustainingCapex * 1e6 + (t === life ? st.closureCost * 1e6 : 0);
    const taxable = margin - dep - capex;
    const tax = Math.max(0, taxable) * st.taxRate;
    const cf = margin - capex - tax;
    return { ...y, capex, tax, cashFlow: cf, dcf: cf / Math.pow(1 + r, t) };
  });
  const flows = [-st.capexInitial * 1e6, ...years.map((y) => y.cashFlow)];
  const npv = flows.reduce((a, cf, t) => a + cf / Math.pow(1 + r, t), 0);
  let cum = 0;
  let payback: number | null = null;
  for (let t = 0; t < flows.length; t++) {
    const prev = cum;
    cum += flows[t];
    if (payback === null && cum >= 0 && t > 0) payback = t - 1 + (flows[t] > 0 ? -prev / flows[t] : 0);
  }
  return {
    years,
    summary: {
      npv,
      irr: irr(flows),
      paybackYears: payback,
      totalClean: years.reduce((a, y) => a + y.clean, 0),
      totalRom: years.reduce((a, y) => a + y.romFed, 0),
      totalBcm: years.reduce((a, y) => a + y.bcm, 0),
      lifeYears: life,
    },
  };
}

/** IRR by bisection: the rate where NPV = 0. Null if there is no sign change. */
export function irr(flows: number[]): number | null {
  const f = (r: number) => flows.reduce((a, cf, t) => a + cf / Math.pow(1 + r, t), 0);
  let lo = -0.99;
  let hi = 10;
  let flo = f(lo);
  const fhi = f(hi);
  if (!Number.isFinite(flo) || flo * fhi > 0) return null;
  for (let it = 0; it < 200; it++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (flo * fm <= 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}

/** Yearly flags: coal shortfall, BCM outside range, blend outside tolerance, plant over capacity. */
export function yearFlags(years: YearRecord[], st: Settings, lastMiningYear: number): string[] {
  const flags: string[] = [];
  const target = st.coalTarget * 1e6;
  for (const y of years) {
    if (y.year > lastMiningYear) continue;
    const units = st.targetBasis === 'clean' ? y.clean : y.romFed;
    if (y.year < lastMiningYear && units < 0.98 * target)
      flags.push(`Year ${y.year}: coal ${(units / 1e6).toFixed(2)} Mt is below the ${st.coalTarget} Mt target (BCM cap or phase lag).`);
    const mv = st.limitBasis === 'waste' ? y.wasteBcm : y.bcm;
    if (y.year < lastMiningYear && st.bcmMin > 0 && mv < 0.98 * st.bcmMin * 1e6)
      flags.push(`Year ${y.year}: ${(mv / 1e6).toFixed(1)} Mbcm ${st.limitBasis === 'waste' ? 'waste' : 'total'} is below the ${st.bcmMin} Mbcm minimum (not enough working faces).`);
    for (const b of st.blend) {
      const v = y.quality[b.group]?.[b.quality];
      if (v === undefined || !Number.isFinite(v)) continue;
      if (Math.abs(v - b.target) > b.tolerance + 1e-9)
        flags.push(`Year ${y.year}: ${b.group} ${b.quality} = ${v.toFixed(2)}, outside ${b.target} ± ${b.tolerance}.`);
    }
  }
  return flags;
}
