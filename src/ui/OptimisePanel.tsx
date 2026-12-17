import { useEffect, useRef, useState } from 'react';
import type { Inputs } from '../core/types';
import type { PbRule } from '../core/pushbacks';
import { OPT_KEYS, SCHED_KEYS } from '../core/inputs';
import type { SchedViz, ScheduleResult } from '../core/schedule';
import type { OptResult } from '../core/optimise';
import type { PbSummary } from './PushbacksPanel';
import { Results } from './SchedulePanel';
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
export function OptimisePanel({ pb, pbStale, inp, ask, subscribe, busy, site }: {
  pb: PbSummary | null; pbStale: boolean; inp: Inputs; ask: (m: object) => void; subscribe: (fn: (m: Msg) => void) => () => void; busy: string | null; site: LoadedSite;
}) {
  const rule = ((localStorage.getItem('csp.pbRule') as PbRule) || 'npv');
  const [out, setOut] = useState<{ res: OptResult; rule: ScheduleResult; viz: SchedViz; key: string } | null>(null);
  const [none, setNone] = useState(false);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const keys = [...SCHED_KEYS, ...OPT_KEYS];
  const sched = Object.fromEntries(keys.map((k) => [k, inp[k]]));
  const idx = pb ? pb.chosen[rule] : -1;
  const key = JSON.stringify([sched, rule, pb?.plans[idx]?.npv]);
  useEffect(() => subscribe((m) => {
    if (m.type !== 'optimise' || m.seq !== seq.current) return;
    if (m.none) { setNone(true); setOut(null); } else { setNone(false); setOut({ res: m.res as OptResult, rule: m.rule as ScheduleResult, viz: m.viz as SchedViz, key: m.key as string }); }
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
      </div>
      {none && <div className="card muted">The LG pit was run again since these pushbacks: press Run pushbacks on the Pushbacks tab, then come back.</div>}
      {o && out && <Compare o={o} rule={out.rule} />}
      {o && out && <Results res={o.sched} P={P} inp={inp} viz={out.viz} site={site} />}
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
          {row('Largest year, Mbcm', Mx(maxBcm(rule)), Mx(maxBcm(q)), `BCM cap for both ${Mx(q.cap)} Mbcm/yr`)}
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
        <table className="t" style={{ fontSize: 12 }}>
          <thead><tr><th>Year</th><th>Mbcm rule</th><th>Mbcm opt</th><th>Mt clean rule</th><th>Mt clean opt</th><th>DCF rule</th><th>DCF opt</th></tr></thead>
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
