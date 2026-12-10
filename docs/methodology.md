# Methodology

This page lists **every formula the app uses today**, in the order the calculation runs, and says what every symbol in it means and where its number comes from. Nothing that is not built yet is described here.

The app is being rebuilt one step at a time. **Step 1 = the ultimate pit limit (LG), sections 1–6. Step 2 = nested pit shells by revenue factor with the pit-by-pit values, section 7.** Phases, the schedule and uncertainty will be added to this page when they are built.

How to read it:

* Each formula is followed by a **where** table: symbol, meaning, unit, and where the value comes from. "Inputs: *name*" means the field with that name on the **Inputs** tab.
* **Code** names the file and function, so each formula can be checked against the code.
* In the app, click any block in the **Pit limit (LG)** cross-section to see the formulas of sections 3 and 4 with that block's own numbers.
* All money is CAD unless it says USD. The example numbers on this page are made up, not site values.

Course references:

| Short name | Course / source |
|---|---|
| **413** | MIME413 Strategic Mine Planning under Uncertainty, Fall 2025, incl. course notes Appendix C (Lerchs-Grossmann) |
| **419** | MIME419 Surface Mining, Summer 2025 |
| **329** | MIME329 Mining Geology, Fall 2024 (coal block-and-strip, GSC Paper 88-21) |
| **330** | MIME330 Mining Geotechnics, Fall 2024 |

---

## 0. The flow in one picture

```
seam solids (DXF) ─┐
topo (DXF) ────────┼─► 1 column model ─► 2 blocks (column x bench) ─► 3 block value
design shell (DXF) ┘                            │                           │
pit limit boundary (optional DXF) ──────────────┼──► 4 slope rules + boundary ┤
                                                ▼                           ▼
                                        5 max closure (min cut) ─► LG pit ─► 6 compare with design shell
```

---

## 1. Column model (from the DXF files)

**Code:** `src/core/importer.ts` (`gridFor`, `castColumns`, `surfaceFrom`, `intervalsFromSolid`), `src/core/grid.ts` (`fillHoles`), `src/core/siteModel.ts` (`depositFromSite`), `scripts/siteModel.ts`

The Hexagon DXFs are read once (offline, `scripts/siteModel.ts`) into a column model, which is stored inside the encrypted page. Every calculation in the app uses this column model, not the DXFs.

### 1.1 Grid

$$x_0 = \Big\lfloor \frac{x_{min}}{\Delta} \Big\rfloor \Delta,\qquad y_0 = \Big\lfloor \frac{y_{min}}{\Delta} \Big\rfloor \Delta,\qquad n_x = \Big\lceil \frac{x_{max} - x_0}{\Delta} \Big\rceil,\qquad n_y = \Big\lceil \frac{y_{max} - y_0}{\Delta} \Big\rceil$$

$$x_i = x_0 + (i + \tfrac12)\,\Delta,\qquad y_j = y_0 + (j + \tfrac12)\,\Delta,\qquad c = j\,n_x + i$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $\Delta$ | column (cell) size of the site model | m | set when the model is built (shown on the Data tab, e.g. "20 m columns") |
| $x_{min}, x_{max}, y_{min}, y_{max}$ | plan extent of the topo DXF (easting, northing) | m | topo DXF |
| $x_0, y_0$ | south-west corner of the grid | m | |
| $n_x, n_y$ | number of columns west-east and south-north | – | |
| $i, j$ | column index west to east, south to north | – | |
| $x_i, y_j$ | column centre | m | |
| $c$ | column number | – | |

Each grid cell is a **column**. $j$ grows to the north.

### 1.2 Vertical ray casting

For each triangle $ABC$ of a DXF and each column centre $(x, y)$ inside the triangle's plan box:

$$D = (y_B - y_C)(x_A - x_C) + (x_C - x_B)(y_A - y_C)$$

$$\lambda_1 = \frac{(y_B - y_C)(x - x_C) + (x_C - x_B)(y - y_C)}{D},\qquad
\lambda_2 = \frac{(y_C - y_A)(x - x_C) + (x_A - x_C)(y - y_C)}{D},\qquad \lambda_3 = 1 - \lambda_1 - \lambda_2$$

If $\lambda_1, \lambda_2, \lambda_3 \ge 0$, the vertical line through the column crosses the triangle at

$$z = \lambda_1 z_A + \lambda_2 z_B + \lambda_3 z_C$$

| Symbol | Meaning | Unit |
|---|---|---|
| $(x_A, y_A, z_A)$ … $(x_C, y_C, z_C)$ | triangle corners (easting, northing, elevation) | m |
| $(x, y)$ | column centre $(x_i, y_j)$ | m |
| $D$ | twice the signed plan area of the triangle | m² |
| $\lambda_1, \lambda_2, \lambda_3$ | barycentric weights (all $\ge 0$ = the point is inside the triangle in plan) | – |
| $z$ | elevation where the vertical line crosses the triangle | m |

Triangles with $|D| < 10^{-12}$ (vertical faces, no plan area) are skipped. Triangles with a corner more than 1 km outside the grid are export errors and are skipped.

### 1.3 Topography and design pit shell

$$z_{topo}(c) = \max_k z_k(c),\qquad z_{shell}(c) = \max_k z_k(c)$$

