# Methodology

This page explains every step the planner takes, from the DXF files to the yearly plan, NPV and the P10/P50/P90 risk band.
For each step it gives the formulas the code actually uses, where in the code they live, and which course or reference they come from.
It is written so that a mine planner can check every number by hand.

Course references use these short names:

| Short name | Course / source |
|---|---|
| **413** | MIME413 Strategic Mine Planning under Uncertainty (Dimitrakopoulos), Fall 2025, incl. course notes Appendix C (Lerchs-Grossmann) and Ch. 10-11 |
| **425** | MIME425 Orebody Modelling and Geostatistics, Fall 2025 |
| **419** | MIME419 Surface Mining, Summer 2025 |
| **325** | MIME325 Mineral Industry Economics, Winter 2025 |
| **329** | MIME329 Mining Geology, Fall 2024 (resource estimation, GSC Paper 88-21) |
| **330** | MIME330 Mining Geotechnics, Fall 2024 |
| **FACC300** | Engineering Economy, Winter 2026 |

---

## 0. The flow in one picture

```
 Topo DXF ─┐
 Pit shell DXF (optional) ─┤
 Seam solid DXFs (one per seam) ─┤──► 1. Column model (HW/FW intervals per column)
 Seam table (density, yield, quality, blend group) ─┘            │
                                                                 ▼
                                    2. Block model (column × bench, coal t per seam)
                                                                 │
 Prices, costs, recovery ─────────────────────────────► 3. Block value at revenue factor RF
                                                                 │
 Wall angles, FW rule ───────────────────────────────► 4. Slope precedence arcs
                                                                 │
                                                                 ▼
                                    5. Pit limit = max closure (same answer as LG)
                                    6. Nested shells (RF = 0.30 … 1.20)
                                    7. Phases = best grouping of shells
                                                                 │
 Coal target, BCM range, plant capacity, blend ──────► 8. Monthly schedule + stockpile + blend
                                                                 │
 Tax, capex, discount rate ──────────────────────────► 9. Cash flow, NPV, IRR, payback
                                                                 │
 σ(HW), σ(thickness), σ(quality), range, price model ─► 10. N realizations → P10 / P50 / P90
                                                                 │
 Penalty priority, geological discount, panel size ──► 11. Stochastic SA re-schedules panels
                                                           over all realizations (COSMO-style)
```

The order (pit limit → pushbacks → schedule) is the conventional "sequential" approach taught in **413** L3-L6 and used by Whittle.
Step 10 measures the risk of that plan, as in the Risk Analysis Tool exercise of **413** Project Part 2.

**Role of Lerchs-Grossmann (max closure).** LG is not the main optimiser of the schedule. It gives (a) the largest economic shell that limits the search, (b) nested shells and phases used to build the starting plan, and (c) the conventional plan that everything else is compared against.
Step 11 then does what COSMO does (**413** L9-L11, Goodfellow and Dimitrakopoulos 2016): it moves panels between years to maximise **expected** NPV over all realizations with soft penalties on targets, keeping slopes as hard constraints. LG works on one deterministic model and ignores time, so a schedule that comes from LG shells alone cannot manage geological risk.

---

## 1. Inputs and the column model

**Code:** `src/core/dxf.ts`, `src/core/importer.ts`

### 1.0 Large sites: the compact site model

Hexagon seam solids are large (up to 1 M faces per seam, about 2 GB for 77 seams) and each face is written 3 or 6 times. Reading them in a browser on every visit is not practical, so they are read once (`scripts/siteModel.ts`) into the column model below: per seam, the sorted $[FW, HW]$ crossings of every column, plus topo and pit shell elevations. For 77 seams at 25 m this is about 2 MB, and every calculation in the app uses it.

The 3D view uses separate **display surfaces** (`scripts/siteMesh.ts`): the HW of each seam sampled by vertical rays on a 5 m grid, cells joined only where the corners differ by less than 20 m (so thrust repeats stay apart), then simplified with meshoptimizer to an absolute error of 0.5 m (larger where a seam would exceed 25 000 triangles). Topo and pit shell are the original triangles, de-duplicated and simplified the same way. These are for viewing only.

### 1.1 What is read

| Input | DXF content | What the app does |
|---|---|---|
| Topography | 3DFACE triangles or a polyface mesh (contour points also accepted) | Highest crossing per column = topo elevation |
| Pit shell (design mode) | Surface triangles | Highest crossing per column = pit floor |
| Seam solid (one file per seam) | Closed triangulated solid | Pairs of crossings per column = [FW, HW] intervals |

Everything is in the project coordinate system (m). All data stays in the browser; nothing is uploaded.

### 1.2 Grid

A regular plan grid with cell size $\Delta$ (default 25 m) covers the topo extent:

$$x_i = x_0 + (i + \tfrac12)\Delta,\qquad y_j = y_0 + (j + \tfrac12)\Delta$$

Each grid cell is a **column**. Smaller $\Delta$ gives more detail but the pit solver gets slower (roughly with the square).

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

