// Integration check for AD-101 M7: drives the REAL wasm MLS engine + a REAL running Blossom
// server (this repo's own Actix backend, per "option 8") through the full encrypted-attachment
// pipeline -- encrypt -> upload -> send as a real MLS group message -> conversation-scoped
// fetch -> decrypt -- and the negative/security cases M7's AC calls for: unauthenticated GET,
// GET by a third party outside the conversation, a redirect-based SSRF probe against
// PUT /media/mirror, and a withdraw -> restore lifecycle cycle.
//
// Requires a running backend (default http://localhost:6969) whose DB has three fixture users
// (alice/bob/stranger) matching the npubs this script generates -- see the M7 ticket for the
// exact fixture SQL and how to stand one up with the local-filesystem storage fallback (no GCS
// credentials needed). Also requires outbound internet for the SSRF-redirect case (uses
// httpbin.org as an innocuous-looking public redirector) -- that one check is skipped with a
// warning if httpbin is unreachable, rather than failing the whole run.
//
// Run after `npm run build:mls`, with the server up:
//   BLOSSOM_SERVER=http://localhost:6969 \
//   DATABASE_URL=postgres://test_user:test_user@localhost:PORT/autodrafter \
//   ALICE_SK=<hex> BOB_SK=<hex> STRANGER_SK=<hex> \
//   node --experimental-strip-types mls-wasm/verify-media.ts
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { getPublicKey, finalizeEvent } from "nostr-tools";
import { buildBlossomAuth, sha256Hex } from "../src/components/Utils/blossomAuth.ts";
import * as transport from "../src/components/Utils/mlsTransport.ts";
import { secretKeySigner } from "../src/components/Utils/chatSigner.ts";

const SERVER = process.env.BLOSSOM_SERVER ?? "http://localhost:6969";
const ALICE_SK = process.env.ALICE_SK!;
const BOB_SK = process.env.BOB_SK!;
const STRANGER_SK = process.env.STRANGER_SK!;
const LOCAL_FS_BLOB_ROOT = process.env.LOCAL_FS_BLOB_ROOT ?? "./data/blob-store";
const MESSAGING_BUCKET = process.env.MESSAGING_BUCKET ?? "autovisiondrafter-messaging-001";

if (!ALICE_SK || !BOB_SK || !STRANGER_SK) {
  console.error("ALICE_SK / BOB_SK / STRANGER_SK env vars are required (hex secret keys matching the DB fixture users)");
  process.exit(2);
}

const pkg = fileURLToPath(new URL("../src/mls-wasm-pkg/", import.meta.url));
const { default: init, MlsEngine } = await import(pkg + "mls_wasm.js");
await init({ module_or_path: await readFile(pkg + "mls_wasm_bg.wasm") });

