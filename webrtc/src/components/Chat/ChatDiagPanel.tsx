import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Chip, Collapse, IconButton, Stack, Tooltip, Typography, alpha, useTheme } from "@mui/material";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import CloseIcon from "@mui/icons-material/Close";
import { CHAT_TRANSPORT, ROOM_CHAT_TRANSPORT } from "../../config/api";
import { convertToHex } from "../Utils/NostrUtilsGlobal";
import { copyTextToClipboard } from "../Utils/clipboard";
import { getRelayConnectionStatus } from "../Utils/mlsTransport";
import { getKeyPackagePublishedAt } from "../Utils/mlsEngineShared";
import {
  classifyChatVerdict,
  formatChatDiagnostics,
  getChatLineDiag,
  CHAT_VERDICT_TEXT,
  type ChatVerdict,
} from "../Utils/chatDiagnostics";
import { setChatDiagVisible, useChatDiagVisible } from "./chatDiagVisibility";

const POLL_MS = 1000;
const POS_STORAGE_KEY = "adChatDiagPos";

/** Below VideoDiagPanel's 4000 so it never covers the video diagnostics. */
const Z_INDEX = 3900;

type ChipColor = "success" | "warning" | "error" | "default";

const VERDICT_COLOR: Record<ChatVerdict, ChipColor> = {
  connected: "success",
  establishing: "default",
  "confirming-peer": "default",
  "awaiting-invite": "warning",
  "waiting-for-peer": "warning",
  "peer-key-package-stale": "error",
  "publishing-identity": "warning",
  "relays-unreachable": "error",
  "timed-out": "error",
  failed: "error",
  split: "error",
  unknown: "default",
};

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

const secs = (ms: number) => `${Math.round(ms / 1000)}s`;

interface PeerInput {
  npub: string;
  label: string;
}

interface Row {
  label: string;
  hex: string;
  verdict: ChatVerdict;
  detail: string;
}

function clampToViewport(x: number, y: number, w = 300, h = 220) {
  const maxX = Math.max(8, window.innerWidth - w - 8);
  const maxY = Math.max(8, window.innerHeight - h - 8);
  return { x: Math.min(Math.max(8, x), maxX), y: Math.min(Math.max(8, y), maxY) };
}

function loadPos(): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x: number; y: number };
      return clampToViewport(parsed.x, parsed.y);
    }
  } catch {
    /* fall through to default */
  }
  return clampToViewport(16, 96);
}

/**
 * Live view of which participants this device actually has an open encrypted
 * chat line to, and for anyone still connecting, which stage they're in and
 * how long they've been there.
 *
 * Exists because every stalled handshake used to look identical from the
 * outside — the header said "Connecting…" whether the peer's key package
 * simply hadn't reached the relays yet (normal, resolves in under a minute) or
 * the line was never going to come up at all.
 *
 * Mirrors `Video/VideoDiagPanel.tsx`: same floating draggable shell, same 1s
 * poll rather than a subscription, same semantic chip colours.
 */
