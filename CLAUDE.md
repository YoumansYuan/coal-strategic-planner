# Handoff notes: coal-strategic-planner

Youmans's strategic coal pit planner (PUBLIC repo since 2026-12-09, started 2026-12-07). Site: https://youmansyuan.github.io/coal-strategic-planner/ (encrypted, password screen). Read README.md and docs/methodology.md first.

## Rules
- Exception (user decision 2026-12-09): `pages/index.html` is the password-encrypted site build and is committed on purpose; `.github/workflows/pages.yml` deploys it to GitHub Pages. Update it with the republish recipe below. Raw site data (DXFs, unencrypted .json.gz) still never goes in the repo.
- Never commit company data: no DXFs from site, no FRO mine standard numbers, no real prices/costs. Defaults in `src/core/inputs.ts` stay generic placeholders (site values only in the private site-inputs.json).
- Use HW/FW (hanging wall / footwall), not roof/floor.
- Keep docs/methodology.md in sync with the code: every formula the code uses is written there with its course source. The in-app Methodology tab renders that file.
- Methodology format (user, 2026-12-10) = the match-factor-calculator "Method & sources" layout: parts, numbered sections, numbered equation cards with where tables, [n] citations, search. The markdown dialect (`# Part`, `## Section {#id}`, `:::eq Title [@ref]`, `{{eq:Title}}`, `{{sec:id}}`, `:::refs`) is documented at the top of `src/ui/methodDoc.ts`; `tests/method.test.ts` fails on any KaTeX error, unknown reference or broken cross-reference.
- English UI, desktop only.
- User collects feedback items and says "改" when to apply them all.

## Rebuild (user decision 2026-12-09)
The app is rebuilt one feature at a time, inputs discussed with the user before coding. Old full version (phases, schedule, stochastic SA, waste dumps) is on branch `archive/v1-full`; reuse code from there when a step needs it.
Step 1 (done 2026-12-09) = LG pit limit only, with optional pit limit boundary DXF (closed polyline, stored per site in localStorage `csp.limit.<name>`); tabs Data / Inputs / Pit limit (LG) / Check example / Methodology.

