import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { useAppNavigate, useIsEmbedded } from '../../hooks/useAppNavigate';
import { bookedState } from '../Routes/bookedMessage';
import { keyframes } from '@emotion/react';
import {
  Box,
  Card,
  Paper,
  Typography,
  Button,
  TextField,
  Avatar,
  IconButton,
  CircularProgress,
  Alert,
  Stack,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CardGiftcardIcon from '@mui/icons-material/CardGiftcard';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlined';
import SendIcon from '@mui/icons-material/Send';
import api, { extractApiError } from '../Utils/apiClient';
import { fetchMyProBonoCodes } from '../Utils/proBonoCode';
import { getActiveAuthContext } from '../Utils/AuthContext';
import { showAlert } from '../Utils/AlertContext';
import { UNSENT_WAITING_TEXT, confirmDiscardUnsent } from "../Chat/unsentGuard";
import { CHAT_TRANSPORT } from '../../config/api';
import { chatEncryptionLabel } from '../Utils/chatEncryptionLabel';
import PaymentModal from './Calendar/PaymentModal';
import {
  readPendingPayment,
  clearPendingPayment,
  isPendingPaymentStale,
  type PendingPayment,
} from './Calendar/pendingPayment';
import { DEFAULT_RELAYS, convertToHex, fetchMetadata } from '../Utils/NostrUtilsGlobal';
import { directoryLawyerName } from '../Utils/npubDisplay';
import { useHolidays } from '../Calendar/useHolidays';
import { detectUserCountry } from '../Calendar/timezone';
import { useChat } from '../../hooks/useChat';
import type { ChatAttachment } from '../Utils/chatSocket';
import { AttachmentPicker, type AttachmentPickerHandle } from '../Chat/AttachmentPicker';
import { ChatElsewhereNotice } from '../Chat/ChatElsewhereNotice';
import { AttachmentBubble } from '../Chat/AttachmentBubble';
import MiniCalendar from './Calendar/MiniCalendar';
import type { UnavailableSlot, UnavailableSlotsWithNpub } from './Calendar/NostrCalendar';
import { fetchLawyerNostrCalendarEvents } from './Calendar/NostrCalendar';
import { usePageTitle } from '../Chat/unreadTitle';
import {
  formatSlotRange,
  getAllSlotsForDate,
  getAvailabilityIndicator,
  type TimeSlot,
} from './Calendar/bookingAvailability';

// Draws the eye to "Request pro bono" when a code is actually in stock, without
// resorting to the flashing-lights treatment (too gaudy for this site) — a single
// bounce + left-right sway, then it settles.
const proBonoAttention = keyframes`
  0%, 100% { transform: translateY(0) rotate(0deg); }
  15% { transform: translateY(-10px) rotate(-8deg); }
  30% { transform: translateY(-8px) rotate(8deg); }
  45% { transform: translateY(-3px) rotate(-6deg); }
  60% { transform: translateY(0) rotate(6deg); }
  75% { transform: translateY(-1px) rotate(-2deg); }
`;

interface DisplayChatMessage {
  id: string;
  content: string;
  timestamp: number;
  isMe: boolean;
  status?: 'sending' | 'sent' | 'failed' | 'delivered';
  clientId?: string;
  attachments?: ChatAttachment[];
}

interface BookingLawyer {
  id: string;
  name: string;
  npub?: string;
  address?: string;
  image?: string;
}

// Minimal shape needed to re-verify a resumed pendingPayment record against the
// server's current booking state — mirrors PaymentReturnView.tsx's local type.
interface ResumeBookingSlot {
  start_time: string;
  end_time: string;
}

// Payment is not a step here: once a slot is chosen this page hands off to
// PaymentModal, which owns every payment path (pro bono, Lightning, on-chain)
// end to end. See the note on the component below for why.
type Step = 'schedule' | 'payment' | 'success';

/** Retry cadence for resolving/registering the chat conversation server-side
 * (see the effect below) -- a transient failure shouldn't leave the pair
 * unregistered forever. */
const CONVERSATION_RESOLVE_RETRY_MS = 5_000;
/** Only surface a toast once the failure looks persistent, not on the first
 * blip -- this is the Nth attempt (1-indexed) that triggers it. */
const CONVERSATION_RESOLVE_TOAST_AFTER_ATTEMPTS = 3;

/**
 * Booking page (`/book/:lawyerId`) — a dedicated route, not a modal, per the
 * reference design (centered card, no dashboard visible behind it) and the
 * explicit "redirect to another page, not a mini tab" instruction. Reuses the
 * same real availability data (bookingAvailability.ts, NostrCalendar) as
 * Client/Calendar/calendar.tsx.
 *
 * PAYMENT: this page owns scheduling only. Once a slot is picked it hands off
 * to `PaymentModal`, which owns pro bono, Lightning and on-chain end to end.
 * It previously redrew that whole flow in this page's styling but replaced the
 * logic with a bare `add_booked_slot` call — which created fully-confirmed
 * bookings with nothing paid, on both the Bitcoin rails and the pro bono path
 * (the code was collected but never validated). `add_booked_slot` performs no
 * payment verification server-side; it is the record step, not the gate.
 *
 * Deliberately NOT re-styled into this page's design: the payment subsystem is
 * actively developed upstream (17 commits in the last merge alone, spanning the
 * paywall backend), so a second implementation here — however pretty — would
 * drift from it and re-create exactly that class of bug. One engine, one owner.
 *
 * Also carries a real, pre-booking chat drawer (same `useChat`/`/api/chat`
 * backend and encrypted-at-rest WebSocket as Client/Calendar/calendar.tsx and
 * the Lawyer View's Messages tab — conversations aren't tied to a booking on
 * the backend, so this works before any slot is ever picked). Opens via the
 * header's chat icon, or automatically when navigated here with
 * `state: { lawyer, openChat: true }` (the Dashboard's "Inquiry" button).
 */
export default function BookingPage() {
  usePageTitle("Book a Lawyer");
  const { lawyerId } = useParams<{ lawyerId: string }>();
  const location = useLocation();
  const navigate = useAppNavigate();
  const embedded = useIsEmbedded();
  // The phone app labels sections in plain 13px grey, not spaced capitals.
  const inAppLabelSx = { display: 'block', fontSize: 13, fontWeight: 600, letterSpacing: 0, textTransform: 'none', color: 'text.secondary', lineHeight: 1.6 } as const;
  /**
   * The lawyer normally arrives in `location.state` from whichever card was clicked, which
   * is why this page never fetched one. But any entry point that isn't a card click has only
   * the `:lawyerId` in the URL — the pro-bono approval notification is one, and a pasted or
   * reloaded link is another — and those all hit the "No attorney selected" dead end below,
   * being told to start over on the page they were deliberately sent to. So the id is
   * resolvable on its own now: `state` stays the fast path (no fetch, no flicker) and this is
   * the fallback.
   */
  const stateLawyer = (location.state as { lawyer?: BookingLawyer } | null)?.lawyer;
  const [resolvedLawyer, setResolvedLawyer] = useState<BookingLawyer | null>(null);
  const [lawyerResolving, setLawyerResolving] = useState(false);
  const lawyer = stateLawyer ?? resolvedLawyer ?? undefined;
  const openChatOnLoad = Boolean((location.state as { openChat?: boolean } | null)?.openChat);
  // A lawyer can also land here (booking a colleague via the Counsel tab) —
  // exit destinations must match whichever role is actually signed in, and
  // the "Pro Bono Code" option doesn't make sense lawyer-to-lawyer.
  const isLawyerCaller = getActiveAuthContext() === 'lawyer';
  const exitPath = isLawyerCaller ? '/admin/counsel' : '/home';
  const doneCta = isLawyerCaller ? 'Back to Counsel' : 'View My Consultations';
  const donePath = isLawyerCaller ? '/admin/counsel' : '/consultations';
  /**
   * Set when the client arrived from their "pro bono approved" notification, or from the
   * approval's chat message, whose link says `?probono=1` since a link carries no router state.
   * The code the approval reserved is fetched from the server (it is in neither) and,
   * once loaded, turns the payment step into an automatic redemption: they pick a time, and
   * the code is applied without them ever seeing the method choice or the code input.
   *
   * Lawyer callers are excluded for the same reason the Pro Bono Code option is above — a
   * lawyer booking a colleague has no pro-bono entitlement of their own to spend.
   */
  const arrivedFromApproval =
    !isLawyerCaller &&
    (Boolean((location.state as { proBonoApproved?: boolean } | null)?.proBonoApproved) ||
      new URLSearchParams(location.search).get('probono') === '1');
  const [autoProBonoCode, setAutoProBonoCode] = useState<string | null>(null);

  useEffect(() => {
    if (!arrivedFromApproval || !lawyerId) return;
    let cancelled = false;
    fetchMyProBonoCodes(Number(lawyerId))
      .then((codes) => {
        if (!cancelled) setAutoProBonoCode(codes.find((c) => !c.is_used && c.code)?.code ?? null);
      })
      .catch((err) => {
        // Not fatal: the client can still type the code on the payment step.
        if (!cancelled) console.error('Failed to load pro bono code:', extractApiError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [arrivedFromApproval, lawyerId]);

  // When the mobile app hands off an already-picked slot (`?start=...&end=...`), jump straight
  // into the payment step instead of asking the user to pick the date and time a second time.
  const urlSlot = useMemo<TimeSlot | null>(() => {
    const sp = new URLSearchParams(location.search);
    const rawStart = sp.get('start');
    const rawEnd = sp.get('end');
    if (!rawStart || !rawEnd) return null;
    const startTime = new Date(rawStart);
    const endTime = new Date(rawEnd);
    if (Number.isNaN(startTime.getTime()) || Number.isNaN(endTime.getTime()) || endTime <= startTime) {
      return null;
    }
    return {
      id: `${startTime.toISOString()}-${endTime.toISOString()}`,
      startTime,
      endTime,
      display: formatSlotRange(startTime, endTime),
      available: true,
    };
  }, [location.search]);

  const [step, setStep] = useState<Step>(() => (urlSlot ? 'payment' : 'schedule'));
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const { holidays } = useHolidays(detectUserCountry() ?? 'PH');

  // Defaults to today so the time-slot list is populated immediately
  // alongside the calendar, rather than staying empty until a date is
  // clicked — unavailable slots still show, just struck through.
  const [selectedDate, setSelectedDate] = useState<Date | null>(() => (urlSlot ? urlSlot.startTime : new Date()));
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(() => urlSlot);
  const [notes, setNotes] = useState('');

  const [paymentOpen, setPaymentOpen] = useState(() => Boolean(urlSlot));
  // PaymentModal runs inline as this page's step 2, so the page header — not the
  // modal — shows which payment sub-step is open. Fed by its onStepChange.
  const [paymentEyebrow, setPaymentEyebrow] = useState<string | null>(null);
  // A BTCPay checkout is a full cross-origin redirect, so an in-flight payment is
  // recovered from localStorage rather than React state. Stale records (past the
  // invoice/payment TTL) are dropped instead of reopening a dead checkout.
  const [resumePayment, setResumePayment] = useState<PendingPayment | null>(null);

  useEffect(() => {
    if (!lawyerId) return;
    const rec = readPendingPayment(lawyerId);
    if (!rec) return;
    if (isPendingPaymentStale(rec)) {
      clearPendingPayment(lawyerId);
      return;
    }

    // No booking attempt in flight yet (no payment hash, not yet booked) —
    // nothing could have been cancelled server-side, so resume without a round trip.
    if (!rec.booked && !rec.lightningPaymentHash) {
      setResumePayment(rec);
      setStep('payment');
      setPaymentOpen(true);
      return;
    }

    // A booking attempt was made — it may since have been cancelled, which frees the slot
    // and never revisits this localStorage record. Confirm against the server before
    // trusting it, otherwise a stale record permanently reopens the payment screen instead
    // of the calendar.
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get<ResumeBookingSlot[]>(`/db_api/get_my_bookings/${lawyerId}`);
        const stillActive = data.some((b) =>
          rec.slotStartISO && rec.slotEndISO &&
          new Date(b.start_time).getTime() === new Date(rec.slotStartISO).getTime() &&
          new Date(b.end_time).getTime() === new Date(rec.slotEndISO).getTime()
        );
        if (cancelled) return;
        if (stillActive) {
          setResumePayment(rec);
          setStep('payment');
          setPaymentOpen(true);
        } else {
          clearPendingPayment(lawyerId);
        }
      } catch {
        // Can't confirm either way — fail safe by not resuming into a possibly-dead
        // awaiting screen; the calendar is always a safe fallback.
        if (!cancelled) clearPendingPayment(lawyerId);
      }
    })();
    return () => { cancelled = true; };
  }, [lawyerId]);

  // Resolve the lawyer from the URL when no card handed one over. Same two steps every
  // other lawyer-facing view uses: the id/npub pairing from /db_api/lawyers, then kind-0
  // metadata for the display fields. Name falls back to the npub rather than staying blank,
  // since an unreachable relay must not turn this into the dead end it used to be.
  useEffect(() => {
    if (stateLawyer || !lawyerId) return;
    let cancelled = false;
    setLawyerResolving(true);
    (async () => {
      try {
        const { data } = await api.get<{ id: number; npub: string; nostr_display_name?: string | null; verified_name?: string | null }[]>('/db_api/lawyers');
        const match = (data ?? []).find((l) => String(l.id) === lawyerId);
        if (!match) return;
        const hex = convertToHex(match.npub);
        const meta = hex ? await fetchMetadata(hex).catch(() => null) : null;
        if (cancelled) return;
        setResolvedLawyer({
          id: String(match.id),
          name: meta?.display_name || meta?.name || directoryLawyerName(match),
          npub: match.npub,
          image: meta?.picture,
          address: meta?.address,
        });
      } catch (err) {
        console.warn('Could not resolve the lawyer for this booking link', err);
      } finally {
        if (!cancelled) setLawyerResolving(false);
      }
    })();
    return () => { cancelled = true; };
  }, [stateLawyer, lawyerId]);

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
      setSlotsError(extractApiError(err));
    } finally {
      setSlotsLoading(false);
    }
  }, [lawyerId, lawyer?.npub]);

  useEffect(() => {
    fetchAvailability();
  }, [fetchAvailability]);

  // Drives the "Request pro bono" attention animation — only worth playing if
  // the lawyer actually has stock right now, per GET /screening/pro-bono-availability,
  // or the client is actively redeeming a code in PaymentModal's probono-entry step.
  // A finite-iteration CSS animation only (re)plays on a false→true edge of the style
  // that carries it, so a plain boolean flag can't be reused across both triggers —
  // once true it stays true and a second trigger wouldn't restart anything. Bumping
  // this key instead forces the icon to remount, which always restarts it.
  const [attentionKey, setAttentionKey] = useState(0);
  const wasRedeemingProBono = useRef(false);
  // Whether this lawyer holds an active verification badge — pro bono affordances
  // (this button, the payment-method card in PaymentModal) are hidden without one.
  // Starts `false` (fail closed) until the check resolves.
  const [lawyerBadged, setLawyerBadged] = useState(false);

  useEffect(() => {
    if (!lawyerId) return;
    let isMounted = true;
    api
      .get(`/screening/pro-bono-availability/${lawyerId}`)
      .then((res) => {
        if (!isMounted) return;
        if (res.data?.available) setAttentionKey((k) => k + 1);
        setLawyerBadged(Boolean(res.data?.lawyer_badged));
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to check pro bono availability:', extractApiError(err));
      });
    return () => {
      isMounted = false;
    };
  }, [lawyerId]);

  // ---------------------- chat ----------------------
  const [chatOpen, setChatOpen] = useState(openChatOnLoad);
  const [customDM, setCustomDM] = useState('');
  const [peerUserId, setPeerUserId] = useState<number | null>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const attachmentPickerRef = useRef<AttachmentPickerHandle>(null);

  const {
    messages: liveMessages,
    status: chatStatus,
    error: chatError,
    sendMessage: sendChat,
    retryMessage: retryChat,
    hasUnsent: chatHasUnsent,
    resolvedPeerId,
    prepareAttachment,
    decryptAttachment,
  } = useChat(chatOpen ? (lawyer?.npub ?? null) : null, peerUserId);
  const loadingMessages = chatStatus === 'connecting';
  const messages: DisplayChatMessage[] = useMemo(
    () =>
      liveMessages.map((m) => ({
        id: String(m.id),
        content: m.body,
        timestamp: Math.floor(new Date(m.created_at).getTime() / 1000),
        isMe: resolvedPeerId !== null ? m.sender_user_id !== resolvedPeerId : false,
        status: m.status,
        clientId: m.clientId,
        attachments: m.attachments,
      })),
    [liveMessages, resolvedPeerId]
  );

  useEffect(() => {
    if (chatMessagesRef.current) {
      chatMessagesRef.current.scrollTop = chatMessagesRef.current.scrollHeight;
    }
  }, [messages]);

  // When the chat opens, resolve the lawyer's user id (to label messages) and
  // mark the conversation read. Same pattern as Client/Calendar/calendar.tsx —
  // history + realtime are handled by useChat itself.
  //
  // This call is also what upserts the `conversations` row server-side (via
  // `conversation_with` -> `get_or_create_conversation`), which is what makes
  // this pair show up in the lawyer's sidebar at all -- that bookkeeping is
  // entirely separate from (and unaffected by) whether the MLS handshake
  // itself succeeds. A failure here used to be silently swallowed (console
  // only), which left the lawyer never seeing a brand-new client's
  // conversation even though nothing about the MLS layer was broken. Retries
  // with a short backoff instead of giving up after one attempt, and only
  // surfaces a toast once the failure looks persistent rather than a single
  // transient blip.
  useEffect(() => {
    if (!chatOpen || !lawyer?.npub || CHAT_TRANSPORT === 'nostr') {
      setPeerUserId(null);
      return;
    }
    const npub = lawyer.npub;
    let cancelled = false;
    let attempt = 0;

    const tryResolve = async () => {
      attempt += 1;
      try {
        const resp = await api.get(`/api/chat/conversations/with/${npub}`);
        if (cancelled) return;
        const convId = resp.data?.conversation_id;
        setPeerUserId(resp.data?.peer_user_id ?? null);
        if (convId) {
          api.post(`/api/chat/conversations/${convId}/read`, {}).catch(() => {});
        }
      } catch (err) {
        console.error('Failed to open conversation:', err);
        if (cancelled) return;
        if (attempt === CONVERSATION_RESOLVE_TOAST_AFTER_ATTEMPTS) {
          showAlert("Couldn't connect this conversation to your attorney's inbox — retrying…", 'info');
        }
        setTimeout(tryResolve, CONVERSATION_RESOLVE_RETRY_MS);
      }
    };
    void tryResolve();

    return () => {
      cancelled = true;
    };
  }, [chatOpen, lawyer?.npub]);

  // Attachments are encrypted against this specific attorney's MLS group, so
  // closing the drawer or switching attorney must discard anything staged
  // rather than let it follow the user to the next conversation.
  useEffect(() => {
    attachmentPickerRef.current?.clear();
    setPendingAttachments([]);
  }, [chatOpen, lawyer?.npub]);

  const handleSendCustomDM = () => {
    // An attachment with no caption is a normal message, not an empty one.
    if (!lawyer?.npub || (!customDM.trim() && pendingAttachments.length === 0)) return;
    if (chatStatus === 'unavailable' || chatStatus === 'elsewhere') return;
    // Checked here rather than in the Send button's `disabled`: reading the
    // picker's ref during render isn't reactive (mutating a ref doesn't
    // re-render), so a `disabled` that consulted it could go stale and let a
    // half-uploaded attachment through.
    if (attachmentPickerRef.current?.hasPending()) {
      showAlert('Please wait for your attachment to finish uploading.', 'warning');
      return;
    }
    if (sendChat(customDM.trim(), pendingAttachments.length > 0 ? pendingAttachments : undefined)) {
      setCustomDM('');
      setPendingAttachments([]);
      attachmentPickerRef.current?.clear();
    }
  };

  if (!lawyer) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 3 }}>
        {lawyerResolving ? (
          <CircularProgress />
        ) : (
          // Now genuinely "we looked and there is no such lawyer", rather than "you didn't
          // arrive the way this page expected".
          <Alert severity="warning" action={<Button onClick={() => navigate(exitPath)}>Back to Dashboard</Button>}>
            We couldn&apos;t find that attorney. Please pick one from the Dashboard.
          </Alert>
        )}
      </Box>
    );
  }

  const allSlotsForSelectedDate = selectedDate
    ? getAllSlotsForDate(selectedDate, unavailableSlots, holidays)
    : [];

  const bookingSummary = selectedDate && selectedSlot
    ? `${lawyer.name} · Virtual · ${selectedDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${selectedSlot.display}`
    : '';

  /** Hands the chosen slot to PaymentModal, which owns every payment path and is
   *  the only thing allowed to call add_booked_slot. */
  const goToPayment = () => {
    if (!selectedSlot) return;
    setStep('payment');
    setPaymentOpen(true);
  };

  const Header = (
    // Tighter gap and a smaller avatar on phones. Everything in this row is
    // unshrinkable — MUI gives Avatar `flexShrink: 0`, and each IconButton is a 24px
    // glyph in 8px padding — so at the desktop sizing the fixed children alone came to
    // ~248px of a ~296px phone viewport, leaving the lawyer's name to push the page
    // sideways. Nothing clips horizontal overflow globally, so it scrolled the document.
    // That sizing fix was not enough once the "Request pro bono" pill joined the row: back,
    // avatar, a nowrap pill and two icon buttons come to ~390px against a ~367px content box,
    // so the name box still collapsed to zero and `overflowWrap: anywhere` broke an npub one
    // character per line. The row now wraps, with the pill ordered onto its own line below sm.
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: { xs: 1, sm: 2 }, mb: 3 }}>
      {/* Back leaves the booking flow entirely; the payment step has its own
          in-flow back that returns to scheduling rather than exiting. */}
      {step === 'schedule' && (
        <IconButton onClick={() => navigate(exitPath)} aria-label="Back" sx={{ mt: 0.5 }}>
          <ArrowBackIcon />
        </IconButton>
      )}
      <Avatar
      src={lawyer.image || undefined}
      variant="rounded"
      sx={{ width: { xs: 44, sm: 64 }, height: { xs: 44, sm: 64 }, flexShrink: 0 }}
    >
        {lawyer.name.charAt(0).toUpperCase()}
      </Avatar>
      {/* `minWidth: 0` is the load-bearing part: without it a flex child's automatic
          minimum size is its min-content, so a long name refuses to wrap or ellipsise
          and widens the row instead.
          The `xs` basis is the other half: back arrow, avatar and two icon buttons are
          ~180px of fixed width, which on a 360px phone left the name about 100px — narrow
          enough that `overflowWrap: anywhere` below stacks it a few characters per line.
          Claiming a basis makes the trailing icons wrap to their own line instead. */}
      <Box sx={{ flexGrow: 1, flexBasis: { xs: 180, sm: 'auto' }, minWidth: 0 }}>
        <Typography variant="overline" color="primary.main" sx={embedded ? inAppLabelSx : undefined}>
          {step === 'schedule' && 'Step 1 of 2 · Schedule'}
          {step === 'payment' && (paymentEyebrow ?? 'Step 2 of 2 · Payment')}
          {step === 'success' && 'Booking Confirmed'}
        </Typography>
        {/* Slightly smaller on phones, and allowed to break a long unbroken name rather
            than widen the row. */}
        <Typography
          variant="h5"
          sx={{ fontWeight: 600, fontSize: { xs: '1.25rem', sm: '1.5rem' }, overflowWrap: 'anywhere' }}
        >
          {lawyer.name}
        </Typography>
        {lawyer.address && (
          <Typography variant="body2" color="text.secondary">{lawyer.address}</Typography>
        )}
      </Box>
      {lawyerBadged && (
        <Button
          variant={embedded ? "outlined" : "contained"}
          onClick={() => navigate('/screening/certificate-indigency', { state: { lawyer } })}
          startIcon={
            <CardGiftcardIcon
              key={attentionKey}
              sx={{
                fontSize: 18,
                ...(attentionKey > 0 && {
                  animation: `${proBonoAttention} 1.4s ease-in-out 1`,
                }),
              }}
            />}
          // Inside the app the phone app's outline button on its own row, not a grey pill.
          sx={embedded ? { order: 1, flexBasis: '100%', minHeight: 48, textTransform: 'none', fontWeight: 600 } : {
            backgroundColor: "text.secondary",
            borderRadius: 999,
            textTransform: 'none',
            fontWeight: 600,
            px: 2,
            py: 0.75,
            whiteSpace: 'nowrap',
            // Its own row below sm, so it stops starving the name beside it.
            order: { xs: 1, sm: 0 },
            flexBasis: { xs: '100%', sm: 'auto' },
            '&:hover': {
              backgroundColor: 'text.primary',
              transform: 'scale(1.05)',          }
          }}
        >
          Request pro bono
        </Button>
      )}
      {lawyer.npub && (
        <IconButton onClick={() => setChatOpen(true)} aria-label="Message this attorney">
          <ChatBubbleOutlineIcon />
        </IconButton>
      )}
      <IconButton onClick={() => navigate(exitPath)} aria-label="Close">
        <CloseIcon />
      </IconButton>
    </Box>
  );

  return (
    <Box sx={{ minHeight: embedded ? 'auto' : '100vh', bgcolor: 'background.default', display: 'flex', justifyContent: 'center', py: embedded ? 1 : 6, px: embedded ? 0 : 2 }}>
      <Card sx={{ maxWidth: step === 'schedule' ? 1200 : 900, width: '100%', p: { xs: 2, sm: 4 }, height: 'fit-content', ...(embedded && { boxShadow: 'none', bgcolor: 'transparent', backgroundImage: 'none' }) }}>
        {Header}

        {step === 'schedule' && (
          <Box>
            {autoProBonoCode && (
              <Alert severity="success" sx={{ mb: 2 }}>
                Pro bono approved — pick a date and time, and your code is applied for you.
                There is nothing to pay and no code to enter.
              </Alert>
            )}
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
                  gap: embedded ? 2.5 : 4,
                  // Exact ~720px stack breakpoint per the Client-View brief's
                  // mobile spec — not one of MUI's default breakpoints.
                  '@media (min-width:720px)': { gridTemplateColumns: '1fr 1fr' },
                }}
              >
                <Box>
                  <Typography variant="overline" color="text.secondary" sx={embedded ? inAppLabelSx : undefined}>Select a date</Typography>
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
                  <Typography variant="overline" color="text.secondary" sx={embedded ? inAppLabelSx : undefined}>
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
                              <Box sx={{ display: 'grid', gridTemplateColumns: embedded ? 'repeat(3, 1fr)' : '1fr 1fr', gap: 1 }}>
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
                                        justifyContent: embedded ? 'center' : 'flex-start',
                                        textDecoration: isTaken ? 'line-through' : 'none',
                                        ...(embedded && { minHeight: 44, fontFamily: '"DM Mono", ui-monospace, monospace' }),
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
                  <Typography variant="overline" color="text.secondary" sx={embedded ? inAppLabelSx : undefined}>Notes for counsel — optional</Typography>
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
              {/* Says what the button will do before it is pressed. Redeeming spends the
                  client's one pro-bono consultation for the month and cannot be undone, so
                  arriving from the notification must not feel like a surprise charge. */}
              <Button
                variant="contained"
                disabled={!selectedDate || !selectedSlot}
                endIcon={<ChevronRightIcon />}
                onClick={goToPayment}
                sx={{ flexShrink: 0 }}
              >
                {autoProBonoCode ? 'Book with pro bono code' : 'Continue'}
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

        {/* ── PAYMENT — step 2, inline in this card rather than an overlay ───
            Owned entirely by PaymentModal: pro bono validation, Lightning, and
            the on-chain BTCPay checkout, plus the resume-after-redirect path.
            This page contributes the slot and nothing else — notably it never
            calls add_booked_slot itself, since that endpoint does no payment
            verification and must only be reached once payment is confirmed. */}
        {step === 'payment' && lawyerId && (
          <PaymentModal
            embedded
            isOpen={paymentOpen}
            onClose={() => {
              // Inline: closing means backing out to the schedule step, not
              // dismissing a dialog over the page.
              setPaymentOpen(false);
              setResumePayment(null);
              setPaymentEyebrow(null);
              setStep('schedule');
            }}
            onStepChange={(s) => {
              setPaymentEyebrow(
                s === 'payment-choice' ? 'Step 2 of 2 · Choose booking method'
                : s === 'btcpay-method' ? 'Pay in Bitcoin · Choose method'
                : s === 'terms' ? 'Pay in Bitcoin · Review terms'
                : s === 'probono-entry' ? 'Redeem Pro Bono Code'
                : s === 'lightning' ? 'Pay in Bitcoin · Lightning'
                : s === 'onchain-wait' ? 'Pay in Bitcoin · On-chain'
                : s === 'slot-unavailable' ? 'Slot no longer available'
                : s === 'error' ? 'Something went wrong'
                : s === 'return' ? 'Pay in Bitcoin · Confirming payment'
                : 'Booking Confirmed'
              );
              const enteringProBono = s === 'probono-entry';
              // onStepChange re-fires on every BookingPage re-render (its identity
              // changes each render, and PaymentModal's effect depends on it) even
              // when `s` hasn't actually changed — only bump the key on a genuine
              // false→true edge, or every unrelated re-render would replay it.
              if (enteringProBono && !wasRedeemingProBono.current) {
                setAttentionKey((k) => k + 1);
              }
              wasRedeemingProBono.current = enteringProBono;
            }}
            lawyerId={lawyerId}
            lawyerNpub={lawyer.npub ?? null}
            lawyerBadged={lawyerBadged}
            selectedDate={selectedDate}
            timeSlotDisplay={selectedSlot?.display ?? ''}
            slotStartTime={selectedSlot?.startTime ?? null}
            slotEndTime={selectedSlot?.endTime ?? null}
            resume={resumePayment}
            autoProBonoCode={autoProBonoCode}
            onProBonoCodeRefused={() => setAutoProBonoCode(null)}
            phoneChoice={embedded}
            onRequestProBono={() => navigate('/screening/certificate-indigency', { state: { lawyer } })}
            onPaymentSuccess={async (paid) => {
              // The phone shows the confirmation in its own sheet, which hands the toast back to the list.
              if (embedded) {
                navigate('/booking-done', {
                  state: bookedState(selectedDate && selectedSlot ? selectedDate : null, selectedSlot?.display ?? '', lawyer.name, selectedSlot?.startTime ?? null, paid),
                });
                return;
              }
              setStep('success');
              // The slot list is now stale — the slot we just took reads as free.
              await fetchAvailability();
            }}
            onSlotReleased={() => { void fetchAvailability(); }}
          />
        )}
      </Card>

      {/* ── CHAT DRAWER (slide-up, same real encrypted-at-rest backend as
          Client/Calendar/calendar.tsx and the Lawyer View's Messages tab) ── */}
      {lawyer.npub && (
        <Paper
          elevation={8}
          sx={{
            position: 'fixed',
            bottom: chatOpen ? 0 : '-60vh',
            // Right-hand side from `md` up: at `23%` it sat over the booking card's own
            // content, which is the thing you are chatting about. Phones keep it centred
            // and full-width — there is no "beside" at that size.
            left: { xs: '4%', md: 'auto' },
            right: { xs: 'auto', md: 24 },
            width: { xs: '92%', md: 410 },
            height: '54vh',
            transition: 'bottom 0.35s ease',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 2000,
            border: '1px solid',
            borderColor: 'divider',
            overflow: 'hidden',
          }}
        >
          <Box
            sx={{
              px: 2,
              py: 1.5,
              borderBottom: '1px solid',
              borderColor: 'divider',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>{lawyer.name}</Typography>
            <Button
              size="small"
              onClick={async () => {
                if (await confirmDiscardUnsent(chatHasUnsent)) setChatOpen(false);
              }}
            >
              Close
            </Button>
          </Box>

          <Box
            ref={chatMessagesRef}
            sx={{ flex: 1, overflowY: 'auto', px: 2, py: 1.5, display: 'flex', flexDirection: 'column', gap: 1 }}
          >
            {loadingMessages ? (
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
                <CircularProgress size={24} />
              </Box>
            ) : (
              <>
                <Box
                  sx={{
                    alignSelf: 'flex-start',
                    bgcolor: 'action.hover',
                    color: 'text.primary',
                    px: 2,
                    py: 1.5,
                    borderRadius: '20px 20px 20px 4px',
                    maxWidth: '75%',
                  }}
                >
                  <Typography variant="body2">
                    {chatEncryptionLabel(CHAT_TRANSPORT).phrase} — send a message to ask a question before you book.
                  </Typography>
                </Box>

                {messages.map((msg) => (
                  <Box
                    key={msg.id}
                    sx={{
                      alignSelf: msg.isMe ? 'flex-end' : 'flex-start',
                      bgcolor: msg.isMe ? 'primary.main' : 'action.hover',
                      color: msg.isMe ? 'primary.contrastText' : 'text.primary',
                      px: 2,
                      py: 1.5,
                      borderRadius: msg.isMe ? '20px 20px 4px 20px' : '20px 20px 20px 4px',
                      maxWidth: '75%',
                      wordBreak: 'break-word',
                    }}
                  >
                    {msg.attachments && msg.attachments.length > 0 && (
                      <Stack spacing={0.75} sx={{ mb: msg.content ? 0.75 : 0 }}>
                        {msg.attachments.map((att) => (
                          <AttachmentBubble key={att.imetaTagJson} attachment={att} decryptAttachment={decryptAttachment} />
                        ))}
                      </Stack>
                    )}
                    {msg.content && <Typography variant="body2">{msg.content}</Typography>}
                    <Typography
                      variant="caption"
                      sx={{ display: 'block', mt: 0.5, color: msg.isMe ? 'rgba(255,255,255,0.7)' : 'text.disabled' }}
                    >
                      {new Date(msg.timestamp * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                    </Typography>
                    {msg.status === 'sending' && (
                      <Typography
                        variant="caption"
                        sx={{ display: 'block', mt: 0.25, fontStyle: 'italic', color: msg.isMe ? 'rgba(255,255,255,0.7)' : 'text.disabled' }}
                      >
                        Sending…
                      </Typography>
                    )}
                    {msg.status === 'failed' && (
                      <Typography
                        variant="caption"
                        onClick={() => msg.clientId && retryChat(msg.clientId)}
                        sx={{ display: 'block', mt: 0.25, color: '#ffcdd2', cursor: 'pointer', textDecoration: 'underline' }}
                      >
                        Failed — tap to retry
                      </Typography>
                    )}
                  </Box>
                ))}
              </>
            )}
          </Box>

          {chatStatus === 'elsewhere' && (
            <Box sx={{ mx: 1.5, mt: 1 }}>
              <ChatElsewhereNotice />
            </Box>
          )}
          {chatStatus === 'unavailable' && (
            <Alert severity="info" sx={{ mx: 1.5, mt: 1 }}>
              Encrypted chat isn't available here yet. It needs signing in with your private key
              directly (extension / NIP-07 sign-in isn't supported), and — for the MLS transport —
              a browser with WebAssembly support.
            </Alert>
          )}
          {chatError === 'MLS_HANDSHAKE_TIMEOUT' && chatStatus !== 'open' && (
            <Alert severity="info" sx={{ mx: 1.5, mt: 1 }}>
              {UNSENT_WAITING_TEXT}
            </Alert>
          )}
          <Box sx={{ px: 1.5, py: 1, borderTop: '1px solid', borderColor: 'divider', display: 'flex', alignItems: 'flex-end', gap: 1 }}>
            <AttachmentPicker
              ref={attachmentPickerRef}
              peerNpub={lawyer?.npub ?? ''}
              disabled={chatStatus !== 'open'}
              prepareAttachment={prepareAttachment}
              onAttachmentsChange={setPendingAttachments}
            />
            <TextField
              multiline
              maxRows={3}
              value={customDM}
              onChange={(e) => setCustomDM(e.target.value)}
              placeholder="Message this attorney…"
              variant="outlined"
              size="small"
              fullWidth
              disabled={chatStatus === 'unavailable' || chatStatus === 'elsewhere'}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendCustomDM();
                }
              }}
              sx={{ '& .MuiOutlinedInput-root': { borderRadius: 2, bgcolor: 'background.default' } }}
            />
            <IconButton
              color="primary"
              onClick={handleSendCustomDM}
              disabled={(!customDM.trim() && pendingAttachments.length === 0) || chatStatus === 'unavailable' || chatStatus === 'elsewhere'}
              sx={{ mb: 0.25 }}
            >
              <SendIcon />
            </IconButton>
          </Box>
        </Paper>
      )}
    </Box>
  );
}
