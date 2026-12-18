import type { Plugin } from 'vite';

/** The page passes the HiGHS .wasm bytes to the worker (wasmBinary), so the URL HiGHS would build for its .wasm
 * file must not make the bundler inline a second copy of the 4 MB file into the worker. */
export const highsNoWasmUrl = (): Plugin => ({
  name: 'highs-no-wasm-url',
  transform(code, id) {
    if (!/highs[\\/]build[\\/]highs\.mjs$/.test(id)) return null;
    const out = code.replace('new URL("highs.wasm",import.meta.url).href', '"highs.wasm"');
    if (out === code) this.error('highs.mjs changed: the wasm URL to remove was not found');
    return { code: out, map: null };
  },
});

/** `virtual:highs-wasm-gz`: the HiGHS .wasm, gzipped and base64-encoded at build time (1.8 MB in the page instead
 * of 5.3 MB); the page unzips it with DecompressionStream before sending it to the worker. */
export const highsWasmGz = (): Plugin => ({
  name: 'highs-wasm-gz',
  resolveId: (id) => (id === 'virtual:highs-wasm-gz' ? '\0highs-wasm-gz' : null),
  async load(id) {
    if (id !== '\0highs-wasm-gz') return null;
    const { readFileSync } = await import('node:fs');
    const { gzipSync } = await import('node:zlib');
    const { createRequire } = await import('node:module');
    const wasm = readFileSync(createRequire(import.meta.url).resolve('highs/runtime'));
    return `export default ${JSON.stringify(gzipSync(wasm, { level: 9 }).toString('base64'))};`;
  },
});

/** KaTeX lists each font three times (woff2, woff, ttf) and the single-file build would inline all three (1.1 MB of
 * the page). Every browser this app runs in reads woff2, so keep only that one. */
export const katexWoff2Only = (): Plugin => ({
  name: 'katex-woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/katex[\\/]dist[\\/]katex(\.min)?\.css$/.test(id)) return null;
    const out = code.replace(/,url\([^)]*\.woff\) format\("woff"\)/g, '').replace(/,url\([^)]*\.ttf\) format\("truetype"\)/g, '');
    if (out === code) this.error('katex css changed: the woff / ttf sources to remove were not found');
    return { code: out, map: null };
  },
});
