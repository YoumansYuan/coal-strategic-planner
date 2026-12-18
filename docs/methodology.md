# Overview
:: What the app answers, how the calculation is chained together, and the words used on this page.

##- How the app works {#how}
kw: overview workflow steps procedure flow step 1 step 2

The app finds the most valuable open pit for a coal deposit from the Hexagon seam solids, the topography and the design pit shell, splits it into nested pit shells by revenue factor, tests how much these answers move when the seam model is uncertain, cuts the pit into pushbacks and schedules them year by year. It follows the block-value and pit-optimisation method of McGill MIME413 [@M413, L3 and App. C], the coal block-and-strip idea of GSC Paper 88-21 [@GSC88] taught in MIME329 [@M329], bench geometry from MIME419 [@M419] and the footwall rule from planar sliding in MIME330 [@M330]. The ultimate pit is solved as a maximum closure [@PICARD76], which gives the same pit as Lerchs-Grossmann [@LG65].

:::steps
Geology model :: The DXF triangles are cast onto a grid of vertical columns: topo, design shell and the exact FW / HW of every seam interval in each column.
Blocks :: Each column is cut into benches; each block carries its own coal volume, seam by seam, and its waste.
Block value :: Revenue of the clean coal minus selling, processing, mining and haul (equivalent flat haul) gives the undiscounted value of every block.
Wall slopes :: The highwall angle from the bench geometry, and a footwall angle that follows the local bedding dip, give the precedence arcs (which blocks must go first).
Pit limit :: A minimum cut finds the set of blocks with the largest total value that respects every arc: the LG pit, compared with the design shell.
Bench design :: The LG pit is redrawn as a pit surface: floor on the coal footwall, benched highwall, smooth blast footwall.
Nested shells :: The same solve at revenue factors from low to high gives nested pits; each is valued pit by pit with an NPV in the nested-shell order and in the whole-pit top-down order, and its break-even prices.
Geological uncertainty :: Many equally likely versions of the seams (realisations) value the same pits again, to show the spread (P10 / P50 / P90) and the pit that is best on average.
Pushbacks :: The chosen final pit is cut into a set number of phases from finer nested shells, with a minimum width.
Schedule :: The phases are mined bench by bench, year by year, under a BCM cap, a coal target with ramp-up, a bench lag and a sinking rate.
:::

:::note
**Step by step.** The app is built one step at a time: step 1 = the ultimate pit limit (LG), step 2 = nested pit shells, step 3 = geological uncertainty, step 4 = pushbacks, step 5 = the yearly schedule. In the app, click any block in the **Pit limit (LG)** cross-section to see the block value formulas with that block's own numbers.
:::

##- Reading this page {#reading}
kw: where table inputs code units CAD USD

* Each formula card has a **where** table: symbol, meaning, unit, and where the value comes from in small print. "Inputs: *name*" is the field with that name on the **Inputs** tab.
* **Code** lines name the file and function, so each formula can be checked against the code.
* Numbers in square brackets are references, listed at the end of the page; hover one to read it.
* All money is CAD unless it says USD. The example numbers on this page are made up, not site values.

##- Terms used {#terms}
kw: glossary definitions terms

:::terms
Column :: One grid cell of the model in plan, with everything above and below it (topo, shell, seam intervals).
Block :: One bench of one column: the unit the pit is made of.
FW / HW :: Footwall (bottom contact) and hanging wall (top contact) of a seam interval.
BCM :: Bank cubic metres: in-situ volume.
ROM :: Run-of-mine coal: the coal mined and sent to the plant, before washing.
Clean coal :: Coal after the plant: ROM × yield. Price and plant capacity are per clean tonne.
EFH :: Equivalent flat haul: a haul with grades turned into the flat distance that costs the same.
IRA :: Inter-ramp angle: the wall angle between ramps, from bench face angle, bench height and berm width.
Precedence arc :: "Block A needs block B": A can only be mined once B is mined.
Closure :: A set of blocks that satisfies every arc. The ultimate pit is the closure with the largest value.
LG pit :: The ultimate pit at the base price (Lerchs-Grossmann pit).
Revenue factor (RF) :: A multiplier on the price used to build nested shells; RF 1 = base price.
Shell / increment :: The pit at one RF / the blocks it adds to the pit at the RF before it.
Nested-shell order / whole-pit top-down :: The discounted value of a final pit mined shell by shell, or bench by bench across the whole pit. Whittle calls them best case and worst case.
Break-even price :: The price at which a pit, increment or case is worth exactly zero.
Highwall / footwall (walls) :: The footwall is a pit wall that dips the same way as the beds (it follows the bedding); every other wall (highwall, end walls) uses the highwall angle. Not to be confused with a seam's FW / HW contacts.
Realisation :: One equally likely version of the seam model, made by adding random but spatially continuous errors to every seam.
P10 / P50 / P90 :: The values that 10%, 50% and 90% of the realisations are below.
Oxidised coal :: Weathered coal near the subcrop that cannot be sold; optional depth below topo, counted as waste.
Blast footwall :: A footwall wall blasted to follow the bedding plane (no benches), used where the beds dip up to the blast footwall max dip.
Trench floor :: Pit bottom on a seam FW steeper than the pit floor max dip: the coal there is taken by trench mining.
Bench design :: The automatic pit surface drawn from the LG pit (no ramps).
:::

# Geology model
:: From the Hexagon DXF files to a column model: every calculation in the app uses this model, not the DXFs.

## Grid {#grid}
kw: column cell size grid extent easting northing

Code: `src/core/importer.ts` (`gridFor`, `castColumns`, `surfaceFrom`, `intervalsFromSolid`), `src/core/grid.ts` (`fillHoles`), `src/core/siteModel.ts` (`depositFromSite`), `scripts/siteModel.ts`

The DXFs are read once, offline, into a column model that is stored inside the encrypted page. Each grid cell is a **column**; $j$ grows to the north.

:::eq Grid origin and size
$$x_0 = \Big\lfloor \frac{x_{min}}{\Delta} \Big\rfloor \Delta,\qquad y_0 = \Big\lfloor \frac{y_{min}}{\Delta} \Big\rfloor \Delta,\qquad n_x = \Big\lceil \frac{x_{max} - x_0}{\Delta} \Big\rceil,\qquad n_y = \Big\lceil \frac{y_{max} - y_0}{\Delta} \Big\rceil$$
| $\Delta$ | column (cell) size of the site model | m | set when the model is built (Data tab, e.g. "20 m columns") |
| $x_{min}, x_{max}, y_{min}, y_{max}$ | plan extent of the topo DXF (easting, northing) | m | topo DXF |
| $x_0, y_0$ | south-west corner of the grid | m | |
| $n_x, n_y$ | number of columns west-east and south-north | – | |
:::

:::eq Column centre and number
$$x_i = x_0 + (i + \tfrac12)\,\Delta,\qquad y_j = y_0 + (j + \tfrac12)\,\Delta,\qquad c = j\,n_x + i$$
| $i, j$ | column index west to east, south to north | – | |
| $x_i, y_j$ | column centre | m | |
| $c$ | column number | – | |
:::

## Vertical ray casting {#raycast}
kw: triangle barycentric crossing elevation DXF

For each triangle $ABC$ of a DXF and each column centre $(x, y)$ inside the triangle's plan box:

:::eq Barycentric weights
$$D = (y_B - y_C)(x_A - x_C) + (x_C - x_B)(y_A - y_C)$$
$$\lambda_1 = \frac{(y_B - y_C)(x - x_C) + (x_C - x_B)(y - y_C)}{D},\qquad \lambda_2 = \frac{(y_C - y_A)(x - x_C) + (x_A - x_C)(y - y_C)}{D},\qquad \lambda_3 = 1 - \lambda_1 - \lambda_2$$
| $(x_A, y_A, z_A)$ … $(x_C, y_C, z_C)$ | triangle corners (easting, northing, elevation) | m | |
| $(x, y)$ | column centre $(x_i, y_j)$ | m | {{eq:Column centre and number}} |
| $D$ | twice the signed plan area of the triangle | m² | |
| $\lambda_1, \lambda_2, \lambda_3$ | barycentric weights (all $\ge 0$ = the point is inside the triangle in plan) | – | |
Triangles with $|D| < 10^{-12}$ (vertical faces, no plan area) are skipped. Triangles with a corner more than 1 km outside the grid are export errors and are skipped.
:::

:::eq Crossing elevation
$$z = \lambda_1 z_A + \lambda_2 z_B + \lambda_3 z_C \qquad (\lambda_1, \lambda_2, \lambda_3 \ge 0)$$
| $z$ | elevation where the vertical line through the column crosses the triangle | m | |
:::

## Topography and design pit shell {#topo}
kw: topo surface design shell fill holes neighbours

:::eq Topo and shell elevation
$$z_{topo}(c) = \max_k z_k(c),\qquad z_{shell}(c) = \max_k z_k(c)$$
| $z_k(c)$ | the crossings of the topo DXF (or of the design pit shell DXF) in column $c$ | m | {{eq:Crossing elevation}} |
| $z_{topo}(c), z_{shell}(c)$ | highest crossing = topo / design shell elevation of the column | m | |
:::

:::eq Filling topo holes
$$z_{topo}(c) = \frac{1}{n}\sum_{\text{filled 4-neighbours } c'} z_{topo}(c')$$
| $n$ | number of filled neighbours, 1 … 4 | – | |
Topo columns with no crossing are filled from their neighbours, repeated up to 200 times. The design shell is not filled: a column without shell is "not in the design pit".
:::

## Seam intervals (FW / HW) {#seams}
kw: seam solid footwall hanging wall interval thrust repeated thickness eroded

A vertical line enters and leaves a closed seam solid an even number of times. Crossings closer than 1 mm (shared triangle edges) are merged, then sorted. Every HW is clipped to the topo (coal above the ground has been eroded).

:::eq Seam intervals from the crossings
$$z_1 < z_2 < z_3 < z_4 < \dots\qquad\Rightarrow\qquad [FW_1, HW_1] = [z_1, z_2],\quad [FW_2, HW_2] = [z_3, z_4],\ \dots$$
$$HW_q \leftarrow \min(HW_q,\ z_{topo}(c)),\qquad \text{interval dropped if } HW_q \le FW_q$$
| $z_1, z_2, \dots$ | sorted crossings of one seam solid in one column | m | |
| $FW_q$ | footwall (bottom contact) of interval $q$ | m | |
| $HW_q$ | hanging wall (top contact) of interval $q$ | m | |
:::

A column with two intervals of the same seam is a seam repeated by a thrust or fold. Nothing is averaged, so a thin steep seam keeps its true vertical thickness $HW - FW$ [@M329] [@GSC88].

## Stored precision {#precision}
kw: rounding 0.1 m int16 precision

:::eq Stored elevation
$$z_{stored} = z_{off} + \frac{\operatorname{round}\big(10\,(z - z_{off})\big)}{10}$$
| $z_{off}$ | one offset elevation per surface or seam, so the value fits in a 16-bit integer | m | |
All elevations (topo, shell, FW, HW) are stored to 0.1 m: the largest rounding error is 0.05 m per contact.
:::

# Blocks
:: Each column cut into benches; each block carries its exact coal volume.

## Block columns (block size) {#blockcols}
kw: block size regrid plan

Code: `src/core/blocks.ts` (`regrid`, `verticalRange`, `toeBelow`, `buildBlocks`, `overlap`, `countBlocks`)

If the block size differs from the column size, block column $(i, j)$ takes every column value (topo, shell, seam intervals) of the model column under its centre. From here on, "column" means a block column.

:::eq Model column under a block column
$$i_s = \min\Big(n_x - 1,\ \Big\lfloor \frac{(i + \frac12)\,\Delta_b}{\Delta} \Big\rfloor\Big),\qquad j_s = \min\Big(n_y - 1,\ \Big\lfloor \frac{(j + \frac12)\,\Delta_b}{\Delta} \Big\rfloor\Big)$$
$$n_x' = \operatorname{round}\Big(\frac{n_x \Delta}{\Delta_b}\Big),\qquad n_y' = \operatorname{round}\Big(\frac{n_y \Delta}{\Delta_b}\Big)$$
| $\Delta_b$ | block size in plan (blocks are square) | m | Inputs: Block size (plan) |
| $\Delta$ | site model column size | m | site model |
| $i_s, j_s$ | model column used for block column $(i, j)$ | – | |
| $n_x', n_y'$ | number of block columns | – | |
Use a block size that is a multiple of the model column size, so each block reads a column at its centre.
:::

## Bench toes and vertical range {#benches}
kw: bench toe reference elevation depth bottom base

:::eq Bench toes
$$z_{toe}(n) = z_{ref} + n\,h,\qquad \operatorname{toeBelow}(z) = z_{ref} + \Big\lfloor \frac{z - z_{ref}}{h} \Big\rfloor h$$
| $h$ | bench height = block height | m | Inputs: Bench height |
| $z_{ref}$ | one bench toe elevation; all toes are $z_{ref} \pm n h$ | m | Inputs: Bench toe reference |
| $n$ | any whole number | – | |
:::

:::eq Vertical range of the blocks
$$z_{top} = \max_c z_{topo}(c),\qquad FW_{low} = \min_{\text{all seams, columns}} FW_1,\qquad z_{bottom} = \max\big(FW_{low},\ z_{top} - D_{max}\big)$$
$$z_{base} = \operatorname{toeBelow}(z_{bottom}),\qquad n_z = \Big\lceil \frac{z_{top} - z_{base}}{h} \Big\rceil$$
| $z_{top}$ | highest topo of the model | m | {{eq:Topo and shell elevation}} |
| $FW_{low}$ | lowest seam footwall in the model | m | {{eq:Seam intervals from the crossings}} |
| $D_{max}$ | deepest the blocks go below the highest topo | m | Inputs: Max depth below topo |
| $z_{base}$ | toe of the lowest bench (same for every column) | m | |
| $n_z$ | number of benches | – | |
Every column holds blocks from $z_{base}$ up to its own topo, also columns with no coal, so the walls next to the coal are modelled.
:::

## One block {#block}
kw: block toe top volume sliver mid-height

:::eq Block geometry
$$z_b = z_{base} + k\,h,\qquad z_t = \min\big(z_b + h,\ z_{topo}(c)\big),\qquad z_{mid} = z_b + \tfrac12 h$$
$$V = A\,(z_t - z_b),\qquad A = \Delta_b^2$$
| $k$ | bench number of the block in its column ($k = 0$ is the lowest bench) | – | |
| $z_b$ | block toe | m | |
| $z_t$ | block top (crest, or the topo for the top block) | m | |
| $z_{mid}$ | block mid-height (used for haul and for the design comparison) | m | |
| $A$ | plan area of the block | m² | |
| $V$ | block volume | BCM | |
The block exists only if $z_t - z_b \ge 0.05\,h$: the top block of a column is cut by the topo, and slivers under 5% of a bench are dropped.
:::

## Coal in a block {#coal}
kw: coal volume seam overlap minimum thickness thin seams waste block-and-strip

:::eq Seam length inside a block
$$\operatorname{ov}\big([FW, HW],\ z_b, z_t\big) = \max\Big(0,\ \min(HW, z_t) - \max(FW, z_b)\Big)$$
| $\operatorname{ov}$ | vertical length of a seam interval inside the block | m | |
:::

:::eq! Coal volume of a block [@GSC88]
$$V_{coal} = \min\Big(V,\ A \sum_{\text{seams}}\ \sum_{q:\ HW_q - FW_q \,\ge\, t_{min} - 0.05} \operatorname{ov}\big([FW_q, HW_q],\ z_b, z_t\big)\Big)$$
$$V_{thin} = \min\Big(V - V_{coal},\ A \sum_{\text{seams}}\ \sum_{q:\ HW_q - FW_q \,<\, t_{min} - 0.05} \operatorname{ov}\big([FW_q, HW_q],\ z_b, z_t\big)\Big)$$
| $t_{min}$ | minimum mineable thickness (vertical, in that column) | m | Inputs: Min mineable thickness |
| $0.05$ | tolerance so a seam modelled at exactly $t_{min}$ is not lost to the 0.1 m rounding of {{eq:Stored elevation}} | m | fixed |
| $V_{coal}$ | coal volume in the block (mineable intervals only) | BCM | |
| $V_{thin}$ | volume of seam intervals thinner than $t_{min}$: counted as **waste**, shown in the block breakdown only | BCM | |
:::

:::eq Oxidised coal (optional)
$$HW_q \leftarrow \min\big(HW_q,\ z_{topo}(c) - d_{ox}\big)$$
| $d_{ox}$ | depth below topo within which coal is oxidised and counted as waste (0 = off) | m | Inputs: Oxidised coal depth |
Applied before the thickness test, so an interval left thinner than $t_{min}$ by the cut becomes thin (waste) as well. The same cut is applied in every realisation ({{sec:uncseam}}).
:::

This is the block-and-strip idea [@M329]: each block carries the exact coal volume of each seam, so a thin dipping seam is not averaged into a low "grade". Coal density is one number for all seams; GSC 88-21 Table 1 gives in-situ density by rank and ash content [@GSC88], which is the place to check it.

# Block value
:: Undiscounted value of every block: revenue of its clean coal minus all costs.

## Tonnes {#tonnes}
kw: density recovery dilution ROM yield clean coal tonnes

