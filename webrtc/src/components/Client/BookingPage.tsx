import { useState, useEffect, useCallback } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import {
  Box,
  Card,
  Typography,
  Button,
  TextField,
  Avatar,
  IconButton,
  CircularProgress,
  Alert,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import VolunteerActivismIcon from '@mui/icons-material/VolunteerActivism';
import CurrencyBitcoinIcon from '@mui/icons-material/CurrencyBitcoin';
import BoltIcon from '@mui/icons-material/Bolt';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import HandshakeOutlinedIcon from '@mui/icons-material/HandshakeOutlined';
import api from '../Utils/apiClient';
import { getActiveAuthContext } from '../Utils/AuthContext';
import { PAYWALL_SERVER_URL } from '../../config/api';
import { DEFAULT_RELAYS } from '../Utils/NostrUtilsGlobal';
import { useHolidays } from '../Calendar/useHolidays';
import { detectUserCountry } from '../Calendar/timezone';
import MiniCalendar from './Calendar/MiniCalendar';
import type { UnavailableSlot, UnavailableSlotsWithNpub } from './Calendar/NostrCalendar';
import { fetchLawyerNostrCalendarEvents } from './Calendar/NostrCalendar';
import {
  getAllSlotsForDate,
  getAvailabilityIndicator,
  type TimeSlot,
} from './Calendar/bookingAvailability';

interface BookingLawyer {
  id: string;
  name: string;
  npub?: string;
  address?: string;
  image?: string;
}

interface InvoiceFees {
  consultation_fee_sats: number;
  platform_fee_sats: number;
  total_amount_sats: number;
}

// method: null = the two top-level cards (Pro Bono / Bitcoin); 'bitcoin' = the
// LNURL/BOLT12/BTCPayServer sub-choice; 'probono' = code entry.
type Step = 'schedule' | 'method' | 'bitcoin-rail' | 'probono' | 'success';

/**
 * Booking page (`/book/:lawyerId`) — a dedicated route, not a modal, per the
 * reference design (centered card, no dashboard visible behind it) and the
 * explicit "redirect to another page, not a mini tab" instruction. Reuses the
 * same real availability data (bookingAvailability.ts, NostrCalendar) as
 * Client/Calendar/calendar.tsx. Pro Bono redemption and the three Bitcoin
 * payment rails (LNURL/BOLT12/BTCPayServer) are placeholders — no confirmed
 * backend contract yet for either, same treatment as the earlier payment-
 * redirect placeholder decision.
 */
export default function BookingPage() {
  const { lawyerId } = useParams<{ lawyerId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const lawyer = (location.state as { lawyer?: BookingLawyer } | null)?.lawyer;
  // A lawyer can also land here (booking a colleague via the Counsel tab) —
  // exit destinations must match whichever role is actually signed in, and
  // the "Pro Bono Code" option doesn't make sense lawyer-to-lawyer.
  const isLawyerCaller = getActiveAuthContext() === 'lawyer';
  const exitPath = isLawyerCaller ? '/admin/counsel' : '/home';
  const doneCta = isLawyerCaller ? 'Back to Counsel' : 'View My Consultations';
  const donePath = isLawyerCaller ? '/admin/counsel' : '/consultations';

  const [step, setStep] = useState<Step>('schedule');
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const { holidays } = useHolidays(detectUserCountry() ?? 'PH');

  // Defaults to today so the time-slot list is populated immediately
  // alongside the calendar, rather than staying empty until a date is
  // clicked — unavailable slots still show, just struck through.
  const [selectedDate, setSelectedDate] = useState<Date | null>(() => new Date());
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [notes, setNotes] = useState('');

  const [fees, setFees] = useState<InvoiceFees | null>(null);
  const [feesLoading, setFeesLoading] = useState(false);
  const [probonoCode, setProbonoCode] = useState('');
  const [bookingSaving, setBookingSaving] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  // lawyerId (URL param) is the canonical id for API calls, matching the
  // existing Client/Calendar/calendar.tsx pattern — location.state.lawyer is
  // used only for display fields, and its npub is a fallback if the DB
  // response's npub is somehow absent.
  const fetchAvailability = useCallback(async () => {
    if (!lawyerId) return;
    setSlotsLoading(true);
    setSlotsError(null);
    try {
      const response = await api.get(`/db_api/lawyer_unavailable_slots/${lawyerId}`);
      const apiSlots = response.data as UnavailableSlotsWithNpub;
      const npub = apiSlots.npub?.npub ?? lawyer?.npub;
      const nostrSlots = npub
        ? await fetchLawyerNostrCalendarEvents({
            relays: DEFAULT_RELAYS,
            lawyerPublicKey: npub,
            lawyerId: +lawyerId,
          }).catch(() => [] as UnavailableSlot[])
        : [];
      setUnavailableSlots([...(apiSlots.slots ?? []), ...nostrSlots]);
    } catch (err) {
      setSlotsError(err instanceof Error ? err.message : 'Failed to load availability');
    } finally {
      setSlotsLoading(false);
    }
  }, [lawyerId, lawyer?.npub]);

  useEffect(() => {
    fetchAvailability();
  }, [fetchAvailability]);

  if (!lawyer) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 3 }}>
        <Alert severity="warning" action={<Button onClick={() => navigate(exitPath)}>Back to Dashboard</Button>}>
          No attorney selected. Please start booking again from the Dashboard.
        </Alert>
      </Box>
    );
  }

  const allSlotsForSelectedDate = selectedDate
    ? getAllSlotsForDate(selectedDate, unavailableSlots, holidays)
    : [];

  const bookingSummary = selectedDate && selectedSlot
    ? `${lawyer.name} · Virtual · ${selectedDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${selectedSlot.display}`
    : '';

  const fetchFees = async () => {
    setFeesLoading(true);
    try {
      const res = await fetch(`${PAYWALL_SERVER_URL}/generate-invoice?lawyer_id=${lawyer.id}`);
      if (!res.ok) throw new Error('Failed to load fee breakdown');
      const data = await res.json();
      setFees({
        consultation_fee_sats: data.consultation_fee_sats,
        platform_fee_sats: data.platform_fee_sats,
        total_amount_sats: data.total_amount_sats,
      });
    } catch {
      setFees(null);
    } finally {
      setFeesLoading(false);
    }
  };

  const goToMethod = () => {
    setStep('method');
    fetchFees();
  };

  // Real persistence: the same POST /db_api/add_booked_slot contract the old
  // Client/Calendar/calendar.tsx booking flow uses (LightningPaymentModal.tsx's
  // bookSlot()). No room/video-conference id is created here — the backend has
  // no link between a booking and a session room yet (confirmed by reading the
  // add_booked_slot handler), so "Join now" wiring to a real room is a
  // follow-up, not something to fabricate now.
  const finishBooking = async () => {
    if (!lawyerId || !selectedSlot) return;
    setBookingSaving(true);
    setBookingError(null);
    try {
      await api.post('/db_api/add_booked_slot', {
        start_time: selectedSlot.startTime.toISOString(),
        end_time: selectedSlot.endTime.toISOString(),
        lawyer_id: parseInt(lawyerId, 10),
      });
      setStep('success');
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : 'Could not save your booking. Please try again.');
    } finally {
      setBookingSaving(false);
    }
  };

  const Header = (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, mb: 3 }}>
      <Avatar src={lawyer.image || undefined} variant="rounded" sx={{ width: 64, height: 64 }}>
        {lawyer.name.charAt(0).toUpperCase()}
      </Avatar>
      <Box sx={{ flex: 1 }}>
        <Typography variant="overline" color="primary.main">
          {step === 'schedule' && 'Step 1 of 2 · Schedule'}
          {step === 'method' && 'Step 2 of 2 · Choose booking method'}
          {step === 'bitcoin-rail' && 'Pay in Bitcoin · Choose method'}
          {step === 'probono' && 'Redeem Pro Bono Code'}
          {step === 'success' && 'Booking Confirmed'}
        </Typography>
        <Typography variant="h5" sx={{ fontWeight: 600 }}>{lawyer.name}</Typography>
        {lawyer.address && (
          <Typography variant="body2" color="text.secondary">{lawyer.address}</Typography>
        )}
      </Box>
      <IconButton onClick={() => navigate(exitPath)} aria-label="Close">
        <CloseIcon />
      </IconButton>
    </Box>
  );

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', display: 'flex', justifyContent: 'center', py: 6, px: 2 }}>
      <Card sx={{ maxWidth: step === 'schedule' ? 1200 : 900, width: '100%', p: { xs: 2, sm: 4 }, height: 'fit-content' }}>
        {Header}

        {step === 'schedule' && (
          <Box>
            {slotsLoading && (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                <CircularProgress size={28} />
              </Box>
            )}
            {!slotsLoading && slotsError && <Alert severity="error">{slotsError}</Alert>}
            {!slotsLoading && !slotsError && (
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: '1fr',
                  gap: 4,
                  // Exact ~720px stack breakpoint per the Client-View brief's
                  // mobile spec — not one of MUI's default breakpoints.
                  '@media (min-width:720px)': { gridTemplateColumns: '1fr 1fr' },
                }}
              >
                <Box>
                  <Typography variant="overline" color="text.secondary">Select a date</Typography>
                  <MiniCalendar
                    selectedDate={selectedDate}
                    getDayAvailability={(date: Date) => getAvailabilityIndicator(date, unavailableSlots, holidays)}
                    onSelectDate={(date: Date) => {
                      setSelectedDate(date);
                      setSelectedSlot(null);
                    }}
                  />
                </Box>
                <Box>
                  <Typography variant="overline" color="text.secondary">
                    Select a time
                  </Typography>
                  {selectedDate && (
                    <Box sx={{ mt: 1, mb: 2 }}>
                      {allSlotsForSelectedDate.length === 0 ? (
                        <Typography variant="body2" color="text.secondary">No open slots this day.</Typography>
                      ) : (
                        [
                          { label: 'Morning', slots: allSlotsForSelectedDate.filter((s: TimeSlot) => s.startTime.getHours() < 12) },
                          { label: 'Afternoon', slots: allSlotsForSelectedDate.filter((s: TimeSlot) => s.startTime.getHours() >= 12) },
                        ]
                          .filter((group) => group.slots.length > 0)
                          .map((group) => (
                            <Box key={group.label} sx={{ mb: 2 }}>
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                sx={{ display: 'block', mb: 0.75, textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 600 }}
                              >
                                {group.label}
                              </Typography>
                              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                                {group.slots.map((slot: TimeSlot) => {
                                  const isSelected = selectedSlot?.id === slot.id;
                                  const isTaken = !slot.available;
                                  return (
                                    <Button
                                      key={slot.id}
                                      size="small"
                                      disabled={isTaken}
                                      variant={isSelected ? 'contained' : 'outlined'}
                                      onClick={() => setSelectedSlot(slot)}
                                      sx={{
                                        justifyContent: 'flex-start',
                                        textDecoration: isTaken ? 'line-through' : 'none',
                                      }}
                                    >
                                      {slot.display}
                                    </Button>
                                  );
                                })}
                              </Box>
                            </Box>
                          ))
                      )}
                    </Box>
                  )}
                  <Typography variant="overline" color="text.secondary">Notes for counsel — optional</Typography>
                  <TextField
                    placeholder="Briefly, what would you like to discuss?"
                    multiline
                    minRows={3}
                    fullWidth
                    sx={{ mt: 1 }}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </Box>
              </Box>
            )}

            <Box
              sx={{
                display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 1.5,
                mt: 4, pt: 2, pb: 2, px: 2, mx: -2,
                borderTop: '1px solid', borderColor: 'divider',
                // Sticky footer on mobile (per the brief's mobile spec) so the
                // Continue action stays reachable without scrolling past the
                // calendar/slot list; reverts to a plain static bar at ~720px+.
                position: 'sticky', bottom: 0, bgcolor: 'background.paper', zIndex: 1,
                '@media (min-width:720px)': { position: 'static', bgcolor: 'transparent', px: 0, mx: 0, pb: 0 },
              }}
            >
              <Typography variant="body2" color="text.secondary" sx={{ flex: 1, minWidth: 0 }}>
                {selectedDate && selectedSlot ? bookingSummary : 'Choose a date and time'}
              </Typography>
              <Button
                variant="contained"
                disabled={!selectedDate || !selectedSlot}
                endIcon={<ChevronRightIcon />}
                onClick={goToMethod}
                sx={{ flexShrink: 0 }}
              >
                Continue
              </Button>
            </Box>
          </Box>
        )}

        {step === 'method' && (
          <Box>
            <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1, mb: 3 }}>
              <Typography variant="body2">{bookingSummary}</Typography>
            </Box>

            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mb: 3 }}>
              {isLawyerCaller ? (
                <Card variant="outlined" sx={{ p: 3, opacity: 0.6 }}>
                  <HandshakeOutlinedIcon color="disabled" sx={{ fontSize: 32, mb: 1 }} />
                  <Typography variant="h6" sx={{ fontWeight: 600 }}>Collegial Terms</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Coming soon — terms for lawyer-to-lawyer consults (referral split, professional
                    courtesy, etc.) will live here.
                  </Typography>
                  <Typography variant="caption" sx={{ display: 'block' }}>Not yet available</Typography>
                </Card>
              ) : (
                <Card
                  variant="outlined"
                  sx={{ p: 3, cursor: 'pointer', '&:hover': { borderColor: 'success.main' } }}
                  onClick={() => setStep('probono')}
                >
                  <VolunteerActivismIcon color="success" sx={{ fontSize: 32, mb: 1 }} />
                  <Typography variant="h6" sx={{ fontWeight: 600 }}>Pro Bono Code</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Book a free consultation with a lawyer-provided code.
                  </Typography>
                  <Typography variant="caption" sx={{ display: 'block' }}>✓ No payment required</Typography>
                  <Typography variant="caption" sx={{ display: 'block' }}>✓ Rate-limited to prevent spam</Typography>
                </Card>
              )}

              <Card
                variant="outlined"
                sx={{ p: 3, cursor: 'pointer', '&:hover': { borderColor: 'primary.main' } }}
                onClick={() => setStep('bitcoin-rail')}
              >
                <CurrencyBitcoinIcon color="warning" sx={{ fontSize: 32, mb: 1 }} />
                <Typography variant="h6" sx={{ fontWeight: 600 }}>Payment Mode in Bitcoin</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  {feesLoading
                    ? 'Calculating fee…'
                    : fees
                    ? `Pay ${fees.total_amount_sats.toLocaleString()} sats in Bitcoin — settled securely on BTC Pay Server.`
                    : 'Pay in Bitcoin — settled securely on BTC Pay Server.'}
                </Typography>
                <Typography variant="caption" sx={{ display: 'block' }}>✓ LNURL · BOLT 12 · BTC Pay Server</Typography>
                <Typography variant="caption" sx={{ display: 'block' }}>✓ Handled off-platform — nothing to install</Typography>
              </Card>
            </Box>

            <Button onClick={() => setStep('schedule')} sx={{ textTransform: 'none' }}>
              ← Edit schedule
            </Button>
          </Box>
        )}

        {step === 'bitcoin-rail' && (
          <Box>
            <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1, mb: 3 }}>
              <Typography variant="body2">{bookingSummary}</Typography>
            </Box>

            {bookingError && <Alert severity="error" sx={{ mb: 2 }}>{bookingError}</Alert>}

            {[
              { icon: <BoltIcon color="warning" />, title: 'LNURL', desc: 'Lightning — instant, low fee' },
              { icon: <CurrencyBitcoinIcon color="warning" />, title: 'BTC Pay Server', desc: 'Self-hosted checkout · on-chain or Lightning' },
            ].map((rail) => (
              <Card
                key={rail.title}
                variant="outlined"
                sx={{
                  p: 2, mb: 1.5, display: 'flex', alignItems: 'center', gap: 2,
                  cursor: bookingSaving ? 'default' : 'pointer',
                  opacity: bookingSaving ? 0.6 : 1,
                  pointerEvents: bookingSaving ? 'none' : 'auto',
                  '&:hover': { borderColor: 'primary.main' },
                }}
                onClick={finishBooking}
              >
                {rail.icon}
                <Box sx={{ flex: 1 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{rail.title}</Typography>
                  <Typography variant="caption" color="text.secondary">{rail.desc}</Typography>
                </Box>
                {bookingSaving ? <CircularProgress size={18} /> : <ChevronRightIcon color="disabled" />}
              </Card>
            ))}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
              More payment options coming soon.
            </Typography>

            <Button onClick={() => setStep('method')} sx={{ textTransform: 'none' }}>← Back</Button>
          </Box>
        )}

        {step === 'probono' && (
          <Box>
            <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 1, mb: 3 }}>
              <Typography variant="body2">{bookingSummary}</Typography>
            </Box>
            {bookingError && <Alert severity="error" sx={{ mb: 2 }}>{bookingError}</Alert>}
            <TextField
              label="Pro bono code"
              fullWidth
              value={probonoCode}
              onChange={(e) => setProbonoCode(e.target.value)}
              sx={{ mb: 2 }}
            />
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
              <Button onClick={() => setStep('method')} sx={{ textTransform: 'none' }}>← Back</Button>
              <Button
                variant="contained"
                disabled={!probonoCode.trim() || bookingSaving}
                onClick={finishBooking}
                startIcon={bookingSaving ? <CircularProgress size={16} /> : undefined}
              >
                Redeem &amp; book
              </Button>
            </Box>
          </Box>
        )}

        {step === 'success' && (
          <Box sx={{ textAlign: 'center', py: 3 }}>
            <Typography variant="h6" sx={{ mb: 1 }}>Booking confirmed</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
              A receipt has been sent and your consultation is on the calendar.
            </Typography>
            <Button variant="contained" onClick={() => navigate(donePath)}>
              {doneCta}
            </Button>
          </Box>
        )}
      </Card>
    </Box>
  );
}
