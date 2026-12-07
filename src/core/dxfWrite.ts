import type { Grid, Surface } from './types';

/** Write surfaces as 3DFACE triangles (used for the demo download and for tests). */
export function surfacesToDxf(g: Grid, layers: { name: string; z: (i: number, j: number) => number }[]): string {
  const out: string[] = ['0', 'SECTION', '2', 'ENTITIES'];
  const f = (v: number) => v.toFixed(3);
  for (const L of layers)
    for (let j = 0; j < g.ny - 1; j++)
      for (let i = 0; i < g.nx - 1; i++) {
        const P = [
          [i, j],
          [i + 1, j],
          [i + 1, j + 1],
          [i, j + 1],
        ].map(([a, b]) => [g.x0 + (a + 0.5) * g.dx, g.y0 + (b + 0.5) * g.dx, L.z(a, b)]);
        if (P.some((p) => !Number.isFinite(p[2]))) continue;
        for (const t of [
          [0, 1, 2],
          [0, 2, 3],
        ]) {
          out.push('0', '3DFACE', '8', L.name);
          const pts = [...t, t[2]];
          pts.forEach((q, k) => out.push(String(10 + k), f(P[q][0]), String(20 + k), f(P[q][1]), String(30 + k), f(P[q][2])));
        }
      }
  out.push('0', 'ENDSEC', '0', 'EOF');
  return out.join('\n');
}

export const surfaceLayer = (g: Grid, s: Surface, name: string) => ({ name, z: (i: number, j: number) => s[j * g.nx + i] });
