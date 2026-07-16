// Jest stub for the wasm-pack glue (src/mls-wasm-pkg/mls_wasm.js), which is a
// generated ESM module that can't run in jsdom. Tests that exercise MLS mock
// `mlsEngine` directly; this stub only needs to make the import graph loadable
// (e.g. useChat -> mlsChatSocket -> mlsEngine). Real MLS behavior is covered by
// `npm run verify:mls` / `verify:mls-relay`.
export default function init(): Promise<unknown> {
  return Promise.resolve({});
}
export class MlsEngine {}
