# Coal Strategic Planner

Browser-based strategic (long-range) planning for open-pit coal in steeply dipping seams.

From a topography DXF, seam solid DXFs (one per seam) and an optional pit shell, it:

1. builds a column model that keeps every seam's hanging wall (HW) and footwall (FW), including repeated seams;
2. finds the pit limit by maximum closure (same answer as Lerchs-Grossmann), with the footwall wall angle = min(seam dip, cap);
3. builds nested shells by revenue factor and groups them into phases (pushbacks);
4. schedules month by month to a coal target, a BCM range and a plant capacity, with a ROM stockpile and blend targets;
5. reports cash flow, NPV, IRR and payback;
6. replays the plan on N perturbed seam models (and optional mean-reverting price paths) for P10 / P50 / P90.

Everything runs in the browser. DXF files and settings never leave the computer.
The full method, every formula and its course source are in [docs/methodology.md](docs/methodology.md) (also the Methodology tab in the app).

## Run

```
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests (max-flow vs Dinic, DXF round trip, slopes, NPV/IRR)
npm run build
```

`scripts/run.ts` runs the whole pipeline on the synthetic demo in Node (`npx tsx scripts/run.ts`).

## Data

The demo deposit is synthetic. Default settings are generic placeholders, not site values.
Keep site parameters in an exported settings file on your own computer (Settings → Export / Import).
