// Integration check for M3 (AD-65): drives the REAL mlsTransport module + REAL
// wasm MLS engines through a full 1:1 flow over an in-memory fake relay.
// Bob publishes a key package -> Alice fetches it -> Alice creates a group and
// gift-wraps a welcome -> Bob's inbox unwraps + joins -> Alice sends a group
// message -> Bob's inbox decrypts it. Asserts Bob reads "Hi Bob!".
//
// Run after `npm run build:mls`:
//   node --experimental-strip-types mls-wasm/verify-relay.ts
// (wired as `npm run verify:mls-relay`). mlsTransport only imports nostr-tools at
// runtime (its mlsEngine import is type-only) plus relayScoring (also pure) --
// its relay-discovery half (fetchDmRelays/DEFAULT_RELAYS, which live in the
// browser-coupled NostrUtilsGlobal) is injected by the caller via
// resolveMlsRelays' RelayDiscovery param instead of imported directly, so
// Node type-stripping alone is enough to load this module.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import * as transport from "../src/components/Utils/mlsTransport.ts";

const pkg = fileURLToPath(new URL("../src/mls-wasm-pkg/", import.meta.url));
const { default: init, MlsEngine } = await import(pkg + "mls_wasm.js");
await init({ module_or_path: await readFile(pkg + "mls_wasm_bg.wasm") });

// --- helpers ---------------------------------------------------------------
const secretHex = () =>
  [...crypto.getRandomValues(new Uint8Array(32))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const hexToBytes = (h: string) =>
  new Uint8Array(h.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
const tick = () => new Promise((r) => setTimeout(r, 0));

// Wrap a wasm MlsEngine into the async MlsSession shape (what createEngine does
// in mlsEngine.ts, minus the browser `?url` wasm load).
const session = (sk: string) => {
  const e = MlsEngine.create(sk);
  return {
    publicKeyHex: async () => e.publicKeyHex(),
    createKeyPackage: async (r: string[]) => e.createKeyPackage(r),
    createGroup: async (kp: string, r: string[], kind = "dm") => JSON.parse(e.createGroup(kp, r, kind)),
    joinGroup: async (w: string, wid: string) => JSON.parse(e.joinGroup(w, wid)),
    createMessage: async (id: string, t: string) => e.createMessage(id, t, "[]"),
    processMessage: async (j: string) => JSON.parse(e.processMessage(j)),
    getGroups: async () => JSON.parse(e.getGroups()),
    getMessages: async (id: string) => JSON.parse(e.getMessages(id)),
    // Not exercised here, but part of MlsSession (same pass-throughs as verify-media.ts /
    // verify-reload.ts), so this adapter type-checks against what mlsTransport expects.
    exportSnapshot: async () => e.exportSnapshot(),
    encryptAttachment: async (id: string, bytes: Uint8Array, mime: string, filename: string, maxSize: number) =>
      e.encryptAttachment(id, bytes, mime, filename, maxSize),
    imetaTag: async (id: string, attachment: any, url: string) => e.imetaTag(id, attachment, url),
    decryptAttachment: async (id: string, imetaTagJson: string, ciphertext: Uint8Array) =>
      e.decryptAttachment(id, imetaTagJson, ciphertext),
  };
};

// Minimal relay: stores events, replays matching stored events to new subs
// (like a real relay), and pushes live matches to open subs.
const fakeRelay = () => {
  const events: any[] = [];
  const subs: any[] = [];
  const tagHas = (e: any, name: string, vals: string[]) =>
    e.tags?.some((t: string[]) => t[0] === name && vals.includes(t[1]));
  const matches = (f: any, e: any) =>
    (!f.kinds || f.kinds.includes(e.kind)) &&
    (!f.authors || f.authors.includes(e.pubkey)) &&
    (!f["#p"] || tagHas(e, "p", f["#p"])) &&
    (!f["#h"] || tagHas(e, "h", f["#h"])) &&
    // Honoured like a real relay, so the inbox's bounded invite lookback is
    // exercised against real NIP-59 wraps (back-dated up to 2 days).
    (f.since === undefined || e.created_at >= f.since);
  return {
    publish(_relays: string[], event: any) {
      events.push(event);
      for (const s of subs) if (matches(s.filter, event)) s.handlers.onevent(event);
      return [Promise.resolve("")];
    },
    subscribeMany(_relays: string[], filter: any, handlers: any) {
      const s = { filter, handlers };
      subs.push(s);
      for (const e of events) if (matches(filter, e)) handlers.onevent(e);
      handlers.oneose?.();
      return { close() { const i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); } };
    },
  };
};

// --- flow ------------------------------------------------------------------
const relays = ["ws://fake"];
const pool = fakeRelay();
const aliceSk = secretHex();
const bobSk = secretHex();
const alice = session(aliceSk);
const bob = session(bobSk);
const alicePub = await alice.publicKeyHex();
const bobPub = await bob.publicKeyHex();

let received: any = null;
let joined = false;
const bobInbox = transport.openInbox(
  bob, bobPub, hexToBytes(bobSk), relays,
  { onMessage: (m) => (received = m), onGroupJoined: () => (joined = true) },
  pool as any,
);

await transport.publishKeyPackage(bob, relays, pool as any);
await tick();
const bobKp = await transport.fetchPeerKeyPackage(bobPub, relays, pool as any);
if (!bobKp) throw new Error("Alice could not fetch Bob's key package");

const group = await alice.createGroup(bobKp.eventJson, relays);
await transport.sendWelcome(group.welcomeRumors[0], bobPub, hexToBytes(aliceSk), relays, pool as any);
await tick(); await tick(); // let Bob unwrap + join + subscribe

const messageEvent = await alice.createMessage(group.mlsGroupId, "Hi Bob!");
await transport.sendGroupMessage(messageEvent, relays, pool as any);
await tick(); await tick(); // let Bob decrypt

bobInbox.close();

const ok =
  joined &&
  received &&
  received.type === "message" &&
  received.content === "Hi Bob!" &&
  received.sender === alicePub;
console.log(`inbox joined=${joined} received=${JSON.stringify(received)} ${ok ? "OK" : "FAIL"}`);
process.exit(ok ? 0 : 1);
