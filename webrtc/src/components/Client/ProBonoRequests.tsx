// A client's pro bono requests, until each is booked: waiting for the lawyer, approved with a
// button to book the free consultation, or declined with the lawyer's note. On the web they sit on
// Consultations; in the phone app they are their own Requests page (/app/requests), which says
// "No requests yet" with "Find a pro bono lawyer" when there are none, or "Could not load your
// requests" when loading fails. After sending a request the client had no place to see it was waiting.
import { useEffect, useState } from "react";
import { Alert, Box, Button, Chip, Typography } from "@mui/material";
import { embedEmptySx, embedTitleSx } from "../Routes/embedPatterns";
import { EmbedCardSkeletons } from "../Routes/EmbedSkeletons";
import { InitialsAvatar } from "../Utils/LawyerPrimitives";
import { useAppNavigate } from "../../hooks/useAppNavigate";
import { downloadDeclaration } from "../Screening/annexB";
import { fetchLawyers, listScreeningSubmissions } from "../Screening/screeningApi";
import type { ScreeningSubmission } from "../Screening/types";

/** A declined request stays this long, so its note is read and then gets out of the way. */
const DECLINED_SHOWN_DAYS = 30;

const STATUS = {
  pending: { label: "Pending", color: "warning" },
  approved: { label: "Approved", color: "success" },
  rejected: { label: "Declined", color: "error" },
} as const;

const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";

function visibleRequests(rows: ScreeningSubmission[], now = Date.now()): ScreeningSubmission[] {
  const cutoff = now - DECLINED_SHOWN_DAYS * 24 * 60 * 60 * 1000;
  return rows
    .filter((r) => !(r.status === "approved" && r.code_used))
    .filter((r) => r.status !== "rejected" || new Date(r.updated_at ?? r.created_at).getTime() >= cutoff)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** The app's Requests page: the same list with its own title, loading, failure and empty states. */
export function RequestsPage() {
  return (
    <Box sx={{ p: 2 }}>
      <Typography component="h1" sx={[embedTitleSx, { mb: 2 }]}>Requests</Typography>
      <ProBonoRequests page />
    </Box>
  );
}

export default function ProBonoRequests({ page = false }: { page?: boolean }) {
  const navigate = useAppNavigate();
  const [rows, setRows] = useState<ScreeningSubmission[]>([]);
  const [names, setNames] = useState<Record<number, string>>({});
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");

  useEffect(() => {
    let mounted = true;
    listScreeningSubmissions("client")
      .then((r) => { if (mounted) { setRows(visibleRequests(r)); setState("loaded"); } })
      .catch((err) => {
        console.warn("[ProBonoRequests] could not load requests:", err);
        if (mounted) setState("failed");
      });
    fetchLawyers()
      .then((ls) => mounted && setNames(Object.fromEntries(ls.map((l) => [l.id, l.name ?? ""]))))
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  if (page && state === "loading") return <EmbedCardSkeletons count={3} height={76} />;
  if (page && state === "failed") return <Alert severity="warning">Could not load your requests. Please try again later.</Alert>;
  if (page && rows.length === 0) {
    return (
      <Box sx={[embedEmptySx, { display: "grid", gap: 1.5, justifyItems: "center" }]}>
        <Typography sx={{ fontSize: 16, fontWeight: 600, color: "text.primary" }}>No requests yet</Typography>
        <Typography variant="body2">Ask a lawyer for a free consultation. Your request and its answer show here.</Typography>
        <Button variant="contained" fullWidth sx={{ minHeight: 48, textTransform: "none" }} onClick={() => navigate("/lawyers")}>
          Find a pro bono lawyer
        </Button>
      </Box>
    );
  }
  if (rows.length === 0) return null;

  return (
    <Box component="section" sx={{ display: "grid", gap: 1.5, mb: 3 }}>
      {!page && <Typography component="h2" sx={{ fontSize: 16, fontWeight: 700 }}>Pro bono requests</Typography>}
      {rows.map((r) => {
        const name = names[r.lawyer_id] || "Your lawyer";
        const status = STATUS[r.status];
        const line =
          r.status === "pending"
            ? `Sent ${day(r.created_at)} · waiting for review`
            : r.status === "approved"
              ? `Approved ${day(r.updated_at)} · free consultation`
              : `Declined ${day(r.updated_at)}`;
        return (
          <Box key={r.id} sx={{ bgcolor: "background.paper", borderRadius: "18px", p: 2, display: "grid", gap: 1.5 }}>
            <Box sx={{ display: "flex", gap: 1.5, alignItems: "center" }}>
              <InitialsAvatar name={name} size={38} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontSize: 15, fontWeight: 600 }} noWrap>{name}</Typography>
                <Typography variant="body2">{line}</Typography>
              </Box>
              <Chip label={status.label} size="small" variant="outlined" color={status.color} />
            </Box>
            {r.status === "approved" && (
              <Button
                variant="contained"
                fullWidth
                sx={{ minHeight: 48, textTransform: "none" }}
                onClick={() => navigate(`/book/${r.lawyer_id}?probono=1`)}
              >
                Book your free consultation
              </Button>
            )}
            {r.status === "rejected" && r.reviewer_notes && (
              <Typography variant="body2">“{r.reviewer_notes}”</Typography>
            )}
            {/* In the app the request sheet no longer lists requests, so its two actions live here.
                A reason is only on non-PH requests, where the form can start again from it. */}
            {page && r.status === "rejected" && r.reason && (
              <Button
                variant="outlined"
                fullWidth
                sx={{ minHeight: 44, textTransform: "none" }}
                onClick={() => navigate("/screening/certificate-indigency", { state: { again: r } })}
              >
                Ask another lawyer
              </Button>
            )}
            {page && r.form_data != null && (
              <Button
                variant="outlined"
                fullWidth
                sx={{ minHeight: 44, textTransform: "none" }}
                onClick={() => void downloadDeclaration(r.form_data)}
                aria-label={`Download the declaration you sent to ${name} to sign`}
              >
                Download to sign
              </Button>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
