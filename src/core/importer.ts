import type { Deposit, Grid, Seam, Surface } from './types';
import type { DxfFile, Tri } from './dxf';
import { fillHoles, fitDip, newSurface } from './grid';

/** All triangles of a DXF (optionally of some layers). */
export function trisOf(f: DxfFile, layers?: string[]): Tri[] {
  const out: Tri[] = [];
  for (const [name, l] of f.layers) if (!layers || layers.includes(name)) for (const t of l.tris) out.push(t); // no spread: large files overflow the call stack
  return out;
}

/**
 * Vertical ray cast: for every column centre, find the elevations where the vertical line crosses each triangle
 * (barycentric test in plan, then plane interpolation). Calls hit(column, z).
 */
export function castColumns(g: Grid, tris: Tri[], hit: (c: number, z: number) => void): void {
  // faces with a vertex far outside the grid are export errors (seen: stray vertices at E 3.48M, N 2k); a face like
  // that would slice across the whole model and break the FW/HW pairing, so it is skipped
  const m = 1000;
  const gx1 = g.x0 + g.nx * g.dx + m, gy1 = g.y0 + g.ny * g.dx + m;
  for (const t of tris) {
    const minX = Math.min(t.ax, t.bx, t.cx), maxX = Math.max(t.ax, t.bx, t.cx);
    const minY = Math.min(t.ay, t.by, t.cy), maxY = Math.max(t.ay, t.by, t.cy);
    if (minX < g.x0 - m || minY < g.y0 - m || maxX > gx1 || maxY > gy1) continue;
    const i0 = Math.max(0, Math.ceil((minX - g.x0) / g.dx - 0.5));
    const i1 = Math.min(g.nx - 1, Math.floor((maxX - g.x0) / g.dx - 0.5));
    const j0 = Math.max(0, Math.ceil((minY - g.y0) / g.dx - 0.5));
    const j1 = Math.min(g.ny - 1, Math.floor((maxY - g.y0) / g.dx - 0.5));
    const det = (t.by - t.cy) * (t.ax - t.cx) + (t.cx - t.bx) * (t.ay - t.cy);
    if (Math.abs(det) < 1e-12) continue; // vertical face: no plan area
    for (let j = j0; j <= j1; j++) {
      const y = g.y0 + (j + 0.5) * g.dx;
      for (let i = i0; i <= i1; i++) {
        const x = g.x0 + (i + 0.5) * g.dx;
        const l1 = ((t.by - t.cy) * (x - t.cx) + (t.cx - t.bx) * (y - t.cy)) / det;
        const l2 = ((t.cy - t.ay) * (x - t.cx) + (t.ax - t.cx) * (y - t.cy)) / det;
        const l3 = 1 - l1 - l2;
        const e = -1e-9;
        if (l1 < e || l2 < e || l3 < e) continue;
        hit(j * g.nx + i, l1 * t.az + l2 * t.bz + l3 * t.cz);
      }
    }
  }
}

/** Surface = highest crossing per column (topo, pit shell). Points only (contours): nearest-point fill. */
export function surfaceFrom(g: Grid, f: DxfFile, fill = true): Surface {
  const s = newSurface(g);
  const tris = trisOf(f);
  castColumns(g, tris, (c, z) => {
    if (Number.isNaN(s[c]) || z > s[c]) s[c] = z;
  });
  if (!tris.length) {
    for (const l of f.layers.values())
      for (const p of l.points) {
        const i = Math.floor((p.x - g.x0) / g.dx);
        const j = Math.floor((p.y - g.y0) / g.dx);
        if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
        const c = j * g.nx + i;
        if (Number.isNaN(s[c]) || p.z > s[c]) s[c] = p.z;
      }
  }
  return fill ? fillHoles(g, s) : s;
}

/**
 * Seam solid -> [FW, HW] intervals per column. A closed solid is crossed an even number of times by a vertical line:
 * sorted crossings z1 < z2 < z3 < z4 ... give intervals [z1,z2], [z3,z4] (a repeated seam gives two intervals).
 * Near-duplicate crossings (shared triangle edges) are merged first.
 */
