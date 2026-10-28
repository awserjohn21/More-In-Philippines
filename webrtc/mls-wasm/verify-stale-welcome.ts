// Verifies mlsTransport's stale-welcome rejection with REAL wasm MLS engines
// and REAL nip59 gift-wrap crypto (AD-65 live-bug fix) — deliberately not
// mocked, since the bug this guards is a real nostr-tools behavior: NIP-59
// randomizes the outer gift-wrap's own `created_at` up to ~2 days in the past
// (`randomNow()` in nip59.js), so staleness must be checked on the UNWRAPPED
// rumor's real created_at, never the wrap's. A mock could hide that entirely.
//
// Run after `npm run build:mls`:
//   node --experimental-strip-types mls-wasm/verify-stale-welcome.ts
// (wired as `npm run verify:mls-stale-welcome`).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { nip59 } from "nostr-tools";
import * as transport from "../src/components/Utils/mlsTransport.ts";
import { secretKeySigner } from "../src/components/Utils/chatSigner.ts";

const pkg = fileURLToPath(new URL("../src/mls-wasm-pkg/", import.meta.url));
const { default: init, MlsEngine } = await import(pkg + "mls_wasm.js");
await init({ module_or_path: await readFile(pkg + "mls_wasm_bg.wasm") });

const secretHex = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
const hexToBytes = (h: string) => new Uint8Array(h.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
const signerOf = (sk: string) => secretKeySigner(hexToBytes(sk));

const session = (sk: string) => {
  const e = MlsEngine.createForPubkey(signerOf(sk).pubkeyHex);
  return {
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

// Fake relay identical in shape to verify-relay.ts's (publish -> live subs only;
// no `since` support needed here since we're testing the client-side check).
const fakeRelay = () => {
  const subs: any[] = [];
  const tagHas = (e: any, name: string, vals: string[]) =>
    e.tags?.some((t: string[]) => t[0] === name && vals.includes(t[1]));
  const matches = (f: any, e: any) =>
    (!f.kinds || f.kinds.includes(e.kind)) && (!f["#p"] || tagHas(e, "p", f["#p"]));
  return {
    publish(_relays: string[], event: any) {
      for (const s of subs) if (matches(s.filter, event)) s.handlers.onevent(event);
      return [Promise.resolve("")];
    },
    subscribeMany(_relays: string[], filter: any, handlers: any) {
      const s = { filter, handlers };
      subs.push(s);
      handlers.oneose?.();
      return { close() { const i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); } };
    },
  };
};

const relays = ["ws://fake"];
const pool = fakeRelay();
const aliceSk = secretHex();
const bobSk = secretHex();
const alice = session(aliceSk);
const bob = session(bobSk);
const bobPub = await bob.publicKeyHex();

let joined = false;
transport.openInbox(bob as any, signerOf(bobSk), relays, { onGroupJoined: () => (joined = true) }, pool as any);

// Real group creation (real wasm), but we hand-craft the OUTER gift-wrap
// ourselves with a stale inner rumor `created_at`, exactly reproducing what an
// old, dead welcome from a prior (unpersisted) session looks like on the wire.
const bobKp = await bob.createKeyPackage(relays);
const group = await alice.createGroup(bobKp, relays);
const rumor = JSON.parse(group.welcomeRumors[0]);
const staleRumor = { ...rumor, created_at: Math.floor(Date.now() / 1000) - 90_000 }; // way past the 24h threshold
const staleWrap = nip59.wrapEvent(staleRumor, hexToBytes(aliceSk), bobPub);

pool.publish(relays, staleWrap);
await new Promise((r) => setTimeout(r, 0));

const staleRejected = !joined && (await bob.getGroups()).length === 0;
console.log(`stale welcome rejected: joined=${joined} groups=${(await bob.getGroups()).length} ${staleRejected ? "OK" : "FAIL"}`);

// Now the SAME group's real (fresh) welcome must still succeed normally.
await transport.sendWelcome(group.welcomeRumors[0], bobPub, signerOf(aliceSk), relays, pool as any);
await new Promise((r) => setTimeout(r, 0));

const freshAccepted = joined && (await bob.getGroups()).length === 1;
console.log(`fresh welcome accepted: joined=${joined} groups=${(await bob.getGroups()).length} ${freshAccepted ? "OK" : "FAIL"}`);

process.exit(staleRejected && freshAccepted ? 0 : 1);
