// The client's My Consultations page: counts of consultations ready, scheduled and cancelled, an
// Up next card with Join now, the scheduled list, past and cancelled consultations 20 at a time
// with "Load more", and a payment history.
//
// This runs when a client opens My Consultations. It goes wrong as: a warning "Could not load your
// consultations. Please refresh to try again.", an empty page for a client who booked, Join now
// missing when a session should be starting, Load more missing or not adding older consultations,
// or a payment history that says "No payments yet. Completed consultations will appear here once
// settled." or shows an error because the payment server could not be reached.

import { useEffect, useMemo, useState } from 'react';
import { Box, Container, Typography, Button, Card, CardContent, Chip, CircularProgress, Alert, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { useIsEmbedded } from '../../hooks/useAppNavigate';
import { ConsultationCard, type Consultation } from './Home';
import EmbedConsultationCard from './EmbedConsultationCard';
import { useMyConsultations } from './useMyConsultations';
import { CollapsibleSection } from '../Utils/LawyerPrimitives';
import { PhonePager } from '../SuperAdmin/hostChrome';

// Five cards fit a phone screen; more turns the list into a long scroll.
const EMBED_PAGE_SIZE = 5;
import { paywallFetch } from '../Utils/paywallClient';
import JoinSessionPreview from '../Video/JoinSessionPreview';

/**
 * Bookings page (`/consultations`) — real data from GET /db_api/my_client_bookings
 * via the shared useMyConsultations hook (also used by the Dashboard's upcoming-
 * conference ribbon, so both reflect one real fetch rather than two copies that
 * could drift). Uses the same ConsultationCard as Home.tsx's own strip so both
 * views render identically.
 */
// Shows the client's consultations grouped by status. The up-next card is the first one that is
// ready to join; past and cancelled ones load a page at a time, and the tiles use the server's
// totals. The payment history loads separately and can fail without hiding the rest.
export default function ConsultationsPage() {
  const {
    consultations, completed: past, cancelled, totals, hasMore, loadMore, loadingMore,
    loading, error, refetch, resolveLawyerNames, lawyerNameFor,
  } = useMyConsultations({ history: true });
  const embedded = useIsEmbedded();
  // Phone only: one list at a time instead of four stacked sections.
  const [tab, setTab] = useState<'upcoming' | 'completed'>('upcoming');
  const CardView = embedded ? EmbedConsultationCard : ConsultationCard;
  const showUpcoming = !embedded || tab === 'upcoming';
  const showCompleted = !embedded || tab === 'completed';

  const upNext = useMemo(
    () => consultations.find(c => c.status === 'ready'),
    [consultations]
  );
  const readyCount = useMemo(
    () => consultations.filter(c => c.status === 'ready').length,
    [consultations]
  );
  const scheduled = useMemo(
    () => consultations.filter(c => c.status === 'ready' || c.status === 'upcoming'),
    [consultations]
  );
  const pendingVerification = useMemo(
    () => consultations.filter(c => c.status === 'pending_verification'),
    [consultations]
  );
  // Past and cancelled are paged, so their counts come from the server's totals; the loaded
  // rows are only a fallback for the moment before the totals arrive.
  const completedCount = totals?.completed ?? past.length;
  const cancelledCount = totals?.cancelled ?? cancelled.length;
  const [embedPageIndex, setEmbedPageIndex] = useState(0);
  const embedPage = useMemo(() => {
    const loaded = tab === 'upcoming'
      ? [...pendingVerification, ...scheduled]
      // Cancelled rows wait until every completed one is in, so the pages keep the server's order.
      : hasMore.completed ? past : [...past, ...cancelled];
    const total = tab === 'upcoming' ? loaded.length : completedCount + cancelledCount;
    const pages = Math.max(1, Math.ceil(total / EMBED_PAGE_SIZE));
    const page = Math.min(embedPageIndex, pages - 1);
    const end = (page + 1) * EMBED_PAGE_SIZE;
    return { items: loaded.slice(page * EMBED_PAGE_SIZE, end), total, pages, page, short: loaded.length < Math.min(total, end) };
  }, [tab, pendingVerification, scheduled, past, cancelled, hasMore.completed, completedCount, cancelledCount, embedPageIndex]);
  useEffect(() => {
    if (!embedded || tab !== 'completed' || !embedPage.short) return;
    if (hasMore.completed) { if (!loadingMore.completed) void loadMore('completed'); }
    else if (hasMore.cancelled && !loadingMore.cancelled) void loadMore('cancelled');
  }, [embedded, tab, embedPage.short, hasMore.completed, hasMore.cancelled, loadingMore.completed, loadingMore.cancelled, loadMore]);
  const consultHours = Math.round((totals?.completedMinutes ?? past.reduce((sum, c) => sum + c.duration, 0)) / 60);

  /** One row of GET /client-payments — both payment rails, newest first. */
  interface PaymentHistoryRow {
    id: string;
    lawyerName: string;
    service: string;
    date: string;
    status: string;
    amountSats: number;
  }
  interface ClientPaymentApiRow {
    id: string;
    rail: 'onchain' | 'lightning';
    lawyer_id: number;
    lawyer_npub: string | null;
    amount_sats: number;
    status: string;
    created_at: string;
  }

  const [payments, setPayments] = useState<ClientPaymentApiRow[]>([]);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  // The paywall owns both rails, so this is one call rather than a join across two services.
  // Failure is surfaced but non-blocking: payment history is a supporting panel, and the
  // consultations above it must still render if the paywall is down.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await paywallFetch('/client-payments');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows: ClientPaymentApiRow[] = await res.json();
        if (!cancelled) {
          setPayments(rows);
          resolveLawyerNames(rows.map((p) => p.lawyer_npub));
        }
      } catch (err) {
        // `paywallFetch` is raw fetch, not Axios, so there is no API error envelope for
        // `extractApiError` to narrow — same handling as GainPage's own fetch.
        console.error('[consultations] payment history failed:', err);
        if (!cancelled) setPaymentsError('Could not load payment history.');
      }
    })();
    return () => { cancelled = true; };
  }, [resolveLawyerNames]);

  // Each payment names its own lawyer by npub: the consultations are paged, so a payment for an
  // older one may have no loaded consultation to borrow a name from.
  const paymentHistory = useMemo<PaymentHistoryRow[]>(
    () => payments.map((p) => ({
      id: p.id,
      lawyerName:
        lawyerNameFor(p.lawyer_npub)
        ?? [...consultations, ...past, ...cancelled].find((c) => String(c.lawyerId) === String(p.lawyer_id))?.lawyerName
        ?? `Attorney #${p.lawyer_id}`,
      service: p.rail === 'onchain' ? 'On-chain payment' : 'Lightning payment',
      date: new Date(p.created_at).toLocaleDateString(undefined, {
        year: 'numeric', month: 'short', day: 'numeric',
      }),
      status: p.status,
      amountSats: p.amount_sats,
    })),
    [payments, consultations, past, cancelled, lawyerNameFor]
  );

  return (
    <Box sx={{ minHeight: embedded ? 'auto' : '100vh', display: 'flex', flexDirection: 'column' }}>
      <Container maxWidth="lg" sx={{ py: embedded ? 2 : 4, px: embedded ? 2 : undefined, flex: 1 }}>
        {!embedded && <Typography variant="h4" sx={{ fontWeight: 700, mb: 3 }}>Your Consultations.</Typography>}

        {error && <Alert severity="warning" sx={{ mb: 3 }}>{error}</Alert>}

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
            <CircularProgress />
          </Box>
        ) : (
          <>
            {embedded && (
              <ToggleButtonGroup
                exclusive
                fullWidth
                value={tab}
                onChange={(_, v) => { if (v) { setTab(v); setEmbedPageIndex(0); } }}
                aria-label="Consultation list"
                sx={{
                  mb: 2, p: '3px', gap: '3px', bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2,
                  '& .MuiToggleButton-root': {
                    minHeight: 38, border: 0, borderRadius: '6px !important', textTransform: 'none', fontSize: 14, color: 'text.secondary',
                    '&.Mui-selected, &.Mui-selected:hover': { bgcolor: 'brand.surface2', color: 'text.primary', fontWeight: 600 },
                  },
                }}
              >
                <ToggleButton value="upcoming">Upcoming</ToggleButton>
                <ToggleButton value="completed">Completed</ToggleButton>
              </ToggleButtonGroup>
            )}

            {/* Stat tiles */}
            {!embedded && <Box sx={{ display: 'flex', gap: 2, flexWrap: embedded ? 'nowrap' : 'wrap', overflowX: embedded ? 'auto' : undefined, mx: embedded ? -2 : 0, px: embedded ? 2 : 0, mb: embedded ? 3 : 4 }}>
              <StatTile label="Pending verification" value={pendingVerification.length} accent="warning" />
              <StatTile label="Scheduled" value={scheduled.length} accent="primary" />
              <StatTile label="Ready now" value={readyCount} accent="success" />
              <StatTile label="Completed" value={completedCount} accent="info" />
              <StatTile label="Consult hours" value={`${consultHours}h`} accent="warning" />
            </Box>}

            {embedded && (
              <Box sx={{ display: 'grid', gap: 1.75, mb: 4 }}>
                {embedPage.total === 0
                  ? <EmptyNote text={tab === 'upcoming' ? 'No upcoming consultations.' : 'No completed consultations.'} />
                  : embedPage.items.map(c => <CardView key={c.id} consultation={c} onChanged={refetch} />)}
                <PhonePager page={embedPage.page} pageCount={embedPage.pages} onChange={setEmbedPageIndex} />
              </Box>
            )}
            {!embedded && <>

            {showUpcoming && upNext && <UpNextCard consultation={upNext} />}

            {/* Pending verification section: only shown when there is something to verify */}
            {showUpcoming && pendingVerification.length > 0 && (
              <Box data-testid="pending-verification-section" sx={{ mb: 4 }}>
                <Typography variant="h6" sx={{ mb: 2 }}>
                  Pending verification <Typography component="span" variant="body2" color="text.secondary">· {pendingVerification.length}</Typography>
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {pendingVerification.map(c => <CardView key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
              </Box>
            )}

            {/* Scheduled section */}
            {showUpcoming && <Box data-testid="scheduled-section" sx={{ mb: 4 }}>
              <Typography variant="h6" sx={{ mb: 2 }}>
                Scheduled <Typography component="span" variant="body2" color="text.secondary">· {scheduled.length}</Typography>
              </Typography>
              {scheduled.length === 0 ? (
                <Typography variant="body2" color="text.secondary">Nothing here yet.</Typography>
              ) : (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {scheduled.map(c => <CardView key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
              )}
            </Box>}

            {/* Past rooms section */}
            {showCompleted && <Box data-testid="past-section" sx={{ mb: 4 }}>
              <Typography variant="h6" sx={{ mb: 2 }}>
                Past rooms <Typography component="span" variant="body2" color="text.secondary">· {completedCount}</Typography>
              </Typography>
              {past.length === 0 ? (
                <Typography variant="body2" color="text.secondary">Nothing here yet.</Typography>
              ) : (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {past.map(c => <CardView key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
              )}
              {hasMore.completed && (
                <LoadMoreButton
                  remaining={completedCount - past.length}
                  loading={loadingMore.completed}
                  onClick={() => { void loadMore('completed'); }}
                />
              )}
            </Box>}

            {/* Cancelled section */}
            {showCompleted && cancelledCount > 0 && (
              <Box data-testid="cancelled-section" sx={{ mb: 4 }}>
                <Typography variant="h6" sx={{ mb: 2 }}>
                  Cancelled <Typography component="span" variant="body2" color="text.secondary">· {cancelledCount}</Typography>
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {cancelled.map(c => <CardView key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
                {hasMore.cancelled && (
                  <LoadMoreButton
                    remaining={cancelledCount - cancelled.length}
                    loading={loadingMore.cancelled}
                    onClick={() => { void loadMore('cancelled'); }}
                  />
                )}
              </Box>
            )}
            </>}
          </>
        )}

        {/* Payment history — hidden by default, expandable. Ready for real payment data. */}
        <CollapsibleSection
          label="Payment History"
          description="Your consultation payments forwarded to your account."
          countLabel={paymentHistory.length > 0 ? `${paymentHistory.length} transaction${paymentHistory.length === 1 ? '' : 's'}` : 'None yet'}
        >
          {paymentsError ? (
            <Alert severity="warning" sx={{ my: 1 }}>{paymentsError}</Alert>
          ) : paymentHistory.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
              No payments yet. Completed consultations will appear here once settled.
            </Typography>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              {paymentHistory.map((p) => (
                <Box
                  key={p.id}
                  sx={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 1.25,
                    p: '10px 12px',
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: 1,
                  }}
                >
                  <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 140, gap: 0.25 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {p.lawyerName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {p.service} · {p.date}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexShrink: 0 }}>
                    <Chip
                      label={p.status}
                      size="small"
                      color="success"
                      sx={{ flexShrink: 0, textTransform: 'capitalize' }}
                    />
                    <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 80, textAlign: 'right' }}>
                      {(p.amountSats || 0).toLocaleString()} sats
                    </Typography>
                  </Box>
                </Box>
              ))}
            </Box>
          )}
        </CollapsibleSection>
      </Container>
    </Box>
  );
}

