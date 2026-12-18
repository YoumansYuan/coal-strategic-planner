import { createContext, useContext, useEffect, useRef, useState } from 'react';

/** What is running and how far it is, from the worker's progress messages. */
export interface RunState {
  busy: string | null;
  /** which run: lg, shells, unc, pb, opt, risk, sip, report */
  job: string | null;
  /** share done 0..1 (null = unknown); with `to` and `limitS` the bar moves with the clock towards `to` over limitS seconds */
  frac: number | null;
  to: number | null;
  limitS: number | null;
  /** when this progress message came (ms, performance.now) and when the run started */
  at: number;
  start: number;
}
export const RunContext = createContext<RunState>({ busy: null, job: null, frac: null, to: null, limitS: null, at: 0, start: 0 });

const fmt = (s: number) => (s < 60 ? `${Math.floor(s)} s` : `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, '0')} s`);

/**
 * Progress bar for the run in progress; shows nothing when idle. `job` limits it to one kind of run (the bar next to
 * that run's button); `compact` is the small one in the top bar.
 */
export function RunProgress({ job, compact }: { job?: string | string[]; compact?: boolean }) {
  const st = useContext(RunContext);
  const [, tick] = useState(0);
  const shown = useRef({ start: -1, f: 0 });
  const on = !!st.busy && (!job || (st.job !== null && (Array.isArray(job) ? job : [job]).includes(st.job)));
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(id);
  }, [on]);
  if (!on) return null;
  const now = performance.now();
  let f: number | null = st.frac;
  if (f !== null && st.to !== null && st.limitS) f += (st.to - f) * Math.min(1, (now - st.at) / 1000 / st.limitS);
  // never move back within one run
  if (shown.current.start !== st.start) shown.current = { start: st.start, f: 0 };
  if (f !== null) { f = Math.max(f, shown.current.f); shown.current.f = f; }
  const elapsed = (now - st.start) / 1000;
  const pct = f === null ? null : Math.round(f * 100);
  return (
    <div className={`runprog${compact ? ' compact' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined} aria-label={st.busy ?? ''} title={compact ? st.busy ?? '' : undefined}>
      <div className="runprog-track">
        <div className={`runprog-fill${f === null ? ' indet' : ''}`} style={f === null ? undefined : { width: `${(f * 100).toFixed(1)}%` }} />
      </div>
      <span className="runprog-text">
        {pct !== null && <b>{pct}% </b>}{compact ? null : st.busy} <span className="muted">· {fmt(elapsed)}</span>
      </span>
    </div>
  );
}

/** Bar with no share known (a step that reports no progress, e.g. the bench design after LG). */
export function BusyBar({ text }: { text: string }) {
  return (
    <div className="runprog">
      <div className="runprog-track"><div className="runprog-fill indet" /></div>
      <span className="runprog-text">{text}</span>
    </div>
  );
}
