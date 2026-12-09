// Core data types. Units: metres, tonnes, BCM (bank cubic metres), dollars.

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

export interface SeamQuality {
  /** clean-coal quality values keyed by quality name, e.g. { 'Ash %': 9.5, 'VM %': 24 } */
  [quality: string]: number;
}

export interface Seam {
  name: string;
  /** in-situ density, t/m3 */
  density: number;
  /** plant yield, clean t / ROM t (0..1) */
  yield: number;
  /** blend group name; seams with the same group are blended into one product */
  group: string;
  quality: SeamQuality;
  /** intervals per column, length nx*ny */
  intervals: IntervalColumn[];
  color: string;
}

export interface Deposit {
  name: string;
  grid: Grid;
  topo: Surface;
  /** optional designed final pit (mode A); NaN where absent */
  pitShell?: Surface;
  /** optional permit / mining-lease mask (1 = allowed) */
  permit?: Uint8Array;
  seams: Seam[];
  qualityNames: string[];
  /** ex-pit dump toe outlines (closed polylines) */
  dumps?: DumpArea[];
}

/** A dump toe outline: closed polyline, vertices in order. */
export interface DumpArea {
  name: string;
  x: number[];
  y: number[];
  z: number[];
}

export interface SlopeSector {
  /** azimuth (deg, clockwise from north) the wall FACE dips towards */
  azimuth: number;
  /** overall slope angle used for the precedence pattern, deg */
  angle: number;
}

export interface BlendSpec {
  group: string;
  quality: string;
  target: number;
  tolerance: number;
}

export interface Settings {
  // --- block model / geometry ---
  cellSize: number; // m, plan resolution used when rasterising DXFs
  benchHeight: number; // m
  benchRefElevation: number; // m, one bench toe sits here; all bench toes are this +/- k x benchHeight
  overallSlope: number; // deg, default inter-ramp / overall angle (HW and end walls)
  fwRule: boolean; // FW wall = min(seam dip, fwCap)
  fwCap: number; // deg, cap on FW wall angle
  seamDip: number; // deg, used by FW rule (auto-estimated from seams on load)
  seamDipAzimuth: number; // deg, direction of dip (auto-estimated)
  precedenceLevels: number; // number of benches in the slope pattern
  maxDepth: number; // m below topography; deeper blocks are not modelled
  pitMode: 'design' | 'optimise'; // A: user shell is the final limit, B: free LG within permit
  // --- mining / processing ---
  miningRecovery: number; // fraction of in-situ coal recovered as ROM coal
  dilution: number; // fraction of ROM tonnes that is waste rock added (by mass)
  wasteDensity: number; // t/m3, only for reporting t of waste
  // --- production targets ---
  targetBasis: 'clean' | 'rom';
  coalTarget: number; // Mt per year (clean or ROM per basis)
  plantCapacity: number; // Mt ROM per year
  bcmLimitsEnabled: boolean; // off = no yearly material min / max (coal target drives the rate)
  limitBasis: 'total' | 'waste'; // what bcmMin / bcmMax measure
  bcmMin: number; // Mbcm per year (total material or waste, per limitBasis)
  bcmMax: number; // Mbcm per year (total material or waste, per limitBasis)
  horizonYears: number;
  phaseLag: number; // benches the inner phase must lead the outer phase
  advanceAzimuth: number; // deg, direction mining advances across a bench
  // --- economics ---
  price: number; // $/clean t (FOB)
  sellingCost: number; // $/clean t (rail, port, royalty per t)
  royaltyPct: number; // % of revenue
  processingCost: number; // $/ROM t
  miningCost: number; // $/BCM at the reference elevation
  haulIncrement: number; // $/BCM per bench below reference elevation (proxy for EFH)
  haulRefElevation: number; // m, pit exit / dump elevation
  rehandleCost: number; // $/t for ROM stockpile reclaim
  discountRate: number; // fraction per year
  taxRate: number; // fraction of taxable income
  capexInitial: number; // $M at time 0
  sustainingCapex: number; // $M per year
  fixedCost: number; // $M per year of operation (site overheads, independent of tonnes)
  closureCost: number; // $M at end of mine life
  // --- nested shells / phases ---
  rfMin: number;
  rfMax: number;
  rfStep: number;
  minPhases: number;
  maxPhases: number;
  minPhaseMbcm: number; // minimum phase size, Mbcm
  // --- coal properties (one value for all seams unless per-seam values are switched on) ---
  seamPropsEnabled: boolean; // use the density / yield / quality of each seam from the seam table
  coalDensity: number; // t/m3, all seams when seamPropsEnabled is off
  coalYield: number; // clean t / ROM t, all seams when seamPropsEnabled is off
  // --- blending ---
  blendEnabled: boolean; // off = blend targets ignored (all coal treated as one product)
  blend: BlendSpec[];
  // --- uncertainty ---
  nReal: number;
  seed: number;
  sigmaHW: number; // m, std dev of HW elevation error
  sigmaThickPct: number; // %, std dev of thickness error
  sigmaQuality: number; // relative std dev of quality (fraction of value)
  correlationRange: number; // m, spatial range of the errors
  priceModel: 'fixed' | 'mean-reversion';
  priceKappa: number; // mean-reversion speed per year
  priceSigma: number; // volatility per year (fraction)
  // --- stochastic optimisation (COSMO-style simulated annealing) ---
  panelSize: number; // m, plan size of a scheduling panel (phase x bench x tile)
  targetPriority: number; // multiplies all default penalty costs (0.5 relaxed, 1 normal, 3 strict)
  geoDiscount: number; // geological risk discount rate applied to penalties, fraction per year
  saIterations: number; // thousands of SA moves
  // --- phase design ---
  phaseMode: 'shells' | 'strips'; // nested-shell pushbacks (NPV) or strips along the advance (backfill)
  stripCount: number; // number of strip phases
  stripAzimuth: number; // deg from north, direction the strips advance; -1 = try 8 directions and keep the best
  // --- waste dumping ---
  wasteModule: boolean; // master switch: ex-pit dumps, in-pit backfill and waste haul (off = mine planning only)
  dumpEnabled: boolean; // use ex-pit dump outlines
  swellFactor: number; // LCM / BCM of placed waste
  dumpFaceAngle: number; // deg, overall spoil face angle (ex-pit and in-pit)
  dumpCrestElevation: number; // m, ex-pit dump top; 0 = highest point of the toe outline
  inpitEnabled: boolean; // backfill mined-out pit
  inpitStandoff: number; // m, horizontal gap from the backfill toe to the active pit
  inpitBelowTopo: number; // m, backfill top stays this far below the pre-mining topo
  inpitMaxElevation: number; // m, cap on backfill top; 0 = none
  wasteHaulEnabled: boolean; // cost waste haul by distance (EFH) from the mining area to the dump / backfill each year
  truckCost: number; // $ per BCM per EFH km
  haulRoadFactor: number; // road length / straight-line distance
  efhUpPerBench: number; // EFH m added per bench height climbed (loaded)
  efhDownPerBench: number; // EFH m added per bench height descended (loaded)
}

