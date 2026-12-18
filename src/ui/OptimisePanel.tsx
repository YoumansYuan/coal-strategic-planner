import { RunProgress } from './Progress';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Inputs } from '../core/types';
import type { PbRule } from '../core/pushbacks';
import { OPT_KEYS, SCHED_KEYS, SIP_KEYS } from '../core/inputs';
import type { SchedViz, SchedYear, ScheduleResult } from '../core/schedule';
import type { OptResult } from '../core/optimise';
import type { SchedRiskOne, SchedRiskResult } from '../core/schedRisk';
import { pct } from '../core/stochastic';
import type { PbSummary } from './PushbacksPanel';
import { Results, Sequence } from './SchedulePanel';
import type { LoadedSite } from './site';
import wasmGz from 'virtual:highs-wasm-gz';

/** The HiGHS .wasm bytes (gzipped in the page). */
async function highsWasm(): Promise<ArrayBuffer> {
  const bin = Uint8Array.from(atob(wasmGz), (c) => c.charCodeAt(0));
  return new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

type Msg = { type: string; [k: string]: unknown };
const n0 = (x: number) => Math.round(x).toLocaleString();
const n1 = (x: number, d = 1) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const Mx = (x: number, d = 1) => n1(x / 1e6, d);
const MODE: Record<string, string> = { coal: 'Meet the coal target', tmm: 'Constant TMM', life: 'Fixed life' };

/** Step 6: max-NPV schedule of the same phases, with the Schedule tab's mode and inputs, run on request (HiGHS MIP). */
export interface OptOut { res: OptResult; rule: ScheduleResult; viz: SchedViz; ruleViz: SchedViz; key: string }

export type SipOut = { none: string } | { res: OptResult; check: SchedRiskResult; viz: SchedViz; key: string; sipKey: string; solveMs: number };
export type RiskOut = { none: string } | { res: SchedRiskResult; key: string; uncKey: string };

/** Key of the inputs an optimiser run used (schedule + optimiser inputs, pushback rule, chosen plan). */
export function optKey(inp: Inputs, pb: PbSummary | null) {
  const rule = ((localStorage.getItem('csp.pbRule') as PbRule) || 'npv');
  const idx = pb ? pb.chosen[rule] : -1;
  return JSON.stringify([Object.fromEntries([...SCHED_KEYS, ...OPT_KEYS].map((k) => [k, inp[k]])), rule, pb?.plans[idx]?.npv]);
}

export function OptimisePanel({ out, risk, sip, uncRun, uncStale, pb, pbStale, inp, ask, subscribe, busy, site }: {
  out: OptOut | null; risk: RiskOut | null; sip: SipOut | null; uncRun: boolean; uncStale: boolean; pb: PbSummary | null; pbStale: boolean; inp: Inputs; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: string | null; site: LoadedSite;
}) {
  const rule = ((localStorage.getItem('csp.pbRule') as PbRule) || 'npv');
  const [none, setNone] = useState(false);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const keys = [...SCHED_KEYS, ...OPT_KEYS];
  const sched = Object.fromEntries(keys.map((k) => [k, inp[k]]));
  const idx = pb ? pb.chosen[rule] : -1;
  const key = optKey(inp, pb);
  useEffect(() => subscribe((m) => {
    if (m.type !== 'optimise' || m.seq !== seq.current) return;
    setNone(!!m.none);
  }), [subscribe]);
  const run = async () => {
    setLoading(true);
    try {
      const wasm = await highsWasm();
      seq.current++;
      ask({ type: 'optimise', plan: idx, sched, wasm, seq: seq.current, key });
    } finally { setLoading(false); }
  };
  if (!pb) return <div className="card"><h2>Schedule optimiser</h2><p className="muted">Run the pushbacks first (Pushbacks tab): the optimiser schedules their phases bench by bench.</p></div>;
  const plan = pb.plans[idx];
  const P = plan.phases.length;
  const stale = out && out.key !== key;
  const o = out?.res;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h2 style={{ margin: 0 }}>Schedule optimiser (max NPV)</h2>
          <span style={{ flex: 1 }} />
          {pbStale && <span className="muted">Inputs changed since the pushbacks were run</span>}
          {stale && <span style={{ color: 'var(--bad)' }}>Schedule inputs changed since this run: press Run again</span>}
          <button className="btn" onClick={run} disabled={!!busy || loading || idx < 0}>Run optimiser</button>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          Mines the same {P} phases ({rule === 'npv' ? 'Highest NPV' : 'Equal clean coal'} pushbacks, {plan.dirLabel}) with the Schedule tab's mode (<b>{MODE[inp.schedMode || 'coal']}</b>) and inputs:
          the same bench lag ({inp.schedLag}), sinking rate ({inp.schedSink} new benches per phase per year), BCM per year (at most the rule schedule's level or TMM), coal target and ramp-up, stockpile limits.
          Instead of the fixed rule (phase order, then pre-strip), a mixed-integer program (HiGHS) picks how much of each bench to mine each year for the highest NPV.
          Coal short of the target costs a penalty of {inp.optPenalty} × the coal margin per clean t (not in the NPV shown); years still short are flagged.
          It starts from the rule schedule and lets each bench move up to {inp.optWindow} year{inp.optWindow === 1 ? '' : 's'} earlier or later, again and again around each new answer, for at most {inp.optTime} s.
          Does not rerun by itself: press Run optimiser after changing inputs.
        </p>
        <RunProgress job="opt" />
      </div>
      {none && <div className="card muted">The LG pit was run again since these pushbacks: press Run pushbacks on the Pushbacks tab, then come back.</div>}
      {o && out && <Compare o={o} rule={out.rule} />}
      {o && out && <DcfChart rule={out.rule} opt={o.sched} />}
      {o && out && <PairBars title="TMM per year (Mbcm)" rule={out.rule} opt={o.sched} get={(y) => y.bcm} d={1} cap={o.sched.cap} />}
      {o && out && <PairBars title="Clean coal to the plant per year (Mt), target as a red step" rule={out.rule} opt={o.sched} get={(y) => y.cleanT} d={2} target />}
      {o && out && <Risk risk={risk} uncRun={uncRun} uncStale={uncStale} optStale={!!stale} busy={busy} run={() => ask({ type: 'schedRisk' })} />}
      {o && out && <Sip sip={sip} inp={inp} uncRun={uncRun} uncStale={uncStale} optStale={!!stale} busy={busy} P={P} site={site}
        run={() => ask({ type: 'sip', sip: Object.fromEntries(SIP_KEYS.map((k) => [k, inp[k]])), key: JSON.stringify(SIP_KEYS.map((k) => inp[k])) })} />}
      {o && out && <ShiftMap rule={out.ruleViz} opt={out.viz} />}
      {o && out && <div><h2 style={{ margin: '4px 0 8px' }}>Optimised schedule: mining sequence</h2><Sequence res={o.sched} viz={out.viz} P={P} site={site} /></div>}
      {o && out && (
        <details className="card">
          <summary style={{ cursor: 'pointer' }}><b>Full optimised schedule</b> <span className="muted">(same KPI table, charts and year table as the Schedule tab)</span></summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
            <Results res={o.sched} P={P} inp={inp} viz={null} site={site} />
          </div>
        </details>
      )}
    </div>
  );
}

function Compare({ o, rule }: { o: OptResult; rule: ScheduleResult }) {
  const q = o.sched;
  const n = Math.max(q.years.length, rule.years.length);
  const row = (label: string, a: string, b: string, note = '') => <tr><td>{label}</td><td style={{ textAlign: 'right' }}>{a}</td><td style={{ textAlign: 'right' }}><b>{b}</b></td><td className="muted note">{note}</td></tr>;
  const maxBcm = (s: ScheduleResult) => Math.max(...s.years.map((y) => y.bcm));
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Optimised vs rule schedule</h3>
      <table className="t" style={{ fontSize: 13 }}>
        <thead><tr><th></th><th>Rule schedule</th><th>Optimised</th><th></th></tr></thead>
        <tbody>
          {row('NPV, CAD M', n0(rule.npv / 1e6), n0(q.npv / 1e6), `${q.npv >= rule.npv ? '+' : ''}${n0((q.npv - rule.npv) / 1e6)} (${n1((100 * (q.npv - rule.npv)) / Math.abs(rule.npv), 2)}%)`)}
          {row('Coal short of the target, Mt clean', Mx(rule.shortfall, 2), Mx(q.shortfall, 2), `short years: rule ${rule.shortYears.join(', ') || 'none'}; optimised ${q.shortYears.join(', ') || 'none'}`)}
          {row('Mining ends in year', String(rule.lastMiningYear), String(q.lastMiningYear))}
          {row('Largest year TMM, Mbcm', Mx(maxBcm(rule)), Mx(maxBcm(q)), `TMM cap for both ${Mx(q.cap)} Mbcm/yr`)}
          {row('Largest stockpile, Mt clean', Mx(rule.peakStock, 2), Mx(q.peakStock, 2))}
        </tbody>
      </table>
      <p className="muted" style={{ fontSize: 13 }}>
        Solver: {o.status}{o.gap != null && Number.isFinite(o.gap) ? `, gap ${n1(o.gap * 100, 2)}% (of the last window)` : ''}; {o.passes.length} window pass{o.passes.length === 1 ? '' : 'es'} ({o.passes.map((p) => `${n0(p.objective / 1e6)} in ${n1(p.ms / 1000)} s`).join(' → ')}; objective = NPV before fixed cost minus penalties, CAD M);
        {' '}{o.binaries.toLocaleString()} free binaries of {(o.vars / 2).toLocaleString()}, {o.rows.toLocaleString()} rows, {o.horizon} years; {n1(o.times.total / 1000)} s.
        {o.leftBcm > 1 && <span style={{ color: 'var(--bad)' }}> {Mx(o.leftBcm)} Mbcm left unmined at the end of the horizon.</span>}
      </p>
      <details>
        <summary>Year by year, rule vs optimised</summary>
        <table className="t" style={{ fontSize: 12, marginTop: 8 }}>
          <thead><tr><th>Year</th><th>TMM Mbcm rule</th><th>TMM Mbcm opt</th><th>Clean coal Mt rule</th><th>Clean coal Mt opt</th><th>DCF rule</th><th>DCF opt</th></tr></thead>
          <tbody>{Array.from({ length: n }, (_, i) => {
            const a = rule.years[i], b = q.years[i];
            const f = (v: number | undefined, d = 1) => (v == null ? '–' : n1(v / 1e6, d));
            return <tr key={i}><td>{i + 1}</td><td>{f(a?.bcm)}</td><td>{f(b?.bcm)}</td><td>{f(a?.cleanT, 2)}</td><td>{f(b?.cleanT, 2)}</td><td>{f(a?.dcf, 0)}</td><td>{f(b?.dcf, 0)}</td></tr>;
          })}</tbody>
        </table>
      </details>
    </div>
  );
}

