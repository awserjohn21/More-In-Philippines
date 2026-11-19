// The page a guest lands on from a lawyer's shared link: they type a name and knock on the lawyer's
// room, with no account. A guest who reloads is taken straight back in. It fails as "This link has
// expired" or "no longer works". This runs when someone opens a /join link a lawyer shared.

import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Alert, Box, Button, Card, Container, TextField, Typography } from "@mui/material";
import { extractApiError, extractApiErrorCode } from "../Utils/apiClient";
import { forgetGuestKey, redeemGuestLink, rememberGuestLink, resumeGuest, GUEST_LINK_KEY, GUEST_SESSION_KEY } from "./guestSession";

export default function JoinByLink() {
  const { token: tokenParam } = useParams();
  const navigate = useNavigate();
  const tokenRef = useRef<string | null>(tokenParam ?? null);
  const [name, setName] = useState("");
  const [joining, setJoining] = useState(false);
  const locationState = useLocation().state as { closed?: boolean; left?: boolean } | null;
  const [error, setError] = useState<string | null>(
    locationState?.closed === true
      ? "Your guest visit has ended. Ask the lawyer for a new link to join again."
      : null,
  );

  // The token is the link's only secret: off the address bar and out of history. This tab keeps it
  // (sessionStorage dies with the tab) so a reload can come back without the lawyer's link.
  useEffect(() => {
    if (!tokenParam) return;
    rememberGuestLink(tokenParam);
    window.history.replaceState(window.history.state, "", "/join");
  }, [tokenParam]);

  // A reload of /join, or of the room page, must not ask the guest to start over.
  useEffect(() => {
    if (tokenParam || locationState?.left || locationState?.closed) return;
    let remembered: string | null = null;
    let room: string | null = null;
    try {
      remembered = sessionStorage.getItem(GUEST_LINK_KEY);
      room = sessionStorage.getItem(GUEST_SESSION_KEY);
    } catch { /* storage blocked: the form below still works */ }
    if (!remembered || !room) return;
    void resumeGuest().then((ok) => { if (ok) navigate(`/session/${room}`, { replace: true }); });
  }, [tokenParam, locationState, navigate]);

  const join = async () => {
    const token = tokenRef.current ?? (() => {
      try { return sessionStorage.getItem(GUEST_LINK_KEY); } catch { return null; }
    })();
    if (!token) {
      setError("This link is incomplete. Open the link the lawyer sent you again.");
      return;
    }
    setJoining(true);
    setError(null);
    try {
      let data;
      try {
        data = await redeemGuestLink(token, name);
      } catch (err) {
        // This key's earlier visit lapsed or ended; the link itself may still be open, so a new
        // guest knocks. A closed link refuses the new key too, and that is the answer shown.
        if (extractApiErrorCode(err) !== "GUEST_LINK_CLOSED") throw err;
        forgetGuestKey(token);
        data = await redeemGuestLink(token, name);
      }
      navigate(`/session/${data.room_id}`, { replace: true });
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setJoining(false);
    }
  };

  return (
    <Box component="main" sx={{ minHeight: "100vh", bgcolor: "background.default", py: { xs: 4, md: 8 } }}>
      <Container maxWidth="sm">
        <Card elevation={0} sx={{ p: { xs: 2.5, sm: 4 }, border: "1px solid", borderColor: "divider", borderRadius: 3 }}>
          <Typography component="h1" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", mb: 1 }}>
            Join the meeting room
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            You don&apos;t need an account. Type the name the lawyer will see, then knock. The lawyer will let you in.
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            Anyone with this link can knock, and the lawyer lets each person in. If you leave by accident you can
            come back on this device within 10 minutes.
          </Typography>
          {locationState?.left && !error && <Alert severity="info" sx={{ mb: 2 }}>You left the meeting.</Alert>}
          {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}
          <TextField
            label="Your name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            fullWidth
            slotProps={{ htmlInput: { maxLength: 60 } }}
            sx={{ mb: 2 }}
          />
          <Button variant="contained" size="large" fullWidth onClick={join} disabled={joining}
            sx={{ textTransform: "none", fontWeight: 600, minHeight: 48 }}>
            {joining ? "Joining…" : "Join and knock"}
          </Button>
        </Card>
      </Container>
    </Box>
  );
}
