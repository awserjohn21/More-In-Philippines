import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameMonth,
  isToday,
  addMonths,
  subMonths,
  parseISO,
  setHours,
  setMinutes,
  startOfDay,
  endOfDay,
  isBefore,
  getISODay,
} from "date-fns";
import axios from "axios";
import api from "../../Utils/apiClient";
import styles from "./Calendar.module.css";
import type { UnavailableSlotsWithNpub, UnavailableSlot } from "./NostrCalendar";
import { fetchLawyerNostrCalendarEvents } from "./NostrCalendar";
import LightningPaymentModal, {
  readPendingSplitPayment,
  type PendingSplitPayment,
} from "./LightningPaymentModal";
import { sendNip04DM } from "../../Utils/senddm";
import { subscribeToNip04DMs, fetchHistoricalDMs } from "../../Utils/receivedm";
import { nip19 } from "nostr-tools";
import OnchainPaymentModal from "./OnchainPaymentModal";
import { showAlert } from "../../Utils/AlertContext";
import {
  Box,
  Typography,
  Avatar,
  Button,
  IconButton,
  Stack,
  Skeleton,
  LinearProgress,
  Alert,
  Chip,
  List,
  ListItem,
  ListItemText,
  Paper,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Drawer,
  TextField,
  CircularProgress,
  AppBar,
  Toolbar,
} from "@mui/material";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import VideocamOutlinedIcon from "@mui/icons-material/VideocamOutlined";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlined";
import ArticleOutlinedIcon from "@mui/icons-material/ArticleOutlined";
import EventBusyIcon from "@mui/icons-material/EventBusy";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import SendIcon from "@mui/icons-material/Send";
import CurrencyBitcoinIcon from "@mui/icons-material/CurrencyBitcoin";

const RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.nostr.band",
  "wss://nos.lol",
];

interface TimeSlot {
  id: string;
  startTime: Date;
  endTime: Date;
  display: string;
  available: boolean;
}

interface ChatMessage {
  id: string;
  content: string;
  timestamp: number;
  isMe: boolean;
}

interface OnchainPaymentSuccessData {
  incoming_txid: string;
  forward_txid: string | null;
  amount_sats: number;
  confirmations: number;
}

