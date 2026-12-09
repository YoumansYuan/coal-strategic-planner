# Handoff notes: coal-strategic-planner

Youmans's strategic coal pit planner (PUBLIC repo since 2026-12-09, started 2026-12-07). Site: https://youmansyuan.github.io/coal-strategic-planner/ (encrypted, password screen). Read README.md and docs/methodology.md first.

## Rules
- Exception (user decision 2026-12-09): `pages/index.html` is the password-encrypted site build and is committed on purpose; `.github/workflows/pages.yml` deploys it to GitHub Pages. Update it with the republish recipe below. Raw site data (DXFs, unencrypted .json.gz) still never goes in the repo.
- Never commit company data: no DXFs from site, no FRO mine standard numbers, no real prices/costs. Defaults in `src/core/settings.ts` stay generic placeholders.
- Use HW/FW (hanging wall / footwall), not roof/floor.
- Keep docs/methodology.md in sync with the code: every formula the code uses is written there with its course source. The in-app Methodology tab renders that file.
- English UI, desktop only.
- User collects feedback items and says "改" when to apply them all.

## Real site data (private)
- `scripts/siteModel.ts` turns Hexagon DXFs into a compact site model (.json.gz, ~1 MB for 33 seams vs 2 GB of DXF). `scripts/embedSite.ts` encrypts it (AES-GCM, PBKDF2) into a private single-file build with a password screen (`src/ui/Root.tsx`). Both outputs hold site data: keep them outside the repo.
- Generic site recipe (any pit / seams / topo / dump DXFs; outputs stay in /mnt/project-files/coal-model/):
  1. `node --max-old-space-size=7000 node_modules/.bin/tsx scripts/siteModel.ts --name NAME --cell 25 --cache DIR --out site-model.json.gz --topo TOPO.dxf --pit PIT.dxf --dump DUMP.dxf SEAM*.dxf` (keep the dump DXF out of the seam list)
  2. `scripts/siteMesh.ts` for display meshes (see its header)
  3. `npx tsx scripts/site.ts site-model.json.gz site-settings.json [--stoch] [--key=value ...]` runs the full pipeline in Node and prints yearly results + waste plan
  4. `npx vite build -c vite.single.config.ts && npx tsx scripts/embedSite.ts site-model.json.gz PW body.html site-mesh.json.gz site-settings.json` (settings preset is encrypted inside the model), wrap in <!DOCTYPE html>, publish.
- Site settings preset: `site-settings.json` (Partial<Settings>, private). The app stores edits per site in localStorage (`csp.settings.v1.site.<name>`); "Reset to site preset" in Settings.
- Data tab: SeamViewer (each seam on/off, opacity, solo; pit shell, topo), "Load site model" button.

## Layout
- `src/core/` pure TS engine (no DOM): demo, dxf, importer, blockModel, precedence, maxflow (push-relabel min cut), pitShells, phases, content, schedule, economics, stochastic (risk of a fixed plan), stochasticOpt (COSMO-style SA over panels, incremental evaluation), pipeline.
- `src/worker.ts` runs the pipeline off the UI thread. `src/ui/` React + three.js + Chart.js.
- Tests: `npm test`. Demo run in Node: `npx tsx scripts/run.ts` (~15 s, mostly the 19 pit-shell solves).

## Waste dumping
Off by default (`wasteModule` false, user 2026-12-09: focus on mine planning). `src/core/dump.ts`: ex-pit dump room from toe outlines (cone from toe at spoil face angle, chamfer distance), in-pit void by year (columns mined out to the final floor, face kept a standoff from the active pit), yearly placement in-pit first then ex-pit. `stripPhases` in phases.ts = strips across an advance direction (phaseMode 'strips', auto tries 8 directions) so void opens early. Waste haul is costed each year by EFH (centroid of the year's waste to nearest open void or to the dump at its fill height).

## Roadmap
LG is only the start point and reference; the stochastic SA is the main optimiser. Next: MILP schedule (HiGHS WASM) seeded by the heuristic; phase smoothing to minimum mining width; in-pit dump volume by year; conditional simulation from drillholes; two-stage SIP.
