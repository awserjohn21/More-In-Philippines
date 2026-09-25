/**
 * mlsTransport — Nostr relay I/O for Marmot/MLS events (AD-65 / M3).
 *
 * Split of responsibilities: the wasm `mlsEngine` does all MLS crypto and
 * produces/consumes MLS events as JSON; this module moves those events over
 * Nostr relays and does the NIP-59 gift-wrapping of welcomes. It holds no MLS
 * state.
 *
 * Wire protocol (Marmot / NIP-EE):
 *  - Key package  — kind 30443, published to the user's relays.
 *  - Welcome      — kind 444 rumor, NIP-59 gift-wrapped as kind 1059 to the peer.
 *  - Group message— kind 445 (built + signed by mdk), tagged `h` = nostr group id.
 *
 * Functions take the relay `pool` and `relays` explicitly (and the user's secret
 * key where signing is needed) so they're pure and testable with an in-memory
 * fake relay. M5 supplies the real pool/relays/nsec (from AuthContext) when it
 * wraps this in the ChatSocket contract + useChat. No persistence (M2 deferred).
 */
import { SimplePool, nip59, type Event as NostrEvent, type Filter } from "nostr-tools";
import type { MlsSession } from "./mlsEngine";
import { rankRelays } from "./relayScoring.ts";

const KIND_KEY_PACKAGE = 30443;
const KIND_WELCOME = 444;
const KIND_GROUP_MESSAGE = 445;
const KIND_GIFT_WRAP = 1059;

const EOSE_TIMEOUT_MS = 4_000;
/**
 * Per-relay publish cap. `pool.publish` returns one promise per relay, and a
 * relay that never settles (e.g. an unreachable LAN relay) would otherwise pin
 * `Promise.all`/`allSettled` to the browser's ~30s+ default WebSocket connect
 * timeout. We treat any relay that doesn't settle within this window as a
 * rejection so publishing proceeds as soon as the reachable relays answer.
 */
const PUBLISH_RELAY_TIMEOUT_MS = 4_500;
/**
 * Bounds how long a recipient can be offline/unopened before a sender's
 * welcome becomes permanently undeliverable — a live client test found a
 * lawyer's genuinely-first welcome silently dropped at 836s old under the
 * previous 180s (3 minute) threshold, because their session simply hadn't
 * reconnected yet. 24h covers a recipient offline overnight or through a
 * workday, while still filtering genuinely ancient dev/test leftovers (the
 * same test also correctly dropped a ~29-day-old welcome at this threshold).
 *
 * Widening this is safe: rejecting an old welcome here only avoids ever
 * calling `joinGroup` on it, and a welcome whose conversation really IS dead
 * would just fail that call once and get cached as a permanent failure by
 * mdk-core anyway (see the rejection site below) — this constant doesn't
 * change that outcome, it only changes whether we make the attempt at all.
 * `STALE_KEY_PACKAGE_MAX_AGE_S` (mlsChatSocket.ts) is a different, unrelated
 * threshold — it governs whether a *sender* can start a NEW handshake against
 * a peer's key package, which does require the peer's session to be live
 * right now, and is intentionally left tight.
 *
 * NOTE: this MUST be checked on the UNWRAPPED RUMOR's `created_at`, never on
 * the outer kind-1059 gift-wrap event's own timestamp. NIP-59 deliberately
 * randomizes the wrap's `created_at` up to ~2 days in the past (see nip59.js's
 * `randomNow`) as an anti-correlation privacy measure — a relay-side `since`
 * filter on the wrap itself would discard genuinely fresh welcomes essentially
 * at random (confirmed by a failing verify:mls-relay run before this comment
 * was written). The rumor's own `created_at`, set by mdk-core's `EventBuilder`
 * to the real time the group was created, is unaffected by that randomization
 * and only visible after decryption — hence a client-side check here, not a
 * relay filter.
 */
const STALE_WELCOME_MAX_AGE_S = 24 * 60 * 60;
/** How often the inbox re-logs its relay connection status while open — see
 * the recurring `logConnectionStatus` call in `openInbox`. */
