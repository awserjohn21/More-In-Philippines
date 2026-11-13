// Shows a lawyer one booking with its client, time and payment proof, plus any request to move it,
// to Accept or Decline, and a refund they pay by hand with "I have sent this refund". It updates by
// itself when the client changes the booking.
//
// This runs when the lawyer opens a "Reschedule requested" or "Refund requested" notification or
// "View submission" from Home. They would report "Booking not found", a client's request or refund
// missing from this page, a proof that will not load, or a status that only changes after a reload.

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams } from "react-router-dom";
import { useAppNavigate, useIsEmbedded } from "../../../hooks/useAppNavigate";
import { usePageTitle } from "../../Chat/unreadTitle";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Collapse,
  Container,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CreditCardOutlinedIcon from "@mui/icons-material/CreditCardOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { resolveDocumentUrl } from "../../Utils/documentViewer";
import { convertToHex, fetchMetadataMany } from "../../Utils/NostrUtilsGlobal";
import RescheduleDialog from "../../Client/Calendar/RescheduleDialog";
import { useBookingRevision } from "../../Utils/realtime/useLiveRevision";
import { clientLabel, shortNpub, type RescheduleRequest } from "../dashboardRequests";
import { BookingHeader, ClientAvatar, DecisionRow, DetailRow, RowIcon, SectionLabel } from "./BookingDetailParts";
import { cardSx, paymentLabel } from "./bookingDetailStyle";
import RefundPayPanel, { type RelayedRefund } from "../RefundPayPanel";

/** A single lawyer's booking, as returned by GET /db_api/lawyer_bookings[/:id]. */
export interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub?: string | null;
  matter_id?: number | null;
  start_time: string;
  end_time: string;
  status: string;
  reason: string | null;
  attorney_confirmed: boolean;
  payment_tier: string | null;
  lightning_payment_hash: string | null;
  payment_proof_key: string | null;
}

/** What happened to a request that was on screen and has since gone. */
interface Outcome {
  /** The time the booking had before an accepted move, so the page can show what changed. */
  wasStart: string | null;
  /** Answered on another screen or by the client withdrawing, not by this page's own buttons. */
  elsewhere: boolean;
}

/**
 * Lawyer-facing detail page for a single booking — the request waiting on them, the proof
 * screenshot and lightning-hash warning that don't fit on `AdminMain.tsx`'s compact request cards.
 * Reached from the bell's "Reschedule requested" item and that panel's "View submission" button,
 * nested under `LawyerLayout` (see `Routes.tsx`) so the persistent `LawyerTopBar` stays mounted
 * with Home highlighted.
 */
