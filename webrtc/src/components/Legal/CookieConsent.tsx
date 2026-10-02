import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import PrivacyNoticeContent from "./PrivacyNoticeContent";
import {
  getConsentChoice,
  setConsentChoice,
  purgeDiagnosticsStorage,
} from "./consent";

/**
 * Storage notice, shown until the visitor answers.
 *
 * Deliberately not a wall. The only storage this governs is diagnostics (see `consent.ts`);
 * everything else is strictly necessary, so blocking the page until someone clicks would be
 * theatre — and for a legal-aid service, putting a modal between someone and their lawyer is
 * a real cost for no privacy gain.
 *
 * "Decline" is the honest default position and sits first in the DOM order for keyboard users,
 * but both buttons carry equal visual weight: styling the agreeable answer as the primary
 * action is the dark pattern this is supposed to avoid.
 */
export default function CookieConsent() {
  const [answered, setAnswered] = useState(() => getConsentChoice() !== null);
  const [noticeOpen, setNoticeOpen] = useState(false);

  // Mounted at the app root, so it outlives route changes; nothing else needs to know it exists.
  useEffect(() => {
    if (getConsentChoice() !== null) setAnswered(true);
  }, []);



  const answer = (choice: "granted" | "denied") => {
    setConsentChoice(choice);
    // Retroactive: anything written while the banner was on screen goes too.
    if (choice === "denied") purgeDiagnosticsStorage();
    setAnswered(true);
  };

  return (
    <>
      {/* The banner goes once answered; the dialog must not, since someone can answer with the
          notice still open and should not have it yanked away mid-sentence. */}
      {!answered && (
    <Paper
      elevation={8}
      role="region"
      aria-label="Storage and privacy notice"
      sx={{
        position: "fixed",
        bottom: { xs: 0, sm: 16 },
        left: { xs: 0, sm: 16 },
        right: { xs: 0, sm: "auto" },
        maxWidth: { sm: 460 },
        p: 2,
        borderRadius: { xs: 0, sm: 2 },
        // Above the page, below any dialog — this must never cover a consent prompt or an
        // error the user has to act on.
        zIndex: 1200,
      }}
    >
      <Stack spacing={1.5}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          About your data
        </Typography>
        <Typography variant="body2" color="text.secondary">
          This service stores only what it needs to sign you in and keep your messages
          encrypted. There is no advertising, no analytics and no third-party tracking.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Call-quality diagnostics can additionally be kept on this device, so that a fault you
          report can be investigated. Nothing is collected until you allow it, and declining
          deletes anything already there.
        </Typography>
        <Box>
          {/* Opens the notice in place rather than navigating away -- leaving mid-signup to
              read a policy is a good way not to come back. `component="button"` keeps it a
              real button for assistive tech while reading as a link.
              Deliberately NOT react-router: this banner is mounted in main.tsx beside
              <Routes />, which is where the Router lives, so there is no router context here
              and a RouterLink throws, taking the whole app down with it (1460908f). */}
          <Link
            component="button"
            type="button"
            variant="body2"
            onClick={() => setNoticeOpen(true)}
            sx={{ textAlign: "left" }}
          >
            Read the privacy notice
          </Link>
        </Box>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
          <Button variant="outlined" fullWidth onClick={() => answer("denied")}>
            Decline diagnostics
          </Button>
          <Button variant="outlined" fullWidth onClick={() => answer("granted")}>
            Allow diagnostics
          </Button>
        </Stack>
      </Stack>
    </Paper>
      )}

      <Dialog
        open={noticeOpen}
        onClose={() => setNoticeOpen(false)}
        maxWidth="md"
        fullWidth
        scroll="paper"
        aria-labelledby="privacy-notice-dialog-title"
      >
        <DialogTitle
          id="privacy-notice-dialog-title"
          sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", pr: 1 }}
        >
          Privacy Notice
          <IconButton onClick={() => setNoticeOpen(false)} aria-label="Close privacy notice">
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        {/* dividers: the notice is long, and a scrolling body with no edge gives no cue that
            there is more below the fold. */}
        <DialogContent dividers>
          {/* The title is already in DialogTitle -- repeating it inside would be read twice by
              a screen reader. */}
          <PrivacyNoticeContent heading={false} />
        </DialogContent>
      </Dialog>
    </>
  );
}