const CONNECTION_STATUS_LOG_INTERVAL_MS = 5 * 60_000;
/**
 * How long `fetchPeerKeyPackage` keeps listening after seeing a key package
 * that clears `minCreatedAtSec`, in case a genuinely newer one from another
 * relay is still in flight. Without this, the fetch resolved on the FIRST
 * event to pass the freshness bar, and relay delivery order is not
 * newest-first — so right after a peer's logout/relogin, their stale
 * pre-logout package (still under the freshness threshold) could win the
 * race against their brand-new one simply by arriving first, even though the
 * old package's private key material no longer exists on the peer's fresh
 * engine. Re-armed on every improving candidate, so this only adds latency
 * while a race is actually in progress — a single relay with one matching
 * package still resolves as soon as it arrives plus this window's worth of
 * quiet.
 */
const KEY_PACKAGE_SETTLE_MS = 700;

/** The slice of SimplePool this module uses — lets tests inject a fake relay. */
export interface RelayPool {
  publish(relays: string[], event: NostrEvent): Promise<string>[];
  subscribeMany(
    relays: string[],
    filter: Filter,
    handlers: { onevent: (e: NostrEvent) => void; oneose?: () => void },
  ): { close: () => void };
}

let sharedPool: RelayPool | null = null;
/**
 * Process-wide SimplePool (default); tests pass their own {@link RelayPool}.
 *
 * `enableReconnect`/`enablePing` turn on the library's own exponential-backoff
 * reconnection and ping/pong health-checks for every relay this pool touches
 * — matches `nostrDmSocket.ts`'s pool (T3). Without this, a relay connection
 * that goes idle-dead (e.g. a NAT/mobile-carrier silently dropping a long-idle
 * WebSocket with no close frame) never gets detected or redialed: the pool
 * still thinks it's live, subscriptions on it never fire again, and publishes
 * against it silently hang/fail. Since the gift-wrap inbox subscription
 * (`mlsInboxShared.ts`) is opened once per login and never re-issued on its
 * own, a message that only ever landed on that one dropped relay would
 * otherwise sit there unread for the rest of the session, even after that
 * relay becomes reachable again. This was the root cause of a real report — a
 * client's backgrounded tab going silent after ~20-30min idle while the
 * lawyer's actively-used tab kept working, because only the backgrounded
 * side's connection ever went idle long enough to hit this.
 */
export function defaultPool(): RelayPool {
  if (!sharedPool) {
    sharedPool = new SimplePool({ enableReconnect: true, enablePing: true }) as unknown as RelayPool;
  }
  return sharedPool;
}

/**
 * How many relays to keep after ranking. Every publish/subscribe fan-out then
 * runs against the few fastest reachable relays instead of the full unranked
 * union (which could be ~12, including slow or dead ones), so no single slow
 * relay pins the whole operation.
 */
const MLS_RELAY_COUNT = 4;

/**
 * The relay-discovery half of {@link resolveMlsRelays}, injected by the caller
 * rather than imported directly -- `fetchDmRelays`/`DEFAULT_RELAYS` live in
 * `NostrUtilsGlobal`, which also statically imports the Zustand `NostrStates`
 * store and `AuthContext`. This module's own doc comment promises its
 * functions are "pure and testable"; a static import of that module would
 * break that (and did break `verify-relay.ts`, which loads this module under
 * plain Node with no browser globals available).
 */
export interface RelayDiscovery {
  fetchDmRelays: (pubkeyHex: string) => Promise<string[]>;
  defaultRelays: string[];
}

/**
 * Shared relay-resolution logic for anything MLS-related: discover each given
 * pubkey's published DM relays, union with `discovery.defaultRelays`, then
 * rank to the fastest reachable subset. `MlsChatSocket` calls this with
 * `[own, peer]` for a 1:1 line (so both parties' key packages/welcomes/messages
 * land on overlapping relays) or `[]` for a room-chat line (skips the
 * per-party lookup entirely — pure overhead there, see its own caller for
 * why); `MlsPresence` calls this with just `[own]`, since it has no specific
 * peer to discover relays for. `discovery.defaultRelays` is always included,
 * not just a last-resort fallback — a brand-new account has never published a
 * relay list (`fetchDmRelays` returns `[]`), so without this a lone
 * unreachable/rejecting relay from a peer's list could silently stall
 * everything.
 */
export async function resolveMlsRelays(pubkeyHexes: string[], discovery: RelayDiscovery): Promise<string[]> {
  const perPubkey = await Promise.all(pubkeyHexes.map((hex) => discovery.fetchDmRelays(hex)));
  const candidates = [...new Set([...perPubkey.flat(), ...discovery.defaultRelays])];
  return rankRelays(defaultPool() as unknown as SimplePool, candidates, MLS_RELAY_COUNT);
}

