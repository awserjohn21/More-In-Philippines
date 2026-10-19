// The lawyer's Clients tab: one card per open matter, with the client's name, how many
// consultations they have had, the last and next dates, and any booking waiting on the lawyer
// with its payment proof and Confirm and Decline buttons.
//
// This runs when a lawyer opens the Clients tab. It goes wrong as: "No matters yet" shown to a lawyer
// who has clients (loading the matters failed and was only logged, so the page looks empty), a
// client shown as "Unknown client" or as a long key instead of a name (no profile could be found),
// "View payment proof" reporting "That proof is no longer stored.", a request that stays on the card
// after Confirm or Decline, or the buttons staying greyed out while the answer is sent.

import { useEffect, useState } from "react";
import { Alert, Box, Button, Chip, Container, Typography, CardContent, Skeleton } from "@mui/material";
import api from "../../Utils/apiClient";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { AccentCard, InitialsAvatar } from "../../Utils/LawyerPrimitives";
import { showAlert } from "../../Utils/AlertContext";
import { resolveDocumentUrl } from "../../Utils/documentViewer";
import { confirmBooking, declineBooking, bookingActionError } from "./bookingActions";
import {
  pendingByMatter,
  byRecentActivity,
  type LawyerBooking,
  type Matter,
} from "./clientRoster";

/** A matter card: the matter as the server returns it, the client's resolved name, and the
 *  bookings on it that are waiting on the lawyer. */
interface MatterRow extends Matter {
  name: string;
  pending: LawyerBooking[];
}

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const fmt = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : "—");

const timeFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
});

/**
 * One booking waiting on the lawyer, with the controls to answer it.
 *
 * Payment proof is shown inline rather than linked: `confirm_booking`'s own comment describes
 * this tier as "a lawyer reviewing payment proof by hand", and until now nothing rendered the
 * screenshot — so the lawyer was confirming blind. `resolveDocumentUrl` fetches the bytes and
 * wraps them in a blob: URL, keeping the presigned URL's credential out of browser history.
 */
function PendingRequest({
  booking, busy, onDecide,
}: {
  booking: LawyerBooking;
  busy: boolean;
  onDecide: (id: number, action: "confirm" | "decline") => void;
}) {
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [loadingProof, setLoadingProof] = useState(false);

  // Revoked on unmount — a blob: URL holds its bytes until it is.
  useEffect(() => () => { if (proofUrl) URL.revokeObjectURL(proofUrl); }, [proofUrl]);

  const showProof = async () => {
    if (!booking.payment_proof_key) return;
    setLoadingProof(true);
    setProofError(null);
    try {
      const url = await resolveDocumentUrl(booking.payment_proof_key);
      setProofUrl(url ?? null);
      if (!url) setProofError("That proof is no longer stored.");
    } catch (err) {
      setProofError(bookingActionError(err));
    } finally {
      setLoadingProof(false);
    }
  };

  return (
    <Box sx={{ border: "1px solid", borderColor: "warning.main", borderRadius: 1, p: 1.5, display: "flex", flexDirection: "column", gap: 1 }}>
      <Box>
        <Typography variant="caption" color="warning.main" sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", fontSize: "0.65rem", fontWeight: 600 }}>
          Needs verification
        </Typography>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {timeFmt.format(new Date(booking.start_time))}
          {booking.payment_tier ? ` · ${booking.payment_tier}` : ""}
        </Typography>
        {booking.reason && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
            {booking.reason}
          </Typography>
        )}
      </Box>

      {booking.payment_proof_key && !proofUrl && (
        <Button size="small" onClick={showProof} disabled={loadingProof} sx={{ alignSelf: "flex-start", textTransform: "none" }}>
          {loadingProof ? "Loading proof…" : "View payment proof"}
        </Button>
      )}
      {proofUrl && (
        <Box component="img" src={proofUrl} alt="Payment proof" sx={{ maxWidth: "100%", borderRadius: 1, border: "1px solid", borderColor: "divider" }} />
      )}
      {proofError && <Alert severity="warning" sx={{ py: 0 }}>{proofError}</Alert>}

      <Box sx={{ display: "flex", gap: 1 }}>
        <Button size="small" variant="contained" disabled={busy} onClick={() => onDecide(booking.id, "confirm")} sx={{ textTransform: "none" }}>
          Verify
        </Button>
        <Button size="small" variant="outlined" color="error" disabled={busy} onClick={() => onDecide(booking.id, "decline")} sx={{ textTransform: "none" }}>
          Reject
        </Button>
      </Box>
    </Box>
  );
}

/** One derived fact about a client. Label above value, so the column reads as a table. */
function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography variant="caption" color="text.disabled" sx={{ display: "block", textTransform: "uppercase", letterSpacing: "0.1em", fontSize: "0.65rem" }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 500 }}>{value}</Typography>
    </Box>
  );
}

/**
 * The lawyer's open matters, from `GET /api/matters`.
 *
 * Consultation counts and first/last/next dates used to be worked out here, in the browser, by
 * grouping the whole booking list by client. They are now columns of the matter itself, computed
 * in SQL, so nothing on this page is inferred. The booking list is still fetched, but only for
 * the requests waiting on the lawyer (they need the payment proof and the confirm/decline
 * controls), and each is attached to its card by `matter_id`.
 *
 * The card previously ended in an "Open file" button whose only effect was an alert reading
 * "Opening file · <name>". It opened nothing, so it is gone rather than left to look live.
 */
