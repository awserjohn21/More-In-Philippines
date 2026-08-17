import { useEffect, useMemo, useState } from 'react';
import { Box, Container, Typography, Button, Card, CardContent, Chip, CircularProgress, Alert } from '@mui/material';
import { SimplePool, nip19 } from 'nostr-tools';
import { ConsultationCard, type Consultation } from './Home';
import { CollapsibleSection } from '../Utils/LawyerPrimitives';
import JoinSessionPreview from '../Video/JoinSessionPreview';
import api from '../Utils/apiClient';

/** Real shape of a row from GET /db_api/my_client_bookings — mirrors the backend's
 *  ClientBookingWithLawyerNpub (structs/database.rs), no camelCase rename applied there. */
interface ClientBooking {
  id: number;
  lawyer_id: number;
  lawyer_npub: string | null;
  start_time: string;
  end_time: string;
  status: string;
  reason: string | null;
  attorney_confirmed: boolean;
}

const RELAYS = [
  "wss://relay.damus.io",
  "wss://eden.nostr.land",
  "wss://nos.lol",
  "wss://nostr.wine",
  "wss://nostr.bitcoiner.social",
  "wss://feeds.nostr.band",
  "wss://relay.snort.social",
  "wss://nostr.oxtr.dev",
  "wss://relay.primal.net",
  "wss://purplerelay.com",
];

/** "Ready to join" means the session has started (or starts within a few minutes)
 *  and hasn't ended — not simply "some day in the future." Everything else before
 *  the window is 'upcoming', everything after end_time is 'completed'. */
const READY_WINDOW_MS = 5 * 60 * 1000;

function classifyStatus(start: Date, end: Date, now: Date): Consultation['status'] {
  if (now.getTime() >= start.getTime() - READY_WINDOW_MS && now < end) return 'ready';
  if (now < start) return 'upcoming';
  return 'completed';
}

function formatDate(d: Date): string {
  return d.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** Room id is the lawyer's own id, per this app's room-creation convention
 *  (same as Home.tsx's own JoinSessionPreview call, `room={String(previewLawyer.id)}`). */
function toConsultation(b: ClientBooking, now: Date): Consultation {
  const start = new Date(b.start_time);
  const end = new Date(b.end_time);
  return {
    id: String(b.id),
    lawyerId: String(b.lawyer_id),
    // Placeholder until Nostr enrichment resolves — never left as a raw npub if a
    // display name is available, but never fabricated if one isn't.
    lawyerName: b.lawyer_npub ? `${b.lawyer_npub.slice(0, 8)}…${b.lawyer_npub.slice(-5)}` : 'Unknown lawyer',
    date: formatDate(start),
    time: formatTime(start),
    duration: Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000)),
    status: classifyStatus(start, end, now),
    // No `matter` field exists on the real booking model (NewBookedSlot carries no
    // subject/notes at booking time) — left undefined rather than fabricated.
    room: String(b.lawyer_id),
  };
}

/**
 * Bookings page (`/consultations`) — real data from GET /db_api/my_client_bookings
 * (the client's own bookings across every lawyer, self-scoped from claims), enriched
 * with each lawyer's Nostr display name. Uses the same ConsultationCard as the
 * Dashboard's "My Consultations" strip (Home.tsx) so both views render identically.
 */
export default function ConsultationsPage() {
  const [consultations, setConsultations] = useState<Consultation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const fetchBookings = async () => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await api.get<ClientBooking[]>('/db_api/my_client_bookings');
        if (cancelled) return;
        const now = new Date();
        setConsultations(data.map((b) => toConsultation(b, now)));

        // Enrich lawyer names from Nostr kind-0 metadata, same relay list/pattern
        // lawyers.tsx uses. Best-effort: a lawyer whose profile never resolves keeps
        // the shortened-npub placeholder rather than blocking the page.
        const authors = data
          .map((b) => {
            if (!b.lawyer_npub) return null;
            try {
              const { type, data: pk } = nip19.decode(b.lawyer_npub);
              return type === 'npub' ? { lawyerId: b.lawyer_id, pk: pk as string } : null;
            } catch { return null; }
          })
          .filter((v): v is { lawyerId: number; pk: string } => v !== null);

        if (authors.length === 0) return;

        const pool = new SimplePool();
        const pubkeys = authors.map((a) => a.pk);
        let settled = false;
        const finish = () => { if (!settled) { settled = true; pool.close(RELAYS); } };

        try {
          const sub = pool.subscribeMany(RELAYS, { kinds: [0], authors: pubkeys }, {
            onevent: (ev) => {
              if (cancelled) return;
              try {
                const meta = JSON.parse(ev.content);
                const name = meta.display_name || meta.name;
                if (!name?.trim()) return;
                const match = authors.find((a) => a.pk === ev.pubkey);
                if (!match) return;
                setConsultations((prev) =>
                  prev.map((c) =>
                    c.lawyerId === String(match.lawyerId) ? { ...c, lawyerName: name.trim() } : c
                  )
                );
              } catch { /* malformed metadata — keep the placeholder */ }
            },
            oneose: finish,
          });
          setTimeout(() => { sub.close(); finish(); }, 6000);
        } catch { finish(); }
      } catch {
        if (!cancelled) setError('Could not load your consultations. Please refresh to try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchBookings();
    return () => { cancelled = true; };
  }, []);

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
  const past = useMemo(
    () => consultations.filter(c => c.status === 'completed'),
    [consultations]
  );
  const consultHours = useMemo(
    () => Math.round(past.reduce((sum, c) => sum + c.duration, 0) / 60),
    [past]
  );

  // Payment history will be derived from real bookings once the backend provides
  // settlement/payment data. Currently empty placeholder ready for real data.
  const paymentHistory = useMemo(
    () => {
      // TODO: When real booking/payment endpoints exist, derive from:
      // - GET /db_api/client-payments (client's settled consultations)
      // - Each completed consultation that has a corresponding payment record
      // Format: { id, lawyerId, lawyerName, service, amountSats, status, date }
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
              <StatTile label="Scheduled" value={scheduled.length} accent="primary" />
              <StatTile label="Ready now" value={readyCount} accent="success" />
              <StatTile label="Completed" value={past.length} accent="info" />
              <StatTile label="Consult hours" value={`${consultHours}h`} accent="warning" />
            </Box>

            {upNext && <UpNextCard consultation={upNext} />}

            {/* Scheduled section */}
            <Box data-testid="scheduled-section" sx={{ mb: 4 }}>
              <Typography variant="h6" sx={{ mb: 2 }}>
                Scheduled <Typography component="span" variant="body2" color="text.secondary">· {scheduled.length}</Typography>
              </Typography>
              {scheduled.length === 0 ? (
                <Typography variant="body2" color="text.secondary">Nothing here yet.</Typography>
              ) : (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(262px, 1fr))' }, gap: 2 }}>
                  {scheduled.map(c => <ConsultationCard key={c.id} consultation={c} />)}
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
                  {past.map(c => <ConsultationCard key={c.id} consultation={c} />)}
                </Box>
              )}
            </Box>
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
              {paymentHistory.map((p: any) => (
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
