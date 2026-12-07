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
```

The order (pit limit → pushbacks → schedule) is the conventional "sequential" approach taught in **413** L3-L6 and used by Whittle.
Step 10 measures the risk of that plan, as in the Risk Analysis Tool exercise of **413** Project Part 2.

---

## 1. Inputs and the column model

**Code:** `src/core/dxf.ts`, `src/core/importer.ts`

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

A block is one column × one bench slab. Benches are aligned so that a bench toe sits on the haul reference elevation:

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

---

## 9. Cash flow and NPV

**Code:** `src/core/economics.ts`

Per year $t$ (end-of-year convention):

$$\text{Revenue}_t = \text{Clean}_t \cdot P_{net}$$

$$\text{Margin}_t = \text{Revenue}_t - \text{Mining}_t - \text{Processing}_t - \text{Rehandle}_t$$

$$D = \frac{\text{Capex}_0}{\text{Life}}\ \ (\text{straight line})\qquad \text{Tax}_t = \tau\cdot\max(0,\ \text{Margin}_t - D - \text{Capex}_{sus,t})$$

$$CF_t = \text{Margin}_t - \text{Capex}_{sus,t} - \text{Tax}_t\qquad(\text{closure cost added to Capex in the last year})$$

$$NPV = -\text{Capex}_0 + \sum_{t=1}^{N} \frac{CF_t}{(1 + r)^t}$$

* **IRR**: the $r$ with $NPV(r) = 0$, found by bisection (null if the cash flow never changes sign).
* **Payback**: first time the cumulative cash flow becomes positive, interpolated within the year.
* Present-worth factor $(P/F, i, N) = (1 + i)^{-N}$ (**FACC300** formula sheet; **325** discounting, Dowd 1994).
* The discount rate is an input. **325** L8 shows how to set it: WACC with the cost of equity from CAPM, $R_i = R_f + \beta_i (R_m - R_f)$.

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

### 10.5 Next step: stochastic optimisation (413 L6-L11)

Today the app **measures** risk of one plan. The **413** two-stage stochastic integer program (Ramazan and Dimitrakopoulos) **optimises** under it:

$$\max \sum_t \sum_i E\{NPV_i^t\}\,b_i^t \;-\; \sum_t \sum_s \frac{1}{|S|}\left(c_u^t\,d_{su}^t + c_l^t\,d_{sl}^t\right),\qquad c^t = \frac{c^0}{(1 + d_g)^t}$$

$d_{su}, d_{sl}$ are deviations above and below targets in realization $s$, penalised with costs that fall over time with the geological risk discount rate $d_g$ (risk is pushed to later years when more data will be available).
The value of the stochastic solution $VSS = ESS - EVS \ge 0$ shows what that is worth. This is planned for v3.

---

## 11. Flags the app raises

| Flag | Rule |
|---|---|
| Coal below target | Year (not the last) with coal < 98% of target |
| BCM below minimum | Year (not the last) with BCM < 98% of BCM min (not enough working faces) |
| Blend outside tolerance | $\lvert q - q_{target}\rvert > \text{tol}$ for a blend spec |
| Horizon too short | Final pit not mined out by the horizon |

---

## 12. Limits of version 1 (honest list)

* Phases are grouped nested shells; they are not yet smoothed to a minimum mining width in plan or checked for ramp access. Use the phase outlines as a guide for design in Hexagon.
* The schedule is a heuristic, not a proven optimum (MILP planned).
* Haul cost is a per-bench proxy, not a haul road network.
* Uncertainty fields are unconditional (not tied to drillholes).
* In-pit dumping is not modelled yet (planned: void volume available by year, swell, spoil angle, in-pit vs ex-pit cost).

---

## 13. Course source index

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
| Stochastic optimisation | 413 L6-L11 (SIP, geological risk discount, VSS) |