const srcName = (s: string) => (s === 'price' ? 'coal price paths' : s === 'both' ? 'seams + coal price' : 'seam realisations');

/** Risk check: the rule and optimised schedules (digging fixed) replayed on the Uncertainty tab's seam realisations. */
function Risk({ risk, uncRun, uncStale, optStale, busy, run }: { risk: RiskOut | null; uncRun: boolean; uncStale: boolean; optStale: boolean; busy: string | null; run: () => void }) {
  const r = risk && 'res' in risk ? risk.res : null;
  const [a, b] = r ? r.scheds : [];
  const P = (xs: number[], q: number) => pct(xs, q);
  const trio = (xs: number[], d = 0, sc = 1e6) => `${n1(P(xs, 10) / sc, d)} / ${n1(P(xs, 50) / sc, d)} / ${n1(P(xs, 90) / sc, d)}`;
  const shortHalf = (x: SchedRiskOne) => x.years.filter((y) => y.shortN * 2 >= r!.n).length;
  const hi = r ? Math.max(...r.scheds.flatMap((x) => x.years.map((y) => Math.max(y.p90, y.target, y.base)))) : 1;
  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <h3 style={{ margin: 0 }}>Risk check on the Uncertainty tab's realisations{r ? ` (${srcName(r.source)})` : ''}</h3>
        <span style={{ flex: 1 }} />
        {!uncRun && <span className="muted">Run the Uncertainty tab first: the check uses its realisations</span>}
        {uncRun && uncStale && <span style={{ color: 'var(--bad)' }}>Uncertainty inputs changed since its run: rerun it there first</span>}
        {r && optStale && <span style={{ color: 'var(--bad)' }}>Inputs changed: run the optimiser, then this check again</span>}
        <button className="btn" onClick={run} disabled={!!busy || !uncRun}>Run risk check</button>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        Both schedules keep their digging (what is mined each year is fixed); only the coal in the blocks (seam realisation) and / or the coal price of each year (price path) changes,
        one realisation at a time, as chosen on the Uncertainty tab (same σ, ranges, price inputs and seed). Each realisation goes through the same stockpile and plant (plant takes the year's target from the stockpile when it can).
        Shows how much each schedule's coal to the plant and NPV move with the geology and / or the price. A few seconds.
      </p>
      <RunProgress job="risk" />
      {risk && 'none' in risk && <p style={{ color: 'var(--bad)' }}>{risk.none}</p>}
      {r && a && b && <>
        <p style={{ fontSize: 14 }}>
          On the base model the optimised schedule adds <b>{n0((b.base.npv - a.base.npv) / 1e6)}</b> CAD M of NPV; on the {r.n} realisations the median gain is <b>{n0((P(b.npv, 50) - P(a.npv, 50)) / 1e6)}</b> CAD M.
          {' '}Coal short of the target (P50): rule <b>{n1(P(a.shortfall, 50) / 1e6, 1)}</b> Mt, optimised <b>{n1(P(b.shortfall, 50) / 1e6, 1)}</b> Mt.
          {' '}Years short in at least half of the realisations: rule <b>{shortHalf(a)}</b>, optimised <b>{shortHalf(b)}</b>
          {b.base.peakStock < a.base.peakStock * 0.5 && shortHalf(b) > shortHalf(a) ? ': the optimised schedule carries almost no stockpile, so a little less coal in a year goes straight to the plant (many years a little short), where the rule schedule\'s stockpile absorbs it and a few years are short by more.' : '.'}
        </p>
        <table className="t" style={{ fontSize: 13 }}>
          <thead><tr><th></th><th>Rule schedule</th><th>Optimised</th><th></th></tr></thead>
          <tbody>
            <tr><td>NPV on the base model, CAD M</td><td style={{ textAlign: 'right' }}>{n0(a.base.npv / 1e6)}</td><td style={{ textAlign: 'right' }}>{n0(b.base.npv / 1e6)}</td><td className="muted note">same as the tables above (check)</td></tr>
            <tr><td>NPV P10 / P50 / P90, CAD M</td><td style={{ textAlign: 'right' }}>{trio(a.npv)}</td><td style={{ textAlign: 'right' }}><b>{trio(b.npv)}</b></td><td className="muted note">P10 = 10% of the realisations are lower</td></tr>
            <tr><td>Clean coal mined, Mt (base; P10 / P50 / P90)</td><td style={{ textAlign: 'right' }}>{n1(a.base.minedClean / 1e6)}; {trio(a.minedClean, 1)}</td><td style={{ textAlign: 'right' }}>{n1(b.base.minedClean / 1e6)}; {trio(b.minedClean, 1)}</td><td className="muted note">same pit for both</td></tr>
            <tr><td>Coal short of the target, Mt clean (base; P10 / P50 / P90)</td><td style={{ textAlign: 'right' }}>{n1(a.base.shortfall / 1e6, 2)}; {trio(a.shortfall, 2)}</td><td style={{ textAlign: 'right' }}><b>{n1(b.base.shortfall / 1e6, 2)}; {trio(b.shortfall, 2)}</b></td><td className="muted note">while mining goes on</td></tr>
            <tr><td>Short years (base; P50)</td><td style={{ textAlign: 'right' }}>{a.base.shortYears}; {n0(P(a.shortYears, 50))}</td><td style={{ textAlign: 'right' }}>{b.base.shortYears}; {n0(P(b.shortYears, 50))}</td><td></td></tr>
            <tr><td>Largest stockpile, Mt clean (base; P90)</td><td style={{ textAlign: 'right' }}>{n1(a.base.peakStock / 1e6, 2)}; {n1(P(a.peakStock, 90) / 1e6, 2)}</td><td style={{ textAlign: 'right' }}>{n1(b.base.peakStock / 1e6, 2)}; {n1(P(b.peakStock, 90) / 1e6, 2)}</td><td className="muted note">no stockpile limit in the replay: extra coal waits there</td></tr>
          </tbody>
        </table>
        <RiskBand x={a} n={r.n} hi={hi} colour={RULE} />
        <RiskBand x={b} n={r.n} hi={hi} colour={OPT} />
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>{n1(r.ms / 1000)} s for {r.n} realisations. The σ values on the Uncertainty tab are assumptions until geology gives numbers.</p>
      </>}
    </div>
  );
}

