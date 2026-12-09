# Handoff notes: coal-strategic-planner

Youmans's strategic coal pit planner (private repo, started 2026-12-07). Read README.md and docs/methodology.md first.

## Rules
- Never commit company data: no DXFs from site, no FRO mine standard numbers, no real prices/costs. Defaults in `src/core/settings.ts` stay generic placeholders.
- Use HW/FW (hanging wall / footwall), not roof/floor.
- Keep docs/methodology.md in sync with the code: every formula the code uses is written there with its course source. The in-app Methodology tab renders that file.
- English UI, desktop only.
- User collects feedback items and says "改" when to apply them all.

## Real site data (private)
- `scripts/siteModel.ts` turns Hexagon DXFs into a compact site model (.json.gz, ~1 MB for 33 seams vs 2 GB of DXF). `scripts/embedSite.ts` encrypts it (AES-GCM, PBKDF2) into a private single-file build with a password screen (`src/ui/Root.tsx`). Both outputs hold site data: keep them outside the repo.
- Data tab: SeamViewer (each seam on/off, opacity, solo; pit shell, topo), "Load site model" button.

## Layout
- `src/core/` pure TS engine (no DOM): demo, dxf, importer, blockModel, precedence, maxflow (push-relabel min cut), pitShells, phases, content, schedule, economics, stochastic (risk of a fixed plan), stochasticOpt (COSMO-style SA over panels, incremental evaluation), pipeline.
- `src/worker.ts` runs the pipeline off the UI thread. `src/ui/` React + three.js + Chart.js.
- Tests: `npm test`. Demo run in Node: `npx tsx scripts/run.ts` (~15 s, mostly the 19 pit-shell solves).

## Roadmap
LG is only the start point and reference; the stochastic SA is the main optimiser. Next: MILP schedule (HiGHS WASM) seeded by the heuristic; phase smoothing to minimum mining width; in-pit dump volume by year; conditional simulation from drillholes; two-stage SIP.