## Real site data (private)
- `scripts/siteModel.ts` turns Hexagon DXFs into a compact site model (.json.gz). `scripts/embedSite.ts` encrypts it (AES-GCM, PBKDF2) with the site inputs preset into a single-file build with a password screen (`src/ui/Root.tsx`). Both outputs hold site data: keep them outside the repo (except the encrypted `pages/index.html`).
- Private files in /mnt/project-files/coal-model/: site-model.json.gz (20 m columns since 2026-12-09, 3.4 MB, user wants blocks 20-50 m in 5 m steps; copies site-model-25m.json.gz, site-model-12.5m.json.gz), site-mesh.json.gz, site-inputs.json (Partial<Inputs>, the site preset). Rebuild from the raw DXFs: 47 seams in /mnt/project-files/*.dxf, 30 more in uploads/hearth (no names: match by file size to the cache file names `<seam>-<bytes>-25-...` in coal-model/cache, symlink as <seam>.dxf); takes ~5 min (use --cache in /tmp, cell 20).
- Page size (2026-12-09, user wants it small): elevations stored to 0.1 m as Int16 (`zPack`, `scripts/requantize.ts`), display meshes built with `--seamErr 2 --surfErr 3 --maxSeamTris 12000 --maxSurfTris 150000` and embedded as a binary pack (`packMeshes`). Page ~10 MB (model 2.6, mesh 4.9, app 2.7). Further options offered: data as separate files (no base64), pre-rendered KaTeX, no duplicate worker bundle.
- Run in Node: `node --max-old-space-size=7000 node_modules/.bin/tsx scripts/lg.ts site-model.json.gz site-inputs.json [--blockSize=50 ...]`.
- Republish: `npx vite build -c vite.single.config.ts && npx tsx scripts/embedSite.ts site-model.json.gz PW /tmp/site-build/body.html site-mesh.json.gz site-inputs.json pit-limit.dxf` (the last arg embeds the default pit limit boundary; a browser that removed or replaced it keeps its own choice in localStorage, "null" = removed), prepend `<!DOCTYPE html>`, write to `pages/index.html` (commit, Pages deploys) and publish the same file to the private artifact.
- The app keeps input edits per site in localStorage (`csp.inputs.v2.site.<name>`); "Reset to site preset" on the Inputs tab.

## Layout
- `src/core/`: dxf, importer, grid, siteModel (site model pack/unpack, encryption), types, inputs (defaults + field help), blocks (regrid, block model, block value, EFH), slopes (HW angle, local dip, FW rule, minimal-arc patterns, forbidden blocks), maxflow (push-relabel min cut, CSR closure, Dinic for tests), lg (run, stats, sections, time estimate), example (2D LG DP vs max closure).
- `src/worker.ts` runs LG and keeps the result to answer section / block queries. `src/ui/`: App, InputsPanel, PitPanel (KPI table, plan map, section canvas, block breakdown, 3D), ExamplePanel, SeamViewer, Methodology.
- Real model at 25 m blocks (2.26M): about 60-90 s; 20 m (3.5M) ~3-4 min; 12.5 m (9M) too big for a browser (Node only). Time grows with blocks^1.8.

Step 2 (2026-12-09) = nested pit shells by revenue factor (`src/core/shells.ts`, tab "Pit shells (RF)"): RF min/max/step, discount rate, plant capacity (Mt clean/yr) inputs; divide-and-conquer nested solve (`solvePit` with `within` / `fixed`); best / worst case NPV on the clean coal clock. Node: `scripts/lg.ts ... --shells [--limit=pit-limit.dxf]`. Private boundary copy: /mnt/project-files/coal-model/pit-limit.dxf.

Step 3 (2026-12-15) = geological uncertainty (`src/core/stochastic.ts`, tab "Uncertainty"): unconditional Gaussian fields (FFT circulant embedding, spherical variogram, anisotropic along strike) for a HW shift per column (shared by all seams) and a thickness error per seam; σ grows linearly with depth below topo (holes collared on topo). Stage A values the LG / design pits and every shell on each realisation (P10/P50/P90), Stage B = LG on the expected block value, Stage C (optional) = LG per realisation (pit floor range, chance a column is mined). Every σ / range is an ASSUMPTION (HW presets Low 0.5→3, Mid 1→6, High 2→12 m agreed with the user; thickness 5→25% from GSC 88-21 read as 2σ; ranges 400/200 m) until geology gives numbers. Node: `/tmp`-style script calling `runUncertainty(runLg(...), runShells(...), inp, mapN)`.

Review fixes (2026-12-15): slope pattern depth default 30 benches (pit converged from 30; 12 left it ~2% too big; Inputs tab shows cone coverage 60 benches up, red < 98.5%); optional `oxDepth` (oxidised coal depth below topo, default 0); highwall slope inputs renamed "Highwall ..." (HW/FW = seam contacts only); GSC 88-21 ±10/20/50% is a whole-resource check (Uncertainty tab card), not a local σ.

Bench design (2026-12-15, `src/core/autoDesign.ts`, user asked): after each LG run the worker draws a 5 m pit surface from the LG pit: floor = FW of the LG column's floor seam (interpolated), walls by a Dijkstra slope rule (same angles as LG; only dug cells constrain; stays inside the pit limit DXF via a downward cone from outside cells, user 2026-12-15), highwall cells remapped to faces + berms, footwall cells stay smooth (blast footwall). Tallied per 5 m cell with interpolated seams/topo and the blocks' linear value parts; table also shows "LG pit, same tally" (like for like). ~2 s surface + ~4 s tally in Node. 3D: camera headlight added (undersides were dark).

Wall types (user decision 2026-12-15): `floorMaxDip` = pit floor max dip (label only); `fwMaxAngle` = blast footwall max dip (site value only in the private preset): beds dipping fwMinAngle..fwMaxAngle get a blast footwall (FW = dip) in LG and bench design; steeper beds get the benched highwall (no cap any more; undercut between fwMaxAngle and the highwall IRA flagged for geotech). Bench design names seam-FW cells floor / trench floor (steeper than floorMaxDip, within a bench of the local pit bottom) / blast footwall / benched highwall (benches along the FW); areas + bottom-bench clean coal shown under the pit table.

FW arc clipping (2026-12-15, user): a blast footwall column keeps a slope arc only if its plan path crosses no column with a steeper wall (`clipFwArcs` in slopes.ts); otherwise the flat FW angle was projected as a plane up to 30 benches past steepening beds and forbade wedges of good blocks inside the design shell.

## Next steps (to agree with the user one at a time)
Phases (pushbacks from the shells, min mining width), then the yearly schedule; uncertainty last. Open input questions: plant yield (asked the plant), geotech check of the "FW rule from dip" threshold, real pit exits / waste dump elevations.
