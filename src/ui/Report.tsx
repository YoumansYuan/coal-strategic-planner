import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { Grid, Inputs } from '../core/types';
import type { PitStats } from '../core/lg';
import type { ScheduleResult, SchedViz } from '../core/schedule';
import type { UncResult } from '../core/stochastic';
import { pct } from '../core/stochastic';
import { INPUT_GROUPS, groupUsed } from '../core/inputs';
import type { PbRule } from '../core/pushbacks';
import { shellColor, type AutoSummary, type LgSummary } from './PitPanel';
import type { ShellSummary } from './ShellsPanel';
import type { PbSummary } from './PushbacksPanel';
import { PairBars, RiskBand, type OptOut, type RiskOut, type SipOut } from './OptimisePanel';
const srcWord = (s?: string) => (s === 'price' ? 'coal price paths' : s === 'both' ? 'realisations (seams + coal price)' : 'seam realisations');

/**
 * Printable report (tabloid, 17 × 11 in, landscape): what each step did to the pit, against the design pit shell.
 * Built in the browser from the results the tabs already hold plus `ReportData` from the worker; nothing leaves the page.
 */

export type Bench = { u: Float32Array; z: Float32Array } | null;
export interface RepSection {
  axis: 'ew' | 'ns'; index: number; n: number; dx: number; zBase: number; bh: number;
  topo: Float32Array; design: Float32Array; lg: Float32Array; sh: Float32Array | null; pb: Float32Array | null;
  lgBench: Bench; shBench: Bench; pbBench: Bench;
  blocks: { q: Int16Array; k: Int16Array; ph: Uint8Array } | null;
}
export interface ReportData {
  ew: RepSection; ns: RepSection; shellRf: number | null;
  cmp: { rows: { pit: PitStats; design: PitStats | null; both: PitStats; finalOnly: PitStats; designOnly: PitStats; surface: PitStats }; area: { both: number; finalOnly: number; designOnly: number }; rf: number } | null;
  sched: ScheduleResult | null;
  viz: SchedViz | null;
  haveAuto: boolean;
}

export interface ReportInput {
  siteName: string; inp: Inputs;
  res: LgSummary | null; auto: AutoSummary | null; sh: ShellSummary | null; unc: UncResult | null; pb: PbSummary | null;
  opt: OptOut | null; risk: RiskOut | null; sip: SipOut | null; data: ReportData | null;
}

export interface StepStatus { name: string; tab: string; state: 'ok' | 'missing' | 'stale'; note: string }

const n0 = (x: number) => (Number.isFinite(x) ? (Math.round(x) || 0).toLocaleString() : '–');
const n1 = (x: number, d = 1) => (Number.isFinite(x) ? (Math.abs(x) < 0.5 * 10 ** -d ? 0 : x).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const Mx = (x: number, d = 1) => n1(x / 1e6, d);
const sgn = (x: number, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? '+' : '−'}${n1(Math.abs(x), d)}` : '–');
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const wpt = (s: PitStats) => (s.cleanT > 0 ? s.wasteBcm / s.cleanT : NaN);
const RULEC = '#9a948a', DESIGN = '#d35400', LGC = '#1f6fb2', FIN = '#7b3fa0', TOPO = '#6b5b45', BOTH = '#c8bfae';
const FOOT = 'Coal Strategic Planner · confidential: contains site data';

export function ReportView({ r, onClose }: { r: ReportInput; onClose: () => void }) {
  const date = new Date().toISOString().slice(0, 10);
  const pages = [
    <Summary key="s" r={r} date={date} />,
    <LgPage key="lg" r={r} />,
    <ShellsPage key="sh" r={r} />,
    <FinalPage key="fin" r={r} />,
    <UncPage key="u" r={r} />,
    <PbPage key="pb" r={r} />,
    <SchedPage key="sc" r={r} />,
    <OptPage key="o" r={r} />,
    <RiskPage key="rk" r={r} />,
    <InputsPage key="i" r={r} />,
  ];
  return createPortal(
    <div id="report-root">
      <div className="report-bar">
        <b>Report preview</b> <span className="muted">Tabloid landscape, {pages.length} pages. In the print dialog choose "Save as PDF", paper Tabloid (11 × 17 in), landscape, margins none, background graphics on.</span>
        <span style={{ flex: 1 }} />
        <button className="btn" onClick={() => window.print()}>Print / Save as PDF</button>
        <button onClick={onClose}>Close</button>
      </div>
      {pages.map((p, i) => <div className="rpage" key={i}>{p}<div className="rfoot"><span>{FOOT}</span><span>{r.siteName} · {date} · page {i + 1} of {pages.length}</span></div></div>)}
    </div>,
    document.body,
  );
}

// ---------- pages ----------

function Head({ title, sub }: { title: string; sub?: string }) {
  return <div className="rhead"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>;
}
function Missing({ what }: { what: string }) {
  return <div className="rmissing">Not run when this report was made: {what}. Run it on its tab and make the report again.</div>;
}

type PRow = { name: string; s: PitStats | null; note?: string; bold?: boolean; area?: number; noDelta?: boolean };
function PitTable({ rows, base }: { rows: PRow[]; base: PitStats | null }) {
  return (
    <table className="rt">
      <thead><tr><th>Pit</th><th>TMM Mbcm</th><th>Waste Mbcm</th><th>Clean coal Mt</th><th>Waste per clean t, BCM/t</th><th>Value CAD M (undiscounted)</th>{base && <><th>Δ TMM vs design</th><th>Δ clean coal vs design</th><th>Δ value vs design</th></>}<th></th></tr></thead>
      <tbody>{rows.map((x, i) => x.s ? (
        <tr key={i} className={x.bold ? 'b' : ''}>
          <td>{x.name}</td><td>{Mx(x.s.bcm)}</td><td>{Mx(x.s.wasteBcm)}</td><td>{Mx(x.s.cleanT)}</td><td>{n1(wpt(x.s), 2)}</td><td>{n0(x.s.value / 1e6)}</td>
          {base && <><td>{x.s === base || x.noDelta ? '' : sgn((x.s.bcm - base.bcm) / 1e6)}</td><td>{x.s === base || x.noDelta ? '' : sgn((x.s.cleanT - base.cleanT) / 1e6)}</td><td>{x.s === base || x.noDelta ? '' : sgn((x.s.value - base.value) / 1e6, 0)}</td></>}
          <td className="note">{x.note}</td>
        </tr>) : <tr key={i}><td>{x.name}</td><td colSpan={base ? 9 : 6} className="note">{x.note ?? 'not run'}</td></tr>)}
      </tbody>
    </table>
  );
}

function finalIdx(r: ReportInput) {
  if (!r.sh) return -1;
  const rf = Math.min(1, r.inp.pbFinalRf || 1);
  return r.sh.rfs.findIndex((x) => Math.abs(x - rf) < 1e-6);
}

function pbPlan(r: ReportInput) {
  if (!r.pb) return null;
  const rule = ((localStorage.getItem('csp.pbRule') as PbRule) || 'npv');
  const i = r.pb.chosen[rule];
  return i >= 0 ? { plan: r.pb.plans[i], rule } : null;
}

function Summary({ r, date }: { r: ReportInput; date: string }) {
  const d = r.res?.design ?? null;
  const fi = finalIdx(r);
  const cmp = r.data?.cmp;
  const rows: PRow[] = [
    { name: 'Design pit shell (Hexagon)', s: d, note: 'the reference', bold: true },
    { name: '1. LG pit (max closure, RF 1)', s: r.res?.lg ?? null, note: 'largest pit that pays at these prices and costs' },
    { name: '   LG pit as a bench design', s: r.auto?.stats ?? null, note: '5 m surface: floor on the coal FW, benched highwall, blast footwall' },
    { name: `2. Final pit chosen on the shells (RF ${n1(Math.min(1, r.inp.pbFinalRf || 1), 2)})`, s: cmp?.rows.pit ?? (r.sh && fi >= 0 ? r.sh.pits[fi] : null), note: cmp ? 'pushbacks and schedule are cut inside it' : 'nested shell at the chosen RF' },
    { name: '   Final pit as a bench design', s: cmp?.rows.surface ?? null, note: 'same bench design rules' },
  ];
  const pl = pbPlan(r);
  const sc = r.data?.sched;
  const o = r.opt?.res;
  const sip = r.sip && 'res' in r.sip ? r.sip : null;
  const risk = r.risk && 'res' in r.risk ? r.risk.res : null;
  const c = sip?.check;
  const nRow = (name: string, base: number | null, avg: number | null, note: string) => (
    <tr><td>{name}</td><td>{base == null ? '–' : n0(base / 1e6)}</td><td>{avg == null ? '–' : n0(avg / 1e6)}</td><td className="note">{note}</td></tr>
  );
  const key: string[] = [];
  if (d && r.res) key.push(`The LG pit moves ${sgn((r.res.lg.bcm - d.bcm) / 1e6, 0)} Mbcm and takes ${sgn((r.res.lg.cleanT - d.cleanT) / 1e6)} Mt clean coal against the design pit shell (value ${sgn((r.res.lg.value - d.value) / 1e6, 0)} CAD M undiscounted).`);
  if (d && cmp) key.push(`The final pit (RF ${n1(cmp.rf, 2)}) shares ${n1((100 * cmp.rows.both.bcm) / Math.max(1, d.bcm), 1)}% of the design's TMM; it adds ${Mx(cmp.rows.finalOnly.bcm, 0)} Mbcm with ${Mx(cmp.rows.finalOnly.cleanT)} Mt clean coal the design leaves, and leaves ${Mx(cmp.rows.designOnly.bcm, 0)} Mbcm with ${Mx(cmp.rows.designOnly.cleanT)} Mt the design mines.`);
  if (r.unc) { const lg = r.unc.pits[0]; key.push(`On ${r.unc.p.n} ${srcWord(r.unc.source)} the LG pit's clean coal P10 / P50 / P90 is ${n1((100 * (pct(lg.cleanT, 10) - lg.base.cleanT)) / lg.base.cleanT)} / ${n1((100 * (pct(lg.cleanT, 50) - lg.base.cleanT)) / lg.base.cleanT)} / ${n1((100 * (pct(lg.cleanT, 90) - lg.base.cleanT)) / lg.base.cleanT)}% from the base model (σ values are assumptions).`); }
  if (sc) key.push(`Rule schedule: ${sc.lastMiningYear} years of mining, NPV ${n0(sc.npv / 1e6)} CAD M, ${Mx(sc.shortfall)} Mt clean short of the target${sc.shortYears.length ? ` (years ${sc.shortYears.join(', ')})` : ''}.`);
  if (o && r.opt) key.push(`The optimiser adds ${sgn((o.sched.npv - r.opt.rule.npv) / 1e6, 0)} CAD M of NPV on the base model${risk ? `, ${sgn((pct(risk.scheds[1].npv, 50) - pct(risk.scheds[0].npv, 50)) / 1e6, 0)} CAD M at P50 on the realisations` : ''}.`);
  if (c) key.push(`The stochastic (SIP) schedule is worth ${sgn((mean(c.scheds[2].npv) - mean(c.scheds[1].npv)) / 1e6, 0)} CAD M more than the optimised one on new realisations (average NPV).`);
  return (
    <>
      <Head title="Strategic pit and schedule report" sub={`${r.siteName} · generated ${date} · ${r.inp.blockSize} m blocks, ${r.inp.benchHeight} m benches · values in CAD, coal in clean t`} />
      <div className="rgrid2">
        <div>
          <h2>What each step did to the pit</h2>
          <PitTable rows={rows} base={d} />
          <h2>What each step did to the value</h2>
          <table className="rt">
            <thead><tr><th>Step</th><th>NPV, base model, CAD M</th><th>NPV, average over the realisations</th><th></th></tr></thead>
            <tbody>
              {r.sh && fi >= 0 && nRow(`Final pit, nested-shell order (RF ${n1(r.sh.rfs[fi], 2)})`, r.sh.best[fi], null, 'upper estimate: mined shell by shell at the plant capacity, no TMM limit')}
              {r.sh && fi >= 0 && nRow('Final pit, whole-pit top-down', r.sh.worst[fi], null, 'lower estimate: bench by bench over the whole pit')}
              {pl && nRow(`Pushbacks: ${pl.plan.phases.length} phases in order`, pl.plan.npv, null, `${pl.rule === 'npv' ? 'highest NPV' : 'equal clean coal'} boundaries, ${pl.plan.dirLabel}; no TMM limit`)}
              {sc && nRow(`Rule schedule (${sc.mode === 'tmm' ? 'constant TMM' : sc.mode === 'life' ? 'fixed life' : 'meet the coal target'})`, sc.npv, c ? mean(c.scheds[0].npv) : risk ? mean(risk.scheds[0].npv) : null, 'TMM limit, bench lag, sinking rate, stockpile')}
              {o && nRow('Optimised schedule (MIP)', o.sched.npv, c ? mean(c.scheds[1].npv) : risk ? mean(risk.scheds[1].npv) : null, 'same rules, max NPV with a shortfall penalty')}
              {c && nRow('Stochastic schedule (SIP)', c.scheds[2].base.npv, mean(c.scheds[2].npv), 'one plan for all realisations')}
            </tbody>
          </table>
          <p className="note">{c ? `Averages on ${c.n} new realisations (not used by the SIP).` : risk ? `Averages on the ${risk.n} Uncertainty tab realisations.` : 'Run the risk check / stochastic schedule on the Optimiser tab for the averages.'} The shells and pushbacks rows run on the plant-capacity clock with no TMM limit, so they read higher than the schedules.</p>
          <h2>Key points</h2>
          <ul className="rkey">{key.map((k, i) => <li key={i}>{k}</li>)}</ul>
        </div>
        <div>
          <h2>Plan: design pit shell vs our pits</h2>
          <OutlinePlan r={r} w={720} h={640} />
        </div>
      </div>
    </>
  );
}

