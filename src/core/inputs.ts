import type { Inputs } from './types';

/**
 * Generic placeholder defaults (NOT site values; this repo is public).
 * Site values come from the private preset that is encrypted inside the site build.
 */
export const DEFAULT_INPUTS: Inputs = {
  blockSize: 25,
  benchHeight: 15,
  benchRefElevation: 0,
  maxDepth: 1000,

  hwFaceAngle: 65,
  hwBermWidth: 10,
  fwMaxAngle: 30,
  fwMinAngle: 15,
  floorMaxDip: 7,
  slopeLevels: 30,

  coalDensity: 1.35,
  wasteDensity: 2.4,
  recovery: 0.95,
  dilution: 0,
  minThickness: 1,
  oxDepth: 0,
  yieldFrac: 0.7,

  priceUsd: 200,
  fx: 1.35,
  sellingCost: 20,
  miningCost: 4,
  processingCost: 8,

  truckCost: 0.5,
  efhFirstBench: 250,
  efhPerBench: 400,
  efhDownPerBench: 60,
  plantElevation: 0,
  plantDistNorth: 5,
  plantDistSouth: 5,
  wasteDumpElevation: 0,
  wasteSurfaceKm: 2,

  rfMin: 0.3,
  rfMax: 1.2,
  rfStep: 0.05,
  discountRate: 0.08,
  plantCapacity: 5,
  fixedCost: 0,

  uncReal: 20,
  uncSeed: 1,
  uncMapReal: 0,
  uncSource: 'geo',
  priceStart: 0,
  priceMean: 0,
  priceSigma: 0.3,
  priceHalfLife: 2,
  sigmaZ0: 1,
  sigmaZ500: 6,
  sigmaT0: 0.05,
  sigmaT500: 0.25,
  sigmaDepth: 500,
  rangeStrike: 400,
  rangeDip: 200,
  nPushbacks: 5,
  schedRamp: '40, 60, 80',
  schedBcmCap: 100,
  schedLag: 3,
  schedSink: 3,
  schedMaxStock: 2,
  schedMinStock: 0,
  schedShortYears: 2,
  schedMode: 'coal',
  schedTmm: 100,
  schedLife: 25,
  optPenalty: 1,
  optTime: 60,
  optWindow: 1,
  sipTime: 180,
  sipRiskDisc: 0,
  pbMinWidth: 60,
  pbFinalRf: 1,
  pbRfStep: 0.01,
};

export const UNC_KEYS: (keyof Inputs)[] = ['uncReal', 'uncSeed', 'uncMapReal', 'uncSource', 'priceStart', 'priceMean', 'priceSigma', 'priceHalfLife', 'sigmaZ0', 'sigmaZ500', 'sigmaT0', 'sigmaT500', 'sigmaDepth', 'rangeStrike', 'rangeDip'];

/** HW elevation sigma presets (m at topo, m at the reference depth). Assumptions agreed with the user 2026-12-14, not measured. */
export const SIGMA_PRESETS: { name: string; z0: number; z500: number }[] = [
  { name: 'Low', z0: 0.5, z500: 3 },
  { name: 'Mid', z0: 1, z500: 6 },
  { name: 'High', z0: 2, z500: 12 },
];

