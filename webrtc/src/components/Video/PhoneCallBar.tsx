// The buttons along the bottom of a call on a phone: More on the left, End in the middle, mic and
// camera on the right. More opens Chat, Present, Share, Raise hand and Other; the right pill opens Mic and
// Camera. This runs for the whole call on a phone. Goes wrong as: "I can't find the mute button",
// "the buttons cover the chat", "I can't hang up".
import { useState } from "react";
import { Box, ButtonBase, Stack, Typography } from "@mui/material";
import AppsRoundedIcon from "@mui/icons-material/AppsRounded";
import CallEndRoundedIcon from "@mui/icons-material/CallEndRounded";
import ChatBubbleRoundedIcon from "@mui/icons-material/ChatBubbleRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import DescriptionRoundedIcon from "@mui/icons-material/DescriptionRounded";
import MicOffRoundedIcon from "@mui/icons-material/MicOffRounded";
import MicRoundedIcon from "@mui/icons-material/MicRounded";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import PanToolRoundedIcon from "@mui/icons-material/PanToolRounded";
import ScreenShareRoundedIcon from "@mui/icons-material/ScreenShareRounded";
import StopScreenShareRoundedIcon from "@mui/icons-material/StopScreenShareRounded";
import VideocamOffRoundedIcon from "@mui/icons-material/VideocamOffRounded";
import VideocamRoundedIcon from "@mui/icons-material/VideocamRounded";

// MoreInLaw - Offline's call palette, copied so the two apps' calls read as one product.
const C = {
  gold: "#C9A24A",
  ink: "#0E1417",
  paper: "#F1E9D2",
  paperInk: "#102D37",
  danger: "#D66B4F",
  caption: "#A9B7BC",
  docked: "#1B2328",
  glass: "rgba(0,0,0,0.35)",
  flat: "rgba(255,255,255,0.1)",
};

/** Height of the docked strip; a sheet above it stops here. */
export const PHONE_BAR_DOCKED_H = 108;

interface PhoneCallBarProps {
  isMuted: boolean;
  isCameraOff: boolean;
  handRaised: boolean;
  chatUnread: number;
  /** A sheet is open, so the bar sits on a solid strip joined to it instead of floating. */
  docked: boolean;
  onToggleMute(): void;
  onToggleCamera(): void;
  onToggleHand(): void;
  onOpenChat(): void;
  onPresent?(): void;
  /** Set only where the browser can share a screen; phone browsers cannot. */
  onShare?(): void;
  isSharing?: boolean;
  onOther(el: HTMLElement): void;
  onLeave(): void;
}

function Item({ label, caption, onClick, bg, fg = "#fff", size = 50, badge, pressed, glass, children }: {
  label: string;
  caption: string;
  onClick: (el: HTMLElement) => void;
  bg?: string;
  fg?: string;
  size?: number;
  badge?: number;
  pressed?: boolean;
  glass: boolean;
  children: React.ReactNode;
}) {
  return (
    <ButtonBase
      aria-label={label}
      aria-pressed={pressed}
      onClick={(e) => onClick(e.currentTarget)}
      sx={{
        flexDirection: "column", gap: "4px", borderRadius: 2, minWidth: 52,
        ...(glass && { textShadow: "0 1px 3px rgba(0,0,0,0.7)" }),
        "& .pcb-c": { transition: "transform 150ms" },
        "&:active .pcb-c": { transform: "scale(.88)" },
        "@media (prefers-reduced-motion: reduce)": { "& .pcb-c": { transition: "none" } },
      }}
    >
      <Box className="pcb-c" sx={{
        width: size, height: size, borderRadius: "50%", display: "grid", placeItems: "center", position: "relative",
        bgcolor: bg ?? (glass ? C.glass : C.flat), color: fg,
        ...(glass && bg === undefined && { backdropFilter: "blur(10px)" }),
      }}>
        {children}
        {badge ? (
          <Box sx={{
            position: "absolute", top: -3, right: -4, minWidth: 18, height: 18, px: 0.5, borderRadius: 9,
            bgcolor: C.gold, color: C.ink, fontSize: 10.5, fontWeight: 700, display: "grid", placeItems: "center",
          }}>
            {badge > 9 ? "9+" : badge}
          </Box>
        ) : null}
      </Box>
      <Typography sx={{ fontSize: 10, color: pressed ? C.gold : C.caption, lineHeight: 1 }}>{caption}</Typography>
    </ButtonBase>
  );
}

