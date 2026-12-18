import type { PitLimit } from './limit';
import type { Deposit, DumpArea, Grid, Inputs, Seam } from './types';
import type { DxfFile } from './dxf';

/**
 * Compact site model: the result of reading the DXFs once (grid, surfaces, per-seam FW/HW intervals per column).
 * A few MB instead of GBs of DXF, so a real site loads in the browser in seconds.
 * Site data never goes into the repo: the file is made locally (scripts/siteModel.ts) and loaded or embedded encrypted.
 */
export interface SiteModel {
  v: 1;
  name: string;
  grid: Grid;
  topo: string | null; // elevations (see zPack), NaN = no data
  pitShell: string | null;
  seams: { name: string; cols: string; n: string; z: string }[]; // base64 Int32 column ids, Uint8 interval count, Float32 [fw, hw]...
  /** Optional site settings preset, added only to the private encrypted build (never committed). */
  settings?: Partial<Inputs>;
  /** ex-pit dump toe outlines */
  dumps?: DumpArea[];
  /** Optional default pit limit boundary, added only to the private encrypted build (never committed). */
  limit?: PitLimit;
  /** Optional display meshes in the same file (one-file site: model + meshes). */
  display?: SiteMeshes;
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

export function b64(bytes: Uint8Array): string {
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
/**
 * Elevations are stored to 0.1 m as 16-bit integers around an offset: "q:<offset>:<base64 Int16>", -32768 = no data
 * (half the size of 32-bit floats; +/- 0.05 m is far below anything the planner resolves). Older files hold base64
 * Float32 and are still read.
 */
const zPack = (a: ArrayLike<number>): string => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i])) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); }
  if (!Number.isFinite(lo)) lo = hi = 0;
  const off = Math.round((lo + hi) / 2);
  if (hi - lo > 6500) return f32(a);
  const q = new Int16Array(a.length);
  for (let i = 0; i < a.length; i++) q[i] = Number.isNaN(a[i]) ? -32768 : Math.round((a[i] - off) * 10);
  return `q:${off}:${b64(new Uint8Array(q.buffer))}`;
};
export const f32Of = (s: string): Float32Array => {
  if (!s.startsWith('q:')) return new Float32Array(unb64(s).buffer);
  const k = s.indexOf(':', 2);
  const off = Number(s.slice(2, k));
  const q = new Int16Array(unb64(s.slice(k + 1)).buffer);
  const out = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) out[i] = q[i] === -32768 ? NaN : off + q[i] / 10;
  return out;
};

export function packSurface(s: Float64Array | null): string | null {
  return s ? zPack(s) : null;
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
  return { name, cols: b64(new Uint8Array(Int32Array.from(cols).buffer)), n: b64(Uint8Array.from(n)), z: zPack(z) };
}

/** Shared, frozen interval list of the columns a seam does not cross (most of them): saves millions of empty arrays. */
export const NO_INTERVALS: number[] = Object.freeze([]) as unknown as number[];

export function unpackSeam(g: Grid, s: SiteModel['seams'][number]): number[][] {
  const cols = new Int32Array(unb64(s.cols).buffer);
  const n = unb64(s.n);
  const z = f32Of(s.z);
  const out: number[][] = new Array(g.nx * g.ny).fill(NO_INTERVALS);
  let k = 0;
  cols.forEach((c, i) => {
    const l = out[c] === NO_INTERVALS ? (out[c] = []) : out[c];
    for (let q = 0; q < 2 * n[i]; q++) l.push(z[k++]);
  });
  return out;
}

/** Build a Deposit from a site model. Seam intervals are clipped to the topo. */
export function depositFromSite(m: SiteModel, unpacked?: number[][][]): Deposit {
  const g = m.grid;
  if (!m.topo) throw new Error('This site model has no topography yet. Add a topo DXF to the site model.');
  const topo = Float64Array.from(f32Of(m.topo));
  const pitShell = m.pitShell ? Float64Array.from(f32Of(m.pitShell)) : undefined;
  const seams: Seam[] = m.seams.map((s, i) => {
    const src = unpacked?.[i] ?? unpackSeam(g, s);
    const iv: number[][] = new Array(src.length).fill(NO_INTERVALS);
    for (let c = 0; c < src.length; c++) {
      const l = src[c];
      if (!l.length) continue;
      const out: number[] = [];
      for (let q = 0; q + 1 < l.length; q += 2) {
        const hw = Math.min(l[q + 1], topo[c]);
        if (hw > l[q]) out.push(l[q], hw);
      }
      if (out.length) iv[c] = out;
    }
    return { name: s.name, color: seamColor(i), intervals: iv };
  });
  return { name: m.name, grid: g, topo, pitShell, seams };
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
  v: string | Uint8Array; // meshopt vertex buffer (base64 in .json.gz files, bytes in the binary pack), stride 8 (uint16 x, y, z, pad)
  i: string | Uint8Array; // meshopt index buffer (uint32)
}
export interface SiteMeshes {
  v: 1;
  box: { x0: number; y0: number; z0: number; sx: number; sy: number; sz: number };
  meshes: SiteMesh[];
}

/**
 * Binary pack of display meshes for the site build (no base64 inside, so gzip works on the raw meshopt bytes):
 * "CSPM" | uint32 header length | header JSON {box, meshes: [{name, kind, vcount, icount, vLen, iLen}]} | buffers.
 */
export function packMeshes(m: SiteMeshes): Uint8Array {
  const bytes = (x: string | Uint8Array) => (typeof x === 'string' ? unb64(x) : x);
  const bufs: Uint8Array[] = [];
  const meta = m.meshes.map((x) => {
    const v = bytes(x.v), i = bytes(x.i);
    bufs.push(v, i);
    return { name: x.name, kind: x.kind, vcount: x.vcount, icount: x.icount, vLen: v.length, iLen: i.length };
  });
  const head = new TextEncoder().encode(JSON.stringify({ v: m.v, box: m.box, meshes: meta }));
  const total = 8 + head.length + bufs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  out.set([67, 83, 80, 77], 0);
  new DataView(out.buffer).setUint32(4, head.length, true);
  out.set(head, 8);
  let p = 8 + head.length;
  for (const b of bufs) { out.set(b, p); p += b.length; }
  return out;
}

export function unpackMeshes(b: Uint8Array): SiteMeshes {
  if (!(b[0] === 67 && b[1] === 83 && b[2] === 80 && b[3] === 77)) return JSON.parse(new TextDecoder().decode(b)) as SiteMeshes;
  const n = new DataView(b.buffer, b.byteOffset).getUint32(4, true);
  const h = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + n)));
  let p = 8 + n;
  const meshes: SiteMesh[] = h.meshes.map((x: { name: string; kind: SiteMesh['kind']; vcount: number; icount: number; vLen: number; iLen: number }) => {
    const v = b.slice(p, p + x.vLen); p += x.vLen;
    const i = b.slice(p, p + x.iLen); p += x.iLen;
    return { name: x.name, kind: x.kind, vcount: x.vcount, icount: x.icount, v, i };
  });
  return { v: 1, box: h.box, meshes };
}
