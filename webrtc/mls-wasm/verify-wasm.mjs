// Verifies the *built* wasm actually runs an MLS round-trip (AD-65 / M1).
// Complements the native `cargo test`: this catches wasm-only regressions
// (getrandom/time backends, feature flags) that a native build can't.
//
// Run after `npm run build:mls`:  node mls-wasm/verify-wasm.mjs
// (wired as `npm run verify:mls`).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const pkg = fileURLToPath(new URL("../src/mls-wasm-pkg/", import.meta.url));
const { default: init, mls_self_test } = await import(pkg + "mls_wasm.js");
await init({ module_or_path: await readFile(pkg + "mls_wasm_bg.wasm") });

const out = await mls_self_test();
const ok = out === "Hi Bob!";
console.log(`mls_self_test() => ${JSON.stringify(out)} ${ok ? "OK" : "FAIL"}`);
process.exit(ok ? 0 : 1);
