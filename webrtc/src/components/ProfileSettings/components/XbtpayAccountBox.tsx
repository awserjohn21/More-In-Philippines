// Lets an approved lawyer make their XBTPay login from the Wallet tab and set the password through
// XBTPay's own link. When it fails, the box says XBTPay is unreachable or busy, or that the email
// already has an account. This runs when the user opens Profile, then Wallet, and presses
// "Create my XBTPay account"; a lawyer would report the button missing, greyed out, or no link.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Typography, TextField, Button, Stack, InputAdornment } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import EmailOutlinedIcon from "@mui/icons-material/EmailOutlined";
import { paywallFetch } from "../../Utils/paywallClient";
import { useIsEmbedded } from "../../../hooks/useAppNavigate";

const EMAIL_TAKEN =
  "XBTPay already has an account with this email. Sign in to XBTPay with it and fill in Store ID and API key below, or use another email.";
const UNREACHABLE = "Couldn’t reach XBTPay, so no account was made. Try again in a few minutes.";

type Loaded = { approved: boolean; account: { email: string; created_at: string } | null };
// The link is held only here, for this visit: it is never stored, so leaving the page loses it and
// the lawyer falls back on XBTPay's "Forgot password".
type Made = { email: string; link: string | null };

function Panel({ tone, role, children }: { tone: "success" | "warning"; role: string; children: ReactNode }) {
  const Icon = tone === "success" ? CheckCircleOutlineIcon : WarningAmberIcon;
  return (
    <Stack
      role={role}
      direction="row"
      spacing={1.5}
      sx={(theme) => ({ alignItems: "flex-start", p: "12px 16px", borderRadius: 1, bgcolor: alpha(theme.palette[tone].main, 0.12) })}
    >
      <Icon fontSize="small" color={tone} aria-hidden sx={{ mt: "2px" }} />
      <Box sx={{ minWidth: 0 }}>{children}</Box>
    </Stack>
  );
}

function Steps({ passwordSet }: { passwordSet: boolean }) {
  return (
    <Box component="ol" sx={{ m: 0, pl: 3, display: "grid", gap: 1 }}>
      <Typography
        component="li"
        variant="body2"
        sx={passwordSet ? { color: "text.secondary", textDecoration: "line-through" } : undefined}
      >
        Set your password with the link.
      </Typography>
      <Typography component="li" variant="body2">In XBTPay, create a store.</Typography>
      <Typography component="li" variant="body2">Add your wallet’s public key under Wallets, then Bitcoin.</Typography>
      <Typography component="li" variant="body2">
        Make an API key with the three permissions below, then fill in Store ID and API key.
      </Typography>
    </Box>
  );
}

const buttonSx = { textTransform: "none", fontWeight: 600 } as const;

export default function XbtpayAccountBox() {
  const embedded = useIsEmbedded();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [taken, setTaken] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const linkField = useRef<HTMLInputElement>(null);

  const live = useRef(true);
  const load = async () => {
    try {
      const res = await paywallFetch("/xbtpay-account");
      const body = await res.json();
      // Anything but a clear "on" hides the box: an older paywall, or one without the key.
      if (live.current && body?.available === true) {
        setLoaded({ approved: body.approved === true, account: body.account ?? null });
      }
    } catch {
      // Best-effort: without an answer the lawyer still has the Store ID and API key fields.
    }
  };

  useEffect(() => {
    live.current = true;
    load();
    return () => {
      live.current = false;
    };
  }, []);

  if (!loaded) return null;

  const create = async () => {
    setSending(true);
    setTaken(false);
    setFailure(null);
    try {
      const res = await paywallFetch("/xbtpay-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setMade({ email: body.email ?? email.trim(), link: body.invitation_url ?? null });
      } else if (body.code === "XBTPAY_EMAIL_TAKEN") {
        setTaken(true);
      } else if (body.code === "XBTPAY_ACCOUNT_EXISTS") {
        // Made from another tab meanwhile: show the login that was saved, not a dead form.
        await load();
      } else {
        setFailure(body.error || UNREACHABLE);
      }
    } catch {
      setFailure(UNREACHABLE);
    } finally {
      setSending(false);
    }
  };

  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      linkField.current?.select();
    }
  };

  const heading = (
    <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
      Your XBTPay account
    </Typography>
  );

  if (made) {
    return (
      <>
        {heading}
        {made.link ? (
          <>
            <Panel tone="success" role="status">
              <Typography variant="body2">
                Account made for <b>{made.email}</b>. Open this link now to set your password. It works once, and
                you won’t see it here again.
              </Typography>
            </Panel>
            <TextField
              label="Your password link"
              value={made.link}
              size="small"
              fullWidth
              inputRef={linkField}
              slotProps={{
                input: { readOnly: true, sx: { fontFamily: '"DM Mono", ui-monospace, monospace', fontSize: 13 } },
              }}
            />
            <Stack direction={embedded ? "column" : "row"} spacing={1}>
              <Button variant="contained" href={made.link} target="_blank" rel="noopener noreferrer" sx={buttonSx}>
                Set my password in XBTPay
              </Button>
              <Button variant="outlined" onClick={() => copyLink(made.link!)} sx={buttonSx}>
                Copy link
              </Button>
            </Stack>
          </>
        ) : (
          <Panel tone="success" role="status">
            <Typography variant="body2">
              Account made. XBTPay is emailing <b>{made.email}</b> a link to set your password. Check your spam
              folder if it hasn’t arrived in a few minutes.
            </Typography>
          </Panel>
        )}
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          Then, in XBTPay:
        </Typography>
        <Steps passwordSet={false} />
      </>
    );
  }

  if (loaded.account) {
    return (
      <>
        {heading}
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: "0 !important" }}>
          <CheckCircleOutlineIcon fontSize="small" color="success" aria-hidden />
          <Typography variant="body2">
            Your XBTPay login is <b>{loaded.account.email}</b>.
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: "0 !important" }}>
          Lost the link? Use “Forgot password” on XBTPay’s sign-in page, or ask the MoreInLaw team for a new one.
        </Typography>
        <Steps passwordSet />
      </>
    );
  }

  const disabled = !loaded.approved;
  return (
    <>
      {heading}
      {disabled ? (
        <Panel tone="warning" role="note">
          <Typography variant="body2">You can make your XBTPay account once your lawyer application is approved.</Typography>
        </Panel>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mt: "0 !important" }}>
          No XBTPay account yet? Make one here. You get a link to set your own password; MoreInLaw never sees
          it. Already have one? Skip this and fill in Store ID and API key below.
        </Typography>
      )}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: embedded ? "1fr" : "1fr auto" }, gap: 2, alignItems: "start" }}>
        <TextField
          label="Email for your XBTPay login"
          placeholder="you@example.com"
          type="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setTaken(false);
          }}
          error={taken}
          helperText={taken ? EMAIL_TAKEN : undefined}
          disabled={disabled}
          size="small"
          fullWidth
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <EmailOutlinedIcon fontSize="small" color={taken ? "error" : "warning"} />
                </InputAdornment>
              ),
            },
          }}
        />
        <Button
          variant="contained"
          disabled={disabled || sending || !email.trim()}
          onClick={create}
          sx={{ ...buttonSx, height: 40, whiteSpace: "nowrap" }}
        >
          {sending ? "Making your account…" : "Create my XBTPay account"}
        </Button>
      </Box>
      {failure && (
        <Panel tone="warning" role="alert">
          <Typography variant="body2">{failure}</Typography>
        </Panel>
      )}
    </>
  );
}
