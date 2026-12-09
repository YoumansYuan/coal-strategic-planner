# Methodology

This page explains every step of the **pit limit (LG)** run: from the DXF files to the LG pit and its comparison with the design pit shell.
For each step it gives the formula the code uses, where it lives in the code, and the course or reference it comes from.
It is written so that a mine planner can check every number by hand. In the app, click any block in the cross-section to see these formulas with that block's numbers.

The app is being rebuilt one step at a time. **Step 1 (this page) is the ultimate pit limit only.** Scheduling, phases and uncertainty come later, each checked before the next one is added.

Course references use these short names:

| Short name | Course / source |
|---|---|
| **413** | MIME413 Strategic Mine Planning under Uncertainty (Dimitrakopoulos), Fall 2025, incl. course notes Appendix C (Lerchs-Grossmann) |
| **419** | MIME419 Surface Mining, Summer 2025 |
| **329** | MIME329 Mining Geology, Fall 2024 (coal block-and-strip, GSC Paper 88-21) |
| **330** | MIME330 Mining Geotechnics, Fall 2024 |

All money is CAD. Every input below is editable on the **Inputs** tab.

---

## 0. The flow in one picture

```
seam solids (DXF) ─┐
topo (DXF) ────────┼─► column model ─► blocks (column x bench) ─► block value
design shell (DXF) ┘                         │                        │
                                             ▼                        ▼
                               local bedding dip ─► slope rules ─► max closure (min cut) ─► LG pit
                                                                                              │
                                                          design shell blocks ─► compare ◄────┘
```

---

## 1. Inputs and the column model

**Code:** `src/core/dxf.ts`, `src/core/importer.ts`, `scripts/siteModel.ts`

### 1.0 Large sites: the compact site model

Hexagon seam solids are large (up to 1 M faces per seam, about 2 GB for 77 seams) and each face is written 3 or 6 times. Reading them in a browser on every visit is not practical, so they are read once (`scripts/siteModel.ts`) into the column model below: per seam, the sorted $[FW, HW]$ crossings of every column, plus topo and pit shell elevations. For 77 seams at 25 m this is about 2 MB, and every calculation in the app uses it.

The 3D view uses separate **display surfaces** (`scripts/siteMesh.ts`): the HW of each seam sampled by vertical rays on a 5 m grid, cells joined only where the corners differ by less than 20 m (so thrust repeats stay apart), then simplified with meshoptimizer to an absolute error of 0.5 m (larger where a seam would exceed 25 000 triangles). Topo and pit shell are the original triangles, de-duplicated and simplified the same way. These are for viewing only.

### 1.1 What is read

| Input | DXF content | What the app does |
|---|---|---|
| Topography | 3DFACE triangles or a polyface mesh (contour points also accepted) | Highest crossing per column = topo elevation |
| Design pit shell | Surface triangles | Highest crossing per column = design pit floor (for comparison only) |
| Seam solid (one file per seam) | Closed triangulated solid | Pairs of crossings per column = [FW, HW] intervals |

Everything is in the project coordinate system (m). All data stays in the browser; nothing is uploaded.

### 1.2 Grid

A regular plan grid with cell size $\Delta$ (default 25 m) covers the topo extent:

$$x_i = x_0 + (i + \tfrac12)\Delta,\qquad y_j = y_0 + (j + \tfrac12)\Delta$$

Each grid cell is a **column**.

### 1.3 Vertical ray casting

For each triangle $ABC$ and each column centre $(x, y)$ inside the triangle's plan box, barycentric weights are

$$\lambda_1 = \frac{(y_B - y_C)(x - x_C) + (x_C - x_B)(y - y_C)}{(y_B - y_C)(x_A - x_C) + (x_C - x_B)(y_A - y_C)},\quad
\lambda_2 = \frac{(y_C - y_A)(x - x_C) + (x_A - x_C)(y - y_C)}{\text{same denominator}},\quad \lambda_3 = 1 - \lambda_1 - \lambda_2$$

If all three are $\ge 0$ the vertical line through the column crosses the triangle at

$$z = \lambda_1 z_A + \lambda_2 z_B + \lambda_3 z_C$$