/** `kind` says which chat this panel reports on: the video room's (default) or the 1:1 Messages chat. */
export default function ChatDiagPanel({ peers, kind = "room" }: { peers: PeerInput[]; kind?: "room" | "dm" }) {
  const theme = useTheme();
  const visible = useChatDiagVisible();
  const [collapsed, setCollapsed] = useState(false);
  const [pos, setPos] = useState(loadPos);
  const [rows, setRows] = useState<Row[]>([]);
  const [relays, setRelays] = useState<{ connected: number; total: number }>({ connected: 0, total: 0 });
  const [keyPackageAge, setKeyPackageAge] = useState<number | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  // Peers are re-read every tick rather than subscribed to: the underlying
  // diagnostics are plain module state mutated by the MLS socket, which has no
  // change notification of its own.
  const peersKey = peers.map((p) => `${p.npub}:${p.label}`).join("|");
  useEffect(() => {
    if (!visible) return;
    const tick = () => {
      const now = Date.now();
      const relayStatus = getRelayConnectionStatus();
      const connected = relayStatus.filter((r) => r.connected).length;
      setRelays({ connected, total: relayStatus.length });
      const publishedAt = getKeyPackagePublishedAt();
      setKeyPackageAge(publishedAt === null ? null : now - publishedAt);

      setRows(
        peers.map(({ npub, label }) => {
          const hex = convertToHex(npub);
          if (!hex) return { label, hex: "", verdict: "unknown" as ChatVerdict, detail: "invalid npub" };
          const rec = getChatLineDiag(hex);
          if (!rec) return { label, hex, verdict: "unknown" as ChatVerdict, detail: "no line yet" };
          // relaysConnected is left undefined when the pool exposes nothing,
          // so "unknown" never masquerades as "nothing connected".
          const verdict = classifyChatVerdict(rec, now, {
            relaysConnected: relayStatus.length > 0 ? connected : undefined,
          });
          const timing =
            rec.timeToConnectMs !== null
              ? `in ${secs(rec.timeToConnectMs)}`
              : `${secs(now - rec.stageStartedAt)} · ${rec.stage}`;
          const group = rec.groupId
            ? ` · group ${rec.groupId.slice(0, 8)}` +
              (rec.groupsWithPeer !== null && rec.groupsWithPeer > 1 ? ` of ${rec.groupsWithPeer}` : "") +
              (rec.groupChosenBy ? ` (${rec.groupChosenBy})` : "")
            : "";
          const stray =
            rec.strayMessages > 0
              ? ` · ${rec.strayMessages} from them on ${(rec.lastStrayGroupId ?? "").slice(0, 8)}`
              : "";
          return { label, hex, verdict, detail: timing + group + stray };
        }),
      );
    };
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, peersKey]);

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__chatDiagShow = () => {
      setChatDiagVisible(true);
      return "chat diagnostics panel shown";
    };
    w.__chatDiag = () =>
      formatChatDiagnostics(
        peers.map(({ npub, label }) => ({ peerPubkeyHex: convertToHex(npub) ?? "", label })),
      );
    return () => {
      delete w.__chatDiagShow;
      delete w.__chatDiag;
    };
  }, [peersKey, peers]);

  const onCopy = useCallback(async () => {
    const text = formatChatDiagnostics(
      peers.map(({ npub, label }) => ({ peerPubkeyHex: convertToHex(npub) ?? "", label })),
    );
    const ok = await copyTextToClipboard(text);
    setCopyStatus(ok ? "Copied" : "Couldn't copy — select the console output instead");
    setTimeout(() => setCopyStatus(null), 2500);
  }, [peers]);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return; // don't swallow header buttons
    dragRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    setPos(clampToViewport(e.clientX - dragRef.current.dx, e.clientY - dragRef.current.dy));
  };
  const onPointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos));
    } catch {
      /* blocked storage — position just won't persist */
    }
  };

  const transport = kind === "dm" ? CHAT_TRANSPORT : ROOM_CHAT_TRANSPORT;
  if (!visible || transport !== "mls") return null;

  const connectedCount = rows.filter((r) => r.verdict === "connected").length;

  return (
    <Box
      sx={{
        position: "fixed",
        left: pos.x,
        top: pos.y,
        zIndex: Z_INDEX,
        width: 300,
        maxWidth: "calc(100vw - 32px)",
        borderRadius: 2,
        bgcolor: alpha(theme.palette.background.paper, 0.96),
        boxShadow: 6,
        border: 1,
        borderColor: "divider",
        userSelect: "none",
      }}
    >
      <Stack
        direction="row"
        spacing={0.5}
        sx={{ alignItems: "center", px: 1, py: 0.75, cursor: "grab", touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <DragIndicatorIcon sx={{ fontSize: 16, color: "text.disabled" }} />
        <Typography variant="caption" sx={{ fontWeight: 700, flex: 1 }}>
          Chat diagnostics
        </Typography>
        {collapsed && (
          <Chip
            size="small"
            label={`${connectedCount}/${rows.length}`}
            color={connectedCount === rows.length && rows.length > 0 ? "success" : "warning"}
            sx={{ height: 16, fontSize: 9.5, fontWeight: 700, "& .MuiChip-label": { px: 0.6 } }}
          />
        )}
        <Tooltip title="Copy diagnostics">
          <IconButton size="small" onClick={onCopy} aria-label="Copy chat diagnostics">
            <ContentCopyIcon sx={{ fontSize: 14 }} />
          </IconButton>
        </Tooltip>
        <IconButton size="small" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? <ExpandMoreIcon sx={{ fontSize: 16 }} /> : <ExpandLessIcon sx={{ fontSize: 16 }} />}
        </IconButton>
        <IconButton size="small" onClick={() => setChatDiagVisible(false)} aria-label="Close chat diagnostics">
          <CloseIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Stack>

      <Collapse in={!collapsed}>
        <Box sx={{ px: 1.25, pb: 1.25, display: "flex", flexDirection: "column", gap: 1 }}>
          <Typography variant="caption" sx={{ color: "text.secondary", fontFamily: MONO, fontSize: 10.5 }}>
            relays {relays.total === 0 ? "unknown" : `${relays.connected}/${relays.total}`} · your key{" "}
            {keyPackageAge === null ? "not published" : `${secs(keyPackageAge)} old`}
          </Typography>

          {rows.length === 0 ? (
            <Typography variant="caption" color="text.disabled">
              No other participants yet.
            </Typography>
          ) : (
            rows.map((row) => (
              <Box key={row.hex || row.label} sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
                <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                  <Typography variant="caption" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>
                    {row.label}
                  </Typography>
                  <Chip
                    size="small"
                    label={row.verdict}
                    color={VERDICT_COLOR[row.verdict]}
                    sx={{ height: 16, fontSize: 9.5, fontWeight: 700, "& .MuiChip-label": { px: 0.6 } }}
                  />
                </Stack>
                <Typography variant="caption" sx={{ color: "text.disabled", fontSize: 10.5 }}>
                  {CHAT_VERDICT_TEXT[row.verdict]} · {row.detail}
                </Typography>
              </Box>
            ))
          )}

          {copyStatus && (
            <Typography variant="caption" sx={{ color: "text.secondary", fontSize: 10.5 }}>
              {copyStatus}
            </Typography>
          )}
        </Box>
      </Collapse>
    </Box>
  );
}
