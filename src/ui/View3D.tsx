import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Deposit } from '../core/types';
import type { RunResult } from '../core/pipeline';
import { PHASE_COLORS } from './format';

type Mode = 'activity' | 'phase' | 'year';

/** Surface elevation per column after all blocks finished before `period` (0-based month index). */
function surfaceAt(dep: Deposit, res: RunResult, period: number): Float64Array {
  const s = Float64Array.from(dep.topo);
  const { bm, plan } = res;
  for (let b = 0; b < bm.n; b++) {
    const p = plan.periodOf[b];
    if (p < 0 || p >= period) continue;
    const z = bm.zBase + bm.k[b] * bm.bh;
    const c = bm.col[b];
    const floor = dep.pitShell && res.bm ? (Number.isNaN(dep.pitShell[c]) ? -Infinity : dep.pitShell[c]) : -Infinity;
    const zz = Math.max(z, floor);
    if (zz < s[c]) s[c] = zz;
  }
  // waste: in-pit backfill placed by then, ex-pit dumps raised in proportion to the room used
  const w = res.waste;
  if (w) {
    const y = Math.floor(period / 12);
    const used = y > 0 ? w.years[Math.min(y, w.years.length) - 1]?.expitUsed ?? 0 : 0;
    const frac = w.expitCapacity > 0 ? used / w.expitCapacity : 0;
    for (let c = 0; c < s.length; c++) {
      const by = w.backfillYear[c];
      if (by > 0 && by <= y && w.backfillSurface[c] > s[c]) s[c] = w.backfillSurface[c];
      const d = w.dumpSurface[c];
      if (frac > 0 && !Number.isNaN(d)) s[c] = Math.max(s[c], dep.topo[c] + frac * (d - dep.topo[c]));
    }
  }
  return s;
}