const hexToBytes = (h: string) => new Uint8Array(h.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
const signerOf = (sk: string) => secretKeySigner(hexToBytes(sk));
const tick = () => new Promise((r) => setTimeout(r, 0));

const session = (sk: string) => {
  const e = MlsEngine.createForPubkey(signerOf(sk).pubkeyHex);
  return {
    publicKeyHex: async () => e.publicKeyHex(),
    createUnsignedKeyPackage: async (r: string[]) => e.createUnsignedKeyPackage(r),
    createKeyPackage: async (r: string[]) => {
      // The engine holds only a public key; the chat signer signs its key package.
      const { kind, tags, content, created_at } = JSON.parse(e.createUnsignedKeyPackage(r));
      return JSON.stringify(await signerOf(sk).signEvent({ kind, tags, content, created_at }));
    },
    createGroup: async (kp: string, r: string[], kind = "dm") => JSON.parse(e.createGroup(kp, r, kind)),
    joinGroup: async (w: string, wid: string) => JSON.parse(e.joinGroup(w, wid)),
    createMessage: async (id: string, t: string, tagsJson = "[]") => e.createMessage(id, t, tagsJson),
    processMessage: async (j: string) => JSON.parse(e.processMessage(j)),
    getGroups: async () => JSON.parse(e.getGroups()),
    getMessages: async (id: string) => JSON.parse(e.getMessages(id)),
    encryptAttachment: async (id: string, bytes: Uint8Array, mime: string, filename: string, maxSize: number) =>
      e.encryptAttachment(id, bytes, mime, filename, maxSize),
    imetaTag: async (id: string, attachment: any, url: string) => e.imetaTag(id, attachment, url),
    decryptAttachment: async (id: string, imetaTagJson: string, ciphertext: Uint8Array) =>
      e.decryptAttachment(id, imetaTagJson, ciphertext),
  };
};

// Same in-memory fake relay as verify-relay.ts.
const fakeRelay = () => {
  const events: any[] = [];
  const subs: any[] = [];
  const tagHas = (e: any, name: string, vals: string[]) =>
    e.tags?.some((t: string[]) => t[0] === name && vals.includes(t[1]));
  const matches = (f: any, e: any) =>
    (!f.kinds || f.kinds.includes(e.kind)) &&
    (!f.authors || f.authors.includes(e.pubkey)) &&
    (!f["#p"] || tagHas(e, "p", f["#p"])) &&
    (!f["#h"] || tagHas(e, "h", f["#h"]));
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

let failures = 0;
function check(label: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${detail ? ` -- ${detail}` : ""}`);
  if (!ok) failures++;
}

// --- MLS group setup (fast, in-memory relay -- real relay behavior is already covered by
// verify-relay.ts; this script's job is the attachment pipeline, not re-proving relay I/O) ------
const relays = ["ws://fake"];
const pool = fakeRelay();
const alice = session(ALICE_SK);
const bob = session(BOB_SK);
const bobPub = await bob.publicKeyHex();

let received: any = null;
const bobInbox = transport.openInbox(
  bob as any, signerOf(BOB_SK), relays,
  { onMessage: (m: any) => (received = m) },
  pool as any,
);
await transport.publishKeyPackage(bob as any, signerOf(BOB_SK), relays, pool as any);
await tick();
const bobKp = await transport.fetchPeerKeyPackage(bobPub, relays, pool as any);
if (!bobKp) throw new Error("Alice could not fetch Bob's key package");
const group = await alice.createGroup(bobKp.eventJson, relays);
await transport.sendWelcome(group.welcomeRumors[0], bobPub, signerOf(ALICE_SK), relays, pool as any);
await tick(); await tick();
const groupId = group.mlsGroupId;

// --- 1. Full pipeline: encrypt -> upload -> send -> receive -> fetch -> decrypt --------------
const plaintext = new TextEncoder().encode(`AD-101 M7 verification blob ${Date.now()}`);
const attachment = await alice.encryptAttachment(groupId, plaintext, "text/plain", "m7-check.txt", 25_000_000);
// ArrayBuffer-backed (wasm-bindgen copies it out of wasm memory); saying so lets it be a fetch()
// body under TypeScript 5.7+, whose plain `Uint8Array` also admits SharedArrayBuffer.
const ciphertext: Uint8Array<ArrayBuffer> = attachment.ciphertext;
const ciphertextSha = attachment.ciphertextSha256();

async function uploadTo(server: string, sk: string, peerPubHex: string) {
  const skBytes = hexToBytes(sk);
  const pub = getPublicKey(skBytes);
  const auth = await buildBlossomAuth(
    "upload", sha256Hex(ciphertext), server, pub,
    (draft) => finalizeEvent(draft, skBytes),
    [["p", peerPubHex]],
  );
  const res = await fetch(`${server}/media/upload`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream", Authorization: `Nostr ${auth}` },
    body: ciphertext,
  });
  return res;
}

const uploadRes = await uploadTo(SERVER, ALICE_SK, bobPub);
check("upload accepted (200)", uploadRes.status === 200, `status=${uploadRes.status}`);
const uploadBody = await uploadRes.json() as { url: string; sha256: string };
check("uploaded sha256 matches ciphertext hash", uploadBody.sha256 === ciphertextSha);

const imetaTagJson = await alice.imetaTag(groupId, attachment, uploadBody.url);
const tagsJson = JSON.stringify([JSON.parse(imetaTagJson)]);
const messageEvent = await alice.createMessage(groupId, "", tagsJson);
await transport.sendGroupMessage(messageEvent, relays, pool as any);
await tick(); await tick();
bobInbox.close();

check("bob received the message", received?.type === "message");
const bobImetaTag = received?.tags?.find((t: string[]) => t[0] === "imeta");
check("bob's copy carries the imeta tag", !!bobImetaTag);

async function fetchFrom(server: string, sk: string, shaHex: string) {
  const skBytes = hexToBytes(sk);
  const pub = getPublicKey(skBytes);
  const auth = await buildBlossomAuth("get", shaHex, server, pub, (draft) => finalizeEvent(draft, skBytes));
  return fetch(`${server}/media/${shaHex}`, { headers: { Authorization: `Nostr ${auth}` } });
}

const bobFetchRes = await fetchFrom(SERVER, BOB_SK, ciphertextSha);
check("bob (conversation peer) can GET the blob", bobFetchRes.status === 200, `status=${bobFetchRes.status}`);
const bobCiphertext = new Uint8Array(await bobFetchRes.arrayBuffer());
check("fetched ciphertext hash matches", sha256Hex(bobCiphertext) === ciphertextSha);

const bobPlaintext: Uint8Array = await bob.decryptAttachment(groupId, JSON.stringify(bobImetaTag), bobCiphertext);
check(
  "decrypted plaintext is byte-identical to the original",
  Buffer.from(bobPlaintext).equals(Buffer.from(plaintext)),
);

// --- 2. Negative / security tests -------------------------------------------------------------
const unauthRes = await fetch(`${SERVER}/media/${ciphertextSha}`);
check("unauthenticated GET is refused", unauthRes.status === 401, `status=${unauthRes.status}`);

const strangerRes = await fetchFrom(SERVER, STRANGER_SK, ciphertextSha);
check(
  "GET by a third party outside the conversation is refused",
  strangerRes.status === 403,
  `status=${strangerRes.status}`,
);

const wrongHashRes = await fetchFrom(SERVER, BOB_SK, "0".repeat(64));
check(
  "GET with a mismatched/unknown hash is refused",
  wrongHashRes.status === 401 || wrongHashRes.status === 404,
  `status=${wrongHashRes.status}`,
);

// --- 3. SSRF: initial-host check vs. a redirect-based bypass ------------------------------------
// The mirror handler validates the INITIAL target's resolved IP and never follows redirects
// (`reqwest::redirect::Policy::none()`). This checks that a URL which *looks* public but
// 302-redirects to a loopback address doesn't sneak a mirror through -- checking only the
// initial host is the common way SSRF guards quietly fail (M7's own AC calls this out).
async function mirrorFrom(server: string, sk: string, targetUrl: string, peerPubHex: string) {
  const skBytes = hexToBytes(sk);
  const pub = getPublicKey(skBytes);
  // The claimed hash doesn't need to be real for a rejected mirror -- the request never gets
  // far enough to check it against fetched bytes.
  const auth = await buildBlossomAuth(
    "upload", "1".repeat(64), server, pub,
    (draft) => finalizeEvent(draft, skBytes),
    [["p", peerPubHex]],
  );
  return fetch(`${server}/media/mirror`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Nostr ${auth}` },
    body: JSON.stringify({ url: targetUrl }),
  });
}

