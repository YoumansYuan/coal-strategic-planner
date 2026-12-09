import type { Settings } from './types';
import type { Deposit, DumpArea, Grid, Seam } from './types';
import type { DxfFile } from './dxf';
import { fitDip } from './grid';

/**
 * Compact site model: the result of reading the DXFs once (grid, surfaces, per-seam FW/HW intervals per column).
 * A few MB instead of GBs of DXF, so a real site loads in the browser in seconds.
 * Site data never goes into the repo: the file is made locally (scripts/siteModel.ts) and loaded or embedded encrypted.
 */
export interface SiteModel {
  v: 1;
  name: string;
  grid: Grid;
  topo: string | null; // base64 Float32, NaN = no data
  pitShell: string | null;
  seams: { name: string; cols: string; n: string; z: string }[]; // base64 Int32 column ids, Uint8 interval count, Float32 [fw, hw]...
  /** Optional site settings preset, added only to the private encrypted build (never committed). */
  settings?: Partial<Settings>;
  /** ex-pit dump toe outlines */
  dumps?: DumpArea[];
}

/** Dump toe outlines from a DXF: every polyline with 3+ vertices, treated as closed. */
export function dumpsFromDxf(f: DxfFile, name: string): DumpArea[] {
  const lines = [...f.layers.values()].flatMap((l) => l.lines).filter((l) => l.length >= 3);
  return lines.map((l, i) => ({
    name: lines.length > 1 ? `${name} ${i + 1}` : name,
    x: l.map((p) => Math.round(p.x * 100) / 100),
    y: l.map((p) => Math.round(p.y * 100) / 100),
    z: l.map((p) => Math.round(p.z * 100) / 100),
  }));
}

export interface SeamProps {
  name: string;
  density: number;
  yield: number;
  group: string;
  quality: Record<string, number>;
}

/** Distinct colours for many seams: golden-angle hue steps, alternating lightness. */
export function seamColor(i: number): string {
  const h = (i * 137.508) % 360;
  const l = i % 2 ? 0.42 : 0.55;
  const sat = 0.65;
  const a = sat * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * v).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const f32 = (a: ArrayLike<number>) => b64(new Uint8Array(Float32Array.from(a).buffer));
const f32Of = (s: string) => new Float32Array(unb64(s).buffer);

export function packSurface(s: Float64Array | null): string | null {
  return s ? f32(s) : null;
}

export function packSeam(name: string, intervals: number[][]): SiteModel['seams'][number] {
  const cols: number[] = [];
  const n: number[] = [];
  const z: number[] = [];
  intervals.forEach((l, c) => {
    if (!l.length) return;
    cols.push(c);
    n.push(Math.min(255, l.length / 2));
    for (let q = 0; q < Math.min(510, l.length); q++) z.push(l[q]);
  });
  return { name, cols: b64(new Uint8Array(Int32Array.from(cols).buffer)), n: b64(Uint8Array.from(n)), z: f32(z) };
}

export function unpackSeam(g: Grid, s: SiteModel['seams'][number]): number[][] {
  const cols = new Int32Array(unb64(s.cols).buffer);
  const n = unb64(s.n);
  const z = f32Of(s.z);
  const out: number[][] = Array.from({ length: g.nx * g.ny }, () => []);
  let k = 0;
  cols.forEach((c, i) => {
    const l = out[c];
    for (let q = 0; q < 2 * n[i]; q++) l.push(z[k++]);
  });
  return out;
}

export function defaultSeamProps(name: string, qualityNames: string[]): SeamProps {
  return { name, density: 1.45, yield: 0.65, group: 'HCC', quality: Object.fromEntries(qualityNames.map((q) => [q, 0])) };
}

/** Build a Deposit from a site model. Seams are clipped to topo; seam dip is fitted to the HW of the largest seam. */
export function depositFromSite(m: SiteModel, props: SeamProps[], qualityNames: string[]): { deposit: Deposit; dip: number; dipAzimuth: number } {
  const g = m.grid;
  if (!m.topo) throw new Error('This site model has no topography yet. Add a topo DXF to the site model.');
  const topo = Float64Array.from(f32Of(m.topo));
  const pitShell = m.pitShell ? Float64Array.from(f32Of(m.pitShell)) : undefined;
  const byName = new Map(props.map((p) => [p.name, p]));
  const seams: Seam[] = m.seams.map((s, i) => {
    const p = byName.get(s.name) ?? defaultSeamProps(s.name, qualityNames);
    const iv = unpackSeam(g, s).map((l, c) => {
      const out: number[] = [];
      for (let q = 0; q + 1 < l.length; q += 2) {
        const hw = Math.min(l[q + 1], topo[c]);
        if (hw > l[q]) out.push(l[q], hw);
      }
      return out;
    });
    return { name: s.name, density: p.density, yield: p.yield, group: p.group, quality: p.quality, color: seamColor(i), intervals: iv };
  });
  const main = seams.reduce((a, s) => (count(s) > count(a) ? s : a), seams[0]);
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  main?.intervals.forEach((l, c) => {
    if (!l.length || c % 7) return;
    const i = c % g.nx;
    xs.push(g.x0 + (i + 0.5) * g.dx);
    ys.push(g.y0 + ((c - i) / g.nx + 0.5) * g.dx);
    zs.push(l[l.length - 1]);
  });
  const { dip, azimuth } = fitDip(xs, ys, zs);
  return { deposit: { name: m.name, grid: g, topo, pitShell, seams, qualityNames, dumps: m.dumps }, dip, dipAzimuth: azimuth };
}

function count(s: Seam) {
  let n = 0;
  for (const l of s.intervals) if (l.length) n++;
  return n;
}

// --- password encryption (AES-GCM, key from PBKDF2-SHA256). Works in browsers and Node 20+. ---
const ITER = 600_000;

async function keyFor(password: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: ITER, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** bytes -> base64 of salt(16) | iv(12) | ciphertext */
export async function encryptBytes(data: Uint8Array, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, await keyFor(password, salt), data as BufferSource));
  const out = new Uint8Array(28 + ct.length);
  out.set(salt, 0);
  out.set(iv, 16);
  out.set(ct, 28);
  return b64(out);
}

export async function decryptBytes(blob: string, password: string): Promise<Uint8Array> {
  const all = unb64(blob);
  const key = await keyFor(password, all.subarray(0, 16));
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(16, 28) as BufferSource }, key, all.subarray(28) as BufferSource));
  } catch {
    throw new Error('Wrong password.');
  }
}

/** High-detail display meshes (simplified original DXF triangles), quantised to 16 bits over `box`, meshopt-encoded. */
export interface SiteMesh {
  name: string;
  kind: 'seam' | 'topo' | 'pit';
  vcount: number;
  icount: number;
  v: string; // base64 meshopt vertex buffer, stride 8 (uint16 x, y, z, pad)
  i: string; // base64 meshopt index buffer (uint32)
}
export interface SiteMeshes {
  v: 1;
  box: { x0: number; y0: number; z0: number; sx: number; sy: number; sz: number };
  meshes: SiteMesh[];
}
