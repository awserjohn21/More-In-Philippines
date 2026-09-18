/**
 * Floating, draggable, on-screen view of `sessionDiagnostics`' per-peer summaries.
 *
 * ## Why this exists, on top of `__videoDiag()`
 *
 * The console commands work, but they require DevTools open and someone who knows to type
 * them. For the office/LAN retest we want every participant to see their own connection tier
 * at a glance -- without touching the console -- so "we have proof" isn't limited to whoever
 * happened to have DevTools open when a pair failed.
 *
 * Unlike the existing bottom-left `meshStats` overlay (`?videostats=1` / `__videoStatsOn()`,
 * rendered inline in `VideoConference.tsx`), this panel:
 *   - needs no flag or URL param to appear -- it is meant to be visible by default for the
 *     retest, not opt-in;
 *   - is draggable, so it can be moved out of the way of whatever it's covering;
 *   - is dismissible per session via the X button, with the dismissal persisted so it doesn't
 *     reappear on every reload -- brought back with the control-bar diagnostics button
 *     (`useDiagPanelToggle`, next to Device settings) or `window.__videoDiagShow()`.
 *
 * Deliberately temporary in spirit: this is scaffolding for one specific test, not a permanent
 * fixture. Nothing here calls into the peer connections it reports on -- it only reads from
 * `sessionDiagnostics`'s module-level state, the same read-only relationship `videoStats.ts`
 * has with `RTCPeerConnection.getStats()`.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Box, IconButton, Typography, Chip, Collapse, Tooltip, useTheme } from "@mui/material";
import { alpha } from "@mui/material/styles";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import CloseIcon from "@mui/icons-material/Close";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import FileDownloadIcon from "@mui/icons-material/FileDownload";
import {
  getPeerSummaries,
  downloadDiagnosticsFile,
  classifyVerdict,
  isTurnKnownProvisioned,
  VERDICT_TEXT,
  type PeerDiagSummary,
  type ConnectionTier,
} from "./sessionDiagnostics";
import { useDiagPanelHidden, setDiagPanelHidden } from "./videoDiagVisibility";

const POSITION_STORAGE_KEY = "adVideoDiagPos";
const POLL_MS = 1000;
const DEFAULT_POS = { x: 16, y: 16 };
/** Matches the panel's fixed `width` below. Used for clamping, so keep the two in step. */
const PANEL_WIDTH = 280;
/** Enough of the panel that its drag handle stays grabbable no matter how it was positioned. */
const MIN_VISIBLE_HEIGHT = 40;

const TIER_META: Record<ConnectionTier, { label: string; color: "success" | "warning" | "error" | "default" }> = {
  lan: { label: "LAN", color: "success" },
  stun: { label: "STUN", color: "warning" },
  relay: { label: "RELAY", color: "warning" },
  connecting: { label: "…", color: "default" },
  failed: { label: "FAILED", color: "error" },
};

/** Keeps a position on-screen. A stored position is only as good as the window it was saved in:
 *  a spot from a large monitor, or from before a rotate/resize, otherwise puts the panel where
 *  nothing can reach it — and since the only way to move it is grabbing its (now off-screen)
 *  header, that state is unrecoverable without clearing storage. */
function clampToViewport(x: number, y: number): { x: number; y: number } {
  if (typeof window === "undefined") return { x, y };
  const maxX = Math.max(0, window.innerWidth - PANEL_WIDTH);
  const maxY = Math.max(0, window.innerHeight - MIN_VISIBLE_HEIGHT);
  return {
    x: Math.min(Math.max(0, x), maxX),
    y: Math.min(Math.max(0, y), maxY),
  };
}

function loadPosition(): { x: number; y: number } {
  try {
    const raw = localStorage.getItem(POSITION_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as { x?: unknown; y?: unknown };
      // Number.isFinite, not typeof: JSON.parse happily yields NaN/Infinity from a hand-edited
      // or corrupted value, and those propagate into an unrenderable `left`/`top`.
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
        return clampToViewport(p.x as number, p.y as number);
      }
    }
  } catch {
    /* private mode / blocked storage — fall through to the default */
  }
  return DEFAULT_POS;
}

