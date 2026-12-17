import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { MeshoptDecoder } from 'meshoptimizer';
import type { DumpArea, Grid } from '../core/types';
import type { SiteMeshes } from '../core/siteModel';

export interface ViewSeam {
  name: string;
  color: string;
  intervals: number[][]; // per column [fw, hw, fw, hw, ...]
}

interface Layer { on: boolean; opacity: number }
/** Easting / northing readout. Off in the private site build: the label is blurred and the real values never reach the page text. */
const SHOW_COORDS = false;
type Tool = 'inspect' | 'measure';
interface Pick { e: number; n: number; z: number; what: string }

const unb64 = (s: string) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** Elevation colour ramp (low blue -> green -> yellow -> red high), as in drone-survey viewers. */
function ramp(t: number, c: THREE.Color) {
  const stops = [[0.16, 0.33, 0.62], [0.2, 0.62, 0.55], [0.55, 0.75, 0.35], [0.95, 0.82, 0.3], [0.85, 0.42, 0.22], [0.7, 0.2, 0.2]];
  const x = Math.max(0, Math.min(0.9999, t)) * (stops.length - 1);
  const i = Math.floor(x);
  const f = x - i;
  c.setRGB(stops[i][0] + (stops[i + 1][0] - stops[i][0]) * f, stops[i][1] + (stops[i + 1][1] - stops[i][1]) * f, stops[i][2] + (stops[i + 1][2] - stops[i][2]) * f);
}

/**
 * 3D site viewer with map-style navigation (left drag pan, right drag orbit, wheel zooms to the cursor, double-click
 * sets the pivot), compass, view presets, elevation colours, click readout of easting / northing / elevation and a
 * distance tool. Seams come from the simplified original triangle meshes when available, else from the column model.
 */
/** A block-shaped surface that changes often (e.g. the pit at the end of each year): flat tops per column, vertical faces
 *  between columns. Geometry is built once per grid; later updates only move the tops and recolour (no rebuild). */
export interface SeqSurface {
  grid: Grid;
  /** 1 = column drawn */
  mask: Uint8Array;
  /** top elevation per column (m) */
  z: Float32Array;
  /** colour per column, r g b in 0..1 */
  rgb: Float32Array;
  /** wall top at the edge of the drawn area (m), usually the topo */
  edge: Float32Array;
  label: string;
  sub?: string;
}