const anyAccepted = (results: PromiseSettledResult<string>[]): boolean =>
  results.some((r) => r.status === "fulfilled" && !r.value.startsWith("connection failure:"));

/**
 * Settles every per-relay publish promise with a hard timeout, so one dead
 * relay can't stall the whole fan-out on the browser's default WS timeout.
 * A promise that doesn't settle within `timeoutMs` is reported as a rejection
 * with a `"connection failure:"`-prefixed reason (the same convention
 * `anyAccepted` already ignores), and the returned promises never reject — so
 * the caller's `Promise.all` resolves within the cap. The underlying publishes
 * keep running in the background for relays that are merely slow.
 */
function settleWithTimeout(
  promises: Promise<string>[],
  timeoutMs: number,
): Promise<PromiseSettledResult<string>>[] {
  return promises.map((p) =>
    Promise.race<PromiseSettledResult<string>>([
      p.then(
        (value): PromiseSettledResult<string> => ({ status: "fulfilled", value }),
        (reason): PromiseSettledResult<string> => ({ status: "rejected", reason }),
      ),
      new Promise<PromiseSettledResult<string>>((res) =>
        setTimeout(() => res({ status: "rejected", reason: "connection failure: publish timeout" }), timeoutMs),
      ),
    ]),
  );
}

/**
 * Diagnostic only (AD-65 M2 live-retest follow-up), zero behavior change: logs
 * which SPECIFIC relay(s) accepted/rejected a publish, not just the aggregate
 * boolean. A welcome can be "accepted" by one relay while the recipient's inbox
 * has no live connection to that exact relay — invisible with only the
 * aggregate result, which is all `anyAccepted` on its own can tell us.
 */
function logPerRelayPublishResult(label: string, relays: string[], results: PromiseSettledResult<string>[]): void {
  results.forEach((r, i) => {
    const relay = relays[i] ?? "?";
    if (r.status === "fulfilled") {
      console.debug(`[mls] ${label} -> ${relay}: OK (${r.value})`);
    } else {
      console.debug(`[mls] ${label} -> ${relay}: REJECTED (${String(r.reason)})`);
    }
  });
}

/**
 * Diagnostic only, zero behavior change: logs which relays a pool actually has
 * a live WebSocket connection to, when available (the real `SimplePool` from
 * `defaultPool()` exposes this; the `RelayPool` test-fake interface doesn't,
 * so this silently no-ops there).
 */
function logConnectionStatus(label: string, pool: RelayPool): void {
  const withStatus = pool as unknown as { listConnectionStatus?: () => Map<string, boolean> };
  if (typeof withStatus.listConnectionStatus !== "function") {
    return;
  }
  // Log the pool's own (normalized) URLs directly, rather than looking ours up
  // in it -- SimplePool normalizes relay URLs (e.g. strips trailing slashes),
  // so comparing against our un-normalized `relays` strings could miss a match.
  const status = withStatus.listConnectionStatus();
  const summary = [...status.entries()].map(([url, connected]) => `${url}=${connected}`).join(", ") || "(no relays tracked yet)";
  console.debug(`[mls] ${label} connection status: ${summary}`);
}

/** Publish this user's key-package event (kind 30443) to their relays. */
export async function publishKeyPackage(
  session: MlsSession,
  relays: string[],
  pool: RelayPool = defaultPool(),
): Promise<boolean> {
  const event = JSON.parse(await session.createKeyPackage(relays)) as NostrEvent;
  // Temporary inspection log — the signed Nostr event wrapping this key
  // package. `content` is the raw, wasm-serialized MLS KeyPackage (base64/
  // binary-ish text) produced inside mdk-core/openmls; it won't read as
  // separate labeled fields (encryption key, signature key, credential, etc.)
  // the way the RFC 9420 spec describes them — that structure is encoded
  // inside these bytes, not visible from the outside without deserializing
  // them the same way openmls does internally.
  console.debug("[mls] own key package event", {
    id: event.id,
    pubkey: event.pubkey,
    kind: event.kind,
    created_at: event.created_at,
    tags: event.tags,
    contentLength: event.content?.length,
    contentPreview: event.content?.slice(0, 120),
    sig: event.sig,
  });
  const results = await Promise.all(settleWithTimeout(pool.publish(relays, event), PUBLISH_RELAY_TIMEOUT_MS));
  logPerRelayPublishResult("key package publish", relays, results);
  return anyAccepted(results);
}