the highest crossing of the topo DXF and of the design pit shell DXF in column $c$ ($z_k$ = the crossings of 1.2). Topo columns with no crossing are filled from their neighbours, repeated up to 200 times:

$$z_{topo}(c) = \frac{1}{n}\sum_{\text{filled 4-neighbours } c'} z_{topo}(c')\qquad (n = \text{number of filled neighbours, } 1 \dots 4)$$

The design shell is not filled: a column without shell is "not in the design pit".

### 1.4 Seam intervals (FW / HW)

A vertical line enters and leaves a closed seam solid an even number of times. Crossings closer than 1 mm (shared triangle edges) are merged, then sorted:

$$z_1 < z_2 < z_3 < z_4 < \dots\qquad\Rightarrow\qquad [FW_1, HW_1] = [z_1, z_2],\quad [FW_2, HW_2] = [z_3, z_4],\ \dots$$

and every HW is clipped to the topo (coal above the ground has been eroded):

$$HW_q \leftarrow \min(HW_q,\ z_{topo}(c)),\qquad \text{interval dropped if } HW_q \le FW_q$$

| Symbol | Meaning | Unit |
|---|---|---|
| $z_1, z_2, \dots$ | sorted crossings of one seam solid in one column | m |
| $FW_q$ | footwall (bottom contact) of interval $q$ | m |
| $HW_q$ | hanging wall (top contact) of interval $q$ | m |

A column with two intervals of the same seam is a seam repeated by a thrust or fold. Nothing is averaged, so a thin steep seam keeps its true vertical thickness $HW - FW$ (**329** block-and-strip).

### 1.5 Stored precision

All elevations (topo, shell, FW, HW) are stored to 0.1 m:

$$z_{stored} = z_{off} + \frac{\operatorname{round}\big(10\,(z - z_{off})\big)}{10}$$

($z_{off}$ = one offset elevation per surface or seam, so the value fits in a 16-bit integer). The largest rounding error is 0.05 m per contact.

---

## 2. Blocks

**Code:** `src/core/blocks.ts` (`regrid`, `verticalRange`, `toeBelow`, `buildBlocks`, `overlap`, `countBlocks`)

### 2.1 Block columns (block size)

If the block size differs from the column size, block column $(i, j)$ takes every column value (topo, shell, seam intervals) of the model column under its centre:

$$i_s = \min\Big(n_x - 1,\ \Big\lfloor \frac{(i + \frac12)\,\Delta_b}{\Delta} \Big\rfloor\Big),\qquad j_s = \min\Big(n_y - 1,\ \Big\lfloor \frac{(j + \frac12)\,\Delta_b}{\Delta} \Big\rfloor\Big)$$

$$n_x' = \operatorname{round}\Big(\frac{n_x \Delta}{\Delta_b}\Big),\qquad n_y' = \operatorname{round}\Big(\frac{n_y \Delta}{\Delta_b}\Big)$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $\Delta_b$ | block size in plan (blocks are square) | m | Inputs: Block size (plan) |
| $\Delta$ | site model column size | m | site model |
| $i_s, j_s$ | model column used for block column $(i, j)$ | – | |
| $n_x', n_y'$ | number of block columns | – | |

From here on, "column" means a block column, and every column value is the one picked here. Use a block size that is a multiple of the model column size so each block reads a column at its centre.

### 2.2 Bench toes and vertical range

$$z_{toe}(n) = z_{ref} + n\,h,\qquad \operatorname{toeBelow}(z) = z_{ref} + \Big\lfloor \frac{z - z_{ref}}{h} \Big\rfloor h$$

$$z_{top} = \max_c z_{topo}(c),\qquad FW_{low} = \min_{\text{all seams, columns}} FW_1,\qquad z_{bottom} = \max\big(FW_{low},\ z_{top} - D_{max}\big)$$

$$z_{base} = \operatorname{toeBelow}(z_{bottom}),\qquad n_z = \Big\lceil \frac{z_{top} - z_{base}}{h} \Big\rceil$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $h$ | bench height = block height | m | Inputs: Bench height |
| $z_{ref}$ | one bench toe elevation; all toes are $z_{ref} \pm n h$ | m | Inputs: Bench toe reference |
| $n$ | any whole number | – | |
| $z_{top}$ | highest topo of the model | m | 1.3 |
| $FW_{low}$ | lowest seam footwall in the model | m | 1.4 |
| $D_{max}$ | deepest the blocks go below the highest topo | m | Inputs: Max depth below topo |
| $z_{base}$ | toe of the lowest bench (same for every column) | m | |
| $n_z$ | number of benches | – | |

Every column holds blocks from $z_{base}$ up to its own topo, also columns with no coal, so the walls next to the coal are modelled.

### 2.3 One block

Block $k$ of column $c$ ($k = 0$ is the lowest bench):

$$z_b = z_{base} + k\,h,\qquad z_t = \min\big(z_b + h,\ z_{topo}(c)\big),\qquad z_{mid} = z_b + \tfrac12 h$$

The block exists only if $z_t - z_b \ge 0.05\,h$ (the top block of a column is cut by the topo; slivers under 5% of a bench are dropped).

$$V = A\,(z_t - z_b),\qquad A = \Delta_b^2$$

