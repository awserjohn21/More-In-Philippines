import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Container, Typography, Button, Card, CardContent } from '@mui/material';
import AppTopBar from './AppTopBar';
import { SEED_CONSULTATIONS, ConsultationCard, type Consultation } from './Home';
import JoinSessionPreview, { readAlwaysShowPreference } from '../Video/JoinSessionPreview';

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
  const navigate = useNavigate();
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
          sx={{ textTransform: 'none', fontWeight: 600, px: 3 }}
          disabled={!consultation.room}
          onClick={() => {
            if (!consultation.room) return;
            if (readAlwaysShowPreference()) setPreviewOpen(true);
            else navigate(`/session/${consultation.room}`);
          }}
        >
          Join now
        </Button>
      </CardContent>
      {consultation.room && (
        <JoinSessionPreview
          open={previewOpen}
          room={consultation.room}
          lawyerName={consultation.lawyerName}
          date={consultation.date}
          time={consultation.time}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </Card>
  );
}

/**
 * Bookings page (`/consultations`) — stat tiles, an UpNext highlight when a
 * session is ready, and Scheduled/Past sections. Uses the same seed data and
 * ConsultationCard as the Dashboard's "My Consultations" strip (Home.tsx) so
 * both views stay in sync until real booking endpoints exist.
 */
export default function ConsultationsPage() {
  const navigate = useNavigate();

  const upNext = useMemo(
    () => SEED_CONSULTATIONS.find(c => c.status === 'ready'),
    []
  );
  const scheduled = useMemo(
    () => SEED_CONSULTATIONS.filter(c => c.status === 'ready' || c.status === 'upcoming'),
    []
  );
  const past = useMemo(
    () => SEED_CONSULTATIONS.filter(c => c.status === 'completed'),
    []
  );
  const consultHours = useMemo(
    () => Math.round(past.reduce((sum, c) => sum + c.duration, 0) / 60),
    [past]
  );

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <AppTopBar activeTab="consultations" />

      <Container maxWidth="lg" sx={{ py: 4, flex: 1 }}>
        <Button
          onClick={() => navigate('/home')}
          sx={{ mb: 1, textTransform: 'none', color: 'text.secondary' }}
        >
          ← Back to Dashboard
        </Button>

        <Typography variant="overline" color="text.secondary">My Consultations</Typography>
        <Typography variant="h4" sx={{ fontWeight: 700, mb: 3 }}>Your Consultations.</Typography>

        {/* Stat tiles */}
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 4 }}>
          <StatTile label="Scheduled" value={scheduled.length} accent="primary" />
          <StatTile label="Ready now" value={SEED_CONSULTATIONS.filter(c => c.status === 'ready').length} accent="success" />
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
      </Container>
    </Box>
  );
}