export function intervalsFromSolid(g: Grid, f: DxfFile): number[][] {
  const hits: number[][] = Array.from({ length: g.nx * g.ny }, () => []);
  castColumns(g, trisOf(f), (c, z) => hits[c].push(z));
  return hits.map((h) => {
    h.sort((a, b) => a - b);
    const u: number[] = [];
    for (const z of h) if (!u.length || z - u[u.length - 1] > 1e-3) u.push(z);
    const out: number[] = [];
    for (let q = 0; q + 1 < u.length; q += 2) out.push(u[q], u[q + 1]);
    return out;
  });
}

export function gridFor(bboxes: DxfFile['bbox'][], dx: number): Grid {
  const xmin = Math.min(...bboxes.map((b) => b.xmin));
  const xmax = Math.max(...bboxes.map((b) => b.xmax));
  const ymin = Math.min(...bboxes.map((b) => b.ymin));
  const ymax = Math.max(...bboxes.map((b) => b.ymax));
  const x0 = Math.floor(xmin / dx) * dx;
  const y0 = Math.floor(ymin / dx) * dx;
  return { x0, y0, dx, nx: Math.ceil((xmax - x0) / dx), ny: Math.ceil((ymax - y0) / dx) };
}

export interface SeamInput {
  name: string;
  dxf: DxfFile;
  density: number;
  yield: number;
  group: string;
  quality: Record<string, number>;
  color: string;
}

/** Build a deposit from parsed DXFs. Grid covers the topo extent (seams are clipped to topo). */
export function depositFromDxf(
  name: string,
  topo: DxfFile,
  seamsIn: SeamInput[],
  dx: number,
  pit?: DxfFile,
): { deposit: Deposit; dip: number; dipAzimuth: number; warnings: string[] } {
  const warnings: string[] = [];
  const grid = gridFor([topo.bbox], dx);
  const cells = grid.nx * grid.ny;
  if (cells > 2_000_000) warnings.push(`Grid has ${cells.toLocaleString()} columns; use a larger cell size.`);
  const t = surfaceFrom(grid, topo);
  const seams: Seam[] = seamsIn.map((s) => {
    const iv = intervalsFromSolid(grid, s.dxf).map((list, c) => {
      const out: number[] = [];
      for (let q = 0; q + 1 < list.length; q += 2) {
        const hw = Math.min(list[q + 1], t[c]);
        if (hw > list[q]) out.push(list[q], hw);
      }
      return out;
    });
    const n = iv.filter((l) => l.length).length;
    if (!n) warnings.push(`Seam ${s.name}: no closed solid found inside the topo extent (check that it is a 3DFACE/polyface solid).`);
    return { name: s.name, density: s.density, yield: s.yield, group: s.group, quality: s.quality, color: s.color, intervals: iv };
  });
  let pitShell: Surface | undefined;
  if (pit) {
    pitShell = surfaceFrom(grid, pit, false);
  }
  // seam dip from the HW of the thickest seam
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  const main = seams.reduce((a, s) => (count(s) > count(a) ? s : a), seams[0]);
  if (main)
    main.intervals.forEach((l, c) => {
      if (!l.length || c % 7) return;
      const i = c % grid.nx;
      const j = (c - i) / grid.nx;
      xs.push(grid.x0 + (i + 0.5) * dx);
      ys.push(grid.y0 + (j + 0.5) * dx);
      zs.push(l[l.length - 1]);
    });
  const { dip, azimuth } = fitDip(xs, ys, zs);
  const qualityNames = [...new Set(seamsIn.flatMap((s) => Object.keys(s.quality)))];
  return { deposit: { name, grid, topo: t, pitShell, seams, qualityNames }, dip, dipAzimuth: azimuth, warnings };
}

function count(s: Seam) {
  let n = 0;
  for (const l of s.intervals) if (l.length) n++;
  return n;
}
