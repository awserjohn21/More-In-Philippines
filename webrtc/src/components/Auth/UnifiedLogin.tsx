import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from "@mui/material";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import ExtensionIcon from "@mui/icons-material/Extension";
import BalanceIcon from "@mui/icons-material/Balance";
import ArrowBackIosNewIcon from "@mui/icons-material/ArrowBackIosNew";

import { extractApiError, extractApiErrorCode } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { usePendingKeyState } from "../States/AuthStates";
import {
  InvalidNsecError,
  LoginSigner,
  NoExtensionError,
  performNostrLogin,
  signerFromExtension,
  signerFromNsec,
} from "../Utils/nostrLogin";
import { applyLoginSideEffects } from "./applyLoginSideEffects";
import { LOGIN_POLICIES, sanitizeRedirect, UnifiedLoginResponse } from "./loginPolicy";

/**
 * The one login page.
 *
 * Every persona pastes an nsec (or uses a NIP-07 extension) here; the server resolves the role
 * from the `users` row and this page routes accordingly via `LOGIN_POLICIES`. Replaces five
 * per-role pages that each hardcoded their own endpoint, their own post-login state writes, and
 * their own destination — an arrangement that required the user to already know which URL served
 * their persona.
 *
 * Local `useState` for the nsec rather than `useLoginState`: that store's single global
 * `formData.nsec` slot was shared by all five pages and kept a typed secret alive across route
 * changes.
 */
