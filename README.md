# Coal Strategic Planner

Browser-based strategic (long-range) planning for open-pit coal in steeply dipping seams.

The app is being rebuilt **one checked step at a time** (the earlier all-in-one version is kept on the `archive/v1-full` branch).

**Step 1: ultimate pit limit.** From seam solid DXFs (one per seam), a topography DXF and the design pit shell, it:

1. builds a column model that keeps every seam's hanging wall (HW) and footwall (FW), including repeated seams;
2. cuts it into blocks (settable plan size x bench height) and values every block (revenue, selling, processing, mining, EFH haul);
3. applies wall slopes: highwall angle from bench face angle and safety bench; footwall angle = min(local bedding dip, limit) where the beds dip;
4. finds the pit limit by maximum closure (min cut; same pit as Lerchs-Grossmann);
5. compares it with the design pit shell (BCM, coal, ROM, clean, strip ratio, value), in a cross-section where any block can be clicked to see its calculation, and in 3D;
6. checks the solver on a small 2D section against the Lerchs-Grossmann dynamic programme (Check example tab).

**Step 2 (now): nested pit shells.** One LG pit per revenue factor (price x RF, same costs), solved nested; pit-by-pit table and charts with the best case (shell by shell) and worst case (bench by bench) discounted value on a plant-capacity clock; shells in plan and section.

Everything runs in the browser. Every formula and its course source are in [docs/methodology.md](docs/methodology.md) (also the Methodology tab in the app).

## Run

```
npm install
npm run dev      # http://localhost:5173 (load a site model .json.gz on the Data tab)
npm test         # unit tests (min cut vs Dinic, 2D DP = max closure, block value, EFH, slopes, DXF)
npm run build
```

`npx tsx scripts/lg.ts site-model.json.gz site-inputs.json [--key=value ...]` runs the pit limit in Node and prints the comparison.

## Data

Default inputs are generic placeholders, not site values. Site models and site inputs are kept outside the repo; a site build embeds them encrypted behind a password.