/** "Load more" under a paged section; says how many are left when the total is known. */
function LoadMoreButton({ remaining, loading, onClick }: { remaining: number; loading: boolean; onClick: () => void }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', mt: 2 }}>
      <Button variant="outlined" onClick={onClick} disabled={loading}>
        {loading ? 'Loading…' : remaining > 0 ? `Load more (${remaining} more)` : 'Load more'}
      </Button>
    </Box>
  );
}

/** Stat tile — accent top-bar, number, label. Matches the design brief's 4-tile Bookings header row. */
function EmptyNote({ text }: { text: string }) {
  return (
    <Box sx={{ textAlign: 'center', py: 2.75, px: 1.5, border: '1px dashed', borderColor: 'divider', borderRadius: 2, color: 'text.secondary', fontSize: 14 }}>
      {text}
    </Box>
  );
}

function StatTile({
  label,
  value,
  accent,
}: {
  label: string;
  value: string | number;
  accent: 'primary' | 'success' | 'info' | 'warning';
}) {
  return (
    <Card data-testid={`stat-tile-${label}`} sx={{ borderTop: '4px solid', borderTopColor: `${accent}.main`, flex: 1, minWidth: 140 }}>
      <CardContent>
        <Typography variant="h4" sx={{ fontWeight: 700 }}>{value}</Typography>
        <Typography variant="body2" color="text.secondary">{label}</Typography>
      </CardContent>
    </Card>
  );
}