function LgPage({ r }: { r: ReportInput }) {
  if (!r.res) return <><Head title="1. LG pit limit vs design" /><Missing what="LG pit limit" /></>;
  const x = r.res;
  const rows: PRow[] = [
    { name: 'LG pit', s: x.lg, bold: true }, { name: 'Design pit shell', s: x.design, bold: true },
    { name: 'In both', s: x.both }, { name: 'LG only', s: x.lgOnly, note: 'LG takes, design leaves' }, { name: 'Design only', s: x.designOnly, note: 'design takes, LG leaves' },
    { name: 'LG bench design', s: r.auto?.stats ?? null, note: r.auto ? 'measured on a 5 m grid' : 'bench design not run' },
    { name: 'LG pit, same 5 m tally', s: r.auto?.lgFine ?? null, note: 'compare the bench design with this row' },
  ];
  const a = r.auto?.area;
  return (
    <>
      <Head title="1. LG pit limit vs design" sub={`Max-closure pit (Lerchs-Grossmann) on ${n0(x.counts.blocks)} blocks with the slope rules and the pit limit boundary; design = blocks whose centre is above the Hexagon pit shell.`} />
      <div className="rgrid2">
        <div>
          <PitTable rows={rows} base={null} />
          {a && <p>Bench design surface: floor ≤ {r.inp.floorMaxDip}° {n1(a.floor / 1e6, 2)} km² · trench floor {n1(a.trench / 1e6, 2)} km² · blast footwall {n1(a.footwall / 1e6, 2)} km² · benched highwall {n1(a.highwall / 1e6, 2)} km².</p>}
          <h2>W–E section through the pit</h2>
          <SectionSvg sec={r.data?.ew} lines={[{ name: 'LG pit', color: LGC, floor: r.data?.ew.lg ?? null, bench: r.data?.ew.lgBench ?? null }]} w={980} h={430} />
        </div>
        <div>
          <h2>Plan: LG pit vs design</h2>
          <PlanImg grid={x.grid} w={600} h={560} fill={(c) => (x.plan[c] === 3 ? BOTH : x.plan[c] === 2 ? LGC : x.plan[c] === 1 ? DESIGN : null)} keep={(c) => x.plan[c] > 0} />
          <Legend items={[[BOTH, 'both'], [LGC, 'LG only'], [DESIGN, 'design only']]} />
        </div>
      </div>
    </>
  );
}

