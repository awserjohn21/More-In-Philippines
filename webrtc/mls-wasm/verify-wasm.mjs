// Verifies the *built* wasm runs a full 1:1 MLS round-trip through the real
// per-call MlsEngine API (AD-65 / M4). Complements the native `cargo test`:
// this catches wasm-only regressions (getrandom/time backends, feature flags,
// the wasm-bindgen boundary) that a native build can't.
//
// Run after `npm run build:mls`:  node mls-wasm/verify-wasm.mjs
// (wired as `npm run verify:mls`).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools";

const pkg = fileURLToPath(new URL("../src/mls-wasm-pkg/", import.meta.url));
const { default: init, MlsEngine } = await import(pkg + "mls_wasm.js");
await init({ module_or_path: await readFile(pkg + "mls_wasm_bg.wasm") });

// The engine holds only a public key and hands out its key package unsigned; the app's chat
// signer (here, the key itself) signs it.
const newUser = () => {
  const sk = generateSecretKey();
  const engine = MlsEngine.createForPubkey(getPublicKey(sk));
  engine.signedKeyPackage = (relayUrls) => {
    const { kind, tags, content, created_at } = JSON.parse(engine.createUnsignedKeyPackage(relayUrls));
    return JSON.stringify(finalizeEvent({ kind, tags, content, created_at }, sk));
  };
  return engine;
};

const relays = ["ws://localhost:8080"];
const alice = newUser();
const bob = newUser();

// Bob publishes a key package; Alice creates a group with it and sends a message.
const bobKeyPackage = bob.signedKeyPackage(relays);
const group = JSON.parse(alice.createGroup(bobKeyPackage, relays, "dm"));
const messageEvent = alice.createMessage(group.mlsGroupId, "Hi Bob!", "[]");

// Bob joins from the welcome and decrypts.
bob.joinGroup(group.welcomeRumors[0], "");
const processed = JSON.parse(bob.processMessage(messageEvent));

const roundTripOk =
  processed.type === "message" &&
  processed.content === "Hi Bob!" &&
  processed.sender === alice.publicKeyHex();
console.log(`processMessage => ${JSON.stringify(processed)} ${roundTripOk ? "OK" : "FAIL"}`);

// Group kinds: the 1:1 chat and the video-room chat are told apart only by the group's
// name, so the JOINER must see it too (it travels inside the welcome).
const nameSeenByJoiner = (engine, mlsGroupId) =>
  JSON.parse(engine.getGroups()).find((g) => g.mlsGroupId === mlsGroupId)?.name;
const dmNameOk = nameSeenByJoiner(bob, group.mlsGroupId) === "Direct message";
console.log(`dm group name seen by joiner ${dmNameOk ? "OK" : "FAIL"}`);

const carol = newUser();
const roomGroup = JSON.parse(alice.createGroup(carol.signedKeyPackage(relays), relays, "room"));
carol.joinGroup(roomGroup.welcomeRumors[0], "");
const roomNameOk = nameSeenByJoiner(carol, roomGroup.mlsGroupId) === "Room chat";
console.log(`room group name seen by joiner ${roomNameOk ? "OK" : "FAIL"}`);

// An unknown kind must fail loudly, not mint a name neither chat recognises. (Only testable
// here: building the JsError it returns can't run in a native cargo test.)
let badKindRejected = false;
try {
  alice.createGroup(newUser().signedKeyPackage(relays), relays, "Direct message");
} catch {
  badKindRejected = true;
}
console.log(`unknown group kind rejected ${badKindRejected ? "OK" : "FAIL"}`);

process.exit(roundTripOk && dmNameOk && roomNameOk && badKindRejected ? 0 : 1);