// shortcut: Offline's spring pop-out and fold animations are skipped; add them if the trays feel abrupt.
export default function PhoneCallBar(p: PhoneCallBarProps) {
  const [tray, setTray] = useState<"more" | "me" | null>(null);
  const glass = !p.docked;
  // Every tray action closes the tray first, so the bar is back to End before anything else opens.
  const run = (fn: (el: HTMLElement) => void) => (el: HTMLElement) => { setTray(null); fn(el); };
  const close = <Item key="close" label="Close" caption="Close" glass={glass} bg="transparent" onClick={() => setTray(null)}><CloseRoundedIcon /></Item>;
  const off = { bg: C.paper, fg: C.paperInk };

  const shell = {
    position: "absolute" as const, zIndex: 20, display: "flex", alignItems: "flex-end",
    ...(p.docked
      ? { left: 0, right: 0, bottom: 0, height: PHONE_BAR_DOCKED_H, px: 2, pt: "28px", pb: "max(18px, env(safe-area-inset-bottom))", bgcolor: C.docked }
      : { left: 10, right: 10, bottom: "max(22px, env(safe-area-inset-bottom))", height: 76, px: 1.5, py: 0.75 }),
  };

  if (tray) {
    return (
      <Stack direction="row" sx={{ ...shell, justifyContent: "space-around" }}>
        {tray === "more" ? (
          <>
            <Item label="Chat" caption="Chat" glass={glass} badge={p.chatUnread} onClick={run(p.onOpenChat)}><ChatBubbleRoundedIcon sx={{ fontSize: 22 }} /></Item>
            {p.onPresent && (
              <Item label="Present a document" caption="Present" glass={glass} onClick={run(p.onPresent)}><DescriptionRoundedIcon /></Item>
            )}
            {p.onShare && (
              <Item
                label={p.isSharing ? "Stop sharing" : "Share your screen"} caption={p.isSharing ? "Stop" : "Share"} glass={glass}
                pressed={p.isSharing} {...(p.isSharing && { bg: C.gold, fg: C.ink })} onClick={run(p.onShare)}
              >
                {p.isSharing ? <StopScreenShareRoundedIcon sx={{ fontSize: 22 }} /> : <ScreenShareRoundedIcon sx={{ fontSize: 22 }} />}
              </Item>
            )}
            <Item
              label={p.handRaised ? "Lower hand" : "Raise hand"} caption="Hand" glass={glass} pressed={p.handRaised}
              {...(p.handRaised && { bg: C.gold, fg: C.ink })} onClick={run(p.onToggleHand)}
            >
              <PanToolRoundedIcon sx={{ fontSize: 22 }} />
            </Item>
            <Item label="Other controls" caption="Other" glass={glass} onClick={run(p.onOther)}><MoreHorizRoundedIcon /></Item>
            {close}
          </>
        ) : (
          <>
            {close}
            {/* Captions stay "Mic" and "Camera" whatever the state, so nothing in the row changes width. */}
            <Item label={p.isMuted ? "Unmute microphone" : "Mute microphone"} caption="Mic" glass={glass} pressed={p.isMuted} {...(p.isMuted && off)} onClick={run(p.onToggleMute)}>
              {p.isMuted ? <MicOffRoundedIcon /> : <MicRoundedIcon />}
            </Item>
            <Item label={p.isCameraOff ? "Turn camera on" : "Turn camera off"} caption="Camera" glass={glass} pressed={p.isCameraOff} {...(p.isCameraOff && off)} onClick={run(p.onToggleCamera)}>
              {p.isCameraOff ? <VideocamOffRoundedIcon /> : <VideocamRoundedIcon />}
            </Item>
          </>
        )}
      </Stack>
    );
  }

  const meState = p.isMuted && p.isCameraOff ? "muted, camera off" : p.isMuted ? "muted" : p.isCameraOff ? "camera off" : "mic and camera on";
  // Each half takes its side of the pill's shape, so an off half lights that side rather than reading as a round button.
  const half = (on: boolean, side: "left" | "right") => ({
    width: 50, height: 50, display: "grid", placeItems: "center",
    borderRadius: side === "left" ? "25px 0 0 25px" : "0 25px 25px 0",
    ...(on ? {} : { bgcolor: C.paper, color: C.paperInk }),
  });
  return (
    <Box sx={{ ...shell, display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 0.75 }}>
      <Box sx={{ justifySelf: "start" }}>
        <Item label="More controls" caption="More" glass={glass} badge={p.chatUnread} onClick={() => setTray("more")}><AppsRoundedIcon /></Item>
      </Box>
      <Item label="Leave call" caption="End" glass={glass} bg={C.danger} size={52} onClick={() => p.onLeave()}>
        <CallEndRoundedIcon sx={{ fontSize: 26 }} />
      </Item>
      <ButtonBase
        aria-label={`Microphone and camera: ${meState}`}
        onClick={() => setTray("me")}
        sx={{ justifySelf: "end", flexDirection: "column", gap: "4px", borderRadius: 2 }}
      >
        <Stack direction="row" sx={{
          alignItems: "center", height: 50, borderRadius: "25px", overflow: "hidden", color: "#fff",
          bgcolor: glass ? C.glass : C.flat, ...(glass && { backdropFilter: "blur(10px)" }),
        }}>
          <Box sx={half(!p.isMuted, "left")}>{p.isMuted ? <MicOffRoundedIcon /> : <MicRoundedIcon />}</Box>
          <Box sx={half(!p.isCameraOff, "right")}>{p.isCameraOff ? <VideocamOffRoundedIcon /> : <VideocamRoundedIcon />}</Box>
        </Stack>
        <Typography sx={{ fontSize: 10, color: C.caption, lineHeight: 1, ...(glass && { textShadow: "0 1px 3px rgba(0,0,0,0.7)" }) }}>
          Mic · Cam
        </Typography>
      </ButtonBase>
    </Box>
  );
}