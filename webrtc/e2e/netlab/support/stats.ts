// Measures a lab call the way the browser itself sees it: for every pair of participants, the path
// the call took (same network, through routers, or through our relay) and what each one actually
// received. A pair with no row was never connected. This runs at each measuring step of a lab test.
import type { Call, Participant } from "./call";
import type { BotId } from "./lab";

export type Path = "lan" | "stun" | "relay-udp" | "relay-tcp" | "relay-tls" | "none";

/** What `from` received from `to` over one measuring window, and the path between them. */
export interface PairStats {
  from: BotId;
  to: BotId;
  path: Path;
  /** The app's own diagnostic tier for this peer (`__videoDiag()`), checked against `path`. */
  appTier: string;
  appVerdict: string;
  rttMs: number;
  audio: { packetsIn: number; lossPct: number; jitterMs: number; concealedPct: number };
  video: { fps: number; freezes: number; width: number; height: number; bytesIn: number };
  /** Why `to`'s video encoder held back when sending to `from`. */
  limitedBy: "none" | "cpu" | "bandwidth" | "other";
}

type Stat = Record<string, unknown> & { id: string; type: string };
interface PcSnapshot { peer: string | null; state: string; stats: Stat[] }
interface DiagPeer { peerId: string; tier: string; verdict?: { verdict?: string } | string }
interface Snapshot { at: number; ownPeerId: string | null; pcs: PcSnapshot[]; diagPeers: DiagPeer[] }

async function snapshot(p: Participant): Promise<Snapshot> {
  return p.page.evaluate(async () => {
    const w = window as unknown as {
      __netlabPcs: RTCPeerConnection[];
      __netlabUfragPeer: Record<string, string>;
      __videoDiagJson?: () => string;
    };
    const ufragOf = (sdp?: string) => (/a=ice-ufrag:(\S+)/.exec(sdp ?? "") ?? [])[1];
    const pcs = [];
    for (const pc of w.__netlabPcs ?? []) {
      if (pc.connectionState === "closed") continue;
      const peer =
        w.__netlabUfragPeer[ufragOf(pc.remoteDescription?.sdp) ?? ""] ??
        w.__netlabUfragPeer[ufragOf(pc.localDescription?.sdp) ?? ""] ??
        null;
      const stats: Record<string, unknown>[] = [];
      (await pc.getStats()).forEach((s) => stats.push({ ...s }));
      pcs.push({ peer, state: pc.connectionState, stats });
    }
    const diag = w.__videoDiagJson ? JSON.parse(w.__videoDiagJson()) : null;
    return {
      at: Date.now(),
      ownPeerId: diag?.session?.ownPeerId ?? null,
      pcs,
      diagPeers: diag?.peers ?? [],
    } as unknown as Snapshot;
  });
}

const num = (s: Stat | undefined, k: string): number => (typeof s?.[k] === "number" ? (s[k] as number) : 0);

// The connection to one peer that carries the call. The app may also hold a data-only connection,
// and a redial leaves the old one behind until it closes; the media one that is connected wins.
function mediaPc(snap: Snapshot, peerId: string): PcSnapshot | undefined {
  const mine = snap.pcs.filter((pc) => pc.peer === peerId && pc.stats.some((s) => s.type === "inbound-rtp" || s.type === "outbound-rtp"));
  return mine.find((pc) => pc.state === "connected") ?? mine[mine.length - 1];
}

function selected(pc: PcSnapshot | undefined): { pair?: Stat; local?: Stat; remote?: Stat } {
  if (!pc) return {};
  const byId = new Map(pc.stats.map((s) => [s.id, s]));
  const transport = pc.stats.find((s) => s.type === "transport" && s.selectedCandidatePairId);
  const pair = transport ? byId.get(transport.selectedCandidatePairId as string) : undefined;
  return {
    pair,
    local: pair ? byId.get(pair.localCandidateId as string) : undefined,
    remote: pair ? byId.get(pair.remoteCandidateId as string) : undefined,
  };
}

const inbound = (pc: PcSnapshot | undefined, kind: string) =>
  pc?.stats.find((s) => s.type === "inbound-rtp" && s.kind === kind);
const outbound = (pc: PcSnapshot | undefined, kind: string) =>
  pc?.stats.filter((s) => s.type === "outbound-rtp" && s.kind === kind);

