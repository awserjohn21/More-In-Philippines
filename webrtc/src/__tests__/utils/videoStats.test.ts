/**
 * Tests for the mesh telemetry reducers.
 *
 * The point of this module is that a tuning decision gets made from its output, so the
 * arithmetic has to be right — a mis-derived bitrate or jitter figure would send the next round
 * of encoder tuning in the wrong direction, which is exactly the failure mode it exists to end.
 */
import {
  sampleFromReport,
  summarize,
  worstQuality,
  type PeerSample,
  type StatsBaseline,
} from "../../components/Utils/videoStats";

/** Minimal RTCStatsReport stand-in: getStats() returns a Map-like with forEach. */
const makeReport = (entries: Record<string, unknown>[]): RTCStatsReport => {
  const map = new Map<string, Record<string, unknown>>();
  entries.forEach((e) => map.set(e.id as string, e));
  return map as unknown as RTCStatsReport;
};

const report = (over: {
  bytesSent?: number;
  bytesReceived?: number;
  framesEncoded?: number;
  totalEncodeTime?: number;
  jitterBufferDelay?: number;
  jitterBufferEmittedCount?: number;
  packetsLost?: number;
  packetsReceived?: number;
  limit?: string;
  localType?: string;
  remoteType?: string;
  relayProtocol?: string;
} = {}) =>
  makeReport([
    {
      id: "out1", type: "outbound-rtp", kind: "video",
      bytesSent: over.bytesSent ?? 0,
      framesEncoded: over.framesEncoded ?? 0,
      framesSent: over.framesEncoded ?? 0,
      totalEncodeTime: over.totalEncodeTime ?? 0,
      retransmittedBytesSent: 0,
      frameWidth: 426, frameHeight: 240,
      qualityLimitationReason: over.limit ?? "none",
      qualityLimitationDurations: { none: 1, cpu: 0, bandwidth: 0 },
      keyFramesEncoded: 3,
    },
    {
      id: "in1", type: "inbound-rtp", kind: "video",
      bytesReceived: over.bytesReceived ?? 0,
      packetsLost: over.packetsLost ?? 0,
      packetsReceived: over.packetsReceived ?? 0,
      jitterBufferDelay: over.jitterBufferDelay ?? 0,
      jitterBufferEmittedCount: over.jitterBufferEmittedCount ?? 0,
      framesPerSecond: 24, frameWidth: 426, frameHeight: 240, freezeCount: 0,
    },
    { id: "rin1", type: "remote-inbound-rtp", kind: "video", roundTripTime: 0.042, fractionLost: 0.01 },
    {
      id: "cp1", type: "candidate-pair", state: "succeeded", nominated: true,
      localCandidateId: "lc1", remoteCandidateId: "rc1",
      availableOutgoingBitrate: 1_500_000, currentRoundTripTime: 0.05,
    },
    {
      id: "lc1", type: "local-candidate", candidateType: over.localType ?? "host", protocol: "udp",
      ...(over.relayProtocol ? { relayProtocol: over.relayProtocol } : {}),
    },
    { id: "rc1", type: "remote-candidate", candidateType: over.remoteType ?? "host" },
  ]);

