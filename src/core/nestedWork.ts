/**
 * Progress through nested pit solves (the largest and smallest pit first, then divide and conquer between solved
 * pits) by expected work rather than by count: one max-closure solve on B free blocks takes about B^1.3, so the first
 * few solves are most of the time. Used only for the progress bar; it changes no result.
 */
const ALPHA = 1.3;
/** Expected work of the divide and conquer over m shell intervals holding B blocks (halving both at each level). */
export function splitWork(B: number, m: number): number {
  if (m < 2 || B <= 0) return 0;
  const a = m >> 1;
  return Math.pow(B, ALPHA) + splitWork(B / 2, a) + splitWork(B / 2, m - a);
}
export const solveWork = (B: number) => Math.pow(Math.max(0, B), ALPHA);

/** Count of blocks in a pit flag array. */
export function pitCount(p: Uint8Array | undefined): number {
  if (!p) return 0;
  let n = 0;
  for (let i = 0; i < p.length; i++) n += p[i];
  return n;
}

/**
 * Divide and conquer between solved pits lo and hi (exclusive), reporting progress over [fa, fb].
 * `solveMid(mid, lo, hi, frac)` solves shell mid between them and is told the share done when it starts.
 */
export function splitWithProgress(lo: number, hi: number, fa: number, fb: number, count: (s: number) => number, solveMid: (mid: number, lo: number, hi: number, frac: number) => void) {
  if (hi - lo < 2) return;
  const mid = (lo + hi) >> 1;
  const B = Math.max(0, count(hi) - count(lo));
  const total = splitWork(B, hi - lo);
  const own = total > 0 ? (fb - fa) * (solveWork(B) / total) : 0;
  solveMid(mid, lo, hi, fa);
  const w1 = splitWork(Math.max(0, count(mid) - count(lo)), mid - lo);
  const w2 = splitWork(Math.max(0, count(hi) - count(mid)), hi - mid);
  const rest = fb - fa - own;
  const f1 = w1 + w2 > 0 ? rest * (w1 / (w1 + w2)) : rest / 2;
  splitWithProgress(lo, mid, fa + own, fa + own + f1, count, solveMid);
  splitWithProgress(mid, hi, fa + own + f1, fb, count, solveMid);
}
