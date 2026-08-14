import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import ExtensionIcon from "@mui/icons-material/Extension";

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
    <Box
      sx={{
        minHeight: "100vh",
        bgcolor: "grey.50",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: 2,
      }}
    >
      <Card sx={{ maxWidth: 440, width: "100%", boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>{children}</CardContent>
      </Card>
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
      <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5 }}>
        Sign in to MIL - Online
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {redirect?.startsWith("/session/")
          ? "Log in to join the private session."
          : "Enter your secret key or use a Nostr browser extension."}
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
        <Stack spacing={2.5}>
          <TextField
            label="Secret Key (nsec)"
            fullWidth
            type={showNsec ? "text" : "password"}
            value={nsec}
            onChange={(e) => setNsec(e.target.value)}
            disabled={loading}
            slotProps={{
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
          <Button
            type="submit"
            variant="contained"
            size="large"
            fullWidth
            disabled={loading || nsec.trim().length === 0}
            startIcon={loading ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {loading ? "Signing in…" : "Sign in"}
          </Button>
          <Divider>
            <Typography variant="caption" color="text.secondary">
              or
            </Typography>
          </Divider>
          <Button
            variant="outlined"
            size="large"
            fullWidth
            disabled={loading}
            startIcon={<ExtensionIcon />}
            onClick={() => void runLogin(signerFromExtension)}
          >
            Use Extension (NIP-07)
          </Button>
        </Stack>
      </Box>

      <Box sx={{ mt: 3, textAlign: "center" }}>
        <Typography variant="body2" color="text.secondary">
          No account?{" "}
          <Link
            to={redirect ? `/signup?redirect=${encodeURIComponent(redirect)}` : "/signup"}
            style={{ color: "inherit" }}
          >
            Sign up here
          </Link>
        </Typography>
      </Box>
    </>
  );
}

export default UnifiedLogin;
