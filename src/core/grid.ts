import type { Grid, Surface } from './types';

export const cellX = (g: Grid, i: number) => g.x0 + (i + 0.5) * g.dx;
export const cellY = (g: Grid, j: number) => g.y0 + (j + 0.5) * g.dx;
export const colIndex = (g: Grid, i: number, j: number) => j * g.nx + i;

export function newSurface(g: Grid, fill = NaN): Surface {
  return new Float64Array(g.nx * g.ny).fill(fill);
}

/** Bilinear sample of a surface at (x, y); NaN outside. */
export function sampleSurface(g: Grid, s: Surface, x: number, y: number): number {
  const fx = (x - g.x0) / g.dx - 0.5;
  const fy = (y - g.y0) / g.dx - 0.5;
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fy);
  if (i0 < -1 || j0 < -1 || i0 > g.nx - 1 || j0 > g.ny - 1) return NaN;
  const tx = fx - i0;
  const ty = fy - j0;
  let sum = 0;
  let w = 0;
  for (const [di, dj, ww] of [
    [0, 0, (1 - tx) * (1 - ty)],
    [1, 0, tx * (1 - ty)],
    [0, 1, (1 - tx) * ty],
    [1, 1, tx * ty],
  ] as const) {
    const i = i0 + di;
    const j = j0 + dj;
    if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
    const v = s[j * g.nx + i];
    if (Number.isNaN(v) || ww === 0) continue;
    sum += v * ww;
    w += ww;
  }
  return w > 0 ? sum / w : NaN;
}

/** Fill NaN holes by repeated neighbour averaging (used after rasterising sparse data). */
export function fillHoles(g: Grid, s: Surface, maxIter = 200): Surface {
  const out = Float64Array.from(s);
  for (let it = 0; it < maxIter; it++) {
    let changed = 0;
    const prev = Float64Array.from(out);
    for (let j = 0; j < g.ny; j++)
      for (let i = 0; i < g.nx; i++) {
        const c = j * g.nx + i;
        if (!Number.isNaN(prev[c])) continue;
        let sum = 0;
        let n = 0;
        for (const [di, dj] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const ii = i + di;
          const jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= g.nx || jj >= g.ny) continue;
          const v = prev[jj * g.nx + ii];
          if (!Number.isNaN(v)) {
            sum += v;
            n++;
          }
        }
        if (n > 0) {
          out[c] = sum / n;
          changed++;
        }
      }
    if (!changed) break;
  }
  return out;
}

/** Least-squares plane fit z = a + b x + c y through points; returns dip (deg) and dip azimuth (deg from north). */
export function fitDip(xs: number[], ys: number[], zs: number[]): { dip: number; azimuth: number } {
  const n = xs.length;
  if (n < 3) return { dip: 0, azimuth: 0 };
  let mx = 0,
    my = 0,
    mz = 0;
  for (let k = 0; k < n; k++) {
    mx += xs[k];
    my += ys[k];
    mz += zs[k];
  }
  mx /= n;
  my /= n;
  mz /= n;
  let sxx = 0,
    syy = 0,
    sxy = 0,
    sxz = 0,
    syz = 0;
  for (let k = 0; k < n; k++) {
    const dx = xs[k] - mx;
    const dy = ys[k] - my;
    const dz = zs[k] - mz;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    sxz += dx * dz;
    syz += dy * dz;
  }
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-9) return { dip: 0, azimuth: 0 };
  const b = (sxz * syy - syz * sxy) / det; // dz/dx
  const c = (syz * sxx - sxz * sxy) / det; // dz/dy
  const grad = Math.hypot(b, c);
  const dip = (Math.atan(grad) * 180) / Math.PI;
  // dip direction = direction of steepest descent = -(b, c); azimuth from north (y) clockwise
  let az = (Math.atan2(-b, -c) * 180) / Math.PI;
  if (az < 0) az += 360;
  return { dip, azimuth: az };
}