export function SeamViewer({ grid: g, seams, pitShell, topo, meshes, dumps, lgPit, autoPit, seq, seamsOn = true, pitOn = true }: {
  grid: Grid; seams: ViewSeam[]; pitShell?: ArrayLike<number>; topo?: ArrayLike<number>; meshes?: SiteMeshes; dumps?: DumpArea[];
  /** LG pit surface (pit floor where mined, topo elsewhere) on its own grid (the run's block size) */
  lgPit?: { grid: Grid; z: ArrayLike<number> };
  /** bench design surface (NaN = not dug) and its cell type (1 floor, 2 highwall, 3 footwall) */
  autoPit?: { grid: Grid; z: Float32Array; kind: Uint8Array };
  seq?: SeqSurface;
  /** start with the seam / design shell layers on */
  seamsOn?: boolean; pitOn?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{
    seams: THREE.Mesh[][]; pit?: THREE.Mesh; topo?: THREE.Mesh; lg?: THREE.Mesh; bench?: THREE.Mesh; root: THREE.Group; render: () => void;
    ex0: number; ny0: number; seqMesh?: THREE.Mesh; seqGrid?: Grid; seqMask?: Uint8Array; seqFaces?: Int32Array;
    view: (k: string) => void; setAuto: (on: boolean) => void; clearMeasure: () => void;
  } | null>(null);
  const [layers, setLayers] = useState<Layer[]>(() => seams.map(() => ({ on: seamsOn, opacity: 0.9 })));
  const [pitL, setPitL] = useState<Layer>({ on: pitOn && !!(pitShell || meshes), opacity: 0.35 });
  const [seqL, setSeqL] = useState<Layer>({ on: true, opacity: 1 });
  const [topoL, setTopoL] = useState<Layer>({ on: !!(topo || meshes), opacity: 0.45 });
  const [lgL, setLgL] = useState<Layer>({ on: !autoPit, opacity: 0.6 });
  const [benchL, setBenchL] = useState<Layer>({ on: true, opacity: 1 });
  useEffect(() => { if (autoPit) setLgL((l) => ({ ...l, on: false })); }, [autoPit]);
  const [filter, setFilter] = useState('');
  const [exag, setExag] = useState(1);
  const [tool, setTool] = useState<Tool>('inspect');
  const [auto, setAuto] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const [measure, setMeasure] = useState<Pick[]>([]);
  const [heading, setHeading] = useState(0);
  const [ready, setReady] = useState(false);
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const exagRef = useRef(exag);
  exagRef.current = exag;
  useEffect(() => setLayers(seams.map(() => ({ on: seamsOn, opacity: 0.9 }))), [seams]); // eslint-disable-line react-hooks/exhaustive-deps
  const columns = useMemo(() => seams.map((s) => s.intervals.reduce((a, l) => a + (l.length ? 1 : 0), 0)), [seams]);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, stencil: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.setClearColor(0x1d2126);
    el.prepend(renderer.domElement);
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    scene.add(root);
    // Sky / ground light plus a sun from the north-west for relief, and a headlight that moves with the camera so the
    // side facing the viewer is always lit (from below too: the sun alone leaves undersides almost black).
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9a948a, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.3);
    sun.position.set(-0.6, 1, 0.5);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(45, el.clientWidth / el.clientHeight, 2, 200000);
    const head = new THREE.DirectionalLight(0xffffff, 1.1);
    head.position.set(0.2, 0.3, 1);
    head.target.position.set(0, 0, -1);
    camera.add(head, head.target);
    scene.add(camera);
    const controls = new MapControls(camera, renderer.domElement);
    controls.zoomToCursor = true;
    controls.maxPolarAngle = Math.PI; // allow looking from below
    controls.screenSpacePanning = false;
    controls.autoRotateSpeed = 1.2;

    // local frame: X = east - ex0, Y = elevation, Z = -(north - ny0)
    const ex0 = meshes ? meshes.box.x0 : g.x0;
    const ny0 = meshes ? meshes.box.y0 : g.y0;
    const meshObjs: { seams: THREE.Mesh[][]; pit?: THREE.Mesh; topo?: THREE.Mesh; lg?: THREE.Mesh; bench?: THREE.Mesh } = { seams: seams.map(() => []) };
    const material = (color: string | null, opacity: number) =>
      new THREE.MeshLambertMaterial({ color: color ?? 0xffffff, vertexColors: color === null, side: THREE.DoubleSide, transparent: true, opacity, depthWrite: opacity >= 0.99 });

    if (meshes) {
      const { box } = meshes;
      for (const m of meshes.meshes) {
        const raw = new Uint8Array(m.vcount * 8);
        MeshoptDecoder.decodeVertexBuffer(raw, m.vcount, 8, typeof m.v === 'string' ? unb64(m.v) : m.v);
        const idx = new Uint32Array(m.icount);
        MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx.buffer), m.icount, 4, typeof m.i === 'string' ? unb64(m.i) : m.i);
        const u = new Uint16Array(raw.buffer);
        const pos = new Float32Array(m.vcount * 3);
        for (let v = 0; v < m.vcount; v++) {
          pos[v * 3] = box.x0 + (u[v * 4] / 65535) * box.sx - ex0;
          pos[v * 3 + 1] = box.z0 + (u[v * 4 + 2] / 65535) * box.sz;
          pos[v * 3 + 2] = -(box.y0 + (u[v * 4 + 1] / 65535) * box.sy - ny0);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        geo.computeVertexNormals();
        let mesh: THREE.Mesh;
        if (m.kind === 'topo') {
          let lo = Infinity, hi = -Infinity;
          for (let v = 0; v < m.vcount; v++) { lo = Math.min(lo, pos[v * 3 + 1]); hi = Math.max(hi, pos[v * 3 + 1]); }
          const col = new Float32Array(m.vcount * 3);
          const c = new THREE.Color();
          for (let v = 0; v < m.vcount; v++) { ramp((pos[v * 3 + 1] - lo) / (hi - lo || 1), c); col.set([c.r, c.g, c.b], v * 3); }
          geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
          mesh = new THREE.Mesh(geo, material(null, 0.45));
          meshObjs.topo = mesh;
        } else if (m.kind === 'pit') {
          mesh = new THREE.Mesh(geo, material('#b9b3a8', 0.35));
          meshObjs.pit = mesh;
        } else {
          const s = seams.findIndex((x) => x.name === m.name);
          if (s < 0) continue;
          mesh = new THREE.Mesh(geo, material(seams[s].color, 0.9));
          meshObjs.seams[s].push(mesh);
        }
        mesh.userData.what = m.kind === 'seam' ? `Seam ${m.name}` : m.name;
        root.add(mesh);
      }
    }
    // column-model fallback for anything without a mesh
    const surface = (z: (c: number) => number, mat: THREE.Material, what: string, g2: Grid = g) => {
      const g = g2;
      const vid = new Int32Array(g.nx * g.ny).fill(-1);
      const pos: number[] = [];
      const idx: number[] = [];
      const v = (c: number) => {
        if (vid[c] < 0) {
          const i = c % g.nx, j = (c - i) / g.nx;
          vid[c] = pos.length / 3;
          pos.push(g.x0 + (i + 0.5) * g.dx - ex0, z(c), -(g.y0 + (j + 0.5) * g.dx - ny0));
        }
        return vid[c];
      };
      for (let j = 0; j < g.ny - 1; j++)
        for (let i = 0; i < g.nx - 1; i++) {
          const a = j * g.nx + i, b = a + 1, c = a + g.nx, d = c + 1;
          if (Number.isNaN(z(a)) || Number.isNaN(z(b)) || Number.isNaN(z(c)) || Number.isNaN(z(d))) continue;
          idx.push(v(a), v(c), v(b), v(b), v(c), v(d));
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, mat);
      m.userData.what = what;
      root.add(m);
      return m;
    };
    seams.forEach((s, k) => {
      if (meshObjs.seams[k].length) return;
      let levels = 0;
      for (const l of s.intervals) levels = Math.max(levels, l.length / 2);
      for (let q = 0; q < Math.min(levels, 4); q++) {
        meshObjs.seams[k].push(surface((c) => s.intervals[c][2 * q + 1] ?? NaN, material(s.color, 0.9), `Seam ${s.name} HW`));
        meshObjs.seams[k].push(surface((c) => s.intervals[c][2 * q] ?? NaN, material(s.color, 0.9), `Seam ${s.name} FW`));
      }
    });
    if (!meshObjs.pit && pitShell) meshObjs.pit = surface((c) => pitShell[c], material('#b9b3a8', 0.35), 'Pit shell');
    if (!meshObjs.topo && topo) meshObjs.topo = surface((c) => topo[c], material('#8fae78', 0.45), 'Topography');
    if (lgPit) {
      // The LG pit coincides with the topo and the design shell in many places. Draw it after them and pull it
      // slightly towards the camera, so its opacity slider fades it smoothly instead of it being hidden under
      // the other transparent layers (or z-fighting with them when fully opaque).
      const lm = material('#e0663a', 0.6);
      lm.polygonOffset = true;
      lm.polygonOffsetFactor = -2;
      lm.polygonOffsetUnits = -4;
      meshObjs.lg = surface((c) => lgPit.z[c], lm, 'LG pit', lgPit.grid);
      meshObjs.lg.renderOrder = 5;
    }
    if (autoPit && autoPit.grid.nx) {
      // bench design: one vertex per dug cell, coloured by what sets it (floor = coal FW, highwall, blast footwall)
      const ag = autoPit.grid, N = ag.nx * ag.ny;
      const vid = new Int32Array(N).fill(-1);
      let nv = 0;
      for (let f = 0; f < N; f++) if (!Number.isNaN(autoPit.z[f])) vid[f] = nv++;
      const pos = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
      const pal: Record<number, [number, number, number]> = { 1: [0.36, 0.36, 0.38], 2: [0.85, 0.62, 0.38], 3: [0.58, 0.45, 0.74], 4: [0.25, 0.32, 0.45] };
      for (let f = 0; f < N; f++) {
        const v = vid[f];
        if (v < 0) continue;
        const i = f % ag.nx, j = (f - i) / ag.nx;
        pos.set([ag.x0 + (i + 0.5) * ag.dx - ex0, autoPit.z[f], -(ag.y0 + (j + 0.5) * ag.dx - ny0)], v * 3);
        col.set(pal[autoPit.kind[f]] ?? [0.7, 0.7, 0.7], v * 3);
      }
      const idx: number[] = [];
      for (let j = 0; j < ag.ny - 1; j++)
        for (let i = 0; i < ag.nx - 1; i++) {
          const a = vid[j * ag.nx + i], b = vid[j * ag.nx + i + 1], c = vid[(j + 1) * ag.nx + i], d = vid[(j + 1) * ag.nx + i + 1];
          if (a >= 0 && b >= 0 && c >= 0 && d >= 0) idx.push(a, c, b, b, c, d);
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
      geo.computeVertexNormals();
      const bm = material(null, 1);
      bm.polygonOffset = true;
      bm.polygonOffsetFactor = -1;
      bm.polygonOffsetUnits = -2;
      const m = new THREE.Mesh(geo, bm);
      m.userData.what = 'Bench design';
      m.renderOrder = 4;
      root.add(m);
      meshObjs.bench = m;
    }
    if (meshObjs.topo) meshObjs.topo.renderOrder = 2;
    if (meshObjs.pit) meshObjs.pit.renderOrder = 3;

    // ex-pit dump toe outlines
    for (const d of dumps ?? []) {
      const pts = d.x.map((x, q) => new THREE.Vector3(x - ex0, d.z[q] + 3, -(d.y[q] - ny0)));
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffa040 }));
      line.name = d.name;
      root.add(line);
    }

    // frame the seams
    const bb = new THREE.Box3();
    meshObjs.seams.flat().forEach((m) => bb.expandByObject(m));
    if (bb.isEmpty()) bb.setFromObject(root);
    const centre = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z, 500);

    let raf = 0;
    const render = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (controls.autoRotate) controls.update();
        renderer.render(scene, camera);
        setHeading((-controls.getAzimuthalAngle() * 180) / Math.PI);
        if (controls.autoRotate) render();
      });
    };
    const view = (k: string) => {
      const t = centre.clone();
      t.y *= exagRef.current;
      const r = span * 1.15;
      const rad = (deg: number) => (deg * Math.PI) / 180;
      // [direction the camera looks FROM, degrees from north clockwise; elevation angle]
      const dirs: Record<string, [number, number]> = { plan: [180, 89.5], n: [0, 25], s: [180, 25], e: [90, 25], w: [270, 25], iso: [210, 35] };
      const [az, alt] = dirs[k] ?? dirs.iso;
      const h = r * Math.cos(rad(alt));
      camera.position.set(t.x + h * Math.sin(rad(az)), t.y + r * Math.sin(rad(alt)), t.z - h * Math.cos(rad(az)));
      controls.target.copy(t);
      controls.update();
      render();
    };
    view('iso');
    controls.addEventListener('change', render);

    // picking: click = readout or measure point, double-click = new pivot
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = (ev: MouseEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const vis: THREE.Object3D[] = [];
      root.traverse((o) => { if (o instanceof THREE.Mesh && o.visible) vis.push(o); });
      return ray.intersectObjects(vis, false)[0];
    };
    const lineMat = new THREE.LineBasicMaterial({ color: 0xffd23f, depthTest: false });
    const line = new THREE.Line(new THREE.BufferGeometry(), lineMat);
    line.renderOrder = 10;
    scene.add(line);
    const dots = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xffd23f, size: 9, sizeAttenuation: false, depthTest: false }));
    dots.renderOrder = 11;
    scene.add(dots);
    const drawMeasure = (pts: Pick[]) => {
      const arr = pts.flatMap((p) => [p.e - ex0, p.z * exagRef.current, -(p.n - ny0)]);
      line.geometry.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      dots.geometry.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      render();
    };
    let down: { x: number; y: number } | null = null;
    const onDown = (ev: PointerEvent) => { down = { x: ev.clientX, y: ev.clientY }; };
    const onUp = (ev: PointerEvent) => {
      if (!down || ev.button !== 0 || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 4) return;
      const h = hit(ev);
      if (!h) return;
      const p: Pick = { e: h.point.x + ex0, n: -h.point.z + ny0, z: h.point.y / exagRef.current, what: String(h.object.userData.what ?? '') };
      if (toolRef.current === 'measure') {
        setMeasure((m) => {
          const next = m.length >= 2 ? [p] : [...m, p];
          drawMeasure(next);
          return next;
        });
      } else setPick(p);
    };
    const onDbl = (ev: MouseEvent) => {
      const h = hit(ev);
      if (!h) return;
      controls.target.copy(h.point);
      controls.update();
      render();
    };
    const noMenu = (e: Event) => e.preventDefault();
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('dblclick', onDbl);
    renderer.domElement.addEventListener('contextmenu', noMenu);

    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      render();
    });
    ro.observe(el);
    api.current = {
      ...meshObjs, root, render, view, ex0, ny0,
      setAuto: (on) => { controls.autoRotate = on; render(); },
      clearMeasure: () => drawMeasure([]),
    };
    setReady(true);
    render();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      root.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
      setReady(false);
    };
  }, [g, seams, pitShell, topo, meshes, dumps, lgPit, autoPit]);

  // visibility, opacity, vertical exaggeration
  useEffect(() => {
    const o = api.current;
    if (!o) return;
    const set = (m: THREE.Mesh | undefined, l: Layer) => {
      if (!m) return;
      m.visible = l.on && l.opacity > 0.01;
      const mat = m.material as THREE.MeshLambertMaterial;
      mat.opacity = l.opacity;
      mat.depthWrite = l.opacity >= 0.99;
    };
    o.seams.forEach((ms, s) => ms.forEach((m) => set(m, layers[s] ?? { on: true, opacity: 0.9 })));
    set(o.pit, pitL);
    set(o.topo, topoL);
    set(o.lg, lgL);
    set(o.bench, benchL);
    o.root.scale.set(1, exag, 1);
    o.render();
  }, [layers, pitL, topoL, lgL, benchL, exag, ready]);
  useEffect(() => api.current?.setAuto(auto), [auto, ready]);

  // block surface that follows the year slider: build once per grid / mask, then move the tops and recolour in place
  useEffect(() => {
    const o = api.current;
    if (!o) return;
    if (!seq || !seq.grid.nx) {
      if (o.seqMesh) {
        o.root.remove(o.seqMesh); o.seqMesh.geometry.dispose(); (o.seqMesh.material as THREE.Material).dispose(); o.seqMesh = undefined;
        if (o.topo) (o.topo.material as THREE.Material).stencilWrite = false;
        o.render();
      }
      return;
    }
    const sg = seq.grid;
    if (!o.seqMesh || o.seqGrid !== sg || o.seqMask !== seq.mask) {
      if (o.seqMesh) { o.root.remove(o.seqMesh); o.seqMesh.geometry.dispose(); (o.seqMesh.material as THREE.Material).dispose(); }
      // faces: [kind, column a, column b] — kind 0 = top of a, 1 = wall between a and b along x, 2 = along y,
      // 3..6 = wall of a at the edge of the drawn area (−x, +x, −y, +y)
      const faces: number[] = [];
      const on = (i: number, j: number) => i >= 0 && j >= 0 && i < sg.nx && j < sg.ny && seq.mask[j * sg.nx + i] === 1;
      for (let j = 0; j < sg.ny; j++)
        for (let i = 0; i < sg.nx; i++) {
          if (!on(i, j)) continue;
          const c = j * sg.nx + i;
          faces.push(0, c, c);
          if (on(i + 1, j)) faces.push(1, c, c + 1); else faces.push(4, c, c);
          if (on(i, j + 1)) faces.push(2, c, c + sg.nx); else faces.push(6, c, c);
          if (!on(i - 1, j)) faces.push(3, c, c);
          if (!on(i, j - 1)) faces.push(5, c, c);
        }
      const F = faces.length / 3;
      const pos = new Float32Array(F * 12), nrm = new Float32Array(F * 12), col = new Float32Array(F * 12);
      const idx = new Uint32Array(F * 6);
      const h = sg.dx / 2;
      for (let f = 0; f < F; f++) {
        const k = faces[3 * f], a = faces[3 * f + 1];
        const i = a % sg.nx, j = (a - i) / sg.nx;
        const cx = sg.x0 + (i + 0.5) * sg.dx - o.ex0, cz = -(sg.y0 + (j + 0.5) * sg.dx - o.ny0);
        // x, z of the 4 corners (y is set on update); local Z = −north
        let q: number[], n: number[];
        if (k === 0) { q = [cx - h, cz + h, cx + h, cz + h, cx + h, cz - h, cx - h, cz - h]; n = [0, 1, 0]; }
        else if (k === 1 || k === 4) { q = [cx + h, cz + h, cx + h, cz - h, cx + h, cz - h, cx + h, cz + h]; n = [1, 0, 0]; }
        else if (k === 3) { q = [cx - h, cz + h, cx - h, cz - h, cx - h, cz - h, cx - h, cz + h]; n = [1, 0, 0]; }
        else if (k === 2 || k === 6) { q = [cx - h, cz - h, cx + h, cz - h, cx + h, cz - h, cx - h, cz - h]; n = [0, 0, 1]; }
        else { q = [cx - h, cz + h, cx + h, cz + h, cx + h, cz + h, cx - h, cz + h]; n = [0, 0, 1]; }
        for (let v = 0; v < 4; v++) { pos[f * 12 + v * 3] = q[2 * v]; pos[f * 12 + v * 3 + 2] = q[2 * v + 1]; nrm.set(n, f * 12 + v * 3); }
        idx.set([f * 4, f * 4 + 1, f * 4 + 2, f * 4, f * 4 + 2, f * 4 + 3], f * 6);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      // The block surface marks its pixels in the stencil buffer, and the see-through topo skips them: otherwise the
      // topo hangs like a haze over every mined-out column (it lies above the pit floor).
      const mat = new THREE.MeshLambertMaterial({
        vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
        stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
      });
      if (o.topo) {
        const tm = o.topo.material as THREE.Material;
        tm.stencilWrite = true; tm.stencilRef = 1; tm.stencilFunc = THREE.NotEqualStencilFunc;
        tm.stencilZPass = THREE.KeepStencilOp; tm.stencilFail = THREE.KeepStencilOp; tm.stencilZFail = THREE.KeepStencilOp;
      }
      const m = new THREE.Mesh(geo, mat);
      m.userData.what = seq.label;
      m.renderOrder = 4;
      m.frustumCulled = false; // tops move every update; the bounding sphere is not recomputed
      o.root.add(m);
      o.seqMesh = m; o.seqGrid = sg; o.seqMask = seq.mask; o.seqFaces = Int32Array.from(faces);
    }
    const m = o.seqMesh!, faces = o.seqFaces!, F = faces.length / 3;
    const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute, col = m.geometry.getAttribute('color') as THREE.BufferAttribute;
    const P = pos.array as Float32Array, C = col.array as Float32Array;
    const { z, rgb, edge } = seq;
    for (let f = 0; f < F; f++) {
      const k = faces[3 * f], a = faces[3 * f + 1], b = faces[3 * f + 2];
      let y0: number, y1: number, r: number, gg: number, bb: number;
      if (k === 0) { y0 = y1 = z[a]; r = rgb[3 * a]; gg = rgb[3 * a + 1]; bb = rgb[3 * a + 2]; }
      else {
        const top = k <= 2 ? Math.max(z[a], z[b]) : Math.max(z[a], Number.isNaN(edge[a]) ? z[a] : edge[a]);
        const low = k <= 2 ? Math.min(z[a], z[b]) : z[a];
        y0 = top; y1 = low;
        // a wall shows the column it bounds: the higher one between two columns, the column itself at the edge
        const s = k <= 2 && z[b] > z[a] ? b : a;
        r = rgb[3 * s] * 0.82; gg = rgb[3 * s + 1] * 0.82; bb = rgb[3 * s + 2] * 0.82;
      }
      // corner order: tops use one height; walls go top, top, low, low
      const ys = k === 0 ? [y0, y0, y0, y0] : [y0, y0, y1, y1];
      for (let v = 0; v < 4; v++) { P[f * 12 + v * 3 + 1] = ys[v]; C[f * 12 + v * 3] = r; C[f * 12 + v * 3 + 1] = gg; C[f * 12 + v * 3 + 2] = bb; }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    m.geometry.boundingSphere = null; // picking recomputes it from the new tops
    m.geometry.boundingBox = null;
    m.visible = seqL.on && seqL.opacity > 0.01;
    const mat = m.material as THREE.MeshLambertMaterial;
    mat.transparent = seqL.opacity < 0.99; mat.opacity = seqL.opacity; mat.depthWrite = seqL.opacity >= 0.99;
    o.render();
  }, [seq, seqL, ready]);
  useEffect(() => { if (tool === 'inspect') { setMeasure([]); api.current?.clearMeasure(); } }, [tool]);

  const upd = (i: number, p: Partial<Layer>) => setLayers((ls) => ls.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const shown = seams.map((_, i) => i).filter((i) => !filter || seams[i].name.toLowerCase().includes(filter.toLowerCase()));
  const solo = (i: number) => setLayers((ls) => ls.map((l, k) => ({ ...l, on: k === i })));
  const allOn = (on: boolean) => setLayers((ls) => ls.map((l, k) => (shown.includes(k) ? { ...l, on } : l)));
  const allOpacity = (opacity: number) => setLayers((ls) => ls.map((l, k) => (shown.includes(k) ? { ...l, opacity } : l)));
  const m = measure.length === 2 ? (() => {
    const [a, b] = measure;
    const h = Math.hypot(b.e - a.e, b.n - a.n);
    const dz = b.z - a.z;
    return { h, s: Math.hypot(h, dz), dz, grade: h > 0 ? (100 * dz) / h : 0, az: ((Math.atan2(b.e - a.e, b.n - a.n) * 180) / Math.PI + 360) % 360 };
  })() : null;
  const hasTopo = !!topo || !!meshes?.meshes.some((x) => x.kind === 'topo');
  const hasPit = !!pitShell || !!meshes?.meshes.some((x) => x.kind === 'pit');

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 330px', gap: 12 }}>
      <div className="view3d dark" ref={host} style={{ height: 680 }}>
        <div className="vbar top">
          <div className="seg">
            <button className={tool === 'inspect' ? 'on' : ''} onClick={() => setTool('inspect')} title="Click a surface to read E / N / elevation">Inspect</button>
            <button className={tool === 'measure' ? 'on' : ''} onClick={() => setTool('measure')} title="Click two points">Measure</button>
          </div>
          <div className="seg">
            {[['plan', 'Plan'], ['n', 'N'], ['e', 'E'], ['s', 'S'], ['w', 'W'], ['iso', '3D']].map(([k, l]) => (
              <button key={k} onClick={() => api.current?.view(k)} title={k === 'plan' ? 'Top view, north up' : k === 'iso' ? 'Oblique view' : `Look from the ${l}`}>{l}</button>
            ))}
          </div>
          <label className="vchk"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Orbit</label>
          <span className="vlab">Vert. ×
            <input type="range" min={1} max={3} step={0.25} value={exag} onChange={(e) => setExag(Number(e.target.value))} style={{ width: 80 }} />
            <b>{exag.toFixed(2)}</b>
          </span>
        </div>
        <button className="compass" title="North up, plan view" onClick={() => api.current?.view('plan')}>
          <svg viewBox="-20 -20 40 40" width="46" height="46" style={{ transform: `rotate(${heading}deg)` }}>
            <circle r="18" fill="rgba(20,22,26,.8)" stroke="#888" />
            <path d="M0 -14 L5 0 L0 -3 L-5 0 Z" fill="#e5483b" />
            <path d="M0 14 L5 0 L0 3 L-5 0 Z" fill="#ddd" />
          </svg>
          <span>N</span>
        </button>
        <div className="vbar bottom">
          {tool === 'inspect' && (pick
            ? <span><b>{pick.what}</b> · {SHOW_COORDS ? <>E {pick.e.toFixed(1)} · N {pick.n.toFixed(1)}</> : <span className="masked" title="Easting / northing are hidden in this build. They can be shown later.">E 000000.0 · N 0000000.0</span>} · Elev {pick.z.toFixed(1)} m</span>
            : <span className="muted2">Left drag pan · right drag rotate · wheel zooms to the cursor · double-click sets the pivot · click a surface for its elevation (E / N hidden)</span>)}
          {tool === 'measure' && (m
            ? <span>Horizontal <b>{m.h.toFixed(1)} m</b> · slope {m.s.toFixed(1)} m · Δz {m.dz.toFixed(1)} m · grade {m.grade.toFixed(1)}% · bearing {m.az.toFixed(0)}° <button className="linkbtn" onClick={() => { setMeasure([]); api.current?.clearMeasure(); }}>clear</button></span>
            : <span className="muted2">{measure.length === 1 ? 'Click the second point' : 'Click the first point'}</span>)}
        </div>
      </div>
      <div className="seamlist">
        <div className="row head">
          <input placeholder="Filter seams" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ flex: 1 }} />
          <button className="btn ghost" onClick={() => allOn(true)}>All on</button>
          <button className="btn ghost" onClick={() => allOn(false)}>All off</button>
        </div>
        <div className="row head">
          <span className="muted" style={{ flex: 1 }}>Opacity of listed seams</span>
          <input type="range" min={0} max={1} step={0.05} defaultValue={0.9} onChange={(e) => allOpacity(Number(e.target.value))} />
        </div>
        {hasTopo && <LayerRow name="Topo" color="#5fa86a" l={topoL} set={(p) => setTopoL({ ...topoL, ...p })} />}
        {hasPit && <LayerRow name="Design pit shell" color="#b9b3a8" l={pitL} set={(p) => setPitL({ ...pitL, ...p })} />}
        {lgPit && <LayerRow name="LG pit" color="#e0663a" l={lgL} set={(p) => setLgL({ ...lgL, ...p })} />}
        {seq && <LayerRow name={seq.label} color="#d6a84e" sub={seq.sub} l={seqL} set={(p) => setSeqL({ ...seqL, ...p })} />}
        {autoPit && <LayerRow name="Bench design" color="#d99e61" sub="grey = floor on the coal FW, dark blue = trench floor, tan = benched highwall, purple = blast footwall" l={benchL} set={(p) => setBenchL({ ...benchL, ...p })} />}
        <div className="scrolly">
          {shown.map((i) => (
            <LayerRow key={seams[i].name} name={seams[i].name} color={seams[i].color} sub={`${columns[i].toLocaleString()} columns`} l={layers[i] ?? { on: true, opacity: 0.9 }}
              set={(p) => upd(i, p)} onSolo={() => solo(i)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function LayerRow({ name, color, sub, l, set, onSolo }: { name: string; color: string; sub?: string; l: Layer; set: (p: Partial<Layer>) => void; onSolo?: () => void }) {
  return (
    <div className="row">
      <input type="checkbox" checked={l.on} onChange={(e) => set({ on: e.target.checked })} />
      <i style={{ background: color }} />
      <span className="nm" title={sub}>{name}</span>
      <input type="range" min={0} max={1} step={0.05} value={l.opacity} onChange={(e) => set({ opacity: Number(e.target.value), on: true })} />
      {onSolo && <button className="solo" onClick={onSolo} title="Show only this seam">solo</button>}
    </div>
  );
}
