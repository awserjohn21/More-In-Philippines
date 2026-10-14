/**
 * The "<name> sent you a message" card a client or lawyer sees when a 1:1 message arrives
 * while they are elsewhere in the app. Clicking it opens that conversation; it sits apart
 * from the bottom-center system alerts so a message never reads like an error. Hidden on
 * the Messages page itself, whose conversation list already updates the moment a message
 * arrives. Shows no message text: a legal conversation shouldn't appear on screen unasked.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Avatar, Box, IconButton, Paper, Snackbar, Typography, useMediaQuery, useTheme } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { readProfile } from "../Utils/nostrProfileCache";
import { useNewMessageAnnouncements, type NewMessageAnnouncement } from "./newMessageNotice";

const SHOW_MS = 6_000;

interface Notice extends NewMessageAnnouncement {
  /** Messages from this person while the card has been showing. */
  count: number;
  /** Changes with every message, restarting the card and its timer. */
  id: number;
}

export function NewMessageCard({ messagesPath }: { messagesPath: string }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const navigate = useNavigate();
  const location = useLocation();
  const [notice, setNotice] = useState<Notice | null>(null);
  const nextIdRef = useRef(0);

  // Read inside the announcement handler, so a message that arrives on the Messages page
  // never surfaces later, after the user has moved on.
  const onMessagesPageRef = useRef(false);
  useEffect(() => {
    onMessagesPageRef.current = location.pathname.startsWith(messagesPath);
  }, [location.pathname, messagesPath]);

  useNewMessageAnnouncements(
    useCallback((announcement: NewMessageAnnouncement) => {
      if (onMessagesPageRef.current) return;
      nextIdRef.current += 1;
      const id = nextIdRef.current;
      setNotice((current) => ({
        ...announcement,
        count: current?.peerHex === announcement.peerHex ? current.count + 1 : 1,
        id,
      }));
    }, []),
  );

  const profile = notice ? readProfile(notice.peerHex)?.meta : undefined;
  const name =
    profile?.display_name || profile?.name || (notice ? `${notice.peerNpub.slice(0, 12)}…` : "");

  const openChat = () => {
    if (!notice) return;
    navigate(`${messagesPath}?peer=${encodeURIComponent(notice.peerNpub)}`);
    setNotice(null);
  };

  return (
    <Snackbar
      key={notice?.id}
      open={notice !== null}
      autoHideDuration={SHOW_MS}
      onClose={(_, reason) => {
        if (reason !== "clickaway") setNotice(null);
      }}
      anchorOrigin={isPhone ? { vertical: "top", horizontal: "center" } : { vertical: "top", horizontal: "right" }}
      // Clear of the 74px portal top bar, whose bell and avatar sit in this corner.
      sx={{ top: { md: 86 } }}
    >
      <Paper
        elevation={6}
        role="status"
        onClick={openChat}
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          py: 1.25,
          pl: 1.5,
          pr: 0.5,
          width: isPhone ? "100%" : 340,
          borderRadius: 2,
          cursor: "pointer",
        }}
      >
        <Avatar src={profile?.picture} sx={{ width: 36, height: 36 }}>
          {name.charAt(0).toUpperCase()}
        </Avatar>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" noWrap>
            <Box component="strong" sx={{ fontWeight: 600 }}>
              {name}
            </Box>{" "}
            sent you {!notice || notice.count === 1 ? "a message" : `${notice.count} messages`}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {isPhone ? "Tap" : "Click"} to open the conversation
          </Typography>
        </Box>
        <IconButton
          size="small"
          aria-label="Dismiss"
          onClick={(e) => {
            e.stopPropagation();
            setNotice(null);
          }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </Paper>
    </Snackbar>
  );
}
