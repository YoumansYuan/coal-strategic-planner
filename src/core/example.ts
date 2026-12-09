import { maxClosure } from './maxflow';

/**
 * Small 2D check of the pit solver (a cross-section you can redo in Excel).
 * Grid: columns i = 0..W-1 (left to right), rows j = 0..H-1 (j = 0 at the top). Square blocks, 45 deg walls:
 * block (i, j) needs (i-1, j-1), (i, j-1), (i+1, j-1). Ground outside the section is unknown, so a block that needs a
 * position outside the grid cannot be mined (same rule as the 3D model). Values: waste -1, coal +4, rich coal +8
 * (any units).
 */
export const EXAMPLE_W = 14;
export const EXAMPLE_H = 7;

export function exampleValues(): number[][] {
  // rows of values, [j][i]; a seam dipping right, getting richer at depth
  const v: number[][] = Array.from({ length: EXAMPLE_H }, () => Array(EXAMPLE_W).fill(-1));
  for (let i = 0; i < EXAMPLE_W; i++) {
    const j = Math.floor(i / 2);
    if (j < EXAMPLE_H) v[j][i] = j >= 4 ? 8 : 4;
  }
  // a deep coal pod under the middle: is it worth the extra waste?
  v[6][6] = v[6][7] = 8;
  return v;
}

export interface ExampleResult {
  values: number[][];
  /** M[i][d] = value of column i mined down to row d (d = -1: not mined) */
  M: number[][];
  /** P[i][d] = best value of columns 0..i with column i mined to row d (-Infinity = not allowed) */
  P: number[][];
  /** DP pit depth per column (-1 = not mined) */
  dpDepth: number[];
  dpValue: number;
  /** max-closure pit depth per column */
  lgDepth: number[];
  lgValue: number;
  forbidden: boolean[][];
}

/**
 * 2D Lerchs-Grossmann dynamic programme (1965). Depth d_i of column i, from -1 (not mined) to H-1, and
 * |d_i - d_(i-1)| <= 1 (45 deg). Outside the section depth = -1, so the first and last columns are at most row 0.
 *   M(i, d) = sum of values of column i, rows 0..d
 *   P(0, d) = M(0, d)                              for d <= 0
 *   P(i, d) = M(i, d) + max P(i-1, d')             for d' = d-1, d, d+1
 *   pit value = max P(W-1, d) for d <= 0, then trace back.
 */
export function solveExample(values = exampleValues()): ExampleResult {
  const W = values[0].length;
  const H = values.length;
  const M: number[][] = [];
  const P: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < W; i++) {
    const m = [0];
    for (let d = 0; d < H; d++) m.push(m[d] + values[d][i]);
    M.push(m); // index d + 1
    const p: number[] = [];
    const f: number[] = [];
    for (let d = -1; d < H; d++) {
      if (i === 0) {
        p.push(d <= 0 ? m[d + 1] : -Infinity);
        f.push(-2);
        continue;
      }
      let best = -Infinity;
      let arg = -2;
      for (let dd = d - 1; dd <= d + 1; dd++) {
        if (dd < -1 || dd >= H) continue;
        if (P[i - 1][dd + 1] > best) {
          best = P[i - 1][dd + 1];
          arg = dd;
        }
      }
      p.push(best === -Infinity ? -Infinity : m[d + 1] + best);
      f.push(arg);
    }
    P.push(p);
    from.push(f);
  }
  let dpValue = -Infinity;
  let d = -1;
  for (const dd of [-1, 0])
    if (P[W - 1][dd + 1] > dpValue) {
      dpValue = P[W - 1][dd + 1];
      d = dd;
    }
  const dpDepth = Array(W).fill(-1);
  for (let i = W - 1; i >= 0; i--) {
    dpDepth[i] = d;
    d = from[i][d + 1];
  }

  // the same pit by max closure (the 3D solver's method)
  const id = (i: number, j: number) => j * W + i;
  const n = W * H;
  const forb = new Uint8Array(n);
  const arcs: number[] = [];
  for (let j = 1; j < H; j++)
    for (let i = 0; i < W; i++)
      for (const di of [-1, 0, 1]) {
        const ii = i + di;
        if (ii < 0 || ii >= W) forb[id(i, j)] = 1;
        else arcs.push(id(i, j), id(ii, j - 1));
      }
  for (let j = 1; j < H; j++)
    for (let i = 0; i < W; i++)
      for (const di of [-1, 0, 1]) {
        const ii = i + di;
        if (ii >= 0 && ii < W && forb[id(ii, j - 1)]) forb[id(i, j)] = 1;
      }
  const nodes: number[] = [];
  const w = new Float64Array(n);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      w[id(i, j)] = values[j][i];
      if (!forb[id(i, j)]) nodes.push(id(i, j));
    }
  const pit = maxClosure(n, Int32Array.from(nodes), w, Int32Array.from(arcs));
  const lgDepth = Array(W).fill(-1);
  let lgValue = 0;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++)
      if (pit[id(i, j)]) {
        lgDepth[i] = Math.max(lgDepth[i], j);
        lgValue += values[j][i];
      }
  const forbidden = Array.from({ length: H }, (_, j) => Array.from({ length: W }, (_, i) => !!forb[id(i, j)]));
  return {
    values,
    M,
    P,
    dpDepth,
    dpValue,
    lgDepth,
    lgValue,
    forbidden,
  };
}
