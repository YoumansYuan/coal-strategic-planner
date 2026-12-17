/** HiGHS .wasm, gzipped + base64 at build time (see highsNoWasmUrl.ts). */
declare module 'virtual:highs-wasm-gz' {
  const b64: string;
  export default b64;
}