export default function VideoDiagPanel() {
  const theme = useTheme();
  const hidden = useDiagPanelHidden();
  const [collapsed, setCollapsed] = useState(false);
  const [peers, setPeers] = useState<PeerDiagSummary[]>([]);
  const [pos, setPos] = useState(loadPosition);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    /** Latest clamped position, tracked here so the gesture can be persisted without reading
     *  React state (which would lag a frame) or writing from inside a state updater. */
    lastX?: number;
    lastY?: number;
  } | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (hidden) return;
    const timer = window.setInterval(() => setPeers(getPeerSummaries()), POLL_MS);
    setPeers(getPeerSummaries());
    return () => window.clearInterval(timer);
  }, [hidden]);

  // Console escape hatch: the X button persists the dismissal, so this is how it comes back
  // without a page reload wiping the room state.
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__videoDiagShow = () => {
      setDiagPanelHidden(false);
      return "diagnostics panel shown";
    };
    return () => {
      delete w.__videoDiagShow;
    };
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // Never capture a press that landed on one of the header's buttons. Pointer capture
      // retargets the compatibility mouse events -- including `click` -- to the capturing
      // element, so capturing here on the buttons' ancestor swallowed their onClick entirely:
      // Export, Collapse and Close were all dead, and Export is the whole point of the panel.
      if ((e.target as HTMLElement).closest("button")) return;
      dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [pos],
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const w = panelRef.current?.offsetWidth ?? PANEL_WIDTH;
    const h = panelRef.current?.offsetHeight ?? MIN_VISIBLE_HEIGHT;
    const next = {
      x: Math.min(Math.max(0, drag.origX + e.clientX - drag.startX), Math.max(0, window.innerWidth - w)),
      y: Math.min(Math.max(0, drag.origY + e.clientY - drag.startY), Math.max(0, window.innerHeight - h)),
    };
    drag.lastX = next.x;
    drag.lastY = next.y;
    setPos(next);
  }, []);

  /** Shared by pointerup and pointercancel. Persisting reads from `dragRef` rather than from a
   *  `setPos` updater: an updater is a pure function React deliberately double-invokes under
   *  StrictMode, and it wouldn't run at all if the component unmounted mid-gesture. */
  const endDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (drag.lastX !== undefined && drag.lastY !== undefined) {
      try {
        localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify({ x: drag.lastX, y: drag.lastY }));
      } catch {
        /* ignore */
      }
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released, or capture was never taken */
    }
  }, []);

  const dismiss = () => setDiagPanelHidden(true);

  const handleExport = () => {
    const status = downloadDiagnosticsFile();
    setExportStatus(status);
    window.setTimeout(() => setExportStatus(null), 2500);
  };

  if (hidden) return null;

  const connectedCount = peers.filter((p) => p.tier === "lan" || p.tier === "stun").length;
  const failedCount = peers.filter((p) => p.tier === "failed").length;

  // Answers "was the relay involved at all?", which the per-peer tier alone cannot: a direct
  // connection reads as "stun" whether or not a relay was ever offered, and those are very
  // different situations to be looking at when a call misbehaves. Note that a relay being
  // available and unused is the *better* outcome — it means a direct path was found anyway.
  const relayedCount = peers.filter((p) => p.tier === "relay").length;
  const turnProvisioned = isTurnKnownProvisioned();
  const relayStatus =
    turnProvisioned === undefined
      ? { label: "Relay: checking…", color: "text.disabled" }
      : !turnProvisioned
        ? { label: "Relay: not configured", color: "text.disabled" }
        : relayedCount > 0
          ? { label: `Relay: carrying ${relayedCount} of ${peers.length}`, color: "warning.main" }
          : { label: "Relay: available, not needed", color: "success.main" };

  return (
    <Box
      ref={panelRef}
      sx={{
        position: "fixed",
        left: pos.x,
        top: pos.y,
        zIndex: 4000,
        width: 280,
        maxWidth: "calc(100vw - 32px)",
        borderRadius: 2,
        overflow: "hidden",
        bgcolor: alpha(theme.palette.background.paper, 0.96),
        color: "text.primary",
        boxShadow: 6,
        border: 1,
        borderColor: "divider",
        userSelect: "none",
      }}
    >
      <Box
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        // Without these, a gesture cancelled by the OS or browser (touch scroll takeover, context
        // menu, capture stolen) leaves dragRef populated — and the panel then follows a plain
        // hover with no button held down.
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 0.5,
          px: 1,
          py: 0.5,
          cursor: "grab",
          bgcolor: alpha(theme.palette.text.primary, 0.04),
          "&:active": { cursor: "grabbing" },
        }}
      >
        <DragIndicatorIcon sx={{ fontSize: 16, opacity: 0.5, flexShrink: 0 }} />
        <Typography variant="caption" sx={{ fontWeight: 600, flexGrow: 1, whiteSpace: "nowrap" }}>
          Connection Diagnostics
        </Typography>
        {collapsed && peers.length > 0 && (
          <Chip
            size="small"
            label={`${connectedCount}/${peers.length}${failedCount ? ` ⚠${failedCount}` : ""}`}
            color={failedCount ? "error" : "default"}
            sx={{ height: 18, fontSize: 10, "& .MuiChip-label": { px: 0.75 } }}
          />
        )}
        <Tooltip title="Export diagnostics JSON">
          <IconButton size="small" onClick={handleExport} aria-label="Export diagnostics JSON">
            <FileDownloadIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <IconButton
          size="small"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? "Expand diagnostics panel" : "Collapse diagnostics panel"}
        >
          {collapsed ? <ExpandMoreIcon sx={{ fontSize: 16 }} /> : <ExpandLessIcon sx={{ fontSize: 16 }} />}
        </IconButton>
        <Tooltip title="Hide (bring it back with the diagnostics button in the control bar)">
          <IconButton size="small" onClick={dismiss} aria-label="Hide diagnostics panel">
            <CloseIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
      </Box>

      <Collapse in={!collapsed}>
        <Box sx={{ px: 1, py: 0.75, display: "flex", flexDirection: "column", gap: 0.5 }}>
          <Typography
            variant="caption"
            sx={{ color: relayStatus.color, fontWeight: 600, letterSpacing: 0.2 }}
          >
            {relayStatus.label}
          </Typography>
          {peers.length === 0 && (
            <Typography variant="caption" sx={{ color: "text.secondary", fontStyle: "italic" }}>
              No peers yet — waiting to connect…
            </Typography>
          )}
          {peers.map((p) => {
            const tier = TIER_META[p.tier];
            const pairLabel = p.selectedPair ? `${p.selectedPair.local}/${p.selectedPair.remote}` : "—";
            const connectLabel = p.timeToConnectMs !== null ? `${(p.timeToConnectMs / 1000).toFixed(1)}s` : "—";
            const verdict = classifyVerdict(p, Date.now(), {
              turnProvisioned: isTurnKnownProvisioned(),
            });
            // A plain healthy verdict ("connected-lan"/"connected-stun") and "connecting" say
            // nothing the tier chip and pair label haven't already, so showing them is noise.
            // Hairpinning is the exception: it reads as success everywhere else in this row,
            // and the whole point is that it's a success worth questioning.
            const showVerdict =
              verdict === "connected-hairpinned" ||
              (verdict !== "connecting" && !verdict.startsWith("connected-"));
            return (
              <Box
                key={p.peerId}
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 0.25,
                  py: 0.5,
                  borderTop: 1,
                  borderColor: "divider",
                  "&:first-of-type": { borderTop: 0 },
                }}
              >
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                  <Typography
                    variant="caption"
                    sx={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", flexGrow: 1 }}
                  >
                    {p.peerId.slice(0, 8)}
                  </Typography>
                  <Chip
                    size="small"
                    label={tier.label}
                    color={tier.color}
                    sx={{ height: 16, fontSize: 9.5, fontWeight: 700, "& .MuiChip-label": { px: 0.6 } }}
                  />
                </Box>
                <Typography
                  variant="caption"
                  sx={{
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                    fontSize: 10.5,
                    color: "text.secondary",
                  }}
                >
                  pair {pairLabel} · {connectLabel} · ×{p.dialAttempts}
                </Typography>
                {showVerdict && (
                  <Typography variant="caption" sx={{ fontSize: 10, color: "warning.main", lineHeight: 1.35 }}>
                    {VERDICT_TEXT[verdict]}
                  </Typography>
                )}
                {p.lastError && (
                  <Typography variant="caption" sx={{ fontSize: 10, color: "error.main" }}>
                    {p.lastError}
                  </Typography>
                )}
              </Box>
            );
          })}
        </Box>
      </Collapse>

      {exportStatus && (
        <Box sx={{ px: 1, py: 0.5, borderTop: 1, borderColor: "divider" }}>
          <Typography variant="caption" sx={{ fontSize: 10, color: "text.secondary" }}>
            {exportStatus}
          </Typography>
        </Box>
      )}
    </Box>
  );
}
