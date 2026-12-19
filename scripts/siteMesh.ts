/**
 * High-detail display meshes from Hexagon DXFs (site data: keep the output outside the repo).
 * Each DXF triangle soup is welded, simplified with meshoptimizer to an absolute error (in metres),
 * quantised to 16 bits per axis over the site box and compressed with the meshopt codecs.
 *   npx tsx scripts/siteMesh.ts --out mesh.json.gz --box topo.dxf [--cache dir] [--seamErr 0.25] [--surfErr 1.5]
 *       --topo topo.dxf --pit pit.dxf seam1.dxf seam2.dxf ...
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { gzipSync } from 'zlib';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { parseDxf, parseDxfPairs } from '../src/core/dxf';
import { filePairs } from './dxfStream';
import { intervalsFromSolid, trisOf } from '../src/core/importer';
import type { SiteMesh, SiteMeshes } from '../src/core/siteModel';

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const out = opt('--out') ?? 'site-mesh.json.gz';
const cacheDir = opt('--cache');
const seamErr = Number(opt('--seamErr') ?? 0.5);
const surfErr = Number(opt('--surfErr') ?? 1.5);
const maxSeamTris = Number(opt('--maxSeamTris') ?? 25000);
const maxSurfTris = Number(opt('--maxSurfTris') ?? 300000);
const seamCell = Number(opt('--seamCell') ?? 5); // seams: HW surface sampled on this grid, then simplified
const topoPath = opt('--topo');
const pitPath = opt('--pit');
const boxPath = opt('--box') ?? topoPath ?? pitPath;
const seamPaths = args.filter((p) => p !== topoPath && p !== pitPath);
if (!boxPath) throw new Error('Need --box, --topo or --pit');

await MeshoptSimplifier.ready;
await MeshoptEncoder.ready;

const read = (p: string) => (statSync(p).size > 200e6 ? parseDxfPairs(filePairs(p)) : parseDxf(readFileSync(p, 'latin1')));
const b = read(boxPath).bbox;
// a little margin so seams that poke past the box still quantise
const pad = 200;
const box = { x0: b.xmin - pad, y0: b.ymin - pad, z0: b.zmin - pad, sx: b.xmax - b.xmin + 2 * pad, sy: b.ymax - b.ymin + 2 * pad, sz: b.zmax - b.zmin + 2 * pad };
const q = (v: number, o: number, s: number) => Math.max(0, Math.min(65535, Math.round(((v - o) / s) * 65535)));

function build(path: string, name: string, kind: SiteMesh['kind'], err: number, maxTris: number): SiteMesh {
  const tris = trisOf(read(path));
  // weld identical vertices (DXF faces repeat them)
  const map = new Map<string, number>();
  const pos: number[] = [];
  const idx: number[] = [];
  const vid = (x: number, y: number, z: number) => {
    const k = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    let v = map.get(k);
    if (v === undefined) {
      v = pos.length / 3;
      map.set(k, v);
      pos.push(x - box.x0, y - box.y0, z - box.z0); // local metres keep float32 precise
    }
    return v;
  };
  // Hexagon exports repeat each face 3 or 6 times: keep one copy, or the simplifier sees every edge as non-manifold
  const seenF = new Set<string>();
  for (const t of tris) {
    const a = vid(t.ax, t.ay, t.az), c = vid(t.bx, t.by, t.bz), d = vid(t.cx, t.cy, t.cz);
    if (a === c || c === d || a === d) continue;
    const s = a < c ? (c < d ? `${a},${c},${d}` : a < d ? `${a},${d},${c}` : `${d},${a},${c}`) : a < d ? `${c},${a},${d}` : c < d ? `${c},${d},${a}` : `${d},${c},${a}`;
    if (seenF.has(s)) continue;
    seenF.add(s);
    idx.push(a, c, d);
  }
  const P = Float32Array.from(pos);
  let I = Uint32Array.from(idx);
  const before = tris.length;
  const unique = I.length / 3;
  if (unique > 64) {
    I = MeshoptSimplifier.simplify(I, P, 3, Math.min(I.length, maxTris * 3), err, ['ErrorAbsolute', 'Permissive'])[0];
    // Hexagon solids have many T-junctions that block edge collapse; fall back to vertex clustering for the cap
    if (I.length / 3 > maxTris) I = MeshoptSimplifier.simplifySloppy(I, P, 3, null, maxTris * 3, 1)[0];
  }
  // compact the used vertices, quantise to 16 bits (stride 8 bytes for the codec)
  const remap = new Int32Array(P.length / 3).fill(-1);
  let n = 0;
  const I2 = new Uint32Array(I.length);
  for (let k = 0; k < I.length; k++) {
    if (remap[I[k]] < 0) remap[I[k]] = n++;
    I2[k] = remap[I[k]];
  }
  const V = new Uint16Array(n * 4);
  for (let v = 0; v < remap.length; v++) {
    const r = remap[v];
    if (r < 0) continue;
    V[r * 4] = q(P[v * 3] + box.x0, box.x0, box.sx);
    V[r * 4 + 1] = q(P[v * 3 + 1] + box.y0, box.y0, box.sy);
    V[r * 4 + 2] = q(P[v * 3 + 2] + box.z0, box.z0, box.sz);
  }
  const vb = MeshoptEncoder.encodeVertexBuffer(new Uint8Array(V.buffer), n, 8);
  const ib = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(I2.buffer), I2.length, 4);
  console.log(`${kind} ${name}: ${before} faces, ${unique} unique -> ${I2.length / 3} triangles, ${((vb.length + ib.length) / 1024).toFixed(0)} KB`);
  return { name, kind, vcount: n, icount: I2.length, v: Buffer.from(vb).toString('base64'), i: Buffer.from(ib).toString('base64') };
}

/**
 * Seam display surface: the HW of each repeated interval, sampled by vertical rays on a fine grid (clean manifold
 * surfaces simplify well; the raw Hexagon solids are full of T-junctions and repeated faces). Cells whose corners
 * differ by more than maxStep are not joined, so thrust repeats and faulted edges stay separate.
 */
