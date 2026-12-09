import type { Grid } from './types';

/** A pit limit boundary: closed outlines in plan (project coordinates). The pit must stay inside (any of) them. */
export interface PitLimit {
  name: string;
  polys: { x: number[]; y: number[] }[];
}

/** Ray-casting point-in-polygon test (polygon treated as closed). */
export function insidePoly(px: number, py: number, x: ArrayLike<number>, y: ArrayLike<number>): boolean {
  let inside = false;
  for (let i = 0, j = x.length - 1; i < x.length; j = i++) {
    if (y[i] > py !== y[j] > py && px < ((x[j] - x[i]) * (py - y[i])) / (y[j] - y[i]) + x[i]) inside = !inside;
  }
  return inside;
}

/** Per column: 1 if the column centre is inside any outline of the limit. */
export function limitMask(g: Grid, lim: PitLimit): Uint8Array {
  const m = new Uint8Array(g.nx * g.ny);
  for (let j = 0; j < g.ny; j++)
    for (let i = 0; i < g.nx; i++) {
      const x = g.x0 + (i + 0.5) * g.dx;
      const y = g.y0 + (j + 0.5) * g.dx;
      for (const p of lim.polys)
        if (insidePoly(x, y, p.x, p.y)) {
          m[j * g.nx + i] = 1;
          break;
        }
    }
  return m;
}

/** Plan area (m2) of an outline (shoelace). */
export function polyArea(x: ArrayLike<number>, y: ArrayLike<number>): number {
  let a = 0;
  for (let i = 0, j = x.length - 1; i < x.length; j = i++) a += (x[j] + x[i]) * (y[j] - y[i]);
  return Math.abs(a / 2);
}
