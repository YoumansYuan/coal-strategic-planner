import type { Deposit, Grid, Seam } from './types';
import { cellX, cellY, newSurface } from './grid';

/**
 * Synthetic steeply-dipping coal deposit under a ridge (no real data).
 * Four seams dip east at about 25 degrees; seam C is repeated by a thrust on the west side
 * so the model shows more than one interval per column.
 */
export function makeDemoDeposit(dx = 25): Deposit {
  const W = 2400;
  const H = 1800;
  const grid: Grid = { x0: 500000, y0: 5500000, dx, nx: Math.round(W / dx), ny: Math.round(H / dx) };
  const topo = newSurface(grid);
  const ridgeX = 900;
  for (let j = 0; j < grid.ny; j++)
    for (let i = 0; i < grid.nx; i++) {
      const x = cellX(grid, i) - grid.x0;
      const y = cellY(grid, j) - grid.y0;
      const ridge = 2150 - 0.004 * y + 25 * Math.sin(y / 260);
      const d = x - ridgeX;
      const fall = d < 0 ? 0.42 * -d : 0.3 * d; // steeper west face
      const gully = 35 * Math.exp(-(((y - 1250) / 120) ** 2)) * Math.min(1, Math.max(0, d / 600));
      topo[j * grid.nx + i] = Math.max(1640, ridge - fall - gully + 8 * Math.sin(x / 90) * Math.cos(y / 140));
    }

  const dip = (25 * Math.PI) / 180;
  const tanDip = Math.tan(dip);
  const cosDip = Math.cos(dip);
  // reference horizon (HW of seam A) passes 30 m below the ridge crest at x = 700
  const refZ = (x: number, y: number) => 2110 - tanDip * (x - 700) - 0.003 * y + 18 * Math.sin(y / 400);

  const defs = [
    { name: 'A', offset: 0, thick: 3.0, density: 1.45, yield: 0.62, group: 'PCI', q: { 'Ash %': 10.8, 'VM %': 21, CSN: 2, 'S %': 0.45 }, color: '#e0a030' },
    { name: 'B', offset: -40, thick: 8.0, density: 1.4, yield: 0.68, group: 'HCC', q: { 'Ash %': 8.6, 'VM %': 25, CSN: 7.5, 'S %': 0.55 }, color: '#d04040' },
    { name: 'C', offset: -95, thick: 5.0, density: 1.43, yield: 0.6, group: 'HCC', q: { 'Ash %': 10.4, 'VM %': 27, CSN: 6, 'S %': 0.7 }, color: '#4060d0' },
    { name: 'D', offset: -130, thick: 10.0, density: 1.42, yield: 0.64, group: 'HCC', q: { 'Ash %': 9.3, 'VM %': 23, CSN: 8, 'S %': 0.5 }, color: '#30a060' },
  ];

  const seams: Seam[] = defs.map((d) => ({
    name: d.name,
    density: d.density,
    yield: d.yield,
    group: d.group,
    quality: { ...d.q },
    color: d.color,
    intervals: new Array(grid.nx * grid.ny),
  }));

  for (let j = 0; j < grid.ny; j++)
    for (let i = 0; i < grid.nx; i++) {
      const c = j * grid.nx + i;
      const x = cellX(grid, i) - grid.x0;
      const y = cellY(grid, j) - grid.y0;
      const t = topo[c];
      defs.forEach((d, s) => {
        const list: number[] = [];
        const thick = (d.thick * (1 + 0.18 * Math.sin(x / 210 + s) * Math.cos(y / 330 - s))) / cosDip;
        const push = (hw: number) => {
          const fw = hw - thick;
          if (fw >= t) return; // eroded
          list.push(fw, Math.min(hw, t));
        };
        push(refZ(x, y) + d.offset / cosDip);
        // thrust repeat of seam C west of x = 650 (hanging wall block moved up 55 m)
        if (d.name === 'C' && x < 650 + 0.15 * (y - 900)) push(refZ(x, y) + d.offset / cosDip + 55);
        list.sort((a, b) => a - b);
        seams[s].intervals[c] = list;
      });
    }

  return {
    name: 'Synthetic ridge (demo)',
    grid,
    topo,
    seams,
    qualityNames: ['Ash %', 'VM %', 'CSN', 'S %'],
  };
}