export function View3D({ dep, res }: { dep: Deposit; res: RunResult | null }) {
  const host = useRef<HTMLDivElement>(null);
  const three = useRef<{ mesh: THREE.Mesh; seamMeshes: THREE.Mesh[]; render: () => void } | null>(null);
  const lastYear = res ? Math.ceil(res.plan.minedPeriods / 12) : 0;
  const [year, setYear] = useState(0);
  const [mode, setMode] = useState<Mode>('activity');
  const [xray, setXray] = useState(false);
  useEffect(() => setYear(lastYear), [lastYear]);

  const g = dep.grid;
  // column -> phase (first phase that mines the column) and year column bottoms out
  const colInfo = useMemo(() => {
    if (!res) return null;
    const phase = new Int16Array(g.nx * g.ny).fill(-1);
    const lastPeriod = new Int32Array(g.nx * g.ny).fill(-1);
    for (let b = 0; b < res.bm.n; b++) {
      const c = res.bm.col[b];
      const p = res.phases.phaseOf[b];
      if (p >= 0 && (phase[c] < 0 || p < phase[c])) phase[c] = p;
      const per = res.plan.periodOf[b];
      if (per > lastPeriod[c]) lastPeriod[c] = per;
    }
    return { phase, lastPeriod };
  }, [res, g.nx, g.ny]);

  // scene setup once per deposit
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(el.clientWidth, el.clientHeight);
    renderer.setClearColor(0xe9e6df);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    let zmin = Infinity;
    let zmax = -Infinity;
    for (const z of dep.topo) if (!Number.isNaN(z)) { zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); }
    const W = g.nx * g.dx;
    const H = g.ny * g.dx;
    const cx = W / 2;
    const cz = -H / 2;
    const camera = new THREE.PerspectiveCamera(40, el.clientWidth / el.clientHeight, 10, 50000);
    camera.position.set(cx + W * 0.2, zmax + Math.max(W, H) * 0.9, cz + H * 1.1);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(cx, (zmin + zmax) / 2, cz);
    controls.update();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8070, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-1, 1.4, 0.6);
    scene.add(sun);

    const makeGrid = () => {
      const geo = new THREE.BufferGeometry();
      const n = g.nx * g.ny;
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const idx: number[] = [];
      for (let j = 0; j < g.ny - 1; j++)
        for (let i = 0; i < g.nx - 1; i++) {
          const a = j * g.nx + i;
          idx.push(a, a + g.nx, a + 1, a + 1, a + g.nx, a + g.nx + 1);
        }
      geo.setIndex(idx);
      return geo;
    };
    const fillPos = (geo: THREE.BufferGeometry, z: ArrayLike<number>, fallback: number) => {
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      for (let j = 0; j < g.ny; j++)
        for (let i = 0; i < g.nx; i++) {
          const c = j * g.nx + i;
          const v = Number.isNaN(z[c]) ? fallback : z[c];
          pos.setXYZ(c, i * g.dx, v, -j * g.dx);
        }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    };
    const geo = makeGrid();
    fillPos(geo, dep.topo, zmin);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);

    const seamMeshes = dep.seams.map((s) => {
      const sg = makeGrid();
      const hw = new Float64Array(g.nx * g.ny).fill(NaN);
      s.intervals.forEach((l, c) => { if (l && l.length) hw[c] = l[l.length - 1]; });
      fillPos(sg, hw, NaN);
      // hide columns without seam by collapsing color alpha: use separate index
      const idx: number[] = [];
      for (let j = 0; j < g.ny - 1; j++)
        for (let i = 0; i < g.nx - 1; i++) {
          const a = j * g.nx + i;
          if ([a, a + 1, a + g.nx, a + g.nx + 1].every((q) => !Number.isNaN(hw[q]))) idx.push(a, a + g.nx, a + 1, a + 1, a + g.nx, a + g.nx + 1);
        }
      sg.setIndex(idx);
      const m = new THREE.Mesh(sg, new THREE.MeshLambertMaterial({ color: s.color, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
      m.visible = false;
      scene.add(m);
      return m;
    });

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
    three.current = { mesh, seamMeshes, render };
    render();
    return () => {
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      three.current = null;
    };
  }, [dep, g]);

  // update surface + colours
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const n = g.nx * g.ny;
    const surf = res ? surfaceAt(dep, res, year * 12) : dep.topo;
    const prev = res && year > 0 ? surfaceAt(dep, res, (year - 1) * 12) : dep.topo;
    const pos = t.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = t.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    let zmin = Infinity, zmax = -Infinity;
    for (const z of dep.topo) if (!Number.isNaN(z)) { zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); }
    const c3 = new THREE.Color();
    const seamCols = dep.seams.map((s) => new THREE.Color(s.color));
    for (let c = 0; c < n; c++) {
      const z = Number.isNaN(surf[c]) ? zmin : surf[c];
      pos.setY(c, z);
      const mined = z < dep.topo[c] - 0.5;
      const w = res?.waste;
      const filled = !!w && w.backfillYear[c] > 0 && w.backfillYear[c] <= year && Math.abs(z - w.backfillSurface[c]) < 0.5;
      const dumped = !!w && !Number.isNaN(w.dumpSurface[c]) && z > dep.topo[c] + 0.5;
      const lowered = prev[c] - z > 0.5 && z < dep.topo[c] - 0.5;
      if (mode === 'phase' && colInfo && colInfo.phase[c] >= 0) c3.set(PHASE_COLORS[colInfo.phase[c] % PHASE_COLORS.length]);
      else if (mode === 'year' && colInfo && mined) {
        const p = Math.min(colInfo.lastPeriod[c], year * 12 - 1);
        c3.setHSL(0.7 * (1 - p / Math.max(1, lastYear * 12)), 0.65, 0.5);
      } else if (mode === 'activity' && lowered) c3.set('#ff8c1a');
      else if (filled) c3.set('#c9b48a');
      else if (dumped) c3.set('#9c7a54');
      else if (mined) {
        c3.set('#a39d93');
        for (let s = 0; s < dep.seams.length; s++) {
          const l = dep.seams[s].intervals[c];
          if (!l) continue;
          for (let q = 0; q + 1 < l.length; q += 2) if (l[q] - 3 < z && l[q + 1] + 3 > z) c3.copy(seamCols[s]);
        }
      } else {
        const h = (z - zmin) / Math.max(1, zmax - zmin);
        c3.setRGB(0.45 + 0.35 * h, 0.55 + 0.25 * h, 0.38 + 0.3 * h);
      }
      col.setXYZ(c, c3.r, c3.g, c3.b);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    t.mesh.geometry.computeVertexNormals();
    (t.mesh.material as THREE.MeshLambertMaterial).opacity = xray ? 0.35 : 1;
    (t.mesh.material as THREE.MeshLambertMaterial).depthWrite = !xray;
    t.seamMeshes.forEach((m) => (m.visible = xray));
    t.render();
  }, [dep, res, year, mode, xray, colInfo, g, lastYear]);

  return (
    <div>
      <div className="view3d" ref={host}>
        <div className="overlay">
          <b style={{ minWidth: 90 }}>{year === 0 ? 'Pre-mining' : `End of year ${year}`}</b>
          <input type="range" min={0} max={lastYear} value={year} onChange={(e) => setYear(Number(e.target.value))} disabled={!res} />
          <div className="seg">
            {(['activity', 'phase', 'year'] as Mode[]).map((m) => (
              <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                {m === 'activity' ? 'This year' : m === 'phase' ? 'Phases' : 'Year mined'}
              </button>
            ))}
          </div>
          <label><input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} /> X-ray seams</label>
        </div>
      </div>
      <div className="legend">
        {mode === 'activity' && <span><i style={{ background: '#ff8c1a' }} />Mined this year</span>}
        {res?.waste && <span><i style={{ background: '#c9b48a' }} />In-pit backfill</span>}
        {res?.waste && <span><i style={{ background: '#9c7a54' }} />Ex-pit dump</span>}
        {mode === 'phase' && res && res.phases.cuts.map((_, p) => <span key={p}><i style={{ background: PHASE_COLORS[p % PHASE_COLORS.length] }} />Phase {p + 1}</span>)}
        {mode === 'year' && <span>Colour = month the column reached its current floor (blue early → red late)</span>}
        {dep.seams.map((s) => <span key={s.name}><i style={{ background: s.color }} />Seam {s.name} ({s.group})</span>)}
        <span className="muted">Drag to rotate, right-drag to pan, scroll to zoom.</span>
      </div>
    </div>
  );
}
