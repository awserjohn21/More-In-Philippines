/**
 * Health classification for a single PeerJS MediaConnection.
 *
 * Extracted from VideoConference.tsx so the rule can be unit-tested directly: this is the logic
 * whose previous two-state version deadlocked a mesh pair permanently, and it is not the kind of
 * thing that should only be exercised by getting five people into a room.
 *
 * ## The bug this replaces
 *
 * The old predicate asked one question -- "is this connection's RTCPeerConnection in
 * failed/closed/disconnected?" -- and treated everything else, INCLUDING a connection with no
 * RTCPeerConnection at all, as a working link. Two connection shapes therefore read as live
 * forever:
 *
 *   - an **unanswered inbound** call, because peerjs does not build the RTCPeerConnection until
 *     `answer()` is called (`startConnection` is only reached from there), so `peerConnection`
 *     is `undefined` while it waits;
 *   - an **unanswered outbound** call, because peerjs builds the pc eagerly in the
 *     MediaConnection constructor, where it then sits in `connectionState: "new"` indefinitely
 *     if the far side never answers.
 *
 * Neither is in the dead-state list, so both counted as "already connected" and suppressed every
 * subsequent re-dial to that peer for the rest of the session. When two of them faced each other
 * -- both sides dialing at once and each then refusing to answer because it mistook its own
 * pending outbound for a live link -- the pair was wedged with no recovery path at all.
 *
 * Note that failed/closed were never the immortal ones: peerjs reaps those itself (its Negotiator
 * closes the connection on ICE `failed`/`closed`, which removes it from `peer.connections`).
 *
 * ## The rule
 *
 * Three states, and crucially "connecting" is TIME-BOUNDED, so waiting is always finite:
 *
 *   - `connected`  — negotiated; media can flow.
 *   - `connecting` — legitimately still coming up, within budget.
 *   - `dead`       — failed/closed, or still not connected past its budget: wedged, not slow.
 */

/** The states in which a connection is beyond saving. */
export type CallHealth = "connected" | "connecting" | "dead";

export type CallDirection = "out" | "in";

export interface CallMeta {
  dir: CallDirection;
  /** When this connection was created, so a pc-less inbound still has a knowable age. */
  createdAt: number;
  /** Set once media actually flowed, so a recovered link is never re-judged purely on age. */
  negotiated: boolean;
  /** When ICE first went "disconnected", for the grace window. */
  disconnectedSince: number | null;
  /** True when this inbound call was answered before local media finished acquiring (see
   *  waitForLocalStream's 6s budget), so it carries no outgoing audio/video sender at all.
   *  ICE still reaches "connected" in this state -- ICE has no concept of "but does either
   *  side have anything to send" -- so classifyCallHealth alone can never distinguish this
   *  from a genuinely healthy link, and the reconciliation sweep would otherwise skip it
   *  forever once ICE connects. This flag is the caller's own record that THIS side is the
   *  one missing a sender, so it knows to replace the connection once media is finally ready
   *  instead of trusting classifyCallHealth's "connected" verdict. */
  answeredWithoutMedia: boolean;
}

/**
 * Budget for a connection to get from created to connected. Reaping sooner than the far side can
 * physically answer would manufacture exactly the duplicate connections the dial tie-break exists
 * to prevent -- and worse, the re-dial puts more traffic on a socket that is already struggling.
 *
 * The clock starts at `noteCall`, which runs the instant an inbound call arrives -- before the
 * callee has done anything. So this must exceed the sum of everything that happens before
 * `call.answer()` is even reached, plus the negotiation itself:
 *
 *   ~6.9s  worst-case camera wait   (`waitForLocalStream`, 30 x up to 230ms)
 *   +3.0s  worst-case pacing delay  (`DEFAULT_MAX_PACING_DELAY_MS`, signalPacer.ts)
 *   +~9s   realistic ICE+DTLS setup on a weak link
 *   -----
 *   ~19s   -> 20s, with a little headroom
 *
 * This was 15s when the answer path had no pacing and a flat 200ms camera poll. Both of those
 * changed; raising this kept the ICE window the original 15s was chosen to protect. **If you
 * change the pacer ceiling or the camera-wait bounds, recompute this** — the failure mode is
 * silent and looks like a network problem: connections get reaped mid-handshake and re-dialed.
 */
export const NEGOTIATION_BUDGET_MS = 20_000;

/**
 * ICE "disconnected" is routine on mobile and usually self-heals in 1-3s; peerjs deliberately
 * does nothing about it for that reason. The previous dead-state list included "disconnected" and
 * so reaped recoverable connections on sight -- a bug in the opposite direction from the immortal
 * corpses above. Grace first; re-dial only if it does not come back.
 */
export const DISCONNECT_GRACE_MS = 8_000;

/** The subset of RTCPeerConnection this rule reads. Keeps the function trivially fakeable. */
export interface PcStates {
  connectionState: RTCPeerConnectionState;
  iceConnectionState: RTCIceConnectionState;
}

/**
 * Pure classification. Deliberately separate from reaping: the old helper conflated the two,
 * which is why the peer-count function had to duplicate the whole predicate just to avoid its
 * side effects, and why the dial path could reap a connection it was about to depend on.
 *
 * `conn.open` is never consulted. An inbound call stays `open === false` until answered, and
 * answering can take up to 6s while the camera is acquired, so treating it as liveness closed
 * pending inbound calls and made the deferred `answer()` throw on a dead connection.
 */
export const classifyCallHealth = (
  pc: PcStates | null | undefined,
  meta: CallMeta,
  now: number = Date.now(),
): CallHealth => {
  const withinBudget = now - meta.createdAt < NEGOTIATION_BUDGET_MS;

  if (!pc) {
    // Unanswered inbound: no pc exists until answer(). Previously "live forever", so a single
    // one of these blocked every later re-dial to that peer.
    return withinBudget ? "connecting" : "dead";
  }

  const { connectionState: cs, iceConnectionState: ice } = pc;

  if (cs === "connected" || ice === "connected" || ice === "completed") return "connected";
  if (cs === "failed" || cs === "closed" || ice === "failed" || ice === "closed") return "dead";

  if (cs === "disconnected" || ice === "disconnected") {
    const since = meta.disconnectedSince ?? now;
    return now - since < DISCONNECT_GRACE_MS ? "connecting" : "dead";
  }

  // "new" | "connecting" | "checking": an outbound call sits here indefinitely when the far side
  // never answers. This was the other immortal corpse. Bounded now.
  return withinBudget ? "connecting" : "dead";
};

/**
 * Which side of a pair owns the offer.
 *
 * The lexicographically smaller peer id initiates; the other waits to receive. Both sides can
 * evaluate this independently from ids they already have, so a collision resolves with no extra
 * signalling and both sides converge on the same survivor.
 *
 * An unknown own id yields `false` (treat the remote as the initiator), because answering is
 * always safe and can never deadlock, whereas standing on ceremony with no id could.
 */
export const weOwnTheOffer = (myPeerId: string | null | undefined, theirPeerId: string): boolean =>
  !!myPeerId && myPeerId < theirPeerId;