function ShellsPage({ r }: { r: ReportInput }) {
  const sh = r.sh;
  if (!sh) return <><Head title="2. Nested pit shells and the final pit" /><Missing what="Pit shells (RF)" /></>;
  const fi = finalIdx(r);
  const N = sh.rfs.length;
  const upTo1 = sh.rfs.map((rf, i) => (rf <= 1 + 1e-9 ? i : -1)).filter((i) => i >= 0);
  const wPeak = upTo1.reduce((b, i) => (sh.worst[i] > sh.worst[b] ? i : b), upTo1[0] ?? 0);
  const bMax = Math.max(...upTo1.map((i) => sh.best[i]));
  const bFlat = upTo1.find((i) => sh.best[i] >= bMax - 0.01 * Math.abs(bMax)) ?? 0;
  return (
    <>
      <Head title="2. Nested pit shells and the final pit" sub={`${N} shells by revenue factor (price × RF), RF ${n1(sh.rfs[0], 2)} to ${n1(sh.rfs[N - 1], 2)}. Final pit used for pushbacks and the schedule: RF ${n1(Math.min(1, r.inp.pbFinalRf || 1), 2)}.`} />
      <div className="rgrid2">
        <div>
          <LineChart title="Pit-by-pit NPV (CAD M): nested-shell order vs whole-pit top-down" w={900} h={300} xs={sh.rfs} xLabel="Revenue factor"
            series={[{ name: 'Nested-shell order', color: LGC, v: sh.best.map((v) => v / 1e6) }, { name: 'Whole-pit top-down', color: DESIGN, v: sh.worst.map((v) => v / 1e6) }]} mark={fi} />
          <LineChart title="Clean coal in the pit (Mt)" w={900} h={240} xs={sh.rfs} xLabel="Revenue factor" series={[{ name: 'Clean coal', color: FIN, v: sh.pits.map((p) => p.cleanT / 1e6) }]} mark={fi} />
          <p className="note">Marked: the final pit. Guide from the Shells tab: whole-pit top-down peaks at RF {n1(sh.rfs[wPeak], 2)}; nested-shell order is within 1% of its maximum from RF {n1(sh.rfs[bFlat], 2)}. Choosing between them trades NPV for pit size.</p>
        </div>
        <div>
          <table className="rt small">
            <thead><tr><th>RF</th><th>TMM Mbcm</th><th>Clean Mt</th><th>BCM/t</th><th>Nested CAD M</th><th>Top-down CAD M</th><th>Life yr</th></tr></thead>
            <tbody>{sh.rfs.map((rf, i) => <tr key={i} className={i === fi ? 'b hl' : ''}><td>{n1(rf, 2)}</td><td>{Mx(sh.pits[i].bcm, 0)}</td><td>{Mx(sh.pits[i].cleanT)}</td><td>{n1(wpt(sh.pits[i]), 1)}</td><td>{n0(sh.best[i] / 1e6)}</td><td>{n0(sh.worst[i] / 1e6)}</td><td>{n1(sh.life[i], 1)}</td></tr>)}</tbody>
          </table>
          {r.res && <><h2>Plan: shell that sets the pit floor</h2>
            <PlanImg grid={r.res.grid} w={560} h={390} fill={(c) => (sh.planFloor[c] === 255 ? null : shellColor(sh.planFloor[c], N))} keep={(c) => sh.planFloor[c] !== 255} outline={r.res ? { mask: (c) => (r.res!.plan[c] & 1) === 1, color: DESIGN } : undefined} />
            <p className="note">Viridis: dark = low RF (mined first), yellow = high RF. Orange line = design pit shell.</p></>}
        </div>
      </div>
    </>
  );
}

function FinalPage({ r }: { r: ReportInput }) {
  const sh = r.sh, fi = finalIdx(r), x = r.res, data = r.data;
  const title = '2b. The final pit chosen vs the design pit shell';
  if (!sh || fi < 0 || !x) return <><Head title={title} /><Missing what="Pit shells (RF) with the final pit RF picked" /></>;
  const rf = sh.rfs[fi], fin = sh.pits[fi], d = x.design;
  const cmp = data?.cmp && Math.abs(data.cmp.rf - rf) < 1e-6 ? data.cmp : null;
  const line = (sec: RepSection | undefined): SecLine[] => (sec ? [{ name: `final pit (RF ${n1(rf, 2)})`, color: FIN, floor: sec.sh, bench: sec.shBench }] : []);
  const inFin = (c: number) => sh.planShell[c] !== 255 && sh.planShell[c] <= fi;
  return (
    <>
      <Head title={title} sub={`The nested shell at RF ${n1(rf, 2)} (price × ${n1(rf, 2)}) is the final pit for pushbacks and the schedule. Sections through the row and the column with the most final pit columns; solid line = bench design of the final pit, dashed = its blocks.`} />
      <div className="rgrid2">
        <div>
          <SectionSvg sec={data?.ew} lines={line(data?.ew)} w={980} h={370} />
          <SectionSvg sec={data?.ns} lines={line(data?.ns)} w={980} h={370} />
        </div>
        <div>
          <PitTable base={d} rows={[
            { name: 'Design pit shell', s: d, bold: true },
            { name: `Final pit (RF ${n1(rf, 2)})`, s: fin, bold: true },
            ...(cmp ? [
              { name: '   in both', s: cmp.rows.both, noDelta: true, note: `${n1(cmp.area.both / 1e6, 2)} km²` },
              { name: '   only in the final pit', s: cmp.rows.finalOnly, noDelta: true, note: `${n1(cmp.area.finalOnly / 1e6, 2)} km²` },
              { name: '   only in the design', s: cmp.rows.designOnly, noDelta: true, note: `${n1(cmp.area.designOnly / 1e6, 2)} km²` },
              { name: 'Final pit as a bench design', s: cmp.rows.surface, note: '5 m surface' },
            ] : []),
          ]} />
          {!cmp && <p className="note">Run Pushbacks at this RF for the in both / only in / bench design rows.</p>}
          <h2>Plan: final pit vs design</h2>
          <PlanImg grid={x.grid} w={600} h={470} fill={(c) => (inFin(c) ? ((x.plan[c] & 1) ? BOTH : FIN) : (x.plan[c] & 1) ? '#f2c9a8' : null)} keep={(c) => inFin(c) || (x.plan[c] & 1) === 1} outline={{ mask: (c) => (x.plan[c] & 1) === 1, color: DESIGN }} />
          <Legend items={[[BOTH, 'both'], [FIN, 'only in the final pit'], ['#f2c9a8', 'only in the design'], [DESIGN, 'design pit shell (line)']]} />
        </div>
      </div>
    </>
  );
}

