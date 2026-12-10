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
  slopeLevels: 6,

  coalDensity: 1.35,
  wasteDensity: 2.4,
  recovery: 0.95,
  dilution: 0,
  minThickness: 1,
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
};

/** Inputs that only change the nested shells (step 2), not the LG pit, plus display-only ones. */
export const NOT_LG_KEYS: (keyof Inputs)[] = ['rfMin', 'rfMax', 'rfStep', 'discountRate', 'plantCapacity', 'fixedCost', 'wasteDensity'];
export const SHELL_KEYS: (keyof Inputs)[] = ['rfMin', 'rfMax', 'rfStep', 'discountRate', 'plantCapacity', 'fixedCost'];

export interface Field {
  k: keyof Inputs;
  label: string;
  unit?: string;
  step?: number;
  min?: number;
  help: string;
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
      { k: 'hwFaceAngle', label: 'HW bench face angle', unit: '°', help: 'Bench face angle on the highwall and end walls.' },
      { k: 'hwBermWidth', label: 'HW safety bench', unit: 'm', help: 'Safety bench (berm) width left on every bench.' },
      { k: 'fwMaxAngle', label: 'FW angle limit', unit: '°', step: 0.1, help: 'Blasted footwall inter-ramp angle limit. FW angle = min(local bedding dip, this limit), on walls that face down-dip.' },
      { k: 'fwMinAngle', label: 'FW rule from dip', unit: '°', step: 0.5, help: 'The FW rule applies only where the local bedding dips at least this much; flatter beds cannot slide out of the wall, so the HW angle is used. Confirm with geotech.' },
      { k: 'slopeLevels', label: 'Slope pattern depth', unit: 'benches', help: 'Benches used to build each slope cone. More = closer to the true angle, slower.' },
    ],
  },
  {
    title: 'Coal',
    fields: [
      { k: 'coalDensity', label: 'Coal density (in-situ)', unit: 't/m³', step: 0.01, help: 'All seams.' },
      { k: 'wasteDensity', label: 'Waste density (in-situ)', unit: 't/m³', step: 0.01, help: 'Only used for the strip ratio in tonnes (t waste / t coal).' },
      { k: 'recovery', label: 'Mining recovery', unit: 'fraction', step: 0.01, help: 'Share of in-situ coal that is mined.' },
      { k: 'dilution', label: 'Dilution', unit: 'fraction of ROM', step: 0.01, help: 'Waste in ROM tonnes: ROM = mined coal / (1 - dilution).' },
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
      { k: 'rfStep', label: 'Revenue factor step', unit: '× price', step: 0.05, min: 0.01, help: 'One shell per step from the smallest to the largest factor.' },
      { k: 'discountRate', label: 'Discount rate', unit: 'per year', step: 0.01, help: 'For the best / worst case discounted value of each shell (0.08 = 8%).' },
      { k: 'plantCapacity', label: 'Plant capacity', unit: 'Mt clean / yr', step: 0.5, help: 'Clean coal per year. Sets how many years each shell takes in the best / worst case. No limit on waste BCM yet.' },
      { k: 'fixedCost', label: 'Fixed cost', unit: 'CAD M / yr', step: 50, help: 'Overheads paid every year the pit is mined, whatever is moved (not already in the unit costs above). Taken off the best / worst case for each year of the pit life; does not change the shells.' },
    ],
  },
];
