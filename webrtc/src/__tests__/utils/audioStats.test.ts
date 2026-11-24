import { sampleAudioFromReport, isAudioDropout, type AudioBaseline, type AudioSample } from "../../components/Utils/audioStats";

type Entry = Record<string, unknown> & { id: string; type: string };
const report = (entries: Entry[]) => new Map(entries.map((e) => [e.id, e])) as unknown as RTCStatsReport;

const inbound = (o: Partial<Entry> = {}): Entry => ({
  id: "in", type: "inbound-rtp", kind: "audio",
  packetsReceived: 0, packetsLost: 0, concealedSamples: 0, silentConcealedSamples: 0,
  concealmentEvents: 0, totalSamplesReceived: 0, audioLevel: 0.1, ...o,
});
const outbound = (o: Partial<Entry> = {}): Entry => ({ id: "out", type: "outbound-rtp", kind: "audio", packetsSent: 0, ...o });

function twoSamples(first: Entry[], second: Entry[]) {
  const baselines = new Map<string, AudioBaseline>();
  expect(sampleAudioFromReport("p", report(first), baselines, 1000)).toBeNull();
  return sampleAudioFromReport("p", report(second), baselines, 3000)!;
}

const healthy: AudioSample = {
  peerId: "p", outPackets: 100, outLevelDb: -30, remoteLossPct: 0, rttMs: 40,
  inPackets: 100, inLossPct: 0, inLevelDb: -30, concealedPct: 0, silentConcealedPct: 0,
  concealmentEvents: 0, playoutSynthMs: 0, path: "direct",
};

describe("sampleAudioFromReport", () => {
  it("returns null when the report has no audio rtp entries", () => {
    const r = report([{ id: "v", type: "inbound-rtp", kind: "video", packetsReceived: 5 }]);
    expect(sampleAudioFromReport("p", r, new Map(), 1000)).toBeNull();
  });

  it("first sample for a peer only sets the baseline", () => {
    const baselines = new Map<string, AudioBaseline>();
    expect(sampleAudioFromReport("p", report([inbound(), outbound()]), baselines, 1000)).toBeNull();
    expect(baselines.has("p")).toBe(true);
  });

  it("computes inbound loss % and concealed % from deltas, not totals", () => {
    const s = twoSamples(
      [inbound({ packetsReceived: 1000, packetsLost: 500, concealedSamples: 48000, totalSamplesReceived: 480000 }), outbound()],
      [inbound({ packetsReceived: 1090, packetsLost: 510, concealedSamples: 57600, totalSamplesReceived: 576000 }), outbound()],
    );
    expect(s.inPackets).toBe(90);
    expect(s.inLossPct).toBe(10);
    expect(s.concealedPct).toBe(10);
  });

  it("reads remote-inbound-rtp audio for uplink loss and rtt", () => {
    const remote: Entry = { id: "ri", type: "remote-inbound-rtp", kind: "audio", fractionLost: 0.05, roundTripTime: 0.12 };
    const s = twoSamples([inbound(), outbound(), remote], [inbound(), outbound({ packetsSent: 100 }), remote]);
    expect(s.remoteLossPct).toBe(5);
    expect(s.rttMs).toBe(120);
    expect(s.outPackets).toBe(100);
  });

  it("playoutSynthMs is 0 when media-playout is absent (Firefox/Safari)", () => {
    const s = twoSamples([inbound(), outbound()], [inbound({ packetsReceived: 50 }), outbound()]);
    expect(s.playoutSynthMs).toBe(0);
  });

  it("reads media-playout synthesized duration as a delta in ms", () => {
    const p = (v: number): Entry => ({ id: "po", type: "media-playout", kind: "audio", synthesizedSamplesDuration: v });
    const s = twoSamples([inbound(), outbound(), p(1.0)], [inbound(), outbound(), p(1.25)]);
    expect(s.playoutSynthMs).toBe(250);
  });

  it("reports the connection path from the selected candidate pair", () => {
    const entries = (relay: boolean): Entry[] => [
      inbound(), outbound(),
      { id: "t", type: "transport", selectedCandidatePairId: "cp" },
      { id: "cp", type: "candidate-pair", localCandidateId: "lc", remoteCandidateId: "rc" },
      { id: "lc", type: "local-candidate", candidateType: relay ? "relay" : "host" },
      { id: "rc", type: "remote-candidate", candidateType: "srflx" },
    ];
    expect(twoSamples(entries(true), entries(true)).path).toBe("relay");
    expect(twoSamples(entries(false), entries(false)).path).toBe("direct");
  });
});

describe("isAudioDropout", () => {
  it("packet loss spike → network-loss", () => {
    expect(isAudioDropout({ ...healthy, inLossPct: 8, concealedPct: 9 })).toBe("network-loss");
  });

  it("concealment with zero loss → concealment-no-loss", () => {
    expect(isAudioDropout({ ...healthy, concealedPct: 6 })).toBe("concealment-no-loss");
  });

  it("silence arriving is not a dropout (the other person may just be listening)", () => {
    expect(isAudioDropout({ ...healthy, inLevelDb: null })).toBeNull();
  });

  it("nothing sent while not muted → no-outbound-packets", () => {
    expect(isAudioDropout({ ...healthy, outPackets: 0 })).toBe("no-outbound-packets");
  });

  it("healthy sample → null", () => {
    expect(isAudioDropout(healthy)).toBeNull();
  });
});