/** Two-stage stochastic schedule: one digging plan for all the realisations, checked on as many new ones. */
function Sip({ sip, inp, uncRun, uncStale, optStale, busy, run, P, site }: { sip: SipOut | null; inp: Inputs; uncRun: boolean; uncStale: boolean; optStale: boolean; busy: string | null; run: () => void; P: number; site: LoadedSite }) {
  const r = sip && 'res' in sip ? sip : null;
  const c = r?.check;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const trio = (xs: number[], d = 0) => `${n1(pct(xs, 10) / 1e6, d)} / ${n1(pct(xs, 50) / 1e6, d)} / ${n1(pct(xs, 90) / 1e6, d)}`;
  const half = (x: SchedRiskOne) => x.years.filter((y) => y.shortN * 2 >= c!.n).length;
  const sipStale = r && r.sipKey !== JSON.stringify(SIP_KEYS.map((k) => inp[k]));
  const [ru, op, st] = c ? c.scheds : [];
  const hi = c ? Math.max(...c.scheds.flatMap((x) => x.years.map((y) => Math.max(y.p90, y.target, y.base)))) : 1;
  return (
    <div className="card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <h3 style={{ margin: 0 }}>Stochastic schedule (SIP)</h3>
        <span style={{ flex: 1 }} />
        {!uncRun && <span className="muted">Run the Uncertainty tab first: the SIP uses its realisations</span>}
        {uncRun && uncStale && <span style={{ color: 'var(--bad)' }}>Uncertainty inputs changed since its run: rerun it there first</span>}
        {r && (optStale || sipStale) && <span style={{ color: 'var(--bad)' }}>Inputs changed since this run: run again</span>}
        <button className="btn" onClick={run} disabled={!!busy || !uncRun}>Run stochastic schedule</button>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        One digging plan (what each bench mines each year) for <b>all</b> the Uncertainty tab's realisations at once: each realisation has its own stockpile, plant feed and shortfall,
        and the plan maximises the average NPV minus the average shortfall penalty ({inp.optPenalty} × coal margin per clean t{inp.sipRiskDisc > 0 ? `, divided by ${n1(1 + inp.sipRiskDisc, 2)}^year (geological risk discount)` : ''}).
        Same rules, TMM limit and time windows as the optimiser, starting from the rule schedule; at most {inp.sipTime} s (about 2 minutes on the real model at 40 m).
        With price paths, each realisation's coal is also sold at its own price of each year (the shortfall penalty stays at the base margin).
        To be fair, all three schedules are then checked on <b>as many new realisations</b> (same σ, ranges, price inputs and seed, not used by the SIP).
      </p>
      <RunProgress job="sip" />
      {sip && 'none' in sip && <p style={{ color: 'var(--bad)' }}>{sip.none}</p>}
      {r && c && ru && op && st && <>
        <p style={{ fontSize: 14 }}>
          Average NPV on {c.n} new realisations: rule <b>{n0(mean(ru.npv) / 1e6)}</b>, optimised <b>{n0(mean(op.npv) / 1e6)}</b>, stochastic <b>{n0(mean(st.npv) / 1e6)}</b> CAD M.
          {' '}The stochastic plan is worth <b>{n0((mean(st.npv) - mean(op.npv)) / 1e6)}</b> CAD M more than the optimised one (the course's VSS, estimated) and <b>{n0((mean(st.npv) - mean(ru.npv)) / 1e6)}</b> more than the rule schedule.
          {' '}Years short in at least half of the realisations: {half(ru)} / {half(op)} / {half(st)}.
        </p>
        <table className="t" style={{ fontSize: 13 }}>
          <thead><tr><th></th><th>Rule schedule</th><th>Optimised</th><th>Stochastic (SIP)</th><th></th></tr></thead>
          <tbody>
            <tr><td>NPV on the base model, CAD M</td>{[ru, op, st].map((x, i) => <td key={i} style={{ textAlign: 'right' }}>{n0(x.base.npv / 1e6)}</td>)}<td className="muted note">the seam model as loaded</td></tr>
            <tr><td>NPV average, new realisations, CAD M</td>{[ru, op, st].map((x, i) => <td key={i} style={{ textAlign: 'right' }}><b>{n0(mean(x.npv) / 1e6)}</b></td>)}<td className="muted note">what each plan is worth when the seams are uncertain</td></tr>
            <tr><td>NPV P10 / P50 / P90, CAD M</td>{[ru, op, st].map((x, i) => <td key={i} style={{ textAlign: 'right' }}>{trio(x.npv)}</td>)}<td></td></tr>
            <tr><td>Coal short of the target, Mt clean (base; P50)</td>{[ru, op, st].map((x, i) => <td key={i} style={{ textAlign: 'right' }}>{n1(x.base.shortfall / 1e6, 1)}; {n1(pct(x.shortfall, 50) / 1e6, 1)}</td>)}<td></td></tr>
            <tr><td>Years short in at least half of the realisations</td>{[ru, op, st].map((x, i) => <td key={i} style={{ textAlign: 'right' }}>{half(x)}</td>)}<td></td></tr>
            <tr><td>Largest stockpile, Mt clean (base; P90)</td>{[ru, op, st].map((x, i) => <td key={i} style={{ textAlign: 'right' }}>{n1(x.base.peakStock / 1e6, 2)}; {n1(pct(x.peakStock, 90) / 1e6, 2)}</td>)}<td className="muted note">the SIP keeps a buffer where coal is uncertain</td></tr>
          </tbody>
        </table>
        <RiskBand x={st} n={c.n} hi={hi} colour={SIPC} />
        <p className="muted" style={{ fontSize: 12 }}>
          Solver: {r.res.status}; {r.res.passes.length} window pass{r.res.passes.length === 1 ? '' : 'es'} ({r.res.passes.map((p) => `${n0(p.objective / 1e6)} in ${n1(p.ms / 1000)} s`).join(' → ')}; objective = average NPV before fixed cost minus average penalties, CAD M);
          {' '}{r.res.rows.toLocaleString()} rows, {r.res.vars.toLocaleString()} variables; {n1(r.solveMs / 1000)} s solve, {n1(c.ms / 1000)} s check. Realisations used: 1–{c.offset}; checked on {c.offset + 1}–{c.offset + c.n}. σ values are assumptions until geology gives numbers.
          {r.res.leftBcm > 1 && <span style={{ color: 'var(--bad)' }}> {Mx(r.res.leftBcm)} Mbcm left unmined at the end of the horizon.</span>}
        </p>
        <details>
          <summary style={{ cursor: 'pointer' }}><b>Stochastic schedule: mining sequence and full results</b></summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
            <Sequence res={r.res.sched} viz={r.viz} P={P} site={site} />
            <Results res={r.res.sched} P={P} inp={inp} viz={null} site={site} />
          </div>
        </details>
      </>}
    </div>
  );
}

/** Clean coal to the plant per year over the realisations: P10–P90 band, P50 line, base model dashed, target as a red step; row of short counts. */
export function RiskBand({ x, n, hi: hiV, colour }: { x: SchedRiskOne; n: number; hi: number; colour: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const ys = x.years, N = ys.length;
  const W = 1100, H = 230, L = 56, R = 12, T = 28, B = 46;
  const st = niceStep(hiV / 1e6), hi = Math.ceil(hiV / 1e6 / st) * st;
  const cw = (W - L - R) / Math.max(1, N);
  const X = (i: number) => L + i * cw + cw / 2;
  const Y = (v: number) => T + ((hi - v / 1e6) * (H - T - B)) / hi;
  const ticks: number[] = [];
  for (let v = 0; v <= hi + 1e-9; v += st) ticks.push(v);
  const band = ys.map((y, i) => `${i ? 'L' : 'M'}${X(i)},${Y(y.p90)}`).join('') + ys.slice().reverse().map((y, j) => `L${X(N - 1 - j)},${Y(y.p10)}`).join('') + 'Z';
  const line = (f: (y: (typeof ys)[number]) => number) => ys.map((y, i) => `${i ? 'L' : 'M'}${X(i)},${Y(f(y))}`).join('');
  const tgt = ys.map((y, i) => `${i ? 'L' : 'M'}${X(i) - cw / 2},${Y(y.target)}L${X(i) + cw / 2},${Y(y.target)}`).join('');
  const rowY = H - 20;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui', marginTop: 8 }} onMouseLeave={() => setHover(null)}>
      <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>{x.name}: clean coal to the plant per year (Mt)</text>
      <g transform={`translate(${W - R - 470}, 4)`}>
        <rect width={14} height={10} fill={colour} opacity={0.25} /><text x={18} y={9} fill="#444">P10–P90</text>
        <line x1={80} x2={96} y1={5} y2={5} stroke={colour} strokeWidth={2} /><text x={100} y={9} fill="#444">P50</text>
        <line x1={140} x2={156} y1={5} y2={5} stroke="#222" strokeDasharray="3 2" /><text x={160} y={9} fill="#444">base model</text>
        <line x1={240} x2={256} y1={5} y2={5} stroke="#c0392b" strokeWidth={1.5} /><text x={260} y={9} fill="#444">target</text>
        <text x={320} y={9} fill="#444">bottom row: short in k of {n}</text>
      </g>
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v * 1e6)} y2={Y(v * 1e6)} stroke={v === 0 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Y(v * 1e6) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
      <path d={band} fill={colour} opacity={0.25} />
      <path d={tgt} fill="none" stroke="#c0392b" strokeWidth={1.5} />
      <path d={line((y) => y.base)} fill="none" stroke="#222" strokeDasharray="3 2" strokeWidth={1.2} />
      <path d={line((y) => y.p50)} fill="none" stroke={colour} strokeWidth={2} />
      {ys.map((y, i) => <g key={i}>
        {i % Math.ceil(N / 30) === 0 && <text x={X(i)} y={rowY - 10} textAnchor="middle" fill="#666">{i + 1}</text>}
        <rect x={X(i) - cw / 2 + 1} y={rowY - 4} width={cw - 2} height={14} rx={2} fill={y.shortN ? '#c0392b' : '#eee'} opacity={y.shortN ? 0.15 + (0.85 * y.shortN) / n : 1} />
        {y.shortN > 0 && cw > 14 && <text x={X(i)} y={rowY + 7} textAnchor="middle" fontSize={9.5} fill={y.shortN * 2 >= n ? '#fff' : '#222'}>{y.shortN}</text>}
        <rect x={X(i) - cw / 2} y={T} width={cw} height={H - T - 6} fill="transparent" onMouseEnter={() => setHover(i)} />
      </g>)}
      {hover !== null && (() => {
        const y = ys[hover];
        const bx = Math.min(X(hover) + cw, W - R - 210);
        const lines = [`Year ${y.year}`, `target ${n1(y.target / 1e6, 2)}`, `base model ${n1(y.base / 1e6, 2)}`, `P10 / P50 / P90 ${n1(y.p10 / 1e6, 2)} / ${n1(y.p50 / 1e6, 2)} / ${n1(y.p90 / 1e6, 2)}`, `short in ${y.shortN} of ${n}`];
        return <g pointerEvents="none"><line x1={X(hover)} x2={X(hover)} y1={T} y2={H - B} stroke="#888" /><rect x={bx} y={T} width={204} height={16 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
          {lines.map((l, k) => <text key={k} x={bx + 8} y={T + 16 + k * 16} fill="#222" fontWeight={k ? 400 : 650}>{l}</text>)}</g>;
      })()}
    </svg>
  );
}

function niceStep(hi: number) {
  const raw = hi / 5, mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
}
const SIPC = '#7b3fa0';
const RULE = '#9a948a', OPT = '#1f6fb2', MORE = '#2e9d5b', LESS = '#e08a2e';

/** Where the NPV gain comes from: cumulative discounted cash flow of both schedules, and the yearly difference. */
function DcfChart({ rule, opt }: { rule: ScheduleResult; opt: ScheduleResult }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = Math.max(rule.years.length, opt.years.length);
  const cum = (s: ScheduleResult) => { let a = 0; return Array.from({ length: n }, (_, i) => (a += (s.years[i]?.dcf ?? 0) / 1e6)); };
  const cr = cum(rule), co = cum(opt);
  const diff = Array.from({ length: n }, (_, i) => ((opt.years[i]?.dcf ?? 0) - (rule.years[i]?.dcf ?? 0)) / 1e6);
  const W = 1100, H = 250, H2 = 150, L = 62, R = 12, T = 30, B = 26;
  const cw = (W - L - R) / Math.max(1, n);
  const X = (i: number) => L + (i + 0.5) * cw;
  const hi = Math.max(...cr, ...co, 1), lo = Math.min(0, ...cr, ...co);
  const st = niceStep(hi - lo), top = Math.ceil(hi / st) * st, bot = Math.floor(lo / st) * st;
  const Y = (v: number) => T + ((top - v) * (H - T - B)) / (top - bot);
  const dm = Math.max(1, ...diff.map(Math.abs)), ds = niceStep(2 * dm), dTop = Math.ceil(dm / ds) * ds;
  const Y2 = (v: number) => 24 + ((dTop - v) * (H2 - 24 - B)) / (2 * dTop);
  const ticks = (a: number, b: number, s2: number) => { const t: number[] = []; for (let v = a; v <= b + 1e-9; v += s2) t.push(v); return t; };
  const path = (c: number[]) => c.map((v, i) => `${i ? 'L' : 'M'}${X(i)},${Y(v)}`).join('');
  const tip = hover !== null && (
    <g pointerEvents="none">
      <rect x={Math.min(X(hover) + 8, W - R - 230)} y={T + 4} width={222} height={62} rx={4} fill="#fff" stroke="#ccc" />
      {[`Year ${hover + 1}`, `cumulative: rule ${n0(cr[hover])}, optimised ${n0(co[hover])}`, `this year: ${diff[hover] >= 0 ? '+' : ''}${n0(diff[hover])} CAD M (optimised − rule)`].map((l, k) =>
        <text key={k} x={Math.min(X(hover) + 16, W - R - 222)} y={T + 20 + k * 16} fill="#222" fontWeight={k ? 400 : 650}>{l}</text>)}
    </g>
  );
  return (
    <div className="card">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui' }} onMouseLeave={() => setHover(null)}>
        <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>Cumulative discounted cash flow (CAD M): where the NPV gain comes from</text>
        <g transform={`translate(${W - R - 230}, 6)`}><line x1={0} x2={18} y1={5} y2={5} stroke={RULE} strokeWidth={2} /><text x={22} y={9} fill="#444">Rule schedule</text>
          <line x1={110} x2={128} y1={5} y2={5} stroke={OPT} strokeWidth={2} /><text x={132} y={9} fill="#444">Optimised</text></g>
        {ticks(bot, top, st).map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v === 0 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
        <path d={path(cr)} fill="none" stroke={RULE} strokeWidth={2} />
        <path d={path(co)} fill="none" stroke={OPT} strokeWidth={2} />
        {Array.from({ length: n }, (_, i) => <g key={i}>
          {i % Math.ceil(n / 30) === 0 && <text x={X(i)} y={H - B + 14} textAnchor="middle" fill="#666">{i + 1}</text>}
          <rect x={L + i * cw} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />
        </g>)}
        {hover !== null && <line x1={X(hover)} x2={X(hover)} y1={T} y2={H - B} stroke="#bbb" />}
        {tip}
      </svg>
      <svg viewBox={`0 0 ${W} ${H2}`} style={{ width: '100%', font: '11px system-ui', marginTop: 4 }} onMouseLeave={() => setHover(null)}>
        <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>Discounted cash flow per year, optimised − rule (CAD M)</text>
        {ticks(-dTop, dTop, ds).map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y2(v)} y2={Y2(v)} stroke={Math.abs(v) < 1e-9 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Y2(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
        {diff.map((v, i) => {
          const bw = Math.max(2, Math.min(22, cw * 0.7));
          return <g key={i}>
            <rect x={X(i) - bw / 2} y={Math.min(Y2(0), Y2(v))} width={bw} height={Math.abs(Y2(v) - Y2(0))} rx={2} fill={v >= 0 ? OPT : '#c0392b'} opacity={hover === null || hover === i ? 1 : 0.7} />
            {i % Math.ceil(n / 30) === 0 && <text x={X(i)} y={H2 - B + 14} textAnchor="middle" fill="#666">{i + 1}</text>}
            <rect x={L + i * cw} y={20} width={cw} height={H2 - 20 - B} fill="transparent" onMouseEnter={() => setHover(i)} />
          </g>;
        })}
      </svg>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>Blue bars = years the optimised schedule earns more (discounted), red = less. Moving waste later and coal earlier raises the early years; the price is paid in later years, which are discounted more.</p>
    </div>
  );
}

/** One measure per year, rule (grey) and optimised (blue) side by side. */
export function PairBars({ title, rule, opt, get, d, cap, target, names = ['Rule schedule', 'Optimised'], h: H = 220 }: { title: string; rule: ScheduleResult; opt: ScheduleResult; get: (y: SchedYear) => number; d: number; cap?: number; target?: boolean; names?: [string, string]; h?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = Math.max(rule.years.length, opt.years.length);
  const a = Array.from({ length: n }, (_, i) => (rule.years[i] ? get(rule.years[i]) / 1e6 : 0));
  const b = Array.from({ length: n }, (_, i) => (opt.years[i] ? get(opt.years[i]) / 1e6 : 0));
  const tg = Array.from({ length: n }, (_, i) => (opt.years[i] ?? rule.years[i])?.target / 1e6);
  const W = 1100, L = 56, R = 12, T = 28, B = 26;
  const hiV = Math.max(...a, ...b, cap ? cap / 1e6 : 0, ...(target ? tg.filter(Number.isFinite) : []), 1e-6);
  const st = niceStep(hiV), hi = Math.ceil(hiV / st) * st;
  const cw = (W - L - R) / Math.max(1, n), bw = Math.max(1.5, Math.min(12, cw * 0.36));
  const X = (i: number) => L + i * cw;
  const Y = (v: number) => T + ((hi - v) * (H - T - B)) / hi;
  const ticks: number[] = [];
  for (let v = 0; v <= hi + 1e-9; v += st) ticks.push(v);
  return (
    <div className="card">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', font: '11px system-ui' }} onMouseLeave={() => setHover(null)}>
        <text x={L} y={14} fontWeight={650} fill="#222" fontSize={12.5}>{title}</text>
        <g transform={`translate(${W - R - 520}, 4)`}><rect width={10} height={10} rx={2} fill={RULE} /><text x={14} y={9} fill="#444">{names[0]}</text>
          <rect x={110} width={10} height={10} rx={2} fill={OPT} /><text x={124} y={9} fill="#444">{names[1]}</text>
          <rect x={210} width={10} height={10} rx={2} fill={MORE} /><text x={224} y={9} fill="#444">more than {names[0].toLowerCase()}</text>
          <rect x={380} width={10} height={10} rx={2} fill={LESS} /><text x={394} y={9} fill="#444">less than {names[0].toLowerCase()}</text></g>
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v === 0 ? '#999' : '#e6e2da'} /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
        {cap && <><line x1={L} x2={W - R} y1={Y(cap / 1e6)} y2={Y(cap / 1e6)} stroke="#333" strokeDasharray="4 3" /><text x={L + 4} y={Y(cap / 1e6) - 4} fill="#333">TMM cap for both {n1(cap / 1e6)}</text></>}
        {target && <path d={tg.map((v, i) => (Number.isFinite(v) ? `${i && Number.isFinite(tg[i - 1]) ? 'L' : 'M'}${X(i)},${Y(v)}L${X(i + 1)},${Y(v)}` : '')).join('')} fill="none" stroke="#c0392b" strokeWidth={1.5} />}
        {a.map((_, i) => {
          const x = X(i) + cw / 2;
          return <g key={i} opacity={hover === null || hover === i ? 1 : 0.75}>
            <rect x={x - bw - 0.5} y={Y(a[i])} width={bw} height={Y(0) - Y(a[i])} fill={RULE} />
            <rect x={x + 0.5} y={Y(b[i])} width={bw} height={Y(0) - Y(b[i])} fill={OPT} />
            {b[i] > a[i] + 1e-6 && <rect x={x + 0.5} y={Y(b[i])} width={bw} height={Y(a[i]) - Y(b[i])} fill={MORE} />}
            {a[i] > b[i] + 1e-6 && <rect x={x - bw - 0.5} y={Y(a[i])} width={bw} height={Y(b[i]) - Y(a[i])} fill={LESS} />}
            {i % Math.ceil(n / 30) === 0 && <text x={x} y={H - B + 14} textAnchor="middle" fill="#666">{i + 1}</text>}
            <rect x={X(i)} y={T} width={cw} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />
          </g>;
        })}
        {hover !== null && (() => {
          const bx = Math.min(X(hover) + cw + 6, W - R - 190);
          const lines = [`Year ${hover + 1}`, `${names[0]} ${n1(a[hover], d)}, ${names[1]} ${n1(b[hover], d)}`, `difference ${b[hover] - a[hover] >= 0 ? '+' : '−'}${n1(Math.abs(b[hover] - a[hover]), d)}`, ...(target && Number.isFinite(tg[hover]) ? [`target ${n1(tg[hover], d)}`] : [])];
          return <g pointerEvents="none"><rect x={bx} y={T} width={184} height={16 * lines.length + 8} rx={4} fill="#fff" stroke="#ccc" />
            {lines.map((l, k) => <text key={k} x={bx + 8} y={T + 16 + k * 16} fill="#222" fontWeight={k ? 400 : 650}>{l}</text>)}</g>;
        })()}
      </svg>
    </div>
  );
}

/** Plan: how many years earlier (blue) or later (red) the optimiser mines each column than the rule schedule. */
function ShiftMap({ rule, opt }: { rule: SchedViz; opt: SchedViz }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const same = rule.nx === opt.nx && rule.ny === opt.ny && rule.start.length === opt.start.length && rule.start[rule.start.length - 1] === opt.start[opt.start.length - 1];
  // average mining year of the column's benches (middle of each bench's first and last year)
  const data = useMemo(() => {
    const N = opt.nx * opt.ny, ry = new Float32Array(N).fill(NaN), oy = new Float32Array(N).fill(NaN);
    if (!same) return { ry, oy, maxAbs: 1 };
    let maxAbs = 1;
    for (let c = 0; c < N; c++) {
      const a = opt.start[c], b = opt.start[c + 1];
      if (a === b) continue;
      let sr = 0, so = 0;
      for (let k = a; k < b; k++) { sr += (rule.y1[k] + rule.y2[k]) / 2; so += (opt.y1[k] + opt.y2[k]) / 2; }
      ry[c] = sr / (b - a); oy[c] = so / (b - a);
      maxAbs = Math.max(maxAbs, Math.abs(oy[c] - ry[c]));
    }
    return { ry, oy, maxAbs: Math.min(5, Math.ceil(maxAbs)) };
  }, [rule, opt, same]);
  const s = Math.min(760 / Math.max(1, opt.nx), 560 / Math.max(1, opt.ny)), CW = Math.round(opt.nx * s), CH = Math.round(opt.ny * s);
  const col = (dv: number) => {
    // diverging: blue = earlier, red = later, light grey = within a quarter year
    if (Math.abs(dv) < 0.25) return [232, 229, 222];
    const t = Math.min(1, Math.abs(dv) / data.maxAbs);
    const end = dv < 0 ? [33, 102, 172] : [178, 24, 43];
    const st = dv < 0 ? [209, 229, 240] : [253, 219, 199];
    return st.map((v, k) => Math.round(v + (end[k] - v) * t));
  };
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx || !same) return;
    const img = ctx.createImageData(opt.nx, opt.ny);
    for (let j = 0; j < opt.ny; j++)
      for (let i = 0; i < opt.nx; i++) {
        const c = j * opt.nx + i;
        const px = Number.isFinite(data.oy[c]) ? col(data.oy[c] - data.ry[c]) : [250, 249, 246];
        img.data.set([px[0], px[1], px[2], 255], ((opt.ny - 1 - j) * opt.nx + i) * 4);
      }
    const off = new OffscreenCanvas(opt.nx, opt.ny);
    off.getContext('2d')!.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, CW, CH);
    ctx.drawImage(off, 0, 0, CW, CH);
  }, [data, CW, CH, same]); // eslint-disable-line react-hooks/exhaustive-deps
  let earlier = 0, later = 0, cols = 0;
  for (let c = 0; c < data.oy.length; c++) if (Number.isFinite(data.oy[c])) { cols++; const dv = data.oy[c] - data.ry[c]; if (dv <= -0.25) earlier++; else if (dv >= 0.25) later++; }
  if (!same) return <div className="card muted">The two schedules do not cover the same columns; no shift map.</div>;
  const steps = [-data.maxAbs, -data.maxAbs / 2, 0, data.maxAbs / 2, data.maxAbs];
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>What the optimiser moved: earlier or later than the rule schedule</h3>
      <p className="muted" style={{ marginTop: 0 }}>
        Each {n0(opt.dx)} m column coloured by the change in the average year its benches are mined (optimised − rule). Blue = mined earlier, red = later, light grey = within a quarter year.
        {' '}{earlier.toLocaleString()} of {cols.toLocaleString()} columns earlier, {later.toLocaleString()} later.
      </p>
      <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
        <div style={{ position: 'relative' }}>
          <canvas ref={ref} width={CW} height={CH} style={{ width: CW, height: CH, border: '1px solid var(--line)' }}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const i = Math.floor((e.clientX - r.left) / s), j = opt.ny - 1 - Math.floor((e.clientY - r.top) / s);
              const c = j * opt.nx + i;
              if (i < 0 || j < 0 || i >= opt.nx || j >= opt.ny || !Number.isFinite(data.oy[c])) { setTip(null); return; }
              const dv = data.oy[c] - data.ry[c];
              setTip({ x: e.clientX - r.left, y: e.clientY - r.top, text: `average mining year: rule ${n1(data.ry[c])}, optimised ${n1(data.oy[c])} (${dv >= 0 ? '+' : ''}${n1(dv)} years)` });
            }}
            onMouseLeave={() => setTip(null)} />
          {tip && <div className="map-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
          <div style={{ fontSize: 11, color: '#666', marginTop: 4 }}>N up</div>
        </div>
        <div style={{ fontSize: 12 }}>
          <b>Years, optimised − rule</b>
          {steps.map((v) => <div key={v} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
            <i style={{ display: 'inline-block', width: 14, height: 14, borderRadius: 2, background: `rgb(${col(v === 0 ? 0 : v).join(',')})`, border: '1px solid #ddd' }} />
            {v === 0 ? 'no change (±0.25)' : `${v > 0 ? '+' : '−'}${n1(Math.abs(v))}${Math.abs(v) === data.maxAbs ? ' or more' : ''} (${v < 0 ? 'earlier' : 'later'})`}
          </div>)}
        </div>
      </div>
    </div>
  );
}