/** Inputs that only change the nested shells (step 2), not the LG pit, plus display-only ones. */
export const NOT_LG_KEYS: (keyof Inputs)[] = ['rfMin', 'rfMax', 'rfStep', 'discountRate', 'plantCapacity', 'fixedCost', 'wasteDensity', 'uncReal', 'uncSeed', 'uncMapReal', 'uncSource', 'priceStart', 'priceMean', 'priceSigma', 'priceHalfLife', 'sigmaZ0', 'sigmaZ500', 'sigmaT0', 'sigmaT500', 'sigmaDepth', 'rangeStrike', 'rangeDip', 'nPushbacks', 'pbMinWidth', 'pbRfStep', 'pbFinalRf', 'schedRamp', 'schedBcmCap', 'schedLag', 'schedSink', 'schedMaxStock', 'schedMinStock', 'schedShortYears', 'schedMode', 'schedTmm', 'schedLife', 'optPenalty', 'optTime', 'optWindow', 'sipTime', 'sipRiskDisc'];
export const SHELL_KEYS: (keyof Inputs)[] = ['rfMin', 'rfMax', 'rfStep', 'discountRate', 'plantCapacity', 'fixedCost'];
export const PB_KEYS: (keyof Inputs)[] = ['rfMin', 'discountRate', 'plantCapacity', 'pbFinalRf', 'nPushbacks', 'pbMinWidth', 'pbRfStep'];
/** inputs of the schedule only (changing them reruns the schedule, not the pushbacks) */
export const OPT_KEYS: (keyof Inputs)[] = ['optPenalty', 'optTime', 'optWindow'];
export const SIP_KEYS: (keyof Inputs)[] = ['sipTime', 'sipRiskDisc'];
export const SCHED_KEYS: (keyof Inputs)[] = ['schedMode', 'schedRamp', 'schedBcmCap', 'schedTmm', 'schedLife', 'schedLag', 'schedSink', 'schedMaxStock', 'schedMinStock', 'schedShortYears', 'plantCapacity', 'discountRate', 'fixedCost'];

export interface Field {
  k: keyof Inputs;
  label: string;
  unit?: string;
  step?: number;
  min?: number;
  help: string;
  /** a text field (default: number) */
  text?: boolean;
  /** a drop-down of [value, label] */
  options?: [string, string][];
}

/** Whether an input group is used by the current schedule mode (the other mode groups are greyed out). */
export function groupUsed(title: string, inp: Inputs): boolean {
  const m = inp.schedMode || 'coal';
  if (title === 'Schedule mode: meet the coal target') return m === 'coal' || m === 'life';
  if (title === 'Schedule mode: constant TMM') return m === 'tmm';
  if (title === 'Schedule mode: fixed life') return m === 'life';
  return true;
}