/** Wide highlight card for the next ready-to-join session — distinct from the Dashboard's ribbon
 *  per the design brief: a left-accent-bordered card rather than a full-width teal bar. */
function UpNextCard({ consultation }: { consultation: Consultation }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  return (
    <Card data-testid="upnext-card" sx={{ mb: 4, borderLeft: '4px solid', borderLeftColor: 'primary.main' }}>
      <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <Box
          sx={{
            width: 10,
            height: 10,
            borderRadius: '50%',
            bgcolor: 'primary.main',
            '@keyframes upNextPulse': {
              '0%': { opacity: 1 },
              '50%': { opacity: 0.3 },
              '100%': { opacity: 1 },
            },
            animation: 'upNextPulse 1.4s ease-in-out infinite',
          }}
        />
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="overline" color="primary.main" sx={{ fontWeight: 700 }}>
            Ready to join
          </Typography>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>{consultation.lawyerName}</Typography>
          <Typography variant="body2" color="text.secondary">
            {consultation.date} · {consultation.time}
          </Typography>
        </Box>
        <Button
          variant="contained"
          color="primary"
          sx={{ fontWeight: 600, px: 3, borderRadius: 999 }}
          disabled={!consultation.room}
          onClick={() => {
            if (!consultation.room) return;
            setPreviewOpen(true);
          }}
        >
          Join now
        </Button>
      </CardContent>
      {consultation.room && (
        <JoinSessionPreview
          open={previewOpen}
          room={consultation.room}
          counterpartName={consultation.lawyerName}
          date={consultation.date}
          time={consultation.time}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </Card>
  );
}
