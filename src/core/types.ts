// Core data types. Units: metres, tonnes, BCM (bank cubic metres), CAD unless stated.

/** Regular plan grid of columns. Cell (i, j) centre = (x0 + (i + 0.5) * dx, y0 + (j + 0.5) * dx). */
export interface Grid {
  x0: number;
  y0: number;
  dx: number;
  nx: number;
  ny: number;
}

/** A surface sampled at column centres. NaN = no data. */
export type Surface = Float64Array;

/** Per-column list of [FW, HW] elevation intervals for one seam (HW > FW).
 *  More than one interval in a column means the seam is repeated (thrust, fold). */
export type IntervalColumn = number[]; // flat [fw0, hw0, fw1, hw1, ...]

export interface Seam {
  name: string;
  /** intervals per column, length nx*ny */
  intervals: IntervalColumn[];
  color: string;
}

/** The geology the planner works on: topo, seams and (optionally) the designed pit shell for comparison. */
export interface Deposit {
  name: string;
  grid: Grid;
  topo: Surface;
  /** designed final pit (e.g. from Hexagon), for comparison only; NaN where absent */
  pitShell?: Surface;
  seams: Seam[];
}

/** A dump toe outline: closed polyline, vertices in order (kept in the site model; not used by step 1). */
export interface DumpArea {
  name: string;
  x: number[];
  y: number[];
  z: number[];
}