### 1.5 Seam dip

The dip used by the footwall rule is estimated by a least-squares plane $z = a + bx + cy$ through HW points of the most extensive seam:

$$\begin{bmatrix} S_{xx} & S_{xy}\\ S_{xy} & S_{yy}\end{bmatrix}\begin{bmatrix} b\\ c\end{bmatrix} = \begin{bmatrix} S_{xz}\\ S_{yz}\end{bmatrix},\qquad
\text{dip} = \arctan\sqrt{b^2 + c^2},\qquad \text{dip azimuth} = \operatorname{atan2}(-b, -c)$$

($S_{xy} = \sum (x - \bar x)(y - \bar y)$ and so on). You can overwrite both values in Settings.

---

## 2. Block model

**Code:** `src/core/blockModel.ts`, `src/core/content.ts`

### 2.1 Blocks

A block is one column × one bench slab. Benches are aligned so that a bench toe sits on the **bench reference elevation** $z_{ref}$ (Settings; e.g. 2105 m gives toes at 2105 ± 15 n):

$$z_{base} = z_{ref} - \left\lceil \frac{z_{ref} - (z_{min} - h)}{h} \right\rceil h,\qquad \text{bench } k = [z_{base} + kh,\ z_{base} + (k+1)h]$$

with bench height $h$ (default 15 m). The block top is clipped to topography and, in design mode, the block bottom to the pit shell.
Blocks thinner than $0.05h$ are dropped, and blocks deeper than *max depth* below topo are not modelled.

$$V_{block} = (\min(z_{top}, z_{topo}) - \max(z_{bot}, z_{floor}))\,\Delta^2 \quad [\text{BCM}]$$

### 2.2 Coal in a block (per seam)

For seam $s$ with intervals $[f_q, h_q]$:

$$t_s = \sum_q \max\big(0,\ \min(h_q, z_{top}) - \max(f_q, z_{bot})\big)\qquad
C_s = t_s\,\Delta^2\,\rho_s \quad [\text{in-situ t}]$$

Coal volume $V_{coal} = \sum_s t_s \Delta^2$, waste volume $V_{waste} = V_{block} - V_{coal}$.
This is the "volume × density" tonnage of **329** (traditional resource estimation) done exactly on each column, the same idea as the block-and-strip database of **329** Assignment 4.

### 2.3 ROM and clean coal

With mining recovery $r_m$, out-of-seam dilution $d$ (mass fraction of ROM), and plant yield $Y_s$ per seam:

$$\text{ROM} = \frac{r_m \sum_s C_s}{1 - d},\qquad \text{Clean} = \sum_s r_m\, C_s\, Y_s$$

**One coal or per seam (Settings → Coal properties).** For high-level planning every seam can use one density $\rho_c$ and one yield $Y$ (default: switched to "all seams", $\rho_c$ = 1.3 t/m³). Ticking *Use per-seam density, yield and quality* switches to the seam table values $\rho_s, Y_s, q_s$. With blending switched off (Settings → Blend targets), the blend terms drop out of the schedule, the flags and the stochastic objective, so all coal is one product.

### 2.4 Quality and blend groups

Each seam has one quality value per parameter (Ash %, VM %, CSN, S %…) on a clean basis, and a blend group (e.g. HCC, PCI).
Quality of a group is the clean-tonne weighted mean, which is how a blend of products averages:

$$q_{g} = \frac{\sum_{s \in g} \text{Clean}_s\, q_s}{\sum_{s \in g} \text{Clean}_s}$$

This weighted mean is the same linear blending rule as in **413** L6 (blending constraints) and **419** bed-blending.

---

## 3. Block value

**Code:** `blockEconomics()` in `src/core/blockModel.ts`

