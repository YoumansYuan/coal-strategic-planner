/**
 * Private build with an embedded, password-encrypted site model (output holds site data: never commit it).
 *   npx vite build -c vite.single.config.ts && npx tsx scripts/embedSite.ts model.json.gz PASSWORD out.html
 * Optional site-settings.json is a site preset (Partial<Inputs>, e.g. site-inputs.json) added inside the encrypted model.
 * The output is the single-file app without the html/head/body wrapper, ready to publish as a private page.
 */
import { readFileSync, writeFileSync } from 'fs';
import { gunzipSync, gzipSync } from 'zlib';
import { encryptBytes, packMeshes, type SiteMeshes } from '../src/core/siteModel';

const [gzPath, password, out, meshPath, settingsPath] = process.argv.slice(2);
if (!gzPath || !password || !out) throw new Error('usage: embedSite.ts model.json.gz PASSWORD out.html [mesh.json.gz|-] [site-settings.json]');
let modelGz = new Uint8Array(readFileSync(gzPath));
if (settingsPath) {
  // site settings preset (private): stored inside the encrypted model
  const m = JSON.parse(gunzipSync(modelGz).toString('utf8'));
  m.settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
  modelGz = new Uint8Array(gzipSync(JSON.stringify(m), { level: 9 }));
}
const enc = await encryptBytes(modelGz, password);
const html = readFileSync('dist-single/index.html', 'utf8');
const head = /<head>([\s\S]*?)<\/head>/.exec(html)![1].replace(/<meta charset[^>]*>|<meta name="viewport"[^>]*>/g, '');
const body = /<body>([\s\S]*?)<\/body>/.exec(html)![1];
// display meshes: re-packed as binary (no base64 inside), gzip level 9, then encrypted
const encMesh = meshPath && meshPath !== '-'
  ? await encryptBytes(new Uint8Array(gzipSync(packMeshes(JSON.parse(gunzipSync(readFileSync(meshPath)).toString()) as SiteMeshes), { level: 9 })), password)
  : null;

writeFileSync(out, `<meta charset="utf-8">\n<script>window.__SITE_ENC__=${JSON.stringify(enc)};${encMesh ? `window.__SITE_MESH_ENC__=${JSON.stringify(encMesh)};` : ''}</script>\n${head}${body}`);
console.log(`wrote ${out} (${(readFileSync(out).length / 1e6).toFixed(2)} MB)`);
