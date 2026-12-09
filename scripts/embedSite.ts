/**
 * Private build with an embedded, password-encrypted site model (output holds site data: never commit it).
 *   npx vite build -c vite.single.config.ts && npx tsx scripts/embedSite.ts model.json.gz PASSWORD out.html
 * The output is the single-file app without the html/head/body wrapper, ready to publish as a private page.
 */
import { readFileSync, writeFileSync } from 'fs';
import { encryptBytes } from '../src/core/siteModel';

const [gzPath, password, out] = process.argv.slice(2);
if (!gzPath || !password || !out) throw new Error('usage: embedSite.ts model.json.gz PASSWORD out.html');
const enc = await encryptBytes(new Uint8Array(readFileSync(gzPath)), password);
const html = readFileSync('dist-single/index.html', 'utf8');
const head = /<head>([\s\S]*?)<\/head>/.exec(html)![1].replace(/<meta charset[^>]*>|<meta name="viewport"[^>]*>/g, '');
const body = /<body>([\s\S]*?)<\/body>/.exec(html)![1];
writeFileSync(out, `<script>window.__SITE_ENC__=${JSON.stringify(enc)};</script>\n${head}${body}`);
console.log(`wrote ${out} (${(readFileSync(out).length / 1e6).toFixed(2)} MB)`);