export interface FetchedKeyPackage {
  eventJson: string;
  /** Unix seconds — lets callers reject key packages too old to plausibly
   * belong to the peer's current (unpersisted, session-only) MLS store. */
  createdAt: number;
}

/**
 * Fetch a peer's newest key-package event (kind 30443) from their relays.
 * Resolves the event (JSON + created_at), or null if none arrives before
 * EOSE/timeout.
 */
export function fetchPeerKeyPackage(
  peerPubkeyHex: string,
  relays: string[],
  pool: RelayPool = defaultPool(),
  minCreatedAtSec?: number,
): Promise<FetchedKeyPackage | null> {
  return new Promise((resolve) => {
    let newest: NostrEvent | null = null;
    let done = false;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    // Deferred so it runs after `subscribeMany` returns (a fast/in-memory relay
    // can fire `oneose` synchronously, before `sub` is assigned).
    const finish = () => {
      if (done) return;
      done = true;
      if (settleTimer) clearTimeout(settleTimer);
      queueMicrotask(() => sub.close());
      resolve(newest ? { eventJson: JSON.stringify(newest), createdAt: newest.created_at } : null);
    };
    const sub = pool.subscribeMany(
      // `limit` caps the per-relay backlog: mdk mints a fresh `d` tag on every
      // key-package publish, so without it every historical package is
      // re-downloaded on each attempt.
      relays,
      { kinds: [KIND_KEY_PACKAGE], authors: [peerPubkeyHex], limit: 5 },
      {
        onevent: (e) => {
          const improved = !newest || e.created_at > newest.created_at;
          if (improved) newest = e;
          // Once a fresh-enough package has arrived, don't resolve on it
          // immediately (see KEY_PACKAGE_SETTLE_MS) — arm/re-arm a short
          // settle window instead, so a genuinely newer package still in
          // flight on another relay gets a chance to overtake it. This still
          // avoids waiting out the full EOSE_TIMEOUT_MS once nothing more is
          // coming (a dead relay no longer pins every attempt to 4s), it just
          // no longer trusts the very first arrival as the final answer.
          if (minCreatedAtSec !== undefined && e.created_at >= minCreatedAtSec && improved) {
            if (settleTimer) clearTimeout(settleTimer);
            settleTimer = setTimeout(finish, KEY_PACKAGE_SETTLE_MS);
          }
        },
        // Fires once, after every relay in the group has reached EOSE — at
        // that point no relay has more backlog to send, so there is nothing
        // left for a pending settle window to wait for; resolving right away
        // is correct, not a shortcut.
        oneose: finish,
      },
    );
    setTimeout(finish, EOSE_TIMEOUT_MS);
  });
}

/**
 * Gift-wrap a welcome rumor (kind 444) to the peer via NIP-59 and publish the
 * kind-1059 wrap to their DM relays. `ownSecretKey` is the sender's nsec bytes.
 */
export async function sendWelcome(
  welcomeRumorJson: string,
  peerPubkeyHex: string,
  ownSecretKey: Uint8Array,
  relays: string[],
  pool: RelayPool = defaultPool(),
): Promise<boolean> {
  const rumor = JSON.parse(welcomeRumorJson);
  // Temporary inspection log — shows both layers of the envelope. `rumor` is
  // the INNER kind-444 welcome, unsigned and unwrapped (this is literally
  // what's "inside" before any locking happens — its `content` is the raw
  // MLS welcome data from mdk-core, same caveat as the key package log: it
  // won't read as separate labeled fields, just an opaque blob). `wrap` is
  // the OUTER kind-1059 gift wrap actually published — note its `pubkey` is
  // a random one-time key, never `ownSecretKey`'s real pubkey, which is the
  // whole anti-correlation trick.
  console.debug("[mls] envelope — inner rumor (kind 444, before wrapping)", {
    kind: rumor.kind,
    created_at: rumor.created_at,
    contentLength: rumor.content?.length,
    contentPreview: rumor.content?.slice(0, 120),
    tags: rumor.tags,
  });
  const wrap = nip59.wrapEvent(rumor, ownSecretKey, peerPubkeyHex);
  console.debug("[mls] envelope — outer gift wrap (kind 1059, what actually gets sent)", {
    id: wrap.id,
    pubkey: wrap.pubkey,
    kind: wrap.kind,
    created_at: wrap.created_at,
    tags: wrap.tags,
    contentLength: wrap.content?.length,
    contentPreview: wrap.content?.slice(0, 120),
    sig: wrap.sig,
  });
  const results = await Promise.all(settleWithTimeout(pool.publish(relays, wrap), PUBLISH_RELAY_TIMEOUT_MS));
  logPerRelayPublishResult("welcome publish", relays, results);
  return anyAccepted(results);
}