function pathOf(mine: ReturnType<typeof selected>, theirs: ReturnType<typeof selected>, state: string): Path {
  if (!mine.pair || state !== "connected") return "none";
  const relay = (c?: Stat) => (c?.candidateType === "relay" ? `relay-${(c.relayProtocol as string) ?? "udp"}` : null);
  // My own relay leg is what my network sees; failing that, the other side's relay leg carries us.
  const viaRelay = relay(mine.local) ?? (mine.remote?.candidateType === "relay" ? relay(theirs.local) ?? "relay-udp" : null);
  if (viaRelay) return viaRelay as Path;
  return mine.local?.candidateType === "host" && mine.remote?.candidateType === "host" ? "lan" : "stun";
}

function limited(pcs: Stat[] | undefined): PairStats["limitedBy"] {
  const reasons = new Set((pcs ?? []).map((s) => s.qualityLimitationReason as string).filter((r) => r && r !== "none"));
  if (reasons.size === 0) return "none";
  if (reasons.has("cpu")) return "cpu";
  if (reasons.has("bandwidth")) return "bandwidth";
  return "other";
}

/**
 * Measures every ordered pair in the call over `windowMs`. Loss, concealment, freezes and bytes are
 * counted inside the window only, so a bad start does not haunt a later reading.
 */
export async function collectPairStats(call: Call, windowMs = 20_000): Promise<PairStats[]> {
  const before = new Map<BotId, Snapshot>();
  for (const p of call.participants) before.set(p.id, await snapshot(p));
  await call.lawyer.page.waitForTimeout(windowMs);
  const after = new Map<BotId, Snapshot>();
  for (const p of call.participants) after.set(p.id, await snapshot(p));

  const ids = call.participants.map((p) => p.id);
  const rows: PairStats[] = [];
  for (const from of ids) {
    for (const to of ids) {
      if (from === to) continue;
      const fromSnap = after.get(from)!;
      const toSnap = after.get(to)!;
      const toPeerId = toSnap.ownPeerId;
      const fromPeerId = fromSnap.ownPeerId;
      const pc = toPeerId ? mediaPc(fromSnap, toPeerId) : undefined;
      const pc0 = toPeerId ? mediaPc(before.get(from)!, toPeerId) : undefined;
      const back = fromPeerId ? mediaPc(toSnap, fromPeerId) : undefined;
      const mine = selected(pc);

      const a1 = inbound(pc, "audio");
      const a0 = inbound(pc0, "audio");
      const lost = num(a1, "packetsLost") - num(a0, "packetsLost");
      const got = num(a1, "packetsReceived") - num(a0, "packetsReceived");
      const samples = num(a1, "totalSamplesReceived") - num(a0, "totalSamplesReceived");
      const concealed =
        num(a1, "concealedSamples") - num(a1, "silentConcealedSamples") -
        (num(a0, "concealedSamples") - num(a0, "silentConcealedSamples"));
      const v1 = inbound(pc, "video");
      const v0 = inbound(pc0, "video");
      const diag = fromSnap.diagPeers.find((d) => d.peerId === toPeerId);
      const verdict = typeof diag?.verdict === "string" ? diag.verdict : diag?.verdict?.verdict;

      rows.push({
        from,
        to,
        path: pathOf(mine, selected(back), pc?.state ?? "none"),
        appTier: diag?.tier ?? "—",
        appVerdict: verdict ?? "—",
        rttMs: Math.round(num(mine.pair, "currentRoundTripTime") * 1000),
        audio: {
          packetsIn: got,
          lossPct: got + lost > 0 ? round1((lost / (got + lost)) * 100) : 0,
          jitterMs: Math.round(num(a1, "jitter") * 1000),
          concealedPct: samples > 0 ? round1((concealed / samples) * 100) : 0,
        },
        video: {
          // Over the whole window, not the browser's last-second reading: a moment's stall would
          // otherwise read as a dead stream, and a burst as a healthy one.
          fps: round1((num(v1, "framesDecoded") - num(v0, "framesDecoded")) / Math.max(1, (fromSnap.at - before.get(from)!.at) / 1000)),
          freezes: num(v1, "freezeCount") - num(v0, "freezeCount"),
          width: num(v1, "frameWidth"),
          height: num(v1, "frameHeight"),
          bytesIn: num(v1, "bytesReceived") - num(v0, "bytesReceived"),
        },
        limitedBy: limited(outbound(back, "video")),
      });
    }
  }
  return rows;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** The app's tier is coarser than the measured path: lan, stun or relay. */
export const pathClass = (p: Path): string => (p.startsWith("relay") ? "relay" : p);
