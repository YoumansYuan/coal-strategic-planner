import { unpackSeam, seamColor, type SiteMeshes, type SiteModel } from '../core/siteModel';
import type { ViewSeam } from './SeamViewer';

/** Encrypted site model embedded by the private build (scripts/publishSite), if any. */
export const EMBEDDED_SITE: string | undefined = (globalThis as unknown as { __SITE_ENC__?: string }).__SITE_ENC__;
export const EMBEDDED_MESH: string | undefined = (globalThis as unknown as { __SITE_MESH_ENC__?: string }).__SITE_MESH_ENC__;

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A .json.gz from the site scripts: either the column model or the display meshes. */
export async function readGz(bytes: Uint8Array): Promise<SiteModel | SiteMeshes> {
  return JSON.parse(new TextDecoder().decode(await gunzip(bytes)));
}
export const isMeshes = (x: SiteModel | SiteMeshes): x is SiteMeshes => 'box' in x && 'meshes' in x;

export async function siteFromGz(bytes: Uint8Array): Promise<SiteModel> {
  const m = JSON.parse(new TextDecoder().decode(await gunzip(bytes))) as SiteModel;
  if (m.v !== 1 || !m.grid || !Array.isArray(m.seams)) throw new Error('Not a site model file.');
  return m;
}

export interface LoadedSite {
  model: SiteModel;
  view: ViewSeam[];
  pitShell?: Float32Array;
  topo?: Float32Array;
  meshes?: SiteMeshes;
}

export function unpackSite(m: SiteModel): LoadedSite {
  const f = (s: string | null) => {
    if (!s) return undefined;
    const bin = atob(s);
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return new Float32Array(b.buffer);
  };
  return {
    model: m,
    view: m.seams.map((s, i) => ({ name: s.name, color: seamColor(i), intervals: unpackSeam(m.grid, s) })),
    pitShell: f(m.pitShell),
    topo: f(m.topo),
  };
}
