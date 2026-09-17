import { useMemo, useState } from 'react';
import { Box, Container, Typography, Button, Card, CardContent, Chip, CircularProgress, Alert } from '@mui/material';
import { ConsultationCard, type Consultation } from './Home';
import { useMyConsultations } from './useMyConsultations';
import { CollapsibleSection } from '../Utils/LawyerPrimitives';
import JoinSessionPreview from '../Video/JoinSessionPreview';

/**
 * Bookings page (`/consultations`) — real data from GET /db_api/my_client_bookings
 * via the shared useMyConsultations hook (also used by the Dashboard's upcoming-
 * conference ribbon, so both reflect one real fetch rather than two copies that
 * could drift). Uses the same ConsultationCard as Home.tsx's own strip so both
 * views render identically.
 */
export default function ConsultationsPage() {
  const { consultations, loading, error, refetch } = useMyConsultations();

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
  const past = useMemo(
    () => consultations.filter(c => c.status === 'completed'),
    [consultations]
  );
  const cancelled = useMemo(
    () => consultations.filter(c => c.status === 'cancelled'),
    [consultations]
  );
  const consultHours = useMemo(
    () => Math.round(past.reduce((sum, c) => sum + c.duration, 0) / 60),
    [past]
  );

  /** What the rows below render. Gives the empty placeholder an element type; no endpoint
   *  fills it yet, so the field names are provisional. */
  interface PaymentHistoryRow {
    id: string;
    lawyerName: string;
    service: string;
    date: string;
    status: string;
    amountSats: number;
  }

  // Payment history will be derived from real bookings once the backend provides
  // settlement/payment data. Currently empty placeholder ready for real data.
  const paymentHistory = useMemo<PaymentHistoryRow[]>(
    () => {
      // TODO: derive from GET /db_api/client-payments once it exists. Intended payload:
      // { id, lawyerId, lawyerName, service, amountSats, status, date } — lawyerId is not on
      // the interface above, which covers only what this page reads today.
      return [];
    },
    []
  );

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Container maxWidth="lg" sx={{ py: 4, flex: 1 }}>
        <Typography variant="h4" sx={{ fontWeight: 700, mb: 3 }}>Your Consultations.</Typography>

        {error && <Alert severity="warning" sx={{ mb: 3 }}>{error}</Alert>}

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
            <CircularProgress />
          </Box>
        ) : (
          <>
            {/* Stat tiles */}
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 4 }}>
              <StatTile label="Pending verification" value={pendingVerification.length} accent="warning" />
              <StatTile label="Scheduled" value={scheduled.length} accent="primary" />
              <StatTile label="Ready now" value={readyCount} accent="success" />
              <StatTile label="Completed" value={past.length} accent="info" />
              <StatTile label="Consult hours" value={`${consultHours}h`} accent="warning" />
            </Box>

            {upNext && <UpNextCard consultation={upNext} />}

            {/* Pending verification section */}
            <Box data-testid="pending-verification-section" sx={{ mb: 4 }}>
              <Typography variant="h6" sx={{ mb: 2 }}>
                Pending verification <Typography component="span" variant="body2" color="text.secondary">· {pendingVerification.length}</Typography>
              </Typography>
              {pendingVerification.length === 0 ? (
                <Typography variant="body2" color="text.secondary">Nothing here yet.</Typography>
              ) : (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {pendingVerification.map(c => <ConsultationCard key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
              )}
            </Box>

            {/* Scheduled section */}
            <Box data-testid="scheduled-section" sx={{ mb: 4 }}>
              <Typography variant="h6" sx={{ mb: 2 }}>
                Scheduled <Typography component="span" variant="body2" color="text.secondary">· {scheduled.length}</Typography>
              </Typography>
              {scheduled.length === 0 ? (
                <Typography variant="body2" color="text.secondary">Nothing here yet.</Typography>
              ) : (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {scheduled.map(c => <ConsultationCard key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
              )}
            </Box>

            {/* Past rooms section */}
            <Box data-testid="past-section" sx={{ mb: 4 }}>
              <Typography variant="h6" sx={{ mb: 2 }}>
                Past rooms <Typography component="span" variant="body2" color="text.secondary">· {past.length}</Typography>
              </Typography>
              {past.length === 0 ? (
                <Typography variant="body2" color="text.secondary">Nothing here yet.</Typography>
              ) : (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {past.map(c => <ConsultationCard key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
              )}
            </Box>

            {/* Cancelled section */}
            {cancelled.length > 0 && (
              <Box data-testid="cancelled-section" sx={{ mb: 4 }}>
                <Typography variant="h6" sx={{ mb: 2 }}>
                  Cancelled <Typography component="span" variant="body2" color="text.secondary">· {cancelled.length}</Typography>
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {cancelled.map(c => <ConsultationCard key={c.id} consultation={c} onChanged={refetch} />)}
                </Box>
              </Box>
            )}
          </>
        )}

        {/* Payment history — hidden by default, expandable. Ready for real payment data. */}
        <CollapsibleSection
          label="Payment History"
          description="Your consultation payments forwarded to your account."
          countLabel={paymentHistory.length > 0 ? `${paymentHistory.length} transaction${paymentHistory.length === 1 ? '' : 's'}` : 'None yet'}
        >
          {paymentHistory.length === 0 ? (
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

/** Stat tile — accent top-bar, number, label. Matches the design brief's 4-tile Bookings header row. */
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
