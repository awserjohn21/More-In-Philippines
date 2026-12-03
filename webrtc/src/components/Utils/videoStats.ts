/**
 * Per-peer WebRTC telemetry for the mesh room.
 *
 * ## Why this exists
 *
 * The room's outbound encoding settings have been tuned repeatedly against user reports of
 * "laggy video at 4-5 participants", with no measurement of which resource was actually short.
 * The previous quality poller sampled only *inbound* packet loss, from `allConns[0]` — one
 * arbitrary peer standing in for the whole mesh — and collected nothing about what this device
 * was sending. So every tuning decision was a guess between three very different diagnoses:
 *
 *   - **CPU**: four simultaneous encoders exceed the device. Bitrate is not the constraint;
 *     pixel rate is.
 *   - **Bandwidth**: the uplink is saturated, packets queue in the router, and latency grows.
 *     (Bufferbloat. Raising bitrate makes this strictly worse.)
 *   - **Path**: the pair is relayed through a distant TURN server, so hundreds of milliseconds
 *     are structural and no encoder setting can recover them.
 *
 * The browser answers all three directly, and cheaply. Three fields carry the diagnosis:
 *
 *   - `qualityLimitationReason` — Chrome stating which resource is short: `"cpu"`, `"bandwidth"`,
 *     `"none"`. This is the field every prior tuning commit was guessing at.
 *   - `jitterBufferDelay / jitterBufferEmittedCount` — per-peer playout latency in seconds.
 *     This *is* "the delay is obvious", quantified.
 *   - the selected candidate pair's `candidateType` — `"relay"` on either side means media is
 *     hairpinning through a TURN server. `PEER_CONFIG.config.iceServers` (config/api.ts) pins
 *     the room to STUN only (VITE_STUN_URLS, default Google's public STUN pair) with no TURN
 *     entry, so a `"relay"` candidate type should no longer occur in practice — its absence
 *     is expected. What STUN-only trades away is the TURN fallback itself: a pair behind a
 *     symmetric NAT or restrictive firewall that can't find a direct/STUN-reflexive path will
 *     simply fail to connect rather than relay.
 *
 * Read-only by construction: nothing here calls setParameters, applyConstraints, replaceTrack or
 * close. `getStats()` across at most four connections every couple of seconds is negligible next
 * to running four encoders.
 */

/** Cumulative counters we diff between samples to derive rates. */
import { getConsentChoice } from "../Legal/consent";

export interface StatsBaseline {
  at: number;
  bytesSent: number;
  bytesReceived: number;
  framesEncoded: number;
  framesSent: number;
  totalEncodeTime: number;
  retransmittedBytesSent: number;
  packetsLost: number;
  packetsReceived: number;
  jitterBufferDelay: number;
  jitterBufferEmittedCount: number;
}

export interface PeerSample {
  peerId: string;
  /** Outbound: what we are sending to this peer. */
  outKbps: number;
  encodeFps: number;
  /** Encoded but not sent means the pacer queue is backing up — a bandwidth signal. */
  sentFps: number;
  outRes: string;
  /** Chrome's own verdict on which resource is short. The key diagnostic field. */
  limit: string;
  /** Cumulative seconds spent limited by each reason, so a brief blip is distinguishable. */
  limitDurations: Record<string, number>;
  /** Milliseconds of CPU per encoded frame. High ⇒ the encoder, not the link. */
  encodeMsPerFrame: number;
  retransKbps: number;
  keyFrames: number;
  /** What the far end reports about our uplink. */
  rttMs: number;
  remoteLossPct: number;
  /** Inbound: what we receive from this peer. */
  inKbps: number;
  decodeFps: number;
  inRes: string;
  /** Playout latency in ms — the delay a user actually perceives. */
  jitterMs: number;
  inLossPct: number;
  freezeCount: number;
  /** Path: "host/host", "srflx/srflx", "relay/..." — "relay" means TURN is carrying media. */
  candType: string;
  candProto: string;
  /** Headroom the bandwidth estimator believes it has, in kbps. */
  availOutKbps: number;
  pairRttMs: number;
}

export interface MeshSample {
  at: number;
  peers: PeerSample[];
  /** Sum of outbound video across every peer — the real aggregate uplink demand. */
  totalOutKbps: number;
  /**
   * Lowest reported headroom across peers, in kbps. Below totalOutKbps ⇒ saturated.
   *
   * `null` means unmeasured, not zero headroom: either no peer is connected, or every
   * connected peer's `availableOutgoingBitrate` was absent (Firefox and Safari don't
   * implement it) or non-positive. Treating that as `0` would read as "saturated" when it
   * really means "the browser never told us."
   */
  minAvailOutKbps: number | null;
  worstJitterMs: number;
  worstRttMs: number;
  /** Distinct qualityLimitationReasons seen this tick. */
  limits: string[];
  /** True if ANY pair is relayed. The single most actionable bit in here. */
  anyRelayed: boolean;
}

