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
import { finalizeEvent, nip44 } from "nostr-tools";
import * as transport from "../src/components/Utils/mlsTransport.ts";
import { extensionSigner, secretKeySigner, type ChatSigner } from "../src/components/Utils/chatSigner.ts";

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
const session = (signer: ChatSigner) => {
  const e = MlsEngine.createForPubkey(signer.pubkeyHex);
  return {
    publicKeyHex: async () => e.publicKeyHex(),
    createUnsignedKeyPackage: async (r: string[]) => e.createUnsignedKeyPackage(r),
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

// A NIP-07 extension backed by a real key, doing what nos2x's background.js does, so the
// extension signer runs its real NIP-59 path against the real engine and transport.
const fakeExtensionSigner = (skHex: string) => {
  const sk = hexToBytes(skHex);
  const provider = {
    signEvent: async (t: any) => finalizeEvent(t, sk),
    nip44: {
      encrypt: async (peer: string, text: string) => nip44.encrypt(text, nip44.getConversationKey(sk, peer)),
      decrypt: async (peer: string, text: string) => nip44.decrypt(text, nip44.getConversationKey(sk, peer)),
    },
  };
  return extensionSigner(provider, secretKeySigner(sk).pubkeyHex);
};
const nsec = (skHex: string) => secretKeySigner(hexToBytes(skHex));

// --- flow ------------------------------------------------------------------
// Alice invites Bob and sends "Hi Bob!", once per pairing of login kinds: an extension user and a
// private-key user must be able to start a chat in either direction.
const run = async (label: string, aliceSigner: ChatSigner, bobSigner: ChatSigner): Promise<boolean> => {
  const relays = ["ws://fake"];
  const pool = fakeRelay();
  const alice = session(aliceSigner);
  const bob = session(bobSigner);
  const alicePub = await alice.publicKeyHex();
  const bobPub = await bob.publicKeyHex();

  let received: any = null;
  let joined = false;
  const bobInbox = transport.openInbox(
    bob as any, bobSigner, relays,
    { onMessage: (m) => (received = m), onGroupJoined: () => (joined = true) },
    pool as any,
  );

  await transport.publishKeyPackage(bob as any, bobSigner, relays, pool as any);
  await tick();
  const bobKp = await transport.fetchPeerKeyPackage(bobPub, relays, pool as any);
  if (!bobKp) throw new Error(`${label}: Alice could not fetch Bob's key package`);

  const group = await alice.createGroup(bobKp.eventJson, relays);
  await transport.sendWelcome(group.welcomeRumors[0], bobPub, aliceSigner, relays, pool as any);
  for (let i = 0; i < 6; i++) await tick(); // let Bob unwrap (extension calls are async) + join + subscribe

  const messageEvent = await alice.createMessage(group.mlsGroupId, "Hi Bob!");
  await transport.sendGroupMessage(messageEvent, relays, pool as any);
  for (let i = 0; i < 4; i++) await tick(); // let Bob decrypt

  bobInbox.close();

  const ok =
    joined &&
    received &&
    received.type === "message" &&
    received.content === "Hi Bob!" &&
    received.sender === alicePub;
  console.log(`${label}: inbox joined=${joined} received=${JSON.stringify(received)} ${ok ? "OK" : "FAIL"}`);
  return Boolean(ok);
};

const results = [
  await run("private key -> private key", nsec(secretHex()), nsec(secretHex())),
  await run("extension -> private key", fakeExtensionSigner(secretHex()), nsec(secretHex())),
  await run("private key -> extension", nsec(secretHex()), fakeExtensionSigner(secretHex())),
];
process.exit(results.every(Boolean) ? 0 : 1);