/** Publish an MLS group message (kind 445, already built+signed by mdk). */
export async function sendGroupMessage(
  messageEventJson: string,
  relays: string[],
  pool: RelayPool = defaultPool(),
): Promise<boolean> {
  const event = JSON.parse(messageEventJson) as NostrEvent;
  // Temporary inspection log — this is the ratchet step made visible. `event`
  // is already MLS-ciphertext by the time it reaches this function (mdk
  // encrypted it with the current, one-time message key before we ever saw
  // it) — so `content` here is opaque ciphertext, not plaintext. The `h` tag
  // identifies which pairwise line/group this message belongs to.
  console.debug("[mls] message — ciphertext being published (kind 445, ratchet already advanced)", {
    id: event.id,
    pubkey: event.pubkey,
    kind: event.kind,
    created_at: event.created_at,
    groupTag: event.tags?.find((t) => t[0] === "h")?.[1],
    contentLength: event.content?.length,
    contentPreview: event.content?.slice(0, 120),
  });
  const results = await Promise.all(settleWithTimeout(pool.publish(relays, event), PUBLISH_RELAY_TIMEOUT_MS));
  logPerRelayPublishResult("group message publish", relays, results);
  return anyAccepted(results);
}

export interface InboxHandlers {
  /** `nostrGroupId` is the relay-visible `#h` tag value the message arrived on —
   * callers that multiplex several groups (see mlsInboxShared.ts) use it to
   * route to the right conversation without needing a second lookup. */
  onMessage?: (
    msg: { id: string; sender: string; content: string; tags?: string[][]; createdAt: number },
    nostrGroupId: string,
  ) => void;
  onGroupJoined?: (info: { mlsGroupId: string }) => void;
  onError?: (code: string) => void;
}

export interface Inbox {
  /** Re-scan the engine's groups and subscribe to any new ones' kind-445 feed. */
  refresh: () => Promise<void>;
  close: () => void;
}

/**
 * Subscribe to this user's inbox:
 *  - kind 1059 `#p:[own]` gift wraps → unwrap → if kind 444, join the group and
 *    subscribe to its message feed → `onGroupJoined`.
 *  - kind 445 `#h:[groupId]` for each joined group → decrypt → `onMessage`.
 *
 * Call `refresh()` after locally creating/joining a group so its message feed is
 * subscribed. Deduplicates by event id. Returns an {@link Inbox} closer.
 */