function UnifiedLogin() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirect = sanitizeRedirect(searchParams.get("redirect"));

  const [nsec, setNsec] = useState("");
  const [showNsec, setShowNsec] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; unregistered: boolean } | null>(null);
  // The signer from the most recent failed attempt — held only so "Create an account" can hand
  // it to signup on USER_NOT_FOUND (see below) instead of silently generating a different key.
  const [lastSigner, setLastSigner] = useState<LoginSigner | null>(null);
  /** A terminal state with nowhere to navigate — staff pending/rejected. */
  const [terminal, setTerminal] = useState<{
    panel: "pending" | "rejected";
    message: string;
  } | null>(null);

  const reset = () => {
    setTerminal(null);
    setError(null);
    setNsec("");
  };

  /** Both entry points funnel through here, so nsec and extension login can't diverge. */
  const runLogin = async (makeSigner: () => LoginSigner | Promise<LoginSigner>) => {
    setLoading(true);
    setError(null);

    let signer: LoginSigner;
    try {
      signer = await makeSigner();
    } catch (err) {
      if (err instanceof InvalidNsecError || err instanceof NoExtensionError) {
        setError({ message: err.message, unregistered: false });
      } else {
        setError({ message: "Couldn't read that key.", unregistered: false });
      }
      setLoading(false);
      return;
    }

    try {
      const resp = await performNostrLogin<UnifiedLoginResponse>({
        signer,
        endpoint: "/api/login/verify_unified",
      });

      applyLoginSideEffects(resp, signer);

      const outcome = LOGIN_POLICIES[resp.role].resolve(resp, { npub: signer.npub, redirect });
      if (outcome.kind === "panel") {
        setTerminal({ panel: outcome.panel, message: outcome.message });
        return;
      }
      if (outcome.alert) {
        showAlert(outcome.alert.message, outcome.alert.variant);
      }
      navigate(outcome.to);
    } catch (err) {
      // `USER_NOT_FOUND` isn't a failure so much as a fork in the road: the key is valid, it
      // just has no account behind it. Deliberately not an auto-redirect — a mistyped nsec is
      // still a valid key for some other account, and bouncing straight into signup on a typo
      // would produce duplicate accounts.
      const unregistered = extractApiErrorCode(err) === "USER_NOT_FOUND";
      if (unregistered) {
        setLastSigner(signer);
      }
      setError({ message: extractApiError(err), unregistered });
    } finally {
      setLoading(false);
    }
  };

  const cardWrapper = (children: React.ReactNode) => (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <Box
        sx={{
          bgcolor: "text.primary",
          color: "background.paper",
          px: { xs: 2, sm: 4 },
          py: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
          <BalanceIcon sx={{ fontSize: 26 }} />
          <Box>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.15rem", letterSpacing: "0.1em", lineHeight: 1.2 }}>
              AUTO DRAFTER
            </Typography>
            <Typography variant="caption" sx={{ letterSpacing: "0.2em", opacity: 0.65, display: "block", fontSize: "0.62rem" }}>
              SECURE SIGN IN
            </Typography>
          </Box>
        </Box>
        <Button
          component={Link}
          to="/"
          variant="outlined"
          startIcon={<ArrowBackIosNewIcon sx={{ fontSize: "0.8rem !important" }} />}
          sx={{
            color: "inherit",
            borderColor: "rgba(255,255,255,0.35)",
            borderRadius: 5,
            textTransform: "uppercase",
            fontSize: "0.78rem",
            letterSpacing: "0.08em",
            px: 3.5,
            py: 1,
            "&:hover": { borderColor: "rgba(255,255,255,0.6)", bgcolor: "rgba(255,255,255,0.06)" },
          }}
        >
          Back to site
        </Button>
      </Box>

      <Box
        sx={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          p: 2,
          background: "radial-gradient(circle at 28% 22%, #EEE1CE 0%, #DCC4A2 55%, #C7A984 100%)",
        }}
      >
        <Card sx={{ maxWidth: 600, width: "100%", borderRadius: 3, boxShadow: "0 20px 50px rgba(0,0,0,0.18)" }}>
          <CardContent sx={{ p: { xs: 3, sm: 5 } }}>{children}</CardContent>
        </Card>
      </Box>
    </Box>
  );

  if (terminal) {
    return cardWrapper(
      <>
        <Typography variant="h5" sx={{ fontWeight: 600, mb: 2 }}>
          {terminal.panel === "pending" ? "Awaiting approval" : "Can't sign in"}
        </Typography>
        <Alert severity={terminal.panel === "pending" ? "warning" : "error"} sx={{ mb: 3 }}>
          {terminal.message}
        </Alert>
        <Button variant="outlined" fullWidth onClick={reset}>
          Use a different key
        </Button>
      </>
    );
  }

  return cardWrapper(
    <>
      <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 }}>
        Log in
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {redirect?.startsWith("/session/")
          ? "Please enter your NSEC to join the private session."
          : "Please enter your NSEC to log in."}
      </Typography>

      {error && (
        <Alert severity={error.unregistered ? "info" : "error"} sx={{ mb: 2.5 }}>
          {error.message}
          {error.unregistered && (
            <Box sx={{ mt: 1.5 }}>
              <Button
                variant="contained"
                size="small"
                onClick={() => {
                  // Hand the key that just failed login to signup, so it registers *this*
                  // key instead of generating a new one out from under the user.
                  if (lastSigner) {
                    usePendingKeyState.getState().setPendingKey({
                      npub: lastSigner.npub,
                      nsec: lastSigner.nsec,
                      signerType: lastSigner.signerType,
                    });
                  }
                  navigate(redirect ? `/signup?redirect=${encodeURIComponent(redirect)}` : "/signup");
                }}
              >
                Create an account
              </Button>
            </Box>
          )}
        </Alert>
      )}

      <Box
        component="form"
        onSubmit={(e: React.FormEvent) => {
          e.preventDefault();
          void runLogin(() => signerFromNsec(nsec));
        }}
      >
        <Typography
          variant="caption"
          sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", color: "text.secondary", fontWeight: 600, mb: 0.75 }}
        >
          NSEC
        </Typography>
        <TextField
          placeholder="nsec1…"
          fullWidth
          type={showNsec ? "text" : "password"}
          value={nsec}
          onChange={(e) => setNsec(e.target.value)}
          disabled={loading}
          slotProps={{
            // The "NSEC" caption above is a plain Typography, not a real <label>, since the
            // mockup places it outside MUI's floating-label treatment. aria-label keeps the
            // field genuinely accessible (a placeholder alone isn't an accessible name).
            htmlInput: { "aria-label": "Secret Key (nsec)" },
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    onClick={() => setShowNsec((prev) => !prev)}
                    edge="end"
                    size="small"
                    aria-label={showNsec ? "Hide secret key" : "Show secret key"}
                  >
                    {showNsec ? (
                      <VisibilityOff fontSize="small" />
                    ) : (
                      <Visibility fontSize="small" />
                    )}
                  </IconButton>
                </InputAdornment>
              ),
            },
          }}
        />
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1, mb: 3 }}>
          Your key signs in locally and never leaves this device. Your role is resolved automatically.
        </Typography>
        <Button
          type="submit"
          variant="contained"
          fullWidth
          disabled={loading || nsec.trim().length === 0}
          startIcon={loading ? <CircularProgress size={18} color="inherit" /> : undefined}
          sx={{ py: 1.4, borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.1em", fontWeight: 700 }}
        >
          {loading ? "Logging in…" : "Log in"}
        </Button>
      </Box>

      <Box sx={{ mt: 2.5, textAlign: "center" }}>
        <Button
          variant="text"
          size="small"
          disabled={loading}
          startIcon={<ExtensionIcon fontSize="small" />}
          onClick={() => void runLogin(signerFromExtension)}
          sx={{ textTransform: "none", color: "text.secondary" }}
        >
          Use a Nostr browser extension instead
        </Button>
      </Box>

      <Box sx={{ mt: 2, textAlign: "center" }}>
        <Typography variant="body2" color="text.secondary">
          New here?{" "}
          <Link
            to={redirect ? `/signup?redirect=${encodeURIComponent(redirect)}` : "/signup"}
            style={{ color: "inherit", fontWeight: 600 }}
          >
            Create an account →
          </Link>
        </Typography>
      </Box>
    </>
  );
}

export default UnifiedLogin;