function UncPage({ r }: { r: ReportInput }) {
  const u = r.unc;
  if (!u) return <><Head title="3. Geological uncertainty" /><Missing what="Uncertainty" /></>;
  const p = u.p;
  const d = (xs: number[], b: number, q: number) => `${sgn((100 * (pct(xs, q) - b)) / Math.max(1e-9, Math.abs(b)))}%`;
  return (
    <>
      <Head title={`3. Uncertainty (${srcWord(u.source)})`} sub={`${p.n} realisations (seed ${p.seed}): ${u.source === 'price' ? 'one coal price path each (mean-reverting log price); seams as modelled.' : `every seam moved up / down and made thicker / thinner (unconditional, errors grow with depth below topo)${u.source === 'both' ? ', plus one coal price path each' : ''}.`} The pit outlines stay fixed; only the coal inside them changes.`} />
      <div className="rgrid2">
        <div>
          <h2>Assumptions (no geology or price-history numbers yet)</h2>
          <table className="rt">
            <tbody>
              {u.price && <tr><td>Coal price paths</td><td>{n0(u.price.params.start)} → mean {n0(u.price.params.mean)} USD/t, volatility {u.price.params.sigma} / yr, half-life {u.price.params.halfLife} yr</td><td className="note">assumption: mean-reverting log price; average over the pit life P10 / P50 / P90 {n0(pct(u.price.avg, 10))} / {n0(pct(u.price.avg, 50))} / {n0(pct(u.price.avg, 90))} USD/t</td></tr>}
              {u.source !== 'price' && <><tr><td>HW elevation σ</td><td>{p.sz0} m at topo → {p.sz1} m at {p.depth} m depth</td><td className="note">assumption: Low / Mid / High sensitivity presets</td></tr>
              <tr><td>Thickness σ</td><td>{n0(p.st0 * 100)}% → {n0(p.st1 * 100)}%</td><td className="note">assumption</td></tr>
              <tr><td>Variogram ranges</td><td>{p.rS} m along strike, {p.rD} m along dip</td><td className="note">assumption from GSC 88-21 hole spacing</td></tr></>}
            </tbody>
          </table>
          <h2>Fixed pits on the realisations</h2>
          <table className="rt">
            <thead><tr><th>Pit</th><th>TMM Mbcm</th><th>Clean Mt, base</th><th>P10 / P50 / P90 vs base</th><th>Value CAD M, base</th><th>P10 / P50 / P90 vs base</th><th>NPV top-down, base</th><th>P10 / P50 / P90 vs base</th></tr></thead>
            <tbody>{u.pits.map((x, i) => <tr key={i}><td>{x.name}</td><td>{Mx(x.base.bcm, 0)}</td><td>{Mx(x.base.cleanT)}</td><td>{d(x.cleanT, x.base.cleanT, 10)} / {d(x.cleanT, x.base.cleanT, 50)} / {d(x.cleanT, x.base.cleanT, 90)}</td>
              <td>{n0(x.base.value / 1e6)}</td><td>{d(x.value, x.base.value, 10)} / {d(x.value, x.base.value, 50)} / {d(x.value, x.base.value, 90)}</td>
              <td>{n0(x.base.npv / 1e6)}</td><td>{d(x.npv, x.base.npv, 10)} / {d(x.npv, x.base.npv, 50)} / {d(x.npv, x.base.npv, 90)}</td></tr>)}</tbody>
          </table>
          <p className="note">Whole model clean coal P10 / P50 / P90: {d(u.modelClean.real, u.modelClean.base, 10)} / {d(u.modelClean.real, u.modelClean.base, 50)} / {d(u.modelClean.real, u.modelClean.base, 90)}. GSC 88-21 puts whole-resource quantities within about ±10% (measured), ±20% (indicated), ±50% (inferred); a much smaller spread here means the σ or ranges are probably too small. Ask geology which category the model is.</p>
          {(() => {
            const fi = finalIdx(r);
            const sh = u.shells && fi >= 0 && fi < u.shells.rfs.length ? u.shells : null;
            const rel = (xs: number[], b: number) => xs.map((v) => (100 * (v - b)) / Math.max(1e-9, Math.abs(b)));
            const coal = u.pits.map((x) => ({ name: x.name, v: rel(x.cleanT, x.base.cleanT) }));
            const npv = u.pits.map((x) => ({ name: x.name, v: rel(x.npv, x.base.npv) }));
            if (sh && !u.pits.some((x) => x.name.startsWith('Final pit'))) {
              coal.push({ name: `Final pit shell (RF ${n1(sh.rfs[fi], 2)})`, v: rel(sh.cleanT.map((q) => q[fi]), sh.base.cleanT[fi]) });
              npv.push({ name: `Final pit shell (RF ${n1(sh.rfs[fi], 2)})`, v: rel(sh.worst.map((q) => q[fi]), sh.base.worst[fi]) });
            }
            coal.push({ name: 'Whole seam model', v: rel(u.modelClean.real, u.modelClean.base) });
            return <>
              <RangeChart title="Clean coal: change from the base model (%)" rows={coal} w={980} />
              <RangeChart title="NPV (whole-pit top-down): change from the base model (%)" rows={npv} w={980} />
              <p className="note">Each dot is one realisation; bar = P10 to P90, tick = P50; 0 = the seam model as loaded.</p>
            </>;
          })()}
          {u.stageB && <p className="note">Stage B (expected-value LG pit) vs the base LG pit: in both {Mx(u.stageB.both.bcm, 0)} Mbcm; Stage B only {Mx(u.stageB.bOnly.bcm, 0)} Mbcm ({Mx(u.stageB.bOnly.cleanT)} Mt clean); LG only {Mx(u.stageB.lgOnly.bcm, 0)} Mbcm ({Mx(u.stageB.lgOnly.cleanT)} Mt clean).</p>}
        </div>
        <div>
          {u.stageC && r.res ? <>
            <h2>Chance a column is mined (LG per realisation, {u.stageC.n} runs)</h2>
            <PlanImg grid={r.res.grid} w={560} h={520} fill={(c) => (u.stageC!.prob[c] > 0 ? shellColor(Math.round((1 - u.stageC!.prob[c]) * 9), 10) : null)} keep={(c) => u.stageC!.prob[c] > 0 || (r.res!.plan[c] & 2) > 0} outline={{ mask: (c) => (r.res!.plan[c] & 1) === 1, color: DESIGN }} />
            <p className="note">Dark = mined in every realisation's LG pit, yellow = rarely. Orange line = design pit shell.</p>
          </> : <p className="note">Probability map (Stage C) not run: set "Probability map: LG runs" above 0 on the Uncertainty tab for a map of where the pit edge is uncertain.</p>}
        </div>
      </div>
    </>
  );
}

function PbPage({ r }: { r: ReportInput }) {
  const x = pbPlan(r);
  if (!x || !r.res) return <><Head title="4. Pushbacks (phases)" /><Missing what="Pushbacks" /></>;
  const { plan } = x;
  const P = plan.phases.length;
  return (
    <>
      <Head title="4. Pushbacks (phases)" sub={`${P} phases inside the final pit (RF ${n1(Math.min(1, r.inp.pbFinalRf || 1), 2)}), ${x.rule === 'npv' ? 'boundaries for the highest NPV' : 'about equal clean coal per phase'}, mined ${plan.dirLabel}; minimum width ${r.inp.pbMinWidth} m.`} />
      <div className="rgrid2">
        <div>
          <table className="rt">
            <thead><tr><th>Phase</th><th>Outer RF</th><th>TMM Mbcm</th><th>Waste Mbcm</th><th>Clean Mt</th><th>BCM/t</th><th>Value CAD M</th><th>Years at plant capacity</th></tr></thead>
            <tbody>{plan.phases.map((s, q) => <tr key={q}><td><i className="sw" style={{ background: shellColor(q, P) }} />{q + 1}</td><td>{n1(plan.phaseRf[q], 2)}</td><td>{Mx(s.bcm)}</td><td>{Mx(s.wasteBcm)}</td><td>{Mx(s.cleanT)}</td><td>{n1(wpt(s), 2)}</td><td>{n0(s.value / 1e6)}</td><td>{n1(plan.years[q], 1)}</td></tr>)}</tbody>
          </table>
          <p>NPV in phase order {n0(plan.npv / 1e6)} CAD M (nested-shell order {n0(r.pb!.best / 1e6)}, whole-pit top-down {n0(r.pb!.worst / 1e6)}).</p>
          {r.data && (['ew', 'ns'] as const).map((k) => <SectionSvg key={k} sec={r.data![k]} phases={P} lines={[{ name: 'final pit', color: '#222', floor: null, bench: r.data![k].pbBench }]} w={980} h={300} />)}
          <p className="note">Blocks coloured by phase (same colours as the plan); black line = bench design of the final pit.</p>
        </div>
        <div>
          <h2>Plan: first phase to mine each column</h2>
          <PlanImg grid={r.res.grid} w={600} h={600} fill={(c) => (plan.planFirst[c] === 255 ? null : shellColor(plan.planFirst[c], P))} keep={(c) => plan.planFirst[c] !== 255 || (r.res!.plan[c] & 1) > 0} outline={{ mask: (c) => (r.res!.plan[c] & 1) === 1, color: DESIGN }} />
          <Legend items={[...plan.phases.map((_, q) => [shellColor(q, P), `Phase ${q + 1}`] as [string, string]), [DESIGN, 'design pit shell (line)']]} />
        </div>
      </div>
    </>
  );
}

