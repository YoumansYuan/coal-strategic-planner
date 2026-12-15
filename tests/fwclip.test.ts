import { describe, expect, it } from 'vitest';
import { clipFwArcs, slopePattern, type SlopeCase } from '../src/core/slopes';

describe('blast footwall arcs follow the beds', () => {
  const hw = 45;
  const sc: SlopeCase = { fw: 15, upDipAz: 90 }; // flat FW wall facing west, beds rise to the east
  const base = slopePattern(hw, sc, 15, 40, 30);
  const setup = (steepFrom: number) => {
    const nx = 60, ny = 61;
    const fwAngle = new Float64Array(nx * ny).fill(15);
    for (let j = 0; j < ny; j++) for (let i = steepFrom; i < nx; i++) fwAngle[j * nx + i] = NaN; // steeper beds: highwall
    const patternOf = new Int32Array(nx * ny).fill(1);
    const patterns = [slopePattern(hw, { fw: null, upDipAz: 0 }, 15, 40, 30), base];
    const cases: SlopeCase[] = [{ fw: null, upDipAz: 0 }, sc];
    clipFwArcs(nx, ny, patternOf, patterns, cases, fwAngle);
    return { nx, patternOf, patterns, cases };
  };
  it('keeps every arc where the beds keep their dip', () => {
    const { patternOf, patterns } = setup(60);
    expect(patterns.length).toBe(2);
    expect(patternOf.every((q) => q === 1)).toBe(true);
    expect(patterns[1].length).toBe(base.length);
  });
  it('drops arcs that cross steeper beds, so no arc jumps past them', () => {
    const { nx, patternOf, patterns, cases } = setup(10);
    const c = 30 * nx + 5; // 5 columns west of the steep beds
    const p = patterns[patternOf[c]];
    expect(p.length).toBeLessThan(base.length);
    expect(Math.max(...p.map((o) => o.di))).toBeLessThanOrEqual(5); // may land on the first steep column, not jump past it
    expect(cases[patternOf[c]]).toEqual(sc);
  });
  it('keeps the arcs into the next (steeper) column, so the wall never goes vertical there', () => {
    const { nx, patternOf, patterns } = setup(10);
    const p = patterns[patternOf[30 * nx + 9]];
    expect(p.some((o) => o.di === 1 && o.dj === 0)).toBe(true);
  });
});