| Symbol | Meaning | Unit |
|---|---|---|
| $z_b$ | block toe | m |
| $z_t$ | block top (crest, or the topo for the top block) | m |
| $z_{mid}$ | block mid-height (used for haul and for the design comparison) | m |
| $A$ | plan area of the block | m² |
| $V$ | block volume | BCM |

### 2.4 Coal in a block

$$\operatorname{ov}\big([FW, HW],\ z_b, z_t\big) = \max\Big(0,\ \min(HW, z_t) - \max(FW, z_b)\Big)$$

$$V_{coal} = \min\Big(V,\ A \sum_{\text{seams}}\ \sum_{q:\ HW_q - FW_q \,\ge\, t_{min} - 0.05} \operatorname{ov}\big([FW_q, HW_q],\ z_b, z_t\big)\Big)$$

$$V_{thin} = \min\Big(V - V_{coal},\ A \sum_{\text{seams}}\ \sum_{q:\ HW_q - FW_q \,<\, t_{min} - 0.05} \operatorname{ov}\big([FW_q, HW_q],\ z_b, z_t\big)\Big)$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $\operatorname{ov}$ | vertical length of a seam interval inside the block | m | |
| $t_{min}$ | minimum mineable thickness (vertical, in that column) | m | Inputs: Min mineable thickness |
| $0.05$ | tolerance so a seam modelled at exactly $t_{min}$ is not lost to the 0.1 m rounding of 1.5 | m | fixed |
| $V_{coal}$ | coal volume in the block (mineable intervals only) | BCM | |
| $V_{thin}$ | volume of seam intervals thinner than $t_{min}$; counted as **waste**, shown in the block breakdown only | BCM | |

This is the block-and-strip idea of **329** (GSC 88-21): each block carries the exact coal volume of each seam; a thin dipping seam is not averaged into a low "grade".

---

## 3. Block value

**Code:** `src/core/blocks.ts` (`blockValue`, `liftEfh`, `climbEfh`, `plantDistance`) · **413** Appendix C (block economic value)

### 3.1 Tonnes

$$T = V_{coal}\,\rho_c,\qquad T_{mined} = T\,r,\qquad R = \frac{T_{mined}}{1 - d},\qquad C = R\,Y$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $\rho_c$ | in-situ coal density | t/BCM | Inputs: Coal density (in-situ) |
| $T$ | in-situ coal | t | |
| $r$ | mining recovery (share of the in-situ coal that is mined) | – | Inputs: Mining recovery |
| $T_{mined}$ | mined coal | t | |
| $d$ | dilution, as a share of ROM tonnes | – | Inputs: Dilution |
| $R$ | ROM coal | t | |
| $Y$ | plant yield (clean t per ROM t) | – | Inputs: Plant yield |
| $C$ | clean coal | t | |

### 3.2 Revenue and costs

$$\text{Revenue} = C\,P\,F$$

$$\text{Selling} = C\,c_{sell},\qquad \text{Processing} = R\,c_{proc},\qquad \text{Mining} = V\,c_{mine}$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $P$ | clean coal price | USD/t | Inputs: Clean coal price |
| $F$ | exchange rate | CAD per USD | Inputs: Exchange rate |
| $c_{sell}$ | selling cost (rail, port) per clean t | CAD/t | Inputs: Selling cost |
| $c_{proc}$ | processing cost per ROM t | CAD/t | Inputs: Processing cost |
| $c_{mine}$ | mining cost per BCM (drill, blast, load, dump; no haul) | CAD/BCM | Inputs: Mining cost (no haul) |

The mining cost is applied to the whole block volume $V$ (coal and waste).

### 3.3 Haul by equivalent flat haul (EFH)

A loaded truck goes from the block's mid-height to the plant (coal) or to the waste dump (waste). The vertical part is counted in benches:

$$n = \frac{z_{to} - z_{mid}}{h}$$

$$E_{lift}(z_{to}) = \begin{cases} n\,e_1 & 0 \le n \le 1 \quad\text{(climb, part of the first bench)}\\ e_1 + (n - 1)\,e_2 & n > 1 \quad\text{(climb)}\\ |n|\,e_d & n < 0 \quad\text{(loaded downhill)}\end{cases}$$

Then a flat leg is added:

$$E_{coal} = \frac{E_{lift}(z_{plant})}{1000} + L_{plant}(c),\qquad E_{waste} = \frac{E_{lift}(z_{dump})}{1000} + L_{dump}$$

The flat leg to the plant changes along a straight line from the north end to the south end of the coal:

$$f(c) = \operatorname{clamp}_{[0,1]}\Big(\frac{j_N - j}{j_N - j_S}\Big),\qquad L_{plant}(c) = L_N + f(c)\,(L_S - L_N)$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $z_{to}$ | elevation the load goes to: $z_{plant}$ or $z_{dump}$ | m | |
| $n$ | benches climbed ($n > 0$) or descended ($n < 0$), fractional | – | |
| $e_1$ | EFH of the first bench climbed | m | Inputs: EFH, first bench climbed |
| $e_2$ | EFH of each further bench climbed | m | Inputs: EFH, each further bench |
| $e_d$ | EFH per bench going down loaded | m | Inputs: EFH per bench down (loaded) |
| $E_{lift}$ | EFH of the vertical part | m | |
| $z_{plant}$ | plant elevation | m | Inputs: Plant elevation |
| $z_{dump}$ | waste dump elevation | m | Inputs: Waste dump elevation |
| $L_{plant}(c)$ | flat haul from column $c$ to the plant | km | |
| $L_N, L_S$ | flat haul to the plant from the north / south end of the coal | km | Inputs: Plant distance, north end / south end |
| $L_{dump}$ | flat haul to the waste dump | km | Inputs: Waste flat haul |
| $j$ | row of the block's column (grows to the north) | – | |
| $j_N, j_S$ | northernmost / southernmost row with any seam interval | – | 1.4 |
| $f(c)$ | 0 at the north end of the coal, 1 at the south end | – | |
| $E_{coal}, E_{waste}$ | EFH from the block to the plant / to the dump | km | |

The pit is mined top down, so when a block is mined the ground that was above it is gone: the haul does not climb over the original topo. Ramps and pit exits are not designed at this step; the same rule values the LG pit and the design pit, so the comparison is fair.

$$V_{mined} = V_{coal}\,r,\qquad V_{waste} = V - V_{mined}$$

$$\text{Haul} = c_{truck}\,\big(V_{mined}\,E_{coal} + V_{waste}\,E_{waste}\big)$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $V_{mined}$ | mined coal volume (goes to the plant) | BCM | |
| $V_{waste}$ | waste volume (goes to the dump): rock, thin seams and the coal left behind by recovery | BCM | |
| $c_{truck}$ | truck cost per BCM per EFH km | CAD/BCM/km | Inputs: Truck cost |

### 3.4 Block value

$$v = \text{Revenue} - \text{Selling} - \text{Processing} - \text{Mining} - \text{Haul}$$

$v$ is in CAD, undiscounted. There is no royalty (the BC Mineral Tax is a tax on profit, so it does not move the pit limit), no fixed cost and no discounting at this step.

---

## 4. Wall slopes and precedence

**Code:** `src/core/slopes.ts` (`hwAngle`, `localDip`, `wallAngle`, `slopePattern`, `buildSlopes`, `forEachNeed`, `forbiddenBlocks`), `src/core/limit.ts` · **419** (bench geometry), **330** (planar sliding), **413** Appendix C (arc chaining)

### 4.1 Highwall inter-ramp angle

$$\theta_{HW} = \arctan\frac{h}{\dfrac{h}{\tan\alpha_{face}} + b}$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $\theta_{HW}$ | highwall inter-ramp angle (used on the highwall and end walls) | ° | |
| $h$ | bench height | m | Inputs: Bench height |
| $\alpha_{face}$ | bench face angle | ° | Inputs: HW bench face angle |
| $b$ | safety bench (berm) width | m | Inputs: HW safety bench |

Example (made-up numbers): $h = 15$, $\alpha_{face} = 70°$, $b = 8$ gives $\theta_{HW} = \arctan\big(15 / (5.46 + 8)\big) = 48.1°$. No ramps are included.

### 4.2 Local bedding dip

For every seam $s$, take its top HW in each column, $H_s(c) = HW$ of the highest interval, and its gradient by central differences:

$$g_{x,s}(i, j) = \frac{H_s(i{+}1, j) - H_s(i{-}1, j)}{2\Delta_b},\qquad g_{y,s}(i, j) = \frac{H_s(i, j{+}1) - H_s(i, j{-}1)}{2\Delta_b}$$

(one-sided, $(H_s(i{+}1) - H_s(i))/\Delta_b$ or $(H_s(i) - H_s(i{-}1))/\Delta_b$, where one neighbour has no seam). The gradients of all seams in the column are averaged as vectors:

$$g_x(c) = \frac{1}{m(c)}\sum_s g_{x,s}(c),\qquad g_y(c) = \frac{1}{m(c)}\sum_s g_{y,s}(c)$$

Columns with no seam are filled from their neighbours (same rule as 1.3), then both fields are smoothed by a 5 × 5 moving average:

$$\bar g_x(i, j) = \frac{1}{N}\sum_{a = i-2}^{i+2}\ \sum_{b' = j-2}^{j+2} g_x(a, b')\quad\text{(same for } \bar g_y\text{)}$$

$$\delta = \arctan\sqrt{\bar g_x^2 + \bar g_y^2},\qquad \phi_{dip} = \operatorname{atan2}(-\bar g_x,\ -\bar g_y),\qquad \phi_{up} = \phi_{dip} + 180°$$

| Symbol | Meaning | Unit |
|---|---|---|
| $H_s(i, j)$ | top HW of seam $s$ in column $(i, j)$ | m |
| $g_{x,s}, g_{y,s}$ | slope of that HW surface to the east and to the north | m/m |
| $m(c)$ | number of seams with a gradient in column $c$ | – |
| $g_x, g_y$ | averaged gradient | m/m |
| $N$ | number of columns in the 5 × 5 window that are inside the grid (up to 25) | – |
| $\bar g_x, \bar g_y$ | smoothed gradient | m/m |
| $\delta$ | local bedding dip | ° |
| $\phi_{dip}$ | dip direction (the way the beds go down), clockwise from north | ° |
| $\phi_{up}$ | up-dip direction | ° |

