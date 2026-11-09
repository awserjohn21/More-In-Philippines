// The page a guest lands on from a lawyer's link: they type a name and knock on the lawyer's room,
// with no account. It fails as "This link was already used", "This link has expired" or "no
// longer works". This runs when someone opens a /join link a lawyer shared with them.

import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Alert, Box, Button, Card, Container, TextField, Typography } from "@mui/material";
import { generateSecretKey, nip19 } from "nostr-tools";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import api, { extractApiError } from "../Utils/apiClient";
import { buildLoginEvent, fetchLoginChallenge, signerFromNsec } from "../Utils/nostrLogin";
import { useTokenState } from "../States/AuthStates";
import { setNamespacedAccountInfo } from "../Utils/AuthContext";
import { writeStoredUserName } from "../Utils/SessionUserName";
import { GUEST_SESSION_KEY } from "./guestSession";

// Kept per link, so a guest who closed the tab by accident can rejoin with the same key; the key
// never leaves this browser and belongs to no profile.
function guestKeyFor(token: string): string {
  const slot = `moreinlaw.guestKey.${bytesToHex(sha256(new TextEncoder().encode(token))).slice(0, 16)}`;
  let nsec: string | null = null;
  try { nsec = localStorage.getItem(slot); } catch { /* storage blocked: a fresh key each time */ }
  if (!nsec) {
    nsec = nip19.nsecEncode(generateSecretKey());
    try { localStorage.setItem(slot, nsec); } catch { /* see above */ }
  }
  return nsec;
}

interface RedeemResponse {
  token: string;
  room_id: number;
  npub: string;
  display_name: string;
}

export default function JoinByLink() {
  const { token: tokenParam } = useParams();
  const navigate = useNavigate();
  const tokenRef = useRef<string | null>(tokenParam ?? null);
  const [name, setName] = useState("");
  const [joining, setJoining] = useState(false);
  const closed = (useLocation().state as { closed?: boolean } | null)?.closed === true;
  const [error, setError] = useState<string | null>(
    closed ? "Your guest visit has ended. Ask the lawyer for a new link to join again." : null,
  );

  // The token is the link's only secret: off the address bar, out of history and screenshots.
  useEffect(() => {
    if (tokenParam) window.history.replaceState(window.history.state, "", "/join");
  }, [tokenParam]);

  const join = async () => {
    const token = tokenRef.current;
    if (!token) {
      setError("This link is incomplete. Open the link the lawyer sent you again.");
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const signer = signerFromNsec(guestKeyFor(token));
      const challenge = await fetchLoginChallenge(signer.npub);
      const signed = await signer.sign(buildLoginEvent(signer.pubkeyHex, challenge));
      const { data } = await api.post<RedeemResponse>("/api/guest/redeem", {
        token,
        display_name: name,
        login: { npub: signer.npub, signature: signed.sig, event: signed },
      });
      const state = useTokenState.getState();
      state.setAuthContext("client");
      state.setAccessToken(data.token);
      // Room chat signs with the session's key, as after a pasted-nsec login. Without this a guest's
      // chat reads "unavailable". The throwaway key still never leaves this browser.
      setNamespacedAccountInfo("client", { pubkey: signer.pubkeyHex, signerType: "nsec", nsec: signer.nsec });
      writeStoredUserName(String(data.room_id), data.display_name);
      try { sessionStorage.setItem(GUEST_SESSION_KEY, String(data.room_id)); } catch { /* best effort */ }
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
            This link works for one person. If you leave by accident you can come back on this device; it stops
            working 10 minutes after you leave.
          </Typography>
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