Vertical faces (zero plan area) are skipped.

### 1.4 Seam intervals (HW / FW)

A vertical line enters and leaves a closed solid an even number of times. Sorting the crossings

$$z_1 < z_2 < z_3 < z_4 < \dots$$

gives the seam intervals $[z_1, z_2], [z_3, z_4], \dots$ where the lower value is the **footwall (FW)** and the upper value the **hanging wall (HW)**.
A column with two intervals is a seam repeated by a thrust or fold. Nothing is averaged, so thin, steep seams keep their true thickness.
Crossings closer than 1 mm (shared triangle edges) are merged first. The HW is clipped to topography (eroded coal is removed).

> Why this matters: a regular block model averages a 3 m seam dipping at 25° into 15 m blocks as a low "grade".
> Here every block carries the exact coal volume of each seam, so the seams stay seams. This is the main difference from LG on a regular block model.

---

## 2. Blocks

**Code:** `src/core/blocks.ts` (`buildBlocks`, `regrid`)

### 2.1 Block size

Blocks are square in plan, side $\Delta_b$ (Inputs: block size), and one bench high, $h$. Bench toes are at

$$z_{toe} = z_{ref} + n\,h,\qquad n = \dots,-2,-1,0,1,2,\dots$$

If $\Delta_b$ differs from the site model's column size, each block column takes the topo, design shell and seam intervals of the model column under its centre (nearest column). Smaller blocks than the model columns add no geological detail; rebuild the site model at a finer cell for that.

### 2.2 Vertical range

Every column holds blocks from one common bottom up to its topo:

$$z_{bottom} = \max\big(\min_{\text{all seams, columns}} FW,\ \ z_{top,max} - D_{max}\big)$$

rounded down to a bench toe ($D_{max}$ = max depth). Blocks under columns with no coal are kept so the walls next to the coal are modelled. The top block of a column is cut by the topo (kept if at least 5% of a bench high).

### 2.3 Coal in a block

For a block from $z_b$ to $z_t$ in column $c$ with plan area $A = \Delta_b^2$:

$$V = A\,(z_t - z_b)\qquad V_{coal} = A \sum_{\text{seams}}\sum_{\text{intervals}} \max\big(0,\ \min(HW, z_t) - \max(FW, z_b)\big)$$

Only seam intervals at least $t_{min}$ thick (vertical, in that column) count as coal; thinner ones are waste. A 0.05 m tolerance is used ($\ge t_{min} - 0.05$) so a seam modelled at exactly $t_{min}$ is not lost to rounding; elevations are stored to 0.1 m. This is the block-and-strip idea of **329** (GSC 88-21): exact seam volumes per column, no averaging of thin dipping seams into "grades".

The run-time estimate on the Inputs tab counts these blocks: measured time grows with about blocks$^{1.8}$ (the min cut dominates), and the estimate is corrected after each run in your browser.

---

## 3. Block value

**Code:** `src/core/blocks.ts` (`blockValue`) · **413** Appendix C (block economic value)

| Step | Formula |
|---|---|
| In-situ coal | $T = V_{coal}\,\rho$ |
| ROM | $R = T\,r / (1 - d)$ (recovery $r$, dilution $d$ as a share of ROM) |
| Clean coal | $C = R\,Y$ (plant yield $Y$ = clean t per ROM t) |
| Revenue | $C \times P_{USD} \times FX$ |
| Selling cost | $C \times c_{sell}$ (rail, port) |
| Processing cost | $R \times c_{proc}$ |
| Mining cost | $V \times c_{mine}$ (drill, blast, load, dump; no haul) |
| Haul cost | $c_{truck}\,\big(V_{coal}\,r\,E_{coal} + (V - V_{coal}\,r)\,E_{waste}\big)$ |
| **Block value** | revenue − selling − processing − mining − haul |

No royalty is taken off: the BC Mineral Tax is a tax on profit (net proceeds), so it does not move the pit limit. No fixed costs and no discounting at this step (they belong to the schedule).

### 3.1 Haul by equivalent flat haul (EFH)

Haul cost is $c_{truck}$ per BCM per EFH km. A loaded truck moves from the block's mid-height $z_{mid}$ to the plant elevation (coal) or the waste dump elevation (waste), by benches:

$$n = (z_{to} - z_{mid}) / h,\qquad E_{lift} = \begin{cases} n\,e_1 & 0 \le n \le 1\\ e_1 + (n - 1)\,e_2 & n > 1\\ |n|\,e_{down} & n < 0 \text{ (loaded downhill)}\end{cases}$$

($e_1$ = EFH of the first bench climbed, $e_2$ = EFH of each further bench, $e_{down}$ = EFH per bench down). Then a flat leg:

$$E_{coal} = E_{lift}(z_{plant})/1000 + L_{plant},\qquad E_{waste} = E_{lift}(z_{dump})/1000 + L_{dump}$$

$L_{plant}$ (km) changes linearly from the north end to the south end of the coal (Inputs: plant distance north / south).

The pit is mined top down, so by the time a block is mined the ground above it is gone: the haul does not climb over the original topo. The real pit exit and ramps are not designed at this step; the same rule values the LG and the design pit, so the comparison stays fair.

---

## 4. Wall slopes and precedence

**Code:** `src/core/slopes.ts`

### 4.1 Highwall angle from bench geometry (419)

$$\theta_{HW} = \arctan\frac{h}{h/\tan\alpha_{face} + b}$$

with bench face angle $\alpha_{face}$ and safety bench width $b$ (**419** geometric considerations, inter-ramp angle without ramps). Used on the highwall and end walls.

### 4.2 Local bedding dip

For every seam, the HW surface gives a gradient by central differences $(\partial z/\partial x,\ \partial z/\partial y)$. The gradients of all seams in a column are averaged (as vectors), columns without seams are filled from their neighbours, and the field is smoothed with a 5 × 5 moving average. Then

$$\text{dip} = \arctan\sqrt{g_x^2 + g_y^2},\qquad \text{dip direction} = \operatorname{atan2}(-g_x, -g_y)$$

This follows the folds: each place gets its own dip.

### 4.3 Footwall rule

A wall that dips the same way as the beds must not undercut them (**330** planar sliding), so

$$\theta_{FW} = \min(\text{local dip},\ \theta_{FW,max})$$

on walls facing down-dip. Where the beds dip less than $\theta_{FW,rule}$ (Inputs: "FW rule from dip"), they can't slide out of the wall, and the HW angle is used all round. Between the footwall direction and the others, the set-back per bench is blended by direction $\phi$ (from a block to a block it needs above):

$$w(\phi) = \cos^2(\phi - \phi_{updip})\ \text{if } |\phi - \phi_{updip}| < 90°,\ \text{else } 0,\qquad \cot\theta(\phi) = \frac{w}{\tan\theta_{FW}} + \frac{1 - w}{\tan\theta_{HW}}$$

To keep the number of patterns small, $\theta_{FW}$ is rounded **down** to a 2.5° step (flatter = safer) and the up-dip direction to one of 8 directions.

### 4.4 Precedence pattern (minimum arcs)

Block $(i, j, k)$ needs block $(i + \Delta i, j + \Delta j, k + l)$ if

$$\sqrt{\Delta i^2 + \Delta j^2}\;\Delta_b \;\le\; l\cdot\frac{h}{\tan\theta(\phi)},\qquad l = 1 \dots L$$

"Needs" is transitive, so only offsets that can't be reached by chaining offsets already kept are stored (**413** Appendix C, Whittle's arc chaining). Each block uses the pattern of its own column.

A block whose cone reaches outside the model, where the model edge still has ground, can't be mined (the ground there is unknown), and neither can any block that needs it.

### 4.5 Pit limit boundary

An optional closed outline (DXF polyline: permit, lease, infrastructure offset) limits the pit. A column whose centre is outside every outline (ray-casting point-in-polygon test) has all its blocks forbidden, so every block that needs one of them is forbidden too: the whole pit, walls included, stays inside the outline. Without a boundary the model edge is the only limit.

---

## 5. Pit limit: maximum closure (= Lerchs-Grossmann)

**Code:** `src/core/maxflow.ts`, `src/core/lg.ts`

### 5.1 The problem (413 L3, Appendix C)

