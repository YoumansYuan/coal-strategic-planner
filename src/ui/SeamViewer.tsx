import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Grid } from '../core/types';

export interface ViewSeam {
  name: string;
  color: string;
  intervals: number[][]; // per column [fw, hw, fw, hw, ...]
}

interface Layer { on: boolean; opacity: number }

/**
 * 3D seam viewer: every seam as its HW and FW surfaces (one pair per repeated interval), each seam switchable and
 * with its own transparency, plus the pit shell and topography. Works without a schedule run.
 */
export function SeamViewer({ grid: g, seams, pitShell, topo }: { grid: Grid; seams: ViewSeam[]; pitShell?: ArrayLike<number>; topo?: ArrayLike<number> }) {
  const host = useRef<HTMLDivElement>(null);
  const objs = useRef<{ seams: THREE.Mesh[][]; pit?: THREE.Mesh; topo?: THREE.Mesh; render: () => void } | null>(null);
  const [layers, setLayers] = useState<Layer[]>(() => seams.map(() => ({ on: true, opacity: 0.85 })));
  const [pitL, setPitL] = useState<Layer>({ on: !!pitShell, opacity: 0.25 });
  const [topoL, setTopoL] = useState<Layer>({ on: false, opacity: 0.3 });
  const [filter, setFilter] = useState('');
  const [exag, setExag] = useState(1);
  useEffect(() => setLayers(seams.map(() => ({ on: true, opacity: 0.85 }))), [seams]);

  const columns = useMemo(() => seams.map((s) => s.intervals.reduce((a, l) => a + (l.length ? 1 : 0), 0)), [seams]);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.setClearColor(0xeceae4);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    scene.add(root);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(-1, 1.4, 0.6);
    scene.add(sun);

    // extent of the seams (fall back to the whole grid)
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity, zmin = Infinity, zmax = -Infinity;
    for (const s of seams)
      s.intervals.forEach((l, c) => {
        if (!l.length) return;
        const i = c % g.nx, j = (c - i) / g.nx;
        i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
        zmin = Math.min(zmin, l[0]); zmax = Math.max(zmax, l[l.length - 1]);
      });
    if (!Number.isFinite(i0)) { i0 = 0; i1 = g.nx - 1; j0 = 0; j1 = g.ny - 1; zmin = 0; zmax = 1; }

    /** Indexed mesh of a surface z(c), only over cells whose 4 corners have data; vertices are created only where used. */
    const surface = (z: (c: number) => number, color: string, opacity: number) => {
      const vid = new Int32Array(g.nx * g.ny).fill(-1);
      const pos: number[] = [];
      const idx: number[] = [];
      const v = (c: number) => {
        if (vid[c] < 0) {
          const i = c % g.nx, j = (c - i) / g.nx;
          vid[c] = pos.length / 3;
          pos.push(i * g.dx, z(c), -j * g.dx);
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
      const mat = new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity, depthWrite: opacity >= 0.99 });
      const m = new THREE.Mesh(geo, mat);
      root.add(m);
      return m;
    };

    const seamMeshes = seams.map((s) => {
      let levels = 0;
      for (const l of s.intervals) levels = Math.max(levels, l.length / 2);
      const out: THREE.Mesh[] = [];
      for (let k = 0; k < Math.min(levels, 4); k++) {
        out.push(surface((c) => s.intervals[c][2 * k + 1] ?? NaN, s.color, 0.85)); // HW
        out.push(surface((c) => s.intervals[c][2 * k] ?? NaN, s.color, 0.85)); // FW
      }
      return out;
    });
    const pit = pitShell ? surface((c) => pitShell[c], '#8f8a80', 0.25) : undefined;
    const topoM = topo ? surface((c) => topo[c], '#8fae78', 0.3) : undefined;

    const cx = ((i0 + i1) / 2) * g.dx, cz = -((j0 + j1) / 2) * g.dx;
    const span = Math.max((i1 - i0) * g.dx, (j1 - j0) * g.dx, 500);
    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 5, 100000);
    camera.position.set(cx + span * 0.3, zmax + span * 0.8, cz + span * 1.1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(cx, (zmin + zmax) / 2, cz);
    controls.update();

    let raf = 0;
    const render = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => renderer.render(scene, camera));
    };
    controls.addEventListener('change', render);
    const ro = new ResizeObserver(() => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      render();
    });
    ro.observe(el);
    objs.current = { seams: seamMeshes, pit, topo: topoM, render };
    (root as THREE.Group).userData.exag = 1;
    objs.current.render();
    (objs.current as unknown as { root: THREE.Group }).root = root;
    return () => {
      ro.disconnect();
      controls.dispose();
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      });
      renderer.dispose();
      el.removeChild(renderer.domElement);
      objs.current = null;
    };
  }, [g, seams, pitShell, topo]);

  // apply visibility, opacity and vertical exaggeration
  useEffect(() => {
    const o = objs.current;
    if (!o) return;
    const set = (m: THREE.Mesh | undefined, l: Layer) => {
      if (!m) return;
      m.visible = l.on && l.opacity > 0.01;
      const mat = m.material as THREE.MeshLambertMaterial;
      mat.opacity = l.opacity;
      mat.depthWrite = l.opacity >= 0.99;
      mat.needsUpdate = true;
    };
    o.seams.forEach((ms, s) => ms.forEach((m) => set(m, layers[s] ?? { on: true, opacity: 0.85 })));
    set(o.pit, pitL);
    set(o.topo, topoL);
    const root = (o as unknown as { root: THREE.Group }).root;
    root.scale.set(1, exag, 1);
    o.render();
  }, [layers, pitL, topoL, exag]);

  const upd = (i: number, p: Partial<Layer>) => setLayers((ls) => ls.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const shown = seams.map((_, i) => i).filter((i) => !filter || seams[i].name.toLowerCase().includes(filter.toLowerCase()));
  const solo = (i: number) => setLayers((ls) => ls.map((l, k) => ({ ...l, on: k === i })));
  const allOn = (on: boolean) => setLayers((ls) => ls.map((l, k) => (shown.includes(k) ? { ...l, on } : l)));
  const allOpacity = (opacity: number) => setLayers((ls) => ls.map((l, k) => (shown.includes(k) ? { ...l, opacity } : l)));

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 330px', gap: 12 }}>
      <div className="view3d" ref={host} style={{ height: 640 }}>
        <div className="overlay" style={{ right: 'auto' }}>
          <span>Vertical exaggeration</span>
          <input type="range" min={1} max={3} step={0.25} value={exag} onChange={(e) => setExag(Number(e.target.value))} style={{ width: 120, flex: 'none' }} />
          <b>{exag.toFixed(2)}×</b>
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
          <input type="range" min={0} max={1} step={0.05} defaultValue={0.85} onChange={(e) => allOpacity(Number(e.target.value))} />
        </div>
        {pitShell && <LayerRow name="Pit shell" color="#8f8a80" l={pitL} set={(p) => setPitL({ ...pitL, ...p })} />}
        {topo && <LayerRow name="Topography" color="#8fae78" l={topoL} set={(p) => setTopoL({ ...topoL, ...p })} />}
        <div className="scrolly">
          {shown.map((i) => (
            <LayerRow key={seams[i].name} name={seams[i].name} color={seams[i].color} sub={`${columns[i].toLocaleString()} cols`} l={layers[i] ?? { on: true, opacity: 0.85 }}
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
