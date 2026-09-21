import { memo } from "react";
import { Avatar, Box, Chip, IconButton, Tooltip, Typography } from "@mui/material";
import PushPinIcon from "@mui/icons-material/PushPin";
import PushPinOutlinedIcon from "@mui/icons-material/PushPinOutlined";
import PanToolIcon from "@mui/icons-material/PanTool";
import { getInitials, tintFor } from "./participantVisuals";
import { useIsSpeaking, LOCAL_SPEAKER_ID } from "../States/SpeakingStates";

export interface ParticipantRosterProps {
  /** [peerId, displayName] pairs, as held by VideoConference's participant state. */
  participants: [string, string][];
  localPeerId: string;
  pinnedPeerId: string | null;
  /** Remote peers with a raised hand. The local user's own state is `handRaised`. */
  raisedHands: Set<string>;
  handRaised: boolean;
  role?: string | null;
  onTogglePin: (peerId: string) => void;
}

interface RosterRowProps {
  peerId: string;
  name: string;
  isSelf: boolean;
  isPinned: boolean;
  hasRaisedHand: boolean;
  role?: string | null;
  onTogglePin: (peerId: string) => void;
}

/**
 * One participant row, subscribed to its own speaking flag.
 *
 * `activeSpeakers` used to arrive here as a prop threaded down from VideoConference through
 * onRosterChange and SessionPage's state, so a speech transition anywhere in the room
 * re-rendered SessionPage, the Quill editor and the entire video stage. Reading a per-peer
 * boolean from the speaking store instead confines each transition to the one or two rows whose
 * appearance actually changes. See States/SpeakingStates.ts.
 */
const RosterRow = memo(function RosterRow({
  peerId,
  name,
  isSelf,
  isPinned,
  hasRaisedHand,
  role,
  onTogglePin,
}: RosterRowProps) {
  // Speaking is derived from live audio analysis, so a muted participant never registers — no
  // separate mute state needed (and none is transmitted for anyone but yourself).
  const isSpeaking = useIsSpeaking(isSelf ? LOCAL_SPEAKER_ID : peerId);
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.75 }}>
      <Avatar
        sx={{
          width: 32, height: 32, fontSize: "0.75rem", fontWeight: 700, flexShrink: 0,
          // Hashed theme tokens keep participants apart without hardcoding colours.
          bgcolor: tintFor(peerId),
          // Sage ring while speaking, per the design brief. Static, not a
          // pulse — the brief allows exactly one animation and reserves it.
          outline: isSpeaking ? "2px solid" : "none",
          outlineColor: "success.main",
          outlineOffset: "1px",
          transition: "outline-color 150ms ease",
        }}
      >
        {getInitials(name)}
      </Avatar>

      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" color="text.primary" noWrap>
          {name}
          {isSelf && (
            <Typography component="span" variant="caption" color="text.disabled" sx={{ fontWeight: 600, ml: 0.5 }}>
              (You)
            </Typography>
          )}
        </Typography>
        {isSelf && role === "admin" && (
          <Typography variant="caption" sx={{ color: "warning.main", fontWeight: 700 }}>
            Host
          </Typography>
        )}
      </Box>

      {hasRaisedHand && (
        <Tooltip title="Hand raised">
          <PanToolIcon sx={{ fontSize: 16, color: "warning.main", flexShrink: 0 }} />
        </Tooltip>
      )}

      <Tooltip title={isPinned ? "Unpin" : "Pin to speaker view"}>
        <IconButton
          size="small"
          onClick={() => onTogglePin(peerId)}
          sx={{ p: 0.5, flexShrink: 0, color: isPinned ? "primary.main" : "text.disabled" }}
        >
          {isPinned ? <PushPinIcon sx={{ fontSize: 16 }} /> : <PushPinOutlinedIcon sx={{ fontSize: 16 }} />}
        </IconButton>
      </Tooltip>
    </Box>
  );
});

/** Participant list for the room panel's People tab. Extracted from
 *  VideoConference's inline roster so the panel can own it without that
 *  component also rendering a second copy on the stage. */
export default function ParticipantRoster({
  participants,
  localPeerId,
  pinnedPeerId,
  raisedHands,
  handRaised,
  role,
  onTogglePin,
}: ParticipantRosterProps) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5, p: 1.5 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
          In this room · {participants.length}
        </Typography>
        {role === "admin" && participants.length >= 5 && (
          <Chip label="Room Full" size="small" color="warning" sx={{ fontWeight: 700, fontSize: "0.65rem" }} />
        )}
      </Box>

      {participants.map(([peerId, name]) => {
        const isSelf = peerId === localPeerId;
        return (
          <RosterRow
            key={peerId}
            peerId={peerId}
            name={name}
            isSelf={isSelf}
            isPinned={pinnedPeerId === peerId}
            hasRaisedHand={isSelf ? handRaised : raisedHands.has(peerId)}
            role={role}
            onTogglePin={onTogglePin}
          />
        );
      })}
    </Box>
  );
}