export function openInbox(
  session: MlsSession,
  ownPubkeyHex: string,
  ownSecretKey: Uint8Array,
  relays: string[],
  handlers: InboxHandlers,
  pool: RelayPool = defaultPool(),
): Inbox {
  const seen = new Set<string>();
  const subs: { close: () => void }[] = [];
  const subscribedGroups = new Set<string>();

  const onGroupMessage = async (e: NostrEvent) => {
    if (seen.has(e.id)) return;
    seen.add(e.id);
    const nostrGroupId = e.tags.find((t) => t[0] === "h")?.[1] ?? "";
    try {
      const res = await session.processMessage(JSON.stringify(e));
      // Was an inspection log that printed `content` — the decrypted plaintext of a
      // privileged lawyer-client conversation — to the console on the production path. The
      // whole point of this transport is that nobody but the two participants can read it,
      // and devtools, a screen recording or a shared screen all make that untrue.
      //
      // The shape is still logged, because "a message arrived and decrypted" is the useful
      // signal when debugging the ratchet; the content never is.
      if (res.type === "message") {
        console.debug("[mls] message decrypted (ratchet key consumed)", {
          sender: res.sender,
          createdAt: res.createdAt,
          groupId: nostrGroupId,
          length: typeof res.content === "string" ? res.content.length : undefined,
        });
      } else {
        console.debug("[mls] group message event processed", res.type);
      }
      if (res.type === "message") handlers.onMessage?.(res, nostrGroupId);
    } catch (err) {
      // console.warn so this reaches clientLogBuffer.ts's ring buffer -- a
      // message that arrived but couldn't be decrypted is a real failure, not
      // routine noise (unlike the "not addressed to us" gift-wrap case below).
      console.warn("[mls] group message event failed to process", e.id, err);
      handlers.onError?.("PROCESS_FAILED");
    }
  };

  const refresh = async () => {
    const groups = await session.getGroups();
    for (const g of groups) {
      if (subscribedGroups.has(g.nostrGroupId)) continue;
      subscribedGroups.add(g.nostrGroupId);
      subs.push(
        pool.subscribeMany(
          relays,
          { kinds: [KIND_GROUP_MESSAGE], "#h": [g.nostrGroupId] },
          { onevent: onGroupMessage },
        ),
      );
    }
  };

  subs.push(
    pool.subscribeMany(
      relays,
      { kinds: [KIND_GIFT_WRAP], "#p": [ownPubkeyHex] },
      {
        onevent: async (e) => {
          if (seen.has(e.id)) return;
          seen.add(e.id);

          // Unwrap on its own: failure here is expected steady-state noise
          // (someone else's DM / not addressed to us). Not logged — a fresh
          // inbox subscription replays every gift wrap relays have ever seen
          // for this pubkey (no `since` bound; see the comment on
          // STALE_WELCOME_MAX_AGE_S for why), so most of what arrives here is
          // backlog that was never meant for MLS in the first place.
          let rumor: { kind: number } & Record<string, unknown>;
          try {
            rumor = nip59.unwrapEvent(e, ownSecretKey);
          } catch {
            return;
          }
          if (rumor.kind !== KIND_WELCOME) {
            return; // e.g. a NIP-17 kind-14 DM sharing the 1059 gift-wrap kind
          }
          console.debug("[mls] gift wrap unwrapped — welcome", e.id);

          // Reject stale welcomes BEFORE attempting to join: mdk-core caches a
          // failed join ("previously failed to process") forever, so a dead
          // welcome from an earlier (unpersisted) session would otherwise
          // permanently poison retries of that exact event. Checked on the
          // rumor's own created_at (real time), never the outer wrap's
          // (NIP-59-randomized) timestamp — see STALE_WELCOME_MAX_AGE_S.
          const createdAt = typeof rumor.created_at === "number" ? rumor.created_at : null;
          if (createdAt !== null && Date.now() / 1000 - createdAt > STALE_WELCOME_MAX_AGE_S) {
            console.debug("[mls] welcome is STALE (age", Math.round(Date.now() / 1000 - createdAt), "s), ignoring");
            return;
          }

          // A welcome addressed to us: a failure joining is a REAL error, not
          // noise — surface it instead of swallowing it as "not a welcome".
          // Pass the REAL gift-wrap event id (`e.id`) as the join's dedup key
          // -- see joinGroup's doc comment; every welcome on a shared/persisted
          // engine must get its own real id or later ones silently reuse the
          // first one's result.
          try {
            const res = await session.joinGroup(JSON.stringify(rumor), e.id);
            await refresh();
            console.debug("[mls] joined group via welcome", res.mlsGroupId);
            handlers.onGroupJoined?.(res);
          } catch (err) {
            // console.warn so this reaches clientLogBuffer.ts's ring buffer --
            // a welcome addressed to us that fails to join is a real error.
            console.warn("[mls] welcome received but joinGroup FAILED", err);
            handlers.onError?.("MLS_JOIN_FAILED");
          }
        },
      },
    ),
  );

  // Subscribe to any groups already joined this session (e.g. as the creator).
  void refresh();

  // Diagnostic only: log which relays the gift-wrap subscription actually has
  // a live connection to, once immediately and once after connections have
  // had time to establish -- a welcome can be accepted by a relay the SENDER
  // is connected to while the RECIPIENT's inbox has no live connection to that
  // same relay, which silently looks identical to "the welcome never arrived."
  logConnectionStatus("inbox subscribed", pool);
  setTimeout(() => logConnectionStatus("inbox subscribed (+3s)", pool), 3000);
  // Recurring, not just at open: a connection that dies hours into an idle
  // conversation (the original motivation for this whole diagnostic) is
  // invisible to a one-time check at startup. This is pure introspection of
  // the pool's own bookkeeping (no network calls of its own), so it's cheap
  // enough to run indefinitely for as long as the inbox is open.
  const statusInterval = setInterval(() => logConnectionStatus("inbox periodic check", pool), CONNECTION_STATUS_LOG_INTERVAL_MS);

  return {
    refresh,
    close: () => {
      clearInterval(statusInterval);
      subs.forEach((s) => s.close());
    },
  };
}