function SchedPage({ r }: { r: ReportInput }) {
  const s = r.data?.sched, viz = r.data?.viz;
  const x = pbPlan(r);
  if (!s || !x || !r.res) return <><Head title="5. Yearly schedule" /><Missing what="Pushbacks (the schedule follows them)" /></>;
  const P = x.plan.phases.length;
  const Y = s.years.length;
  const first = viz ? vizYears(viz, r.res.grid, 'first') : null;
  return (
    <>
      <Head title="5. Yearly schedule (rule based)" sub={`Mode: ${s.mode === 'tmm' ? `constant TMM ${r.inp.schedTmm} Mbcm/yr` : s.mode === 'life' ? `fixed life ${r.inp.schedLife} years` : 'meet the coal target'} · coal target ${r.inp.plantCapacity} Mt clean/yr, ramp-up ${r.inp.schedRamp || 'none'} % · TMM at most ${Mx(s.cap)} Mbcm/yr · bench lag ${r.inp.schedLag} · sinking ${r.inp.schedSink} benches/yr · stockpile ${r.inp.schedMinStock}–${r.inp.schedMaxStock} Mt clean`} />
      <div className="rgrid2">
        <div>
          <table className="rt"><tbody>
            <tr><td>NPV</td><td><b>{n0(s.npv / 1e6)} CAD M</b></td><td>Life</td><td>{s.lastMiningYear} years of mining</td></tr>
            <tr><td>Coal short of the target</td><td>{Mx(s.shortfall)} Mt clean{s.shortYears.length ? ` (years ${s.shortYears.join(', ')})` : ''}</td><td>Largest stockpile</td><td>{Mx(s.peakStock, 2)} Mt clean</td></tr>
          </tbody></table>
          <BarChart title="TMM per year by phase (Mbcm)" w={980} h={300} n={Y} stacks={Array.from({ length: P }, (_, p) => ({ color: shellColor(p, P), v: s.years.map((y) => y.bcmByPhase[p] / 1e6) }))} cap={s.cap / 1e6} />
          <BarChart title="Clean coal to the plant per year (Mt) · red step = target" w={980} h={240} n={Y} stacks={[{ color: LGC, v: s.years.map((y) => y.cleanT / 1e6) }]} target={s.years.map((y) => y.target / 1e6)} />
          <LineChart title={`ROM stockpile at year end (Mt clean), limits ${r.inp.schedMinStock}–${r.inp.schedMaxStock}`} w={980} h={200} xs={s.years.map((y) => y.year)} xLabel="Year" series={[{ name: 'Stockpile', color: FIN, v: s.years.map((y) => y.stock / 1e6) }]} />
          {s.shortYears.length > 0 && <p className="note">Short years: {s.shortYears.join(', ')}. The schedule flags them rather than raising every year's TMM (lag, sinking rate and the stockpile limit decide how far ahead coal can be exposed).</p>}
        </div>
        <div>
          <h2>Plan: year each column starts to be mined</h2>
          {first && <PlanImg grid={r.res.grid} w={600} h={560} fill={(c) => (first[c] > 0 ? shellColor(first[c] - 1, Y) : null)} keep={(c) => first[c] > 0 || (r.res!.plan[c] & 1) > 0} outline={{ mask: (c) => (r.res!.plan[c] & 1) === 1, color: DESIGN }} />}
          <Legend items={[[shellColor(0, Y), 'year 1'], [shellColor(Math.floor((Y - 1) / 2), Y), `year ${Math.floor((Y - 1) / 2) + 1}`], [shellColor(Y - 1, Y), `year ${Y}`], [DESIGN, 'design pit shell (line)']]} />
        </div>
      </div>
    </>
  );
}

function OptPage({ r }: { r: ReportInput }) {
  const o = r.opt;
  const title = '6. Optimised schedule (max NPV)';
  if (!o || !r.res) return <><Head title={title} /><Missing what="Optimiser" /></>;
  const q = o.res.sched, ru = o.rule;
  const H = Math.max(q.years.length, ru.years.length);
  const cum = (s: ScheduleResult) => { let a = 0; return Array.from({ length: H }, (_, i) => (a += (s.years[i]?.dcf ?? 0) / 1e6)); };
  const cq = cum(q), cr = cum(ru);
  const shift = (() => {
    if (!o.viz || !o.ruleViz) return null;
    const a = vizYears(o.viz, r.res!.grid, 'mid'), b = vizYears(o.ruleViz, r.res!.grid, 'mid');
    return a.map((v, i) => (v > 0 && b[i] > 0 ? v - b[i] : NaN));
  })();
  const maxBcm = (s: ScheduleResult) => Math.max(...s.years.map((y) => y.bcm));
  return (
    <>
      <Head title={title} sub={`Same phases, rules and TMM limit as the rule schedule. HiGHS MIP on phase × bench units, coal shortfall penalised at ${r.inp.optPenalty} × the coal margin, ±${r.inp.optWindow} year windows around the rule schedule.`} />
      <div className="rgrid2">
        <div>
          <table className="rt">
            <thead><tr><th></th><th>Rule schedule</th><th>Optimised</th><th>Change</th></tr></thead>
            <tbody>
              <tr className="b"><td>NPV, CAD M</td><td>{n0(ru.npv / 1e6)}</td><td>{n0(q.npv / 1e6)}</td><td>{sgn((q.npv - ru.npv) / 1e6, 0)}</td></tr>
              <tr><td>Coal short of the target, Mt clean</td><td>{Mx(ru.shortfall)}</td><td>{Mx(q.shortfall)}</td><td>{sgn((q.shortfall - ru.shortfall) / 1e6)}</td></tr>
              <tr><td>Short years</td><td>{ru.shortYears.join(', ') || 'none'}</td><td>{q.shortYears.join(', ') || 'none'}</td><td></td></tr>
              <tr><td>Largest year TMM, Mbcm</td><td>{Mx(maxBcm(ru))}</td><td>{Mx(maxBcm(q))}</td><td></td></tr>
              <tr><td>Largest stockpile, Mt clean</td><td>{Mx(ru.peakStock, 2)}</td><td>{Mx(q.peakStock, 2)}</td><td></td></tr>
              <tr><td>Mining ends in year</td><td>{ru.lastMiningYear}</td><td>{q.lastMiningYear}</td><td></td></tr>
            </tbody>
          </table>
          <PairBars title="TMM per year (Mbcm)" rule={ru} opt={q} get={(y) => y.bcm} d={1} cap={q.cap} h={230} />
          <PairBars title="Clean coal to the plant per year (Mt), target as a red step" rule={ru} opt={q} get={(y) => y.cleanT} d={2} target h={230} />
          <LineChart title="Cumulative discounted cash flow: optimised minus rule (CAD M)" w={980} h={200} xs={Array.from({ length: H }, (_, i) => i + 1)} xLabel="Year" series={[{ name: 'Optimised − rule', color: LGC, v: cq.map((v, i) => v - cr[i]) }]} />
        </div>
        <div>
          <h2>Plan: optimised vs rule, change of the mining year</h2>
          {shift && <PlanImg grid={r.res.grid} w={600} h={560} fill={(cc) => (Number.isNaN(shift[cc]) ? null : Math.abs(shift[cc]) < 0.25 ? '#e4e0d8' : shift[cc] < 0 ? blend('#2166ac', Math.min(1, -shift[cc] / 3)) : blend('#b2182b', Math.min(1, shift[cc] / 3)))} keep={(cc) => !Number.isNaN(shift[cc])} />}
          <Legend items={[['#2166ac', 'mined earlier (up to 3+ years)'], ['#e4e0d8', 'about the same'], ['#b2182b', 'mined later']]} />
          <p className="note">Mid year of mining per column, optimised minus rule schedule.</p>
        </div>
      </div>
    </>
  );
}

function RiskPage({ r }: { r: ReportInput }) {
  const o = r.opt;
  const title = '7. Risk check and stochastic schedule (SIP)';
  if (!o) return <><Head title={title} /><Missing what="Optimiser" /></>;
  const risk = r.risk && 'res' in r.risk ? r.risk.res : null;
  const sip = r.sip && 'res' in r.sip ? r.sip : null;
  const c = sip?.check ?? null;
  const set = c ?? risk;
  if (!set) return <><Head title={title} /><Missing what="Risk check (Optimiser tab, needs Uncertainty)" /></>;
  const cols = [RULEC, LGC, FIN];
  const names = set.scheds.map((x) => x.name);
  const half = (x: { years: { shortN: number }[] }) => x.years.filter((y) => y.shortN * 2 >= set.n).length;
  const hi = Math.max(...set.scheds.flatMap((x) => x.years.map((y) => Math.max(y.p90, y.target, y.base))));
  return (
    <>
      <Head title={title} sub={`Each schedule's digging is fixed and replayed on ${set.n} ${srcWord(set.source)}${c ? ' (new ones: not used to build the SIP)' : ' (the Uncertainty tab ones)'}; the plant takes what the stockpile holds, up to the target. σ values are assumptions until geology gives numbers.${sip ? ' SIP: one digging plan chosen for all realisations at once, each with its own stockpile.' : ''}`} />
      <div className="rgrid2">
        <div>
          {set.scheds.map((x, i) => <RiskBand key={i} x={x} n={set.n} hi={hi} colour={cols[i] ?? LGC} />)}
          <p className="note">Band = P10 to P90 of the clean coal fed to the plant each year; dashed = base model; red step = target; bottom row = in how many realisations the year is short.</p>
        </div>
        <div>
          <table className="rt">
            <thead><tr><th></th>{names.map((nm) => <th key={nm}>{nm}</th>)}</tr></thead>
            <tbody>
              <tr><td>NPV, base model, CAD M</td>{set.scheds.map((x, i) => <td key={i}>{n0(x.base.npv / 1e6)}</td>)}</tr>
              <tr className="b"><td>NPV average on realisations</td>{set.scheds.map((x, i) => <td key={i}>{n0(mean(x.npv) / 1e6)}</td>)}</tr>
              <tr><td>NPV P10 / P90</td>{set.scheds.map((x, i) => <td key={i}>{n0(pct(x.npv, 10) / 1e6)} / {n0(pct(x.npv, 90) / 1e6)}</td>)}</tr>
              <tr><td>Coal short, P50, Mt clean</td>{set.scheds.map((x, i) => <td key={i}>{Mx(pct(x.shortfall, 50))}</td>)}</tr>
              <tr><td>Years short in ≥ half the realisations</td>{set.scheds.map((x, i) => <td key={i}>{half(x)}</td>)}</tr>
              <tr><td>Largest stockpile, base, Mt clean</td>{set.scheds.map((x, i) => <td key={i}>{Mx(x.base.peakStock, 2)}</td>)}</tr>
            </tbody>
          </table>
          <RangeChart title="NPV on each realisation (CAD M)" unit="" zero={null} w={600} rows={set.scheds.map((x, i) => ({ name: x.name, v: x.npv.map((v) => v / 1e6), color: cols[i] }))} />
          {sip && <LineChart title="ROM stockpile at year end, base model (Mt clean)" w={600} h={230} xs={Array.from({ length: Math.max(o.rule.years.length, sip.res.sched.years.length) }, (_, i) => i + 1)} xLabel="Year"
            series={[{ name: 'Rule', color: RULEC, s: o.rule }, { name: 'Optimised', color: LGC, s: o.res.sched }, { name: 'SIP', color: FIN, s: sip.res.sched }].map((x) => ({ name: x.name, color: x.color, v: Array.from({ length: Math.max(o.rule.years.length, sip.res.sched.years.length) }, (_, i) => (x.s.years[i]?.stock ?? NaN) / 1e6) }))} />}
          {sip && sip.res.sched.peakStock > o.res.sched.peakStock && <p className="note">The SIP keeps more coal on the stockpile than the optimised schedule; that buffer is what keeps years from running short when the seams differ.</p>}
          {!sip && <p className="note">Stochastic schedule (SIP) not run.</p>}
        </div>
      </div>
    </>
  );
}

function InputsPage({ r }: { r: ReportInput }) {
  const groups = INPUT_GROUPS.filter((g) => groupUsed(g.title, r.inp));
  return (
    <>
      <Head title="7. Inputs and assumptions" sub="The values used for this report (site preset plus edits in this browser). Values marked as assumptions are not from company data and should be confirmed." />
      <div className="rcols">
        {groups.map((g) => (
          <div key={g.title} className="rgroup">
            <h3>{g.title}</h3>
            <table className="rt small"><tbody>{g.fields.map((f) => <tr key={String(f.k)}><td>{f.label}</td><td>{String(r.inp[f.k])} {f.unit ?? ''}</td></tr>)}</tbody></table>
          </div>
        ))}
        <div className="rgroup">
          <h3>Assumptions to confirm</h3>
          <ul className="rkey small">
            <li>Seam uncertainty σ and variogram ranges (Uncertainty): sensitivity presets, no geology numbers yet.</li>
            <li>Blast footwall from bedding dip: the dip threshold for the footwall rule is an assumption for geotech to confirm.</li>
            <li>Sinking rate, bench lag and stockpile limits: planning values to confirm with the planners.</li>
            <li>Yield: three-year average used for every block (no seam-by-seam yield).</li>
            <li>No ramps, pit exits, waste dump capacity or blending in the pit or schedule.</li>
            <li>Haul is lift by benches plus a flat leg (EFH); mining cost per BCM as entered.</li>
          </ul>
        </div>
      </div>
    </>
  );
}

// ---------- pieces ----------

function blend(hex: string, t: number) {
  const a = [228, 224, 216], b = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * (0.25 + 0.75 * t))).join(',')})`;
}

/** Per column of the full grid: first year (first), or the mean of (first + last) / 2 over the column's blocks (mid); 0 = not mined. */
function vizYears(v: SchedViz, g: Grid, how: 'first' | 'mid'): Float64Array {
  const out = new Float64Array(g.nx * g.ny);
  for (let j = 0; j < v.ny; j++)
    for (let i = 0; i < v.nx; i++) {
      const c = j * v.nx + i, a = v.start[c], b = v.start[c + 1];
      if (b <= a) continue;
      let m = Infinity, s = 0, n = 0;
      for (let q = a; q < b; q++) { if (v.y1[q] > 0) { m = Math.min(m, v.y1[q]); s += (v.y1[q] + v.y2[q]) / 2; n++; } }
      if (!n) continue;
      out[(v.y0 + j) * g.nx + v.x0 + i] = how === 'first' ? m : s / n;
    }
  return out;
}

function Legend({ items }: { items: [string, string][] }) {
  return <div className="rlegend">{items.map(([c, t], i) => <span key={i}><i style={{ background: c }} />{t}</span>)}</div>;
}

/** Plan image: one cell per column, north up, cropped to the columns `keep` marks; optional outline of a mask. */
function PlanImg({ grid: g, w, h, fill, keep, outline }: { grid: Grid; w: number; h: number; fill: (c: number) => string | null; keep: (c: number) => boolean; outline?: { mask: (c: number) => boolean; color: string } }) {
  const url = useMemo(() => {
    let i0 = g.nx, i1 = -1, j0 = g.ny, j1 = -1;
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) if (keep(j * g.nx + i) || (outline && outline.mask(j * g.nx + i))) { i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
    if (i1 < 0) return null;
    i0 = Math.max(0, i0 - 3); j0 = Math.max(0, j0 - 3); i1 = Math.min(g.nx - 1, i1 + 3); j1 = Math.min(g.ny - 1, j1 + 3);
    const nx = i1 - i0 + 1, ny = j1 - j0 + 1;
    const px = Math.max(1, Math.floor(Math.min((2 * w) / nx, (2 * h) / ny)));
    const cv = document.createElement('canvas');
    cv.width = nx * px; cv.height = ny * px;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#f4f2ee'; ctx.fillRect(0, 0, cv.width, cv.height);
    const Y = (j: number) => (j1 - j) * px;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const col = fill(j * g.nx + i);
      if (col) { ctx.fillStyle = col; ctx.fillRect((i - i0) * px, Y(j), px, px); }
    }
    if (outline) {
      ctx.strokeStyle = outline.color; ctx.lineWidth = Math.max(1.5, px / 2.5);
      ctx.beginPath();
      const m = (i: number, j: number) => i >= 0 && j >= 0 && i < g.nx && j < g.ny && outline.mask(j * g.nx + i);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (!m(i, j)) continue;
        const x = (i - i0) * px, y = Y(j);
        if (!m(i - 1, j)) { ctx.moveTo(x, y); ctx.lineTo(x, y + px); }
        if (!m(i + 1, j)) { ctx.moveTo(x + px, y); ctx.lineTo(x + px, y + px); }
        if (!m(i, j + 1)) { ctx.moveTo(x, y); ctx.lineTo(x + px, y); }
        if (!m(i, j - 1)) { ctx.moveTo(x, y + px); ctx.lineTo(x + px, y + px); }
      }
      ctx.stroke();
    }
    // scale bar 1 km and north arrow
    const km = (1000 / g.dx) * px;
    ctx.fillStyle = '#222'; ctx.fillRect(10, cv.height - 18, km, 5);
    ctx.font = `${Math.max(12, px * 3)}px system-ui`; ctx.fillText('1 km', 10, cv.height - 24);
    ctx.fillText('N ↑', cv.width - 50, 24);
    return cv.toDataURL('image/png');
  }, [g, w, h, fill, keep, outline]);
  return url ? <img src={url} style={{ maxWidth: w, maxHeight: h, width: 'auto', height: 'auto', display: 'block', border: '1px solid #ddd' }} /> : <p className="note">Nothing to show.</p>;
}

function OutlinePlan({ r, w, h }: { r: ReportInput; w: number; h: number }) {
  const x = r.res;
  if (!x) return <Missing what="LG pit limit" />;
  const pl = pbPlan(r);
  const fin = pl ? (c: number) => pl.plan.planFirst[c] !== 255 : null;
  return (
    <>
      <PlanImg grid={x.grid} w={w} h={h}
        fill={(c) => ((x.plan[c] & 2) ? (fin && fin(c) ? '#b9a8cc' : '#a9c7e3') : (x.plan[c] & 1) ? '#f2c9a8' : null)}
        keep={(c) => x.plan[c] > 0} outline={{ mask: (c) => (x.plan[c] & 1) === 1, color: DESIGN }} />
      <Legend items={[['#b9a8cc', 'our final pit (RF ' + n1(Math.min(1, r.inp.pbFinalRf || 1), 2) + ')'], ['#a9c7e3', 'LG pit outside the final pit'], ['#f2c9a8', 'design only'], [DESIGN, 'design pit shell (line)']]} />
    </>
  );
}

type SecLine = { name: string; color: string; floor: Float32Array | null; bench: Bench };
/** Section: topo, design pit shell (clipped to topo: the Hexagon surface also holds dumps), pit floors (dashed = blocks, solid = bench design), optional blocks coloured by phase. */
function SectionSvg({ sec: s, lines, phases, w, h }: { sec: RepSection | undefined; lines: SecLine[]; phases?: number; w: number; h: number }) {
  if (!s) return null;
  const n = s.n;
  const design = s.design.map((v, i) => (Number.isFinite(v) && Number.isFinite(s.topo[i]) ? Math.min(v, s.topo[i]) : v));
  let i0 = n, i1 = -1, zLo = Infinity, zHi = -Infinity;
  for (let i = 0; i < n; i++) {
    const any = s.design[i] < s.topo[i] || lines.some((l) => l.floor && Number.isFinite(l.floor[i]));
    if (any) { i0 = Math.min(i0, i); i1 = Math.max(i1, i); }
  }
  if (i1 < 0) return null;
  i0 = Math.max(0, i0 - 3); i1 = Math.min(n - 1, i1 + 3);
  for (let i = i0; i <= i1; i++) for (const v of [s.topo[i], design[i], ...lines.map((l) => (l.floor ? l.floor[i] : NaN))]) if (Number.isFinite(v)) { zLo = Math.min(zLo, v); zHi = Math.max(zHi, v); }
  const L = 56, R = 12, T = 44, B = 26;
  const X = (u: number) => L + ((u - i0) / (i1 + 1 - i0)) * (w - L - R);
  const Z = (z: number) => T + ((zHi + 20 - z) / (zHi - zLo + 40)) * (h - T - B);
  const path = (a: Float32Array, step = false) => {
    let d = '', pen = false;
    for (let i = i0; i <= i1; i++) {
      const v = a[i];
      if (!Number.isFinite(v)) { pen = false; continue; }
      d += step ? `${pen ? 'L' : 'M'}${X(i)},${Z(v)}L${X(i + 1)},${Z(v)}` : `${pen ? 'L' : 'M'}${X(i + 0.5)},${Z(v)}`;
      pen = true;
    }
    return d;
  };
  const bench = (b: Bench) => {
    if (!b) return '';
    let d = '', pen = false;
    for (let q = 0; q < b.u.length; q++) {
      const u = b.u[q], z = b.z[q];
      if (u < i0 || u > i1 + 1 || !Number.isFinite(z)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${X(u)},${Z(z)}`; pen = true;
    }
    return d;
  };
  const st = (zHi - zLo) > 600 ? 200 : 100;
  const ticks: number[] = [];
  for (let z = Math.ceil(zLo / st) * st; z <= zHi; z += st) ticks.push(z);
  const lenKm = ((i1 + 1 - i0) * s.dx) / 1000;
  const ve = (lenKm * 1000 / (w - L - R)) / ((zHi - zLo + 40) / (h - T - B));
  const [a0, a1] = s.axis === 'ew' ? ['W', 'E'] : ['N', 'S'];
  const legend: [string, string, boolean][] = [['topo', TOPO, false], ['design pit shell', DESIGN, false], ...lines.map((l) => [l.name, l.color, true] as [string, string, boolean])];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', font: '12px system-ui' }}>
      {ticks.map((z) => <g key={z}><line x1={L} x2={w - R} y1={Z(z)} y2={Z(z)} stroke="#eee" /><text x={L - 6} y={Z(z) + 4} textAnchor="end" fill="#666">{z}</text></g>)}
      {phases && s.blocks && (() => {
        const out = [];
        const b = s.blocks;
        for (let t = 0; t < b.q.length; t++) {
          const q = b.q[t];
          if (q < i0 || q > i1) continue;
          const z0 = s.zBase + b.k[t] * s.bh, z1 = Math.min(z0 + s.bh, Number.isFinite(s.topo[q]) ? s.topo[q] : z0 + s.bh);
          if (z1 <= z0) continue;
          out.push(<rect key={t} x={X(q)} y={Z(z1)} width={X(q + 1) - X(q) + 0.3} height={Z(z0) - Z(z1) + 0.3} fill={shellColor(b.ph[t], phases)} />);
        }
        return <g>{out}</g>;
      })()}
      <path d={path(s.topo)} fill="none" stroke={TOPO} strokeWidth={1.5} />
      <path d={path(design)} fill="none" stroke={DESIGN} strokeWidth={2} />
      {lines.map((l, k) => <g key={k}>
        {l.floor && <path d={path(l.floor, true)} fill="none" stroke={l.color} strokeWidth={1.1} strokeDasharray="4 3" />}
        {l.bench && <path d={bench(l.bench)} fill="none" stroke={l.color} strokeWidth={1.8} />}
      </g>)}
      <text x={L} y={14} fill="#222" fontWeight={650}>{s.axis === 'ew' ? 'W–E' : 'N–S'} section, {n1(lenKm, 1)} km, elevation m (vertical exaggeration about {n1(ve, 1)}×)</text>
      <g transform={`translate(${L}, 22)`} fill="#444">
        {legend.map(([t, c, dash], k) => <g key={k} transform={`translate(${k * 200},0)`}><line x1={0} x2={18} y1={6} y2={6} stroke={c} strokeWidth={2} /><text x={22} y={10}>{t}{dash ? ' (dashed: blocks)' : ''}</text></g>)}
      </g>
      <text x={L} y={h - 6} fill="#444">{a0}</text><text x={w - R - 10} y={h - 6} fill="#444">{a1}</text>
    </svg>
  );
}

