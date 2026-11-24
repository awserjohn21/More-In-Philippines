// Reads the call's own connection statistics to tell what happened to the sound every few
// seconds: lost on the network, glitched on the listener's computer, or never sent. This runs
// during every video call and feeds the audio reports read when someone says the audio cut out.

export interface AudioBaseline {
  at: number;
  packetsSent: number;
  packetsReceived: number;
  packetsLost: number;
  concealedSamples: number;
  silentConcealedSamples: number;
  concealmentEvents: number;
  totalSamplesReceived: number;
  synthesizedSamplesDuration: number;
}

export interface AudioSample {
  peerId: string;
  outPackets: number;
  outLevelDb: number | null;
  remoteLossPct: number;
  rttMs: number;
  inPackets: number;
  inLossPct: number;
  /** null when packets arrived but carried no sound at all. */
  inLevelDb: number | null;
  concealedPct: number;
  silentConcealedPct: number;
  concealmentEvents: number;
  /** Listener-side glitches (Chrome media-playout); 0 where the browser does not report it. */
  playoutSynthMs: number;
  path: "direct" | "relay" | "unknown";
}

export type AudioDropoutKind = "network-loss" | "concealment-no-loss" | "no-outbound-packets";

/** Opus with FEC hides around 2-3% loss; beyond this listeners start to hear gaps. */
export const LOSS_DROPOUT_PCT = 5;
/** Share of played audio the receiver had to invent. Above this a gap is audible. */
export const CONCEALED_DROPOUT_PCT = 5;

type Stat = Record<string, unknown>;
const num = (s: Stat | undefined, k: string) => (typeof s?.[k] === "number" ? (s[k] as number) : 0);
const round1 = (x: number) => Math.round(x * 10) / 10;
const levelToDb = (level: number) => (level > 0 ? Math.round(20 * Math.log10(level)) : null);

function pathOf(byId: Map<string, Stat>, entries: Stat[]): AudioSample["path"] {
  const transport = entries.find((e) => e.type === "transport" && e.selectedCandidatePairId);
  const pair =
    (transport && byId.get(transport.selectedCandidatePairId as string)) ??
    entries.find((e) => e.type === "candidate-pair" && (e.selected || (e.nominated && e.state === "succeeded")));
  if (!pair) return "unknown";
  const local = byId.get(pair.localCandidateId as string);
  const remote = byId.get(pair.remoteCandidateId as string);
  if (!local && !remote) return "unknown";
  return local?.candidateType === "relay" || remote?.candidateType === "relay" ? "relay" : "direct";
}

export function sampleAudioFromReport(
  peerId: string,
  report: RTCStatsReport,
  baselines: Map<string, AudioBaseline>,
  now: number = Date.now(),
): AudioSample | null {
  const entries: Stat[] = [];
  const byId = new Map<string, Stat>();
  report.forEach((r: Stat) => {
    entries.push(r);
    if (typeof r.id === "string") byId.set(r.id, r);
  });
  const audio = (type: string) => entries.find((e) => e.type === type && e.kind === "audio");
  const inb = audio("inbound-rtp");
  const out = audio("outbound-rtp");
  if (!inb && !out) return null;
  const remoteIn = audio("remote-inbound-rtp");
  const source = audio("media-source");
  const playout = entries.find((e) => e.type === "media-playout");

  const current: AudioBaseline = {
    at: now,
    packetsSent: num(out, "packetsSent"),
    packetsReceived: num(inb, "packetsReceived"),
    packetsLost: num(inb, "packetsLost"),
    concealedSamples: num(inb, "concealedSamples"),
    silentConcealedSamples: num(inb, "silentConcealedSamples"),
    concealmentEvents: num(inb, "concealmentEvents"),
    totalSamplesReceived: num(inb, "totalSamplesReceived"),
    synthesizedSamplesDuration: num(playout, "synthesizedSamplesDuration"),
  };
  const prev = baselines.get(peerId);
  baselines.set(peerId, current);
  if (!prev) return null;

  const d = (k: keyof AudioBaseline) => Math.max(0, current[k] - prev[k]);
  const received = d("packetsReceived");
  const lost = d("packetsLost");
  const samples = d("totalSamplesReceived");
  const inLevel = num(inb, "audioLevel");

  return {
    peerId,
    outPackets: d("packetsSent"),
    outLevelDb: levelToDb(num(source, "audioLevel")),
    remoteLossPct: round1(num(remoteIn, "fractionLost") * 100),
    rttMs: Math.round(num(remoteIn, "roundTripTime") * 1000),
    inPackets: received,
    inLossPct: received + lost > 0 ? round1((lost / (received + lost)) * 100) : 0,
    inLevelDb: levelToDb(inLevel),
    concealedPct: samples > 0 ? round1((d("concealedSamples") / samples) * 100) : 0,
    silentConcealedPct: samples > 0 ? round1((d("silentConcealedSamples") / samples) * 100) : 0,
    concealmentEvents: d("concealmentEvents"),
    playoutSynthMs: Math.round(d("synthesizedSamplesDuration") * 1000),
    path: pathOf(byId, entries),
  };
}

/**
 * Most specific first: loss explains concealment, so concealment only counts as its own
 * cause when nothing was lost. Silence arriving is deliberately not a dropout: the sender's
 * noise gate sends pure silence whenever that person is just listening, so the listener cannot
 * tell a cut from a pause. Cuts in someone's speech are caught on their side (dspCutMonitor).
 */
export function isAudioDropout(s: AudioSample): AudioDropoutKind | null {
  if (s.inLossPct >= LOSS_DROPOUT_PCT || s.remoteLossPct >= LOSS_DROPOUT_PCT) return "network-loss";
  if (s.concealedPct >= CONCEALED_DROPOUT_PCT) return "concealment-no-loss";
  if (s.outPackets === 0) return "no-outbound-packets";
  return null;
}