Each place gets its own dip, so the rule follows the folds.

### 4.3 Footwall rule

A wall that dips the same way as the beds must not undercut them (**330** planar sliding). In a column where $\delta \ge \delta_{min}$:

$$\theta_{FW} = \max\Big(2.5°,\ 2.5° \Big\lfloor \frac{\min(\delta,\ \theta_{FW,max})}{2.5°} \Big\rfloor\Big)$$

and the up-dip direction is rounded to the nearest of 8 directions: $\phi_{up}' = 45° \cdot \operatorname{round}(\phi_{up} / 45°)$. Where $\delta < \delta_{min}$, or $\theta_{FW} \ge \theta_{HW}$, the column uses $\theta_{HW}$ in every direction.

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $\delta_{min}$ | dip from which the FW rule applies (flatter beds can't slide out of the wall) | ° | Inputs: FW rule from dip |
| $\theta_{FW,max}$ | steepest FW angle allowed | ° | Inputs: FW angle limit |
| $\theta_{FW}$ | footwall angle of the column, rounded **down** to 2.5° (flatter = safer) | ° | |
| $\phi_{up}'$ | up-dip direction rounded to 45° | ° | |

The rounding keeps the number of different slope patterns small (each pattern is built once).

**Angle in any direction.** For a block looking towards direction $\phi$ (from the block to a block above it that it needs), the wall between them faces $\phi + 180°$. It is a footwall when $\phi$ points up-dip. With $a$ = the angle between $\phi$ and $\phi_{up}'$ ($0 \dots 180°$):

$$w = \begin{cases}\cos^2 a & a < 90°\\ 0 & a \ge 90°\end{cases},\qquad \cot\theta(\phi) = \frac{w}{\tan\theta_{FW}} + \frac{1 - w}{\tan\theta_{HW}}$$

| Symbol | Meaning | Unit |
|---|---|---|
| $\phi$ | direction from a block to a block it needs, clockwise from north | ° |
| $a$ | angle between $\phi$ and the up-dip direction | ° |
| $w$ | footwall weight: 1 straight up-dip, 0 at 90° or more | – |
| $\cot\theta(\phi)$ | horizontal set-back per metre of height in direction $\phi$ (the set-backs are blended, not the angles) | m/m |
| $\theta(\phi)$ | wall angle used in direction $\phi$ | ° |

### 4.4 Precedence pattern (minimum arcs)

Block $(i, j, k)$ **needs** block $(i + \Delta i,\ j + \Delta j,\ k + l)$ (it can be mined only if that block is mined) when

$$\sqrt{\Delta i^2 + \Delta j^2}\;\Delta_b \;\le\; l\,\frac{h}{\tan\theta(\phi)},\qquad \phi = \operatorname{atan2}(\Delta i,\ \Delta j),\qquad l = 1 \dots L$$

(for $\Delta i = \Delta j = 0$ always: a block needs the blocks straight above it).

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $\Delta i, \Delta j$ | column offset east and north | columns | |
| $l$ | benches up | – | |
| $L$ | number of benches used to build the cone | – | Inputs: Slope pattern depth |
| $h / \tan\theta(\phi)$ | set-back per bench in direction $\phi$ | m | 4.3 |

"Needs" is transitive (if A needs B and B needs C, A needs C). The cone is walked from the lowest $l$ and the shortest offset, and an offset is kept only if chaining the offsets already kept can't reach it. This gives the same cone with far fewer arcs (**413** Appendix C, Whittle's arc chaining). Each block uses the pattern of its own column. A larger $L$ gets closer to the true angle over a high wall.

### 4.5 Blocks that can't be mined

A block is **forbidden** (never in the pit) if:

1. its column is outside the pit limit boundary (4.6), or
2. a block it needs is outside the grid where the nearest edge column still has ground at that bench (the ground there is unknown), or
3. a block it needs is forbidden.

The rule is applied from the top bench down, so 3. passes forbidden blocks down the slope cones. A needed position inside the grid with no block is air above the topo and needs nothing.

### 4.6 Pit limit boundary (optional)

The boundary DXF's polylines and LINEs are joined into outlines where their ends are within 0.5 m. A column is allowed if its centre is inside any outline, by the ray-casting test: count the outline edges $(x_a, y_a)$–$(x_b, y_b)$ with

$$\big(y_a > y_j\big) \ne \big(y_b > y_j\big)\quad\text{and}\quad x_i < \frac{(x_b - x_a)(y_j - y_a)}{y_b - y_a} + x_a$$

The centre $(x_i, y_j)$ is inside if that count is odd. All blocks of a column outside the boundary are forbidden, and by 4.5 so is every block that needs one of them: the whole pit, walls included, stays inside the outline. The outline area shown on the Inputs tab is

$$A_{poly} = \tfrac12\Big|\sum_{e} (x_a + x_b)(y_b - y_a)\Big|$$

(shoelace, over the edges $e$). The boundary is tested at column centres, so the pit edge can be up to half a block from a curved outline.

---

## 5. Pit limit: maximum closure (= Lerchs-Grossmann)

**Code:** `src/core/lg.ts` (`runLg`), `src/core/maxflow.ts` (`maxClosureCsr`, `minCutResidual`) · **413** L3 + Appendix C, **419** (maximum flow), Picard (1976)