function RangeChart({ title, rows, w, unit = '%', zero = 0 }: { title: string; rows: { name: string; v: number[]; color?: string }[]; w: number; unit?: string; zero?: number | null }) {
  const L = 230, R = 170, T = 26, rowH = 30, B = 24;
  const h = T + rows.length * rowH + B;
  const all = rows.flatMap((x) => x.v.filter(Number.isFinite)).concat(zero == null ? [] : [zero]);
  let lo = Math.min(...all), hi = Math.max(...all);
  if (!(hi > lo)) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const X = (v: number) => L + ((v - lo) / (hi - lo)) * (w - L - R);
  const step = niceStep(hi - lo);
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const fmt = (v: number) => (step < 1 ? n1(v, step < 0.1 ? 2 : 1) : n0(v));
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', font: '12px system-ui', marginTop: 6 }}>
      <text x={0} y={14} fontWeight={650} fill="#222">{title}</text>
      {ticks.map((v) => <g key={v}><line x1={X(v)} x2={X(v)} y1={T} y2={h - B} stroke={Math.abs(v - (zero ?? NaN)) < 1e-9 ? '#888' : '#eee'} /><text x={X(v)} y={h - 8} textAnchor="middle" fill="#666">{fmt(v)}{unit}</text></g>)}
      {rows.map((x, i) => {
        const y = T + i * rowH + rowH / 2, c = x.color ?? LGC;
        const p10 = pct(x.v, 10), p50 = pct(x.v, 50), p90 = pct(x.v, 90);
        return <g key={i}>
          <text x={L - 10} y={y + 4} textAnchor="end" fill="#222">{x.name}</text>
          <rect x={X(p10)} y={y - 6} width={Math.max(1, X(p90) - X(p10))} height={12} rx={3} fill={c} opacity={0.22} />
          {x.v.map((v, k) => <circle key={k} cx={X(v)} cy={y} r={2.6} fill={c} opacity={0.65} />)}
          <line x1={X(p50)} x2={X(p50)} y1={y - 9} y2={y + 9} stroke="#111" strokeWidth={2} />
          <text x={w - 4} y={y + 4} textAnchor="end" fill="#555" fontSize={11}>{fmt(p10)} / {fmt(p50)} / {fmt(p90)}{unit}</text>
        </g>;
      })}
    </svg>
  );
}