// Shows the lawyer's open matters and the bookings waiting on them. Confirm and Decline here
// answer the client's booking; a failed answer shows the server's message and leaves the request
// in place.
export default function ClientsPage() {
  const [clients, setClients] = useState<MatterRow[]>([]);
  const [loading, setLoading] = useState(true);
  /** The slot currently being decided, so only its own buttons disable. */
  const [busyId, setBusyId] = useState<number | null>(null);

  /**
   * Answer a booking request, then drop it from the list.
   *
   * Removed locally rather than refetched: the server has already moved the row, and a refetch
   * would re-resolve every client's Nostr profile for one decision.
   */
  const decide = async (slotId: number, action: "confirm" | "decline") => {
    setBusyId(slotId);
    try {
      if (action === "confirm") await confirmBooking(slotId);
      else await declineBooking(slotId);
      setClients((prev) =>
        prev.map((c) => {
          const pending = c.pending.filter((b) => b.id !== slotId);
          return pending.length === c.pending.length
            ? c
            : { ...c, pending, awaiting_confirmation: pending.length };
        }),
      );
      showAlert(action === "confirm" ? "Booking confirmed" : "Booking declined", "success");
    } catch (err) {
      showAlert(bookingActionError(err), "danger");
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        // Independent requests, so neither waits on the other. Matters are the page; bookings are
        // only there to answer the requests waiting on the lawyer, so if that one fails the
        // cards still render, without their pending requests.
        const [mattersRes, bookingsRes] = await Promise.allSettled([
          api.get<Matter[]>("/api/matters", { params: { status: "open" } }),
          api.get<LawyerBooking[]>("/db_api/lawyer_bookings"),
        ]);
        if (mattersRes.status === "rejected") throw mattersRes.reason;
        if (bookingsRes.status === "rejected") {
          console.warn("Could not load bookings for pending requests", bookingsRes.reason);
        }

        const pending = pendingByMatter(bookingsRes.status === "fulfilled" ? bookingsRes.value.data ?? [] : []);
        const matters = [...(mattersRes.value.data ?? [])].sort(byRecentActivity);
        const resolved = await Promise.all(
          matters.map(async (m): Promise<MatterRow> => {
            const pendingHere = pending.get(m.id) ?? [];
            // A client with no resolvable Nostr profile falls back to their npub.
            if (!m.client_npub) return { ...m, name: "Unknown client", pending: pendingHere };
            const meta = await fetchMetadata(convertToHex(m.client_npub) as string).catch(() => null) as
              { display_name?: string; name?: string } | null;
            return { ...m, name: meta?.display_name || meta?.name || m.client_npub, pending: pendingHere };
          })
        );
        if (mounted) setClients(resolved);
      } catch (err) {
        console.warn("Could not fetch matters", err);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);

  const awaiting = clients.reduce((n, c) => n + c.awaiting_confirmation, 0);

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
      <Box sx={{ flex: 1, overflowY: "auto" }}>
        <Container maxWidth={false} sx={{ maxWidth: 1100, py: { xs: 3, md: 4 } }}>
          <Typography variant="caption" color="text.secondary" sx={{ textTransform: "uppercase", letterSpacing: "0.18em" }}>
            Your Book of Business
          </Typography>
          <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2.3rem", mt: 0.5 }}>
            Clients
          </Typography>

          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mt: 3, mb: 2, flexWrap: "wrap" }}>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.5rem", fontWeight: 500 }}>
              Active matters
            </Typography>
            {awaiting > 0 && (
              <Chip
                size="small"
                color="warning"
                label={`${awaiting} awaiting your confirmation`}
              />
            )}
            <Box sx={{ flex: 1, height: "1px", bgcolor: "divider", minWidth: 24 }} />
            {!loading && <Typography variant="caption" color="text.disabled">{clients.length} {clients.length === 1 ? "matter" : "matters"}</Typography>}
          </Box>

          {loading ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(300px, 100%),1fr))", gap: 2 }}>
              {[0, 1, 2].map((i) => <Skeleton key={i} variant="rectangular" height={160} sx={{ borderRadius: 1 }} />)}
            </Box>
          ) : clients.length === 0 ? (
            <Typography variant="body2" color="text.disabled" sx={{ py: 5, textAlign: "center" }}>
              No matters yet — one opens here once a client books a consultation with you.
            </Typography>
          ) : (
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(300px, 100%),1fr))", gap: 2, alignItems: "start" }}>
              {/* `start`: a card with several pending requests must not stretch its row-mates. */}
              {clients.map((c) => (
                <AccentCard key={c.id}>
                  <CardContent sx={{ display: "flex", flexDirection: "column", gap: 1.75, flex: 1 }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                      <InitialsAvatar name={c.name} size={48} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography noWrap sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500 }}>
                          {c.name}
                        </Typography>
                        <Typography noWrap variant="caption" color="text.disabled" sx={{ display: "block" }}>
                          {c.title} · opened {fmt(c.created_at)}
                        </Typography>
                      </Box>
                    </Box>

                    {c.pending.map((b) => (
                      <PendingRequest
                        key={b.id}
                        booking={b}
                        busy={busyId === b.id}
                        onDecide={decide}
                      />
                    ))}

                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 1.25, mt: "auto" }}>
                      <Stat label="Consults" value={String(c.consultations)} />
                      <Stat label="Last" value={fmt(c.last_consultation)} />
                      <Stat label="Next" value={fmt(c.next_consultation)} />
                    </Box>
                  </CardContent>
                </AccentCard>
              ))}
            </Box>
          )}
        </Container>
      </Box>
    </Box>
  );
}
