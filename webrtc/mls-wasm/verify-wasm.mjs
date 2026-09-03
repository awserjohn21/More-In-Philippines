// Verifies the *built* wasm runs a full 1:1 MLS round-trip through the real
// per-call MlsEngine API (AD-65 / M4). Complements the native `cargo test`:
// this catches wasm-only regressions (getrandom/time backends, feature flags,
// the wasm-bindgen boundary) that a native build can't.
//
// Run after `npm run build:mls`:  node mls-wasm/verify-wasm.mjs
// (wired as `npm run verify:mls`).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const pkg = fileURLToPath(new URL("../src/mls-wasm-pkg/", import.meta.url));
const { default: init, MlsEngine } = await import(pkg + "mls_wasm.js");
await init({ module_or_path: await readFile(pkg + "mls_wasm_bg.wasm") });

// Random 32-byte secp256k1 secret keys (hex).
const secretHex = () =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

const relays = ["ws://localhost:8080"];
const alice = MlsEngine.create(secretHex());
const bob = MlsEngine.create(secretHex());

// Bob publishes a key package; Alice creates a group with it and sends a message.
const bobKeyPackage = bob.createKeyPackage(relays);
const group = JSON.parse(alice.createGroup(bobKeyPackage, relays));
const messageEvent = alice.createMessage(group.mlsGroupId, "Hi Bob!", "[]");

// Bob joins from the welcome and decrypts.
bob.joinGroup(group.welcomeRumors[0], "");
const processed = JSON.parse(bob.processMessage(messageEvent));

const ok =
  processed.type === "message" &&
  processed.content === "Hi Bob!" &&
  processed.sender === alice.publicKeyHex();
console.log(`processMessage => ${JSON.stringify(processed)} ${ok ? "OK" : "FAIL"}`);
process.exit(ok ? 0 : 1);