function LineChart({ title, w, h, xs, xLabel, series, mark }: { title: string; w: number; h: number; xs: number[]; xLabel: string; series: { name: string; color: string; v: number[] }[]; mark?: number }) {
  const L = 64, R = 12, T = 44, B = 36;
  const all = series.flatMap((s) => s.v.filter(Number.isFinite));
  let lo = Math.min(...all), hi = Math.max(...all);
  if (!(hi > lo)) { hi = lo + 1; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const X = (i: number) => L + (xs.length > 1 ? i / (xs.length - 1) : 0.5) * (w - L - R);
  const Y = (v: number) => T + ((hi - v) / (hi - lo)) * (h - T - B);
  const step = niceStep(hi - lo);
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const every = Math.ceil(xs.length / 20);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', font: '12px system-ui' }}>
      <text x={L} y={16} fontWeight={650} fill="#222">{title}</text>
      <g transform={`translate(${L}, 22)`}>{series.map((s, i) => <g key={i} transform={`translate(${i * 170},0)`}><line x1={0} x2={16} y1={6} y2={6} stroke={s.color} strokeWidth={2} /><text x={20} y={10} fill="#444">{s.name}</text></g>)}</g>
      {ticks.map((v) => <g key={v}><line x1={L} x2={w - R} y1={Y(v)} y2={Y(v)} stroke="#eee" /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{step < 1 ? n1(v, step < 0.1 ? 2 : 1) : n0(v)}</text></g>)}
      {mark != null && mark >= 0 && <line x1={X(mark)} x2={X(mark)} y1={T} y2={h - B} stroke="#c0392b" strokeDasharray="4 3" />}
      {series.map((s, k) => { let pen = false; const d = s.v.map((v, i) => { if (!Number.isFinite(v)) { pen = false; return ''; } const q = `${pen ? 'L' : 'M'}${X(i)},${Y(v)}`; pen = true; return q; }).join(''); return <path key={k} d={d} fill="none" stroke={s.color} strokeWidth={2} />; })}
      {xs.map((x, i) => i % every === 0 && <text key={i} x={X(i)} y={h - B + 16} textAnchor="middle" fill="#666">{Number.isInteger(x) ? x : n1(x, 2)}</text>)}
      <text x={(L + w - R) / 2} y={h - 4} textAnchor="middle" fill="#444">{xLabel}</text>
    </svg>
  );
}