try {
  const probe = await fetch("https://httpbin.org/status/200", { signal: AbortSignal.timeout(4000) });
  if (probe.ok) {
    const redirectTarget = "https://httpbin.org/redirect-to?url=http://127.0.0.1:1/blocked&status_code=302";
    const redirectRes = await mirrorFrom(SERVER, ALICE_SK, redirectTarget, bobPub);
    check(
      "mirror pointed at a public URL that redirects to loopback is refused (not followed)",
      !redirectRes.ok,
      `status=${redirectRes.status}`,
    );
  } else {
    console.log("SKIP mirror-redirect SSRF case -- httpbin.org not reachable from this environment");
  }
} catch {
  console.log("SKIP mirror-redirect SSRF case -- no outbound internet in this environment");
}

const directLoopbackRes = await mirrorFrom(SERVER, ALICE_SK, "http://127.0.0.1:1/blocked", bobPub);
check(
  "mirror pointed directly at a loopback address is refused",
  !directLoopbackRes.ok,
  `status=${directLoopbackRes.status}`,
);

// --- 4. Lifecycle: withdraw makes GET refuse it without touching storage; restore reverses it --
// No automated withdraw/restore trigger exists yet (that's flagged, unimplemented follow-up
// work -- see the M7 ticket); this simulates one arriving by setting `withdrawn_at` directly,
// via `psql` (docker exec, matching the throwaway-Postgres setup this script's README section
// uses) rather than adding a `pg` npm dependency just for one verify script.
const { execSync } = await import("node:child_process");
const PSQL_CONTAINER = process.env.PSQL_CONTAINER ?? "";
const runSql = (sql: string) => {
  if (PSQL_CONTAINER) {
    execSync(`docker exec -i ${PSQL_CONTAINER} psql -U test_user -d autodrafter -c "${sql}"`, { stdio: "pipe" });
  } else {
    execSync(`psql "${process.env.DATABASE_URL}" -c "${sql}"`, { stdio: "pipe" });
  }
};

const localPath = `${LOCAL_FS_BLOB_ROOT}/${MESSAGING_BUCKET}/${ciphertextSha}`;
const existedBeforeWithdraw = existsSync(localPath);

runSql(`UPDATE blobs SET withdrawn_at = now() WHERE sha256 = '${ciphertextSha}';`);
const withdrawnRes = await fetchFrom(SERVER, BOB_SK, ciphertextSha);
check("withdrawn blob refuses GET", withdrawnRes.status === 404, `status=${withdrawnRes.status}`);
check(
  "withdrawal does not touch the underlying storage object",
  existedBeforeWithdraw && existsSync(localPath),
);

runSql(`UPDATE blobs SET withdrawn_at = NULL WHERE sha256 = '${ciphertextSha}';`);
const restoredRes = await fetchFrom(SERVER, BOB_SK, ciphertextSha);
check("restoring (clearing withdrawn_at) makes it servable again", restoredRes.status === 200, `status=${restoredRes.status}`);

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
