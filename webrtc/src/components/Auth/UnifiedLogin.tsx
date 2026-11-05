import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from "@mui/material";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import ExtensionIcon from "@mui/icons-material/Extension";
import AuthPageShell from "./AuthPageShell";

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
import { normalizeWireRole } from "../Utils/AuthContext";
import { LOGIN_POLICIES, LoginRole, sanitizeRedirect, UnifiedLoginResponse } from "./loginPolicy";
import { usePageTitle } from "../Chat/unreadTitle";

/**
 * The one login page.
 *
 * Every persona pastes an nsec (or uses a NIP-07 extension) here; a key from another Nostr app
 * that has no account yet can be registered as a client in one click after the page names it. The server resolves the role
 * from the `users` row and this page routes accordingly via `LOGIN_POLICIES`. Replaces five
 * per-role pages that each hardcoded their own endpoint, their own post-login state writes, and
 * their own destination — an arrangement that required the user to already know which URL served
 * their persona.
 *
 * Local `useState` for the nsec rather than `useLoginState`: that store's single global
 * `formData.nsec` slot was shared by all five pages and kept a typed secret alive across route
 * changes.
 */
const shortNpub = (npub: string) => (npub.length <= 20 ? npub : `${npub.slice(0, 12)}…${npub.slice(-6)}`);

function UnifiedLogin() {
  usePageTitle("Sign in");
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
  const runLogin = async (makeSigner: () => LoginSigner | Promise<LoginSigner>, registerIfNew = false) => {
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
        registerIfNew,
      });

      // The key was only needed to sign; nothing here should keep it once signed in.
      setNsec("");
      setLastSigner(null);

      applyLoginSideEffects(resp, signer);

      const outcome = LOGIN_POLICIES[normalizeWireRole(resp.role) as LoginRole].resolve(resp, {
        npub: signer.npub,
        redirect,
      });
      if (outcome.kind === "panel") {
        setTerminal({ panel: outcome.panel, message: outcome.message });
        return;
      }
      if (resp.verification_revoked) {
        showAlert(
          "Your lawyer verification was revoked. You're signed in as a client. Submit a new verification in the VD app to use your lawyer account again.",
          "warning",
        );
      } else if (outcome.alert) {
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

  const cardWrapper = (children: React.ReactNode) => <AuthPageShell maxWidth={600}>{children}</AuthPageShell>;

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
              {lastSigner && (
                <Typography variant="body2" sx={{ mb: 1.5, overflowWrap: "anywhere" }}>
                  Key read: {shortNpub(lastSigner.npub)}. If that is not your key, check what you pasted.
                </Typography>
              )}
              {lastSigner && (
                <Button
                  variant="contained"
                  size="small"
                  disabled={loading}
                  sx={{ mr: 1 }}
                  onClick={() => void runLogin(() => lastSigner, true)}
                >
                  Register this key as a client and log in
                </Button>
              )}
              <Button
                variant="outlined"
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
