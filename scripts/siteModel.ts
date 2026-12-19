/**
 * Build a compact site model from Hexagon DXFs (run locally; the output holds site data and must NOT be committed).
 *   npx tsx scripts/siteModel.ts --name "Site" --cell 25 --out model.json.gz --pit pit.dxf [--topo topo.dxf] [--dump dump.dxf ...] seam1.dxf seam2.dxf ...
 * --dump (repeatable): ex-pit dump toe outlines, closed POLYLINE / LWPOLYLINE, one dump per outline.
 * Optional: --password PW --enc out.enc.txt writes an AES-GCM encrypted copy for embedding in a private build.
 * Seam names come from the file name (anything before the first '-' is a prefix and dropped, e.g. "ab12cd34-20210.dxf" -> "20210").
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { filePairs } from './dxfStream';
import { gzipSync } from 'zlib';
import { parseDxf, parseDxfPairs, type DxfFile } from '../src/core/dxf';
import { gridFor, intervalsFromSolid, surfaceFrom } from '../src/core/importer';
import { dumpsFromDxf, encryptBytes, packSeam, packSurface, type SiteModel } from '../src/core/siteModel';

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const name = opt('--name') ?? 'Site';
const cell = Number(opt('--cell') ?? 25);
const out = opt('--out') ?? 'site-model.json.gz';
const pitPath = opt('--pit');
const topoPath = opt('--topo');
const password = opt('--password');
const encPath = opt('--enc');
const dumpPaths: string[] = [];
for (let d = opt('--dump'); d; d = opt('--dump')) dumpPaths.push(d);
const cacheDir = opt('--cache'); // per-seam results keyed by name + file size + cell, so adding seams is incremental
const seamPaths = args.filter((p) => p !== pitPath && p !== topoPath && !dumpPaths.includes(p));

const read = (p: string): DxfFile => (statSync(p).size > 200e6 ? parseDxfPairs(filePairs(p)) : parseDxf(readFileSync(p, 'latin1')));
const seamName = (p: string) => p.split('/').pop()!.replace(/\.dxf$/i, '').replace(/^[0-9a-f]{8}-/, '');

const t0 = Date.now();
const pit = pitPath ? read(pitPath) : undefined;
const topo = topoPath ? read(topoPath) : undefined;
const bbox = (topo ?? pit)?.bbox;
if (!bbox) throw new Error('Need --topo or --pit to set the grid extent.');
const grid = gridFor([bbox], cell);
console.log(`grid ${grid.nx} x ${grid.ny} at ${cell} m`);
const model: SiteModel = {
  v: 1,
  name,
  grid,
  topo: topo ? packSurface(surfaceFrom(grid, topo)) : null,
  pitShell: pit ? packSurface(surfaceFrom(grid, pit, false)) : null,
  seams: [],
  dumps: dumpPaths.flatMap((p) => dumpsFromDxf(read(p), p.split('/').pop()!.replace(/\.dxf$/i, '').replace(/^[0-9a-f]{8}-/, ''))),
};
for (const d of model.dumps!) console.log(`dump ${d.name}: ${d.x.length} vertices`);
const seen = new Set<string>();
for (const p of seamPaths) {
  const n = seamName(p);
  if (seen.has(n)) continue;
  seen.add(n);
  const t = Date.now();
  const key = cacheDir ? `${cacheDir}/v2-${n}-${statSync(p).size}-${cell}-${grid.x0}-${grid.y0}-${grid.nx}x${grid.ny}.json` : '';
  if (key && existsSync(key)) {
    model.seams.push(JSON.parse(readFileSync(key, 'utf8')));
    continue;
  }
  const iv = intervalsFromSolid(grid, read(p));
  const cols = iv.filter((l) => l.length).length;
  const packed = packSeam(n, iv);
  model.seams.push(packed);
  if (key) {
    mkdirSync(cacheDir!, { recursive: true });
    writeFileSync(key, JSON.stringify(packed));
  }
  console.log(`seam ${n}: ${cols} columns (${Date.now() - t} ms)`);
}
model.seams.sort((a, b) => Number(a.name) - Number(b.name) || a.name.localeCompare(b.name));
const gz = gzipSync(Buffer.from(JSON.stringify(model)));
writeFileSync(out, gz);
console.log(`wrote ${out}: ${(gz.length / 1e6).toFixed(2)} MB, ${model.seams.length} seams, topo ${model.topo ? 'yes' : 'NO'}, ${(Date.now() - t0) / 1000} s`);
if (password && encPath) {
  writeFileSync(encPath, await encryptBytes(new Uint8Array(gz), password));
  console.log(`wrote encrypted ${encPath}`);
}