export default function BookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useAppNavigate();
  const embedded = useIsEmbedded();

  const [booking, setBooking] = useState<LawyerBooking | null>(null);
  const [request, setRequest] = useState<RescheduleRequest | null>(null);
  const [refund, setRefund] = useState<RelayedRefund | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofOpen, setProofOpen] = useState<boolean | null>(null);
  const [lawyerId, setLawyerId] = useState<number | null>(null);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [profile, setProfile] = useState<{ npub: string; name: string } | null>(null);
  // The request last on screen, so a reload that no longer finds it can say what became of it.
  const seenRequest = useRef<RescheduleRequest | null>(null);
  const answeredHere = useRef(false);
  usePageTitle(booking ? `Booking #${booking.id}` : "Booking");

  // The reschedule picker needs the lawyer's own id for their availability.
  useEffect(() => {
    api
      .get<{ user?: { id?: number } }>("/db_api/user")
      .then(({ data }) => setLawyerId(data.user?.id ?? null))
      .catch(() => setLawyerId(null));
  }, []);

  // `quiet` keeps the page on screen during a live refresh instead of swapping it for the spinner.
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const [{ data }, requests, refundRow] = await Promise.all([
        api.get<LawyerBooking>(`/db_api/lawyer_bookings/${id}`),
        // The page is still useful without the request list, so a failure there is not an error.
        api
          .get<RescheduleRequest[]>("/db_api/lawyer_bookings/reschedule_requests")
          .then((r) => r.data)
          .catch((e) => {
            console.warn("Could not load reschedule requests", e);
            return [] as RescheduleRequest[];
          }),
        // 404 is the usual answer (no refund); any failure just leaves the section off.
        api
          .get<RelayedRefund>(`/db_api/refunds/for-booking/${id}`)
          .then((r) => r.data)
          .catch(() => null),
      ]);
      const mine = Array.isArray(requests) ? requests.find((r) => r.slot_id === data.id) ?? null : null;
      const seen = seenRequest.current;
      if (mine) {
        setOutcome(null);
      } else if (seen) {
        setOutcome({
          wasStart: data.start_time !== seen.current_start_time ? seen.current_start_time : null,
          elsewhere: !answeredHere.current,
        });
        answeredHere.current = false;
      }
      seenRequest.current = mine;
      setRequest(mine);
      setRefund(refundRow);
      setBooking(data);
    } catch (e) {
      setError(extractApiError(e));
      console.error('lawyer_bookings/{id} fetch failed:', e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const bookingRevision = useBookingRevision(Number(id));
  useEffect(() => {
    if (bookingRevision > 0) void load(true);
  }, [bookingRevision, load]);

  // The live reload can land before the answer's own response does; either order ends the same.
  const answered = useCallback(async () => {
    answeredHere.current = true;
    setOutcome((o) => (o ? { ...o, elsewhere: false } : o));
    await load(true);
  }, [load]);

  // One relay query for the client's profile name; until it arrives the row shows a short key.
  const clientNpub = booking?.client_npub ?? null;
  useEffect(() => {
    if (!clientNpub) return;
    const hex = convertToHex(clientNpub);
    if (!hex) return;
    let cancelled = false;
    fetchMetadataMany([hex as string])
      .then((found) => {
        const meta = found.get(hex as string);
        const name = meta?.display_name || meta?.name;
        if (!cancelled && name) setProfile({ npub: clientNpub, name });
      })
      .catch((e) => console.warn("Could not look up the client's profile", e));
    return () => { cancelled = true; };
  }, [clientNpub]);

  // Resolve the proof screenshot's viewable URL once the booking (and its key) is known.
  useEffect(() => {
    const key = booking?.payment_proof_key;
    if (!key) { setProofUrl(null); return; }

    let cancelled = false;
    let objectUrl: string | undefined;
    setProofLoading(true);
    setProofError(null);
    resolveDocumentUrl(key)
      .then((url) => {
        if (cancelled) { if (url) URL.revokeObjectURL(url); return; }
        if (!url) { setProofError('Unable to fetch screenshot preview URL.'); return; }
        objectUrl = url;
        setProofUrl(url);
      })
      .catch((e) => {
        if (cancelled) return;
        setProofError(extractApiError(e));
        console.error('get_document failed:', e);
      })
      .finally(() => { if (!cancelled) setProofLoading(false); });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [booking?.payment_proof_key]);

  const name = profile && profile.npub === clientNpub ? profile.name : undefined;
  const label = clientLabel(name, clientNpub);
  const named = !!name && !name.startsWith("npub1");
  const hasClient = !!booking && (booking.client_id != null || !!clientNpub);
  const awaitingConfirmation = !!booking && !booking.attorney_confirmed && booking.status === "booked";
  const hasProofDetail = !!booking && (!!booking.payment_proof_key || !!booking.lightning_payment_hash);
  const hasPayment = !!booking && (!!booking.payment_tier || hasProofDetail);
  // Proof is what the lawyer checks before confirming, so it starts open exactly then.
  const drawerOpen = proofOpen ?? awaitingConfirmation;
  const canMove = !!booking && booking.status === "booked" && new Date(booking.start_time) > new Date() && lawyerId !== null;
  const fileHref = !embedded && booking?.matter_id != null ? `/admin/clients?matter=${booking.matter_id}` : undefined;

  return (
    <Container maxWidth={embedded ? "sm" : "md"} sx={{ py: 4 }}>
      {/* In the app this opens in a sheet, whose own Close is the way back. */}
      {!embedded && (
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/admin/dashboard")}
        sx={{ mb: 2, textTransform: "none", color: "text.secondary" }}
      >
        Back to Dashboard
      </Button>
      )}

      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 2.25 }}>
        <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: embedded ? 22 : "1.75rem", fontWeight: embedded ? 600 : 500 }}>
          Booking{id ? ` #${id}` : ""}
        </Typography>
        {!embedded && <Box sx={{ flex: 1, height: "1px", bgcolor: "divider" }} />}
      </Box>

      {loading && (
        <Box sx={{ display: 'flex', alignItems: 'center', color: 'text.secondary', py: 3 }}>
          <CircularProgress size={16} sx={{ mr: 1 }} />
          <Typography variant="body2">Loading submission…</Typography>
        </Box>
      )}

      {!loading && error && <Alert severity="error" sx={{ py: 0.5 }}>{error}</Alert>}

      {!loading && !error && !booking && (
        <Typography variant="body2" color="text.disabled">Booking not found.</Typography>
      )}

      {!loading && booking && (
        <>
          {(request || awaitingConfirmation) && (
            <Box component="section" aria-label="Needs your decision" sx={{ mb: 3.5 }}>
              <SectionLabel>Needs your decision</SectionLabel>
              <Box sx={cardSx(embedded)}>
                {request && (
                  <DecisionRow
                    kind="reschedule"
                    clientName={label}
                    named={named}
                    bookingId={booking.id}
                    startTime={booking.start_time}
                    endTime={booking.end_time}
                    request={request}
                    reason={request.reason}
                    embedded={embedded}
                    onActed={answered}
                  />
                )}
                {awaitingConfirmation && (
                  <DecisionRow
                    kind="booking"
                    clientName={label}
                    named={named}
                    bookingId={booking.id}
                    startTime={booking.start_time}
                    endTime={booking.end_time}
                    reason={booking.reason}
                    embedded={embedded}
                    onActed={() => load(true)}
                  />
                )}
              </Box>
            </Box>
          )}

          {outcome?.elsewhere && (
            <Alert severity="info" sx={{ mb: 3.5, py: 0.5 }}>
              This request was already answered. The booking below shows its current time.
            </Alert>
          )}

          {refund?.relayed && refund.status !== "cancelled" && (
            <Box component="section" aria-label="Refund" sx={{ mb: 3.5 }}>
              <SectionLabel>Refund</SectionLabel>
              <Box sx={{ ...cardSx(embedded), p: 2.25 }}>
                <RefundPayPanel
                  refund={refund}
                  clientName={label}
                  onSettled={setRefund}
                  onMessageClient={clientNpub ? () => navigate(`/admin/messages?peer=${encodeURIComponent(clientNpub)}`) : undefined}
                />
              </Box>
            </Box>
          )}

          <Box component="section" aria-label="The booking">
            <SectionLabel>The booking</SectionLabel>
            <Box sx={cardSx(embedded)}>
              <BookingHeader
                startTime={booking.start_time}
                endTime={booking.end_time}
                status={booking.status}
                confirmed={booking.attorney_confirmed}
                movingTo={request?.requested_start_time}
                wasStart={outcome?.wasStart}
                reason={awaitingConfirmation ? null : booking.reason}
              />

              {hasClient && (
                <DetailRow
                  lead={<ClientAvatar name={label} named={named} size={36} />}
                  title={label}
                  caption={named && clientNpub ? shortNpub(clientNpub) : undefined}
                  monoCaption
                  trailing="Open file"
                  href={fileHref}
                  onClick={fileHref ? () => navigate(fileHref) : undefined}
                />
              )}

              {hasPayment && (
                <DetailRow
                  lead={<RowIcon><CreditCardOutlinedIcon /></RowIcon>}
                  title={paymentLabel(booking.payment_tier, !!booking.payment_proof_key)}
                  caption="Payment"
                  trailing={drawerOpen ? "Hide proof" : "View proof"}
                  chevron="down"
                  open={drawerOpen}
                  onClick={hasProofDetail ? () => setProofOpen(!drawerOpen) : undefined}
                />
              )}
              {hasProofDetail && (
                <Collapse in={drawerOpen} unmountOnExit>
                  <Box sx={{ px: 2.25, pb: 2, pl: { xs: 2.25, sm: "88px" } }}>
                    {booking.payment_tier === "lud16_manual_confirm" && booking.lightning_payment_hash && (
                      <Alert severity="warning" sx={{ mb: 1, py: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>{embedded ? "" : "⚠️ "}Self-reported payment — verify before confirming</Typography>
                        <Typography variant="body2">
                          Check this payment hash against your own wallet's paid-invoices history:
                        </Typography>
                        <Box component="code" sx={{ wordBreak: "break-all", fontSize: "0.75rem" }}>
                          {booking.lightning_payment_hash}
                        </Box>
                      </Alert>
                    )}
                    {booking.payment_proof_key && (
                      <Alert severity="warning" sx={{ py: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>{embedded ? "" : "⚠️ "}Self-reported payment — review the screenshot before confirming</Typography>
                        {proofLoading && (
                          <Box sx={{ display: 'flex', alignItems: 'center', color: 'text.secondary' }}>
                            <CircularProgress size={14} sx={{ mr: 1 }} />
                            <Typography variant="body2">Loading screenshot…</Typography>
                          </Box>
                        )}
                        {!proofLoading && proofError && <Typography variant="body2" color="error">{proofError}</Typography>}
                        {!proofLoading && proofUrl && (
                          <Box
                            component="img"
                            src={proofUrl}
                            alt="Payment proof screenshot"
                            sx={{ maxWidth: '100%', maxHeight: 480, borderRadius: 1, border: '1px solid', borderColor: 'divider', mt: 1 }}
                          />
                        )}
                      </Alert>
                    )}
                  </Box>
                </Collapse>
              )}

              {/* Lawyers move a booking rather than cancel it; the client is notified. While the
                  client's own request waits there is one way to answer, so this row steps aside. */}
              {request && (
                <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, px: 2.25, py: 1.5, borderTop: "1px solid", borderColor: "divider", bgcolor: "action.hover", color: "text.secondary" }}>
                  <InfoOutlinedIcon sx={{ fontSize: 16 }} />
                  <Typography variant="body2">Answer the request above first. Your own Reschedule button comes back after that.</Typography>
                </Box>
              )}
              {!request && canMove && (
                <DetailRow
                  lead={<RowIcon><EventOutlinedIcon /></RowIcon>}
                  title="Pick a new time yourself"
                  caption="The client is told"
                  trailing="Reschedule"
                  onClick={() => setRescheduleOpen(true)}
                />
              )}
            </Box>
          </Box>
        </>
      )}
      {booking && lawyerId !== null && (
        <RescheduleDialog
          open={rescheduleOpen}
          onClose={() => setRescheduleOpen(false)}
          slotId={booking.id}
          lawyerId={lawyerId}
          current={{ start: new Date(booking.start_time), end: new Date(booking.end_time) }}
          onSubmitted={load}
          asLawyer
        />
      )}
    </Container>
  );
}
