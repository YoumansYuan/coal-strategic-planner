/**
 * Minimal DXF reader for Hexagon / MinePlan exports of topo, pit shells and seam solids:
 * 3DFACE, POLYLINE/VERTEX (polyface meshes and 3D polylines), LWPOLYLINE, POINT and LINE.
 * Read as triangles plus loose points, grouped by layer.
 */
export interface Tri { ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number }
export interface DxfLayer { name: string; tris: Tri[]; points: { x: number; y: number; z: number }[]; /** ordered vertices of each POLYLINE / LWPOLYLINE (outlines such as a dump toe line) */ lines: { x: number; y: number; z: number }[][] }
export interface DxfFile {
  layers: Map<string, DxfLayer>;
  entityCounts: Record<string, number>;
  bbox: { xmin: number; xmax: number; ymin: number; ymax: number; zmin: number; zmax: number };
}

function* pairs(text: string): Generator<{ code: number; value: string }> {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (Number.isFinite(code)) yield { code, value: lines[i + 1].trim() };
  }
}

export function parseDxf(text: string): DxfFile {
  return parseDxfPairs(pairs(text));
}

/** Same as parseDxf, from a stream of (code, value) pairs (Node reads files larger than a JS string this way). */
export function parseDxfPairs(src: Iterable<{ code: number; value: string }>): DxfFile {
  const layers = new Map<string, DxfLayer>();
  const entityCounts: Record<string, number> = {};
  const bbox = { xmin: Infinity, xmax: -Infinity, ymin: Infinity, ymax: -Infinity, zmin: Infinity, zmax: -Infinity };
  const getLayer = (name: string) => {
    let l = layers.get(name);
    if (!l) layers.set(name, (l = { name, tris: [], points: [], lines: [] }));
    return l;
  };
  const touch = (x: number, y: number, z: number) => {
    bbox.xmin = Math.min(bbox.xmin, x); bbox.xmax = Math.max(bbox.xmax, x);
    bbox.ymin = Math.min(bbox.ymin, y); bbox.ymax = Math.max(bbox.ymax, y);
    bbox.zmin = Math.min(bbox.zmin, z); bbox.zmax = Math.max(bbox.zmax, z);
  };
  type V = { x: number; y: number; z: number; faces: number[] };
  let inEntities = false;
  let type = '';
  let layer = '0';
  let v: Record<number, number[]> = {};
  let poly: V[] = [];
  let inPoly = false;
  let vertex: V | null = null;

  const tri = (L: DxfLayer, a: V | { x: number; y: number; z: number }, b: typeof a, c: typeof a) => {
    L.tris.push({ ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, cx: c.x, cy: c.y, cz: c.z });
    touch(a.x, a.y, a.z); touch(b.x, b.y, b.z); touch(c.x, c.y, c.z);
  };
  const flushEntity = () => {
    if (!type) return;
    entityCounts[type] = (entityCounts[type] ?? 0) + 1;
    const L = getLayer(layer);
    if (type === '3DFACE') {
      const P = [0, 1, 2, 3].map((q) => ({ x: v[10 + q]?.[0], y: v[20 + q]?.[0], z: v[30 + q]?.[0] ?? 0 }));
      if (P.slice(0, 3).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
        tri(L, P[0], P[1], P[2]);
        const d = P[3];
        if (Number.isFinite(d.x) && (d.x !== P[2].x || d.y !== P[2].y || d.z !== P[2].z)) tri(L, P[0], P[2], d);
      }
    } else if (type === 'POINT' || type === 'LINE' || type === 'LWPOLYLINE') {
      const xs = v[10] ?? [], ys = v[20] ?? [], zs = v[30] ?? [];
      const flat = v[38]?.[0] ?? 0;
      const line: { x: number; y: number; z: number }[] = [];
      for (let q = 0; q < xs.length; q++) {
        const z = zs[q] ?? flat;
        if (!Number.isFinite(ys[q])) continue;
        touch(xs[q], ys[q], z);
        L.points.push({ x: xs[q], y: ys[q], z });
        line.push({ x: xs[q], y: ys[q], z });
      }
      if (type === 'LWPOLYLINE' && line.length > 1) L.lines.push(line);
      if (type === 'LINE' && Number.isFinite(v[11]?.[0])) {
        const p = { x: v[11][0], y: v[21][0], z: v[31]?.[0] ?? 0 };
        touch(p.x, p.y, p.z);
        L.points.push(p);
        if (line.length) L.lines.push([line[0], p]);
      }
    }
    type = '';
    v = {};
  };
  const pushVertex = () => {
    if (vertex && Number.isFinite(vertex.x)) poly.push(vertex);
    vertex = null;
  };
  const flushPoly = () => {
    inPoly = false;
    const L = getLayer(layer);
    const verts = poly.filter((p) => p.faces.length < 3);
    for (const f of poly.filter((p) => p.faces.length >= 3)) {
      const vs = f.faces.map((q) => verts[Math.abs(q) - 1]).filter(Boolean);
      for (let q = 2; q < vs.length; q++) tri(L, vs[0], vs[q - 1], vs[q]);
    }
    if (poly.every((p) => p.faces.length === 0)) {
      for (const p of verts) {
        touch(p.x, p.y, p.z);
        L.points.push({ x: p.x, y: p.y, z: p.z });
      }
      // a vertex at exactly (0, 0) is an export artefact, not part of the outline
      const line = verts.filter((p) => p.x !== 0 || p.y !== 0).map((p) => ({ x: p.x, y: p.y, z: p.z }));
      if (line.length > 1) L.lines.push(line);
    }
    entityCounts.POLYLINE = (entityCounts.POLYLINE ?? 0) + 1;
    poly = [];
  };

  for (const { code, value } of src) {
    if (code === 0) {
      if (inPoly) {
        if (value === 'VERTEX') {
          pushVertex();
          vertex = { x: NaN, y: NaN, z: 0, faces: [] };
          continue;
        }
        pushVertex();
        flushPoly();
        if (value === 'SEQEND') continue;
      }
      flushEntity();
      if (value === 'ENDSEC') { inEntities = false; continue; }
      if (!inEntities) continue;
      if (value === 'POLYLINE') { inPoly = true; poly = []; continue; }
      type = value;
      continue;
    }
    if (code === 2 && !inEntities && value === 'ENTITIES') { inEntities = true; continue; }
    if (!inEntities) continue;
    if (code === 8) { layer = value; continue; }
    const num = Number(value);
    if (inPoly) {
      if (vertex) {
        if (code === 10) vertex.x = num;
        else if (code === 20) vertex.y = num;
        else if (code === 30) vertex.z = num;
        else if (code >= 71 && code <= 74 && num !== 0) vertex.faces.push(num);
      }
      continue;
    }
    if (Number.isFinite(num)) (v[code] = v[code] ?? []).push(num);
  }
  if (inPoly) { pushVertex(); flushPoly(); }
  flushEntity();
  return { layers, entityCounts, bbox };
}