Choose $x_b \in \{0, 1\}$ (mine block $b$ or not) to

$$\max \sum_b v_b\,x_b\quad\text{s.t.}\quad x_b \le x_u\ \ \text{for every arc } b \to u\ (b \text{ needs } u)$$

A set of blocks that satisfies all arcs is a **closure**; the best closure is the ultimate pit. Lerchs and Grossmann (1965) solved it with a tree algorithm.

### 5.2 How the app solves it (Picard 1976, 419 maximum flow)

Network: source $s$, sink $t$; $s \to b$ with capacity $v_b$ if $v_b > 0$; $b \to t$ with capacity $-v_b$ if $v_b < 0$; $b \to u$ with capacity $\infty$ for every arc. The minimum $s$–$t$ cut gives the pit (the source side), and

$$\text{pit value} = \sum_{v_b > 0} v_b \;-\; \text{min cut}$$

A finite cut never cuts an $\infty$ arc, so the source side is always a valid pit. Min cut and LG give **exactly the same pit**; this is the maximum flow / pseudoflow family in **419**, used by current commercial pit optimisers.

The solver is highest-label push-relabel (Goldberg-Tarjan) with global relabelling and the gap heuristic, stopped after phase 1. Tests check it against Dinic's algorithm on random graphs.

**Smaller graph, same answer.** A block that no positive block needs (directly or through others) can never improve the pit, so only the slope cones of the positive blocks go into the solve.

### 5.3 The check example (2D dynamic programme)

The **Check example** tab solves a small section two ways:

1. **Lerchs-Grossmann 2D dynamic programme** (1965): with 45° walls on square blocks, neighbouring column depths differ by at most one row. With $M(i, d)$ = value of column $i$ mined to row $d$,
$$P(i, d) = M(i, d) + \max\big(P(i{-}1, d{-}1),\ P(i{-}1, d),\ P(i{-}1, d{+}1)\big)$$
and the pit is traced back from the best $P$ of the last column. Outside the section counts as not mined, so the first and last columns can only be one row deep.
2. **Max closure** with the same rules, by the app's solver.

Both must give the same value (and, without ties, the same pit). You can edit the values and redo the DP in Excel from the CSV.

---

## 6. Comparison with the design pit shell

**Code:** `src/core/lg.ts`

A block is in the **design** pit if its mid-height is at or above the design shell surface in its column. Both pits are valued with the same blocks and inputs and reported as total BCM, waste BCM, in-situ coal t, ROM t, clean t, strip ratio and value, plus the blocks in both, LG only and design only.

The strip ratio definition is picked from a drop-down (mined coal = in-situ coal × recovery; waste BCM = total BCM − mined coal BCM):

| Option | Formula |
|---|---|
| BCM waste / BCM coal | $V_{waste} / (V_{coal}\,r)$ |
| t waste / t coal | $V_{waste}\,\rho_{waste} / R$ (ROM t; waste density on the Inputs tab) |
| BCM waste / ROM t | $V_{waste} / R$ | The cross-section shows the topo, the design shell (dashed) and the LG pit outline; the 3D view shows the LG pit surface with the seams.

---

## 7. Limits of step 1 (honest list)

* One price and one set of costs: no revenue factors, nested shells or schedule yet.
* Haul is a lift by benches to the plant or dump elevation plus a flat leg; real ramps, exits and dump lifts are not designed.
* Blocks are whole benches; the design shell is compared at block mid-height.
* The FW rule needs the geotech's confirmation of the "FW rule from dip" threshold.
* The boundary is tested at column centres, so the pit edge can sit up to half a block outside a curved outline.

---

## 8. Course source index

| Step | Source |
|---|---|
| Column model, seam tonnage | 329 (traditional estimation, coal block-and-strip, GSC 88-21) |
| Block value | 413 Appendix C, 413 L3 |
| Slopes, bench geometry | 419 geometric considerations, 330 slope stability |
| Arc chaining | 413 Appendix C (Whittle) |
| Max closure / LG | 413 L3 + Appendix C (Lerchs-Grossmann 1965), 419 (maximum flow, pseudoflow), Picard 1976 |
