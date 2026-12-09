// Re-pack a site model's elevations to 0.1 m (16-bit) without re-reading the DXFs:
//   npx tsx scripts/requantize.ts in.json.gz out.json.gz
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { f32Of, packSeam, packSurface, unpackSeam, type SiteModel } from '../src/core/siteModel';

const [inp, out] = process.argv.slice(2);
const m = JSON.parse(gunzipSync(readFileSync(inp)).toString()) as SiteModel;
const surf = (s: string | null) => (s ? packSurface(Float64Array.from(f32Of(s))) : null);
const q: SiteModel = { ...m, topo: surf(m.topo), pitShell: surf(m.pitShell), seams: m.seams.map((s) => packSeam(s.name, unpackSeam(m.grid, s))) };
const gz = gzipSync(JSON.stringify(q), { level: 9 });
writeFileSync(out, gz);
console.log(`${inp}: ${(readFileSync(inp).length / 1e6).toFixed(2)} MB -> ${out}: ${(gz.length / 1e6).toFixed(2)} MB`);
