// Tells whether sound and picture actually go out to each other person in a call and come back.
// This runs when the user is in a video call. It explains a call that looks connected while
// someone still cannot be seen or heard.

export type Flow = "send+recv" | "send" | "recv" | "none" | "unknown";

export type VideoCodec = "vp8" | "vp9" | "h264" | "av1" | "-";
export type VideoDecode = "ok" | "stuck" | "-";

export interface FlowBaseline {
  audio: { sent: number; recv: number };
  video: { sent: number; recv: number; framesDecoded: number };
}

export interface MediaFlow {
  audio: Flow;
  video: Flow;
  vcodec: VideoCodec;
  vdec: VideoDecode;
}

const CODECS: readonly VideoCodec[] = ["vp8", "vp9", "h264", "av1"];

type Stat = Record<string, unknown>;
type Kind = "audio" | "video";

function read(report: RTCStatsReport): { totals: FlowBaseline; vcodec: VideoCodec } {
  const t: FlowBaseline = { audio: { sent: 0, recv: 0 }, video: { sent: 0, recv: 0, framesDecoded: 0 } };
  const byId = new Map<string, Stat>();
  let codecId: string | null = null;
  report.forEach((r: Stat) => {
    if (typeof r.id === "string") byId.set(r.id, r);
    const kind = r.kind as Kind;
    if (kind !== "audio" && kind !== "video") return;
    if (r.type === "outbound-rtp" && typeof r.packetsSent === "number") t[kind].sent += r.packetsSent;
    if (r.type === "inbound-rtp" && typeof r.packetsReceived === "number") t[kind].recv += r.packetsReceived;
    if (r.type === "inbound-rtp" && kind === "video") {
      if (typeof r.framesDecoded === "number") t.video.framesDecoded += r.framesDecoded;
      if (codecId === null && typeof r.codecId === "string") codecId = r.codecId;
    }
  });
  const mime = codecId ? byId.get(codecId)?.mimeType : undefined;
  const sub = typeof mime === "string" ? mime.split("/")[1]?.toLowerCase() : undefined;
  const vcodec = CODECS.find((c) => c === sub) ?? "-";
  return { totals: t, vcodec };
}

const flowOf = (sent: boolean, recv: boolean): Flow =>
  sent && recv ? "send+recv" : sent ? "send" : recv ? "recv" : "none";

/** Packet counters, not track or transceiver state: a negotiated "sendrecv" that carries
 *  nothing was exactly the link nobody could see in the 2026-11-24 three-person call.
 *  `vdec` goes one step further, because arriving packets still say nothing about whether
 *  this browser can play them. */
export function mediaFlowFromReport(
  peerId: string,
  report: RTCStatsReport,
  baselines: Map<string, FlowBaseline>,
): MediaFlow {
  const { totals: cur, vcodec } = read(report);
  const prev = baselines.get(peerId);
  baselines.set(peerId, cur);
  if (!prev) return { audio: "unknown", video: "unknown", vcodec, vdec: "-" };
  const of = (k: Kind) => flowOf(cur[k].sent > prev[k].sent, cur[k].recv > prev[k].recv);
  const videoArrived = cur.video.recv > prev.video.recv;
  const vdec: VideoDecode =
    cur.video.framesDecoded > prev.video.framesDecoded ? "ok" : videoArrived ? "stuck" : "-";
  return { audio: of("audio"), video: of("video"), vcodec, vdec };
}