describe("sampleFromReport", () => {
  it("returns null on the first call, having recorded a baseline to diff against", () => {
    const baselines = new Map<string, StatsBaseline>();
    expect(sampleFromReport("p1", report(), baselines, 1000)).toBeNull();
    expect(baselines.has("p1")).toBe(true);
  });

  it("derives outbound and inbound bitrate from the byte delta over the interval", () => {
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("p1", report({ bytesSent: 0, bytesReceived: 0 }), baselines, 0);
    // 125_000 bytes over 2s = 1_000_000 bits/s = 500 kbps.
    const s = sampleFromReport(
      "p1",
      report({ bytesSent: 125_000, bytesReceived: 250_000 }),
      baselines,
      2000,
    );
    expect(s!.outKbps).toBe(500);
    expect(s!.inKbps).toBe(1000);
  });

  it("derives playout latency in ms from the jitter-buffer delta, not the cumulative total", () => {
    // This is the field that quantifies "the delay is obvious", so the ratio must be per-frame
    // over the interval rather than lifetime-average.
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("p1", report({ jitterBufferDelay: 100, jitterBufferEmittedCount: 1000 }), baselines, 0);
    // 4.8s of added delay over 48 newly emitted frames = 100ms each.
    const s = sampleFromReport(
      "p1",
      report({ jitterBufferDelay: 104.8, jitterBufferEmittedCount: 1048 }),
      baselines,
      2000,
    );
    expect(s!.jitterMs).toBe(100);
  });

  it("derives per-frame encode cost in ms, the direct CPU signal", () => {
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("p1", report({ framesEncoded: 0, totalEncodeTime: 0 }), baselines, 0);
    // 0.48s of encode time across 48 frames = 10ms/frame.
    const s = sampleFromReport(
      "p1",
      report({ framesEncoded: 48, totalEncodeTime: 0.48 }),
      baselines,
      2000,
    );
    expect(s!.encodeMsPerFrame).toBe(10);
    expect(s!.encodeFps).toBe(24);
  });

  it("computes inbound loss as a share of the interval's packets, not lifetime", () => {
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("p1", report({ packetsLost: 500, packetsReceived: 500 }), baselines, 0);
    const s = sampleFromReport(
      "p1",
      report({ packetsLost: 505, packetsReceived: 595 }),
      baselines,
      2000,
    );
    // 5 lost of 100 in this interval = 5%, despite a much worse lifetime ratio.
    expect(s!.inLossPct).toBe(5);
  });

  it("surfaces the candidate types, so a relayed pair is visible", () => {
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("p1", report({ localType: "relay", remoteType: "srflx" }), baselines, 0);
    const s = sampleFromReport("p1", report({ localType: "relay", remoteType: "srflx" }), baselines, 2000);
    expect(s!.candType).toBe("relay/srflx");
    expect(s!.availOutKbps).toBe(1500);
  });

  // The relay candidate's own `protocol` is the relay-to-peer leg, always udp. Only
  // relayProtocol says whether this browser reached the relay over udp, tcp or tls, which is
  // the difference between a normal relayed call and one rescued by the 443-only path.
  it("reports the browser-to-relay protocol for a relayed pair", () => {
    const baselines = new Map<string, StatsBaseline>();
    const r = () => report({ localType: "relay", remoteType: "srflx", relayProtocol: "tls" });
    sampleFromReport("p1", r(), baselines, 0);
    expect(sampleFromReport("p1", r(), baselines, 2000)!.candProto).toBe("tls");
  });

  it("keeps the candidate's own protocol for a pair that is not relayed", () => {
    const baselines = new Map<string, StatsBaseline>();
    const r = () => report({ localType: "srflx", remoteType: "srflx", relayProtocol: "tls" });
    sampleFromReport("p1", r(), baselines, 0);
    expect(sampleFromReport("p1", r(), baselines, 2000)!.candProto).toBe("udp");
  });

  // P10 regression: after any ICE restart/re-route it is normal for BOTH the stale
  // pre-reroute pair and the new active one to simultaneously report nominated+succeeded --
  // the old pair's "succeeded" state doesn't get revoked just because a newer pair took
  // over. Picking "whichever the report happens to enumerate last" used to keep a call
  // reporting its pre-reroute route (e.g. host/host) forever after re-routing through TURN.
  const rtpEntries = () => [
    {
      id: "out1", type: "outbound-rtp", kind: "video", bytesSent: 0, framesEncoded: 0,
      framesSent: 0, totalEncodeTime: 0, retransmittedBytesSent: 0, frameWidth: 426,
      frameHeight: 240, qualityLimitationReason: "none",
      qualityLimitationDurations: { none: 1, cpu: 0, bandwidth: 0 }, keyFramesEncoded: 3,
    },
    {
      id: "in1", type: "inbound-rtp", kind: "video", bytesReceived: 0, packetsLost: 0,
      packetsReceived: 0, jitterBufferDelay: 0, jitterBufferEmittedCount: 0,
      framesPerSecond: 24, frameWidth: 426, frameHeight: 240, freezeCount: 0,
    },
    { id: "rin1", type: "remote-inbound-rtp", kind: "video", roundTripTime: 0.042, fractionLost: 0.01 },
  ];
  const stalePairEntries = () => [
    {
      id: "cp-stale", type: "candidate-pair", state: "succeeded", nominated: true,
      localCandidateId: "lc-host", remoteCandidateId: "rc-host",
      availableOutgoingBitrate: 999_000, currentRoundTripTime: 0.9,
    },
    { id: "lc-host", type: "local-candidate", candidateType: "host", protocol: "udp" },
    { id: "rc-host", type: "remote-candidate", candidateType: "host" },
  ];
  const realPairEntries = () => [
    {
      id: "cp-real", type: "candidate-pair", state: "succeeded", nominated: true,
      localCandidateId: "lc-relay", remoteCandidateId: "rc-relay",
      availableOutgoingBitrate: 300_000, currentRoundTripTime: 0.03,
    },
    { id: "lc-relay", type: "local-candidate", candidateType: "relay", protocol: "udp" },
    { id: "rc-relay", type: "remote-candidate", candidateType: "relay" },
  ];

  it.each([
    ["stale pair enumerated before the real one", true],
    ["stale pair enumerated after the real one", false],
  ])(
    "prefers the transport's selectedCandidatePairId over a stale nominated+succeeded pair (%s)",
    (_label, stalePairFirst) => {
      const pairEntries = stalePairFirst
        ? [...stalePairEntries(), ...realPairEntries()]
        : [...realPairEntries(), ...stalePairEntries()];
      const entries = [
        ...rtpEntries(),
        ...pairEntries,
        { id: "t1", type: "transport", selectedCandidatePairId: "cp-real" },
      ];
      const baselines = new Map<string, StatsBaseline>();
      sampleFromReport("p1", makeReport(entries), baselines, 0);
      const s = sampleFromReport("p1", makeReport(entries), baselines, 2000);
      expect(s!.candType).toBe("relay/relay");
      expect(s!.availOutKbps).toBe(300);
      expect(s!.pairRttMs).toBe(30);
    },
  );

  it("prefers Firefox's exclusive selected flag over a merely-nominated pair when there is no transport signal", () => {
    const entries = [
      ...rtpEntries(),
      ...stalePairEntries(),
      {
        id: "cp-real", type: "candidate-pair", state: "succeeded", nominated: true, selected: true,
        localCandidateId: "lc-relay", remoteCandidateId: "rc-relay",
        availableOutgoingBitrate: 300_000, currentRoundTripTime: 0.03,
      },
      { id: "lc-relay", type: "local-candidate", candidateType: "relay", protocol: "udp" },
      { id: "rc-relay", type: "remote-candidate", candidateType: "relay" },
    ];
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("p1", makeReport(entries), baselines, 0);
    const s = sampleFromReport("p1", makeReport(entries), baselines, 2000);
    expect(s!.candType).toBe("relay/relay");
  });

  it("carries qualityLimitationReason through verbatim", () => {
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("p1", report({ limit: "bandwidth" }), baselines, 0);
    expect(sampleFromReport("p1", report({ limit: "bandwidth" }), baselines, 2000)!.limit).toBe("bandwidth");
  });

  it("keeps baselines per peer, so one peer's readings never contaminate another's", () => {
    const baselines = new Map<string, StatsBaseline>();
    sampleFromReport("a", report({ bytesSent: 0 }), baselines, 0);
    sampleFromReport("b", report({ bytesSent: 1_000_000 }), baselines, 0);
    const a = sampleFromReport("a", report({ bytesSent: 125_000 }), baselines, 2000);
    expect(a!.outKbps).toBe(500);
  });
});