function buildSeam(path: string, name: string, err: number, maxTris: number): SiteMesh {
  const f = read(path);
  // clip to the site box: a few exports carry stray vertices far away
  const b = { xmin: Math.max(f.bbox.xmin, box.x0), xmax: Math.min(f.bbox.xmax, box.x0 + box.sx), ymin: Math.max(f.bbox.ymin, box.y0), ymax: Math.min(f.bbox.ymax, box.y0 + box.sy) };
  if (f.bbox.xmin < box.x0 || f.bbox.xmax > box.x0 + box.sx || f.bbox.ymin < box.y0 || f.bbox.ymax > box.y0 + box.sy)
    console.log(`  ${name}: extent ${f.bbox.xmin.toFixed(0)}-${f.bbox.xmax.toFixed(0)} E, ${f.bbox.ymin.toFixed(0)}-${f.bbox.ymax.toFixed(0)} N goes past the topo box; clipped`);
  const dx = seamCell;
  const g = { x0: Math.floor(b.xmin / dx) * dx, y0: Math.floor(b.ymin / dx) * dx, dx, nx: 0, ny: 0 };
  g.nx = Math.ceil((b.xmax - g.x0) / dx) + 1;
  g.ny = Math.ceil((b.ymax - g.y0) / dx) + 1;
  const iv = intervalsFromSolid(g, f);
  const maxStep = Math.max(15, dx * 4);
  const pos: number[] = [];
  const idx: number[] = [];
  let levels = 0;
  for (const l of iv) levels = Math.max(levels, l.length / 2);
  for (let k = 0; k < Math.min(levels, 4); k++) {
    const vid = new Int32Array(g.nx * g.ny).fill(-1);
    const z = (c: number) => iv[c][2 * k + 1] ?? NaN;
    const v = (c: number) => {
      if (vid[c] < 0) {
        const i = c % g.nx, j = (c - i) / g.nx;
        vid[c] = pos.length / 3;
        pos.push(g.x0 + (i + 0.5) * dx - box.x0, g.y0 + (j + 0.5) * dx - box.y0, z(c) - box.z0);
      }
      return vid[c];
    };
    for (let j = 0; j < g.ny - 1; j++)
      for (let i = 0; i < g.nx - 1; i++) {
        const a = j * g.nx + i, bb = a + 1, c = a + g.nx, d = c + 1;
        const za = z(a), zb = z(bb), zc = z(c), zd = z(d);
        const ok = (p: number, q: number, r: number) => !Number.isNaN(p) && !Number.isNaN(q) && !Number.isNaN(r) && Math.max(p, q, r) - Math.min(p, q, r) < maxStep;
        if (ok(za, zb, zc)) idx.push(v(a), v(bb), v(c));
        if (ok(zb, zd, zc)) idx.push(v(bb), v(d), v(c));
      }
  }
  const P = Float32Array.from(pos);
  let I = Uint32Array.from(idx);
  const before = I.length / 3;
  for (let e = err; I.length / 3 > maxTris && e < 64; e *= 2) I = MeshoptSimplifier.simplify(I, P, 3, maxTris * 3, e, ['ErrorAbsolute'])[0];
  if (I.length / 3 > maxTris) I = MeshoptSimplifier.simplify(Uint32Array.from(idx), P, 3, maxTris * 3, 1e9, ['ErrorAbsolute'])[0];
  return pack(P, I, name, 'seam', `${before} grid triangles`);
}

