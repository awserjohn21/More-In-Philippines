import { useEffect, useState } from "react";
import { Box, Button, Link, Paper, Stack, Typography } from "@mui/material";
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

  // Mounted at the app root, so it outlives route changes; nothing else needs to know it exists.
  useEffect(() => {
    if (getConsentChoice() !== null) setAnswered(true);
  }, []);

  if (answered) return null;

  const answer = (choice: "granted" | "denied") => {
    setConsentChoice(choice);
    // Retroactive: anything written while the banner was on screen goes too.
    if (choice === "denied") purgeDiagnosticsStorage();
    setAnswered(true);
  };

  return (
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
          {/* A plain anchor, not react-router's Link. This banner is mounted in main.tsx
              beside <Routes />, which is where the Router itself lives -- so there is no
              router context here and a RouterLink throws, taking the whole app down with
              it. A full navigation is fine for a notice read once. */}
          <Link href="/privacy" variant="body2">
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
  );
}
