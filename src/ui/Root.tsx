import { useState } from 'react';
import { decryptBytes } from '../core/siteModel';
import { App } from './App';
import { EMBEDDED_MESH, EMBEDDED_SITE, gunzip, siteFromGz, unpackSite, type LoadedSite } from './site';
import type { SiteMeshes } from '../core/siteModel';

/** Password gate for builds that embed an encrypted site model. Builds without one open straight into the app. */
export function Root() {
  const [site, setSite] = useState<LoadedSite | null>(null);
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!EMBEDDED_SITE || site) return <App site={site} />;
  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const s = unpackSite(await siteFromGz(await decryptBytes(EMBEDDED_SITE!, pw)));
      if (EMBEDDED_MESH) s.meshes = JSON.parse(new TextDecoder().decode(await gunzip(await decryptBytes(EMBEDDED_MESH, pw)))) as SiteMeshes;
      setSite(s);
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    }
    setBusy(false);
  };
  return (
    <div className="lock">
      <form onSubmit={unlock}>
        <h2 style={{ margin: 0 }}>Coal <span style={{ color: 'var(--accent)' }}>Strategic</span> Planner</h2>
        <span className="muted">This build contains site data. Enter the password to open it.</span>
        <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" />
        {err && <span style={{ color: 'var(--bad)' }}>{err}</span>}
        <button className="btn" disabled={busy || !pw}>{busy ? 'Unlocking…' : 'Open'}</button>
      </form>
    </div>
  );
}