Code: `src/core/blocks.ts` (`blockValue`, `liftEfh`, `climbEfh`, `plantDistance`) · block economic value [@M413, App. C]

:::eq Coal tonnes
$$T = V_{coal}\,\rho_c,\qquad T_{mined} = T\,r,\qquad R = \frac{T_{mined}}{1 - d},\qquad C = R\,Y$$
| $\rho_c$ | in-situ coal density | t/BCM | Inputs: Coal density (in-situ) |
| $T$ | in-situ coal | t | |
| $r$ | mining recovery (share of the in-situ coal that is mined) | – | Inputs: Mining recovery |
| $T_{mined}$ | mined coal | t | |
| $d$ | dilution, as a share of ROM tonnes | – | Inputs: Dilution |
| $R$ | ROM coal | t | |
| $Y$ | plant yield (clean t per ROM t) | – | Inputs: Plant yield |
| $C$ | clean coal | t | |
:::

## Revenue and costs {#revenue}
kw: revenue price exchange rate selling processing mining cost per BCM

:::eq Revenue
$$\text{Revenue} = C\,P\,F$$
| $P$ | clean coal price | USD/t | Inputs: Clean coal price |
| $F$ | exchange rate | CAD per USD | Inputs: Exchange rate |
:::

:::eq Selling, processing and mining cost
$$\text{Selling} = C\,c_{sell},\qquad \text{Processing} = R\,c_{proc},\qquad \text{Mining} = V\,c_{mine}$$
| $c_{sell}$ | selling cost (rail, port) per clean t | CAD/t | Inputs: Selling cost |
| $c_{proc}$ | processing cost per ROM t | CAD/t | Inputs: Processing cost |
| $c_{mine}$ | mining cost per BCM (drill, blast, load, dump; no haul) | CAD/BCM | Inputs: Mining cost (no haul) |
The mining cost is applied to the whole block volume $V$ (coal and waste). Set the other costs to 0 to use the mining cost as an all-in cost per BCM.
:::

## Haul by equivalent flat haul (EFH) {#efh}
kw: EFH equivalent flat haul truck cost plant dump lift benches climb downhill distance

A loaded truck goes from the block's mid-height to the plant (coal) or to the waste dump (waste). The vertical part is counted in benches, then a flat leg is added.

:::eq EFH of the vertical part
$$n = \frac{z_{to} - z_{mid}}{h}$$
$$E_{lift}(z_{to}) = \begin{cases} n\,e_1 & 0 \le n \le 1 \quad\text{(climb, part of the first bench)}\\ e_1 + (n - 1)\,e_2 & n > 1 \quad\text{(climb)}\\ |n|\,e_d & n < 0 \quad\text{(loaded downhill)}\end{cases}$$
| $z_{to}$ | elevation the load goes to: $z_{plant}$ or $z_{dump}$ | m | |
| $n$ | benches climbed ($n > 0$) or descended ($n < 0$), fractional | – | |
| $e_1$ | EFH of the first bench climbed | m | Inputs: EFH, first bench climbed |
| $e_2$ | EFH of each further bench climbed | m | Inputs: EFH, each further bench |
| $e_d$ | EFH per bench going down loaded | m | Inputs: EFH per bench down (loaded) |
| $E_{lift}$ | EFH of the vertical part | m | |
:::

:::eq Flat leg to the plant
$$f(c) = \operatorname{clamp}_{[0,1]}\Big(\frac{j_N - j}{j_N - j_S}\Big),\qquad L_{plant}(c) = L_N + f(c)\,(L_S - L_N)$$
| $j$ | row of the block's column (grows to the north) | – | |
| $j_N, j_S$ | northernmost / southernmost row with any seam interval | – | |
| $f(c)$ | 0 at the north end of the coal, 1 at the south end | – | |
| $L_N, L_S$ | flat haul to the plant from the north / south end of the coal | km | Inputs: Plant distance, north end / south end |
| $L_{plant}(c)$ | flat haul from column $c$ to the plant | km | |
:::

:::eq Total EFH
$$E_{coal} = \frac{E_{lift}(z_{plant})}{1000} + L_{plant}(c),\qquad E_{waste} = \frac{E_{lift}(z_{dump})}{1000} + L_{dump}$$
| $z_{plant}$ | plant elevation | m | Inputs: Plant elevation |
| $z_{dump}$ | waste dump elevation | m | Inputs: Waste dump elevation |
| $L_{dump}$ | flat haul to the waste dump | km | Inputs: Waste flat haul |
| $E_{coal}, E_{waste}$ | EFH from the block to the plant / to the dump | km | |
The pit is mined top down, so when a block is mined the ground above it is gone: the haul does not climb over the original topo. Ramps and pit exits are not designed at this step; the same rule values the LG pit and the design pit, so the comparison is fair.
:::

:::eq Haul cost
$$V_{mined} = V_{coal}\,r,\qquad V_{waste} = V - V_{mined}$$
$$\text{Haul} = c_{truck}\,\big(V_{mined}\,E_{coal} + V_{waste}\,E_{waste}\big)$$
| $V_{mined}$ | mined coal volume (goes to the plant) | BCM | |
| $V_{waste}$ | waste volume (goes to the dump): rock, thin seams and the coal left behind by recovery | BCM | |
| $c_{truck}$ | truck cost per BCM per EFH km | CAD/BCM/km | Inputs: Truck cost |
:::

## Block value {#value}
kw: block economic value undiscounted royalty

:::eq! Block value [@M413, App. C]
$$v = \text{Revenue} - \text{Selling} - \text{Processing} - \text{Mining} - \text{Haul}$$
| $v$ | block value, undiscounted | CAD | |
:::

There is no royalty (the BC Mineral Tax is a tax on profit, so it does not move the pit limit), no fixed cost and no discounting in the block value.

# Wall slopes and precedence
:: Which blocks must be mined before a block: highwall angle, footwall that follows the beds, and the precedence arcs.

## Highwall inter-ramp angle {#hw}
kw: highwall IRA bench face angle berm safety bench

Code: `src/core/slopes.ts` (`hwAngle`, `localDip`, `wallAngle`, `slopePattern`, `buildSlopes`, `forEachNeed`, `forbiddenBlocks`), `src/core/limit.ts`

:::eq Highwall inter-ramp angle [@M419]
$$\theta_{HiW} = \arctan\frac{h}{\dfrac{h}{\tan\alpha_{face}} + b}$$
| $\theta_{HiW}$ | highwall inter-ramp angle (used on the highwall, the end walls and every wall that is not a footwall) | ° | |
| $h$ | bench height | m | Inputs: Bench height |
| $\alpha_{face}$ | bench face angle | ° | Inputs: Highwall bench face angle |
| $b$ | safety bench (berm) width | m | Inputs: Highwall safety bench |
Example (made-up numbers): $h = 15$, $\alpha_{face} = 70°$, $b = 8$ gives $\theta_{HiW} = \arctan\big(15 / (5.46 + 8)\big) = 48.1°$. No ramps are included.
:::

## Local bedding dip {#dip}
kw: local dip direction bedding gradient smoothing folds up-dip

For every seam $s$, take its top HW in each column, $H_s(c)$ = HW of the highest interval, and its gradient by central differences (one-sided where one neighbour has no seam). The gradients of all seams in the column are averaged as vectors; columns with no seam are filled from their neighbours (as in {{eq:Filling topo holes}}), then both fields are smoothed by a 5 × 5 moving average.

:::eq Seam gradient
$$g_{x,s}(i, j) = \frac{H_s(i{+}1, j) - H_s(i{-}1, j)}{2\Delta_b},\qquad g_{y,s}(i, j) = \frac{H_s(i, j{+}1) - H_s(i, j{-}1)}{2\Delta_b}$$
$$g_x(c) = \frac{1}{m(c)}\sum_s g_{x,s}(c),\qquad g_y(c) = \frac{1}{m(c)}\sum_s g_{y,s}(c)$$
| $H_s(i, j)$ | top HW of seam $s$ in column $(i, j)$ | m | |
| $g_{x,s}, g_{y,s}$ | slope of that HW surface to the east and to the north | m/m | |
| $m(c)$ | number of seams with a gradient in column $c$ | – | |
| $g_x, g_y$ | averaged gradient | m/m | |
One-sided where a neighbour has no seam: $(H_s(i{+}1) - H_s(i))/\Delta_b$ or $(H_s(i) - H_s(i{-}1))/\Delta_b$.
:::

:::eq Smoothing
$$\bar g_x(i, j) = \frac{1}{N}\sum_{a = i-2}^{i+2}\ \sum_{b' = j-2}^{j+2} g_x(a, b')\quad\text{(same for } \bar g_y\text{)}$$
| $N$ | number of columns in the 5 × 5 window that are inside the grid (up to 25) | – | |
| $\bar g_x, \bar g_y$ | smoothed gradient | m/m | |
:::

:::eq Dip and dip direction
$$\delta = \arctan\sqrt{\bar g_x^2 + \bar g_y^2},\qquad \phi_{dip} = \operatorname{atan2}(-\bar g_x,\ -\bar g_y),\qquad \phi_{up} = \phi_{dip} + 180°$$
| $\delta$ | local bedding dip | ° | |
| $\phi_{dip}$ | dip direction (the way the beds go down), clockwise from north | ° | |
| $\phi_{up}$ | up-dip direction | ° | |
:::

Each place gets its own dip, so the rule follows the folds.

## Footwall rule {#fw}
kw: footwall FW angle bedding planar sliding undercut dip threshold

A wall that dips the same way as the beds must not undercut them (planar sliding [@M330]). In a column where the beds dip from $\delta_{min}$ up to $\delta_{max}$ the footwall is a **blast footwall**: it follows the bedding, so its angle is the dip. The up-dip direction is rounded to the nearest of 8 directions, $\phi_{up}' = 45° \cdot \operatorname{round}(\phi_{up} / 45°)$. Where $\delta < \delta_{min}$, or $\delta > \delta_{max}$, or $\theta_{FW} \ge \theta_{HiW}$, the column uses the benched highwall angle $\theta_{HiW}$ in every direction (user decision: beds steeper than $\delta_{max}$ are not followed; the wall is benched across them, which undercuts beds dipping between $\delta_{max}$ and $\theta_{HiW}$: to be checked by geotech).