function pack(P: Float32Array, I: Uint32Array, name: string, kind: SiteMesh['kind'], note: string): SiteMesh {
  const remap = new Int32Array(P.length / 3).fill(-1);
  let n = 0;
  const I2 = new Uint32Array(I.length);
  for (let k = 0; k < I.length; k++) {
    if (remap[I[k]] < 0) remap[I[k]] = n++;
    I2[k] = remap[I[k]];
  }
  const V = new Uint16Array(n * 4);
  for (let v = 0; v < remap.length; v++) {
    const r = remap[v];
    if (r < 0) continue;
    V[r * 4] = q(P[v * 3] + box.x0, box.x0, box.sx);
    V[r * 4 + 1] = q(P[v * 3 + 1] + box.y0, box.y0, box.sy);
    V[r * 4 + 2] = q(P[v * 3 + 2] + box.z0, box.z0, box.sz);
  }
  const vb = MeshoptEncoder.encodeVertexBuffer(new Uint8Array(V.buffer), n, 8);
  const ib = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(I2.buffer), I2.length, 4);
  console.log(`${kind} ${name}: ${note} -> ${I2.length / 3} triangles, ${((vb.length + ib.length) / 1024).toFixed(0)} KB`);
  return { name, kind, vcount: n, icount: I2.length, v: Buffer.from(vb).toString('base64'), i: Buffer.from(ib).toString('base64') };
}

function cached(path: string, name: string, kind: SiteMesh['kind'], err: number, maxTris: number): SiteMesh {
  const key = cacheDir ? `${cacheDir}/${kind}-${kind === 'seam' ? `hw${seamCell}-` : ''}${name}-${statSync(path).size}-${err}-${maxTris}-${Math.round(box.x0)}-${Math.round(box.y0)}.json` : '';
  if (key && existsSync(key)) return JSON.parse(readFileSync(key, 'utf8'));
  const m = kind === 'seam' ? buildSeam(path, name, err, maxTris) : build(path, name, kind, err, maxTris);
  if (key) {
    mkdirSync(cacheDir!, { recursive: true });
    writeFileSync(key, JSON.stringify(m));
  }
  return m;
}

const seamName = (p: string) => p.split('/').pop()!.replace(/\.dxf$/i, '').replace(/^[0-9a-f]{8}-/, '');
const meshes: SiteMesh[] = [];
if (topoPath) meshes.push(cached(topoPath, 'Topography', 'topo', surfErr, maxSurfTris));
if (pitPath) meshes.push(cached(pitPath, 'Pit shell', 'pit', surfErr, maxSurfTris));
const seen = new Set<string>();
for (const p of seamPaths) {
  const n = seamName(p);
  if (seen.has(n)) continue;
  seen.add(n);
  meshes.push(cached(p, n, 'seam', seamErr, maxSeamTris));
}
meshes.sort((a, c) => (a.kind === c.kind ? Number(a.name) - Number(c.name) : a.kind === 'seam' ? 1 : -1));
const bundle: SiteMeshes = { v: 1, box, meshes };
const gz = gzipSync(Buffer.from(JSON.stringify(bundle)));
writeFileSync(out, gz);
const tri = (k: SiteMesh['kind']) => meshes.filter((m) => m.kind === k).reduce((a, m) => a + m.icount / 3, 0);
console.log(`wrote ${out}: ${(gz.length / 1e6).toFixed(2)} MB; seams ${tri('seam').toLocaleString()} tris, topo ${tri('topo').toLocaleString()}, pit ${tri('pit').toLocaleString()}`);
