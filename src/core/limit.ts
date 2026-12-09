import type { Grid } from './types';

/** A pit limit boundary: closed outlines in plan (project coordinates). The pit must stay inside (any of) them. */
export interface PitLimit {
  name: string;
  polys: { x: number[]; y: number[] }[];
  /** outlines that did not close on themselves */
  open?: number;
  /** DXF polylines / lines the outlines were joined from */
  pieces?: number;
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

type P = { x: number; y: number };

/**
 * Join polyline pieces that share end points (within tol metres) into outlines. A boundary drawn as several
 * polylines or LINEs is one outline; closing each piece on its own would cut chords across the pit.
 * Returns the joined outlines and whether each one closes on itself.
 */
export function chainOutlines(pieces: P[][], tol = 0.5): { pts: P[]; closed: boolean }[] {
  const near = (a: P, b: P) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
  const left = pieces.filter((p) => p.length >= 2).map((p) => p.slice());
  const out: { pts: P[]; closed: boolean }[] = [];
  while (left.length) {
    let chain = left.pop()!;
    let parts = 1;
    for (let grew = true; grew && !near(chain[0], chain[chain.length - 1]); ) {
      grew = false;
      for (let q = 0; q < left.length; q++) {
        const p = left[q];
        const a = chain[0], z = chain[chain.length - 1];
        if (near(z, p[0])) chain = chain.concat(p.slice(1));
        else if (near(z, p[p.length - 1])) chain = chain.concat(p.slice(0, -1).reverse());
        else if (near(a, p[p.length - 1])) chain = p.slice(0, -1).concat(chain);
        else if (near(a, p[0])) chain = p.slice(1).reverse().concat(chain);
        else continue;
        left.splice(q, 1);
        parts++;
        grew = true;
        break;
      }
    }
    const closed = chain.length >= 3 && near(chain[0], chain[chain.length - 1]);
    if (closed) chain = chain.slice(0, -1);
    // a single polyline that was not joined to anything is taken as closed (LWPOLYLINE closed flag, no repeated start)
    out.push({ pts: chain, closed: closed || (chain.length >= 3 && parts === 1) });
  }
  return out;
}
