export const M = (v: number, d = 1) => (Number.isFinite(v) ? (v / 1e6).toFixed(d) : '–');
export const money = (v: number) => (Number.isFinite(v) ? `$${(v / 1e6).toFixed(0)}M` : '–');
export const pct = (v: number | null, d = 1) => (v === null || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(d)}%`);
export const f = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '–');
export const PHASE_COLORS = ['#c0392b', '#e67e22', '#d4ac0d', '#27ae60', '#16a085', '#2980b9', '#8e44ad', '#7f8c8d', '#d35400', '#2c3e50'];
