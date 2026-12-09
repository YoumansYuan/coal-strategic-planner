import type { Deposit, Settings } from './types';

/** Settings actually used by a run: blend targets drop out when blending is switched off. */
export function effectiveSettings(st: Settings): Settings {
  let s = st.blendEnabled ? st : { ...st, blend: [] };
  if (!st.bcmLimitsEnabled) s = { ...s, bcmMin: 0, bcmMax: 1e5 };
  return s;
}

/** Deposit actually used by a run: one density and yield for every seam unless per-seam values are switched on. */
export function effectiveDeposit(dep: Deposit, st: Settings): Deposit {
  if (st.seamPropsEnabled) return dep;
  return { ...dep, seams: dep.seams.map((s) => ({ ...s, density: st.coalDensity, yield: st.coalYield })) };
}
