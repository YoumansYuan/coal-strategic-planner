export const M = (v: number, d = 1) => (Number.isFinite(v) ? (v / 1e6).toFixed(d) : '–');
export const money = (v: number) => (Number.isFinite(v) ? `$${(v / 1e6).toFixed(0)}M` : '–');
export const pct = (v: number | null, d = 1) => (v === null || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(d)}%`);
export const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '–');
export const PHASE_COLORS = ['#c0392b', '#e67e22', '#d4ac0d', '#27ae60', '#16a085', '#2980b9', '#8e44ad', '#7f8c8d', '#d35400', '#2c3e50'];

export function fmtTime(s: number): string {
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  if (s < 3600) return `${(s / 60).toFixed(s < 600 ? 1 : 0)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}