/** Block = one column x one bench slab. */
export interface BlockModel {
  grid: Grid;
  nz: number;
  zBase: number; // bottom of bench 0 (lowest bench)
  bh: number;
  /** index of block (i,j,k) -> compact id, or -1 if no rock (air) / excluded */
  id: Int32Array; // length nx*ny*nz
  n: number; // number of blocks
  col: Int32Array; // column index c = j*nx + i
  k: Int32Array; // bench index (0 = lowest)
  bcm: Float64Array; // total rock volume
  coalT: Float64Array[]; // per seam, in-situ coal tonnes
  coalBcm: Float64Array; // total coal volume in block
  mineable: Uint8Array; // 1 = inside allowed region
}

export interface BlockEconomics {
  /** clean tonnes, ROM tonnes, value at RF = 1 */
  clean: Float64Array;
  rom: Float64Array;
  revenue: Float64Array; // at RF = 1, after selling cost & royalty
  cost: Float64Array; // processing + mining, $
}

export interface ShellResult {
  rf: number;
  /** shell index each block first enters (0 = smallest shell), 255 = never */
  shellOf: Uint8Array;
  rfs: number[];
  /** per shell cumulative stats */
  stats: { rf: number; bcm: number; rom: number; clean: number; value: number; sr: number }[];
}

export interface PeriodRecord {
  year: number; // 1-based
  month: number; // 1..12
  bcm: number;
  wasteBcm: number;
  romMined: number;
  romFed: number;
  clean: number;
  stockpile: number; // ROM t on stockpile at end of period
  quality: Record<string, Record<string, number>>; // group -> quality -> value (clean-weighted)
  cleanByGroup: Record<string, number>;
  revenue: number;
  miningCost: number;
  processingCost: number;
  rehandleCost: number;
  phaseBcm: number[];
}

export interface ScheduleResult {
  /** block -> period index (0-based month) when block was finished; -1 = not mined */
  periodOf: Int32Array;
  /** block -> phase index, -1 = outside final pit */
  phaseOf: Int16Array;
  periods: PeriodRecord[];
  years: YearRecord[];
  flags: string[];
}

export interface YearRecord extends Omit<PeriodRecord, 'month'> {
  sr: number; // waste BCM per ROM t
  cashFlow: number; // after tax, $
  dcf: number;
  tax: number;
  capex: number;
}

export interface EconomicSummary {
  npv: number;
  irr: number | null;
  paybackYears: number | null;
  totalClean: number;
  totalRom: number;
  totalBcm: number;
  lifeYears: number;
}
