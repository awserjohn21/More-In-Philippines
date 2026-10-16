import { useEffect, useState } from "react";
import { useAppNavigate } from "../../hooks/useAppNavigate";
import { Alert, Box, Container, Link } from "@mui/material";
import { listScreeningSubmissions } from "./screeningApi";
import { formsAwaitingDownload } from "./queueRows";

/** Session-scoped: dismissing hides it until the next visit, or until another approval. */
const DISMISSED_KEY = "autodrafter.probonoReminderDismissed";

function readDismissed(): number[] {
  try {
    const raw = sessionStorage.getItem(DISMISSED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === "number") : [];
  } catch {
    return [];
  }
}

/**
 * Warns a lawyer that approved pro bono forms are about to be removed from the platform, on
 * every lawyer page. Clicking it opens the queue on Approved, where each row has its downloads.
 */
export default function ProBonoDownloadReminder() {
  const navigate = useAppNavigate();
  const [ids, setIds] = useState<number[]>([]);
  const [earliest, setEarliest] = useState<Date | null>(null);
  const [dismissed, setDismissed] = useState<number[]>(readDismissed);

  useEffect(() => {
    let cancelled = false;
    listScreeningSubmissions("lawyer")
      .then((items) => {
        if (cancelled) return;
        const pending = formsAwaitingDownload(items);
        setIds(pending.ids);
        setEarliest(pending.earliest);
      })
      // A reminder is not worth an error: the queue itself reports load failures.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const outstanding = ids.filter((id) => !dismissed.includes(id));
  if (outstanding.length === 0) return null;

  const dismiss = () => {
    setDismissed(ids);
    try {
      sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(ids));
    } catch {
      // Storage blocked: the banner just stays hidden for this page's lifetime.
    }
  };

  const count = ids.length;
  return (
    <Container maxWidth="lg">
      <Box sx={{ pt: 1.5 }}>
        <Alert severity="warning" onClose={dismiss}>
          <Link
            component="button"
            variant="body2"
            color="inherit"
            onClick={() => navigate("/lawyer/screening?filter=approved")}
            sx={{ textAlign: "left" }}
          >
            {count === 1 ? "An approved pro bono form" : `${count} approved pro bono forms`} will be
            removed from the platform
            {earliest ? ` starting ${earliest.toLocaleDateString()}` : " soon"}. Download them before
            then.
          </Link>
        </Alert>
      </Box>
    </Container>
  );
}
