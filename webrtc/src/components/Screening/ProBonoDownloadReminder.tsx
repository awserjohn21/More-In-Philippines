import { useEffect, useState } from "react";
import { useAppNavigate } from "../../hooks/useAppNavigate";
import { Alert, Box, Container, Link } from "@mui/material";
import { fetchRetentionPolicyOrDefault, listScreeningSubmissions } from "./screeningApi";
import { formsAwaitingDownload, URGENT_WINDOW_MS } from "./queueRows";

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

interface ProBonoDownloadReminderProps {
  /** Shows regardless of the 48-hour window. Only for embed, which has no top-bar chip, so this
   *  banner is a lawyer's only standing warning there. */
  alwaysShow?: boolean;
}

/**
 * Warns a lawyer that approved pro bono forms are about to be removed from the platform. The
 * top-bar chip (`ProBonoExpiryChip`) is the standing reminder; this only reappears, on every
 * lawyer page, inside the last 48 hours, when a dismissible chip is not warning enough.
 * Clicking it opens the queue on Approved, where each row has its downloads.
 */
export default function ProBonoDownloadReminder({ alwaysShow = false }: ProBonoDownloadReminderProps) {
  const navigate = useAppNavigate();
  const [ids, setIds] = useState<number[]>([]);
  const [earliest, setEarliest] = useState<Date | null>(null);
  const [sweepEnabled, setSweepEnabled] = useState(false);
  const [dismissed, setDismissed] = useState<number[]>(readDismissed);

  useEffect(() => {
    let cancelled = false;
    fetchRetentionPolicyOrDefault()
      .then((policy) => {
        if (cancelled) return;
        setSweepEnabled(policy.enabled);
        if (!policy.enabled) return;
        return listScreeningSubmissions("lawyer").then((items) => {
          if (cancelled) return;
          const pending = formsAwaitingDownload(items, policy.retention_days);
          setIds(pending.ids);
          setEarliest(pending.earliest);
        });
      })
      // A reminder is not worth an error: the queue itself reports load failures.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const outstanding = ids.filter((id) => !dismissed.includes(id));
  const urgent = alwaysShow || (earliest !== null && earliest.getTime() - Date.now() <= URGENT_WINDOW_MS);
  if (!sweepEnabled || outstanding.length === 0 || !urgent) return null;

  const dismiss = () => {
    setDismissed(ids);
    try {
      sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(ids));
    } catch {
      // Storage blocked: the banner just stays hidden for this page's lifetime.
    }
  };

  // The undismissed count, not the raw fetch — a lawyer who dismissed some of these forms
  // should not see a number that still includes them.
  const count = outstanding.length;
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