/** Every number the pit limit (LG) step uses. All editable in the Inputs tab. */
export interface Inputs {
  // --- blocks ---
  blockSize: number; // m, plan size of a block (square)
  benchHeight: number; // m (15)
  benchRefElevation: number; // m, a bench toe elevation; toes at ref +/- k x bench height
  maxDepth: number; // m, deepest block below topo (blocks also stop at the lowest seam FW)
  // --- slopes ---
  hwFaceAngle: number; // deg, bench face angle (highwall / end walls)
  hwBermWidth: number; // m, safety bench width
  fwMaxAngle: number; // deg, steepest bedding dip a blast footwall follows; steeper beds get the highwall
  floorMaxDip: number; // deg, bench design: pit floor on the seam FW up to this dip, steeper = trench floor (label only)
  fwMinAngle: number; // deg, lowest FW angle used where bedding is almost flat
  slopeLevels: number; // benches used to build each slope pattern
  // --- coal ---
  coalDensity: number; // t/m3 in-situ
  wasteDensity: number; // t/m3 in-situ, for strip ratio in tonnes
  recovery: number; // fraction of in-situ coal mined
  dilution: number; // fraction of ROM tonnes that is waste
  minThickness: number; // m, thinner seam intersections in a column are waste
  oxDepth: number; // m below topo: coal above topo - oxDepth is waste (oxidised), 0 = off
  yieldFrac: number; // clean t / ROM t
  // --- economics (CAD) ---
  priceUsd: number; // USD per clean t
  fx: number; // CAD per USD
  sellingCost: number; // CAD per clean t (rail, port)
  miningCost: number; // CAD per BCM, load and dump, no haul
  processingCost: number; // CAD per ROM t
  // --- haul (CAD per BCM per EFH km) ---
  truckCost: number;
  efhFirstBench: number; // m EFH for the first bench climbed
  efhPerBench: number; // m EFH for each further bench climbed
  efhDownPerBench: number; // m EFH per bench descended (loaded)
  plantElevation: number; // m
  plantDistNorth: number; // km, surface haul to the plant from the north end of the pit
  plantDistSouth: number; // km, from the south end
  wasteDumpElevation: number; // m, elevation where waste is dumped
  wasteSurfaceKm: number; // km, flat haul from the pit to the dump
  // --- nested pit shells (step 2) ---
  rfMin: number; // smallest revenue factor
  rfMax: number; // largest revenue factor
  rfStep: number; // revenue factor step
  discountRate: number; // per year, fraction
  plantCapacity: number; // Mt clean coal per year (sets the time in best / worst case)
  fixedCost: number; // CAD M per year while the pit is mined (best / worst case only)
  // --- geological uncertainty (step 3) ---
  uncReal: number; // number of seam realisations
  uncSeed: number; // random seed (same seed = same realisations)
  uncMapReal: number; // realisations that also get their own LG run (Stage C probability map), 0 = off
  uncSource: string; // 'geo' | 'price' | 'both': what varies between realisations
  priceStart: number; // USD per clean t at year 0 (0 = the clean coal price)
  priceMean: number; // USD per clean t, long-run mean (0 = the clean coal price)
  priceSigma: number; // yearly shock of the log price (standard deviation)
  priceHalfLife: number; // years for half of a price gap to the mean to close
  sigmaZ0: number; // m, HW elevation standard deviation at topo
  sigmaZ500: number; // m, HW elevation standard deviation at the reference depth
  sigmaT0: number; // fraction, seam thickness standard deviation at topo
  sigmaT500: number; // fraction, at the reference depth
  sigmaDepth: number; // m, reference depth (sigma grows linearly to it, constant below)
  rangeStrike: number; // m, variogram range along strike
  rangeDip: number; // m, variogram range along dip
  // --- pushbacks (step 4) ---
  nPushbacks: number; // number of phases the final (RF 1.0) pit is split into
  pbMinWidth: number; // m, minimum pushback width (plan distance between a phase's inner and outer wall on a bench)
  pbFinalRf: number; // revenue factor of the final pit the pushbacks are cut from (1 = the LG pit)
  pbRfStep: number; // revenue factor step of the fine shells the phase boundaries are chosen from
  // --- schedule (step 5) ---
  schedRamp: string; // ramp-up: percent of the plant capacity in years 1, 2, ... (100% after), e.g. "40, 60, 80"
  schedBcmCap: number; // Mbcm per year, mining capacity
  schedLag: number; // benches a phase must stay behind the phase before
  schedSink: number; // new benches a phase may start per year
  schedMaxStock: number; // Mt clean coal, most coal kept in the ROM stockpile at year end beyond what the plant takes (pre-stripping limit)
  schedShortYears: number; // years the even BCM level may leave short (flagged) beyond those short even at the cap
  schedMinStock: number; // Mt clean coal, least coal left in the ROM stockpile at year end (all modes)
  schedMode: string; // 'coal' = meet the coal target (BCM even under the cap), 'tmm' = constant TMM, 'life' = the even coal rate (<= plant capacity) that finishes mining in schedLife years
  schedTmm: number; // Mbcm per year, the constant total material moved of the 'tmm' mode
  schedLife: number; // years, the life of the 'life' mode
  // --- schedule optimiser (step 6) ---
  optPenalty: number; // penalty per clean t short of the target, as a multiple of the coal margin (revenue - processing - selling per clean t)
  optTime: number; // s, solver time limit
  optWindow: number; // years a bench may move earlier / later than in the rule schedule
  sipTime: number; // s, time limit of the stochastic (SIP) schedule
  sipRiskDisc: number; // per year, geological risk discount of the SIP shortfall penalty (0 = none)
}

/** Block = one column x one bench slab, clipped by topography. */
export interface BlockModel {
  grid: Grid;
  nz: number;
  zBase: number; // bottom of bench 0 (lowest bench)
  bh: number;
  /** (column, bench) -> block id, or -1 = air / not modelled */
  id: Int32Array; // length nx*ny*nz, index c * nz + k
  n: number;
  col: Int32Array;
  k: Int32Array;
  bcm: Float64Array; // rock volume
  coalBcm: Float64Array; // mineable coal volume (seam intersections >= min thickness)
  thinBcm: Float64Array; // coal volume in intersections thinner than min thickness (counted as waste)
}

/** Value of one block and how it was made (shown when a block is clicked). */
export interface BlockValue {
  bcm: number;
  coalBcm: number;
  wasteBcm: number;
  coalT: number; // in-situ
  romT: number;
  cleanT: number;
  revenue: number;
  sellingCost: number;
  processingCost: number;
  miningCost: number;
  coalHaulCost: number;
  wasteHaulCost: number;
  efhCoalKm: number;
  efhWasteKm: number;
  value: number;
}
