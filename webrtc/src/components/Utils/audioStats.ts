// Reads the call's own connection statistics to tell what happened to the sound every few
// seconds: lost on the network, arrived too late, glitched on the listener's computer, lost on
// the way out, or never sent. This runs during every video call and feeds the audio reports
// read when someone says the audio cut out or sounded choppy.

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
  packetsDiscarded: number;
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
  /** Filled-in sound the listener could hear: concealment over silence is inaudible. */
  audibleConcealedPct: number;
  concealmentEvents: number;
  /** Listener-side glitches (Chrome media-playout); 0 where the browser does not report it. */
  playoutSynthMs: number;
  jitterMs: number;
  /** Packets that arrived after their moment and were thrown away, as a share of those received. */
  latePct: number;
  path: "direct" | "relay" | "unknown";
}

export type AudioDropoutKind =
  | "network-loss"
  | "late-packets"
  | "concealment-no-loss"
  | "send-loss"
  | "no-outbound-packets";

/** Opus with FEC hides around 2-3% loss; from here listeners hear gaps. */
export const LOSS_DROPOUT_PCT = 3;
/** Share of played audio the receiver had to invent. Above this a gap is audible. */
export const CONCEALED_DROPOUT_PCT = 5;
/**
 * Evidence that gaps with no loss came from packets arriving late (relay, congested route)
 * rather than the listener's computer. Judgment values, not measured on our calls yet: the
 * raw numbers are logged beside the verdict so they can be retuned.
 */
export const LATE_JITTER_MS = 30;
export const LATE_DISCARD_PCT = 1;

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
    packetsDiscarded: num(inb, "packetsDiscarded"),
  };
  const prev = baselines.get(peerId);
  baselines.set(peerId, current);
  if (!prev) return null;

  const d = (k: keyof AudioBaseline) => Math.max(0, current[k] - prev[k]);
  const received = d("packetsReceived");
  const lost = d("packetsLost");
  const samples = d("totalSamplesReceived");
  const inLevel = num(inb, "audioLevel");
  const pctOfSamples = (n: number) => (samples > 0 ? round1((n / samples) * 100) : 0);

  return {
    peerId,
    outPackets: d("packetsSent"),
    outLevelDb: levelToDb(num(source, "audioLevel")),
    remoteLossPct: round1(num(remoteIn, "fractionLost") * 100),
    rttMs: Math.round(num(remoteIn, "roundTripTime") * 1000),
    inPackets: received,
    inLossPct: received + lost > 0 ? round1((lost / (received + lost)) * 100) : 0,
    inLevelDb: levelToDb(inLevel),
    concealedPct: pctOfSamples(d("concealedSamples")),
    silentConcealedPct: pctOfSamples(d("silentConcealedSamples")),
    audibleConcealedPct: pctOfSamples(Math.max(0, d("concealedSamples") - d("silentConcealedSamples"))),
    concealmentEvents: d("concealmentEvents"),
    playoutSynthMs: Math.round(d("synthesizedSamplesDuration") * 1000),
    jitterMs: Math.round(num(inb, "jitter") * 1000),
    latePct: received > 0 ? round1((d("packetsDiscarded") / received) * 100) : 0,
    path: pathOf(byId, entries),
  };
}

/**
 * What went wrong in one sample: at most one cause for what was heard, plus loss on what was
 * sent and silence going out. Hearing is most specific first: loss explains gaps, then late
 * arrival does, and only gaps with neither point at the listener's own computer.
 *
 * Send loss (`remoteLossPct`, what the other end reports losing from us) is kept apart from
 * hearing: folded together, a line would say this person heard badly when it was the other one.
 *
 * Silence arriving is deliberately not a dropout: the sender's noise gate sends pure silence
 * whenever that person is just listening, so the listener cannot tell a cut from a pause. Cuts
 * in someone's speech are caught on their side (dspCutMonitor). For the same reason gaps count
 * only when filled in over sound: concealed silence is inaudible.
 */
export function audioDropouts(s: AudioSample): AudioDropoutKind[] {
  const kinds: AudioDropoutKind[] = [];
  const gaps = s.audibleConcealedPct >= CONCEALED_DROPOUT_PCT;
  if (s.inLossPct >= LOSS_DROPOUT_PCT) kinds.push("network-loss");
  else if (gaps && (s.jitterMs >= LATE_JITTER_MS || s.latePct >= LATE_DISCARD_PCT)) kinds.push("late-packets");
  else if (gaps) kinds.push("concealment-no-loss");
  if (s.remoteLossPct >= LOSS_DROPOUT_PCT) kinds.push("send-loss");
  if (s.outPackets === 0) kinds.push("no-outbound-packets");
  return kinds;
}