export default function Calendar() {
  const { state, pathname } = useLocation();
  const lawyer = state?.lawyer ?? { name: "Unknown", image: "", about: "", npub: "" };
  const { lawyerId } = useParams<{ lawyerId: string }>();
  const navigate = useNavigate();

  // ── auth ──────────────────────────────────────────────────────────────────
  // Active role is stored in sessionStorage by AuthContext; accountInfo in localStorage.
  const isClientViewer = sessionStorage.getItem("auth.activeContext") === "client";
  const clientSession = (() => {
    try { return JSON.parse(localStorage.getItem("accountInfo.client") || localStorage.getItem("accountInfo") || "{}"); } catch { return {}; }
  })();
  const clientDisplayName: string = (() => {
    if (!isClientViewer) return "";
    if (clientSession.display_name || clientSession.name) return clientSession.display_name || clientSession.name;
    if (clientSession.pubkey) {
      try { const npub = nip19.npubEncode(clientSession.pubkey); return `${npub.slice(0, 12)}…`; } catch { /* ignore */ }
    }
    return "Logged in";
  })();

  const [loginPromptOpen, setLoginPromptOpen] = useState(false);

  /** Runs `action` if the viewer is a logged-in client, otherwise opens the login prompt. */
  const requireClient = (action: () => void) => {
    if (isClientViewer) { action(); } else { setLoginPromptOpen(true); }
  };

  const [showLawyerDetails, setShowLawyerDetails] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const chatMessagesRef = useRef<HTMLDivElement>(null);

  // -- UI state
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string>("");
  const [customDM, setCustomDM] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [copiedNpub, setCopiedNpub] = useState(false);
  const [isProBonoOpen, setIsProBonoOpen] = useState(false);
  const [declarationFile, setDeclarationFile] = useState<File | null>(null);
  const [indigencyFile, setIndigencyFile] = useState<File | null>(null);

  // -- data state
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [lawyerNpub, setLawyerNpub] = useState<string | null>(null);
  const [myBookings, setMyBookings] = useState<any[]>([]);

  // -- loading / error
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  // A persisted in-flight split payment to resume after a reload (null in the normal flow).
  const [resumeRecord, setResumeRecord] = useState<PendingSplitPayment | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // -- onchain state
  const [showOnchainModal, setShowOnchainModal] = useState(false);

  // ---------------------- helpers ----------------------
  const generateDayTimeSlots = (date: Date): TimeSlot[] => {
    const slots: TimeSlot[] = [];
    const hours = [
      { start: 8, end: 9 },
      { start: 9, startMin: 30, end: 10, endMin: 30 },
      { start: 11, end: 12 },
      { start: 12, startMin: 30, end: 13, endMin: 30 },
      { start: 14, end: 15 },
      { start: 15, startMin: 30, end: 16, endMin: 30 },
    ];

    hours.forEach((slot, index) => {
      const startTime = setMinutes(setHours(new Date(date), slot.start), slot.startMin || 0);
      const endTime = setMinutes(setHours(new Date(date), slot.end), slot.endMin || 0);

      const formatTime = (d: Date) => {
        const h = d.getHours();
        const m = d.getMinutes();
        const period = h >= 12 ? "PM" : "AM";
        const hour12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
        return m > 0 ? `${hour12}:${m.toString().padStart(2, "0")} ${period}` : `${hour12} ${period}`;
      };

      slots.push({
        id: `slot-${format(date, "yyyyMMdd")}-${index}`,
        startTime,
        endTime,
        display: `${formatTime(startTime)} – ${formatTime(endTime)}`,
        available: true,
      });
    });

    return slots;
  };

  const isSlotUnavailable = (slotStart: Date, slotEnd: Date): boolean => {
    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);
      return slotStart < unavailableEnd && slotEnd > unavailableStart;
    });
  };

  const isDayCompletelyUnavailable = (date: Date): boolean => {
    const dayStart = startOfDay(date);
    const dayEnd = endOfDay(date);
    return unavailableSlots.some((unavailable) => {
      const unavailableStart = parseISO(unavailable.start_time);
      const unavailableEnd = parseISO(unavailable.end_time);
      return unavailableStart <= dayStart && unavailableEnd >= dayEnd;
    });
  };

  const getAvailableSlotsForDate = (date: Date): TimeSlot[] => {
    if (isDayCompletelyUnavailable(date)) return [];
    const allSlots = generateDayTimeSlots(date);
    return allSlots.filter((slot) => !isSlotUnavailable(slot.startTime, slot.endTime));
  };

  const getAvailabilityIndicator = (date: Date): "green" | "yellow" | "red" => {
    if (isDayCompletelyUnavailable(date)) return "red";
    const availableSlots = getAvailableSlotsForDate(date);
    if (availableSlots.length === 0) return "red";
    if (availableSlots.length <= 2) return "yellow";
    return "green";
  };

  // ---------------------- chat ----------------------
  const scrollToBottom = () => {
    if (chatMessagesRef.current) {
      chatMessagesRef.current.scrollTop = chatMessagesRef.current.scrollHeight;
    }
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    if (!chatOpen || !lawyerNpub) return;

    let isMounted = true;
    setMessages([]);

    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;
    if (!userNsec) return;

    let unsubscribe: (() => void) | undefined;

    const initChat = async () => {
      try {
        setLoadingMessages(true);
        const { type: npubType, data: npubData } = nip19.decode(lawyerNpub);
        if (npubType !== "npub") throw new Error("Invalid lawyer npub");
        const lawyerPubkey = npubData as string;

        const historical = await fetchHistoricalDMs({
          relays: RELAYS,
          userNsec,
          lawyerNpub,
          limit: 100,
        });

        if (!isMounted) return;

        const filteredHistorical = historical
          .filter((msg) => msg.sender === lawyerPubkey || (msg as any).isMe)
          .map((msg) => ({
            id: msg.id,
            content: msg.content,
            timestamp: msg.created_at,
            isMe: (msg as any).isMe || false,
          }));

        setMessages(filteredHistorical);

        unsubscribe = subscribeToNip04DMs({
          relays: RELAYS,
          userNsec,
          onMessage: (msg) => {
            const isFromCurrentLawyer = msg.sender === lawyerPubkey;
            const isSentByMe = msg.isMe;
            if (!isFromCurrentLawyer && !isSentByMe) return;

            setMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [
                ...prev,
                {
                  id: msg.id,
                  content: msg.content,
                  timestamp: msg.created_at,
                  isMe: !!msg.isMe,
                },
              ];
            });
          },
        });
      } catch (err) {
        console.error("Failed to initialize chat:", err);
      } finally {
        if (isMounted) setLoadingMessages(false);
      }
    };

    initChat();

    return () => {
      isMounted = false;
      if (unsubscribe) unsubscribe();
      setMessages([]);
    };
  }, [chatOpen, lawyerNpub]);

  // ---------------------- fetchers ----------------------
  const fetchUnavailableSlots = useCallback(async () => {
    if (!lawyerId) return;
    setLoading(true);
    setError(null);

    try {
      const response = await api.get(`/lawyer_unavailable_slots/${lawyerId}`);
      const apiSlots = response.data as UnavailableSlotsWithNpub;

      const nostrSlots = await fetchLawyerNostrCalendarEvents({
        relays: RELAYS,
        lawyerPublicKey: apiSlots.npub?.npub,
        lawyerId: +lawyerId,
      }).catch((e) => {
        console.warn("fetchLawyerNostrCalendarEvents failed", e);
        return [] as UnavailableSlot[];
      });

      if (apiSlots.npub?.npub) setLawyerNpub(apiSlots.npub.npub);

      const combinedSlots = [...(apiSlots.slots ?? []), ...nostrSlots];
      setUnavailableSlots(combinedSlots);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch unavailable slots");
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [lawyerId]);

  const fetchMyBookings = useCallback(async () => {
    if (!lawyerId) return;
    setBookingsLoading(true);
    setBookingsError(null);

    try {
      const response = await api.get(`/get_my_bookings/${lawyerId}`);
      const data = response.data;

      const upcoming = (data || []).filter((b: any) => new Date(b.start_time) >= new Date());
      upcoming.sort(
        (a: any, b: any) =>
          new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
      );

      setMyBookings(upcoming);
    } catch (err) {
      setBookingsError(err instanceof Error ? err.message : "Failed to load bookings");
      console.error(err);
    } finally {
      setBookingsLoading(false);
    }
  }, [lawyerId]);

  useEffect(() => {
    fetchUnavailableSlots();
    fetchMyBookings();
  }, [fetchUnavailableSlots, fetchMyBookings]);

  // Resume an in-flight split payment after a reload/network blip: if a persisted session
  // for this lawyer exists, reopen the payment modal and let it rehydrate + resume polling.
  useEffect(() => {
    if (!isClientViewer || !lawyerId) return;
    const rec = readPendingSplitPayment();
    if (rec && rec.lawyerId === lawyerId) {
      setResumeRecord(rec);
      setShowPaymentModal(true);
    }
    // Run once on mount for this lawyer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lawyerId]);

  // Poll every 30s while any booking is awaiting attorney confirmation,
  // so the join button appears automatically without a manual refresh.
  const hasPendingConfirmation = myBookings.some(
    (b: any) => b.payment_session_id && !b.attorney_confirmed
  );
  useEffect(() => {
    if (!hasPendingConfirmation) return;
    const id = setInterval(fetchMyBookings, 30_000);
    return () => clearInterval(id);
  }, [hasPendingConfirmation, fetchMyBookings]);

  // ---------------------- navigation ----------------------
  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const monthDays = eachDayOfInterval({ start: monthStart, end: monthEnd });
  const todayStartOfMonth = startOfMonth(startOfDay(new Date()));
  const canGoToPreviousMonth = monthStart.getTime() > todayStartOfMonth.getTime();

  const goToPreviousMonth = () => {
    if (!canGoToPreviousMonth) return;
    setCurrentDate((d) => subMonths(d, 1));
  };
  const goToNextMonth = () => setCurrentDate((d) => addMonths(d, 1));

  // ---------------------- handlers ----------------------
  const handleDayClick = (day: Date) => {
    const isPastDate = isBefore(startOfDay(day), startOfDay(new Date()));
    if (isPastDate) return;
    setSelectedDate(day);
    setSelectedTimeSlot("");
  };

  const handleTimeSlotSelect = (value: string) => setSelectedTimeSlot(value);

  const handleBookAppointment = async () => {
    if (!lawyerId || !selectedDate || !selectedTimeSlot) return;

    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    if (!slot) return;

    if (isBefore(slot.startTime, new Date())) {
      showAlert("Cannot book a time slot that has already passed.", "warning");
      return;
    }

    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;

    if (!userNsec) {
      showAlert("You must log in using your Nostr private key first.", "warning");
      return;
    }

    if (!lawyerNpub) {
      console.error("Lawyer npub not loaded.");
      return;
    }

    setChatOpen(false);
    setShowPaymentModal(true);
  };

  const handleSendCustomDM = async () => {
    const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
    const userNsec = accountInfo.nsec;

    if (!userNsec) {
      showAlert("You must log in first using Nostr private key", "warning");
      return;
    }

    if (!lawyerNpub) {
      showAlert("Lawyer npub not loaded yet.", "warning");
      return;
    }

    if (!customDM.trim()) {
      showAlert("Message cannot be empty!", "warning");
      return;
    }

    try {
      await sendNip04DM({
        relays: RELAYS,
        senderNsec: userNsec,
        recipientNpub: lawyerNpub,
        message: customDM.trim(),
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `temp-${Date.now()}`,
          content: customDM.trim(),
          timestamp: Math.floor(Date.now() / 1000),
          isMe: true,
        },
      ]);

      setCustomDM("");
    } catch (err) {
      console.error(err);
      showAlert("Failed to send custom DM.", "danger");
    }
  };

  const handleCloseModal = () => {
    setShowPaymentModal(false);
    // Clear the in-memory resume prop; the persisted record (localStorage) is managed by
    // the modal itself so a mid-flow close is still resumable on the next load.
    setResumeRecord(null);
  };

  const uploadProBonoS3 = async (file: File) => {
    const fileType = file.type || "application/pdf";
    const res = await api.post(`/api/pro_bono_upload`, { file_type: fileType });
    const { upload_url, file_key } = res.data;
    await axios.put(upload_url, file, { headers: { "Content-Type": fileType } });
    return file_key;
  };

  const handleSubmitProBono = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!declarationFile || !indigencyFile) {
      showAlert(
        "Please upload both the completed declaration and certificate of indigency.",
        "warning"
      );
      return;
    }

    try {
      const [declarationKey, indigencyKey] = await Promise.all([
        uploadProBonoS3(declarationFile),
        uploadProBonoS3(indigencyFile),
      ]);

      storeProBonoDb(declarationKey, indigencyKey);
      showAlert("Pro bono application submitted successfully!", "success");
      setIsProBonoOpen(false);
    } catch (err) {
      console.error("Upload failed:", err);
      showAlert("Failed to upload pro bono documents. Please try again.", "danger");
    }
  };

  const storeProBonoDb = async (declarationKey: string, indigencyKey: string) => {
    try {
      const res = await api.post(`/db_api/pro_bono_store`, {
        lawyer_id: Number(lawyerId),
        document1: declarationKey,
        document2: indigencyKey,
      });
      console.log("Pro bono stored in db:", res.data);
    } catch (err) {
      console.error("Error storing pro bono documents:", err);
      showAlert("Failed to store pro bono documents. Please try again.", "danger");
    }
  };

  const getSelectedTimeSlotDisplay = (): string => {
    if (!selectedDate) return "";
    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    return slot?.display || "";
  };

  const getSelectedTimeSlotTimes = (): { start: Date | null; end: Date | null } => {
    if (!selectedDate) return { start: null, end: null };
    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
    return { start: slot?.startTime || null, end: slot?.endTime || null };
  };

  // ---------------------- render helpers ----------------------
  const renderMonthView = () => {
    const daysOfWeek = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const leadingEmptyCount = getISODay(monthStart) - 1;

    return (
      <div className={styles.monthView}>
        {/* Month header */}
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            mb: 2,
            px: 0.5,
          }}
        >
          <IconButton
            onClick={goToPreviousMonth}
            disabled={!canGoToPreviousMonth}
            size="small"
            aria-label="Previous month"
          >
            <ChevronLeftIcon />
          </IconButton>

          <Typography variant="h6" fontWeight={600}>
            {format(currentDate, "MMMM yyyy")}
          </Typography>

          <IconButton onClick={goToNextMonth} size="small" aria-label="Next month">
            <ChevronRightIcon />
          </IconButton>
        </Box>

        {/* Weekday headers */}
        <div className={styles.weekDays}>
          {daysOfWeek.map((day) => (
            <div key={day} className={styles.weekDay}>
              {day}
            </div>
          ))}
        </div>

        {/* Day grid */}
        <div className={styles.daysGrid}>
          {Array.from({ length: leadingEmptyCount }).map((_, i) => (
            <div key={`empty-${i}`} className={`${styles.dayCell} ${styles.otherMonth}`} />
          ))}

          {monthDays.map((day) => {
            const indicator = getAvailabilityIndicator(day);
            const isPastDate = isBefore(startOfDay(day), startOfDay(new Date()));
            const isOtherMonth = !isSameMonth(day, currentDate);
            const isAvailable =
              !isDayCompletelyUnavailable(day) && getAvailableSlotsForDate(day).length > 0;
            const isSelected =
              selectedDate &&
              format(selectedDate, "yyyy-MM-dd") === format(day, "yyyy-MM-dd");

            return (
              <div
                key={day.toISOString()}
                className={`${styles.dayCell} ${isToday(day) ? styles.today : ""} ${
                  isOtherMonth ? styles.otherMonth : ""
                } ${isPastDate ? styles.disabledDay : ""}`}
                onClick={() => {
                  if (!isPastDate) handleDayClick(day);
                }}
              >
                <span
                  className={`${styles.dayNumber} ${
                    isSelected ? styles.selectedDayNumber : ""
                  } ${isAvailable ? styles.availableDayNumber : ""}`}
                >
                  {format(day, "d")}
                </span>

                {isSameMonth(day, currentDate) && !isPastDate && (
                  <span className={`${styles.indicator} ${styles[indicator]}`} />
                )}

                {isAvailable ? (
                  <div
                    className={`${styles.dateCircle} ${
                      isSelected ? styles.dateCircleActive : ""
                    }`}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderDayView = () => {
    if (!selectedDate) return null;

    const availableSlots = getAvailableSlotsForDate(selectedDate);
    const isCompletelyUnavailable = isDayCompletelyUnavailable(selectedDate);
    const now = new Date();
    const selectedSlot = availableSlots.find((s) => s.id === selectedTimeSlot);

    return (
      <Box>
        {/* Back to calendar */}
        <Button
          variant="text"
          startIcon={<ChevronLeftIcon />}
          onClick={() => {
            setSelectedDate(null);
            setSelectedTimeSlot("");
          }}
          sx={{ mb: 1, ml: -0.5 }}
        >
          Back to Calendar
        </Button>

        <Typography variant="h6" fontWeight={600} sx={{ mb: 2.5 }}>
          {format(selectedDate, "EEEE, MMMM d, yyyy")}
        </Typography>

        {isCompletelyUnavailable ? (
          <Box sx={{ textAlign: "center", py: 4 }}>
            <EventBusyIcon sx={{ fontSize: 40, color: "text.disabled", mb: 1 }} />
            <Typography variant="body2" color="text.secondary">
              No appointment slots available for this date.
            </Typography>
            <Typography variant="caption" color="text.disabled">
              The lawyer is unavailable for the entire day.
            </Typography>
          </Box>
        ) : availableSlots.length > 0 ? (
          <>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: 0.5,
                display: "block",
                mb: 1.5,
              }}
            >
              Select an Appointment Time
            </Typography>

            {/* Slot tiles — Von Restorff: selected tile stands out via contained variant */}
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: "repeat(2, 1fr)",
                gap: 1.5,
                mb: 2.5,
              }}
            >
              {availableSlots.map((slot) => {
                const slotPassed = isBefore(slot.startTime, now);
                const isSelected = selectedTimeSlot === slot.id;
                return (
                  <Button
                    key={slot.id}
                    variant={isSelected ? "contained" : "outlined"}
                    onClick={() => handleTimeSlotSelect(slot.id)}
                    disabled={slotPassed}
                    sx={{
                      py: 1.5,
                      fontWeight: 500,
                      fontSize: "0.875rem",
                      transition: "all 180ms ease",
                    }}
                  >
                    {slot.display}
                    {slotPassed ? " (passed)" : ""}
                  </Button>
                );
              })}
            </Box>

            {/* Confirmation — immediate feedback (Doherty Threshold) */}
            {selectedSlot && (
              <Box sx={{ mb: 2 }}>
                <Alert severity="info" sx={{ mb: 1.5 }}>
                  Selected:{" "}
                  <Box component="span" fontWeight={600}>
                    {selectedSlot.display}
                  </Box>
                </Alert>
                <Button
                  variant="contained"
                  size="large"
                  fullWidth
                  onClick={() => requireClient(handleBookAppointment)}
                >
                  Book Appointment
                </Button>
              </Box>
            )}

            <Box
              sx={{
                borderLeft: "4px solid",
                borderColor: "success.main",
                bgcolor: "grey.50",
                px: 1.5,
                py: 1,
                borderRadius: "0 4px 4px 0",
              }}
            >
              <Typography variant="body2" color="text.secondary">
                <Box component="span" fontWeight={600}>
                  {availableSlots.length}
                </Box>{" "}
                time slot{availableSlots.length !== 1 ? "s" : ""} available
              </Typography>
            </Box>
          </>
        ) : (
          <Box sx={{ textAlign: "center", py: 4 }}>
            <EventBusyIcon sx={{ fontSize: 40, color: "text.disabled", mb: 1 }} />
            <Typography variant="body2" color="text.secondary">
              No appointment slots available for this date.
            </Typography>
            <Typography variant="caption" color="text.disabled">
              All time slots are currently booked or unavailable.
            </Typography>
          </Box>
        )}
      </Box>
    );
  };

  // ---------------------- loading skeleton ----------------------
  if (loading) {
    return (
      <Box sx={{ bgcolor: "grey.50", minHeight: "100vh", p: { xs: 2, sm: 4 } }}>
        <Box
          sx={{
            maxWidth: 1100,
            mx: "auto",
            display: "flex",
            flexDirection: { xs: "column", md: "row" },
            bgcolor: "background.paper",
            border: "1px solid",
            borderColor: "divider",
            boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            overflow: "hidden",
          }}
        >
          {/* Left skeleton */}
          <Box
            sx={{
              width: { xs: "100%", md: "42%" },
              p: { xs: 3, sm: 4 },
              borderRight: { md: "1px solid" },
              borderColor: { md: "divider" },
            }}
          >
            <Skeleton variant="circular" width={72} height={72} sx={{ mb: 1.5 }} />
            <Skeleton variant="text" width={160} height={28} sx={{ mb: 0.5 }} />
            <Skeleton variant="text" width={120} height={20} sx={{ mb: 2 }} />
            <Skeleton variant="rounded" height={44} sx={{ mb: 1 }} />
            <Skeleton variant="rounded" height={44} sx={{ mb: 1 }} />
            <Skeleton variant="rounded" height={80} />
          </Box>
          {/* Right skeleton */}
          <Box sx={{ flex: 1, p: { xs: 3, sm: 4 } }}>
            <LinearProgress color="primary" sx={{ mb: 2.5, borderRadius: 1 }} />
            <Skeleton variant="text" width={140} height={28} sx={{ mb: 2 }} />
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: "repeat(7, 1fr)",
                gap: 0.5,
              }}
            >
              {Array.from({ length: 35 }).map((_, i) => (
                <Skeleton key={i} variant="rounded" height={60} />
              ))}
            </Box>
          </Box>
        </Box>
      </Box>
    );
  }

  // ---------------------- error state ----------------------
  if (error) {
    return (
      <Box sx={{ bgcolor: "grey.50", minHeight: "100vh", p: { xs: 2, sm: 4 } }}>
        <Box sx={{ maxWidth: 1100, mx: "auto" }}>
          <Alert
            severity="error"
            action={
              <Button color="error" size="small" onClick={fetchUnavailableSlots}>
                Retry
              </Button>
            }
          >
            {error}
          </Alert>
        </Box>
      </Box>
    );
  }

  // ---------------------- main render ----------------------
  return (
    <Box sx={{ bgcolor: "grey.50", minHeight: "100vh", pt: { xs: 9, sm: 10 }, px: { xs: 2, sm: 4 }, pb: { xs: 2, sm: 4 } }}>
      <AppBar position="fixed" color="default" elevation={1}>
        <Toolbar>
          <IconButton edge="start" onClick={() => navigate(-1)} sx={{ mr: 1 }} aria-label="Back">
            <ChevronLeftIcon />
          </IconButton>
          <Typography variant="h6" sx={{ fontWeight: 700, flexGrow: 1 }}>
            Auto Drafter
          </Typography>
          <Button color="inherit" onClick={() => navigate("/lawyers")} sx={{ mr: 1 }}>
            Find a Lawyer
          </Button>
          {isClientViewer ? (
            <Button color="inherit" onClick={() => navigate("/home")}>
              Rooms
            </Button>
          ) : (
            <Button color="inherit" onClick={() => navigate("/login")}>
              Log in
            </Button>
          )}
        </Toolbar>
      </AppBar>

      {/* Main two-column card */}
      <Box
        sx={{
          maxWidth: 1100,
          mx: "auto",
          display: "flex",
          flexDirection: { xs: "column", md: "row" },
          bgcolor: "background.paper",
          border: "1px solid",
          borderColor: "divider",
          boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
          overflow: "hidden",
        }}
      >
        {/* ── LEFT PANE ── */}
        <Box
          sx={{
            width: { xs: "100%", md: "42%" },
            p: { xs: 3, sm: 4 },
            borderRight: { md: "1px solid" },
            borderColor: { md: "divider" },
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          {/* Lawyer identity — clickable opens bottom drawer */}
          <Box
            onClick={() => setShowLawyerDetails(true)}
            sx={{ cursor: "pointer", display: "flex", flexDirection: "column", gap: 1 }}
          >
            <Avatar
              src={lawyer.image}
              alt={lawyer.name}
              sx={{
                width: 72,
                height: 72,
                border: "2px solid",
                borderColor: "primary.main",
                p: "2px",
                transition: "opacity 180ms ease",
                "&:hover": { opacity: 0.85 },
              }}
            />
            <Typography variant="h6" fontWeight={700}>
              {lawyer.name}
            </Typography>
          </Box>

          {/* Info rows */}
          <Stack spacing={1}>
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <AccessTimeIcon sx={{ color: "text.secondary", fontSize: 18, mt: 0.25 }} />
              <Typography variant="body2" color="text.secondary">
                1 hour duration
              </Typography>
            </Stack>
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <VideocamOutlinedIcon sx={{ color: "text.secondary", fontSize: 18, mt: 0.25 }} />
              <Typography variant="body2" color="text.secondary">
                Web conferencing details provided upon confirmation.
              </Typography>
            </Stack>
          </Stack>

          {/* About section */}
          {lawyer.about && (
            <Box
              sx={{
                borderLeft: "3px solid",
                borderColor: "primary.light",
                pl: 1.5,
                py: 0.5,
              }}
            >
              <Typography variant="body2" color="text.secondary">
                {lawyer.about}
              </Typography>
            </Box>
          )}

          {/* Login status indicator */}
          {isClientViewer ? (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                px: 1.5,
                py: 0.75,
                bgcolor: "success.50",
                border: "1px solid",
                borderColor: "success.200",
                borderRadius: 2,
                mt: 1,
              }}
            >
              <Box
                sx={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  bgcolor: "success.main",
                  flexShrink: 0,
                }}
              />
              <Typography variant="caption" color="success.dark" fontWeight={600} noWrap>
                Logged in as {clientDisplayName || "client"}
              </Typography>
            </Box>
          ) : (
            <Button
              variant="outlined"
              size="small"
              fullWidth
              onClick={() => navigate(`/login?redirect=${encodeURIComponent(pathname)}&role=client`)}
              sx={{ mt: 1, borderStyle: "dashed" }}
            >
              Log in to book or message
            </Button>
          )}

          {/* Action buttons — Fitts's Law: fullWidth large targets */}
          <Stack spacing={1} sx={{ mt: 1 }}>
            <Button
              variant="contained"
              fullWidth
              startIcon={<ChatBubbleOutlineIcon />}
              onClick={() => requireClient(() => setChatOpen(true))}
            >
              Send Encrypted Message
            </Button>

            <Button
              variant="outlined"
              fullWidth
              startIcon={<ArticleOutlinedIcon />}
              onClick={() => requireClient(() => setIsProBonoOpen(true))}
            >
              Apply for Pro Bono
            </Button>

            <Button
              variant="text"
              fullWidth
              startIcon={<CurrencyBitcoinIcon />}
              onClick={() => requireClient(() => setShowOnchainModal(true))}
              disabled={!lawyerId || !lawyerNpub}
            >
              Hire this Lawyer
            </Button>
          </Stack>

          {/* Footer links */}
          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            sx={{ mt: "auto", pt: 1 }}
          >
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ cursor: "pointer", "&:hover": { textDecoration: "underline" } }}
            >
              Cookie settings
            </Typography>
            <Typography variant="caption" color="text.disabled">
              |
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ cursor: "pointer", "&:hover": { textDecoration: "underline" } }}
            >
              Report abuse
            </Typography>
          </Stack>
        </Box>

        {/* ── RIGHT PANE ── */}
        <Box
          sx={{
            flex: 1,
            p: { xs: 3, sm: 4 },
            display: "flex",
            flexDirection: "column",
            gap: 3,
          }}
        >
          {/* Calendar section */}
          <Box>
            <Typography
              variant="caption"
              sx={{
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: 0.5,
                color: "text.secondary",
                display: "block",
                mb: 1.5,
              }}
            >
              Select Video Conference Date &amp; Time
            </Typography>

            <Box
              sx={{
                border: "1px solid",
                borderColor: "divider",
                p: { xs: 1.5, sm: 2 },
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
            >
              {selectedDate ? renderDayView() : renderMonthView()}

              {/* Availability legend */}
              {!selectedDate && (
                <Stack direction="row" spacing={3} sx={{ mt: 2 }} flexWrap="wrap">
                  {[
                    { color: "success.main", label: "Slots available" },
                    { color: "warning.main", label: "Limited availability" },
                    { color: "error.main", label: "Fully booked" },
                  ].map(({ color, label }) => (
                    <Stack key={label} direction="row" spacing={0.5} alignItems="center">
                      <Box
                        sx={{
                          width: 10,
                          height: 10,
                          borderRadius: "50%",
                          bgcolor: color,
                          flexShrink: 0,
                        }}
                      />
                      <Typography variant="caption" color="text.secondary">
                        {label}
                      </Typography>
                    </Stack>
                  ))}
                </Stack>
              )}
            </Box>
          </Box>

          {/* My Bookings section — 4-branch state machine */}
          <Box>
            <Typography
              variant="caption"
              sx={{
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: 0.5,
                color: "text.secondary",
                display: "block",
                mb: 1.5,
              }}
            >
              My Scheduled Video Conferences
            </Typography>

            <Box
              sx={{
                border: "1px solid",
                borderColor: "divider",
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
            >
              {bookingsLoading ? (
                <Box sx={{ p: 2 }}>
                  <Skeleton variant="rounded" height={56} sx={{ mb: 1 }} />
                  <Skeleton variant="rounded" height={56} />
                </Box>
              ) : bookingsError ? (
                <Box sx={{ p: 2 }}>
                  <Alert
                    severity="error"
                    action={
                      <Button color="error" size="small" onClick={fetchMyBookings}>
                        Retry
                      </Button>
                    }
                  >
                    {bookingsError}
                  </Alert>
                </Box>
              ) : myBookings.length === 0 ? (
                <Box
                  sx={{
                    py: 4,
                    textAlign: "center",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 1,
                  }}
                >
                  <EventBusyIcon sx={{ fontSize: 36, color: "text.disabled" }} />
                  <Typography variant="body2" color="text.secondary">
                    You have no upcoming bookings.
                  </Typography>
                </Box>
              ) : (
                <List disablePadding>
                  {myBookings.map((booking, index) => {
                    const isConfirmed = booking.payment_session_id && booking.attorney_confirmed;
                    const isPending = booking.payment_session_id && !booking.attorney_confirmed;
                    return (
                      <ListItem
                        key={booking.id}
                        divider={index < myBookings.length - 1}
                        sx={{ py: 1.5, px: 2 }}
                        secondaryAction={
                          isConfirmed ? (
                            <Button
                              size="small"
                              variant="contained"
                              color="primary"
                              href={`https://meet.jit.si/session-${booking.payment_session_id}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Join
                            </Button>
                          ) : isPending ? (
                            <Chip
                              size="small"
                              label="Pending confirmation"
                              color="warning"
                            />
                          ) : (
                            <Chip
                              size="small"
                              label={booking.status}
                              color={
                                booking.status === "booked"
                                  ? "success"
                                  : booking.status === "cancelled"
                                  ? "error"
                                  : "warning"
                              }
                            />
                          )
                        }
                      >
                        <ListItemText
                          primary={
                            <Typography variant="body2" fontWeight={600}>
                              {format(new Date(booking.start_time), "EEEE, MMMM d, yyyy")}
                            </Typography>
                          }
                          secondary={
                            <Typography variant="caption" color="text.secondary">
                              {format(new Date(booking.start_time), "h:mm a")} –{" "}
                              {format(new Date(booking.end_time), "h:mm a")}
                            </Typography>
                          }
                        />
                      </ListItem>
                    );
                  })}
                </List>
              )}
            </Box>
          </Box>
        </Box>
      </Box>

      {/* ── CHAT PANEL (slide-up MUI Paper) ── */}
      <Paper
        elevation={8}
        sx={{
          position: "fixed",
          bottom: chatOpen ? 0 : "-60vh",
          left: { xs: "4%", md: "23%" },
          width: { xs: "92%", md: 410 },
          height: "54vh",
          transition: "bottom 0.35s ease",
          display: "flex",
          flexDirection: "column",
          zIndex: 2000,
          border: "1px solid",
          borderColor: "divider",
          overflow: "hidden",
        }}
      >
        {/* Chat header */}
        <Box
          sx={{
            px: 2,
            py: 1.5,
            borderBottom: "1px solid",
            borderColor: "divider",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Typography variant="subtitle2" fontWeight={600}>
            NIP-17 Encrypted
          </Typography>
          <Button size="small" onClick={() => setChatOpen(false)}>
            Close
          </Button>
        </Box>

        {/* Messages */}
        <Box
          ref={chatMessagesRef}
          sx={{
            flex: 1,
            overflowY: "auto",
            px: 2,
            py: 1.5,
            display: "flex",
            flexDirection: "column",
            gap: 1,
          }}
        >
          {loadingMessages ? (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                height: "100%",
              }}
            >
              <CircularProgress size={24} />
            </Box>
          ) : (
            <>
              <Box
                sx={{
                  alignSelf: "flex-start",
                  bgcolor: "grey.100",
                  color: "text.primary",
                  px: 2,
                  py: 1.5,
                  borderRadius: "20px 20px 20px 4px",
                  maxWidth: "75%",
                }}
              >
                <Typography variant="body2">
                  Here you can send encrypted messages to your lawyer.
                </Typography>
              </Box>

              {messages.map((msg) => (
                <Box
                  key={msg.id}
                  sx={{
                    alignSelf: msg.isMe ? "flex-end" : "flex-start",
                    bgcolor: msg.isMe ? "primary.main" : "grey.100",
                    color: msg.isMe ? "primary.contrastText" : "text.primary",
                    px: 2,
                    py: 1.5,
                    borderRadius: msg.isMe
                      ? "20px 20px 4px 20px"
                      : "20px 20px 20px 4px",
                    maxWidth: "75%",
                    wordBreak: "break-word",
                  }}
                >
                  <Typography variant="body2">{msg.content}</Typography>
                  <Typography
                    variant="caption"
                    sx={{
                      display: "block",
                      mt: 0.5,
                      color: msg.isMe ? "rgba(255,255,255,0.7)" : "text.disabled",
                    }}
                  >
                    {format(new Date(msg.timestamp * 1000), "h:mm a")}
                  </Typography>
                </Box>
              ))}
            </>
          )}
        </Box>

        {/* Composer */}
        <Box
          sx={{
            px: 1.5,
            py: 1,
            borderTop: "1px solid",
            borderColor: "divider",
            display: "flex",
            alignItems: "flex-end",
            gap: 1,
          }}
        >
          <TextField
            multiline
            maxRows={3}
            value={customDM}
            onChange={(e) => setCustomDM(e.target.value)}
            placeholder="Message your lawyer…"
            variant="outlined"
            size="small"
            fullWidth
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSendCustomDM();
              }
            }}
            sx={{
              "& .MuiOutlinedInput-root": {
                borderRadius: 2,
                bgcolor: "grey.50",
              },
            }}
          />
          <IconButton
            color="primary"
            onClick={handleSendCustomDM}
            disabled={!customDM.trim()}
            sx={{ mb: 0.25 }}
          >
            <SendIcon />
          </IconButton>
        </Box>
      </Paper>

      {/* ── PRO BONO MODAL (MUI Dialog) ── */}
      <Dialog
        open={isProBonoOpen}
        onClose={() => setIsProBonoOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Apply for Pro Bono Services</DialogTitle>
        <DialogContent dividers>
          <Alert severity="info" sx={{ mb: 2.5 }}>
            Pro bono means free legal services provided to those who cannot afford them.
          </Alert>

          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            To apply, please follow these steps:
          </Typography>

          <Stack spacing={0.5} sx={{ mb: 2.5, pl: 2 }}>
            {[
              <>
                Download the form:{" "}
                <Box component="span" fontWeight={600}>
                  Qualified Beneficiary Declaration
                </Box>
              </>,
              "Fill out and notarize the declaration.",
              <>
                Upload the completed declaration along with your{" "}
                <Box component="span" fontWeight={600}>
                  Certificate of Indigency
                </Box>{" "}
                below.
              </>,
            ].map((step, i) => (
              <Typography key={i} variant="body2" color="text.secondary">
                {i + 1}. {step}
              </Typography>
            ))}
          </Stack>

          <Box sx={{ mb: 2.5 }}>
            <Button
              variant="outlined"
              component="a"
              href="/Qualified-Beneficiary-Declaration.pdf"
              download
              startIcon={<ArticleOutlinedIcon />}
            >
              Download Form
            </Button>
          </Box>

          <Box
            component="form"
            id="probono-form"
            onSubmit={handleSubmitProBono}
          >
            <Stack spacing={2}>
              <Box>
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: 0.5,
                    color: "text.secondary",
                    display: "block",
                    mb: 1,
                  }}
                >
                  Completed Declaration (PDF only)
                </Typography>
                <Button
                  variant="outlined"
                  component="label"
                  fullWidth
                  color={declarationFile ? "success" : "primary"}
                >
                  {declarationFile
                    ? declarationFile.name
                    : "Choose Declaration PDF"}
                  <input
                    type="file"
                    accept=".pdf"
                    hidden
                    onChange={(e) =>
                      e.target.files && setDeclarationFile(e.target.files[0])
                    }
                    required
                  />
                </Button>
              </Box>

              <Box>
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: 0.5,
                    color: "text.secondary",
                    display: "block",
                    mb: 1,
                  }}
                >
                  Certificate of Indigency (PDF only)
                </Typography>
                <Button
                  variant="outlined"
                  component="label"
                  fullWidth
                  color={indigencyFile ? "success" : "primary"}
                >
                  {indigencyFile
                    ? indigencyFile.name
                    : "Choose Certificate PDF"}
                  <input
                    type="file"
                    accept=".pdf"
                    hidden
                    onChange={(e) =>
                      e.target.files && setIndigencyFile(e.target.files[0])
                    }
                    required
                  />
                </Button>
              </Box>
            </Stack>
          </Box>
        </DialogContent>

        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setIsProBonoOpen(false)}>Cancel</Button>
          <Button variant="contained" type="submit" form="probono-form">
            Submit Application
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── LAWYER DETAILS DRAWER (bottom) ── */}
      <Drawer
        anchor="bottom"
        open={showLawyerDetails}
        onClose={() => setShowLawyerDetails(false)}
        PaperProps={{
          sx: {
            maxHeight: "60%",
            borderRadius: "12px 12px 0 0",
            px: { xs: 2, sm: 4 },
            pb: 4,
          },
        }}
      >
        {/* Drag handle */}
        <Box sx={{ display: "flex", justifyContent: "center", pt: 1.5, pb: 0.5 }}>
          <Box
            sx={{
              width: 36,
              height: 4,
              bgcolor: "divider",
              borderRadius: 2,
            }}
          />
        </Box>

        <Box sx={{ display: "flex", justifyContent: "flex-end", pt: 0.5, pb: 1 }}>
          <Button
            size="small"
            color="primary"
            onClick={() => setShowLawyerDetails(false)}
          >
            Done
          </Button>
        </Box>

        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 1.5,
            overflowY: "auto",
          }}
        >
          <Avatar
            src={lawyer.image}
            alt={lawyer.name}
            sx={{
              width: 80,
              height: 80,
              border: "2px solid",
              borderColor: "primary.main",
            }}
          />
          <Typography variant="h6" fontWeight={700}>
            {lawyer.name}
          </Typography>
          {lawyer.about && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ textAlign: "center", maxWidth: 400 }}
            >
              {lawyer.about}
            </Typography>
          )}

          {/* npub display — established pattern: read-only monospace + copy */}
          {lawyer.npub && (
            <Box sx={{ width: "100%", maxWidth: 480 }}>
              <Typography
                variant="caption"
                sx={{
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: 0.5,
                  color: "text.secondary",
                  display: "block",
                  mb: 0.75,
                }}
              >
                Nostr Public Key
              </Typography>
              <Box sx={{ display: "flex", gap: 1 }}>
                <TextField
                  value={lawyer.npub}
                  size="small"
                  fullWidth
                  inputProps={{
                    readOnly: true,
                    style: { fontFamily: "monospace", fontSize: "0.78rem" },
                  }}
                />
                <IconButton
                  size="small"
                  onClick={() => {
                    navigator.clipboard.writeText(lawyer.npub);
                    setCopiedNpub(true);
                    setTimeout(() => setCopiedNpub(false), 1500);
                  }}
                  color={copiedNpub ? "success" : "default"}
                  title="Copy npub"
                >
                  <ContentCopyIcon fontSize="small" />
                </IconButton>
              </Box>
              {copiedNpub && (
                <Typography
                  variant="caption"
                  color="success.main"
                  sx={{ mt: 0.5, display: "block" }}
                >
                  Copied!
                </Typography>
              )}
            </Box>
          )}

          <Button
            variant="contained"
            size="large"
            fullWidth
            sx={{ maxWidth: 480, mt: 1 }}
            onClick={() => setShowLawyerDetails(false)}
          >
            Done
          </Button>
        </Box>
      </Drawer>

      {/* ── PAYMENT MODALS ── */}
      {lawyerId && (
        <LightningPaymentModal
          isOpen={showPaymentModal}
          onClose={handleCloseModal}
          lawyerId={lawyerId}
          resumeSession={resumeRecord}
          selectedDate={resumeRecord?.selectedDateISO ? new Date(resumeRecord.selectedDateISO) : selectedDate}
          selectedTimeSlot={selectedTimeSlot}
          timeSlotDisplay={resumeRecord ? resumeRecord.timeSlotDisplay : getSelectedTimeSlotDisplay()}
          slotStartTime={resumeRecord ? new Date(resumeRecord.slotStartISO) : getSelectedTimeSlotTimes().start}
          slotEndTime={resumeRecord ? new Date(resumeRecord.slotEndISO) : getSelectedTimeSlotTimes().end}
          onPaymentSuccess={async () => {
            // Refresh bookings now that the hard page reload is gone.
            fetchMyBookings();
            const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
            const userNsec = accountInfo.nsec;
            if (!userNsec || !lawyerNpub) return;

            const availableSlots = getAvailableSlotsForDate(selectedDate!);
            const slot = availableSlots.find((s) => s.id === selectedTimeSlot);
            if (!slot) return;

            try {
              await sendNip04DM({
                relays: RELAYS,
                senderNsec: userNsec,
                recipientNpub: lawyerNpub,
                message: `New video conference:\nDate: ${format(
                  selectedDate!,
                  "MMMM d, yyyy"
                )}\nTime: ${slot.display}`,
              });
            } catch (err) {
              console.error("Failed to send DM after payment:", err);
              showAlert("Payment successful, but failed to notify lawyer.", "warning");
            }
          }}
        />
      )}

      {lawyerId && lawyerNpub && (
        <OnchainPaymentModal
          isOpen={showOnchainModal}
          onClose={() => setShowOnchainModal(false)}
          lawyerId={lawyerId}
          lawyerNpub={lawyerNpub}
          onPaymentSuccess={async (paymentData?: OnchainPaymentSuccessData) => {
            const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
            const userNsec = accountInfo.nsec;

            if (!userNsec || !lawyerNpub) {
              showAlert(
                "Unable to send notification. Please contact the lawyer directly.",
                "warning"
              );
              return;
            }

            try {
              const message = paymentData?.forward_txid
                ? `Bitcoin payment Received!\n\nTransaction ID: ${paymentData.forward_txid}\nAmount: ${
                    paymentData.amount_sats?.toLocaleString() || "N/A"
                  } sats\n\nThis transaction has been sent directly to your wallet!`
                : `Bitcoin payment received but forwarding incomplete\n\nPayment received but forward transaction not yet available.\nOriginal TXID: ${
                    paymentData?.incoming_txid || "N/A"
                  }\nAmount: ${
                    paymentData?.amount_sats?.toLocaleString() || "N/A"
                  } sats\n\nPlease check your wallet or contact support.`;

              await sendNip04DM({
                relays: RELAYS,
                senderNsec: userNsec,
                recipientNpub: lawyerNpub,
                message,
              });

              if (paymentData?.forward_txid) {
                showAlert(
                  `Payment successful! Your lawyer has been notified and will receive ${paymentData.amount_sats?.toLocaleString()} sats.`,
                  "success"
                );
              } else {
                showAlert(
                  "Payment received but forwarding is still processing. Your lawyer will be notified once complete.",
                  "info"
                );
              }
            } catch (err) {
              console.error("Failed to send DM after on-chain payment:", err);
              const errorMessage = err instanceof Error ? err.message : "Unknown error";
              const txidToShow =
                paymentData?.forward_txid || paymentData?.incoming_txid || "N/A";
              showAlert(
                `Payment successful! However, we couldn't send an automatic notification to the lawyer.\n\nError: ${errorMessage}\n\nTransaction ID: ${txidToShow}\n\nPlease contact the lawyer directly to confirm they received the payment.`,
                "warning"
              );
            }
          }}
          onOpenChat={() => setChatOpen(true)}
        />
      )}

      {/* Login prompt — shown when unauthenticated user clicks a protected action */}
      <Dialog
        open={loginPromptOpen}
        onClose={() => setLoginPromptOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700 }}>Login required</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            You need to be logged in as a client to book appointments, send messages, apply for
            pro bono, or hire a lawyer.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
          <Button onClick={() => setLoginPromptOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={() => { setLoginPromptOpen(false); navigate(`/login?redirect=${encodeURIComponent(pathname)}&role=client`); }}
          >
            Log in
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