function BarChart({ title, w, h, n, stacks, cap, target }: { title: string; w: number; h: number; n: number; stacks: { color: string; v: number[] }[]; cap?: number; target?: number[] }) {
  const L = 56, R = 12, T = 30, B = 26;
  const tot = Array.from({ length: n }, (_, i) => stacks.reduce((a, s) => a + (s.v[i] || 0), 0));
  const hiV = Math.max(...tot, cap ?? 0, ...(target ?? []), 1e-6);
  const st = niceStep(hiV), hi = Math.ceil(hiV / st) * st;
  const cw = (w - L - R) / Math.max(1, n), bw = Math.max(2, cw * 0.7);
  const Y = (v: number) => T + ((hi - v) / hi) * (h - T - B);
  const ticks: number[] = [];
  for (let v = 0; v <= hi + 1e-9; v += st) ticks.push(v);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', font: '12px system-ui' }}>
      <text x={L} y={16} fontWeight={650} fill="#222">{title}</text>
      {ticks.map((v) => <g key={v}><line x1={L} x2={w - R} y1={Y(v)} y2={Y(v)} stroke="#eee" /><text x={L - 6} y={Y(v) + 4} textAnchor="end" fill="#666">{n0(v)}</text></g>)}
      {Array.from({ length: n }, (_, i) => {
        let base = 0;
        return <g key={i}>{stacks.map((s, k) => { const v = s.v[i] || 0; const y0 = base; base += v; return v > 0 ? <rect key={k} x={L + i * cw + (cw - bw) / 2} y={Y(y0 + v)} width={bw} height={Math.max(0, Y(y0) - Y(y0 + v))} fill={s.color} /> : null; })}
          {i % Math.ceil(n / 35) === 0 && <text x={L + (i + 0.5) * cw} y={h - B + 15} textAnchor="middle" fill="#666">{i + 1}</text>}</g>;
      })}
      {cap != null && <><line x1={L} x2={w - R} y1={Y(cap)} y2={Y(cap)} stroke="#333" strokeDasharray="4 3" /><text x={w - R - 4} y={Y(cap) - 4} textAnchor="end" fill="#333">TMM limit {n1(cap)}</text></>}
      {target && <path d={target.map((v, i) => `${i ? 'L' : 'M'}${L + i * cw},${Y(v)}L${L + (i + 1) * cw},${Y(v)}`).join('')} fill="none" stroke="#c0392b" strokeWidth={1.5} />}
    </svg>
  );
}

function niceStep(span: number) {
  const raw = span / 5, mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw)!;
}

/** Steps in run order, for the check before the report. */
export function stepStatus(x: {
  res: boolean; lgStale: boolean; auto: boolean; sh: boolean; shStale: boolean; unc: boolean; uStale: boolean; pb: boolean; pbStale: boolean;
  opt: boolean; optStale: boolean; risk: boolean; riskStale: boolean; sip: boolean; sipStale: boolean;
}): StepStatus[] {
  const st = (have: boolean, stale: boolean) => (!have ? 'missing' : stale ? 'stale' : 'ok') as StepStatus['state'];
  return [
    { name: 'LG pit limit', tab: 'Pit limit (LG)', state: st(x.res, x.lgStale), note: 'run LG pit limit' },
    { name: 'Bench design', tab: 'Pit limit (LG)', state: st(x.auto, x.lgStale), note: 'drawn after each LG run' },
    { name: 'Nested pit shells', tab: 'Pit shells (RF)', state: st(x.sh, x.shStale), note: 'and pick the final pit RF' },
    { name: 'Geological uncertainty', tab: 'Uncertainty', state: st(x.unc, x.uStale), note: 'P10 / P50 / P90 of the pits' },
    { name: 'Pushbacks', tab: 'Pushbacks', state: st(x.pb, x.pbStale), note: 'phases inside the final pit' },
    { name: 'Yearly schedule', tab: 'Schedule', state: st(x.pb, x.pbStale), note: 'follows the pushbacks and the schedule inputs' },
    { name: 'Schedule optimiser', tab: 'Optimiser', state: st(x.opt, x.optStale), note: 'Run optimiser' },
    { name: 'Risk check', tab: 'Optimiser', state: st(x.risk, x.riskStale), note: 'Run risk check (needs Uncertainty)' },
    { name: 'Stochastic schedule (SIP)', tab: 'Optimiser', state: st(x.sip, x.sipStale), note: 'Run stochastic schedule (about 2 min)' },
  ];
}