### 5.1 The problem

$$\max_{x}\ \sum_b v_b\,x_b\qquad\text{subject to}\qquad x_b \le x_u\ \ \text{for every arc } b \to u\ (b \text{ needs } u),\qquad x_b \in \{0, 1\},\qquad x_b = 0 \text{ if } b \text{ is forbidden}$$

| Symbol | Meaning | Unit |
|---|---|---|
| $x_b$ | 1 if block $b$ is in the pit, 0 if not | – |
| $v_b$ | value of block $b$ | CAD | 
| $b \to u$ | precedence arc from 4.4 | |

A set of blocks that satisfies every arc is a **closure**; the closure with the largest total value is the ultimate pit. Lerchs and Grossmann (1965) solved this with a tree algorithm; the app solves the same problem as a minimum cut, which gives exactly the same pit.

### 5.2 Smaller graph, same answer

Only blocks that some positive, not-forbidden block needs (directly or through others) can be in the best pit, so the graph is

$$\mathcal{B} = \{\,b : v_b > 0,\ b \text{ not forbidden}\,\} \ \cup\ \{\,u : \text{some } b \in \mathcal{B} \text{ needs } u\,\}\quad\text{(repeated until nothing is added)}$$

### 5.3 Min cut network

Source $s$ and sink $t$, and for the blocks in $\mathcal{B}$:

| Arc | Capacity |
|---|---|
| $s \to b$ | $v_b$, if $v_b > 0$ |
| $b \to t$ | $-v_b$, if $v_b < 0$ |
| $b \to u$ (b needs u) | $\infty$ |

The pit is the **source side** of a minimum $s$–$t$ cut, and

$$\text{pit value} = \sum_{b \in \mathcal{B},\ v_b > 0} v_b \;-\; \text{min cut capacity}$$

A finite cut never cuts an $\infty$ arc, so the source side always respects the slopes. The cut is found with highest-label push-relabel (Goldberg-Tarjan) with global relabelling and the gap heuristic; only its first phase is run, which already gives the minimum cut. Tests check it against Dinic's algorithm on random graphs.

### 5.4 Check example: 2D dynamic programme

The **Check example** tab solves a 14 × 7 cross-section two ways and shows both.

**Lerchs-Grossmann 2D DP (1965).** Square blocks and 45° walls, so neighbouring column depths differ by at most one row. Rows $d = 0 \dots H{-}1$ from the top; $d = -1$ = column not mined.

$$M(i, d) = \sum_{d' = 0}^{d} v(i, d'),\qquad M(i, -1) = 0$$

$$P(0, d) = M(0, d)\ \ (d \le 0),\qquad P(i, d) = M(i, d) + \max\big(P(i{-}1, d{-}1),\ P(i{-}1, d),\ P(i{-}1, d{+}1)\big)$$

$$\text{pit value} = \max_{d \le 0} P(W{-}1, d)$$

then the depths are traced back from that cell.

| Symbol | Meaning |
|---|---|
| $v(i, d)$ | value of the block in column $i$, row $d$ (editable on the tab) |
| $M(i, d)$ | value of column $i$ mined down to row $d$ |
| $P(i, d)$ | best value of columns $0 \dots i$ with column $i$ mined to row $d$ |
| $W, H$ | columns (14) and rows (7) |

Outside the section counts as not mined (unknown ground, as in 4.5), so the first and last columns can be at most one row deep.

**Max closure** of the same blocks with the arcs $(i, d) \to (i{-}1, d{-}1), (i, d{-}1), (i{+}1, d{-}1)$, by the app's solver (5.3). Both must give the same value. The CSV download lets you redo the DP in Excel.

---

## 6. Comparison with the design pit shell and the KPI table

**Code:** `src/core/lg.ts` (`runLg`, `stripRatio`)

### 6.1 Design pit blocks

$$b \in \text{design pit} \iff z_{mid}(b) \ge z_{shell}(c)$$

(a column with no shell has no design blocks). Both pits use the same blocks and the same block values, so they are compared like for like. Every block is in one of: **both**, **LG only**, **design only**.

### 6.2 Pit totals

For a set of blocks (LG pit, design pit, both, LG only, design only), sum the block numbers from sections 2 and 3:

$$V_{tot} = \sum V,\quad V_{waste,tot} = \sum V_{waste},\quad V_{mined,tot} = \sum V_{mined},\quad T_{tot} = \sum T,\quad R_{tot} = \sum R,\quad C_{tot} = \sum C,\quad \text{Value} = \sum v$$

### 6.3 Strip ratio (drop-down)

| Option | Formula |
|---|---|
| BCM waste / BCM coal | $\dfrac{V_{waste,tot}}{V_{mined,tot}}$ |
| t waste / t coal | $\dfrac{V_{waste,tot}\,\rho_w}{R_{tot}}$ |
| BCM waste / ROM t | $\dfrac{V_{waste,tot}}{R_{tot}}$ |

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $V_{waste,tot}$ | waste BCM of the pit (6.2) | BCM | |
| $V_{mined,tot}$ | mined coal BCM (in-situ coal × recovery) | BCM | |
| $R_{tot}$ | ROM t of the pit | t | |
| $\rho_w$ | in-situ waste density (only used by this strip ratio option) | t/BCM | Inputs: Waste density (in-situ) |