The block value follows **413** Appendix C (Whittle's parametric form):

$$v = \big[\text{metal}\cdot\text{recovery}\cdot\text{price} - \text{ore}\cdot\text{cost}_p\big] - \text{rock}\cdot\text{cost}_m$$

For coal, "metal × recovery" becomes clean tonnes, "ore" becomes ROM tonnes and "rock" becomes BCM:

$$v(RF) = RF\cdot \text{Clean}\cdot P_{net} \;-\; \text{ROM}\cdot C_p \;-\; V_{block}\cdot C_m(z)$$

$$P_{net} = P\,(1 - \text{royalty}) - C_{sell}\qquad
C_m(z) = C_{m,0} + \delta_h \cdot \max\!\left(0, \frac{z_{ref} - z_{mid}}{h}\right)$$

* $P$ = clean coal price ($/t), $C_{sell}$ = rail, port and other selling costs ($/clean t), royalty as % of revenue.
* $C_p$ = processing cost ($/ROM t).
* $C_m(z)$ = mining cost ($/BCM) plus a haul increment $\delta_h$ for each bench below the reference (pit exit / dump) elevation.
  This is a simple stand-in for an equivalent-flat-haul (EFH) cost: deeper blocks cost more to haul up.
* $RF$ = revenue factor (step 6). At $RF = 1$ this is the true block value.

---

## 4. Wall slopes and precedence

**Code:** `src/core/precedence.ts`

### 4.1 Overall slope from bench geometry (419)

The app works with one **overall** angle per direction. If you start from bench design, compute it as in **419** (geometric considerations):

$$\theta_{overall} = \arctan\frac{n\,H}{(n-1)\,b + \sum w_{ramp} + n\,H/\tan\alpha_{face}}$$

with $n$ benches of height $H$, catch-bench width $b$, ramp widths $w_{ramp}$ and bench face angle $\alpha_{face}$.
Without ramps this is the inter-ramp angle (IRA). Catch-bench width from crest loss: $b = B - H/\tan\beta$.

### 4.2 Footwall rule

On the footwall, the wall must not undercut bedding, so the wall angle is limited by the seam dip:

$$\theta_{FW} = \min(\text{dip},\ \theta_{FW,cap})$$

Other directions (HW, end walls) use the overall angle $\theta_{ov}$. Between the two, the horizontal set-back per bench is blended by direction:

$$w(\phi) = \cos^2(\phi - \phi_{updip})\ \text{if } |\phi - \phi_{updip}| < 90°,\ \text{else } 0$$

$$\cot\theta(\phi) = \frac{w}{\tan\theta_{FW}} + \frac{1 - w}{\tan\theta_{ov}}$$

$\phi$ is the plan direction from a block to a block it needs above. Pointing up-dip, the wall between them dips the same way as the seams, so it is a footwall.
Interpolating the set-back (cot) instead of the angle keeps the pit cone smooth.

### 4.3 Precedence pattern (minimum arcs)

Block $(i, j, k)$ needs block $(i + \Delta i, j + \Delta j, k + l)$ if

$$\sqrt{\Delta i^2 + \Delta j^2}\;\Delta \;\le\; l\cdot\frac{h}{\tan\theta(\phi)}\qquad l = 1 \dots L$$

That cone has thousands of offsets. Because "needs" is transitive (A needs B, B needs C ⇒ A needs C), the app keeps only offsets that cannot be reached by chaining offsets already kept.
This is Whittle's arc-chaining idea in **413** Appendix C ("of the order of 50 arcs per block for about one degree accuracy"). With $L = 6$ levels the demo uses 27 arcs per block.

Blocks outside the permit, or blocks whose cone leaves the model edge, are **forbidden**, and so is every block that needs a forbidden block.

---

## 5. Pit limit: maximum closure (= Lerchs-Grossmann)

**Code:** `src/core/maxflow.ts`, `src/core/pitShells.ts`

### 5.1 The problem (413 L3, Appendix C)

Choose $x_b \in \{0, 1\}$ (mine block $b$ or not) to

$$\max \sum_b v_b\,x_b\quad\text{s.t.}\quad x_b \le x_u\ \ \text{for every arc } b \to u\ (\text{b needs u})$$

A set of blocks that satisfies all arcs is a **closure**. The best closure is the ultimate pit. Lerchs and Grossmann (1965) solved it with a tree algorithm.

### 5.2 How the app solves it (Picard 1976, 419 maximum flow)

Build a network: source $s$, sink $t$,

* $s \to b$ with capacity $v_b$ if $v_b > 0$ (coal-bearing blocks),
* $b \to t$ with capacity $-v_b$ if $v_b < 0$ (waste),
* $b \to u$ with capacity $\infty$ for every precedence arc.

The minimum $s$–$t$ cut gives the pit: the pit is the set of blocks on the source side, and

$$\text{pit value} = \sum_{v_b > 0} v_b \;-\; \text{min cut}$$

Any finite cut can never cut an $\infty$ arc, so the source side is always a valid closure. Min cut and LG give **exactly the same pit**; this is the "maximum flow / pseudoflow" family in **419**, which is what modern software (e.g. pseudoflow in Whittle and MinePlan) uses.

The solver is highest-label push-relabel (Goldberg-Tarjan) with global relabelling and the gap heuristic, stopped after phase 1 (enough to read the cut). A test checks it against a second algorithm (Dinic) on random graphs.

---

## 6. Nested pit shells (revenue factors)

**Code:** `nestedShells()` in `src/core/pitShells.ts`

Following Whittle (**413** L3, Appendix C), the pit is solved for a range of revenue factors

$$RF = RF_{min},\ RF_{min} + \Delta RF,\ \dots,\ RF_{max}\quad(\text{default } 0.30 \dots 1.20,\ \text{step } 0.05)$$

using $v_b(RF) = RF\cdot\text{Revenue}_b - \text{Cost}_b$. Lower RF ⇒ only the best coal pays ⇒ a smaller pit.
The pits are nested (a smaller RF pit lies inside a larger one), so each solve starts from the blocks of the previous, larger shell, which makes later solves fast.
Identical consecutive pits are merged. Each block gets the index of the smallest shell that contains it.

**Pit by pit graph.** For every shell $S$ as the final pit, the app reports:

* undiscounted value $\sum_{b \in S} v_b(1)$,
* **best case**: mine shells one after another (each shell is its own pushback),
* **worst case**: mine the whole pit bench by bench (one pushback).

The real schedule falls between these two curves, as in Whittle and **413** Project Part 1.

**Design mode.** If you upload a designed pit shell, blocks below it are not modelled, the design pit is the outermost shell, and nested shells are still built inside it for phase design.

---

## 7. Phase (pushback) design

**Code:** `src/core/phases.ts`

Shell increments $0 \dots F$ (F = the shell at RF = 1, or the design pit) are grouped into $P$ consecutive phases.
There are $2^{F}$ possible groupings (the Milawa / pushback selection idea in **413**). The app enumerates groupings with

* $P_{min} \le P \le P_{max}$ phases,
* every phase except possibly the last $\ge$ minimum phase size (Mbcm), which plays the role of a minimum pushback width,

and keeps the grouping with the highest **specified-case NPV**:

$$NPV_{spec} = \sum_{\text{phases}}\ \sum_{\text{benches, top down}} \frac{V_{k}}{(1 + r)^{\,t_k + \Delta t_k/2}}\qquad
\Delta t_k = \max\!\left(\frac{BCM_k}{BCM_{max}},\ \frac{\text{Coal}_k}{\text{Coal target}}\right)$$

Each bench of a phase takes as long as its binding limit (fleet BCM or coal target), and its value is discounted to the middle of that time.
Aggregation to a (shell increment × bench) table makes each evaluation take microseconds.

### 7.1 Strip phases (for in-pit backfill)

Nested-shell phases deepen the whole pit together, so a column reaches the final floor only near the end of the mine and there is little room to backfill. **Strips mode** is the terrace / strip-mining layout (**419** strip mining): the final pit is cut across an advance direction $az$ into $N$ strips of equal BCM, using the plan position of each column

$$t_c = x_c \sin az + y_c \cos az$$

Phase $k$ = the slope closure of strips $1 \dots k$ minus phase $k-1$: every block of strip $k$ plus every in-pit block it needs above it through the precedence pattern (section 4.3). So each cumulative phase is a valid pit and each strip is mined to the floor before the advance moves on, opening void behind it. With direction "auto" the app tries 8 directions (every 45°) and keeps the one with the least waste that has no room (section 9.1), then the highest NPV.

---

## 8. Monthly schedule

**Code:** `src/core/schedule.ts`

### 8.1 Target formulation (413 L6)

The conventional open-pit scheduling MIP from **413** L6 is

$$\max \sum_t \sum_i \frac{v_i}{(1 + r)^t}\, x_{it}$$

subject to

$$\sum_t x_{it} \le 1\ \ (\text{reserve}),\qquad PC_{min} \le \sum_i O_i x_{it} \le PC_{max}\ \ (\text{plant}),\qquad MC_{min} \le \sum_i T_i x_{it} \le MC_{max}\ \ (\text{mining})$$

$$\sum_i (g_i - G_{max})\,O_i\,x_{it} \le 0,\quad \sum_i (g_i - G_{min})\,O_i\,x_{it} \ge 0\ \ (\text{blending}),\qquad x_{jt} \le \sum_{\tau \le t} x_{k\tau}\ \ (\text{slope})$$

Version 1 uses a fast **heuristic** that respects the same constraints at phase and bench level. A MILP solve (HiGHS in the browser) is on the roadmap and will use the heuristic as its starting solution.

### 8.2 Order of extraction

* Inside a phase: bench by bench from the top; inside a bench, blocks advance along the chosen azimuth.
* Between phases: phase $p$ may work bench $k$ only if every inner phase $q < p$ is at bench $k - \text{lag}$ or deeper (vertical lag between pushbacks, **413** Appendix C: cutbacks overlap but the inner one stays ahead).

### 8.3 Each month

Let $T_m$ = coal target / 12 (clean or ROM), $B_{max,m}$ = BCM max / 12.

1. **Coal first.** Mine from the innermost available phase, then the next, until mined + stockpiled coal reaches $T_m$, never exceeding $B_{max,m}$. Blocks can be split (fractions), so the target is met exactly when possible.
2. **Pre-strip.** Keep mining (outer phases first) until the month's BCM reaches the desired rate $B^*$.

The desired rate is reset at the start of each year by a **levelled stripping** look-ahead. Walking the remaining blocks in the order they will be mined, let $B(h)$ = BCM needed to expose $h$ years of coal:

$$B^* = \operatorname{clamp}\!\left(\max_{h} \frac{B(h)}{h},\ BCM_{min},\ BCM_{max}\right)$$

Moving at least this rate means coal never waits for stripping, and the stripping ratio stays steady instead of high-grading the first years (**419** strip-ratio discussion: overall, marginal and periodic SR).

### 8.4 Plant and ROM stockpile

All mined ROM joins a well-mixed stockpile pool. The plant feed is

$$\text{Feed} = \min\!\left(\frac{PC_{max}}{12},\ \text{Pool ROM},\ \text{ROM needed for } T_m\right),\qquad
\text{ROM needed} = T_m\cdot\frac{\text{Pool ROM}}{\text{Pool units}}$$

The rest stays on the stockpile. Reclaimed tonnes (feed − ROM mined this month, if positive) pay a rehandle cost. When mining ends, the stockpile is drained.

### 8.5 Blending

Group quality of the feed is the clean-weighted mean (2.4). Each year is checked against **target ± tolerance**:

$$|q_{g,t} - q_{target}| \le \text{tol}$$

Years outside the band are flagged. (In the MIP this is the pair of linear blending constraints above.)

### 8.6 Reported ratios (419)

$$SR_t = \frac{\text{waste BCM}_t}{\text{ROM t}_t}\qquad
SR_{BE} = \frac{\text{net value per t of coal}}{\text{waste cost per BCM}}$$

Example from **419**: $SR_{BE} = (75 \times 0.85 - 15)/10 = 4.875$. Years with $SR_t$ far above the break-even ratio are where margin disappears.

### 8.7 Yearly material limits

The yearly min / max (Settings, *Apply yearly material limits*) can count **total material** or **waste only**. Switched off, the coal target alone sets the rate and the stripping follows the levelled look-ahead (8.3).

---

## 9. Cash flow and NPV

**Code:** `src/core/economics.ts`

Per year $t$ (end-of-year convention):

$$\text{Revenue}_t = \text{Clean}_t \cdot P_{net}$$

$$\text{Margin}_t = \text{Revenue}_t - \text{Mining}_t - \text{Processing}_t - \text{Rehandle}_t - F\cdot a_t$$

$F$ is the fixed site cost per year (overheads, camp, admin, fleet ownership that does not scale with tonnes). $a_t = 1$ in years with mining or plant feed (BCM > 0 or ROM fed > 1 kt), else 0. Without it, a schedule that stretches the mine over more years would look free.

$$D = \frac{\text{Capex}_0}{\text{Life}}\ \ (\text{straight line})\qquad \text{Tax}_t = \tau\cdot\max(0,\ \text{Margin}_t - D - \text{Capex}_{sus,t})$$

$$CF_t = \text{Margin}_t - \text{Capex}_{sus,t} - \text{Tax}_t\qquad(\text{closure cost added to Capex in the last year})$$

$$NPV = -\text{Capex}_0 + \sum_{t=1}^{N} \frac{CF_t}{(1 + r)^t}$$

* **IRR**: the $r$ with $NPV(r) = 0$, found by bisection (null if the cash flow never changes sign).
* **Payback**: first time the cumulative cash flow becomes positive, interpolated within the year.
* Present-worth factor $(P/F, i, N) = (1 + i)^{-N}$ (**FACC300** formula sheet; **325** discounting, Dowd 1994).
* The discount rate is an input. **325** L8 shows how to set it: WACC with the cost of equity from CAPM, $R_i = R_f + \beta_i (R_m - R_f)$.

### 9.1 Waste dumping: ex-pit dumps and in-pit backfill

**Code:** `src/core/dump.ts`. Inputs: topo, dump toe outlines (closed polylines in a DXF), the final pit and the schedule. Works for any site.

**Ex-pit dump room.** Inside a toe outline the dump rises from the toe (topo at the outline) at the overall spoil face angle $\beta$ up to the crest elevation $z_{crest}$ (0 = highest point of the toe line):

$$z_{dump}(c) = \min\!\Big(z_{crest},\ \min_{b \in \text{toe}} \big[z_{topo}(b) + d(c, b)\tan\beta\big]\Big),\qquad
\text{Room} = \sum_c \max\big(0,\ z_{dump}(c) - z_{topo}(c)\big)\,\Delta^2\ \ [\text{LCM}]$$

The minimum over cones is computed with a two-pass chamfer distance transform (8 neighbours, steps $\Delta$ and $\sqrt2\Delta$). Cells inside the final pit are left out of the dump.

**In-pit void.** A column is open for backfill once every in-pit block in it is mined; its floor $z_{floor}$ is the bottom of its lowest block. At the end of year $y$, with $O_y$ = in-pit columns not yet mined out (the active pit), the backfill top is

$$z_{fill}(c) = \min\!\Big(z_{topo}(c) - \delta,\ z_{max},\ \min_{o \in O_y}\big[z_{floor}(o) + (d(c,o) - s)\tan\beta\big]\Big)$$

with standoff $s$ from the active pit, offset $\delta$ below the original topo and optional cap $z_{max}$. The spoil face therefore never stands over ground that is still to be mined. The open void is

$$V_y = \sum_{c\ \text{mined out by}\ y} \max\big(0,\ z_{fill}(c) - z_{floor}(c)\big)\,\Delta^2$$

**Yearly placement.** Waste LCM $W_y = \text{waste BCM}_y \times$ swell. Void opened by the end of year $y-1$ is usable in year $y$:

$$\text{In-pit}_y = \min\!\Big(W_y,\ V_{y-1} - \sum_{\tau<y}\text{In-pit}_\tau\Big),\qquad \text{Ex-pit}_y = \min\big(W_y - \text{In-pit}_y,\ \text{Room left}\big)$$

and the rest is reported as waste with no room. In-pit waste goes to the open void nearest to the year's mining first.

**Waste haul.** Each year, from the centroid $(x_s, y_s, z_s)$ of the waste mined that year to the centroid of where it is placed (in-pit fill that year, or the ex-pit dump volume at its current fill height):

$$EFH = f_{road}\sqrt{\Delta x^2 + \Delta y^2} + \frac{\max(0, \Delta z)}{h} E_{up} + \frac{\max(0, -\Delta z)}{h} E_{down}$$

$$\text{Haul cost}_y = \frac{c_{truck}}{1000}\left(\frac{\text{In-pit}_y}{s}\,EFH_{in} + \frac{\text{Ex-pit}_y + \text{No room}_y}{s}\,EFH_{ex}\right)$$

with road factor $f_{road}$, EFH per bench climbed / descended $E_{up}, E_{down}$, truck cost $c_{truck}$ in dollars per BCM per EFH km and swell $s$. The haul cost is added to the year's mining cost; waste blocks then pay only the base mining cost (the per-bench haul increment stays on coal). For the 3D view the in-pit waste fills columns in the order they were mined out.

---

## 10. Uncertainty: seam realizations and price

**Code:** `src/core/stochastic.ts`

The geology model is not exact. Instead of one "average" model, the app makes $N$ equally probable versions of it (realizations) and runs the **same** mining plan through each one.
This is the risk analysis of a conventional schedule in **413** (Dimitrakopoulos et al. 2002; Project Part 2, Risk Analysis Tool) and **425** Ch. 10 (simulations in mine planning).

### 10.1 Correlated random fields (425)

Errors are spatially correlated: if the HW is 3 m too high here, it is probably also too high 50 m away.
A unit-variance Gaussian field is made by the moving-average (convolution) method:

$$Y(\mathbf{x}) = \sqrt{1 - c_0}\;\frac{1}{\sqrt{n_K}}\sum_{\mathbf{u} \in K} \varepsilon(\mathbf{x} + \mathbf{u}) \;+\; \sqrt{c_0}\;\varepsilon'(\mathbf{x}),\qquad \varepsilon, \varepsilon' \sim N(0, 1)$$

$K$ is a disk of diameter = correlation range, $n_K$ its number of cells, $c_0$ a small nugget (5%).
The covariance of $Y$ is the area of overlap of two disks, which falls to zero at the range: the "circular" model, close to the spherical model used in the **425** variogram labs:

$$\gamma(h) = c_0 + (1 - c_0)\left[\tfrac32 \tfrac{h}{a} - \tfrac12 \left(\tfrac{h}{a}\right)^3\right],\ h \le a$$

These are **unconditional** fields: they perturb the uploaded model, they are not conditioned to drillholes. When drillhole data is available, sequential Gaussian simulation (**425** Ch. 6: normal-score transform → random path → simple kriging mean and variance → draw → back-transform) or LU simulation ($\mathbf{y} = \mathbf{L}\mathbf{w}$ with $\mathbf{C} = \mathbf{L}\mathbf{L}^T$) can replace this step without changing the rest of the app.

### 10.2 Perturbing each seam

For each seam and column, with fields $Z_c$ (shared by all seams), $Z_h, Z_t, Z_q$ (per seam), and correlation $\rho = 0.7$ between seam HW errors:

$$HW' = HW + \sigma_{HW}\left(\sqrt{\rho}\,Z_c + \sqrt{1 - \rho}\,Z_h\right)$$

$$T' = T\cdot\max\!\left(0,\ 1 + \sigma_T\,Z_t\right),\qquad FW' = HW' - T',\qquad HW' \le z_{topo}$$

$$q' = q\cdot\max\!\left(0.5,\ 1 + \sigma_q\,Z_q\right)$$

The shared term $Z_c$ moves seams together (structural error: the whole sequence is a bit higher or lower); the seam terms move them apart.

### 10.3 Price paths (325)

Optional mean-reverting price (**325** L5, commodity price simulation):

$$dx_t = \kappa(\theta - x_t)\,dt + \sigma\,x_t\,dz_t,\qquad dz = \varepsilon\sqrt{dt}$$

discretised yearly ($dt = 1$): $x_{t+1} = x_t + \kappa(\theta - x_t) + \sigma\,x_t\,\varepsilon_t$, with $\theta$ = base price.
$\kappa$ is the speed of return to the long-term mean (the **325** gold example used $\kappa = 0.55$, $\sigma = 0.115$). Geometric Brownian motion $\Delta S / S = \mu\Delta t + \sigma\varepsilon\sqrt{\Delta t}$ is the alternative without reversion.

### 10.4 Outputs

For each realization the fixed mining trace (block, fraction, month) is replayed with the new block contents: tonnes, quality, stockpile, cash flow and NPV are recomputed.
The app reports per year the 10th, 50th and 90th percentiles (P10, P50, P90), the probability of meeting the coal target, and the probability that blend quality is inside tolerance.

> **Flaw of averages** (**413** L1): NPV of the average model ≠ average NPV of the realizations. The base case usually sits above P50, because the plan was optimised for the base model.

### 10.5 From measuring risk to optimising under it

Section 10 **measures** the risk of one fixed plan. Section 11 **optimises** the plan under the same realizations.

---

## 11. Optimising under uncertainty (COSMO-style stochastic annealing)

**Code:** `src/core/stochasticOpt.ts` (Uncertainty tab → *Optimise under uncertainty*)

This follows the simultaneous stochastic optimisation of mining complexes taught in **413** L9-L11 and Project Parts 3-5 (COSMO, Goodfellow and Dimitrakopoulos 2016): the extraction sequence is **one** decision shared by all realizations; tonnes, stockpile, blend and cash flow are **scenario dependent**.

### 11.1 Panels (scheduling units)

A block-by-block annealing over $10^5$ blocks is too slow in a browser, so blocks are grouped:

$$\text{panel} = \text{phase} \times \text{bench} \times \text{plan tile of } \lceil \text{panel size}/\Delta x \rceil^2 \text{ columns}$$

Only blocks inside the largest nested shell (RF max) are used. Phases inside the RF = 1 pit keep their numbers; blocks between RF = 1 and RF max form an extra "expansion" phase that the optimiser may mine or leave.
Panel precedence comes from the block slope arcs (section 4.3): panel $a$ needs panel $u$ if any block of $a$ has an arc to a block of $u$. Slopes are therefore **hard** constraints:

$$y_u \le y_a\qquad\text{for every } a \text{ and every } u \in \text{needs}(a)$$

where $y_a \in \{1, \dots, Y\}$ is the mining year of panel $a$, or $Y + 1$ = not mined.

### 11.2 Objective

For each training realization $s = 1 \dots S$ and year $t$, panel totals (BCM, waste, ROM, clean, mining cost, clean per blend group, clean × quality) are summed over the panels with $y_a = t$. The year then goes through the same well-mixed ROM stockpile as section 8.4:

$$\text{pool}_{s,t} = \text{stock}_{s,t-1} + \text{mined}_{s,t},\qquad \text{feed}_{s,t} = \min\!\left(\text{cap},\ \text{ROM}^{pool}_{s,t},\ \text{ROM for target}\right)$$

$$CF_{s,t} = \text{Clean}^{fed}_{s,t}\,P^{net}_{s,t} - \text{Mining}_{s,t} - C_p\,\text{feed}_{s,t} - C_{rh}\,\text{reclaim}_{s,t} - F\,a_t$$

$$\max\ \frac{1}{S}\sum_{s=1}^{S}\left[\sum_{t=1}^{Y}\frac{CF_{s,t}}{(1+r)^{t}} \;-\; \sum_{t=1}^{Y}\frac{\text{Pen}_{s,t}}{(1+d_g)^{t-1}}\right] + \text{value of stock left at the end}$$

with soft-constraint penalties (**413** L10 two-stage SIP, L11 COSMO):

$$\text{Pen}_{s,t} = c_{coal}\,(T - \text{Coal}^{fed}_{s,t})^+ + c_{over}\,(B_{s,t} - B_{max})^+ + c_{under}\,(B_{min} - B_{s,t})^+ + \sum_{\text{blend}} c_{blend}\,\text{Clean}^{fed}_{g}\,\left(|q_{g} - q^*| - \text{tol}\right)^+$$

Default penalty costs, all multiplied by the **target priority** $\pi$ (0.5 relaxed, 1 normal, 3 strict) and with $P_{net}$ the base net price:

| Penalty | Default |
|---|---|
| $c_{coal}$, per t short of the target | $0.5\,\pi\,P_{net}$ |
| $c_{over}$, per BCM above the fleet maximum | $1.5\,\pi\,C_m$ |
| $c_{under}$, per BCM below the minimum (idle fleet) | $0.5\,\pi\,C_m$ |
| $c_{blend}$, per clean t per quality unit outside the band | $0.25\,\pi\,P_{net} / \max(0.1, \text{tol})$ |

Penalties are discounted **only** by the geological risk discount rate $d_g$, not by the financial rate: with $d_g = 10\%$ a shortfall in year 1 costs more than one in year 10, so the optimiser protects the early years, where the geology is best known and the money matters most (**413** L10, Ramazan and Dimitrakopoulos).
The mine life runs from year 1 to the last year with mining ($t \le t_{last}$); idle years inside the life pay $F$ and count as missing the BCM minimum, so the optimiser cannot "pause" the mine to push stripping out.

### 11.3 Simulated annealing (413 L11)

1. **Start** from the conventional plan: $y_a$ = year in which the last block of panel $a$ is finished, then pushed down so slopes hold.
2. **Move**: pick a random panel and shift it $\pm 1$ or $\pm 2$ years (5% of moves drop it from the plan; an unmined panel is tried in one of the last 3 years). When a panel moves earlier, every panel it needs that is later is pulled to the same year; when it moves later, every panel that needs it is pushed. This cascade keeps the move slope-feasible (moves over 400 panels are rejected).
3. **Accept** if the objective improves, else with probability $\exp(\Delta f / T)$ (Metropolis).
4. **Temperature**: $T_0$ is set so that the median worsening move is accepted with probability 0.1; $T$ falls geometrically to $10^{-3}$ of the median worsening over the run. COSMO uses the same idea (an acceptance probability instead of a raw temperature).
5. **Restart** from the best plan every 5% of the moves.
6. **Clean-up**: sparse tail years (< 50% of the BCM minimum) are folded into the last full year.

Each move only changes years $\ge t_0$, the earliest old or new year of the moved panels, so the stockpile state and value of earlier years are cached per realization and only the tail is recomputed (all years if the mine life changes). On the demo this is about 30 s for 150 000 moves and 20 realizations.

### 11.4 Three plans, fair comparison

| Plan | How it is made |
|---|---|
| Conventional | LG shells → phases → heuristic schedule (sections 5-8) |
| Deterministic SA | the same annealing on the base model only ($S = 1$) |
| Stochastic SA | the annealing on $S$ training realizations |

All three are then replayed (section 10.4) on $N$ **new** test realizations (a different random seed), so a plan is not scored on the scenarios it was tuned to. The app reports $E[NPV]$, P10/P50/P90, $P(\text{coal} \ge 98\%\ T)$ and $P(\text{blend in tolerance})$, and the value of the stochastic solution:

$$VSS = E[NPV]_{\text{stochastic SA}} - E[NPV]_{\text{deterministic SA}}$$

Comparing against the deterministic SA (not the conventional plan) isolates the value of using the realizations from the value of the better search method (**413** L10, $VSS = ESS - EVS$).

What COSMO does that this app does not (yet): destination and processing-stream decisions per block cluster, several pits and processors, multiple products with their own markets, and capital decisions. Coal has one destination (plant via stockpile), so extraction timing is the main decision here.

---

## 12. Flags the app raises

| Flag | Rule |
|---|---|
| Coal below target | Year (not the last) with coal < 98% of target |
| BCM below minimum | Year (not the last) with BCM < 98% of BCM min (not enough working faces) |
| Blend outside tolerance | $\lvert q - q_{target}\rvert > \text{tol}$ for a blend spec |
| Horizon too short | Final pit not mined out by the horizon |
| Ex-pit dumps full | First year with waste that fits neither in-pit nor in the ex-pit dumps |

---

## 13. Limits of version 1 (honest list)

* Phases are grouped nested shells; they are not yet smoothed to a minimum mining width in plan or checked for ramp access. Use the phase outlines as a guide for design in Hexagon.
* The conventional schedule is a heuristic and the stochastic schedule is simulated annealing: both are good plans, not proven optima (MILP planned).
* The stochastic optimiser works on panels, not single blocks, so it does not change the pit limit inside a panel.
* Haul cost is a per-bench proxy, not a haul road network.
* Uncertainty fields are unconditional (not tied to drillholes).
* Waste haul distances to the ex-pit dumps and in-pit are not costed yet; the in-pit / ex-pit split is a volume balance.

---

## 14. Course source index

| Step | Source |
|---|---|
| Column model, seam tonnage | 329 L8 (traditional estimation), 329 Assignment 4 (coal block-and-strip, GSC 88-21) |
| Block value | 413 Appendix C (Whittle block value), 413 L3 |
| Slopes, bench geometry | 419 geometric considerations, 330 slope stability, site FW rule |
| Arc chaining | 413 Appendix C (Whittle 1988) |
| Max closure / LG | 413 L3 + Appendix C (Lerchs-Grossmann 1965), 419 (maximum flow, pseudoflow), Picard 1976 |
| Nested shells, pit-by-pit | 413 L3, 413 Project Part 1 (Whittle) |
| Pushbacks | 413 L8 (pushback design), Appendix C (cutbacks) |
| Scheduling MIP | 413 L6 (conventional OP scheduling) |
| Stripping ratios | 419 strip mining, production rates |
| Blending | 413 L6-L7, 419 bed blending |
| NPV, IRR, tax | 325 L8, FACC300 LN 1-8 and formula sheet |
| Price simulation | 325 L5 (GBM, mean reversion) |
| Random fields, SGS, LU | 425 Ch. 3, 5, 6; Labs 1-11 |
| Risk of a schedule | 413 L1-L2, Project Part 2; 425 Ch. 10 |
| Stochastic optimisation | 413 L6-L11 (SIP, geological risk discount, VSS), 413 Project Parts 3-5 (COSMO) |
| Simulated annealing, COSMO | 413 L11; Goodfellow and Dimitrakopoulos 2016 (Applied Soft Computing) |
| Fixed site cost | 325 L8 (fixed vs variable costs), FACC300 |