const rate = (deltaValue: number, deltaMs: number) =>
  deltaMs > 0 ? (deltaValue * 1000) / deltaMs : 0;

const kbps = (deltaBytes: number, deltaMs: number) => rate(deltaBytes * 8, deltaMs) / 1000;

const round = (n: number, dp = 0) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

type AnyStat = Record<string, unknown>;

/**
 * Reduce one peer's RTCStatsReport to a flat sample, diffing against the previous baseline.
 *
 * Returns `null` on the very first call for a peer (no baseline to diff against yet) after
 * recording the baseline — the caller should simply skip that peer for one tick.
 */
export const sampleFromReport = (
  peerId: string,
  report: RTCStatsReport,
  baselines: Map<string, StatsBaseline>,
  now: number = Date.now(),
): PeerSample | null => {
  const byId = new Map<string, AnyStat>();
  report.forEach((r) => byId.set((r as AnyStat).id as string, r as AnyStat));

  let out: AnyStat | undefined;
  let inb: AnyStat | undefined;
  let remoteIn: AnyStat | undefined;
  let selectedPairId: string | undefined;
  let firefoxSelectedPair: AnyStat | undefined;
  let fallbackNominatedPair: AnyStat | undefined;

  report.forEach((raw) => {
    const r = raw as AnyStat;
    const type = r.type as string;
    const kind = r.kind as string | undefined;
    if (type === "outbound-rtp" && kind === "video") out = r;
    else if (type === "inbound-rtp" && kind === "video") inb = r;
    else if (type === "remote-inbound-rtp" && kind === "video") remoteIn = r;
    // Chrome marks the live pair on the transport; Firefox sets `selected` on the pair itself.
    else if (type === "candidate-pair" && r.state === "succeeded") {
      if (r.selected) firefoxSelectedPair = r;
      else if (r.nominated) fallbackNominatedPair = r;
    } else if (type === "transport" && r.selectedCandidatePairId) selectedPairId = r.selectedCandidatePairId as string;
  });
  // Priority: the transport's own selectedCandidatePairId is the authoritative, always-current
  // signal (what Chrome sets) -- consulting it FIRST, not as a last resort, is what fixes a
  // real bug: after any ICE restart/re-route, more than one candidate-pair stat can
  // simultaneously report nominated+succeeded (the old pair's "succeeded" state doesn't get
  // revoked just because a newer pair took over, and pruning isn't immediate), so picking
  // "whichever one report() happens to enumerate last" could keep reporting a dead
  // pre-reroute pair for the rest of the call. Firefox's own `selected` flag is the next most
  // authoritative signal (also meant to be exclusive, unlike the ambiguous `nominated`); the
  // nominated+succeeded scan is the last-resort heuristic for whichever combination has neither.
  const pair = (selectedPairId && byId.get(selectedPairId)) || firefoxSelectedPair || fallbackNominatedPair;

  const num = (o: AnyStat | undefined, k: string): number => (typeof o?.[k] === "number" ? (o[k] as number) : 0);

  const current: StatsBaseline = {
    at: now,
    bytesSent: num(out, "bytesSent"),
    bytesReceived: num(inb, "bytesReceived"),
    framesEncoded: num(out, "framesEncoded"),
    framesSent: num(out, "framesSent"),
    totalEncodeTime: num(out, "totalEncodeTime"),
    retransmittedBytesSent: num(out, "retransmittedBytesSent"),
    packetsLost: num(inb, "packetsLost"),
    packetsReceived: num(inb, "packetsReceived"),
    jitterBufferDelay: num(inb, "jitterBufferDelay"),
    jitterBufferEmittedCount: num(inb, "jitterBufferEmittedCount"),
  };

  const prev = baselines.get(peerId);
  baselines.set(peerId, current);
  if (!prev) return null;

  const dMs = current.at - prev.at;
  const dFramesEncoded = current.framesEncoded - prev.framesEncoded;
  const dEncodeTime = current.totalEncodeTime - prev.totalEncodeTime;
  const dJitterCount = current.jitterBufferEmittedCount - prev.jitterBufferEmittedCount;
  const dJitterDelay = current.jitterBufferDelay - prev.jitterBufferDelay;
  const dLost = current.packetsLost - prev.packetsLost;
  const dReceived = current.packetsReceived - prev.packetsReceived;
  const inTotal = dLost + dReceived;

  const local = pair ? byId.get(pair.localCandidateId as string) : undefined;
  const remote = pair ? byId.get(pair.remoteCandidateId as string) : undefined;

  return {
    peerId,
    outKbps: round(kbps(current.bytesSent - prev.bytesSent, dMs)),
    encodeFps: round(rate(dFramesEncoded, dMs), 1),
    sentFps: round(rate(current.framesSent - prev.framesSent, dMs), 1),
    outRes: `${num(out, "frameWidth")}x${num(out, "frameHeight")}`,
    limit: (out?.qualityLimitationReason as string) ?? "n/a",
    limitDurations: (out?.qualityLimitationDurations as Record<string, number>) ?? {},
    encodeMsPerFrame: dFramesEncoded > 0 ? round((dEncodeTime * 1000) / dFramesEncoded, 2) : 0,
    retransKbps: round(kbps(current.retransmittedBytesSent - prev.retransmittedBytesSent, dMs)),
    keyFrames: num(out, "keyFramesEncoded"),
    rttMs: round(num(remoteIn, "roundTripTime") * 1000),
    remoteLossPct: round(num(remoteIn, "fractionLost") * 100, 1),
    inKbps: round(kbps(current.bytesReceived - prev.bytesReceived, dMs)),
    decodeFps: round(num(inb, "framesPerSecond"), 1),
    inRes: `${num(inb, "frameWidth")}x${num(inb, "frameHeight")}`,
    jitterMs: dJitterCount > 0 ? round((dJitterDelay / dJitterCount) * 1000) : 0,
    inLossPct: inTotal > 0 ? round((dLost / inTotal) * 100, 1) : 0,
    freezeCount: num(inb, "freezeCount"),
    candType: pair ? `${(local?.candidateType as string) ?? "?"}/${(remote?.candidateType as string) ?? "?"}` : "?",
    // A relay candidate's `protocol` is the relay-to-peer leg, always udp; relayProtocol is the
    // leg a restrictive network actually sees, and the only way to tell a 443/TLS rescue apart.
    candProto: ((local?.candidateType === "relay" && local?.relayProtocol) || local?.protocol || "?") as string,
    availOutKbps: round(num(pair, "availableOutgoingBitrate") / 1000),
    pairRttMs: round(num(pair, "currentRoundTripTime") * 1000),
  };
};

