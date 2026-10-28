// Verifies the MLS snapshot export/import round-trip with REAL wasm MLS
// engines (AD-65 M2 phase 3) — not just the Rust-native test in
// storage/persist.rs. Proves the reload scenario end-to-end: Alice's engine is
// exported, thrown away, and rebuilt from only the exported bytes, then must
// still decrypt a NEW message from Bob (who was never reloaded) — the actual
// bug this persistence work exists to fix (session-only MLS state discarding
// key material on every page reload).
//
// Run after `npm run build:mls`:
//   node --experimental-strip-types mls-wasm/verify-reload.ts
// (wired as `npm run verify:mls-reload`). Loads the wasm pkg directly rather
// than through mlsEngine.ts, whose `?url` wasm import is a Vite-only construct
// (mirrors verify-relay.ts / verify-stale-welcome.ts's own loading pattern).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { secretKeySigner } from "../src/components/Utils/chatSigner.ts";

const pkg = fileURLToPath(new URL("../src/mls-wasm-pkg/", import.meta.url));
const { default: init, MlsEngine } = await import(pkg + "mls_wasm.js");
await init({ module_or_path: await readFile(pkg + "mls_wasm_bg.wasm") });

const secretHex = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

const hexToBytes = (h: string) => new Uint8Array(h.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
const signerOf = (sk: string) => secretKeySigner(hexToBytes(sk));

const session = (e: any, sk: string) => ({
  publicKeyHex: async () => e.publicKeyHex(),
  createKeyPackage: async (r: string[]) => {
    // The engine holds only a public key; the chat signer signs its key package.
    const { kind, tags, content, created_at } = JSON.parse(e.createUnsignedKeyPackage(r));
    return JSON.stringify(await signerOf(sk).signEvent({ kind, tags, content, created_at }));
  },
  createGroup: async (kp: string, r: string[], kind = "dm") => JSON.parse(e.createGroup(kp, r, kind)),
  joinGroup: async (w: string, wid: string) => JSON.parse(e.joinGroup(w, wid)),
  createMessage: async (id: string, t: string) => e.createMessage(id, t, "[]"),
  processMessage: async (j: string) => JSON.parse(e.processMessage(j)),
  getGroups: async () => JSON.parse(e.getGroups()),
  getMessages: async (id: string) => JSON.parse(e.getMessages(id)),
  exportSnapshot: async () => e.exportSnapshot(),
});

const relays = ["ws://localhost:8080"];
const aliceSk = secretHex();
const bobSk = secretHex();

let alice = session(MlsEngine.createForPubkey(signerOf(aliceSk).pubkeyHex), aliceSk);
const bob = session(MlsEngine.createForPubkey(signerOf(bobSk).pubkeyHex), bobSk);

// Alice creates a group with Bob and sends a first message before any
// snapshotting happens.
const bobKp = await bob.createKeyPackage(relays);
const group = await alice.createGroup(bobKp, relays);
await bob.joinGroup(group.welcomeRumors[0], "");

const firstMessage = await alice.createMessage(group.mlsGroupId, "before reload");
await bob.processMessage(firstMessage);

// --- "reload": export Alice's snapshot, then build a BRAND NEW engine from
// only those bytes. The original `alice` object is discarded entirely,
// mirroring what a page reload does today (a fresh MdkMemoryStorage).
const snapshot = await alice.exportSnapshot();
if (!snapshot || snapshot.length === 0) throw new Error("exportSnapshot returned empty");
alice = session(MlsEngine.createForPubkeyWithSnapshot(signerOf(aliceSk).pubkeyHex, snapshot), aliceSk);

// (a) Known state survived the reload.
const groups = await alice.getGroups();
const groupsOk = groups.length === 1 && groups[0].mlsGroupId === group.mlsGroupId;
console.log(`reloaded groups intact: ${JSON.stringify(groups)} ${groupsOk ? "OK" : "FAIL"}`);

// The exact regression this guards: message HISTORY (as opposed to just the
// group/key material) surviving a reload, with a real, non-empty id each --
// mlsChatSocket.ts's loadHistory() needs that id for React keys/dedup when
// replaying this via onHistory after recognizing a restored group.
const messages = await alice.getMessages(group.mlsGroupId);
const messagesOk =
  messages.length === 1 &&
  messages[0].content === "before reload" &&
  typeof messages[0].id === "string" &&
  messages[0].id.length > 0;
console.log(`reloaded messages intact: ${JSON.stringify(messages)} ${messagesOk ? "OK" : "FAIL"}`);

// (b) The real-world case: Bob (never reloaded) sends a NEW message after
// Alice's reload, and reloaded Alice must still decrypt it — proving the
// restored key material is actually usable, not just metadata.
const secondMessage = await bob.createMessage(group.mlsGroupId, "after reload");
const processed = await alice.processMessage(secondMessage);
const decryptOk = processed.type === "message" && processed.content === "after reload";
console.log(`reloaded engine decrypts new message: ${JSON.stringify(processed)} ${decryptOk ? "OK" : "FAIL"}`);

process.exit(groupsOk && messagesOk && decryptOk ? 0 : 1);