export const INPUT_GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: 'Blocks',
    fields: [
      { k: 'blockSize', label: 'Block size (plan)', unit: 'm', step: 5, min: 20, help: 'Plan size of each square block. Smaller = more detail but slower (about 4x the blocks when halved).' },
      { k: 'benchHeight', label: 'Bench height', unit: 'm', help: 'Block height.' },
      { k: 'benchRefElevation', label: 'Bench toe reference', unit: 'm', help: 'One bench toe elevation. All toes are this value plus or minus a multiple of the bench height.' },
      { k: 'maxDepth', label: 'Max depth below topo', unit: 'm', step: 50, help: 'Blocks stop at the lowest seam FW, and never deeper than this below topo.' },
    ],
  },
  {
    title: 'Wall slopes',
    fields: [
      { k: 'hwFaceAngle', label: 'Highwall bench face angle', unit: '°', help: 'Bench face angle on the highwall and end walls (every wall that is not a footwall).' },
      { k: 'hwBermWidth', label: 'Highwall safety bench', unit: 'm', help: 'Safety bench (berm) width left on every bench of the highwall and end walls.' },
      { k: 'fwMaxAngle', label: 'Blast footwall max dip', unit: '°', step: 0.1, help: 'Walls facing down-dip follow the bedding (blast footwall, FW angle = local dip) where the beds dip from the FW rule dip up to this. Steeper beds get the benched highwall.' },
      { k: 'floorMaxDip', label: 'Pit floor max dip', unit: '°', step: 0.5, help: 'Bench design only: pit bottom on the seam FW dipping up to this is labelled floor; steeper is labelled trench floor (coal taken by trench mining). Same surface either way: changes the labels and the floor / trench split, not the pit.' },
      { k: 'fwMinAngle', label: 'FW rule from dip', unit: '°', step: 0.5, help: 'The FW rule applies only where the local bedding dips at least this much; flatter beds cannot slide out of the wall, so the highwall angle is used. Confirm with geotech.' },
      { k: 'slopeLevels', label: 'Slope pattern depth', unit: 'benches', min: 1, help: 'Benches used to build each slope cone. Too few makes the walls steeper than set (the cone coverage below shows by how much); 30 is enough: on a real model the pit stopped changing from 30 benches up (12 left it about 2% too big). More = slower.' },
    ],
  },
  {
    title: 'Coal',
    fields: [
      { k: 'coalDensity', label: 'Coal density (in-situ)', unit: 't/m³', step: 0.01, help: 'All seams.' },
      { k: 'wasteDensity', label: 'Waste density (in-situ)', unit: 't/m³', step: 0.01, help: 'Only used for the strip ratio in tonnes (t waste / t coal).' },
      { k: 'recovery', label: 'Mining recovery', unit: 'fraction', step: 0.01, help: 'Share of in-situ coal that is mined.' },
      { k: 'dilution', label: 'Dilution', unit: 'fraction of ROM', step: 0.01, help: 'Waste in ROM tonnes: ROM = mined coal / (1 - dilution).' },
      { k: 'oxDepth', label: 'Oxidised coal depth', unit: 'm below topo', step: 1, min: 0, help: 'Coal less than this far below topo is treated as waste (weathered / oxidised near the subcrop). 0 = off.' },
      { k: 'minThickness', label: 'Min mineable thickness', unit: 'm', step: 0.1, help: 'Seam intersections thinner than this (vertical, per column) are treated as waste.' },
      { k: 'yieldFrac', label: 'Plant yield', unit: 'clean t / ROM t', step: 0.01, help: '1 t ROM gives this many t of clean coal.' },
    ],
  },
  {
    title: 'Price and costs',
    fields: [
      { k: 'priceUsd', label: 'Clean coal price', unit: 'USD/t', help: 'Clean coal price.' },
      { k: 'fx', label: 'Exchange rate', unit: 'CAD per USD', step: 0.01, help: 'Converts the price to CAD.' },
      { k: 'sellingCost', label: 'Selling cost', unit: 'CAD/clean t', help: 'Rail, port and other selling costs.' },
      { k: 'miningCost', label: 'Mining cost (no haul)', unit: 'CAD/BCM', step: 0.01, help: 'Drill, blast, load, dump. Haul is added separately by distance.' },
      { k: 'processingCost', label: 'Processing cost', unit: 'CAD/ROM t', step: 0.1, help: 'Coal preparation plant cost per ROM tonne.' },
    ],
  },
  {
    title: 'Haul (EFH)',
    fields: [
      { k: 'truckCost', label: 'Truck cost', unit: 'CAD/BCM/EFH km', step: 0.01, help: 'Haul cost per BCM per equivalent flat haul km.' },
      { k: 'efhFirstBench', label: 'EFH, first bench climbed', unit: 'm', help: 'Equivalent flat metres for climbing the first bench.' },
      { k: 'efhPerBench', label: 'EFH, each further bench', unit: 'm', help: 'Equivalent flat metres for each further bench climbed.' },
      { k: 'efhDownPerBench', label: 'EFH per bench down (loaded)', unit: 'm', help: 'Equivalent flat metres for each bench of loaded downhill.' },
      { k: 'plantElevation', label: 'Plant elevation', unit: 'm', help: 'Coal is hauled from the block up or down to this elevation (by benches).' },
      { k: 'plantDistNorth', label: 'Plant distance, north end', unit: 'km', step: 0.5, help: 'Flat haul to the plant from the north end of the coal (changes linearly to the south end).' },
      { k: 'plantDistSouth', label: 'Plant distance, south end', unit: 'km', step: 0.5, help: 'Flat haul to the plant from the south end of the coal.' },
      { k: 'wasteDumpElevation', label: 'Waste dump elevation', unit: 'm', step: 15, help: 'Waste is hauled from the block up or down to this elevation (by benches).' },
      { k: 'wasteSurfaceKm', label: 'Waste flat haul', unit: 'km', step: 0.5, help: 'Flat distance from the pit to the dump, added to the lift.' },
    ],
  },
  {
    title: 'Nested pit shells (step 2)',
    fields: [
      { k: 'rfMin', label: 'Revenue factor, smallest', unit: '× price', step: 0.05, help: 'Smallest shell: the price is multiplied by this factor (costs stay the same).' },
      { k: 'rfMax', label: 'Revenue factor, largest', unit: '× price', step: 0.05, help: 'Largest shell. 1.0 is the LG pit at the price above.' },
      { k: 'rfStep', label: 'Revenue factor step', unit: '× price', step: 0.01, min: 0.01, help: 'One shell per step from the smallest to the largest factor.' },
      { k: 'discountRate', label: 'Discount rate', unit: 'per year', step: 0.01, help: 'For the nested-shell / whole-pit top-down values discounted value of each shell (0.08 = 8%).' },
      { k: 'plantCapacity', label: 'Plant capacity', unit: 'Mt clean / yr', step: 0.5, help: 'Clean coal per year. Sets how many years each shell takes in the nested-shell / whole-pit top-down values. No limit on waste BCM yet.' },
      { k: 'fixedCost', label: 'Fixed cost', unit: 'CAD M / yr', step: 50, help: 'Overheads paid every year the pit is mined, whatever is moved (not already in the unit costs above). Taken off the nested-shell / whole-pit top-down values for each year of the pit life; does not change the shells.' },
    ],
  },
  {
    title: 'Uncertainty: geology and coal price (step 3)',
    fields: [
      { k: 'uncReal', label: 'Realisations', unit: 'count', min: 1, help: 'Number of seam realisations. More = steadier P10 / P90, slower (each one about 1 s).' },
      { k: 'uncSeed', label: 'Random seed', unit: '', help: 'Same seed = same realisations, so runs can be compared.' },
      { k: 'uncSource', label: 'What is uncertain', options: [['geo', 'Geology (seams)'], ['price', 'Coal price'], ['both', 'Geology + coal price']], help: 'Geology: each realisation moves the seams (HW elevation, thickness). Coal price: each realisation is a price path (mean-reverting, inputs below), seams as modelled. Both: realisation k has seam realisation k and price path k. Used by the Uncertainty tab, the schedule risk check and the stochastic schedule.' },
      { k: 'priceStart', label: 'Price at the start', unit: 'USD/t', step: 10, min: 0, help: 'Clean coal price at year 0 of the price paths. 0 = the clean coal price above.' },
      { k: 'priceMean', label: 'Long-run mean price', unit: 'USD/t', step: 10, min: 0, help: 'The price the paths are pulled back to. 0 = the clean coal price above.' },
      { k: 'priceSigma', label: 'Price volatility', unit: 'per year', step: 0.05, min: 0, help: 'Standard deviation of the yearly shock to the log price (0.3 ≈ ±30% in one year, 1σ). Assumption until fitted to price history.' },
      { k: 'priceHalfLife', label: 'Price half-life', unit: 'years', step: 0.5, min: 0.1, help: 'Years for half of the gap between the price and the long-run mean to close (mean reversion speed). Assumption until fitted to price history.' },
      { k: 'uncMapReal', label: 'LG runs for the probability map', unit: 'count', min: 0, help: 'Stage C: this many realisations also get their own LG pit (one LG run each). 0 = off.' },
      { k: 'sigmaZ0', label: 'HW elevation σ at topo', unit: 'm', step: 0.5, help: 'Standard deviation of the seam HW elevation error right under topo. Assumption (no geology data yet); presets Low / Mid / High on the Uncertainty tab.' },
      { k: 'sigmaZ500', label: 'HW elevation σ at reference depth', unit: 'm', step: 0.5, help: 'Standard deviation of the HW elevation error at the reference depth. Grows linearly from the value at topo. Assumption.' },
      { k: 'sigmaT0', label: 'Thickness σ at topo', unit: 'fraction', step: 0.01, help: 'Standard deviation of the local seam thickness error, as a fraction of the thickness. 0.05 = ±5% (1σ). Assumption: no thickness data yet. The Uncertainty tab compares the total coal spread it gives with the GSC 88-21 resource categories.' },
      { k: 'sigmaT500', label: 'Thickness σ at reference depth', unit: 'fraction', step: 0.01, help: 'Local thickness error at the reference depth. Assumption.' },
      { k: 'sigmaDepth', label: 'Reference depth', unit: 'm', step: 50, help: 'σ grows linearly from topo to this depth below topo, and stays constant deeper.' },
      { k: 'rangeStrike', label: 'Variogram range along strike', unit: 'm', step: 50, help: 'Distance along strike over which the errors are correlated (spherical variogram). Assumption from the GSC 88-21 complex geology hole spacing.' },
      { k: 'rangeDip', label: 'Variogram range along dip', unit: 'm', step: 50, help: 'Distance across strike (along dip) over which the errors are correlated. Assumption.' },
    ],
  },
  {
    title: 'Pushbacks (step 4)',
    fields: [
      { k: 'pbFinalRf', label: 'Final pit (revenue factor)', unit: '× price', step: 0.05, min: 0.05, help: 'The pushbacks are cut from the nested shell at this revenue factor (at most 1.0 = the LG pit). Pick it on the Pit shells tab: usually between the whole-pit top-down peak and where the nested-shell order goes flat.' },
      { k: 'nPushbacks', label: 'Number of pushbacks', unit: 'count', min: 1, help: 'The final pit (the RF 1.0 shell = the LG pit) is split into this many phases, mined inside out. Phases can differ in size. A shell increment with more coal than 1/n of the pit is cut into slices along strike; the boundaries are chosen for the highest NPV in phase order (or for equal clean coal), both strike directions tried.' },
      { k: 'pbMinWidth', label: 'Minimum pushback width', unit: 'm', step: 5, min: 0, help: 'On every bench, a phase must be at least this wide between its inner wall (the phase before) and its outer wall. Narrower parts are mined with the phase before (one pass; narrow parts left are counted). 0 = off.' },
      { k: 'pbRfStep', label: 'Revenue factor step for the phase boundaries', unit: '× price', step: 0.01, min: 0.005, help: 'The phase boundaries are chosen from nested shells from the smallest revenue factor (Nested pit shells) up to the final pit in this step. Finer = more choice where one shell adds a lot of coal, but slower.' },
    ],
  },
  {
    title: 'Schedule (step 5): all modes',
    fields: [
      { k: 'schedMode', label: 'Schedule mode', options: [['coal', 'Meet the coal target'], ['tmm', 'Constant TMM'], ['life', 'Fixed life']], help: 'Meet the coal target: coal first, BCM levelled under the mining capacity. Constant TMM: the same BCM every year, coal as it falls. Fixed life: the even coal rate that mines the whole pit in the life asked for. Only the inputs of the chosen mode are used (the others are greyed out).' },
      { k: 'schedRamp', text: true, label: 'Ramp-up (% of plant capacity, year 1, 2, …)', unit: '%', help: 'Clean coal target of the first years as a percent of the plant capacity, separated by commas, e.g. "40, 60, 80" = 40% in year 1, 60% in year 2, 80% in year 3, then 100%. Empty = 100% from year 1.' },
      { k: 'schedLag', label: 'Bench lag between phases', unit: 'benches', min: 0, help: 'A phase mines a bench only when the phase before has finished every bench down to this many benches below it (or is finished).' },
      { k: 'schedSink', label: 'Sinking rate per phase', unit: 'benches/yr', min: 1, help: 'Most new benches a phase may start in one year.' },
      { k: 'schedMinStock', label: 'ROM stockpile minimum', unit: 'Mt clean', step: 0.5, min: 0, help: 'Least clean coal left in the stockpile at the end of each year (e.g. for blending). Each year mines enough coal for the plant plus this; the plant is still fed first, so a year that cannot do both ends below the minimum and is flagged. 0 = off.' },
      { k: 'schedMaxStock', label: 'ROM stockpile maximum', unit: 'Mt clean', step: 0.5, min: 0, help: 'Most clean coal left in the stockpile at the end of a year when the schedule mines ahead of the plant (pre-stripping). Coal mined to meet the target (and the minimum) is never held back by it. In the constant TMM mode a year mines less than the TMM when only coal is left to mine and the stockpile is full.' },
    ],
  },
  {
    title: 'Schedule mode: meet the coal target',
    fields: [
      { k: 'schedShortYears', label: 'Short years accepted for an even TMM', unit: 'years', min: 0, help: 'The even BCM level is the lowest level whose schedule has at most this many more years short of coal than the schedule at the mining capacity. Those few years are flagged instead of raising the BCM of every year to save them. 0 = the level that loses no coal against the capacity.' },
      { k: 'schedBcmCap', label: 'Mining capacity (TMM cap)', unit: 'Mbcm/yr', step: 5, min: 1, help: 'Most BCM (coal + waste) mined in a year, in the meet-the-coal-target and fixed life modes. If the coal target cannot be met under it, the coal comes later and the life gets longer.' },
    ],
  },
  {
    title: 'Schedule mode: constant TMM',
    fields: [
      { k: 'schedTmm', label: 'Constant TMM', unit: 'Mbcm/yr', step: 5, min: 1, help: 'Total material moved (coal + waste BCM) every year. Coal comes out as it falls; the stockpile (between its minimum and maximum) takes what the plant cannot.' },
    ],
  },
  {
    title: 'Schedule mode: fixed life',
    fields: [
      { k: 'schedLife', label: 'Life (years of mining)', unit: 'years', step: 1, min: 1, help: 'Finds the even clean coal rate (at most the plant capacity) whose schedule mines the whole final pit within this many years, with the BCM levelled under the mining capacity. If even the plant capacity is too slow, the shortest possible life is shown and flagged.' },
    ],
  },
  {
    title: 'Schedule optimiser (step 6)',
    fields: [
      { k: 'optPenalty', label: 'Coal shortfall penalty', unit: '× coal margin', step: 0.5, min: 0, help: 'Cost the optimiser puts on each clean t the plant is short of its target (and each t the stockpile ends below its minimum), as a multiple of the coal margin (revenue − processing − selling per clean t). 0 = only the lost time value of the coal counts; higher = keep the plant full even at a lower NPV. The penalty is not in the NPV shown.' },
      { k: 'optTime', label: 'Solver time limit', unit: 's', step: 10, min: 5, help: 'The solver stops after this time and keeps the best schedule found so far (the gap to the best possible is shown).' },
      { k: 'optWindow', label: 'Time window', unit: 'years', step: 1, min: 0, help: 'Each bench may finish at most this many years earlier or later than in the rule schedule (and start at most this many years earlier). Smaller = faster and closer to the rule schedule; larger = more freedom but slower.' },
      { k: 'sipTime', label: 'Stochastic schedule (SIP) time limit', unit: 's', step: 30, min: 10, help: 'The SIP solves the same schedule for all the Uncertainty tab\'s realisations at once, so it is much slower than the optimiser (about 2 minutes on the real model at 40 m). It keeps the best schedule found when the time is up.' },
      { k: 'sipRiskDisc', label: 'Geological risk discount', unit: 'per year', step: 0.05, min: 0, help: 'SIP only: the shortfall penalty of year t is divided by (1 + this)^t, so a short year later in the life costs less and the schedule mines the coal it is surest of first (Ramazan & Dimitrakopoulos). 0 = every year the same (as the optimiser).' },
    ],
  },
];