/** Roll per-peer samples up into the numbers that actually drive a tuning decision. */
export const summarize = (peers: PeerSample[], at: number = Date.now()): MeshSample => ({
  at,
  peers,
  totalOutKbps: round(peers.reduce((sum, p) => sum + p.outKbps, 0)),
  minAvailOutKbps: (() => {
    const reported = peers.map((p) => p.availOutKbps).filter((v) => v > 0);
    // `Math.min(...reported)` on an empty array is `Infinity`, not a real headroom value —
    // that sentinel must never escape this function (it prints as "Infinity" in logs and
    // silently becomes `null` under JSON.stringify, both indistinguishable from real data).
    return reported.length ? Math.min(...reported) : null;
  })(),
  worstJitterMs: peers.length ? Math.max(...peers.map((p) => p.jitterMs)) : 0,
  worstRttMs: peers.length ? Math.max(...peers.map((p) => Math.max(p.rttMs, p.pairRttMs))) : 0,
  limits: Array.from(new Set(peers.map((p) => p.limit).filter((l) => l && l !== "none" && l !== "n/a"))),
  anyRelayed: peers.some((p) => p.candType.includes("relay")),
});

/**
 * Worst inbound loss across the whole mesh, for the existing connection dot.
 *
 * Thresholds are carried over unchanged (2% / 8%) so the dot's meaning does not silently shift;
 * the change is that it now reflects the worst peer instead of one arbitrary connection.
 */
export const worstQuality = (peers: PeerSample[]): "good" | "fair" | "poor" | "none" => {
  if (peers.length === 0) return "none";
  const worst = Math.max(...peers.map((p) => p.inLossPct));
  if (worst < 2) return "good";
  if (worst < 8) return "fair";
  return "poor";
};

/**
 * Whether to collect and display stats.
 *
 * Deliberately runtime-togglable rather than build-time: the person seeing the lag is usually not
 * the person with DevTools open, and the room needs to be diagnosable on someone else's phone
 * mid-call without a redeploy.
 */
export const videoStatsEnabled = (): boolean => {
  try {
    // Declining diagnostics overrides both opt-ins below, including the URL parameter: the
    // consent answer is the person's own, and a link someone else sent them must not reinstate
    // collection they turned down.
    if (getConsentChoice() === "denied") return false;
    if (new URLSearchParams(window.location.search).has("videostats")) return true;
    return window.localStorage.getItem("adVideoStats") === "1";
  } catch {
    // Private mode / blocked storage — never let diagnostics break the room.
    return false;
  }
};