---

## 7. Nested pit shells (step 2)

**Code:** `src/core/shells.ts` (`revenueFactors`, `runShells`, `orderNpv`), `src/core/lg.ts` (`solvePit`) · **413** L3 (nested pits, pit-by-pit, best / worst case)

### 7.1 Revenue factors

$$RF_s = RF_{min} + s\,\Delta_{RF},\qquad s = 0, 1, \dots, S-1,\qquad S = \Big\lfloor \frac{RF_{max} - RF_{min}}{\Delta_{RF}} \Big\rfloor + 1$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $RF_{min}, RF_{max}$ | smallest and largest revenue factor | × price | Inputs: Revenue factor, smallest / largest |
| $\Delta_{RF}$ | step between shells | × price | Inputs: Revenue factor step |
| $s$ | shell number (0 = smallest; the app shows $s + 1$) | – | |
| $S$ | number of shells (at most 60) | – | |

### 7.2 Block value at a revenue factor

$$v_b(RF) = RF \cdot \text{Revenue}_b - \big(\text{Selling}_b + \text{Processing}_b + \text{Mining}_b + \text{Haul}_b\big)$$

Only the price is scaled; every cost stays as in section 3. $v_b(1) = v_b$, so the shell at $RF = 1$ is the LG pit of section 5.

### 7.3 One pit per factor, nested

The pit at $RF_s$ is the maximum closure (section 5) of the values $v_b(RF_s)$, with the same slopes and forbidden blocks. A higher price never makes a pit smaller, so the pits are **nested**:

$$\text{Pit}(RF_0) \subseteq \text{Pit}(RF_1) \subseteq \dots \subseteq \text{Pit}(RF_{S-1})$$

That makes the solve faster without changing the answer. When the pits at $RF_{lo}$ and $RF_{hi}$ are known, a factor between them only needs the blocks in $\text{Pit}(RF_{hi})$ and not in $\text{Pit}(RF_{lo})$: the smaller pit is mined anyway (its blocks and the arcs to them are left out), and the larger pit bounds the answer. The app solves $RF_{max}$, then $RF_{min}$ inside it, then always the middle factor between two solved ones (divide and conquer).

The **shell** of a block is the smallest pit that mines it:

$$\text{shell}(b) = \min\{\,s : b \in \text{Pit}(RF_s)\,\}$$

and the **increment** of shell $s$ is the blocks with $\text{shell}(b) = s$.

### 7.4 Pit-by-pit totals

For every $s$, the totals of section 6.2 are summed over $\text{Pit}(RF_s)$ (the pit if this shell were the final pit) and over the increment of shell $s$. All values use the **base price** ($v_b$, $RF = 1$): a shell is a candidate final pit, valued at the real price.

### 7.5 Time on the clean coal clock

Blocks are mined in a given order $b_1, b_2, \dots$. The plant capacity sets the clock; waste is mined together with the coal it uncovers (no BCM limit yet):

$$t_q = \frac{\sum_{p < q} C_{b_p} + \frac12 C_{b_q}}{K},\qquad y_q = \lfloor t_q \rfloor + 1,\qquad \text{NPV} = \sum_q \frac{v_{b_q}}{(1 + i)^{y_q}}$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $C_b$ | clean coal of block $b$ | t | 3.1 |
| $K$ | plant capacity | t clean / yr | Inputs: Plant capacity (Mt × $10^6$) |
| $t_q$ | time when block $b_q$ is mined (at the middle of its clean coal) | yr | |
| $y_q$ | year of block $b_q$; its value is discounted at the end of that year | – | |
| $i$ | discount rate | per yr | Inputs: Discount rate |
| $v_b$ | block value at the base price | CAD | 3.4 |

Years of mining for pit $s$: $L_s$ = clean coal of the pit / $K$.

**Fixed cost.** Overheads paid every year the pit is mined, whatever is moved, are taken off at each year end over the life (the last, part year pays its share):

$$PV_{fixed}(s) = \sum_{y=1}^{\lfloor L_s \rfloor} \frac{F_{fix}}{(1 + i)^{y}} + \frac{(L_s - \lfloor L_s \rfloor)\,F_{fix}}{(1 + i)^{\lfloor L_s \rfloor + 1}}$$

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $L_s$ | life of pit $s$ | yr | |
| $F_{fix}$ | fixed cost per year (not already in the unit costs of section 3) | CAD/yr | Inputs: Fixed cost (CAD M × $10^6$) |
| $PV_{fixed}(s)$ | discounted fixed cost of pit $s$ | CAD | |

The table also shows the undiscounted value minus $F_{fix}\,L_s$. The fixed cost does not change the shells themselves (section 7.3); it only changes how each candidate final pit is valued.

### 7.6 Best and worst case

* **Best case** for final pit $s$: increment 1 first, then increment 2, … up to increment $s$; inside each increment, top bench first. This is the most value the nested shells can give, because higher-value rock comes first (each increment is still mined whole before the next).
* **Worst case** for final pit $s$: the whole pit bench by bench, top bench first, ignoring the shells.