const peer = (over: Partial<PeerSample> = {}): PeerSample => ({
  peerId: "p", outKbps: 450, encodeFps: 24, sentFps: 24, outRes: "426x240",
  limit: "none", limitDurations: {}, encodeMsPerFrame: 8, retransKbps: 0, keyFrames: 1,
  rttMs: 20, remoteLossPct: 0, inKbps: 450, decodeFps: 24, inRes: "426x240",
  jitterMs: 40, inLossPct: 0, freezeCount: 0, candType: "host/host", candProto: "udp",
  availOutKbps: 2000, pairRttMs: 20,
  ...over,
});

describe("summarize", () => {
  it("totals outbound across peers — the aggregate uplink demand a budget would cap", () => {
    const mesh = summarize([peer(), peer(), peer(), peer()]);
    expect(mesh.totalOutKbps).toBe(1800);
  });

  it("reports the tightest headroom, ignoring peers that reported none", () => {
    const mesh = summarize([peer({ availOutKbps: 2000 }), peer({ availOutKbps: 900 }), peer({ availOutKbps: 0 })]);
    expect(mesh.minAvailOutKbps).toBe(900);
  });

  it("reports headroom as unmeasured, not Infinity, when no peer reports one", () => {
    // Firefox and Safari don't implement availableOutgoingBitrate, so every peer's
    // availOutKbps is 0 there — the filter that drops non-positive readings then empties
    // the list entirely. Math.min() on an empty array is Infinity; that must never escape.
    const mesh = summarize([peer({ availOutKbps: 0 }), peer({ availOutKbps: 0 })]);
    expect(mesh.minAvailOutKbps).toBeNull();
  });

  it("reports headroom as unmeasured when there are no peers at all", () => {
    const mesh = summarize([]);
    expect(mesh.minAvailOutKbps).toBeNull();
  });

  it("reports worst-case jitter and rtt rather than an average", () => {
    // An average would hide the one peer actually experiencing the delay.
    const mesh = summarize([peer({ jitterMs: 30, rttMs: 10 }), peer({ jitterMs: 400, rttMs: 350 })]);
    expect(mesh.worstJitterMs).toBe(400);
    expect(mesh.worstRttMs).toBe(350);
  });

  it("collects the distinct limitation reasons, dropping 'none'", () => {
    const mesh = summarize([peer({ limit: "none" }), peer({ limit: "cpu" }), peer({ limit: "cpu" }), peer({ limit: "bandwidth" })]);
    expect(mesh.limits.sort()).toEqual(["bandwidth", "cpu"]);
  });

  it("flags a relayed mesh when ANY single pair is relayed", () => {
    expect(summarize([peer(), peer({ candType: "relay/host" })]).anyRelayed).toBe(true);
    expect(summarize([peer(), peer({ candType: "srflx/srflx" })]).anyRelayed).toBe(false);
  });
});

describe("worstQuality", () => {
  it("reports the worst peer, not an arbitrary one", () => {
    // The old poller read allConns[0] only, so a single healthy peer could mask a broken mesh.
    expect(worstQuality([peer({ inLossPct: 0 }), peer({ inLossPct: 20 })])).toBe("poor");
  });

  it("keeps the original 2%/8% thresholds so the dot's meaning is unchanged", () => {
    expect(worstQuality([peer({ inLossPct: 1.9 })])).toBe("good");
    expect(worstQuality([peer({ inLossPct: 2.1 })])).toBe("fair");
    expect(worstQuality([peer({ inLossPct: 7.9 })])).toBe("fair");
    expect(worstQuality([peer({ inLossPct: 8.1 })])).toBe("poor");
  });

  it("reports none with no peers", () => {
    expect(worstQuality([])).toBe("none");
  });
});