:::eq! Footwall angle [@M330]
$$\theta_{FW} = \max\Big(2.5°,\ 2.5° \Big\lfloor \frac{\delta}{2.5°} \Big\rfloor\Big)\quad\text{for}\ \delta_{min} \le \delta \le \delta_{max}$$
| $\delta$ | local bedding dip of the column | ° | {{eq:Dip and dip direction}} |
| $\delta_{min}$ | dip from which the FW rule applies (flatter beds can't slide out of the wall) | ° | Inputs: FW rule from dip |
| $\delta_{max}$ | steepest bedding a blast footwall follows; steeper beds get the highwall | ° | Inputs: Blast footwall max dip |
| $\theta_{FW}$ | footwall angle of the column, rounded **down** to 2.5° (flatter = safer) | ° | |
| $\phi_{up}'$ | up-dip direction rounded to 45° | ° | |
The rounding keeps the number of different slope patterns small (each pattern is built once).
:::

For a block looking towards direction $\phi$ (from the block to a block above it that it needs), the wall between them faces $\phi + 180°$. It is a footwall when $\phi$ points up-dip.

:::eq Wall angle in any direction
$$w = \begin{cases}\cos^2 a & a < 90°\\ 0 & a \ge 90°\end{cases},\qquad \cot\theta(\phi) = \frac{w}{\tan\theta_{FW}} + \frac{1 - w}{\tan\theta_{HiW}}$$
| $\phi$ | direction from a block to a block it needs, clockwise from north | ° | |
| $a$ | angle between $\phi$ and the up-dip direction $\phi_{up}'$ (0 … 180°) | ° | |
| $w$ | footwall weight: 1 straight up-dip, 0 at 90° or more | – | |
| $\cot\theta(\phi)$ | horizontal set-back per metre of height in direction $\phi$ (the set-backs are blended, not the angles) | m/m | |
| $\theta(\phi)$ | wall angle used in direction $\phi$ | ° | |
:::

## Precedence pattern (minimum arcs) {#arcs}
kw: precedence arcs cone pattern minimal arcs chaining slope pattern depth

Block $(i, j, k)$ **needs** block $(i + \Delta i,\ j + \Delta j,\ k + l)$ (it can be mined only if that block is mined) when the offset is inside the slope cone. A block always needs the blocks straight above it.

:::eq Slope cone
$$\sqrt{\Delta i^2 + \Delta j^2}\;\Delta_b \;\le\; l\,\frac{h}{\tan\theta(\phi)},\qquad \phi = \operatorname{atan2}(\Delta i,\ \Delta j),\qquad l = 1 \dots L$$
| $\Delta i, \Delta j$ | column offset east and north | columns | |
| $l$ | benches up | – | |
| $L$ | number of benches used to build the cone | – | Inputs: Slope pattern depth |
| $h / \tan\theta(\phi)$ | set-back per bench in direction $\phi$ | m | {{eq:Wall angle in any direction}} |
:::

"Needs" is transitive (if A needs B and B needs C, A needs C). The cone is walked from the lowest $l$ and the shortest offset, and an offset is kept only if chaining the offsets already kept can't reach it. This gives the same cone with far fewer arcs [@M413, App. C]. Each block uses the pattern of its own column.

**Blast footwall arcs follow the beds.** A footwall column's cone projects its own (flat) angle $\theta_{FW}$ as a straight plane up to $L$ benches up. Where the beds steepen up-dip (common here: a 15° bed can reach 50°+ within a few hundred metres), that plane is far flatter than the real bedding, and the cone reaches ground the real footwall never touches, often outside the pit limit, which forbids a whole wedge of good blocks below it. So each arc of a footwall column is kept only if its straight plan path crosses no column with a steeper wall:

:::eq Footwall arc clipping
$$\text{keep arc } (\Delta i, \Delta j, l) \text{ of column } c \iff \theta_{FW}(c') \le \theta_{FW}(c)\ \text{for every column } c' \text{ on the path from } c \text{ to } c + (\Delta i, \Delta j)$$
| $c'$ | columns crossed on the way by the straight line from the block's column to the arc's column (one sample per column step; the arc's own column is not checked, so a block always needs the next column up-dip, whatever its wall) | | |
| $\theta_{FW}(c')$ | footwall angle of that column; a highwall column counts as steeper | ° | {{eq:Footwall angle}} |
A dropped arc is not lost: the blocks it reached are reached by chaining through the columns on the way, each with its own angle, so the wall steepens where the beds steepen, as a blast footwall does. Where the beds keep their dip every arc is kept and nothing changes. Highwall columns are not clipped.
:::

## How exact the slope cone is {#coneacc}
kw: slope accuracy cone coverage pattern depth steeper walls block size

Chaining a pattern only reaches whole columns, so over a high wall the reached cone can be smaller than the target cone: the walls come out **steeper** than set and the pit too big. The Inputs tab measures this for the current block size, bench height and pattern depth:

:::eq Cone coverage
$$\text{coverage} = \frac{\#\{\,\text{columns reached } N \text{ benches above a block by chaining the pattern}\,\}}{\#\{\,\text{columns whose centre is inside the target cone } N \text{ benches up}\,\}},\qquad N = 60$$
| $N$ | benches above the block (60 benches = 900 m at 15 m benches, deeper than any wall here) | – | fixed |
| target cone | {{eq:Slope cone}} with $l = N$ | | |
1 = exact. Example (made-up angles: highwall 45°, footwall 30°, 15 m benches):
:::

| Block size | Pattern depth 12 | Pattern depth 20 | Pattern depth 30 |
|---|---|---|---|
| 20 m | highwall 97%, footwall 98% | highwall 99%, footwall 99% | highwall 100%, footwall 100% |
| 25 m | highwall 97%, footwall 98% | highwall 99%, footwall 99% | highwall 100%, footwall 100% |
| 40 m | highwall 97%, footwall 97% | highwall 98%, footwall 99% | highwall 99%, footwall 99% |
| 50 m | highwall 92%, footwall 96% | highwall 99%, footwall 98% | highwall 99%, footwall 99% |

A few percent of coverage matters: the missing columns sit on the outside of the cone, all round every wall. On the real model at 40 m blocks the LG pit shrank by about 2% (volume and value) from a 12-bench to a 30-bench pattern, and did not change at all from 30 to 40 or 60 benches. Coverage also jumps around near round angles (just above 45° it is lower than at exactly 45°), so read it as a check, not a smooth curve.

The default pattern depth is **30 benches**. The Inputs tab shows the coverage in red below 98.5%. Building the patterns takes a few seconds more at 30 benches (about 3 s at 40 m blocks, roughly 10 s at 20 m), small next to the min cut. Block size changes the pit for the same reason: coarse blocks also follow the seams and the walls more coarsely. Use larger blocks for quick what-ifs and 20–25 m blocks for final numbers.

## Blocks that can't be mined {#forbidden}
kw: forbidden blocks edge of grid unknown ground

A block is **forbidden** (never in the pit) if:

1. its column is outside the pit limit boundary ({{sec:boundary}}), or
2. a block it needs is outside the grid where the nearest edge column still has ground at that bench (the ground there is unknown), or
3. a block it needs is forbidden.

The rule is applied from the top bench down, so rule 3 passes forbidden blocks down the slope cones. A needed position inside the grid with no block is air above the topo and needs nothing.

## Pit limit boundary (optional) {#boundary}
kw: boundary pit limit DXF outline polygon point in polygon shoelace area

The boundary DXF's polylines and LINEs are joined into outlines where their ends are within 0.5 m. A column is allowed if its centre is inside any outline. All blocks of a column outside the boundary are forbidden, and by {{sec:forbidden}} so is every block that needs one of them: the whole pit, walls included, stays inside the outline.

:::eq Point in outline (ray casting)
$$\big(y_a > y_j\big) \ne \big(y_b > y_j\big)\quad\text{and}\quad x_i < \frac{(x_b - x_a)(y_j - y_a)}{y_b - y_a} + x_a$$
| $(x_a, y_a)$–$(x_b, y_b)$ | one edge of the outline | m | boundary DXF |
| $(x_i, y_j)$ | column centre | m | {{eq:Column centre and number}} |
The centre is inside if the number of edges that pass this test is odd. The boundary is tested at column centres, so the pit edge can be up to half a block from a curved outline.
:::

:::eq Outline area (shoelace)
$$A_{poly} = \tfrac12\Big|\sum_{e} (x_a + x_b)(y_b - y_a)\Big|$$
| $e$ | the edges of the outline | – | |
| $A_{poly}$ | area shown on the Inputs tab | m² | |
:::

# Pit limit
:: The ultimate pit as a maximum closure, solved by a minimum cut, and its comparison with the design shell.

## Maximum closure (= Lerchs-Grossmann) {#closure}
kw: maximum closure ultimate pit Lerchs Grossmann LG optimisation

Code: `src/core/lg.ts` (`runLg`, `solvePit`), `src/core/maxflow.ts` (`maxClosureCsr`, `minCutResidual`)

:::eq! Ultimate pit [@M413, L3] [@PICARD76]
$$\max_{x}\ \sum_b v_b\,x_b\qquad\text{s.t.}\qquad x_b \le x_u\ \ \text{for every arc } b \to u,\qquad x_b \in \{0, 1\},\qquad x_b = 0 \text{ if } b \text{ is forbidden}$$
| $x_b$ | 1 if block $b$ is in the pit, 0 if not | – | |
| $v_b$ | value of block $b$ | CAD | {{eq:Block value}} |
| $b \to u$ | precedence arc: $b$ needs $u$ | | {{sec:arcs}} |
:::

A set of blocks that satisfies every arc is a **closure**; the closure with the largest total value is the ultimate pit. Lerchs and Grossmann solved this with a tree algorithm [@LG65]; the app solves the same problem as a minimum cut [@PICARD76] [@M419], which gives exactly the same pit.

## Smaller graph, same answer {#graph}
kw: graph reduction positive blocks

Only blocks that some positive, not-forbidden block needs (directly or through others) can be in the best pit, so the graph is built from those only.

:::eq Blocks in the graph
$$\mathcal{B} = \{\,b : v_b > 0,\ b \text{ not forbidden}\,\} \ \cup\ \{\,u : \text{some } b \in \mathcal{B} \text{ needs } u\,\}$$
The second set is repeated until nothing is added.
:::

## Minimum cut {#mincut}
kw: min cut max flow network source sink push-relabel Goldberg Tarjan Dinic

Source $s$ and sink $t$, and for the blocks in $\mathcal{B}$:

| Arc | Capacity |
|---|---|
| $s \to b$ | $v_b$, if $v_b > 0$ |
| $b \to t$ | $-v_b$, if $v_b < 0$ |
| $b \to u$ ($b$ needs $u$) | $\infty$ |

:::eq Pit value from the cut
$$\text{pit value} = \sum_{b \in \mathcal{B},\ v_b > 0} v_b \;-\; \text{min cut capacity}$$
The pit is the **source side** of a minimum $s$–$t$ cut. A finite cut never cuts an $\infty$ arc, so the source side always respects the slopes.
:::

The cut is found with highest-label push-relabel [@GT88] with global relabelling and the gap heuristic [@CG97] (nodes kept in one list per label, so a gap costs only the nodes it lifts); only its first phase is run, which already gives the minimum cut. The set of blocks returned (every block that cannot reach the sink in the residual graph) is the same for every maximum flow, so these speed-ups do not change the pit. Tests check it against Dinic's algorithm [@DINIC70] on random graphs.

## Check example: 2D dynamic programme {#dp}
kw: check example 2D dynamic programming DP Lerchs Grossmann 1965 section Excel CSV

The **Check example** tab solves a 14 × 7 cross-section two ways and shows both. The Lerchs-Grossmann 2D DP [@LG65] uses square blocks and 45° walls, so neighbouring column depths differ by at most one row. Rows $d = 0 \dots H{-}1$ from the top; $d = -1$ = column not mined.

:::eq 2D dynamic programme [@LG65]
$$M(i, d) = \sum_{d' = 0}^{d} v(i, d'),\qquad M(i, -1) = 0$$
$$P(0, d) = M(0, d)\ \ (d \le 0),\qquad P(i, d) = M(i, d) + \max\big(P(i{-}1, d{-}1),\ P(i{-}1, d),\ P(i{-}1, d{+}1)\big)$$
$$\text{pit value} = \max_{d \le 0} P(W{-}1, d)$$
| $v(i, d)$ | value of the block in column $i$, row $d$ (editable on the tab) | CAD | |
| $M(i, d)$ | value of column $i$ mined down to row $d$ | CAD | |
| $P(i, d)$ | best value of columns $0 \dots i$ with column $i$ mined to row $d$ | CAD | |
| $W, H$ | columns (14) and rows (7) | – | |
The depths are traced back from the best cell. Outside the section counts as not mined (unknown ground, as in {{sec:forbidden}}), so the first and last columns can be at most one row deep.
:::

The **max closure** of the same blocks, with the arcs $(i, d) \to (i{-}1, d{-}1), (i, d{-}1), (i{+}1, d{-}1)$, is solved by the app's own min cut ({{sec:mincut}}). Both must give the same value. The CSV download lets you redo the DP in Excel.

## Comparison with the design pit shell {#design}
kw: design shell comparison LG only design only both

Code: `src/core/lg.ts` (`runLg`, `stripRatio`)

:::eq Design pit blocks
$$b \in \text{design pit} \iff z_{mid}(b) \ge z_{shell}(c)$$
| $z_{mid}(b)$ | block mid-height | m | {{eq:Block geometry}} |
| $z_{shell}(c)$ | design shell elevation of the block's column | m | {{eq:Topo and shell elevation}} |
A column with no shell has no design blocks.
:::

Both pits use the same blocks and the same block values, so they are compared like for like. Every block is in one of: **both**, **LG only**, **design only**.

## Pit totals {#totals}
kw: totals KPI volume waste ROM clean value

:::eq Pit totals
$$V_{tot} = \sum V,\quad V_{waste,tot} = \sum V_{waste},\quad V_{mined,tot} = \sum V_{mined},\quad T_{tot} = \sum T,\quad R_{tot} = \sum R,\quad C_{tot} = \sum C,\quad \text{Value} = \sum v$$
Summed over a set of blocks: LG pit, design pit, both, LG only, design only, or a pit shell.
:::

## Strip ratio {#sr}
kw: strip ratio SR waste coal BCM tonnes drop-down

The strip ratio has a drop-down with three options:

| Option | Formula |
|---|---|
| BCM waste / BCM coal | $\dfrac{V_{waste,tot}}{V_{mined,tot}}$ |
| t waste / t coal | $\dfrac{V_{waste,tot}\,\rho_w}{R_{tot}}$ |
| BCM waste / ROM t | $\dfrac{V_{waste,tot}}{R_{tot}}$ |

:::eq Strip ratio (default: BCM / BCM)
$$SR = \frac{V_{waste,tot}}{V_{mined,tot}}$$
| $V_{waste,tot}$ | waste BCM of the pit | BCM | {{eq:Pit totals}} |
| $V_{mined,tot}$ | mined coal BCM (in-situ coal × recovery) | BCM | |
| $R_{tot}$ | ROM t of the pit | t | |
| $\rho_w$ | in-situ waste density (only used by the t / t option) | t/BCM | Inputs: Waste density (in-situ) |
:::

# Bench design from the LG pit
:: An automatic, simplified pit design drawn from the LG pit: the floor on the coal footwall, benches on the highwall, a smooth blast footwall. Built right after the LG run, shown in the 3D view, the section and the pit table.

## What it is {#benchwhy}
kw: bench design auto design pit design benches highwall blast footwall floor ramps

The LG pit is made of whole blocks, so its walls are stairs of block size (for example 40 m wide, one bench high) and its floor is the bottom of a bench. The bench design turns it into a surface that looks like a pit design, on a fine grid (5 m cells):

:::steps
Floor :: In every LG column, the pit floor is the FW of the coal in its lowest mined bench (the coal footwall is kept), followed smoothly across the column. A column with no coal in its lowest bench keeps the bench floor.
Walls :: From the floor up to the topo, the highest surface whose rise never exceeds the wall angle in that direction: the highwall angle, or the footwall angle up-dip where the footwall rule applies (same angles as the LG, {{sec:fw}}).
Wall types :: Each part of the surface that lies on a seam FW is named by its own dip: **floor** up to the pit floor max dip; steeper near the pit bottom **trench floor** (coal taken by trench mining); steeper higher up **blast footwall** up to the blast footwall max dip; steeper still **benched highwall**.
Benches :: Highwall cells (set by the highwall angle, or a seam FW steeper than the blast footwall max dip) get bench faces and flat berms between the bench toes. Blast footwall stays a smooth bedding-plane wall.
Totals :: The rock between this surface and the topo is measured cell by cell with the same block values.
:::

It is not a mine design: there are no ramps, pit exits or minimum mining widths, and the first bench above a floor that is not at a toe elevation is a part bench.

Code: `src/core/autoDesign.ts` (`autoDesign`, `seamFwAt`, `coalAt`, `benchRemap`, `tallySurfaces`)

## Floor on the coal footwall {#benchfloor}
kw: floor coal footwall FW floor seam bottom bench

:::eq Floor seam of a column
$$(s^*, q^*) = \arg\min_{(s,q)} \Big\{ z_{FW,s,q}(c) \;:\; z_{HW,s,q}(c) > z_{fl}(c),\ \ z_{FW,s,q}(c) < z_{fl}(c) + h,\ \ t_{s,q}(c) \ge t_{min} \Big\}$$
| $c$ | LG column | | |
| $z_{fl}(c)$ | bottom of the lowest mined block of the column | m | LG pit |
| $s, q$ | seam and its interval (a repeated seam has several) | | |
| $z_{FW}, z_{HW}, t$ | FW, HW and thickness of the interval (HW capped by the oxidised depth) | m | |
| $t_{min}$ | minimum mineable thickness | m | Inputs |
| $h$ | bench height | m | Inputs: Bench height |
The lowest mineable coal interval that reaches into the column's lowest mined bench.
:::

:::eq Floor elevation at a point
$$z_B(x, y) = \begin{cases}\min\big(z_{fl} + h,\ \max(z_{fl} - h,\ \hat z_{FW,s^*,q^*}(x, y))\big) & \text{if the column has a floor seam}\\ z_{fl} & \text{otherwise}\end{cases}$$
| $\hat z_{FW}(x, y)$ | FW of the floor seam at the point: bilinear between the four nearest model columns when they all hold that interval, else the nearest column | m | `seamFwAt` |
The floor follows the seam footwall smoothly inside the column, kept within one bench of the LG floor.
:::

## Walls from the floor {#benchwalls}
kw: walls dijkstra slope constraint highest surface cone

:::eq! Wall rule
$$z_D(x) = \min\Big(z_{topo}(x),\ z_B(x),\ \min_{y \text{ dug}} \big[\, z_D(y) + d(x, y)\tan\theta(\phi_{y \to x}) \,\big]\Big)$$
| $z_D(x)$ | design surface at fine cell $x$ | m | |
| $z_{topo}(x)$ | topo at the cell (bilinear between model columns) | m | |
| $z_B(x)$ | floor elevation (only in LG columns) | m | {{eq:Floor elevation at a point}} |
| $y$ | another fine cell that is dug ($z_D(y) < z_{topo}(y)$); natural ground is not a wall | | |
| $d(x, y)$ | plan distance between the cell centres | m | |
| $\theta(\phi_{y \to x})$ | wall angle rising from $y$ towards $x$, with the slope rules of the LG column of $y$ | ° | {{eq:Wall angle in any direction}} |
The rule is applied between neighbours in 32 directions (steps up to 3 cells, gaps between directions under 19°), and the cells are settled from the lowest up (Dijkstra). This gives the highest surface that keeps every wall at or flatter than its angle: every dug point has its upward cone dug, as in the LG. A cell whose rise is set by the highwall angle is a **highwall** cell; one set by a flatter footwall angle is a **blast footwall** cell; one at $z_B$ is **floor**.
:::

The LG walls are block stairs measured from block centres: a block is mined right up to its edge while the block beside it waits two or three benches higher, so the block walls are locally steeper than the angle. The design walls keep the angle everywhere, which is why the bench design usually digs a few percent more rock than the LG blocks.

## Pit limit boundary in the bench design {#benchlimit}
kw: pit limit boundary bench design outside cone raise floor

The LG pit already stays inside the pit limit boundary ({{sec:boundary}}), but the design walls are flatter than the block stairs, so they could reach past it. Fine cells whose centre is outside the boundary are never dug: they keep the topo, and every cell inside is held above the cone that comes down from them.

:::eq Lowest elevation allowed by the boundary
$$L(x) = z_{topo}(x)\ \ \text{outside},\qquad L(y) = \max_{x}\big[\, L(x) - d(x, y)\tan\theta(\phi_{y \to x}) \,\big]\ \ \text{inside}$$
| $L(y)$ | the design surface at $y$ may not go below this, or the wall rising from $y$ would cut a cell outside the boundary | m | |
| $x$ | neighbour cell (32 directions); outside cells start at their topo | | |
| $\theta(\phi_{y \to x})$ | wall angle rising from $y$ towards $x$, slope rules of the LG column of $y$ | ° | {{eq:Wall angle in any direction}} |
Settled from the highest cell down (Dijkstra). The floor is raised to $L$ before the wall rule, and the final surface (after the benches) is kept at or above $L$.
:::

## Floor, trench floor, blast footwall or highwall {#benchtypes}
kw: floor trench trench mining blast footwall highwall pit floor max dip classification

A cell that sits on the floor seam's FW ({{sec:benchfloor}}) is named by the dip of the surface there:

:::eq Wall type of a cell on the seam FW
$$\text{type} = \begin{cases}\text{floor} & \beta \le \beta_{fl}\\ \text{trench floor} & \beta > \beta_{fl},\ z_D - z_{low} \le h\\ \text{blast footwall} & \beta_{fl} < \beta \le \delta_{max},\ z_D - z_{low} > h\\ \text{benched highwall} & \beta > \delta_{max},\ z_D - z_{low} > h\end{cases}$$
| $\beta$ | dip of the design surface at the cell, central differences over ±2 cells (±10 m) when those cells are on the seam FW too, else the local bedding dip of the LG column | ° | {{eq:Dip and dip direction}} |
| $\beta_{fl}$ | pit floor max dip | ° | Inputs: Pit floor max dip |
| $\delta_{max}$ | blast footwall max dip | ° | Inputs: Blast footwall max dip |
| $z_{low}$ | lowest dug elevation within ±100 m (square window) | m | |
| $h$ | bench height: within one bench of the local pit bottom counts as the pit bottom | m | Inputs: Bench height |
Floor, trench floor and blast footwall are the same seam FW surface; the type only names it and splits the areas. A benched highwall cell is stepped with {{eq:Bench profile}} using its own dip $\beta$ in place of $\theta_{HiW}$, so the toes stay on the seam FW and the faces leave the small wedges above it.
:::

The pit table lists the area of each type and the clean coal in the bottom bench (one bench height above the surface) of the floor and trench floor cells, for an idea of how much coal is taken by trench mining.

## Benches on the highwall {#benchremap}
kw: benches face angle berm toe crest remap staircase

:::eq! Bench profile
$$k = \Big\lfloor \frac{s - z_0}{h} \Big\rfloor,\qquad z_{bench}(s) = z_0 + k h + \min\Big(h,\ \big(s - z_0 - k h\big)\frac{\tan\alpha_{face}}{\tan\theta_{HiW}}\Big)$$
| $s$ | smooth highwall elevation at the cell (from the wall rule, rising at $\tan\theta_{HiW}$ per metre; on a too-steep seam FW, the FW rising at $\tan\beta$ and $\beta$ replaces $\theta_{HiW}$) | m | {{eq:Wall rule}} |
| $z_0$ | a bench toe elevation; toes at $z_0 + k h$ | m | Inputs |
| $\alpha_{face}$ | bench face angle | ° | Inputs: Highwall bench face angle |
| $\theta_{HiW}$ | highwall inter-ramp angle | ° | {{eq:Highwall inter-ramp angle}} |
Moving away from the pit, $s$ rises at the inter-ramp angle; $z_{bench}$ rises at the face angle for $h / \tan\alpha_{face}$ metres and then stays flat for the berm width, because $h/\tan\theta_{HiW} = h/\tan\alpha_{face} + b$. Since $z_{bench} \ge s$, the toes sit on the inter-ramp line and the top crest is one berm inside it. The result is capped by the topo.
:::

## Totals of the bench design {#benchtally}
kw: totals tally fine grid like for like LG same tally

:::eq Bench design totals
$$V = \sum_x \sum_{b} A_x\, \ell_{x,b},\qquad V_c = \sum_x \sum_b A_x\, \ell^{coal}_{x,b},\qquad \text{Value} = \sum_x \sum_b \Big(\frac{v_0(b)}{V(b)} A_x \ell_{x,b} + \frac{\partial v}{\partial V_c}(b)\, A_x \ell^{coal}_{x,b}\Big)$$
| $A_x$ | area of a fine cell | m² | 5 m × 5 m |
| $b$ | block of the LG column of the cell, at each bench | | |
| $\ell_{x,b}$ | height of bench $b$ between the design surface and the topo at the cell | m | |
| $\ell^{coal}_{x,b}$ | mineable coal in that height, from the interpolated seams at the cell (`coalAt`) | m | |
| $v_0(b)$, $V(b)$ | value of block $b$ with its coal set to zero, and its volume | CAD, BCM | {{eq:Block value}} |
| $\partial v / \partial V_c$ | value of one more BCM of coal in block $b$ | CAD/BCM | {{eq:Block value}} |
The block value is linear in the rock and coal volumes at a given elevation, so this split is exact. Tonnes, ROM and clean coal follow from $V_c$ as in {{sec:tonnes}}.
:::

The seams and topo on the 5 m grid are interpolated between the model columns, while the LG blocks use one model column per block. To compare like with like, the pit table also shows **LG pit, same tally**: the LG block pit (its block floors and stairs) measured the same way. With seams and topo that are flat across the columns the two tallies of the LG pit are equal (tested).

# Nested pit shells
:: Step 2: pits at a range of prices, valued pit by pit in the nested-shell and whole-pit top-down orders, with their break-even prices.

## Revenue factors {#rf}
kw: revenue factor RF range step shells

Code: `src/core/shells.ts` (`revenueFactors`, `runShells`, `orderNpv`, `fixedCostPv`), `src/core/lg.ts` (`solvePit`) · nested pits, pit-by-pit, nested-shell and whole-pit top-down orders [@M413, L3]

:::eq Revenue factors
$$RF_s = RF_{min} + s\,\Delta_{RF},\qquad s = 0, 1, \dots, S-1,\qquad S = \Big\lfloor \frac{RF_{max} - RF_{min}}{\Delta_{RF}} \Big\rfloor + 1$$
| $RF_{min}, RF_{max}$ | smallest and largest revenue factor | × price | Inputs: Revenue factor, smallest / largest |
| $\Delta_{RF}$ | step between shells | × price | Inputs: Revenue factor step |
| $s$ | shell number (0 = smallest; the app shows $s + 1$) | – | |
| $S$ | number of shells (at most 250) | – | |
:::

## Block value at a revenue factor {#rfvalue}
kw: block value revenue factor scaled price

:::eq! Block value at a revenue factor
$$v_b(RF) = RF \cdot \text{Revenue}_b - \big(\text{Selling}_b + \text{Processing}_b + \text{Mining}_b + \text{Haul}_b\big)$$
| $\text{Revenue}_b$ | revenue of block $b$ at the base price | CAD | {{eq:Revenue}} |
| $RF$ | revenue factor | × price | {{eq:Revenue factors}} |
Only the price is scaled; every cost stays the same. $v_b(1) = v_b$, so the shell at $RF = 1$ is the LG pit.
:::

## Nested pits {#nested}
kw: nested shells divide and conquer increment shell of a block

The pit at $RF_s$ is the maximum closure ({{sec:closure}}) of the values $v_b(RF_s)$, with the same slopes and forbidden blocks. A higher price never makes a pit smaller, so the pits are **nested**.

:::eq Nesting
$$\text{Pit}(RF_0) \subseteq \text{Pit}(RF_1) \subseteq \dots \subseteq \text{Pit}(RF_{S-1})$$
:::

That makes the solve faster without changing the answer. When the pits at $RF_{lo}$ and $RF_{hi}$ are known, a factor between them only needs the blocks in $\text{Pit}(RF_{hi})$ and not in $\text{Pit}(RF_{lo})$: the smaller pit is mined anyway (its blocks and the arcs to them are left out), and the larger pit bounds the answer. The app solves $RF_{max}$, then $RF_{min}$ inside it, then always the middle factor between two solved ones (divide and conquer).

:::eq Shell of a block
$$\text{shell}(b) = \min\{\,s : b \in \text{Pit}(RF_s)\,\}$$
The **increment** of shell $s$ is the blocks with $\text{shell}(b) = s$.
:::

## Pit-by-pit totals {#pitbypit}
kw: pit by pit totals candidate final pit base price

For every $s$, the totals of {{eq:Pit totals}} are summed over $\text{Pit}(RF_s)$ (the pit if this shell were the final pit) and over the increment of shell $s$. All values use the **base price** ($v_b$, $RF = 1$): a shell is a candidate final pit, valued at the real price.

## Time on the clean coal clock {#clock}
kw: discount NPV plant capacity clock year time discounted value

Blocks are mined in a given order $b_1, b_2, \dots$ (set by {{sec:bestworst}}). The plant capacity sets the clock; waste is mined together with the coal it uncovers (no BCM limit yet).

:::eq! Discounted value on the clean coal clock [@M413, L3]
$$t_q = \frac{\sum_{p < q} C_{b_p} + \frac12 C_{b_q}}{K},\qquad y_q = \lfloor t_q \rfloor + 1,\qquad \text{NPV} = \sum_q \frac{v_{b_q}}{(1 + i)^{y_q}}$$
| $C_b$ | clean coal of block $b$ | t | {{eq:Coal tonnes}} |
| $K$ | plant capacity | t clean / yr | Inputs: Plant capacity (Mt × $10^6$) |
| $t_q$ | time when block $b_q$ is mined (at the middle of its clean coal) | yr | |
| $y_q$ | year of block $b_q$; its value is discounted at the end of that year | – | |
| $i$ | discount rate | per yr | Inputs: Discount rate |
| $v_b$ | block value at the base price | CAD | {{eq:Block value}} |
Years of mining for pit $s$: $L_s$ = clean coal of the pit / $K$.
:::

## Fixed cost {#fixed}
kw: fixed cost overheads per year life present value

Overheads paid every year the pit is mined, whatever is moved, are taken off at each year end over the life (the last, part year pays its share).

:::eq Discounted fixed cost
$$PV_{fixed}(s) = \sum_{y=1}^{\lfloor L_s \rfloor} \frac{F_{fix}}{(1 + i)^{y}} + \frac{(L_s - \lfloor L_s \rfloor)\,F_{fix}}{(1 + i)^{\lfloor L_s \rfloor + 1}}$$
| $L_s$ | life of pit $s$ | yr | {{eq:Discounted value on the clean coal clock}} |
| $F_{fix}$ | fixed cost per year (not already in the unit costs) | CAD/yr | Inputs: Fixed cost (CAD M × $10^6$) |
| $PV_{fixed}(s)$ | discounted fixed cost of pit $s$ | CAD | |
The table also shows the undiscounted value minus $F_{fix}\,L_s$. The fixed cost does not change the shells themselves; it only changes how each candidate final pit is valued. Leave it at 0 when the mining cost per BCM is used as the all-in cost.
:::

## Nested-shell order and whole-pit top-down {#bestworst}
kw: best case worst case order shell by shell bench by bench schedule bracket

* **Nested-shell order** for final pit $s$: increment 1 first, then increment 2, … up to increment $s$; inside each increment, top bench first. This is the most value the nested shells can give, because higher-value rock comes first (each increment is still mined whole before the next).
* **Whole-pit top-down** for final pit $s$: the whole pit bench by bench, top bench first, ignoring the shells.

Whittle's pit-by-pit graph calls these two the *best case* and the *worst case*. The app uses the names of the orders instead: the nested-shell order is not an upper bound on the value of a pit (pushbacks that split a large increment along strike can do better, {{sec:pbwhat}}), and the whole-pit top-down order is not the worst possible sequence.

Both use the clock of {{eq:Discounted value on the clean coal clock}}, sorted by bench from the top (then by column), and both take off $PV_{fixed}(s)$ (the life is the same in both cases). A real schedule sits between the two: pushbacks ({{sec:pbwhat}}) are the way to get close to the nested-shell order while keeping enough working room. The ★ in the table marks the shell with the highest nested-shell order value. Mining (BCM) capacity, ramps and minimum mining width are not in these numbers yet.

## Choosing the final pit {#finalpit}
kw: final pit selection worst case peak best case flat robust shell

The pit-by-pit graph is used to pick the final pit before the pushbacks are cut [@M413, L3] [@M419, L4]. Up to $RF = 1$ (a final pit inside the LG pit), the shells table marks:

:::eq Final pit hints
$$s_{worst} = \arg\max_{s:\,RF_s \le 1} NPV_{worst}(s),\qquad s_{flat} = \min\{\, s : RF_s \le 1,\ NPV_{best}(s) \ge NPV_{best}^{max} - 0.01\,\lvert NPV_{best}^{max}
vert \,\}$$
| $NPV_{best}, NPV_{worst}$ | value of shell $s$ as the final pit, nested-shell order and whole-pit top-down | CAD | {{sec:bestworst}} |
| $NPV_{best}^{max}$ | highest nested-shell order value up to $RF = 1$ | CAD | |
| $s_{worst}$ | ▲: the shell where mining bench by bench is worth the most | – | |
| $s_{flat}$ | ●: the first shell whose nested-shell order value is within 1% of the highest | – | |
The rows between $s_{worst}$ and $s_{flat}$ are shaded as the suggested range. A real schedule lands between the two curves; beyond the range a bigger pit adds little value but more waste and life, and $RF_s$ itself is the price drop the last increment can take ($RF = 0.8$ still pays 20% below today's price). The 1% is a display threshold, not a rule. The choice also weighs the uncertainty of that shell ({{sec:uncwhy}}), the pit limit, dumps and infrastructure. The chosen factor is the Inputs field "Final pit (revenue factor)", used by the pushbacks.
:::

The shells section draws the chosen shell as a smooth pit surface: the bench design of {{sec:benchwhy}} to {{sec:benchlimit}}, run with the shell's column floors (lowest mined block of the shell in each column) in place of the LG pit's, so it has the same floor, blast footwall, benched highwall and pit limit rules.

## Year by year {#yearly}
kw: yearly table cost per year cash flow annual revenue mining haul processing selling

The **Year by year** card lists one final pit (any shell) in the nested-shell or whole-pit top-down order, year by year. Each block goes to its year $y_q$ of {{eq:Discounted value on the clean coal clock}}; the quantities and money of {{sec:tonnes}} to {{sec:efh}} are summed per year.

:::eq Cash flow of a year
$$\text{Cost}_y = \sum_{q:\,y_q = y} \big(\text{Mining} + \text{Haul} + \text{Processing} + \text{Selling}\big)_{b_q} + F_y,\qquad \text{CF}_y = \sum_{q:\,y_q = y} \text{Revenue}_{b_q} - \text{Cost}_y,\qquad \text{DCF}_y = \frac{\text{CF}_y}{(1 + i)^y}$$
| $F_y$ | fixed cost of year $y$: $F_{fix}$ in each full year of the life, $(L_s - \lfloor L_s \rfloor)\,F_{fix}$ in the last, part year | CAD | {{eq:Discounted fixed cost}} |
| $\text{CF}_y$ | cash flow of year $y$ | CAD | |
| $\text{DCF}_y$ | discounted cash flow of year $y$ | CAD | |
The sum of $\text{DCF}_y$ over the years equals the nested-shell or whole-pit top-down value of that pit, and the sum of $\text{CF}_y$ equals its undiscounted value minus $F_{fix}\,L_s$. The table also shows the cost per clean t, $\text{Cost}_y / \sum C$, and the strip ratio of the year (BCM waste / BCM coal).
:::

## Break-even prices {#breakeven}
kw: break-even price BE marginal average USD per clean tonne shell price

All break-even prices are in **USD per clean t**, like the coal price on the Inputs tab. Revenue is linear in the price, $\text{Revenue}_b = C_b\,P\,F$ ({{eq:Revenue}}), so each break-even is a cost divided by the clean coal it pays for.

:::eq Shell price (marginal break-even)
$$P_{shell}(s) = RF_s\,P$$
| $P$ | clean coal price | USD/t | Inputs: Clean coal price |
The price at which pit $s$ is the LG pit: its last increment just pays.
:::

:::eq! Break-even price of a pit (average)
$$P_{BE,pit}(s) = \frac{\sum_{b \in \text{Pit}_s} k_b + F_{fix}\,L_s}{F \sum_{b \in \text{Pit}_s} C_b}$$
| $k_b$ | all costs of block $b$: $\text{Revenue}_b - v_b$ = selling + processing + mining + haul | CAD | {{eq:Block value}} |
| $C_b$ | clean coal of block $b$ | t | {{eq:Coal tonnes}} |
| $F$ | exchange rate | CAD per USD | Inputs: Exchange rate |
| $F_{fix}, L_s$ | fixed cost per year, pit life | | {{eq:Discounted fixed cost}} |
The price at which the whole pit's undiscounted value is zero. **B/E increment** is the same ratio over the increment of shell $s$ alone, without the fixed cost.
:::

:::eq Break-even price of the nested-shell / whole-pit top-down orders NPV
$$P_{BE,NPV}(s) = \frac{\sum_q k_{b_q} / (1+i)^{y_q} + PV_{fixed}(s)}{F \sum_q C_{b_q} / (1+i)^{y_q}}$$
| $y_q$ | year of block $b_q$ in the best or worst order | – | {{eq:Discounted value on the clean coal clock}} |
| $PV_{fixed}(s)$ | discounted fixed cost | CAD | {{eq:Discounted fixed cost}} |
The price at which that case's NPV is zero. The years are kept fixed when the price changes (the clock is clean coal, not money), which is why it is a single division. The pit itself is also kept: these are the break-evens of **this** pit, not of the pit that the break-even price would give.
:::

# Uncertainty: geology and coal price
:: Step 3: seam realisations, and what they do to the LG pit, the design pit and the nested shells (413 risk analysis).

## Why and what {#uncwhy}
kw: stochastic uncertainty realisations simulation risk analysis seam model exploration

Code: `src/core/stochastic.ts` (`FieldGen`, `fields`, `realCoal`, `valueParts`, `runUncertainty`), `src/ui/UncertaintyPanel.tsx` · geological uncertainty in traditional design, risk analysis of a fixed design [@M413, L4 and L7]

The seam model comes from exploration holes only, so it is uncertain, more so at depth. A **realisation** is one possible version of the seams: every seam interval is moved up or down and made thicker or thinner by random errors with a set size and spatial continuity. Many equally likely realisations show how much the pit numbers can move.

:::steps
Stage A :: Keep each pit as it is (LG pit, the final pit chosen on the shells tab ({{sec:finalpit}}), design pit, every nested shell) and value it on every realisation: P10 / P50 / P90 of clean coal, value and NPV. This is the risk analysis of a traditional design [@M413, L7].
Stage B :: One LG run on the expected block value (average over the realisations), compared with the base LG pit.
Stage C (optional) :: One LG run on each of the first $N_C$ realisations: the share of realisations in which each column is mined.
:::

:::warn
No hole coordinates or geology error numbers are used yet. Every σ and range below is an **assumption** (shown as such in the app); the Low / Mid / High HW presets are there to see how much the answer depends on them. Only seam position and thickness vary: structure (faults, thrust repeats), coal quality, yield and price do not.
:::

## Errors grow with depth {#uncdepth}
kw: sigma standard deviation depth partial conditioning collar topo

The holes are collared on topo, so the model is best right under topo and gets worse with depth. Without hole coordinates the simulation is not conditioned to holes; instead σ grows with depth below topo ("partial conditioning by depth").

:::eq Error size by depth
$$\sigma(d) = \sigma_0 + (\sigma_{D} - \sigma_0)\,\min\!\Big(1, \frac{\max(0, d)}{D}\Big),\qquad d = z_{topo}(c) - z_{HW}$$
| $d$ | depth of the seam's HW below topo in column $c$ | m | {{eq:Seam intervals from the crossings}} |
| $\sigma_0, \sigma_D$ | standard deviation at topo and at the reference depth: HW elevation (m) or thickness (fraction) | m or – | Inputs: HW elevation σ at topo / at reference depth; Thickness σ at topo / at reference depth |
| $D$ | reference depth; σ is constant below it | m | Inputs: Reference depth |
Defaults (all **assumptions**, no geology data yet): thickness σ 5% at topo to 25% at depth; HW elevation presets Low 0.5 → 3 m, Mid 1 → 6 m, High 2 → 12 m. These are **local** errors of one column; {{sec:uncgsc}} compares the total spread they give with the GSC resource categories.
:::

## Spatial continuity (variogram) {#uncvario}
kw: variogram spherical range anisotropy strike dip correlation

Neighbouring columns have similar errors. The errors are Gaussian random fields with a spherical correlation, longer along strike than along dip.

:::eq Spherical correlation [@GSC88]
$$\rho(h) = \begin{cases} 1 - \tfrac32 h + \tfrac12 h^3 & h < 1 \\ 0 & h \ge 1 \end{cases},\qquad h = \sqrt{\Big(\frac{u}{a_S}\Big)^2 + \Big(\frac{w}{a_D}\Big)^2}$$
| $u, w$ | separation of two columns along strike and along dip | m | |
| $a_S, a_D$ | range along strike and along dip | m | Inputs: Variogram range along strike / along dip |
| $h$ | normalised separation | – | |
Defaults 400 m along strike and 200 m along dip, an **assumption** taken from the hole spacing of complex geology in GSC 88-21 Table 5 (100 to 400 m along a section, 150 to 600 m between sections).
:::

:::eq Strike direction
$$\theta_{dip} = \operatorname{atan2}\Big(\sum_c \sin\delta_c \sin\alpha_c,\ \sum_c \sin\delta_c \cos\alpha_c\Big),\qquad \theta_{strike} = \theta_{dip} + 90°$$
| $\delta_c, \alpha_c$ | local dip and dip direction of column $c$ | ° | {{eq:Dip and dip direction}} |
| $\theta_{dip}$ | mean dip direction, each column weighted by $\sin\delta_c$ | ° from north | |
The app also shows how consistent the dip direction is: $R = \lvert \sum_c \sin\delta_c\,(\sin\alpha_c, \cos\alpha_c)\rvert / \sum_c \sin\delta_c$ (1 = every column dips the same way).
:::

## Simulating the fields {#uncfft}
kw: circulant embedding FFT Gaussian random field simulation seed

The fields cover the box of columns that hold coal. Each field has mean 0 and variance 1 and is scaled by σ later. The normal random numbers come from a seeded uniform generator by the Box-Muller method [@BM58].

:::eq Circulant embedding [@DN97]
$$\lambda = \operatorname{FFT}_2(\rho_{per}),\qquad Y = \operatorname{FFT}_2\Big(\sqrt{\lambda^+ / (M\,\bar\rho)} \odot (\xi_1 + i\,\xi_2)\Big),\qquad Z_1 = \operatorname{Re}\,Y,\ Z_2 = \operatorname{Im}\,Y$$
| $\rho_{per}$ | the correlation laid on a periodic $m_1 \times m_2$ grid, at least one range larger than the box each way (powers of 2) | – | {{eq:Spherical correlation}} |
| $M$ | $m_1 m_2$ | – | |
| $\lambda^+$ | eigenvalues with negative ones set to 0 (the app shows the share removed) | – | |
| $\bar\rho$ | $\sum \lambda^+ / M$, so the fields keep variance 1 | – | |
| $\xi_1, \xi_2$ | independent standard normal numbers (seeded generator, Box-Muller) | – | Inputs: Random seed |
| $Z_1, Z_2$ | two independent fields, cut to the box | – | |
Realisation $k$ uses its own stream of random numbers from the seed, so the same seed always gives the same realisations.
:::

## A seam realisation {#uncseam}
kw: realisation HW shift thickness error seam interval perturbation

Each realisation draws one HW field $Z$ (shared by all seams, so the seams in a column move together) and one thickness field $E_s$ per seam.

:::eq! Perturbed seam interval
$$z'_{HW} = \min\big(z_{topo},\ z_{HW} + \sigma_z(d)\,Z(c)\big),\qquad t' = \max\big(0,\ t\,(1 + \sigma_t(d)\,E_s(c))\big),\qquad z'_{FW} = z_{HW} + \sigma_z(d)\,Z(c) - t'$$
| $z_{HW}, z_{FW}$ | HW and FW of one interval of seam $s$ in column $c$ (HW clipped to topo) | m | {{eq:Seam intervals from the crossings}} |
| $t$ | thickness $z_{HW} - z_{FW}$ | m | |
| $\sigma_z, \sigma_t$ | HW elevation σ (m) and thickness σ (fraction) at the depth of this interval | | {{eq:Error size by depth}} |
| $Z, E_s$ | unit fields of this realisation | – | {{eq:Circulant embedding}} |
Then the coal per block is made exactly as in {{eq:Coal volume of a block}}: overlap of the new intervals with each block, intervals thinner than the min mineable thickness count as waste, and a block holds at most its own volume. Coal pushed below the lowest block of the model or above topo is lost. With σ = 0 the base model comes back exactly (tested).
:::

## Value on a realisation {#uncvalue}
kw: block value linear coal expected block value

Every term of {{eq:Block value}} is either a fixed amount per block or proportional to the block's coal, so a realisation only changes the coal:

:::eq Block value is linear in coal
$$v_b^{(k)} = v_b^0 + \Delta v_b\,Q_b^{(k)},\qquad C_b^{(k)} = \kappa\,Q_b^{(k)},\qquad \kappa = \frac{\rho_c\,r\,Y}{1 - \text{dil}}$$
| $Q_b^{(k)}$ | coal BCM of block $b$ in realisation $k$ | BCM | {{eq:Perturbed seam interval}} |
| $v_b^0$ | value of the block with no coal (mining and waste haul) | CAD | {{eq:Block value}} |
| $\Delta v_b$ | value of one more BCM of coal in this block | CAD/BCM | {{eq:Block value}} |
| $\rho_c, r, Y, \text{dil}$ | coal density, recovery, yield, dilution | | Inputs: Coal |
| $C_b^{(k)}$ | clean coal of block $b$ in realisation $k$ | t | {{eq:Coal tonnes}} |
:::

## Stage A: fixed pits {#uncstagea}
kw: stage A risk analysis P10 P50 P90 percentile fixed pit design pit shells

The LG pit, the design pit and each nested shell keep their blocks. For each realisation the app sums clean coal and value over the pit and computes the NPV on the clean coal clock ({{eq:Discounted value on the clean coal clock}}) with the realisation's clean coal: bench by bench (whole-pit top-down order) for the LG, design and Stage B pits; nested-shell and whole-pit top-down orders for the shells ({{sec:bestworst}}). The fixed cost is taken off as in {{eq:Discounted fixed cost}}.

:::eq Percentiles
$$P_q = x_{(\lfloor j \rfloor)} + (j - \lfloor j \rfloor)\big(x_{(\lceil j \rceil)} - x_{(\lfloor j \rfloor)}\big),\qquad j = \frac{q}{100}(N - 1)$$
| $x_{(0)} \le \dots \le x_{(N-1)}$ | the $N$ realisation values, sorted | | |
| $q$ | 10, 50 or 90 | % | |
P10 = 10% of the realisations are below. With 20 realisations P10 and P90 sit between the 2nd and 3rd lowest and highest values, so they move a little with the seed.
:::

## Stage B: LG on the expected block value {#uncstageb}
kw: stage B expected value pit E-type average coal

:::eq Expected block value [@M413, L7]
$$\bar v_b = \frac1N \sum_{k=1}^{N} v_b^{(k)} = v_b^0 + \Delta v_b\,\bar Q_b,\qquad \bar Q_b = \frac1N \sum_k Q_b^{(k)}$$
| $N$ | number of realisations | – | Inputs: Realisations |
The LG pit of $\bar v_b$ ({{sec:closure}}, same slopes and forbidden blocks) is compared with the base LG pit, and valued on every realisation like the Stage A pits. Because the value is linear in coal, this pit equals the LG pit of the average coal; it differs from the base pit only where the average coal differs from the base model (clipping at topo, the min mineable thickness, coal leaving the model).
:::

## Stage C: probability that a column is mined {#uncstagec}
kw: stage C probability map LG per realisation perfect information

:::eq Probability that a column is mined
$$p(c) = \frac{1}{N_C}\,\#\{\,k \le N_C : \text{the LG pit of } v^{(k)} \text{ mines a block of column } c\,\}$$
| $N_C$ | realisations with their own LG run | – | Inputs: LG runs for the probability map |
Each of these pits is fitted to its own realisation (perfect information), so their values are higher than one pit can reach on average; they show how far the best pit moves, not a value to plan on.
:::

:::eq Pit floor range
$$\Delta z_{floor}(c) = \max_{k \le N_C} z^{(k)}_{floor}(c) - \min_{k \le N_C} z^{(k)}_{floor}(c)$$
| $z^{(k)}_{floor}(c)$ | floor of column $c$ in the LG pit of realisation $k$ (toe of the lowest mined block; topo if that pit does not mine the column) | m | {{eq:Pit floor}} |
Shown for the columns that at least one of these pits mines. When the pit limit boundary holds the outline, the pits differ in depth rather than in outline, and this map shows where.
:::

## Check against the GSC resource categories ★ {#uncgsc}
kw: GSC measured indicated inferred total uncertainty calibration check Paper 88-21 cover

![Cover of GSC Paper 88-21](gsc88-21-cover.jpg)

GSC Paper 88-21 [@GSC88] is the source this app leans on most (★ in the contents): the coal block-and-strip idea and density table ({{sec:coal}}), the hole spacings behind the variogram ranges ({{sec:uncvario}}), the thickness error read as 2σ ({{sec:uncdepth}}) and the resource categories below.

GSC 88-21 says that, from experience with Canadian coal deposits, measured resource quantities are known within about 10%, indicated within about 20% and inferred within about 50% [@GSC88, p. 9]. These are errors of **whole resource estimates**, not of one column: local errors that are not correlated over long distances largely cancel when summed over a deposit.

:::eq Total clean coal spread
$$\Delta_q = \frac{P_q\big(C^{(1)}_{tot}, \dots, C^{(N)}_{tot}\big) - C^{0}_{tot}}{C^{0}_{tot}},\qquad q = 10, 50, 90$$
| $C^{(k)}_{tot}$ | clean coal of every block of the model (or of the LG pit) in realisation $k$ | t | {{eq:Block value is linear in coal}} |
| $C^{0}_{tot}$ | the same in the base model | t | {{eq:Pit totals}} |
| $P_q$ | percentile | t | {{eq:Percentiles}} |
The app shows $\Delta_{10}, \Delta_{50}, \Delta_{90}$ next to the GSC ranges. If the seam model is mostly indicated or inferred and the spread is only a few percent, the assumed σ or ranges are too small, or the main risk is structural (faults, thrust repeats), which is not simulated.
:::

## Coal price paths {#uncprice}
kw: price uncertainty mean reversion Ornstein-Uhlenbeck volatility half-life price path coking coal simulation MIME325

Code: `price.ts` (`pricePath`, `priceMult`, `fitPrice`) · [@M325, lecture 5] [@BS01]

The input "What is uncertain" chooses what changes from one realisation to the next: the seams ({{sec:uncseam}}), the coal price, or both (realisation $k$ = seam realisation $k$ + price path $k$). The same choice is used by the Uncertainty tab, the schedule risk check ({{sec:optrisk}}) and the stochastic schedule ({{sec:optsip}}).

:::eq! Mean-reverting log price [@M325, lecture 5]
$$x_t = \mu + \big(x_{t-1} - \mu\big)\,e^{-\theta} + \sigma\,\varepsilon_t,\qquad x_0 = \ln P_0,\qquad \theta = \frac{\ln 2}{h},\qquad P_t = e^{x_t}$$
$$\mu = \ln\bar P - \tfrac12\,\text{sd}(x_\infty)^2$$
| $P_t$ | clean coal price in year $t$ of the path | USD/t | |
| $P_0$ | price at the start (0 = the clean coal price) | USD/t | Inputs: Price at the start |
| $\bar P$ | long-run mean price (0 = the clean coal price) | USD/t | Inputs: Long-run mean price |
| $\sigma$ | yearly shock of the log price, 1σ | – | Inputs: Price volatility (default 0.3, assumption) |
| $h$ | half-life: years for half of the gap to $\bar P$ to close | yr | Inputs: Price half-life (default 2, assumption) |
| $\varepsilon_t$ | independent standard normal numbers, fixed by the seed and $k$ (Box-Muller, as in {{sec:uncfft}}) | – | Inputs: Random seed |
| $\mu$ | log price the paths revert to | – | {{eq:Long-run spread of the log price}} |
$\mu$ is set so that the long-run **expected** price is $\bar P$: a lognormal price has mean = median × $e^{\text{sd}^2/2}$, so reverting to $\ln\bar P$ itself would make the average price about 9% higher than $\bar P$ with the default inputs. The course writes the process for the price itself, $dx_t = \kappa(\theta - x_t)\,dt + \sigma x_t\,dz_t$, and notes that it can go negative. Here it is written for the log price, sampled exactly once a year, so prices stay positive and $\sigma$ reads as a relative change (0.3 ≈ ±30% in one year at the mean). Year $t$ of the path is used as the price of everything sold in year $t$. Exchange rate fixed. With $\sigma = 0$ and $P_0 = \bar P$ = the clean coal price every path stays at the base price and every realisation gives the base model numbers (tested).
:::

:::eq Long-run spread of the log price
$$\text{sd}(x_\infty) = \frac{\sigma}{\sqrt{1 - e^{-2\theta}}}$$
| $\sigma$, $\theta$ | as in {{eq:Mean-reverting log price}} | | |
How far the paths spread once the start is forgotten. With $\sigma$ = 0.3 and $h$ = 2 yr it is about ±42% of the log price (1σ).
:::

:::eq Expected price of a year
$$E[P_t] = \exp\!\Big(m_t + \frac{v_t}{2}\Big),\qquad m_t = \mu + (\ln P_0 - \mu)\,e^{-\theta t},\qquad v_t = \sigma^2\,\frac{1 - e^{-2\theta t}}{1 - e^{-2\theta}}$$
| $m_t$, $v_t$ | mean and variance of the log price in year $t$ | – | |
The dashed line of the price chart on the Uncertainty tab. It goes from $P_0$ to $\bar P$. Checked against 8 000 simulated paths (mean of year 30 within 3% of $\bar P$, years 1, 3, 6 and 30 within 3% of $E[P_t]$).
:::

:::eq Value of a block with a price path
$$v_b^{(k)} = v_b + (r^{(k)}_{t_b} - 1)\, C_b\, P\, X,\qquad r^{(k)}_t = \frac{P^{(k)}_t}{P}$$
| $v_b$, $C_b$ | block value and clean coal at the base price ({{eq:Block value is linear in coal}}, the seam realisation when geology varies too) | CAD, t | |
| $P$, $X$ | base clean coal price and exchange rate | USD/t, CAD/USD | Inputs: Clean coal price, Exchange rate |
| $t_b$ | year the block is mined on the clean coal clock | yr | {{eq:Discounted value on the clean coal clock}} |
| $r^{(k)}_t$ | revenue multiplier of year $t$ on path $k$ | – | {{eq:Mean-reverting log price}} |
Only the revenue moves with the price; mining, haul, processing and selling costs do not. The pits and shells keep their outlines (the LG pit is undiscounted at the base price), so with the price alone Stage B and Stage C are skipped. In the schedule replay and the stochastic schedule the coal margin of year $t$ becomes $m + (r_t - 1)PX$ per clean t fed; the shortfall penalty stays at the base margin.
:::

:::eq Fitting the model to a price history [@M325, lecture 5] [@BS01]
$$x_t - x_{t-1} = c + b\,x_{t-1} + e_t \;\Rightarrow\; e^{-\theta} = 1 + b,\quad h = \frac{\ln 2}{\theta},\quad \sigma = \sqrt{\frac{\sum e_t^2}{n - 2}},\quad \bar P = e^{-c/b + \text{sd}(x_\infty)^2/2}$$
| $x_t$ | log of the yearly price $t$ of the history | – | pasted on the Uncertainty tab |
| $b$, $c$ | slope and intercept of the least-squares line | – | |
| $n$ | number of yearly changes | – | |
The course regresses the price change on the previous price (Excel SLOPE, INTERCEPT and STEYX: $\kappa$ = −slope, $\theta$ = intercept / $\kappa$, $\sigma$ = STEYX / $\theta$); this is the same regression on the log price. It needs $-1 < b < 0$ (a pull back to a mean) and a half-life under 100 years, otherwise the fit is refused. A few decades of yearly prices give a rough half-life; the long-run mean of the past is not a forecast. Recovered within a few percent from a simulated 3 000-year path (tested).
:::

## Run time {#uncruntime}
kw: run time uncertainty speed

One realisation (fields, coal per block, valuing every pit and shell) takes well under a second; Stage B is one LG solve and Stage C one LG solve per map run. The estimate next to the button adds: the LG and shells if they are out of date, $N \times$ the time per realisation (learned in this browser, scaled by the block count) and $(1 + N_C)$ LG run-time estimates ({{eq:Run-time estimate}}).

# Pushbacks
:: Step 4: the final pit (a chosen shell, or the LG pit) cut into a set number of pushbacks (phases) that can be mined one after the other, from finer nested shells.

## What a pushback is {#pbwhat}
kw: pushback phase cutback stage pit-by-pit nested pits equal size

Code: `src/core/pushbacks.ts` (`fineFactors`, `runPushbacks`, `applyMinWidth`, `phasesValid`), `src/ui/PushbacksPanel.tsx` · phases from nested pits, minimum pushback width [@M419, L4] [@GD12]

A pushback (phase, cutback) is a part of the final pit that is mined as one unit, in a set order, so that the most valuable, least stripped rock comes first [@M419, L4]. The nested shells ({{sec:nested}}) are the guide, but they cannot be used as phases directly: neighbouring shells can differ a lot in size, so they are grouped into fewer, workable pushbacks with a minimum width [@M419, L4]. Grouping nested pits by their discounted value is the approach that [@GD12] describes for the conventional design.

:::steps
1. Fine shells :: Nested shells from $RF_{min}$ to the final pit's factor in small steps.
2. Units :: Each shell increment is one unit; an increment with more coal than one pushback should hold is cut into slices along strike.
3. Boundaries :: The units, in order, are grouped into $n$ pushbacks, either for the highest NPV or for about the same clean coal each.
4. Minimum width :: Narrow parts of each pushback go to the pushback before it.
5. Direction :: Steps 2 to 4 run with the strike slices mined both ways; the app keeps the way with the higher NPV.
:::

## Fine nested shells {#pbfine}
kw: fine shells revenue factor step pushback

:::eq Fine revenue factors
$$RF_s = RF_{min} + s\,\Delta_{pb},\quad s = 0, 1, \dots \text{ while } RF_s < RF_{final},\qquad \text{then a last factor } RF_{final}$$
| $RF_{min}$ | smallest revenue factor | × price | Inputs: Revenue factor, smallest |
| $RF_{final}$ | revenue factor of the final pit, at most 1 (1 = the LG pit) | × price | Inputs: Final pit (revenue factor), {{sec:finalpit}} |
| $\Delta_{pb}$ | step between the fine shells (at most 200 shells) | × price | Inputs: Revenue factor step for the phase boundaries |
:::

The final pit is the shell at $RF_{final}$, solved inside the LG pit (the LG pit itself when $RF_{final} = 1$). Each fine pit is then solved exactly as in {{sec:nested}} (maximum closure of $v_b(RF_s)$ from {{eq:Block value at a revenue factor}}, divide and conquer) inside the final pit. In the rest of this part, "the pit" means the final pit. $\text{shell}(b)$ is defined as in {{eq:Shell of a block}}. The finer step matters because one step in RF can add a large amount of coal at once.

## Strike slices {#pbslice}
kw: strike slice long axis principal axis big increment along strike

An increment that holds more clean coal than an even share of the pit cannot be split by price: all its blocks become worth mining at the same RF. It is cut along strike instead.

:::eq Strike axis of the pit
$$\theta = \tfrac12 \operatorname{atan2}\Big(2\sum_b \Delta x_b \Delta y_b,\ \sum_b \Delta x_b^2 - \sum_b \Delta y_b^2\Big),\qquad \mathbf{a} = (\cos\theta, \sin\theta),\qquad p_b = (\Delta x_b, \Delta y_b)\cdot\mathbf{a}$$
| $\Delta x_b, \Delta y_b$ | column of block $b$ minus the mean column of all final pit blocks (east, north) | columns | |
| $\theta$ | long axis of the final pit in plan (principal axis, every block counts once) | rad from east | |
| $p_b$ | position of block $b$ along that axis | columns | |
:::

:::eq Slices of an increment
$$m_s = \begin{cases} \lceil C_{inc,s} / C_{cut} \rceil & C_{inc,s} > C_{cut} \\ 1 & \text{otherwise} \end{cases},\qquad C_{cut} = \frac{C_{LG}}{n},\qquad q_b = \min\Big(m_s - 1,\ \Big\lfloor \frac{\sum_{b' \prec b} C_{b'} + \frac12 C_b}{C_{inc,s} / m_s} \Big\rfloor\Big)$$
| $C_{inc,s}$ | clean coal of the increment of shell $s$ | t | {{eq:Coal tonnes}} |
| $C_{LG}$ | clean coal of the final pit | t | |
| $n$ | number of pushbacks | – | Inputs: Number of pushbacks |
| $m_s$ | number of strike slices of increment $s$ | – | |
| $b' \prec b$ | blocks of the same increment that come before $b$ along the axis, in the mining direction ($p$ rising or falling) | – | |
| $q_b$ | slice of block $b$ (0 = mined first): equal clean coal per slice | – | |
:::

A slice must be mineable after the slices before it. Blocks are visited from the top bench down; if block $b$ needs (by {{sec:arcs}}) a block $u$ of the same increment that is in a later slice, $b$ moves to that slice: $q_b \leftarrow \max(q_b, q_u)$. The needed blocks are always on higher benches, so one top-down pass is enough. A slice left with no blocks (all of them waited for a later slice, or an increment with fewer blocks than slices) is dropped, so no pushback is ever empty.

## Choosing the boundaries {#pbdp}
kw: dynamic programming boundaries NPV phase order clock offset equal clean coal

The units in order are $1, 2, \dots, U$: increment by increment from the smallest shell, and the slices of a cut increment in the mining direction. A pushback is a run of consecutive units. Inside a pushback the blocks are mined top bench first (then by column), on the clean coal clock of {{eq:Discounted value on the clean coal clock}}, starting where the pushbacks before it stopped.

:::eq Value of one pushback
$$P(a, b) = \sum_{q} \frac{v_{x_q}}{(1+i)^{y_q}},\qquad y_q = \Big\lfloor \frac{\sum_{u \le a} C_u + \sum_{p<q} C_{x_p} + \frac12 C_{x_q}}{K} \Big\rfloor + 1$$
| $a, b$ | the pushback holds units $a+1$ to $b$ | – | |
| $x_1, x_2, \dots$ | its blocks, top bench first | – | |
| $C_u$ | clean coal of unit $u$ (the units before start the clock) | t | |
| $v_x, K, i$ | block value, plant capacity, discount rate | | {{eq:Discounted value on the clean coal clock}} |
:::

:::eq! Highest NPV boundaries (dynamic programming)
$$F_1(b) = P(0, b),\qquad F_k(b) = \max_{k-1 \le a < b} \big[F_{k-1}(a) + P(a, b)\big],\qquad \text{NPV}^* = F_n(U)$$
| $F_k(b)$ | best NPV of units $1..b$ cut into $k$ pushbacks | CAD | |
| $n$ | number of pushbacks (fewer if there are fewer units) | – | Inputs: Number of pushbacks |
Following the maximising $a$ back from $F_n(U)$ gives the $n - 1$ boundaries. The search is exact for the given units and order.
The NPV shown for a plan (and the nested-shell and whole-pit top-down orders on the Pushbacks tab) is $\text{NPV}^* - PV_{fixed}$ ({{eq:Discounted fixed cost}}) over the life of the final pit. Every plan mines the same pit, so the fixed cost does not change which boundaries win.
:::

:::eq Equal clean coal boundaries
$$b_j = \arg\min_{u} \Big|\, \sum_{u' \le u} C_{u'} - \frac{j}{n}\,C_{LG} \Big|,\qquad j = 1, \dots, n-1,\qquad b_{j-1} < u < U$$
Each boundary is the unit end closest to an even share of the clean coal, so the pushbacks run for similar numbers of years. The app shows both rules; the NPV rule is never lower before the width rule, since it searches every set of boundaries.
:::

## Minimum pushback width {#pbwidth}
kw: minimum mining width shovel heading narrow pushback bench

A pushback must leave room for the shovel and trucks on every bench [@M419, L4]. Each block is checked on its own bench.

:::eq Narrow block
$$d_{in}(b) + d_{out}(b) - \Delta x < W$$
| $d_{in}(b)$ | plan distance from block $b$ to the nearest column on the same bench that is already open: a block of an earlier pushback | m | |
| $d_{out}(b)$ | plan distance to the nearest column on the same bench still standing after this pushback: a later pushback or outside the final pit | m | |
| $\Delta x$ | block size; the distances are centre to centre, so $d_{in} + d_{out} - \Delta x$ is the width of rock this pushback takes at $b$ | m | Inputs: Block size (plan) |
| $W$ | minimum pushback width | m | Inputs: Minimum pushback width |
A position above topo (air) counts on neither side: a bench that daylights on the hillside is not a narrow cut.
:::

For pushbacks 2 to $n$, every narrow block moves to the pushback before it, together with every block of its pushback above it that it needs (so the earlier pushback can still be mined on its own). This runs **once** per pushback, from the first: repeating it peels whole pushbacks away one strip at a time. The narrow blocks that are left after the pass are counted and shown, so the result is honest about the parts that still need a designer.

After the width rule the app checks that every block's needs are in the same or an earlier pushback, and recomputes the NPV of the final pushbacks in order.

## What the table shows {#pbtable}
kw: pushback table years start NPV best worst direction

For each pushback: the RF of its outer shell and the strike slices it holds, quantities and value ({{eq:Pit totals}}), years at the plant capacity $= C / K$ and the year it starts. The NPV table lists the four plans (two rules × two directions), with the nested-shell and whole-pit top-down orders of the final pit ({{sec:bestworst}}) for comparison. The yearly BCM chart uses {{eq:Cash flow of a year}} in pushback order; there is still no BCM limit, so its peaks and troughs show what scheduling will have to even out.

The last card compares the final pit with the design pit shell block by block, with the same tally as the LG tab: BCM and clean coal in both pits, only in ours and only in the design, each as a percentage of either pit; plan area counts the block columns with at least one mined block. Its 3D view shows the final pit's bench design surface (same wall rules as {{sec:benchwhy}}) with the design shell.

:::warn
Not in the pushbacks yet: ramps and pit exits, a BCM limit per year, bench lag between pushbacks, and the width rule only looks at the same bench. Treat the pushbacks as a guide for a designer, not a design.
:::

# Schedule
:: Step 5: the pushbacks mined year by year, bench by bench, under a mining capacity, a coal target with ramp-up, a bench lag between phases and a sinking rate.

## What the schedule does {#schedwhat}
kw: schedule yearly plan LOA BCM cap ramp-up bench lag sinking rate stockpile pre-stripping

Code: `src/core/schedule.ts` (`phaseUnits`, `runSchedule`, `parseRamp`), `src/ui/SchedulePanel.tsx` · phases mined in order [@M419, L4]

The pushbacks ({{sec:pbwhat}}) give the order; the schedule decides how much of each is mined in each year. It is a rule-based schedule (a fixed priority, the same every year), not an optimiser, with three modes ({{sec:schedmodes}}): it is quick (well under a second), easy to check, and reruns as soon as a schedule input changes. The bench lag, sinking rate, mining capacity, ramp-up and stockpile minimum and maximum are the user's planning inputs, not values from the course material.

:::steps
1. Units :: Every phase is split by bench: one unit = all blocks of a phase on one bench.
2. Each year :: Mine allowed units in phase order until the year's coal target is covered, then pre-strip up to an even BCM level, never above that level.
3. Plant :: Coal goes to a ROM stockpile; the plant takes the year's target from it.
4. Even level :: The level is the lowest one (bisection) that feeds the plant in all but a few more years than the mining capacity could; those few years are flagged, not chased.
:::

## Units and rules {#schedrules}
kw: phase bench unit precedence lag sinking rate top down fraction

:::eq Phase bench unit
$$U_{p,e} = \{\, b : \text{phase}(b) = p,\ \text{bench}(b) = e \,\},\qquad Q_{p,e} = \sum_{b \in U_{p,e}} q_b$$
| $p$ | phase (pushback), 1 = mined first | – | {{sec:pbwhat}} |
| $e$ | bench (toe elevation index), mined from the top bench of the phase down | – | |
| $q_b$ | any block quantity: BCM, waste BCM, ROM t, clean t, revenue, mining, haul, processing and selling cost | | {{eq:Block value}} |
A unit can be mined in part: mining the fraction $f$ of a unit mines the fraction $f$ of each of its blocks.
:::

:::eq Rules for starting a unit
$$\text{start } U_{p,e} \iff U_{p,e+1} \text{ finished},\quad \big(p = 1 \ \text{or}\ \bar e_{p-1} < e - \ell \ \text{or phase } p-1 \text{ finished}\big),\quad s_{p,y} < S$$
| $\bar e_{p-1}$ | the first unfinished bench of the phase before | – | |
| $\ell$ | bench lag | benches | Inputs: Bench lag between phases |
| $s_{p,y}$ | benches phase $p$ has started in year $y$ so far | – | |
| $S$ | sinking rate | benches/yr | Inputs: Sinking rate per phase |
Inside a phase only one bench is open at a time (top bench first). A phase can start before the phase before has started when its bench is more than $\ell$ benches above the top of the phase before (the hilltop benches of an outer phase). The lag also keeps the slope precedence between phases: an outer phase only needs blocks of the inner phase on higher benches.
:::

## One year {#schedyear}
kw: year target ramp-up cap level pre-strip stockpile order

:::eq Coal target of a year
$$T_y = K \cdot r_y,\qquad r_y = \begin{cases} \text{ramp-up value } y & y \le n_r \\ 1 & y > n_r \end{cases}$$
| $K$ | plant capacity | t clean/yr | Inputs: Plant capacity |
| $r_y$, $n_r$ | ramp-up fractions and how many there are | – | Inputs: Ramp-up (e.g. 40, 60, 80) |
:::

:::eq Mining in a year
$$\text{mine while}\ \ \neg\big(M_y + H_{y-1} \ge T_y + H_{min} \ \text{and}\ V_y \ge \lambda\big)\ \ \text{and}\ \ V_y < \bar V$$
| $V_y$, $M_y$ | BCM and clean coal mined so far in year $y$ | BCM, t | |
| $H_{y-1}$ | clean coal in the stockpile at the start of the year | t | |
| $H_{min}$, $H_{max}$ | stockpile minimum and maximum at year end | t clean | Inputs: ROM stockpile minimum / maximum |
| $\lambda$ | even BCM level | BCM/yr | {{eq:Even BCM level}} |
| $\bar V$ | most a year may mine: $\lambda$ in the coal-target and fixed-life modes, $V_{TMM}$ in the constant TMM mode | BCM/yr | |
While coal is still needed (the plant's target plus the stockpile minimum) the lowest allowed phase is mined (each unit only as far as needed). Once the coal is covered, the year pre-strips up to $\lambda$: the allowed unit with the least clean coal per BCM first, and only while the stockpile stays at most $H_{max}$ above what the plant takes (Inputs: ROM stockpile maximum). The same limit holds when the last unit mined for coal is mined on towards $\lambda$: the year-end stockpile never passes $H_{max}$.
:::

:::eq Even BCM level
$$\lambda = \min\big\{\, \lambda' \le V_{cap} : n_{short}(\lambda') \le n_{short}(V_{cap}) + k \,\big\}\quad (k > 0),\qquad \lambda = \min\big\{\, \lambda' \le V_{cap} : D(\lambda') \le D(V_{cap}) + \varepsilon \,\big\}\quad (k = 0)$$
| $n_{short}(\lambda')$ | years short of the coal target (while mining goes on) when every year mines at most $\lambda'$ | – | {{eq:Plant and stockpile}} |
| $k$ | short years allowed above the schedule at the mining capacity | years | Inputs: Short years accepted for an even BCM |
| $D(\lambda')$ | clean coal short of the targets at level $\lambda'$: $\sum_{y\,:\ \text{mining not finished}} (T_y - P_y)$ | t | |
| $V_{cap}$ | mining capacity | BCM/yr | Inputs: Mining capacity |
| $\varepsilon$ | tolerance, $10^{-4} K$ | t | fixed |
Found by bisection (40 steps). Every year mines at most $\lambda$: no year jumps up to the capacity to save its own coal. With $k > 0$ a few hard years (for example the ramp-up years, or a year where the bench lag holds the next phase back) are allowed to fall short and are flagged, instead of raising the BCM of every other year for them. $k = 0$ keeps the old rule: no more coal lost than at the capacity.
:::

:::eq Plant and stockpile
$$P_y = \min(T_y,\ H_{y-1} + M_y),\qquad H_y = H_{y-1} + M_y - P_y$$
| $H_y$ | stockpile at the end of year $y$ | t clean | |
The plant is fed first: a year that cannot both feed the plant and leave $H_{min}$ ends below the minimum, and is flagged. Revenue, processing and selling go with the coal to the plant at the stockpile's average value per clean tonne; mining and haulage are paid in the year the BCM is mined. A year is short when $P_y < T_y$ while mining is still going on; it is shown in orange.
:::

:::eq Schedule NPV
$$\text{NPV}_{sched} = \sum_{y} \frac{R_y - C^{proc}_y - C^{sell}_y - C^{mine}_y - C^{haul}_y - F_{fix}}{(1+i)^{y}}$$
| $R_y$, $C^{proc}_y$, $C^{sell}_y$ | revenue, processing and selling of the coal to the plant in year $y$ | CAD | {{eq:Block value}} |
| $C^{mine}_y$, $C^{haul}_y$ | mining and haulage of the BCM mined in year $y$ | CAD | {{eq:Block value}} |
| $F_{fix}$, $i$ | fixed cost per year, discount rate | | {{eq:Discounted fixed cost}} |
Unlike the clean coal clock of the shells and pushbacks ({{eq:Discounted value on the clean coal clock}}), the years here come from the schedule, so the NPV includes the ramp-up, the BCM cap, the bench lag and the sinking rate.
:::

## Schedule modes {#schedmodes}
kw: mode constant TMM total material moved fixed life coal rate stockpile peak

The schedule tab has three modes; the units, rules, stockpile limits, plant and NPV above are the same in all of them.

:::eq Constant TMM
$$\lambda = V_{cap} = V_{TMM}$$
| $V_{TMM}$ | constant total material moved (coal + waste) | BCM/yr | Inputs: Constant TMM |
Every year mines $V_{TMM}$ with the order of {{eq:Mining in a year}}: phase order until the coal is covered, then pre-stripping. A year mines less (flagged) where the bench lag or sinking rate stop it, or where only units with coal are left to mine and the stockpile is at $H_{max}$. Coal comes out as it falls.
:::

:::eq Coal rate for a fixed life
$$C^{*} = \min\{\, C \le K : Y_{last}(C) \le L \,\},\qquad T_y = \min(C^{*},\ K\,r_y)$$
| $L$ | life asked for (years of mining) | years | Inputs: Life (fixed life mode) |
| $Y_{last}(C)$ | last year with any mining when the coal target is $C$ per year, mined as in {{sec:schedyear}} (BCM levelled under $V_{cap}$) | – | |
| $K$, $r_y$ | plant capacity and ramp-up | | {{eq:Coal target of a year}} |
Found by bisection. The lowest rate that still finishes by year $L$ gives the most even coal and BCM. When even $C = K$ finishes later than $L$ (the plant capacity, bench lag, sinking rate or $V_{cap}$ are too slow), the schedule at $K$ is shown and flagged.
:::

The meet-the-coal-target mode is the one of {{sec:schedyear}} with $C = K$.

## Mining sequence view {#schedviz}
kw: mining sequence plan view section 3D year slider play animation

Code: `src/core/schedule.ts` (`schedViz`), `src/ui/SchedulePanel.tsx` (`Sequence`)

:::eq Year a block is mined
$$y^{first}_b = \min\{\, y : f_{p,e,y} > 0 \,\},\qquad y^{last}_b = \max\{\, y : f_{p,e,y} > 0 \,\},\qquad b \in U_{p,e}$$
| $f_{p,e,y}$ | fraction of unit $U_{p,e}$ mined in year $y$ | – | {{eq:Phase bench unit}} |
A unit is mined as a fraction, so its blocks have no own position inside the bench: every block of a unit takes the unit's first and last year. In the plan view at the end of year $y$ a column is drawn in its phase colour when it has a block with $y^{first}_b \le y \le y^{last}_b$ (being mined that year), pale when its blocks down to some bench have $y^{last}_b \le y$ (mined earlier; colour of the deepest bench mined), and grey when nothing is mined yet. The view is built with each schedule run (tens of milliseconds) and follows the inputs.
:::

:::eq Year-end surface of a column
$$z_c(y) = \begin{cases} z^{floor}_{d} & \text{if some block of } c \text{ has } y^{last}_b \le y;\ d = \text{deepest such block} \\ \min(z^{topo}_c,\ z^{floor}_{top} + h) & \text{otherwise} \end{cases}$$
| $z_c(y)$ | surface of column $c$ at the end of year $y$ | m | – |
| $z^{floor}_d$ | bench floor of block $d$ | m | – |
| $z^{topo}_c$ | topo of the column | m | – |
| $z^{floor}_{top}$ | bench floor of the column's top block in the final pit | m | – |
| $h$ | bench height | m | Inputs: Bench height |
The same year bar drives three pictures. The plan colours each column as above. The section (north–south or west–east, through any column of the plan) draws every final-pit block of the line: full phase colour when mined in that year, pale when still to mine, nothing when mined earlier; the black line is $z_c(y)$, the brown line the topo, the dashed line the final pit bottom. The 3D view draws one flat block top per column at $z_c(y)$ with vertical faces between neighbours (and down from the topo at the pit edge), coloured like the plan. Its geometry is built once per schedule; moving the bar only moves the tops and recolours them, so dragging stays smooth. These are pictures of the schedule, not a mine design: the columns are the run's blocks (no benches, ramps or berms inside a column).
:::

:::warn
Not in the schedule yet: ramps and pit exits, coal blending and quality, waste dump capacity and haul by destination, and the bench width per year. The phase order is fixed by the pushbacks; the schedule does not change it.
:::

# Schedule optimiser (step 6)
:: Optimiser tab: a max-NPV schedule of the pushback phases (HiGHS mixed-integer programme), compared with the rule schedule. The course material it builds on, and the stochastic steps still to come.

## Where the optimiser fits {#optwhy}
kw: optimiser optimization MIP SIP plan next step rule schedule why options

The rule schedule ({{sec:schedwhat}}) mines in a fixed priority (coal first, then pre-strip the least coal per BCM). It is quick and easy to check, but it never asks whether another order or another split of the BCM between phases gives more NPV. MIME413 lecture 7 lists the ways of planning a mine, from the traditional chain to stochastic optimisation [@M413, L7]:

:::steps
A. Sequential optimisation :: Ultimate pit (LG or pseudoflow), then phases from nested pits, then a bench schedule (LP / MIP). The app's Pit limit, Pit shells, Pushbacks and Schedule tabs.
B. Deterministic MIP :: Optimise the schedule directly for NPV under mining, processing, blending and slope constraints ({{eq:Deterministic schedule MIP}}). One input model, no risk. **Built: the Optimiser tab** ({{sec:optunits}}).
C. Risk analysis of a traditional plan :: Run a fixed plan through simulated orebodies (P10 / P50 / P90). The app's Uncertainty tab does this for pits ({{sec:uncstagea}}); **built for the schedules** on the Optimiser tab ({{sec:optrisk}}).
D. Probabilistic schedule :: Mine blocks with a high probability of being ore early ("geological risk discounting") and keep the mining smooth with window constraints ({{eq:Smoothing windows}}).
E. Simulated annealing :: Perturb a schedule to cut the deviations from ore and waste targets over all simulations ({{eq:Annealing acceptance}}).
F. Two-stage stochastic integer programme (SIP) :: One schedule, valued on all simulations at once, with penalties for missing the targets in each ({{eq:Two-stage SIP schedule}}). **Built: Optimiser tab** ({{eq:Stochastic phase-bench schedule}}).
:::

Plan agreed with the user (2026-12-16/17): the deterministic optimiser on the pushback phases (B) in the schedule mode picked on the Schedule tab, with the shells and phases unchanged; then a risk check of that schedule on the seam realisations (C); only then a stochastic version (F). All three are built (C and F on 2026-12-17, user: "做sip吧").

## Deterministic schedule MIP {#optmip}
kw: MIP mixed integer programming objective NPV reserve processing capacity mining capacity blending slope constraint

Code: the app's version is {{sec:optunits}} · course notes 11.2 and the copper example of lecture 6 [@M413, L6 and notes 11.2]

:::eq! Deterministic schedule MIP [@M413, notes 11.2]
$$\max \sum_{t=1}^{p} \sum_{i=1}^{n} C_i^t\, X_i^t,\qquad C_i^t = \frac{V_i}{(1+r)^t}$$
$$\sum_{t=1}^{p} X_i^t \le 1 \quad \text{(reserve)}$$
$$PC_{min} \le \sum_{i=1}^{n} O_i X_i^t \le PC_{max} \quad \text{(processing)},\qquad MC_{min} \le \sum_{i=1}^{n} (O_i + W_i)\, X_i^t \le MC_{max} \quad \text{(mining)}$$
$$\sum_{i=1}^{n} (g_i - G_{max})\, O_i X_i^t \le 0,\qquad \sum_{i=1}^{n} (g_i - G_{min})\, O_i X_i^t \ge 0 \quad \text{(blending)}$$
$$m\, X_k^t - \sum_{l=1}^{m} \sum_{r=1}^{t} X_l^r \le 0 \quad \text{(slope)}$$
| $X_i^t$ | 1 if block $i$ is mined in period $t$, else 0 | – | decision |
| $V_i$, $r$ | economic block value, discount rate | currency, /yr | {{eq:Block value}} |
| $p$, $n$ | number of periods and of blocks | – | |
| $O_i$, $W_i$ | ore and waste tonnage of block $i$ | t | |
| $g_i$, $G_{min}$, $G_{max}$ | block grade and the blend limits | % | |
| $PC$, $MC$ | processing and mining capacity limits per period | t | |
| $k$, $l$, $m$ | a block, the blocks above it on its slope cone, and how many there are | – | {{sec:arcs}} |
All constraints hold in every period $t$. The slope constraint is the compact form (one constraint per block and period instead of $m$); the lower mining bound $MC_{min}$ is there "to force balanced waste production" [@M413, notes 11.2]. Setting $X$ continuous in $[0,1]$ gives the LP relaxation, which solves much faster but can mine part of a block. In coal, the "grade" of the blend is coal quality (ash, CSN, volatile matter), which the app does not model yet.
:::

## The optimiser on this app's phase-bench units {#optunits}
kw: optimiser MIP HiGHS phase bench unit binary window sliding penalty shortfall stockpile lag sinking objective

Code: `optimise.ts` (`runOptimise`), `highsSolve.ts` · solver HiGHS [@HH18] (WebAssembly, in the browser) · adapts {{eq:Deterministic schedule MIP}} to the units of {{eq:Phase bench unit}}

A 40 m block model has about 150 000 blocks in the final pit; with 30 years that would be 4.5 million binary variables. The optimiser uses the rule schedule's phase-bench units instead (one bench of one phase, mined top bench first), which leaves about 280 units × 33 years. It takes the Schedule tab's mode and inputs as they are; only the order and the split of each year's BCM between the units change.

:::eq! Phase-bench schedule MIP
$$\max \sum_{t=1}^{H} \Big[ \frac{m\,P_t - \sum_{u} (C^{mine}_u + C^{haul}_u)(y_{u,t} - y_{u,t-1})}{(1+i)^t} - \pi\,(s_t + l_t) \Big]$$
$$y_{u,t-1} \le y_{u,t} \le 1,\qquad w_{u,t-1} \le w_{u,t} \le y_{u,t},\qquad w_{u,t} \in \{0,1\}$$
$$y_{(p,e+1),t} \le w_{(p,e),t} \quad \text{(bench above finished)},\qquad y_{(p,e),t} \le w_{(p-1,q),t} \quad \text{(bench lag)}$$
$$\sum_{e < E_p} (w_{(p,e),t} - w_{(p,e),t-1}) \le S \quad \text{(sinking)},\qquad \sum_u Q^{bcm}_u\,(y_{u,t} - y_{u,t-1}) \le \bar V \quad \text{(BCM)}$$
$$H_t = H_{t-1} + \sum_u Q^{clean}_u (y_{u,t} - y_{u,t-1}) - P_t,\quad 0 \le H_t \le H_{max},\quad H_t + l_t \ge H_{min},\quad P_t + s_t = T_t \ (t < L),\ P_t \le T_t \ (t \ge L)$$
| $u = (p,e)$ | phase-bench unit: phase $p$, bench $e$ counted from the top | – | {{eq:Phase bench unit}} |
| $y_{u,t}$ | fraction of the unit mined by the end of year $t$ ($y_{u,0} = 0$) | – | decision, continuous |
| $w_{u,t}$ | 1 if the unit is finished by the end of year $t$ | – | decision, binary |
| $q$ | deepest bench of phase $p-1$ at or above bench elevation $e - \ell$ | – | bench lag $\ell$ (Inputs) |
| $S$, $E_p$ | sinking rate (new benches per phase per year), last bench of phase $p$ | – | Inputs |
| $\bar V$ | BCM per year: the rule schedule's even level (meet the coal target, fixed life) or the TMM | BCM/yr | {{sec:schedyear}} |
| $T_t$, $H_{min}$, $H_{max}$ | coal target (with ramp-up), stockpile limits | t clean | Inputs |
| $P_t$, $H_t$ | coal to the plant, stockpile at year end | t clean | |
| $s_t$, $l_t$ | coal short of the target, stockpile below its minimum | t clean | slack, $\ge 0$ |
| $m$ | coal margin: revenue − processing − selling per clean t | CAD/t | {{eq:Block value}} |
| $\pi$ | penalty per t: $\pi = k\,m$ | CAD/t | $k$ = Coal shortfall penalty (Inputs) |
| $L$ | year mining ends in the rule schedule | – | |
| $H$, $i$ | horizon (rule schedule's life + 3 years), discount rate | yr, /yr | |
Mining and haulage are paid in the year the BCM is mined, the coal margin in the year the coal goes to the plant, as in the rule schedule ({{eq:Plant and stockpile}}). The margin per clean t is the same for every unit (one price, one yield, one processing and selling cost; the code checks it), so the stockpile stays linear. The penalties are **not discounted**, so a short year late in the life costs as much as an early one, and they are **not in the NPV shown**. The target only counts before year $L$: afterwards the pit may simply be empty. The fixed cost per year is taken off after the solve, as in the rule schedule.

The rules are the rule schedule's, in a slightly looser form (user, 2026-12-17: "bench and sinking need not be strict"): a bench may be part-mined in a year as soon as the bench above is finished by the **end** of that year; the sinking limit counts the benches opened (bench above finished) in a year, so the benches *started* in one year can exceed $S$ by the ones opened at the end of the year before. The tab shows the largest number started and the smallest lag kept.
:::

:::eq Sliding time windows
$$w_{u,t} = 0 \ \text{ for } t < F_u - \delta,\qquad w_{u,t} = y_{u,t} = 1 \ \text{ for } t \ge F_u + \delta,\qquad y_{u,t} = 0 \ \text{ for } t < B_u - \delta$$
| $B_u$, $F_u$ | year the unit starts and finishes in the current schedule | yr | first pass: the rule schedule |
| $\delta$ | time window | yr | Inputs: Time window (default 1) |
The full model has about 9 300 binaries; with the rule schedule as the starting solution HiGHS did not improve on it in 60 s (real model, 40 m). Fixing each unit outside a window around its current years leaves about 550 free binaries, which solve to optimal in a few seconds. The solve is repeated, each time centred on and started from the last answer, until a pass gains less than 0.01% or the time limit is reached (a local search; the gap shown is that of the last window, not of the full model). On the tab the optimised schedule is compared with the rule schedule: cumulative and yearly discounted cash flow, Mbcm and coal per year, and a plan of what moved: per column, the change in the average mining year of its benches, $\Delta_c = \bar t^{opt}_c - \bar t^{rule}_c$ with $\bar t_c$ the mean over the column's benches of (first year + last year) / 2 (light grey for $|\Delta_c| < 0.25$ yr). Similar in spirit to the sliding time window heuristic for open-pit scheduling [@CG11]. On the real model (40 m, 2026-12-17) ±1 year took 3 passes and about 7 s and gained a little under 1% NPV over the rule schedule with less coal short; ±3 years in one pass took 45 s for the same result.
:::

## Risk check of the schedule {#optrisk}
kw: risk check schedule realisation P10 P50 P90 shortfall coal to the plant stockpile fixed digging EVS

Code: `schedRisk.ts` (`runSchedRisk`, `replay`) · [@M413, L4 and L7] (risk analysis of a traditional design) · realisations of {{sec:uncseam}}

The rule and the optimised schedules are made on one seam model. The risk check keeps what each schedule digs each year and replays it on every seam realisation of the Uncertainty tab (same σ, ranges and seed): only the coal in the blocks changes.

:::eq Schedule replay on a realisation
$$Q^{clean}_{u,s} = k \sum_{b \in u} c_{b,s},\qquad C^{dug}_{u,s} = \sum_{b \in u} (a_b + a'_b\, c_{b,s})$$
$$H_{t,s} = H_{t-1,s} + \sum_u Q^{clean}_{u,s} (y_{u,t} - y_{u,t-1}) - P_{t,s},\qquad P_{t,s} = \min(T_t,\ H_{t-1,s} + \textstyle\sum_u Q^{clean}_{u,s} (y_{u,t} - y_{u,t-1}))$$
$$NPV_s = \sum_t \frac{m\,P_{t,s} - \sum_u C^{dug}_{u,s} (y_{u,t} - y_{u,t-1}) - F}{(1+i)^t}$$
| $c_{b,s}$ | coal BCM of block $b$ in realisation $s$ | BCM | {{sec:uncseam}} |
| $k$ | clean t per coal BCM: density × recovery × yield / (1 − dilution) | t/BCM | Inputs |
| $a_b$, $a'_b$ | block's mining + haul cost with no coal, and its change per coal BCM | CAD, CAD/BCM | {{eq:Block value}} |
| $y_{u,t}$ | fraction of unit $u$ mined by the end of year $t$: **fixed**, from the schedule | – | {{eq:Phase-bench schedule MIP}} |
| $T_t$, $m$, $F$, $i$ | coal target, coal margin per clean t, fixed cost per year, discount rate | | as in the schedule |
| $P_{t,s}$, $H_{t,s}$ | coal to the plant and stockpile at year end in realisation $s$ | t clean | |
A year is short when $P_{t,s} < T_t$ while mining still goes on. The replay has no stockpile limit: a year with more coal than planned leaves it on the stockpile (the tab shows the largest stockpile, P90). With $c_{b,s}$ = the base model the replay gives the schedule's own NPV and shortfall (checked). The tab shows, for both schedules, NPV, clean coal mined, coal short and short years as P10 / P50 / P90 over the realisations, and per year the P10–P90 band of coal to the plant with the base model, the target and the number of realisations short.

The mean of $NPV_s$ is the course's EVS for a plan made on one model ({{eq:Value of the stochastic solution}}): what a two-stage SIP ({{sec:optsip}}) would have to beat. A schedule tuned on one model with no stockpile buffer meets the target only when the seams come in as modelled; the check shows how often they do not.
:::

## Two-stage stochastic schedule (SIP) {#optsip}
kw: SIP stochastic integer programming two stage recourse deviation penalty geological risk discount VSS EVPI expected value

Code: `optimise.ts` (`runOptimise` with scenarios), `schedRisk.ts` (`unitSums`, check) · [@M413, L6, L7 and notes 11.5–11.6] [@RD13] [@BL11]

:::eq Two-stage SIP schedule [@RD13]
$$\max \sum_{t=1}^{P} \Big[ \sum_{i=1}^{N} E\{(NPV)_i^t\}\, b_i^t \;-\; \frac{1}{M}\sum_{s=1}^{M} \big( c_u^t\, d_{su}^t + c_l^t\, d_{sl}^t \big) \Big],\qquad c^t = \frac{c^0}{(1+d)^t}$$
| $b_i^t$ | 1 if block $i$ is mined in period $t$: the same in every scenario (first stage) | – | decision |
| $E\{(NPV)_i^t\}$ | expected discounted value of block $i$ over the $M$ simulations | currency | {{eq:Expected block value}} |
| $d_{su}^t$, $d_{sl}^t$ | excess above and shortage below the production target in simulation $s$ (second stage) | t | |
| $c_u^t$, $c_l^t$ | penalty per tonne of excess and of shortage in period $t$ | currency/t | |
| $d$ | geological risk discount rate | /yr | |
| $M$, $P$, $N$ | simulations, periods, blocks | – | |
The deviations come from one target constraint per period and simulation, such as $\sum_i O_{is}\, b_i^t - d_{su}^t + d_{sl}^t = \text{target}_t$. Penalties that fall with time ($c^t$ discounted at $d$) push the blocks whose output is uncertain to later years, when more is known ("geological risk discounting"). The slides write the expected NPV term and the penalty sum without the $1/M$; it only scales the penalties.
For this coal pit the target is the clean coal of the year (later maybe the blend), the scenarios the seam realisations of {{sec:uncseam}}, and $b$ the phase-bench fractions of {{eq:Phase-bench schedule MIP}}: see {{eq:Stochastic phase-bench schedule}}.
:::

:::eq! Stochastic phase-bench schedule
$$\max \frac{1}{M}\sum_{s=1}^{M} \sum_{t=1}^{H} \Big[ \frac{m\,P_{t,s} - \sum_{u} C^{dug}_{u,s}(y_{u,t} - y_{u,t-1})}{(1+i)^t} - \frac{\pi\,(s_{t,s} + l_{t,s} + o_{t,s})}{(1+d)^t} \Big]$$
$$H_{t,s} = H_{t-1,s} + \sum_u Q^{clean}_{u,s} (y_{u,t} - y_{u,t-1}) - P_{t,s},\quad P_{t,s} + s_{t,s} = T_t \ (t < L),\quad H_{t,s} - o_{t,s} \le H_{max},\quad H_{t,s} + l_{t,s} \ge H_{min}$$
| $y_{u,t}$, $w_{u,t}$ | digging: the **same in every realisation** (first stage), with every rule of {{eq:Phase-bench schedule MIP}} | – | decision |
| $Q^{clean}_{u,s}$, $C^{dug}_{u,s}$ | clean t and mining + haul cost of unit $u$ in realisation $s$ | t, CAD | {{eq:Schedule replay on a realisation}} |
| $P_{t,s}$, $H_{t,s}$, $s_{t,s}$, $l_{t,s}$ | plant feed, stockpile, shortfall, stockpile below its minimum, per realisation (second stage) | t clean | decision |
| $o_{t,s}$ | stockpile above its limit in realisation $s$ (a realisation with more coal than planned must not make the plan infeasible) | t clean | slack, $\ge 0$ |
| $M$ | realisations: the Uncertainty tab's | – | Realisations (Inputs) |
| $d$ | geological risk discount rate | /yr | Geological risk discount (Inputs, default 0) |
| $\pi$, $m$, $i$, $T_t$, $L$, $H$ | as in {{eq:Phase-bench schedule MIP}} | | |
This is {{eq:Two-stage SIP schedule}} on the phase-bench units: the digging is decided once, the stockpile and plant react in each realisation. The same sliding time windows ({{eq:Sliding time windows}}) start from the rule schedule; the model is about 20 times bigger than the optimiser's (one stockpile per realisation), so it takes minutes, not seconds (real model 40 m, 20 realisations, 2026-12-17: about 110 s in Node, 4 passes). The yearly result shown for the base model takes the plant feed as min(target, stockpile).

To compare fairly, the rule, optimised and stochastic schedules are then replayed ({{eq:Schedule replay on a realisation}}) on $M$ **new** realisations (numbers $M+1$ to $2M$, same σ, ranges and seed), not the ones the SIP was solved on. The difference of the average NPVs of the stochastic and the optimised schedule estimates the course's VSS ({{eq:Value of the stochastic solution}}). On the real model (40 m, Mid σ, 2026-12-17) the SIP kept the optimised schedule's base-model NPV and was short in at least half of the new realisations in as few years as the rule schedule, keeping a stockpile buffer.
:::

:::eq Expected block value [@M413, L7]
$$E\{V_i\} = \frac{1}{M} \sum_{s=1}^{M} V_i(z_s) \;\ne\; V_i\Big(\frac{1}{M}\sum_{s=1}^{M} z_s\Big)$$
| $z_s$ | the block's grade (here: coal tonnes) in simulation $s$ | | {{sec:uncvalue}} |
Block value is not linear in grade once a cut-off decides ore or waste, so the value of the average grade is not the average value. The lecture's example: a block that is waste at its average grade has a positive expected value because one simulation in five is rich. In this app the block value is linear in its coal ({{sec:uncvalue}}), so the two are equal per block; the difference shows up in the pit and the schedule, not in one block.
:::

:::eq Value of the stochastic solution [@BL11]
$$\text{VSS} = \text{ESS} - \text{EVS} \ge 0,\qquad \text{EVPI} = \text{WS} - \text{ESS} \ge 0$$
| ESS | expected value of the stochastic solution (one plan, valued on all scenarios) | currency | |
| EVS | expected value, on all scenarios, of the plan made on the average model | currency | |
| WS | "wait and see": average of the best plans made knowing each scenario | currency | |
VSS says whether a stochastic plan is worth it; EVPI says whether more information (drilling) is worth it. Course example (farmer Tom, notes 11.1): ESS 108,390, EVS 107,240, VSS 1,150; WS 115,406, EVPI 7,016 (dollars) [@M413, notes 11.1].
:::

## Smoothing windows and simulated annealing {#optsmooth}
kw: smoothing window minimum mining width equipment access simulated annealing temperature cooling perturbation

Code: not built · [@M413, L5, L7 and notes 11.3] [@DR04]

:::eq Smoothing windows [@DR04]
$$\frac{n_{b1}}{TO_i}\, OT_i^t - \sum_{j=1}^{n_{b1}} \frac{1}{TO_j}\, OT_j^t - Y_{2i}^t \le 0,\qquad \frac{n_{b2}}{TO_i}\, OT_i^t - \sum_{j=1}^{n_{b2}} \frac{1}{TO_j}\, OT_j^t - Y_{3i}^t \le 0$$
| $OT_i^t$ | tonnes of block $i$ mined in period $t$ | t | decision |
| $TO_i$ | tonnage of block $i$ | t | |
| $n_{b1}$, $n_{b2}$ | blocks in the inner and outer window around $i$ (8 and 16 on the slide) | – | |
| $Y_{2i}^t$, $Y_{3i}^t$ | shortfall of the windows, penalised in the objective with costs $C_2$, $C_3$ | – | |
When block $i$ is mined, the blocks around it should be mined in the same period; what is not costs a penalty. This gives a minimum mining width and equipment access inside the optimiser. The app gets its minimum width from the pushbacks instead ({{sec:pbwidth}}), and one phase bench is mined as a whole, so the windows are not needed for the phase-bench LP.
:::

:::eq Annealing acceptance [@M413, L5]
$$\Pr(x' \mid T) = \begin{cases} 1 & f(x') \le f(x) \\ \exp\!\Big(-\dfrac{f(x') - f(x)}{T}\Big) & \text{otherwise} \end{cases},\qquad T \leftarrow k\,T \ \text{every } n \text{ iterations},\ 0 \le k < 1$$
| $x$, $x'$ | current schedule and a perturbed one (a block or unit moved to another period) | | |
| $f$ | objective to minimise, e.g. the deviations from the ore and waste targets summed over all simulations | | |
| $T$, $k$, $n$ | annealing temperature, cooling factor, iterations per temperature step | | |
A worse schedule is still accepted now and then, more often while $T$ is high, so the search can leave a local optimum. It gives good schedules fast but no proof of optimality; an LP / MIP gives the optimum of its model. For the phase-bench problem, small enough for an LP, the LP is the first choice.
:::

## Pushback design from nested pits {#optpb}
kw: pushback grouping nested pits combinations stochastic pushback design

Code: the app's grouping is in {{sec:pbdp}} · [@M413, L8 and notes App. D2]

:::eq Groupings of nested pits [@M413, L8]
$$i_{max} = 2^{N-1}$$
| $N$ | nested pits (the last one is the final pit, always the last pushback) | – | {{sec:pbfine}} |
| $i_{max}$ | possible pushback designs (ways to group the pits) | – | |
With the app's fine shells ($N$ about 70) there are far too many groupings to try one by one, which is why the boundaries are chosen by dynamic programming ({{sec:pbdp}}). Lecture 8 then schedules each candidate design with SIP and keeps the design with the best risk profile; the app can do the deterministic part of that: run the Optimiser on the "Highest NPV" and on the "Equal clean coal" pushbacks (picked on the Schedule tab) and compare.
:::

# Run time and display
:: How long a run takes, and how the pit is drawn.

## Run-time estimate {#runtime}
kw: run time estimate speed block count

Code: `src/core/blocks.ts` (`countBlocks`), `src/core/lg.ts` (`estimateSeconds`), `src/ui/App.tsx`

:::eq Run-time estimate
$$N_b = \sum_{c\ \text{with topo}} \max\Big(0,\ \Big\lceil \frac{z_{topo}(c) - z_{base}}{h} - 0.05 \Big\rceil\Big),\qquad t_{est} = 60\ \text{s} \times \Big(\frac{N_b}{2.26 \times 10^6}\Big)^{1.8} \times k$$
| $N_b$ | number of blocks the run will build | – | {{eq:Block geometry}} |
| $t_{est}$ | estimated run time | s | |
| $1.8$ | measured growth of run time with block count (the min cut dominates) | – | |
| $k$ | speed factor of this computer, saved in the browser (starts at 1.3) | – | |
:::

:::eq Speed factor update
$$k \leftarrow \operatorname{clamp}_{[0.3,\ 5]}\Big(k\,\frac{t_{run}}{t_{est}}\Big)$$
| $t_{run}$ | measured time of the last run | s | |
Applied after each run longer than 3 s in this browser.
:::

## Pit surface, plan map and section {#surface}
kw: 3D view pit surface floor section plan map display meshes

:::eq Pit floor
$$z_{floor}(c) = \min_{b \in \text{LG pit, column } c} z_b(b)$$
| $z_b(b)$ | toe of block $b$ | m | {{eq:Block geometry}} |
:::

The 3D "LG pit" surface is $z_{floor}(c)$ in mined columns and $z_{topo}(c)$ in the columns next to them (so the walls reach the crest); nothing is drawn elsewhere. The cross-section draws the topo, the design shell (dashed) and the LG pit outline from the same values; north-south sections run north on the left to south on the right. Forbidden blocks keep their colour and are struck through.

The seam, topo and design shell surfaces in the 3D view are separate display meshes (simplified to about 2 m), used for viewing only; no number is calculated from them.

# Assumptions and limitations
:: What the numbers do not include yet.

##- Limits {#limits}
kw: limitations assumptions not included

:::warn
* No phases or schedule yet; the nested-shell and whole-pit top-down orders only bracket the value of each shell.
* Geological uncertainty: unconditional simulation (no hole coordinates); every σ and range is an assumption until geology gives real numbers. Only seam position and thickness vary; coal quality, yield, faults and price do not.
* Mining loss and dilution are fractions of tonnes, not roof / floor skins in metres, so thin seams are not penalised more than thick ones.
* One coal density for all seams; no oxidised zone unless its depth is set.
* Results change by a few percent with block size and slope pattern depth ({{sec:coneacc}}).
* The clock is the plant capacity only; there is no BCM (fleet) limit. The fixed cost is in the nested-shell / whole-pit top-down orders, not in the shells or the LG pit.
* Haul is a lift by benches to the plant or dump elevation plus a flat leg; real ramps, pit exits and dump lifts are not designed.
* Blocks are whole benches; the design shell is compared at block mid-height.
* The FW rule threshold (Inputs: FW rule from dip) needs the geotech's confirmation.
* The pit limit boundary is tested at column centres.
:::

# References
:: Numbered in the order they are first cited.

##- References {#refs}
kw: references sources courses papers

:::refs
M413: McGill University, MIME 413 *Strategic Mine Planning under Uncertainty* (Fall 2025): lecture 3 (pit optimisation, nested pits, pit-by-pit, nested-shell and whole-pit top-down orders), lecture 4 (geological uncertainty and risk in traditional design, notes chapter 10.2), lecture 7 (expected block value example; risk analysis of a traditional design, P10 / P50 / P90) and course notes Appendix C (block economic value, Lerchs-Grossmann, arc chaining).
GSC88: Hughes, J. D., Klatzel-Mudry, L. & Nikols, D. J. (1989). *A standardized coal resource/reserve reporting system for Canada*. Geological Survey of Canada, Paper 88-21.
HH18: Huangfu, Q. & Hall, J. A. J. (2018). Parallelizing the dual revised simplex method. *Mathematical Programming Computation*, 10(1), 119–142 (the HiGHS solver).
RD13: Ramazan, S. & Dimitrakopoulos, R. (2013). Production scheduling with uncertain supply: a new solution to the open pit mining problem. *Optimization and Engineering*, 14(2), 361–380 (MIME513 reading, lecture 7).
DR04: Dimitrakopoulos, R. & Ramazan, S. (2004). Uncertainty based production scheduling in open pit mining. *SME Transactions*, 316, 106–112 (MIME413 notes 11.3).
BL11: Birge, J. R. & Louveaux, F. (2011). *Introduction to Stochastic Programming*, 2nd ed. Springer (farmer Tom example, VSS and EVPI; MIME413 notes 11.1).
M329: McGill University, MIME 329 *Mining Geology* (Fall 2024): coal resources, block-and-strip estimation after GSC Paper 88-21.
M419: McGill University, MIME 419 *Surface Mining* (Summer 2025): bench geometry and slope angles, pit limits by maximum flow; lecture 4 (pit optimisation): phases from nested pits, minimum pushback width.
GD12: Goodfellow, R. & Dimitrakopoulos, R. (2012). Algorithmic integration of geological uncertainty in pushback designs for complex multiprocess open pit mines. *Mining Technology* (IMM). doi:10.1179/1743286312Y.0000000020 (MIME413 lecture 9 reading).
M330: McGill University, MIME 330 *Mining Geotechnics* (Fall 2024): slope stability, planar sliding on bedding.
PICARD76: Picard, J.-C. (1976). Maximal closure of a graph and applications to combinatorial problems. *Management Science*, 22(11), 1268–1272.
LG65: Lerchs, H. & Grossmann, I. F. (1965). Optimum design of open-pit mines. *Transactions, Canadian Institute of Mining and Metallurgy*, 68, 17–24.
GT88: Goldberg, A. V. & Tarjan, R. E. (1988). A new approach to the maximum-flow problem. *Journal of the ACM*, 35(4), 921–940.
CG97: Cherkassky, B. V. & Goldberg, A. V. (1997). On implementing the push-relabel method for the maximum flow problem. *Algorithmica*, 19(4), 390–410.
DN97: Dietrich, C. R. & Newsam, G. N. (1997). Fast and exact simulation of stationary Gaussian processes through circulant embedding of the covariance matrix. *SIAM Journal on Scientific Computing*, 18(4), 1088–1107.
M325: McGill University, MIME 325 *Mineral Industry Economics* (Winter 2025): lecture 5, commodity prices, forecasting and simulation (random walk, Wiener process, geometric Brownian motion, mean reversion and its parameter estimation by regression).
BS01: Blanco, C. & Soronow, D. (2001). Mean reverting processes: energy price processes used for derivatives pricing and risk management. *Commodities Now*, June 2001 (cited in MIME 325 lecture 5 for the regression).
BM58: Box, G. E. P. & Muller, M. E. (1958). A note on the generation of random normal deviates. *The Annals of Mathematical Statistics*, 29(2), 610–611.
CG11: Cullenbine, C., Wood, R. K. & Newman, A. (2011). A sliding time window heuristic for open pit mine block sequencing. *Optimization Letters*, 5(3), 365–377.
DINIC70: Dinic, E. A. (1970). Algorithm for solution of a problem of maximum flow in networks with power estimation. *Soviet Mathematics Doklady*, 11, 1277–1280.
:::