Both use the clock of 7.5, sorted by bench from the top (then by column), and both take off $PV_{fixed}(s)$ (the life is the same in both cases). A real schedule sits between the two: phases (step 3) are the way to get close to the best case while keeping enough working room. The ★ in the table marks the shell with the highest best-case value. Mining (BCM) capacity, ramps and minimum mining width are not in these numbers yet.

### 7.7 Break-even prices

All in USD per clean t. Revenue is linear in the price, $\text{Revenue}_b = C_b\,P\,F$ (exchange rate $F$, as in 3.2), so each break-even is a cost divided by the clean coal it pays for:

| Column | Formula | Meaning |
|---|---|---|
| Shell price | $RF_s\,P$ | the price at which pit $s$ is the LG pit: its last increment just pays (marginal break-even) |
| B/E pit | $\dfrac{\sum_{b \in \text{Pit}_s} k_b + F_{fix}\,L_s}{F \sum_{b \in \text{Pit}_s} C_b}$ | the price at which the whole pit's undiscounted value is zero (average break-even) |
| B/E increment | $\dfrac{\sum_{b \in \text{inc}_s} k_b}{F \sum_{b \in \text{inc}_s} C_b}$ | the same for the increment of shell $s$ alone |
| B/E best / worst NPV | $\dfrac{\sum_q k_{b_q} / (1+i)^{y_q} + PV_{fixed}(s)}{F \sum_q C_{b_q} / (1+i)^{y_q}}$ | the price at which that case's NPV is zero, with the order and years of 7.5 / 7.6 |

| Symbol | Meaning | Unit | From |
|---|---|---|---|
| $k_b$ | all costs of block $b$: $\text{Revenue}_b - v_b$ = selling + processing + mining + haul | CAD | 3.2–3.4 |
| $C_b$ | clean coal of block $b$ | t | 3.1 |
| $F$ | exchange rate | CAD per USD | Inputs: Exchange rate |
| $F_{fix}, L_s, PV_{fixed}(s)$ | fixed cost per year, pit life, discounted fixed cost | | 7.5 |
| $P$ | clean coal price | USD/t | Inputs: Clean coal price |

The years $y_q$ are kept fixed when the price changes (the clock is clean coal, not money), which is why the NPV break-even is a single division. The pit itself is also kept: these are the break-evens of **this** pit, not of the pit that the break-even price would give.

---

## 8. Run time and display

### 8.1 Run-time estimate (Inputs tab)

**Code:** `src/core/blocks.ts` (`countBlocks`), `src/core/lg.ts` (`estimateSeconds`), `src/ui/App.tsx`

$$N_b = \sum_{c\ \text{with topo}} \max\Big(0,\ \Big\lceil \frac{z_{topo}(c) - z_{base}}{h} - 0.05 \Big\rceil\Big),\qquad t_{est} = 60\ \text{s} \times \Big(\frac{N_b}{2.26 \times 10^6}\Big)^{1.8} \times k$$

After each run longer than 3 s in this browser:

$$k \leftarrow \operatorname{clamp}_{[0.3,\ 5]}\Big(k\,\frac{t_{run}}{t_{est}}\Big)$$

| Symbol | Meaning | Unit |
|---|---|---|
| $N_b$ | number of blocks the run will build (2.3) | – |
| $t_{est}$ | estimated run time | s |
| $1.8$ | measured growth of run time with block count (the min cut dominates) | – |
| $k$ | speed factor of this computer, saved in the browser (starts at 1.3) | – |
| $t_{run}$ | measured time of the last run | s |

### 8.2 LG pit surface (plan map, 3D, section)

$$z_{floor}(c) = \min_{b \in \text{LG pit, column } c} z_b(b)$$

The 3D "LG pit" surface is $z_{floor}(c)$ in mined columns and $z_{topo}(c)$ in the columns next to them (so the walls reach the crest); nothing is drawn elsewhere. The cross-section draws the topo, the design shell (dashed) and the LG pit outline from the same values. Forbidden blocks keep their colour and are struck through.

The seam, topo and design shell surfaces in the 3D view are separate display meshes (simplified to about 2 m), used for viewing only; no number is calculated from them.

---

## 9. Limits

* No phases or schedule yet; the best / worst case (7.6) only bracket the value of each shell.
* The clock is the plant capacity only; there is no BCM (fleet) limit. The fixed cost is in the best / worst case, not in the shells or the LG pit.
* Haul is a lift by benches to the plant or dump elevation plus a flat leg; real ramps, pit exits and dump lifts are not designed.
* Blocks are whole benches; the design shell is compared at block mid-height.
* The FW rule threshold (Inputs: FW rule from dip) needs the geotech's confirmation.
* The pit limit boundary is tested at column centres.

---

## 10. Course source index

| Step | Source |
|---|---|
| 1–2 Column model, seam volumes | 329 (coal block-and-strip, GSC 88-21) |
| 3 Block value | 413 Appendix C, 413 L3 |
| 4.1 Bench geometry | 419 geometric considerations |
| 4.3 FW rule | 330 slope stability (planar sliding) |
| 4.4 Arc chaining | 413 Appendix C (Whittle) |
| 5 Max closure / LG, 2D DP | 413 L3 + Appendix C (Lerchs-Grossmann 1965), 419 (maximum flow), Picard 1976 |
| 7 Nested shells, pit-by-pit, best / worst case, break-even prices | 413 L3 |
